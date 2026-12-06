-- Prueba de MIG771 (precisión del motor de conciliación) contra producción.
-- Todo se deshace al final con RAISE 'ROLLBACK_OK'. Para probar ANTES de
-- aplicar se corre concatenada después del cuerpo de la migración (sin BEGIN/COMMIT).
-- Datos INVENTADOS en 2027 (fuera de la ventana real de Softland), clientes
-- TEST770A-D con RUT de juguete y una OC de prueba:
--   1. Factura emitida DESPUÉS del abono → no es exacta (ni por monto ni el mismo día sin folio).
--      Con el folio en la glosa el mismo día sí es exacta.
--   2. Pago ya registrado en Softland por ese monto (±3 días) → «Ya registrado en Softland»,
--      se confirma como contabilizado y NO sale en el archivo de carga.
--   3. Dos facturas abiertas del mismo monto → «Revisar» con la más antigua primero (también
--      el segundo abono, aunque la reserva deje un solo candidato).
--   4. Control: única factura emitida antes → exacta. Cargo con OC y mismo monto → exacta.
--   5. Permisos: bodeguero sin acceso; anon sin EXECUTE; las internas cerradas.

DO $$
DECLARE
    v_adm  UUID := (SELECT id FROM usuarios_perfil WHERE rol::text = 'administrador' AND activo ORDER BY nombre_completo LIMIT 1);
    v_bod  UUID := (SELECT id FROM usuarios_perfil WHERE rol::text = 'bodeguero' AND activo LIMIT 1);
    v_j JSONB; v_s JSONB; v_id UUID; v_n INTEGER;
