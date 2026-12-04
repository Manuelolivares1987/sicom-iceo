-- ============================================================================
-- MIG740 · Firma del día (ENEX / ESM)
-- ----------------------------------------------------------------------------
-- 03-12-2026. ESM firmaba un link por servicio: un día con 3 racks = 3 firmas.
-- Ahora un solo link muestra todos los servicios de una faena en un día, y una
-- sola firma queda registrada en cada uno. Cada servicio sigue siendo un
-- registro aparte (el KPI cuenta por punto, como pide el contrato).
--
-- Quien firma puede DESMARCAR un servicio con un motivo: ese no se firma, queda
-- pendiente y el motivo se guarda como comentario del informe, a la vista.
-- ============================================================================

CREATE TABLE IF NOT EXISTS enex_firma_dia_tokens (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    token          TEXT NOT NULL UNIQUE,
    tipo           TEXT NOT NULL CHECK (tipo IN ('tecnico','mandante')),
    faena_id       UUID NOT NULL REFERENCES enex_faenas(id) ON DELETE CASCADE,
    fecha          DATE NOT NULL,
    ejecucion_ids  UUID[] NOT NULL,
    activo         BOOLEAN NOT NULL DEFAULT TRUE,
    expira_at      TIMESTAMPTZ NOT NULL DEFAULT now() + INTERVAL '30 days',
    firmado_at     TIMESTAMPTZ,
    firmante       TEXT,
    excluidas      JSONB NOT NULL DEFAULT '[]'::jsonb,   -- [{id, instalacion, motivo}]
    usos           INT NOT NULL DEFAULT 0,
    created_by     UUID REFERENCES usuarios_perfil(id),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_enex_firma_dia_faena_fecha ON enex_firma_dia_tokens (faena_id, fecha, tipo);
CREATE INDEX IF NOT EXISTS idx_enex_firma_dia_created_by ON enex_firma_dia_tokens (created_by);

-- Sin políticas: solo se toca por las funciones de abajo (SECURITY DEFINER).
ALTER TABLE enex_firma_dia_tokens ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE enex_firma_dia_tokens IS
  'Links de firma de un día completo de una faena ENEX (MIG740). Una firma se copia a cada servicio del día.';

-- ── Lo que ve quien firma, por servicio (mismo contenido que el link suelto) ──
CREATE OR REPLACE FUNCTION fn_enex_firma_servicio_json(p_ejec UUID)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT jsonb_build_object(
        'ejecucion_id', e.id,
        'firma_tecnico_lista',  e.firma_tecnico_url IS NOT NULL,
        'firma_mandante_lista', e.firma_mandante_url IS NOT NULL,
        'tecnico_nombre',  e.tecnico_nombre,
        'mandante_nombre', e.firmante_mandante_nombre,
        'firmado_at', e.firmante_mandante_at,
        'fecha', e.fecha_ejecucion,
        'ot_numero', e.ot_numero,
        'observacion', e.observacion,
        'tecnico', COALESCE(e.tecnico_nombre, e.ejecutor),
        'instalacion', i.nombre,
        'faena', f.nombre,
        'tipo_servicio', p.tipo_servicio,
        'pauta', pa.nombre,
        'evidencia_urls', e.evidencia_urls,
        'actividades', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'codigo', pi.codigo, 'descripcion', pi.descripcion, 'bloque', pi.bloque,
                       'resultado', ei.resultado, 'valor', ei.valor_medicion, 'unidad', pi.unidad,
                       'observacion', ei.observacion,
                       'fotos_antes', ei.fotos_antes, 'fotos_despues', ei.fotos_despues)
                     ORDER BY pi.bloque_orden, pi.orden)
              FROM enex_ejecucion_items ei
              JOIN enex_pauta_items pi ON pi.id = ei.pauta_item_id
             WHERE ei.ejecucion_id = e.id
               AND pi.bloque NOT LIKE '0.%'), '[]'::jsonb),
        'requerimientos', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'id', r.id, 'tipo', r.tipo, 'prioridad', r.prioridad,
                       'titulo', r.titulo, 'descripcion', r.descripcion, 'plazo', r.plazo,
                       'item_codigo', ri.codigo, 'item_descripcion', ri.descripcion)
                     ORDER BY CASE r.tipo WHEN 'requerimiento' THEN 0 ELSE 1 END,
                              CASE r.prioridad WHEN 'alta' THEN 0 WHEN 'media' THEN 1 ELSE 2 END,
                              r.orden)
              FROM enex_requerimientos r
              LEFT JOIN enex_pauta_items ri ON ri.id = r.pauta_item_id
             WHERE r.ejecucion_id = e.id), '[]'::jsonb),
        'datos_servicio', COALESCE((
            SELECT jsonb_object_agg(pi.codigo, ei.observacion)
              FROM enex_ejecucion_items ei
              JOIN enex_pauta_items pi ON pi.id = ei.pauta_item_id
             WHERE ei.ejecucion_id = e.id AND pi.codigo LIKE 'DS.%'
               AND ei.observacion IS NOT NULL), '{}'::jsonb)
    )
      FROM enex_ejecuciones e
      JOIN enex_programaciones p ON p.id = e.programacion_id
      JOIN enex_instalaciones i ON i.id = p.instalacion_id
      JOIN enex_faenas f ON f.id = i.faena_id
      LEFT JOIN enex_pautas pa ON pa.id = e.pauta_id
     WHERE e.id = p_ejec
