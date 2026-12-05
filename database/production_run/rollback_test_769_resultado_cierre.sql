-- Prueba de MIG769 (resultado por equipo + cierre mensual) contra producción.
-- Todo se deshace al final con RAISE 'ROLLBACK_OK'. Para probar ANTES de
-- aplicar se corre concatenada después del cuerpo de la migración (sin BEGIN/COMMIT).
-- Datos INVENTADOS en marzo-2025 (Softland CxC parte en 2026: el mes está vacío):
-- equipo de prueba TEST-01 con patente ZZZZ-99, una factura con patente, una
-- nota de crédito, una factura sin patente y dos OC al CC TEST769.
-- Usuarios: administrador (prepara), gerencia (rol prestado a un supervisor,
-- aprueba), bodeguero (nada) y anon (nada).

DO $$
DECLARE
    v_adm  UUID := (SELECT id FROM usuarios_perfil WHERE rol::text = 'administrador' AND activo ORDER BY nombre_completo LIMIT 1);
    v_ger  UUID := (SELECT id FROM usuarios_perfil WHERE rol::text = 'supervisor' AND activo ORDER BY nombre_completo LIMIT 1);
    v_bod  UUID := (SELECT id FROM usuarios_perfil WHERE rol::text = 'bodeguero' AND activo LIMIT 1);
    v_act  UUID := (SELECT id FROM activos WHERE codigo = 'TEST-01');
    v_per  DATE := DATE '2025-03-01';
    v_j JSONB; v_e JSONB; v_msg TEXT; v_d DATE; v_t0 TIMESTAMPTZ;
    v_items TEXT[] := ARRAY['cartola_conciliada','rcv_cuadrado','estados_pago_facturados','recobros_emitidos','costos_revisados'];
    v_i TEXT;
