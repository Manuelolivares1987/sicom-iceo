-- ============================================================================
-- SICOM-ICEO | 739 — Lomas Bayas Lubricantes: avance 23-11 al 03-12-2026
--                    (respaldo desde informes de terreno y WhatsApp)
-- ============================================================================
-- Manuel dejó en Desktop/Informes 03-12-2026 (revisar y enviar)/AVANCE CALAMA
-- el informe de avance de Calama («Avance calama.docx»), el informe Report&Run
-- de Felipe López (doc 36) y los zips de fotos de WhatsApp enviados por
-- Roberto Cáceres, y autorizó cargarlos (03-12). Van sobre las programaciones
-- que ya existían en el plan semanal de LB_LUB:
--   · 23-11 Truck Shop Lomas 2 - Microfiltrado  (Felipe López, 23 y 24-11)
--   · 01-12 Truck Shop Lomas 2 - Rack 1, 2 y 3   (Roberto Cáceres)
--   · 02-12 Truck Shop Lomas 1 - Microfiltrado   (Roberto Cáceres)
--   · 03-12 Truck Shop Lomas 1 - Rack 1          (Roberto Cáceres)
-- El Rack 2 de Lomas 1 (03-12) ya lo registró Roberto en la app; no se toca.
-- Los racks de Lomas 2 programados el 25-11 NO se tocan: no se hicieron por
-- la detención de ESM ordenada por Lomas Bayas (decisión de Manuel si se
-- justifican); el trabajo se hizo el 01-12.
--
-- Criterio (igual que MIG525/584): se registra solo lo que dicen los informes
-- y muestran las fotos. Estado 'ejecutada'; pasa a 'cumplida' cuando ESM firme.
-- Las fotos de WhatsApp no vienen en antes/después: van como registro
-- fotográfico. Las 31 del 01-12 se reparten entre los 3 racks por pedido de
-- Manuel (1-10 Rack 1, 11-20 Rack 2, 21-31 Rack 3, en el orden del envío).
-- Fotos en storage (subidas 03-12 por la sesión de Manuel):
--   evidencias-verificacion/enex/2026-11/23-lomas2-microfiltrado/001..017
--   evidencias-verificacion/enex/2026-12/01-lomas2-racks/001..031
--   evidencias-verificacion/enex/2026-12/02-lomas1-microfiltrado/001..042
--   evidencias-verificacion/enex/2026-12/03-lomas1-rack1/001..015
-- ADITIVA e IDEMPOTENTE (si la programación ya tiene ejecución, no se toca).
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION pg_temp.fn_url(p_dir TEXT, VARIADIC p_n INT[]) RETURNS JSONB AS $$
    SELECT COALESCE(jsonb_agg(
        'https://gvmaucxgjnrxvgleyklf.supabase.co/storage/v1/object/public/evidencias-verificacion/enex/'
        || p_dir || '/' || lpad(n::text, 3, '0') || '.jpg' ORDER BY ord), '[]'::jsonb)
      FROM unnest(p_n) WITH ORDINALITY AS t(n, ord);
$$ LANGUAGE sql;

CREATE OR REPLACE FUNCTION pg_temp.fn_rango(p_dir TEXT, p_desde INT, p_hasta INT) RETURNS TEXT[] AS $$
    SELECT ARRAY(SELECT 'https://gvmaucxgjnrxvgleyklf.supabase.co/storage/v1/object/public/evidencias-verificacion/enex/'
                        || p_dir || '/' || lpad(g::text, 3, '0') || '.jpg' FROM generate_series(p_desde, p_hasta) g);
$$ LANGUAGE sql;

CREATE OR REPLACE FUNCTION pg_temp.fn_ejec(p_inst TEXT, p_fecha_prog DATE, p_fecha DATE, p_tec TEXT,
                                          p_obs TEXT, p_evid TEXT[]) RETURNS UUID AS $$