$$;
REVOKE ALL ON FUNCTION fn_enex_firma_servicio_json(UUID) FROM PUBLIC, anon, authenticated;

-- ── Crear (o reusar) el link del día ─────────────────────────────────────────
CREATE OR REPLACE FUNCTION rpc_enex_firma_dia_link(p_faena_id UUID, p_fecha DATE, p_tipo TEXT DEFAULT 'mandante')
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_ids UUID[]; v_tok RECORD; v_token TEXT; v_id UUID;
BEGIN
    IF NOT fn_enex_puede_gestionar() THEN RAISE EXCEPTION 'Sin permisos para ENEX'; END IF;
    IF p_tipo NOT IN ('tecnico','mandante') THEN RAISE EXCEPTION 'Tipo de firma inválido'; END IF;

    -- Solo lo que todavía no tiene ESA firma: lo ya firmado no se vuelve a pedir.
    SELECT array_agg(e.id ORDER BY i.nombre) INTO v_ids
      FROM enex_ejecuciones e
      JOIN enex_programaciones p ON p.id = e.programacion_id
      JOIN enex_instalaciones i ON i.id = p.instalacion_id
     WHERE i.faena_id = p_faena_id
       AND e.fecha_ejecucion = p_fecha
       AND e.estado IN ('ejecutada','cumplida')
       AND CASE WHEN p_tipo = 'tecnico' THEN e.firma_tecnico_url IS NULL
                ELSE e.firma_mandante_url IS NULL END;

    IF v_ids IS NULL THEN
        RAISE EXCEPTION 'Ese día no quedan servicios pendientes de esa firma'; END IF;

    -- Mismo día y mismos servicios: el mismo link (no dos dando vueltas).
    SELECT * INTO v_tok FROM enex_firma_dia_tokens
     WHERE faena_id = p_faena_id AND fecha = p_fecha AND tipo = p_tipo
       AND activo AND firmado_at IS NULL AND expira_at > now()
     ORDER BY created_at DESC LIMIT 1;

    IF v_tok.id IS NOT NULL
       AND v_tok.ejecucion_ids @> v_ids AND v_ids @> v_tok.ejecucion_ids THEN
        RETURN jsonb_build_object('success', true, 'token', v_tok.token, 'servicios', cardinality(v_ids));
    END IF;

    -- Cambió el conjunto (se sumó o se firmó un servicio): el link viejo muere.
    UPDATE enex_firma_dia_tokens SET activo = FALSE
     WHERE faena_id = p_faena_id AND fecha = p_fecha AND tipo = p_tipo
       AND activo AND firmado_at IS NULL;

    v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
    INSERT INTO enex_firma_dia_tokens (token, tipo, faena_id, fecha, ejecucion_ids, created_by)
    VALUES (v_token, p_tipo, p_faena_id, p_fecha, v_ids, auth.uid())
    RETURNING id INTO v_id;

    RETURN jsonb_build_object('success', true, 'token', v_token, 'servicios', cardinality(v_ids));
