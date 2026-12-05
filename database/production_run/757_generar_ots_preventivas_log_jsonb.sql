-- MIG757 (05-12-2026): fn_generar_ots_preventivas fallaba TODAS las noches desde MIG513:
-- escribía log_jobs_automaticos.detalles (jsonb) con ::text → la corrida entera se deshacía.
-- Solo se quita el ::text. OJO: aun así no crea OT porque rpc_crear_ot exige un usuario con
-- permiso y el cron corre sin usuario (10 planes vencidos fallan con «No autorizado»);
-- ahora queda registrado como 'warning' en log_jobs_automaticos en vez de perderse.
BEGIN;
CREATE OR REPLACE FUNCTION public.fn_generar_ots_preventivas()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_plan RECORD; v_result JSONB;
    v_count INT := 0; v_absorbidas INT := 0; v_errors INT := 0;
    v_start TIMESTAMPTZ := clock_timestamp();
BEGIN
    FOR v_plan IN
        SELECT pm.*, a.contrato_id, a.faena_id, a.kilometraje_actual,
               a.horas_uso_actual, a.ciclos_actual, a.estado AS activo_estado
          FROM planes_mantenimiento pm
          JOIN activos a ON a.id = pm.activo_id
         WHERE pm.activo_plan = TRUE
           AND a.estado = 'operativo'
           AND NOT EXISTS (
               SELECT 1 FROM ordenes_trabajo ot
                WHERE ot.plan_mantenimiento_id = pm.id
                  AND ot.estado NOT IN ('ejecutada_ok','ejecutada_con_observaciones',
                                        'no_ejecutada','cancelada','cerrada'))
    LOOP
        IF (
            (v_plan.tipo_plan = 'por_tiempo' AND v_plan.proxima_ejecucion_fecha IS NOT NULL
             AND v_plan.proxima_ejecucion_fecha <= CURRENT_DATE)
            OR (v_plan.tipo_plan IN ('por_kilometraje','mixto') AND v_plan.frecuencia_km IS NOT NULL
                AND (v_plan.kilometraje_actual - COALESCE(v_plan.ultima_ejecucion_km, 0)) >= v_plan.frecuencia_km)
            OR (v_plan.tipo_plan IN ('por_horas','mixto') AND v_plan.frecuencia_horas IS NOT NULL
                AND (v_plan.horas_uso_actual - COALESCE(v_plan.ultima_ejecucion_horas, 0)) >= v_plan.frecuencia_horas)
            OR (v_plan.tipo_plan = 'por_ciclos' AND v_plan.frecuencia_ciclos IS NOT NULL
                AND (v_plan.ciclos_actual - COALESCE(v_plan.ultima_ejecucion_ciclos, 0)) >= v_plan.frecuencia_ciclos)
        ) THEN
            -- [MIG513] ABSORCIÓN: si en el mismo equipo también venció un
            -- peldaño MAYOR de la escalera por horas, esta visita es UNA y la
            -- hace el mayor (la S1 trae la SL adentro). El menor no genera OT;
            -- su línea base avanza cuando el mayor se cierre.
            IF v_plan.tipo_plan IN ('por_horas','mixto') AND v_plan.frecuencia_horas IS NOT NULL
               AND EXISTS (
                   SELECT 1
                     FROM planes_mantenimiento pm2
                    WHERE pm2.activo_id = v_plan.activo_id
                      AND pm2.id <> v_plan.id
                      AND pm2.activo_plan
                      AND pm2.tipo_plan IN ('por_horas','mixto')
                      AND pm2.frecuencia_horas > v_plan.frecuencia_horas
                      AND (v_plan.horas_uso_actual - COALESCE(pm2.ultima_ejecucion_horas, 0))
                          >= pm2.frecuencia_horas)
            THEN
                v_absorbidas := v_absorbidas + 1;
                CONTINUE;
            END IF;

            BEGIN
                SELECT rpc_crear_ot(
                    p_tipo := 'preventivo',
                    p_contrato_id := v_plan.contrato_id,
                    p_faena_id := v_plan.faena_id,
                    p_activo_id := v_plan.activo_id,
                    p_prioridad := COALESCE(v_plan.prioridad, 'normal'),
                    p_fecha_programada := COALESCE(v_plan.proxima_ejecucion_fecha,
                                                   CURRENT_DATE + COALESCE(v_plan.anticipacion_dias, 7)),
                    p_plan_mantenimiento_id := v_plan.id
                ) INTO v_result;
                v_count := v_count + 1;
            EXCEPTION WHEN OTHERS THEN
                v_errors := v_errors + 1;
                RAISE WARNING 'Error generando OT PM para plan %: %', v_plan.id, SQLERRM;
            END;
        END IF;
    END LOOP;

    INSERT INTO log_jobs_automaticos (job_name, resultado, registros_procesados, detalles, duracion_ms)
    VALUES ('generar-ots-preventivas',
            CASE WHEN v_errors > 0 THEN 'warning' ELSE 'ok' END,
            v_count,
            jsonb_build_object('ots_creadas', v_count, 'absorbidas', v_absorbidas,
                               'errores', v_errors),
            round(EXTRACT(EPOCH FROM clock_timestamp() - v_start) * 1000));

    RETURN jsonb_build_object('ots_creadas', v_count, 'absorbidas', v_absorbidas, 'errores', v_errors);
END;
$function$
;
COMMIT;
