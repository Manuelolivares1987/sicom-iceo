-- ============================================================================
-- SICOM-ICEO | 776 — Copiloto Prevención: la consulta queda registrada
--                   + ENEX: calibración en papel (foto como registro)
--                   + ENEX: pauta de mantenimiento EESS al formato del mandante
-- ============================================================================
-- 1) copiloto_sso_consultas no tenía política UPDATE: la ruta insertaba la
--    pregunta y al terminar el UPDATE (respuesta, tokens, duración, error)
--    quedaba en 0 filas sin error (RLS silencioso). Las 10 consultas en prod
--    estaban con respuesta NULL y no se podía saber qué pasó (10-12-2026,
--    «network error» al pedir el Anexo 1 del CEN-RG-GSS-009).
-- 2) El mandante exige la calibración en PAPEL. En las 3 pautas de calibración
--    se agrega el paso REG.PAPEL: la app, en vez de la pauta digital, pide la
--    foto de cada hoja del formato en papel y esa foto es el registro (va al
--    certificado PDF). Los ítems digitales no se tocan (el historial los usa).
-- 3) Pauta Mantenimiento EESS → bloques y textos de la OT MANTENIMIENTO
--    INTERMEDIO del mandante (ejemplo EDS Valle Amanda, OT 281901078).
-- destructivo-ok: UPDATE intencional que desactiva los ítems antiguos de la
-- pauta EESS (no se borran: las ejecuciones históricas los referencian).
-- ============================================================================

-- ── 1. Copiloto Prevención: UPDATE de la consulta propia ────────────────────
DROP POLICY IF EXISTS copiloto_sso_consultas_actualizar ON copiloto_sso_consultas;
CREATE POLICY copiloto_sso_consultas_actualizar ON copiloto_sso_consultas
  FOR UPDATE TO authenticated
  USING (usuario_id = auth.uid()) WITH CHECK (usuario_id = auth.uid());

-- ── 2. Calibración en papel ─────────────────────────────────────────────────
DO $$
DECLARE v_pauta RECORD;
BEGIN
  FOR v_pauta IN SELECT id, codigo FROM enex_pautas WHERE tipo_servicio = 'calibracion' AND activo
  LOOP
    IF NOT EXISTS (SELECT 1 FROM enex_pauta_items WHERE pauta_id = v_pauta.id AND codigo = 'REG.PAPEL') THEN
      INSERT INTO enex_pauta_items (pauta_id, bloque, bloque_orden, orden, codigo, descripcion, periodicidad, tipo_campo, requiere_foto, obligatorio)
      VALUES (v_pauta.id, '5. Registro de calibración en papel', 5, 1, 'REG.PAPEL',
              'Foto de la hoja de calibración en papel (completa, legible y firmada)', 'trimestral', 'ok_nook', true, true);
      RAISE NOTICE 'Pauta %: paso REG.PAPEL agregado', v_pauta.codigo;
    END IF;
  END LOOP;
END $$;

