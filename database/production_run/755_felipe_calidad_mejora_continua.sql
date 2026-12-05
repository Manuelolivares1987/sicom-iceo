-- ============================================================================
-- MIG755 · Felipe López deja de ser mecánico: encargado de Calidad y Mejora Continua
-- ============================================================================
-- Manuel (05-12-2026): «Como mecánico sí [sacarlo], él ahora es el encargado
-- de calidad y mejora continua».
--
-- · taller_tecnicos: activo = false → deja de salir en «¿Quién eres?» del
--   teléfono del mecánico y en las listas para asignar trabajo. Su historial
--   (relojes, cuadrillas, OT pasadas) queda intacto.
-- · prevencion_personal (ficha única, MIG754): cargo actualizado.
-- · Las OT abiertas que tenían su nombre como técnico NO se reasignan aquí:
--   las decide el jefe de taller (se listan en el aviso).
-- ============================================================================
BEGIN;

UPDATE taller_tecnicos
   SET activo = false,
       especialidad = 'CALIDAD',
       motivo_sin_bono = 'Encargado de Calidad y Mejora Continua desde 12-2026: no ejecuta mantención (MIG755).',
       updated_at = NOW()
 WHERE id = '1dbdc683-c70a-4c41-b617-7784f542704a';

UPDATE prevencion_personal
   SET cargo = 'Encargado de Calidad y Mejora Continua',
       updated_at = NOW()
 WHERE id = '70fbe1f1-d4d8-49b2-ae7f-5da7591ffab2';

DO $$ DECLARE v text; BEGIN
  SELECT string_agg(folio || ' (' || estado || ')', ', ' ORDER BY folio) INTO v
    FROM ordenes_trabajo
   WHERE tecnico_id = '1dbdc683-c70a-4c41-b617-7784f542704a'
     AND estado::text NOT IN ('cerrada','cancelada','ejecutada_ok','ejecutada_con_observaciones','no_ejecutada');
  RAISE NOTICE 'OT abiertas con Felipe como técnico (para reasignar): %', v;
END $$;

COMMIT;
