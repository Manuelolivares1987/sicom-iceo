-- ============================================================================
-- PROPUESTA (NO APLICADA) — Portal ESM: avance del contrato, visitas y carta Gantt
-- ----------------------------------------------------------------------------
-- Manuel, 31-12-2026: que ESM vea la Gantt de planificación y «que indique la cantidad
-- de visitas y listo» (reemplaza el cuadro de subidas planificadas contra ejecutadas), y
-- «se debe indicar la cantidad de camiones calibrados vs lo que se indica por contrato».
-- El contrato (ENEX–Pillado 18-12-2024, cláusula Primero) ya está en enex_faenas.contrato_camiones.
--
-- «el % de camiones y el % del resto de puntos y entre los dos un porcentaje total» y «ver
-- todo lo referente al contrato»: el avance es el de fn_portal_esm_cumplimiento (MIG793), sin
-- recalcularlo, con el trimestre vigente y el anterior.
--
-- Solo agrega una función de lectura: no cambia tablas, datos ni funciones existentes.
-- Entrega: avance y patentes calibradas por faena y trimestre, puntos del contrato, visitas y,
-- para la Gantt, instalación, tipo, fechas y estado.
-- NO entrega: montos, observaciones, motivos, personas, números de servicio,
-- origen, cupos «camión por asignar» ni registros de terreno a medio llenar.
--
-- Decidido (Manuel, 31-12-2026): la Gantt «va con todo», con lo planificado sin registro en gris.
-- Revertir: DROP FUNCTION rpc_portal_esm_programa(TEXT);
-- ============================================================================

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
      -- Instalaciones que nombra el contrato: combustible lleva mantención y calibración; lubricante, mantención.
      SELECT f.nombre AS faena, i.nombre AS instalacion, i.orden, i.linea = 'lubricante' AS lubricante
        FROM enex_instalaciones i JOIN enex_faenas f ON f.id = i.faena_id
       WHERE i.activo AND i.tipo <> 'camion' AND NOT COALESCE(i.es_comodin, false) AND f.contrato_inst_combustible IS NOT NULL
    ), lugares AS (
      -- Lomas Lubricantes se mide por actividad de la pauta en cada lugar.
      SELECT f.nombre AS faena, a.inicio, concat_ws(' · ', l.area, l.lugar) AS lugar, min(l.lugar_orden) AS orden,
             (count(*) FILTER (WHERE NOT COALESCE(t.causa_mandante, false)))::int AS total,
             (count(*) FILTER (WHERE t.estado = 'ejecutada'))::int AS hechas
        FROM avance a JOIN enex_faenas f ON f.id = a.id AND f.contrato_inst_combustible IS NULL
        JOIN v_enex_pauta_lugar_items l ON l.faena_id = f.id
        LEFT JOIN enex_trimestre_actividades t ON t.lugar_item_id = l.lugar_item_id AND t.trimestre_inicio = a.inicio
       GROUP BY f.nombre, a.inicio, l.area, l.lugar
    ), gantt AS (
      SELECT * FROM base
       WHERE fecha_programada IS NOT NULL
         AND (fecha_programada >= v_desde OR (hecho AND fecha_ejecucion >= v_desde))
         -- Lo creado en terreno y nunca terminado es un borrador.
         AND (hecho OR NOT fuera_de_plan OR fecha_programada >= v_hoy)
    )
    SELECT jsonb_build_object(
      'hoy', v_hoy, 'desde', v_desde,
      'visitas', COALESCE((SELECT jsonb_agg(jsonb_build_object('faena', faena, 'visitas', n) ORDER BY faena) FROM visitas), '[]'::jsonb),
      'avance', COALESCE((SELECT jsonb_agg(x || jsonb_build_object('inicio', inicio, 'patentes', patentes, 'vigencia', vigencia_hasta)
                                           ORDER BY orden, inicio DESC) FROM avance), '[]'::jsonb),
      'puntos', COALESCE((SELECT jsonb_agg(jsonb_build_object('faena', faena, 'instalacion', instalacion, 'lubricante', lubricante)
                                           ORDER BY faena, orden, instalacion) FROM puntos), '[]'::jsonb),
      'lugares', COALESCE((SELECT jsonb_agg(jsonb_build_object('faena', faena, 'inicio', inicio, 'lugar', lugar, 'total', total, 'hechas', hechas)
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
