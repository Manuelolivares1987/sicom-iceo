-- ============================================================================
-- SICOM-ICEO | 771 — Conciliación bancaria: precisión del motor de sugerencias
-- ============================================================================
-- Hallazgo (verificador con cartolas reales, 05-12-2026): de las sugerencias
-- «exactas» de abonos de clientes la mayoría estaba MAL. Causas:
--   a) Se proponían facturas EMITIDAS DESPUÉS del abono (un pago no puede
--      pagar una factura que aún no existía).
--   b) Softland YA tenía ese depósito registrado (pago DP/TE del cliente por
--      el mismo monto) aplicado a OTRA factura: arriendos mensuales del mismo
--      monto. El motor proponía una factura abierta cualquiera.
--   c) Con 2+ facturas abiertas del mismo monto y cliente, una reserva previa
--      dejaba «1 candidato» y salía como exacta.
-- Los cargos por OC salieron coherentes: esa parte NO cambia.
--
-- Arreglo (NetSuite no auto-acepta con 2+ candidatos; Xero/Chipax muestran la
-- regla usada):
--   1. Emisión de la factura ≤ fecha del abono. El mismo día solo si el folio
--      viene escrito en la glosa; por monto o combinación, emitida ANTES.
--   2. Si Softland ya registró un pago del cliente por ese monto (±3 días),
--      no se propone factura abierta: queda «Ya registrado en Softland»
--      (confianza 'softland') con el comprobante encontrado. Se confirma como
--      ya contabilizado (rpc_banco_confirmar_softland) y NO sale en el
--      archivo de carga (ya está en Softland).
--   3. «Exacta» (lote) SOLO con un único candidato tras los filtros, contado
--      ANTES de las reservas de la misma corrida. Con 2+ facturas de igual
--      monto → «Revisar»: «Hay N facturas de igual monto: elija la del período
--      pagado», la más antigua primero (FIFO) y las otras como alternativas.
--   4. Toda sugerencia lleva 'regla_usada' (la regla en palabras).
--   5. Se recalculan las sugerencias abiertas (lo confirmado no se toca).
-- Conserva el candado de transacción de MIG770 (confirmar/exportar en serie).
-- ADITIVA: solo CREATE OR REPLACE de funciones y una RPC nueva.
-- destructivo-ok: el UPDATE sin WHERE es sobre la tabla temporal _banco_docs de la función (copia el disponible inicial).
-- ============================================================================

BEGIN;

