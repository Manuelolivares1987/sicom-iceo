-- ============================================================================
-- PROPUESTA (NO APLICADA) — Portal ESM: visitas realizadas y carta Gantt
-- ----------------------------------------------------------------------------
-- Manuel, 31-12-2026: que ESM vea la Gantt de planificación y «que indique la cantidad
-- de visitas y listo» (reemplaza el cuadro de subidas planificadas contra ejecutadas), y
-- «la cantidad de camiones debe ser lo que pide el contrato»: contrato ENEX–Pillado del
-- 18-12-2024, cláusula Primero, camiones con servicio de calibración. No es el catálogo de SICOM.
--
-- Solo agrega una función de lectura: no cambia tablas, datos ni funciones existentes.
-- Entrega lo justo: visitas y camiones del contrato por faena y, para la Gantt, instalación, tipo, fechas y estado.
-- NO entrega: montos, observaciones, motivos, personas, patentes, números de servicio,
-- origen, cupos «camión por asignar» ni registros de terreno a medio llenar.
--
-- POR DECIDIR (Manuel): v_ver_sin_registro
--   true  = lo planificado que pasó sin informe ni firma se marca «sin registro».
--   false = solo se ve su fecha planificada; la base no dice que falta el registro.
-- Queda en false mientras no decida, porque es la que menos entrega.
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
  v_ver_sin_registro CONSTANT BOOLEAN := false;
BEGIN
  v_c := fn_portal_esm_cuenta(p_token);
  IF v_c.debe_cambiar_password THEN
    RETURN jsonb_build_object('hoy', v_hoy, 'desde', v_desde, 'visitas', '[]'::jsonb, 'servicios', '[]'::jsonb);
  END IF;

  RETURN (
    WITH base AS (
      SELECT v.programacion_id, v.fecha_programada, v.fecha_ejecucion, v.instalacion, v.tipo_servicio, v.cumplida,
             v.justificada, v.por_reprogramar_motivo, v.cambio_destino,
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
    ), contrato AS (
      SELECT f.nombre AS faena, c.camiones
        FROM (VALUES ('CENTINELA', 20), ('SPENCE', 8), ('LB_COMB', 4)) AS c(codigo, camiones)
        JOIN enex_faenas f ON f.codigo = c.codigo
    ), resumen AS (
      SELECT faena, COALESCE(v.n, 0) AS n, c.camiones FROM visitas v FULL JOIN contrato c USING (faena)
    ), gantt AS (
      SELECT * FROM base
       WHERE fecha_programada IS NOT NULL
         AND (fecha_programada >= v_desde OR (hecho AND fecha_ejecucion >= v_desde))
         -- Lo creado en terreno y nunca terminado es un borrador.
         AND (hecho OR NOT fuera_de_plan OR fecha_programada >= v_hoy)
    )
    SELECT jsonb_build_object(
      'hoy', v_hoy, 'desde', v_desde,
      'visitas', COALESCE((SELECT jsonb_agg(jsonb_build_object('faena', faena, 'visitas', n, 'camiones', camiones) ORDER BY faena) FROM resumen), '[]'::jsonb),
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
                              WHEN v_ver_sin_registro AND fecha_programada < v_hoy THEN 'sin_registro'
                              ELSE 'programado' END
        ) ORDER BY faena, instalacion, fecha_programada, tipo_servicio) FROM gantt), '[]'::jsonb))
  );
END $$;

REVOKE ALL ON FUNCTION rpc_portal_esm_programa(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rpc_portal_esm_programa(TEXT) TO anon, authenticated;
