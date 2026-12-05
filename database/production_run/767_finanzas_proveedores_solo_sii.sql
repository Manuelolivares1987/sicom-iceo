-- ============================================================================
-- SICOM-ICEO | 767 — Facturas que solo están en el SII (ajuste a MIG766)
-- ============================================================================
-- Pedido del dueño (05-12-2026): «algunas facturas solo llegan al SII». Hay
-- facturas de proveedores que existen en el RCV del SII pero nunca llegan al
-- buzón DTE de Softland ni nos mandan el XML. Esas son las que se pierden,
-- quedan aceptadas tácitamente y arriesgan el crédito fiscal si no se
-- registran en Softland a tiempo.
--
-- La FUENTE DE VERDAD de qué facturas existen es el RCV (MIG766 ya las carga
-- desde el CSV con su fecha de recepción SII y su plazo, tengan o no XML).
-- Esta migración agrega:
--   1. softland_doc_compra: los documentos con auxiliar registrados en la
--      contabilidad de Softland (cwmovim, comprobantes vigentes desde 2026),
--      que sube softland-sync.ps1 (sección 3c). Solo lectura de Softland.
--   2. En la bandeja, por factura: en_softland (true / false / null si aún
--      no hay datos de Softland para esa fecha) y tiene_xml. KPI de cuántas y
--      cuánto monto están «solo en el SII» y sin XML.
--   3. Cruce inverso: documentos de Softland del tipo que corresponde a
--      facturas que NO están en el RCV → aviso.
--
-- Cómo se reconoce una factura en Softland sin conocer los códigos de tipo
-- de documento (TtdCod) de la empresa: calza si coincide RUT del proveedor
-- (CodAux = RUT sin DV) + folio (NumDoc) y el monto (±1 %), o el folio con un
-- TtdCod «aprendido» (uno que ya calzó por monto con 3 o más facturas del RCV).
-- ADITIVA, IDEMPOTENTE.
-- ============================================================================

DO $$
BEGIN
    IF to_regclass('public.sii_dte_recibido') IS NULL THEN
        RAISE EXCEPTION 'STOP — falta MIG766 (sii_dte_recibido).';
    END IF;
END $$;

-- ── 1. Documentos con auxiliar registrados en Softland ──────────────────────
CREATE TABLE IF NOT EXISTS softland_doc_compra (
    cod_aux         TEXT    NOT NULL,     -- RUT sin DV
    ttd_cod         TEXT    NOT NULL,     -- tipo de documento en Softland
    num_doc         BIGINT  NOT NULL,     -- folio
    fecha           DATE,
    monto           NUMERIC NOT NULL DEFAULT 0,   -- mayor línea (haber o debe) del documento
    pct_cod         TEXT,
    run_id          UUID,
    sincronizado_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (cod_aux, ttd_cod, num_doc)
);
CREATE INDEX IF NOT EXISTS idx_softland_doc_compra_folio ON softland_doc_compra (cod_aux, num_doc);
CREATE INDEX IF NOT EXISTS idx_softland_doc_compra_fecha ON softland_doc_compra (fecha);
ALTER TABLE softland_doc_compra ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON softland_doc_compra FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE softland_doc_compra IS
    'Documentos con auxiliar de la contabilidad Softland (cwmovim) para saber qué facturas del SII llegaron a Softland. MIG767.';

