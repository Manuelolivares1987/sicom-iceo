-- =============================================================================
-- MIG778 — Auditoría de calidad: el inspector digita las mediciones de neumáticos
-- Los ítems V03 «Neumatico Pos.N … presion / banda (mm) / torque» guardan, por
-- posición, presión (PSI), profundidad de banda (mm) y torque (N·m) en JSONB:
--   [{"pos":1,"presion_psi":110,"banda_mm":12.5,"torque_nm":650}, ...]
-- Funciones tomadas de prod (14-12-2026); único cambio: líneas [MIG778].
-- =============================================================================
BEGIN;

ALTER TABLE public.auditoria_calidad_items ADD COLUMN IF NOT EXISTS mediciones JSONB;

DO $$
BEGIN
    ALTER TABLE public.auditoria_calidad_items
        ADD CONSTRAINT chk_aci_mediciones_arreglo
        CHECK (mediciones IS NULL OR jsonb_typeof(mediciones) = 'array');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

COMMENT ON COLUMN public.auditoria_calidad_items.mediciones IS
  'MIG778: mediciones por posición de neumático [{pos, presion_psi, banda_mm, torque_nm}] digitadas por el inspector.';

CREATE OR REPLACE FUNCTION public.rpc_guardar_avance_auditoria(p_auditoria_id uuid, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_user UUID := auth.uid();
    v_rol  TEXT := fn_user_rol();
    v_aud  RECORD;
    v_item JSONB;
    v_n    INT := 0;
    v_marcados INT;
    v_total    INT;
BEGIN
    IF v_user IS NULL THEN RAISE EXCEPTION 'No autenticado.'; END IF;

    SELECT * INTO v_aud FROM auditorias_calidad WHERE id = p_auditoria_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'La auditoría no existe.'; END IF;

    IF v_rol NOT IN ('auditor_calidad','administrador')
       AND NOT fn_calidad_puede_terreno(v_aud.activo_id) THEN
        RAISE EXCEPTION 'Solo Calidad audita (o el supervisor de la operación, en un equipo de taller externo). Rol: %', v_rol;
    END IF;
    IF v_aud.resultado <> 'pendiente' THEN
        RAISE EXCEPTION 'La auditoría ya fue resuelta (%): no admite más cambios.', v_aud.resultado;
    END IF;
    IF v_aud.anulada THEN RAISE EXCEPTION 'La auditoría está anulada.'; END IF;
    -- Enviada a Calidad: el inspector de terreno ya no la cambia (Calidad sí).
    IF v_aud.enviada_calidad_at IS NOT NULL AND v_rol NOT IN ('auditor_calidad','administrador') THEN
        RAISE EXCEPTION 'Ya se envió a Calidad para la firma: no se puede cambiar.';
    END IF;

    FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_items,'[]'::JSONB)) LOOP
        UPDATE auditoria_calidad_items SET
            resultado   = COALESCE(v_item->>'resultado', resultado),
            observacion = COALESCE(v_item->>'observacion', observacion),
            foto_url    = COALESCE(v_item->>'foto_url', foto_url),
            -- [MIG778] mediciones de neumáticos (presión/banda/torque por posición)
            mediciones  = CASE WHEN jsonb_typeof(v_item->'mediciones') = 'array'
                               THEN v_item->'mediciones' ELSE mediciones END,
            completado_at = NOW(), completado_por = v_user
        WHERE id = (v_item->>'id')::UUID AND auditoria_id = p_auditoria_id;
        IF FOUND THEN v_n := v_n + 1; END IF;
    END LOOP;

    SELECT count(*) FILTER (WHERE resultado <> 'pendiente'), count(*)
      INTO v_marcados, v_total
      FROM auditoria_calidad_items WHERE auditoria_id = p_auditoria_id;

    UPDATE auditorias_calidad SET updated_at = NOW() WHERE id = p_auditoria_id;

    RETURN jsonb_build_object('guardados', v_n, 'marcados', v_marcados, 'total', v_total);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_informe_salida_arriendo(p_auditoria_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_out JSONB;
BEGIN
    SELECT jsonb_build_object(
        'auditoria_id', ac.id,
        'folio',        ac.folio,
        'resultado',    ac.resultado,
        'fecha',        COALESCE(ac.fecha_auditoria, ac.created_at),
        'vigente_hasta', ac.vigente_hasta,
        'dias_vigencia', ac.dias_vigencia,
        'observaciones', ac.observaciones,
        'motivo_rechazo', ac.motivo_rechazo,
        'puntaje',      ac.puntaje,
        'calidad_tecnica_ok', ac.calidad_tecnica_ok,
        'documentacion_ok',   ac.documentacion_ok,
        'auditor', jsonb_build_object(
            'nombre', ua.nombre_completo,
            'firma_url', ac.firma_auditor_url),
        'equipo', jsonb_build_object(
            'id', a.id, 'patente', a.patente, 'codigo', a.codigo, 'nombre', a.nombre,
            'tipo', a.tipo, 'tipo_equipamiento', a.tipo_equipamiento,
            'marca', ma.nombre, 'modelo', mo.nombre, 'anio', a.anio_fabricacion,
            'kilometraje', a.kilometraje_actual, 'horas_uso', a.horas_uso_actual,
            'cliente', c.cliente, 'contrato', c.codigo, 'faena', f.nombre),
        'resumen', jsonb_build_object(
            'total', ac.items_total, 'ok', ac.items_ok,
            'no_ok', ac.items_no_ok, 'na', ac.items_na),
        'bloques', COALESCE((
            SELECT jsonb_agg(b ORDER BY b->>'orden')
              FROM (
                SELECT jsonb_build_object(
                        'bloque', COALESCE(i.bloque,'Sin bloque'),
                        'orden',  lpad(COALESCE(i.bloque_orden,99)::text,3,'0'),
                        'categoria', i.categoria,
                        'items', jsonb_agg(jsonb_build_object(
                            'descripcion', i.descripcion,
                            'resultado',   i.resultado,
                            'observacion', i.observacion,
                            'foto_url',    i.foto_url,
                            'mediciones',  i.mediciones,  -- [MIG778]
                            'critico',     i.critico,
                            'aplica_tipo', i.aplica_tipo) ORDER BY i.orden)) AS b
                  FROM auditoria_calidad_items i
                 WHERE i.auditoria_id = ac.id
                 GROUP BY COALESCE(i.bloque,'Sin bloque'), i.bloque_orden, i.categoria
              ) x), '[]'::jsonb),
        'hallazgos', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                    'descripcion', i.descripcion, 'observacion', i.observacion,
                    'foto_url', i.foto_url, 'critico', i.critico,
                    'bloque', i.bloque) ORDER BY i.critico DESC, i.orden)
              FROM auditoria_calidad_items i
             WHERE i.auditoria_id = ac.id AND i.resultado = 'no_ok'), '[]'::jsonb),
        'pendientes', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                    'descripcion', d.descripcion, 'sistema', d.sistema,
                    'severidad', d.severidad, 'diferible', d.diferible,
                    'plazo', d.plazo_fecha_limite, 'estado', d.estado)
                   ORDER BY d.plazo_fecha_limite NULLS LAST)
              FROM items_diferidos d
             WHERE d.activo_id = ac.activo_id AND d.estado = 'pendiente'), '[]'::jsonb),
        'documentos', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                    'tipo', ce.tipo, 'numero', ce.numero_certificado,
                    'entidad', ce.entidad_certificadora,
                    'vence', ce.fecha_vencimiento, 'estado', ce.estado,
                    'bloqueante', ce.bloqueante)
                   ORDER BY ce.fecha_vencimiento NULLS LAST)
              FROM certificaciones ce
             WHERE ce.activo_id = ac.activo_id), '[]'::jsonb)
    )
    INTO v_out
    FROM auditorias_calidad ac
    JOIN activos a            ON a.id = ac.activo_id
    LEFT JOIN modelos mo      ON mo.id = a.modelo_id
    LEFT JOIN marcas ma       ON ma.id = mo.marca_id
    LEFT JOIN contratos c     ON c.id = a.contrato_id
    LEFT JOIN faenas f        ON f.id = a.faena_id
    LEFT JOIN usuarios_perfil ua ON ua.id = COALESCE(ac.auditor_id, ac.iniciada_por)
    WHERE ac.id = p_auditoria_id;

    IF v_out IS NULL THEN RAISE EXCEPTION 'La auditoría no existe.'; END IF;
    RETURN v_out;
END;
$function$;

COMMIT;
