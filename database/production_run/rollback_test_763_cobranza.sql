-- Prueba de MIG763 (cobranza activa + flujo de caja) contra producción.
-- Todo se deshace al final con RAISE. Para probar ANTES de aplicar, se corre
-- concatenada después del cuerpo de la migración (sin BEGIN/COMMIT).
-- Usuarios: un administrador (ve y registra) y un bodeguero (sin permiso de
-- finanzas: no debe ver ni registrar nada, ni por RPC ni leyendo las tablas).

DO $$
DECLARE
    v_admin UUID := (SELECT id FROM usuarios_perfil WHERE rol::text = 'administrador' AND activo ORDER BY nombre_completo LIMIT 1);
    v_cli TEXT; v_cli2 TEXT; v_sin TEXT; v_j JSONB; v_p1 UUID; v_p2 UUID; v_msg TEXT; v_n INTEGER; v_deuda NUMERIC;
    v_hoy DATE := fn_cobranza_hoy();
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);

    -- 1. Hoy en cobranza
    v_j := rpc_cobranza_hoy();
    RAISE NOTICE '1 hoy: llamar=% sin_correo=% dso=% dias_pago=% vencido=%',
        jsonb_array_length(v_j->'llamar_hoy'), jsonb_array_length(v_j->'sin_correo'),
        v_j#>>'{resumen,dso}', v_j#>>'{resumen,dias_pago}', v_j#>>'{resumen,vencido}';
    IF jsonb_array_length(v_j->'llamar_hoy') = 0 THEN RAISE EXCEPTION 'FALLO: nadie a quien llamar con $491 MM vencidos'; END IF;
    v_cli  := v_j->'llamar_hoy'->0->>'cod_aux';
    v_cli2 := v_j->'llamar_hoy'->1->>'cod_aux';
    v_sin  := v_j->'sin_correo'->0->>'cod_aux';
    RAISE NOTICE '1b primero a llamar: % (% · vencido %, puntaje %)', v_cli, v_j->'llamar_hoy'->0->>'cliente',
        v_j->'llamar_hoy'->0->>'vencido', v_j->'llamar_hoy'->0->>'puntaje';

    -- 2. Gestión + promesa (y la segunda reemplaza a la primera)
    v_j := rpc_cobranza_registrar_gestion(v_cli, 'llamada', 'Prueba: contesta tesorería, revisan el viernes', NULL, NULL);
    v_j := rpc_cobranza_registrar_promesa(v_cli, 1000, v_hoy + 3, 'prueba', NULL, 'llamada');
    v_p1 := (v_j->>'promesa_id')::UUID;
    v_j := rpc_cobranza_registrar_promesa(v_cli, 2000, v_hoy + 5, 'prueba 2', NULL, 'whatsapp');
    v_p2 := (v_j->>'promesa_id')::UUID;
    IF (SELECT estado FROM cobranza_promesa WHERE id = v_p1) <> 'reemplazada' THEN RAISE EXCEPTION 'FALLO: no reemplazó la promesa'; END IF;
    RAISE NOTICE '2 gestión + 2 promesas; la primera quedó reemplazada (reemplazadas=%)', v_j->>'reemplazadas';

    -- Validaciones
    BEGIN
        PERFORM rpc_cobranza_registrar_promesa(v_cli, 1000, v_hoy - 1);
        RAISE EXCEPTION 'FALLO: aceptó fecha pasada';
    EXCEPTION WHEN invalid_parameter_value THEN
        GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT; RAISE NOTICE '2b fecha pasada: %', v_msg;
    END;
    BEGIN
        PERFORM rpc_cobranza_registrar_promesa(v_cli, 99999999999, v_hoy + 1);
        RAISE EXCEPTION 'FALLO: aceptó más que la deuda';
    EXCEPTION WHEN invalid_parameter_value THEN
        GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT; RAISE NOTICE '2c monto: %', v_msg;
    END;

    -- 3. Ya no está en «llamar hoy» (tiene promesa vigente)
    v_j := rpc_cobranza_hoy();
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_j->'llamar_hoy') e WHERE e->>'cod_aux' = v_cli) THEN
        RAISE EXCEPTION 'FALLO: con promesa vigente sigue en llamar hoy';
    END IF;
    RAISE NOTICE '3 con promesa sale de llamar hoy; pendientes=%', jsonb_array_length(v_j->'promesas_pendientes');

    -- 4. Ficha 360
    v_j := rpc_cobranza_ficha(v_cli);
    RAISE NOTICE '4 ficha: gestiones=% promesas=% dso=% dias_pago=% tendencia=% abiertas=% puede=%',
        jsonb_array_length(v_j->'gestiones'), jsonb_array_length(v_j->'promesas'), v_j#>>'{dso,dso}',
        v_j#>>'{dias_pago,promedio}', v_j#>>'{dias_pago,tendencia}', jsonb_array_length(v_j->'abiertas'), v_j->>'puede_gestionar';
    IF jsonb_array_length(v_j->'gestiones') < 3 THEN RAISE EXCEPTION 'FALLO: faltan gestiones en la ficha'; END IF;

    -- 5. DSO
    v_j := rpc_cobranza_dso();
    RAISE NOTICE '5 dso global=% (cxc % / ventas90 %) clientes=% serie=%', v_j#>>'{global,dso}', v_j#>>'{global,cxc}',
        v_j#>>'{global,ventas}', jsonb_array_length(v_j->'clientes'), v_j->'serie';

    -- 6. Flujo de caja: 12 semanas y la suma cuadra con la cartera
    v_j := rpc_cobranza_flujo_caja(12);
    IF jsonb_array_length(v_j->'semanas') <> 12 THEN RAISE EXCEPTION 'FALLO: % semanas', jsonb_array_length(v_j->'semanas'); END IF;
    IF abs((v_j#>>'{totales,control}')::NUMERIC - (v_j#>>'{totales,cartera_abierta}')::NUMERIC) > 1
       OR abs((v_j#>>'{totales,promesas}')::NUMERIC + (v_j#>>'{totales,esperado}')::NUMERIC
              + (v_j#>>'{totales,en_riesgo_horizonte}')::NUMERIC + (v_j#>>'{totales,en_riesgo_sin_fecha}')::NUMERIC
              + (v_j#>>'{totales,fuera_horizonte}')::NUMERIC - (v_j#>>'{totales,cartera_abierta}')::NUMERIC) > 1 THEN
        RAISE EXCEPTION 'FALLO: el flujo no cuadra con la cartera: %', v_j->'totales';
    END IF;
    RAISE NOTICE '6 flujo: %', v_j->'totales';
    RAISE NOTICE '6b semanas: %', (SELECT jsonb_agg(jsonb_build_array(e->>'inicio', e->'promesa', e->'esperado', e->'en_riesgo'))
                                     FROM jsonb_array_elements(v_j->'semanas') e);

    -- 7. Recordatorios: se configuran pero no se activan
    BEGIN
        PERFORM rpc_cobranza_recordatorio_guardar(v_cli, ARRAY[-3, 1, 15, 30], TRUE);
        RAISE EXCEPTION 'FALLO: activó recordatorios automáticos';
    EXCEPTION WHEN insufficient_privilege THEN
        GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT; RAISE NOTICE '7 activar bloqueado: %', v_msg;
    END;
    v_j := rpc_cobranza_recordatorio_guardar(v_cli, ARRAY[30, -3, 1, 1, 15], FALSE);
    RAISE NOTICE '7b escalera guardada apagada: %', v_j;

    -- 8. Contacto extra para un cliente sin correo
    IF v_sin IS NOT NULL THEN
        v_j := rpc_cobranza_contacto_guardar(v_sin, 'Prueba Pagos', 'pagos@prueba.invalid', '+56 9 0000 0000', 'pagos');
        v_j := rpc_cobranza_hoy();
        IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_j->'sin_correo') e WHERE e->>'cod_aux' = v_sin) THEN
            RAISE EXCEPTION 'FALLO: con contacto sigue sin correo';
        END IF;
        RAISE NOTICE '8 contacto extra: % ya tiene correo', v_sin;
    END IF;

    -- 9. Softland muestra el pago → promesa cumplida sola (trigger de la carga)
    INSERT INTO softland_cxc_mov (cpb_ano, area_cod, cpb_num, mov_num, pct_cod, cod_aux, ttd_cod, num_doc, tip_ref, num_ref, fecha, cpb_fec, debe, haber, glosa)
    SELECT 2026, 'ZZ', 'PRUEBA763', 1, '1-1-04', v_cli, 'TE', 1, d.tipo, d.folio, v_hoy, v_hoy, 0, 2000, 'prueba MIG763'
      FROM v_cxc_documento d WHERE d.cod_aux = v_cli AND d.saldo > 0 ORDER BY d.vence LIMIT 1;
    IF (SELECT estado FROM cobranza_promesa WHERE id = v_p2) <> 'cumplida' THEN
        RAISE EXCEPTION 'FALLO: el pago no cumplió la promesa (estado %)', (SELECT estado FROM cobranza_promesa WHERE id = v_p2);
    END IF;
    RAISE NOTICE '9 cumplida sola: %', (SELECT texto FROM cobranza_gestion WHERE cod_aux = v_cli AND automatica ORDER BY created_at DESC LIMIT 1);

    -- 10. Promesa vencida sin pago → incumplida, y aparece para llamar
    INSERT INTO cobranza_promesa (cod_aux, monto, fecha_comprometida, created_at, created_by)
    VALUES (v_cli2, 5000, v_hoy - 5, NOW() - INTERVAL '10 days', v_admin);
    v_j := rpc_cobranza_hoy();
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_j->'promesas_incumplidas') e WHERE e->>'cod_aux' = v_cli2) THEN
        RAISE EXCEPTION 'FALLO: la promesa vencida no quedó incumplida';
    END IF;
    RAISE NOTICE '10 incumplida sola: %', (SELECT texto FROM cobranza_gestion WHERE cod_aux = v_cli2 AND automatica ORDER BY created_at DESC LIMIT 1);
END $$;

-- 11. Sin permiso de finanzas (bodeguero): ninguna RPC responde.
DO $$
DECLARE
    v_bod UUID := (SELECT id FROM usuarios_perfil WHERE rol::text = 'bodeguero' AND activo LIMIT 1);
    v_cli TEXT := (SELECT cod_aux FROM cobranza_gestion LIMIT 1);
    v_n INTEGER := 0; v_q TEXT;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_bod, 'role', 'authenticated')::text, true);
    IF fn_finanzas_puede_ver() OR fn_cobranza_puede_gestionar() THEN RAISE EXCEPTION 'FALLO: el bodeguero tiene permiso de finanzas'; END IF;
    FOREACH v_q IN ARRAY ARRAY[
        'SELECT rpc_cobranza_hoy()', 'SELECT rpc_cobranza_ficha(' || quote_literal(v_cli) || ')',
        'SELECT rpc_cobranza_dso()', 'SELECT rpc_cobranza_flujo_caja(12)',
        'SELECT rpc_cobranza_registrar_gestion(' || quote_literal(v_cli) || ', ''nota'', ''x'')',
        'SELECT rpc_cobranza_registrar_promesa(' || quote_literal(v_cli) || ', 1, fn_cobranza_hoy() + 1)',
        'SELECT rpc_cobranza_contacto_guardar(' || quote_literal(v_cli) || ', ''X'', ''x@x.cl'')',
        'SELECT rpc_cobranza_recordatorio_guardar(' || quote_literal(v_cli) || ', ARRAY[1])']
    LOOP
        BEGIN
            EXECUTE v_q;
            RAISE EXCEPTION 'FALLO: el bodeguero pudo: %', v_q;
        EXCEPTION WHEN insufficient_privilege THEN
            v_n := v_n + 1;
        END;
    END LOOP;
    RAISE NOTICE '11 bodeguero: % de 8 RPC rechazadas con 42501', v_n;