DECLARE v_inst UUID; v_prog UUID; v_pauta UUID; v_ejec UUID;
BEGIN
    SELECT i.id INTO v_inst FROM enex_instalaciones i JOIN enex_faenas f ON f.id = i.faena_id
     WHERE f.codigo = 'LB_LUB' AND i.nombre = p_inst AND i.activo;
    IF v_inst IS NULL THEN RAISE EXCEPTION 'No existe la instalación activa % en LB_LUB', p_inst; END IF;
    SELECT id INTO v_prog FROM enex_programaciones
     WHERE instalacion_id = v_inst AND fecha_programada = p_fecha_prog AND tipo_servicio = 'mantencion'
     ORDER BY created_at LIMIT 1;
    IF v_prog IS NULL THEN RAISE EXCEPTION 'No hay programación del % para %', p_fecha_prog, p_inst; END IF;
    IF EXISTS (SELECT 1 FROM enex_ejecuciones WHERE programacion_id = v_prog) THEN
        RAISE NOTICE '% · % — ya tenía ejecución, no se toca', p_fecha_prog, p_inst;
        RETURN NULL;
    END IF;
    SELECT id INTO v_pauta FROM enex_pautas WHERE codigo = 'PAUTA-LUB';
    INSERT INTO enex_ejecuciones (programacion_id, pauta_id, estado, fecha_ejecucion, tecnico_nombre, observacion, evidencia_urls)
    VALUES (v_prog, v_pauta, 'ejecutada', p_fecha, p_tec, p_obs, NULLIF(p_evid, '{}'::text[]))
    RETURNING id INTO v_ejec;
    RAISE NOTICE '% · % — ejecución % creada', p_fecha_prog, p_inst, v_ejec;
    RETURN v_ejec;
END $$ LANGUAGE plpgsql;

-- p_per: 'trimestral' o 'requerimiento' (el código no es único en la pauta).
CREATE OR REPLACE FUNCTION pg_temp.fn_item(p_ejec UUID, p_cod TEXT, p_per TEXT, p_res TEXT, p_obs TEXT,
                                          p_antes JSONB DEFAULT '[]'::jsonb, p_desp JSONB DEFAULT '[]'::jsonb) RETURNS VOID AS $$
DECLARE v_item UUID;
BEGIN
    SELECT pi.id INTO v_item FROM enex_pauta_items pi JOIN enex_pautas p ON p.id = pi.pauta_id
     WHERE p.codigo = 'PAUTA-LUB' AND pi.codigo = p_cod AND pi.periodicidad = p_per AND pi.activo LIMIT 1;
    IF v_item IS NULL THEN RAISE EXCEPTION 'No existe el ítem % (%)', p_cod, p_per; END IF;
    INSERT INTO enex_ejecucion_items (ejecucion_id, pauta_item_id, resultado, observacion, fotos_antes, fotos_despues)
    VALUES (p_ejec, v_item, p_res, p_obs, p_antes, p_desp);
END $$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION pg_temp.fn_req(p_ejec UUID, p_prio TEXT, p_titulo TEXT, p_desc TEXT) RETURNS VOID AS $$
DECLARE v_orden INT;
BEGIN
    SELECT COALESCE(MAX(orden), 0) + 1 INTO v_orden FROM enex_requerimientos WHERE ejecucion_id = p_ejec;
    INSERT INTO enex_requerimientos (ejecucion_id, tipo, prioridad, titulo, descripcion, orden)
    VALUES (p_ejec, 'requerimiento', p_prio, p_titulo, p_desc, v_orden);
END $$ LANGUAGE plpgsql;

