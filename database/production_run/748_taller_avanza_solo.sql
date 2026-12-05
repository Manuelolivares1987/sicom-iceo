-- ============================================================================
-- MIG748 · El taller avanza solo: NC que se cierran y trabajos que se liberan
-- ============================================================================
--
-- LO QUE PIDIÓ MANUEL (05-12-2026)
-- «El jefe de taller sabe poco de tecnología… y los mecánicos tampoco.
-- Necesito flujos claros, de fácil análisis y que todo sea fácil e intuitivo».
--
-- DOS REGLAS OCULTAS QUE SE VAN
--
-- 1. La NC nunca pasaba a «resuelta». Se planificaba en una OT, la OT se
--    cerraba, y la NC seguía «planificada» para siempre: 48 vigentes colgadas
--    de OT cerradas y 0 resueltas por el flujo normal. El contador de la
--    bandeja mentía y el jefe dejó de creerle.
--    AHORA: al cerrar la OT, sus NC quedan resueltas con la nota «Se cerró con
--    la OT …». Si el cierre fue con pendientes y espera al jefe
--    (cierre_validacion_estado = 'por_validar'), las NC esperan esa
--    validación; si el jefe lo devuelve, siguen abiertas.
--
-- 2. «Liberar a ejecución». El jefe asignaba el trabajo en el plan, pero el
--    mecánico no lo veía en su teléfono hasta que alguien tocaba un botón
--    perdido entre doce. Y al mecánico se le pedía «libérala desde el Plan
--    Taller», cosa que no puede hacer.
--    AHORA: apenas la jornada del plan tiene mecánico (técnico, cuenta o
--    cuadrilla), la OT queda liberada. El botón sigue existiendo, pero ya no
--    hace falta acordarse de él.
-- ============================================================================

BEGIN;