END $$;

-- ── Datos del link del día (página pública) ──────────────────────────────────
CREATE OR REPLACE FUNCTION rpc_enex_firma_dia_datos(p_token TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_tok RECORD; v_serv JSONB;
BEGIN
    SELECT * INTO v_tok FROM enex_firma_dia_tokens WHERE token = p_token;
    IF v_tok.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'motivo', 'no_existe'); END IF;
    -- Uno ya firmado se sigue pudiendo abrir (para ver el comprobante).
    IF v_tok.firmado_at IS NULL AND NOT v_tok.activo THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'revocado'); END IF;
    IF v_tok.firmado_at IS NULL AND v_tok.expira_at <= now() THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'vencido'); END IF;

    SELECT COALESCE(jsonb_agg(
             fn_enex_firma_servicio_json(x.id)
             || jsonb_build_object('ya_firmado',
                  CASE WHEN v_tok.tipo = 'tecnico' THEN e.firma_tecnico_url IS NOT NULL
                       ELSE e.firma_mandante_url IS NOT NULL END)
             ORDER BY x.ord), '[]'::jsonb)
      INTO v_serv
      FROM unnest(v_tok.ejecucion_ids) WITH ORDINALITY AS x(id, ord)
      JOIN enex_ejecuciones e ON e.id = x.id;

    UPDATE enex_firma_dia_tokens SET usos = usos + 1 WHERE id = v_tok.id;

    RETURN jsonb_build_object(
        'ok', true,
        'tipo', v_tok.tipo,
        'fecha', v_tok.fecha,
        'faena', (SELECT nombre FROM enex_faenas WHERE id = v_tok.faena_id),
        'firmado_at', v_tok.firmado_at,
        'firmante', v_tok.firmante,
        'excluidas', v_tok.excluidas,
        'servicios', v_serv);
END $$;

-- ── Registrar la firma del día ───────────────────────────────────────────────
-- p_excluir: [{"id": "<ejecucion>", "motivo": "..."}]
CREATE OR REPLACE FUNCTION rpc_enex_firma_dia_registrar(
    p_token TEXT, p_nombre TEXT, p_firma TEXT, p_excluir JSONB DEFAULT '[]'::jsonb)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_tok RECORD; v_nombre TEXT; v_ex RECORD; v_excl UUID[] := '{}'; v_excl_json JSONB := '[]'::jsonb;
    v_firmar UUID[]; v_inst TEXT;
