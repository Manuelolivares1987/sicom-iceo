-- ============================================================================
-- SICOM-ICEO | 761 — Finanzas: conciliación bancaria (cartola Santander)
-- ============================================================================
-- Dolor (Pillado, 05-12-2026): la conciliación se hacía «con cartola, regla y
-- lápiz» una vez a la semana. Clientes chicos transfieren sin glosa (se cuadra
-- por monto); una nómina de pago a proveedores es UN cargo en la cartola; a
-- oct-2026 había 300 de 945 cargos sin registro. Banco Santander, cuenta
-- contable 1-1-01-02.
--
-- Decisiones del dueño:
--   · SICOM NO escribe en Softland. Lo conciliado sale en un ARCHIVO DE CARGA
--     (formato provisional, pendiente con el consultor: vive en el front).
--   · Conexión directa al banco: después. Hoy se sube el Excel de la cartola y
--     se lee EN EL NAVEGADOR; acá llegan las filas ya leídas.
--
-- Motor de sugerencias (Xero / NetSuite / Odoo / Chipax), en este orden:
--   1. Folio de una factura abierta escrito en la glosa.
--   2. RUT del depositante (Santander lo pone al inicio de la glosa) → cliente.
--   3. Monto exacto de una factura abierta del cliente probable (±3 días del
--      vencimiento suben la confianza). Sin cliente: monto exacto en toda la
--      cartera = «Revisar», nunca automático.
--   4. Combinación de 2 a 4 facturas abiertas del mismo cliente que suman el
--      abono (máx. 14 facturas por cliente: barato en la base NANO).
--   5. Reglas del usuario y MEMORIA: al confirmar «este depositante = este
--      cliente» (o «esta glosa = esta cuenta») se aprende sola.
--   Solo lo EXACTO queda en «Listos para confirmar» (se confirma en lote con
--   un clic, nunca solo: es dinero). Lo demás va a «Revisar» con la razón en
--   palabras, o a «Sin pista».
--
-- Saldo disponible de una factura = saldo en Softland − lo conciliado en SICOM
-- que Softland todavía no registra (pagos de Softland en esa factura desde la
-- fecha del primer abono conciliado, −3 días, se descuentan). Así una factura
-- no se concilia dos veces mientras el archivo de carga no se sube.
--
-- Seguridad (MIG760): tablas con RLS (lectura = fn_finanzas_puede_ver), sin
-- GRANT a anon, escrituras SOLO por RPC SECURITY DEFINER que verifican
-- fn_banco_puede_operar (finanzas/edit) y fijan search_path.
-- ADITIVA.
-- ============================================================================

BEGIN;

-- ############################################################################
-- 1. TABLAS
-- ############################################################################

CREATE TABLE IF NOT EXISTS banco_cartola (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    banco           TEXT NOT NULL DEFAULT 'santander',
    cuenta          TEXT NOT NULL,                       -- n° de cuenta corriente
    cuenta_contable TEXT NOT NULL DEFAULT '1-1-01-02',
    numero          INTEGER,                             -- «Número cartola»
    desde           DATE,
    hasta           DATE,
    saldo_inicial   NUMERIC(16,2),
    saldo_final     NUMERIC(16,2),
    archivo_nombre  TEXT,
    archivo_hash    TEXT NOT NULL,                       -- SHA-256 del archivo: no se sube dos veces
    n_movimientos   INTEGER NOT NULL DEFAULT 0,
    n_nuevos        INTEGER NOT NULL DEFAULT 0,
    subido_por      UUID,
    subido_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT banco_cartola_hash_uq UNIQUE (archivo_hash)
);
CREATE INDEX IF NOT EXISTS idx_banco_cartola_hasta ON banco_cartola (cuenta, hasta DESC);
COMMENT ON TABLE banco_cartola IS 'Cartolas bancarias subidas (Excel/CSV leído en el navegador). MIG761.';

CREATE TABLE IF NOT EXISTS banco_movimiento (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    cartola_id       UUID NOT NULL REFERENCES banco_cartola (id),   -- la primera que lo trajo
    cuenta           TEXT NOT NULL,
    fecha            DATE NOT NULL,
    glosa            TEXT NOT NULL DEFAULT '',
    rut              TEXT,                                -- normalizado sin puntos ni guion (775270373)
    num_doc          TEXT,
    sucursal         TEXT,
    cargo            NUMERIC(16,2) NOT NULL DEFAULT 0 CHECK (cargo >= 0),
    abono            NUMERIC(16,2) NOT NULL DEFAULT 0 CHECK (abono >= 0),
    monto            NUMERIC(16,2) GENERATED ALWAYS AS (abono - cargo) STORED,
    estado           TEXT NOT NULL DEFAULT 'pendiente'
                     CHECK (estado IN ('pendiente','sugerido','conciliado','ignorado')),
    sugerencia       JSONB,
    sugerido_at      TIMESTAMPTZ,
    motivo_ignorado  TEXT,
    conciliado_por   UUID,
    conciliado_at    TIMESTAMPTZ,
    hash             TEXT NOT NULL,                       -- re-subir la cartola no duplica
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT banco_movimiento_hash_uq UNIQUE (hash),
    CONSTRAINT banco_movimiento_un_lado CHECK ((cargo > 0) <> (abono > 0))
);
CREATE INDEX IF NOT EXISTS idx_banco_mov_estado ON banco_movimiento (estado, fecha);
CREATE INDEX IF NOT EXISTS idx_banco_mov_cartola ON banco_movimiento (cartola_id);
CREATE INDEX IF NOT EXISTS idx_banco_mov_fecha ON banco_movimiento (cuenta, fecha DESC);
COMMENT ON TABLE banco_movimiento IS 'Movimientos de cartola (uno por línea, hash único). MIG761.';

CREATE TABLE IF NOT EXISTS banco_regla (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nombre           TEXT,
    tipo_patron      TEXT NOT NULL CHECK (tipo_patron IN ('rut','glosa','contiene','regex')),
    patron           TEXT NOT NULL,
    sentido          TEXT NOT NULL DEFAULT 'ambos' CHECK (sentido IN ('abono','cargo','ambos')),
    destino          TEXT NOT NULL CHECK (destino IN ('cxc','proveedor','cuenta')),
    cod_aux          TEXT,                                -- cliente/proveedor en Softland
    proveedor_id     UUID,
    cuenta_contable  TEXT,
    glosa_contable   TEXT,
    origen           TEXT NOT NULL DEFAULT 'usuario' CHECK (origen IN ('usuario','aprendida')),
    activa           BOOLEAN NOT NULL DEFAULT TRUE,
    veces_usada      INTEGER NOT NULL DEFAULT 0,
    ultima_vez       TIMESTAMPTZ,
    creada_por       UUID,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT banco_regla_destino_ok CHECK (
        (destino = 'cxc' AND cod_aux IS NOT NULL) OR
        (destino = 'proveedor' AND (cod_aux IS NOT NULL OR proveedor_id IS NOT NULL)) OR
        (destino = 'cuenta' AND cuenta_contable IS NOT NULL))
);
-- La memoria aprende UNA regla por patrón (la última confirmación manda).
CREATE UNIQUE INDEX IF NOT EXISTS uq_banco_regla_aprendida
    ON banco_regla (tipo_patron, patron, sentido) WHERE origen = 'aprendida';
CREATE INDEX IF NOT EXISTS idx_banco_regla_activa ON banco_regla (activa, tipo_patron);
COMMENT ON TABLE banco_regla IS 'Reglas de conciliación (del usuario o aprendidas al confirmar). MIG761.';