-- ── 1. La NC se resuelve con su OT ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION fn_nc_resolver_por_ot(p_ot_id uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_folio text; v_n integer;
BEGIN
    SELECT folio INTO v_folio FROM ordenes_trabajo WHERE id = p_ot_id;
    UPDATE no_conformidades
       SET resuelto = true,
           resuelto_en = NOW(),
           resuelto_por = COALESCE(resuelto_por, auth.uid()),
           estado_planificacion = 'resuelta',
           accion_correctiva = CASE
               WHEN COALESCE(accion_correctiva, '') = '' THEN 'Se cerró con la OT ' || COALESCE(v_folio, '')
               ELSE accion_correctiva END,
           updated_at = NOW()
     WHERE plan_ot_id = p_ot_id
       AND NOT resuelto
       AND estado_planificacion NOT IN ('resuelta', 'descartada');
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RETURN v_n;
END $$;

CREATE OR REPLACE FUNCTION fn_trg_nc_resuelve_con_ot()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NEW.estado::text = 'cerrada'
       AND COALESCE(NEW.cierre_validacion_estado, '') NOT IN ('por_validar', 'rechazado')
       AND (OLD.estado::text IS DISTINCT FROM 'cerrada'
            OR OLD.cierre_validacion_estado IS DISTINCT FROM NEW.cierre_validacion_estado) THEN
        BEGIN
            PERFORM fn_nc_resolver_por_ot(NEW.id);
        EXCEPTION WHEN OTHERS THEN
            RAISE WARNING 'MIG748: no se pudieron resolver las NC de la OT %: %', NEW.id, SQLERRM;
        END;
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_nc_resuelve_con_ot ON ordenes_trabajo;
CREATE TRIGGER trg_nc_resuelve_con_ot
    AFTER UPDATE OF estado, cierre_validacion_estado ON ordenes_trabajo
    FOR EACH ROW EXECUTE FUNCTION fn_trg_nc_resuelve_con_ot();

-- Las que ya estaban colgadas de una OT cerrada (vigentes y archivadas).
SELECT fn_nc_resolver_por_ot(o.id)
  FROM ordenes_trabajo o
 WHERE o.estado::text = 'cerrada'
   AND COALESCE(o.cierre_validacion_estado, '') NOT IN ('por_validar', 'rechazado')
   AND EXISTS (SELECT 1 FROM no_conformidades n
                WHERE n.plan_ot_id = o.id AND NOT n.resuelto
                  AND n.estado_planificacion NOT IN ('resuelta', 'descartada'));

-- ── 2. El trabajo se libera solo al tener mecánico ─────────────────────────
CREATE OR REPLACE FUNCTION fn_taller_liberar_auto(p_ot_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF p_ot_id IS NULL THEN RETURN; END IF;
    PERFORM fn_taller_sync_personal_ot(p_ot_id);
    UPDATE ordenes_trabajo
       SET preparacion_ok_at = NOW(),
           preparacion_ok_por = COALESCE(auth.uid(), preparacion_ok_por),
           estado = CASE WHEN estado::text = 'creada' AND responsable_id IS NOT NULL
                         THEN 'asignada' ELSE estado END,
           updated_at = NOW()
     WHERE id = p_ot_id
       AND preparacion_ok_at IS NULL
       AND estado::text IN ('creada', 'asignada', 'pausada');
END $$;

CREATE OR REPLACE FUNCTION fn_trg_plan_libera_ot()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NEW.ot_id IS NOT NULL
       AND (NEW.tecnico_id IS NOT NULL OR NEW.responsable_id IS NOT NULL
            OR NULLIF(TRIM(NEW.cuadrilla), '') IS NOT NULL) THEN
        BEGIN
            PERFORM fn_taller_liberar_auto(NEW.ot_id);
        EXCEPTION WHEN OTHERS THEN
            RAISE WARNING 'MIG748: no se pudo liberar la OT %: %', NEW.ot_id, SQLERRM;
        END;
    END IF;
    RETURN NEW;
END $$;

-- Corre DESPUÉS de trg_plan_sync_personal_ot (orden alfabético: «plan_l» < «plan_s»
-- no sirve), así que la función sincroniza el personal ella misma.
DROP TRIGGER IF EXISTS trg_plan_zz_libera_ot ON taller_plan_semanal_ots;
CREATE TRIGGER trg_plan_zz_libera_ot
    AFTER INSERT OR UPDATE OF tecnico_id, responsable_id, cuadrilla, ot_id ON taller_plan_semanal_ots
    FOR EACH ROW EXECUTE FUNCTION fn_trg_plan_libera_ot();

-- Las que hoy esperan el botón: solo lo planificado en las últimas 2 semanas.
-- Lo viejo (OTs de julio-agosto con una cuadrilla escrita) NO se suelta de
-- golpe al teléfono del mecánico: eso es limpieza aparte.
SELECT fn_taller_liberar_auto(x.ot_id)
  FROM (SELECT DISTINCT p.ot_id
          FROM taller_plan_semanal_ots p
          JOIN ordenes_trabajo o ON o.id = p.ot_id
         WHERE o.preparacion_ok_at IS NULL
           AND o.estado::text IN ('creada', 'asignada')
           AND p.updated_at > NOW() - INTERVAL '14 days'
           AND (p.tecnico_id IS NOT NULL OR p.responsable_id IS NOT NULL
                OR NULLIF(TRIM(p.cuadrilla), '') IS NOT NULL)) x;

SELECT json_build_object(
  'nc_colgadas_de_ot_cerrada', (SELECT count(*) FROM no_conformidades n JOIN ordenes_trabajo o ON o.id = n.plan_ot_id
                                 WHERE o.estado::text = 'cerrada' AND NOT n.resuelto
                                   AND n.estado_planificacion NOT IN ('resuelta','descartada')),
  'nc_resueltas', (SELECT count(*) FROM no_conformidades WHERE estado_planificacion = 'resuelta'),
  'ots_por_liberar', (SELECT count(DISTINCT p.ot_id) FROM taller_plan_semanal_ots p JOIN ordenes_trabajo o ON o.id = p.ot_id
                       WHERE o.preparacion_ok_at IS NULL AND o.estado::text IN ('creada','asignada')
                         AND (p.tecnico_id IS NOT NULL OR p.responsable_id IS NOT NULL
                              OR NULLIF(TRIM(p.cuadrilla), '') IS NOT NULL))
) AS resultado;

COMMIT;
