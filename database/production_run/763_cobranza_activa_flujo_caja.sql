-- ============================================================================
-- SICOM-ICEO | 763 — Cobranza activa y flujo de caja proyectado
-- ============================================================================
-- Fase 2 de finanzas (05-12-2026). Sobre la cartera que ya se lee de Softland
-- (MIG730-731, v_cxc_documento) se agrega lo que hace la cobranza de verdad:
--
--   · cobranza_gestion      cada llamada, correo, WhatsApp, nota o promesa,
--                           con quién la hizo y sobre qué factura (opcional).
--   · cobranza_promesa      «pago el viernes $X». Se marca CUMPLIDA SOLA cuando
--                           Softland muestra el pago (trigger sobre la carga de
--                           softland_cxc_mov) e INCUMPLIDA si pasa la fecha más
--                           un día de gracia (la carga es diaria) sin pago.
--                           Un cliente tiene a lo más UNA promesa pendiente: la
--                           nueva reemplaza a la anterior (así un pago no se
--                           cuenta dos veces).
--   · cobranza_contacto     contactos de pago extra por cliente (los que no
--                           tienen correo en Softland).
--   · cobranza_recordatorio_config  escalera de recordatorios por cliente
--                           (p. ej. -3, +1, +15, +30 días del vencimiento).
--                           APAGADA y bloqueada: ningún proceso envía correos a
--                           clientes. El dueño debe aprobar antes de activarla.
--
-- Lecturas (todas exigen fn_finanzas_puede_ver):
--   rpc_cobranza_hoy()            a quién llamar hoy + promesas del día e incumplidas
--   rpc_cobranza_ficha(cod_aux)   ficha 360 del cliente (DSO, días de pago, tendencia…)
--   rpc_cobranza_dso()            DSO global y por cliente, con la serie mensual
--   rpc_cobranza_flujo_caja(n)    cobros esperados por semana (8-12) + lo «en riesgo»
-- Escrituras (exigen permiso finanzas/create, fn_cobranza_puede_gestionar):
--   rpc_cobranza_registrar_gestion, rpc_cobranza_registrar_promesa,
--   rpc_cobranza_anular_promesa, rpc_cobranza_contacto_guardar,
--   rpc_cobranza_contacto_desactivar, rpc_cobranza_recordatorio_guardar
--
-- SICOM sigue SIN escribir en Softland. Seguridad (MIG760): tablas con RLS
-- (lectura solo con fn_finanzas_puede_ver), nada para anon, escrituras solo por
-- RPC SECURITY DEFINER con search_path fijo.
-- ADITIVA. No modifica datos existentes.
-- ============================================================================

BEGIN;

-- ############################################################################
-- 1. TABLAS
-- ############################################################################

