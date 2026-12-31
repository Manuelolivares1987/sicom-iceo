-- ============================================================================
-- PROPUESTA (NO APLICADA) — Portal ESM: visitas realizadas y carta Gantt
-- ----------------------------------------------------------------------------
-- Manuel, 31-12-2026: que ESM vea la Gantt de planificación y «que indique la cantidad
-- de visitas y listo» (reemplaza el cuadro de subidas planificadas contra ejecutadas), y
-- «se debe indicar la cantidad de camiones calibrados vs lo que se indica por contrato».
-- El contrato (ENEX–Pillado 18-12-2024, cláusula Primero) ya está en enex_faenas.contrato_camiones.
--
-- Solo agrega una función de lectura: no cambia tablas, datos ni funciones existentes.
-- Entrega lo justo: visitas por faena, camiones calibrados y del contrato por trimestre y, para la Gantt, instalación, tipo, fechas y estado.
-- NO entrega: montos, observaciones, motivos, personas, patentes, números de servicio,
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
    RETURN jsonb_build_object('hoy', v_hoy, 'desde', v_desde, 'visitas', '[]'::jsonb, 'camiones', '[]'::jsonb, 'servicios', '[]'::jsonb);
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
    ), camiones AS (
      -- Cada camión cuenta una vez por trimestre del contrato, aunque se calibre más veces.
      -- Solo trimestres que parten después de v_desde: los anteriores no están completos en SICOM.
      SELECT f.nombre AS faena, t.trimestre::date AS trimestre, f.contrato_camiones AS contrato,
             (SELECT count(DISTINCT b.patente)::int FROM base b
               WHERE b.faena = f.nombre AND b.hecho AND b.tipo_servicio = 'calibracion' AND b.patente IS NOT NULL
                 AND b.fecha_ejecucion >= t.trimestre AND b.fecha_ejecucion < t.trimestre + INTERVAL '3 months') AS calibrados
        FROM enex_faenas f
       CROSS JOIN LATERAL generate_series(fn_enex_trimestre_inicio((v_desde + INTERVAL '2 months')::date, f.trimestre_ancla)::timestamp,
                                          v_hoy::timestamp, INTERVAL '3 months') AS t(trimestre)
       WHERE f.contrato_camiones IS NOT NULL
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
      'camiones', COALESCE((SELECT jsonb_agg(jsonb_build_object('faena', faena, 'trimestre', trimestre, 'calibrados', calibrados, 'contrato', contrato)
                                             ORDER BY trimestre DESC, faena) FROM camiones), '[]'::jsonb),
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