BEGIN
    IF v_adm IS NULL OR v_ger IS NULL OR v_bod IS NULL OR v_act IS NULL THEN
        RAISE EXCEPTION 'FALLO: faltan usuarios o equipo de prueba (% % % %)', v_adm, v_ger, v_bod, v_act;
    END IF;
    IF EXISTS (SELECT 1 FROM softland_cxc_linea WHERE fecha BETWEEN '2025-03-01' AND '2025-03-31') THEN
        RAISE EXCEPTION 'FALLO: marzo-2025 ya tiene facturas; elegir otro mes de prueba';
    END IF;

    -- ── Datos de juguete (como postgres) ────────────────────────────────
    UPDATE usuarios_perfil SET rol = 'gerencia' WHERE id = v_ger;
    UPDATE activos SET es_prueba = FALSE, patente = 'ZZZZ-99' WHERE id = v_act;
    INSERT INTO softland_auxiliar (cod_aux, rut, nombre, es_cliente) VALUES ('TEST769', '11111111-1', 'CLIENTE DE PRUEBA SPA', TRUE);
    INSERT INTO softland_cxc_linea (tipo, nro_int, n, folio, fecha, cod_aux, detalle, total, patente) VALUES
        ('F', 990001, 1, 990001, '2025-03-31', 'TEST769', 'ARRIENDO CAMION ALJIBE - ZZZZ-99', 1000000, 'ZZZZ-99'),
        ('N', 990002, 1, 990002, '2025-03-31', 'TEST769', 'NC DESCUENTO ZZZZ-99', -100000, 'ZZZZ-99'),
        ('F', 990003, 1, 990003, '2025-03-31', 'TEST769', 'VENTA DE COMBUSTIBLE', 300000, NULL);
    INSERT INTO softland_cc (codigo, descripcion, area, area_manual, activo_id) VALUES ('TEST769', 'CC de prueba', 'equipo', TRUE, v_act);
    INSERT INTO softland_oc (num_inter_oc, num_oc, fecha_oc, estado, proveedor, codi_cc, neto, total_oc)
    VALUES (-769001, -769001, '2025-03-15', 'AP', 'PROVEEDOR DE PRUEBA', 'TEST769', 400000, 476000);
    INSERT INTO softland_oc_linea (num_inter_oc, num_linea, cod_prod, det_prod, codi_cc, cantidad, recibido, saldo, precio_unit, total) VALUES
        (-769001, 1, 'CLUPETPET001', 'PETROLEO DIESEL', 'TEST769', 100, 0, 0, 1500, 150000),
        (-769001, 2, 'REPFIL0001', 'FILTRO DE ACEITE', 'TEST769', 1, 0, 0, 250000, 250000);
    -- Marzo (31 días): 20 A, 5 M, 6 D → 64,5 % de utilización.
    FOR v_d IN SELECT generate_series('2025-03-01'::DATE, '2025-03-31'::DATE, '1 day')::DATE LOOP
        INSERT INTO estado_diario_flota (activo_id, fecha, estado_codigo, override_manual, calculado_auto)
        VALUES (v_act, v_d, CASE WHEN extract(day FROM v_d) <= 20 THEN 'A' WHEN extract(day FROM v_d) <= 25 THEN 'M' ELSE 'D' END, TRUE, FALSE)
        ON CONFLICT (activo_id, fecha) DO UPDATE SET estado_codigo = EXCLUDED.estado_codigo;
    END LOOP;
    -- 20 horas medidas (2 días de 10 h).
    INSERT INTO activo_horas_dia (activo_id, fecha, horometro_ini, horometro_fin) VALUES
        (v_act, '2025-03-10', 1000, 1010), (v_act, '2025-03-11', 1010, 1020)
    ON CONFLICT (activo_id, fecha) DO UPDATE SET horometro_ini = EXCLUDED.horometro_ini, horometro_fin = EXCLUDED.horometro_fin;

    -- ── Bodeguero: no ve ni toca nada ───────────────────────────────────
    PERFORM set_config('role', 'authenticated', TRUE);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_bod, 'role', 'authenticated')::text, TRUE);
    BEGIN PERFORM rpc_resultado_mes(v_per); RAISE EXCEPTION 'FALLO: bodeguero ve el resultado';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '1a bodeguero sin resultado: ok'; END;
    BEGIN PERFORM rpc_cierre_mes(v_per); RAISE EXCEPTION 'FALLO: bodeguero ve el cierre';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '1b bodeguero sin cierre: ok'; END;
    BEGIN PERFORM rpc_cierre_firmar_item(v_per, 'costos_revisados', 'intento de prueba'); RAISE EXCEPTION 'FALLO: bodeguero firma';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '1c bodeguero no firma: ok'; END;
    BEGIN PERFORM 1 FROM cierre_mes LIMIT 1; RAISE EXCEPTION 'FALLO: bodeguero lee cierre_mes directo';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '1d tabla cierre_mes cerrada: ok'; END;
    BEGIN PERFORM fn_resultado_mes_calcular(v_per); RAISE EXCEPTION 'FALLO: bodeguero llama el cálculo interno';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '1e cálculo interno cerrado: ok'; END;

    -- ── anon: nada ──────────────────────────────────────────────────────
    PERFORM set_config('role', 'anon', TRUE);
    PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, TRUE);
    BEGIN PERFORM rpc_resultado_mes(v_per); RAISE EXCEPTION 'FALLO: anon ve el resultado';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '1f anon sin resultado: ok'; END;

    -- ── Gerencia: ve el resultado y los números cuadran ─────────────────
    PERFORM set_config('role', 'authenticated', TRUE);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_ger, 'role', 'authenticated')::text, TRUE);
    v_t0 := clock_timestamp();
    v_j := rpc_resultado_mes(v_per);
    SELECT x INTO v_e FROM jsonb_array_elements(v_j->'equipos') x WHERE x->>'activo_id' = v_act::text;
    RAISE NOTICE '2 equipo: %', v_e;
    IF (v_e->>'ingreso_facturado')::NUMERIC <> 900000 OR (v_e->>'costo_combustible')::NUMERIC <> 150000
       OR (v_e->>'costo_mantencion')::NUMERIC <> 250000 OR (v_e->>'margen')::NUMERIC <> 500000
       OR (v_e->>'margen_pct')::NUMERIC <> 55.6 OR (v_e->>'costo_hora')::NUMERIC <> 20000
       OR (v_e->>'dias_cobrables')::INT <> 20 OR (v_e->>'dias_disponibles')::INT <> 31
       OR (v_e->>'utilizacion_tiempo')::NUMERIC <> 64.5 OR (v_e->>'cliente') <> 'CLIENTE DE PRUEBA SPA'
       OR (v_e->'utilizacion_dinero') <> 'null'::jsonb THEN
        RAISE EXCEPTION 'FALLO cálculo equipo: %', v_e;
    END IF;
    RAISE NOTICE '2a ingresos: %', (v_j->'ingresos') - 'sin_equipo_por_cliente'::text;
    IF (v_j->'ingresos'->>'sin_equipo')::NUMERIC <> 300000 OR (v_j->'ingresos'->>'total_softland')::NUMERIC <> 1200000
       OR (v_j->'ingresos'->>'sin_equipo')::NUMERIC + (v_j->'ingresos'->>'equipos_tabla')::NUMERIC
          <> (v_j->'ingresos'->>'total_softland')::NUMERIC
       OR (v_j->'ingresos'->>'cobertura_pct')::NUMERIC <> 75.0 THEN
        RAISE EXCEPTION 'FALLO cuadratura ingresos: %', v_j->'ingresos';
    END IF;
    IF (v_j->'costos'->>'sin_equipo')::NUMERIC + (v_j->'costos'->>'equipos_tabla')::NUMERIC
       <> (v_j->'costos'->>'total_softland')::NUMERIC THEN
        RAISE EXCEPTION 'FALLO cuadratura costos: %', v_j->'costos';
    END IF;
    RAISE NOTICE '2b cuadra: ingresos 900.000 + 300.000 sin equipo = 1.200.000; costos % equipos + % sin equipo (% ms)',
        v_j->'costos'->'equipos_tabla', v_j->'costos'->'sin_equipo', round(extract(epoch FROM clock_timestamp() - v_t0) * 1000);
    -- Detalle del equipo: 2 líneas de factura y 2 de costo.
    v_j := rpc_resultado_equipo_detalle(v_per, v_act);
    IF jsonb_array_length(v_j->'facturas') <> 2 OR jsonb_array_length(v_j->'costos') <> 2 THEN
        RAISE EXCEPTION 'FALLO detalle: %', v_j;
    END IF;
    RAISE NOTICE '2c detalle: 2 facturas + 2 costos ok';
    -- Valor del equipo → utilización $ y payback (ventana de 1 mes anualizada ×12).
    PERFORM rpc_resultado_valor_equipo(v_act, 50000000);
    SELECT x INTO v_e FROM jsonb_array_elements(rpc_resultado_mes(v_per)->'equipos') x WHERE x->>'activo_id' = v_act::text;
    IF (v_e->>'utilizacion_dinero')::NUMERIC <> 21.6 OR (v_e->>'payback_anios')::NUMERIC <> 8.3 THEN
        RAISE EXCEPTION 'FALLO utilización $ / payback: %', v_e;
    END IF;
    RAISE NOTICE '2d utilización $ 21,6 %% y payback 8,3 años: ok';

    -- ── Administrador prepara ───────────────────────────────────────────
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_adm, 'role', 'authenticated')::text, TRUE);
    v_j := rpc_cierre_mes(v_per);
    RAISE NOTICE '3 items calculados: %', (SELECT jsonb_object_agg(x->>'item', x->'calculado'->>'estado') FROM jsonb_array_elements(v_j->'items') x);
    BEGIN PERFORM rpc_cierre_firmar_item(v_per, 'cartola_conciliada', NULL); RAISE EXCEPTION 'FALLO: firmó sin nota un ítem no OK';
    EXCEPTION WHEN invalid_parameter_value THEN GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT; RAISE NOTICE '3a sin nota: %', v_msg; END;
    BEGIN PERFORM rpc_cierre_enviar_revision(v_per); RAISE EXCEPTION 'FALLO: envió sin firmas';
    EXCEPTION WHEN invalid_parameter_value OR object_not_in_prerequisite_state THEN
        GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT; RAISE NOTICE '3b sin firmas: %', v_msg; END;
    BEGIN PERFORM rpc_cierre_firmar_item(date_trunc('month', now())::DATE, 'costos_revisados', 'mes en curso'); RAISE EXCEPTION 'FALLO: firmó el mes en curso';
    EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE '3c mes en curso no se firma: ok'; END;
    FOREACH v_i IN ARRAY v_items LOOP
        PERFORM rpc_cierre_firmar_item(v_per, v_i, 'Revisado en prueba: mes sin movimiento');
    END LOOP;
    PERFORM rpc_cierre_enviar_revision(v_per);
    v_j := rpc_cierre_mes(v_per);
    IF v_j->>'estado' <> 'en_revision' OR (v_j->>'puede_aprobar')::BOOLEAN OR NOT (v_j->>'yo_prepare')::BOOLEAN THEN
        RAISE EXCEPTION 'FALLO estado tras enviar: %', v_j - 'items' - 'eventos';
    END IF;
    BEGIN PERFORM rpc_cierre_aprobar(v_per); RAISE EXCEPTION 'FALLO: el preparador aprobó su propio cierre';
    EXCEPTION WHEN insufficient_privilege THEN GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT; RAISE NOTICE '3d preparador no aprueba: %', v_msg; END;

    -- ── Gerencia aprueba: queda cerrado con foto ────────────────────────
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_ger, 'role', 'authenticated')::text, TRUE);
    IF NOT (rpc_cierre_mes(v_per)->>'puede_aprobar')::BOOLEAN THEN RAISE EXCEPTION 'FALLO: gerencia no puede aprobar'; END IF;
    PERFORM rpc_cierre_aprobar(v_per);
    v_j := rpc_cierre_mes(v_per);
    IF v_j->>'estado' <> 'cerrado' THEN RAISE EXCEPTION 'FALLO: no quedó cerrado: %', v_j->>'estado'; END IF;
    RAISE NOTICE '4 cerrado por gerencia: ok (eventos %)', jsonb_array_length(v_j->'eventos');

    -- La foto no cambia aunque Softland traiga otra factura del mes.
    PERFORM set_config('role', 'postgres', TRUE);
    INSERT INTO softland_cxc_linea (tipo, nro_int, n, folio, fecha, cod_aux, detalle, total, patente)
    VALUES ('F', 990004, 1, 990004, '2025-03-30', 'TEST769', 'ARRIENDO EXTRA ZZZZ-99', 5000000, 'ZZZZ-99');
    PERFORM set_config('role', 'authenticated', TRUE);
    v_j := rpc_resultado_mes(v_per);
    IF NOT (v_j->>'congelado')::BOOLEAN OR (v_j->'ingresos'->>'total_softland')::NUMERIC <> 1200000 THEN
        RAISE EXCEPTION 'FALLO: la foto cambió: %', v_j->'ingresos';
    END IF;
    RAISE NOTICE '4a foto congelada (sigue 1.200.000 con una factura nueva): ok';
    BEGIN PERFORM rpc_cierre_firmar_item(v_per, 'costos_revisados', 'cambio tardío'); RAISE EXCEPTION 'FALLO: firmó con el mes cerrado';
    EXCEPTION WHEN object_not_in_prerequisite_state THEN RAISE NOTICE '4b mes cerrado no cambia firmas: ok'; END;

    -- Reabrir: sin motivo no; con motivo sí, y queda en la bitácora.
    BEGIN PERFORM rpc_cierre_reabrir(v_per, 'corto'); RAISE EXCEPTION 'FALLO: reabrió sin motivo';
    EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE '5a reabrir exige motivo: ok'; END;
    PERFORM rpc_cierre_reabrir(v_per, 'Llegó una factura atrasada del mes');
    v_j := rpc_cierre_mes(v_per);
    IF v_j->>'estado' <> 'abierto' OR (v_j->>'reaperturas')::INT <> 1
       OR (v_j->'eventos'->0->>'evento') <> 'reabierto'
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_j->'items') x WHERE x->>'firmado_at' IS NOT NULL) THEN
        RAISE EXCEPTION 'FALLO reabrir: %', v_j - 'items';
    END IF;
    IF (rpc_resultado_mes(v_per)->'ingresos'->>'total_softland')::NUMERIC <> 6200000 THEN
        RAISE EXCEPTION 'FALLO: reabierto no recalcula';
    END IF;
    RAISE NOTICE '5b reabierto con motivo, firmas borradas, recalcula 6.200.000: ok';

    -- La bitácora no se edita (ni como dueño).
    PERFORM set_config('role', 'postgres', TRUE);
    BEGIN UPDATE cierre_mes_evento SET detalle = 'x' WHERE periodo = v_per; RAISE EXCEPTION 'FALLO: bitácora editable';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '6 bitácora inmutable: ok'; END;

    -- Mes real (solo lectura): cobertura y tiempo.
    PERFORM set_config('role', 'authenticated', TRUE);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_adm, 'role', 'authenticated')::text, TRUE);
    FOR v_d IN SELECT generate_series('2026-09-01'::DATE, '2026-11-01'::DATE, '1 month')::DATE LOOP
        v_t0 := clock_timestamp();
        v_j := rpc_resultado_mes(v_d);
        RAISE NOTICE '7 % → cobertura ingreso % %%, % equipos, costos sin equipo % %% (% ms)', to_char(v_d, 'YYYY-MM'),
            v_j->'ingresos'->>'cobertura_pct', jsonb_array_length(v_j->'equipos'),
            round((v_j->'costos'->>'sin_equipo')::NUMERIC * 100 / nullif((v_j->'costos'->>'total_softland')::NUMERIC, 0), 1),
            round(extract(epoch FROM clock_timestamp() - v_t0) * 1000);
    END LOOP;

    RAISE EXCEPTION 'ROLLBACK_OK';
END $$;