-- p_filas = [{cod_aux, ttd_cod, num_doc, fecha, monto, pct_cod}]
CREATE OR REPLACE FUNCTION rpc_softland_cargar_compras(p_secreto TEXT, p_run UUID, p_filas JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n INTEGER;
BEGIN
    IF NOT fn_sistema_secreto_valido('softland_sync', p_secreto) THEN
        RAISE EXCEPTION 'Secreto inválido.' USING ERRCODE = '42501';
    END IF;
    IF p_run IS NULL OR jsonb_typeof(p_filas) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Lote inválido.';
    END IF;
    INSERT INTO softland_doc_compra (cod_aux, ttd_cod, num_doc, fecha, monto, pct_cod, run_id, sincronizado_at)
    SELECT DISTINCT ON (ca, tt, nd) ca, tt, nd, fe, mo, pc, p_run, NOW() FROM (
        SELECT ltrim(btrim(f->>'cod_aux'), '0') AS ca, upper(btrim(f->>'ttd_cod')) AS tt, (f->>'num_doc')::BIGINT AS nd,
               (f->>'fecha')::DATE AS fe, coalesce((f->>'monto')::NUMERIC, 0) AS mo, nullif(btrim(f->>'pct_cod'), '') AS pc
          FROM jsonb_array_elements(p_filas) f) s
     WHERE ca <> '' AND tt <> '' AND nd > 0
     ORDER BY ca, tt, nd, mo DESC
    ON CONFLICT (cod_aux, ttd_cod, num_doc) DO UPDATE SET
        fecha = EXCLUDED.fecha, monto = EXCLUDED.monto, pct_cod = EXCLUDED.pct_cod,
        run_id = EXCLUDED.run_id, sincronizado_at = NOW();
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN jsonb_build_object('filas', n);
END $$;
REVOKE ALL ON FUNCTION rpc_softland_cargar_compras(TEXT, UUID, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rpc_softland_cargar_compras(TEXT, UUID, JSONB) TO anon, authenticated;

-- Borra lo que ya no viene en la ventana (comprobante anulado o corregido).
CREATE OR REPLACE FUNCTION rpc_softland_cerrar_compras(p_secreto TEXT, p_run UUID, p_desde DATE)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n INTEGER;
BEGIN
    IF NOT fn_sistema_secreto_valido('softland_sync', p_secreto) THEN
        RAISE EXCEPTION 'Secreto inválido.' USING ERRCODE = '42501';
    END IF;
    IF p_run IS NULL OR p_desde IS NULL THEN RAISE EXCEPTION 'Parámetros inválidos.'; END IF;
    DELETE FROM softland_doc_compra WHERE fecha >= p_desde AND run_id IS DISTINCT FROM p_run;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN jsonb_build_object('borradas', n);
END $$;
REVOKE ALL ON FUNCTION rpc_softland_cerrar_compras(TEXT, UUID, DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rpc_softland_cerrar_compras(TEXT, UUID, DATE) TO anon, authenticated;

-- ── 2. ¿La factura del SII está en Softland? ───────────────────────────────
-- TtdCod aprendidos: los que calzaron por RUT + folio + monto con ≥ 3 facturas.
CREATE OR REPLACE FUNCTION fn_sii_ttd_factura()
RETURNS TEXT[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT coalesce(array_agg(ttd_cod), '{}') FROM (
        SELECT c.ttd_cod
          FROM softland_doc_compra c
          JOIN sii_dte_recibido d
            ON split_part(d.rut_emisor, '-', 1) = c.cod_aux AND d.folio = c.num_doc
           AND d.total <> 0 AND abs(c.monto - abs(d.total)) <= greatest(abs(d.total) * 0.01, 1)
         GROUP BY c.ttd_cod HAVING count(*) >= 3) t;
$$;
REVOKE ALL ON FUNCTION fn_sii_ttd_factura() FROM PUBLIC, anon, authenticated;

-- true: registrada · false: no está · null: aún no hay datos de Softland que
-- cubran esa fecha (no se acusa «solo en el SII» sin poder saberlo).
CREATE OR REPLACE FUNCTION fn_sii_en_softland(p_rut TEXT, p_folio BIGINT, p_total NUMERIC, p_fecha DATE, p_ttd TEXT[])
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT CASE
        WHEN EXISTS (SELECT 1 FROM softland_doc_compra c
                      WHERE c.cod_aux = split_part(p_rut, '-', 1) AND c.num_doc = p_folio
                        AND (c.ttd_cod = ANY (p_ttd)
                             OR (p_total <> 0 AND abs(c.monto - abs(p_total)) <= greatest(abs(p_total) * 0.01, 1))))
            THEN true
        WHEN NOT EXISTS (SELECT 1 FROM softland_doc_compra)
          OR p_fecha < (SELECT min(fecha) FROM softland_doc_compra)
            THEN NULL
        ELSE false END;
$$;
REVOKE ALL ON FUNCTION fn_sii_en_softland(TEXT, BIGINT, NUMERIC, DATE, TEXT[]) FROM PUBLIC, anon, authenticated;

-- ── 3. Bandeja con origen y cruce inverso ──────────────────────────────────
CREATE OR REPLACE FUNCTION rpc_sii_bandeja(p_dias INTEGER DEFAULT 90)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_desde TIMESTAMPTZ := NOW() - make_interval(days => greatest(7, least(coalesce(p_dias, 90), 400)));
    v_ttd   TEXT[] := fn_sii_ttd_factura();
    v_rcv_min DATE; v_rcv_max DATE;
BEGIN
    IF NOT fn_finanzas_puede_ver() THEN
        RAISE EXCEPTION 'Sin permiso para ver finanzas.' USING ERRCODE = '42501';
    END IF;
    -- Período que cubre el RCV cargado (para el cruce inverso).
    SELECT min(fecha_emision), max(fecha_emision) INTO v_rcv_min, v_rcv_max
      FROM sii_dte_recibido WHERE 'rcv_csv' = ANY (fuente) OR 'rcv_auto' = ANY (fuente);

    RETURN (
    WITH d AS (
        SELECT x.*,
               CASE WHEN x.estado IN ('por_revisar','calza','diferencia') AND fn_sii_tipo_con_plazo(x.tipo_dte)
                         AND x.plazo_vence < NOW() THEN 'tacita' ELSE x.estado END AS estado_ef,
               ('xml' = ANY (x.fuente) OR jsonb_array_length(x.referencias) > 0) AS tiene_xml,
               fn_sii_en_softland(x.rut_emisor, x.folio, x.total, x.fecha_emision, v_ttd) AS en_softland,
               (SELECT jsonb_build_object('id', c.id, 'accion', c.accion, 'estado', c.estado, 'motivo', c.motivo,
                                          'solicitado_at', c.solicitado_at, 'solicitado_por', coalesce(u.nombre_completo, u.email),
                                          'cod_resp', c.cod_resp, 'glosa_resp', c.glosa_resp, 'enviado_at', c.enviado_at)
                  FROM sii_accion_cola c LEFT JOIN usuarios_perfil u ON u.id = c.solicitado_por
                 WHERE c.dte_id = x.id AND c.estado <> 'cancelado'
                 ORDER BY c.solicitado_at DESC LIMIT 1) AS ultima_accion
          FROM sii_dte_recibido x
         WHERE coalesce(x.fecha_recepcion_sii, x.creado_at) >= v_desde
            OR x.estado IN ('por_revisar','calza','diferencia','aceptar','reclamar')
    ),
    cerradas AS (
        SELECT d.*, (d.ultima_accion->>'estado' = 'enviado'
                     AND (d.ultima_accion->>'enviado_at')::TIMESTAMPTZ <= d.plazo_vence) AS en_plazo
          FROM d WHERE fn_sii_tipo_con_plazo(d.tipo_dte) AND d.plazo_vence < NOW()
    ),
    -- Cruce inverso: en Softland con un tipo de factura aprendido, dentro del
    -- período del RCV cargado, y sin factura en el RCV.
    inverso AS (
        SELECT c.cod_aux, c.ttd_cod, c.num_doc, c.fecha, c.monto,
               (SELECT p.nombre FROM proveedores p
                 WHERE fn_normalizar_rut(p.rut) LIKE c.cod_aux || '_' LIMIT 1) AS proveedor
          FROM softland_doc_compra c
         WHERE c.ttd_cod = ANY (v_ttd)
           AND v_rcv_min IS NOT NULL AND c.fecha BETWEEN v_rcv_min AND v_rcv_max
           AND NOT EXISTS (SELECT 1 FROM sii_dte_recibido x
                            WHERE split_part(x.rut_emisor, '-', 1) = c.cod_aux AND x.folio = c.num_doc)
    )
    SELECT jsonb_build_object(
        'ahora', NOW(),
        'puede_decidir', fn_sii_puede_decidir(),
        'agente', (SELECT to_jsonb(a) - 'id' FROM sii_agente_estado a WHERE a.id = 1),
        'softland_al', (SELECT max(sincronizado_at) FROM softland_doc_compra),
        'kpi', jsonb_build_object(
            'cerradas', (SELECT count(*) FROM cerradas),
            'aceptadas_en_plazo', (SELECT count(*) FROM cerradas WHERE en_plazo AND ultima_accion->>'accion' IN ('ACD','ERM')),
            'reclamadas_en_plazo', (SELECT count(*) FROM cerradas WHERE en_plazo AND ultima_accion->>'accion' IN ('RCD','RFP','RFT')),
            'tacitas', (SELECT count(*) FROM d WHERE estado_ef = 'tacita'),
            'monto_en_riesgo', (SELECT coalesce(sum(total), 0) FROM d
                                 WHERE estado_ef IN ('por_revisar','calza','diferencia') AND fn_sii_tipo_con_plazo(tipo_dte)),
            'monto_en_riesgo_diferencia', (SELECT coalesce(sum(total), 0) FROM d
                                 WHERE estado_ef IN ('por_revisar','diferencia') AND fn_sii_tipo_con_plazo(tipo_dte)),
            'abiertas', (SELECT count(*) FROM d WHERE estado_ef IN ('por_revisar','calza','diferencia') AND fn_sii_tipo_con_plazo(tipo_dte)),
            'sin_oc', (SELECT count(*) FROM d WHERE cruce_estado = 'sin_oc' AND fn_sii_tipo_con_plazo(tipo_dte)),
            'por_enviar', (SELECT count(*) FROM sii_accion_cola WHERE estado = 'pendiente'),
            'solo_sii', (SELECT count(*) FROM d WHERE en_softland = false AND fn_sii_tipo_con_plazo(tipo_dte)),
            'solo_sii_monto', (SELECT coalesce(sum(total), 0) FROM d WHERE en_softland = false AND fn_sii_tipo_con_plazo(tipo_dte)),
            'sin_xml', (SELECT count(*) FROM d WHERE NOT tiene_xml AND fn_sii_tipo_con_plazo(tipo_dte)),
            'softland_sin_rcv', (SELECT count(*) FROM inverso)),
        'softland_sin_rcv', coalesce((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.fecha DESC)
                                        FROM (SELECT * FROM inverso ORDER BY fecha DESC LIMIT 50) i), '[]'::jsonb),
        'dtes', coalesce((SELECT jsonb_agg(jsonb_build_object(
                    'id', id, 'rut_emisor', rut_emisor, 'razon_social', razon_social, 'tipo_dte', tipo_dte, 'folio', folio,
                    'fecha_emision', fecha_emision, 'fecha_recepcion_sii', fecha_recepcion_sii, 'plazo_vence', plazo_vence,
                    'neto', neto, 'exento', exento, 'iva', iva, 'total', total, 'referencias', referencias,
                    'estado', estado_ef, 'estado_sii', estado_sii, 'accion', accion, 'accion_motivo', accion_motivo,
                    'decidido_at', decidido_at, 'cruce', cruce, 'cruce_estado', cruce_estado, 'cruce_razon', cruce_razon,
                    'ultima_accion', ultima_accion, 'tiene_xml', tiene_xml, 'en_softland', en_softland)
                  ORDER BY (estado_ef IN ('por_revisar','calza','diferencia')) DESC, plazo_vence NULLS LAST, fecha_emision DESC)
                FROM d), '[]'::jsonb)
    ));
END $$;
REVOKE ALL ON FUNCTION rpc_sii_bandeja(INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_sii_bandeja(INTEGER) TO authenticated;

-- ── 4. El agente pide primero la fecha de recepción de las que no tienen XML
-- ni fecha (las que solo están en el SII), luego el resto.
CREATE OR REPLACE FUNCTION rpc_sii_por_consultar(p_secreto TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
    PERFORM fn_sii_exigir_secreto(p_secreto);
    RETURN coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', id, 'rut_emisor', rut_emisor, 'tipo_dte', tipo_dte, 'folio', folio,
                                            'sin_recepcion', fecha_recepcion_sii IS NULL)
                         ORDER BY fecha_recepcion_sii IS NOT NULL, sin_xml DESC, plazo_vence NULLS FIRST)
          FROM (SELECT *, NOT ('xml' = ANY (fuente) OR jsonb_array_length(referencias) > 0) AS sin_xml
                  FROM sii_dte_recibido
                 WHERE fn_sii_tipo_con_plazo(tipo_dte)
                   AND (fecha_recepcion_sii IS NULL OR plazo_vence > NOW() - INTERVAL '2 days')
                   AND creado_at > NOW() - INTERVAL '120 days'
                 ORDER BY fecha_recepcion_sii IS NOT NULL, plazo_vence NULLS FIRST
                 LIMIT 500) s), '[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION rpc_sii_por_consultar(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rpc_sii_por_consultar(TEXT) TO anon, authenticated;

-- ── 5. Decidir: también ERM ─────────────────────────────────────────────────
-- [MIG767] Se suma ERM (acuse de recibo de mercaderías o servicios, Ley 19.983
-- art. 4-5) como forma de aceptar. No exige XML: el Registro de Reclamo solo
-- pide RUT emisor + tipo + folio, así que las «solo en el SII» se deciden igual.
-- Una persona decide: aceptar (ACD/ERM) o reclamar (RCD contenido, RFP falta
-- parcial, RFT falta total). Queda en la cola; el agente lo envía.
CREATE OR REPLACE FUNCTION rpc_sii_decidir(p_dte_id UUID, p_accion TEXT, p_motivo TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d sii_dte_recibido%ROWTYPE; v_accion TEXT := upper(btrim(coalesce(p_accion, ''))); v_id UUID;
BEGIN
    IF auth.uid() IS NULL OR NOT fn_sii_puede_decidir() THEN
        RAISE EXCEPTION 'Sin permiso para aceptar o reclamar facturas (finanzas: aprobar).' USING ERRCODE = '42501';
    END IF;
    IF v_accion NOT IN ('ACD','ERM','RCD','RFP','RFT') THEN
        RAISE EXCEPTION 'Acción inválida: use ACD, ERM, RCD, RFP o RFT.';
    END IF;
    IF v_accion NOT IN ('ACD','ERM') AND length(btrim(coalesce(p_motivo, ''))) < 10 THEN
        RAISE EXCEPTION 'Escriba el motivo del reclamo (al menos 10 letras).';
    END IF;

    SELECT * INTO d FROM sii_dte_recibido WHERE id = p_dte_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Factura no encontrada.'; END IF;
    IF NOT fn_sii_tipo_con_plazo(d.tipo_dte) THEN
        RAISE EXCEPTION 'Este documento (tipo %) no se acepta ni reclama en el SII.', d.tipo_dte;
    END IF;
    IF d.plazo_vence IS NULL THEN
        RAISE EXCEPTION 'Aún no se conoce la fecha de recepción en el SII; el agente la trae en la próxima pasada.';
    END IF;
    IF d.plazo_vence <= NOW() THEN
        RAISE EXCEPTION 'Pasaron los 8 días: el SII ya no registra aceptación ni reclamo (quedó aceptada tácitamente).';
    END IF;
    IF d.estado NOT IN ('por_revisar','calza','diferencia') THEN
        RAISE EXCEPTION 'Esta factura ya tiene una decisión (%).', d.estado;
    END IF;

    INSERT INTO sii_accion_cola (dte_id, accion, motivo, solicitado_por)
    VALUES (d.id, v_accion, nullif(btrim(p_motivo), ''), auth.uid())
    RETURNING id INTO v_id;

    UPDATE sii_dte_recibido SET
        estado = CASE WHEN v_accion IN ('ACD','ERM') THEN 'aceptar' ELSE 'reclamar' END,
        accion = v_accion, accion_motivo = nullif(btrim(p_motivo), ''),
        decidido_por = auth.uid(), decidido_at = NOW()
     WHERE id = d.id;

    RETURN jsonb_build_object('cola_id', v_id, 'accion', v_accion, 'plazo_vence', d.plazo_vence);
END $$;
REVOKE ALL ON FUNCTION rpc_sii_decidir(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_sii_decidir(UUID, TEXT, TEXT) TO authenticated;

SELECT to_regclass('public.softland_doc_compra') IS NOT NULL AS tabla,
       to_regprocedure('fn_sii_en_softland(text,bigint,numeric,date,text[])') IS NOT NULL AS fn;
