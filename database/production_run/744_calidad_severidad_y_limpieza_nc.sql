-- =============================================================================
-- MIG744 — Severidad de 3 niveles confirmada por Calidad, limpieza de NC por
--          equipo y fin del chequeo cruzado automático
-- -----------------------------------------------------------------------------
-- Decisiones de Manuel (05-12-2026, Departamento de Control de Calidad):
--
-- 1. Severidad: Crítica / Mayor / Menor, con regla por sistema. El mecánico (o
--    el sistema) propone; Calidad confirma. Lo crítico nunca se difiere.
--    Se guardan en la columna existente: critica = Crítica, alta = Mayor,
--    media = Menor. 'baja' se funde en Menor (eran 2 NC).
--    Línea base: 321 de 329 NC estaban en 'media' → la severidad no servía.
--
-- 2. NC antiguas (198 abiertas con más de 30 días): Calidad las limpia por
--    patente, en lote: confirmar severidad, cerrar con nota, diferir con plazo
--    (MEL) o archivar con motivo (deshacible, rpc_archivar).
--
-- 3. Chequeo cruzado de fin de turno: se APAGA el generador automático (81
--    pendientes, 0 verificados en 3 meses) y se anulan los pendientes. Lo
--    reemplazan los puntos de retención en trabajos críticos (migración aparte).
-- =============================================================================

-- 1. Columnas de confirmación --------------------------------------------------
ALTER TABLE no_conformidades
    ADD COLUMN IF NOT EXISTS severidad_propuesta      VARCHAR(20),
    ADD COLUMN IF NOT EXISTS severidad_confirmada     BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS severidad_confirmada_por UUID REFERENCES usuarios_perfil(id),
    ADD COLUMN IF NOT EXISTS severidad_confirmada_at  TIMESTAMPTZ;

-- 'baja' se funde en Menor ('media'). Se recuerda lo que había.
UPDATE no_conformidades SET severidad_propuesta = severidad WHERE severidad_propuesta IS NULL;
UPDATE no_conformidades SET severidad = 'media' WHERE severidad = 'baja';

