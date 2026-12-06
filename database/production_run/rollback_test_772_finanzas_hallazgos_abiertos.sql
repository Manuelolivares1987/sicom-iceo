-- Prueba de MIG772 (hallazgos abiertos A-H) contra producción. Todo se deshace
-- con RAISE 'ROLLBACK_OK'. Para probar ANTES de aplicar se corre concatenada
-- después del cuerpo de la migración (sin BEGIN/COMMIT); después de aplicada,
-- sola: node database/scripts/aplicar-migracion.mjs <este archivo>.
-- Datos INVENTADOS: contratos TEST-EP-772*, cliente Softland TEST772, el equipo
-- de prueba TEST-01 y un segundo equipo creado aquí (PRUEBA-772). Proveedores
-- RUT 99.000.07x, folios 77xx, UF de juguete en 2031. Montos de juguete.

DO $$
DECLARE
    S CONSTANT TEXT := 'secreto-de-prueba-772-0123456789abcdef';
    v_admin UUID := (SELECT id FROM usuarios_perfil WHERE rol::text = 'administrador' AND activo ORDER BY nombre_completo LIMIT 1);
    v_com   UUID := (SELECT id FROM usuarios_perfil WHERE rol::text = 'comercial' AND activo LIMIT 1);
    v_bod   UUID := (SELECT id FROM usuarios_perfil WHERE rol::text = 'bodeguero' AND activo LIMIT 1);
    v_act   UUID := (SELECT id FROM activos WHERE codigo = 'TEST-01');
    v_pat1  TEXT; v_act2 UUID; v_ctr UUID; v_ctr2 UUID; v_ctr3 UUID; v_ep UUID; v_e estado_pago%ROWTYPE;
    v_j JSONB; v_tok TEXT; v_msg TEXT; v_d DATE; v_n INTEGER; v_txt TEXT; v_cola UUID; v_cola2 UUID; v_dte UUID; v_dte2 UUID;
    v_llam BIGINT; v_conf BIGINT; v_ok BOOLEAN;
