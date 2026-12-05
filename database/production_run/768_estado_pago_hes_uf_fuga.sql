-- ============================================================================
-- MIG768 · Estado de pago, fase 1: referencias HES/OC por cliente, UF
--          automática y control de horas GPS vs facturadas (fuga de ingresos)
-- ============================================================================
-- Sobre MIG764. Regla del dueño: Softland es la contabilidad oficial; SICOM
-- solo lee y entrega archivos de carga. Nunca escribe en Softland ni emite DTE.
--
-- 1. REFERENCIAS DEL CLIENTE (HES / OC / contrato)
--    Las mineras rechazan la factura sin su referencia, y cada una la pide a
--    su manera (una usa el código 801 para la OC y también para la HES; otra
--    801 OC + 802 HES; otra exige un segundo bloque con tipo «HES»). Por eso la
--    regla es POR CLIENTE (cod_aux de Softland), no por contrato:
--      cliente_regla_referencia: qué exige (OC, HES, contrato, posición, o
--      nada), con qué código de tipo va cada una y si pide UNA FACTURA POR HES.
--    El cliente escribe su N° de HES/OC al aprobar en el link (opcional: a
--    menudo la HES nace después de aprobar) o Comercial la agrega después.
--    «Falta HES» BLOQUEA el archivo para Softland. Con «una factura por HES»
--    cada HES dice qué patentes cubre y el archivo sale dividido en facturas
--    (lo que no es de una patente, p. ej. un ajuste general, va en la
--    factura de la primera HES).
--
-- 2. UF AUTOMÁTICA
--    indicador_valor (codigo, fecha, valor, fuente). La UF la publica el
--    Banco Central; su API (SIETE) y la de la CMF exigen usuario o clave, así
--    que se lee de mindicador.cl, pública y sin registro, que replica el
--    valor oficial. La llamada no lleva ningún dato de la empresa ni de
--    personas: un GET a https://mindicador.cl/api/uf/<año>. Corre en la base
--    (pg_cron + pg_net, igual que la tarjeta de combustible MIG690): pide una
--    vez al día y procesa la respuesta cada hora. Relleno: el año en curso (y
--    el anterior si los últimos 60 días lo tocan).
--    Al generar se usa la UF del ÚLTIMO DÍA del período (regla por contrato:
--    contrato_condicion.regla_uf = ultimo_dia | primer_dia | dia_generacion).
--    Se puede cambiar a mano SOLO con motivo (queda en el historial).
--
-- 3. FUGA DE INGRESOS (rpc_estado_pago_fuga)
--    Por patente y mes: horas GPS (activo_horas_dia) vs lo cobrado.
--      · horas_extra_sin_cobrar: trabajó más que las horas incluidas y no se
--        cobró hora extra (tarifa mensual/diaria con horas incluidas).
--      · horas_sin_cobrar: tarifa por hora, GPS mayor a las horas cobradas.
--      · indisponibilidad_sin_descuento: días M/T/F que el contrato descuenta
--        y el estado de pago no descuenta (cobro de más: el cliente lo
--        rechazará).
--      · equipo_sin_cobro: días en contrato sin línea en el estado de pago.
--    Tolerancia 1 h. Un ajuste manual del mismo signo en la patente calla la
--    alerta (se asume que ya se resolvió). Espejo de las reglas en
--    frontend/src/lib/finanzas/fuga-ingresos.ts (y referencias/UF en
--    referencias-cliente.ts): si cambia una regla, cambian las dos.
--
-- Seguridad: igual que MIG764. Tablas con RLS y lectura por permiso;
-- escrituras solo por RPC SECURITY DEFINER. anon SOLO ejecuta las dos RPC del
-- token (rpc_estado_pago_publico y rpc_estado_pago_responder, ahora también
-- con las referencias), que validan el token.
-- ============================================================================
BEGIN;

-- ─── 1. Tablas ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS indicador_valor (
    codigo      TEXT NOT NULL CHECK (codigo ~ '^[a-z_]{2,20}$'),
    fecha       DATE NOT NULL,
    valor       NUMERIC(14,4) NOT NULL CHECK (valor > 0),
    fuente      TEXT NOT NULL,
    cargado_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (codigo, fecha)
);
COMMENT ON TABLE indicador_valor IS
    'Indicadores económicos diarios (UF). Se cargan solos desde una fuente pública. MIG768.';

CREATE TABLE IF NOT EXISTS indicador_llamada (
    id           BIGSERIAL PRIMARY KEY,
    codigo       TEXT NOT NULL,
    url          TEXT NOT NULL,
    request_id   BIGINT,
    estado       TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','ok','error')),
    creada_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    procesada_at TIMESTAMPTZ,
    resultado    JSONB
);
CREATE INDEX IF NOT EXISTS idx_indicador_llamada_pend ON indicador_llamada (id) WHERE estado = 'pendiente';

