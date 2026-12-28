-- ============================================================================
-- MIG793 · 28-12-2026 — Portal ESM: cumplimiento separado en Instalaciones y Camiones
-- ----------------------------------------------------------------------------
-- 1) Contrato marco: por faena hay instalaciones (mantención + calibración si son de
--    combustible, mantención si son de lubricante) y camiones (solo calibración).
--    Las claves de siempre no cambian: se agregan `instalaciones` y `camiones`, que
--    suman exactamente el total. Lomas Lubricantes (anexo VA_25_091) no tiene camiones.
-- 2) Lomas Lubricantes, por instrucción de Manuel (28-12-2026):
--    · 5.6 Test Point sale de la pauta: los racks no lo tienen (MAN-100023).
--    · 3.2 bomba de diafragma de Lomas 1 queda ejecutada, con el informe MAN-100022 (firmado).
--    · 3.8 y 3.9 estanques de Lomas 1: reprogramados por causa de la mina (regla de MIG789).
-- Revertir: volver a crear la función de MIG789; `activo = true` en los dos ítems; las tres
--   actividades estaban 'planificada' (3.2: 30-12; 3.8 y 3.9: 02-12), sin comentario ni informe.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.fn_portal_esm_cumplimiento(p_hoy date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH f AS (
    SELECT id, nombre, orden, fn_enex_trimestre_inicio(p_hoy, trimestre_ancla) AS ini,
           fn_enex_trimestre_label(p_hoy, trimestre_ancla) AS trimestre,
           contrato_inst_combustible * 2 AS u_comb, contrato_inst_lubricante AS u_lub, contrato_camiones AS u_cam,
           COALESCE(contrato_inst_combustible, contrato_inst_lubricante, contrato_camiones) IS NOT NULL AS definido
      FROM enex_faenas WHERE activo AND codigo <> 'NCEN_DES'
  ), r AS (
    SELECT f.id, CASE WHEN v.instalacion_tipo = 'camion' THEN 'cam' WHEN v.linea = 'lubricante' THEN 'lub' ELSE 'comb' END AS cat,
           COALESCE(v.justificada, false) AS just, v.cumplida AS firmado,
           (v.cumplida OR COALESCE(v.estado IN ('ejecutada', 'cumplida'), false)) AS hecho
      FROM f JOIN v_enex_panel_mensual v
        ON (v.faena_id = f.id OR (v.faena_codigo = 'NCEN_DES' AND f.nombre = 'Centinela'))
       AND COALESCE(v.fecha_programada, make_date(v.periodo_anio, v.periodo_mes, 1)) >= f.ini
       AND COALESCE(v.fecha_programada, make_date(v.periodo_anio, v.periodo_mes, 1)) < f.ini + INTERVAL '3 months'
     WHERE v.tipo_servicio <> 'obra_civil'
  ), c AS (
    SELECT f.id, k.cat, GREATEST(0, COALESCE(k.u, 0) - count(*) FILTER (WHERE r.just)) AS base,
           count(*) FILTER (WHERE r.hecho AND NOT r.just) AS hechos,
           count(*) FILTER (WHERE r.firmado AND NOT r.just) AS firmados
      FROM f CROSS JOIN LATERAL (VALUES ('comb', f.u_comb), ('lub', f.u_lub), ('cam', f.u_cam)) k(cat, u)
      LEFT JOIN r ON r.id = f.id AND r.cat = k.cat
     WHERE f.definido GROUP BY f.id, k.cat, k.u
  ), g AS (
    -- Un renglón por faena y grupo; el total de la faena es la suma de sus grupos.
    SELECT id, 'servicios' AS unidad, CASE WHEN cat = 'cam' THEN 'camiones' ELSE 'instalaciones' END AS grupo,
           sum(base)::int AS comprometidos, sum(LEAST(hechos, base))::int AS realizados,
           sum(LEAST(firmados, base))::int AS firmados
      FROM c GROUP BY 1, 2, 3
    UNION ALL
    SELECT f.id, 'actividades', 'instalaciones', (count(*) FILTER (WHERE NOT COALESCE(a.causa_mandante, false)))::int,
           count(*) FILTER (WHERE a.estado = 'ejecutada')::int, NULL::int
      FROM f JOIN v_enex_pauta_lugar_items i ON i.faena_id = f.id
      LEFT JOIN enex_trimestre_actividades a ON a.lugar_item_id = i.lugar_item_id AND a.trimestre_inicio = f.ini
     WHERE NOT f.definido GROUP BY f.id
  ), s AS (
    SELECT id, unidad, sum(comprometidos)::int AS comprometidos, sum(realizados)::int AS realizados,
           sum(firmados)::int AS firmados,
           jsonb_object_agg(grupo, jsonb_build_object(
             'comprometidos', comprometidos, 'realizados', realizados, 'firmados', firmados,
             'pct_realizado', round(100.0 * realizados / NULLIF(comprometidos, 0), 1),
             'pct_firmado', round(100.0 * firmados / NULLIF(comprometidos, 0), 1))) FILTER (WHERE comprometidos > 0) AS grupos
      FROM g GROUP BY id, unidad
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'faena', f.nombre, 'trimestre', f.trimestre, 'unidad', s.unidad, 'comprometidos', s.comprometidos,
      'realizados', s.realizados, 'firmados', s.firmados,
      'pct_realizado', round(100.0 * s.realizados / s.comprometidos, 1),
      'pct_firmado', round(100.0 * s.firmados / s.comprometidos, 1),
      'instalaciones', s.grupos->'instalaciones', 'camiones', s.grupos->'camiones') ORDER BY f.orden), '[]'::jsonb)
    FROM f JOIN s ON s.id = f.id WHERE s.comprometidos > 0