BEGIN
    IF v_admin IS NULL OR v_com IS NULL OR v_bod IS NULL OR v_act IS NULL THEN
        RAISE EXCEPTION 'FALLO: faltan usuarios o equipo de prueba (% % % %)', v_admin, v_com, v_bod, v_act;
    END IF;
    SELECT patente INTO v_pat1 FROM activos WHERE id = v_act;

    -- ── Datos de juguete (como postgres) ────────────────────────────────
    INSERT INTO contratos (codigo, nombre, cliente, estado, fecha_inicio)
    VALUES ('TEST-EP-772', 'Contrato de prueba hallazgos', 'Cliente de prueba', 'activo', '2026-01-01') RETURNING id INTO v_ctr;
    INSERT INTO softland_auxiliar (cod_aux, rut, nombre, es_cliente) VALUES ('TEST772', '22222222-2', 'MINERA DE PRUEBA 772 SPA', TRUE);
    UPDATE activos SET contrato_id = v_ctr, es_prueba = FALSE WHERE id = v_act;   -- es_prueba FALSE solo para que salga en el resultado
    INSERT INTO activos (modelo_id, codigo, tipo, patente, es_prueba, contrato_id)
    SELECT modelo_id, 'TEST-772B', tipo, 'PRUEBA-772', FALSE, v_ctr FROM activos WHERE id = v_act RETURNING id INTO v_act2;
    -- Noviembre: TEST-01 30 días A sin horas. PRUEBA-772 30 días L (Leasing), 10 h por día salvo el 10-11 (salto de 5.000 h).
    FOR v_d IN SELECT generate_series('2026-11-01'::DATE, '2026-11-30'::DATE, '1 day')::DATE LOOP
        INSERT INTO estado_diario_flota (activo_id, fecha, contrato_id, estado_codigo, override_manual, calculado_auto)
        VALUES (v_act, v_d, v_ctr, 'A', TRUE, FALSE)
        ON CONFLICT (activo_id, fecha) DO UPDATE SET contrato_id = EXCLUDED.contrato_id, estado_codigo = EXCLUDED.estado_codigo;
        INSERT INTO estado_diario_flota (activo_id, fecha, contrato_id, estado_codigo, override_manual, calculado_auto)
        VALUES (v_act2, v_d, v_ctr, 'L', TRUE, FALSE);
        INSERT INTO activo_horas_dia (activo_id, fecha, horometro_ini, horometro_fin, lecturas)
        VALUES (v_act, v_d, 1000, 1000, 1)
        ON CONFLICT (activo_id, fecha) DO UPDATE SET horometro_ini = 1000, horometro_fin = 1000;
        INSERT INTO activo_horas_dia (activo_id, fecha, horometro_ini, horometro_fin, lecturas)
        VALUES (v_act2, v_d, 100, CASE WHEN v_d = '2026-11-10' THEN 5100 ELSE 110 END, 2);
    END LOOP;

    -- ════════════════════════════════════════════════════════════════════
    -- A. «L» cobrable; códigos por contrato que no se resetean
    -- ════════════════════════════════════════════════════════════════════
    -- A0 · la actualización de la migración: por defecto (A/C) → A/C/L; personalizado se respeta.
    INSERT INTO contratos (codigo, nombre, cliente, estado, fecha_inicio) VALUES ('TEST-EP-772-B', 'Prueba B', 'x', 'activo', '2026-01-01') RETURNING id INTO v_ctr2;
    INSERT INTO contratos (codigo, nombre, cliente, estado, fecha_inicio) VALUES ('TEST-EP-772-C', 'Prueba C', 'x', 'activo', '2026-01-01') RETURNING id INTO v_ctr3;
    INSERT INTO contrato_condicion (contrato_id, codigos_facturables) VALUES (v_ctr2, ARRAY['A','C']), (v_ctr3, ARRAY['A','C']);
    INSERT INTO contrato_condicion_historial (contrato_id, antes, despues)
    VALUES (v_ctr3, jsonb_build_object('codigos_facturables', jsonb_build_array('A')), jsonb_build_object('codigos_facturables', jsonb_build_array('A','C')));
    -- (mismo bloque que la migración)
    DECLARE r contrato_condicion%ROWTYPE;
    BEGIN
        FOR r IN
            SELECT k.* FROM contrato_condicion k
             WHERE k.codigos_facturables = ARRAY['A','C']::TEXT[]
               AND NOT EXISTS (SELECT 1 FROM contrato_condicion_historial h
                                WHERE h.contrato_id = k.contrato_id
                                  AND ((h.antes ? 'codigos_facturables' AND h.antes->'codigos_facturables' <> '["A","C"]'::jsonb)
                                    OR (h.despues->'codigos_facturables') <> '["A","C"]'::jsonb))
             FOR UPDATE
        LOOP
            UPDATE contrato_condicion SET codigos_facturables = ARRAY['A','C','L'], actualizado_at = NOW()
             WHERE contrato_id = r.contrato_id;
            INSERT INTO contrato_condicion_historial (contrato_id, antes, despues, por)
            SELECT r.contrato_id, to_jsonb(r), to_jsonb(k), NULL FROM contrato_condicion k WHERE k.contrato_id = r.contrato_id;
        END LOOP;
    END;
    IF (SELECT codigos_facturables FROM contrato_condicion WHERE contrato_id = v_ctr2) <> ARRAY['A','C','L']
       OR (SELECT codigos_facturables FROM contrato_condicion WHERE contrato_id = v_ctr3) <> ARRAY['A','C'] THEN
        RAISE EXCEPTION 'FALLO A0: % / %', (SELECT codigos_facturables FROM contrato_condicion WHERE contrato_id = v_ctr2),
                                         (SELECT codigos_facturables FROM contrato_condicion WHERE contrato_id = v_ctr3);
    END IF;
    IF (SELECT count(*) FROM contrato_condicion_historial WHERE contrato_id = v_ctr2) <> 1 THEN RAISE EXCEPTION 'FALLO A0: sin historial'; END IF;
    IF (SELECT column_default FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'contrato_condicion' AND column_name = 'codigos_facturables') NOT LIKE '%''L''%' THEN
        RAISE EXCEPTION 'FALLO A0: el valor por defecto no incluye L';
    END IF;
    RAISE NOTICE 'A0 contrato por defecto → A/C/L con historial; personalizado intacto: ok';

    PERFORM set_config('role', 'authenticated', TRUE);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_com, 'role', 'authenticated')::text, TRUE);
    PERFORM rpc_contrato_condicion_guardar(v_ctr, jsonb_build_object('cod_aux', 'TEST772', 'prorratea', FALSE, 'base_dias', 'calendario'));
    IF (SELECT codigos_facturables FROM contrato_condicion WHERE contrato_id = v_ctr) <> ARRAY['A','C','L'] THEN
        RAISE EXCEPTION 'FALLO A1: códigos por defecto %', (SELECT codigos_facturables FROM contrato_condicion WHERE contrato_id = v_ctr);
    END IF;
    RAISE NOTICE 'A1 contrato nuevo: se cobran A/C/L por defecto';

    -- Tarifas: TEST-01 mensual que cambia el 16-11 (tope 3.000.000); PRUEBA-772 por hora.
    PERFORM rpc_tarifa_guardar(jsonb_build_object('contrato_id', v_ctr, 'activo_id', v_act, 'modalidad', 'mensual', 'valor', 3100000,
        'moneda', 'CLP', 'tope_monto', 3000000, 'vigente_desde', '2026-11-01'));
    PERFORM rpc_tarifa_guardar(jsonb_build_object('contrato_id', v_ctr, 'activo_id', v_act, 'modalidad', 'mensual', 'valor', 3410000,
        'moneda', 'CLP', 'tope_monto', 3000000, 'vigente_desde', '2026-11-16', 'motivo', 'Reajuste de prueba'));
    PERFORM rpc_tarifa_guardar(jsonb_build_object('contrato_id', v_ctr, 'activo_id', v_act2, 'modalidad', 'horaria', 'valor', 10000,
        'moneda', 'CLP', 'vigente_desde', '2026-11-01'));
    v_ep := (rpc_estado_pago_generar(v_ctr, '2026-11-01', NULL)->>'id')::UUID;
    SELECT * INTO v_e FROM estado_pago WHERE id = v_ep;
    v_txt := (SELECT string_agg(format('%s %s %s %s', patente, concepto, cantidad, monto), ' | ' ORDER BY orden) FROM estado_pago_linea WHERE estado_pago_id = v_ep);
    RAISE NOTICE 'líneas: % · neto %', v_txt, v_e.neto;

    -- A2 · PRUEBA-772 en L se cobra (antes: 0 días cobrables y sin línea).
    IF NOT EXISTS (SELECT 1 FROM estado_pago_linea WHERE estado_pago_id = v_ep AND patente = 'PRUEBA-772' AND concepto = 'arriendo'
                     AND (origen->>'dias_facturables')::INT = 30) THEN
        RAISE EXCEPTION 'FALLO A2: L no se cobró: %', v_txt;
    END IF;
    RAISE NOTICE 'A2 Leasing (L) cobrado en el estado de pago: ok';

    -- ════════════════════════════════════════════════════════════════════
    -- B. Cambio de tarifa a mitad de mes con «no prorratea»
    -- ════════════════════════════════════════════════════════════════════
    -- 3.100.000/30×15 = 1.550.000 − tope 1.500.000 ; 3.410.000/30×15 = 1.705.000 − tope 1.500.000 → 3.000.000
    -- (antes: 3.100.000 + 3.410.000 con dos topes de 3.000.000 = 6.000.000)
    IF (SELECT sum(monto) FROM estado_pago_linea WHERE estado_pago_id = v_ep AND activo_id = v_act) <> 3000000
       OR (SELECT count(*) FROM estado_pago_linea WHERE estado_pago_id = v_ep AND activo_id = v_act AND concepto = 'arriendo'
                                                      AND unidad = 'día' AND cantidad = 15) <> 2
       OR (SELECT array_agg(monto ORDER BY monto) FROM estado_pago_linea WHERE estado_pago_id = v_ep AND activo_id = v_act AND concepto = 'tope')
          <> ARRAY[-205000, -50000]::NUMERIC[] THEN
        RAISE EXCEPTION 'FALLO B1: %', v_txt;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_e.avisos) a WHERE a LIKE v_pat1 || ': la tarifa cambió dentro del mes (2 tarifas)%') THEN
        RAISE EXCEPTION 'FALLO B2 aviso: %', v_e.avisos;
    END IF;
    RAISE NOTICE 'B1 dos tramos prorrateados con tope prorrateado: 3.000.000 (antes 6.000.000) y aviso: ok';
    -- B3 · mínimo de horas prorrateado (horaria, 15 de 30 días, 50 h trabajadas, mínimo 200 h).
    IF (SELECT array_agg(ARRAY[cantidad, monto]) FROM fn_ep_calcular('horaria', 10000, 30, 30, FALSE, 15, 0, FALSE, 0, 'total',
                                                                 50, 200, NULL, NULL, NULL, TRUE) WHERE concepto = 'minimo_horas')
       <> ARRAY[ARRAY[50, 500000]]::NUMERIC[]
       OR (SELECT array_agg(ARRAY[cantidad, monto]) FROM fn_ep_calcular('horaria', 10000, 30, 30, FALSE, 15, 0, FALSE, 0, 'total',
                                                                    50, 200, NULL, NULL, NULL) WHERE concepto = 'minimo_horas')
       <> ARRAY[ARRAY[150, 1500000]]::NUMERIC[] THEN
        RAISE EXCEPTION 'FALLO B3 mínimo prorrateado';
    END IF;
    RAISE NOTICE 'B3 mínimo de horas prorrateado con varias tarifas (100 h) y sin ellas el mes parcial sin prorrateo sigue igual (200 h): ok';

    -- ════════════════════════════════════════════════════════════════════
    -- C. Salto de horómetro: máximo 24 h por día y aviso
    -- ════════════════════════════════════════════════════════════════════
    -- 29 días × 10 h + 24 h = 314 h × 10.000 (sin tope: 5.290 h)
    IF (SELECT sum(monto) FROM estado_pago_linea WHERE estado_pago_id = v_ep AND activo_id = v_act2) <> 3140000 THEN
        RAISE EXCEPTION 'FALLO C1: %', v_txt;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_e.avisos) a
                    WHERE a = 'PRUEBA-772: Horómetro con salto: 5000 h en un día (10-11). Se cobraron 24 h; si corresponde cobrar más, agregue un ajuste manual con motivo.') THEN
        RAISE EXCEPTION 'FALLO C2 aviso: %', v_e.avisos;
    END IF;
    IF v_e.neto <> 6140000 THEN RAISE EXCEPTION 'FALLO neto %', v_e.neto; END IF;
    RAISE NOTICE 'C1 314 h (tope 24 h/día) y aviso del salto en el estado de pago: ok · neto %', v_e.neto;
    v_j := rpc_estado_pago_fuga('2026-11-01');
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_j->'alertas') a WHERE a->>'contrato' = 'TEST-EP-772') THEN
        RAISE EXCEPTION 'FALLO C3 fuga: el salto o el L generan alerta: %',
            (SELECT jsonb_agg(a) FROM jsonb_array_elements(v_j->'alertas') a WHERE a->>'contrato' = 'TEST-EP-772');
    END IF;
    RAISE NOTICE 'C3 fuga sin alertas falsas (horas GPS topadas a 24 h/día; L cobrable): ok';

    -- A3 · Comercial personaliza los códigos; guardar sin mandarlos no los resetea; códigos inválidos rechazados.
    PERFORM rpc_contrato_condicion_guardar(v_ctr, jsonb_build_object('cod_aux', 'TEST772', 'prorratea', FALSE,
        'codigos_facturables', jsonb_build_array('a', 'C')));
    PERFORM rpc_contrato_condicion_guardar(v_ctr, jsonb_build_object('cod_aux', 'TEST772', 'prorratea', FALSE, 'notas', 'otra cosa'));
    IF (SELECT codigos_facturables FROM contrato_condicion WHERE contrato_id = v_ctr) <> ARRAY['A','C'] THEN
        RAISE EXCEPTION 'FALLO A3: %', (SELECT codigos_facturables FROM contrato_condicion WHERE contrato_id = v_ctr);
    END IF;
    BEGIN PERFORM rpc_contrato_condicion_guardar(v_ctr, jsonb_build_object('codigos_facturables', jsonb_build_array('AB')));
          RAISE EXCEPTION 'FALLO A3: aceptó código inválido';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    BEGIN PERFORM rpc_contrato_condicion_guardar(v_ctr, jsonb_build_object('codigos_facturables', '[]'::jsonb));
          RAISE EXCEPTION 'FALLO A3: aceptó sin códigos';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    RAISE NOTICE 'A3 códigos personalizados se conservan al guardar sin ellos; inválidos rechazados: ok';
    PERFORM rpc_contrato_condicion_guardar(v_ctr, jsonb_build_object('cod_aux', 'TEST772', 'prorratea', FALSE,
        'codigos_facturables', jsonb_build_array('A', 'C', 'L')));

    -- ════════════════════════════════════════════════════════════════════
    -- F. Link del cliente: referencia de Comercial no se pisa; vence a 30 días de responder
    -- ════════════════════════════════════════════════════════════════════
    PERFORM rpc_estado_pago_referencia_guardar(v_ep, jsonb_build_object('tipo', 'OC', 'numero', '4500772', 'fecha', '2026-10-01'));
    v_tok := rpc_estado_pago_enviar(v_ep, 15)->>'token';
    EXECUTE 'RESET ROLE';
    PERFORM set_config('request.jwt.claims', '', TRUE);
    PERFORM set_config('role', 'anon', TRUE);
    v_j := rpc_estado_pago_responder(v_tok, 'aprobar', 'Jefa de prueba, administradora de contrato', NULL, jsonb_build_array(
        jsonb_build_object('tipo', 'OC', 'numero', '4500772', 'fecha', '2026-11-20'),
        jsonb_build_object('tipo', 'HES', 'numero', '1000772', 'fecha', '2026-12-01')));
    IF (rpc_estado_pago_publico(v_tok)->>'ok')::BOOLEAN IS NOT TRUE THEN RAISE EXCEPTION 'FALLO F0: link recién respondido no se ve'; END IF;
    EXECUTE 'RESET ROLE';
    IF (SELECT fecha FROM estado_pago_referencia WHERE estado_pago_id = v_ep AND tipo = 'OC' AND numero = '4500772') <> '2026-10-01'
       OR (SELECT origen FROM estado_pago_referencia WHERE estado_pago_id = v_ep AND tipo = 'OC' AND numero = '4500772') <> 'sicom'
       OR (SELECT origen FROM estado_pago_referencia WHERE estado_pago_id = v_ep AND tipo = 'HES' AND numero = '1000772') <> 'cliente' THEN
        RAISE EXCEPTION 'FALLO F1: %', (SELECT jsonb_agg(to_jsonb(x)) FROM estado_pago_referencia x WHERE estado_pago_id = v_ep);
    END IF;
    SELECT detalle INTO v_txt FROM estado_pago_evento WHERE estado_pago_id = v_ep AND evento = 'referencia_cliente_distinta';
    IF v_txt IS NULL OR v_txt NOT LIKE 'El cliente indicó OC 4500772 del 20-11-2026; se mantiene la de Comercial (del 01-10-2026).' THEN
        RAISE EXCEPTION 'FALLO F2 evento: %', v_txt;
    END IF;
    RAISE NOTICE 'F1 la OC de Comercial no se pisa; queda registrado lo que dijo el cliente: %', v_txt;
    UPDATE estado_pago SET respondido_at = NOW() - INTERVAL '31 days' WHERE id = v_ep;
    PERFORM set_config('role', 'anon', TRUE);
    v_j := rpc_estado_pago_publico(v_tok);
    EXECUTE 'RESET ROLE';
    IF v_j->>'motivo' IS DISTINCT FROM 'vencido' OR (v_j->>'ok')::BOOLEAN THEN RAISE EXCEPTION 'FALLO F3: %', v_j; END IF;
    RAISE NOTICE 'F3 link respondido hace 31 días: vencido: ok';

    -- ════════════════════════════════════════════════════════════════════
    -- A4. Resultado por equipo: utilización cuenta L
    -- ════════════════════════════════════════════════════════════════════
    v_j := fn_resultado_mes_calcular('2026-11-01');
    IF (SELECT (e->>'dias_cobrables')::INT FROM jsonb_array_elements(v_j->'equipos') e WHERE (e->>'activo_id')::UUID = v_act2) <> 30 THEN
        RAISE EXCEPTION 'FALLO A4: %', (SELECT e FROM jsonb_array_elements(v_j->'equipos') e WHERE (e->>'activo_id')::UUID = v_act2);
    END IF;
    RAISE NOTICE 'A4 utilización: PRUEBA-772 con 30 días L cobrables (antes 0 %%): %',
        (SELECT e->>'utilizacion_tiempo' FROM jsonb_array_elements(v_j->'equipos') e WHERE (e->>'activo_id')::UUID = v_act2);

    -- ════════════════════════════════════════════════════════════════════
    -- D. Proveedores: el RCV manda sobre el XML
    -- ════════════════════════════════════════════════════════════════════
    PERFORM fn_sistema_set_secreto('sii_sync', S, 'prueba MIG772 (rollback)');
    PERFORM set_config('role', 'anon', TRUE);
    -- Mismo lote, el XML primero: entra el RCV y después el XML (solo referencias).
    PERFORM rpc_sii_cargar_dte(S, jsonb_build_array(
        jsonb_build_object('rut_emisor', '99000071-1', 'razon_social', 'PROVEEDOR 772 DEMO', 'tipo_dte', 33, 'folio', 7701,
                           'fecha_emision', CURRENT_DATE - 2, 'neto', 100000, 'iva', 19000, 'total', 119000, 'fuente', 'xml',
                           'referencias', jsonb_build_array(jsonb_build_object('tipo', '801', 'folio', '99772'))),
        jsonb_build_object('rut_emisor', '99000071-1', 'razon_social', 'PROVEEDOR 772 DEMO', 'tipo_dte', 33, 'folio', 7701,
                           'fecha_emision', CURRENT_DATE - 2, 'fecha_recepcion_sii', NOW() - INTERVAL '1 day',
                           'neto', 90000, 'iva', 17100, 'total', 107100, 'fuente', 'rcv_csv', 'seccion_rcv', 'pendiente')));
    -- Otro XML más tarde con otro total: tampoco cambia los montos.
    PERFORM rpc_sii_cargar_dte(S, jsonb_build_array(
        jsonb_build_object('rut_emisor', '99000071-1', 'tipo_dte', 33, 'folio', 7701, 'neto', 126050, 'iva', 23950, 'total', 150000, 'fuente', 'xml')));
    -- XML antes que el RCV: el RCV corrige al llegar.
    PERFORM rpc_sii_cargar_dte(S, jsonb_build_array(
        jsonb_build_object('rut_emisor', '99000072-K', 'tipo_dte', 33, 'folio', 7702, 'fecha_emision', CURRENT_DATE - 1,
                           'neto', 42017, 'iva', 7983, 'total', 50000, 'fuente', 'xml')));
    PERFORM rpc_sii_cargar_dte(S, jsonb_build_array(
        jsonb_build_object('rut_emisor', '99000072-K', 'tipo_dte', 33, 'folio', 7702, 'fecha_emision', CURRENT_DATE - 1,
                           'fecha_recepcion_sii', NOW() - INTERVAL '1 day', 'neto', 40336, 'iva', 7664, 'total', 48000, 'fuente', 'rcv_csv')));
    -- XML que coincide con el RCV: sin aviso.
    PERFORM rpc_sii_cargar_dte(S, jsonb_build_array(
        jsonb_build_object('rut_emisor', '99000073-8', 'tipo_dte', 33, 'folio', 7703, 'fecha_emision', CURRENT_DATE - 1,
                           'fecha_recepcion_sii', NOW() - INTERVAL '1 day', 'neto', 10000, 'iva', 1900, 'total', 11900, 'fuente', 'rcv_csv'),
        jsonb_build_object('rut_emisor', '99000073-8', 'tipo_dte', 33, 'folio', 7703, 'neto', 10000, 'iva', 1900, 'total', 11900, 'fuente', 'xml')));
    EXECUTE 'RESET ROLE';
    SELECT id INTO v_dte FROM sii_dte_recibido WHERE rut_emisor = '99000071-1' AND folio = 7701;
    SELECT id INTO v_dte2 FROM sii_dte_recibido WHERE rut_emisor = '99000072-K' AND folio = 7702;
    IF (SELECT total FROM sii_dte_recibido WHERE id = v_dte) <> 107100 OR (SELECT neto FROM sii_dte_recibido WHERE id = v_dte) <> 90000
       OR (SELECT referencias->0->>'folio' FROM sii_dte_recibido WHERE id = v_dte) <> '99772'
       OR (SELECT (xml_montos->>'total')::NUMERIC FROM sii_dte_recibido WHERE id = v_dte) <> 150000
       OR NOT (SELECT fuente @> ARRAY['xml','rcv_csv'] FROM sii_dte_recibido WHERE id = v_dte) THEN
        RAISE EXCEPTION 'FALLO D1: %', (SELECT to_jsonb(x) - 'eventos' FROM sii_dte_recibido x WHERE id = v_dte);
    END IF;
    IF (SELECT total FROM sii_dte_recibido WHERE id = v_dte2) <> 48000 THEN
        RAISE EXCEPTION 'FALLO D2: el RCV no corrigió el XML: %', (SELECT total FROM sii_dte_recibido WHERE id = v_dte2);
    END IF;
    RAISE NOTICE 'D1 montos del RCV (107.100) aunque el XML diga 119.000 / 150.000; referencias del XML; D2 el RCV corrige a un XML previo: ok';
    PERFORM set_config('role', 'authenticated', TRUE);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, TRUE);
    v_j := rpc_sii_bandeja(90);
    IF NOT (SELECT (x->>'xml_no_coincide')::BOOLEAN AND (x->>'xml_total')::NUMERIC = 150000 FROM jsonb_array_elements(v_j->'dtes') x WHERE (x->>'id')::UUID = v_dte)
       OR NOT (SELECT (x->>'xml_no_coincide')::BOOLEAN FROM jsonb_array_elements(v_j->'dtes') x WHERE (x->>'id')::UUID = v_dte2)
       OR (SELECT (x->>'xml_no_coincide')::BOOLEAN FROM jsonb_array_elements(v_j->'dtes') x WHERE x->>'folio' = '7703' AND x->>'rut_emisor' = '99000073-8') THEN
        RAISE EXCEPTION 'FALLO D3 bandeja: %', (SELECT jsonb_agg(x) FROM jsonb_array_elements(v_j->'dtes') x WHERE x->>'folio' IN ('7701', '7702', '7703'));
    END IF;
    RAISE NOTICE 'D3 bandeja: «XML no coincide» en la 7701 y la 7702 (XML ≠ SII), no en la 7703 (iguales); KPI %', v_j->'kpi'->>'xml_no_coincide';

    -- ════════════════════════════════════════════════════════════════════
    -- H. Lo decidido en simulación no se envía de golpe al pasar a real
    -- ════════════════════════════════════════════════════════════════════
    v_cola := (rpc_sii_decidir(v_dte, 'ACD', NULL)->>'cola_id')::UUID;
    EXECUTE 'RESET ROLE';
    UPDATE sii_accion_cola SET solicitado_at = NOW() - INTERVAL '1 day' WHERE id = v_cola;   -- se decidió ayer, en simulación
    PERFORM set_config('role', 'anon', TRUE);
    PERFORM rpc_sii_agente_latido(S, '{"modo":"simulacion","equipo":"PC-PRUEBA","version":"1.1"}'::jsonb);
    v_j := rpc_sii_cola_pendiente(S, 'simulacion');
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_j) e WHERE (e->>'id')::UUID = v_cola AND (e->>'por_confirmar')::BOOLEAN) THEN
        RAISE EXCEPTION 'FALLO H1 simulación debía verla por confirmar: %', v_j;
    END IF;
    EXECUTE 'RESET ROLE';
    PERFORM set_config('role', 'authenticated', TRUE);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, TRUE);
    BEGIN PERFORM rpc_sii_confirmar_envio(ARRAY[v_cola]); RAISE EXCEPTION 'FALLO H2: confirmó en simulación';
    EXCEPTION WHEN invalid_parameter_value THEN GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT; RAISE NOTICE 'H2 %', v_msg; END;
    EXECUTE 'RESET ROLE';
    -- El agente pasa a modo real: lo de ayer NO sale.
    PERFORM set_config('role', 'anon', TRUE);
    v_j := rpc_sii_cola_pendiente(S, 'real');
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_j) e WHERE (e->>'id')::UUID = v_cola) THEN
        RAISE EXCEPTION 'FALLO H3: se envía lo decidido en simulación: %', v_j;
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(rpc_sii_cola_pendiente(S)) e WHERE (e->>'id')::UUID = v_cola) THEN
        RAISE EXCEPTION 'FALLO H3b: agente sin modo recibe lo no confirmado';
    END IF;
    EXECUTE 'RESET ROLE';
    RAISE NOTICE 'H3 en modo real la cola NO trae lo decidido durante la simulación: ok';
    PERFORM set_config('role', 'authenticated', TRUE);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, TRUE);
    v_j := rpc_sii_bandeja(90);
    IF NOT (SELECT (x->'ultima_accion'->>'por_confirmar')::BOOLEAN FROM jsonb_array_elements(v_j->'dtes') x WHERE (x->>'id')::UUID = v_dte)
       OR (v_j->'kpi'->>'por_confirmar')::INT < 1 THEN
        RAISE EXCEPTION 'FALLO H4 bandeja: %', v_j->'kpi';
    END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_bod, 'role', 'authenticated')::text, TRUE);
    BEGIN PERFORM rpc_sii_confirmar_envio(ARRAY[v_cola]); RAISE EXCEPTION 'FALLO H5: bodeguero confirma';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, TRUE);
    IF (rpc_sii_confirmar_envio(ARRAY[v_cola])->>'confirmadas')::INT <> 1 THEN RAISE EXCEPTION 'FALLO H6: no confirmó'; END IF;
    -- Decidida ya en modo real: sale sin confirmar.
    v_cola2 := (rpc_sii_decidir(v_dte2, 'ACD', NULL)->>'cola_id')::UUID;
    EXECUTE 'RESET ROLE';
    PERFORM set_config('role', 'anon', TRUE);
    v_j := rpc_sii_cola_pendiente(S, 'real');
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_j) e WHERE (e->>'id')::UUID = v_cola AND NOT (e->>'por_confirmar')::BOOLEAN)
       OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_j) e WHERE (e->>'id')::UUID = v_cola2) THEN
        RAISE EXCEPTION 'FALLO H7: %', v_j;
    END IF;
    -- Vuelve a simulación: nada habilitado.
    PERFORM rpc_sii_agente_latido(S, '{"modo":"simulacion","equipo":"PC-PRUEBA","version":"1.1"}'::jsonb);
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(rpc_sii_cola_pendiente(S)) e WHERE (e->>'id')::UUID IN (v_cola, v_cola2)) THEN
        RAISE EXCEPTION 'FALLO H8: en simulación la cola habilitada debía quedar vacía';
    END IF;
    EXECUTE 'RESET ROLE';
    RAISE NOTICE 'H5-H8 confirmada por una persona en modo real sale; la decidida en modo real sale; de vuelta a simulación nada: ok';

    -- ════════════════════════════════════════════════════════════════════
    -- E. UF: salto > 1 % rechazado; fecha cargada no se reescribe
    -- ════════════════════════════════════════════════════════════════════
    INSERT INTO indicador_valor (codigo, fecha, valor, fuente) VALUES ('uf', '2031-01-01', 50000, 'prueba');
    INSERT INTO net._http_response (id, status_code, content, timed_out, error_msg, created)
    VALUES (987654772, 200, json_build_object('codigo', 'uf', 'serie', json_build_array(
        json_build_object('fecha', '2031-01-04T03:00:00.000Z', 'valor', 50150),
        json_build_object('fecha', '2031-01-03T03:00:00.000Z', 'valor', 52000),
        json_build_object('fecha', '2031-01-02T03:00:00.000Z', 'valor', 50100),
        json_build_object('fecha', '2031-01-01T03:00:00.000Z', 'valor', 50500)))::TEXT, FALSE, NULL, NOW());
    INSERT INTO indicador_llamada (codigo, url, request_id) VALUES ('uf', 'prueba-772', 987654772) RETURNING id INTO v_llam;
    v_j := fn_indicador_procesar();
    IF (SELECT valor FROM indicador_valor WHERE codigo = 'uf' AND fecha = '2031-01-01') <> 50000
       OR (SELECT valor FROM indicador_valor WHERE codigo = 'uf' AND fecha = '2031-01-02') <> 50100
       OR EXISTS (SELECT 1 FROM indicador_valor WHERE codigo = 'uf' AND fecha = '2031-01-03')
       OR (SELECT valor FROM indicador_valor WHERE codigo = 'uf' AND fecha = '2031-01-04') <> 50150 THEN
        RAISE EXCEPTION 'FALLO E1: %', (SELECT jsonb_agg(jsonb_build_array(fecha, valor) ORDER BY fecha) FROM indicador_valor WHERE codigo = 'uf' AND fecha >= '2031-01-01');
    END IF;
    IF (SELECT estado FROM indicador_llamada WHERE id = v_llam) <> 'error'
       OR (SELECT count(*) FROM indicador_conflicto WHERE llamada_id = v_llam AND revisado_at IS NULL) <> 2
       OR NOT EXISTS (SELECT 1 FROM indicador_conflicto WHERE llamada_id = v_llam AND motivo = 'salto' AND fecha = '2031-01-03' AND valor_actual = 50100)
       OR NOT EXISTS (SELECT 1 FROM indicador_conflicto WHERE llamada_id = v_llam AND motivo = 'distinto' AND fecha = '2031-01-01' AND valor_nuevo = 50500) THEN
        RAISE EXCEPTION 'FALLO E2: % / %', (SELECT resultado FROM indicador_llamada WHERE id = v_llam),
            (SELECT jsonb_agg(to_jsonb(c)) FROM indicador_conflicto c WHERE llamada_id = v_llam);
    END IF;
    RAISE NOTICE 'E1 UF: salto de 3,8 %% rechazado (llamada en error), 01-01 no se reescribe, 02-01 y 04-01 cargadas: %',
        (SELECT resultado->>'error' FROM indicador_llamada WHERE id = v_llam);
    SELECT id INTO v_conf FROM indicador_conflicto WHERE llamada_id = v_llam AND motivo = 'distinto';
    PERFORM set_config('role', 'authenticated', TRUE);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_bod, 'role', 'authenticated')::text, TRUE);
    BEGIN PERFORM rpc_indicador_conflicto_resolver(v_conf, TRUE, 'sin permiso'); RAISE EXCEPTION 'FALLO E3: bodeguero resuelve';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, TRUE);
    PERFORM rpc_indicador_conflicto_resolver(v_conf, TRUE, 'Revisado contra el Banco Central');
    EXECUTE 'RESET ROLE';
    IF (SELECT valor FROM indicador_valor WHERE codigo = 'uf' AND fecha = '2031-01-01') <> 50500 THEN RAISE EXCEPTION 'FALLO E4'; END IF;
    RAISE NOTICE 'E3 conflicto revisado con motivo aplica el valor; sin permiso no: ok';

    -- ════════════════════════════════════════════════════════════════════
    -- G. Seguridad del taller
    -- ════════════════════════════════════════════════════════════════════
    IF EXISTS (SELECT 1 FROM pg_class c WHERE c.oid IN ('v_costos_por_ot'::regclass, 'v_costos_por_activo'::regclass, 'v_costos_por_faena'::regclass,
                                                         'v_cierres_parciales_recepcion'::regclass, 'v_activo_dias_contrato'::regclass)
                AND NOT coalesce(c.reloptions @> ARRAY['security_invoker=true'], FALSE)) THEN
        RAISE EXCEPTION 'FALLO G1: vista sin security_invoker';
    END IF;
    IF has_function_privilege('anon', 'fn_cierre_parcial_recepcion(uuid,text)', 'EXECUTE')
       OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = 'fn_cierre_parcial_recepcion(uuid,text)'::regprocedure
                                            AND proconfig::TEXT LIKE '%search_path=public, pg_temp%') THEN
        RAISE EXCEPTION 'FALLO G2: fn_cierre_parcial_recepcion %', (SELECT proconfig FROM pg_proc WHERE oid = 'fn_cierre_parcial_recepcion(uuid,text)'::regprocedure);
    END IF;
    PERFORM set_config('role', 'anon', TRUE);
    BEGIN PERFORM count(*) FROM v_costos_por_ot; RAISE EXCEPTION 'FALLO G3: anon lee costos por OT';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN PERFORM count(*) FROM v_cierres_parciales_recepcion; RAISE EXCEPTION 'FALLO G3: anon lee cierres parciales';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN PERFORM count(*) FROM tarifas_hh; RAISE EXCEPTION 'FALLO G3: anon lee tarifas HH';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    EXECUTE 'RESET ROLE';
    PERFORM set_config('role', 'authenticated', TRUE);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_bod, 'role', 'authenticated')::text, TRUE);
    PERFORM count(*) FROM v_costos_por_ot;            -- con sesión sigue funcionando
    PERFORM count(*) FROM v_activo_dias_contrato;
    IF (SELECT count(*) FROM tarifas_hh) = 0 THEN RAISE EXCEPTION 'FALLO G4: el bodeguero no lee tarifas HH'; END IF;
    UPDATE tarifas_hh SET tarifa_clp = tarifa_clp + 1 WHERE activo;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> 0 THEN RAISE EXCEPTION 'FALLO G5: el bodeguero cambió % tarifas HH', v_n; END IF;
    BEGIN INSERT INTO tarifas_hh (codigo, nombre, tarifa_clp, activo) VALUES ('T772', 'Prueba', 1, TRUE); RAISE EXCEPTION 'FALLO G5: bodeguero crea tarifa';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, TRUE);
    UPDATE tarifas_hh SET tarifa_clp = tarifa_clp WHERE activo;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    EXECUTE 'RESET ROLE';
    IF v_n = 0 THEN RAISE EXCEPTION 'FALLO G6: el administrador no puede editar tarifas HH'; END IF;
    RAISE NOTICE 'G vistas con security_invoker y sin anon; cierre parcial sin anon y con search_path; tarifas HH: lee toda sesión, edita solo con permiso: ok';

    RAISE EXCEPTION 'ROLLBACK_OK %', 'todas las pruebas de MIG772 pasaron';
END $$;
