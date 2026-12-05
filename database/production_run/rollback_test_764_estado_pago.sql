-- Prueba de MIG764 (estado de pago) contra producción. Todo se deshace al final
-- con RAISE 'ROLLBACK_OK'. Para probar ANTES de aplicar se corre concatenada
-- después del cuerpo de la migración (sin BEGIN/COMMIT).
-- Datos INVENTADOS: contrato TEST-EP-764, cliente Softland TEST764 y el equipo
-- de prueba TEST-01 (es_prueba). Montos de juguete.
-- Usuarios: administrador (todo), comercial (tarifas + generar), bodeguero
-- (nada, ni por RPC ni leyendo tablas) y anon (solo el link con token).

DO $$
DECLARE
    v_admin UUID := (SELECT id FROM usuarios_perfil WHERE rol::text = 'administrador' AND activo ORDER BY nombre_completo LIMIT 1);
    v_com   UUID := (SELECT id FROM usuarios_perfil WHERE rol::text = 'comercial' AND activo LIMIT 1);
    v_bod   UUID := (SELECT id FROM usuarios_perfil WHERE rol::text = 'bodeguero' AND activo LIMIT 1);
    v_act   UUID := (SELECT id FROM activos WHERE codigo = 'TEST-01');
    v_ctr UUID; v_ep UUID; v_ep2 UUID; v_j JSONB; v_tok TEXT; v_msg TEXT; v_n INTEGER; v_ok BOOLEAN; v_e estado_pago%ROWTYPE;
    v_d DATE;
