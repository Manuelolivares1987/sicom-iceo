-- ============================================================================
-- PROPUESTA (NO APLICADA) — Portal ESM: avance del contrato, visitas y carta Gantt
-- ----------------------------------------------------------------------------
-- Manuel, 31-12-2026: que ESM vea la Gantt de planificación y «que indique la cantidad
-- de visitas y listo» (reemplaza el cuadro de subidas planificadas contra ejecutadas), y
-- «se debe indicar la cantidad de camiones calibrados vs lo que se indica por contrato».
-- El contrato (ENEX–Pillado 18-12-2024, cláusula Primero) ya está en enex_faenas.contrato_camiones.
--
-- «el % de camiones y el % del resto de puntos y entre los dos un porcentaje total» y «ver
-- todo lo referente al contrato»: el avance es el de fn_portal_esm_cumplimiento, sin
-- otro cálculo, con el trimestre vigente y el anterior.
--
-- «Calculemos como lo pide el contrato, lo mismo para lubricantes» · «en Centinela Truck Shop afuera».
--
-- Agrega dos funciones de lectura y reemplaza fn_portal_esm_cumplimiento. No cambia tablas ni datos.
-- Al aplicarla, el Resumen ya publicado cambia de inmediato a estos porcentajes.
-- Entrega: avance y patentes calibradas por faena y trimestre, puntos del contrato, visitas y,
-- para la Gantt, instalación, tipo, fechas y estado.
-- NO entrega: montos, observaciones, motivos, personas, números de servicio,
-- origen, cupos «camión por asignar» ni registros de terreno a medio llenar.
--
-- Decidido (Manuel, 31-12-2026): la Gantt «va con todo», con lo planificado sin registro en gris.
-- Revertir: volver a crear fn_portal_esm_cumplimiento de MIG793 y luego
--   DROP FUNCTION rpc_portal_esm_programa(TEXT); DROP FUNCTION fn_portal_esm_tareas_lubricantes(UUID, DATE);
-- ============================================================================

-- Lubricantes: tareas trimestrales del «Plan de mantenimiento de instalaciones lubricantes»
-- (anexo ENEX–Pillado 30-10-2025, última página), una por cada lugar donde aplica.
-- Lo que ese plan deja «a requerimiento» o anual no entra. 4.2 y 4.3 (voltaje y amperaje) están en
-- el plan pero apagadas en la pauta de SICOM: se exigen en los mismos tableros que 4.4.
CREATE OR REPLACE FUNCTION fn_portal_esm_tareas_lubricantes(p_faena UUID, p_inicio DATE)
RETURNS TABLE (lugar TEXT, orden INTEGER, codigo TEXT, hecha BOOLEAN, justificada BOOLEAN)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH l AS (
    SELECT i.lugar_item_id, i.codigo::text AS codigo, concat_ws(' · ', i.area, i.lugar) AS lugar, i.lugar_orden::int AS orden
      FROM v_enex_pauta_lugar_items i WHERE i.faena_id = p_faena
  )
  SELECT l.lugar, l.orden, l.codigo, COALESCE(a.estado = 'ejecutada', false), COALESCE(a.causa_mandante, false)
    FROM l LEFT JOIN enex_trimestre_actividades a ON a.lugar_item_id = l.lugar_item_id AND a.trimestre_inicio = p_inicio
   WHERE l.codigo = ANY (ARRAY['1.1','1.2','1.3','1.4', '2.4','2.5','2.6','2.7', '3.2','3.3','3.6','3.7','3.8','3.9',
                               '4.2','4.3','4.4','4.5','4.6','4.7', '5.1','5.3','5.4'])
  UNION ALL
  SELECT l.lugar, l.orden, c.codigo, false, false
    FROM l CROSS JOIN (VALUES ('4.2'), ('4.3')) c(codigo)
   WHERE l.codigo = '4.4' AND NOT EXISTS (SELECT 1 FROM l x WHERE x.lugar = l.lugar AND x.codigo = c.codigo)
$$;
REVOKE ALL ON FUNCTION fn_portal_esm_tareas_lubricantes(UUID, DATE) FROM PUBLIC, anon, authenticated;

