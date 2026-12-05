-- ============================================================================
-- MIG764 · Estado de pago (prefactura) mensual por cliente y patente
-- ============================================================================
-- Decisiones del dueño (05-12-2026):
--  · Tarifas: las carga y mantiene COMERCIAL, por contrato y patente
--    (mensual / diaria / horaria, mínimo de horas, horas incluidas + hora
--    extra, tope). Una tarifa NO se edita: se cierra y se crea otra. Así queda
--    el historial (vigencia desde/hasta, quién la creó y quién la cerró).
--  · Indisponibilidad (días M/T/F): descuenta SEGÚN CONTRATO
--    (contrato_condicion): si descuenta, desde cuántas horas y si descuenta
--    todo o solo el exceso. Va como línea aparte.
--  · Aprobación con LINK AL CLIENTE (token, como la firma del día ENEX MIG740,
--    pero guardando solo el hash). Recién aprobado se exporta el archivo de
--    carga para Softland. SICOM NO escribe en Softland ni emite DTE.
--  · Conciliación: cuando llegan las facturas de Softland (softland_cxc_mov
--    V1/V2, MIG730) se cruzan por cliente + monto + patente → «facturado».
--
-- El cálculo de cada línea vive en fn_ep_calcular (abajo) y está replicado,
-- regla por regla, en frontend/src/lib/finanzas/calculo-estado-pago.ts (el
-- simulador de la pantalla de tarifas y las pruebas vitest). Si cambia una
-- regla, cambian las dos.
--
-- Causa raíz del contrato vacío en estado_diario_flota: desde junio 2026 el
-- estado del día lo confirma el planificador (rpc_confirmar_estado_dia,
-- «Confirmado por planificador (sugerencia GPS)») y esa función, igual que la
-- geocerca y el trigger por OT, inserta SIN contrato_id ni cliente. Solo el
-- cierre diario y la edición manual lo grababan, y se dejaron de usar. El
-- último día con contrato fue el 22-07. Arreglo: un trigger BEFORE en la tabla
-- completa el contrato y el cliente desde la ficha del equipo para cualquier
-- camino (los de hoy y los que vengan). Solo hacia adelante: completa días de
-- los últimos 7 (una corrección tardía de un día viejo NO toma el contrato de
-- hoy). Relleno: SOLO diciembre 2026 (01-12 en adelante), el primer mes que se
-- factura con estado de pago. Junio–noviembre quedan como están: el contrato
-- de hoy de la ficha no prueba quién tenía el equipo entonces.
--
-- Seguridad (MIG760): todo con RLS; lectura por RPC SECURITY DEFINER con
-- search_path fijo. anon SOLO ejecuta rpc_estado_pago_publico y
-- rpc_estado_pago_responder, que validan el token y devuelven ese estado.
-- ============================================================================
BEGIN;

-- ─── Permisos ───────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION fn_tarifas_puede_ver() RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT fn_tiene_permiso_modulo('comercial', 'view',
               ARRAY['administrador','gerencia','subgerente_operaciones','comercial'])
        OR fn_finanzas_puede_ver();
$$;

CREATE OR REPLACE FUNCTION fn_tarifas_puede_editar() RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT fn_tiene_permiso_modulo('comercial', 'edit', ARRAY['administrador','comercial']);
$$;

CREATE OR REPLACE FUNCTION fn_estado_pago_puede_ver() RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT fn_finanzas_puede_ver()
        OR fn_tiene_permiso_modulo('comercial', 'view', ARRAY['administrador','comercial']);
$$;

CREATE OR REPLACE FUNCTION fn_estado_pago_puede_gestionar() RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT fn_tiene_permiso_modulo('finanzas', 'edit', ARRAY['administrador','gerencia','subgerente_operaciones'])
        OR fn_tiene_permiso_modulo('comercial', 'edit', ARRAY['administrador','comercial']);
$$;

REVOKE ALL ON FUNCTION fn_tarifas_puede_ver(), fn_tarifas_puede_editar(),
                       fn_estado_pago_puede_ver(), fn_estado_pago_puede_gestionar() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION fn_tarifas_puede_ver(), fn_tarifas_puede_editar(),
                          fn_estado_pago_puede_ver(), fn_estado_pago_puede_gestionar() TO authenticated;

-- ─── Tablas ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS contrato_tarifa (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    contrato_id         UUID NOT NULL REFERENCES contratos(id),
    activo_id           UUID REFERENCES activos(id),          -- NULL = tarifa general del contrato
    modalidad           TEXT NOT NULL CHECK (modalidad IN ('mensual','diaria','horaria')),
    valor               NUMERIC(14,4) NOT NULL CHECK (valor >= 0),
    moneda              TEXT NOT NULL DEFAULT 'CLP' CHECK (moneda IN ('CLP','UF')),
    minimo_horas_mes    NUMERIC(8,2) CHECK (minimo_horas_mes >= 0),
    horas_incluidas_mes NUMERIC(8,2) CHECK (horas_incluidas_mes >= 0),
    valor_hora_extra    NUMERIC(14,4) CHECK (valor_hora_extra >= 0),
    tope_monto          NUMERIC(14,4) CHECK (tope_monto > 0),  -- tope mensual por patente, misma moneda
    vigente_desde       DATE NOT NULL,
    vigente_hasta       DATE,
    motivo              TEXT,
    creado_por          UUID DEFAULT auth.uid(),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    cerrado_por         UUID,
    cerrado_at          TIMESTAMPTZ,
    CHECK (vigente_hasta IS NULL OR vigente_hasta >= vigente_desde)
);
CREATE INDEX IF NOT EXISTS idx_contrato_tarifa_vig ON contrato_tarifa (contrato_id, activo_id, vigente_desde);
CREATE INDEX IF NOT EXISTS idx_contrato_tarifa_activo ON contrato_tarifa (activo_id) WHERE activo_id IS NOT NULL;
COMMENT ON TABLE contrato_tarifa IS
    'Tarifa de arriendo por contrato y patente (activo NULL = general). No se edita: se cierra y se crea otra. MIG764.';