CREATE TABLE IF NOT EXISTS cliente_regla_referencia (
    cod_aux          VARCHAR(20) PRIMARY KEY,
    exige_oc         BOOLEAN NOT NULL DEFAULT FALSE,
    tipo_oc          TEXT NOT NULL DEFAULT '801' CHECK (tipo_oc ~ '^[0-9A-Z]{1,3}$'),
    exige_hes        BOOLEAN NOT NULL DEFAULT FALSE,
    tipo_hes         TEXT NOT NULL DEFAULT 'HES' CHECK (tipo_hes ~ '^[0-9A-Z]{1,3}$'),
    exige_contrato   BOOLEAN NOT NULL DEFAULT FALSE,
    tipo_contrato    TEXT NOT NULL DEFAULT '803' CHECK (tipo_contrato ~ '^[0-9A-Z]{1,3}$'),
    exige_posicion   BOOLEAN NOT NULL DEFAULT FALSE,   -- posición/ítem en la OC o HES
    factura_por_hes  BOOLEAN NOT NULL DEFAULT FALSE,   -- una factura por cada HES
    notas            TEXT,
    actualizado_por  UUID DEFAULT auth.uid(),
    actualizado_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE cliente_regla_referencia IS
    'Qué referencias exige cada cliente en la factura (OC/HES/contrato), con qué código de tipo y si pide una factura por HES. MIG768.';

CREATE TABLE IF NOT EXISTS cliente_regla_referencia_historial (
    id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    cod_aux  VARCHAR(20) NOT NULL,
    antes    JSONB,
    despues  JSONB NOT NULL,
    por      UUID DEFAULT auth.uid(),
    at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cliente_regla_ref_hist ON cliente_regla_referencia_historial (cod_aux, at DESC);

CREATE TABLE IF NOT EXISTS estado_pago_referencia (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    estado_pago_id    UUID NOT NULL REFERENCES estado_pago(id) ON DELETE CASCADE,
    tipo              TEXT NOT NULL CHECK (tipo IN ('OC','HES','CONTRATO')),
    numero            TEXT NOT NULL CHECK (numero ~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,39}$'),
    fecha             DATE NOT NULL,
    posicion          TEXT CHECK (posicion ~ '^[A-Za-z0-9._/-]{1,20}$'),
    patentes          TEXT[] NOT NULL DEFAULT '{}',    -- HES: patentes que cubre (normalizadas)
    orden             INTEGER NOT NULL DEFAULT 0,
    origen            TEXT NOT NULL CHECK (origen IN ('cliente','sicom')),
    ingresado_por     UUID,
    ingresado_nombre  TEXT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (estado_pago_id, tipo, numero)
);
CREATE INDEX IF NOT EXISTS idx_estado_pago_ref_ep ON estado_pago_referencia (estado_pago_id, tipo, orden);

ALTER TABLE estado_pago
    ADD COLUMN IF NOT EXISTS valor_uf_fecha  DATE,
    ADD COLUMN IF NOT EXISTS valor_uf_fuente TEXT CHECK (valor_uf_fuente IN ('oficial','manual')),
    ADD COLUMN IF NOT EXISTS valor_uf_motivo TEXT;

ALTER TABLE contrato_condicion
    ADD COLUMN IF NOT EXISTS regla_uf TEXT NOT NULL DEFAULT 'ultimo_dia'
        CHECK (regla_uf IN ('ultimo_dia','primer_dia','dia_generacion'));

ALTER TABLE indicador_valor                    ENABLE ROW LEVEL SECURITY;
ALTER TABLE indicador_llamada                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE cliente_regla_referencia           ENABLE ROW LEVEL SECURITY;
ALTER TABLE cliente_regla_referencia_historial ENABLE ROW LEVEL SECURITY;
ALTER TABLE estado_pago_referencia             ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS indicador_valor_ver ON indicador_valor;
CREATE POLICY indicador_valor_ver ON indicador_valor FOR SELECT TO authenticated USING (TRUE);  -- dato público
DROP POLICY IF EXISTS cliente_regla_ref_ver ON cliente_regla_referencia;
CREATE POLICY cliente_regla_ref_ver ON cliente_regla_referencia FOR SELECT TO authenticated USING (fn_tarifas_puede_ver());
DROP POLICY IF EXISTS cliente_regla_ref_hist_ver ON cliente_regla_referencia_historial;
CREATE POLICY cliente_regla_ref_hist_ver ON cliente_regla_referencia_historial FOR SELECT TO authenticated USING (fn_tarifas_puede_ver());
DROP POLICY IF EXISTS estado_pago_ref_ver ON estado_pago_referencia;
CREATE POLICY estado_pago_ref_ver ON estado_pago_referencia FOR SELECT TO authenticated USING (fn_estado_pago_puede_ver());
-- indicador_llamada: sin política (solo las funciones del cron).

REVOKE ALL ON indicador_valor, indicador_llamada, cliente_regla_referencia, cliente_regla_referencia_historial,
              estado_pago_referencia FROM anon;
REVOKE ALL ON indicador_valor, indicador_llamada, cliente_regla_referencia, cliente_regla_referencia_historial,
              estado_pago_referencia FROM authenticated;
GRANT SELECT ON indicador_valor, cliente_regla_referencia, cliente_regla_referencia_historial,
                estado_pago_referencia TO authenticated;
REVOKE ALL ON SEQUENCE indicador_llamada_id_seq FROM anon, authenticated;

-- ─── 2. UF automática ───────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION fn_indicador_solicitar_uf(p_anio INTEGER DEFAULT NULL)
RETURNS BIGINT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_anio INTEGER := coalesce(p_anio, extract(year FROM (NOW() AT TIME ZONE 'America/Santiago'))::INTEGER);
    v_url  TEXT;
    v_req  BIGINT;
BEGIN
    IF v_anio < 2000 OR v_anio > 2100 THEN RAISE EXCEPTION 'Año inválido: %', v_anio; END IF;
    -- Fuente pública sin clave; la llamada no lleva datos de la empresa ni de personas.
    v_url := 'https://mindicador.cl/api/uf/' || v_anio;
    v_req := net.http_get(url := v_url, headers := '{"Accept": "application/json"}'::jsonb, timeout_milliseconds := 20000);
    INSERT INTO indicador_llamada (codigo, url, request_id) VALUES ('uf', v_url, v_req);
    RETURN v_req;
END $$;
REVOKE ALL ON FUNCTION fn_indicador_solicitar_uf(INTEGER) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION fn_indicador_procesar()
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r RECORD; v_j JSONB; v_n INTEGER; v_err TEXT; v_out JSONB := '[]'::jsonb;
BEGIN
    FOR r IN
        SELECT l.id, l.creada_at, h.status_code, h.content, h.timed_out, h.error_msg
          FROM indicador_llamada l
          LEFT JOIN net._http_response h ON h.id = l.request_id
         WHERE l.estado = 'pendiente'
         ORDER BY l.id
    LOOP
        IF r.status_code IS NULL AND NOT coalesce(r.timed_out, FALSE) AND r.error_msg IS NULL THEN
            -- pg_net borra las respuestas a las 6 h: pasado eso se da por perdida.
            IF r.creada_at < NOW() - INTERVAL '6 hours' THEN
                UPDATE indicador_llamada SET estado = 'error', procesada_at = NOW(),
                       resultado = jsonb_build_object('error', 'sin respuesta') WHERE id = r.id;
            END IF;
            CONTINUE;
        END IF;
        BEGIN
            IF r.status_code IS DISTINCT FROM 200 THEN
                RAISE EXCEPTION 'HTTP % %', r.status_code,
                    left(coalesce(r.error_msg, CASE WHEN r.timed_out THEN 'timeout' END, r.content, ''), 300);
            END IF;
            v_j := r.content::JSONB;
            IF v_j->>'codigo' IS DISTINCT FROM 'uf' OR jsonb_typeof(v_j->'serie') <> 'array' THEN
                RAISE EXCEPTION 'Respuesta inesperada: %', left(r.content, 200);
            END IF;
            -- La fecha viene como medianoche de Chile en UTC (03:00Z o 04:00Z); +2 h evita el borde del cambio de hora.
            INSERT INTO indicador_valor AS iv (codigo, fecha, valor, fuente)
            SELECT 'uf', (((s->>'fecha')::TIMESTAMPTZ AT TIME ZONE 'America/Santiago') + INTERVAL '2 hours')::DATE,
                   round((s->>'valor')::NUMERIC, 2), 'mindicador.cl (valor del Banco Central de Chile)'
              FROM jsonb_array_elements(v_j->'serie') s
             WHERE (s->>'valor')::NUMERIC BETWEEN 10000 AND 200000
            ON CONFLICT (codigo, fecha) DO UPDATE
               SET valor = EXCLUDED.valor, fuente = EXCLUDED.fuente, cargado_at = NOW()
             WHERE iv.valor IS DISTINCT FROM EXCLUDED.valor;
            GET DIAGNOSTICS v_n = ROW_COUNT;
            UPDATE indicador_llamada SET estado = 'ok', procesada_at = NOW(),
                   resultado = jsonb_build_object('filas_nuevas_o_cambiadas', v_n) WHERE id = r.id;
            v_out := v_out || jsonb_build_object('id', r.id, 'filas', v_n);
        EXCEPTION WHEN OTHERS THEN
            GET STACKED DIAGNOSTICS v_err = MESSAGE_TEXT;
            UPDATE indicador_llamada SET estado = 'error', procesada_at = NOW(),
                   resultado = jsonb_build_object('error', left(v_err, 500)) WHERE id = r.id;
            v_out := v_out || jsonb_build_object('id', r.id, 'error', left(v_err, 200));
        END;
    END LOOP;
    DELETE FROM indicador_llamada WHERE creada_at < NOW() - INTERVAL '90 days';
    RETURN v_out;
END $$;
REVOKE ALL ON FUNCTION fn_indicador_procesar() FROM PUBLIC, anon, authenticated;

-- Fecha cuya UF se usa en un período, según la regla del contrato.
CREATE OR REPLACE FUNCTION fn_ep_fecha_uf(p_periodo DATE, p_regla TEXT) RETURNS DATE
LANGUAGE sql STABLE SET search_path = public AS $$
    SELECT CASE coalesce(p_regla, 'ultimo_dia')
               WHEN 'primer_dia' THEN date_trunc('month', p_periodo)::DATE
               WHEN 'dia_generacion' THEN (NOW() AT TIME ZONE 'America/Santiago')::DATE
               ELSE (date_trunc('month', p_periodo) + INTERVAL '1 month - 1 day')::DATE END;
$$;
REVOKE ALL ON FUNCTION fn_ep_fecha_uf(DATE, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION fn_ep_fecha_uf(DATE, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION fn_uf_del_dia(p_fecha DATE) RETURNS NUMERIC
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT round(valor, 2) FROM indicador_valor WHERE codigo = 'uf' AND fecha = p_fecha;
$$;
REVOKE ALL ON FUNCTION fn_uf_del_dia(DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION fn_uf_del_dia(DATE) TO authenticated;

-- Generar un estado de pago: ahora toma la UF oficial sola.
CREATE OR REPLACE FUNCTION fn_ep_generar_uno(p_contrato UUID, p_periodo DATE, p_valor_uf NUMERIC)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_ep estado_pago%ROWTYPE; v_existe BOOLEAN; v_regla TEXT; v_fecha DATE; v_fin DATE;
    v_of NUMERIC; v_val NUMERIC; v_fuente TEXT; v_mot TEXT;
BEGIN
    v_fin := (p_periodo + INTERVAL '1 month - 1 day')::DATE;
    SELECT regla_uf INTO v_regla FROM contrato_condicion WHERE contrato_id = p_contrato;
    v_fecha := fn_ep_fecha_uf(p_periodo, v_regla);
    v_of := fn_uf_del_dia(v_fecha);

    SELECT * INTO v_ep FROM estado_pago WHERE contrato_id = p_contrato AND periodo = p_periodo AND estado <> 'anulado' FOR UPDATE;
    v_existe := FOUND;
    IF v_existe AND v_ep.estado NOT IN ('borrador','observado') THEN
        RAISE EXCEPTION 'El estado de pago de % ya está %: retírelo o anúlelo antes de regenerar.',
            to_char(p_periodo, 'MM-YYYY'), v_ep.estado USING ERRCODE = '22023';
    END IF;

    IF p_valor_uf IS NOT NULL THEN
        IF v_of IS NOT NULL AND abs(p_valor_uf - v_of) > 0.005 THEN
            RAISE EXCEPTION 'La UF oficial del % es %: para usar otro valor use «Cambiar UF» con el motivo.',
                to_char(v_fecha, 'DD-MM-YYYY'), v_of USING ERRCODE = '22023';
        END IF;
        IF v_of IS NOT NULL THEN
            v_val := v_of; v_fuente := 'oficial';
        ELSE
            IF p_valor_uf NOT BETWEEN 10000 AND 200000 THEN
                RAISE EXCEPTION 'Valor de UF fuera de rango.' USING ERRCODE = '22023';
            END IF;
            v_val := round(p_valor_uf, 2); v_fuente := 'manual';
            v_mot := format('Ingresada al generar: aún no había UF oficial del %s', to_char(v_fecha, 'DD-MM-YYYY'));
        END IF;
    ELSIF v_existe AND v_ep.valor_uf_fuente = 'manual' THEN
        v_val := v_ep.valor_uf; v_fuente := 'manual'; v_mot := v_ep.valor_uf_motivo; v_fecha := coalesce(v_ep.valor_uf_fecha, v_fecha);
    ELSIF v_of IS NOT NULL THEN
        v_val := v_of; v_fuente := 'oficial';
    END IF;

    IF v_val IS NULL AND EXISTS (SELECT 1 FROM contrato_tarifa t WHERE t.contrato_id = p_contrato AND t.moneda = 'UF'
                                    AND t.vigente_desde <= v_fin AND coalesce(t.vigente_hasta, v_fin) >= p_periodo) THEN
        RAISE EXCEPTION 'Sin UF oficial del %: todavía no está cargada. Espere la carga automática o ingrese el valor a mano.',
            to_char(v_fecha, 'DD-MM-YYYY') USING ERRCODE = '22023';
    END IF;

    IF v_existe THEN
        UPDATE estado_pago SET estado = 'borrador', valor_uf = v_val, valor_uf_fecha = CASE WHEN v_val IS NOT NULL THEN v_fecha END,
                               valor_uf_fuente = v_fuente, valor_uf_motivo = v_mot, version = version + 1,
                               token_hash = NULL, token_vence = NULL
         WHERE id = v_ep.id;
        PERFORM fn_ep_construir(v_ep.id);
        PERFORM fn_ep_evento(v_ep.id, 'regenerado', format('Versión %s', v_ep.version + 1));
        RETURN v_ep.id;
    END IF;
    INSERT INTO estado_pago (contrato_id, periodo, valor_uf, valor_uf_fecha, valor_uf_fuente, valor_uf_motivo)
    VALUES (p_contrato, p_periodo, v_val, CASE WHEN v_val IS NOT NULL THEN v_fecha END, v_fuente, v_mot) RETURNING * INTO v_ep;
    PERFORM fn_ep_construir(v_ep.id);
    PERFORM fn_ep_evento(v_ep.id, 'generado', CASE WHEN v_val IS NOT NULL
        THEN format('UF %s del %s (%s)', v_val, to_char(v_fecha, 'DD-MM-YYYY'), v_fuente) END);
    RETURN v_ep.id;
END $$;
REVOKE ALL ON FUNCTION fn_ep_generar_uno(UUID, DATE, NUMERIC) FROM PUBLIC, anon, authenticated;

-- Cambiar la UF de un estado de pago (a mano con motivo, o volver a la oficial con p_valor NULL).
CREATE OR REPLACE FUNCTION rpc_estado_pago_uf_cambiar(p_id UUID, p_valor NUMERIC, p_motivo TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v estado_pago%ROWTYPE; v_regla TEXT; v_fecha DATE; v_of NUMERIC; v_nuevo NUMERIC;
BEGIN
    v := fn_ep_editable(p_id);
    IF length(btrim(coalesce(p_motivo, ''))) < 5 THEN
        RAISE EXCEPTION 'Escriba el motivo del cambio de UF (queda en el historial).' USING ERRCODE = '22023';
    END IF;
    SELECT regla_uf INTO v_regla FROM contrato_condicion WHERE contrato_id = v.contrato_id;
    v_fecha := fn_ep_fecha_uf(v.periodo, v_regla);
    v_of := fn_uf_del_dia(v_fecha);
    IF p_valor IS NULL THEN
        IF v_of IS NULL THEN
            RAISE EXCEPTION 'Sin UF oficial del %: todavía no está cargada.', to_char(v_fecha, 'DD-MM-YYYY') USING ERRCODE = '22023';
        END IF;
        v_nuevo := v_of;
        UPDATE estado_pago SET valor_uf = v_of, valor_uf_fecha = v_fecha, valor_uf_fuente = 'oficial', valor_uf_motivo = NULL
         WHERE id = p_id;
    ELSE
        IF p_valor NOT BETWEEN 10000 AND 200000 THEN
            RAISE EXCEPTION 'Valor de UF fuera de rango.' USING ERRCODE = '22023';
        END IF;
        v_nuevo := round(p_valor, 2);
        UPDATE estado_pago SET valor_uf = v_nuevo, valor_uf_fecha = v_fecha, valor_uf_fuente = 'manual',
                               valor_uf_motivo = left(btrim(p_motivo), 300)
         WHERE id = p_id;
    END IF;
    UPDATE estado_pago SET estado = 'borrador', version = version + 1, token_hash = NULL, token_vence = NULL WHERE id = p_id;
    PERFORM fn_ep_construir(p_id);
    PERFORM fn_ep_evento(p_id, 'uf_cambiada', format('UF %s → %s%s · %s', coalesce(v.valor_uf::TEXT, 'sin valor'), v_nuevo,
                                                      CASE WHEN p_valor IS NULL THEN ' (oficial)' ELSE ' (a mano)' END, btrim(p_motivo)));
    RETURN jsonb_build_object('ok', TRUE, 'valor_uf', v_nuevo);
END $$;

-- Condiciones del contrato: ahora con la regla de la UF.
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
    IF coalesce(nullif(p->>'regla_uf', ''), 'ultimo_dia') NOT IN ('ultimo_dia','primer_dia','dia_generacion') THEN
        RAISE EXCEPTION 'Regla de UF inválida.' USING ERRCODE = '22023';
    END IF;
    SELECT to_jsonb(k) INTO v_antes FROM contrato_condicion k WHERE contrato_id = p_contrato_id;
    INSERT INTO contrato_condicion AS k (contrato_id, cod_aux, descuenta_indisponibilidad, umbral_horas, modo_umbral,
        codigos_indisponible, codigos_facturables, prorratea, base_dias, incluye_combustible, alias_combustible,
        incluye_recobros, contacto_nombre, contacto_email, notas, regla_uf, actualizado_por, actualizado_at)
    VALUES (p_contrato_id, nullif(p->>'cod_aux', ''), coalesce((p->>'descuenta_indisponibilidad')::BOOLEAN, FALSE),
        coalesce((p->>'umbral_horas')::INTEGER, 0), coalesce(nullif(p->>'modo_umbral', ''), 'total'),
        coalesce((SELECT array_agg(upper(x)) FROM jsonb_array_elements_text(p->'codigos_indisponible') x), ARRAY['M','T','F']),
        coalesce((SELECT array_agg(upper(x)) FROM jsonb_array_elements_text(p->'codigos_facturables') x), ARRAY['A','C']),
        coalesce((p->>'prorratea')::BOOLEAN, TRUE), coalesce(nullif(p->>'base_dias', ''), 'calendario'),
        coalesce((p->>'incluye_combustible')::BOOLEAN, TRUE), nullif(btrim(p->>'alias_combustible'), ''),
        coalesce((p->>'incluye_recobros')::BOOLEAN, TRUE), nullif(btrim(p->>'contacto_nombre'), ''),
        nullif(lower(btrim(p->>'contacto_email')), ''), nullif(btrim(p->>'notas'), ''),
        coalesce(nullif(p->>'regla_uf', ''), 'ultimo_dia'), auth.uid(), NOW())
    ON CONFLICT (contrato_id) DO UPDATE SET
        cod_aux = EXCLUDED.cod_aux, descuenta_indisponibilidad = EXCLUDED.descuenta_indisponibilidad,
        umbral_horas = EXCLUDED.umbral_horas, modo_umbral = EXCLUDED.modo_umbral,
        codigos_indisponible = EXCLUDED.codigos_indisponible, codigos_facturables = EXCLUDED.codigos_facturables,
        prorratea = EXCLUDED.prorratea, base_dias = EXCLUDED.base_dias, incluye_combustible = EXCLUDED.incluye_combustible,
        alias_combustible = EXCLUDED.alias_combustible, incluye_recobros = EXCLUDED.incluye_recobros,
        contacto_nombre = EXCLUDED.contacto_nombre, contacto_email = EXCLUDED.contacto_email, notas = EXCLUDED.notas,
        regla_uf = EXCLUDED.regla_uf, actualizado_por = auth.uid(), actualizado_at = NOW();
    SELECT to_jsonb(k) INTO v_despues FROM contrato_condicion k WHERE contrato_id = p_contrato_id;
    IF v_antes IS DISTINCT FROM v_despues THEN
        INSERT INTO contrato_condicion_historial (contrato_id, antes, despues) VALUES (p_contrato_id, v_antes, v_despues);
    END IF;
    RETURN jsonb_build_object('ok', TRUE);
END $$;

-- ─── 3. Referencias del cliente ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION fn_ep_norm_patente(p TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT nullif(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')), '');
$$;
REVOKE ALL ON FUNCTION fn_ep_norm_patente(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION fn_ep_norm_patente(TEXT) TO authenticated;

-- Regla del cliente; sin regla cargada = no exige nada (códigos por defecto).
CREATE OR REPLACE FUNCTION fn_ep_regla(p_cod_aux TEXT) RETURNS cliente_regla_referencia
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r cliente_regla_referencia%ROWTYPE;
BEGIN
    SELECT * INTO r FROM cliente_regla_referencia WHERE cod_aux = p_cod_aux;
    IF NOT FOUND THEN
        r.cod_aux := p_cod_aux; r.exige_oc := FALSE; r.tipo_oc := '801'; r.exige_hes := FALSE; r.tipo_hes := 'HES';
        r.exige_contrato := FALSE; r.tipo_contrato := '803'; r.exige_posicion := FALSE; r.factura_por_hes := FALSE;
    END IF;
    RETURN r;
END $$;
REVOKE ALL ON FUNCTION fn_ep_regla(TEXT) FROM PUBLIC, anon, authenticated;

-- Lo que falta para poder exportar (mismo texto y orden que referenciasFaltan en referencias-cliente.ts).
CREATE OR REPLACE FUNCTION fn_ep_referencias_faltan(p_ep UUID) RETURNS TEXT[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_ep estado_pago%ROWTYPE; r cliente_regla_referencia%ROWTYPE; v_f TEXT[] := '{}'; v_x RECORD; v_nhes INTEGER;
BEGIN
    SELECT * INTO v_ep FROM estado_pago WHERE id = p_ep;
    IF NOT FOUND THEN RETURN v_f; END IF;
    r := fn_ep_regla(v_ep.cod_aux);
    IF r.exige_oc AND NOT EXISTS (SELECT 1 FROM estado_pago_referencia WHERE estado_pago_id = p_ep AND tipo = 'OC') THEN
        v_f := v_f || 'Falta el N° de OC del cliente'::TEXT;
    END IF;
    IF r.exige_hes AND NOT EXISTS (SELECT 1 FROM estado_pago_referencia WHERE estado_pago_id = p_ep AND tipo = 'HES') THEN
        v_f := v_f || 'Falta la HES del cliente'::TEXT;
    END IF;
    IF r.exige_contrato AND NOT EXISTS (SELECT 1 FROM estado_pago_referencia WHERE estado_pago_id = p_ep AND tipo = 'CONTRATO') THEN
        v_f := v_f || 'Falta el N° de contrato del cliente'::TEXT;
    END IF;
    IF r.exige_posicion THEN
        FOR v_x IN SELECT tipo, numero FROM estado_pago_referencia
                    WHERE estado_pago_id = p_ep AND tipo IN ('OC','HES') AND posicion IS NULL ORDER BY tipo DESC, orden, created_at LOOP
            v_f := v_f || format('%s %s: falta la posición', v_x.tipo, v_x.numero);
        END LOOP;
    END IF;
    SELECT count(*) INTO v_nhes FROM estado_pago_referencia WHERE estado_pago_id = p_ep AND tipo = 'HES';
    IF r.factura_por_hes AND v_nhes > 1 THEN
        FOR v_x IN SELECT numero FROM estado_pago_referencia
                    WHERE estado_pago_id = p_ep AND tipo = 'HES' AND cardinality(patentes) = 0 ORDER BY orden, created_at LOOP
            v_f := v_f || format('HES %s: diga qué patentes cubre (una factura por HES)', v_x.numero);
        END LOOP;
        FOR v_x IN SELECT lp.p, count(h.id) AS n
                     FROM (SELECT DISTINCT fn_ep_norm_patente(patente) AS p FROM estado_pago_linea
                            WHERE estado_pago_id = p_ep AND fn_ep_norm_patente(patente) IS NOT NULL) lp
                     LEFT JOIN estado_pago_referencia h ON h.estado_pago_id = p_ep AND h.tipo = 'HES' AND lp.p = ANY (h.patentes)
                    GROUP BY lp.p HAVING count(h.id) <> 1 ORDER BY lp.p LOOP
            v_f := v_f || CASE WHEN v_x.n = 0 THEN format('Patente %s sin HES', v_x.p)
                               ELSE format('Patente %s está en %s HES', v_x.p, v_x.n) END;
        END LOOP;
    END IF;
    RETURN v_f;
END $$;
REVOKE ALL ON FUNCTION fn_ep_referencias_faltan(UUID) FROM PUBLIC, anon, authenticated;

-- Valida e inserta una referencia (la usan Comercial y el link del cliente).
CREATE OR REPLACE FUNCTION fn_ep_ref_insertar(p_ep UUID, p JSONB, p_origen TEXT, p_nombre TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_tipo TEXT := upper(btrim(coalesce(p->>'tipo', ''))); v_num TEXT := btrim(coalesce(p->>'numero', ''));
    v_pos TEXT := nullif(btrim(coalesce(p->>'posicion', '')), ''); v_fecha DATE; v_pat TEXT[]; v_malas TEXT[]; v_id UUID;
BEGIN
    IF v_tipo NOT IN ('OC','HES','CONTRATO') THEN RAISE EXCEPTION 'Tipo de referencia inválido.' USING ERRCODE = '22023'; END IF;
    IF v_num !~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,39}$' THEN
        RAISE EXCEPTION 'N° de % inválido (letras, números, punto, guion o barra; máx. 40).', v_tipo USING ERRCODE = '22023';
    END IF;
    IF v_pos IS NOT NULL AND v_pos !~ '^[A-Za-z0-9._/-]{1,20}$' THEN
        RAISE EXCEPTION 'Posición inválida (máx. 20 caracteres).' USING ERRCODE = '22023';
    END IF;
    BEGIN v_fecha := (p->>'fecha')::DATE; EXCEPTION WHEN OTHERS THEN v_fecha := NULL; END;
    IF v_fecha IS NULL OR v_fecha < CURRENT_DATE - 730 OR v_fecha > CURRENT_DATE + 60 THEN
        RAISE EXCEPTION 'Falta la fecha de la % (o está fuera de rango).', v_tipo USING ERRCODE = '22023';
    END IF;
    SELECT coalesce(array_agg(DISTINCT fn_ep_norm_patente(x)) FILTER (WHERE fn_ep_norm_patente(x) IS NOT NULL), '{}')
      INTO v_pat FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p->'patentes') = 'array' THEN p->'patentes' ELSE '[]'::jsonb END) x;
    IF cardinality(v_pat) > 0 AND v_tipo <> 'HES' THEN v_pat := '{}'; END IF;
    SELECT array_agg(x) INTO v_malas FROM unnest(v_pat) x
     WHERE NOT EXISTS (SELECT 1 FROM estado_pago_linea l WHERE l.estado_pago_id = p_ep AND fn_ep_norm_patente(l.patente) = x);
    IF v_malas IS NOT NULL THEN
        RAISE EXCEPTION 'Patente(s) que no están en el estado de pago: %', array_to_string(v_malas, ', ') USING ERRCODE = '22023';
    END IF;
    IF (SELECT count(*) FROM estado_pago_referencia WHERE estado_pago_id = p_ep) >= 20 THEN
        RAISE EXCEPTION 'Máximo 20 referencias por estado de pago.' USING ERRCODE = '22023';
    END IF;
    INSERT INTO estado_pago_referencia (estado_pago_id, tipo, numero, fecha, posicion, patentes, orden, origen, ingresado_por, ingresado_nombre)
    VALUES (p_ep, v_tipo, v_num, v_fecha, v_pos, v_pat,
            (SELECT coalesce(max(orden), 0) + 1 FROM estado_pago_referencia WHERE estado_pago_id = p_ep AND tipo = v_tipo),
            p_origen, auth.uid(), left(p_nombre, 120))
    ON CONFLICT (estado_pago_id, tipo, numero) DO UPDATE
       SET fecha = EXCLUDED.fecha, posicion = EXCLUDED.posicion, patentes = EXCLUDED.patentes,
           origen = EXCLUDED.origen, ingresado_por = EXCLUDED.ingresado_por, ingresado_nombre = EXCLUDED.ingresado_nombre
    RETURNING id INTO v_id;
    RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION fn_ep_ref_insertar(UUID, JSONB, TEXT, TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION fn_ep_referencias_json(p_ep UUID, p_con_id BOOLEAN) RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object('tipo', x.tipo, 'numero', x.numero, 'fecha', x.fecha, 'posicion', x.posicion,
                                                 'patentes', to_jsonb(x.patentes), 'origen', x.origen, 'ingresado_nombre', x.ingresado_nombre)
                              || CASE WHEN p_con_id THEN jsonb_build_object('id', x.id) ELSE '{}'::jsonb END
                              ORDER BY array_position(ARRAY['OC','HES','CONTRATO'], x.tipo), x.orden, x.created_at), '[]'::jsonb)
      FROM estado_pago_referencia x WHERE x.estado_pago_id = p_ep;
$$;
REVOKE ALL ON FUNCTION fn_ep_referencias_json(UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION fn_ep_regla_json(p_cod_aux TEXT) RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT jsonb_build_object('oc', r.exige_oc, 'hes', r.exige_hes, 'contrato', r.exige_contrato, 'posicion', r.exige_posicion,
                              'factura_por_hes', r.factura_por_hes, 'tipo_oc', r.tipo_oc, 'tipo_hes', r.tipo_hes,
                              'tipo_contrato', r.tipo_contrato, 'configurada', EXISTS (SELECT 1 FROM cliente_regla_referencia k WHERE k.cod_aux = p_cod_aux))
      FROM fn_ep_regla(p_cod_aux) r;
$$;
REVOKE ALL ON FUNCTION fn_ep_regla_json(TEXT) FROM PUBLIC, anon, authenticated;

-- Reglas por cliente (Comercial).
CREATE OR REPLACE FUNCTION rpc_reglas_referencia_lista()
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NOT fn_tarifas_puede_ver() THEN
        RAISE EXCEPTION 'Sin permiso para ver las reglas de referencia.' USING ERRCODE = '42501';
    END IF;
    RETURN jsonb_build_object(
        'puede_editar', fn_tarifas_puede_editar(),
        'reglas', coalesce((SELECT jsonb_agg((to_jsonb(r) - 'actualizado_por') || jsonb_build_object(
                     'cliente', s.nombre, 'actualizado_por_nombre', (SELECT nombre_completo FROM usuarios_perfil WHERE id = r.actualizado_por))
                     ORDER BY s.nombre NULLS LAST, r.cod_aux)
                   FROM cliente_regla_referencia r LEFT JOIN softland_auxiliar s ON s.cod_aux = r.cod_aux), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION rpc_cliente_regla_referencia_guardar(p_cod_aux TEXT, p JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_antes JSONB; v_despues JSONB; v_cod TEXT;
BEGIN
    IF NOT fn_tarifas_puede_editar() THEN
        RAISE EXCEPTION 'Solo Comercial puede cambiar las reglas de referencia.' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM softland_auxiliar WHERE cod_aux = p_cod_aux) THEN
        RAISE EXCEPTION 'El cliente Softland % no existe.', p_cod_aux USING ERRCODE = '22023';
    END IF;
    FOREACH v_cod IN ARRAY ARRAY[coalesce(nullif(p->>'tipo_oc', ''), '801'), coalesce(nullif(p->>'tipo_hes', ''), 'HES'),
                                 coalesce(nullif(p->>'tipo_contrato', ''), '803')] LOOP
        IF upper(btrim(v_cod)) !~ '^[0-9A-Z]{1,3}$' THEN
            RAISE EXCEPTION 'Código de tipo de referencia inválido: «%» (1 a 3 letras o números, p. ej. 801).', v_cod USING ERRCODE = '22023';
        END IF;
    END LOOP;
    SELECT to_jsonb(k) INTO v_antes FROM cliente_regla_referencia k WHERE cod_aux = p_cod_aux;
    INSERT INTO cliente_regla_referencia AS k (cod_aux, exige_oc, tipo_oc, exige_hes, tipo_hes, exige_contrato, tipo_contrato,
                                               exige_posicion, factura_por_hes, notas, actualizado_por, actualizado_at)
    VALUES (p_cod_aux, coalesce((p->>'exige_oc')::BOOLEAN, FALSE), upper(btrim(coalesce(nullif(p->>'tipo_oc', ''), '801'))),
            coalesce((p->>'exige_hes')::BOOLEAN, FALSE), upper(btrim(coalesce(nullif(p->>'tipo_hes', ''), 'HES'))),
            coalesce((p->>'exige_contrato')::BOOLEAN, FALSE), upper(btrim(coalesce(nullif(p->>'tipo_contrato', ''), '803'))),
            coalesce((p->>'exige_posicion')::BOOLEAN, FALSE), coalesce((p->>'factura_por_hes')::BOOLEAN, FALSE),
            nullif(btrim(p->>'notas'), ''), auth.uid(), NOW())
    ON CONFLICT (cod_aux) DO UPDATE SET
        exige_oc = EXCLUDED.exige_oc, tipo_oc = EXCLUDED.tipo_oc, exige_hes = EXCLUDED.exige_hes, tipo_hes = EXCLUDED.tipo_hes,
        exige_contrato = EXCLUDED.exige_contrato, tipo_contrato = EXCLUDED.tipo_contrato, exige_posicion = EXCLUDED.exige_posicion,
        factura_por_hes = EXCLUDED.factura_por_hes, notas = EXCLUDED.notas, actualizado_por = auth.uid(), actualizado_at = NOW();
    SELECT to_jsonb(k) INTO v_despues FROM cliente_regla_referencia k WHERE cod_aux = p_cod_aux;
    IF (v_antes - 'actualizado_at' - 'actualizado_por') IS DISTINCT FROM (v_despues - 'actualizado_at' - 'actualizado_por') THEN
        INSERT INTO cliente_regla_referencia_historial (cod_aux, antes, despues) VALUES (p_cod_aux, v_antes, v_despues);
    END IF;
    RETURN jsonb_build_object('ok', TRUE);
END $$;

-- Comercial agrega o corrige una referencia (también después de aprobado; no después de facturado).
CREATE OR REPLACE FUNCTION rpc_estado_pago_referencia_guardar(p_id UUID, p JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v estado_pago%ROWTYPE; v_ref UUID;
BEGIN
    IF NOT fn_estado_pago_puede_gestionar() THEN
        RAISE EXCEPTION 'Sin permiso para modificar estados de pago.' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v FROM estado_pago WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Estado de pago inexistente.' USING ERRCODE = '22023'; END IF;
    IF v.estado IN ('facturado','anulado') THEN
        RAISE EXCEPTION 'No se cambian referencias de un estado de pago %.', v.estado USING ERRCODE = '22023';
    END IF;
    v_ref := fn_ep_ref_insertar(p_id, p, 'sicom', fn_ep_actor());
    PERFORM fn_ep_evento(p_id, 'referencia', format('%s %s del %s%s', upper(p->>'tipo'), btrim(p->>'numero'),
                                                     to_char((p->>'fecha')::DATE, 'DD-MM-YYYY'),
                                                     CASE WHEN v.exportado_at IS NOT NULL THEN ' (ya exportado: vuelva a descargar el archivo)' ELSE '' END));
    RETURN jsonb_build_object('ok', TRUE, 'id', v_ref, 'faltan', to_jsonb(fn_ep_referencias_faltan(p_id)));
END $$;

CREATE OR REPLACE FUNCTION rpc_estado_pago_referencia_quitar(p_ref_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r estado_pago_referencia%ROWTYPE; v estado_pago%ROWTYPE;
BEGIN
    IF NOT fn_estado_pago_puede_gestionar() THEN
        RAISE EXCEPTION 'Sin permiso para modificar estados de pago.' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO r FROM estado_pago_referencia WHERE id = p_ref_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Referencia inexistente.' USING ERRCODE = '22023'; END IF;
    SELECT * INTO v FROM estado_pago WHERE id = r.estado_pago_id FOR UPDATE;
    IF v.estado IN ('facturado','anulado') THEN
        RAISE EXCEPTION 'No se cambian referencias de un estado de pago %.', v.estado USING ERRCODE = '22023';
    END IF;
    DELETE FROM estado_pago_referencia WHERE id = p_ref_id;
    PERFORM fn_ep_evento(r.estado_pago_id, 'referencia_quitada', format('%s %s', r.tipo, r.numero));
    RETURN jsonb_build_object('ok', TRUE);
END $$;

-- ─── Link público: muestra qué referencias pide el cliente ─────────────────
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
        'contrato', v_c.codigo, 'contrato_nombre', v_c.nombre, 'valor_uf', v.valor_uf, 'valor_uf_fecha', v.valor_uf_fecha,
        'neto', v.neto, 'iva', v.iva, 'total', v.total, 'vence', v.token_vence,
        'pide', fn_ep_regla_json(v.cod_aux) - 'configurada' - 'tipo_oc' - 'tipo_hes' - 'tipo_contrato',
        'referencias', (SELECT coalesce(jsonb_agg(x - 'origen' - 'ingresado_nombre'), '[]'::jsonb)
                          FROM jsonb_array_elements(fn_ep_referencias_json(v.id, FALSE)) x),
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

-- Responder con referencias (nueva firma de 5 argumentos). La de 4 queda como atajo sin referencias.
CREATE OR REPLACE FUNCTION rpc_estado_pago_responder(p_token TEXT, p_accion TEXT, p_nombre TEXT, p_comentario TEXT,
                                                     p_referencias JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v estado_pago%ROWTYPE; v_h JSONB; v_ip TEXT; v_ag TEXT; v_r JSONB; v_n INTEGER := 0;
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
    IF p_referencias IS NOT NULL AND (jsonb_typeof(p_referencias) <> 'array' OR jsonb_array_length(p_referencias) > 10) THEN
        RAISE EXCEPTION 'Referencias inválidas (máximo 10).' USING ERRCODE = '22023';
    END IF;
    -- Las referencias se guardan solo al aprobar (si algo está mal, falla todo y el cliente corrige).
    IF p_accion = 'aprobar' AND p_referencias IS NOT NULL THEN
        FOR v_r IN SELECT * FROM jsonb_array_elements(p_referencias) LOOP
            IF btrim(coalesce(v_r->>'numero', '')) = '' THEN CONTINUE; END IF;   -- fila vacía del formulario
            PERFORM fn_ep_ref_insertar(v.id, v_r, 'cliente', btrim(p_nombre) || ' (cliente)');
            v_n := v_n + 1;
        END LOOP;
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
                         concat_ws(' · ', nullif(btrim(p_comentario), ''),
                                   CASE WHEN v_n > 0 THEN format('%s referencia(s) del cliente', v_n) END),
                         left(btrim(p_nombre), 120) || ' (cliente)', nullif(v_ip, ''));
    RETURN jsonb_build_object('ok', TRUE, 'estado', CASE WHEN p_accion = 'aprobar' THEN 'aprobado' ELSE 'observado' END,
                              'referencias', v_n);
END $$;

CREATE OR REPLACE FUNCTION rpc_estado_pago_responder(p_token TEXT, p_accion TEXT, p_nombre TEXT, p_comentario TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
    SELECT rpc_estado_pago_responder(p_token, p_accion, p_nombre, p_comentario, NULL::JSONB);
$$;

-- ─── Detalle y lista: referencias, UF y lo que falta ───────────────────────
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
               'regla_uf', coalesce(k.regla_uf, 'ultimo_dia'),
               'uf_oficial', (SELECT jsonb_build_object('fecha', f.d, 'valor', fn_uf_del_dia(f.d))
                                FROM (SELECT fn_ep_fecha_uf(e.periodo, k.regla_uf) AS d) f),
               'regla_referencia', fn_ep_regla_json(e.cod_aux),
               'referencias', fn_ep_referencias_json(e.id, TRUE),
               'referencias_faltan', to_jsonb(fn_ep_referencias_faltan(e.id)),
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
                'version', e.version, 'generado_at', e.generado_at,
                'valor_uf', e.valor_uf, 'valor_uf_fuente', e.valor_uf_fuente,
                'referencias_faltan', to_jsonb(fn_ep_referencias_faltan(e.id))) ORDER BY c.codigo)
              FROM estado_pago e JOIN contratos c ON c.id = e.contrato_id
             WHERE e.periodo = v_per AND e.estado <> 'anulado'), '[]'::jsonb),
        'sin_generar', coalesce((
            SELECT jsonb_agg(jsonb_build_object('contrato_id', c.id, 'contrato', c.codigo, 'cliente', c.cliente) ORDER BY c.codigo)
              FROM contratos c
             WHERE EXISTS (SELECT 1 FROM contrato_tarifa t WHERE t.contrato_id = c.id AND t.vigente_desde <= v_fin
                                                             AND coalesce(t.vigente_hasta, v_fin) >= v_per)
               AND NOT EXISTS (SELECT 1 FROM estado_pago e WHERE e.contrato_id = c.id AND e.periodo = v_per AND e.estado <> 'anulado')), '[]'::jsonb),
        'hay_tarifas_uf', EXISTS (SELECT 1 FROM contrato_tarifa t WHERE t.moneda = 'UF' AND t.vigente_desde <= v_fin
                                                                   AND coalesce(t.vigente_hasta, v_fin) >= v_per),
        'uf_fin_mes', jsonb_build_object('fecha', v_fin, 'valor', fn_uf_del_dia(v_fin))
    );
END $$;

-- ─── Archivo de carga para Softland: bloquea sin referencias y divide por HES ─
CREATE OR REPLACE FUNCTION rpc_estado_pago_exportar(p_ids UUID[], p_fecha DATE DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_malo RECORD; v_filas JSONB; v_faltan TEXT[];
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
    -- Sin la referencia que pide el cliente, la minera rechaza la factura: no sale el archivo.
    FOR v_malo IN SELECT e.id, c.codigo FROM estado_pago e JOIN contratos c ON c.id = e.contrato_id
                   WHERE e.id = ANY (p_ids) ORDER BY c.codigo LOOP
        v_faltan := fn_ep_referencias_faltan(v_malo.id);
        IF cardinality(v_faltan) > 0 THEN
            RAISE EXCEPTION '%: %. Agréguelo en el estado de pago antes de exportar.', v_malo.codigo,
                array_to_string(v_faltan, '; ') USING ERRCODE = '22023';
        END IF;
    END LOOP;

    WITH e AS (
        SELECT e.id, e.cod_aux, e.periodo, c.codigo AS contrato, r.factura_por_hes, r.tipo_oc, r.tipo_hes, r.tipo_contrato,
               (SELECT count(*) FROM estado_pago_referencia h WHERE h.estado_pago_id = e.id AND h.tipo = 'HES') AS n_hes
          FROM estado_pago e JOIN contratos c ON c.id = e.contrato_id
          CROSS JOIN LATERAL fn_ep_regla(e.cod_aux) r
         WHERE e.id = ANY (p_ids)
    ), hes AS (
        SELECT h.estado_pago_id, h.patentes,
               row_number() OVER (PARTITION BY h.estado_pago_id ORDER BY h.orden, h.created_at) AS n
          FROM estado_pago_referencia h WHERE h.estado_pago_id = ANY (p_ids) AND h.tipo = 'HES'
    ), l AS (
        SELECT e.id AS ep, e.cod_aux, e.periodo, e.contrato, e.tipo_oc, e.tipo_hes, e.tipo_contrato,
               CASE WHEN e.factura_por_hes AND e.n_hes > 1
                    THEN coalesce((SELECT min(hes.n) FROM hes WHERE hes.estado_pago_id = e.id
                                                               AND fn_ep_norm_patente(x.patente) = ANY (hes.patentes)), 1)
                    ELSE 1 END AS factura,
               CASE WHEN e.factura_por_hes AND e.n_hes > 1 THEN e.n_hes ELSE 1 END AS n_facturas,
               (e.factura_por_hes AND e.n_hes > 1) AS dividida,
               coalesce(x.patente, '') AS patente, coalesce(x.ceco, '') AS ceco, x.monto
          FROM e JOIN estado_pago_linea x ON x.estado_pago_id = e.id
    ), g AS (
        SELECT ep, cod_aux, periodo, contrato, tipo_oc, tipo_hes, tipo_contrato, factura, n_facturas, dividida, patente, ceco,
               sum(monto) AS neto
          FROM l GROUP BY ep, cod_aux, periodo, contrato, tipo_oc, tipo_hes, tipo_contrato, factura, n_facturas, dividida, patente, ceco
    ), r AS (
        SELECT g.*, round(g.neto * 0.19) AS iva_fila,
               round(sum(g.neto) OVER (PARTITION BY g.ep, g.factura) * 0.19) AS iva_factura,
               row_number() OVER (PARTITION BY g.ep, g.factura ORDER BY g.patente DESC) AS n_desde_fin
          FROM g
    ), x AS (
        -- La última fila de cada factura absorbe el redondeo: suma del IVA de la factura = 19 % de su neto.
        SELECT r.*, CASE WHEN r.n_desde_fin = 1
                         THEN r.iva_fila + (r.iva_factura - sum(r.iva_fila) OVER (PARTITION BY r.ep, r.factura)) ELSE r.iva_fila END AS iva
          FROM r
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object(
               'estado_pago_id', x.ep, 'cod_aux', x.cod_aux, 'rut', s.rut, 'cliente', s.nombre,
               'fecha', coalesce(p_fecha, CURRENT_DATE), 'periodo', x.periodo, 'contrato', x.contrato,
               'factura', x.factura, 'n_facturas', x.n_facturas,
               'patente', nullif(x.patente, ''), 'ceco', nullif(x.ceco, ''),
               'glosa', btrim(format('Arriendo %s %s %s', to_char(x.periodo, 'MM-YYYY'), x.patente, x.contrato)),
               'neto', x.neto, 'iva', x.iva, 'total', x.neto + x.iva,
               'referencias', coalesce((
                   SELECT jsonb_agg(jsonb_build_object(
                              'tipo', q.tipo,
                              'codigo', CASE q.tipo WHEN 'OC' THEN x.tipo_oc WHEN 'HES' THEN x.tipo_hes ELSE x.tipo_contrato END,
                              'numero', q.numero, 'fecha', q.fecha, 'posicion', q.posicion)
                              ORDER BY array_position(ARRAY['OC','HES','CONTRATO'], q.tipo), q.orden, q.created_at)
                     FROM (SELECT q0.*, row_number() OVER (PARTITION BY q0.tipo ORDER BY q0.orden, q0.created_at) AS n_hes
                             FROM estado_pago_referencia q0 WHERE q0.estado_pago_id = x.ep) q
                    WHERE q.tipo <> 'HES' OR NOT x.dividida OR q.n_hes = x.factura), '[]'::jsonb))
               ORDER BY x.contrato, x.factura, x.patente), '[]'::jsonb)
      INTO v_filas
      FROM x LEFT JOIN softland_auxiliar s ON s.cod_aux = x.cod_aux;
    UPDATE estado_pago SET exportado_at = NOW(), exportado_por = auth.uid() WHERE id = ANY (p_ids);
    INSERT INTO estado_pago_evento (estado_pago_id, evento, detalle, actor_id, actor_nombre)
    SELECT id, 'exportado', 'Archivo de carga para Softland', auth.uid(), fn_ep_actor() FROM estado_pago WHERE id = ANY (p_ids);
    RETURN jsonb_build_object('filas', v_filas);
END $$;

-- ─── 4. Posible ingreso no cobrado (horas GPS vs facturadas) ───────────────
-- Espejo de detectarFugas() en frontend/src/lib/finanzas/fuga-ingresos.ts.
CREATE OR REPLACE FUNCTION rpc_estado_pago_fuga(p_periodo DATE)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_per DATE := date_trunc('month', p_periodo)::DATE; v_fin DATE; v_out JSONB;
BEGIN
    IF NOT fn_estado_pago_puede_ver() THEN
        RAISE EXCEPTION 'Sin permiso para ver los estados de pago.' USING ERRCODE = '42501';
    END IF;
    v_fin := (v_per + INTERVAL '1 month - 1 day')::DATE;
    WITH ep AS (
        SELECT e.id, e.contrato_id, c.codigo AS contrato, e.estado, e.valor_uf,
               coalesce(k.descuenta_indisponibilidad, FALSE) AS descuenta, coalesce(k.umbral_horas, 0) AS umbral,
               coalesce(k.codigos_indisponible, ARRAY['M','T','F']) AS cod_ind,
               coalesce(k.codigos_facturables, ARRAY['A','C']) AS cod_fac,
               coalesce(k.prorratea, TRUE) AS prorratea, coalesce(k.base_dias, 'calendario') AS base_dias
          FROM estado_pago e JOIN contratos c ON c.id = e.contrato_id
          LEFT JOIN contrato_condicion k ON k.contrato_id = e.contrato_id
         WHERE e.periodo = v_per AND e.estado <> 'anulado'
    ), lin AS (
        SELECT l.estado_pago_id AS ep_id, l.activo_id,
               (array_agg(l.origen->>'tarifa_id' ORDER BY l.orden) FILTER (WHERE l.concepto = 'arriendo'))[1] AS tarifa_id,
               max((l.origen->>'dias_facturables')::INTEGER) FILTER (WHERE l.concepto = 'arriendo') AS dias_fact,
               max((l.origen->>'dias_mes')::INTEGER) FILTER (WHERE l.concepto = 'arriendo') AS dias_mes,
               coalesce(sum(l.cantidad) FILTER (WHERE l.concepto = 'horas_extra'), 0) AS h_extra,
               coalesce(sum(l.cantidad) FILTER (WHERE l.concepto = 'arriendo' AND l.unidad = 'hora'), 0) AS h_arr,
               coalesce(sum(l.cantidad) FILTER (WHERE l.concepto = 'minimo_horas'), 0) AS h_min,
               bool_or(l.concepto = 'indisponibilidad') AS con_indisp,
               coalesce(sum(l.monto) FILTER (WHERE l.concepto = 'ajuste' AND l.monto > 0), 0) AS aj_pos,
               coalesce(sum(l.monto) FILTER (WHERE l.concepto = 'ajuste' AND l.monto < 0), 0) AS aj_neg
          FROM estado_pago_linea l JOIN ep ON ep.id = l.estado_pago_id
         WHERE l.activo_id IS NOT NULL
         GROUP BY l.estado_pago_id, l.activo_id
    ), eqs AS (
        SELECT DISTINCT ep.id AS ep_id, d.activo_id
          FROM ep JOIN estado_diario_flota d ON d.contrato_id = ep.contrato_id AND d.fecha BETWEEN v_per AND v_fin
         WHERE d.estado_codigo::TEXT = ANY (ep.cod_fac)
        UNION
        SELECT ep_id, activo_id FROM lin
    ), med AS (
        SELECT q.ep_id, q.activo_id,
               coalesce((SELECT sum(greatest(coalesce(h.horometro_fin - h.horometro_ini, 0), 0))
                           FROM activo_horas_dia h
                           LEFT JOIN estado_diario_flota d ON d.activo_id = h.activo_id AND d.fecha = h.fecha
                          WHERE h.activo_id = q.activo_id AND h.fecha BETWEEN v_per AND v_fin
                            AND (d.contrato_id = ep.contrato_id OR d.contrato_id IS NULL)), 0) AS horas_gps,
               (SELECT count(*) FROM estado_diario_flota d
                 WHERE d.activo_id = q.activo_id AND d.contrato_id = ep.contrato_id AND d.fecha BETWEEN v_per AND v_fin
                   AND d.estado_codigo::TEXT = ANY (ep.cod_ind) AND NOT (d.estado_codigo::TEXT = ANY (ep.cod_fac)))::INTEGER AS dias_ind,
               (SELECT count(*) FROM estado_diario_flota d
                 WHERE d.activo_id = q.activo_id AND d.contrato_id = ep.contrato_id AND d.fecha BETWEEN v_per AND v_fin
                   AND d.estado_codigo::TEXT = ANY (ep.cod_fac))::INTEGER AS dias_fac_reales
          FROM eqs q JOIN ep ON ep.id = q.ep_id
    ), x AS (
        SELECT m.ep_id, m.activo_id, m.horas_gps, m.dias_ind, m.dias_fac_reales,
               ep.contrato, ep.estado, ep.descuenta, ep.umbral, ep.prorratea, ep.base_dias,
               a.patente, a.codigo, (l.activo_id IS NOT NULL) AS tiene_linea,
               coalesce(l.dias_fact, 0) AS dias_fact, coalesce(l.dias_mes, v_fin - v_per + 1) AS dias_mes,
               coalesce(l.h_extra, 0) AS h_extra, coalesce(l.h_arr, 0) AS h_arr, coalesce(l.h_min, 0) AS h_min,
               coalesce(l.con_indisp, FALSE) AS con_indisp, coalesce(l.aj_pos, 0) AS aj_pos, coalesce(l.aj_neg, 0) AS aj_neg,
               t.modalidad, t.valor, t.horas_incluidas_mes AS incl, t.valor_hora_extra AS v_extra,
               CASE WHEN t.moneda = 'UF' THEN ep.valor_uf ELSE 1 END AS fac
          FROM med m JOIN ep ON ep.id = m.ep_id
          JOIN activos a ON a.id = m.activo_id
          LEFT JOIN lin l ON l.ep_id = m.ep_id AND l.activo_id = m.activo_id
          LEFT JOIN contrato_tarifa t ON t.id = nullif(l.tarifa_id, '')::UUID
    ), y AS (
        SELECT x.*,
               CASE WHEN x.prorratea AND x.dias_fact > 0 AND x.dias_fact < x.dias_mes
                    THEN coalesce(x.incl, 0) * x.dias_fact / x.dias_mes ELSE coalesce(x.incl, 0) END AS incl_p
          FROM x
    ), alertas AS (
        SELECT y.ep_id, y.contrato, y.estado, y.patente, y.codigo, 'horas_extra_sin_cobrar' AS tipo, 'no_cobrado' AS sentido,
               round(y.horas_gps - y.incl_p - y.h_extra, 1) AS horas, NULL::INTEGER AS dias,
               round((y.horas_gps - y.incl_p - y.h_extra) * y.v_extra * y.fac) AS monto_estimado,
               format('GPS %s h en el mes; incluidas %s h; cobradas %s h extra%s', round(y.horas_gps, 1), round(y.incl_p, 1),
                      round(y.h_extra, 1), CASE WHEN y.v_extra IS NULL THEN ' (la tarifa no tiene valor de hora extra)' ELSE '' END) AS detalle
          FROM y
         WHERE y.modalidad IN ('mensual','diaria') AND coalesce(y.incl, 0) > 0
           AND y.horas_gps - y.incl_p - y.h_extra > 1 AND y.aj_pos = 0
        UNION ALL
        SELECT y.ep_id, y.contrato, y.estado, y.patente, y.codigo, 'horas_sin_cobrar', 'no_cobrado',
               round(y.horas_gps - y.h_arr - y.h_min, 1), NULL,
               round((y.horas_gps - y.h_arr - y.h_min) * y.valor * y.fac),
               format('GPS %s h en el mes; cobradas %s h (%s trabajadas + %s de mínimo)', round(y.horas_gps, 1),
                      round(y.h_arr + y.h_min, 1), round(y.h_arr, 1), round(y.h_min, 1))
          FROM y
         WHERE y.modalidad = 'horaria' AND y.horas_gps - y.h_arr - y.h_min > 1 AND y.aj_pos = 0
        UNION ALL
        SELECT y.ep_id, y.contrato, y.estado, y.patente, y.codigo, 'indisponibilidad_sin_descuento', 'cobrado_de_mas',
               NULL, y.dias_ind,
               -round(y.dias_ind * CASE WHEN y.modalidad = 'mensual'
                                        THEN y.valor / CASE WHEN y.base_dias = '30' THEN 30 ELSE y.dias_mes END
                                        ELSE y.valor END * y.fac),
               format('%s día(s) M/T/F que el contrato descuenta (desde %s h) y el estado de pago cobra completos', y.dias_ind, y.umbral)
          FROM y
         WHERE y.descuenta AND y.modalidad IN ('mensual','diaria') AND y.dias_ind > 0 AND y.dias_ind * 24 >= y.umbral
           AND NOT y.con_indisp AND y.aj_neg = 0
        UNION ALL
        SELECT y.ep_id, y.contrato, y.estado, y.patente, y.codigo, 'equipo_sin_cobro', 'no_cobrado',
               round(y.horas_gps, 1), y.dias_fac_reales, NULL,
               format('%s día(s) en contrato y %s h GPS sin línea en el estado de pago (¿falta la tarifa?)',
                      y.dias_fac_reales, round(y.horas_gps, 1))
          FROM y
         WHERE NOT y.tiene_linea AND y.dias_fac_reales > 0
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object(
               'estado_pago_id', ep_id, 'contrato', contrato, 'estado', estado, 'patente', patente, 'codigo', codigo,
               'tipo', tipo, 'sentido', sentido, 'horas', horas, 'dias', dias, 'monto_estimado', monto_estimado, 'detalle', detalle)
               ORDER BY sentido DESC, abs(coalesce(monto_estimado, 0)) DESC, contrato, patente), '[]'::jsonb)
      INTO v_out FROM alertas;
    RETURN jsonb_build_object('periodo', v_per, 'tolerancia_horas', 1, 'alertas', v_out);
END $$;

-- ─── 5. Grants ──────────────────────────────────────────────────────────────
DO $$
DECLARE f TEXT;
BEGIN
    FOREACH f IN ARRAY ARRAY[
        'rpc_estado_pago_uf_cambiar(uuid, numeric, text)', 'rpc_reglas_referencia_lista()',
        'rpc_cliente_regla_referencia_guardar(text, jsonb)', 'rpc_estado_pago_referencia_guardar(uuid, jsonb)',
        'rpc_estado_pago_referencia_quitar(uuid)', 'rpc_estado_pago_fuga(date)',
        'rpc_contrato_condicion_guardar(uuid, jsonb)', 'rpc_estado_pago_detalle(uuid)', 'rpc_estado_pago_lista(date)',
        'rpc_estado_pago_exportar(uuid[], date)'
    ] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
    END LOOP;
END $$;
REVOKE ALL ON FUNCTION rpc_estado_pago_publico(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION rpc_estado_pago_responder(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION rpc_estado_pago_responder(TEXT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rpc_estado_pago_publico(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION rpc_estado_pago_responder(TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION rpc_estado_pago_responder(TEXT, TEXT, TEXT, TEXT, JSONB) TO anon, authenticated;

-- ─── 6. Cron (pg_cron + pg_net) y relleno ──────────────────────────────────
-- 08:05 Chile (11:05 UTC): pide la UF del año. Cada hora a los :25 procesa respuestas (no hace nada si no hay).
DO $$
BEGIN
    PERFORM cron.unschedule(jobname) FROM cron.job WHERE jobname IN ('indicador-uf-solicitar', 'indicador-procesar');
    PERFORM cron.schedule('indicador-uf-solicitar', '5 11 * * *', $c$SELECT public.fn_indicador_solicitar_uf()$c$);
    PERFORM cron.schedule('indicador-procesar', '25 * * * *', $c$SELECT public.fn_indicador_procesar()$c$);
END $$;

-- Relleno de los últimos 60 días: el año en curso y, si toca, el anterior.
SELECT fn_indicador_solicitar_uf(a)
  FROM (SELECT DISTINCT extract(year FROM d)::INTEGER AS a
          FROM (VALUES ((NOW() AT TIME ZONE 'America/Santiago')::DATE),
                       ((NOW() AT TIME ZONE 'America/Santiago')::DATE - 60)) v(d)) z;

COMMIT;