$function$;

DO $$
DECLARE
  v_tp   uuid[] := ARRAY['7eb78f68-3cdb-4094-8d42-b31fe81cebb3', 'e201ef98-9249-4aaf-820b-8c7b9a8355cc'];
  v_bom  uuid := '50b8d45d-645f-439e-8a23-a87f1221976d';
  v_tk   uuid[] := ARRAY['4b86e3d3-d884-4d7d-8512-375a5bb61eed', '2c74bb97-12d2-4cb7-9fe1-b1df246fec44'];
  v_ej   uuid := 'd5326a75-627d-42e1-8744-6179e94b39c3'; -- MAN-100022
  v_tri  date := DATE '2026-10-01';
  n int; x jsonb; e jsonb;
BEGIN
  -- Test Point: fuera de la pauta y del plan pendiente del mantenedor.
  UPDATE enex_pauta_lugar_items SET activo = false WHERE id = ANY(v_tp) AND activo;
  GET DIAGNOSTICS n = ROW_COUNT; IF n <> 2 THEN RAISE EXCEPTION 'Test Point: esperaba 2, fueron %', n; END IF;
  UPDATE enex_plan_tareas SET estado = 'no_realizada', comentario = 'No aplica: el rack no tiene Test Point'
   WHERE estado = 'pendiente' AND id IN (SELECT unnest(plan_tarea_ids) FROM enex_trimestre_actividades
                                          WHERE lugar_item_id = ANY(v_tp) AND trimestre_inicio = v_tri);

  UPDATE enex_trimestre_actividades
     SET estado = 'ejecutada', fecha_ejecucion = DATE '2026-12-03', ejecucion_id = v_ej, origen = 'manual', updated_at = now(),
         comentario = 'Bomba de diafragma en condiciones según informe MAN-100022.'
   WHERE lugar_item_id = v_bom AND trimestre_inicio = v_tri AND estado = 'planificada';
  GET DIAGNOSTICS n = ROW_COUNT; IF n <> 1 THEN RAISE EXCEPTION 'Bomba: esperaba 1, fueron %', n; END IF;
  UPDATE enex_plan_tareas SET estado = 'hecha', ejecucion_id = v_ej
   WHERE id IN (SELECT unnest(plan_tarea_ids) FROM enex_trimestre_actividades WHERE lugar_item_id = v_bom AND trimestre_inicio = v_tri);

  UPDATE enex_trimestre_actividades
     SET estado = 'reprogramada', causa_mandante = true, origen = 'manual', updated_at = now(),
         comentario = 'No se pudo realizar: pala de la mina trabajando en el sector (carguío de camiones), informado por el supervisor el 22-12-2026. Reprogramada, fecha por coordinar con Lomas Bayas.'
   WHERE lugar_item_id = ANY(v_tk) AND trimestre_inicio = v_tri AND estado = 'planificada';
  GET DIAGNOSTICS n = ROW_COUNT; IF n <> 2 THEN RAISE EXCEPTION 'Estanques: esperaba 2, fueron %', n; END IF;

  n := 0;
  x := fn_portal_esm_cumplimiento(DATE '2026-12-28');
  FOR e IN SELECT * FROM jsonb_array_elements(x) LOOP
    n := n + 1;
    RAISE NOTICE '%', e;
    IF COALESCE((e#>>'{instalaciones,comprometidos}')::int, 0) + COALESCE((e#>>'{camiones,comprometidos}')::int, 0) <> (e->>'comprometidos')::int
       OR COALESCE((e#>>'{instalaciones,realizados}')::int, 0) + COALESCE((e#>>'{camiones,realizados}')::int, 0) <> (e->>'realizados')::int THEN
      RAISE EXCEPTION 'los grupos no suman el total: %', e;
    END IF;
    IF e->>'faena' ILIKE '%Lubricantes%'
       AND ((e->>'comprometidos')::int <> 38 OR (e->>'realizados')::int <> 37 OR e->'camiones' <> 'null'::jsonb) THEN
      RAISE EXCEPTION 'Lomas Lubricantes: esperaba 37 de 38 y sin camiones: %', e;
    END IF;
  END LOOP;
  IF n <> 4 THEN RAISE EXCEPTION 'esperaba 4 faenas, fueron %', n; END IF;
END $$;
