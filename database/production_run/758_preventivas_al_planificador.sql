-- ============================================================================
-- MIG758 · Las preventivas vuelven a crearse solas y le «saltan» al planificador
-- ============================================================================
-- Manuel (05-12-2026), sobre reactivar la generación automática de OT
-- preventivas: «ojo, y el rol del planificador, recuerda eso y revisa esa
-- pantalla, a él le debería saltar».
--
-- QUÉ PASABA
-- El cron generar-ots-preventivas (01:00) no crea OT desde MIG189: rpc_crear_ot
-- exige un usuario con permiso (fail-closed) y el cron corre sin usuario →
-- «No autorizado» en cada plan vencido (10 hoy). MIG757 ya evitó que se cayera
-- entero por el log.
--
-- QUÉ QUEDA
-- 1. rpc_crear_ot acepta el contexto de sistema SOLO si no hay usuario
--    (auth.uid() IS NULL) y la transacción marcó sicom.contexto_sistema =
--    'generar_preventivas' (lo marca fn_generar_ots_preventivas, que solo
--    pueden ejecutar postgres/service_role). Un cliente no puede fijar ese GUC.
-- 2. Las OT nacen en «creada» (borrador): nadie las ejecuta hasta que el
--    planificador/jefe las mete al plan semanal (MIG748 las libera al asignar).
-- 3. rpc_taller_hoy suma «preventivas por planificar» (OT preventivas creadas
--    sin jornada en el plan) y «vencidas sin OT» (v_equipo_horas), con lista.
--    La pantalla «Hoy en el taller» es el inicio del planificador y del jefe.
-- ============================================================================
BEGIN;

-- ── 1. rpc_crear_ot: contexto de sistema ───────────────────────────────────
DO $$
DECLARE v_def text; v_old text; v_new text;
BEGIN
    v_def := pg_get_functiondef('public.rpc_crear_ot(tipo_ot_enum, uuid, uuid, uuid, prioridad_enum, date, uuid, uuid, uuid, uuid)'::regprocedure);
    v_old := 'IF NOT public.fn_tiene_permiso_modulo(''ordenes_trabajo'', ''create''';
    v_new := 'IF NOT (auth.uid() IS NULL AND current_setting(''sicom.contexto_sistema'', true) = ''generar_preventivas'')' || E'\n       AND NOT public.fn_tiene_permiso_modulo(''ordenes_trabajo'', ''create''';
    IF position(v_old IN v_def) = 0 THEN
        RAISE EXCEPTION 'MIG758: no se encontró el chequeo de permiso en rpc_crear_ot';
    END IF;
    EXECUTE replace(v_def, v_old, v_new);
END $$;

-- ── 2. El cron marca el contexto de sistema ────────────────────────────────
DO $$
DECLARE v_def text; v_old text;
BEGIN
    v_def := pg_get_functiondef('public.fn_generar_ots_preventivas()'::regprocedure);
    v_old := 'v_start TIMESTAMPTZ := clock_timestamp();' || E'\n' || 'BEGIN';
    IF position(v_old IN v_def) = 0 THEN
        RAISE EXCEPTION 'MIG758: no se encontró el inicio de fn_generar_ots_preventivas';
    END IF;
    -- Fecha: nunca en el pasado (el plan puede traer una próxima fecha vieja; la OT nace hoy).
    IF position('p_fecha_programada := COALESCE(v_plan.proxima_ejecucion_fecha,' IN v_def) = 0 THEN
        RAISE EXCEPTION 'MIG758: no se encontró p_fecha_programada';
    END IF;
    v_def := replace(v_def, 'p_fecha_programada := COALESCE(v_plan.proxima_ejecucion_fecha,',
                            'p_fecha_programada := GREATEST(CURRENT_DATE, COALESCE(v_plan.proxima_ejecucion_fecha,');
    v_def := replace(v_def, 'CURRENT_DATE + COALESCE(v_plan.anticipacion_dias, 7)),',
                            'CURRENT_DATE + COALESCE(v_plan.anticipacion_dias, 7))),');
    EXECUTE replace(v_def, v_old,
        v_old || E'\n    -- [MIG758] OT de sistema (rpc_crear_ot lo acepta solo sin usuario).\n'
              || '    PERFORM set_config(''sicom.contexto_sistema'', ''generar_preventivas'', true);');
END $$;
REVOKE ALL ON FUNCTION public.fn_generar_ots_preventivas() FROM PUBLIC, anon, authenticated;

-- ── 3. «Hoy en el taller»: preventivas por planificar ──────────────────────
DO $$
DECLARE v_def text; v_old text;
BEGIN
    v_def := pg_get_functiondef('public.rpc_taller_hoy()'::regprocedure);
    v_old := '''nc_sin_planificar'', (SELECT count(*) FROM nc),';
    IF position(v_old IN v_def) = 0 THEN
        RAISE EXCEPTION 'MIG758: no se encontró nc_sin_planificar en rpc_taller_hoy';
    END IF;
    EXECUTE replace(v_def, v_old, v_old || $add$
        'preventivas_por_planificar', (SELECT count(*) FROM ordenes_trabajo o JOIN activos a ON a.id = o.activo_id
              WHERE o.tipo = 'preventivo' AND o.estado = 'creada' AND NOT COALESCE(a.es_prueba, false)
                AND NOT EXISTS (SELECT 1 FROM taller_plan_semanal_ots p WHERE p.ot_id = o.id)),
        'preventivas_por_planificar_lista', COALESCE((SELECT jsonb_agg(x ORDER BY x.fecha NULLS LAST) FROM (
              SELECT o.id, o.folio, COALESCE(a.patente, a.codigo) AS patente, pm.nombre AS pauta, o.fecha_programada AS fecha
                FROM ordenes_trabajo o JOIN activos a ON a.id = o.activo_id
                LEFT JOIN planes_mantenimiento pm ON pm.id = o.plan_mantenimiento_id
               WHERE o.tipo = 'preventivo' AND o.estado = 'creada' AND NOT COALESCE(a.es_prueba, false)
                 AND NOT EXISTS (SELECT 1 FROM taller_plan_semanal_ots p WHERE p.ot_id = o.id)
               ORDER BY o.fecha_programada NULLS LAST LIMIT 30) x), '[]'::jsonb),
        'preventivas_vencidas_sin_ot', (SELECT count(*) FROM v_equipo_horas v
              WHERE v.estado_preventiva = 'vencida' AND v.ot_abierta IS NULL),$add$);
END $$;

COMMIT;
