-- ============================================================================
-- MIG741 · Spence noviembre 2026: registros de reprogramación firmados por ESM
-- ----------------------------------------------------------------------------
-- 03-12-2026, autorizado por Manuel. Fuente: AVANCE CALAMA/SPENCE.
--  · 02-11 Instalación Enaex (calib + mant): ya estaba (MIG678). Se adjunta el
--    papel firmado. Reprogramada al 18-11, NO se ha ejecutado al 03-12.
--  · 09-11 TK 120 SX (calib + mant): no estaba. Paro de camioneros; firmado por
--    Alejandro Campos, jefe de turno ESM. Manuel: se reprograma para diciembre
--    (fecha tentativa lunes 14-12, ajustable en la planificación).
--  · El WhatsApp de BHP del 14-11 (P1 isla 1 y 2) ya estaba cargado (MIG727).
-- Idempotente.
-- ============================================================================
DO $$
DECLARE
    v_base  TEXT := 'https://gvmaucxgjnrxvgleyklf.supabase.co/storage/v1/object/public/documentos/enex-reprogramaciones/spence-2026-11/';
    v_faena UUID := '24641529-00c1-465d-801e-48a6842778a2';
    v_inst  UUID := 'eaf37b97-8760-4640-b280-6324dd2a655c';
    v_desc  TEXT := 'Por contingencia de paro de camioneros en rutas, se hace difícil entregar el área para calibración '
                 || '(registro firmado por Alejandro Campos, jefe de turno ESM). Se reprograma para diciembre 2026.';
    r RECORD;
BEGIN
    -- 02-11 Enaex: papel firmado y datos del registro
    UPDATE enex_reprogramaciones
       SET pdf_url          = v_base || 'spe_20261102_reprog_enaex_firmado.pdf',
           tipo_activo      = 'petrolera',
           hora_ingreso     = '09:00',
           hora_original    = '09:00',
           tecnicos_pillado = 'Roberto Cáceres G. / Esteban Castillo / Iván',
           responsable      = 'operaciones_esm',
           descripcion      = 'Reprogramación: Enaex no puede realizar calibración y mantenimiento en el lugar por motivo '
                           || 'operacional de ellos (registro firmado por el técnico de Pillado y el responsable ESM). '
                           || 'Se reprograma después de la última programación de Spence.'
     WHERE programacion_id IN ('ab9f631c-5434-4bab-a16a-c8b8270f1752', 'e2c3df3c-1cfc-4b3d-91cf-6b21c96fcf0a');

    UPDATE enex_programaciones
       SET observacion = observacion || ' · No ejecutada al 03-12-2026'
     WHERE id IN ('ab9f631c-5434-4bab-a16a-c8b8270f1752', 'e2c3df3c-1cfc-4b3d-91cf-6b21c96fcf0a')
       AND observacion NOT LIKE '%No ejecutada al 03-12-2026%';

    -- 09-11 TK 120 SX: un registro por servicio + la programación pasa a diciembre
    FOR r IN SELECT * FROM (VALUES
        ('c0a8f1e2-5b7d-4e3a-9f21-741000000001'::uuid, '9a8e82c4-58b4-4bf2-9e13-efe60b23e942'::uuid, 'calibracion'),
        ('c0a8f1e2-5b7d-4e3a-9f21-741000000002'::uuid, 'db6072e0-fe6a-4ba1-b857-5dd38d65a3ed'::uuid, 'mantencion')
    ) AS t(id, prog, act) LOOP
        INSERT INTO enex_reprogramaciones (
            id, programacion_id, faena_id, instalacion_id, faena, instalacion, tipo_activo, actividad,
            hora_ingreso, supervisor_esm, tecnicos_pillado, fecha_original, semana, trimestre,
            responsable, causa, descripcion, nueva_fecha, pdf_url, created_at)
        VALUES (r.id, r.prog, v_faena, v_inst, 'Spence', 'TK 120 SX', 'petrolera', r.act,
            '11:30', 'Alejandro Campos (jefe de turno ESM)', 'Roberto Cáceres G.', '2026-11-09', '46', 'Oct-Dic 2026',
            'otro', 'otro', v_desc, '2026-12-14', v_base || 'spe_20261109_reprog_tk120sx_firmado.pdf', '2026-11-09')
        ON CONFLICT (id) DO NOTHING;

        -- Igual que rpc_enex_reprogramar: misma programación, nueva fecha.
        UPDATE enex_programaciones
           SET fecha_programada = '2026-12-14',
               observacion = 'Reprogramada a 14-12-2026 (fecha tentativa; original 09-11, paro de camioneros, registro ESM A. Campos)'
         WHERE id = r.prog AND fecha_programada = '2026-11-09';
    END LOOP;
END $$;