CREATE TABLE IF NOT EXISTS banco_conciliacion (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    movimiento_id    UUID NOT NULL REFERENCES banco_movimiento (id),
    grupo            UUID NOT NULL,                       -- una confirmación = un grupo (se deshace junto)
    destino          TEXT NOT NULL CHECK (destino IN ('cxc','proveedor','cuenta')),
    cod_aux          TEXT,
    tipo_doc         TEXT,                                -- V1/V2 (factura cliente) u otro
    folio            BIGINT,
    proveedor_id     UUID,
    cuenta_contable  TEXT,
    monto            NUMERIC(16,2) NOT NULL CHECK (monto > 0),
    glosa            TEXT,
    origen           TEXT NOT NULL DEFAULT 'manual' CHECK (origen IN ('lote','sugerencia','manual')),
    motor            TEXT,
    creado_por       UUID,
    creado_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deshecho_at      TIMESTAMPTZ,
    deshecho_por     UUID,
    motivo_deshacer  TEXT,
    exportado_at     TIMESTAMPTZ,
    exportado_por    UUID,
    CONSTRAINT banco_conc_cxc_ok CHECK (destino <> 'cxc' OR (cod_aux IS NOT NULL AND tipo_doc IS NOT NULL AND folio IS NOT NULL)),
    CONSTRAINT banco_conc_cuenta_ok CHECK (destino <> 'cuenta' OR cuenta_contable IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_banco_conc_mov ON banco_conciliacion (movimiento_id) WHERE deshecho_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_banco_conc_doc ON banco_conciliacion (cod_aux, tipo_doc, folio) WHERE deshecho_at IS NULL AND destino = 'cxc';
CREATE INDEX IF NOT EXISTS idx_banco_conc_export ON banco_conciliacion (creado_at) WHERE deshecho_at IS NULL AND exportado_at IS NULL;
COMMENT ON TABLE banco_conciliacion IS
    'Movimiento ↔ documento (CxC, proveedor o cuenta) con monto aplicado. 1↔N y N↔1. Deshacer marca, no borra. MIG761.';

-- RLS: se lee con permiso de finanzas; nadie escribe directo (solo RPC).
ALTER TABLE banco_cartola      ENABLE ROW LEVEL SECURITY;
ALTER TABLE banco_movimiento   ENABLE ROW LEVEL SECURITY;
ALTER TABLE banco_regla        ENABLE ROW LEVEL SECURITY;
ALTER TABLE banco_conciliacion ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pol_banco_cartola_ver ON banco_cartola;
CREATE POLICY pol_banco_cartola_ver ON banco_cartola FOR SELECT TO authenticated USING (fn_finanzas_puede_ver());
DROP POLICY IF EXISTS pol_banco_movimiento_ver ON banco_movimiento;
CREATE POLICY pol_banco_movimiento_ver ON banco_movimiento FOR SELECT TO authenticated USING (fn_finanzas_puede_ver());
DROP POLICY IF EXISTS pol_banco_regla_ver ON banco_regla;
CREATE POLICY pol_banco_regla_ver ON banco_regla FOR SELECT TO authenticated USING (fn_finanzas_puede_ver());
DROP POLICY IF EXISTS pol_banco_conciliacion_ver ON banco_conciliacion;
CREATE POLICY pol_banco_conciliacion_ver ON banco_conciliacion FOR SELECT TO authenticated USING (fn_finanzas_puede_ver());

REVOKE ALL ON banco_cartola, banco_movimiento, banco_regla, banco_conciliacion FROM PUBLIC, anon, authenticated;
GRANT SELECT ON banco_cartola, banco_movimiento, banco_regla, banco_conciliacion TO authenticated;


-- ############################################################################
-- 2. AYUDANTES (RUT, glosa, permiso)
-- ############################################################################

-- RUT sin puntos ni guion, en mayúscula y sin ceros a la izquierda: 775270373.
CREATE OR REPLACE FUNCTION fn_banco_rut_norm(p TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT nullif(ltrim(upper(regexp_replace(coalesce(p, ''), '[^0-9Kk]', '', 'g')), '0'), '');
$$;

-- Dígito verificador (módulo 11) del cuerpo del RUT.
CREATE OR REPLACE FUNCTION fn_banco_rut_dv(p_cuerpo TEXT)
RETURNS TEXT LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE s INTEGER := 0; m INTEGER := 2; i INTEGER; r INTEGER;
BEGIN
    IF p_cuerpo IS NULL OR p_cuerpo !~ '^[0-9]+$' THEN RETURN NULL; END IF;
    FOR i IN REVERSE length(p_cuerpo)..1 LOOP
        s := s + substr(p_cuerpo, i, 1)::INTEGER * m;
        m := CASE WHEN m = 7 THEN 2 ELSE m + 1 END;
    END LOOP;
    r := 11 - (s % 11);
    RETURN CASE r WHEN 11 THEN '0' WHEN 10 THEN 'K' ELSE r::TEXT END;
END $$;

-- Santander escribe el RUT del depositante al inicio de la glosa, con ceros:
-- «0775270373 Transf. EMPRESA» → 775270373. Solo si el dígito verificador cuadra.
CREATE OR REPLACE FUNCTION fn_banco_rut_de_glosa(p_glosa TEXT)
RETURNS TEXT LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE m TEXT[]; n TEXT;
BEGIN
    m := regexp_match(upper(coalesce(p_glosa, '')), '^\s*([0-9]{8,9}[0-9K])(?:[^0-9A-Z]|$)');
    IF m IS NULL THEN RETURN NULL; END IF;
    n := fn_banco_rut_norm(m[1]);
    IF n IS NULL OR length(n) < 8 THEN RETURN NULL; END IF;      -- cuerpo de al menos 7 dígitos
    IF fn_banco_rut_dv(left(n, length(n) - 1)) <> right(n, 1) THEN RETURN NULL; END IF;
    RETURN n;
END $$;

-- Glosa «memorizable»: sin el RUT inicial, sin números ni signos.
-- «0763615715 PAGO PROVEEDOR ALBATRO» → «PAGO PROVEEDOR ALBATRO».
CREATE OR REPLACE FUNCTION fn_banco_glosa_norm(p_glosa TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT nullif(btrim(regexp_replace(
               regexp_replace(
                   regexp_replace(upper(coalesce(p_glosa, '')), '^\s*[0-9]{8,9}[0-9K](?:[^0-9A-Z]|$)', ' '),
                   '[^A-ZÁÉÍÓÚÑÜ]+', ' ', 'g'),
               '\s+', ' ', 'g')), '');
$$;

GRANT EXECUTE ON FUNCTION fn_banco_rut_norm(TEXT), fn_banco_rut_dv(TEXT), fn_banco_rut_de_glosa(TEXT),
                          fn_banco_glosa_norm(TEXT) TO authenticated;

-- Operar (cargar, confirmar, deshacer, ignorar, reglas, exportar) = finanzas/edit.
CREATE OR REPLACE FUNCTION fn_banco_puede_operar()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT fn_tiene_permiso_modulo('finanzas', 'edit', ARRAY['administrador','gerencia','subgerente_operaciones']);
$$;
REVOKE ALL ON FUNCTION fn_banco_puede_operar() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION fn_banco_puede_operar() TO authenticated;

CREATE OR REPLACE FUNCTION fn_banco_exigir(p_operar BOOLEAN)
RETURNS VOID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NOT fn_finanzas_puede_ver() THEN
        RAISE EXCEPTION 'Sin permiso para ver finanzas.' USING ERRCODE = '42501';
    END IF;
    IF p_operar AND NOT fn_banco_puede_operar() THEN
        RAISE EXCEPTION 'Sin permiso para conciliar (finanzas: editar).' USING ERRCODE = '42501';
    END IF;
END $$;
REVOKE ALL ON FUNCTION fn_banco_exigir(BOOLEAN) FROM PUBLIC, anon, authenticated;


-- Montos a la chilena: 1234567 → «1.234.567».
CREATE OR REPLACE FUNCTION fn_banco_clp(p NUMERIC)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT replace(to_char(round(p), 'FM999,999,999,999,990'), ',', '.');
$$;
GRANT EXECUTE ON FUNCTION fn_banco_clp(NUMERIC) TO authenticated;

-- El motor busca RUT por cada línea de la cartola: índice por RUT normalizado.
CREATE INDEX IF NOT EXISTS idx_softland_auxiliar_rut_norm ON softland_auxiliar (fn_banco_rut_norm(rut));


-- ############################################################################
-- 3. FACTURAS ABIERTAS CON SALDO DISPONIBLE (tabla temporal de la transacción)
-- ############################################################################
-- Tipo fijo de una factura abierta (las variables del motor no pueden ser del
-- tipo de una tabla temporal: se recrea en cada llamada).
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'banco_doc_abierto') THEN
        CREATE TYPE banco_doc_abierto AS (
            cod_aux TEXT, rut TEXT, cliente TEXT, tipo TEXT, folio BIGINT,
            emision DATE, vence DATE, saldo NUMERIC, disponible NUMERIC);
    END IF;
END $$;

-- p_excluir: movimientos que se van a recalcular (sus sugerencias no reservan).
-- Con p_excluir NULL se recalcula todo y nada reserva.
CREATE OR REPLACE FUNCTION fn_banco_preparar_docs(p_excluir UUID[])
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    DROP TABLE IF EXISTS _banco_docs;
    CREATE TEMP TABLE _banco_docs ON COMMIT DROP AS
    WITH d AS (
        SELECT cod_aux::TEXT AS cod_aux, fn_banco_rut_norm(rut) AS rut, cliente::TEXT AS cliente, tipo::TEXT AS tipo,
               folio::BIGINT AS folio, emision, vence, saldo::NUMERIC AS saldo
          FROM v_cxc_documento WHERE saldo > 0
    ),
    c AS (   -- lo conciliado en SICOM por factura
        SELECT bc.cod_aux, bc.tipo_doc, bc.folio, sum(bc.monto) AS aplicado, min(m.fecha) AS primera
          FROM banco_conciliacion bc JOIN banco_movimiento m ON m.id = bc.movimiento_id
         WHERE bc.deshecho_at IS NULL AND bc.destino = 'cxc'
         GROUP BY 1, 2, 3
    ),
    p AS (   -- lo que Softland ya registró como pago desde ese primer abono
        SELECT c.cod_aux, c.tipo_doc, c.folio, coalesce(sum(s.haber), 0) AS pagado_softland
          FROM c JOIN softland_cxc_mov s
            ON s.cod_aux = c.cod_aux AND s.tip_ref = c.tipo_doc AND s.num_ref = c.folio
           AND s.ttd_cod NOT IN ('NC') AND s.ttd_cod <> s.tip_ref
           AND coalesce(s.cpb_fec, s.fecha) >= c.primera - 3
         GROUP BY 1, 2, 3
    ),
    r AS (   -- reservado por sugerencias vigentes de movimientos que NO se recalculan
        SELECT l->>'cod_aux' AS cod_aux, l->>'tipo_doc' AS tipo_doc, (l->>'folio')::BIGINT AS folio,
               sum((l->>'monto')::NUMERIC) AS reservado
          FROM banco_movimiento m, jsonb_array_elements(m.sugerencia->'lineas') l
         WHERE p_excluir IS NOT NULL AND m.estado = 'sugerido' AND NOT (m.id = ANY(p_excluir))
           AND m.sugerencia->>'confianza' IN ('exacta','alta') AND l->>'destino' = 'cxc'
         GROUP BY 1, 2, 3
    )
    SELECT d.cod_aux, d.rut, d.cliente, d.tipo, d.folio, d.emision, d.vence, d.saldo,
           (d.saldo - greatest(0, coalesce(c.aplicado, 0) - coalesce(p.pagado_softland, 0)) - coalesce(r.reservado, 0))::NUMERIC AS disponible
      FROM d
      LEFT JOIN c ON (c.cod_aux, c.tipo_doc, c.folio) = (d.cod_aux, d.tipo, d.folio)
      LEFT JOIN p ON (p.cod_aux, p.tipo_doc, p.folio) = (d.cod_aux, d.tipo, d.folio)
      LEFT JOIN r ON (r.cod_aux, r.tipo_doc, r.folio) = (d.cod_aux, d.tipo, d.folio);
    DELETE FROM _banco_docs WHERE disponible <= 0;
    CREATE INDEX ON _banco_docs (cod_aux);
    CREATE INDEX ON _banco_docs (folio);
    CREATE INDEX ON _banco_docs (disponible);
    ANALYZE _banco_docs;
END $$;
REVOKE ALL ON FUNCTION fn_banco_preparar_docs(UUID[]) FROM PUBLIC, anon, authenticated;


-- ############################################################################
-- 4. MOTOR DE SUGERENCIAS
-- ############################################################################

-- Texto de la diferencia de días: «2 días antes», «el mismo día», «5 días después».
CREATE OR REPLACE FUNCTION fn_banco_dias_txt(p_dias INTEGER)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT CASE WHEN p_dias IS NULL THEN 'sin vencimiento'
                WHEN p_dias = 0 THEN 'vence el mismo día'
                WHEN p_dias > 0 THEN 'vence ' || p_dias || CASE WHEN p_dias = 1 THEN ' día' ELSE ' días' END || ' después'
                ELSE 'venció ' || abs(p_dias) || CASE WHEN abs(p_dias) = 1 THEN ' día' ELSE ' días' END || ' antes' END;
$$;

-- Línea de sugerencia para una factura.
CREATE OR REPLACE FUNCTION fn_banco_linea_doc(d banco_doc_abierto, p_monto NUMERIC)
RETURNS JSONB LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT jsonb_build_object('destino', 'cxc', 'cod_aux', d.cod_aux, 'tipo_doc', d.tipo, 'folio', d.folio,
                              'monto', p_monto, 'nombre', d.cliente, 'disponible', d.disponible, 'vence', d.vence);
$$;

-- Recalcula la sugerencia de los movimientos abiertos (todos o p_ids).
CREATE OR REPLACE FUNCTION fn_banco_sugerir_interno(p_ids UUID[])
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    m             banco_movimiento%ROWTYPE;
    d             banco_doc_abierto;
    v_sug         JSONB;
    v_lineas      JSONB;
    v_folios      BIGINT[];
    v_cliente     TEXT;
    v_cli_nombre  TEXT;
    v_cli_por     TEXT;      -- 'rut' | 'regla'
    v_regla       banco_regla%ROWTYPE;
    v_monto       NUMERIC;
    v_n           INTEGER;
    v_sum         NUMERIC;
    v_txt         TEXT;
    v_glosa_n     TEXT;
    v_cands       banco_doc_abierto[];
    i INTEGER; j INTEGER; k INTEGER; l INTEGER; n INTEGER;
    v_hechos      INTEGER := 0;
    v_oc          RECORD;
    v_aux_cod     TEXT;
    v_aux_nombre  TEXT;
BEGIN
    -- Facturas abiertas con saldo disponible (lo de p_ids no reserva: se recalcula).
    PERFORM fn_banco_preparar_docs(p_ids);

    FOR m IN
        SELECT * FROM banco_movimiento
         WHERE estado IN ('pendiente','sugerido') AND (p_ids IS NULL OR id = ANY(p_ids))
         ORDER BY fecha, created_at
         LIMIT 3000
    LOOP
        v_sug := NULL; v_cliente := NULL; v_cli_nombre := NULL; v_cli_por := NULL;
        v_monto := abs(m.monto);
        v_glosa_n := fn_banco_glosa_norm(m.glosa);

        -- Regla aplicable (usuario antes que aprendida; RUT > glosa > regex > contiene).
        SELECT * INTO v_regla FROM banco_regla r
         WHERE r.activa
           AND (r.sentido = 'ambos' OR r.sentido = CASE WHEN m.abono > 0 THEN 'abono' ELSE 'cargo' END)
           AND CASE r.tipo_patron
                 WHEN 'rut'      THEN m.rut IS NOT NULL AND r.patron = m.rut
                 WHEN 'glosa'    THEN v_glosa_n IS NOT NULL AND r.patron = v_glosa_n
                 WHEN 'contiene' THEN strpos(upper(m.glosa), upper(r.patron)) > 0
                 WHEN 'regex'    THEN m.glosa ~* r.patron
               END
         ORDER BY (r.origen = 'usuario') DESC,
                  array_position(ARRAY['rut','glosa','regex','contiene'], r.tipo_patron),
                  r.veces_usada DESC, r.created_at DESC
         LIMIT 1;

        IF m.abono > 0 THEN
            -- ── 1. Folio en la glosa ──────────────────────────────────────
            v_folios := ARRAY(
                SELECT DISTINCT (x[1])::BIGINT
                  FROM regexp_matches(regexp_replace(upper(m.glosa), '^\s*[0-9]{8,9}[0-9K](?:[^0-9A-Z]|$)', ' '),
                                      '(?:^|[^0-9])([0-9]{3,9})(?=[^0-9]|$)', 'g') x);
            IF array_length(v_folios, 1) > 0 THEN
                v_cands := ARRAY(SELECT ROW(b.*)::banco_doc_abierto FROM _banco_docs b WHERE b.folio = ANY(v_folios)
                                  ORDER BY (b.rut IS NOT DISTINCT FROM m.rut) DESC, b.vence NULLS LAST);
                n := coalesce(array_length(v_cands, 1), 0);
                IF n = 1 THEN
                    d := v_cands[1];
                    IF d.disponible = v_monto THEN
                        v_sug := jsonb_build_object('confianza', 'exacta', 'motor', 'folio',
                            'razon', format('Folio %s en la glosa y mismo monto (%s)', d.folio, d.cliente),
                            'lineas', jsonb_build_array(fn_banco_linea_doc(d, v_monto)));
                    ELSE
                        v_sug := jsonb_build_object('confianza', 'alta', 'motor', 'folio',
                            'razon', format('Folio %s en la glosa (%s). La factura tiene $%s pendientes y el abono es $%s',
                                            d.folio, d.cliente, fn_banco_clp(d.disponible),
                                            fn_banco_clp(v_monto)),
                            'lineas', jsonb_build_array(fn_banco_linea_doc(d, least(d.disponible, v_monto))));
                    END IF;
                ELSIF n > 1 THEN
                    SELECT sum((c).disponible) INTO v_sum FROM unnest(v_cands) c;
                    IF v_sum = v_monto AND (SELECT count(DISTINCT (c).cod_aux) FROM unnest(v_cands) c) = 1 THEN
                        v_sug := jsonb_build_object('confianza', 'exacta', 'motor', 'folio',
                            'razon', format('Folios %s en la glosa: suman el abono (%s)',
                                            (SELECT string_agg((c).folio::TEXT, ', ') FROM unnest(v_cands) c), (v_cands[1]).cliente),
                            'lineas', (SELECT jsonb_agg(fn_banco_linea_doc(c, (c).disponible)) FROM unnest(v_cands) c));
                    END IF;
                END IF;
            END IF;

            -- ── 2. Cliente probable: RUT de la glosa o regla/memoria ──────
            IF v_sug IS NULL THEN
                IF m.rut IS NOT NULL THEN
                    SELECT a.cod_aux, coalesce(a.nombre, a.cod_aux) INTO v_cliente, v_cli_nombre
                      FROM softland_auxiliar a WHERE fn_banco_rut_norm(a.rut) = m.rut
                     ORDER BY a.es_cliente DESC NULLS LAST LIMIT 1;
                    IF v_cliente IS NOT NULL THEN v_cli_por := 'rut'; END IF;
                END IF;
                IF v_cliente IS NULL AND v_regla.id IS NOT NULL AND v_regla.destino = 'cxc' THEN
                    v_cliente := v_regla.cod_aux; v_cli_por := 'regla';
                    SELECT coalesce(a.nombre, a.cod_aux) INTO v_cli_nombre FROM softland_auxiliar a WHERE a.cod_aux = v_cliente;
                    v_cli_nombre := coalesce(v_cli_nombre, v_cliente);
                END IF;
            END IF;

            -- ── 3. Monto exacto ──────────────────────────────────────────
            IF v_sug IS NULL AND v_cliente IS NOT NULL THEN
                v_cands := ARRAY(SELECT ROW(b.*)::banco_doc_abierto FROM _banco_docs b WHERE b.cod_aux = v_cliente AND b.disponible = v_monto
                                  ORDER BY b.vence NULLS LAST, b.folio);
                n := coalesce(array_length(v_cands, 1), 0);
                v_txt := CASE v_cli_por WHEN 'rut' THEN 'RUT en la glosa'
                                        ELSE CASE WHEN v_regla.origen = 'aprendida' THEN 'como la última vez' ELSE 'regla' END END;
                IF n >= 1 THEN
                    d := v_cands[1];
                    v_sug := jsonb_build_object(
                        'confianza', CASE WHEN n = 1 THEN 'exacta' ELSE 'alta' END,
                        'motor', 'monto',
                        'razon', CASE WHEN n = 1
                            THEN format('Mismo monto que factura %s de %s (%s, %s)', d.folio, d.cliente, v_txt,
                                        fn_banco_dias_txt(d.vence - m.fecha))
                            ELSE format('%s facturas de %s por el mismo monto (%s): se propone la más antigua, %s',
                                        n, d.cliente, v_txt, d.folio) END,
                        'lineas', jsonb_build_array(fn_banco_linea_doc(d, v_monto)),
                        'regla_id', CASE WHEN v_cli_por = 'regla' THEN v_regla.id END);
                END IF;
            ELSIF v_sug IS NULL THEN
                -- Sin cliente: monto exacto en toda la cartera, ±3 días primero. Nunca automático.
                v_cands := ARRAY(SELECT ROW(b.*)::banco_doc_abierto FROM _banco_docs b WHERE b.disponible = v_monto
                                  ORDER BY (abs(coalesce(b.vence, b.emision) - m.fecha) <= 3) DESC,
                                           abs(coalesce(b.vence, b.emision) - m.fecha), b.folio
                                  LIMIT 4);
                n := coalesce(array_length(v_cands, 1), 0);
                IF n >= 1 THEN
                    d := v_cands[1];
                    v_sug := jsonb_build_object(
                        'confianza', CASE WHEN n = 1 AND abs(coalesce(d.vence, d.emision) - m.fecha) <= 3 THEN 'alta' ELSE 'media' END,
                        'motor', 'monto',
                        'razon', format('Mismo monto que factura %s de %s, %s%s', d.folio, d.cliente,
                                        fn_banco_dias_txt(d.vence - m.fecha),
                                        CASE WHEN n > 1 THEN format(' (hay %s facturas con ese monto)', n) ELSE '' END),
                        'lineas', jsonb_build_array(fn_banco_linea_doc(d, v_monto)),
                        'alternativas', (SELECT coalesce(jsonb_agg(jsonb_build_array(fn_banco_linea_doc(c, v_monto))), '[]')
                                           FROM unnest(v_cands[2:4]) c));
                END IF;
            END IF;

            -- ── 4. Combinación de facturas del mismo cliente ──────────────
            IF v_sug IS NULL AND v_cliente IS NOT NULL THEN
                v_cands := ARRAY(SELECT ROW(b.*)::banco_doc_abierto FROM _banco_docs b WHERE b.cod_aux = v_cliente AND b.disponible < v_monto
                                  ORDER BY b.vence NULLS LAST, b.folio LIMIT 14);
                n := coalesce(array_length(v_cands, 1), 0);
                v_lineas := NULL;
                <<combi>>
                FOR i IN 1..n LOOP
                    FOR j IN i + 1..n LOOP
                        IF (v_cands[i]).disponible + (v_cands[j]).disponible = v_monto THEN
                            v_lineas := jsonb_build_array(fn_banco_linea_doc(v_cands[i], (v_cands[i]).disponible),
                                                          fn_banco_linea_doc(v_cands[j], (v_cands[j]).disponible));
                            EXIT combi;
                        END IF;
                    END LOOP;
                END LOOP;
                IF v_lineas IS NULL THEN
                    <<combi3>>
                    FOR i IN 1..n LOOP FOR j IN i + 1..n LOOP FOR k IN j + 1..n LOOP
                        IF (v_cands[i]).disponible + (v_cands[j]).disponible + (v_cands[k]).disponible = v_monto THEN
                            v_lineas := jsonb_build_array(fn_banco_linea_doc(v_cands[i], (v_cands[i]).disponible),
                                                          fn_banco_linea_doc(v_cands[j], (v_cands[j]).disponible),
                                                          fn_banco_linea_doc(v_cands[k], (v_cands[k]).disponible));
                            EXIT combi3;
                        END IF;
                    END LOOP; END LOOP; END LOOP;
                END IF;
                IF v_lineas IS NULL THEN
                    <<combi4>>
                    FOR i IN 1..n LOOP FOR j IN i + 1..n LOOP FOR k IN j + 1..n LOOP FOR l IN k + 1..n LOOP
                        IF (v_cands[i]).disponible + (v_cands[j]).disponible + (v_cands[k]).disponible + (v_cands[l]).disponible = v_monto THEN
                            v_lineas := jsonb_build_array(fn_banco_linea_doc(v_cands[i], (v_cands[i]).disponible),
                                                          fn_banco_linea_doc(v_cands[j], (v_cands[j]).disponible),
                                                          fn_banco_linea_doc(v_cands[k], (v_cands[k]).disponible),
                                                          fn_banco_linea_doc(v_cands[l], (v_cands[l]).disponible));
                            EXIT combi4;
                        END IF;
                    END LOOP; END LOOP; END LOOP; END LOOP;
                END IF;
                IF v_lineas IS NOT NULL THEN
                    v_sug := jsonb_build_object('confianza', CASE WHEN v_cli_por = 'rut' THEN 'alta' ELSE 'media' END,
                        'motor', 'combinacion',
                        'razon', format('Suma de %s facturas de %s: %s', jsonb_array_length(v_lineas), v_cli_nombre,
                                        (SELECT string_agg(x->>'folio', ' + ') FROM jsonb_array_elements(v_lineas) x)),
                        'lineas', v_lineas,
                        'regla_id', CASE WHEN v_cli_por = 'regla' THEN v_regla.id END);
                END IF;
            END IF;

            -- Cliente conocido pero nada cuadra: pista para buscar a mano.
            IF v_sug IS NULL AND v_cliente IS NOT NULL THEN
                v_sug := jsonb_build_object('confianza', 'pista', 'motor', 'cliente',
                    'razon', format('Probablemente %s (%s), pero ninguna factura abierta cuadra con $%s',
                                    v_cli_nombre, CASE v_cli_por WHEN 'rut' THEN 'RUT en la glosa' ELSE 'regla' END,
                                    fn_banco_clp(v_monto)),
                    'cliente', jsonb_build_object('cod_aux', v_cliente, 'nombre', v_cli_nombre),
                    'lineas', '[]'::jsonb);
            END IF;
        END IF;

        -- ── 5. Reglas a cuenta / proveedor (abonos y cargos) ─────────────
        IF (v_sug IS NULL OR v_sug->>'confianza' = 'pista') AND v_regla.id IS NOT NULL AND v_regla.destino <> 'cxc' THEN
            SELECT coalesce(a.nombre, a.cod_aux) INTO v_aux_nombre FROM softland_auxiliar a WHERE a.cod_aux = v_regla.cod_aux;
            v_sug := jsonb_build_object('confianza', 'alta', 'motor', 'regla', 'regla_id', v_regla.id,
                'razon', CASE WHEN v_regla.origen = 'aprendida'
                              THEN format('Igual que la última vez (%s veces): %s', v_regla.veces_usada,
                                          coalesce(v_regla.cuenta_contable, v_aux_nombre, v_regla.cod_aux))
                              ELSE format('Regla «%s»: %s', coalesce(v_regla.nombre, v_regla.patron),
                                          coalesce(v_regla.cuenta_contable, v_aux_nombre, v_regla.cod_aux)) END,
                'lineas', jsonb_build_array(jsonb_build_object(
                    'destino', v_regla.destino, 'cod_aux', v_regla.cod_aux, 'proveedor_id', v_regla.proveedor_id,
                    'cuenta_contable', v_regla.cuenta_contable, 'monto', v_monto,
                    'nombre', coalesce(v_aux_nombre, v_regla.glosa_contable, v_regla.cuenta_contable),
                    'glosa', v_regla.glosa_contable)));
        END IF;

        IF v_sug IS NULL AND m.cargo > 0 THEN
            -- OC de Softland escrita en la glosa: «OC 13245 …», «OC13274 …».
            SELECT o.num_oc, o.cod_aux, o.proveedor, o.total_oc INTO v_oc
              FROM softland_oc o
             WHERE o.num_oc = (regexp_match(upper(m.glosa), 'OC\s*0*([0-9]{3,7})'))[1]::INTEGER
               AND o.estado <> 'UN'
             LIMIT 1;
            IF v_oc.num_oc IS NOT NULL AND v_oc.cod_aux IS NOT NULL THEN
                v_sug := jsonb_build_object(
                    'confianza', CASE WHEN round(v_oc.total_oc) = v_monto THEN 'exacta' ELSE 'alta' END,
                    'motor', 'oc',
                    'razon', format('OC %s en la glosa: %s%s', v_oc.num_oc, coalesce(v_oc.proveedor, v_oc.cod_aux),
                                    CASE WHEN round(v_oc.total_oc) = v_monto THEN ', mismo monto que la OC'
                                         ELSE format(' (OC por $%s)', fn_banco_clp(v_oc.total_oc)) END),
                    'lineas', jsonb_build_array(jsonb_build_object(
                        'destino', 'proveedor', 'cod_aux', v_oc.cod_aux, 'monto', v_monto,
                        'nombre', coalesce(v_oc.proveedor, v_oc.cod_aux), 'glosa', 'OC ' || v_oc.num_oc)));
            ELSIF m.rut IS NOT NULL THEN
                SELECT a.cod_aux, coalesce(a.nombre, a.cod_aux) INTO v_aux_cod, v_aux_nombre
                  FROM softland_auxiliar a WHERE fn_banco_rut_norm(a.rut) = m.rut LIMIT 1;
                IF v_aux_cod IS NOT NULL THEN
                    v_sug := jsonb_build_object('confianza', 'media', 'motor', 'rut',
                        'razon', format('RUT de %s en la glosa', v_aux_nombre),
                        'lineas', jsonb_build_array(jsonb_build_object(
                            'destino', 'proveedor', 'cod_aux', v_aux_cod, 'monto', v_monto, 'nombre', v_aux_nombre)));
                END IF;
            END IF;
        END IF;

        -- Reservar lo sugerido (otra línea de la cartola no propone la misma factura).
        IF v_sug IS NOT NULL AND v_sug->>'confianza' IN ('exacta','alta') THEN
            UPDATE _banco_docs b SET disponible = b.disponible - (x->>'monto')::NUMERIC
              FROM jsonb_array_elements(v_sug->'lineas') x
             WHERE x->>'destino' = 'cxc' AND b.cod_aux = x->>'cod_aux' AND b.tipo = x->>'tipo_doc'
               AND b.folio = (x->>'folio')::BIGINT;
            DELETE FROM _banco_docs WHERE disponible <= 0;
        END IF;

        UPDATE banco_movimiento
           SET sugerencia = v_sug, sugerido_at = NOW(),
               estado = CASE WHEN v_sug IS NOT NULL AND v_sug->>'confianza' <> 'pista' THEN 'sugerido' ELSE 'pendiente' END
         WHERE id = m.id;
        v_hechos := v_hechos + 1;
    END LOOP;
    RETURN v_hechos;
END $$;
REVOKE ALL ON FUNCTION fn_banco_sugerir_interno(UUID[]) FROM PUBLIC, anon, authenticated;


-- ############################################################################
-- 5. RPC PÚBLICAS (con sesión y permiso)
-- ############################################################################

-- 5.1 Cargar cartola. p_cartola: {archivo_nombre, archivo_hash, cuenta, numero,
-- desde, hasta, saldo_inicial, saldo_final}. p_filas: [{fecha, glosa, monto
-- (con signo: + abono, − cargo), num_doc, sucursal}].
CREATE OR REPLACE FUNCTION rpc_banco_cargar_cartola(p_cartola JSONB, p_filas JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_id UUID; v_cuenta TEXT; v_hash TEXT; v_n INTEGER; v_nuevos INTEGER;
BEGIN
    PERFORM fn_banco_exigir(TRUE);
    IF jsonb_typeof(p_filas) <> 'array' THEN RAISE EXCEPTION 'Filas inválidas.'; END IF;
    v_n := jsonb_array_length(p_filas);
    IF v_n = 0 THEN RAISE EXCEPTION 'La cartola no trae movimientos.'; END IF;
    IF v_n > 5000 THEN RAISE EXCEPTION 'Máximo 5.000 movimientos por archivo (trae %).', v_n; END IF;
    v_cuenta := nullif(btrim(p_cartola->>'cuenta'), '');
    v_hash := nullif(btrim(p_cartola->>'archivo_hash'), '');
    IF v_cuenta IS NULL THEN RAISE EXCEPTION 'Falta el número de cuenta.'; END IF;
    IF v_hash IS NULL THEN RAISE EXCEPTION 'Falta la huella del archivo.'; END IF;

    SELECT id INTO v_id FROM banco_cartola WHERE archivo_hash = v_hash;
    IF FOUND THEN
        RETURN jsonb_build_object('duplicada', true, 'cartola_id', v_id, 'filas', v_n, 'nuevos', 0);
    END IF;

    INSERT INTO banco_cartola (cuenta, numero, desde, hasta, saldo_inicial, saldo_final,
                               archivo_nombre, archivo_hash, n_movimientos, subido_por)
    VALUES (v_cuenta, (p_cartola->>'numero')::INTEGER, (p_cartola->>'desde')::DATE, (p_cartola->>'hasta')::DATE,
            (p_cartola->>'saldo_inicial')::NUMERIC, (p_cartola->>'saldo_final')::NUMERIC,
            left(p_cartola->>'archivo_nombre', 200), v_hash, v_n, auth.uid())
    RETURNING id INTO v_id;

    WITH f AS (
        SELECT (x->>'fecha')::DATE AS fecha, left(btrim(coalesce(x->>'glosa', '')), 300) AS glosa,
               round((x->>'monto')::NUMERIC, 2) AS monto,
               nullif(nullif(btrim(x->>'num_doc'), ''), '0') AS num_doc,
               nullif(btrim(x->>'sucursal'), '') AS sucursal, ord
          FROM jsonb_array_elements(p_filas) WITH ORDINALITY AS t(x, ord)
    ),
    g AS (   -- líneas idénticas el mismo día (8 pagos iguales) se distinguen por su orden
        SELECT f.*, row_number() OVER (PARTITION BY fecha, monto, upper(glosa), coalesce(num_doc, '') ORDER BY ord) AS n_igual
          FROM f WHERE monto <> 0 AND fecha IS NOT NULL
    ),
    ins AS (
        INSERT INTO banco_movimiento (cartola_id, cuenta, fecha, glosa, rut, num_doc, sucursal, cargo, abono, hash)
        SELECT v_id, v_cuenta, fecha, glosa, fn_banco_rut_de_glosa(glosa), num_doc, sucursal,
               CASE WHEN monto < 0 THEN -monto ELSE 0 END, CASE WHEN monto > 0 THEN monto ELSE 0 END,
               md5(concat_ws('|', v_cuenta, fecha, monto, upper(glosa), coalesce(num_doc, ''), n_igual))
          FROM g
        ON CONFLICT (hash) DO NOTHING
        RETURNING id
    )
    SELECT count(*) INTO v_nuevos FROM ins;

    UPDATE banco_cartola SET n_nuevos = v_nuevos WHERE id = v_id;
    -- Solo los nuevos pasan por el motor (carga liviana).
    PERFORM fn_banco_sugerir_interno(ARRAY(SELECT id FROM banco_movimiento WHERE cartola_id = v_id));
    RETURN jsonb_build_object('duplicada', false, 'cartola_id', v_id, 'filas', v_n, 'nuevos', v_nuevos,
                              'repetidos', v_n - v_nuevos);
END $$;

-- 5.2 Volver a buscar sugerencias para todo lo abierto.
CREATE OR REPLACE FUNCTION rpc_banco_sugerir()
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v INTEGER;
BEGIN
    PERFORM fn_banco_exigir(TRUE);
    v := fn_banco_sugerir_interno(NULL);
    RETURN jsonb_build_object('revisados', v);
END $$;

-- 5.3 Confirmar UNA conciliación con las líneas que eligió la persona.
-- p_lineas: [{destino, cod_aux, tipo_doc, folio, proveedor_id, cuenta_contable, monto, glosa}]
-- La suma tiene que ser exactamente el monto del movimiento.
CREATE OR REPLACE FUNCTION fn_banco_confirmar_interno(p_mov UUID, p_lineas JSONB, p_origen TEXT, p_aprender BOOLEAN)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    m banco_movimiento%ROWTYPE; v_grupo UUID := gen_random_uuid(); v_sum NUMERIC; x JSONB;
    v_disp NUMERIC; v_cli TEXT; v_rut_cli TEXT; v_glosa_n TEXT; v_sentido TEXT; v_unica JSONB; v_solo_cxc BOOLEAN;
BEGIN
    SELECT * INTO m FROM banco_movimiento WHERE id = p_mov FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Movimiento no encontrado.'; END IF;
    IF m.estado NOT IN ('pendiente','sugerido') THEN
        RAISE EXCEPTION 'El movimiento del % por $% ya está %.', to_char(m.fecha, 'DD-MM'), abs(m.monto), m.estado;
    END IF;
    IF jsonb_typeof(p_lineas) <> 'array' OR jsonb_array_length(p_lineas) = 0 THEN
        RAISE EXCEPTION 'Elija al menos un documento o cuenta.';
    END IF;
    SELECT sum((l->>'monto')::NUMERIC) INTO v_sum FROM jsonb_array_elements(p_lineas) l;
    IF v_sum IS DISTINCT FROM abs(m.monto) THEN
        RAISE EXCEPTION 'Lo aplicado ($%) no cuadra con el movimiento ($%).', v_sum, abs(m.monto);
    END IF;

    FOR x IN SELECT * FROM jsonb_array_elements(p_lineas) LOOP
        IF (x->>'monto')::NUMERIC <= 0 THEN RAISE EXCEPTION 'Cada línea debe tener monto mayor que cero.'; END IF;
        IF x->>'destino' = 'cxc' THEN
            IF m.abono <= 0 THEN RAISE EXCEPTION 'Un cargo no paga facturas de clientes.'; END IF;
            SELECT b.disponible INTO v_disp FROM _banco_docs b
             WHERE b.cod_aux = x->>'cod_aux' AND b.tipo = x->>'tipo_doc' AND b.folio = (x->>'folio')::BIGINT;
            IF v_disp IS NULL OR (x->>'monto')::NUMERIC > v_disp THEN
                RAISE EXCEPTION 'La factura % ya no tiene saldo suficiente (disponible $%).',
                                x->>'folio', coalesce(v_disp, 0) USING ERRCODE = 'P0002';
            END IF;
            UPDATE _banco_docs b SET disponible = b.disponible - (x->>'monto')::NUMERIC
             WHERE b.cod_aux = x->>'cod_aux' AND b.tipo = x->>'tipo_doc' AND b.folio = (x->>'folio')::BIGINT;
        ELSIF x->>'destino' = 'cuenta' THEN
            IF coalesce(btrim(x->>'cuenta_contable'), '') !~ '^[0-9]+(-[0-9]+)+$' THEN
                RAISE EXCEPTION 'Cuenta contable inválida: «%» (ej.: 4-2-01-05).', x->>'cuenta_contable';
            END IF;
        ELSIF x->>'destino' = 'proveedor' THEN
            IF nullif(x->>'cod_aux', '') IS NULL AND nullif(x->>'proveedor_id', '') IS NULL THEN
                RAISE EXCEPTION 'Falta el proveedor.';
            END IF;
        ELSE
            RAISE EXCEPTION 'Destino inválido: %.', x->>'destino';
        END IF;
        INSERT INTO banco_conciliacion (movimiento_id, grupo, destino, cod_aux, tipo_doc, folio, proveedor_id,
                                        cuenta_contable, monto, glosa, origen, motor, creado_por)
        VALUES (m.id, v_grupo, x->>'destino', nullif(x->>'cod_aux', ''), nullif(x->>'tipo_doc', ''),
                (x->>'folio')::BIGINT, (nullif(x->>'proveedor_id', ''))::UUID,
                nullif(btrim(x->>'cuenta_contable'), ''), (x->>'monto')::NUMERIC,
                left(nullif(btrim(x->>'glosa'), ''), 200), p_origen, m.sugerencia->>'motor', auth.uid());
    END LOOP;

    UPDATE banco_movimiento SET estado = 'conciliado', conciliado_por = auth.uid(), conciliado_at = NOW()
     WHERE id = m.id;

    -- Memoria (Xero): «este depositante = este cliente», «esta glosa = esta cuenta».
    IF p_aprender THEN
        v_sentido := CASE WHEN m.abono > 0 THEN 'abono' ELSE 'cargo' END;
        v_glosa_n := fn_banco_glosa_norm(m.glosa);
        SELECT min(l->>'cod_aux'), count(DISTINCT l->>'cod_aux') = 1 AND bool_and(l->>'destino' = 'cxc')
          INTO v_cli, v_solo_cxc FROM jsonb_array_elements(p_lineas) l;
        IF v_solo_cxc THEN
            SELECT fn_banco_rut_norm(a.rut) INTO v_rut_cli FROM softland_auxiliar a WHERE a.cod_aux = v_cli;
            -- Si el RUT ya es del cliente, no hace falta regla.
            IF m.rut IS NOT NULL AND m.rut IS DISTINCT FROM v_rut_cli THEN
                INSERT INTO banco_regla (tipo_patron, patron, sentido, destino, cod_aux, origen, veces_usada, ultima_vez, creada_por, nombre)
                VALUES ('rut', m.rut, 'abono', 'cxc', v_cli, 'aprendida', 1, NOW(), auth.uid(), 'RUT ' || m.rut)
                ON CONFLICT (tipo_patron, patron, sentido) WHERE origen = 'aprendida' DO UPDATE
                   SET destino = 'cxc', cod_aux = EXCLUDED.cod_aux, proveedor_id = NULL, cuenta_contable = NULL, activa = TRUE,
                       veces_usada = CASE WHEN banco_regla.cod_aux = EXCLUDED.cod_aux THEN banco_regla.veces_usada + 1 ELSE 1 END,
                       ultima_vez = NOW();
            ELSIF m.rut IS NULL AND length(coalesce(v_glosa_n, '')) >= 6 THEN
                INSERT INTO banco_regla (tipo_patron, patron, sentido, destino, cod_aux, origen, veces_usada, ultima_vez, creada_por, nombre)
                VALUES ('glosa', v_glosa_n, 'abono', 'cxc', v_cli, 'aprendida', 1, NOW(), auth.uid(), v_glosa_n)
                ON CONFLICT (tipo_patron, patron, sentido) WHERE origen = 'aprendida' DO UPDATE
                   SET destino = 'cxc', cod_aux = EXCLUDED.cod_aux, proveedor_id = NULL, cuenta_contable = NULL, activa = TRUE,
                       veces_usada = CASE WHEN banco_regla.cod_aux = EXCLUDED.cod_aux THEN banco_regla.veces_usada + 1 ELSE 1 END,
                       ultima_vez = NOW();
            END IF;
        ELSIF jsonb_array_length(p_lineas) = 1 AND p_lineas->0->>'destino' IN ('cuenta','proveedor')
              AND (m.rut IS NOT NULL OR length(coalesce(v_glosa_n, '')) >= 6) THEN
            v_unica := p_lineas->0;
            INSERT INTO banco_regla (tipo_patron, patron, sentido, destino, cod_aux, proveedor_id, cuenta_contable,
                                     glosa_contable, origen, veces_usada, ultima_vez, creada_por, nombre)
            VALUES (CASE WHEN m.rut IS NOT NULL THEN 'rut' ELSE 'glosa' END, coalesce(m.rut, v_glosa_n), v_sentido,
                    v_unica->>'destino', nullif(v_unica->>'cod_aux', ''), (nullif(v_unica->>'proveedor_id', ''))::UUID,
                    nullif(btrim(v_unica->>'cuenta_contable'), ''), left(nullif(btrim(v_unica->>'glosa'), ''), 200),
                    'aprendida', 1, NOW(), auth.uid(), coalesce(v_glosa_n, 'RUT ' || m.rut))
            ON CONFLICT (tipo_patron, patron, sentido) WHERE origen = 'aprendida' DO UPDATE
               SET destino = EXCLUDED.destino, cod_aux = EXCLUDED.cod_aux, proveedor_id = EXCLUDED.proveedor_id,
                   cuenta_contable = EXCLUDED.cuenta_contable, glosa_contable = EXCLUDED.glosa_contable, activa = TRUE,
                   veces_usada = CASE WHEN banco_regla.destino = EXCLUDED.destino
                                       AND banco_regla.cod_aux IS NOT DISTINCT FROM EXCLUDED.cod_aux
                                       AND banco_regla.cuenta_contable IS NOT DISTINCT FROM EXCLUDED.cuenta_contable
                                      THEN banco_regla.veces_usada + 1 ELSE 1 END,
                   ultima_vez = NOW();
        END IF;
    END IF;
    -- Uso de la regla que originó la sugerencia.
    IF m.sugerencia ? 'regla_id' AND m.sugerencia->>'regla_id' IS NOT NULL THEN
        UPDATE banco_regla SET veces_usada = veces_usada + 1, ultima_vez = NOW()
         WHERE id = (m.sugerencia->>'regla_id')::UUID AND origen = 'usuario';
    END IF;
    RETURN v_grupo;
END $$;
REVOKE ALL ON FUNCTION fn_banco_confirmar_interno(UUID, JSONB, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;

-- Vuelve a sugerir los movimientos cuya sugerencia proponía esas facturas.
CREATE OR REPLACE FUNCTION fn_banco_resugerir_afectados(p_docs JSONB)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_ids UUID[];
BEGIN
    v_ids := ARRAY(
        SELECT DISTINCT m.id FROM banco_movimiento m, jsonb_array_elements(m.sugerencia->'lineas') l,
               jsonb_array_elements(p_docs) d
         WHERE m.estado = 'sugerido' AND l->>'destino' = 'cxc'
           AND l->>'cod_aux' = d->>'cod_aux' AND l->>'tipo_doc' = d->>'tipo_doc' AND l->>'folio' = d->>'folio');
    IF array_length(v_ids, 1) > 0 THEN PERFORM fn_banco_sugerir_interno(v_ids); END IF;
END $$;
REVOKE ALL ON FUNCTION fn_banco_resugerir_afectados(JSONB) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION rpc_banco_confirmar(p_movimiento_id UUID, p_lineas JSONB, p_aprender BOOLEAN DEFAULT TRUE)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_grupo UUID; v_docs JSONB;
BEGIN
    PERFORM fn_banco_exigir(TRUE);
    PERFORM fn_banco_preparar_docs(NULL);   -- lo que elige la persona manda sobre otras sugerencias
    v_grupo := fn_banco_confirmar_interno(p_movimiento_id, p_lineas,
                   CASE WHEN (SELECT sugerencia->'lineas' FROM banco_movimiento WHERE id = p_movimiento_id) @> p_lineas
                             AND (SELECT jsonb_array_length(sugerencia->'lineas') FROM banco_movimiento WHERE id = p_movimiento_id) = jsonb_array_length(p_lineas)
                        THEN 'sugerencia' ELSE 'manual' END,
                   p_aprender);
    SELECT coalesce(jsonb_agg(jsonb_build_object('cod_aux', l->>'cod_aux', 'tipo_doc', l->>'tipo_doc', 'folio', l->>'folio')), '[]')
      INTO v_docs FROM jsonb_array_elements(p_lineas) l WHERE l->>'destino' = 'cxc';
    PERFORM fn_banco_resugerir_afectados(v_docs);
    RETURN jsonb_build_object('grupo', v_grupo);
END $$;

-- 5.4 Confirmar en lote los «Listos» (sugerencia EXACTA). Cada uno se valida
-- de nuevo; los que ya no cuadran se saltan y se informan.
CREATE OR REPLACE FUNCTION rpc_banco_confirmar_lote(p_ids UUID[])
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id UUID; v_ok INTEGER := 0; v_saltados JSONB := '[]'; m banco_movimiento%ROWTYPE;
BEGIN
    PERFORM fn_banco_exigir(TRUE);
    IF coalesce(array_length(p_ids, 1), 0) > 500 THEN RAISE EXCEPTION 'Máximo 500 por lote.'; END IF;
    PERFORM fn_banco_preparar_docs(NULL);
    FOREACH v_id IN ARRAY coalesce(p_ids, '{}') LOOP
        SELECT * INTO m FROM banco_movimiento WHERE id = v_id;
        IF NOT FOUND OR m.estado <> 'sugerido' OR m.sugerencia->>'confianza' <> 'exacta' THEN
            v_saltados := v_saltados || jsonb_build_object('id', v_id, 'motivo', 'Ya no está lista para confirmar');
            CONTINUE;
        END IF;
        BEGIN
            PERFORM fn_banco_confirmar_interno(v_id, m.sugerencia->'lineas', 'lote', TRUE);
            v_ok := v_ok + 1;
        EXCEPTION WHEN OTHERS THEN
            v_saltados := v_saltados || jsonb_build_object('id', v_id, 'motivo', SQLERRM);
        END;
    END LOOP;
    -- Lo que quedó abierto se recalcula con los saldos nuevos.
    PERFORM fn_banco_sugerir_interno(NULL);
    RETURN jsonb_build_object('confirmados', v_ok, 'saltados', v_saltados);
END $$;

-- 5.5 Deshacer (conciliado o ignorado → vuelve a la bandeja).
CREATE OR REPLACE FUNCTION rpc_banco_deshacer(p_movimiento_id UUID, p_motivo TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m banco_movimiento%ROWTYPE; v_exportado BOOLEAN := FALSE;
BEGIN
    PERFORM fn_banco_exigir(TRUE);
    SELECT * INTO m FROM banco_movimiento WHERE id = p_movimiento_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Movimiento no encontrado.'; END IF;
    IF m.estado NOT IN ('conciliado','ignorado') THEN RAISE EXCEPTION 'No hay nada que deshacer.'; END IF;
    SELECT bool_or(exportado_at IS NOT NULL) INTO v_exportado
      FROM banco_conciliacion WHERE movimiento_id = m.id AND deshecho_at IS NULL;
    UPDATE banco_conciliacion SET deshecho_at = NOW(), deshecho_por = auth.uid(), motivo_deshacer = left(p_motivo, 300)
     WHERE movimiento_id = m.id AND deshecho_at IS NULL;
    UPDATE banco_movimiento SET estado = 'pendiente', conciliado_por = NULL, conciliado_at = NULL,
                                motivo_ignorado = NULL, sugerencia = NULL
     WHERE id = m.id;
    PERFORM fn_banco_sugerir_interno(ARRAY[m.id]);
    RETURN jsonb_build_object('ya_exportado', coalesce(v_exportado, FALSE));
END $$;

-- 5.6 Ignorar con motivo (traspasos entre cuentas, reversas, etc.).
CREATE OR REPLACE FUNCTION rpc_banco_ignorar(p_ids UUID[], p_motivo TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v INTEGER;
BEGIN
    PERFORM fn_banco_exigir(TRUE);
    IF length(btrim(coalesce(p_motivo, ''))) < 3 THEN RAISE EXCEPTION 'Escriba el motivo para ignorar.'; END IF;
    UPDATE banco_movimiento SET estado = 'ignorado', motivo_ignorado = left(btrim(p_motivo), 300),
                                conciliado_por = auth.uid(), conciliado_at = NOW()
     WHERE id = ANY(p_ids) AND estado IN ('pendiente','sugerido');
    GET DIAGNOSTICS v = ROW_COUNT;
    RETURN jsonb_build_object('ignorados', v);
END $$;

-- 5.7 Reglas del usuario (crear/editar y desactivar).
CREATE OR REPLACE FUNCTION rpc_banco_regla_guardar(p_regla JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id UUID; v_tipo TEXT; v_patron TEXT;
BEGIN
    PERFORM fn_banco_exigir(TRUE);
    v_tipo := coalesce(p_regla->>'tipo_patron', 'contiene');
    v_patron := btrim(coalesce(p_regla->>'patron', ''));
    IF v_tipo = 'rut' THEN v_patron := fn_banco_rut_norm(v_patron); END IF;
    IF v_tipo = 'glosa' THEN v_patron := fn_banco_glosa_norm(v_patron); END IF;
    IF length(coalesce(v_patron, '')) < 3 THEN RAISE EXCEPTION 'El patrón debe tener al menos 3 caracteres.'; END IF;
    IF v_tipo = 'regex' THEN
        BEGIN PERFORM 'x' ~* v_patron;
        EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'Expresión regular inválida: %', SQLERRM; END;
    END IF;
    IF nullif(p_regla->>'id', '') IS NOT NULL THEN
        UPDATE banco_regla SET nombre = left(p_regla->>'nombre', 120), tipo_patron = v_tipo, patron = v_patron,
               sentido = coalesce(p_regla->>'sentido', 'ambos'), destino = p_regla->>'destino',
               cod_aux = nullif(p_regla->>'cod_aux', ''), proveedor_id = (nullif(p_regla->>'proveedor_id', ''))::UUID,
               cuenta_contable = nullif(btrim(p_regla->>'cuenta_contable'), ''),
               glosa_contable = left(nullif(btrim(p_regla->>'glosa_contable'), ''), 200),
               activa = coalesce((p_regla->>'activa')::BOOLEAN, TRUE), origen = 'usuario'
         WHERE id = (p_regla->>'id')::UUID
        RETURNING id INTO v_id;
    ELSE
        INSERT INTO banco_regla (nombre, tipo_patron, patron, sentido, destino, cod_aux, proveedor_id,
                                 cuenta_contable, glosa_contable, origen, creada_por)
        VALUES (left(p_regla->>'nombre', 120), v_tipo, v_patron, coalesce(p_regla->>'sentido', 'ambos'),
                p_regla->>'destino', nullif(p_regla->>'cod_aux', ''), (nullif(p_regla->>'proveedor_id', ''))::UUID,
                nullif(btrim(p_regla->>'cuenta_contable'), ''), left(nullif(btrim(p_regla->>'glosa_contable'), ''), 200),
                'usuario', auth.uid())
        RETURNING id INTO v_id;
    END IF;
    -- Una regla nueva puede resolver lo que estaba sin pista.
    PERFORM fn_banco_sugerir_interno(ARRAY(SELECT id FROM banco_movimiento
                                            WHERE estado = 'pendiente' OR (estado = 'sugerido' AND sugerencia->>'confianza' <> 'exacta')));
    RETURN jsonb_build_object('id', v_id);
END $$;

CREATE OR REPLACE FUNCTION rpc_banco_regla_desactivar(p_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    PERFORM fn_banco_exigir(TRUE);
    UPDATE banco_regla SET activa = FALSE WHERE id = p_id;
    RETURN jsonb_build_object('ok', FOUND);
END $$;

-- 5.8 Buscar a mano: facturas abiertas (con saldo disponible) y auxiliares.
CREATE OR REPLACE FUNCTION rpc_banco_buscar(p_texto TEXT, p_monto NUMERIC DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE q TEXT := lower(btrim(coalesce(p_texto, ''))); r JSONB; v_rut TEXT;
BEGIN
    PERFORM fn_banco_exigir(FALSE);
    v_rut := fn_banco_rut_norm(q);
    PERFORM fn_banco_preparar_docs(NULL);
    SELECT jsonb_build_object(
        'documentos', (SELECT coalesce(jsonb_agg(x), '[]') FROM (
            SELECT b.cod_aux, b.cliente AS nombre, b.tipo AS tipo_doc, b.folio, b.emision, b.vence, b.saldo, b.disponible
              FROM _banco_docs b
             WHERE q = '' OR lower(b.cliente) LIKE '%' || q || '%' OR b.folio::TEXT = q
                OR (v_rut IS NOT NULL AND length(v_rut) >= 7 AND b.rut LIKE v_rut || '%') OR b.cod_aux = q
             ORDER BY CASE WHEN p_monto IS NULL THEN 0 ELSE abs(b.disponible - p_monto) END, b.vence NULLS LAST
             LIMIT 40) x),
        'auxiliares', (SELECT coalesce(jsonb_agg(x), '[]') FROM (
            SELECT a.cod_aux, a.rut, a.nombre, a.es_cliente
              FROM softland_auxiliar a
             WHERE length(q) >= 2 AND (lower(a.nombre) LIKE '%' || q || '%' OR a.cod_aux = q
                OR (v_rut IS NOT NULL AND length(v_rut) >= 7 AND fn_banco_rut_norm(a.rut) LIKE v_rut || '%'))
             ORDER BY a.nombre LIMIT 15) x)
    ) INTO r;
    RETURN r;
END $$;

-- 5.9 Bandeja: resumen + movimientos + reglas, en una llamada (lectura).
CREATE OR REPLACE FUNCTION rpc_banco_bandeja()
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r JSONB;
BEGIN
    PERFORM fn_banco_exigir(FALSE);
    WITH ult AS (SELECT * FROM banco_cartola ORDER BY hasta DESC NULLS LAST, subido_at DESC LIMIT 1),
    mv AS (SELECT * FROM banco_movimiento)
    SELECT jsonb_build_object(
        'puede_operar', fn_banco_puede_operar(),
        'cartolas', (SELECT coalesce(jsonb_agg(x ORDER BY x.subido_at DESC), '[]') FROM (
            SELECT c.id, c.cuenta, c.cuenta_contable, c.numero, c.desde, c.hasta, c.saldo_inicial, c.saldo_final,
                   c.archivo_nombre, c.n_movimientos, c.n_nuevos, c.subido_at, u.nombre_completo AS subido_por
              FROM banco_cartola c LEFT JOIN usuarios_perfil u ON u.id = c.subido_por
             ORDER BY c.subido_at DESC LIMIT 24) x),
        'resumen', (SELECT jsonb_build_object(
            'cuenta', (SELECT cuenta FROM ult),
            'cuenta_contable', (SELECT cuenta_contable FROM ult),
            'saldo_cartola', (SELECT saldo_final FROM ult),
            'fecha_saldo', (SELECT hasta FROM ult),
            'n_total', count(*),
            'n_conciliados', count(*) FILTER (WHERE estado = 'conciliado'),
            'n_ignorados', count(*) FILTER (WHERE estado = 'ignorado'),
            'n_abiertos', count(*) FILTER (WHERE estado IN ('pendiente','sugerido')),
            'abonos', coalesce(sum(abono), 0),
            'abonos_conciliados', coalesce(sum(abono) FILTER (WHERE estado = 'conciliado'), 0),
            'cargos', coalesce(sum(cargo), 0),
            'cargos_conciliados', coalesce(sum(cargo) FILTER (WHERE estado = 'conciliado'), 0),
            'antiguedad', jsonb_build_object(
                '0_7',    jsonb_build_object('n', count(*) FILTER (WHERE estado IN ('pendiente','sugerido') AND current_date - fecha <= 7),
                                             'monto', coalesce(sum(abs(monto)) FILTER (WHERE estado IN ('pendiente','sugerido') AND current_date - fecha <= 7), 0)),
                '8_30',   jsonb_build_object('n', count(*) FILTER (WHERE estado IN ('pendiente','sugerido') AND current_date - fecha BETWEEN 8 AND 30),
                                             'monto', coalesce(sum(abs(monto)) FILTER (WHERE estado IN ('pendiente','sugerido') AND current_date - fecha BETWEEN 8 AND 30), 0)),
                '31_60',  jsonb_build_object('n', count(*) FILTER (WHERE estado IN ('pendiente','sugerido') AND current_date - fecha BETWEEN 31 AND 60),
                                             'monto', coalesce(sum(abs(monto)) FILTER (WHERE estado IN ('pendiente','sugerido') AND current_date - fecha BETWEEN 31 AND 60), 0)),
                'mas_60', jsonb_build_object('n', count(*) FILTER (WHERE estado IN ('pendiente','sugerido') AND current_date - fecha > 60),
                                             'monto', coalesce(sum(abs(monto)) FILTER (WHERE estado IN ('pendiente','sugerido') AND current_date - fecha > 60), 0))),
            'por_exportar', (SELECT count(*) FROM banco_conciliacion WHERE deshecho_at IS NULL AND exportado_at IS NULL)
        ) FROM mv),
        'abiertos', (SELECT coalesce(jsonb_agg(x ORDER BY x.fecha, x.id), '[]') FROM (
            SELECT id, fecha, glosa, rut, num_doc, cargo, abono, monto, estado, sugerencia
              FROM mv WHERE estado IN ('pendiente','sugerido') ORDER BY fecha LIMIT 2000) x),
        'cerrados', (SELECT coalesce(jsonb_agg(x ORDER BY x.conciliado_at DESC), '[]') FROM (
            SELECT m.id, m.fecha, m.glosa, m.rut, m.cargo, m.abono, m.monto, m.estado, m.motivo_ignorado, m.conciliado_at,
                   u.nombre_completo AS conciliado_por,
                   (SELECT coalesce(jsonb_agg(jsonb_build_object(
                               'destino', bc.destino, 'cod_aux', bc.cod_aux, 'tipo_doc', bc.tipo_doc, 'folio', bc.folio,
                               'cuenta_contable', bc.cuenta_contable, 'monto', bc.monto, 'glosa', bc.glosa,
                               'nombre', coalesce(a.nombre, bc.cod_aux), 'exportado_at', bc.exportado_at) ORDER BY bc.folio), '[]')
                      FROM banco_conciliacion bc LEFT JOIN softland_auxiliar a ON a.cod_aux = bc.cod_aux
                     WHERE bc.movimiento_id = m.id AND bc.deshecho_at IS NULL) AS lineas
              FROM mv m LEFT JOIN usuarios_perfil u ON u.id = m.conciliado_por
             WHERE m.estado IN ('conciliado','ignorado')
             ORDER BY m.conciliado_at DESC NULLS LAST LIMIT 300) x),
        'reglas', (SELECT coalesce(jsonb_agg(x ORDER BY x.origen DESC, x.veces_usada DESC), '[]') FROM (
            SELECT r.id, r.nombre, r.tipo_patron, r.patron, r.sentido, r.destino, r.cod_aux, r.cuenta_contable,
                   r.glosa_contable, r.origen, r.veces_usada, r.ultima_vez, coalesce(a.nombre, r.cod_aux) AS nombre_destino
              FROM banco_regla r LEFT JOIN softland_auxiliar a ON a.cod_aux = r.cod_aux
             WHERE r.activa ORDER BY r.veces_usada DESC LIMIT 300) x)
    ) INTO r;
    RETURN r;
END $$;

-- 5.10 Exportar lo conciliado (archivo para Softland, formato provisional en el front).
CREATE OR REPLACE FUNCTION rpc_banco_exportar(p_desde DATE DEFAULT NULL, p_hasta DATE DEFAULT NULL,
                                              p_incluir_exportados BOOLEAN DEFAULT FALSE, p_marcar BOOLEAN DEFAULT TRUE)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_filas JSONB; v_ids UUID[];
BEGIN
    PERFORM fn_banco_exigir(TRUE);
    WITH x AS (
        SELECT bc.id, m.fecha, c.cuenta_contable AS cuenta_banco, m.cuenta AS cuenta_corriente,
               CASE WHEN m.abono > 0 THEN 'abono' ELSE 'cargo' END AS sentido,
               bc.destino, bc.cod_aux, a.rut, coalesce(a.nombre, p.nombre) AS nombre,
               bc.tipo_doc, bc.folio, bc.cuenta_contable, bc.monto, m.glosa, bc.glosa AS glosa_linea,
               m.num_doc AS doc_banco, bc.exportado_at
          FROM banco_conciliacion bc
          JOIN banco_movimiento m ON m.id = bc.movimiento_id
          JOIN banco_cartola c ON c.id = m.cartola_id
          LEFT JOIN softland_auxiliar a ON a.cod_aux = bc.cod_aux
          LEFT JOIN proveedores p ON p.id = bc.proveedor_id
         WHERE bc.deshecho_at IS NULL
           AND (p_incluir_exportados OR bc.exportado_at IS NULL)
           AND (p_desde IS NULL OR m.fecha >= p_desde) AND (p_hasta IS NULL OR m.fecha <= p_hasta)
         ORDER BY m.fecha, m.id, bc.folio
         LIMIT 10000
    )
    SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]'), array_agg(x.id) INTO v_filas, v_ids FROM x;
    IF p_marcar AND v_ids IS NOT NULL THEN
        UPDATE banco_conciliacion SET exportado_at = NOW(), exportado_por = auth.uid()
         WHERE id = ANY(v_ids) AND exportado_at IS NULL;
    END IF;
    RETURN jsonb_build_object('filas', v_filas, 'n', coalesce(array_length(v_ids, 1), 0));
END $$;

REVOKE ALL ON FUNCTION rpc_banco_cargar_cartola(JSONB, JSONB), rpc_banco_sugerir(),
                       rpc_banco_confirmar(UUID, JSONB, BOOLEAN), rpc_banco_confirmar_lote(UUID[]),
                       rpc_banco_deshacer(UUID, TEXT), rpc_banco_ignorar(UUID[], TEXT),
                       rpc_banco_regla_guardar(JSONB), rpc_banco_regla_desactivar(UUID),
                       rpc_banco_buscar(TEXT, NUMERIC), rpc_banco_bandeja(),
                       rpc_banco_exportar(DATE, DATE, BOOLEAN, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_banco_cargar_cartola(JSONB, JSONB), rpc_banco_sugerir(),
                          rpc_banco_confirmar(UUID, JSONB, BOOLEAN), rpc_banco_confirmar_lote(UUID[]),
                          rpc_banco_deshacer(UUID, TEXT), rpc_banco_ignorar(UUID[], TEXT),
                          rpc_banco_regla_guardar(JSONB), rpc_banco_regla_desactivar(UUID),
                          rpc_banco_buscar(TEXT, NUMERIC), rpc_banco_bandeja(),
                          rpc_banco_exportar(DATE, DATE, BOOLEAN, BOOLEAN) TO authenticated;

COMMIT;