-- Igual a la de MIG793, salvo: los Truck Shop de Centinela no cuentan (Manuel, 31-12-2026) y
-- Lubricantes usa las tareas del contrato. Es la fórmula del KPI de Mantenimiento V8 del
-- contrato: tareas ejecutadas / tareas exigidas x 100, por faena y trimestre.
CREATE OR REPLACE FUNCTION public.fn_portal_esm_cumplimiento(p_hoy date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH f AS (
    SELECT id, nombre, orden, fn_enex_trimestre_inicio(p_hoy, trimestre_ancla) AS ini,
           fn_enex_trimestre_label(p_hoy, trimestre_ancla) AS trimestre,
           contrato_inst_combustible * 2 AS u_comb, contrato_camiones AS u_cam,
           COALESCE(contrato_inst_combustible, contrato_camiones) IS NOT NULL AS definido
      FROM enex_faenas WHERE activo AND codigo <> 'NCEN_DES'
  ), r AS (
    SELECT f.id, CASE WHEN v.instalacion_tipo = 'camion' THEN 'cam' ELSE 'comb' END AS cat,
           COALESCE(v.justificada, false) AS just, v.cumplida AS firmado,
           (v.cumplida OR COALESCE(v.estado IN ('ejecutada', 'cumplida'), false)) AS hecho
      FROM f JOIN v_enex_panel_mensual v
        ON (v.faena_id = f.id OR (v.faena_codigo = 'NCEN_DES' AND f.nombre = 'Centinela'))
       AND COALESCE(v.fecha_programada, make_date(v.periodo_anio, v.periodo_mes, 1)) >= f.ini
       AND COALESCE(v.fecha_programada, make_date(v.periodo_anio, v.periodo_mes, 1)) < f.ini + INTERVAL '3 months'
     WHERE v.tipo_servicio <> 'obra_civil' AND v.linea IS DISTINCT FROM 'lubricante'
  ), c AS (
    SELECT f.id, k.cat, GREATEST(0, COALESCE(k.u, 0) - count(*) FILTER (WHERE r.just)) AS base,
           count(*) FILTER (WHERE r.hecho AND NOT r.just) AS hechos,
           count(*) FILTER (WHERE r.firmado AND NOT r.just) AS firmados
      FROM f CROSS JOIN LATERAL (VALUES ('comb', f.u_comb), ('cam', f.u_cam)) k(cat, u)
      LEFT JOIN r ON r.id = f.id AND r.cat = k.cat
     WHERE f.definido GROUP BY f.id, k.cat, k.u
  ), g AS (
    -- Un renglón por faena y grupo; el total de la faena es la suma de sus grupos.
    SELECT id, 'servicios' AS unidad, CASE WHEN cat = 'cam' THEN 'camiones' ELSE 'instalaciones' END AS grupo,
           sum(base)::int AS comprometidos, sum(LEAST(hechos, base))::int AS realizados,
           sum(LEAST(firmados, base))::int AS firmados
      FROM c GROUP BY 1, 2, 3
    UNION ALL
    SELECT f.id, 'actividades', 'instalaciones', (count(*) FILTER (WHERE NOT t.justificada))::int,
           (count(*) FILTER (WHERE t.hecha))::int, NULL::int
      FROM f CROSS JOIN LATERAL fn_portal_esm_tareas_lubricantes(f.id, f.ini) t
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

CREATE OR REPLACE FUNCTION rpc_portal_esm_programa(p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_c     portal_flota_cuentas;
  v_hoy   DATE := (NOW() AT TIME ZONE 'America/Santiago')::date;
  -- Desde este trimestre el programa y los informes se llevan completos en SICOM.
  v_desde CONSTANT DATE := DATE '2026-10-01';
BEGIN
  v_c := fn_portal_esm_cuenta(p_token);
  IF v_c.debe_cambiar_password THEN
    RETURN jsonb_build_object('hoy', v_hoy, 'desde', v_desde, 'visitas', '[]'::jsonb, 'avance', '[]'::jsonb, 'puntos', '[]'::jsonb, 'lugares', '[]'::jsonb, 'servicios', '[]'::jsonb);
  END IF;

  RETURN (
    WITH base AS (
      SELECT v.programacion_id, v.fecha_programada, v.fecha_ejecucion, v.instalacion, v.tipo_servicio, v.cumplida,
             v.patente, v.justificada, v.por_reprogramar_motivo, v.cambio_destino,
             v.linea = 'lubricante' AND v.faena_codigo IN ('CENTINELA', 'NCEN_DES') AS truck_shop_centinela,
             CASE WHEN v.faena_codigo = 'NCEN_DES' THEN 'Centinela' ELSE v.faena END AS faena,
             COALESCE(v.origen, 'plan') IN ('terreno', 'cambio_esm') AS fuera_de_plan,
             -- Lo mismo que muestra la pestaña Informes: terminado y con firma o informe.
             COALESCE(v.estado IN ('ejecutada', 'cumplida') AND v.fecha_ejecucion IS NOT NULL
                      AND (v.cumplida OR v.informe_pdf_url IS NOT NULL), false) AS hecho
        FROM v_enex_panel_mensual v
       WHERE NOT COALESCE(v.es_comodin, false)
    ), visitas AS (
      -- Una visita = un día en una faena, aunque ese día se hagan varios servicios.
      SELECT faena, count(DISTINCT fecha_ejecucion)::int AS n
        FROM base WHERE hecho AND fecha_ejecucion >= v_desde GROUP BY faena
    ), avance AS (
      -- Trimestre vigente y anterior de cada faena, solo los que parten después de v_desde.
      SELECT DISTINCT ON (f.id, t.inicio) f.id, f.orden, f.vigencia_hasta, t.inicio, a.x,
             -- Cada camión cuenta una vez por trimestre, aunque se calibre más veces.
             COALESCE((SELECT jsonb_agg(DISTINCT b.patente) FROM base b
                        WHERE b.faena = f.nombre AND b.hecho AND b.tipo_servicio = 'calibracion' AND b.patente IS NOT NULL
                          AND b.fecha_ejecucion >= t.inicio AND b.fecha_ejecucion < t.inicio + INTERVAL '3 months'), '[]'::jsonb) AS patentes
        FROM generate_series(GREATEST(v_desde + INTERVAL '2 months', date_trunc('month', v_hoy) - INTERVAL '3 months'),
                             v_hoy::timestamp, INTERVAL '1 month') AS m(mes)
       CROSS JOIN LATERAL jsonb_array_elements(fn_portal_esm_cumplimiento(m.mes::date)) AS a(x)
        JOIN enex_faenas f ON f.nombre = a.x->>'faena'
       CROSS JOIN LATERAL (SELECT fn_enex_trimestre_inicio(m.mes::date, f.trimestre_ancla) AS inicio) t
    ), puntos AS (
      -- Instalaciones de combustible que nombra el contrato: llevan mantención y calibración.
      SELECT f.nombre AS faena, i.nombre AS instalacion, i.orden
        FROM enex_instalaciones i JOIN enex_faenas f ON f.id = i.faena_id
       WHERE i.activo AND i.tipo <> 'camion' AND i.linea IS DISTINCT FROM 'lubricante' AND NOT COALESCE(i.es_comodin, false) AND f.contrato_inst_combustible IS NOT NULL
    ), lugares AS (
      -- Lubricantes: tareas del contrato por lugar. Lo que la faena no permitió no se exige.
      SELECT f.nombre AS faena, a.inicio, t.lugar, min(t.orden) AS orden,
             (count(*) FILTER (WHERE NOT t.justificada))::int AS total, (count(*) FILTER (WHERE t.hecha))::int AS hechas,
             (count(*) FILTER (WHERE t.justificada))::int AS reprogramadas
        FROM avance a JOIN enex_faenas f ON f.id = a.id AND f.contrato_inst_combustible IS NULL
       CROSS JOIN LATERAL fn_portal_esm_tareas_lubricantes(f.id, a.inicio) t
       GROUP BY f.nombre, a.inicio, t.lugar
    ), gantt AS (
      SELECT * FROM base
       WHERE fecha_programada IS NOT NULL AND truck_shop_centinela IS NOT TRUE
         AND (fecha_programada >= v_desde OR (hecho AND fecha_ejecucion >= v_desde))
         -- Lo creado en terreno y nunca terminado es un borrador.
         AND (hecho OR NOT fuera_de_plan OR fecha_programada >= v_hoy)
    )
    SELECT jsonb_build_object(
      'hoy', v_hoy, 'desde', v_desde,
      'visitas', COALESCE((SELECT jsonb_agg(jsonb_build_object('faena', faena, 'visitas', n) ORDER BY faena) FROM visitas), '[]'::jsonb),
      'avance', COALESCE((SELECT jsonb_agg(x || jsonb_build_object('inicio', inicio, 'patentes', patentes, 'vigencia', vigencia_hasta)
                                           ORDER BY orden, inicio DESC) FROM avance), '[]'::jsonb),
      'puntos', COALESCE((SELECT jsonb_agg(jsonb_build_object('faena', faena, 'instalacion', instalacion)
                                           ORDER BY faena, orden, instalacion) FROM puntos), '[]'::jsonb),
      'lugares', COALESCE((SELECT jsonb_agg(jsonb_build_object('faena', faena, 'inicio', inicio, 'lugar', lugar, 'total', total, 'hechas', hechas, 'reprogramadas', reprogramadas)
                                            ORDER BY orden, lugar) FROM lugares), '[]'::jsonb),
      'servicios', COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'id',          programacion_id,
          'faena',       faena,
          'instalacion', instalacion,
          'tipo',        tipo_servicio,
          'fecha_plan',  fecha_programada,
          'fecha_real',  CASE WHEN hecho THEN fecha_ejecucion END,
          'estado',      CASE WHEN hecho AND cumplida THEN 'firmado'
                              WHEN hecho THEN 'por_firmar'
                              WHEN justificada THEN 'justificado'
                              WHEN por_reprogramar_motivo IS NOT NULL OR cambio_destino = 'pendiente_adc' THEN 'por_reprogramar'
                              WHEN fecha_programada < v_hoy THEN 'sin_registro'
                              ELSE 'programado' END
        ) ORDER BY faena, instalacion, fecha_programada, tipo_servicio) FROM gantt), '[]'::jsonb))
  );
END $$;

REVOKE ALL ON FUNCTION rpc_portal_esm_programa(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rpc_portal_esm_programa(TEXT) TO anon, authenticated;
