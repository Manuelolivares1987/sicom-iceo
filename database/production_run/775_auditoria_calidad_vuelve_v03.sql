-- ============================================================================
-- MIG775 · La auditoría de calidad vuelve al Check-List de Inspección V03
-- ----------------------------------------------------------------------------
-- 09-12-2026, decisión de Manuel: el checklist de la auditoría vuelve a ser
-- «solo el V03», exactamente como la auditoría del RSCY-85 del 04-08-2026
-- (188 puntos en 12 bloques; ese día se marcaron 84 y quedaron 41 en N/A).
-- Revierte MIG390-391 (estándar del camión + NC + 14 genéricos = 36-39 puntos),
-- que el cliente considera insuficiente.
--
-- Se mantiene:
--   · MIG260: V03 completo, sin filtrar por tipo; lo que no aplica al tipo
--     llega con aplica_tipo = false (la pantalla lo marca N/A de una vez).
--   · MIG271: si hay una auditoría pendiente del equipo, se retoma.
--   · La documentación con certificado se marca sola según su vigencia.
-- La plantilla del estándar del camión queda en la base, sin uso aquí.
--
-- La auditoría del JTYK-88 abierta hoy (39 puntos, ninguno respondido) se anula
-- por decisión de Manuel, para que al reabrirla traiga el V03.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.fn_iniciar_auditoria_calidad(p_activo_id uuid, p_ot_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_user UUID := auth.uid();
    v_aud  UUID;
    v_tot  INT := 0;
    v_tipo tipo_equipamiento_enum;
    v_tpl  UUID;
    v_tpl_nombre TEXT;
BEGIN
    IF v_user IS NULL THEN RAISE EXCEPTION 'No autenticado.'; END IF;
    IF NOT EXISTS (SELECT 1 FROM activos WHERE id = p_activo_id) THEN
        RAISE EXCEPTION 'Activo % no existe', p_activo_id;
    END IF;

    -- [MIG271] Retomar en vez de duplicar.
    SELECT id INTO v_aud FROM auditorias_calidad
     WHERE activo_id = p_activo_id AND resultado = 'pendiente' AND anulada = FALSE
     ORDER BY created_at DESC LIMIT 1;
    IF v_aud IS NOT NULL THEN
        IF p_ot_id IS NOT NULL THEN
            UPDATE auditorias_calidad SET ot_id = COALESCE(ot_id, p_ot_id) WHERE id = v_aud;
        END IF;
        RETURN jsonb_build_object(
            'auditoria_id', v_aud, 'retomada', TRUE,
            'items_total', (SELECT count(*) FROM auditoria_calidad_items WHERE auditoria_id = v_aud),
            'items_marcados', (SELECT count(*) FROM auditoria_calidad_items
                                WHERE auditoria_id = v_aud AND resultado <> 'pendiente'),
            'fuente', 'auditoría en curso');
    END IF;

    SELECT COALESCE(tipo_equipamiento, 'generico') INTO v_tipo FROM activos WHERE id = p_activo_id;
    SELECT id, nombre INTO v_tpl, v_tpl_nombre FROM checklist_template_v2
     WHERE codigo = 'CL-INSPECCION-V03' AND activo = TRUE LIMIT 1;
    IF v_tpl IS NULL THEN
        SELECT id, nombre INTO v_tpl, v_tpl_nombre FROM checklist_template_v2
         WHERE momento_uso = 'recepcion_devolucion' AND activo = TRUE
         ORDER BY version DESC LIMIT 1;
    END IF;
    IF v_tpl IS NULL THEN
        RAISE EXCEPTION 'No hay Check-List de Inspección V03 activo.';
    END IF;

    INSERT INTO auditorias_calidad (activo_id, ot_id, iniciada_por, created_by)
    VALUES (p_activo_id, p_ot_id, v_user, v_user)
    RETURNING id INTO v_aud;

    INSERT INTO auditoria_calidad_items
        (auditoria_id, categoria, orden, descripcion, obligatorio, critico,
         referencia_cert_id, resultado, bloque, bloque_orden, requiere_foto, aplica_tipo)
    SELECT v_aud, ti.categoria_calidad, ti.bloque_orden * 1000 + ti.orden,
           ti.descripcion, ti.obligatorio, ti.critico,
           c.cert_id,
           CASE WHEN ti.categoria_calidad = 'documentacion' AND ti.cert_tipo IS NOT NULL THEN
                    CASE WHEN c.estado = 'vigente' THEN 'ok'
                         WHEN c.estado IS NULL THEN 'pendiente'
                         ELSE 'no_ok' END
                ELSE 'pendiente' END,
           ti.bloque::text, ti.bloque_orden,
           COALESCE(ti.requiere_foto, FALSE),
           COALESCE(v_tipo = ANY(ti.tipos_equipamiento), TRUE)
      FROM checklist_template_v2_item ti
      LEFT JOIN LATERAL (
            SELECT cc.id AS cert_id, cc.estado AS estado
              FROM certificaciones cc
             WHERE cc.activo_id = p_activo_id
               AND ti.cert_tipo IS NOT NULL
               AND cc.tipo::TEXT = ti.cert_tipo
             ORDER BY cc.fecha_vencimiento DESC NULLS LAST LIMIT 1
      ) c ON TRUE
     WHERE ti.template_id = v_tpl
       AND ti.categoria_calidad IS NOT NULL
     ORDER BY ti.bloque_orden, ti.orden;
    GET DIAGNOSTICS v_tot = ROW_COUNT;

    UPDATE auditorias_calidad SET items_total = v_tot WHERE id = v_aud;

    RETURN jsonb_build_object(
        'auditoria_id', v_aud, 'retomada', FALSE,
        'items_total', v_tot,
        'fuente', v_tpl_nombre,
        'no_aplican_al_tipo', (SELECT count(*) FROM auditoria_calidad_items
                                WHERE auditoria_id = v_aud AND aplica_tipo = FALSE));
END;
$function$;

COMMENT ON FUNCTION public.fn_iniciar_auditoria_calidad(UUID, UUID) IS
    '[MIG775] Auditoría = Check-List de Inspección V03 completo (188), como la del RSCY-85 del 04-08-2026. Revierte MIG390-391.';

-- JTYK-88 de hoy: anulada por decisión de Manuel (ningún punto respondido).
UPDATE auditorias_calidad a
   SET anulada = TRUE,
       anulada_motivo = 'MIG775: se reabre con el Check-List V03 completo (decisión de Manuel 09-12-2026; ningún punto respondido).',
       anulada_at = NOW(), updated_at = NOW()
 WHERE a.id = '1c9cab5e-5cbe-4d3f-85f0-8243a353e355'
   AND a.resultado = 'pendiente' AND a.anulada = FALSE
   AND NOT EXISTS (SELECT 1 FROM auditoria_calidad_items i
                    WHERE i.auditoria_id = a.id
                      AND i.resultado NOT IN ('pendiente', 'na'));

COMMIT;