DO $mig$
DECLARE v UUID; d TEXT;
BEGIN
    -- ════ 23 y 24-11 · Truck Shop Lomas 2 - Microfiltrado · Felipe López Vega ════
    d := '2026-11/23-lomas2-microfiltrado';
    v := pg_temp.fn_ejec('Truck Shop Lomas 2 - Microfiltrado', DATE '2026-11-23', DATE '2026-11-23', 'Felipe López Vega',
        'Mantención trimestral (Oct-Dic 2026) registrada como respaldo desde el informe técnico de Felipe López Vega (Report&Run doc 36, emitido el 30-11). Lunes 23-11: instalaciones exteriores (bocatomas de carga, bandejas porta mangueras, mangueras y tuberías hasta la sala de trasvasije, TK de refrigerante y TK de aceite residual). Martes 24-11: sala de microfiltrado (instrumentación y control, mantención mecánica y eléctrica); se detectaron fugas de aceite clase 2 en acoples de tuberías de 15W-40 y HD10 y se reapretaron todos los acoples de la sala, con limpieza de piso, pretil interior, cañerías y llaves de paso. Tablero eléctrico revisado solo por fuera: no se pudo abrir por falta de eléctrico de Lomas Bayas, por lo que 4.4, 4.6 y 4.7 quedan pendientes. Los racks 1, 2 y 3 programados para el 25-11 no se realizaron por la detención de los trabajos de ESM ordenada por Lomas Bayas.',
        pg_temp.fn_rango(d, 1, 1));
    IF v IS NOT NULL THEN
        PERFORM pg_temp.fn_item(v, 'DS.MOTIVO', 'trimestral', NULL, 'Mantención trimestral Oct-Dic 2026: instalaciones exteriores (23-11) y sala de microfiltrado (24-11) del Truck Shop Lomas 2.');
        PERFORM pg_temp.fn_item(v, '1.1', 'trimestral', 'ok',
            'Limpieza de bandejas de soporte de tuberías y mangueras, retiro de residuos de lubricante y limpieza de mangueras, tuberías y acoples hasta la sala de trasvasije.',
            pg_temp.fn_url(d, 3, 4), pg_temp.fn_url(d, 7, 17));
        PERFORM pg_temp.fn_item(v, '1.3', 'trimestral', 'ok',
            'Limpieza de bocatomas de carga de lubricantes y del punto de conexión con la sala de trasvasije (acoples, mangueras y pretil de los acoples).',
            pg_temp.fn_url(d, 2, 5), pg_temp.fn_url(d, 6, 8));
        PERFORM pg_temp.fn_item(v, '3.8', 'trimestral', 'ok',
            'Revisión del TK de refrigerante usado (5.000 L) y limpieza del pretil interior: se retiraron guantes, paños y papeles.',
            '[]'::jsonb, pg_temp.fn_url(d, 9, 10));
        PERFORM pg_temp.fn_item(v, '3.9', 'trimestral', 'no_ok',
            'TK de aceite usado (20.000 L): el pretil tiene residuos de aceite en su interior y requiere limpieza con equipo de absorción.',
            pg_temp.fn_url(d, 11, 12));
        PERFORM pg_temp.fn_item(v, '2.4', 'trimestral', 'ok', 'Manómetros de medición en buen estado.', '[]'::jsonb, pg_temp.fn_url(d, 15));
        PERFORM pg_temp.fn_item(v, '2.5', 'trimestral', 'ok', 'Sensores de temperatura en buen estado.');
        PERFORM pg_temp.fn_item(v, '2.6', 'trimestral', 'ok', 'Calefactores de las tuberías en su posición y en buen estado de conservación.');
        PERFORM pg_temp.fn_item(v, '2.8', 'trimestral', 'ok', 'Electroválvulas en buen estado y funcionando.');
        PERFORM pg_temp.fn_item(v, '2.9', 'trimestral', 'no_ok',
            'Fugas de aceite clase 2 en acoples de conexión de tuberías de 15W-40 y HD10. Se reapretaron los acoples (ver 2.9 eliminación de fugas); hacer seguimiento e informar si la fuga persiste.',
            pg_temp.fn_url(d, 13), pg_temp.fn_url(d, 14));
        PERFORM pg_temp.fn_item(v, '2.9', 'requerimiento', 'ok',
            'Reapriete de todos los acoples de conexión de tuberías y conectores de bombas de la sala de microfiltrado.');
        PERFORM pg_temp.fn_item(v, '3.2', 'trimestral', 'ok', 'Mantención conforme a pauta.');
        PERFORM pg_temp.fn_item(v, '3.3', 'trimestral', 'ok', 'Mantención conforme a pauta.');
        PERFORM pg_temp.fn_item(v, '3.6', 'trimestral', 'ok', 'Mantención conforme a pauta, con reapriete de acoples y limpieza de residuos de aceite del piso y pretil interior de la sala.');
        PERFORM pg_temp.fn_item(v, '3.7', 'trimestral', 'ok', 'Mantención conforme a pauta.');
        PERFORM pg_temp.fn_item(v, '4.5', 'trimestral', 'ok',
            'Inspección exterior del tablero eléctrico: operacional, con todas sus luces piloto e interruptores.', '[]'::jsonb, pg_temp.fn_url(d, 16));
        PERFORM pg_temp.fn_req(v, 'alta', 'Inspección interior del tablero eléctrico',
            'No se pudo abrir el tablero de la sala de microfiltrado por falta de eléctrico de Lomas Bayas. Quedan pendientes 4.4 (temperatura de motores), 4.6 (puesta a tierra) y 4.7 (rotulación y diagrama). Se solicita coordinar el eléctrico.');
        PERFORM pg_temp.fn_req(v, 'alta', 'Limpieza del pretil del TK de aceite usado',
            'El pretil del TK de aceite usado de 20.000 L tiene residuos de aceite y requiere limpieza con equipo de absorción.');
        PERFORM pg_temp.fn_req(v, 'media', 'Cambio de mangueras de conexión a la sala de trasvasije',
            'Las mangueras entre las bandejas de soporte y la sala de trasvasije están quemadas por el sol, y hay acoples con fuga de lubricante hacia el lado de la sala. Se propone su cambio.');
        PERFORM pg_temp.fn_req(v, 'baja', 'Pintura de bandejas, acoples y TK de refrigerante',
            'Mejoras propuestas: pintar las bandejas porta mangueras y mejorar sus anclajes; volver a pintar los acoples de conexión con la sala de trasvasije para identificar los productos; pintar el TK de refrigerante y su pretil.');
    END IF;

    -- ════ 01-12 · Truck Shop Lomas 2 - Racks 1, 2 y 3 · Roberto Cáceres García ════
    d := '2026-12/01-lomas2-racks';
    v := pg_temp.fn_ejec('Truck Shop Lomas 2 - Rack 1', DATE '2026-12-01', DATE '2026-12-01', 'Roberto Cáceres García',
        'Inspección de lubricanteras registrada como respaldo desde el informe de avance enviado por Roberto Cáceres. Reemplaza la visita del 25-11, que no se hizo por la detención de los trabajos de ESM ordenada por Lomas Bayas. En el informe de terreno este rack figura como «Rack 4»; Lomas 2 tiene 3 racks y el informe no nombra el Rack 1, por lo que se registra aquí (confirmar con el técnico).',
        pg_temp.fn_rango(d, 1, 10));
    IF v IS NOT NULL THEN
        PERFORM pg_temp.fn_item(v, 'DS.MOTIVO', 'trimestral', NULL, 'Inspección trimestral de lubricanteras (Racks 1, 2 y 3 del Truck Shop Lomas 2).');
        PERFORM pg_temp.fn_item(v, '5.1', 'trimestral', 'ok', 'Estación de carretes OK.');
        PERFORM pg_temp.fn_item(v, '5.2', 'trimestral', 'no_ok', 'Fugas en posición 2 (SAE 50) y en posición 6 (15W-40).');
        PERFORM pg_temp.fn_item(v, '5.3', 'trimestral', 'ok', 'Ductos OK.');
        PERFORM pg_temp.fn_item(v, '5.4', 'trimestral', 'no_ok', 'Válvulas manuales de las posiciones 2 y 6 con fuga.');
        PERFORM pg_temp.fn_item(v, '5.6', 'trimestral', 'na', 'El rack no tiene Test Point.');
        PERFORM pg_temp.fn_item(v, '5.7', 'trimestral', 'ok', 'Carretes OK.');
        PERFORM pg_temp.fn_item(v, '5.8', 'trimestral', 'no_ok', 'Pistolas OK; al cuentalitros digital de la posición 5 le falta pila.');
        PERFORM pg_temp.fn_item(v, '3.2', 'trimestral', 'ok', 'Bomba de diafragma OK. El informe indica además «falta bomba»: confirmar con el técnico qué bomba falta.');
        PERFORM pg_temp.fn_req(v, 'alta', 'Fugas en posiciones 2 y 6',
            'Fugas en posición 2 (SAE 50) y posición 6 (15W-40), incluidas las válvulas manuales de ambas posiciones.');
        PERFORM pg_temp.fn_req(v, 'baja', 'Pila del cuentalitros digital posición 5', 'Al cuentalitros digital de la posición 5 le falta pila.');
    END IF;

    v := pg_temp.fn_ejec('Truck Shop Lomas 2 - Rack 2', DATE '2026-12-01', DATE '2026-12-01', 'Roberto Cáceres García',
        'Inspección de lubricanteras registrada como respaldo desde el informe de avance enviado por Roberto Cáceres. Reemplaza la visita del 25-11, que no se hizo por la detención de los trabajos de ESM ordenada por Lomas Bayas.',
        pg_temp.fn_rango(d, 11, 20));
    IF v IS NOT NULL THEN
        PERFORM pg_temp.fn_item(v, 'DS.MOTIVO', 'trimestral', NULL, 'Inspección trimestral de lubricanteras (Racks 1, 2 y 3 del Truck Shop Lomas 2).');
        PERFORM pg_temp.fn_item(v, '5.1', 'trimestral', 'ok', 'Estación OK.');
        PERFORM pg_temp.fn_item(v, '5.2', 'trimestral', 'ok', 'Sin fugas.');
        PERFORM pg_temp.fn_item(v, '5.3', 'trimestral', 'ok', 'Ductos en buen estado (bajo piso).');
        PERFORM pg_temp.fn_item(v, '5.4', 'trimestral', 'ok', 'Válvulas OK.');
        PERFORM pg_temp.fn_item(v, '5.6', 'trimestral', 'na', 'El rack no tiene Test Point.');
        PERFORM pg_temp.fn_item(v, '5.7', 'trimestral', 'no_ok', 'Carrete de la posición 6 sin retráctil: cambiar.');
        PERFORM pg_temp.fn_item(v, '5.8', 'trimestral', 'no_ok', 'Cuentalitros de las pistolas 3 y 6 con el visor dañado.');
        PERFORM pg_temp.fn_item(v, '5.9', 'trimestral', 'no_ok', 'Manguera del carrete 1 desgastada; manguera del carrete 4 mordida y carcomida.');
        PERFORM pg_temp.fn_item(v, '3.2', 'trimestral', 'ok', 'Bomba de diafragma OK.');
        PERFORM pg_temp.fn_req(v, 'alta', 'Cambio de carrete posición 6', 'El carrete de la posición 6 no tiene retráctil: cambiar.');
        PERFORM pg_temp.fn_req(v, 'alta', 'Cambio de mangueras carretes 1 y 4', 'Manguera del carrete 1 desgastada y la del carrete 4 mordida y carcomida.');
        PERFORM pg_temp.fn_req(v, 'media', 'Visor de cuentalitros pistolas 3 y 6', 'Los cuentalitros de las pistolas 3 y 6 tienen el visor dañado.');
    END IF;

    v := pg_temp.fn_ejec('Truck Shop Lomas 2 - Rack 3', DATE '2026-12-01', DATE '2026-12-01', 'Roberto Cáceres García',
        'Inspección de lubricanteras registrada como respaldo desde el informe de avance enviado por Roberto Cáceres. Reemplaza la visita del 25-11, que no se hizo por la detención de los trabajos de ESM ordenada por Lomas Bayas. Graseta OK.',
        pg_temp.fn_rango(d, 21, 31));
    IF v IS NOT NULL THEN
        PERFORM pg_temp.fn_item(v, 'DS.MOTIVO', 'trimestral', NULL, 'Inspección trimestral de lubricanteras (Racks 1, 2 y 3 del Truck Shop Lomas 2).');
        PERFORM pg_temp.fn_item(v, '5.1', 'trimestral', 'ok', 'Estación de levante OK.');
        PERFORM pg_temp.fn_item(v, '5.2', 'trimestral', 'no_ok', 'Fuga en posición 6 (15W-40) y en posición 2 por falla de la pistola.');
        PERFORM pg_temp.fn_item(v, '5.3', 'trimestral', 'ok', 'Ductos de lubricación OK.');
        PERFORM pg_temp.fn_item(v, '5.4', 'trimestral', 'no_ok', 'Posición 6 con goteo en la válvula de corte de 2".');
        PERFORM pg_temp.fn_item(v, '5.6', 'trimestral', 'na', 'El rack no tiene Test Point.');
        PERFORM pg_temp.fn_item(v, '5.8', 'trimestral', 'no_ok', 'Pistola 2 con falla; pistola 3 pica; pistola 5 quebrada; pistola 7 con el cuentalitros malo.');
        PERFORM pg_temp.fn_item(v, '3.2', 'trimestral', 'no_ok', 'Bomba de diafragma con falla y posibles fugas: «tiene pero está chupada». Requiere revisión.');
        PERFORM pg_temp.fn_req(v, 'alta', 'Pistolas 2, 3, 5 y 7', 'Pistola 2 con falla (fuga), pistola 3 pica, pistola 5 quebrada y pistola 7 con cuentalitros malo.');
        PERFORM pg_temp.fn_req(v, 'alta', 'Bomba de diafragma del rack', 'La bomba de diafragma presenta falla y posibles fugas («está chupada»): revisar o reemplazar.');
        PERFORM pg_temp.fn_req(v, 'media', 'Fuga en posición 6', 'Fuga de 15W-40 en la posición 6, con goteo en la válvula de corte de 2".');
    END IF;

    -- ════ 02-12 · Truck Shop Lomas 1 - Microfiltrado · Roberto Cáceres García ════
    d := '2026-12/02-lomas1-microfiltrado';
    v := pg_temp.fn_ejec('Truck Shop Lomas 1 - Microfiltrado', DATE '2026-12-02', DATE '2026-12-02', 'Roberto Cáceres García',
        'Limpieza interior y exterior de la sala de microfiltrado registrada como respaldo desde el informe de avance enviado por Roberto Cáceres. Se dejó el sector interior y exterior limpio, ordenado y operativo. Se limpiaron además las bombas de la sala, los motores de trasvasije y las bombas neumáticas Lincoln (limpieza exterior, sin mantención). Las 42 fotografías del día no venían separadas por actividad ni en antes/después: van como registro fotográfico del servicio.',
        pg_temp.fn_rango(d, 1, 42));
    IF v IS NOT NULL THEN
        PERFORM pg_temp.fn_item(v, 'DS.MOTIVO', 'trimestral', NULL, 'Mantención trimestral: limpieza de la sala de microfiltrado e instalaciones exteriores del Truck Shop Lomas 1.');
        PERFORM pg_temp.fn_item(v, '1.1', 'trimestral', 'ok', 'Limpieza de ductos de conducción de aceite, sin obstrucciones ni acumulaciones.');
        PERFORM pg_temp.fn_item(v, '1.2', 'trimestral', 'ok', 'Limpieza de los filtros de microfiltrado (retiro de residuos de aceite) y de las bandejas de contención y recolección.');
        PERFORM pg_temp.fn_item(v, '1.3', 'trimestral', 'ok', 'Limpieza de válvulas, tomas y bocas de carga/descarga, asegurando su correcto cierre.');
        PERFORM pg_temp.fn_item(v, '1.4', 'trimestral', 'ok', 'Pretiles de contención con bajos residuos de aceite, en condiciones aceptables. Pasillo de tránsito limpio, libre de aceite y residuos.');
        PERFORM pg_temp.fn_item(v, '2.4', 'trimestral', 'ok', 'Verificación visual de manómetros: sin daños visibles ni lecturas anormales.');
    END IF;

    -- ════ 03-12 · Truck Shop Lomas 1 - Rack 1 · Roberto Cáceres García ════
    d := '2026-12/03-lomas1-rack1';
    v := pg_temp.fn_ejec('Truck Shop Lomas 1 - Rack 1', DATE '2026-12-03', DATE '2026-12-03', 'Roberto Cáceres García',
        'Inspección de lubricantera registrada como respaldo desde el informe de avance enviado por Roberto Cáceres (el Rack 2 del mismo día se registró en la app). En general el rack está en buen estado; el punto crítico es la fuga en la línea de aceite hidráulico. Las 15 fotografías enviadas por WhatsApp son del recorrido de los racks 1 y 2 y no venían separadas: van como registro fotográfico de este informe.',
        pg_temp.fn_rango(d, 1, 15));
    IF v IS NOT NULL THEN
        PERFORM pg_temp.fn_item(v, 'DS.MOTIVO', 'trimestral', NULL, 'Inspección trimestral de lubricanteras (Racks 1 y 2 del Truck Shop Lomas 1).');
        PERFORM pg_temp.fn_item(v, '5.1', 'trimestral', 'ok', 'Carrete OK, en buen estado y operativo.');
        PERFORM pg_temp.fn_item(v, '5.2', 'trimestral', 'no_ok', 'Fuga en la línea de aceite hidráulico. Requiere revisión y reparación.');
        PERFORM pg_temp.fn_item(v, '5.3', 'trimestral', 'ok', 'Ductos de lubricante OK, sin daños ni fugas.');
        PERFORM pg_temp.fn_item(v, '5.4', 'trimestral', 'ok', 'Válvulas operativas y sin fugas.');
        PERFORM pg_temp.fn_item(v, '5.6', 'trimestral', 'na', 'El rack no tiene Test Point.');
        PERFORM pg_temp.fn_item(v, '5.7', 'trimestral', 'ok', 'Estado de carretes OK.');
        PERFORM pg_temp.fn_item(v, '3.2', 'trimestral', 'na', 'El rack no tiene instalada bomba de diafragma / distribuidor: se registra como faltante.');
        PERFORM pg_temp.fn_req(v, 'alta', 'Fuga en línea de aceite hidráulico', 'Fuga en la línea de aceite hidráulico del Rack 1 de Lomas 1. Requiere revisión y reparación.');
        PERFORM pg_temp.fn_req(v, 'media', 'Diafragma / distribuidor faltante', 'El Rack 1 no tiene instalada bomba de diafragma / distribuidor.');
    END IF;
END $mig$;

SELECT to_char(e.fecha_ejecucion, 'DD-MM') AS fecha, i.nombre, e.tecnico_nombre, e.estado,
       (SELECT count(*) FROM enex_ejecucion_items x WHERE x.ejecucion_id = e.id) AS actividades,
       (SELECT count(*) FROM enex_requerimientos r WHERE r.ejecucion_id = e.id) AS requerimientos,
       coalesce(array_length(e.evidencia_urls, 1), 0) AS fotos_registro
  FROM enex_ejecuciones e
  JOIN enex_programaciones p ON p.id = e.programacion_id
  JOIN enex_instalaciones i ON i.id = p.instalacion_id
  JOIN enex_faenas f ON f.id = i.faena_id
 WHERE f.codigo = 'LB_LUB' AND e.fecha_ejecucion BETWEEN '2026-11-23' AND '2026-12-03'
 ORDER BY e.fecha_ejecucion, i.nombre;

COMMIT;
