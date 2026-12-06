-- ============================================================================
-- MIG774 · Pantalla de taller, Fase 1: el tablero «AHORA»
-- ============================================================================
-- El televisor (/pantalla-taller/[token]) pasa de «qué se planificó» (Gantt de
-- 13 días) a «qué pasa ahora y qué frena a cada camión». Una tarjeta por camión
-- del taller de la operación del enlace, una franja de alertas fija y un pie con
-- el plan del día y una meta de equipo.
--
-- Decisiones del dueño (06-12-2026):
--  · De cada mecánico SOLO el nombre y en qué camión trabaja. Nada de horas,
--    eficiencia, ranking, bono ni costos. Metas solo de equipo.
--  · «Desde HH:MM» sale del reloj real (taller_ot_ejecuciones.started_at), no de
--    ordenes_trabajo.updated_at (que cambia con cualquier edición).
--  · Fecha de hoy en hora de Chile (fn_taller_hoy), nunca current_date.
--
-- COMPATIBLE HACIA ATRÁS: rpc_pantalla_taller (MIG773) NO cambia. La página que
-- está en producción la sigue usando tal cual. Esto agrega una RPC nueva,
-- rpc_pantalla_taller_ahora(p_token), que valida el token igual (hash SHA-256,
-- revocado, vencimiento, último acceso) y entrega una LISTA BLANCA armada aquí
-- campo por campo: patente, estado, trabajo, nombres, hora de inicio, qué falta.
-- Sin ids de técnicos ni de activos, sin horas acumuladas, sin costos, sin
-- fotos ni URL, sin folios.
--
-- ESTADO DEL CAMIÓN (el primero que se cumple):
--   en_trabajo       alguien tiene el reloj corriendo en una OT del camión
--   espera_repuesto  un repuesto espera al jefe o a bodega, o el reloj se pausó
--                    con motivo «espera repuesto»
--   espera_calidad   un punto de Calidad pedido y sin firmar
--   atrasado         queda trabajo sin hacer cuya última jornada del plan (o la
--                    fecha programada si no hay plan) ya pasó
--   sin_empezar      queda trabajo sin hacer y no hay nadie con el reloj
--   por_aprobar      el trabajo está hecho y espera que el jefe apruebe el
--                    cierre (OT ejecutada / por validar, o actividad con evidencia)
--   listo            nada pendiente y con liberación de Calidad vigente (INF-SAL)
--   espera_calidad   nada pendiente, se terminó algo en 14 días y falta el
--                    informe de salida
--   sin_empezar      en el taller sin ningún trabajo definido
-- Aparte, «atrasado_dias» marca el atraso aunque el estado sea otro (p. ej. un
-- camión esperando repuesto que además está atrasado).
--
-- Prueba: rollback_test_774_pantalla_taller_ahora.sql
-- ============================================================================

BEGIN;

-- ── 1. Validar el enlace (misma regla que rpc_pantalla_taller de MIG773) ────
-- Devuelve la fila del enlace vigente o NULL; anota el último acceso como
-- máximo una vez por minuto. Interna: anon no la puede llamar.
CREATE OR REPLACE FUNCTION public.fn_pantalla_taller_acceso(p_token TEXT)
RETURNS public.pantalla_taller_accesos
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v pantalla_taller_accesos%ROWTYPE;
BEGIN
    IF p_token IS NULL OR length(p_token) NOT BETWEEN 32 AND 128 THEN RETURN NULL; END IF;
    SELECT * INTO v FROM pantalla_taller_accesos
     WHERE token_hash = fn_pantalla_taller_hash(p_token)
       AND revocado_at IS NULL
       AND (vence_at IS NULL OR vence_at > NOW());
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF v.ultimo_acceso_at IS NULL OR v.ultimo_acceso_at < NOW() - INTERVAL '1 minute' THEN
        UPDATE pantalla_taller_accesos SET ultimo_acceso_at = NOW()
         WHERE id = v.id AND (ultimo_acceso_at IS NULL OR ultimo_acceso_at < NOW() - INTERVAL '1 minute');
    END IF;
    RETURN v;
END $$;
REVOKE ALL ON FUNCTION public.fn_pantalla_taller_acceso(TEXT) FROM PUBLIC, anon, authenticated;

