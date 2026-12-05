-- Prueba de MIG768 (HES/OC por cliente, UF automática, fuga GPS) contra
-- producción. Todo se deshace con RAISE 'ROLLBACK_OK'. Para probar ANTES de
-- aplicar se corre concatenada después del cuerpo de la migración (sin
-- BEGIN/COMMIT).
-- Datos INVENTADOS: contrato TEST-EP-768, cliente Softland TEST768, el equipo
-- de prueba TEST-01 y un segundo equipo de prueba creado aquí (PRUEBA-02).
-- UF de juguete 40.000. Montos de juguete.

DO $$
DECLARE
    v_admin UUID := (SELECT id FROM usuarios_perfil WHERE rol::text = 'administrador' AND activo ORDER BY nombre_completo LIMIT 1);
    v_com   UUID := (SELECT id FROM usuarios_perfil WHERE rol::text = 'comercial' AND activo LIMIT 1);
    v_bod   UUID := (SELECT id FROM usuarios_perfil WHERE rol::text = 'bodeguero' AND activo LIMIT 1);
    v_act   UUID := (SELECT id FROM activos WHERE codigo = 'TEST-01');
    v_act2 UUID; v_ctr UUID; v_ep UUID; v_j JSONB; v_tok TEXT; v_msg TEXT; v_e estado_pago%ROWTYPE; v_d DATE; v_ref UUID;
