-- MIG789 · 21-12-2026 · Manuel: «Indicar en lomas que las partes electricas no se tocaron, por que no habia
-- electrico disponible por parte de lomas bayas ... se cumplio con ir, pero no estaban las condiciones, por ende se reprogramo»
-- y «si» a que el portal ESM descuente lo reprogramado por causa del mandante.
-- Una actividad reprogramada porque el mandante no dio las condiciones sale de lo comprometido
-- (igual que un servicio justificado). Al volver a planificarla o ejecutarla, la marca se limpia sola.
-- Revertir: DROP TRIGGER trg_enex_trim_act_causa_mandante ON enex_trimestre_actividades;
--   DROP FUNCTION fn_enex_trim_act_causa_mandante(); ALTER TABLE enex_trimestre_actividades DROP COLUMN causa_mandante;
--   y volver a crear fn_portal_esm_cumplimiento de MIG787.

ALTER TABLE enex_trimestre_actividades ADD COLUMN IF NOT EXISTS causa_mandante boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN enex_trimestre_actividades.causa_mandante IS
  'Reprogramada porque el mandante no dio las condiciones (p. ej. sin eléctrico de Lomas Bayas). No cuenta en lo comprometido del trimestre.';

UPDATE enex_trimestre_actividades SET causa_mandante = true
 WHERE estado = 'reprogramada' AND comentario ILIKE '%sin el_ctrico%';

CREATE OR REPLACE FUNCTION fn_enex_trim_act_causa_mandante() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'public' AS $f$
BEGIN
  IF NEW.estado IS DISTINCT FROM 'reprogramada' THEN NEW.causa_mandante := false; END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS trg_enex_trim_act_causa_mandante ON enex_trimestre_actividades;
CREATE TRIGGER trg_enex_trim_act_causa_mandante BEFORE UPDATE ON enex_trimestre_actividades
  FOR EACH ROW EXECUTE FUNCTION fn_enex_trim_act_causa_mandante();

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
  ), s AS (
    SELECT id, 'servicios' AS unidad, sum(base)::int AS comprometidos,
           sum(LEAST(hechos, base))::int AS realizados, sum(LEAST(firmados, base))::int AS firmados
      FROM c GROUP BY id
    UNION ALL
    SELECT f.id, 'actividades', (count(*) FILTER (WHERE NOT COALESCE(a.causa_mandante, false)))::int,
           count(*) FILTER (WHERE a.estado = 'ejecutada')::int, NULL::int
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
$function$;

DO $$
DECLARE n int; x jsonb;
BEGIN
  SELECT count(*) INTO n FROM enex_trimestre_actividades WHERE causa_mandante;
  IF n <> 19 THEN RAISE EXCEPTION 'esperaba 19 marcadas, fueron %', n; END IF;
  SELECT e INTO x FROM jsonb_array_elements(fn_portal_esm_cumplimiento(DATE '2026-12-21')) e WHERE e->>'faena' ILIKE '%Lubricantes%';
  RAISE NOTICE 'Lomas Lubricantes: %', x;
  IF (x->>'comprometidos')::int <> 42 THEN RAISE EXCEPTION 'esperaba 42 comprometidas: %', x; END IF;
END $$;
