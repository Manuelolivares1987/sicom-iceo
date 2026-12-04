-- ============================================================================
-- MIG742 · ENEX: trabajos de obras civiles (OOCC) en la planificación
-- ----------------------------------------------------------------------------
-- 04-12-2026, pedido y autorizado por Manuel: planificar en
-- /dashboard/enex/planificacion los trabajos de OOCC en Spence (pintado de
-- piso con pintura epóxica).
--
-- Decisiones de Manuel:
--  · NO cuenta en el KPI ni en el % de avance del contrato ENEX (va aparte).
--  · Lo ve el mantenedor ENEX en /m/enex el día programado.
--  · Se planifica con un código por día («OC»), igual que el resto de la Gantt.
--  · Registra lugar y m², materiales (litros), fotos antes/después y firma ESM.
--
-- Modelo: el lugar del trabajo es una instalación tipo 'obra_civil' (línea
-- 'oocc', con superficie_m2); cada día programado es una programación
-- tipo_servicio 'obra_civil'. Pauta PAUTA-OOCC-EPOXICO: bloque 0 = datos del día
-- (m², litros), bloque 1 = etapas del pintado (antes/después por etapa).
-- Queda FUERA de: v_enex_kpi_mensual, fn_panel_calama_enex, recobros.
-- Idempotente.
-- ============================================================================

-- ── 1. Dominios ────────────────────────────────────────────────────────────
ALTER TABLE enex_instalaciones DROP CONSTRAINT IF EXISTS enex_instalaciones_tipo_check;
ALTER TABLE enex_instalaciones ADD CONSTRAINT enex_instalaciones_tipo_check
    CHECK (tipo IN ('eess','petrolera','semimovil','truck_shop','camion','otro','obra_civil'));
ALTER TABLE enex_instalaciones DROP CONSTRAINT IF EXISTS enex_instalaciones_linea_check;
ALTER TABLE enex_instalaciones ADD CONSTRAINT enex_instalaciones_linea_check
    CHECK (linea IN ('combustible','lubricante','oocc'));

ALTER TABLE enex_programaciones DROP CONSTRAINT IF EXISTS enex_programaciones_tipo_servicio_check;
ALTER TABLE enex_programaciones ADD CONSTRAINT enex_programaciones_tipo_servicio_check
    CHECK (tipo_servicio IN ('mantencion','calibracion','obra_civil'));

ALTER TABLE enex_pautas DROP CONSTRAINT IF EXISTS enex_pautas_tipo_servicio_check;
ALTER TABLE enex_pautas ADD CONSTRAINT enex_pautas_tipo_servicio_check
    CHECK (tipo_servicio IN ('mantencion','calibracion','obra_civil'));
ALTER TABLE enex_pautas DROP CONSTRAINT IF EXISTS enex_pautas_linea_check;
ALTER TABLE enex_pautas ADD CONSTRAINT enex_pautas_linea_check
    CHECK (linea IN ('combustible','lubricante','oocc'));

ALTER TABLE enex_instalaciones ADD COLUMN IF NOT EXISTS superficie_m2 NUMERIC;
COMMENT ON COLUMN enex_instalaciones.superficie_m2 IS
    'MIG742: superficie total del trabajo de obra civil (m² de piso a pintar).';