CREATE TABLE IF NOT EXISTS cobranza_contacto (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    cod_aux     VARCHAR(20) NOT NULL,
    nombre      TEXT NOT NULL CHECK (length(btrim(nombre)) BETWEEN 2 AND 120),
    correo      TEXT CHECK (correo IS NULL OR correo ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
    telefono    TEXT CHECK (telefono IS NULL OR length(telefono) <= 30),
    rol         TEXT NOT NULL DEFAULT 'pagos' CHECK (rol IN ('pagos', 'contabilidad', 'gerencia', 'otro')),
    activo      BOOLEAN NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by  UUID DEFAULT auth.uid(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (correo IS NOT NULL OR telefono IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_cobranza_contacto_cliente ON cobranza_contacto (cod_aux) WHERE activo;
COMMENT ON TABLE cobranza_contacto IS 'Contactos de pago extra por cliente (Softland no tiene correo de todos). MIG763.';

CREATE TABLE IF NOT EXISTS cobranza_gestion (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    cod_aux     VARCHAR(20) NOT NULL,
    folio       BIGINT,                         -- factura (opcional)
    tipo        TEXT NOT NULL CHECK (tipo IN ('llamada', 'correo', 'whatsapp', 'nota', 'promesa')),
    fecha       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    texto       TEXT NOT NULL CHECK (length(btrim(texto)) BETWEEN 1 AND 2000),
    contacto_id UUID REFERENCES cobranza_contacto(id) ON DELETE SET NULL,
    automatica  BOOLEAN NOT NULL DEFAULT FALSE, -- la escribió el sistema (promesa cumplida/incumplida)
    created_by  UUID DEFAULT auth.uid(),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cobranza_gestion_cliente ON cobranza_gestion (cod_aux, fecha DESC);
COMMENT ON TABLE cobranza_gestion IS 'Bitácora de cobranza: llamadas, correos, WhatsApp, notas y promesas por cliente. MIG763.';

CREATE TABLE IF NOT EXISTS cobranza_promesa (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    cod_aux             VARCHAR(20) NOT NULL,
    gestion_id          UUID REFERENCES cobranza_gestion(id) ON DELETE SET NULL,
    monto               NUMERIC(16,0) NOT NULL CHECK (monto > 0),
    fecha_comprometida  DATE NOT NULL,
    folios              BIGINT[],              -- facturas que cubre; NULL = las más antiguas
    estado              TEXT NOT NULL DEFAULT 'pendiente'
                        CHECK (estado IN ('pendiente', 'cumplida', 'incumplida', 'reemplazada', 'anulada')),
    pagado_detectado    NUMERIC(16,0) NOT NULL DEFAULT 0,
    cumplida_at         TIMESTAMPTZ,
    cumplida_tarde      BOOLEAN NOT NULL DEFAULT FALSE,
    cerrada_motivo      TEXT,
    created_by          UUID DEFAULT auth.uid(),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Una sola promesa pendiente por cliente: la nueva reemplaza a la anterior.
CREATE UNIQUE INDEX IF NOT EXISTS uq_cobranza_promesa_pendiente ON cobranza_promesa (cod_aux) WHERE estado = 'pendiente';
CREATE INDEX IF NOT EXISTS idx_cobranza_promesa_estado ON cobranza_promesa (estado, fecha_comprometida);
COMMENT ON TABLE cobranza_promesa IS
    'Promesas de pago. Cumplida sola cuando softland_cxc_mov muestra el pago (≥ 99 % del monto); incumplida al día siguiente de la fecha sin pago. MIG763.';

CREATE TABLE IF NOT EXISTS cobranza_recordatorio_config (
    cod_aux     VARCHAR(20) PRIMARY KEY,
    -- APAGADO por defecto y bloqueado por la RPC hasta que el dueño apruebe.
    activo      BOOLEAN NOT NULL DEFAULT FALSE,
    escalera    INTEGER[] NOT NULL DEFAULT '{-3,1,15,30}',
    canal       TEXT NOT NULL DEFAULT 'correo' CHECK (canal IN ('correo')),
    updated_by  UUID DEFAULT auth.uid(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE cobranza_recordatorio_config IS
    'Escalera de recordatorios por cliente (días respecto del vencimiento). APAGADA: no hay envío automático a clientes; activar requiere aprobación del dueño. MIG763.';

-- Seguridad: RLS, lectura solo con permiso de finanzas, nada para anon.
ALTER TABLE cobranza_contacto            ENABLE ROW LEVEL SECURITY;
ALTER TABLE cobranza_gestion             ENABLE ROW LEVEL SECURITY;
ALTER TABLE cobranza_promesa             ENABLE ROW LEVEL SECURITY;
ALTER TABLE cobranza_recordatorio_config ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON cobranza_contacto, cobranza_gestion, cobranza_promesa, cobranza_recordatorio_config FROM anon, authenticated, PUBLIC;
GRANT SELECT ON cobranza_contacto, cobranza_gestion, cobranza_promesa, cobranza_recordatorio_config TO authenticated;

DROP POLICY IF EXISTS cobranza_contacto_leer ON cobranza_contacto;
CREATE POLICY cobranza_contacto_leer ON cobranza_contacto FOR SELECT TO authenticated USING (fn_finanzas_puede_ver());
DROP POLICY IF EXISTS cobranza_gestion_leer ON cobranza_gestion;
CREATE POLICY cobranza_gestion_leer ON cobranza_gestion FOR SELECT TO authenticated USING (fn_finanzas_puede_ver());
DROP POLICY IF EXISTS cobranza_promesa_leer ON cobranza_promesa;
CREATE POLICY cobranza_promesa_leer ON cobranza_promesa FOR SELECT TO authenticated USING (fn_finanzas_puede_ver());
DROP POLICY IF EXISTS cobranza_recordatorio_leer ON cobranza_recordatorio_config;
CREATE POLICY cobranza_recordatorio_leer ON cobranza_recordatorio_config FOR SELECT TO authenticated USING (fn_finanzas_puede_ver());
-- Sin políticas de escritura: solo por las RPC de abajo.


-- ############################################################################
-- 2. PERMISOS Y UTILIDADES
-- ############################################################################

-- Registrar gestiones/promesas: permiso finanzas/create (mismos roles por defecto
-- que la lectura; se puede dar a otra persona con usuario_permisos_extra).
CREATE OR REPLACE FUNCTION fn_cobranza_puede_gestionar()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT fn_tiene_permiso_modulo('finanzas', 'create', ARRAY['administrador','gerencia','subgerente_operaciones']);
$$;
REVOKE ALL ON FUNCTION fn_cobranza_puede_gestionar() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION fn_cobranza_puede_gestionar() TO authenticated;

-- Monto en pesos chilenos para los textos de la bitácora: $1.234.567
CREATE OR REPLACE FUNCTION fn_cobranza_clp(p NUMERIC)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT '$' || replace(to_char(round(coalesce(p, 0)), 'FM999,999,999,999,990'), ',', '.');
$$;

CREATE OR REPLACE FUNCTION fn_cobranza_hoy()
RETURNS DATE LANGUAGE sql STABLE SET search_path = public AS $$
    SELECT (NOW() AT TIME ZONE 'America/Santiago')::DATE;
$$;

-- DSO a una fecha: cuentas por cobrar a esa fecha / ventas de los últimos
-- N días × N (N = 90, o los días desde el 01-01-2026 si son menos).
-- Solo facturas V1/V2 emitidas desde 2026 (misma cartera que v_cxc_documento).
CREATE OR REPLACE FUNCTION fn_cobranza_dso_al(p_fecha DATE, p_cod_aux TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    WITH docs AS (
        SELECT cod_aux, tip_ref, num_ref, min(fecha) FILTER (WHERE ttd_cod = tip_ref) AS emision
          FROM softland_cxc_mov
         WHERE tip_ref IN ('V1', 'V2') AND (p_cod_aux IS NULL OR cod_aux = p_cod_aux)
         GROUP BY cod_aux, tip_ref, num_ref
        HAVING min(fecha) FILTER (WHERE ttd_cod = tip_ref) BETWEEN DATE '2026-01-01' AND p_fecha
    ), dias AS (
        SELECT least(90, p_fecha - DATE '2026-01-01' + 1) AS n
    ), x AS (
        SELECT
            coalesce(sum(m.debe - m.haber) FILTER (
                WHERE CASE WHEN m.ttd_cod = m.tip_ref THEN m.fecha ELSE coalesce(m.cpb_fec, m.fecha) END <= p_fecha), 0) AS cxc,
            coalesce(sum(m.debe) FILTER (
                WHERE m.ttd_cod = m.tip_ref AND m.fecha BETWEEN p_fecha - ((SELECT n FROM dias) - 1) AND p_fecha), 0) AS ventas
          FROM softland_cxc_mov m
          JOIN docs d ON (d.cod_aux, d.tip_ref, d.num_ref) = (m.cod_aux, m.tip_ref, m.num_ref)
    )
    SELECT jsonb_build_object(
        'fecha', p_fecha, 'cxc', round(cxc), 'ventas', round(ventas), 'dias_ventana', (SELECT n FROM dias),
        'dso', CASE WHEN ventas > 0 THEN round(greatest(cxc, 0) / ventas * (SELECT n FROM dias)) END)
      FROM x;
$$;
REVOKE ALL ON FUNCTION fn_cobranza_dso_al(DATE, TEXT) FROM PUBLIC, anon, authenticated;

-- Serie mensual del DSO (cierre de cada mes desde marzo; el mes en curso, a hoy).
CREATE OR REPLACE FUNCTION fn_cobranza_dso_serie(p_cod_aux TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT coalesce(jsonb_agg(fn_cobranza_dso_al(f, p_cod_aux) || jsonb_build_object('mes', to_char(f, 'YYYY-MM')) ORDER BY f), '[]')
      FROM (
        SELECT least((date_trunc('month', g) + INTERVAL '1 month - 1 day')::DATE, fn_cobranza_hoy()) AS f
          FROM generate_series(DATE '2026-03-01', date_trunc('month', fn_cobranza_hoy()::TIMESTAMP), INTERVAL '1 month') g
      ) s;
$$;
REVOKE ALL ON FUNCTION fn_cobranza_dso_serie(TEXT) FROM PUBLIC, anon, authenticated;

-- Días reales de pago de un cliente: promedio 2026, últimos 90 días, serie por
-- mes de pago (6 meses) y tendencia (comparación últimos 90 vs 90 anteriores).
CREATE OR REPLACE FUNCTION fn_cobranza_dias_pago(p_cod_aux TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    WITH d AS (
        SELECT dias_pago, ultimo_pago FROM v_cxc_documento
         WHERE dias_pago IS NOT NULL AND (p_cod_aux IS NULL OR cod_aux = p_cod_aux)
    ), r AS (
        SELECT round(avg(dias_pago)::NUMERIC, 1) AS prom,
               count(*) AS n,
               round(avg(dias_pago) FILTER (WHERE ultimo_pago > fn_cobranza_hoy() - 90)::NUMERIC, 1) AS ult90,
               count(*) FILTER (WHERE ultimo_pago > fn_cobranza_hoy() - 90) AS n_ult90,
               round(avg(dias_pago) FILTER (WHERE ultimo_pago <= fn_cobranza_hoy() - 90
                                              AND ultimo_pago > fn_cobranza_hoy() - 180)::NUMERIC, 1) AS prev90
          FROM d
    )
    SELECT jsonb_build_object(
        'promedio', r.prom, 'n', r.n, 'ult90', r.ult90, 'n_ult90', r.n_ult90, 'prev90', r.prev90,
        'tendencia', CASE WHEN r.ult90 IS NULL OR r.prev90 IS NULL THEN 'sin_datos'
                          WHEN r.ult90 <= r.prev90 - 5 THEN 'mejora'
                          WHEN r.ult90 >= r.prev90 + 5 THEN 'empeora'
                          ELSE 'estable' END,
        'serie', (SELECT coalesce(jsonb_agg(jsonb_build_object('mes', mes, 'dias', dias, 'n', n) ORDER BY mes), '[]') FROM (
                    SELECT to_char(ultimo_pago, 'YYYY-MM') AS mes, round(avg(dias_pago)::NUMERIC, 1) AS dias, count(*) AS n
                      FROM d WHERE ultimo_pago >= (date_trunc('month', fn_cobranza_hoy()::TIMESTAMP) - INTERVAL '5 months')::DATE
                     GROUP BY 1) s))
      FROM r;
$$;
REVOKE ALL ON FUNCTION fn_cobranza_dias_pago(TEXT) FROM PUBLIC, anon, authenticated;


-- ############################################################################
-- 3. PROMESAS: CUMPLIDA / INCUMPLIDA SOLAS
-- ############################################################################

-- Pagos detectados para una promesa: abonos (no notas de crédito) a facturas
-- del cliente, con fecha desde el día en que se hizo la promesa; si la promesa
-- nombra facturas, solo a esas.
CREATE OR REPLACE FUNCTION fn_cobranza_pagado_desde(p_cod_aux TEXT, p_desde DATE, p_folios BIGINT[])
RETURNS NUMERIC LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT coalesce(round(sum(haber - debe)), 0)
      FROM softland_cxc_mov
     WHERE cod_aux = p_cod_aux AND tip_ref IN ('V1', 'V2')
       AND ttd_cod <> tip_ref AND ttd_cod <> 'NC'
       AND coalesce(cpb_fec, fecha) >= p_desde
       AND (p_folios IS NULL OR num_ref = ANY(p_folios));
$$;
REVOKE ALL ON FUNCTION fn_cobranza_pagado_desde(TEXT, DATE, BIGINT[]) FROM PUBLIC, anon, authenticated;

-- Revisa las promesas abiertas contra la cartera:
--   · pagado ≥ 99 % del monto → cumplida (tarde si ya estaba incumplida).
--   · pasó la fecha + 1 día de gracia (la carga de Softland es diaria) → incumplida.
-- Deja una gestión automática en la bitácora del cliente. Devuelve cuántas cambió.
CREATE OR REPLACE FUNCTION fn_cobranza_evaluar_promesas()
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    p RECORD; v_pagado NUMERIC; v_n INTEGER := 0; v_hoy DATE := fn_cobranza_hoy();
BEGIN
    FOR p IN
        SELECT c.* FROM cobranza_promesa c
         WHERE c.estado = 'pendiente'
            OR (c.estado = 'incumplida' AND c.fecha_comprometida > v_hoy - 45
                AND NOT EXISTS (SELECT 1 FROM cobranza_promesa n
                                 WHERE n.cod_aux = c.cod_aux AND n.created_at > c.created_at
                                   AND n.estado IN ('pendiente', 'cumplida', 'incumplida')))
         FOR UPDATE
    LOOP
        v_pagado := fn_cobranza_pagado_desde(p.cod_aux, (p.created_at AT TIME ZONE 'America/Santiago')::DATE, p.folios);
        IF v_pagado >= p.monto * 0.99 THEN
            UPDATE cobranza_promesa
               SET estado = 'cumplida', pagado_detectado = v_pagado, cumplida_at = NOW(),
                   cumplida_tarde = (p.estado = 'incumplida' OR v_hoy > p.fecha_comprometida + 1), updated_at = NOW()
             WHERE id = p.id;
            INSERT INTO cobranza_gestion (cod_aux, tipo, texto, automatica, created_by)
            VALUES (p.cod_aux, 'nota',
                    format('Promesa cumplida%s: Softland muestra pagos por %s (prometido %s para el %s).',
                           CASE WHEN p.estado = 'incumplida' OR v_hoy > p.fecha_comprometida + 1 THEN ' con atraso' ELSE '' END,
                           fn_cobranza_clp(v_pagado), fn_cobranza_clp(p.monto),
                           to_char(p.fecha_comprometida, 'DD-MM-YYYY')),
                    TRUE, NULL);
            v_n := v_n + 1;
        ELSIF p.estado = 'pendiente' AND v_hoy > p.fecha_comprometida + 1 THEN
            UPDATE cobranza_promesa
               SET estado = 'incumplida', pagado_detectado = v_pagado, updated_at = NOW()
             WHERE id = p.id;
            INSERT INTO cobranza_gestion (cod_aux, tipo, texto, automatica, created_by)
            VALUES (p.cod_aux, 'nota',
                    format('Promesa incumplida: venció el %s y Softland muestra %s de %s prometidos.',
                           to_char(p.fecha_comprometida, 'DD-MM-YYYY'),
                           fn_cobranza_clp(v_pagado), fn_cobranza_clp(p.monto)),
                    TRUE, NULL);
            v_n := v_n + 1;
        ELSIF v_pagado <> p.pagado_detectado THEN
            UPDATE cobranza_promesa SET pagado_detectado = v_pagado, updated_at = NOW() WHERE id = p.id;
        END IF;
    END LOOP;
    RETURN v_n;
END $$;
REVOKE ALL ON FUNCTION fn_cobranza_evaluar_promesas() FROM PUBLIC, anon, authenticated;

-- Cada carga de Softland revisa las promesas. Nunca bloquea la carga.
CREATE OR REPLACE FUNCTION fn_trg_cobranza_promesas_tras_carga()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    BEGIN
        PERFORM fn_cobranza_evaluar_promesas();
    EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'cobranza: no se pudieron evaluar las promesas: %', SQLERRM;
    END;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION fn_trg_cobranza_promesas_tras_carga() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_cobranza_promesas_tras_carga ON softland_cxc_mov;
CREATE TRIGGER trg_cobranza_promesas_tras_carga
    AFTER INSERT OR UPDATE ON softland_cxc_mov
    FOR EACH STATEMENT EXECUTE FUNCTION fn_trg_cobranza_promesas_tras_carga();


-- ############################################################################
-- 4. ESCRITURA (RPC con permiso)
-- ############################################################################

CREATE OR REPLACE FUNCTION fn_cobranza_exigir_gestion(p_cod_aux TEXT)
RETURNS VOID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NOT fn_cobranza_puede_gestionar() THEN
        RAISE EXCEPTION 'Sin permiso para registrar cobranza.' USING ERRCODE = '42501';
    END IF;
    IF p_cod_aux IS NULL OR NOT EXISTS (SELECT 1 FROM softland_auxiliar WHERE cod_aux = p_cod_aux)
       AND NOT EXISTS (SELECT 1 FROM softland_cxc_mov WHERE cod_aux = p_cod_aux) THEN
        RAISE EXCEPTION 'Cliente % no existe en la cartera de Softland.', coalesce(p_cod_aux, '(vacío)') USING ERRCODE = '22023';
    END IF;
END $$;
REVOKE ALL ON FUNCTION fn_cobranza_exigir_gestion(TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION rpc_cobranza_registrar_gestion(
    p_cod_aux TEXT, p_tipo TEXT, p_texto TEXT, p_folio BIGINT DEFAULT NULL, p_contacto_id UUID DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id UUID;
BEGIN
    PERFORM fn_cobranza_exigir_gestion(p_cod_aux);
    IF p_tipo NOT IN ('llamada', 'correo', 'whatsapp', 'nota') THEN
        RAISE EXCEPTION 'Tipo de gestión inválido: % (la promesa va con su propio botón).', p_tipo USING ERRCODE = '22023';
    END IF;
    IF coalesce(length(btrim(p_texto)), 0) = 0 THEN
        RAISE EXCEPTION 'Escriba qué pasó en la gestión.' USING ERRCODE = '22023';
    END IF;
    IF p_contacto_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM cobranza_contacto WHERE id = p_contacto_id AND cod_aux = p_cod_aux) THEN
        RAISE EXCEPTION 'El contacto no es de este cliente.' USING ERRCODE = '22023';
    END IF;
    INSERT INTO cobranza_gestion (cod_aux, folio, tipo, texto, contacto_id)
    VALUES (p_cod_aux, p_folio, p_tipo, left(btrim(p_texto), 2000), p_contacto_id)
    RETURNING id INTO v_id;
    RETURN jsonb_build_object('gestion_id', v_id);
END $$;
REVOKE ALL ON FUNCTION rpc_cobranza_registrar_gestion(TEXT, TEXT, TEXT, BIGINT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_cobranza_registrar_gestion(TEXT, TEXT, TEXT, BIGINT, UUID) TO authenticated;

-- Promesa de pago: deja la gestión (tipo promesa) y la promesa. Si el cliente ya
-- tenía una pendiente, queda «reemplazada».
CREATE OR REPLACE FUNCTION rpc_cobranza_registrar_promesa(
    p_cod_aux TEXT, p_monto NUMERIC, p_fecha DATE, p_texto TEXT DEFAULT NULL,
    p_folios BIGINT[] DEFAULT NULL, p_canal TEXT DEFAULT 'llamada')
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_g UUID; v_p UUID; v_deuda NUMERIC; v_hoy DATE := fn_cobranza_hoy(); v_reempl INTEGER := 0;
    v_folios BIGINT[] := CASE WHEN cardinality(p_folios) > 0 THEN p_folios END;
BEGIN
    PERFORM fn_cobranza_exigir_gestion(p_cod_aux);
    IF p_monto IS NULL OR p_monto <= 0 THEN
        RAISE EXCEPTION 'El monto prometido debe ser mayor que cero.' USING ERRCODE = '22023';
    END IF;
    IF p_fecha IS NULL OR p_fecha < v_hoy OR p_fecha > v_hoy + 180 THEN
        RAISE EXCEPTION 'La fecha comprometida debe ser entre hoy y 180 días más.' USING ERRCODE = '22023';
    END IF;
    IF p_canal NOT IN ('llamada', 'correo', 'whatsapp', 'nota') THEN
        RAISE EXCEPTION 'Canal inválido: %', p_canal USING ERRCODE = '22023';
    END IF;
    SELECT coalesce(sum(saldo), 0) INTO v_deuda FROM v_cxc_documento
     WHERE cod_aux = p_cod_aux AND saldo > 0 AND (v_folios IS NULL OR folio = ANY(v_folios));
    IF v_deuda <= 0 THEN
        RAISE EXCEPTION 'El cliente no tiene facturas abiertas%.', CASE WHEN v_folios IS NULL THEN '' ELSE ' en esos folios' END USING ERRCODE = '22023';
    END IF;
    IF round(p_monto) > v_deuda THEN
        RAISE EXCEPTION 'El monto prometido (%) supera lo que debe (%).',
            fn_cobranza_clp(p_monto), fn_cobranza_clp(v_deuda) USING ERRCODE = '22023';
    END IF;

    UPDATE cobranza_promesa SET estado = 'reemplazada', cerrada_motivo = 'Nueva promesa', updated_at = NOW()
     WHERE cod_aux = p_cod_aux AND estado = 'pendiente';
    GET DIAGNOSTICS v_reempl = ROW_COUNT;

    INSERT INTO cobranza_gestion (cod_aux, folio, tipo, texto)
    VALUES (p_cod_aux, CASE WHEN cardinality(v_folios) = 1 THEN v_folios[1] END, 'promesa',
            left(format('Promete pagar %s el %s (%s).%s',
                        fn_cobranza_clp(p_monto), to_char(p_fecha, 'DD-MM-YYYY'), p_canal,
                        CASE WHEN coalesce(btrim(p_texto), '') = '' THEN '' ELSE ' ' || btrim(p_texto) END), 2000))
    RETURNING id INTO v_g;

    INSERT INTO cobranza_promesa (cod_aux, gestion_id, monto, fecha_comprometida, folios)
    VALUES (p_cod_aux, v_g, round(p_monto), p_fecha, v_folios)
    RETURNING id INTO v_p;

    RETURN jsonb_build_object('gestion_id', v_g, 'promesa_id', v_p, 'reemplazadas', v_reempl);
END $$;
REVOKE ALL ON FUNCTION rpc_cobranza_registrar_promesa(TEXT, NUMERIC, DATE, TEXT, BIGINT[], TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_cobranza_registrar_promesa(TEXT, NUMERIC, DATE, TEXT, BIGINT[], TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION rpc_cobranza_anular_promesa(p_id UUID, p_motivo TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_cod TEXT;
BEGIN
    SELECT cod_aux INTO v_cod FROM cobranza_promesa WHERE id = p_id AND estado = 'pendiente';
    IF v_cod IS NULL THEN
        RAISE EXCEPTION 'La promesa no existe o ya está cerrada.' USING ERRCODE = '22023';
    END IF;
    PERFORM fn_cobranza_exigir_gestion(v_cod);
    IF coalesce(length(btrim(p_motivo)), 0) < 3 THEN
        RAISE EXCEPTION 'Escriba por qué se anula la promesa.' USING ERRCODE = '22023';
    END IF;
    UPDATE cobranza_promesa SET estado = 'anulada', cerrada_motivo = left(btrim(p_motivo), 500), updated_at = NOW()
     WHERE id = p_id;
    INSERT INTO cobranza_gestion (cod_aux, tipo, texto) VALUES (v_cod, 'nota', left('Promesa anulada: ' || btrim(p_motivo), 2000));
    RETURN jsonb_build_object('ok', TRUE);
END $$;
REVOKE ALL ON FUNCTION rpc_cobranza_anular_promesa(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_cobranza_anular_promesa(UUID, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION rpc_cobranza_contacto_guardar(
    p_cod_aux TEXT, p_nombre TEXT, p_correo TEXT DEFAULT NULL, p_telefono TEXT DEFAULT NULL,
    p_rol TEXT DEFAULT 'pagos', p_id UUID DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_id UUID;
    v_correo TEXT := nullif(lower(btrim(p_correo)), '');
    v_tel TEXT := nullif(btrim(p_telefono), '');
BEGIN
    PERFORM fn_cobranza_exigir_gestion(p_cod_aux);
    IF v_correo IS NULL AND v_tel IS NULL THEN
        RAISE EXCEPTION 'Indique un correo o un teléfono.' USING ERRCODE = '22023';
    END IF;
    IF v_correo IS NOT NULL AND v_correo !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
        RAISE EXCEPTION 'El correo no es válido.' USING ERRCODE = '22023';
    END IF;
    IF p_id IS NULL THEN
        INSERT INTO cobranza_contacto (cod_aux, nombre, correo, telefono, rol)
        VALUES (p_cod_aux, btrim(p_nombre), v_correo, v_tel, coalesce(p_rol, 'pagos'))
        RETURNING id INTO v_id;
    ELSE
        UPDATE cobranza_contacto
           SET nombre = btrim(p_nombre), correo = v_correo, telefono = v_tel, rol = coalesce(p_rol, 'pagos'), updated_at = NOW()
         WHERE id = p_id AND cod_aux = p_cod_aux
        RETURNING id INTO v_id;
        IF v_id IS NULL THEN RAISE EXCEPTION 'El contacto no es de este cliente.' USING ERRCODE = '22023'; END IF;
    END IF;
    RETURN jsonb_build_object('contacto_id', v_id);
END $$;
REVOKE ALL ON FUNCTION rpc_cobranza_contacto_guardar(TEXT, TEXT, TEXT, TEXT, TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_cobranza_contacto_guardar(TEXT, TEXT, TEXT, TEXT, TEXT, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION rpc_cobranza_contacto_desactivar(p_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_cod TEXT;
BEGIN
    SELECT cod_aux INTO v_cod FROM cobranza_contacto WHERE id = p_id;
    IF v_cod IS NULL THEN RAISE EXCEPTION 'El contacto no existe.' USING ERRCODE = '22023'; END IF;
    PERFORM fn_cobranza_exigir_gestion(v_cod);
    UPDATE cobranza_contacto SET activo = FALSE, updated_at = NOW() WHERE id = p_id;
    RETURN jsonb_build_object('ok', TRUE);
END $$;
REVOKE ALL ON FUNCTION rpc_cobranza_contacto_desactivar(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_cobranza_contacto_desactivar(UUID) TO authenticated;

-- Escalera de recordatorios. Se puede dejar configurada, pero NO activar: no
-- existe envío automático a clientes hasta que el dueño lo apruebe.
CREATE OR REPLACE FUNCTION rpc_cobranza_recordatorio_guardar(p_cod_aux TEXT, p_escalera INTEGER[], p_activo BOOLEAN DEFAULT FALSE)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_esc INTEGER[];
BEGIN
    PERFORM fn_cobranza_exigir_gestion(p_cod_aux);
    IF coalesce(p_activo, FALSE) THEN
        RAISE EXCEPTION 'Los recordatorios automáticos a clientes no están habilitados: el dueño debe aprobarlos antes de activarlos.'
            USING ERRCODE = '42501';
    END IF;
    SELECT array_agg(DISTINCT d ORDER BY d) INTO v_esc FROM unnest(p_escalera) d WHERE d IS NOT NULL;
    IF v_esc IS NULL OR cardinality(v_esc) NOT BETWEEN 1 AND 6 OR v_esc[1] < -30 OR v_esc[cardinality(v_esc)] > 120 THEN
        RAISE EXCEPTION 'La escalera debe tener de 1 a 6 días entre -30 y 120 respecto del vencimiento.' USING ERRCODE = '22023';
    END IF;
    INSERT INTO cobranza_recordatorio_config (cod_aux, activo, escalera, updated_by, updated_at)
    VALUES (p_cod_aux, FALSE, v_esc, auth.uid(), NOW())
    ON CONFLICT (cod_aux) DO UPDATE SET activo = FALSE, escalera = EXCLUDED.escalera,
                                        updated_by = EXCLUDED.updated_by, updated_at = NOW();
    RETURN jsonb_build_object('cod_aux', p_cod_aux, 'escalera', to_jsonb(v_esc), 'activo', FALSE);
END $$;
REVOKE ALL ON FUNCTION rpc_cobranza_recordatorio_guardar(TEXT, INTEGER[], BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_cobranza_recordatorio_guardar(TEXT, INTEGER[], BOOLEAN) TO authenticated;


-- ############################################################################
-- 5. LECTURA
-- ############################################################################

-- Correos y teléfonos de un cliente: Softland + contactos extra activos.
CREATE OR REPLACE FUNCTION fn_cobranza_contactos(p_cod_aux TEXT)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT jsonb_build_object(
        'correos', coalesce((SELECT jsonb_agg(DISTINCT c) FROM (
                SELECT a.email AS c FROM softland_auxiliar a WHERE a.cod_aux = p_cod_aux AND a.email IS NOT NULL
                UNION SELECT a.email_dte FROM softland_auxiliar a WHERE a.cod_aux = p_cod_aux AND a.email_dte IS NOT NULL
                UNION SELECT k.correo FROM cobranza_contacto k WHERE k.cod_aux = p_cod_aux AND k.activo AND k.correo IS NOT NULL) x), '[]'),
        'telefono', coalesce((SELECT k.telefono FROM cobranza_contacto k
                               WHERE k.cod_aux = p_cod_aux AND k.activo AND k.telefono IS NOT NULL
                               ORDER BY (k.rol = 'pagos') DESC, k.created_at LIMIT 1),
                             (SELECT a.telefono FROM softland_auxiliar a WHERE a.cod_aux = p_cod_aux)));
$$;
REVOKE ALL ON FUNCTION fn_cobranza_contactos(TEXT) FROM PUBLIC, anon, authenticated;

-- «Hoy en cobranza»: a quién llamar (vencido por monto × días), promesas que
-- vencen hoy (o ayer, esperando la carga de Softland) e incumplidas.
-- VOLATILE: antes de leer revisa las promesas (cumplida/incumplida por fecha).
CREATE OR REPLACE FUNCTION rpc_cobranza_hoy()
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r JSONB; v_hoy DATE := fn_cobranza_hoy();
BEGIN
    IF NOT fn_finanzas_puede_ver() THEN
        RAISE EXCEPTION 'Sin permiso para ver finanzas.' USING ERRCODE = '42501';
    END IF;
    PERFORM fn_cobranza_evaluar_promesas();

    WITH d AS (SELECT * FROM v_cxc_documento WHERE saldo > 0),
    cli AS (
        SELECT d.cod_aux, max(d.cliente) AS cliente, max(d.rut) AS rut,
               sum(d.saldo) AS deuda,
               coalesce(sum(d.saldo) FILTER (WHERE d.estado = 'vencida'), 0) AS vencido,
               count(*) FILTER (WHERE d.estado = 'vencida') AS n_vencidas,
               max(d.dias_vencida) AS max_dias,
               -- Prioridad: cada peso vencido pesa por los días que lleva vencido.
               coalesce(sum(d.saldo * d.dias_vencida) FILTER (WHERE d.estado = 'vencida'), 0) AS puntaje
          FROM d GROUP BY d.cod_aux
    ),
    ult AS (
        SELECT DISTINCT ON (g.cod_aux) g.cod_aux, g.fecha, g.tipo, g.texto, coalesce(u.nombre_completo, 'Sistema') AS quien
          FROM cobranza_gestion g LEFT JOIN usuarios_perfil u ON u.id = g.created_by
         ORDER BY g.cod_aux, g.fecha DESC
    ),
    pend AS (SELECT * FROM cobranza_promesa WHERE estado = 'pendiente'),
    base AS (
        SELECT c.*, fn_cobranza_contactos(c.cod_aux) AS contactos,
               to_jsonb(u) - 'cod_aux' AS ultima_gestion,
               CASE WHEN p.id IS NULL THEN NULL ELSE jsonb_build_object(
                   'id', p.id, 'monto', p.monto, 'fecha', p.fecha_comprometida, 'pagado_detectado', p.pagado_detectado) END AS promesa
          FROM cli c LEFT JOIN ult u USING (cod_aux) LEFT JOIN pend p USING (cod_aux)
    )
    SELECT jsonb_build_object(
        'hoy', v_hoy,
        'sincronizado_at', (SELECT max(sincronizado_at) FROM softland_cxc_mov),
        -- Vencidos sin promesa vigente (una promesa a futuro se respeta: no se llama).
        'llamar_hoy', (SELECT coalesce(jsonb_agg(b ORDER BY b.puntaje DESC), '[]') FROM (
            SELECT * FROM base WHERE vencido > 0 AND promesa IS NULL ORDER BY puntaje DESC LIMIT 20) b),
        'promesas_hoy', (SELECT coalesce(jsonb_agg(x ORDER BY x.fecha_comprometida, x.monto DESC), '[]') FROM (
            SELECT p.id, p.cod_aux, coalesce(a.nombre, p.cod_aux) AS cliente, p.monto, p.fecha_comprometida,
                   p.pagado_detectado, p.folios, fn_cobranza_contactos(p.cod_aux) AS contactos
              FROM pend p LEFT JOIN softland_auxiliar a USING (cod_aux)
             WHERE p.fecha_comprometida <= v_hoy) x),
        'promesas_incumplidas', (SELECT coalesce(jsonb_agg(x ORDER BY x.fecha_comprometida DESC), '[]') FROM (
            SELECT p.id, p.cod_aux, coalesce(a.nombre, p.cod_aux) AS cliente, p.monto, p.fecha_comprometida,
                   p.pagado_detectado, c.deuda, c.vencido, fn_cobranza_contactos(p.cod_aux) AS contactos
              FROM cobranza_promesa p
              JOIN cli c USING (cod_aux)
              LEFT JOIN softland_auxiliar a USING (cod_aux)
             WHERE p.estado = 'incumplida' AND p.fecha_comprometida > v_hoy - 45
               AND NOT EXISTS (SELECT 1 FROM cobranza_promesa n WHERE n.cod_aux = p.cod_aux AND n.created_at > p.created_at
                                  AND n.estado IN ('pendiente', 'cumplida', 'incumplida'))) x),
        'promesas_pendientes', (SELECT coalesce(jsonb_agg(x ORDER BY x.fecha_comprometida), '[]') FROM (
            SELECT p.id, p.cod_aux, coalesce(a.nombre, p.cod_aux) AS cliente, p.monto, p.fecha_comprometida, p.pagado_detectado
              FROM pend p LEFT JOIN softland_auxiliar a USING (cod_aux) WHERE p.fecha_comprometida > v_hoy) x),
        'sin_correo', (SELECT coalesce(jsonb_agg(jsonb_build_object('cod_aux', b.cod_aux, 'cliente', b.cliente, 'deuda', b.deuda)
                                                 ORDER BY b.deuda DESC), '[]')
                         FROM base b WHERE jsonb_array_length(b.contactos->'correos') = 0),
        'resumen', jsonb_build_object(
            'deuda', (SELECT coalesce(sum(deuda), 0) FROM cli),
            'vencido', (SELECT coalesce(sum(vencido), 0) FROM cli),
            'clientes_vencidos', (SELECT count(*) FROM cli WHERE vencido > 0),
            'dso', fn_cobranza_dso_al(v_hoy) -> 'dso',
            'dias_pago', fn_cobranza_dias_pago(NULL) -> 'promedio',
            'promesas_pendientes_monto', (SELECT coalesce(sum(monto - pagado_detectado), 0) FROM pend),
            'gestiones_hoy', (SELECT count(*) FROM cobranza_gestion
                               WHERE NOT automatica AND (fecha AT TIME ZONE 'America/Santiago')::DATE = v_hoy),
            'recordatorios_activos', (SELECT count(*) FROM cobranza_recordatorio_config WHERE activo))
    ) INTO r;
    RETURN r;
END $$;
REVOKE ALL ON FUNCTION rpc_cobranza_hoy() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_cobranza_hoy() TO authenticated;

-- Ficha 360 del cliente. Las facturas con pagos y patentes siguen en rpc_cxc_cliente.
CREATE OR REPLACE FUNCTION rpc_cobranza_ficha(p_cod_aux TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r JSONB; v_hoy DATE := fn_cobranza_hoy();
BEGIN
    IF NOT fn_finanzas_puede_ver() THEN
        RAISE EXCEPTION 'Sin permiso para ver finanzas.' USING ERRCODE = '42501';
    END IF;
    SELECT jsonb_build_object(
        'cliente', (SELECT jsonb_build_object('cod_aux', a.cod_aux, 'rut', a.rut, 'nombre', a.nombre, 'email', a.email,
                                              'email_dte', a.email_dte, 'telefono', a.telefono, 'dia_plazo', a.dia_plazo)
                      FROM softland_auxiliar a WHERE a.cod_aux = p_cod_aux),
        'contactos', fn_cobranza_contactos(p_cod_aux),
        'contactos_extra', (SELECT coalesce(jsonb_agg(to_jsonb(k) - 'created_by' ORDER BY k.created_at), '[]')
                              FROM cobranza_contacto k WHERE k.cod_aux = p_cod_aux AND k.activo),
        'cartera', (SELECT jsonb_build_object(
                        'deuda', coalesce(sum(saldo) FILTER (WHERE saldo > 0), 0),
                        'vencido', coalesce(sum(saldo) FILTER (WHERE estado = 'vencida'), 0),
                        'por_vencer', coalesce(sum(saldo) FILTER (WHERE estado = 'por_vencer'), 0),
                        'abiertas', count(*) FILTER (WHERE saldo > 0),
                        'facturado', coalesce(sum(monto), 0),
                        'max_dias_vencida', coalesce(max(dias_vencida), 0))
                      FROM v_cxc_documento WHERE cod_aux = p_cod_aux),
        'abiertas', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                         'tipo', tipo, 'folio', folio, 'emision', emision, 'vence', vence, 'monto', monto,
                         'saldo', saldo, 'estado', estado, 'dias_vencida', dias_vencida) ORDER BY vence NULLS LAST, folio), '[]')
                       FROM v_cxc_documento WHERE cod_aux = p_cod_aux AND saldo > 0),
        'dso', fn_cobranza_dso_al(v_hoy, p_cod_aux),
        'dso_serie', fn_cobranza_dso_serie(p_cod_aux),
        'dias_pago', fn_cobranza_dias_pago(p_cod_aux),
        'gestiones', (SELECT coalesce(jsonb_agg(x ORDER BY x.fecha DESC), '[]') FROM (
            SELECT g.id, g.fecha, g.tipo, g.texto, g.folio, g.automatica,
                   coalesce(u.nombre_completo, CASE WHEN g.automatica THEN 'Sistema' ELSE '—' END) AS quien,
                   k.nombre AS contacto
              FROM cobranza_gestion g
              LEFT JOIN usuarios_perfil u ON u.id = g.created_by
              LEFT JOIN cobranza_contacto k ON k.id = g.contacto_id
             WHERE g.cod_aux = p_cod_aux ORDER BY g.fecha DESC LIMIT 100) x),
        'promesas', (SELECT coalesce(jsonb_agg(x ORDER BY x.created_at DESC), '[]') FROM (
            SELECT p.id, p.monto, p.fecha_comprometida, p.folios, p.pagado_detectado, p.cumplida_at, p.cumplida_tarde,
                   p.cerrada_motivo, p.created_at,
                   -- Estado a la vista: una pendiente con la fecha pasada (+1 día) ya es incumplida.
                   CASE WHEN p.estado = 'pendiente' AND v_hoy > p.fecha_comprometida + 1 THEN 'incumplida' ELSE p.estado END AS estado,
                   coalesce(u.nombre_completo, '—') AS quien
              FROM cobranza_promesa p LEFT JOIN usuarios_perfil u ON u.id = p.created_by
             WHERE p.cod_aux = p_cod_aux ORDER BY p.created_at DESC LIMIT 50) x),
        'recordatorio', coalesce(
            (SELECT jsonb_build_object('activo', c.activo, 'escalera', to_jsonb(c.escalera), 'configurado', TRUE)
               FROM cobranza_recordatorio_config c WHERE c.cod_aux = p_cod_aux),
            jsonb_build_object('activo', FALSE, 'escalera', '[-3,1,15,30]'::jsonb, 'configurado', FALSE)),
        'puede_gestionar', fn_cobranza_puede_gestionar()
    ) INTO r;
    RETURN r;
END $$;
REVOKE ALL ON FUNCTION rpc_cobranza_ficha(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_cobranza_ficha(TEXT) TO authenticated;

-- DSO global y por cliente (con deuda), con la serie mensual global.
CREATE OR REPLACE FUNCTION rpc_cobranza_dso()
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r JSONB; v_hoy DATE := fn_cobranza_hoy();
BEGIN
    IF NOT fn_finanzas_puede_ver() THEN
        RAISE EXCEPTION 'Sin permiso para ver finanzas.' USING ERRCODE = '42501';
    END IF;
    SELECT jsonb_build_object(
        'global', fn_cobranza_dso_al(v_hoy),
        'serie', fn_cobranza_dso_serie(NULL),
        'dias_pago', fn_cobranza_dias_pago(NULL),
        'clientes', (SELECT coalesce(jsonb_agg(x ORDER BY x.deuda DESC), '[]') FROM (
            SELECT c.cod_aux, c.cliente, c.deuda,
                   fn_cobranza_dso_al(v_hoy, c.cod_aux) -> 'dso' AS dso,
                   fn_cobranza_dias_pago(c.cod_aux) - 'serie' AS dias_pago
              FROM (SELECT cod_aux, max(cliente) AS cliente, sum(saldo) AS deuda
                      FROM v_cxc_documento WHERE saldo > 0 GROUP BY cod_aux) c) x)
    ) INTO r;
    RETURN r;
END $$;
REVOKE ALL ON FUNCTION rpc_cobranza_dso() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_cobranza_dso() TO authenticated;

-- Flujo de caja proyectado de cobros, por semana (lunes a domingo).
--   · Promesa pendiente: el monto prometido (lo que falta) en su fecha. Cubre
--     las facturas que nombra, o las más antiguas del cliente.
--   · Resto de cada factura abierta: emisión + días REALES promedio de pago del
--     cliente (≥ 2 facturas pagadas en 2026); si no hay historial, emisión +
--     plazo de Softland; si tampoco, el vencimiento; si tampoco, emisión + 30.
--     Una factura al día que ya pasó su fecha esperada se espera esta semana.
--   · EN RIESGO = vencida sin promesa. Si su fecha esperada cae en el horizonte
--     se muestra en esa semana como «en riesgo»; si ya pasó, queda «en riesgo
--     sin fecha» (atrasada incluso contra la costumbre del cliente).
-- La suma de todas las partes cuadra con la cartera abierta (control).
CREATE OR REPLACE FUNCTION rpc_cobranza_flujo_caja(p_semanas INTEGER DEFAULT 12)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    r JSONB; v_hoy DATE := fn_cobranza_hoy();
    v_ini DATE; v_fin DATE; v_sem INTEGER := least(greatest(coalesce(p_semanas, 12), 4), 26);
BEGIN
    IF NOT fn_finanzas_puede_ver() THEN
        RAISE EXCEPTION 'Sin permiso para ver finanzas.' USING ERRCODE = '42501';
    END IF;
    PERFORM fn_cobranza_evaluar_promesas();
    v_ini := date_trunc('week', v_hoy::TIMESTAMP)::DATE;
    v_fin := v_ini + 7 * v_sem;   -- exclusivo

    WITH d AS (SELECT * FROM v_cxc_documento WHERE saldo > 0),
    hist AS (
        SELECT cod_aux, avg(dias_pago) AS prom, count(dias_pago) AS n
          FROM v_cxc_documento GROUP BY cod_aux
    ),
    prom AS (
        SELECT id, cod_aux, fecha_comprometida, folios, greatest(monto - pagado_detectado, 0) AS restante
          FROM cobranza_promesa WHERE estado = 'pendiente'
    ),
    alloc AS (
        SELECT d.*, p.id AS promesa_id, p.fecha_comprometida, p.folios, p.restante,
               (p.folios IS NULL OR d.folio = ANY(p.folios)) AS elegible,
               coalesce(sum(d.saldo) FILTER (WHERE p.folios IS NULL OR d.folio = ANY(p.folios)) OVER (
                   PARTITION BY d.cod_aux ORDER BY (p.folios IS NULL OR d.folio = ANY(p.folios)) DESC,
                                                   d.vence NULLS LAST, d.folio
                   ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS acum_prev
          FROM d LEFT JOIN prom p USING (cod_aux)
    ),
    cub AS (
        SELECT a.*,
               CASE WHEN a.promesa_id IS NULL OR NOT a.elegible THEN 0
                    ELSE least(a.saldo, greatest(a.restante - a.acum_prev, 0)) END AS cubierto
          FROM alloc a
    ),
    lineas AS (
        -- Lo prometido (lo que falta pagar, tope lo que cubre de la cartera).
        SELECT c.cod_aux, max(c.cliente) AS cliente, NULL::BIGINT AS folio, sum(c.cubierto) AS monto,
               max(c.fecha_comprometida) AS fecha, 'promesa'::TEXT AS fuente, FALSE AS en_riesgo,
               max(c.dias_vencida) AS dias_vencida, string_agg(c.folio::TEXT, ', ' ORDER BY c.folio) FILTER (WHERE c.cubierto > 0) AS folios
          FROM cub c WHERE c.cubierto > 0
         GROUP BY c.cod_aux, c.promesa_id
        UNION ALL
        -- El resto de cada factura, según la costumbre de pago del cliente.
        SELECT c.cod_aux, c.cliente, c.folio, c.saldo - c.cubierto AS monto,
               CASE WHEN c.estado <> 'vencida' THEN greatest(e.fecha, v_hoy) ELSE e.fecha END,
               e.fuente, c.estado = 'vencida', c.dias_vencida, c.folio::TEXT
          FROM cub c
          LEFT JOIN hist h USING (cod_aux)
          LEFT JOIN softland_auxiliar a USING (cod_aux)
          CROSS JOIN LATERAL (SELECT
              CASE WHEN h.n >= 2 THEN c.emision + round(h.prom)::INTEGER
                   WHEN coalesce(a.dia_plazo, 0) > 0 THEN c.emision + a.dia_plazo
                   WHEN c.vence IS NOT NULL THEN c.vence
                   ELSE c.emision + 30 END AS fecha,
              CASE WHEN h.n >= 2 THEN 'historial'
                   WHEN coalesce(a.dia_plazo, 0) > 0 THEN 'plazo'
                   WHEN c.vence IS NOT NULL THEN 'vencimiento'
                   ELSE 'supuesto_30' END AS fuente) e
         WHERE c.saldo - c.cubierto > 0
    ),
    cls AS (
        SELECT l.*,
               CASE WHEN l.en_riesgo AND l.fecha < v_hoy THEN 'riesgo_sin_fecha'
                    WHEN l.fecha >= v_fin THEN 'fuera_horizonte'
                    ELSE 'semana' END AS donde,
               date_trunc('week', greatest(l.fecha, v_hoy)::TIMESTAMP)::DATE AS semana
          FROM lineas l
    )
    SELECT jsonb_build_object(
        'hoy', v_hoy, 'desde', v_ini, 'hasta', v_fin - 1, 'semanas_n', v_sem,
        'sincronizado_at', (SELECT max(sincronizado_at) FROM softland_cxc_mov),
        'semanas', (SELECT jsonb_agg(to_jsonb(w) ORDER BY w.inicio) FROM (
                        SELECT s.ini AS inicio, s.ini + 6 AS fin,
                               coalesce(sum(c.monto) FILTER (WHERE c.fuente = 'promesa'), 0) AS promesa,
                               coalesce(sum(c.monto) FILTER (WHERE c.fuente <> 'promesa' AND NOT c.en_riesgo), 0) AS esperado,
                               coalesce(sum(c.monto) FILTER (WHERE c.en_riesgo), 0) AS en_riesgo,
                               count(c.monto) AS n
                          FROM generate_series(v_ini::TIMESTAMP, (v_fin - 7)::TIMESTAMP, INTERVAL '7 days') AS s0(g)
                          CROSS JOIN LATERAL (SELECT s0.g::DATE AS ini) s
                          LEFT JOIN cls c ON c.donde = 'semana' AND c.semana = s.ini
                         GROUP BY s.ini) w),
        'totales', (SELECT jsonb_build_object(
                        'cartera_abierta', (SELECT coalesce(sum(saldo), 0) FROM d),
                        'promesas', coalesce(sum(monto) FILTER (WHERE donde = 'semana' AND fuente = 'promesa'), 0),
                        'esperado', coalesce(sum(monto) FILTER (WHERE donde = 'semana' AND fuente <> 'promesa' AND NOT en_riesgo), 0),
                        'en_riesgo_horizonte', coalesce(sum(monto) FILTER (WHERE donde = 'semana' AND en_riesgo), 0),
                        'en_riesgo_sin_fecha', coalesce(sum(monto) FILTER (WHERE donde = 'riesgo_sin_fecha'), 0),
                        'fuera_horizonte', coalesce(sum(monto) FILTER (WHERE donde = 'fuera_horizonte'), 0),
                        'control', coalesce(sum(monto), 0))
                      FROM cls),
        'detalle', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                        'cod_aux', cod_aux, 'cliente', cliente, 'folio', folio, 'folios', folios, 'monto', round(monto),
                        'fecha', fecha, 'fuente', fuente, 'en_riesgo', en_riesgo, 'dias_vencida', dias_vencida,
                        'donde', donde, 'semana', CASE WHEN donde = 'semana' THEN semana END)
                        ORDER BY (donde = 'riesgo_sin_fecha') DESC, fecha, monto DESC), '[]')
                      FROM cls)
    ) INTO r;
    RETURN r;
END $$;
REVOKE ALL ON FUNCTION rpc_cobranza_flujo_caja(INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_cobranza_flujo_caja(INTEGER) TO authenticated;

COMMIT;