BEGIN
    v_nombre := NULLIF(TRIM(COALESCE(p_nombre, '')), '');
    IF v_nombre IS NULL THEN RAISE EXCEPTION 'Falta el nombre de quien firma'; END IF;
    IF p_firma IS NULL OR p_firma NOT LIKE 'data:image/%' THEN RAISE EXCEPTION 'Falta la firma'; END IF;
    IF length(p_firma) > 900000 THEN RAISE EXCEPTION 'La firma es demasiado grande'; END IF;

    SELECT * INTO v_tok FROM enex_firma_dia_tokens WHERE token = p_token FOR UPDATE;
    IF v_tok.id IS NULL OR NOT v_tok.activo OR v_tok.firmado_at IS NOT NULL OR v_tok.expira_at <= now() THEN
        RAISE EXCEPTION 'El link de firma no es válido o ya venció'; END IF;

    FOR v_ex IN SELECT (x->>'id')::uuid AS id, NULLIF(TRIM(COALESCE(x->>'motivo','')), '') AS motivo
                  FROM jsonb_array_elements(COALESCE(p_excluir, '[]'::jsonb)) x LOOP
        IF NOT v_ex.id = ANY (v_tok.ejecucion_ids) THEN
            RAISE EXCEPTION 'Ese servicio no es parte de este link'; END IF;
        IF v_ex.motivo IS NULL OR length(v_ex.motivo) < 3 THEN
            RAISE EXCEPTION 'Falta el motivo de cada servicio que no firmas'; END IF;
        SELECT i.nombre INTO v_inst FROM enex_ejecuciones e
          JOIN enex_programaciones p ON p.id = e.programacion_id
          JOIN enex_instalaciones i ON i.id = p.instalacion_id WHERE e.id = v_ex.id;
        v_excl := v_excl || v_ex.id;
        v_excl_json := v_excl_json || jsonb_build_array(
            jsonb_build_object('id', v_ex.id, 'instalacion', v_inst, 'motivo', v_ex.motivo));
        -- El motivo queda escrito en el informe de ese servicio.
        INSERT INTO enex_requerimientos (ejecucion_id, tipo, prioridad, titulo, descripcion, orden)
        VALUES (v_ex.id, 'comentario', 'alta',
                CASE WHEN v_tok.tipo = 'tecnico' THEN 'El técnico no firmó este servicio'
                     ELSE 'ESM / ENEX no recibió este servicio' END,
                v_ex.motivo || ' — ' || v_nombre || ', ' || to_char(now() AT TIME ZONE 'America/Santiago', 'DD-MM-YYYY HH24:MI'),
                -1);
        UPDATE enex_ejecuciones SET informe_pdf_url = NULL WHERE id = v_ex.id;
    END LOOP;

    -- Lo que se firma: lo del link, menos lo desmarcado, menos lo que ya tenía esa firma.
    SELECT array_agg(e.id) INTO v_firmar
      FROM enex_ejecuciones e
     WHERE e.id = ANY (v_tok.ejecucion_ids)
       AND NOT e.id = ANY (v_excl)
       AND CASE WHEN v_tok.tipo = 'tecnico' THEN e.firma_tecnico_url IS NULL
                ELSE e.firma_mandante_url IS NULL END;

    IF v_firmar IS NULL THEN
        RAISE EXCEPTION 'No queda ningún servicio para firmar: marca al menos uno'; END IF;

    IF v_tok.tipo = 'tecnico' THEN
        UPDATE enex_ejecuciones
           SET firma_tecnico_url = p_firma, tecnico_nombre = v_nombre, informe_pdf_url = NULL
         WHERE id = ANY (v_firmar);
    ELSE
        UPDATE enex_ejecuciones
           SET firma_mandante_url = p_firma, firmante_mandante_nombre = v_nombre,
               firmante_mandante_at = now(), estado = 'cumplida', informe_pdf_url = NULL
         WHERE id = ANY (v_firmar);
    END IF;

    -- Los links sueltos de esos servicios ya no hacen falta.
    UPDATE enex_firma_tokens SET activo = FALSE
     WHERE ejecucion_id = ANY (v_firmar) AND tipo = v_tok.tipo AND activo AND firmado_at IS NULL;

    UPDATE enex_firma_dia_tokens
       SET firmado_at = now(), activo = FALSE, firmante = v_nombre, excluidas = v_excl_json
     WHERE id = v_tok.id;

    RETURN jsonb_build_object('success', true, 'tipo', v_tok.tipo,
                              'firmados', cardinality(v_firmar), 'excluidos', cardinality(v_excl));
END $$;

REVOKE ALL ON FUNCTION rpc_enex_firma_dia_link(UUID, DATE, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION rpc_enex_firma_dia_datos(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION rpc_enex_firma_dia_registrar(TEXT, TEXT, TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rpc_enex_firma_dia_link(UUID, DATE, TEXT)            TO authenticated;
GRANT EXECUTE ON FUNCTION rpc_enex_firma_dia_datos(TEXT)                       TO anon, authenticated;
GRANT EXECUTE ON FUNCTION rpc_enex_firma_dia_registrar(TEXT, TEXT, TEXT, JSONB) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