BEGIN
    IF v_admin IS NULL OR v_com IS NULL OR v_bod IS NULL OR v_act IS NULL THEN
        RAISE EXCEPTION 'FALLO: faltan usuarios o equipo de prueba (% % % %)', v_admin, v_com, v_bod, v_act;
    END IF;

    -- Datos de juguete (como postgres).
    INSERT INTO contratos (codigo, nombre, cliente, estado, fecha_inicio)
    VALUES ('TEST-EP-764', 'Contrato de prueba estado de pago', 'Cliente de prueba', 'activo', '2026-01-01') RETURNING id INTO v_ctr;
    INSERT INTO softland_auxiliar (cod_aux, rut, nombre, es_cliente) VALUES ('TEST764', '11111111-1', 'CLIENTE DE PRUEBA SPA', TRUE);
    UPDATE activos SET contrato_id = v_ctr WHERE id = v_act;
    -- Noviembre (30 días): 28 A + 2 M.
    FOR v_d IN SELECT generate_series('2026-11-01'::DATE, '2026-11-30'::DATE, '1 day')::DATE LOOP
        INSERT INTO estado_diario_flota (activo_id, fecha, contrato_id, estado_codigo, override_manual, calculado_auto)
        VALUES (v_act, v_d, v_ctr, CASE WHEN v_d IN ('2026-11-10', '2026-11-11') THEN 'M' ELSE 'A' END, TRUE, FALSE)
        ON CONFLICT (activo_id, fecha) DO UPDATE SET contrato_id = EXCLUDED.contrato_id, estado_codigo = EXCLUDED.estado_codigo;
    END LOOP;

    -- ── Bodeguero: no ve ni toca nada ───────────────────────────────────
    PERFORM set_config('role', 'authenticated', TRUE);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_bod, 'role', 'authenticated')::text, TRUE);
    BEGIN PERFORM rpc_tarifas_panel(); RAISE EXCEPTION 'FALLO: bodeguero ve tarifas';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '1a bodeguero sin panel de tarifas: ok'; END;
    BEGIN PERFORM rpc_tarifa_guardar(jsonb_build_object('contrato_id', v_ctr, 'modalidad', 'mensual', 'valor', 1, 'vigente_desde', '2026-11-01'));
          RAISE EXCEPTION 'FALLO: bodeguero carga tarifa';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '1b bodeguero no carga tarifas: ok'; END;
    BEGIN PERFORM rpc_estado_pago_lista('2026-11-01'); RAISE EXCEPTION 'FALLO: bodeguero ve estados de pago';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '1c bodeguero sin lista: ok'; END;
    BEGIN INSERT INTO contrato_tarifa (contrato_id, modalidad, valor, vigente_desde) VALUES (v_ctr, 'mensual', 1, '2026-11-01');
          RAISE EXCEPTION 'FALLO: bodeguero inserta directo';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '1d insert directo bloqueado: ok'; END;

    -- ── Comercial: condiciones + tarifa ─────────────────────────────────
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_com, 'role', 'authenticated')::text, TRUE);
    PERFORM rpc_contrato_condicion_guardar(v_ctr, jsonb_build_object('cod_aux', 'TEST764', 'descuenta_indisponibilidad', TRUE,
        'umbral_horas', 24, 'modo_umbral', 'total', 'prorratea', TRUE, 'base_dias', 'calendario'));
    v_j := rpc_tarifa_guardar(jsonb_build_object('contrato_id', v_ctr, 'modalidad', 'mensual', 'valor', 3000000,
        'moneda', 'CLP', 'vigente_desde', '2026-11-01', 'motivo', 'prueba'));
    -- Una segunda desde la misma fecha se rechaza.
    BEGIN PERFORM rpc_tarifa_guardar(jsonb_build_object('contrato_id', v_ctr, 'modalidad', 'mensual', 'valor', 1, 'vigente_desde', '2026-11-01'));
          RAISE EXCEPTION 'FALLO: aceptó tarifa duplicada';
    EXCEPTION WHEN invalid_parameter_value THEN GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT; RAISE NOTICE '2a duplicada: %', v_msg; END;
    v_j := rpc_tarifas_panel();
    IF NOT (v_j->>'puede_editar')::BOOLEAN THEN RAISE EXCEPTION 'FALLO: comercial no puede editar'; END IF;
    RAISE NOTICE '2b comercial: panel con % contratos, % tarifas, % sin tarifa', jsonb_array_length(v_j->'contratos'),
        jsonb_array_length(v_j->'tarifas'), jsonb_array_length(v_j->'sin_tarifa');
    -- Importación: vista previa no deja nada.
    v_j := rpc_tarifas_importar(jsonb_build_array(
        jsonb_build_object('contrato', 'TEST-EP-764', 'patente', 'PRUEBA-01', 'modalidad', 'diaria', 'valor', 100000, 'vigente_desde', '2027-01-01'),
        jsonb_build_object('contrato', 'NO-EXISTE', 'modalidad', 'diaria', 'valor', 1, 'vigente_desde', '2027-01-01')), TRUE);
    IF (v_j->>'importadas')::INT <> 0 OR jsonb_array_length(v_j->'errores') <> 1 THEN RAISE EXCEPTION 'FALLO importar: %', v_j; END IF;
    IF EXISTS (SELECT 1 FROM contrato_tarifa WHERE contrato_id = v_ctr AND vigente_desde = '2027-01-01') THEN
        RAISE EXCEPTION 'FALLO: importación con errores dejó filas';
    END IF;
    RAISE NOTICE '2c importar con 1 error: todo o nada ok (%)', v_j->'errores';

    -- Comercial genera (permiso comercial/edit).
    v_j := rpc_estado_pago_generar(v_ctr, '2026-11-15');
    v_ep := (v_j->>'id')::UUID;
    SELECT * INTO v_e FROM estado_pago WHERE id = v_ep;
    RAISE NOTICE '3 generado: neto % iva % total % avisos %', v_e.neto, v_e.iva, v_e.total, v_e.avisos;
    -- 3.000.000 mes completo − 2 días × 100.000 = 2.800.000
    IF v_e.neto <> 2800000 OR v_e.iva <> 532000 OR v_e.total <> 3332000 THEN RAISE EXCEPTION 'FALLO cálculo: %', to_jsonb(v_e); END IF;
    IF NOT EXISTS (SELECT 1 FROM estado_pago_linea WHERE estado_pago_id = v_ep AND concepto = 'indisponibilidad'
                   AND monto = -200000 AND cantidad = 2 AND glosa LIKE '%2 día(s)%') THEN
        RAISE EXCEPTION 'FALLO: sin línea de indisponibilidad';
    END IF;
    RAISE NOTICE '3b línea arriendo: %', (SELECT glosa FROM estado_pago_linea WHERE estado_pago_id = v_ep AND concepto = 'arriendo');

    -- ── Admin: ajuste, regenerar (idempotente, conserva ajuste) ─────────
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, TRUE);
    PERFORM rpc_estado_pago_ajuste(v_ep, -50000, 'Descuento comercial acordado', v_act, NULL);
    BEGIN PERFORM rpc_estado_pago_ajuste(v_ep, 10, 'x'); RAISE EXCEPTION 'FALLO: ajuste sin motivo';
    EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE '4a ajuste sin motivo rechazado: ok'; END;
    v_j := rpc_estado_pago_generar(v_ctr, '2026-11-01');
    IF (v_j->>'id')::UUID <> v_ep THEN RAISE EXCEPTION 'FALLO: regenerar creó otro'; END IF;
    SELECT count(*) INTO v_n FROM estado_pago_linea WHERE estado_pago_id = v_ep;
    SELECT * INTO v_e FROM estado_pago WHERE id = v_ep;
    IF v_n <> 3 OR v_e.neto <> 2750000 OR v_e.version <> 2 THEN RAISE EXCEPTION 'FALLO regenerar: % líneas, neto %', v_n, v_e.neto; END IF;
    RAISE NOTICE '4b regenerado sin duplicar: % líneas, neto %, versión %', v_n, v_e.neto, v_e.version;

    -- Lista y detalle.
    v_j := rpc_estado_pago_lista('2026-11-01');
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_j->'estados') x WHERE (x->>'id')::UUID = v_ep) THEN RAISE EXCEPTION 'FALLO lista'; END IF;
    v_j := rpc_estado_pago_detalle(v_ep);
    IF v_j ? 'token_hash' THEN RAISE EXCEPTION 'FALLO: el detalle expone el hash'; END IF;

    -- Enviar → link.
    v_j := rpc_estado_pago_enviar(v_ep, 15);
    v_tok := v_j->>'token';
    IF v_tok !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'FALLO token %', v_tok; END IF;
    IF (SELECT token_hash FROM estado_pago WHERE id = v_ep) = v_tok THEN RAISE EXCEPTION 'FALLO: guarda el token en claro'; END IF;
    BEGIN PERFORM rpc_estado_pago_ajuste(v_ep, -1, 'después de enviado'); RAISE EXCEPTION 'FALLO: ajuste en enviado';
    EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE '5a enviado no se modifica: ok'; END;
    BEGIN PERFORM rpc_estado_pago_exportar(ARRAY[v_ep]); RAISE EXCEPTION 'FALLO: exportó sin aprobar';
    EXCEPTION WHEN invalid_parameter_value THEN GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT; RAISE NOTICE '5b exportar sin aprobar: %', v_msg; END;

    -- ── anon: solo por la función del token ─────────────────────────────
    EXECUTE 'RESET ROLE';
    PERFORM set_config('request.jwt.claims', '', TRUE);
    PERFORM set_config('role', 'anon', TRUE);
    BEGIN PERFORM count(*) FROM estado_pago; RAISE EXCEPTION 'FALLO: anon lee la tabla';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '6a anon no lee estado_pago: ok'; END;
    BEGIN PERFORM count(*) FROM contrato_tarifa; RAISE EXCEPTION 'FALLO: anon lee tarifas';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '6b anon no lee tarifas: ok'; END;
    BEGIN PERFORM rpc_estado_pago_lista('2026-11-01'); RAISE EXCEPTION 'FALLO: anon ejecuta la lista';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '6c anon no ejecuta la lista: ok'; END;
    v_j := rpc_estado_pago_publico(repeat('0', 64));
    IF (v_j->>'ok')::BOOLEAN THEN RAISE EXCEPTION 'FALLO: token falso abre'; END IF;
    v_j := rpc_estado_pago_publico(v_tok);
    IF NOT (v_j->>'ok')::BOOLEAN OR (v_j->>'total')::NUMERIC <> 3272500 OR jsonb_array_length(v_j->'lineas') <> 3 THEN
        RAISE EXCEPTION 'FALLO público: %', v_j;
    END IF;
    IF v_j::TEXT ~ 'contrato_id|activo_id|token' THEN RAISE EXCEPTION 'FALLO: el público expone ids: %', v_j; END IF;
    RAISE NOTICE '6d público ok: total % · %', v_j->>'total', v_j->'lineas'->0->>'glosa';
    BEGIN PERFORM rpc_estado_pago_responder(v_tok, 'observar', 'Jefe de prueba', ''); RAISE EXCEPTION 'FALLO: observar sin comentario';
    EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE '6e observar exige comentario: ok'; END;
    v_j := rpc_estado_pago_responder(v_tok, 'aprobar', 'Jefe de prueba, administrador de contrato', NULL);
    BEGIN PERFORM rpc_estado_pago_responder(v_tok, 'observar', 'Otro', 'cambio de opinión'); RAISE EXCEPTION 'FALLO: respondió dos veces';
    EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE '6f no se responde dos veces: ok'; END;
    EXECUTE 'RESET ROLE';

    SELECT * INTO v_e FROM estado_pago WHERE id = v_ep;
    IF v_e.estado <> 'aprobado' OR v_e.aprobado_por_nombre IS NULL THEN RAISE EXCEPTION 'FALLO aprobar: %', v_e.estado; END IF;
    RAISE NOTICE '6g aprobado por % el %', v_e.aprobado_por_nombre, v_e.aprobado_at;

    -- ── Exportar (admin) ────────────────────────────────────────────────
    PERFORM set_config('role', 'authenticated', TRUE);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, TRUE);
    v_j := rpc_estado_pago_exportar(ARRAY[v_ep], '2026-12-05');
    IF (SELECT sum((f->>'neto')::NUMERIC) FROM jsonb_array_elements(v_j->'filas') f) <> 2750000
       OR (SELECT sum((f->>'iva')::NUMERIC) FROM jsonb_array_elements(v_j->'filas') f) <> v_e.iva
       OR (v_j->'filas'->0->>'ceco') <> 'TEST-01' THEN
        RAISE EXCEPTION 'FALLO exportar: %', v_j;
    END IF;
    RAISE NOTICE '7 archivo: %', v_j->'filas';

    -- ── Conciliar con una factura inventada de Softland ─────────────────
    EXECUTE 'RESET ROLE';
    INSERT INTO softland_cxc_mov (cpb_ano, area_cod, cpb_num, mov_num, pct_cod, cod_aux, ttd_cod, num_doc, tip_ref, num_ref, fecha, debe)
    VALUES (2026, 'TST', 'T764', 1, '1-1-04', 'TEST764', 'V1', 9764001, 'V1', 9764001, '2026-12-03', v_e.total);
    INSERT INTO softland_cxc_linea (tipo, nro_int, n, folio, fecha, cod_aux, detalle, total, patente)
    VALUES ('F', 9764001, 1, 9764001, '2026-12-03', 'TEST764', 'ARRIENDO NOV PRUEBA-01', 2750000, 'PRUEBA-01');
    PERFORM set_config('role', 'authenticated', TRUE);
    v_j := rpc_estado_pago_conciliar('2026-11-01', TRUE);
    SELECT * INTO v_e FROM estado_pago WHERE id = v_ep;
    IF v_e.estado <> 'facturado' OR v_e.folio_softland <> 9764001 THEN RAISE EXCEPTION 'FALLO conciliar: % %', v_e.estado, v_j; END IF;
    RAISE NOTICE '8 conciliado: % · resultado %', v_e.folios_softland,
        (SELECT x->>'resultado' FROM jsonb_array_elements(v_j->'estados') x WHERE (x->>'id')::UUID = v_ep);

    -- ── UF + tarifa por patente desde mitad de mes (diciembre) ──────────
    PERFORM rpc_tarifa_guardar(jsonb_build_object('contrato_id', v_ctr, 'activo_id', v_act, 'modalidad', 'horaria', 'valor', 1,
        'moneda', 'UF', 'minimo_horas_mes', 200, 'vigente_desde', '2026-12-01'));
    EXECUTE 'RESET ROLE';
    FOR v_d IN SELECT generate_series('2026-12-01'::DATE, '2026-12-05'::DATE, '1 day')::DATE LOOP
        INSERT INTO estado_diario_flota (activo_id, fecha, contrato_id, estado_codigo, override_manual, calculado_auto)
        VALUES (v_act, v_d, v_ctr, 'A', TRUE, FALSE)
        ON CONFLICT (activo_id, fecha) DO UPDATE SET contrato_id = EXCLUDED.contrato_id, estado_codigo = 'A';
    END LOOP;
    PERFORM set_config('role', 'authenticated', TRUE);
    BEGIN PERFORM rpc_estado_pago_generar(v_ctr, '2026-12-01', NULL); RAISE EXCEPTION 'FALLO: generó UF sin valor UF';
    EXCEPTION WHEN invalid_parameter_value THEN GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT; RAISE NOTICE '9a sin UF: %', v_msg; END;
    v_j := rpc_estado_pago_generar(v_ctr, '2026-12-01', 40000);
    v_ep2 := (v_j->>'id')::UUID;
    RAISE NOTICE '9b diciembre UF: %', (SELECT jsonb_agg(jsonb_build_array(concepto, cantidad, unidad, precio_unitario, monto) ORDER BY orden)
                                          FROM estado_pago_linea WHERE estado_pago_id = v_ep2);
    -- 5 días A de 31, mínimo 200 h → 200·5/31 = 32,26 h a 40.000 = 1.290.323 (horas GPS de TEST-01 ≈ 0)
    IF NOT EXISTS (SELECT 1 FROM estado_pago_linea WHERE estado_pago_id = v_ep2 AND concepto = 'minimo_horas'
                   AND precio_unitario = 40000) THEN RAISE EXCEPTION 'FALLO: mínimo en UF'; END IF;

    -- ── Trigger del estado diario: completa el contrato solo en días recientes ──
    EXECUTE 'RESET ROLE';
    INSERT INTO estado_diario_flota (activo_id, fecha, estado_codigo, override_manual, calculado_auto)
    VALUES (v_act, CURRENT_DATE, 'D', TRUE, FALSE)
    ON CONFLICT (activo_id, fecha) DO UPDATE SET contrato_id = NULL, cliente = NULL, estado_codigo = 'D';
    IF (SELECT contrato_id FROM estado_diario_flota WHERE activo_id = v_act AND fecha = CURRENT_DATE) IS DISTINCT FROM v_ctr THEN
        RAISE EXCEPTION 'FALLO: el trigger no completó el contrato de hoy';
    END IF;
    UPDATE estado_diario_flota SET contrato_id = NULL, estado_codigo = 'A' WHERE activo_id = v_act AND fecha = '2026-11-05';
    IF (SELECT contrato_id FROM estado_diario_flota WHERE activo_id = v_act AND fecha = '2026-11-05') IS NOT NULL THEN
        RAISE EXCEPTION 'FALLO: el trigger reescribió un día viejo';
    END IF;
    RAISE NOTICE '10 trigger: hoy toma el contrato de la ficha; un día de hace un mes no se toca: ok';
    RAISE NOTICE '10b relleno de diciembre: % días con contrato, % sin (equipos sin contrato en la ficha)',
        (SELECT count(*) FROM estado_diario_flota WHERE fecha >= '2026-12-01' AND contrato_id IS NOT NULL),
        (SELECT count(*) FROM estado_diario_flota WHERE fecha >= '2026-12-01' AND contrato_id IS NULL);

    RAISE EXCEPTION 'ROLLBACK_OK %', 'todas las pruebas pasaron';
END $$;