-- 2. Regla por sistema: qué se propone como Crítica ------------------------------
-- Frenos, dirección, combustible (fuga/derrame/sobrellenado/antiestático),
-- estructura (chasis, fisura, quinta rueda, tornamesa), seguridad del operador
-- (parada de emergencia, extintor, cinturón) y neumático dañado.
CREATE OR REPLACE FUNCTION public.fn_nc_es_sistema_critico(p_texto text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
    SELECT COALESCE(p_texto, '') ~* (
        '(freno|frenos|frenado|balata|pastilla de freno|direcci[oó]n|'
     || 'fuga de combustible|fuga combustible|derrame|sobrellenado|antiest[aá]tic|'
     || 'chasis|fisura|quinta rueda|tornamesa|'
     || 'parada de emergencia|paro de emergencia|extintor|cintur[oó]n|'
     || 'neum[aá]tico (cortado|da[ñn]ado|reventado)|corte en neum[aá]tico)'
    );
$function$;

CREATE OR REPLACE FUNCTION public.fn_nc_proponer_severidad()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.severidad_propuesta := COALESCE(NEW.severidad_propuesta, NEW.severidad);
        IF NEW.severidad IS NULL OR NEW.severidad = 'baja' THEN
            NEW.severidad := 'media';
        END IF;
        IF NEW.severidad <> 'critica' AND fn_nc_es_sistema_critico(NEW.descripcion) THEN
            NEW.severidad := 'critica';
        END IF;
        NEW.severidad_confirmada := COALESCE(NEW.severidad_confirmada, false);
    ELSIF NEW.severidad = 'baja' THEN
        NEW.severidad := 'media';
    END IF;
    -- Lo crítico nunca es diferible.
    IF NEW.severidad = 'critica' THEN
        NEW.diferible := false;
    END IF;
    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_nc_proponer_severidad ON no_conformidades;
CREATE TRIGGER trg_nc_proponer_severidad
    BEFORE INSERT OR UPDATE OF severidad, diferible ON no_conformidades
    FOR EACH ROW EXECUTE FUNCTION fn_nc_proponer_severidad();

-- Las NC abiertas de hoy reciben la misma propuesta (sin confirmar).
UPDATE no_conformidades
   SET severidad = 'critica'
 WHERE NOT resuelto AND archivado_at IS NULL
   AND severidad <> 'critica'
   AND fn_nc_es_sistema_critico(descripcion);

-- 3. Calidad puede archivar NC (además de los roles que ya podían) -------------
-- (se reescribe fn_archivable_config agregando auditor_calidad a no_conformidades;
--  ver bloque generado al final del archivo)

-- 4. Gestión en lote por Calidad -------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_calidad_nc_gestionar(
    p_ids uuid[], p_accion text, p_severidad text DEFAULT NULL, p_nota text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_user UUID := auth.uid();
    v_rol  TEXT := fn_user_rol();
    v_nota TEXT := NULLIF(btrim(COALESCE(p_nota, '')), '');
    v_n    INT := 0;
    v_nc   RECORD;
    v_r    JSONB;
BEGIN
    IF v_user IS NULL THEN RAISE EXCEPTION 'No autenticado.'; END IF;
    IF v_rol NOT IN ('auditor_calidad', 'administrador') THEN
        RAISE EXCEPTION 'Solo Calidad gestiona las NC desde esta pantalla (rol: %).', v_rol USING ERRCODE = '42501';
    END IF;
    IF p_ids IS NULL OR array_length(p_ids, 1) IS NULL THEN
        RAISE EXCEPTION 'No seleccionó ninguna NC.';
    END IF;

    IF p_accion = 'severidad' THEN
        IF p_severidad NOT IN ('critica', 'alta', 'media') THEN
            RAISE EXCEPTION 'Severidad inválida: % (use Crítica, Mayor o Menor).', p_severidad;
        END IF;
        UPDATE no_conformidades
           SET severidad = p_severidad,
               severidad_confirmada = true,
               severidad_confirmada_por = v_user,
               severidad_confirmada_at = NOW(),
               updated_at = NOW()
         WHERE id = ANY (p_ids);
        GET DIAGNOSTICS v_n = ROW_COUNT;

    ELSIF p_accion = 'cerrar' THEN
        IF v_nota IS NULL OR length(v_nota) < 5 THEN
            RAISE EXCEPTION 'Para cerrar, escriba qué se verificó o por qué se cierra.';
        END IF;
        UPDATE no_conformidades
           SET resuelto = true,
               resuelto_en = NOW(),
               resuelto_por = v_user,
               estado_planificacion = 'resuelta',
               accion_correctiva = CASE WHEN COALESCE(accion_correctiva, '') = '' THEN v_nota
                                        ELSE accion_correctiva || ' · ' || v_nota END,
               updated_at = NOW()
         WHERE id = ANY (p_ids) AND NOT resuelto;
        GET DIAGNOSTICS v_n = ROW_COUNT;

    ELSIF p_accion = 'diferir' THEN
        IF v_nota IS NULL OR length(v_nota) < 5 THEN
            RAISE EXCEPTION 'Para diferir, escriba el motivo.';
        END IF;
        IF EXISTS (SELECT 1 FROM no_conformidades WHERE id = ANY (p_ids) AND severidad = 'critica') THEN
            RAISE EXCEPTION 'Hay NC Críticas en la selección: lo crítico no se difiere.';
        END IF;
        FOR v_nc IN SELECT * FROM no_conformidades
                     WHERE id = ANY (p_ids) AND NOT resuelto
                       AND NOT EXISTS (SELECT 1 FROM items_diferidos d
                                        WHERE d.no_conformidad_id = no_conformidades.id
                                          AND d.estado = 'pendiente') LOOP
            v_r := fn_diferir_item(v_nc.activo_id, v_nc.descripcion, NULL, v_nc.severidad,
                                   false, v_nota, 'manual', v_nc.ot_id, NULL, NULL);
            UPDATE items_diferidos SET no_conformidad_id = v_nc.id WHERE id = (v_r->>'item_id')::uuid;
            UPDATE no_conformidades
               SET diferible = true, severidad_confirmada = true,
                   severidad_confirmada_por = COALESCE(severidad_confirmada_por, v_user),
                   severidad_confirmada_at = COALESCE(severidad_confirmada_at, NOW()),
                   updated_at = NOW()
             WHERE id = v_nc.id;
            v_n := v_n + 1;
        END LOOP;

    ELSIF p_accion = 'archivar' THEN
        IF v_nota IS NULL OR length(v_nota) < 5 THEN
            RAISE EXCEPTION 'Para archivar, escriba el motivo.';
        END IF;
        v_r := rpc_archivar('no_conformidades', p_ids, v_nota);
        RETURN jsonb_build_object('accion', p_accion, 'n', array_length(p_ids, 1), 'lote', v_r);

    ELSE
        RAISE EXCEPTION 'Acción desconocida: %', p_accion;
    END IF;

    RETURN jsonb_build_object('accion', p_accion, 'n', v_n);
END;
$function$;
GRANT EXECUTE ON FUNCTION public.rpc_calidad_nc_gestionar(uuid[], text, text, text) TO authenticated;

-- 5. Vistas para la pantalla de Calidad ------------------------------------------
CREATE OR REPLACE VIEW public.v_calidad_nc_abiertas AS
SELECT nc.id, nc.activo_id, COALESCE(a.patente, a.codigo) AS patente, a.nombre AS equipo,
       nc.descripcion, nc.severidad, nc.severidad_propuesta, nc.severidad_confirmada,
       nc.origen, nc.estado_planificacion, nc.foto_url, nc.diferible,
       nc.created_at, (CURRENT_DATE - nc.created_at::date) AS dias_abierta,
       nc.ot_id, o.folio AS ot_folio, nc.plan_ot_id, po.folio AS plan_ot_folio,
       EXISTS (SELECT 1 FROM items_diferidos d WHERE d.no_conformidad_id = nc.id AND d.estado = 'pendiente') AS diferida
  FROM no_conformidades nc
  JOIN activos a ON a.id = nc.activo_id
  LEFT JOIN ordenes_trabajo o ON o.id = nc.ot_id
  LEFT JOIN ordenes_trabajo po ON po.id = nc.plan_ot_id
 WHERE NOT nc.resuelto AND nc.archivado_at IS NULL
   AND COALESCE(nc.estado_planificacion, '') <> 'descartada';
GRANT SELECT ON public.v_calidad_nc_abiertas TO authenticated;

CREATE OR REPLACE VIEW public.v_calidad_nc_por_equipo AS
SELECT activo_id, patente, equipo,
       count(*)                                         AS abiertas,
       count(*) FILTER (WHERE dias_abierta > 30)        AS mas_30d,
       count(*) FILTER (WHERE severidad = 'critica')    AS criticas,
       count(*) FILTER (WHERE NOT severidad_confirmada) AS sin_confirmar,
       count(*) FILTER (WHERE diferida)                 AS diferidas,
       max(dias_abierta)                                AS max_dias,
       max(created_at)                                  AS ultima
  FROM v_calidad_nc_abiertas
 GROUP BY activo_id, patente, equipo;
GRANT SELECT ON public.v_calidad_nc_por_equipo TO authenticated;

-- 6. Fin del chequeo cruzado automático -------------------------------------------
ALTER TABLE taller_ot_ejecucion_eventos DISABLE TRIGGER trg_auto_chequeo_cruzado;

UPDATE taller_chequeos_cruzados
   SET estado = 'anulado',
       observaciones = COALESCE(observaciones || ' · ', '')
                    || 'Anulado por MIG744 (05-12-2026): el chequeo cruzado automático se '
                    || 'reemplaza por puntos de retención de Calidad en trabajos críticos.'
 WHERE estado = 'pendiente';

-- 7. fn_archivable_config: auditor_calidad puede archivar NC (definicion viva + 1 rol)
CREATE OR REPLACE FUNCTION public.fn_archivable_config(p_entidad text)
 RETURNS TABLE(tabla text, roles text[])
 LANGUAGE sql
 IMMUTABLE
AS $function$
  -- Sólo las dos columnas de la firma: con SELECT * salían tres y Postgres
  -- rechaza la función entera.
  SELECT t.tabla, t.roles FROM (VALUES
    ('no_conformidades',        'no_conformidades',        ARRAY['administrador','subgerente_operaciones','jefe_mantenimiento','planificador','auditor_calidad']),
    ('ordenes_trabajo',         'ordenes_trabajo',         ARRAY['administrador','subgerente_operaciones','jefe_mantenimiento','planificador']),
    ('bodega_tickets',          'bodega_tickets',          ARRAY['administrador','subgerente_operaciones','bodeguero','jefe_mantenimiento']),
    ('ot_recursos_solicitados', 'ot_recursos_solicitados', ARRAY['administrador','subgerente_operaciones','jefe_mantenimiento','planificador']),
    ('checklist_v2_instance',   'checklist_v2_instance',   ARRAY['administrador','subgerente_operaciones','jefe_mantenimiento'])
  ) AS t(entidad, tabla, roles)
  WHERE t.entidad = p_entidad;
$function$;