-- ── 2. El tablero «ahora» de una operación (lista blanca) ───────────────────
CREATE OR REPLACE FUNCTION public.fn_pantalla_taller_ahora_json(p_operacion TEXT)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
WITH hoy AS (SELECT fn_taller_hoy() AS d),
lunes AS (SELECT date_trunc('week', (SELECT d FROM hoy))::date AS d),
-- Camiones en M/T/F según el estado diario, de esta operación, sin equipos de prueba.
en_taller AS (
    SELECT m.activo_id, m.estado_codigo
      FROM fn_flota_en_mantenimiento() m
      JOIN activos a ON a.id = m.activo_id
     WHERE a.operacion = p_operacion AND NOT COALESCE(a.es_prueba, FALSE)
),
-- Actividades del camión (lavado, RT, gases…) que ya tocan o esperan aprobación.
act AS (
    SELECT x.activo_id, x.estado, x.fecha_fin, t.nombre AS tipo_nombre
      FROM taller_actividades x
      JOIN taller_actividad_tipos t ON t.codigo = x.tipo
      JOIN activos a ON a.id = x.activo_id
     WHERE a.operacion = p_operacion AND NOT COALESCE(a.es_prueba, FALSE)
       AND (x.estado IN ('hecha','por_aprobar')
            OR (x.estado = 'programada' AND x.fecha_inicio <= (SELECT d FROM hoy)))
),
-- OT abiertas de los camiones (incluye las hechas que esperan aprobación).
ots0 AS (
    SELECT o.id, o.activo_id, o.tipo::text AS tipo, o.estado::text AS estado, o.fecha_programada,
           o.plan_mantenimiento_id,
           (o.estado::text IN ('ejecutada_ok','ejecutada_con_observaciones')
            OR COALESCE(o.cierre_validacion_estado = 'por_validar', FALSE)) AS hecha
      FROM ordenes_trabajo o
      JOIN activos a ON a.id = o.activo_id
     WHERE a.operacion = p_operacion AND NOT COALESCE(a.es_prueba, FALSE)
       AND o.archivado_at IS NULL
       AND o.estado::text NOT IN ('cerrada','cancelada')
),
filas AS (
    SELECT activo_id, estado_codigo FROM en_taller WHERE estado_codigo <> 'F'
    UNION
    -- Fuera de servicio solo si tiene trabajo: sin trabajo no va a salir.
    SELECT e.activo_id, e.estado_codigo FROM en_taller e
     WHERE e.estado_codigo = 'F'
       AND (EXISTS (SELECT 1 FROM ots0 o WHERE o.activo_id = e.activo_id)
            OR EXISTS (SELECT 1 FROM act x WHERE x.activo_id = e.activo_id))
    UNION
    -- Fuera del taller pero con una actividad que ya toca (p. ej. la RT de hoy).
    SELECT x.activo_id, NULL FROM act x
     WHERE x.activo_id NOT IN (SELECT activo_id FROM en_taller)
),
ots AS (SELECT o.* FROM ots0 o WHERE o.activo_id IN (SELECT activo_id FROM filas)),
-- Jornadas vigentes del plan por OT: última fecha, si toca hoy y su título.
jor AS (
    SELECT x.id AS plan_ot_id, x.ot_id, d.fecha, x.titulo, x.tecnico_id, x.responsable_id, x.estado_plan
      FROM taller_plan_semanal_ots x
      JOIN taller_plan_semanal_dias d ON d.id = x.plan_dia_id
     WHERE x.ot_id IN (SELECT id FROM ots)
       AND x.estado_plan NOT IN ('cancelada','reprogramada','no_ejecutada')
),
ot_plan AS (
    SELECT j.ot_id, max(j.fecha) AS plan_fin,
           bool_or(j.fecha = (SELECT d FROM hoy)) AS plan_hoy,
           (array_agg(NULLIF(btrim(j.titulo), '') ORDER BY (j.fecha = (SELECT d FROM hoy)) DESC, j.fecha DESC)
               FILTER (WHERE NULLIF(btrim(j.titulo), '') IS NOT NULL))[1] AS titulo
      FROM jor j GROUP BY j.ot_id
),
-- Relojes corriendo AHORA (el nombre de quien lo tiene y cuándo partió).
relojes AS (
    SELECT o.activo_id, e.ot_id, e.started_at,
           COALESCE(tt.nombre, tu.nombre, up.nombre_completo)::text AS nombre
      FROM taller_ot_ejecuciones e
      JOIN ots o ON o.id = e.ot_id
      LEFT JOIN taller_tecnicos tt ON tt.id = e.tecnico_id
      LEFT JOIN LATERAL (SELECT t2.nombre FROM taller_tecnicos t2
                          WHERE e.tecnico_id IS NULL AND t2.usuario_perfil_id = e.ejecutor_id
                          ORDER BY t2.activo DESC LIMIT 1) tu ON TRUE
      LEFT JOIN usuarios_perfil up ON up.id = e.ejecutor_id
     WHERE e.estado = 'en_ejecucion' AND e.finished_at IS NULL
),
-- Reloj pausado cuyo último evento dice «espera repuesto».
pausa_rep AS (
    SELECT DISTINCT o.activo_id
      FROM taller_ot_ejecuciones e
      JOIN ots o ON o.id = e.ot_id
      JOIN LATERAL (SELECT ev.motivo_tipo FROM taller_ot_ejecucion_eventos ev
                     WHERE ev.ejecucion_id = e.id ORDER BY ev.created_at DESC LIMIT 1) ult ON TRUE
     WHERE e.estado = 'pausada' AND e.finished_at IS NULL AND ult.motivo_tipo = 'espera_repuesto'
),
-- Mecánicos asignados HOY en el plan (titular de la jornada y cuadrilla).
asignados AS (
    SELECT o.activo_id, t.nombre::text AS nombre
      FROM jor j JOIN ots o ON o.id = j.ot_id
      JOIN taller_tecnicos t ON t.id = j.tecnico_id
     WHERE j.fecha = (SELECT d FROM hoy)
    UNION
    SELECT o.activo_id, COALESCE(t.nombre, up.nombre_completo)::text
      FROM jor j JOIN ots o ON o.id = j.ot_id
      JOIN usuarios_perfil up ON up.id = j.responsable_id
      LEFT JOIN LATERAL (SELECT t2.nombre FROM taller_tecnicos t2 WHERE t2.usuario_perfil_id = up.id
                          ORDER BY t2.activo DESC LIMIT 1) t ON TRUE
     WHERE j.fecha = (SELECT d FROM hoy) AND j.tecnico_id IS NULL
    UNION
    SELECT o.activo_id, t.nombre::text
      FROM jor j JOIN ots o ON o.id = j.ot_id
      JOIN taller_ot_cuadrilla c ON c.plan_ot_id = j.plan_ot_id
      JOIN taller_tecnicos t ON t.id = c.tecnico_id
     WHERE j.fecha = (SELECT d FROM hoy)
),
rep AS (
    SELECT o.activo_id,
           count(*) FILTER (WHERE r.estado_simple = 'esperando_jefe') AS jefe,
           count(*) FILTER (WHERE r.estado_simple = 'bodega_consiguiendo') AS bodega,
           count(*) FILTER (WHERE r.estado_simple = 'listo_retirar') AS listo
      FROM v_ot_recursos_estado r JOIN ots o ON o.id = r.ot_id
      JOIN ot_recursos_solicitados s ON s.id = r.recurso_id AND s.archivado_at IS NULL
     GROUP BY o.activo_id
),
pr AS (
    SELECT o.activo_id,
           count(*) FILTER (WHERE p.estado = 'solicitado') AS solicitado,
           count(*) FILTER (WHERE p.estado = 'pendiente') AS pendiente,
           count(*) FILTER (WHERE p.estado = 'rechazado') AS rechazado
      FROM calidad_puntos_retencion p JOIN ots o ON o.id = p.ot_id
     WHERE p.estado IN ('pendiente','solicitado','rechazado')
     GROUP BY o.activo_id
),
papel AS (
    SELECT c.activo_id,
           array_agg(COALESCE(NULLIF(c.etiqueta, ''), initcap(replace(c.tipo::text, '_', ' '))) ORDER BY c.dias_restantes NULLS LAST) AS vencidos
      FROM v_control_documental c
     WHERE c.activo_id IN (SELECT activo_id FROM filas) AND c.bloqueante AND c.estado::text = 'vencido'
     GROUP BY c.activo_id
),
-- La OT que se nombra en la tarjeta: la del reloj, la de hoy, la en curso, la más antigua.
principal AS (
    SELECT DISTINCT ON (o.activo_id) o.activo_id,
           left(CASE o.tipo WHEN 'preventivo' THEN 'Preventiva' WHEN 'correctivo' THEN 'Correctivo'
                            WHEN 'inspeccion' THEN 'Inspección' ELSE initcap(o.tipo) END
                || COALESCE(' · ' || p.titulo, ' · ' || NULLIF(btrim(pm.nombre), ''), ''), 44) AS trabajo
      FROM ots o
      LEFT JOIN ot_plan p ON p.ot_id = o.id
      LEFT JOIN planes_mantenimiento pm ON pm.id = o.plan_mantenimiento_id
     ORDER BY o.activo_id,
              EXISTS (SELECT 1 FROM relojes r WHERE r.ot_id = o.id) DESC,
              COALESCE(p.plan_hoy, FALSE) DESC,
              (o.estado IN ('en_ejecucion','pausada')) DESC,
              o.hecha ASC,
              o.fecha_programada NULLS LAST
),
base AS (
    SELECT f.activo_id, a.patente::text AS patente,
           (SELECT count(*) FROM relojes r WHERE r.activo_id = f.activo_id) AS n_reloj,
           (SELECT min(r.started_at) FROM relojes r WHERE r.activo_id = f.activo_id) AS desde_at,
           COALESCE(rp.jefe, 0) AS rep_jefe, COALESCE(rp.bodega, 0) AS rep_bodega, COALESCE(rp.listo, 0) AS rep_listo,
           EXISTS (SELECT 1 FROM pausa_rep x WHERE x.activo_id = f.activo_id) AS pausa_rep,
           COALESCE(q.solicitado, 0) AS pr_sol, COALESCE(q.pendiente, 0) AS pr_pend, COALESCE(q.rechazado, 0) AS pr_rech,
           (SELECT count(*) FROM ots o WHERE o.activo_id = f.activo_id AND NOT o.hecha) AS n_pend,
           (SELECT count(*) FROM ots o WHERE o.activo_id = f.activo_id AND o.hecha) AS n_hechas,
           (SELECT count(*) FROM act x WHERE x.activo_id = f.activo_id AND x.estado = 'programada') AS n_act_pend,
           (SELECT count(*) FROM act x WHERE x.activo_id = f.activo_id AND x.estado IN ('hecha','por_aprobar')) AS n_act_hechas,
           -- La fecha más vieja que ya pasó entre lo que queda por hacer.
           LEAST(
               (SELECT min(COALESCE(p.plan_fin, o.fecha_programada)) FROM ots o LEFT JOIN ot_plan p ON p.ot_id = o.id
                 WHERE o.activo_id = f.activo_id AND NOT o.hecha
                   AND COALESCE(p.plan_fin, o.fecha_programada) < (SELECT d FROM hoy)),
               (SELECT min(x.fecha_fin) FROM act x WHERE x.activo_id = f.activo_id AND x.estado = 'programada'
                   AND x.fecha_fin < (SELECT d FROM hoy))) AS atraso_desde,
           pa.vencidos,
           COALESCE(pri.trabajo, (SELECT x.tipo_nombre FROM act x WHERE x.activo_id = f.activo_id
                                   ORDER BY x.fecha_fin LIMIT 1)) AS trabajo,
           -- ¿Se terminó algo en las últimas 2 semanas? (para pedir el informe de salida)
           EXISTS (SELECT 1 FROM ordenes_trabajo o WHERE o.activo_id = f.activo_id AND o.estado::text = 'cerrada'
                     AND o.archivado_at IS NULL
                     AND COALESCE(o.cerrada_at, o.fecha_termino) >= NOW() - INTERVAL '14 days') AS cerro_reciente
      FROM filas f
      JOIN activos a ON a.id = f.activo_id
      LEFT JOIN rep rp ON rp.activo_id = f.activo_id
      LEFT JOIN pr q ON q.activo_id = f.activo_id
      LEFT JOIN papel pa ON pa.activo_id = f.activo_id
      LEFT JOIN principal pri ON pri.activo_id = f.activo_id
),
con_lib AS (
    SELECT b.*,
           CASE WHEN b.n_pend + b.n_hechas + b.n_act_pend + b.n_act_hechas = 0
                THEN COALESCE((fn_calidad_liberacion_vigente(b.activo_id)->>'ok')::boolean, FALSE) END AS liberado
      FROM base b
),
est AS (
    SELECT c.*,
           CASE
               WHEN c.n_reloj > 0 THEN 'en_trabajo'
               WHEN c.rep_jefe + c.rep_bodega > 0 OR c.pausa_rep THEN 'espera_repuesto'
               WHEN c.pr_sol > 0 THEN 'espera_calidad'
               WHEN c.n_pend + c.n_act_pend > 0 AND c.atraso_desde IS NOT NULL THEN 'atrasado'
               WHEN c.n_pend + c.n_act_pend > 0 THEN 'sin_empezar'
               WHEN c.n_hechas + c.n_act_hechas > 0 THEN 'por_aprobar'
               WHEN c.liberado THEN 'listo'
               WHEN c.cerro_reciente THEN 'espera_calidad'
               ELSE 'sin_empezar'
           END AS estado,
           (c.n_pend + c.n_hechas + c.n_act_pend + c.n_act_hechas = 0 AND NOT COALESCE(c.liberado, FALSE)
            AND c.cerro_reciente) AS falta_infsal,
           (c.n_pend + c.n_hechas + c.n_act_pend + c.n_act_hechas = 0 AND NOT COALESCE(c.liberado, FALSE)
            AND NOT c.cerro_reciente) AS sin_trabajo
      FROM con_lib c
),
tarjetas AS (
    SELECT e.*,
           CASE e.estado WHEN 'atrasado' THEN 0 WHEN 'espera_repuesto' THEN 1 WHEN 'espera_calidad' THEN 2
                         WHEN 'por_aprobar' THEN 3 WHEN 'en_trabajo' THEN 4 WHEN 'sin_empezar' THEN 5 ELSE 6 END AS orden,
           -- Qué falta, en palabras de taller (lo más bloqueante primero).
           array_remove(ARRAY[
               CASE WHEN e.rep_jefe > 0 THEN e.rep_jefe || CASE WHEN e.rep_jefe = 1 THEN ' repuesto espera' ELSE ' repuestos esperan' END || ' visto bueno del jefe' END,
               CASE WHEN e.rep_bodega > 0 THEN e.rep_bodega || CASE WHEN e.rep_bodega = 1 THEN ' repuesto' ELSE ' repuestos' END || ': bodega consiguiendo' END,
               CASE WHEN e.pausa_rep AND e.rep_jefe + e.rep_bodega = 0 THEN 'Pausado esperando repuesto' END,
               CASE WHEN e.rep_listo > 0 THEN e.rep_listo || CASE WHEN e.rep_listo = 1 THEN ' repuesto listo' ELSE ' repuestos listos' END || ' para retirar' END,
               CASE WHEN e.pr_rech > 0 THEN 'Calidad rechazó: rehacer' END,
               CASE WHEN e.pr_sol > 0 THEN 'Calidad: falta la firma' END,
               CASE WHEN e.pr_pend > 0 THEN 'Calidad: pedir revisión' END,
               CASE WHEN e.vencidos IS NOT NULL THEN e.vencidos[1] || ' vencida' || CASE WHEN cardinality(e.vencidos) > 1 THEN ' +' || (cardinality(e.vencidos) - 1) ELSE '' END END,
               CASE WHEN e.estado = 'por_aprobar' THEN 'Jefe debe aprobar el cierre' END,
               CASE WHEN e.falta_infsal THEN 'Falta informe de salida' END,
               CASE WHEN e.sin_trabajo THEN 'Sin trabajo planificado' END
           ], NULL) AS falta
      FROM est e
),
-- ── Alertas fijas (máximo 4) ──
a_rep AS (
    SELECT count(*) AS n
      FROM ot_recursos_solicitados r
      JOIN ordenes_trabajo o ON o.id = r.ot_id
      JOIN activos a ON a.id = o.activo_id
     WHERE r.estado = 'solicitado' AND r.archivado_at IS NULL AND r.created_at < NOW() - INTERVAL '2 hours'
       AND a.operacion = p_operacion AND NOT COALESCE(a.es_prueba, FALSE)
       AND o.archivado_at IS NULL AND o.estado::text NOT IN ('cerrada','cancelada')
),
a_prev AS (
    SELECT count(*) AS n
      FROM v_equipo_horas v JOIN activos a ON a.id = v.activo_id
     WHERE v.estado_preventiva = 'vencida' AND v.ot_abierta IS NULL
       AND a.operacion = p_operacion AND NOT COALESCE(a.es_prueba, FALSE)
),
a_rt AS (
    SELECT array_agg(c.patente::text ORDER BY c.dias_restantes) AS patentes
      FROM v_control_documental c
      JOIN activos a ON a.id = c.activo_id
      JOIN v_activos_estado_planificador e ON e.activo_id = c.activo_id
     WHERE c.tipo::text = 'revision_tecnica' AND c.estado::text IN ('vencido','por_vencer')
       AND c.dias_restantes <= 14
       AND a.operacion = p_operacion AND NOT COALESCE(a.es_prueba, FALSE)
       AND e.estado_codigo NOT IN ('S','V','F')
       AND c.activo_id NOT IN (SELECT activo_id FROM filas)
       AND NOT EXISTS (SELECT 1 FROM taller_actividades x WHERE x.activo_id = c.activo_id
                        AND x.tipo = 'revision_tecnica' AND x.estado IN ('programada','hecha','por_aprobar'))
),
alertas AS (
    SELECT 1 AS o, 'repuestos_jefe' AS tipo,
           CASE WHEN n = 1 THEN '1 repuesto espera al jefe hace más de 2 h'
                ELSE n || ' repuestos esperan al jefe hace más de 2 h' END AS texto
      FROM a_rep WHERE n > 0
    UNION ALL
    SELECT 2, 'sin_informe_salida',
           CASE WHEN count(*) = 1 THEN 'Terminado sin informe de salida: ' || min(patente)
                ELSE count(*) || ' camiones terminados sin informe de salida' END
      FROM tarjetas WHERE falta_infsal HAVING count(*) > 0
    UNION ALL
    SELECT 3, 'preventivas_vencidas',
           CASE WHEN n = 1 THEN '1 preventiva vencida sin orden de trabajo'
                ELSE n || ' preventivas vencidas sin orden de trabajo' END
      FROM a_prev WHERE n > 0
    UNION ALL
    SELECT 4, 'rt_sin_agendar',
           'RT sin agendar: ' || array_to_string(patentes[1:3], ' · ')
           || CASE WHEN cardinality(patentes) > 3 THEN ' +' || (cardinality(patentes) - 3) ELSE '' END
      FROM a_rt WHERE patentes IS NOT NULL
),
-- ── Pie: plan de hoy y meta de equipo ──
plan_hoy AS (
    SELECT count(DISTINCT x.id) AS trabajos,
           count(DISTINCT x.id) FILTER (WHERE x.estado_plan = 'finalizada'
                 OR o.estado::text IN ('ejecutada_ok','ejecutada_con_observaciones','cerrada')) AS terminados
      FROM taller_plan_semanal_ots x
      JOIN taller_plan_semanal_dias d ON d.id = x.plan_dia_id
      LEFT JOIN ordenes_trabajo o ON o.id = x.ot_id
      LEFT JOIN activos a ON a.id = o.activo_id
     WHERE d.fecha = (SELECT d FROM hoy)
       AND x.estado_plan NOT IN ('cancelada','reprogramada','no_ejecutada')
       AND COALESCE(a.operacion, x.operacion) = p_operacion
       AND NOT COALESCE(a.es_prueba, FALSE)
       AND (o.id IS NULL OR (o.archivado_at IS NULL AND o.estado::text <> 'cancelada'))
),
-- Trabajos terminados esta semana (lunes a hoy, hora de Chile) y cuántos a tiempo:
-- a tiempo = terminó a más tardar el último día de su plan (o su fecha programada).
semana AS (
    SELECT count(*) AS terminados,
           count(*) FILTER (WHERE t.fin_dia <= COALESCE(t.plan_fin, t.fecha_programada, t.fin_dia)) AS a_tiempo
      FROM (
        SELECT (COALESCE(o.fecha_termino, o.cerrada_at) AT TIME ZONE 'America/Santiago')::date AS fin_dia,
               o.fecha_programada,
               (SELECT max(d.fecha) FROM taller_plan_semanal_ots x JOIN taller_plan_semanal_dias d ON d.id = x.plan_dia_id
                 WHERE x.ot_id = o.id AND x.estado_plan NOT IN ('cancelada','reprogramada','no_ejecutada')) AS plan_fin
          FROM ordenes_trabajo o JOIN activos a ON a.id = o.activo_id
         WHERE a.operacion = p_operacion AND NOT COALESCE(a.es_prueba, FALSE)
           AND o.archivado_at IS NULL
           AND o.estado::text IN ('ejecutada_ok','ejecutada_con_observaciones','cerrada')
           AND COALESCE(o.fecha_termino, o.cerrada_at) IS NOT NULL
      ) t
     WHERE t.fin_dia BETWEEN (SELECT d FROM lunes) AND (SELECT d FROM hoy)
)
SELECT jsonb_build_object(
    'hoy', (SELECT d FROM hoy),
    'camiones', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                   'patente', t.patente,
                   'estado', t.estado,
                   'trabajo', t.trabajo,
                   'mas_trabajos', GREATEST(t.n_pend + t.n_hechas + t.n_act_pend + t.n_act_hechas - 1, 0),
                   -- Solo nombres: primero quienes tienen el reloj corriendo, después los asignados hoy.
                   'quien', COALESCE((
                       SELECT jsonb_agg(jsonb_build_object('nombre', q.nombre, 'trabajando', q.trabajando)
                                        ORDER BY q.trabajando DESC, q.nombre)
                         FROM (SELECT nombre, bool_or(trabajando) AS trabajando
                                 FROM (SELECT r.nombre, TRUE AS trabajando FROM relojes r WHERE r.activo_id = t.activo_id
                                       UNION ALL
                                       SELECT s.nombre, FALSE FROM asignados s WHERE s.activo_id = t.activo_id) u
                                WHERE nombre IS NOT NULL
                                GROUP BY nombre
                                ORDER BY bool_or(trabajando) DESC, nombre
                                LIMIT 4) q), '[]'::jsonb),
                   'desde', CASE WHEN t.desde_at IS NULL THEN NULL
                                 WHEN (t.desde_at AT TIME ZONE 'America/Santiago')::date = (SELECT d FROM hoy)
                                     THEN to_char(t.desde_at AT TIME ZONE 'America/Santiago', 'HH24:MI')
                                 ELSE to_char(t.desde_at AT TIME ZONE 'America/Santiago', 'DD-MM HH24:MI') END,
                   'falta', to_jsonb(t.falta[1:4]),
                   'atrasado_dias', CASE WHEN t.atraso_desde IS NOT NULL THEN (SELECT d FROM hoy) - t.atraso_desde END)
                 ORDER BY t.orden, t.atraso_desde NULLS LAST, t.patente)
          FROM tarjetas t), '[]'::jsonb),
    'alertas', COALESCE((SELECT jsonb_agg(jsonb_build_object('tipo', tipo, 'texto', texto) ORDER BY o) FROM alertas), '[]'::jsonb),
    'plan_hoy', (SELECT jsonb_build_object('trabajos', trabajos, 'terminados', terminados) FROM plan_hoy),
    'semana', (SELECT jsonb_build_object('terminados', terminados, 'a_tiempo', a_tiempo) FROM semana)
)
$$;
REVOKE ALL ON FUNCTION public.fn_pantalla_taller_ahora_json(TEXT) FROM PUBLIC, anon, authenticated;

-- ── 3. La RPC del televisor, vista «ahora» ──────────────────────────────────
CREATE OR REPLACE FUNCTION public.rpc_pantalla_taller_ahora(p_token TEXT)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v pantalla_taller_accesos%ROWTYPE;
BEGIN
    v := fn_pantalla_taller_acceso(p_token);
    IF v.id IS NULL THEN RETURN jsonb_build_object('valido', FALSE); END IF;
    RETURN fn_pantalla_taller_ahora_json(v.operacion)
           || jsonb_build_object('valido', TRUE, 'nombre', v.nombre);
END $$;
REVOKE ALL ON FUNCTION public.rpc_pantalla_taller_ahora(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_pantalla_taller_ahora(TEXT) TO anon, authenticated;

COMMENT ON FUNCTION public.rpc_pantalla_taller_ahora(TEXT) IS
    'MIG774: tablero «ahora» del televisor del taller. Lista blanca: patente, estado, trabajo, nombres, hora de inicio del reloj, qué falta. Sin ids, horas por persona, costos, fotos ni URL.';

COMMIT;
