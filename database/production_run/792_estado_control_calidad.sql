-- ============================================================================
-- MIG792 · Estado 'Q' — Control de calidad
-- ----------------------------------------------------------------------------
-- El taller terminó y el equipo espera la revisión de Calidad. Se marca como
-- cualquier otro estado del día, y así se mide cuánto demora la revisión.
--   · Baja la disponibilidad (el equipo todavía no se puede entregar).
--   · NO es una falla, y tampoco corta la que venía: T,T,Q,T es UNA reparación.
--   · Se arrastra en las sugerencias hasta que alguien lo mueve.
-- Las funciones se parchean sobre su versión viva; si el texto esperado no
-- aparece la cantidad exacta de veces, la migración entera se revierte.
-- ============================================================================
SET LOCAL lock_timeout = '5s';

ALTER TABLE estado_diario_flota DROP CONSTRAINT chk_estado_codigo;
ALTER TABLE estado_diario_flota ADD CONSTRAINT chk_estado_codigo
  CHECK (estado_codigo IN ('A','C','D','H','R','M','T','F','V','U','L','S','B','Q'));

CREATE FUNCTION pg_temp.parchar(p_funcion text, p_busca text, p_pone text, p_veces int)
RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_oid oid; v_def text; v_busca text := replace(p_busca, chr(13), ''); v_n int;
BEGIN
  SELECT p.oid INTO STRICT v_oid FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND p.proname = p_funcion;
  v_def := replace(pg_get_functiondef(v_oid), chr(13), '');
  v_n := (length(v_def) - length(replace(v_def, v_busca, ''))) / length(v_busca);
  IF v_n <> p_veces THEN
    RAISE EXCEPTION 'MIG792: en % se esperaban % coincidencias de «%» y hay %', p_funcion, p_veces, p_busca, v_n;
  END IF;
  EXECUTE replace(v_def, v_busca, replace(p_pone, chr(13), ''));
END $f$;

