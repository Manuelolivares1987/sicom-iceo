-- ============================================================================
-- MIG754 · Felipe López: una sola ficha de prevención
-- ============================================================================
-- Manuel (05-12-2026): «Felipe es el mismo». Había dos fichas de la misma
-- persona en prevencion_personal:
--   · 70fbe1f1… COQUIMBO (MIG750, ligada a su usuario auditor_calidad, cargo
--     «Mecánico» por error)                                  → QUEDA
--   · 3f215063… CALAMA (esporádico, RUT provisorio PEND-CAL-05, con 6
--     requisitos Centinela vacíos)                           → se desactiva
-- La ficha ROMERAL «Felipe Santiago López Vega» (RUT real, psicosensotécnico
-- CMP) es OTRA persona y no se toca.
-- No se borra nada: los requisitos pasan a la ficha que queda y la de Calama
-- queda inactiva con la razón escrita.
-- ============================================================================
BEGIN;

DO $$
DECLARE
    v_queda  uuid := '70fbe1f1-d4d8-49b2-ae7f-5da7591ffab2';
    v_sale   uuid := '3f215063-a137-4d57-8c50-d422f0bb307c';
    v_n int;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM prevencion_personal WHERE id = v_queda AND activo)
       OR NOT EXISTS (SELECT 1 FROM prevencion_personal WHERE id = v_sale) THEN
        RAISE EXCEPTION 'Las fichas de Felipe no están como se esperaba';
    END IF;

    -- Requisitos (exámenes/cursos): se mueven los que la ficha que queda no tiene.
    UPDATE prevencion_examenes e SET personal_id = v_queda, updated_at = NOW()
     WHERE e.personal_id = v_sale
       AND NOT EXISTS (SELECT 1 FROM prevencion_examenes x WHERE x.personal_id = v_queda AND x.tipo_codigo = e.tipo_codigo);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RAISE NOTICE 'requisitos movidos: %', v_n;

    UPDATE prevencion_examen_historial        SET personal_id = v_queda WHERE personal_id = v_sale;
    UPDATE prevencion_epp_entregas            SET personal_id = v_queda WHERE personal_id = v_sale;
    UPDATE prevencion_inspeccion_personas     SET personal_id = v_queda WHERE personal_id = v_sale;
    UPDATE prevencion_inspeccion_desviaciones SET personal_id = v_queda WHERE personal_id = v_sale;

    UPDATE prevencion_personal
       SET cargo = 'Calidad (auditor)',
           observacion = 'Departamento de Calidad: trabaja en taller Coquimbo y libera a distancia los camiones de Calama. Falta el RUT real. (MIG754: una sola ficha)',
           updated_at = NOW()
     WHERE id = v_queda;

    UPDATE prevencion_personal
       SET activo = false,
           observacion = 'Ficha duplicada de Felipe López: se unió a la de Coquimbo (70fbe1f1…) el 05-12-2026 (MIG754).',
           updated_at = NOW()
     WHERE id = v_sale;
END $$;

COMMIT;