-- ############################################################################
-- 1. FACTURAS ABIERTAS: se guarda el disponible inicial (antes de reservar)
-- ############################################################################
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
    c AS (   -- lo conciliado en SICOM por factura (lo «ya en Softland» se descuenta solo, ver p)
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
    -- Disponible al empezar la corrida: la ambigüedad («hay 3 facturas iguales»)
    -- se cuenta con esto, no con lo que queda tras reservar otras líneas.
    ALTER TABLE _banco_docs ADD COLUMN disponible_ini NUMERIC;
    UPDATE _banco_docs SET disponible_ini = disponible;
    CREATE INDEX ON _banco_docs (cod_aux);
    CREATE INDEX ON _banco_docs (folio);
    CREATE INDEX ON _banco_docs (disponible);
    ANALYZE _banco_docs;
END $$;
REVOKE ALL ON FUNCTION fn_banco_preparar_docs(UUID[]) FROM PUBLIC, anon, authenticated;


-- ############################################################################
-- 2. PAGOS QUE SOFTLAND YA REGISTRÓ (candidatos a «ya registrado»)
-- ############################################################################
-- Un depósito en Softland es un comprobante con una o varias líneas DP/TE del
-- cliente (una por factura que paga). Se ofrecen como candidatos: cada línea,
-- cada documento (ttd + n° doc) y el comprobante completo por cliente.
-- 'pks' = líneas de softland_cxc_mov que usa: un mismo pago no se asigna a
-- dos abonos de la cartola.
CREATE OR REPLACE FUNCTION fn_banco_preparar_pagos_softland(p_excluir UUID[])
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    DROP TABLE IF EXISTS _banco_sl;
    CREATE TEMP TABLE _banco_sl ON COMMIT DROP AS
    WITH l AS (
        SELECT s.cpb_ano, s.area_cod::TEXT AS area_cod, s.cpb_num::TEXT AS cpb_num, s.mov_num, s.cod_aux::TEXT AS cod_aux,
               s.ttd_cod::TEXT AS ttd_cod, s.num_doc, s.tip_ref::TEXT AS tip_ref, s.num_ref, s.haber,
               coalesce(s.cpb_fec, s.fecha) AS fecha,
               concat_ws('/', s.cpb_ano, s.area_cod, s.cpb_num, s.mov_num) AS pk
          FROM softland_cxc_mov s
         WHERE s.haber > 0 AND s.ttd_cod NOT IN ('NC') AND s.ttd_cod <> s.tip_ref
           AND coalesce(s.cpb_fec, s.fecha) IS NOT NULL
    ),
    g AS (
        SELECT 1 AS nivel, cpb_ano, area_cod, cpb_num, cod_aux, min(ttd_cod) AS ttd_cod, min(num_doc) AS num_doc,
               min(fecha) AS fecha, sum(haber) AS total, array_agg(pk ORDER BY pk) AS pks,
               jsonb_agg(jsonb_build_object('tipo_doc', tip_ref, 'folio', num_ref, 'monto', haber) ORDER BY num_ref) AS docs
          FROM l GROUP BY cpb_ano, area_cod, cpb_num, mov_num, cod_aux
        UNION ALL
        SELECT 2, cpb_ano, area_cod, cpb_num, cod_aux, min(ttd_cod), num_doc, min(fecha), sum(haber),
               array_agg(pk ORDER BY pk),
               jsonb_agg(jsonb_build_object('tipo_doc', tip_ref, 'folio', num_ref, 'monto', haber) ORDER BY num_ref)
          FROM l GROUP BY cpb_ano, area_cod, cpb_num, cod_aux, ttd_cod, num_doc
        UNION ALL
        SELECT 3, cpb_ano, area_cod, cpb_num, cod_aux, min(ttd_cod), min(num_doc), min(fecha), sum(haber),
               array_agg(pk ORDER BY pk),
               jsonb_agg(jsonb_build_object('tipo_doc', tip_ref, 'folio', num_ref, 'monto', haber) ORDER BY num_ref)
          FROM l GROUP BY cpb_ano, area_cod, cpb_num, cod_aux
    )
    SELECT DISTINCT ON (pks) g.*, coalesce(a.nombre, g.cod_aux) AS cliente
      FROM g LEFT JOIN softland_auxiliar a ON a.cod_aux = g.cod_aux
     ORDER BY pks, nivel;
    CREATE INDEX ON _banco_sl (total, fecha);

    -- Pagos ya tomados por otro abono (confirmado como «ya en Softland» o
    -- sugerido y fuera de esta corrida).
    DROP TABLE IF EXISTS _banco_sl_usados;
    CREATE TEMP TABLE _banco_sl_usados ON COMMIT DROP AS
    SELECT DISTINCT x AS pk
      FROM banco_movimiento m, jsonb_array_elements_text(m.sugerencia->'softland'->'pks') x
     WHERE m.sugerencia->>'motor' = 'softland'
       AND (m.estado = 'conciliado'
            OR (m.estado = 'sugerido' AND p_excluir IS NOT NULL AND NOT (m.id = ANY(p_excluir))));
    CREATE UNIQUE INDEX ON _banco_sl_usados (pk);
END $$;
REVOKE ALL ON FUNCTION fn_banco_preparar_pagos_softland(UUID[]) FROM PUBLIC, anon, authenticated;


-- ############################################################################
-- 3. MOTOR DE SUGERENCIAS
-- ############################################################################

-- Línea de sugerencia para una factura (ahora con la emisión, para elegir el período).
CREATE OR REPLACE FUNCTION fn_banco_linea_doc(d banco_doc_abierto, p_monto NUMERIC)
RETURNS JSONB LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT jsonb_build_object('destino', 'cxc', 'cod_aux', d.cod_aux, 'tipo_doc', d.tipo, 'folio', d.folio,
                              'monto', p_monto, 'nombre', d.cliente, 'disponible', d.disponible,
                              'emision', d.emision, 'vence', d.vence);
$$;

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
    v_sum         NUMERIC;
    v_txt         TEXT;
    v_glosa_n     TEXT;
    v_cands       banco_doc_abierto[];
    i INTEGER; j INTEGER; k INTEGER; l INTEGER; n INTEGER;
    v_n_iguales   INTEGER;
    v_hechos      INTEGER := 0;
    v_oc          RECORD;
    v_sl          RECORD;
    v_n_sl        INTEGER;
    v_aux_cod     TEXT;
    v_aux_nombre  TEXT;
BEGIN
    PERFORM fn_banco_preparar_docs(p_ids);
    PERFORM fn_banco_preparar_pagos_softland(p_ids);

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
            -- ── Cliente probable: RUT de la glosa o regla/memoria ─────────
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
            v_txt := CASE v_cli_por WHEN 'rut' THEN 'RUT en la glosa'
                                    WHEN 'regla' THEN CASE WHEN v_regla.origen = 'aprendida' THEN 'como la última vez' ELSE 'regla' END END;

            -- ── 0. ¿Softland ya registró este depósito? ───────────────────
            -- Mismo cliente (o, sin cliente, un único pago en toda la cartera),
            -- mismo monto, ±3 días. Se prefiere el más cercano en fecha.
            IF v_cliente IS NOT NULL OR v_regla.id IS NULL OR v_regla.destino = 'cxc' THEN
                SELECT count(*) INTO v_n_sl FROM _banco_sl s
                 WHERE s.total = v_monto AND abs(s.fecha - m.fecha) <= 3
                   AND (v_cliente IS NULL OR s.cod_aux = v_cliente)
                   AND NOT EXISTS (SELECT 1 FROM _banco_sl_usados u WHERE u.pk = ANY(s.pks));
                IF v_n_sl >= 1 AND (v_cliente IS NOT NULL OR
                       (SELECT count(DISTINCT (s.cpb_ano, s.area_cod, s.cpb_num, s.cod_aux)) FROM _banco_sl s
                         WHERE s.total = v_monto AND abs(s.fecha - m.fecha) <= 3
                           AND NOT EXISTS (SELECT 1 FROM _banco_sl_usados u WHERE u.pk = ANY(s.pks))) = 1) THEN
                    SELECT * INTO v_sl FROM _banco_sl s
                     WHERE s.total = v_monto AND abs(s.fecha - m.fecha) <= 3
                       AND (v_cliente IS NULL OR s.cod_aux = v_cliente)
                       AND NOT EXISTS (SELECT 1 FROM _banco_sl_usados u WHERE u.pk = ANY(s.pks))
                     ORDER BY abs(s.fecha - m.fecha), s.nivel, s.cpb_ano, s.cpb_num
                     LIMIT 1;
                    INSERT INTO _banco_sl_usados SELECT unnest(v_sl.pks) ON CONFLICT DO NOTHING;
                    v_sug := jsonb_build_object('confianza', 'softland', 'motor', 'softland',
                        'regla_usada', 'Ya registrado en Softland',
                        'razon', format('Softland ya registró este depósito: %s %s del %s por $%s (%s), aplicado a %s %s. Confírmelo como ya contabilizado.',
                                        v_sl.ttd_cod, coalesce(v_sl.num_doc::TEXT, 's/n'), to_char(v_sl.fecha, 'DD-MM-YYYY'),
                                        fn_banco_clp(v_sl.total), v_sl.cliente,
                                        CASE WHEN jsonb_array_length(v_sl.docs) = 1 THEN 'la factura' ELSE 'las facturas' END,
                                        (SELECT string_agg(x->>'folio', ', ') FROM jsonb_array_elements(v_sl.docs) x)),
                        'softland', jsonb_build_object('cpb_ano', v_sl.cpb_ano, 'area_cod', v_sl.area_cod, 'cpb_num', v_sl.cpb_num,
                                                       'ttd_cod', v_sl.ttd_cod, 'num_doc', v_sl.num_doc, 'fecha', v_sl.fecha,
                                                       'pks', to_jsonb(v_sl.pks)),
                        'lineas', (SELECT jsonb_agg(jsonb_build_object('destino', 'cxc', 'cod_aux', v_sl.cod_aux,
                                        'tipo_doc', x->>'tipo_doc', 'folio', (x->>'folio')::BIGINT,
                                        'monto', (x->>'monto')::NUMERIC, 'nombre', v_sl.cliente))
                                     FROM jsonb_array_elements(v_sl.docs) x));
                END IF;
            END IF;

            -- ── 1. Folio en la glosa (emitida hasta el día del abono) ─────
            IF v_sug IS NULL THEN
                v_folios := ARRAY(
                    SELECT DISTINCT (x[1])::BIGINT
                      FROM regexp_matches(regexp_replace(upper(m.glosa), '^\s*[0-9]{8,9}[0-9K](?:[^0-9A-Z]|$)', ' '),
                                          '(?:^|[^0-9])([0-9]{3,9})(?=[^0-9]|$)', 'g') x);
                IF array_length(v_folios, 1) > 0 THEN
                    v_cands := ARRAY(SELECT ROW(b.cod_aux, b.rut, b.cliente, b.tipo, b.folio, b.emision, b.vence, b.saldo, b.disponible)::banco_doc_abierto
                                       FROM _banco_docs b
                                      WHERE b.folio = ANY(v_folios) AND b.disponible > 0 AND b.emision IS NOT NULL AND b.emision <= m.fecha
                                      ORDER BY (b.rut IS NOT DISTINCT FROM m.rut) DESC, b.vence NULLS LAST);
                    n := coalesce(array_length(v_cands, 1), 0);
                    IF n = 1 THEN
                        d := v_cands[1];
                        IF d.disponible = v_monto THEN
                            v_sug := jsonb_build_object('confianza', 'exacta', 'motor', 'folio',
                                'regla_usada', 'Folio en la glosa + mismo monto',
                                'razon', format('Folio %s en la glosa y mismo monto (%s, emitida el %s)', d.folio, d.cliente,
                                                to_char(d.emision, 'DD-MM-YYYY')),
                                'lineas', jsonb_build_array(fn_banco_linea_doc(d, v_monto)));
                        ELSE
                            v_sug := jsonb_build_object('confianza', 'alta', 'motor', 'folio',
                                'regla_usada', 'Folio en la glosa (monto distinto)',
                                'razon', format('Folio %s en la glosa (%s). La factura tiene $%s pendientes y el abono es $%s',
                                                d.folio, d.cliente, fn_banco_clp(d.disponible), fn_banco_clp(v_monto)),
                                'lineas', jsonb_build_array(fn_banco_linea_doc(d, least(d.disponible, v_monto))));
                        END IF;
                    ELSIF n > 1 THEN
                        SELECT sum((c).disponible) INTO v_sum FROM unnest(v_cands) c;
                        IF v_sum = v_monto AND (SELECT count(DISTINCT (c).cod_aux) FROM unnest(v_cands) c) = 1 THEN
                            v_sug := jsonb_build_object('confianza', 'exacta', 'motor', 'folio',
                                'regla_usada', 'Folios en la glosa suman el abono',
                                'razon', format('Folios %s en la glosa: suman el abono (%s)',
                                                (SELECT string_agg((c).folio::TEXT, ', ') FROM unnest(v_cands) c), (v_cands[1]).cliente),
                                'lineas', (SELECT jsonb_agg(fn_banco_linea_doc(c, (c).disponible)) FROM unnest(v_cands) c));
                        END IF;
                    END IF;
                END IF;
            END IF;

            -- ── 3. Monto exacto (factura emitida ANTES del abono) ─────────
            IF v_sug IS NULL AND v_cliente IS NOT NULL THEN
                -- Ambigüedad: cuántas facturas del cliente tenían ese monto al empezar.
                SELECT count(*) INTO v_n_iguales FROM _banco_docs b
                 WHERE b.cod_aux = v_cliente AND b.disponible_ini = v_monto
                   AND b.emision IS NOT NULL AND b.emision < m.fecha;
                v_cands := ARRAY(SELECT ROW(b.cod_aux, b.rut, b.cliente, b.tipo, b.folio, b.emision, b.vence, b.saldo, b.disponible)::banco_doc_abierto
                                   FROM _banco_docs b
                                  WHERE b.cod_aux = v_cliente AND b.disponible = v_monto
                                    AND b.emision IS NOT NULL AND b.emision < m.fecha
                                  ORDER BY b.emision, b.folio);
                n := coalesce(array_length(v_cands, 1), 0);
                IF n >= 1 THEN
                    d := v_cands[1];
                    IF n = 1 AND v_n_iguales = 1 THEN
                        v_sug := jsonb_build_object('confianza', 'exacta', 'motor', 'monto',
                            'regla_usada', format('Monto exacto + %s (única factura)', v_txt),
                            'razon', format('Única factura de %s por ese monto: %s, emitida el %s (%s, %s)', d.cliente, d.folio,
                                            to_char(d.emision, 'DD-MM-YYYY'), v_txt, fn_banco_dias_txt(d.vence - m.fecha)),
                            'lineas', jsonb_build_array(fn_banco_linea_doc(d, v_monto)),
                            'regla_id', CASE WHEN v_cli_por = 'regla' THEN v_regla.id END);
                    ELSE
                        v_sug := jsonb_build_object('confianza', 'alta', 'motor', 'monto',
                            'regla_usada', format('Monto exacto + %s (varias facturas iguales)', v_txt),
                            'razon', format('Hay %s facturas de igual monto: elija la del período pagado. Se propone la más antigua, %s del %s (%s)',
                                            greatest(n, v_n_iguales), d.folio, to_char(d.emision, 'DD-MM-YYYY'), d.cliente),
                            'lineas', jsonb_build_array(fn_banco_linea_doc(d, v_monto)),
                            'alternativas', (SELECT coalesce(jsonb_agg(jsonb_build_array(fn_banco_linea_doc(v_cands[g], v_monto)) ORDER BY g), '[]')
                                               FROM generate_series(2, least(n, 6)) g),
                            'regla_id', CASE WHEN v_cli_por = 'regla' THEN v_regla.id END);
                    END IF;
                END IF;
            ELSIF v_sug IS NULL THEN
                -- Sin cliente: monto exacto en toda la cartera, ±3 días primero. Nunca automático.
                v_cands := ARRAY(SELECT ROW(b.cod_aux, b.rut, b.cliente, b.tipo, b.folio, b.emision, b.vence, b.saldo, b.disponible)::banco_doc_abierto
                                   FROM _banco_docs b
                                  WHERE b.disponible = v_monto AND b.emision IS NOT NULL AND b.emision < m.fecha
                                  ORDER BY (abs(coalesce(b.vence, b.emision) - m.fecha) <= 3) DESC,
                                           abs(coalesce(b.vence, b.emision) - m.fecha), b.emision, b.folio
                                  LIMIT 4);
                n := coalesce(array_length(v_cands, 1), 0);
                IF n >= 1 THEN
                    d := v_cands[1];
                    v_sug := jsonb_build_object(
                        'confianza', CASE WHEN n = 1 AND abs(coalesce(d.vence, d.emision) - m.fecha) <= 3 THEN 'alta' ELSE 'media' END,
                        'motor', 'monto',
                        'regla_usada', 'Monto exacto sin cliente identificado',
                        'razon', format('Mismo monto que factura %s de %s, emitida el %s, %s%s', d.folio, d.cliente,
                                        to_char(d.emision, 'DD-MM-YYYY'), fn_banco_dias_txt(d.vence - m.fecha),
                                        CASE WHEN n > 1 THEN format(' (hay %s facturas con ese monto)', n) ELSE '' END),
                        'lineas', jsonb_build_array(fn_banco_linea_doc(d, v_monto)),
                        'alternativas', (SELECT coalesce(jsonb_agg(jsonb_build_array(fn_banco_linea_doc(v_cands[g], v_monto)) ORDER BY g), '[]')
                                           FROM generate_series(2, least(n, 4)) g));
                END IF;
            END IF;

            -- ── 4. Combinación de facturas del mismo cliente ──────────────
            IF v_sug IS NULL AND v_cliente IS NOT NULL THEN
                v_cands := ARRAY(SELECT ROW(b.cod_aux, b.rut, b.cliente, b.tipo, b.folio, b.emision, b.vence, b.saldo, b.disponible)::banco_doc_abierto
                                   FROM _banco_docs b
                                  WHERE b.cod_aux = v_cliente AND b.disponible > 0 AND b.disponible < v_monto
                                    AND b.emision IS NOT NULL AND b.emision < m.fecha
                                  ORDER BY b.emision, b.folio LIMIT 14);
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
                        'regla_usada', format('Suma de facturas + %s', v_txt),
                        'razon', format('Suma de %s facturas de %s: %s', jsonb_array_length(v_lineas), v_cli_nombre,
                                        (SELECT string_agg(x->>'folio', ' + ') FROM jsonb_array_elements(v_lineas) x)),
                        'lineas', v_lineas,
                        'regla_id', CASE WHEN v_cli_por = 'regla' THEN v_regla.id END);
                END IF;
            END IF;

            -- Cliente conocido pero nada cuadra: pista para buscar a mano.
            IF v_sug IS NULL AND v_cliente IS NOT NULL THEN
                v_sug := jsonb_build_object('confianza', 'pista', 'motor', 'cliente',
                    'regla_usada', format('Cliente por %s', v_txt),
                    'razon', format('Probablemente %s (%s), pero ninguna factura abierta emitida antes del abono cuadra con $%s',
                                    v_cli_nombre, v_txt, fn_banco_clp(v_monto)),
                    'cliente', jsonb_build_object('cod_aux', v_cliente, 'nombre', v_cli_nombre),
                    'lineas', '[]'::jsonb);
            END IF;
        END IF;

        -- ── 5. Reglas a cuenta / proveedor (abonos y cargos) ─────────────
        IF (v_sug IS NULL OR v_sug->>'confianza' = 'pista') AND v_regla.id IS NOT NULL AND v_regla.destino <> 'cxc' THEN
            SELECT coalesce(a.nombre, a.cod_aux) INTO v_aux_nombre FROM softland_auxiliar a WHERE a.cod_aux = v_regla.cod_aux;
            v_sug := jsonb_build_object('confianza', 'alta', 'motor', 'regla', 'regla_id', v_regla.id,
                'regla_usada', CASE WHEN v_regla.origen = 'aprendida' THEN 'Memoria (igual que la última vez)'
                                    ELSE format('Regla «%s»', coalesce(v_regla.nombre, v_regla.patron)) END,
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

        -- ── 6. Cargos: OC en la glosa o RUT del proveedor (sin cambios) ──
        IF v_sug IS NULL AND m.cargo > 0 THEN
            SELECT o.num_oc, o.cod_aux, o.proveedor, o.total_oc INTO v_oc
              FROM softland_oc o
             WHERE o.num_oc = (regexp_match(upper(m.glosa), 'OC\s*0*([0-9]{3,7})'))[1]::INTEGER
               AND o.estado <> 'UN'
             LIMIT 1;
            IF v_oc.num_oc IS NOT NULL AND v_oc.cod_aux IS NOT NULL THEN
                v_sug := jsonb_build_object(
                    'confianza', CASE WHEN round(v_oc.total_oc) = v_monto THEN 'exacta' ELSE 'alta' END,
                    'motor', 'oc',
                    'regla_usada', CASE WHEN round(v_oc.total_oc) = v_monto THEN 'OC en la glosa + mismo monto' ELSE 'OC en la glosa' END,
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
                        'regla_usada', 'RUT del proveedor en la glosa',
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
            -- Sin borrar la fila: la ambigüedad se sigue contando con disponible_ini.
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
-- 4. CONFIRMAR «YA REGISTRADO EN SOFTLAND»
-- ############################################################################
-- Queda conciliado contra las facturas que Softland ya pagó con ese depósito
-- (motor 'softland'). NO sale en el archivo de carga: ya está contabilizado.
CREATE OR REPLACE FUNCTION rpc_banco_confirmar_softland(p_ids UUID[])
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_id UUID; m banco_movimiento%ROWTYPE; v_ok INTEGER := 0; v_saltados JSONB := '[]';
    v_grupo UUID; v_pks TEXT[]; v_n_vivas INTEGER; v_sum NUMERIC;
BEGIN
    PERFORM fn_banco_exigir(TRUE);
    IF coalesce(array_length(p_ids, 1), 0) > 500 THEN RAISE EXCEPTION 'Máximo 500 por lote.'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('sicom.banco_conciliacion'));   -- igual que confirmar (MIG770)
    FOREACH v_id IN ARRAY coalesce(p_ids, '{}') LOOP
        SELECT * INTO m FROM banco_movimiento WHERE id = v_id FOR UPDATE;
        IF NOT FOUND OR m.estado <> 'sugerido' OR m.sugerencia->>'confianza' IS DISTINCT FROM 'softland' THEN
            v_saltados := v_saltados || jsonb_build_object('id', v_id, 'motivo', 'Ya no está marcado como registrado en Softland');
            CONTINUE;
        END IF;
        -- El pago tiene que seguir en Softland (el sincronizador reemplaza la ventana).
        v_pks := ARRAY(SELECT jsonb_array_elements_text(m.sugerencia->'softland'->'pks'));
        SELECT count(*) INTO v_n_vivas FROM softland_cxc_mov s
         WHERE concat_ws('/', s.cpb_ano, s.area_cod, s.cpb_num, s.mov_num) = ANY(v_pks);
        SELECT sum((l->>'monto')::NUMERIC) INTO v_sum FROM jsonb_array_elements(m.sugerencia->'lineas') l;
        IF v_n_vivas <> coalesce(array_length(v_pks, 1), 0) OR v_n_vivas = 0 OR v_sum IS DISTINCT FROM abs(m.monto) THEN
            v_saltados := v_saltados || jsonb_build_object('id', v_id, 'motivo', 'El pago ya no aparece igual en Softland: vuelva a buscar');
            CONTINUE;
        END IF;
        v_grupo := gen_random_uuid();
        INSERT INTO banco_conciliacion (movimiento_id, grupo, destino, cod_aux, tipo_doc, folio, monto, glosa, origen, motor, creado_por)
        SELECT m.id, v_grupo, 'cxc', l->>'cod_aux', l->>'tipo_doc', (l->>'folio')::BIGINT, (l->>'monto')::NUMERIC,
               left(format('Ya en Softland: %s %s (cpb %s)', m.sugerencia->'softland'->>'ttd_cod',
                           coalesce(m.sugerencia->'softland'->>'num_doc', 's/n'), m.sugerencia->'softland'->>'cpb_num'), 200),
               CASE WHEN array_length(p_ids, 1) > 1 THEN 'lote' ELSE 'sugerencia' END, 'softland', auth.uid()
          FROM jsonb_array_elements(m.sugerencia->'lineas') l;
        UPDATE banco_movimiento SET estado = 'conciliado', conciliado_por = auth.uid(), conciliado_at = NOW() WHERE id = m.id;
        v_ok := v_ok + 1;
    END LOOP;
    RETURN jsonb_build_object('confirmados', v_ok, 'saltados', v_saltados);
END $$;
REVOKE ALL ON FUNCTION rpc_banco_confirmar_softland(UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_banco_confirmar_softland(UUID[]) TO authenticated;


-- ############################################################################
-- 5. LO «YA EN SOFTLAND» NO SE EXPORTA NI AVISA COMO EXPORTADO
-- ############################################################################

CREATE OR REPLACE FUNCTION rpc_banco_deshacer(p_movimiento_id UUID, p_motivo TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m banco_movimiento%ROWTYPE; v_exportado BOOLEAN := FALSE;
BEGIN
    PERFORM fn_banco_exigir(TRUE);
    SELECT * INTO m FROM banco_movimiento WHERE id = p_movimiento_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Movimiento no encontrado.'; END IF;
    IF m.estado NOT IN ('conciliado','ignorado') THEN RAISE EXCEPTION 'No hay nada que deshacer.'; END IF;
    SELECT bool_or(exportado_at IS NOT NULL) INTO v_exportado
      FROM banco_conciliacion WHERE movimiento_id = m.id AND deshecho_at IS NULL AND motor IS DISTINCT FROM 'softland';
    UPDATE banco_conciliacion SET deshecho_at = NOW(), deshecho_por = auth.uid(), motivo_deshacer = left(p_motivo, 300)
     WHERE movimiento_id = m.id AND deshecho_at IS NULL;
    UPDATE banco_movimiento SET estado = 'pendiente', conciliado_por = NULL, conciliado_at = NULL,
                                motivo_ignorado = NULL, sugerencia = NULL
     WHERE id = m.id;
    PERFORM fn_banco_sugerir_interno(ARRAY[m.id]);
    RETURN jsonb_build_object('ya_exportado', coalesce(v_exportado, FALSE));
END $$;

CREATE OR REPLACE FUNCTION rpc_banco_exportar(p_desde DATE DEFAULT NULL, p_hasta DATE DEFAULT NULL,
                                              p_incluir_exportados BOOLEAN DEFAULT FALSE, p_marcar BOOLEAN DEFAULT TRUE)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_filas JSONB; v_ids UUID[];
BEGIN
    PERFORM fn_banco_exigir(TRUE);
    IF p_marcar THEN PERFORM pg_advisory_xact_lock(hashtext('sicom.banco_conciliacion')); END IF;   -- MIG770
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
           AND bc.motor IS DISTINCT FROM 'softland'          -- ya contabilizado en Softland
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

-- Bandeja: igual que MIG762, más 'motor' en las líneas cerradas y «por exportar»
-- sin lo que ya estaba en Softland.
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
            'por_exportar', (SELECT count(*) FROM banco_conciliacion
                              WHERE deshecho_at IS NULL AND exportado_at IS NULL AND motor IS DISTINCT FROM 'softland')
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
                               'nombre', coalesce(a.nombre, bc.cod_aux), 'exportado_at', bc.exportado_at,
                               'motor', bc.motor) ORDER BY bc.folio), '[]')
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


-- ############################################################################
-- 6. RECALCULAR LO ABIERTO (lo conciliado/ignorado no se toca)
-- ############################################################################
SELECT fn_banco_sugerir_interno(NULL) AS recalculados;

COMMIT;