DO $mig$
BEGIN
  -- Escritura
  PERFORM pg_temp.parchar('rpc_actualizar_estado_diario_manual', $$'L','S','B')$$, $$'L','S','B','Q')$$, 1);
  PERFORM pg_temp.parchar('rpc_confirmar_cierre_diario',         $$'L','S','B')$$, $$'L','S','B','Q')$$, 1);
  PERFORM pg_temp.parchar('fn_estado_ficha_desde_codigo',
    $$WHEN 'H' THEN 'en_mantenimiento'$$,
    $$WHEN 'H' THEN 'en_mantenimiento'
             WHEN 'Q' THEN 'en_mantenimiento'   -- control de calidad (MIG792)$$, 1);

  -- Disponibilidad: Q no está disponible
  PERFORM pg_temp.parchar('fn_calcular_fiabilidad_activo', $$('M','T','F','R','H')$$, $$('M','T','F','R','H','Q')$$, 1);
  PERFORM pg_temp.parchar('fn_calcular_fiabilidad_flota',  $$('M','T','F','R','H')$$, $$('M','T','F','R','H','Q')$$, 2);
  PERFORM pg_temp.parchar('calcular_oee_activo',              $$('M','T','F','H')$$, $$('M','T','F','H','Q')$$, 1);
  PERFORM pg_temp.parchar('fn_taller_disponibilidad_periodo', $$('M','T','F','H')$$, $$('M','T','F','H','Q')$$, 2);
  PERFORM pg_temp.parchar('fn_panel_disponibilidad',    $$('M','T','F')$$, $$('M','T','F','Q')$$, 3);
  PERFORM pg_temp.parchar('fn_panel_equipos_detenidos', $$('M','T','F')$$, $$('M','T','F','Q')$$, 1);

  -- N° de fallas: Q une los días de una misma reparación, pero solo cuentan
  -- los episodios que tienen algún día M/T/F.
  PERFORM pg_temp.parchar('fn_calcular_fiabilidad_activo', $$COUNT(DISTINCT grupo)$$, $$COUNT(DISTINCT grupo) FILTER (WHERE falla)$$, 1);
  PERFORM pg_temp.parchar('fn_calcular_fiabilidad_activo', $$SELECT f,
$$, $$SELECT f, falla,
$$, 1);
  PERFORM pg_temp.parchar('fn_calcular_fiabilidad_activo', $$SELECT edf.fecha AS f,$$, $$SELECT edf.fecha AS f, edf.estado_codigo <> 'Q' AS falla,$$, 1);
  PERFORM pg_temp.parchar('fn_calcular_fiabilidad_activo', $$('M','T','F')$$, $$('M','T','F','Q')$$, 1);

  PERFORM pg_temp.parchar('fn_calcular_fiabilidad_flota', $$COUNT(DISTINCT grupo)$$, $$COUNT(DISTINCT grupo) FILTER (WHERE falla)$$, 1);
  PERFORM pg_temp.parchar('fn_calcular_fiabilidad_flota', $$SELECT id, categoria_uso, fecha,
$$, $$SELECT id, categoria_uso, fecha, falla,
$$, 2);
  PERFORM pg_temp.parchar('fn_calcular_fiabilidad_flota', $$fecha, falla,
                       LAG($$, $$fecha, estado_codigo <> 'Q' AS falla,
                       LAG($$, 1);
  PERFORM pg_temp.parchar('fn_calcular_fiabilidad_flota', $$('M','T','F')$$, $$('M','T','F','Q')$$, 1);

  -- Sugerencias: en la base, el equipo sigue en Q hasta que alguien lo mueve.
  PERFORM pg_temp.parchar('fn_estado_por_geocerca', $$  IF v_tipo IN ('base_pillado','taller_externo','bodega') THEN
$$, $$  IF v_tipo IN ('base_pillado','taller_externo','bodega') THEN
    -- [MIG792] Control de calidad no se pierde solo, haya o no OT abierta.
    IF (SELECT e.estado_codigo FROM estado_diario_flota e
         WHERE e.activo_id = p_activo_id AND e.override_manual
         ORDER BY e.fecha DESC LIMIT 1) = 'Q' THEN RETURN 'Q'; END IF;
$$, 1);
END $mig$;

-- Vistas: mismas opciones y columnas; v_resumen_diario_flota suma una al final.
DO $vis$
DECLARE r record; v_def text; v_n int;
BEGIN
  FOR r IN SELECT c.oid, c.relname, c.reloptions FROM pg_class c
            WHERE c.relnamespace = 'public'::regnamespace AND c.relname IN ('v_oee_mensual','v_resumen_diario_flota') LOOP
    v_def := rtrim(pg_get_viewdef(r.oid), '; ');
    v_n := (length(v_def) - length(replace(v_def, $$'F'::bpchar, 'H'::bpchar$$, ''))) / length($$'F'::bpchar, 'H'::bpchar$$);
    IF v_n <> 2 THEN RAISE EXCEPTION 'MIG792: % tiene % listas, se esperaban 2', r.relname, v_n; END IF;
    v_def := replace(v_def, $$'F'::bpchar, 'H'::bpchar$$, $$'F'::bpchar, 'H'::bpchar, 'Q'::bpchar$$);
    IF r.relname = 'v_resumen_diario_flota' THEN
      IF position('AS siniestrados' IN v_def) = 0 THEN RAISE EXCEPTION 'MIG792: v_resumen_diario_flota cambió'; END IF;
      v_def := replace(v_def, 'AS siniestrados', $$AS siniestrados,
    count(*) FILTER (WHERE edf.estado_codigo = 'Q'::bpchar) AS en_control_calidad$$);
    END IF;
    EXECUTE format('CREATE OR REPLACE VIEW public.%I %s AS %s', r.relname,
      CASE WHEN r.reloptions IS NULL THEN '' ELSE 'WITH (' || array_to_string(r.reloptions, ', ') || ')' END, v_def);
  END LOOP;
END $vis$;

SELECT pg_get_constraintdef(oid) AS estados FROM pg_constraint WHERE conname = 'chk_estado_codigo';
