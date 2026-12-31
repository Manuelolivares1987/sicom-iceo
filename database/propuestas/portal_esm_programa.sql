-- ============================================================================
-- PROPUESTA (NO APLICADA) — Portal ESM: carta Gantt y subidas planificadas/ejecutadas
-- ----------------------------------------------------------------------------
-- Manuel, 31-12-2026: «la gantt de planificación, necesito que también la puedan ver.
-- Y tener un resumen de todas las subidas v/s las realmente ejecutadas».
--
-- Solo agrega una función de lectura: no cambia tablas, datos ni funciones existentes.
-- La base decide qué sale. NO se entrega: montos, observaciones, motivos, nombres de
-- personas, cupos «camión por asignar» ni registros de terreno a medio llenar.
--
-- OJO: hasta hoy ESM no veía lo planificado sin ejecutar (decisión del 17-12). Con esto
-- SÍ lo ve, como «Sin registro»: aplicar solo con el visto bueno de Manuel.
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
    RETURN jsonb_build_object('hoy', v_hoy, 'desde', v_desde, 'servicios', '[]'::jsonb);
  END IF;

  RETURN jsonb_build_object('hoy', v_hoy, 'desde', v_desde, 'servicios', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
        'id',             s.programacion_id,
        'fecha_plan',     s.fecha_programada,
        -- «Realizado» es lo mismo que en la pestaña Informes: terminado y con firma o informe.
        'fecha_real',     CASE WHEN s.hecho THEN s.fecha_ejecucion END,
        'faena',          s.faena_portal,
        'instalacion',    s.instalacion,
        'patente',        s.patente,
        'tipo',           s.tipo_servicio,
        'numero',         CASE WHEN s.hecho THEN s.numero_servicio END,
        'fuera_de_plan',  s.fuera_de_plan,
        'estado',         CASE WHEN s.hecho AND s.cumplida THEN 'firmado'
                               WHEN s.hecho THEN 'por_firmar'
                               WHEN s.justificada THEN 'justificado'
                               WHEN s.por_reprogramar_motivo IS NOT NULL OR s.cambio_destino = 'pendiente_adc' THEN 'por_reprogramar'
                               WHEN s.fecha_programada >= v_hoy THEN 'programado'
                               ELSE 'sin_registro' END
      ) ORDER BY s.faena_portal, s.instalacion, s.fecha_programada, s.tipo_servicio)
      FROM (
        SELECT v.*,
               CASE WHEN v.faena_codigo = 'NCEN_DES' THEN 'Centinela' ELSE v.faena END AS faena_portal,
               COALESCE(v.origen, 'plan') IN ('terreno', 'cambio_esm') AS fuera_de_plan,
               COALESCE(v.estado IN ('ejecutada', 'cumplida') AND v.fecha_ejecucion IS NOT NULL
                        AND (v.cumplida OR v.informe_pdf_url IS NOT NULL), false) AS hecho
          FROM v_enex_panel_mensual v
         WHERE v.fecha_programada IS NOT NULL
           AND NOT COALESCE(v.es_comodin, false)
      ) s
     WHERE (s.fecha_programada >= v_desde OR (s.hecho AND s.fecha_ejecucion >= v_desde))
       -- Lo creado en terreno y nunca terminado es un borrador, no una subida planificada.
       AND (s.hecho OR NOT s.fuera_de_plan OR s.fecha_programada >= v_hoy)
  ), '[]'::jsonb));
END $$;

REVOKE ALL ON FUNCTION rpc_portal_esm_programa(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rpc_portal_esm_programa(TEXT) TO anon, authenticated;