BEGIN
    IF v_admin IS NULL OR v_com IS NULL OR v_bod IS NULL OR v_act IS NULL THEN
        RAISE EXCEPTION 'FALLO: faltan usuarios o equipo de prueba (% % % %)', v_admin, v_com, v_bod, v_act;
    END IF;

    -- ── Datos de juguete (como postgres) ────────────────────────────────
    INSERT INTO contratos (codigo, nombre, cliente, estado, fecha_inicio)
    VALUES ('TEST-EP-768', 'Contrato de prueba HES', 'Cliente de prueba', 'activo', '2026-01-01') RETURNING id INTO v_ctr;
    INSERT INTO softland_auxiliar (cod_aux, rut, nombre, es_cliente) VALUES ('TEST768', '22222222-2', 'MINERA DE PRUEBA SPA', TRUE);
    UPDATE activos SET contrato_id = v_ctr WHERE id = v_act;
    INSERT INTO activos (modelo_id, codigo, tipo, patente, es_prueba, contrato_id)
    SELECT modelo_id, 'TEST-768B', tipo, 'PRUEBA-02', TRUE, v_ctr FROM activos WHERE id = v_act RETURNING id INTO v_act2;
    INSERT INTO indicador_valor (codigo, fecha, valor, fuente) VALUES ('uf', '2026-11-30', 40000, 'prueba')
    ON CONFLICT (codigo, fecha) DO UPDATE SET valor = 40000;
    -- Noviembre: TEST-01 28 A + 2 M, sin horas GPS. PRUEBA-02 28 A + 2 D, 10 h GPS todos los días (300 h).
    FOR v_d IN SELECT generate_series('2026-11-01'::DATE, '2026-11-30'::DATE, '1 day')::DATE LOOP
        INSERT INTO estado_diario_flota (activo_id, fecha, contrato_id, estado_codigo, override_manual, calculado_auto)
        VALUES (v_act, v_d, v_ctr, CASE WHEN v_d IN ('2026-11-10', '2026-11-11') THEN 'M' ELSE 'A' END, TRUE, FALSE)
        ON CONFLICT (activo_id, fecha) DO UPDATE SET contrato_id = EXCLUDED.contrato_id, estado_codigo = EXCLUDED.estado_codigo;
        INSERT INTO estado_diario_flota (activo_id, fecha, contrato_id, estado_codigo, override_manual, calculado_auto)
        VALUES (v_act2, v_d, v_ctr, CASE WHEN v_d >= '2026-11-29' THEN 'D' ELSE 'A' END, TRUE, FALSE);
        INSERT INTO activo_horas_dia (activo_id, fecha, horometro_ini, horometro_fin, lecturas)
        VALUES (v_act, v_d, 1000, 1000, 1)
        ON CONFLICT (activo_id, fecha) DO UPDATE SET horometro_ini = 1000, horometro_fin = 1000;
        INSERT INTO activo_horas_dia (activo_id, fecha, horometro_ini, horometro_fin, lecturas)
        VALUES (v_act2, v_d, 100 + 10 * (v_d - DATE '2026-11-01'), 110 + 10 * (v_d - DATE '2026-11-01'), 2);
    END LOOP;

    -- ── UF: el procesador entiende la respuesta pública (sin red: se simula) ──
    IF (((('2026-07-01T04:00:00.000Z')::TIMESTAMPTZ AT TIME ZONE 'America/Santiago') + INTERVAL '2 hours')::DATE) <> '2026-07-01'
       OR (((('2026-12-05T03:00:00.000Z')::TIMESTAMPTZ AT TIME ZONE 'America/Santiago') + INTERVAL '2 hours')::DATE) <> '2026-12-05' THEN
        RAISE EXCEPTION 'FALLO: conversión de fecha de la UF';
    END IF;
    IF fn_ep_fecha_uf('2026-11-01', NULL) <> '2026-11-30' OR fn_ep_fecha_uf('2026-02-01', 'ultimo_dia') <> '2026-02-28'
       OR fn_ep_fecha_uf('2026-11-01', 'primer_dia') <> '2026-11-01' THEN
        RAISE EXCEPTION 'FALLO: fecha de la UF del período';
    END IF;
    RAISE NOTICE '0 UF: fecha del período y conversión de la fuente ok; cron: %',
        (SELECT string_agg(jobname || ' ' || schedule, ', ') FROM cron.job WHERE jobname LIKE 'indicador-%');

    -- ── Bodeguero: nada ─────────────────────────────────────────────────
    PERFORM set_config('role', 'authenticated', TRUE);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_bod, 'role', 'authenticated')::text, TRUE);
    BEGIN PERFORM rpc_reglas_referencia_lista(); RAISE EXCEPTION 'FALLO: bodeguero ve reglas';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '1a bodeguero sin reglas: ok'; END;
    BEGIN PERFORM rpc_cliente_regla_referencia_guardar('TEST768', '{"exige_hes": true}'); RAISE EXCEPTION 'FALLO: bodeguero cambia regla';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '1b bodeguero no cambia reglas: ok'; END;
    BEGIN PERFORM rpc_estado_pago_fuga('2026-11-01'); RAISE EXCEPTION 'FALLO: bodeguero ve fuga';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '1c bodeguero sin fuga: ok'; END;
    BEGIN PERFORM count(*) FROM indicador_llamada; RAISE EXCEPTION 'FALLO: lee llamadas';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '1d indicador_llamada cerrada: ok'; END;
    BEGIN INSERT INTO indicador_valor (codigo, fecha, valor, fuente) VALUES ('uf', '2030-01-01', 1, 'x'); RAISE EXCEPTION 'FALLO: escribe UF';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '1e nadie escribe la UF a mano: ok'; END;

    -- ── Comercial: condiciones, regla del cliente y tarifa en UF ────────
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_com, 'role', 'authenticated')::text, TRUE);
    PERFORM rpc_contrato_condicion_guardar(v_ctr, jsonb_build_object('cod_aux', 'TEST768', 'descuenta_indisponibilidad', FALSE,
        'prorratea', TRUE, 'base_dias', 'calendario', 'regla_uf', 'ultimo_dia'));
    BEGIN PERFORM rpc_cliente_regla_referencia_guardar('TEST768', '{"exige_oc": true, "tipo_oc": "ABCD"}'); RAISE EXCEPTION 'FALLO: código inválido';
    EXCEPTION WHEN invalid_parameter_value THEN GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT; RAISE NOTICE '2a %', v_msg; END;
    PERFORM rpc_cliente_regla_referencia_guardar('TEST768', jsonb_build_object('exige_oc', TRUE, 'tipo_oc', '801',
        'exige_hes', TRUE, 'tipo_hes', '802', 'factura_por_hes', TRUE, 'notas', 'Prueba: OC 801 + HES 802, una factura por HES'));
    v_j := rpc_reglas_referencia_lista();
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_j->'reglas') r WHERE r->>'cod_aux' = 'TEST768' AND (r->>'factura_por_hes')::BOOLEAN) THEN
        RAISE EXCEPTION 'FALLO: regla no guardada %', v_j;
    END IF;
    PERFORM rpc_tarifa_guardar(jsonb_build_object('contrato_id', v_ctr, 'modalidad', 'mensual', 'valor', 100, 'moneda', 'UF',
        'horas_incluidas_mes', 200, 'valor_hora_extra', 0.5, 'vigente_desde', '2026-11-01'));

    -- Genera SIN escribir la UF: toma la oficial del 30-11.
    v_ep := (rpc_estado_pago_generar(v_ctr, '2026-11-01', NULL)->>'id')::UUID;
    SELECT * INTO v_e FROM estado_pago WHERE id = v_ep;
    IF v_e.valor_uf <> 40000 OR v_e.valor_uf_fuente <> 'oficial' OR v_e.valor_uf_fecha <> '2026-11-30' THEN
        RAISE EXCEPTION 'FALLO UF automática: % % %', v_e.valor_uf, v_e.valor_uf_fuente, v_e.valor_uf_fecha;
    END IF;
    RAISE NOTICE '3a UF automática del 30-11: % (%), neto %', v_e.valor_uf, v_e.valor_uf_fuente, v_e.neto;
    BEGIN PERFORM rpc_estado_pago_generar(v_ctr, '2026-11-01', 39000); RAISE EXCEPTION 'FALLO: aceptó UF distinta a la oficial sin motivo';
    EXCEPTION WHEN invalid_parameter_value THEN GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT; RAISE NOTICE '3b %', v_msg; END;

    -- ── Fuga: PRUEBA-02 trabajó 20 h más de lo cobrado (días D con GPS) ──
    v_j := rpc_estado_pago_fuga('2026-11-01');
    RAISE NOTICE '4a fuga: %', (SELECT jsonb_agg(a) FROM jsonb_array_elements(v_j->'alertas') a WHERE a->>'contrato' = 'TEST-EP-768');
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_j->'alertas') a WHERE a->>'contrato' = 'TEST-EP-768'
                   AND a->>'tipo' = 'horas_extra_sin_cobrar' AND a->>'patente' = 'PRUEBA-02' AND (a->>'horas')::NUMERIC = 20.0
                   AND (a->>'monto_estimado')::NUMERIC BETWEEN 399000 AND 401000) THEN
        RAISE EXCEPTION 'FALLO: no detectó horas extra sin cobrar';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_j->'alertas') a WHERE a->>'contrato' = 'TEST-EP-768' AND a->>'patente' = 'PRUEBA-01') THEN
        RAISE EXCEPTION 'FALLO: alerta en PRUEBA-01 sin motivo';
    END IF;
    -- El contrato pasa a descontar la indisponibilidad y nadie regenera: el estado de pago cobra de más.
    PERFORM rpc_contrato_condicion_guardar(v_ctr, jsonb_build_object('cod_aux', 'TEST768', 'descuenta_indisponibilidad', TRUE,
        'umbral_horas', 24, 'prorratea', TRUE, 'base_dias', 'calendario'));
    v_j := rpc_estado_pago_fuga('2026-11-01');
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_j->'alertas') a WHERE a->>'contrato' = 'TEST-EP-768'
                   AND a->>'tipo' = 'indisponibilidad_sin_descuento' AND a->>'patente' = 'PRUEBA-01' AND (a->>'dias')::INT = 2
                   AND (a->>'monto_estimado')::NUMERIC = -266667 AND a->>'sentido' = 'cobrado_de_mas') THEN
        RAISE EXCEPTION 'FALLO: no detectó M sin descuento: %', v_j;
    END IF;
    RAISE NOTICE '4b M/T/F sin descuento detectado: ok';
    PERFORM rpc_estado_pago_generar(v_ctr, '2026-11-01', NULL);
    v_j := rpc_estado_pago_fuga('2026-11-01');
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_j->'alertas') a WHERE a->>'contrato' = 'TEST-EP-768' AND a->>'tipo' = 'indisponibilidad_sin_descuento') THEN
        RAISE EXCEPTION 'FALLO: la alerta sigue tras regenerar';
    END IF;
    SELECT * INTO v_e FROM estado_pago WHERE id = v_ep;
    -- TEST-01 4.000.000 − 266.667 ; PRUEBA-02 28/30 = 3.733.333 + 93,33 h extra × 20.000 = 1.866.667
    IF v_e.neto <> 9333333 THEN
        RAISE EXCEPTION 'FALLO neto: % · %', v_e.neto, (SELECT jsonb_agg(jsonb_build_array(patente, concepto, cantidad, monto)) FROM estado_pago_linea WHERE estado_pago_id = v_ep);
    END IF;
    RAISE NOTICE '4c regenerado con descuento: neto %', v_e.neto;

    -- ── UF a mano solo con motivo; vuelve a la oficial ──────────────────
    BEGIN PERFORM rpc_estado_pago_uf_cambiar(v_ep, 41000, 'x'); RAISE EXCEPTION 'FALLO: UF sin motivo';
    EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE '5a UF sin motivo rechazada: ok'; END;
    BEGIN PERFORM rpc_estado_pago_uf_cambiar(v_ep, 41, 'valor imposible'); RAISE EXCEPTION 'FALLO: UF fuera de rango';
    EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE '5b UF fuera de rango rechazada: ok'; END;
    PERFORM rpc_estado_pago_uf_cambiar(v_ep, 41000, 'El contrato fija la UF del día de la orden de compra');
    PERFORM rpc_estado_pago_generar(v_ctr, '2026-11-01', NULL);   -- regenerar respeta la UF manual
    SELECT * INTO v_e FROM estado_pago WHERE id = v_ep;
    IF v_e.valor_uf <> 41000 OR v_e.valor_uf_fuente <> 'manual' OR v_e.valor_uf_motivo NOT LIKE 'El contrato%' THEN
        RAISE EXCEPTION 'FALLO UF manual: % % %', v_e.valor_uf, v_e.valor_uf_fuente, v_e.valor_uf_motivo;
    END IF;
    PERFORM rpc_estado_pago_uf_cambiar(v_ep, NULL, 'Se vuelve a la UF oficial');
    SELECT * INTO v_e FROM estado_pago WHERE id = v_ep;
    IF v_e.valor_uf <> 40000 OR v_e.valor_uf_fuente <> 'oficial' OR v_e.neto <> 9333333 THEN
        RAISE EXCEPTION 'FALLO volver a oficial: % % %', v_e.valor_uf, v_e.valor_uf_fuente, v_e.neto;
    END IF;
    RAISE NOTICE '5c UF manual con motivo (sobrevive a regenerar) y vuelta a la oficial: ok · %',
        (SELECT string_agg(detalle, ' | ') FROM estado_pago_evento WHERE estado_pago_id = v_ep AND evento = 'uf_cambiada');

    -- ── Enviar y responder con referencias (anon) ───────────────────────
    v_j := rpc_estado_pago_detalle(v_ep);
    IF jsonb_array_length(v_j->'referencias_faltan') <> 2 THEN RAISE EXCEPTION 'FALLO faltan inicial: %', v_j->'referencias_faltan'; END IF;
    RAISE NOTICE '6a faltan antes de enviar: %', v_j->'referencias_faltan';
    v_tok := rpc_estado_pago_enviar(v_ep, 15)->>'token';

    EXECUTE 'RESET ROLE';
    PERFORM set_config('request.jwt.claims', '', TRUE);
    PERFORM set_config('role', 'anon', TRUE);
    BEGIN PERFORM count(*) FROM estado_pago_referencia; RAISE EXCEPTION 'FALLO: anon lee referencias';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '6b anon no lee referencias: ok'; END;
    BEGIN PERFORM rpc_estado_pago_referencia_guardar(v_ep, '{"tipo":"HES","numero":"1","fecha":"2026-12-01"}'); RAISE EXCEPTION 'FALLO: anon guarda ref';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '6c anon no usa la RPC interna: ok'; END;
    v_j := rpc_estado_pago_publico(v_tok);
    IF NOT (v_j->'pide'->>'hes')::BOOLEAN OR NOT (v_j->'pide'->>'factura_por_hes')::BOOLEAN OR v_j::TEXT ~ 'contrato_id|activo_id|token|"id"' THEN
        RAISE EXCEPTION 'FALLO público: %', v_j->'pide';
    END IF;
    RAISE NOTICE '6d el link pide: %', v_j->'pide';
    -- Una patente que no está en el estado de pago: falla TODO (no queda aprobado).
    BEGIN
        PERFORM rpc_estado_pago_responder(v_tok, 'aprobar', 'Jefa de prueba', NULL, jsonb_build_array(
            jsonb_build_object('tipo', 'HES', 'numero', '1000009', 'fecha', '2026-12-02', 'patentes', jsonb_build_array('ZZZZ-99'))));
        RAISE EXCEPTION 'FALLO: aceptó patente ajena';
    EXCEPTION WHEN invalid_parameter_value THEN GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT; RAISE NOTICE '6e %', v_msg; END;
    EXECUTE 'RESET ROLE';
    IF (SELECT estado FROM fn_ep_por_token(v_tok)) <> 'enviado' THEN RAISE EXCEPTION 'FALLO: quedó aprobado con error'; END IF;
    PERFORM set_config('role', 'anon', TRUE);
    v_j := rpc_estado_pago_responder(v_tok, 'aprobar', 'Jefa de prueba, administradora de contrato', NULL, jsonb_build_array(
        jsonb_build_object('tipo', 'OC', 'numero', '4500001', 'fecha', '2026-10-01'),
        jsonb_build_object('tipo', 'HES', 'numero', '1000001', 'fecha', '2026-12-02', 'patentes', jsonb_build_array('PRUEBA-01')),
        jsonb_build_object('tipo', 'HES', 'numero', '', 'fecha', NULL)));   -- fila vacía: se ignora
    IF (v_j->>'referencias')::INT <> 2 THEN RAISE EXCEPTION 'FALLO responder: %', v_j; END IF;
    EXECUTE 'RESET ROLE';
    RAISE NOTICE '6f aprobado con OC + HES por el cliente: %', v_j;

    -- ── Exportar: falta HES de PRUEBA-02 → bloquea ──────────────────────
    PERFORM set_config('role', 'authenticated', TRUE);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, TRUE);
    -- Con una sola HES no se divide y no falta nada; Comercial agrega la segunda SIN patentes → falta asignar.
    v_j := rpc_estado_pago_referencia_guardar(v_ep, jsonb_build_object('tipo', 'HES', 'numero', '1000002', 'fecha', '2026-12-03'));
    RAISE NOTICE '7a faltan con 2 HES sin asignar: %', v_j->'faltan';
    IF NOT (v_j->'faltan' ? 'HES 1000002: diga qué patentes cubre (una factura por HES)') OR NOT (v_j->'faltan' ? 'Patente PRUEBA02 sin HES') THEN
        RAISE EXCEPTION 'FALLO faltan: %', v_j->'faltan';
    END IF;
    BEGIN PERFORM rpc_estado_pago_exportar(ARRAY[v_ep], '2026-12-05'); RAISE EXCEPTION 'FALLO: exportó sin HES completa';
    EXCEPTION WHEN invalid_parameter_value THEN GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT; RAISE NOTICE '7b bloqueado: %', v_msg; END;
    -- Sin ninguna HES: «Falta la HES del cliente».
    FOR v_ref IN SELECT id FROM estado_pago_referencia WHERE estado_pago_id = v_ep AND tipo = 'HES' LOOP
        PERFORM rpc_estado_pago_referencia_quitar(v_ref);
    END LOOP;
    BEGIN PERFORM rpc_estado_pago_exportar(ARRAY[v_ep], '2026-12-05'); RAISE EXCEPTION 'FALLO: exportó sin HES';
    EXCEPTION WHEN invalid_parameter_value THEN GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
        IF v_msg NOT LIKE '%Falta la HES del cliente%' THEN RAISE EXCEPTION 'FALLO mensaje: %', v_msg; END IF;
        RAISE NOTICE '7c sin HES: %', v_msg; END;
    PERFORM rpc_estado_pago_referencia_guardar(v_ep, jsonb_build_object('tipo', 'HES', 'numero', '1000001', 'fecha', '2026-12-02',
                                                                        'patentes', jsonb_build_array('PRUEBA-01')));
    PERFORM rpc_estado_pago_referencia_guardar(v_ep, jsonb_build_object('tipo', 'HES', 'numero', '1000002', 'fecha', '2026-12-03',
                                                                        'patentes', jsonb_build_array('prueba 02')));
    IF jsonb_array_length(rpc_estado_pago_detalle(v_ep)->'referencias_faltan') <> 0 THEN
        RAISE EXCEPTION 'FALLO: aún faltan %', rpc_estado_pago_detalle(v_ep)->'referencias_faltan';
    END IF;

    -- ── Exportar dividido en 2 facturas, cada una con su HES ────────────
    v_j := rpc_estado_pago_exportar(ARRAY[v_ep], '2026-12-05');
    RAISE NOTICE '8a archivo: %', (SELECT jsonb_agg(jsonb_build_object('f', f->'factura', 'p', f->'patente', 'neto', f->'neto', 'iva', f->'iva',
                                                                         'refs', f->'referencias')) FROM jsonb_array_elements(v_j->'filas') f);
    IF (SELECT sum((f->>'neto')::NUMERIC) FROM jsonb_array_elements(v_j->'filas') f WHERE (f->>'factura')::INT = 1) <> 3733333
       OR (SELECT sum((f->>'neto')::NUMERIC) FROM jsonb_array_elements(v_j->'filas') f WHERE (f->>'factura')::INT = 2) <> 5600000
       OR (SELECT sum((f->>'iva')::NUMERIC) FROM jsonb_array_elements(v_j->'filas') f WHERE (f->>'factura')::INT = 1) <> 709333
       OR (SELECT sum((f->>'iva')::NUMERIC) FROM jsonb_array_elements(v_j->'filas') f WHERE (f->>'factura')::INT = 2) <> 1064000 THEN
        RAISE EXCEPTION 'FALLO división por HES: %', v_j;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_j->'filas') f
                    WHERE (f->>'factura')::INT = 2 AND (f->>'n_facturas')::INT = 2
                      AND f->'referencias' = jsonb_build_array(
                          jsonb_build_object('tipo', 'OC', 'codigo', '801', 'numero', '4500001', 'fecha', '2026-10-01', 'posicion', NULL),
                          jsonb_build_object('tipo', 'HES', 'codigo', '802', 'numero', '1000002', 'fecha', '2026-12-03', 'posicion', NULL))) THEN
        RAISE EXCEPTION 'FALLO referencias de la factura 2: %', v_j;
    END IF;
    RAISE NOTICE '8b 2 facturas: OC 801 en ambas, HES 802 una en cada una; IVA por factura: ok';

    RAISE EXCEPTION 'ROLLBACK_OK %', 'todas las pruebas pasaron';
END $$;