BEGIN
    IF v_adm IS NULL OR v_bod IS NULL THEN RAISE EXCEPTION 'FALLO: faltan usuarios de prueba (% %)', v_adm, v_bod; END IF;
    IF EXISTS (SELECT 1 FROM softland_auxiliar WHERE fn_banco_rut_norm(rut) IN ('111111111','222222222','333333333','444444444'))
       OR EXISTS (SELECT 1 FROM softland_cxc_mov WHERE cpb_ano = 2027)
       OR EXISTS (SELECT 1 FROM softland_oc WHERE num_oc = 9977001) THEN
        RAISE EXCEPTION 'FALLO: los datos de juguete chocan con datos reales; cambiar RUT/año/OC de prueba';
    END IF;

    -- ── Datos de juguete (como postgres) ────────────────────────────────
    INSERT INTO softland_auxiliar (cod_aux, rut, nombre, es_cliente) VALUES
        ('TEST770A', '11111111-1', 'CLIENTE PRUEBA A SPA', TRUE),
        ('TEST770B', '22222222-2', 'CLIENTE PRUEBA B SPA', TRUE),
        ('TEST770C', '33333333-3', 'CLIENTE PRUEBA C SPA', TRUE),
        ('TEST770D', '44444444-4', 'CLIENTE PRUEBA D SPA', TRUE),
        ('TEST770P', '55555555-5', 'PROVEEDOR PRUEBA LTDA', FALSE);
    INSERT INTO softland_cxc_mov (cpb_ano, area_cod, cpb_num, mov_num, pct_cod, cod_aux, ttd_cod, num_doc, tip_ref, num_ref,
                                  fecha, vence, cpb_fec, debe, haber, glosa) VALUES
        -- 1. A: factura posterior al abono (05-03) y otra del mismo día del abono sin folio (20-03).
        (2027, 'T770', 'F1', 1, '1-1-04', 'TEST770A', 'V1', 99770001, 'V1', 99770001, '2027-03-10', '2027-04-09', '2027-03-10', 1234567, 0, 'FACTURA PRUEBA'),
        (2027, 'T770', 'F2', 1, '1-1-04', 'TEST770A', 'V1', 99770002, 'V1', 99770002, '2027-03-20', '2027-04-19', '2027-03-20', 765432, 0, 'FACTURA PRUEBA'),
        (2027, 'T770', 'F3', 1, '1-1-04', 'TEST770A', 'V1', 99770003, 'V1', 99770003, '2027-03-20', '2027-04-19', '2027-03-20', 345678, 0, 'FACTURA PRUEBA'),
        -- 2. B: dos facturas de 2.000.000; Softland ya aplicó el depósito del 11-03 a la de enero.
        (2027, 'T770', 'F4', 1, '1-1-04', 'TEST770B', 'V1', 99770010, 'V1', 99770010, '2027-01-01', '2027-01-31', '2027-01-01', 2000000, 0, 'FACTURA PRUEBA'),
        (2027, 'T770', 'F5', 1, '1-1-04', 'TEST770B', 'V1', 99770011, 'V1', 99770011, '2027-02-01', '2027-03-03', '2027-02-01', 2000000, 0, 'FACTURA PRUEBA'),
        (2027, 'T770', 'P1', 1, '1-1-04', 'TEST770B', 'TE', 11032027, 'V1', 99770010, '2027-03-11', NULL, '2027-03-11', 0, 2000000, 'PAGO PRUEBA'),
        -- 3. C: dos facturas abiertas de 3.000.000 (enero y febrero), sin pago en Softland.
        (2027, 'T770', 'F6', 1, '1-1-04', 'TEST770C', 'V1', 99770022, 'V1', 99770022, '2027-02-05', '2027-03-07', '2027-02-05', 3000000, 0, 'FACTURA PRUEBA'),
        (2027, 'T770', 'F7', 1, '1-1-04', 'TEST770C', 'V1', 99770021, 'V1', 99770021, '2027-01-05', '2027-02-04', '2027-01-05', 3000000, 0, 'FACTURA PRUEBA'),
        -- 4. D: única factura, emitida antes del abono.
        (2027, 'T770', 'F8', 1, '1-1-04', 'TEST770D', 'V1', 99770031, 'V1', 99770031, '2027-02-01', '2027-03-03', '2027-02-01', 555555, 0, 'FACTURA PRUEBA');
    INSERT INTO softland_oc (num_inter_oc, num_oc, fecha_oc, estado, cod_aux, proveedor, neto, total_oc)
    VALUES (-770001, 9977001, '2027-03-01', 'AP', 'TEST770P', 'PROVEEDOR PRUEBA LTDA', 400000, 476000);

    -- ── Bodeguero: no ve ni confirma ────────────────────────────────────
    PERFORM set_config('role', 'authenticated', TRUE);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_bod, 'role', 'authenticated')::text, TRUE);
    BEGIN PERFORM rpc_banco_confirmar_softland(ARRAY[gen_random_uuid()]); RAISE EXCEPTION 'FALLO: bodeguero confirma «ya en Softland»';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '0a bodeguero sin confirmar ya-en-Softland: ok'; END;
    BEGIN PERFORM rpc_banco_bandeja(); RAISE EXCEPTION 'FALLO: bodeguero ve la bandeja';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '0b bodeguero sin bandeja: ok'; END;

    -- ── Administrador carga la cartola de juguete ───────────────────────
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_adm, 'role', 'authenticated')::text, TRUE);
    v_j := rpc_banco_cargar_cartola(
        jsonb_build_object('cuenta', 'CTA-PRUEBA-770', 'archivo_hash', md5('prueba-770-' || clock_timestamp()::text),
                           'archivo_nombre', 'prueba-770.csv', 'desde', '2027-03-05', 'hasta', '2027-03-20'),
        jsonb_build_array(
            jsonb_build_object('fecha', '2027-03-05', 'glosa', '0111111111 Transf. CLIENTE PRUEBA A', 'monto', 1234567),
            jsonb_build_object('fecha', '2027-03-20', 'glosa', '0111111111 Transf. CLIENTE PRUEBA A', 'monto', 765432),
            jsonb_build_object('fecha', '2027-03-20', 'glosa', '0111111111 PAGO FACTURA 99770003', 'monto', 345678),
            jsonb_build_object('fecha', '2027-03-10', 'glosa', '0222222222 Transf. CLIENTE PRUEBA B', 'monto', 2000000),
            jsonb_build_object('fecha', '2027-03-10', 'glosa', '0333333333 Transf. CLIENTE PRUEBA C', 'monto', 3000000),
            jsonb_build_object('fecha', '2027-03-11', 'glosa', '0333333333 Transf. CLIENTE PRUEBA C ', 'monto', 3000000),
            jsonb_build_object('fecha', '2027-03-10', 'glosa', '0444444444 Transf. CLIENTE PRUEBA D', 'monto', 555555),
            jsonb_build_object('fecha', '2027-03-12', 'glosa', 'PAGO OC 9977001 PROVEEDOR PRUEBA', 'monto', -476000)));
    IF (v_j->>'nuevos')::INT <> 8 THEN RAISE EXCEPTION 'FALLO carga: %', v_j; END IF;

    -- 1. Factura posterior al abono: nunca exacta.
    SELECT sugerencia INTO v_s FROM banco_movimiento WHERE cuenta = 'CTA-PRUEBA-770' AND fecha = '2027-03-05';
    IF v_s->>'confianza' IS NOT DISTINCT FROM 'exacta' OR v_s->'lineas' @> '[{"folio": 99770001}]' THEN
        RAISE EXCEPTION 'FALLO 1a: propone la factura emitida después del abono: %', v_s;
    END IF;
    RAISE NOTICE '1a factura posterior al abono no se propone (%: %): ok', v_s->>'confianza', v_s->>'razon';
    SELECT sugerencia INTO v_s FROM banco_movimiento WHERE cuenta = 'CTA-PRUEBA-770' AND fecha = '2027-03-20' AND abono = 765432;
    IF v_s->>'confianza' IS NOT DISTINCT FROM 'exacta' OR v_s->'lineas' @> '[{"folio": 99770002}]' THEN
        RAISE EXCEPTION 'FALLO 1b: el mismo día sin folio en la glosa no puede ser exacta: %', v_s;
    END IF;
    RAISE NOTICE '1b mismo día sin folio no se propone: ok';
    SELECT sugerencia INTO v_s FROM banco_movimiento WHERE cuenta = 'CTA-PRUEBA-770' AND fecha = '2027-03-20' AND abono = 345678;
    IF v_s->>'confianza' <> 'exacta' OR v_s->>'motor' <> 'folio' OR NOT v_s->'lineas' @> '[{"folio": 99770003}]'
       OR coalesce(v_s->>'regla_usada', '') = '' THEN
        RAISE EXCEPTION 'FALLO 1c: con folio en la glosa el mismo día debe ser exacta: %', v_s;
    END IF;
    RAISE NOTICE '1c mismo día con folio en la glosa = exacta («%»): ok', v_s->>'regla_usada';

    -- 2. Ya registrado en Softland.
    SELECT id, sugerencia INTO v_id, v_s FROM banco_movimiento WHERE cuenta = 'CTA-PRUEBA-770' AND abono = 2000000;
    IF v_s->>'confianza' <> 'softland' OR v_s->>'regla_usada' <> 'Ya registrado en Softland'
       OR NOT v_s->'lineas' @> '[{"folio": 99770010, "monto": 2000000}]' OR v_s->'lineas' @> '[{"folio": 99770011}]'
       OR v_s->'softland'->>'ttd_cod' <> 'TE' OR v_s->'softland'->>'cpb_num' <> 'P1' THEN
        RAISE EXCEPTION 'FALLO 2a: el pago ya en Softland debe quedar «ya registrado»: %', v_s;
    END IF;
    RAISE NOTICE '2a ya registrado en Softland: %', v_s->>'razon';
    -- No entra al lote de exactas.
    v_j := rpc_banco_confirmar_lote(ARRAY[v_id]);
    IF (v_j->>'confirmados')::INT <> 0 THEN RAISE EXCEPTION 'FALLO 2b: «ya en Softland» entró al lote de exactas: %', v_j; END IF;
    v_j := rpc_banco_confirmar_softland(ARRAY[v_id]);
    IF (v_j->>'confirmados')::INT <> 1 THEN RAISE EXCEPTION 'FALLO 2c: no confirma ya-en-Softland: %', v_j; END IF;
    IF NOT EXISTS (SELECT 1 FROM banco_movimiento WHERE id = v_id AND estado = 'conciliado')
       OR NOT EXISTS (SELECT 1 FROM banco_conciliacion WHERE movimiento_id = v_id AND motor = 'softland' AND folio = 99770010 AND deshecho_at IS NULL) THEN
        RAISE EXCEPTION 'FALLO 2c: no quedó conciliado contra la factura que pagó Softland';
    END IF;
    v_j := rpc_banco_exportar(NULL, NULL, TRUE, FALSE);
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_j->'filas') f WHERE (f->>'folio')::BIGINT = 99770010) THEN
        RAISE EXCEPTION 'FALLO 2d: lo ya contabilizado en Softland sale en el archivo de carga';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(rpc_banco_bandeja()->'cerrados') c
                WHERE c->>'id' = v_id::TEXT AND NOT c->'lineas' @> '[{"motor": "softland"}]') THEN
        RAISE EXCEPTION 'FALLO 2e: la bandeja no marca la línea como ya en Softland';
    END IF;
    -- La factura de febrero (abierta) sigue disponible: nadie la tomó.
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(rpc_banco_buscar('cliente prueba b')->'documentos') d
                    WHERE (d->>'folio')::BIGINT = 99770011 AND (d->>'disponible')::NUMERIC = 2000000) THEN
        RAISE EXCEPTION 'FALLO 2f: la factura abierta del cliente B perdió disponible';
    END IF;
    RAISE NOTICE '2b-f fuera del lote, confirmado como contabilizado, fuera del archivo de carga: ok';
    -- Deshacer: vuelve a «ya registrado» y no avisa «ya exportado».
    v_j := rpc_banco_deshacer(v_id, 'prueba');
    IF (v_j->>'ya_exportado')::BOOLEAN OR (SELECT sugerencia->>'confianza' FROM banco_movimiento WHERE id = v_id) <> 'softland' THEN
        RAISE EXCEPTION 'FALLO 2g: deshacer: % / %', v_j, (SELECT sugerencia FROM banco_movimiento WHERE id = v_id);
    END IF;
    RAISE NOTICE '2g deshacer vuelve a «ya registrado», sin aviso de exportado: ok';

    -- 3. Dos facturas iguales → revisar, la más antigua primero (los dos abonos).
    FOR v_s IN SELECT sugerencia FROM banco_movimiento WHERE cuenta = 'CTA-PRUEBA-770' AND abono = 3000000 ORDER BY fecha LOOP
        IF v_s->>'confianza' = 'exacta' OR v_s->>'razon' NOT LIKE 'Hay 2 facturas de igual monto: elija la del período pagado%' THEN
            RAISE EXCEPTION 'FALLO 3: dos facturas iguales deben ir a revisar: %', v_s;
        END IF;
    END LOOP;
    SELECT sugerencia INTO v_s FROM banco_movimiento WHERE cuenta = 'CTA-PRUEBA-770' AND abono = 3000000 AND fecha = '2027-03-10';
    IF NOT v_s->'lineas' @> '[{"folio": 99770021}]' OR NOT v_s->'alternativas' @> '[[{"folio": 99770022}]]' THEN
        RAISE EXCEPTION 'FALLO 3b: debe proponer la más antigua y ofrecer la otra: %', v_s;
    END IF;
    RAISE NOTICE '3 dos facturas iguales → revisar, más antigua primero: %', v_s->>'razon';

    -- 4. Controles: exacta legítima y cargo por OC intactos.
    SELECT sugerencia INTO v_s FROM banco_movimiento WHERE cuenta = 'CTA-PRUEBA-770' AND abono = 555555;
    IF v_s->>'confianza' <> 'exacta' OR NOT v_s->'lineas' @> '[{"folio": 99770031}]' OR v_s->>'regla_usada' NOT LIKE 'Monto exacto%' THEN
        RAISE EXCEPTION 'FALLO 4a: la única factura emitida antes debe ser exacta: %', v_s;
    END IF;
    SELECT sugerencia INTO v_s FROM banco_movimiento WHERE cuenta = 'CTA-PRUEBA-770' AND cargo = 476000;
    IF v_s->>'confianza' <> 'exacta' OR v_s->>'motor' <> 'oc' OR NOT v_s->'lineas' @> '[{"destino": "proveedor", "cod_aux": "TEST770P"}]' THEN
        RAISE EXCEPTION 'FALLO 4b: cargo con OC y mismo monto debe seguir exacto: %', v_s;
    END IF;
    RAISE NOTICE '4 exacta legítima y cargo por OC exactos: ok';
    -- Toda sugerencia trae la regla usada.
    SELECT count(*) INTO v_n FROM banco_movimiento
     WHERE cuenta = 'CTA-PRUEBA-770' AND sugerencia IS NOT NULL AND coalesce(sugerencia->>'regla_usada', '') = '';
    IF v_n > 0 THEN RAISE EXCEPTION 'FALLO 4c: % sugerencias sin regla usada', v_n; END IF;
    RAISE NOTICE '4c todas las sugerencias traen la regla usada: ok';

    -- 5. Permisos.
    PERFORM set_config('role', 'postgres', TRUE);
    IF has_function_privilege('anon', 'rpc_banco_confirmar_softland(uuid[])', 'EXECUTE')
       OR NOT has_function_privilege('authenticated', 'rpc_banco_confirmar_softland(uuid[])', 'EXECUTE')
       OR has_function_privilege('authenticated', 'fn_banco_sugerir_interno(uuid[])', 'EXECUTE')
       OR has_function_privilege('authenticated', 'fn_banco_preparar_docs(uuid[])', 'EXECUTE')
       OR has_function_privilege('authenticated', 'fn_banco_preparar_pagos_softland(uuid[])', 'EXECUTE')
       OR has_function_privilege('anon', 'rpc_banco_bandeja()', 'EXECUTE')
       OR has_function_privilege('anon', 'rpc_banco_exportar(date, date, boolean, boolean)', 'EXECUTE')
       OR has_function_privilege('anon', 'rpc_banco_deshacer(uuid, text)', 'EXECUTE')
       OR NOT has_function_privilege('authenticated', 'rpc_banco_bandeja()', 'EXECUTE') THEN
        RAISE EXCEPTION 'FALLO 5: permisos de funciones alterados';
    END IF;
    IF position('pg_advisory_xact_lock' IN pg_get_functiondef('rpc_banco_exportar(date, date, boolean, boolean)'::regprocedure)) = 0 THEN
        RAISE EXCEPTION 'FALLO 5b: se perdió el candado de MIG770 en la exportación';
    END IF;
    RAISE NOTICE '5 permisos: anon sin nada, internas cerradas, RPC con sesión: ok';

    RAISE EXCEPTION 'ROLLBACK_OK';
END $$;