-- ── 3. Pauta Mantenimiento EESS → formato OT Mantenimiento Intermedio ───────
DO $$
DECLARE v_id uuid;
BEGIN
  SELECT id INTO v_id FROM enex_pautas WHERE codigo = 'PAUTA-MANT-EESS';
  IF v_id IS NULL THEN RAISE EXCEPTION 'No existe PAUTA-MANT-EESS'; END IF;
  IF EXISTS (SELECT 1 FROM enex_pauta_items WHERE pauta_id = v_id AND codigo = 'SUR.1' AND activo) THEN
    RAISE NOTICE 'PAUTA-MANT-EESS ya estaba en el formato nuevo'; RETURN;
  END IF;

  UPDATE enex_pauta_items SET activo = false WHERE pauta_id = v_id;

  INSERT INTO enex_pauta_items (pauta_id, bloque, bloque_orden, orden, codigo, descripcion, periodicidad, tipo_campo, requiere_foto, obligatorio) VALUES
    (v_id, '0. Datos del servicio', 0, 1, 'DS.MOTIVO',   'Motivo del llamado',                         'trimestral', 'texto', false, true),
    (v_id, '0. Datos del servicio', 0, 2, 'DS.HORA_INI', 'Hora inicio (hh:mm)',                        'trimestral', 'texto', false, true),
    (v_id, '0. Datos del servicio', 0, 3, 'DS.HORA_FIN', 'Hora término (hh:mm)',                       'trimestral', 'texto', false, true),
    (v_id, '0. Datos del servicio', 0, 4, 'DS.RUT_TEC',  'Técnico(s) ejecutor(es): RUT(s)',            'trimestral', 'texto', false, true),
    (v_id, '0. Datos del servicio', 0, 5, 'DS.MED_EQUIPO','Datos del medidor: equipo',                 'trimestral', 'texto', false, false),
    (v_id, '0. Datos del servicio', 0, 6, 'DS.MED_MARCA', 'Datos del medidor: marca',                  'trimestral', 'texto', false, false),
    (v_id, '0. Datos del servicio', 0, 7, 'DS.MED_SERIE', 'Datos del medidor: serie',                  'trimestral', 'texto', false, false),
    -- Surtidores EESS - equipo
    (v_id, '1. Surtidores EESS', 1, 1, 'SUR.1', 'Calibración según NCh 1486 (20 litros)',               'trimestral', 'ok_nook', false, true),
    (v_id, '1. Surtidores EESS', 1, 2, 'SUR.2', 'Revisión de correas con ajuste',                       'trimestral', 'ok_nook', false, true),
    (v_id, '1. Surtidores EESS', 1, 3, 'SUR.3', 'Limpieza de filtros',                                  'trimestral', 'ok_nook', false, true),
    (v_id, '1. Surtidores EESS', 1, 4, 'SUR.4', 'Revisión / apriete de anclajes del surtidor',          'trimestral', 'ok_nook', false, true),
    (v_id, '1. Surtidores EESS', 1, 5, 'SUR.5', 'Medición de continuidad de mangueras',                 'trimestral', 'ok_nook', false, true),
    (v_id, '1. Surtidores EESS', 1, 6, 'SUR.6', 'Revisión de funcionamiento de la palanca de arranque', 'trimestral', 'ok_nook', false, true),
    (v_id, '1. Surtidores EESS', 1, 7, 'SUR.7', 'Revisión y reparación de ductos y cajas eléctricas',   'trimestral', 'ok_nook', false, true),
    (v_id, '1. Surtidores EESS', 1, 8, 'SUR.8', 'Medición de caudal',                                   'trimestral', 'ok_nook', false, true),
    -- Bombas sumergibles
    (v_id, '2. Bombas sumergibles', 2, 1, 'BSU.1', 'Revisión del cabezal / eliminación de fugas',      'trimestral', 'ok_nook', false, true),
    (v_id, '2. Bombas sumergibles', 2, 2, 'BSU.2', 'Verificación del detector de fuga',                'trimestral', 'ok_nook', false, true),
    (v_id, '2. Bombas sumergibles', 2, 3, 'BSU.3', 'Limpieza a fondo de la línea de succión',          'trimestral', 'ok_nook', false, true),
    -- TKs enterrados
    (v_id, '3. Tanques enterrados', 3, 1, 'TKE.1', 'Revisión / eliminación de filtraciones de cámara', 'trimestral', 'ok_nook', false, true),
    (v_id, '3. Tanques enterrados', 3, 2, 'TKE.2', 'Revisión de funcionamiento de la válvula de sobrellenado', 'trimestral', 'ok_nook', false, true),
    (v_id, '3. Tanques enterrados', 3, 3, 'TKE.3', 'Limpieza de cámara',                               'trimestral', 'ok_nook', false, true),
    -- Tableros eléctricos
    (v_id, '4. Tableros eléctricos', 4, 1, 'TAB.1', 'Limpieza interior y exterior',                    'trimestral', 'ok_nook', false, true),
    (v_id, '4. Tableros eléctricos', 4, 2, 'TAB.2', 'Apriete de bornes de protectores',                'trimestral', 'ok_nook', false, true),
    (v_id, '4. Tableros eléctricos', 4, 3, 'TAB.3', 'Revisión de luces piloto',                        'trimestral', 'ok_nook', false, true),
    (v_id, '4. Tableros eléctricos', 4, 4, 'TAB.4', 'Revisión de parada de emergencia',                'trimestral', 'ok_nook', false, true),
    (v_id, '4. Tableros eléctricos', 4, 5, 'TAB.5', 'Mediciones de voltaje y amperaje',                'trimestral', 'ok_nook', false, true),
    (v_id, '4. Tableros eléctricos', 4, 6, 'TAB.6', 'Revisión / cambio de rótulos',                    'trimestral', 'ok_nook', false, true),
    (v_id, '4. Tableros eléctricos', 4, 7, 'TAB.7', 'Revisión de la estructura del gabinete',          'trimestral', 'ok_nook', false, true),
    (v_id, '4. Tableros eléctricos', 4, 8, 'TAB.8', 'Revisión de protectores diferenciales',           'trimestral', 'ok_nook', false, true),
    (v_id, '4. Tableros eléctricos', 4, 9, 'TAB.9', 'Verificación de existencia de planos unilineales','trimestral', 'ok_nook', false, true),
    -- Instalación eléctrica / carretes / luminaria
    (v_id, '5. Instalación eléctrica', 5, 1, 'IEL.1', 'Revisión de compuestos de sellos',              'trimestral', 'ok_nook', false, true),
    (v_id, '6. Carretes cables a tierra', 6, 1, 'CAR.1', 'Mantenimiento de carretes de cable a tierra','trimestral', 'ok_nook', false, true),
    (v_id, '7. Luminaria', 7, 1, 'LUM.1', 'Revisar luminaria de la estación',                          'trimestral', 'ok_nook', false, true),
    -- Lo que ya se revisaba y el formato no trae: se conserva aparte
    (v_id, '8. Pistolas y mangueras', 8, 1, 'PIS.1', 'Pistolas: cuerpo sin grietas, gatillo/traba y corte automático operativos', 'trimestral', 'ok_nook', false, false),
    (v_id, '8. Pistolas y mangueras', 8, 2, 'PIS.2', 'Mangueras sin cortes/ampollas, swivel y breakaway en buen estado',          'trimestral', 'ok_nook', false, false),
    (v_id, '8. Pistolas y mangueras', 8, 3, 'PIS.3', 'Display, teclado y totalizadores del surtidor',                             'trimestral', 'ok_nook', false, false),
    -- Imágenes del formato
    (v_id, '9. Registro fotográfico', 9, 1, 'FOT.1', 'Foto de trabajos 1', 'trimestral', 'ok_nook', true, true),
    (v_id, '9. Registro fotográfico', 9, 2, 'FOT.2', 'Foto de trabajos 2', 'trimestral', 'ok_nook', true, false);
  RAISE NOTICE 'PAUTA-MANT-EESS reconstruida al formato OT Mantenimiento Intermedio (38 ítems)';
END $$;

DO $$ BEGIN RAISE NOTICE 'MIG776 OK'; END $$;
