-- SICOM-ICEO | 787 — Portal ESM: % de cumplimiento del trimestre por faena
-- Manuel (19-12-2026): «agrega los informes al portal de esm, además del % de cumplimiento».
-- Cambia lo decidido en MIG781. Mismo criterio del informe semanal a ENEX:
--   servicios: realizados ÷ (universo del contrato − justificados por el ADC), con tope por categoría;
--   Lomas Lubricantes (sin universo): actividades ejecutadas ÷ actividades de la pauta por lugar.
-- Solo salen totales: ni atrasos, ni multas, ni montos.
CREATE OR REPLACE FUNCTION fn_portal_esm_cumplimiento(p_hoy DATE)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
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
  ), s AS (
    SELECT id, 'servicios' AS unidad, sum(base)::int AS comprometidos,
           sum(LEAST(hechos, base))::int AS realizados, sum(LEAST(firmados, base))::int AS firmados
      FROM c GROUP BY id
    UNION ALL
    SELECT f.id, 'actividades', count(*)::int, count(*) FILTER (WHERE a.estado = 'ejecutada')::int, NULL::int
      FROM f JOIN v_enex_pauta_lugar_items i ON i.faena_id = f.id
      LEFT JOIN enex_trimestre_actividades a ON a.lugar_item_id = i.lugar_item_id AND a.trimestre_inicio = f.ini
     WHERE NOT f.definido GROUP BY f.id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'faena', f.nombre, 'trimestre', f.trimestre, 'unidad', s.unidad, 'comprometidos', s.comprometidos,
      'realizados', s.realizados, 'firmados', s.firmados,
      'pct_realizado', round(100.0 * s.realizados / s.comprometidos, 1),
      'pct_firmado', round(100.0 * s.firmados / s.comprometidos, 1)) ORDER BY f.orden), '[]'::jsonb)
    FROM f JOIN s ON s.id = f.id WHERE s.comprometidos > 0
$$;
REVOKE ALL ON FUNCTION fn_portal_esm_cumplimiento(DATE) FROM PUBLIC, anon, authenticated;

-- La llamada del portal suma la clave; el resto queda tal como está en producción.
DO $$
DECLARE d TEXT := pg_get_functiondef('rpc_portal_esm_datos(text)'::regprocedure); n TEXT;
BEGIN
  IF d LIKE '%fn_portal_esm_cumplimiento%' THEN RETURN; END IF;
  n := replace(d, E'    ''cuenta'', v_cta,\n    ''generado_at'', NOW(),\n', E'    ''cuenta'', v_cta,\n    ''generado_at'', NOW(),\n    ''cumplimiento'', fn_portal_esm_cumplimiento(v_hoy),\n');
  IF n = d THEN RAISE EXCEPTION 'MIG787: no se encontró dónde agregar el cumplimiento'; END IF;
  EXECUTE n;
END $$;

DO $$ BEGIN
  IF has_function_privilege('anon', 'fn_portal_esm_cumplimiento(date)', 'EXECUTE')
     OR NOT has_function_privilege('anon', 'rpc_portal_esm_datos(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'MIG787: permisos incorrectos';
  END IF;
  RAISE NOTICE 'MIG787 %', fn_portal_esm_cumplimiento((NOW() AT TIME ZONE 'America/Santiago')::date);
END $$;