CREATE TABLE IF NOT EXISTS contrato_condicion (
    contrato_id                UUID PRIMARY KEY REFERENCES contratos(id),
    cod_aux                    VARCHAR(20),            -- cliente en Softland (softland_auxiliar)
    descuenta_indisponibilidad BOOLEAN NOT NULL DEFAULT FALSE,
    umbral_horas               INTEGER NOT NULL DEFAULT 0 CHECK (umbral_horas >= 0),
    modo_umbral                TEXT NOT NULL DEFAULT 'total' CHECK (modo_umbral IN ('total','exceso')),
    codigos_indisponible       TEXT[] NOT NULL DEFAULT ARRAY['M','T','F'],
    codigos_facturables        TEXT[] NOT NULL DEFAULT ARRAY['A','C'],
    prorratea                  BOOLEAN NOT NULL DEFAULT TRUE,
    base_dias                  TEXT NOT NULL DEFAULT 'calendario' CHECK (base_dias IN ('calendario','30')),
    incluye_combustible        BOOLEAN NOT NULL DEFAULT TRUE,
    alias_combustible          TEXT,                   -- nombre con que bodega anota la venta (salida_venta)
    incluye_recobros           BOOLEAN NOT NULL DEFAULT TRUE,
    contacto_nombre            TEXT,
    contacto_email             TEXT,
    notas                      TEXT,
    actualizado_por            UUID DEFAULT auth.uid(),
    actualizado_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE contrato_condicion IS
    'Condiciones de facturación del contrato: cliente Softland, descuento por indisponibilidad, prorrateo. MIG764.';

CREATE TABLE IF NOT EXISTS contrato_condicion_historial (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    contrato_id UUID NOT NULL REFERENCES contratos(id),
    antes       JSONB,
    despues     JSONB NOT NULL,
    por         UUID DEFAULT auth.uid(),
    at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_contrato_condicion_hist ON contrato_condicion_historial (contrato_id, at DESC);

CREATE TABLE IF NOT EXISTS estado_pago (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    contrato_id         UUID NOT NULL REFERENCES contratos(id),
    cod_aux             VARCHAR(20),
    cliente_nombre      TEXT,
    periodo             DATE NOT NULL CHECK (periodo = date_trunc('month', periodo)::DATE),
    estado              TEXT NOT NULL DEFAULT 'borrador'
                        CHECK (estado IN ('borrador','enviado','aprobado','observado','facturado','anulado')),
    valor_uf            NUMERIC(10,2),
    neto                NUMERIC(16,0) NOT NULL DEFAULT 0,
    iva                 NUMERIC(16,0) NOT NULL DEFAULT 0,
    total               NUMERIC(16,0) NOT NULL DEFAULT 0,
    avisos              JSONB NOT NULL DEFAULT '[]'::jsonb,
    generado_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    generado_por        UUID DEFAULT auth.uid(),
    version             INTEGER NOT NULL DEFAULT 1,
    token_hash          TEXT UNIQUE,
    token_vence         TIMESTAMPTZ,
    enviado_at          TIMESTAMPTZ,
    enviado_por         UUID,
    visto_veces         INTEGER NOT NULL DEFAULT 0,
    visto_at            TIMESTAMPTZ,
    respuesta_nombre    TEXT,          -- quien aprueba u observa (nombre y cargo)
    respuesta_comentario TEXT,
    respondido_at       TIMESTAMPTZ,
    respuesta_ip        TEXT,
    respuesta_agente    TEXT,
    aprobado_por_nombre TEXT,
    aprobado_at         TIMESTAMPTZ,
    exportado_at        TIMESTAMPTZ,
    exportado_por       UUID,
    folio_softland      BIGINT,        -- primer folio (atajo para listas)
    folios_softland     BIGINT[],
    facturado_monto     NUMERIC(16,0),
    facturado_at        TIMESTAMPTZ,
    anulado_motivo      TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_estado_pago_contrato_periodo
    ON estado_pago (contrato_id, periodo) WHERE estado <> 'anulado';
CREATE INDEX IF NOT EXISTS idx_estado_pago_periodo ON estado_pago (periodo, estado);
COMMENT ON TABLE estado_pago IS
    'Estado de pago (prefactura) mensual por contrato. El cliente lo aprueba por link; aprobado → archivo para Softland. MIG764.';

CREATE TABLE IF NOT EXISTS estado_pago_linea (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    estado_pago_id  UUID NOT NULL REFERENCES estado_pago(id) ON DELETE CASCADE,
    activo_id       UUID REFERENCES activos(id),
    patente         TEXT,
    ceco            TEXT,              -- activos.codigo = centro de costo en Softland
    concepto        TEXT NOT NULL CHECK (concepto IN
                    ('arriendo','minimo_horas','horas_extra','indisponibilidad','tope','combustible','recobro','ajuste')),
    glosa           TEXT NOT NULL,
    cantidad        NUMERIC(12,2) NOT NULL DEFAULT 1,
    unidad          TEXT NOT NULL DEFAULT 'un',
    precio_unitario NUMERIC(16,2) NOT NULL DEFAULT 0,
    monto           NUMERIC(16,0) NOT NULL,
    motivo          TEXT,              -- obligatorio en ajustes manuales
    origen          JSONB NOT NULL DEFAULT '{}'::jsonb,   -- trazabilidad: días por código, fechas, tarifa, ids
    automatica      BOOLEAN NOT NULL DEFAULT TRUE,
    orden           INTEGER NOT NULL DEFAULT 0,
    creado_por      UUID DEFAULT auth.uid(),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (automatica OR length(btrim(coalesce(motivo, ''))) >= 5)
);
CREATE INDEX IF NOT EXISTS idx_estado_pago_linea_ep ON estado_pago_linea (estado_pago_id, orden);
CREATE INDEX IF NOT EXISTS idx_estado_pago_linea_activo ON estado_pago_linea (activo_id) WHERE activo_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS estado_pago_evento (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    estado_pago_id  UUID NOT NULL REFERENCES estado_pago(id) ON DELETE CASCADE,
    evento          TEXT NOT NULL,
    detalle         TEXT,
    actor_id        UUID,
    actor_nombre    TEXT,
    ip              TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_estado_pago_evento_ep ON estado_pago_evento (estado_pago_id, created_at);

-- RLS: lectura por permiso; escrituras solo por las RPC de abajo.
ALTER TABLE contrato_tarifa              ENABLE ROW LEVEL SECURITY;
ALTER TABLE contrato_condicion           ENABLE ROW LEVEL SECURITY;
ALTER TABLE contrato_condicion_historial ENABLE ROW LEVEL SECURITY;
ALTER TABLE estado_pago                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE estado_pago_linea            ENABLE ROW LEVEL SECURITY;
ALTER TABLE estado_pago_evento           ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS contrato_tarifa_ver ON contrato_tarifa;
CREATE POLICY contrato_tarifa_ver ON contrato_tarifa FOR SELECT TO authenticated USING (fn_tarifas_puede_ver());
DROP POLICY IF EXISTS contrato_condicion_ver ON contrato_condicion;
CREATE POLICY contrato_condicion_ver ON contrato_condicion FOR SELECT TO authenticated USING (fn_tarifas_puede_ver());
DROP POLICY IF EXISTS contrato_condicion_hist_ver ON contrato_condicion_historial;
CREATE POLICY contrato_condicion_hist_ver ON contrato_condicion_historial FOR SELECT TO authenticated USING (fn_tarifas_puede_ver());
DROP POLICY IF EXISTS estado_pago_ver ON estado_pago;
CREATE POLICY estado_pago_ver ON estado_pago FOR SELECT TO authenticated USING (fn_estado_pago_puede_ver());
DROP POLICY IF EXISTS estado_pago_linea_ver ON estado_pago_linea;
CREATE POLICY estado_pago_linea_ver ON estado_pago_linea FOR SELECT TO authenticated USING (fn_estado_pago_puede_ver());
DROP POLICY IF EXISTS estado_pago_evento_ver ON estado_pago_evento;
CREATE POLICY estado_pago_evento_ver ON estado_pago_evento FOR SELECT TO authenticated USING (fn_estado_pago_puede_ver());

REVOKE ALL ON contrato_tarifa, contrato_condicion, contrato_condicion_historial,
              estado_pago, estado_pago_linea, estado_pago_evento FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON contrato_tarifa, contrato_condicion, contrato_condicion_historial,
              estado_pago, estado_pago_linea, estado_pago_evento FROM authenticated;
GRANT SELECT ON contrato_tarifa, contrato_condicion, contrato_condicion_historial,
                estado_pago, estado_pago_linea, estado_pago_evento TO authenticated;

-- ─── Causa raíz: estado_diario_flota vuelve a grabar contrato y cliente ─────
CREATE OR REPLACE FUNCTION fn_edf_completar_contrato()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_ctr UUID; v_cli TEXT;
BEGIN
    -- Solo días recientes: corregir un día viejo no le pone el contrato de hoy.
    IF NEW.fecha < CURRENT_DATE - 7 THEN RETURN NEW; END IF;
    IF NEW.contrato_id IS NULL THEN
        SELECT a.contrato_id INTO v_ctr FROM activos a WHERE a.id = NEW.activo_id;
        NEW.contrato_id := v_ctr;
    END IF;
    IF NEW.cliente IS NULL THEN
        SELECT coalesce(c.cliente, a.cliente_actual) INTO v_cli
          FROM activos a LEFT JOIN contratos c ON c.id = NEW.contrato_id
         WHERE a.id = NEW.activo_id;
        NEW.cliente := v_cli;
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_edf_completar_contrato ON estado_diario_flota;
CREATE TRIGGER trg_edf_completar_contrato
    BEFORE INSERT OR UPDATE OF estado_codigo, contrato_id, cliente ON estado_diario_flota
    FOR EACH ROW EXECUTE FUNCTION fn_edf_completar_contrato();

-- Relleno: solo diciembre 2026 (ver encabezado).
UPDATE estado_diario_flota e
   SET contrato_id = a.contrato_id,
       cliente     = coalesce(e.cliente, c.cliente, a.cliente_actual)
  FROM activos a LEFT JOIN contratos c ON c.id = a.contrato_id
 WHERE a.id = e.activo_id
   AND e.fecha >= DATE '2026-12-01'
   AND e.contrato_id IS NULL
   AND a.contrato_id IS NOT NULL;

-- ─── Cálculo de las líneas de una patente (espejo en calculo-estado-pago.ts) ─
-- Montos ya en CLP (la UF se convierte antes). Devuelve las líneas con monto ≠ 0.
CREATE OR REPLACE FUNCTION fn_ep_calcular(
    p_modalidad TEXT, p_valor NUMERIC, p_dias_mes INTEGER, p_base_dias INTEGER, p_prorratea BOOLEAN,
    p_dias_fact INTEGER, p_dias_indisp INTEGER, p_descuenta BOOLEAN, p_umbral_horas INTEGER, p_modo_umbral TEXT,
    p_horas NUMERIC, p_minimo NUMERIC, p_incluidas NUMERIC, p_extra NUMERIC, p_tope NUMERIC)
RETURNS TABLE (concepto TEXT, cantidad NUMERIC, unidad TEXT, precio NUMERIC, monto NUMERIC)
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
    v_desc NUMERIC := 0; v_vd NUMERIC; v_sub NUMERIC := 0; v_m NUMERIC;
    v_incl NUMERIC; v_exc NUMERIC; v_minb NUMERIC; v_falta NUMERIC; v_red NUMERIC;
    v_horas NUMERIC := greatest(coalesce(p_horas, 0), 0);
    v_parcial BOOLEAN := p_prorratea AND p_dias_fact < p_dias_mes;
BEGIN
    IF coalesce(p_dias_fact, 0) <= 0 THEN RETURN; END IF;
    -- Días a descontar por indisponibilidad (cada día indisponible = 24 h).
    IF p_descuenta AND p_dias_indisp > 0 AND p_dias_indisp * 24 >= coalesce(p_umbral_horas, 0) THEN
        v_desc := CASE WHEN p_modo_umbral = 'exceso'
                       THEN round((p_dias_indisp * 24 - coalesce(p_umbral_horas, 0)) / 24.0, 2)
                       ELSE p_dias_indisp END;
    END IF;

    IF p_modalidad = 'mensual' THEN
        v_vd := p_valor / p_base_dias;
        IF NOT v_parcial THEN
            concepto := 'arriendo'; cantidad := 1; unidad := 'mes'; precio := round(p_valor, 2); monto := round(p_valor);
        ELSE
            concepto := 'arriendo'; cantidad := p_dias_fact; unidad := 'día'; precio := round(v_vd, 2);
            monto := round(least(p_valor, v_vd * p_dias_fact));
        END IF;
        v_sub := v_sub + monto; RETURN NEXT;
        IF v_desc > 0 THEN
            concepto := 'indisponibilidad'; cantidad := v_desc; unidad := 'día'; precio := round(v_vd, 2);
            monto := -round(v_vd * v_desc); v_sub := v_sub + monto; RETURN NEXT;
        END IF;
    ELSIF p_modalidad = 'diaria' THEN
        concepto := 'arriendo'; cantidad := p_dias_fact; unidad := 'día'; precio := round(p_valor, 2);
        monto := round(p_valor * p_dias_fact); v_sub := v_sub + monto; RETURN NEXT;
        IF v_desc > 0 THEN
            concepto := 'indisponibilidad'; cantidad := v_desc; unidad := 'día'; precio := round(p_valor, 2);
            monto := -round(p_valor * v_desc); v_sub := v_sub + monto; RETURN NEXT;
        END IF;
    ELSIF p_modalidad = 'horaria' THEN
        IF v_horas > 0 THEN
            concepto := 'arriendo'; cantidad := round(v_horas, 2); unidad := 'hora'; precio := round(p_valor, 2);
            monto := round(p_valor * v_horas); v_sub := v_sub + monto; RETURN NEXT;
        END IF;
        IF coalesce(p_minimo, 0) > 0 THEN
            v_minb := CASE WHEN v_parcial THEN p_minimo * p_dias_fact / p_dias_mes ELSE p_minimo END;
            v_falta := v_minb - v_horas;
            IF v_falta > 0 THEN
                concepto := 'minimo_horas'; cantidad := round(v_falta, 2); unidad := 'hora'; precio := round(p_valor, 2);
                monto := round(p_valor * v_falta); v_sub := v_sub + monto; RETURN NEXT;
                -- La indisponibilidad rebaja el mínimo garantizado (lo trabajado se cobra siempre).
                IF v_desc > 0 THEN
                    v_red := least(v_falta, p_minimo * v_desc / p_dias_mes);
                    concepto := 'indisponibilidad'; cantidad := round(v_red, 2); unidad := 'hora'; precio := round(p_valor, 2);
                    monto := -round(p_valor * v_red); v_sub := v_sub + monto; RETURN NEXT;
                END IF;
            END IF;
        END IF;
    ELSE
        RAISE EXCEPTION 'Modalidad desconocida: %', p_modalidad;
    END IF;

    -- Horas extra (mensual / diaria): sobre las horas incluidas del mes.
    IF p_modalidad IN ('mensual','diaria') AND coalesce(p_incluidas, 0) > 0 AND coalesce(p_extra, 0) > 0 THEN
        v_incl := CASE WHEN v_parcial THEN p_incluidas * p_dias_fact / p_dias_mes ELSE p_incluidas END;
        v_exc := v_horas - v_incl;
        IF v_exc > 0 THEN
            concepto := 'horas_extra'; cantidad := round(v_exc, 2); unidad := 'hora'; precio := round(p_extra, 2);
            monto := round(p_extra * v_exc); v_sub := v_sub + monto; RETURN NEXT;
        END IF;
    END IF;

    IF coalesce(p_tope, 0) > 0 AND v_sub > round(p_tope) THEN
        v_m := round(p_tope) - v_sub;
        concepto := 'tope'; cantidad := 1; unidad := 'mes'; precio := v_m; monto := v_m; RETURN NEXT;
    END IF;
END $$;
REVOKE ALL ON FUNCTION fn_ep_calcular(TEXT, NUMERIC, INTEGER, INTEGER, BOOLEAN, INTEGER, INTEGER, BOOLEAN, INTEGER, TEXT,
                                      NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION fn_ep_calcular(TEXT, NUMERIC, INTEGER, INTEGER, BOOLEAN, INTEGER, INTEGER, BOOLEAN, INTEGER, TEXT,
                                         NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC) TO authenticated;

CREATE OR REPLACE FUNCTION fn_ep_actor() RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT coalesce((SELECT nombre_completo FROM usuarios_perfil WHERE id = auth.uid()), 'sistema');
$$;
REVOKE ALL ON FUNCTION fn_ep_actor() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION fn_ep_evento(p_ep UUID, p_evento TEXT, p_detalle TEXT DEFAULT NULL,
                                        p_actor TEXT DEFAULT NULL, p_ip TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
    INSERT INTO estado_pago_evento (estado_pago_id, evento, detalle, actor_id, actor_nombre, ip)
    VALUES (p_ep, p_evento, p_detalle, auth.uid(), coalesce(p_actor, fn_ep_actor()), p_ip);
$$;
REVOKE ALL ON FUNCTION fn_ep_evento(UUID, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION fn_ep_totales(p_ep UUID) RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
    UPDATE estado_pago e
       SET neto = x.neto, iva = round(x.neto * 0.19), total = x.neto + round(x.neto * 0.19), updated_at = NOW()
      FROM (SELECT coalesce(sum(monto), 0) AS neto FROM estado_pago_linea WHERE estado_pago_id = p_ep) x
     WHERE e.id = p_ep;
$$;
REVOKE ALL ON FUNCTION fn_ep_totales(UUID) FROM PUBLIC, anon, authenticated;

-- ─── Construir (o reconstruir) las líneas automáticas de un estado de pago ──
CREATE OR REPLACE FUNCTION fn_ep_construir(p_ep UUID) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_ep estado_pago%ROWTYPE; v_cond contrato_condicion%ROWTYPE;
    v_ini DATE; v_fin DATE; v_dias_mes INTEGER; v_base INTEGER;
    v_seg RECORD; v_l RECORD; v_avisos JSONB := '[]'::jsonb; v_orden INTEGER := 0;
    v_fac NUMERIC; v_txt TEXT; v_regla TEXT; v_glosa TEXT; v_n INTEGER;
BEGIN
    SELECT * INTO v_ep FROM estado_pago WHERE id = p_ep;
    SELECT * INTO v_cond FROM contrato_condicion WHERE contrato_id = v_ep.contrato_id;
    IF NOT FOUND THEN
        v_cond.contrato_id := v_ep.contrato_id; v_cond.descuenta_indisponibilidad := FALSE; v_cond.umbral_horas := 0;
        v_cond.modo_umbral := 'total'; v_cond.codigos_indisponible := ARRAY['M','T','F'];
        v_cond.codigos_facturables := ARRAY['A','C']; v_cond.prorratea := TRUE; v_cond.base_dias := 'calendario';
        v_cond.incluye_combustible := TRUE; v_cond.incluye_recobros := TRUE;
        v_avisos := v_avisos || to_jsonb('El contrato no tiene condiciones cargadas: se usó «no descuenta indisponibilidad» y prorrateo por días calendario.'::TEXT);
    END IF;
    v_ini := v_ep.periodo; v_fin := (v_ep.periodo + INTERVAL '1 month - 1 day')::DATE;
    v_dias_mes := v_fin - v_ini + 1;
    v_base := CASE WHEN v_cond.base_dias = '30' THEN 30 ELSE v_dias_mes END;
    v_regla := CASE WHEN NOT v_cond.descuenta_indisponibilidad THEN 'el contrato no descuenta indisponibilidad'
                    WHEN v_cond.umbral_horas = 0 THEN 'el contrato descuenta desde la primera hora'
                    ELSE format('el contrato descuenta desde %s h%s', v_cond.umbral_horas,
                                CASE WHEN v_cond.modo_umbral = 'exceso' THEN ', solo el exceso' ELSE '' END) END;

    DELETE FROM estado_pago_linea WHERE estado_pago_id = p_ep AND automatica;

    -- Día a día de cada equipo del contrato, con su tarifa vigente ese día.
    DROP TABLE IF EXISTS _ep_dia;
    CREATE TEMP TABLE _ep_dia ON COMMIT DROP AS
    WITH eq AS (
        SELECT a.id, a.patente, a.codigo, a.contrato_id FROM activos a
         WHERE a.contrato_id = v_ep.contrato_id
            OR EXISTS (SELECT 1 FROM estado_diario_flota e WHERE e.activo_id = a.id AND e.contrato_id = v_ep.contrato_id
                                                            AND e.fecha BETWEEN v_ini AND v_fin)
            OR EXISTS (SELECT 1 FROM contrato_tarifa t WHERE t.activo_id = a.id AND t.contrato_id = v_ep.contrato_id
                                                         AND t.vigente_desde <= v_fin AND coalesce(t.vigente_hasta, v_fin) >= v_ini)
    )
    SELECT eq.id AS activo_id, eq.patente, eq.codigo, d.d::DATE AS fecha, e.estado_codigo::TEXT AS codigo_dia,
           (e.id IS NULL) AS sin_registro,
           CASE WHEN e.id IS NULL THEN eq.contrato_id ELSE coalesce(e.contrato_id, eq.contrato_id) END AS contrato_dia,
           t.id AS tarifa_id,
           greatest(coalesce(h.horometro_fin - h.horometro_ini, 0), 0) AS horas_dia
      FROM eq
     CROSS JOIN generate_series(v_ini, v_fin, INTERVAL '1 day') d(d)
      LEFT JOIN estado_diario_flota e ON e.activo_id = eq.id AND e.fecha = d.d::DATE
      LEFT JOIN activo_horas_dia h ON h.activo_id = eq.id AND h.fecha = d.d::DATE
      LEFT JOIN LATERAL (
          SELECT t.id FROM contrato_tarifa t
           WHERE t.contrato_id = v_ep.contrato_id AND (t.activo_id = eq.id OR t.activo_id IS NULL)
             AND d.d::DATE BETWEEN t.vigente_desde AND coalesce(t.vigente_hasta, 'infinity'::DATE)
           ORDER BY (t.activo_id IS NULL), t.vigente_desde DESC, t.created_at DESC LIMIT 1
      ) t ON TRUE;

    DELETE FROM _ep_dia WHERE contrato_dia IS DISTINCT FROM v_ep.contrato_id;

    -- Días sin estado diario (el planificador no cerró): aviso, no se cobran.
    FOR v_seg IN SELECT patente, count(*) n FROM _ep_dia WHERE sin_registro AND fecha <= CURRENT_DATE GROUP BY patente ORDER BY patente LOOP
        v_avisos := v_avisos || to_jsonb(format('%s: %s día(s) sin estado diario en el mes; no se cobran. Revise el cierre del planificador.', v_seg.patente, v_seg.n));
    END LOOP;
    -- Días que se cobrarían pero sin tarifa.
    FOR v_seg IN SELECT patente, count(*) n FROM _ep_dia
                  WHERE tarifa_id IS NULL AND (codigo_dia = ANY (v_cond.codigos_facturables) OR codigo_dia = ANY (v_cond.codigos_indisponible))
                  GROUP BY patente ORDER BY patente LOOP
        v_avisos := v_avisos || to_jsonb(format('%s: %s día(s) en contrato SIN tarifa vigente; pida a Comercial cargarla.', v_seg.patente, v_seg.n));
    END LOOP;

    -- Un tramo por patente y tarifa (si la tarifa cambia a mitad de mes, son dos tramos).
    FOR v_seg IN
        SELECT d.activo_id, d.patente, d.codigo, d.tarifa_id, t.modalidad, t.valor, t.moneda, t.minimo_horas_mes,
               t.horas_incluidas_mes, t.valor_hora_extra, t.tope_monto,
               count(*) FILTER (WHERE d.codigo_dia = ANY (v_cond.codigos_facturables) OR d.codigo_dia = ANY (v_cond.codigos_indisponible))::INTEGER AS dias_fact,
               count(*) FILTER (WHERE d.codigo_dia = ANY (v_cond.codigos_indisponible) AND NOT (d.codigo_dia = ANY (v_cond.codigos_facturables)))::INTEGER AS dias_indisp,
               coalesce(sum(d.horas_dia) FILTER (WHERE d.codigo_dia = ANY (v_cond.codigos_facturables)), 0) AS horas,
               (SELECT jsonb_object_agg(c, n) FROM (SELECT x.codigo_dia c, count(*) n FROM _ep_dia x
                                                     WHERE x.activo_id = d.activo_id AND x.tarifa_id = d.tarifa_id AND x.codigo_dia IS NOT NULL
                                                     GROUP BY 1) z) AS dias_codigo,
               to_jsonb(array_agg(d.fecha ORDER BY d.fecha) FILTER (WHERE d.codigo_dia = ANY (v_cond.codigos_indisponible))) AS fechas_indisp,
               min(d.fecha) FILTER (WHERE d.codigo_dia = ANY (v_cond.codigos_facturables) OR d.codigo_dia = ANY (v_cond.codigos_indisponible)) AS desde,
               max(d.fecha) FILTER (WHERE d.codigo_dia = ANY (v_cond.codigos_facturables) OR d.codigo_dia = ANY (v_cond.codigos_indisponible)) AS hasta
          FROM _ep_dia d JOIN contrato_tarifa t ON t.id = d.tarifa_id
         GROUP BY d.activo_id, d.patente, d.codigo, d.tarifa_id, t.modalidad, t.valor, t.moneda, t.minimo_horas_mes,
                  t.horas_incluidas_mes, t.valor_hora_extra, t.tope_monto
         ORDER BY d.patente, min(d.fecha)
    LOOP
        IF v_seg.dias_fact = 0 THEN CONTINUE; END IF;
        IF v_seg.moneda = 'UF' AND v_ep.valor_uf IS NULL THEN
            RAISE EXCEPTION 'Hay tarifas en UF (%): indique el valor de la UF para generar.', v_seg.patente
                USING ERRCODE = '22023';
        END IF;
        v_fac := CASE WHEN v_seg.moneda = 'UF' THEN v_ep.valor_uf ELSE 1 END;
        v_txt := (SELECT string_agg(format('%s día%s %s', n, CASE WHEN n::INT = 1 THEN '' ELSE 's' END, c), ', ' ORDER BY n::INT DESC, c)
                    FROM jsonb_each_text(coalesce(v_seg.dias_codigo, '{}'::jsonb)) AS j(c, n));
        FOR v_l IN SELECT * FROM fn_ep_calcular(
                v_seg.modalidad, v_seg.valor * v_fac, v_dias_mes, v_base, v_cond.prorratea,
                v_seg.dias_fact, v_seg.dias_indisp, v_cond.descuenta_indisponibilidad, v_cond.umbral_horas, v_cond.modo_umbral,
                v_seg.horas, v_seg.minimo_horas_mes, v_seg.horas_incluidas_mes, v_seg.valor_hora_extra * v_fac, v_seg.tope_monto * v_fac)
        LOOP
            v_orden := v_orden + 1;
            v_glosa := CASE v_l.concepto
                WHEN 'arriendo' THEN format('Arriendo %s · %s', v_seg.modalidad, coalesce(v_txt, 'sin días'))
                WHEN 'indisponibilidad' THEN format('Indisponibilidad: %s día(s) %s descontados (%s)', v_seg.dias_indisp,
                                                    array_to_string(v_cond.codigos_indisponible, '/'), v_regla)
                WHEN 'minimo_horas' THEN format('Mínimo garantizado: %s h trabajadas de %s h', round(v_seg.horas, 1), v_seg.minimo_horas_mes)
                WHEN 'horas_extra' THEN format('Horas extra sobre %s h incluidas', v_seg.horas_incluidas_mes)
                WHEN 'tope' THEN 'Tope mensual del contrato'
            END;
            INSERT INTO estado_pago_linea (estado_pago_id, activo_id, patente, ceco, concepto, glosa, cantidad, unidad,
                                           precio_unitario, monto, origen, automatica, orden)
            VALUES (p_ep, v_seg.activo_id, v_seg.patente, v_seg.codigo, v_l.concepto, v_glosa, v_l.cantidad, v_l.unidad,
                    v_l.precio, v_l.monto,
                    jsonb_build_object('tarifa_id', v_seg.tarifa_id, 'modalidad', v_seg.modalidad, 'moneda', v_seg.moneda,
                        'valor_origen', v_seg.valor, 'valor_uf', CASE WHEN v_seg.moneda = 'UF' THEN v_ep.valor_uf END,
                        'dias_mes', v_dias_mes, 'base_dias', v_base, 'dias_codigo', coalesce(v_seg.dias_codigo, '{}'::jsonb),
                        'dias_facturables', v_seg.dias_fact, 'dias_indisponibles', v_seg.dias_indisp,
                        'fechas_indisponibles', coalesce(v_seg.fechas_indisp, '[]'::jsonb), 'horas', round(v_seg.horas, 2),
                        'desde', v_seg.desde, 'hasta', v_seg.hasta, 'regla', v_regla,
                        'descuenta', v_cond.descuenta_indisponibilidad, 'umbral_horas', v_cond.umbral_horas,
                        'modo_umbral', v_cond.modo_umbral),
                    TRUE, v_orden);
        END LOOP;
    END LOOP;

    -- Combustible vendido a terceros del contrato (salida_externa por patente autorizada + salida_venta por alias).
    IF v_cond.incluye_combustible THEN
        FOR v_seg IN
            WITH mov AS (
                SELECT k.id, (k.fecha_movimiento AT TIME ZONE 'America/Santiago')::DATE AS fecha, k.litros_salida AS litros,
                       upper(coalesce(v.patente, k.cliente_nombre_manual, 'VENTA')) AS patente
                  FROM combustible_kardex_valorizado k
                  LEFT JOIN vehiculos_autorizados_externos v ON v.id = k.vehiculo_externo_id
                 WHERE k.anulado_at IS NULL AND coalesce(k.litros_salida, 0) > 0
                   AND (k.fecha_movimiento AT TIME ZONE 'America/Santiago')::DATE BETWEEN v_ini AND v_fin
                   AND ((k.tipo_movimiento = 'salida_externa' AND v.contrato_id = v_ep.contrato_id)
                     OR (k.tipo_movimiento = 'salida_venta' AND v_cond.alias_combustible IS NOT NULL
                         AND lower(btrim(k.cliente_nombre_manual)) = lower(btrim(v_cond.alias_combustible))))
            ), con_precio AS (
                SELECT m.*, (SELECT p.precio_clp_lt FROM precios_venta_combustible p
                              WHERE (p.contrato_id = v_ep.contrato_id
                                     OR (v_cond.alias_combustible IS NOT NULL
                                         AND lower(btrim(p.empresa_externa)) = lower(btrim(v_cond.alias_combustible))))
                                AND (p.vigente_desde AT TIME ZONE 'America/Santiago')::DATE <= m.fecha
                                AND (p.vigente_hasta IS NULL OR (p.vigente_hasta AT TIME ZONE 'America/Santiago')::DATE >= m.fecha)
                              ORDER BY (p.contrato_id = v_ep.contrato_id) DESC NULLS LAST, p.vigente_desde DESC LIMIT 1) AS precio
                  FROM mov m
            )
            SELECT patente, precio, sum(litros) AS litros, count(*) AS n, jsonb_agg(id) AS ids
              FROM con_precio GROUP BY patente, precio ORDER BY patente
        LOOP
            v_orden := v_orden + 1;
            IF v_seg.precio IS NULL THEN
                v_avisos := v_avisos || to_jsonb(format('Combustible %s: %s L sin precio de venta vigente (cárguelo en Comercial → Precios combustible).',
                                                        v_seg.patente, round(v_seg.litros, 1)));
            END IF;
            INSERT INTO estado_pago_linea (estado_pago_id, patente, concepto, glosa, cantidad, unidad, precio_unitario, monto,
                                           origen, automatica, orden)
            VALUES (p_ep, v_seg.patente, 'combustible',
                    format('Combustible diésel · %s despacho(s)%s', v_seg.n, CASE WHEN v_seg.precio IS NULL THEN ' · SIN PRECIO' ELSE '' END),
                    round(v_seg.litros, 2), 'L', coalesce(v_seg.precio, 0), round(coalesce(v_seg.precio, 0) * v_seg.litros),
                    jsonb_build_object('kardex_ids', v_seg.ids, 'sin_precio', v_seg.precio IS NULL), TRUE, v_orden);
        END LOOP;
    END IF;

    -- Recobros emitidos en el mes (informe de recepción con doble firma, MIG576): monto cobrable neto.
    IF v_cond.incluye_recobros THEN
        FOR v_seg IN
            SELECT i.id, i.folio, i.total_cobrable_cliente AS monto, a.id AS activo_id, a.patente, a.codigo
              FROM informes_recepcion i LEFT JOIN activos a ON a.id = i.activo_id
             WHERE i.estado::TEXT = 'emitido' AND i.contrato_id = v_ep.contrato_id
               AND coalesce(i.total_cobrable_cliente, 0) > 0
               AND (i.emitido_en AT TIME ZONE 'America/Santiago')::DATE BETWEEN v_ini AND v_fin
             ORDER BY i.emitido_en
        LOOP
            v_orden := v_orden + 1;
            INSERT INTO estado_pago_linea (estado_pago_id, activo_id, patente, ceco, concepto, glosa, cantidad, unidad,
                                           precio_unitario, monto, origen, automatica, orden)
            VALUES (p_ep, v_seg.activo_id, v_seg.patente, v_seg.codigo, 'recobro',
                    format('Recobro por daños · informe %s', coalesce(v_seg.folio, '—')), 1, 'un', v_seg.monto, round(v_seg.monto),
                    jsonb_build_object('informe_recepcion_id', v_seg.id, 'folio', v_seg.folio), TRUE, v_orden);
        END LOOP;
    END IF;

    -- Los ajustes manuales quedan al final.
    UPDATE estado_pago_linea SET orden = 1000 + orden WHERE estado_pago_id = p_ep AND NOT automatica AND orden < 1000;

    IF v_cond.cod_aux IS NULL THEN
        v_avisos := v_avisos || to_jsonb('El contrato no tiene cliente Softland (cod. auxiliar): no se podrá exportar el archivo de carga.'::TEXT);
    END IF;
    SELECT count(*) INTO v_n FROM estado_pago_linea WHERE estado_pago_id = p_ep;
    IF v_n = 0 THEN
        v_avisos := v_avisos || to_jsonb('No hay nada que cobrar en el mes con las tarifas y estados diarios actuales.'::TEXT);
    END IF;

    UPDATE estado_pago
       SET avisos = v_avisos, cod_aux = v_cond.cod_aux,
           cliente_nombre = coalesce((SELECT nombre FROM softland_auxiliar WHERE cod_aux = v_cond.cod_aux),
                                     (SELECT cliente FROM contratos WHERE id = v_ep.contrato_id)),
           generado_at = NOW(), generado_por = auth.uid()
     WHERE id = p_ep;
    PERFORM fn_ep_totales(p_ep);
    DROP TABLE IF EXISTS _ep_dia;
END $$;
REVOKE ALL ON FUNCTION fn_ep_construir(UUID) FROM PUBLIC, anon, authenticated;

-- ─── RPC: tarifas (Comercial) ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION rpc_tarifas_panel()
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NOT fn_tarifas_puede_ver() THEN
        RAISE EXCEPTION 'Sin permiso para ver las tarifas.' USING ERRCODE = '42501';
    END IF;
    RETURN jsonb_build_object(
        'puede_editar', fn_tarifas_puede_editar(),
        'contratos', coalesce((
            SELECT jsonb_agg(jsonb_build_object(
                'id', c.id, 'codigo', c.codigo, 'nombre', c.nombre, 'cliente', c.cliente, 'estado', c.estado,
                'n_activos', (SELECT count(*) FROM activos a WHERE a.contrato_id = c.id AND a.fecha_baja IS NULL),
                'condicion', (SELECT to_jsonb(k) - 'contrato_id' FROM contrato_condicion k WHERE k.contrato_id = c.id))
                ORDER BY c.codigo)
              FROM contratos c WHERE c.estado = 'activo' OR EXISTS (SELECT 1 FROM contrato_tarifa t WHERE t.contrato_id = c.id)), '[]'::jsonb),
        'tarifas', coalesce((
            SELECT jsonb_agg(jsonb_build_object(
                'id', t.id, 'contrato_id', t.contrato_id, 'activo_id', t.activo_id, 'patente', a.patente, 'codigo', a.codigo,
                'modalidad', t.modalidad, 'valor', t.valor, 'moneda', t.moneda, 'minimo_horas_mes', t.minimo_horas_mes,
                'horas_incluidas_mes', t.horas_incluidas_mes, 'valor_hora_extra', t.valor_hora_extra, 'tope_monto', t.tope_monto,
                'vigente_desde', t.vigente_desde, 'vigente_hasta', t.vigente_hasta, 'motivo', t.motivo,
                'creado_por', (SELECT nombre_completo FROM usuarios_perfil WHERE id = t.creado_por), 'created_at', t.created_at,
                'cerrado_por', (SELECT nombre_completo FROM usuarios_perfil WHERE id = t.cerrado_por), 'cerrado_at', t.cerrado_at,
                'vigente', t.vigente_desde <= CURRENT_DATE AND coalesce(t.vigente_hasta, CURRENT_DATE) >= CURRENT_DATE)
                ORDER BY t.contrato_id, a.patente NULLS FIRST, t.vigente_desde DESC)
              FROM contrato_tarifa t LEFT JOIN activos a ON a.id = t.activo_id), '[]'::jsonb),
        'activos', coalesce((
            SELECT jsonb_agg(jsonb_build_object('id', a.id, 'patente', a.patente, 'codigo', a.codigo, 'contrato_id', a.contrato_id)
                             ORDER BY a.patente)
              FROM activos a WHERE a.fecha_baja IS NULL AND a.patente IS NOT NULL AND NOT coalesce(a.es_externo, FALSE)), '[]'::jsonb),
        'sin_tarifa', coalesce((
            SELECT jsonb_agg(jsonb_build_object('activo_id', a.id, 'patente', a.patente, 'codigo', a.codigo,
                                                'contrato_id', c.id, 'contrato', c.codigo) ORDER BY c.codigo, a.patente)
              FROM activos a JOIN contratos c ON c.id = a.contrato_id
             WHERE a.fecha_baja IS NULL AND c.estado = 'activo' AND NOT coalesce(a.es_prueba, FALSE)
               AND NOT EXISTS (SELECT 1 FROM contrato_tarifa t
                                WHERE t.contrato_id = c.id AND (t.activo_id = a.id OR t.activo_id IS NULL)
                                  AND t.vigente_desde <= CURRENT_DATE AND coalesce(t.vigente_hasta, CURRENT_DATE) >= CURRENT_DATE)), '[]'::jsonb),
        'clientes_softland', coalesce((
            SELECT jsonb_agg(jsonb_build_object('cod_aux', s.cod_aux, 'nombre', s.nombre, 'rut', s.rut) ORDER BY s.nombre)
              FROM softland_auxiliar s WHERE coalesce(s.es_cliente, TRUE)), '[]'::jsonb)
    );
END $$;

CREATE OR REPLACE FUNCTION fn_tarifa_insertar(p JSONB) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_ctr UUID := (p->>'contrato_id')::UUID; v_act UUID := nullif(p->>'activo_id', '')::UUID;
    v_desde DATE := (p->>'vigente_desde')::DATE; v_id UUID; v_ya RECORD;
BEGIN
    IF v_ctr IS NULL OR NOT EXISTS (SELECT 1 FROM contratos WHERE id = v_ctr) THEN
        RAISE EXCEPTION 'Contrato inexistente.' USING ERRCODE = '22023';
    END IF;
    IF v_act IS NOT NULL AND NOT EXISTS (SELECT 1 FROM activos WHERE id = v_act) THEN
        RAISE EXCEPTION 'Equipo inexistente.' USING ERRCODE = '22023';
    END IF;
    IF v_desde IS NULL THEN RAISE EXCEPTION 'Falta la fecha desde la que rige.' USING ERRCODE = '22023'; END IF;
    IF coalesce((p->>'valor')::NUMERIC, -1) < 0 THEN RAISE EXCEPTION 'Falta el valor de la tarifa.' USING ERRCODE = '22023'; END IF;
    IF coalesce(p->>'modalidad', '') NOT IN ('mensual','diaria','horaria') THEN
        RAISE EXCEPTION 'Modalidad debe ser mensual, diaria u horaria.' USING ERRCODE = '22023';
    END IF;
    PERFORM 1 FROM contratos WHERE id = v_ctr FOR UPDATE;   -- una tarifa a la vez por contrato
    SELECT * INTO v_ya FROM contrato_tarifa
     WHERE contrato_id = v_ctr AND activo_id IS NOT DISTINCT FROM v_act AND vigente_desde >= v_desde
       AND (vigente_hasta IS NULL OR vigente_hasta >= v_desde) LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION 'Ya hay una tarifa que rige desde el %; ciérrela o use una fecha posterior.', to_char(v_ya.vigente_desde, 'DD-MM-YYYY')
            USING ERRCODE = '22023';
    END IF;
    -- La tarifa anterior se cierra el día antes (queda en el historial).
    UPDATE contrato_tarifa
       SET vigente_hasta = v_desde - 1, cerrado_por = auth.uid(), cerrado_at = NOW()
     WHERE contrato_id = v_ctr AND activo_id IS NOT DISTINCT FROM v_act AND vigente_desde < v_desde
       AND (vigente_hasta IS NULL OR vigente_hasta >= v_desde);
    INSERT INTO contrato_tarifa (contrato_id, activo_id, modalidad, valor, moneda, minimo_horas_mes, horas_incluidas_mes,
                                 valor_hora_extra, tope_monto, vigente_desde, motivo, creado_por)
    VALUES (v_ctr, v_act, p->>'modalidad', (p->>'valor')::NUMERIC, coalesce(nullif(p->>'moneda', ''), 'CLP'),
            nullif(p->>'minimo_horas_mes', '')::NUMERIC, nullif(p->>'horas_incluidas_mes', '')::NUMERIC,
            nullif(p->>'valor_hora_extra', '')::NUMERIC, nullif(nullif(p->>'tope_monto', ''), '0')::NUMERIC, v_desde,
            nullif(btrim(p->>'motivo'), ''), auth.uid())
    RETURNING id INTO v_id;
    RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION fn_tarifa_insertar(JSONB) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION rpc_tarifa_guardar(p JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NOT fn_tarifas_puede_editar() THEN
        RAISE EXCEPTION 'Solo Comercial puede cargar tarifas.' USING ERRCODE = '42501';
    END IF;
    RETURN jsonb_build_object('id', fn_tarifa_insertar(p));
END $$;

CREATE OR REPLACE FUNCTION rpc_tarifa_cerrar(p_id UUID, p_hasta DATE, p_motivo TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_t contrato_tarifa%ROWTYPE;
BEGIN
    IF NOT fn_tarifas_puede_editar() THEN
        RAISE EXCEPTION 'Solo Comercial puede cerrar tarifas.' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_t FROM contrato_tarifa WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Tarifa inexistente.' USING ERRCODE = '22023'; END IF;
    IF p_hasta IS NULL OR p_hasta < v_t.vigente_desde THEN
        RAISE EXCEPTION 'La fecha de término no puede ser anterior al inicio (%).', to_char(v_t.vigente_desde, 'DD-MM-YYYY')
            USING ERRCODE = '22023';
    END IF;
    UPDATE contrato_tarifa
       SET vigente_hasta = p_hasta, cerrado_por = auth.uid(), cerrado_at = NOW(),
           motivo = CASE WHEN nullif(btrim(p_motivo), '') IS NULL THEN motivo
                         ELSE concat_ws(' · ', motivo, 'Cierre: ' || btrim(p_motivo)) END
     WHERE id = p_id;
    RETURN jsonb_build_object('ok', TRUE);
END $$;

CREATE OR REPLACE FUNCTION rpc_contrato_condicion_guardar(p_contrato_id UUID, p JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_antes JSONB; v_despues JSONB;
BEGIN
    IF NOT fn_tarifas_puede_editar() THEN
        RAISE EXCEPTION 'Solo Comercial puede cambiar las condiciones del contrato.' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM contratos WHERE id = p_contrato_id) THEN
        RAISE EXCEPTION 'Contrato inexistente.' USING ERRCODE = '22023';
    END IF;
    IF nullif(p->>'cod_aux', '') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM softland_auxiliar WHERE cod_aux = p->>'cod_aux') THEN
        RAISE EXCEPTION 'El cliente Softland % no existe.', p->>'cod_aux' USING ERRCODE = '22023';
    END IF;
    SELECT to_jsonb(k) INTO v_antes FROM contrato_condicion k WHERE contrato_id = p_contrato_id;
    INSERT INTO contrato_condicion AS k (contrato_id, cod_aux, descuenta_indisponibilidad, umbral_horas, modo_umbral,
        codigos_indisponible, codigos_facturables, prorratea, base_dias, incluye_combustible, alias_combustible,
        incluye_recobros, contacto_nombre, contacto_email, notas, actualizado_por, actualizado_at)
    VALUES (p_contrato_id, nullif(p->>'cod_aux', ''), coalesce((p->>'descuenta_indisponibilidad')::BOOLEAN, FALSE),
        coalesce((p->>'umbral_horas')::INTEGER, 0), coalesce(nullif(p->>'modo_umbral', ''), 'total'),
        coalesce((SELECT array_agg(upper(x)) FROM jsonb_array_elements_text(p->'codigos_indisponible') x), ARRAY['M','T','F']),
        coalesce((SELECT array_agg(upper(x)) FROM jsonb_array_elements_text(p->'codigos_facturables') x), ARRAY['A','C']),
        coalesce((p->>'prorratea')::BOOLEAN, TRUE), coalesce(nullif(p->>'base_dias', ''), 'calendario'),
        coalesce((p->>'incluye_combustible')::BOOLEAN, TRUE), nullif(btrim(p->>'alias_combustible'), ''),
        coalesce((p->>'incluye_recobros')::BOOLEAN, TRUE), nullif(btrim(p->>'contacto_nombre'), ''),
        nullif(lower(btrim(p->>'contacto_email')), ''), nullif(btrim(p->>'notas'), ''), auth.uid(), NOW())
    ON CONFLICT (contrato_id) DO UPDATE SET
        cod_aux = EXCLUDED.cod_aux, descuenta_indisponibilidad = EXCLUDED.descuenta_indisponibilidad,
        umbral_horas = EXCLUDED.umbral_horas, modo_umbral = EXCLUDED.modo_umbral,
        codigos_indisponible = EXCLUDED.codigos_indisponible, codigos_facturables = EXCLUDED.codigos_facturables,
        prorratea = EXCLUDED.prorratea, base_dias = EXCLUDED.base_dias, incluye_combustible = EXCLUDED.incluye_combustible,
        alias_combustible = EXCLUDED.alias_combustible, incluye_recobros = EXCLUDED.incluye_recobros,
        contacto_nombre = EXCLUDED.contacto_nombre, contacto_email = EXCLUDED.contacto_email, notas = EXCLUDED.notas,
        actualizado_por = auth.uid(), actualizado_at = NOW();
    SELECT to_jsonb(k) INTO v_despues FROM contrato_condicion k WHERE contrato_id = p_contrato_id;
    IF v_antes IS DISTINCT FROM v_despues THEN
        INSERT INTO contrato_condicion_historial (contrato_id, antes, despues) VALUES (p_contrato_id, v_antes, v_despues);
    END IF;
    RETURN jsonb_build_object('ok', TRUE);
END $$;

-- Importación inicial desde Excel: p_aplicar=false solo valida (vista previa).
CREATE OR REPLACE FUNCTION rpc_tarifas_importar(p_filas JSONB, p_aplicar BOOLEAN DEFAULT FALSE)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_f JSONB; v_i INTEGER := 0; v_err JSONB := '[]'::jsonb; v_ok JSONB := '[]'::jsonb;
    v_ctr UUID; v_act UUID; v_pat TEXT; v_msg TEXT;
BEGIN
    IF NOT fn_tarifas_puede_editar() THEN
        RAISE EXCEPTION 'Solo Comercial puede importar tarifas.' USING ERRCODE = '42501';
    END IF;
    IF jsonb_typeof(p_filas) <> 'array' OR jsonb_array_length(p_filas) > 500 THEN
        RAISE EXCEPTION 'Lote inválido (máximo 500 filas).' USING ERRCODE = '22023';
    END IF;
    FOR v_f IN SELECT * FROM jsonb_array_elements(p_filas) LOOP
        v_i := v_i + 1; v_act := NULL;
        SELECT id INTO v_ctr FROM contratos WHERE upper(btrim(codigo)) = upper(btrim(v_f->>'contrato')) LIMIT 1;
        IF v_ctr IS NULL THEN
            v_err := v_err || jsonb_build_object('fila', v_i, 'motivo', format('Contrato «%s» no existe', v_f->>'contrato'));
            CONTINUE;
        END IF;
        v_pat := upper(regexp_replace(coalesce(v_f->>'patente', ''), '[^A-Za-z0-9]', '', 'g'));
        IF v_pat <> '' THEN
            SELECT id INTO v_act FROM activos WHERE upper(regexp_replace(coalesce(patente, ''), '[^A-Za-z0-9]', '', 'g')) = v_pat
                                                 AND fecha_baja IS NULL LIMIT 1;
            IF v_act IS NULL THEN
                v_err := v_err || jsonb_build_object('fila', v_i, 'motivo', format('Patente «%s» no existe', v_f->>'patente'));
                CONTINUE;
            END IF;
        END IF;
        BEGIN
            PERFORM fn_tarifa_insertar(v_f || jsonb_build_object('contrato_id', v_ctr, 'activo_id', v_act));
            v_ok := v_ok || jsonb_build_object('fila', v_i);
        EXCEPTION WHEN OTHERS THEN
            GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
            v_err := v_err || jsonb_build_object('fila', v_i, 'motivo', v_msg);
        END;
    END LOOP;
    IF NOT p_aplicar OR jsonb_array_length(v_err) > 0 THEN
        -- Vista previa o con errores: no queda nada (todo o nada).
        RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = jsonb_build_object('validas', jsonb_array_length(v_ok), 'errores', v_err)::TEXT;
    END IF;
    RETURN jsonb_build_object('importadas', jsonb_array_length(v_ok), 'errores', v_err);
EXCEPTION WHEN SQLSTATE 'P0099' THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    RETURN (v_msg::JSONB) || jsonb_build_object('importadas', 0, 'vista_previa', NOT p_aplicar);
END $$;

-- ─── RPC: estados de pago ───────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION fn_ep_generar_uno(p_contrato UUID, p_periodo DATE, p_valor_uf NUMERIC)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_ep estado_pago%ROWTYPE;
BEGIN
    SELECT * INTO v_ep FROM estado_pago WHERE contrato_id = p_contrato AND periodo = p_periodo AND estado <> 'anulado' FOR UPDATE;
    IF FOUND THEN
        IF v_ep.estado NOT IN ('borrador','observado') THEN
            RAISE EXCEPTION 'El estado de pago de % ya está %: retírelo o anúlelo antes de regenerar.',
                to_char(p_periodo, 'MM-YYYY'), v_ep.estado USING ERRCODE = '22023';
        END IF;
        UPDATE estado_pago SET estado = 'borrador', valor_uf = coalesce(p_valor_uf, valor_uf), version = version + 1,
                               token_hash = NULL, token_vence = NULL
         WHERE id = v_ep.id;
        PERFORM fn_ep_construir(v_ep.id);
        PERFORM fn_ep_evento(v_ep.id, 'regenerado', format('Versión %s', v_ep.version + 1));
        RETURN v_ep.id;
    END IF;
    INSERT INTO estado_pago (contrato_id, periodo, valor_uf) VALUES (p_contrato, p_periodo, p_valor_uf) RETURNING * INTO v_ep;
    PERFORM fn_ep_construir(v_ep.id);
    PERFORM fn_ep_evento(v_ep.id, 'generado', NULL);
    RETURN v_ep.id;
END $$;
REVOKE ALL ON FUNCTION fn_ep_generar_uno(UUID, DATE, NUMERIC) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION rpc_estado_pago_generar(p_contrato_id UUID, p_periodo DATE, p_valor_uf NUMERIC DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id UUID;
BEGIN
    IF NOT fn_estado_pago_puede_gestionar() THEN
        RAISE EXCEPTION 'Sin permiso para generar estados de pago.' USING ERRCODE = '42501';
    END IF;
    IF p_periodo IS NULL THEN RAISE EXCEPTION 'Falta el mes.' USING ERRCODE = '22023'; END IF;
    v_id := fn_ep_generar_uno(p_contrato_id, date_trunc('month', p_periodo)::DATE, p_valor_uf);
    RETURN jsonb_build_object('id', v_id);
END $$;

-- Genera el mes para todos los contratos con tarifa; salta (sin fallar) los ya enviados/aprobados.
CREATE OR REPLACE FUNCTION rpc_estado_pago_generar_mes(p_periodo DATE, p_valor_uf NUMERIC DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_per DATE := date_trunc('month', p_periodo)::DATE; v_fin DATE; v_c RECORD;
    v_ok INTEGER := 0; v_saltados JSONB := '[]'::jsonb; v_msg TEXT;
BEGIN
    IF NOT fn_estado_pago_puede_gestionar() THEN
        RAISE EXCEPTION 'Sin permiso para generar estados de pago.' USING ERRCODE = '42501';
    END IF;
    v_fin := (v_per + INTERVAL '1 month - 1 day')::DATE;
    FOR v_c IN SELECT DISTINCT c.id, c.codigo FROM contratos c JOIN contrato_tarifa t ON t.contrato_id = c.id
                WHERE t.vigente_desde <= v_fin AND coalesce(t.vigente_hasta, v_fin) >= v_per ORDER BY c.codigo LOOP
        BEGIN
            PERFORM fn_ep_generar_uno(v_c.id, v_per, p_valor_uf);
            v_ok := v_ok + 1;
        EXCEPTION WHEN invalid_parameter_value THEN
            GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
            v_saltados := v_saltados || jsonb_build_object('contrato', v_c.codigo, 'motivo', v_msg);
        END;
    END LOOP;
    RETURN jsonb_build_object('generados', v_ok, 'saltados', v_saltados);
END $$;

CREATE OR REPLACE FUNCTION rpc_estado_pago_lista(p_periodo DATE)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_per DATE := date_trunc('month', p_periodo)::DATE; v_fin DATE;
BEGIN
    IF NOT fn_estado_pago_puede_ver() THEN
        RAISE EXCEPTION 'Sin permiso para ver los estados de pago.' USING ERRCODE = '42501';
    END IF;
    v_fin := (v_per + INTERVAL '1 month - 1 day')::DATE;
    RETURN jsonb_build_object(
        'puede_gestionar', fn_estado_pago_puede_gestionar(),
        'periodo', v_per,
        'estados', coalesce((
            SELECT jsonb_agg(jsonb_build_object(
                'id', e.id, 'contrato_id', e.contrato_id, 'contrato', c.codigo, 'contrato_nombre', c.nombre,
                'cliente', coalesce(e.cliente_nombre, c.cliente), 'cod_aux', e.cod_aux, 'estado', e.estado,
                'neto', e.neto, 'iva', e.iva, 'total', e.total, 'n_avisos', jsonb_array_length(e.avisos),
                'n_patentes', (SELECT count(DISTINCT patente) FROM estado_pago_linea l WHERE l.estado_pago_id = e.id AND l.patente IS NOT NULL),
                'enviado_at', e.enviado_at, 'token_vence', e.token_vence, 'visto_veces', e.visto_veces,
                'respondido_at', e.respondido_at, 'respuesta_nombre', e.respuesta_nombre,
                'exportado_at', e.exportado_at, 'folios_softland', e.folios_softland, 'facturado_monto', e.facturado_monto,
                'version', e.version, 'generado_at', e.generado_at) ORDER BY c.codigo)
              FROM estado_pago e JOIN contratos c ON c.id = e.contrato_id
             WHERE e.periodo = v_per AND e.estado <> 'anulado'), '[]'::jsonb),
        'sin_generar', coalesce((
            SELECT jsonb_agg(jsonb_build_object('contrato_id', c.id, 'contrato', c.codigo, 'cliente', c.cliente) ORDER BY c.codigo)
              FROM contratos c
             WHERE EXISTS (SELECT 1 FROM contrato_tarifa t WHERE t.contrato_id = c.id AND t.vigente_desde <= v_fin
                                                             AND coalesce(t.vigente_hasta, v_fin) >= v_per)
               AND NOT EXISTS (SELECT 1 FROM estado_pago e WHERE e.contrato_id = c.id AND e.periodo = v_per AND e.estado <> 'anulado')), '[]'::jsonb),
        'hay_tarifas_uf', EXISTS (SELECT 1 FROM contrato_tarifa t WHERE t.moneda = 'UF' AND t.vigente_desde <= v_fin
                                                                   AND coalesce(t.vigente_hasta, v_fin) >= v_per)
    );
END $$;

CREATE OR REPLACE FUNCTION rpc_estado_pago_detalle(p_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v JSONB;
BEGIN
    IF NOT fn_estado_pago_puede_ver() THEN
        RAISE EXCEPTION 'Sin permiso para ver los estados de pago.' USING ERRCODE = '42501';
    END IF;
    SELECT to_jsonb(e) - 'token_hash' || jsonb_build_object(
               'contrato', c.codigo, 'contrato_nombre', c.nombre, 'cliente', coalesce(e.cliente_nombre, c.cliente),
               'rut', (SELECT rut FROM softland_auxiliar WHERE cod_aux = e.cod_aux),
               'link_activo', e.token_hash IS NOT NULL AND e.estado = 'enviado' AND e.token_vence > NOW(),
               'contacto_nombre', k.contacto_nombre, 'contacto_email', k.contacto_email,
               'puede_gestionar', fn_estado_pago_puede_gestionar(),
               'lineas', coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.patente NULLS LAST, l.orden)
                                     FROM estado_pago_linea l WHERE l.estado_pago_id = e.id), '[]'::jsonb),
               'eventos', coalesce((SELECT jsonb_agg(jsonb_build_object('evento', v.evento, 'detalle', v.detalle,
                                                     'actor', v.actor_nombre, 'at', v.created_at) ORDER BY v.created_at DESC)
                                      FROM estado_pago_evento v WHERE v.estado_pago_id = e.id), '[]'::jsonb))
      INTO v
      FROM estado_pago e JOIN contratos c ON c.id = e.contrato_id
      LEFT JOIN contrato_condicion k ON k.contrato_id = e.contrato_id
     WHERE e.id = p_id;
    IF v IS NULL THEN RAISE EXCEPTION 'Estado de pago inexistente.' USING ERRCODE = '22023'; END IF;
    RETURN v;
END $$;

CREATE OR REPLACE FUNCTION fn_ep_editable(p_id UUID) RETURNS estado_pago
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v estado_pago%ROWTYPE;
BEGIN
    IF NOT fn_estado_pago_puede_gestionar() THEN
        RAISE EXCEPTION 'Sin permiso para modificar estados de pago.' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v FROM estado_pago WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Estado de pago inexistente.' USING ERRCODE = '22023'; END IF;
    IF v.estado NOT IN ('borrador','observado') THEN
        RAISE EXCEPTION 'Solo se modifica en borrador u observado (está %).', v.estado USING ERRCODE = '22023';
    END IF;
    RETURN v;
END $$;
REVOKE ALL ON FUNCTION fn_ep_editable(UUID) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION rpc_estado_pago_ajuste(p_id UUID, p_monto NUMERIC, p_motivo TEXT, p_activo_id UUID DEFAULT NULL,
                                                  p_glosa TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v estado_pago%ROWTYPE; v_a RECORD;
BEGIN
    v := fn_ep_editable(p_id);
    IF length(btrim(coalesce(p_motivo, ''))) < 5 THEN
        RAISE EXCEPTION 'Escriba el motivo del ajuste (lo verá el cliente).' USING ERRCODE = '22023';
    END IF;
    IF coalesce(p_monto, 0) = 0 THEN RAISE EXCEPTION 'El ajuste debe tener monto.' USING ERRCODE = '22023'; END IF;
    IF p_activo_id IS NOT NULL THEN
        SELECT id, patente, codigo INTO v_a FROM activos WHERE id = p_activo_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Equipo inexistente.' USING ERRCODE = '22023'; END IF;
    END IF;
    INSERT INTO estado_pago_linea (estado_pago_id, activo_id, patente, ceco, concepto, glosa, cantidad, unidad,
                                   precio_unitario, monto, motivo, automatica, orden, origen)
    VALUES (p_id, p_activo_id, v_a.patente, v_a.codigo, 'ajuste',
            coalesce(nullif(btrim(p_glosa), ''), CASE WHEN p_monto < 0 THEN 'Descuento' ELSE 'Cargo adicional' END),
            1, 'un', round(p_monto), round(p_monto), btrim(p_motivo), FALSE,
            1000 + (SELECT count(*) FROM estado_pago_linea WHERE estado_pago_id = p_id AND NOT automatica)::INTEGER,
            jsonb_build_object('por', fn_ep_actor()));
    PERFORM fn_ep_totales(p_id);
    PERFORM fn_ep_evento(p_id, 'ajuste', format('%s · %s', round(p_monto), btrim(p_motivo)));
    RETURN jsonb_build_object('ok', TRUE);
END $$;

CREATE OR REPLACE FUNCTION rpc_estado_pago_ajuste_quitar(p_linea_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_l estado_pago_linea%ROWTYPE; v estado_pago%ROWTYPE;
BEGIN
    SELECT * INTO v_l FROM estado_pago_linea WHERE id = p_linea_id;
    IF NOT FOUND OR v_l.automatica THEN
        RAISE EXCEPTION 'Solo se quitan ajustes manuales.' USING ERRCODE = '22023';
    END IF;
    v := fn_ep_editable(v_l.estado_pago_id);
    DELETE FROM estado_pago_linea WHERE id = p_linea_id;
    PERFORM fn_ep_totales(v_l.estado_pago_id);
    PERFORM fn_ep_evento(v_l.estado_pago_id, 'ajuste_quitado', format('%s · %s', v_l.monto, v_l.motivo));
    RETURN jsonb_build_object('ok', TRUE);
END $$;

-- Envía: crea el link (token aleatorio; se guarda solo su hash) y lo devuelve UNA vez.
CREATE OR REPLACE FUNCTION rpc_estado_pago_enviar(p_id UUID, p_dias INTEGER DEFAULT 15)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v estado_pago%ROWTYPE; v_token TEXT; v_vence TIMESTAMPTZ;
BEGIN
    IF NOT fn_estado_pago_puede_gestionar() THEN
        RAISE EXCEPTION 'Sin permiso para enviar estados de pago.' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v FROM estado_pago WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Estado de pago inexistente.' USING ERRCODE = '22023'; END IF;
    IF v.estado NOT IN ('borrador','observado','enviado') THEN
        RAISE EXCEPTION 'No se puede enviar un estado de pago %.', v.estado USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM estado_pago_linea WHERE estado_pago_id = p_id) THEN
        RAISE EXCEPTION 'El estado de pago no tiene líneas.' USING ERRCODE = '22023';
    END IF;
    v_token := replace(gen_random_uuid()::TEXT, '-', '') || replace(gen_random_uuid()::TEXT, '-', '');
    v_vence := NOW() + make_interval(days => greatest(1, least(coalesce(p_dias, 15), 60)));
    UPDATE estado_pago
       SET estado = 'enviado', token_hash = encode(extensions.digest(v_token, 'sha256'), 'hex'), token_vence = v_vence,
           enviado_at = NOW(), enviado_por = auth.uid(), respuesta_nombre = NULL, respuesta_comentario = NULL,
           respondido_at = NULL, respuesta_ip = NULL, respuesta_agente = NULL, updated_at = NOW()
     WHERE id = p_id;
    PERFORM fn_ep_evento(p_id, 'enviado', format('Link vigente hasta %s%s', to_char(v_vence AT TIME ZONE 'America/Santiago', 'DD-MM-YYYY'),
                                                 CASE WHEN v.estado = 'enviado' THEN ' (reemplaza el link anterior)' ELSE '' END));
    RETURN jsonb_build_object('token', v_token, 'vence', v_vence);
END $$;

-- Retira el envío (vuelve a borrador; el link deja de servir).
CREATE OR REPLACE FUNCTION rpc_estado_pago_retirar(p_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v estado_pago%ROWTYPE;
BEGIN
    IF NOT fn_estado_pago_puede_gestionar() THEN
        RAISE EXCEPTION 'Sin permiso.' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v FROM estado_pago WHERE id = p_id FOR UPDATE;
    IF NOT FOUND OR v.estado NOT IN ('enviado','observado') THEN
        RAISE EXCEPTION 'Solo se retira un estado de pago enviado u observado.' USING ERRCODE = '22023';
    END IF;
    UPDATE estado_pago SET estado = 'borrador', token_hash = NULL, token_vence = NULL, updated_at = NOW() WHERE id = p_id;
    PERFORM fn_ep_evento(p_id, 'retirado', 'Vuelve a borrador; el link quedó anulado');
    RETURN jsonb_build_object('ok', TRUE);
END $$;

CREATE OR REPLACE FUNCTION rpc_estado_pago_anular(p_id UUID, p_motivo TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v estado_pago%ROWTYPE;
BEGIN
    IF NOT fn_estado_pago_puede_gestionar() THEN
        RAISE EXCEPTION 'Sin permiso.' USING ERRCODE = '42501';
    END IF;
    IF length(btrim(coalesce(p_motivo, ''))) < 5 THEN RAISE EXCEPTION 'Escriba el motivo.' USING ERRCODE = '22023'; END IF;
    SELECT * INTO v FROM estado_pago WHERE id = p_id FOR UPDATE;
    IF NOT FOUND OR v.estado IN ('facturado','anulado') THEN
        RAISE EXCEPTION 'No se puede anular (está %).', coalesce(v.estado, 'inexistente') USING ERRCODE = '22023';
    END IF;
    UPDATE estado_pago SET estado = 'anulado', anulado_motivo = btrim(p_motivo), token_hash = NULL, token_vence = NULL,
                           updated_at = NOW() WHERE id = p_id;
    PERFORM fn_ep_evento(p_id, 'anulado', btrim(p_motivo));
    RETURN jsonb_build_object('ok', TRUE);
END $$;

-- ─── Link público (anon): SOLO el estado de pago de ese token ──────────────
CREATE OR REPLACE FUNCTION fn_ep_por_token(p_token TEXT) RETURNS estado_pago
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT * FROM estado_pago
     WHERE p_token ~ '^[0-9a-f]{64}$' AND token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
$$;
REVOKE ALL ON FUNCTION fn_ep_por_token(TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION rpc_estado_pago_publico(p_token TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v estado_pago%ROWTYPE; v_c contratos%ROWTYPE;
BEGIN
    v := fn_ep_por_token(p_token);
    IF v.id IS NULL THEN RETURN jsonb_build_object('ok', FALSE, 'motivo', 'no_existe'); END IF;
    IF v.estado = 'anulado' THEN RETURN jsonb_build_object('ok', FALSE, 'motivo', 'revocado'); END IF;
    IF v.estado = 'enviado' AND v.token_vence < NOW() THEN RETURN jsonb_build_object('ok', FALSE, 'motivo', 'vencido'); END IF;
    SELECT * INTO v_c FROM contratos WHERE id = v.contrato_id;
    IF v.estado = 'enviado' THEN
        UPDATE estado_pago SET visto_veces = visto_veces + 1, visto_at = NOW() WHERE id = v.id;
        IF v.visto_veces = 0 THEN PERFORM fn_ep_evento(v.id, 'visto', 'El cliente abrió el link', 'cliente'); END IF;
    END IF;
    RETURN jsonb_build_object(
        'ok', TRUE, 'estado', v.estado, 'periodo', v.periodo, 'cliente', coalesce(v.cliente_nombre, v_c.cliente),
        'contrato', v_c.codigo, 'contrato_nombre', v_c.nombre, 'valor_uf', v.valor_uf,
        'neto', v.neto, 'iva', v.iva, 'total', v.total, 'vence', v.token_vence,
        'respuesta', CASE WHEN v.respondido_at IS NOT NULL THEN jsonb_build_object(
            'estado', v.estado, 'nombre', v.respuesta_nombre, 'comentario', v.respuesta_comentario, 'at', v.respondido_at) END,
        'lineas', coalesce((SELECT jsonb_agg(jsonb_build_object(
                'patente', l.patente, 'concepto', l.concepto, 'glosa', l.glosa, 'cantidad', l.cantidad, 'unidad', l.unidad,
                'precio_unitario', l.precio_unitario, 'monto', l.monto, 'motivo', l.motivo,
                'desde', l.origen->>'desde', 'hasta', l.origen->>'hasta',
                'dias_codigo', l.origen->'dias_codigo', 'fechas_indisponibles', l.origen->'fechas_indisponibles')
                ORDER BY l.patente NULLS LAST, l.orden)
              FROM estado_pago_linea l WHERE l.estado_pago_id = v.id), '[]'::jsonb)
    );
END $$;

CREATE OR REPLACE FUNCTION rpc_estado_pago_responder(p_token TEXT, p_accion TEXT, p_nombre TEXT, p_comentario TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v estado_pago%ROWTYPE; v_h JSONB; v_ip TEXT; v_ag TEXT;
BEGIN
    v := fn_ep_por_token(p_token);
    IF v.id IS NULL OR v.estado <> 'enviado' THEN
        RAISE EXCEPTION 'Este link ya no admite respuesta.' USING ERRCODE = '22023';
    END IF;
    IF v.token_vence < NOW() THEN RAISE EXCEPTION 'Este link venció; pida uno nuevo.' USING ERRCODE = '22023'; END IF;
    IF p_accion NOT IN ('aprobar','observar') THEN RAISE EXCEPTION 'Acción inválida.' USING ERRCODE = '22023'; END IF;
    IF length(btrim(coalesce(p_nombre, ''))) < 3 THEN RAISE EXCEPTION 'Escriba su nombre y cargo.' USING ERRCODE = '22023'; END IF;
    IF p_accion = 'observar' AND length(btrim(coalesce(p_comentario, ''))) < 5 THEN
        RAISE EXCEPTION 'Escriba qué hay que corregir.' USING ERRCODE = '22023';
    END IF;
    BEGIN v_h := current_setting('request.headers', TRUE)::JSONB; EXCEPTION WHEN OTHERS THEN v_h := NULL; END;
    v_ip := left(btrim(split_part(coalesce(v_h->>'x-forwarded-for', v_h->>'x-real-ip', ''), ',', 1)), 64);
    v_ag := left(v_h->>'user-agent', 300);
    UPDATE estado_pago
       SET estado = CASE WHEN p_accion = 'aprobar' THEN 'aprobado' ELSE 'observado' END,
           respuesta_nombre = left(btrim(p_nombre), 120), respuesta_comentario = left(nullif(btrim(p_comentario), ''), 2000),
           respondido_at = NOW(), respuesta_ip = nullif(v_ip, ''), respuesta_agente = v_ag,
           aprobado_por_nombre = CASE WHEN p_accion = 'aprobar' THEN left(btrim(p_nombre), 120) END,
           aprobado_at = CASE WHEN p_accion = 'aprobar' THEN NOW() END, updated_at = NOW()
     WHERE id = v.id;
    PERFORM fn_ep_evento(v.id, CASE WHEN p_accion = 'aprobar' THEN 'aprobado' ELSE 'observado' END,
                         nullif(btrim(p_comentario), ''), left(btrim(p_nombre), 120) || ' (cliente)', nullif(v_ip, ''));
    RETURN jsonb_build_object('ok', TRUE, 'estado', CASE WHEN p_accion = 'aprobar' THEN 'aprobado' ELSE 'observado' END);
END $$;

-- ─── Archivo de carga para Softland (solo aprobados) ───────────────────────
CREATE OR REPLACE FUNCTION rpc_estado_pago_exportar(p_ids UUID[], p_fecha DATE DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_malo RECORD; v_filas JSONB;
BEGIN
    IF NOT fn_estado_pago_puede_gestionar() THEN
        RAISE EXCEPTION 'Sin permiso para exportar.' USING ERRCODE = '42501';
    END IF;
    SELECT e.id, c.codigo, e.estado, e.cod_aux INTO v_malo
      FROM estado_pago e JOIN contratos c ON c.id = e.contrato_id
     WHERE e.id = ANY (p_ids) AND (e.estado NOT IN ('aprobado','facturado') OR e.cod_aux IS NULL) LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION '%: %', v_malo.codigo,
            CASE WHEN v_malo.cod_aux IS NULL THEN 'falta el cliente Softland en las condiciones del contrato'
                 ELSE 'solo se exporta lo aprobado por el cliente (está ' || v_malo.estado || ')' END
            USING ERRCODE = '22023';
    END IF;
    WITH g AS (
        SELECT e.id AS ep, e.cod_aux, e.periodo, e.iva AS iva_ep, c.codigo AS contrato,
               coalesce(l.patente, '') AS patente, coalesce(l.ceco, '') AS ceco, sum(l.monto) AS neto
          FROM estado_pago e JOIN contratos c ON c.id = e.contrato_id
          JOIN estado_pago_linea l ON l.estado_pago_id = e.id
         WHERE e.id = ANY (p_ids)
         GROUP BY e.id, e.cod_aux, e.periodo, e.iva, c.codigo, coalesce(l.patente, ''), coalesce(l.ceco, '')
    ), r AS (
        SELECT g.*, round(g.neto * 0.19) AS iva_fila,
               row_number() OVER (PARTITION BY g.ep ORDER BY g.patente DESC) AS n_desde_fin
          FROM g
    ), x AS (
        -- La última fila absorbe el redondeo: la suma del IVA del archivo = IVA del estado de pago.
        SELECT r.*, CASE WHEN r.n_desde_fin = 1
                         THEN r.iva_fila + (r.iva_ep - sum(r.iva_fila) OVER (PARTITION BY r.ep)) ELSE r.iva_fila END AS iva
          FROM r
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object(
               'estado_pago_id', x.ep, 'cod_aux', x.cod_aux, 'rut', s.rut, 'cliente', s.nombre,
               'fecha', coalesce(p_fecha, CURRENT_DATE), 'periodo', x.periodo, 'contrato', x.contrato,
               'patente', nullif(x.patente, ''), 'ceco', nullif(x.ceco, ''),
               'glosa', btrim(format('Arriendo %s %s %s', to_char(x.periodo, 'MM-YYYY'), x.patente, x.contrato)),
               'neto', x.neto, 'iva', x.iva, 'total', x.neto + x.iva) ORDER BY x.contrato, x.patente), '[]'::jsonb)
      INTO v_filas
      FROM x LEFT JOIN softland_auxiliar s ON s.cod_aux = x.cod_aux;
    UPDATE estado_pago SET exportado_at = NOW(), exportado_por = auth.uid() WHERE id = ANY (p_ids);
    INSERT INTO estado_pago_evento (estado_pago_id, evento, detalle, actor_id, actor_nombre)
    SELECT id, 'exportado', 'Archivo de carga para Softland', auth.uid(), fn_ep_actor() FROM estado_pago WHERE id = ANY (p_ids);
    RETURN jsonb_build_object('filas', v_filas);
END $$;

-- ─── Conciliar con lo facturado en Softland ─────────────────────────────────
-- Por cliente (cod_aux) entre el 1° del mes y fin del mes siguiente:
--   1) una factura con el mismo total (±$2) → esa;
--   2) si no, las facturas cuyas patentes coinciden con las del estado de pago.
-- Marca «facturado» con los folios y deja la diferencia a la vista.
CREATE OR REPLACE FUNCTION rpc_estado_pago_conciliar(p_periodo DATE, p_marcar BOOLEAN DEFAULT TRUE)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_per DATE := date_trunc('month', p_periodo)::DATE; v_hasta DATE; v_e RECORD; v_folios BIGINT[]; v_monto NUMERIC;
    v_usados BIGINT[] := '{}'; v_marcados INTEGER := 0;
BEGIN
    IF NOT fn_estado_pago_puede_ver() THEN
        RAISE EXCEPTION 'Sin permiso para ver los estados de pago.' USING ERRCODE = '42501';
    END IF;
    IF p_marcar AND NOT fn_estado_pago_puede_gestionar() THEN
        RAISE EXCEPTION 'Sin permiso para marcar facturados.' USING ERRCODE = '42501';
    END IF;
    v_hasta := (v_per + INTERVAL '2 month - 1 day')::DATE;
    DROP TABLE IF EXISTS _ep_fact;
    CREATE TEMP TABLE _ep_fact ON COMMIT DROP AS
    SELECT d.cod_aux, d.folio, d.monto, d.emision,
           coalesce((SELECT array_agg(DISTINCT l.patente) FROM softland_cxc_linea l
                      WHERE l.tipo = 'F' AND l.folio = d.folio AND l.patente IS NOT NULL), '{}') AS patentes
      FROM v_cxc_documento d
     WHERE d.tipo IN ('V1','V2') AND d.emision BETWEEN v_per AND v_hasta
       AND d.cod_aux IN (SELECT cod_aux FROM contrato_condicion WHERE cod_aux IS NOT NULL);
    -- Folios ya tomados por otros estados de pago.
    SELECT coalesce(array_agg(f), '{}') INTO v_usados
      FROM estado_pago e, unnest(e.folios_softland) f WHERE e.estado <> 'anulado' AND e.periodo <> v_per;

    IF p_marcar THEN
        FOR v_e IN SELECT e.id, e.cod_aux, e.total,
                          (SELECT array_agg(DISTINCT upper(replace(l.patente, ' ', ''))) FROM estado_pago_linea l
                            WHERE l.estado_pago_id = e.id AND l.patente IS NOT NULL) AS patentes
                     FROM estado_pago e WHERE e.periodo = v_per AND e.estado = 'aprobado' AND e.cod_aux IS NOT NULL
                    ORDER BY e.total DESC
        LOOP
            SELECT array_agg(folio), sum(monto) INTO v_folios, v_monto FROM (
                SELECT folio, monto FROM _ep_fact
                 WHERE cod_aux = v_e.cod_aux AND abs(monto - v_e.total) <= 2 AND NOT (folio = ANY (v_usados))
                 ORDER BY emision LIMIT 1) z;
            IF v_folios IS NULL THEN
                SELECT array_agg(folio), sum(monto) INTO v_folios, v_monto FROM _ep_fact
                 WHERE cod_aux = v_e.cod_aux AND patentes && coalesce(v_e.patentes, '{}') AND NOT (folio = ANY (v_usados));
            END IF;
            IF v_folios IS NOT NULL THEN
                v_usados := v_usados || v_folios;
                UPDATE estado_pago SET estado = 'facturado', folios_softland = v_folios, folio_softland = v_folios[1],
                                       facturado_monto = v_monto, facturado_at = NOW(), updated_at = NOW()
                 WHERE id = v_e.id;
                PERFORM fn_ep_evento(v_e.id, 'facturado', format('Folio(s) %s · facturado %s', array_to_string(v_folios, ', '), v_monto));
                v_marcados := v_marcados + 1;
            END IF;
        END LOOP;
    END IF;

    RETURN jsonb_build_object(
        'marcados', v_marcados, 'desde', v_per, 'hasta', v_hasta,
        'estados', coalesce((SELECT jsonb_agg(jsonb_build_object(
                'id', e.id, 'contrato', c.codigo, 'cliente', coalesce(e.cliente_nombre, c.cliente), 'estado', e.estado,
                'total', e.total, 'facturado', e.facturado_monto, 'folios', e.folios_softland,
                'diferencia', coalesce(e.facturado_monto, 0) - e.total,
                'resultado', CASE WHEN e.estado <> 'facturado' THEN 'sin_factura'
                                  WHEN abs(e.facturado_monto - e.total) <= 2 THEN 'ok'
                                  WHEN e.facturado_monto < e.total THEN 'de_menos' ELSE 'de_mas' END) ORDER BY c.codigo)
              FROM estado_pago e JOIN contratos c ON c.id = e.contrato_id
             WHERE e.periodo = v_per AND e.estado IN ('aprobado','facturado')), '[]'::jsonb),
        'facturas_sin_estado', coalesce((SELECT jsonb_agg(jsonb_build_object(
                'cod_aux', f.cod_aux, 'cliente', s.nombre, 'folio', f.folio, 'monto', f.monto, 'emision', f.emision,
                'patentes', f.patentes) ORDER BY f.emision)
              FROM _ep_fact f LEFT JOIN softland_auxiliar s ON s.cod_aux = f.cod_aux
             WHERE NOT EXISTS (SELECT 1 FROM estado_pago e WHERE e.estado <> 'anulado' AND f.folio = ANY (e.folios_softland))), '[]'::jsonb)
    );
END $$;

-- ─── Grants ─────────────────────────────────────────────────────────────────
DO $$
DECLARE f TEXT;
BEGIN
    FOREACH f IN ARRAY ARRAY[
        'rpc_tarifas_panel()', 'rpc_tarifa_guardar(jsonb)', 'rpc_tarifa_cerrar(uuid, date, text)',
        'rpc_contrato_condicion_guardar(uuid, jsonb)', 'rpc_tarifas_importar(jsonb, boolean)',
        'rpc_estado_pago_generar(uuid, date, numeric)', 'rpc_estado_pago_generar_mes(date, numeric)',
        'rpc_estado_pago_lista(date)', 'rpc_estado_pago_detalle(uuid)',
        'rpc_estado_pago_ajuste(uuid, numeric, text, uuid, text)', 'rpc_estado_pago_ajuste_quitar(uuid)',
        'rpc_estado_pago_enviar(uuid, integer)', 'rpc_estado_pago_retirar(uuid)', 'rpc_estado_pago_anular(uuid, text)',
        'rpc_estado_pago_exportar(uuid[], date)', 'rpc_estado_pago_conciliar(date, boolean)'
    ] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
    END LOOP;
END $$;
REVOKE ALL ON FUNCTION rpc_estado_pago_publico(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION rpc_estado_pago_responder(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rpc_estado_pago_publico(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION rpc_estado_pago_responder(TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;
REVOKE ALL ON FUNCTION fn_edf_completar_contrato() FROM PUBLIC, anon, authenticated;

COMMIT;