-- Una obra civil solo se programa sobre un lugar de obra civil, y al revés.
CREATE OR REPLACE FUNCTION fn_enex_servicio_valido(p_inst uuid, p_tipo text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
    SELECT CASE WHEN i.tipo = 'obra_civil' THEN p_tipo = 'obra_civil'
                ELSE p_tipo IN ('mantencion','calibracion') END
      FROM enex_instalaciones i WHERE i.id = p_inst
$$;

-- ── 2. Programar ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.rpc_enex_programar(p_instalacion_id uuid, p_tipo_servicio text, p_anio integer, p_mes integer, p_fecha date DEFAULT NULL::date, p_observacion text DEFAULT NULL::text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_id UUID;
BEGIN
    IF NOT fn_enex_puede_gestionar() THEN RAISE EXCEPTION 'Sin permiso ENEX'; END IF;
    IF NOT COALESCE(fn_enex_servicio_valido(p_instalacion_id, p_tipo_servicio), false) THEN
        RAISE EXCEPTION 'tipo_servicio inválido para esta instalación'; END IF;
    -- [MIG229] Sin upsert: un punto se puede programar varias veces en el mes.
    INSERT INTO enex_programaciones (instalacion_id, tipo_servicio, periodo_anio, periodo_mes, fecha_programada, observacion, creado_por)
    VALUES (p_instalacion_id, p_tipo_servicio, p_anio, p_mes, p_fecha, p_observacion, auth.uid())
    RETURNING id INTO v_id;
    RETURN jsonb_build_object('success', true, 'programacion_id', v_id);
END $function$;

CREATE OR REPLACE FUNCTION public.rpc_enex_programar_lote(p_items jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
    v_it jsonb; v_fecha date; v_inst uuid; v_tipo text; v_cant int; v_ya int;
    v_creadas int := 0; v_omitidas int := 0;
BEGIN
    IF NOT fn_enex_puede_gestionar() THEN RAISE EXCEPTION 'Sin permiso ENEX'; END IF;
    IF jsonb_typeof(p_items) <> 'array' THEN RAISE EXCEPTION 'p_items debe ser un arreglo'; END IF;
    FOR v_it IN SELECT * FROM jsonb_array_elements(p_items) LOOP
        v_inst  := (v_it->>'instalacion_id')::uuid;
        v_tipo  := v_it->>'tipo_servicio';
        v_fecha := (v_it->>'fecha')::date;
        IF v_fecha IS NULL OR v_inst IS NULL OR NOT COALESCE(fn_enex_servicio_valido(v_inst, v_tipo), false) THEN
            RAISE EXCEPTION 'Ítem inválido: %', v_it;
        END IF;
        v_cant := CASE WHEN (SELECT es_comodin FROM enex_instalaciones WHERE id = v_inst)
                       THEN greatest(coalesce((v_it->>'cantidad')::int, 1), 1) ELSE 1 END;
        SELECT count(*) INTO v_ya FROM enex_programaciones
         WHERE instalacion_id = v_inst AND tipo_servicio = v_tipo AND fecha_programada = v_fecha;
        IF v_ya >= v_cant THEN v_omitidas := v_omitidas + 1; CONTINUE; END IF;
        FOR i IN 1 .. (v_cant - v_ya) LOOP
            INSERT INTO enex_programaciones (instalacion_id, tipo_servicio, periodo_anio, periodo_mes, fecha_programada, observacion, creado_por)
            VALUES (v_inst, v_tipo, EXTRACT(YEAR FROM v_fecha)::int, EXTRACT(MONTH FROM v_fecha)::int, v_fecha,
                    NULLIF(v_it->>'observacion',''), auth.uid());
            v_creadas := v_creadas + 1;
        END LOOP;
    END LOOP;
    RETURN jsonb_build_object('success', true, 'creadas', v_creadas, 'omitidas', v_omitidas);
END $function$;

-- Crear o editar el lugar de una obra civil desde la planificación.
CREATE OR REPLACE FUNCTION public.rpc_enex_obra_civil_guardar(p_id uuid, p_faena_id uuid, p_nombre text,
    p_superficie_m2 numeric DEFAULT NULL, p_ubicacion text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_id uuid;
BEGIN
    IF NOT fn_enex_puede_gestionar() THEN RAISE EXCEPTION 'Sin permiso ENEX'; END IF;
    IF NULLIF(btrim(p_nombre), '') IS NULL THEN RAISE EXCEPTION 'Falta el nombre del trabajo'; END IF;
    IF p_superficie_m2 IS NOT NULL AND p_superficie_m2 <= 0 THEN RAISE EXCEPTION 'La superficie debe ser mayor a 0'; END IF;
    IF p_id IS NULL THEN
        INSERT INTO enex_instalaciones (faena_id, nombre, tipo, linea, superficie_m2, ubicacion, frecuencia_meses, orden)
        VALUES (p_faena_id, btrim(p_nombre), 'obra_civil', 'oocc', p_superficie_m2, NULLIF(btrim(p_ubicacion), ''), 0, 900)
        RETURNING id INTO v_id;
    ELSE
        UPDATE enex_instalaciones
           SET nombre = btrim(p_nombre), superficie_m2 = p_superficie_m2,
               ubicacion = NULLIF(btrim(p_ubicacion), ''), updated_at = now()
         WHERE id = p_id AND tipo = 'obra_civil'
        RETURNING id INTO v_id;
        IF v_id IS NULL THEN RAISE EXCEPTION 'Trabajo de obra civil no encontrado'; END IF;
    END IF;
    RETURN jsonb_build_object('success', true, 'id', v_id);
END $function$;
REVOKE ALL ON FUNCTION public.rpc_enex_obra_civil_guardar(uuid, uuid, text, numeric, text) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.rpc_enex_obra_civil_guardar(uuid, uuid, text, numeric, text) TO authenticated;

-- ── 3. Fuera del KPI, del panel de gerencia y de los recobros ──────────────
CREATE OR REPLACE VIEW v_enex_kpi_mensual AS
 WITH base AS (
         SELECT f.id AS faena_id, f.codigo AS faena_codigo, f.nombre AS faena, f.facturacion_mensual_clp,
            p.periodo_anio, p.periodo_mes,
            count(*) FILTER (WHERE ct.id IS NULL OR ct.destino <> 'justificada_adc'::text)::integer AS programadas,
            count(*) FILTER (WHERE e.firma_mandante_url IS NOT NULL)::integer AS cumplidas,
            count(*) FILTER (WHERE ct.destino = 'justificada_adc'::text)::integer AS justificadas
           FROM enex_programaciones p
             JOIN enex_instalaciones i ON i.id = p.instalacion_id
             JOIN enex_faenas f ON f.id = i.faena_id
             LEFT JOIN enex_ejecuciones e ON e.programacion_id = p.id
             LEFT JOIN enex_cambios_tarea ct ON ct.programacion_id = p.id
          WHERE p.tipo_servicio <> 'obra_civil'   -- [MIG742] OOCC va aparte
          GROUP BY f.id, f.codigo, f.nombre, f.facturacion_mensual_clp, p.periodo_anio, p.periodo_mes
        )
 SELECT faena_id, faena_codigo, faena, facturacion_mensual_clp, periodo_anio, periodo_mes, programadas, cumplidas,
        CASE WHEN programadas = 0 THEN NULL::numeric
             ELSE round(cumplidas::numeric / programadas::numeric * 100::numeric, 1) END AS cumplimiento_pct,
        CASE WHEN programadas = 0 THEN 0
             WHEN (cumplidas::numeric / programadas::numeric) >= 0.96 THEN 0
             WHEN (cumplidas::numeric / programadas::numeric) >= 0.90 THEN 10
             WHEN (cumplidas::numeric / programadas::numeric) >= 0.80 THEN 20
             ELSE 100 END AS tramo_multa_pct,
        CASE WHEN programadas = 0 THEN 0::numeric
             WHEN (cumplidas::numeric / programadas::numeric) >= 0.96 THEN 0::numeric
             WHEN (cumplidas::numeric / programadas::numeric) >= 0.90 THEN round(facturacion_mensual_clp * 0.10, 0)
             WHEN (cumplidas::numeric / programadas::numeric) >= 0.80 THEN round(facturacion_mensual_clp * 0.20, 0)
             ELSE round(facturacion_mensual_clp * 0.20, 0) END AS monto_riesgo_clp,
        programadas > 0 AND (cumplidas::numeric / programadas::numeric) < 0.80 AS en_revision_continuidad,
        justificadas
   FROM base b;

CREATE OR REPLACE FUNCTION public.fn_panel_calama_enex(p_anio integer, p_mes integer, p_semana date DEFAULT NULL::date)
 RETURNS TABLE(faena_id uuid, codigo text, nombre text, cliente_minero text, operador text, lineas text, vigencia_hasta date, facturacion_mensual numeric, pct_facturacion numeric, instalaciones integer, programados integer, ejecutados integer, firmados integer, cumplimiento_pct numeric, sin_plan boolean, ultima_ejecucion date, requerimientos_mes integer, requerimientos_sin_firmar integer, comentario text, plan_accion text, responsable text, fecha_compromiso date)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
    WITH inst AS (
        SELECT faena_id, count(*)::INTEGER AS n
          FROM enex_instalaciones WHERE activo AND tipo <> 'obra_civil' GROUP BY faena_id
    ),
    prog AS (
        SELECT p.faena_id,
               count(*)::INTEGER                                        AS programados,
               count(*) FILTER (WHERE p.cumplida)::INTEGER              AS ejecutados,
               count(*) FILTER (WHERE p.firmante_mandante_at IS NOT NULL)::INTEGER AS firmados,
               max(p.fecha_ejecucion)::DATE                             AS ultima
          FROM v_enex_panel_mensual p
         WHERE p.periodo_anio = p_anio AND p.periodo_mes = p_mes
           AND p.tipo_servicio <> 'obra_civil'   -- [MIG742]
         GROUP BY p.faena_id
    ),
    req AS (
        SELECT r.faena_id,
               count(*)::INTEGER                                          AS n,
               count(*) FILTER (WHERE NOT r.informe_firmado)::INTEGER     AS sin_firmar
          FROM v_enex_requerimientos r
         WHERE r.fecha_ejecucion IS NULL
            OR date_trunc('month', r.fecha_ejecucion) = make_date(p_anio, p_mes, 1)
         GROUP BY r.faena_id
    )
    SELECT f.id, f.codigo::TEXT, f.nombre::TEXT, f.cliente_minero::TEXT, f.operador::TEXT,
           array_to_string(f.lineas, ' + ')::TEXT, f.vigencia_hasta::DATE, f.facturacion_mensual_clp, f.pct_facturacion,
           COALESCE(inst.n, 0), COALESCE(prog.programados, 0), COALESCE(prog.ejecutados, 0), COALESCE(prog.firmados, 0),
           ROUND(100.0 * COALESCE(prog.ejecutados, 0) / NULLIF(prog.programados, 0), 1),
           (COALESCE(inst.n, 0) = 0 OR COALESCE(prog.programados, 0) = 0),
           prog.ultima, COALESCE(req.n, 0), COALESCE(req.sin_firmar, 0),
           c.texto, c.plan_accion, c.responsable::TEXT, c.fecha_compromiso
      FROM enex_faenas f
      LEFT JOIN inst ON inst.faena_id = f.id
      LEFT JOIN prog ON prog.faena_id = f.id
      LEFT JOIN req  ON req.faena_id  = f.id
      LEFT JOIN panel_comentarios c
             ON c.ambito        = 'faena_enex'
            AND c.enex_faena_id = f.id
            AND c.semana        = COALESCE(p_semana, date_trunc('week', CURRENT_DATE)::DATE)
     WHERE f.activo
     ORDER BY f.orden, f.codigo;
$function$;

-- Un pintado de varios días no es «recobro»: cada día es parte del mismo trabajo.
CREATE OR REPLACE VIEW v_enex_recobros AS
 WITH ej AS (
         SELECT e.id AS ejecucion_id, e.fecha_ejecucion, e.estado, e.ot_numero, e.ejecutor, e.created_at,
            p.id AS programacion_id, p.tipo_servicio,
            i.id AS instalacion_id, i.nombre AS instalacion, i.tipo AS instalacion_tipo, i.patente, i.linea,
            f.id AS faena_id, f.codigo AS faena_codigo, f.nombre AS faena,
            fn_enex_trimestre_key(e.fecha_ejecucion, f.trimestre_ancla::integer) AS trimestre_key,
            fn_enex_trimestre_label(e.fecha_ejecucion, f.trimestre_ancla::integer) AS trimestre,
            row_number() OVER (PARTITION BY p.instalacion_id, p.tipo_servicio, (fn_enex_trimestre_key(e.fecha_ejecucion, f.trimestre_ancla::integer)) ORDER BY e.fecha_ejecucion, e.created_at) AS secuencia
           FROM enex_ejecuciones e
             JOIN enex_programaciones p ON p.id = e.programacion_id
             JOIN enex_instalaciones i ON i.id = p.instalacion_id
             JOIN enex_faenas f ON f.id = i.faena_id
          WHERE (e.estado = ANY (ARRAY['ejecutada'::text, 'cumplida'::text])) AND e.fecha_ejecucion IS NOT NULL
            AND p.tipo_servicio <> 'obra_civil'   -- [MIG742]
        )
 SELECT ejecucion_id, fecha_ejecucion, estado, ot_numero, ejecutor, created_at, programacion_id, tipo_servicio,
    instalacion_id, instalacion, instalacion_tipo, patente, linea, faena_id, faena_codigo, faena,
    trimestre_key, trimestre, secuencia, secuencia > 1 AS es_recobro
   FROM ej;

CREATE OR REPLACE FUNCTION public.rpc_enex_recobro_check(p_instalacion_id uuid, p_tipo_servicio text, p_fecha date DEFAULT NULL::date, p_excluir_prog uuid DEFAULT NULL::uuid)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
    WITH a AS (SELECT f.trimestre_ancla AS ancla FROM enex_instalaciones i JOIN enex_faenas f ON f.id = i.faena_id WHERE i.id = p_instalacion_id)
    SELECT jsonb_build_object(
        'previas', COUNT(e.id),
        'es_recobro', COUNT(e.id) > 0,
        'trimestre', fn_enex_trimestre_label(COALESCE(p_fecha, CURRENT_DATE), (SELECT ancla FROM a)))
    FROM enex_ejecuciones e
    JOIN enex_programaciones p ON p.id = e.programacion_id
    WHERE p.instalacion_id = p_instalacion_id
      AND p.tipo_servicio  = p_tipo_servicio
      AND p_tipo_servicio <> 'obra_civil'   -- [MIG742]
      AND e.estado IN ('ejecutada','cumplida') AND e.fecha_ejecucion IS NOT NULL
      AND fn_enex_trimestre_key(e.fecha_ejecucion, (SELECT ancla FROM a))
          = fn_enex_trimestre_key(COALESCE(p_fecha, CURRENT_DATE), (SELECT ancla FROM a))
      AND (p_excluir_prog IS NULL OR p.id <> p_excluir_prog);
$function$;

CREATE OR REPLACE VIEW v_enex_terreno_pendientes AS
 SELECT pr.id AS programacion_id, pr.periodo_anio, pr.periodo_mes, pr.tipo_servicio, pr.fecha_programada,
    i.id AS instalacion_id, i.nombre AS instalacion, i.tipo AS instalacion_tipo, i.patente, i.linea,
    f.id AS faena_id, f.codigo AS faena_codigo, f.nombre AS faena,
    fn_enex_pauta_de_programacion(pr.id) AS pauta_id,
    ( SELECT p.nombre FROM enex_pautas p WHERE p.id = fn_enex_pauta_de_programacion(pr.id)) AS pauta_nombre,
    ( SELECT p.es_borrador FROM enex_pautas p WHERE p.id = fn_enex_pauta_de_programacion(pr.id)) AS pauta_borrador,
    ( SELECT count(*) AS count FROM enex_pauta_items it
          WHERE it.pauta_id = fn_enex_pauta_de_programacion(pr.id) AND it.activo) AS pauta_items,
    e.id AS ejecucion_id, e.estado, e.firma_mandante_url, e.firma_mandante_url IS NOT NULL AS cumplida,
    (pr.tipo_servicio <> 'obra_civil' AND EXISTS ( SELECT 1
           FROM enex_ejecuciones e2
             JOIN enex_programaciones p2 ON p2.id = e2.programacion_id
          WHERE p2.instalacion_id = pr.instalacion_id AND p2.tipo_servicio = pr.tipo_servicio AND p2.id <> pr.id AND (e2.estado = ANY (ARRAY['ejecutada'::text, 'cumplida'::text])) AND e2.fecha_ejecucion IS NOT NULL AND fn_enex_trimestre_key(e2.fecha_ejecucion, f.trimestre_ancla::integer) = fn_enex_trimestre_key(COALESCE(pr.fecha_programada, make_date(pr.periodo_anio, pr.periodo_mes, 15)), f.trimestre_ancla::integer) AND NOT i.es_comodin)) AS es_recobro,
    i.es_comodin, pr.origen, pr.por_reprogramar_at, pr.por_reprogramar_motivo
   FROM enex_programaciones pr
     JOIN enex_instalaciones i ON i.id = pr.instalacion_id
     JOIN enex_faenas f ON f.id = i.faena_id
     LEFT JOIN enex_ejecuciones e ON e.programacion_id = pr.id;

-- ── 4. Pauta del pintado epóxico ───────────────────────────────────────────
DO $$
DECLARE v_pauta uuid;
BEGIN
    INSERT INTO enex_pautas (codigo, nombre, tipo_servicio, aplica_tipos, linea, version, es_borrador, activo)
    VALUES ('PAUTA-OOCC-EPOXICO', 'Obra civil · Pintado de piso con pintura epóxica', 'obra_civil',
            ARRAY['obra_civil'], 'oocc', 1, false, true)
    ON CONFLICT (codigo) DO NOTHING;
    SELECT id INTO v_pauta FROM enex_pautas WHERE codigo = 'PAUTA-OOCC-EPOXICO';
    IF EXISTS (SELECT 1 FROM enex_pauta_items WHERE pauta_id = v_pauta) THEN RETURN; END IF;

    -- Bloque 0 = datos del día (se escriben; no piden foto).
    INSERT INTO enex_pauta_items (pauta_id, bloque, bloque_orden, orden, codigo, descripcion, periodicidad, tipo_campo, unidad, requiere_foto, obligatorio) VALUES
      (v_pauta, '0. Datos del día', 0, 1, 'DS.SECTOR',     'Sector pintado hoy (dentro del lugar)',       'requerimiento', 'texto',    NULL, false, false),
      (v_pauta, '0. Datos del día', 0, 2, 'DS.M2',         'Superficie trabajada hoy',                    'requerimiento', 'medicion', 'm²', false, true),
      (v_pauta, '0. Datos del día', 0, 3, 'DS.PINTURA',    'Pintura epóxica usada',                       'requerimiento', 'medicion', 'L',  false, false),
      (v_pauta, '0. Datos del día', 0, 4, 'DS.IMPRIMANTE', 'Imprimante / primer usado',                   'requerimiento', 'medicion', 'L',  false, false),
      (v_pauta, '0. Datos del día', 0, 5, 'DS.DILUYENTE',  'Diluyente usado',                             'requerimiento', 'medicion', 'L',  false, false),
      (v_pauta, '0. Datos del día', 0, 6, 'DS.PRODUCTO',   'Producto, marca, color y lote de la pintura', 'requerimiento', 'texto',    NULL, false, false);

    -- Bloque 1 = etapas: se marca lo trabajado en el día, con antes y después.
    INSERT INTO enex_pauta_items (pauta_id, bloque, bloque_orden, orden, codigo, descripcion, periodicidad, tipo_campo, requiere_foto, obligatorio) VALUES
      (v_pauta, '1. Pintado de piso epóxico', 1, 1, '1.1', 'Aislamiento, señalización y autorización del área (ESM)', 'requerimiento', 'ok_nook', true, false),
      (v_pauta, '1. Pintado de piso epóxico', 1, 2, '1.2', 'Limpieza y desengrase de la superficie',                   'requerimiento', 'ok_nook', true, false),
      (v_pauta, '1. Pintado de piso epóxico', 1, 3, '1.3', 'Preparación mecánica (lijado, desbaste o granallado)',     'requerimiento', 'ok_nook', true, false),
      (v_pauta, '1. Pintado de piso epóxico', 1, 4, '1.4', 'Reparación de fisuras, juntas y baches',                   'requerimiento', 'ok_nook', true, false),
      (v_pauta, '1. Pintado de piso epóxico', 1, 5, '1.5', 'Aplicación de imprimante',                                 'requerimiento', 'ok_nook', true, false),
      (v_pauta, '1. Pintado de piso epóxico', 1, 6, '1.6', 'Aplicación de primera capa epóxica',                       'requerimiento', 'ok_nook', true, false),
      (v_pauta, '1. Pintado de piso epóxico', 1, 7, '1.7', 'Aplicación de segunda capa / terminación',                 'requerimiento', 'ok_nook', true, false),
      (v_pauta, '1. Pintado de piso epóxico', 1, 8, '1.8', 'Demarcación de líneas y zonas (si aplica)',                'requerimiento', 'ok_nook', true, false),
      (v_pauta, '1. Pintado de piso epóxico', 1, 9, '1.9', 'Curado, retiro de señalización y entrega del área limpia', 'requerimiento', 'ok_nook', true, false);
END $$;

SELECT (SELECT count(*) FROM enex_pauta_items it JOIN enex_pautas p ON p.id = it.pauta_id WHERE p.codigo = 'PAUTA-OOCC-EPOXICO') AS items_pauta_oocc,
       (SELECT count(*) FROM v_enex_kpi_mensual) AS filas_kpi;