END $$;

-- 12. Leyendo las tablas directo como «authenticated» (RLS).
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT id FROM usuarios_perfil WHERE rol::text = 'bodeguero' AND activo LIMIT 1), 'role', 'authenticated')::text, true);
DO $$
BEGIN
    IF (SELECT count(*) FROM cobranza_gestion) + (SELECT count(*) FROM cobranza_promesa)
       + (SELECT count(*) FROM cobranza_contacto) + (SELECT count(*) FROM cobranza_recordatorio_config) > 0 THEN
        RAISE EXCEPTION 'FALLO: el bodeguero lee tablas de cobranza';
    END IF;
    RAISE NOTICE '12 bodeguero lee 0 filas de las 4 tablas (RLS)';
    BEGIN
        INSERT INTO cobranza_gestion (cod_aux, tipo, texto) VALUES ('X', 'nota', 'x');
        RAISE EXCEPTION 'FALLO: insertó directo';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '12b insert directo rechazado';
    END;
END $$;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT id FROM usuarios_perfil WHERE rol::text = 'administrador' AND activo ORDER BY nombre_completo LIMIT 1), 'role', 'authenticated')::text, true);
DO $$
BEGIN
    IF (SELECT count(*) FROM cobranza_gestion) = 0 THEN RAISE EXCEPTION 'FALLO: el administrador no ve las gestiones'; END IF;
    RAISE NOTICE '13 administrador lee % gestiones', (SELECT count(*) FROM cobranza_gestion);
    BEGIN
        UPDATE cobranza_promesa SET monto = 1 WHERE id IS NOT NULL;
        IF FOUND THEN RAISE EXCEPTION 'FALLO: el administrador editó directo'; END IF;
        RAISE NOTICE '13b update directo: sin efecto';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '13b update directo rechazado (solo por RPC)';
    END;
END $$;
RESET ROLE;

-- 14. Sin sesión (anon): ni las tablas ni las RPC.
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
DO $$
DECLARE v_n INTEGER := 0; v_q TEXT;
BEGIN
    FOREACH v_q IN ARRAY ARRAY['SELECT count(*) FROM cobranza_gestion', 'SELECT count(*) FROM cobranza_promesa',
                               'SELECT count(*) FROM cobranza_contacto', 'SELECT count(*) FROM cobranza_recordatorio_config',
                               'SELECT rpc_cobranza_hoy()', 'SELECT rpc_cobranza_flujo_caja(8)', 'SELECT rpc_cobranza_dso()',
                               'SELECT rpc_cobranza_registrar_promesa(''1'', 1, current_date + 1)']
    LOOP
        BEGIN
            EXECUTE v_q;
            RAISE EXCEPTION 'FALLO: anon pudo: %', v_q;
        EXCEPTION WHEN insufficient_privilege THEN v_n := v_n + 1;
        END;
    END LOOP;
    RAISE NOTICE '14 anon: % de 8 rechazadas', v_n;
END $$;
RESET ROLE;

DO $$ BEGIN RAISE EXCEPTION 'PRUEBA OK — ROLLBACK (no se guardó nada)'; END $$;
