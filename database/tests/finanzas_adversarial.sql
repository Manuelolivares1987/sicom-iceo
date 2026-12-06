-- ============================================================================
-- SICOM-ICEO | Suite ADVERSARIAL de la base de contabilidad/finanzas
-- ----------------------------------------------------------------------------
-- Verificador independiente: intenta ROMPER lo construido en MIG730-731, 760,
-- 762-764, 766-769 (y la corrección MIG770). Va más allá de los rollback_test_*:
-- matriz de permisos por rol y por catálogo, token público atacado, idempotencia
-- y carreras, bordes numéricos, segregación del cierre y tiempos de pantalla.
--
-- TODO corre en UNA transacción y termina SIEMPRE con
--   RAISE EXCEPTION 'ROLLBACK_OK ...'
-- → no deja nada. Datos 100 % inventados (cliente ZZADV*, contrato ZZ-ADV-770,
-- equipo de prueba TEST-01, meses 2024-2025 sin datos reales de facturación).
--
-- Uso (desde database/scripts, con la ruta ABSOLUTA del archivo):
--   node aplicar-migracion.mjs <ruta>/database/tests/finanzas_adversarial.sql
-- El resultado sale en los NOTICE (una línea por caso) y en el mensaje final.
-- Para probar una migración ANTES de aplicarla: concatenar su cuerpo (sin
-- BEGIN/COMMIT) delante de este archivo.
--
-- Estados por caso: PASA · FALLA (hay que corregir) · ABIERTA (falla conocida,
-- de diseño, reportada sin corregir) · INFO (medición u observación).
-- ============================================================================

CREATE TEMP TABLE _adv_res (n SERIAL, caso TEXT, estado TEXT, detalle TEXT) ON COMMIT DROP;
-- Se puede anotar un resultado aunque el rol activo sea authenticated/anon (tabla temporal, se deshace).
GRANT ALL ON _adv_res TO authenticated, anon;
GRANT ALL ON SEQUENCE _adv_res_n_seq TO authenticated, anon;

CREATE OR REPLACE FUNCTION pg_temp.r(p_caso TEXT, p_ok BOOLEAN, p_detalle TEXT DEFAULT NULL, p_si_no TEXT DEFAULT 'FALLA')
RETURNS VOID LANGUAGE sql AS $$
    INSERT INTO _adv_res (caso, estado, detalle) VALUES (p_caso, CASE WHEN p_ok THEN 'PASA' ELSE p_si_no END, p_detalle);
$$;
CREATE OR REPLACE FUNCTION pg_temp.info(p_caso TEXT, p_detalle TEXT) RETURNS VOID LANGUAGE sql AS $$
    INSERT INTO _adv_res (caso, estado, detalle) VALUES (p_caso, 'INFO', p_detalle);
$$;
-- Claims como PostgREST (NULL = anon).
CREATE OR REPLACE FUNCTION pg_temp.claims(p_uid UUID) RETURNS VOID LANGUAGE sql AS $$
    SELECT set_config('request.jwt.claims',
        CASE WHEN p_uid IS NULL THEN '{"role":"anon"}' ELSE json_build_object('sub', p_uid, 'role', 'authenticated')::text END, true);
$$;
-- Ejecuta p_sql como el usuario (o anon) y DESHACE sus efectos (P0099).
-- Devuelve 'ok' | '42501' | '<SQLSTATE> <mensaje>'.
CREATE OR REPLACE FUNCTION pg_temp.intentar(p_uid UUID, p_sql TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE v TEXT;
BEGIN
    BEGIN
        PERFORM pg_temp.claims(p_uid);
        IF p_uid IS NULL THEN SET LOCAL ROLE anon; ELSE SET LOCAL ROLE authenticated; END IF;
        EXECUTE p_sql;
        RAISE EXCEPTION 'deshacer' USING ERRCODE = 'P0099';
    EXCEPTION
        WHEN SQLSTATE 'P0099' THEN v := 'ok';
        WHEN insufficient_privilege THEN v := '42501';
        WHEN OTHERS THEN v := SQLSTATE || ' ' || left(SQLERRM, 120);
    END;
    RESET ROLE;
    RETURN v;
END $$;

DO $suite$
DECLARE
    -- usuarios por rol (los toma de la base; gerencia se presta a un supervisor)
    u_adm UUID; u_adm2 UUID; u_ger UUID; u_com UUID; u_bod UUID; u_opt UUID; u_pre UUID; u_jop UUID;
    v_act UUID; v_ctr1 UUID; v_ctr2 UUID; v_ctr3 UUID; v_d DATE;
    v_ep1 UUID; v_ep2 UUID; v_ep3 UUID; v_epc3 UUID; v_tok1 TEXT; v_tok2 TEXT; v_tok_viejo TEXT;
    v_j JSONB; v_t TEXT; v_ok BOOLEAN; v_n INTEGER; v_m NUMERIC; v_m2 NUMERIC; v_id UUID; v_mov1 UUID; v_mov2 UUID; v_mov3 UUID;
    v_hash TEXT := 'adv770-' || md5(clock_timestamp()::text);
    S_SII CONSTANT TEXT := 'secreto-adversarial-sii-0123456789abcdef';
    S_SOFT CONSTANT TEXT := 'secreto-adversarial-softland-0123456789';
    r RECORD; v_k RECORD; v_plan JSON; v_ms NUMERIC; v_hit BIGINT; v_read BIGINT;
    v_roles TEXT[] := ARRAY['anon','bodeguero','operador_taller','prevencionista','comercial','gerencia','administrador','jefe_operaciones'];
    v_uid UUID; v_rol TEXT; v_esperado BOOLEAN; v_res TEXT; v_cnt BIGINT; v_vis TEXT[];
BEGIN
    -- ══════════════════════════════════════════════════════════════════════
    -- 0. USUARIOS Y DATOS INVENTADOS (como postgres)
    -- ══════════════════════════════════════════════════════════════════════
    SELECT id INTO u_adm  FROM usuarios_perfil WHERE rol::text = 'administrador' AND activo ORDER BY id LIMIT 1;
    SELECT id INTO u_adm2 FROM usuarios_perfil WHERE rol::text = 'administrador' AND activo AND id <> u_adm ORDER BY id LIMIT 1;
    SELECT id INTO u_ger  FROM usuarios_perfil WHERE rol::text = 'supervisor' AND activo ORDER BY id LIMIT 1;
    SELECT id INTO u_com  FROM usuarios_perfil WHERE rol::text = 'comercial' AND activo ORDER BY id LIMIT 1;
    SELECT id INTO u_bod  FROM usuarios_perfil WHERE rol::text = 'bodeguero' AND activo ORDER BY id LIMIT 1;
    SELECT id INTO u_opt  FROM usuarios_perfil WHERE rol::text = 'operador_taller' AND activo ORDER BY id LIMIT 1;
    SELECT id INTO u_pre  FROM usuarios_perfil WHERE rol::text = 'prevencionista' AND activo ORDER BY id LIMIT 1;
    SELECT id INTO u_jop  FROM usuarios_perfil WHERE rol::text = 'jefe_operaciones' AND activo ORDER BY id LIMIT 1;
    SELECT id INTO v_act  FROM activos WHERE codigo = 'TEST-01';
    IF u_adm IS NULL OR u_adm2 IS NULL OR u_ger IS NULL OR u_com IS NULL OR u_bod IS NULL OR u_opt IS NULL
       OR u_pre IS NULL OR v_act IS NULL THEN
        RAISE EXCEPTION 'faltan usuarios o equipo de prueba';
    END IF;
    IF EXISTS (SELECT 1 FROM usuario_permisos_extra WHERE usuario_id IN (u_bod, u_opt, u_pre, u_com, u_ger)
                                                     AND modulo IN ('finanzas','comercial','gerencia')) THEN
        RAISE EXCEPTION 'un usuario de prueba tiene permisos extra de finanzas: la matriz no sería válida';
    END IF;
    UPDATE usuarios_perfil SET rol = 'gerencia' WHERE id = u_ger;

    PERFORM fn_sistema_set_secreto('sii_sync', S_SII, 'suite adversarial (rollback)');
    PERFORM fn_sistema_set_secreto('softland_sync', S_SOFT, 'suite adversarial (rollback)');

    INSERT INTO softland_auxiliar (cod_aux, rut, nombre, es_cliente) VALUES
        ('ZZADV1', '11.111.111-1', 'CLIENTE ADVERSARIAL UNO SPA', TRUE),
        ('ZZADV2', '22.222.222-2', 'CLIENTE ADVERSARIAL DOS SPA', TRUE);
    INSERT INTO softland_cxc_mov (cpb_ano, area_cod, cpb_num, mov_num, pct_cod, cod_aux, ttd_cod, num_doc, tip_ref, num_ref,
                                  fecha, vence, debe, haber, glosa) VALUES
        (2026, 'ZZ', 'ADV770', 1, '1-1-04-01', 'ZZADV1', 'V1', 990770001, 'V1', 990770001, '2026-11-02', '2026-12-02', 1190000, 0, 'FACT ADV 1'),
        (2026, 'ZZ', 'ADV770', 2, '1-1-04-01', 'ZZADV1', 'V1', 990770002, 'V1', 990770002, '2026-11-02', '2026-12-02', 500000, 0, 'FACT ADV 2'),
        (2026, 'ZZ', 'ADV770', 3, '1-1-04-01', 'ZZADV2', 'V1', 990770003, 'V1', 990770003, '2026-11-03', '2026-12-03', 300000, 0, 'FACT ADV 3');

    INSERT INTO contratos (codigo, nombre, cliente) VALUES ('ZZ-ADV-770', 'Contrato adversarial 1', 'CLIENTE ADVERSARIAL UNO SPA') RETURNING id INTO v_ctr1;
    INSERT INTO contratos (codigo, nombre, cliente) VALUES ('ZZ-ADV-771', 'Contrato adversarial UF', 'CLIENTE ADVERSARIAL DOS SPA') RETURNING id INTO v_ctr2;
    INSERT INTO contratos (codigo, nombre, cliente) VALUES ('ZZ-ADV-772', 'Contrato adversarial horas', 'CLIENTE ADVERSARIAL DOS SPA') RETURNING id INTO v_ctr3;
    UPDATE activos SET contrato_id = v_ctr1 WHERE id = v_act;

    -- Estados diarios: feb-2024 (bisiesto) días 1-14 A; feb-2025 completo A; mar-2025 completo A;
    -- jun-2025 completo A en el contrato UF; jul-2025 días 1-3 A en el contrato por horas.
    FOR v_d IN SELECT generate_series('2024-02-01'::DATE, '2024-02-14'::DATE, '1 day')::DATE
               UNION ALL SELECT generate_series('2025-02-01'::DATE, '2025-03-31'::DATE, '1 day')::DATE LOOP
        INSERT INTO estado_diario_flota (activo_id, fecha, estado_codigo, override_manual, calculado_auto, contrato_id)
        VALUES (v_act, v_d, 'A', TRUE, FALSE, v_ctr1)
        ON CONFLICT (activo_id, fecha) DO UPDATE SET estado_codigo = 'A', contrato_id = v_ctr1;
    END LOOP;
    FOR v_d IN SELECT generate_series('2025-06-01'::DATE, '2025-06-30'::DATE, '1 day')::DATE LOOP
        INSERT INTO estado_diario_flota (activo_id, fecha, estado_codigo, override_manual, calculado_auto, contrato_id)
        VALUES (v_act, v_d, 'A', TRUE, FALSE, v_ctr2)
        ON CONFLICT (activo_id, fecha) DO UPDATE SET estado_codigo = 'A', contrato_id = v_ctr2;
    END LOOP;
    FOR v_d IN SELECT generate_series('2025-07-01'::DATE, '2025-07-03'::DATE, '1 day')::DATE LOOP
        INSERT INTO estado_diario_flota (activo_id, fecha, estado_codigo, override_manual, calculado_auto, contrato_id)
        VALUES (v_act, v_d, 'A', TRUE, FALSE, v_ctr3)
        ON CONFLICT (activo_id, fecha) DO UPDATE SET estado_codigo = 'A', contrato_id = v_ctr3;
    END LOOP;
    INSERT INTO activo_horas_dia (activo_id, fecha, horometro_ini, horometro_fin) VALUES
        (v_act, '2025-07-01', 1000, 1008), (v_act, '2025-07-02', 1008, 6008), (v_act, '2025-07-03', 6008, 6010)
    ON CONFLICT (activo_id, fecha) DO UPDATE SET horometro_ini = EXCLUDED.horometro_ini, horometro_fin = EXCLUDED.horometro_fin;

    -- Comercial carga tarifas y condiciones (también prueba que su permiso funciona).
    PERFORM pg_temp.claims(u_com); SET LOCAL ROLE authenticated;
    PERFORM rpc_contrato_condicion_guardar(v_ctr1, jsonb_build_object('cod_aux', 'ZZADV1', 'prorratea', true, 'base_dias', 'calendario'));
    PERFORM rpc_contrato_condicion_guardar(v_ctr2, jsonb_build_object('cod_aux', 'ZZADV2', 'regla_uf', 'ultimo_dia'));
    PERFORM rpc_contrato_condicion_guardar(v_ctr3, jsonb_build_object('cod_aux', 'ZZADV2'));
    PERFORM rpc_tarifa_guardar(jsonb_build_object('contrato_id', v_ctr1, 'activo_id', v_act, 'modalidad', 'mensual',
                                                  'valor', 3100000, 'vigente_desde', '2024-01-01'));
    PERFORM rpc_tarifa_guardar(jsonb_build_object('contrato_id', v_ctr2, 'modalidad', 'mensual', 'moneda', 'UF',
                                                  'valor', 100, 'vigente_desde', '2025-01-01'));
    PERFORM rpc_tarifa_guardar(jsonb_build_object('contrato_id', v_ctr3, 'modalidad', 'horaria',
                                                  'valor', 10000, 'vigente_desde', '2025-01-01'));
    PERFORM rpc_cliente_regla_referencia_guardar('ZZADV1', jsonb_build_object('exige_hes', true));
    RESET ROLE;

    -- ══════════════════════════════════════════════════════════════════════
    -- 4. BORDES NUMÉRICOS DEL ESTADO DE PAGO (prorrateo, tramos, UF, horas, IVA)
    -- ══════════════════════════════════════════════════════════════════════
    PERFORM pg_temp.claims(u_com); SET LOCAL ROLE authenticated;
    v_ep2 := (rpc_estado_pago_generar(v_ctr1, '2024-02-10', NULL)->>'id')::UUID;   -- 29 días, 14 A
    v_ep1 := (rpc_estado_pago_generar(v_ctr1, '2025-02-01', NULL)->>'id')::UUID;   -- 28 días, todos A
    RESET ROLE;
    SELECT neto INTO v_m FROM estado_pago WHERE id = v_ep2;
    PERFORM pg_temp.r('4.01 prorrateo febrero bisiesto (14 de 29 días)', v_m = round(3100000::NUMERIC * 14 / 29),
                      format('neto %s, esperado %s', v_m, round(3100000::NUMERIC * 14 / 29)));
    SELECT neto INTO v_m FROM estado_pago WHERE id = v_ep1;
    PERFORM pg_temp.r('4.02 febrero 28 días completo = mes entero', v_m = 3100000, format('neto %s', v_m));
    SELECT (neto + iva = total) AND iva = round(neto * 0.19) INTO v_ok FROM estado_pago WHERE id = v_ep2;
    PERFORM pg_temp.r('4.03 IVA 19 % redondeado sobre el neto y total = neto + IVA', v_ok,
                      (SELECT format('neto %s iva %s total %s', neto, iva, total) FROM estado_pago WHERE id = v_ep2));
    SELECT count(*) INTO v_n FROM estado_pago e, jsonb_array_elements_text(e.avisos) a
     WHERE e.id = v_ep2 AND a LIKE '%15 día(s) sin estado diario%';
    PERFORM pg_temp.r('4.04 días sin estado diario: no se cobran y avisa', v_n = 1,
                      (SELECT avisos::text FROM estado_pago WHERE id = v_ep2));

    -- Tarifa que cambia a mitad de mes (16-03-2025): 15 días a 3,1 M + 16 días a 6,2 M (marzo = 31).
    PERFORM pg_temp.claims(u_com); SET LOCAL ROLE authenticated;
    PERFORM rpc_tarifa_guardar(jsonb_build_object('contrato_id', v_ctr1, 'activo_id', v_act, 'modalidad', 'mensual',
                                                  'valor', 6200000, 'vigente_desde', '2025-03-16'));
    v_ep3 := (rpc_estado_pago_generar(v_ctr1, '2025-03-01', NULL)->>'id')::UUID;
    RESET ROLE;
    SELECT neto INTO v_m FROM estado_pago WHERE id = v_ep3;
    PERFORM pg_temp.r('4.05 tarifa cambia a mitad de mes, prorratea=sí: dos tramos', v_m = 1500000 + 3200000,
                      format('neto %s, esperado 4.700.000', v_m));
    -- Mismo mes con «no prorratea»: cada tramo se cobra como mes completo.
    PERFORM pg_temp.claims(u_com); SET LOCAL ROLE authenticated;
    PERFORM rpc_contrato_condicion_guardar(v_ctr1, jsonb_build_object('cod_aux', 'ZZADV1', 'prorratea', false));
    PERFORM rpc_estado_pago_generar(v_ctr1, '2025-03-01', NULL);
    RESET ROLE;
    SELECT neto INTO v_m FROM estado_pago WHERE id = v_ep3;
    PERFORM pg_temp.r('4.06 tarifa cambia a mitad de mes, prorratea=no: no debe cobrar dos meses', v_m <= 6200000,
                      format('neto %s: cobra los dos tramos como mes completo (3,1 M + 6,2 M); también duplicaría tope y mínimo de horas', v_m), 'ABIERTA');
    -- Base 30 días con prorrateo, febrero bisiesto.
    PERFORM pg_temp.claims(u_com); SET LOCAL ROLE authenticated;
    PERFORM rpc_contrato_condicion_guardar(v_ctr1, jsonb_build_object('cod_aux', 'ZZADV1', 'prorratea', true, 'base_dias', '30'));
    PERFORM rpc_estado_pago_generar(v_ctr1, '2024-02-01', NULL);
    PERFORM rpc_contrato_condicion_guardar(v_ctr1, jsonb_build_object('cod_aux', 'ZZADV1', 'prorratea', true, 'base_dias', 'calendario'));
    PERFORM rpc_estado_pago_generar(v_ctr1, '2025-03-01', NULL);
    RESET ROLE;
    SELECT neto INTO v_m FROM estado_pago WHERE id = v_ep2;
    PERFORM pg_temp.r('4.07 base 30 días: 14 días de febrero = 14/30 del mes', v_m = round(3100000::NUMERIC / 30 * 14),
                      format('neto %s, esperado %s', v_m, round(3100000::NUMERIC / 30 * 14)));
    SELECT version INTO v_n FROM estado_pago WHERE id = v_ep2;
    PERFORM pg_temp.r('4.08 regenerar el mismo estado de pago no lo duplica (sube la versión)',
                      v_n = 2 AND (SELECT count(*) FROM estado_pago WHERE contrato_id = v_ctr1 AND periodo = '2024-02-01' AND estado <> 'anulado') = 1,
                      format('versión %s', v_n));

    -- UF: 2025 no tiene UF oficial cargada.
    PERFORM pg_temp.claims(u_com); SET LOCAL ROLE authenticated;
    BEGIN PERFORM rpc_estado_pago_generar(v_ctr2, '2025-06-01', NULL); v_t := 'generó sin UF';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    PERFORM pg_temp.r('4.09 tarifa en UF sin UF oficial: no genera', v_t LIKE 'Sin UF oficial%', v_t);
    BEGIN PERFORM rpc_estado_pago_generar(v_ctr2, '2025-06-01', 5); v_t := 'aceptó UF 5';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    PERFORM pg_temp.r('4.10 UF manual fuera de rango (5): rechazada', v_t LIKE '%fuera de rango%', v_t);
    v_epc3 := (rpc_estado_pago_generar(v_ctr2, '2025-06-01', 38000.126)->>'id')::UUID;
    RESET ROLE;
    SELECT neto, valor_uf INTO v_m, v_m2 FROM estado_pago WHERE id = v_epc3;
    PERFORM pg_temp.r('4.11 UF manual redondeada a 2 decimales y 100 UF × UF', v_m2 = 38000.13 AND v_m = round(100 * 38000.13),
                      format('UF %s neto %s', v_m2, v_m));
    PERFORM pg_temp.claims(u_com); SET LOCAL ROLE authenticated;
    BEGIN PERFORM rpc_estado_pago_uf_cambiar(v_epc3, NULL, 'volver a la oficial'); v_t := 'cambió a una oficial inexistente';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    RESET ROLE;
    PERFORM pg_temp.r('4.12 volver a UF oficial cuando no existe: rechazado', v_t LIKE 'Sin UF oficial%', v_t);
    v_ok := false;
    BEGIN INSERT INTO indicador_valor (codigo, fecha, valor, fuente)
          SELECT codigo, fecha, valor + 1, 'duplicado' FROM indicador_valor WHERE codigo = 'uf' LIMIT 1;
    EXCEPTION WHEN unique_violation THEN v_ok := true; END;
    PERFORM pg_temp.r('4.13 UF repetida del mismo día: la base la rechaza (único)', v_ok);
    -- UF oficial existe (nov-2026) y se manda otro valor → rechazado.
    v_m := fn_uf_del_dia('2026-11-30');
    IF v_m IS NOT NULL THEN
        PERFORM pg_temp.claims(u_com); SET LOCAL ROLE authenticated;
        BEGIN PERFORM rpc_estado_pago_generar(v_ctr2, '2026-11-01', v_m + 10); v_t := 'aceptó UF distinta de la oficial';
        EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
        RESET ROLE;
        PERFORM pg_temp.r('4.14 UF distinta de la oficial al generar: rechazada', v_t LIKE 'La UF oficial%', v_t);
    END IF;

    -- Horómetro con un salto absurdo (5.000 h en un día) y tarifa por hora.
    PERFORM pg_temp.claims(u_com); SET LOCAL ROLE authenticated;
    v_id := (rpc_estado_pago_generar(v_ctr3, '2025-07-01', NULL)->>'id')::UUID;
    RESET ROLE;
    SELECT coalesce(sum(cantidad) FILTER (WHERE concepto = 'arriendo'), 0) INTO v_m FROM estado_pago_linea WHERE estado_pago_id = v_id;
    PERFORM pg_temp.r('4.15 horas por día sin tope: un horómetro errado no debe facturarse', v_m <= 3 * 24,
                      format('factura %s h en 3 días (no hay tope de 24 h/día ni aviso)', v_m), 'ABIERTA');
    -- Monto enorme: overflow controlado (no silencioso).
    PERFORM pg_temp.claims(u_com); SET LOCAL ROLE authenticated;
    BEGIN PERFORM rpc_estado_pago_ajuste(v_id, 25000, 'cargo general sin equipo', NULL, 'Flete'); v_t := 'ok';
    EXCEPTION WHEN OTHERS THEN v_t := SQLSTATE || ' ' || SQLERRM; END;
    RESET ROLE;
    PERFORM pg_temp.r('4.16a ajuste GENERAL (sin equipo, opción «General» de la pantalla) se guarda', v_t = 'ok', v_t);
    PERFORM pg_temp.claims(u_com); SET LOCAL ROLE authenticated;
    BEGIN PERFORM rpc_estado_pago_ajuste(v_id, 1e20, 'monto enorme de prueba', v_act); v_t := 'aceptó 1e20';
    EXCEPTION WHEN OTHERS THEN v_t := SQLSTATE; END;
    RESET ROLE;
    PERFORM pg_temp.r('4.16 ajuste 1e20: error de desborde, nada se guarda', v_t = '22003', v_t);
    PERFORM pg_temp.claims(u_com); SET LOCAL ROLE authenticated;
    BEGIN PERFORM rpc_estado_pago_ajuste(v_id, 0, 'monto en cero', v_act); v_t := 'aceptó 0';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    PERFORM pg_temp.r('4.17 ajuste 0: rechazado', v_t LIKE 'El ajuste debe tener monto%', v_t);
    BEGIN PERFORM rpc_estado_pago_ajuste(v_id, 0.4, 'cuarenta centavos', v_act); v_t := 'aceptó 0,4 (línea de $0)';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    RESET ROLE;
    PERFORM pg_temp.r('4.17b ajuste de $0,4 (redondea a 0): rechazado', v_t LIKE 'El ajuste debe tener monto%', v_t);
    -- Ajuste negativo que deja el total bajo cero y se intenta enviar al cliente.
    PERFORM pg_temp.claims(u_com); SET LOCAL ROLE authenticated;
    PERFORM rpc_estado_pago_ajuste(v_id, -999999999, 'descuento absurdo de prueba', v_act);
    BEGIN PERFORM rpc_estado_pago_enviar(v_id, 15); v_t := 'envió con total negativo';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    RESET ROLE;
    PERFORM pg_temp.r('4.18 estado de pago con total negativo: no se envía al cliente', v_t <> 'envió con total negativo',
                      (SELECT format('total %s → %s', total, v_t) FROM estado_pago WHERE id = v_id));

    -- Plazo SII de 8 días corridos en los cambios de horario de Chile (abril y septiembre 2026),
    -- cada hora del 28-03 al 10-04 y del 29-08 al 12-09: misma hora local y fecha + 8.
    SELECT count(*) INTO v_n FROM (
        SELECT g AS rec FROM generate_series('2026-03-28 00:30-03'::timestamptz, '2026-04-10 23:30-04'::timestamptz, '1 hour') g
        UNION ALL
        SELECT g FROM generate_series('2026-08-29 00:30-04'::timestamptz, '2026-09-12 23:30-03'::timestamptz, '1 hour') g) x
     WHERE (fn_sii_plazo_vence(rec) AT TIME ZONE 'America/Santiago')::DATE <> (rec AT TIME ZONE 'America/Santiago')::DATE + 8
        OR fn_sii_plazo_vence(rec) - rec NOT BETWEEN INTERVAL '191 hours' AND INTERVAL '193 hours';
    PERFORM pg_temp.r('4.19 plazo SII: 8 días corridos exactos en abril y septiembre (cambio de hora)', v_n = 0,
                      format('%s horas mal calculadas', v_n));
    PERFORM pg_temp.r('4.20 plazo SII ejemplo abril: 01-04 10:00 (-03) vence 09-04 10:00 (-04)',
                      fn_sii_plazo_vence('2026-04-01 10:00-03') = '2026-04-09 10:00-04'::timestamptz,
                      fn_sii_plazo_vence('2026-04-01 10:00-03')::text);

    -- ══════════════════════════════════════════════════════════════════════
    -- 2. TOKEN PÚBLICO DEL ESTADO DE PAGO (como anon)
    -- ══════════════════════════════════════════════════════════════════════
    PERFORM pg_temp.claims(u_com); SET LOCAL ROLE authenticated;
    v_tok_viejo := rpc_estado_pago_enviar(v_ep1, 15)->>'token';
    v_tok1 := rpc_estado_pago_enviar(v_ep1, 15)->>'token';           -- reenvío: el primero deja de servir
    v_tok2 := rpc_estado_pago_enviar(v_ep2, 15)->>'token';
    RESET ROLE;
    PERFORM pg_temp.claims(NULL); SET LOCAL ROLE anon;
    v_j := rpc_estado_pago_publico(md5('x') || md5('y'));
    PERFORM pg_temp.r('2.01 token falso (64 hex válidos): no existe', v_j->>'motivo' = 'no_existe', v_j::text);
    v_j := rpc_estado_pago_publico(''' OR 1=1 --');
    PERFORM pg_temp.r('2.02 token con inyección SQL: no existe', v_j->>'motivo' = 'no_existe', v_j::text);
    v_j := rpc_estado_pago_publico(upper(v_tok1));
    PERFORM pg_temp.r('2.03 token en MAYÚSCULAS (otro string): no existe', v_j->>'motivo' = 'no_existe', v_j::text);
    v_j := rpc_estado_pago_publico(v_tok_viejo);
    PERFORM pg_temp.r('2.04 token reemplazado por un reenvío: ya no abre', v_j->>'motivo' = 'no_existe', v_j::text);
    v_j := rpc_estado_pago_publico(v_tok1);
    v_t := v_j::text;
    PERFORM pg_temp.r('2.05 la vista pública no expone ids internos, cod_aux ni token',
                      v_j->>'ok' = 'true' AND v_t !~* '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
                      AND NOT (v_j ? 'id') AND NOT (v_j ? 'cod_aux') AND NOT (v_j ? 'contrato_id') AND position(v_tok1 IN v_t) = 0
                      AND position('ZZADV' IN v_t) = 0,
                      left(v_t, 200));
    PERFORM pg_temp.r('2.06 la vista pública muestra solo su cliente y su período',
                      v_j->>'cliente' = 'CLIENTE ADVERSARIAL UNO SPA' AND v_j->>'periodo' = '2025-02-01'
                      AND position('ADVERSARIAL DOS' IN v_t) = 0, v_j->>'cliente');
    BEGIN PERFORM rpc_estado_pago_responder(md5('a') || md5('b'), 'aprobar', 'Intruso', NULL); v_t := 'respondió con token falso';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    PERFORM pg_temp.r('2.07 responder con token falso: rechazado', v_t LIKE 'Este link ya no admite%', v_t);
    BEGIN PERFORM rpc_estado_pago_responder(v_tok1, 'borrar', 'Intruso', NULL); v_t := 'aceptó acción inventada';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    PERFORM pg_temp.r('2.08 acción inventada: rechazada', v_t LIKE 'Acción inválida%', v_t);
    -- Referencias maliciosas al aprobar (todo o nada).
    BEGIN PERFORM rpc_estado_pago_responder(v_tok1, 'aprobar', 'Jefe Contrato', NULL,
              jsonb_build_array(jsonb_build_object('tipo','HES','numero','1234','fecha', CURRENT_DATE, 'patentes', jsonb_build_array('ZZZZ99'))));
          v_t := 'aceptó HES con patente ajena';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    PERFORM pg_temp.r('2.09 HES con patente que no está en el estado de pago: rechazada', v_t LIKE 'Patente(s) que no están%', v_t);
    BEGIN PERFORM rpc_estado_pago_responder(v_tok1, 'aprobar', 'Jefe Contrato', NULL,
              jsonb_build_array(jsonb_build_object('tipo','HES','numero','1''; DROP TABLE estado_pago; --','fecha', CURRENT_DATE)));
          v_t := 'aceptó número con SQL';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    PERFORM pg_temp.r('2.10 N° de HES con SQL: rechazado por formato', v_t LIKE 'N° de HES inválido%', v_t);
    BEGIN PERFORM rpc_estado_pago_responder(v_tok1, 'aprobar', 'Jefe Contrato', NULL,
              (SELECT jsonb_agg(jsonb_build_object('tipo','OC','numero','OC' || g,'fecha', CURRENT_DATE)) FROM generate_series(1, 11) g));
          v_t := 'aceptó 11 referencias';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    PERFORM pg_temp.r('2.11 más de 10 referencias: rechazado', v_t LIKE 'Referencias inválidas%', v_t);
    BEGIN PERFORM rpc_estado_pago_responder(v_tok1, 'aprobar', 'Jefe Contrato', NULL,
              jsonb_build_array(jsonb_build_object('tipo','<script>','numero','1','fecha', CURRENT_DATE)));
          v_t := 'aceptó tipo HTML';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    PERFORM pg_temp.r('2.12 tipo de referencia con HTML: rechazado', v_t LIKE 'Tipo de referencia inválido%', v_t);
    -- Nombre y comentario gigantes con HTML/SQL: se guardan recortados, como texto.
    v_j := rpc_estado_pago_responder(v_tok2, 'observar', repeat('<img src=x onerror=alert(1)>''; DELETE FROM estado_pago; --', 400),
                                      repeat('<script>alert(1)</script>', 8000));
    RESET ROLE;
    SELECT length(respuesta_nombre) <= 120 AND length(respuesta_comentario) <= 2000 AND estado = 'observado' INTO v_ok
      FROM estado_pago WHERE id = v_ep2;
    PERFORM pg_temp.r('2.13 nombre/comentario gigantes con HTML y SQL: recortados (120/2000) y como texto', v_ok,
                      (SELECT format('nombre %s · comentario %s · estados de pago intactos %s', length(respuesta_nombre),
                                     length(respuesta_comentario), (SELECT count(*) FROM estado_pago WHERE contrato_id = v_ctr1))
                         FROM estado_pago WHERE id = v_ep2));
    SELECT max(length(detalle)) INTO v_n FROM estado_pago_evento WHERE estado_pago_id = v_ep2 AND evento = 'observado';
    PERFORM pg_temp.r('2.13b el historial (estado_pago_evento) también recorta el comentario del cliente', v_n <= 2100,
                      format('detalle del evento: %s caracteres guardados', v_n));
    PERFORM pg_temp.r('2.14 responder con el token de OTRO estado de pago no toca el primero',
                      (SELECT estado FROM estado_pago WHERE id = v_ep1) = 'enviado', (SELECT estado FROM estado_pago WHERE id = v_ep1));
    PERFORM pg_temp.claims(NULL); SET LOCAL ROLE anon;
    BEGIN PERFORM rpc_estado_pago_responder(v_tok2, 'aprobar', 'Jefe Contrato', NULL); v_t := 'respondió dos veces';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    PERFORM pg_temp.r('2.15 responder dos veces: la segunda se rechaza', v_t LIKE 'Este link ya no admite%', v_t);
    -- Aprobación válida con HES de su patente.
    v_j := rpc_estado_pago_responder(v_tok1, 'aprobar', 'Jefe de Contrato Cliente', 'ok',
              jsonb_build_array(jsonb_build_object('tipo','HES','numero','HES-77','fecha', CURRENT_DATE, 'patentes', jsonb_build_array('PRUEBA-01'))));
    PERFORM pg_temp.r('2.16 aprobación con HES de su patente: queda aprobado con 1 referencia',
                      v_j->>'estado' = 'aprobado' AND (v_j->>'referencias')::INT = 1, v_j::text);
    RESET ROLE;
    -- Token vencido.
    PERFORM pg_temp.claims(u_com); SET LOCAL ROLE authenticated;
    v_tok2 := rpc_estado_pago_enviar(v_ep2, 15)->>'token';
    RESET ROLE;
    UPDATE estado_pago SET token_vence = NOW() - INTERVAL '1 second' WHERE id = v_ep2;
    PERFORM pg_temp.claims(NULL); SET LOCAL ROLE anon;
    v_j := rpc_estado_pago_publico(v_tok2);
    BEGIN PERFORM rpc_estado_pago_responder(v_tok2, 'aprobar', 'Jefe Contrato', NULL); v_t := 'respondió vencido';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    RESET ROLE;
    PERFORM pg_temp.r('2.17 token vencido: no abre ni responde', v_j->>'motivo' = 'vencido' AND v_t LIKE 'Este link venció%', v_t);
    -- Responder tras anulación.
    UPDATE estado_pago SET token_vence = NOW() + INTERVAL '1 day' WHERE id = v_ep2;
    PERFORM pg_temp.claims(u_com); SET LOCAL ROLE authenticated;
    PERFORM rpc_estado_pago_anular(v_ep2, 'anulado para la prueba');
    RESET ROLE;
    PERFORM pg_temp.claims(NULL); SET LOCAL ROLE anon;
    v_j := rpc_estado_pago_publico(v_tok2);
    BEGIN PERFORM rpc_estado_pago_responder(v_tok2, 'aprobar', 'Jefe Contrato', NULL); v_t := 'respondió anulado';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    RESET ROLE;
    PERFORM pg_temp.r('2.18 responder tras anulación: no abre ni responde', v_j->>'ok' = 'false' AND v_t LIKE 'Este link ya no admite%',
                      v_j::text || ' / ' || v_t);
    -- anon no lee las tablas ni llama RPC internas.
    PERFORM pg_temp.r('2.19 anon no lee estado_pago directo', pg_temp.intentar(NULL, 'SELECT count(*) FROM estado_pago') = '42501');
    PERFORM pg_temp.r('2.20 anon no ejecuta fn_ep_por_token (interna)', pg_temp.intentar(NULL, format('SELECT fn_ep_por_token(%L)', v_tok1)) = '42501');
    -- Carrera respuesta ↔ anulación/reenvío: la respuesta debe bloquear la fila y re-verificar el token.
    v_t := pg_get_functiondef('rpc_estado_pago_responder(text,text,text,text,jsonb)'::regprocedure);
    PERFORM pg_temp.r('2.21 carrera: responder bloquea la fila (FOR UPDATE) antes de escribir',
                      v_t ~* 'FOR\s+UPDATE', CASE WHEN v_t ~* 'FOR\s+UPDATE' THEN 'FOR UPDATE + UPDATE condicionado a estado/token (MIG770)'
                      ELSE 'sin bloqueo: una anulación o reenvío concurrente puede quedar pisada por «aprobado»' END);

    -- ══════════════════════════════════════════════════════════════════════
    -- 3. IDEMPOTENCIA Y CONCURRENCIA
    -- ══════════════════════════════════════════════════════════════════════
    -- 3a. Conciliación bancaria
    PERFORM pg_temp.claims(u_adm); SET LOCAL ROLE authenticated;
    v_j := rpc_banco_cargar_cartola(
        jsonb_build_object('cuenta', 'ZZ-ADV-0001', 'archivo_hash', v_hash, 'archivo_nombre', 'cartola_adv.xlsx',
                           'desde', '2026-11-20', 'hasta', '2026-11-22', 'saldo_inicial', 0, 'saldo_final', 2340000),
        jsonb_build_array(
            jsonb_build_object('fecha', '2026-11-20', 'glosa', '0111111111 TRANSF ADV UNO', 'monto', 1190000),
            jsonb_build_object('fecha', '2026-11-21', 'glosa', 'DEPOSITO ADV DOS', 'monto', 1190000),
            jsonb_build_object('fecha', '2026-11-21', 'glosa', 'COMISION ADV', 'monto', -50000),
            jsonb_build_object('fecha', '2026-11-22', 'glosa', 'ABONO REPETIDO ADV', 'monto', 10000),
            jsonb_build_object('fecha', '2026-11-22', 'glosa', 'ABONO REPETIDO ADV', 'monto', 10000),
            jsonb_build_object('fecha', '2026-11-22', 'glosa', 'MONTO CERO ADV', 'monto', 0)));
    PERFORM pg_temp.r('3.01 cartola: 2 líneas idénticas el mismo día se guardan las dos; monto 0 se descarta',
                      (v_j->>'nuevos')::INT = 5, v_j::text);
    v_j := rpc_banco_cargar_cartola(jsonb_build_object('cuenta', 'ZZ-ADV-0001', 'archivo_hash', v_hash),
                                    jsonb_build_array(jsonb_build_object('fecha', '2026-11-20', 'glosa', 'X', 'monto', 1)));
    PERFORM pg_temp.r('3.02 re-subir el mismo archivo: duplicada, 0 nuevos', v_j->>'duplicada' = 'true' AND (v_j->>'nuevos')::INT = 0, v_j::text);
    v_j := rpc_banco_cargar_cartola(
        jsonb_build_object('cuenta', 'ZZ-ADV-0001', 'archivo_hash', v_hash || '-otro-nombre'),
        jsonb_build_array(
            jsonb_build_object('fecha', '2026-11-20', 'glosa', '0111111111 TRANSF ADV UNO', 'monto', 1190000),
            jsonb_build_object('fecha', '2026-11-22', 'glosa', 'abono repetido adv', 'monto', 10000)));
    PERFORM pg_temp.r('3.03 mismas líneas en otro archivo (otro nombre, otra mayúscula): 0 nuevos', (v_j->>'nuevos')::INT = 0, v_j::text);
    BEGIN PERFORM rpc_banco_cargar_cartola(jsonb_build_object('cuenta', 'ZZ-ADV-0001', 'archivo_hash', v_hash || '-enorme'),
              jsonb_build_array(jsonb_build_object('fecha', '2026-11-23', 'glosa', 'ENORME', 'monto', 1e20)));
          v_t := 'aceptó 1e20';
    EXCEPTION WHEN OTHERS THEN v_t := SQLSTATE; END;
    PERFORM pg_temp.r('3.04 movimiento de 1e20: error de desborde, la carga completa se deshace', v_t = '22003', v_t);
    RESET ROLE;
    SELECT id INTO v_mov1 FROM banco_movimiento WHERE cuenta = 'ZZ-ADV-0001' AND glosa = '0111111111 TRANSF ADV UNO';
    SELECT id INTO v_mov2 FROM banco_movimiento WHERE cuenta = 'ZZ-ADV-0001' AND glosa = 'DEPOSITO ADV DOS';
    SELECT id INTO v_mov3 FROM banco_movimiento WHERE cuenta = 'ZZ-ADV-0001' AND glosa = 'COMISION ADV';
    PERFORM pg_temp.r('3.05 RUT con DV válido se lee de la glosa', (SELECT rut FROM banco_movimiento WHERE id = v_mov1) = '111111111');

    PERFORM pg_temp.claims(u_adm); SET LOCAL ROLE authenticated;
    BEGIN PERFORM rpc_banco_confirmar(v_mov1, jsonb_build_array(
              jsonb_build_object('destino','cxc','cod_aux','ZZADV1','tipo_doc','V1','folio',990770001,'monto',1190001)));
          v_t := 'aceptó suma distinta';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    PERFORM pg_temp.r('3.06 líneas que no suman el movimiento: rechazado', v_t LIKE 'Lo aplicado%no cuadra%', v_t);
    BEGIN PERFORM rpc_banco_confirmar(v_mov1, jsonb_build_array(
              jsonb_build_object('destino','cuenta','cuenta_contable','4-2-01-05','monto',-500000),
              jsonb_build_object('destino','cxc','cod_aux','ZZADV1','tipo_doc','V1','folio',990770001,'monto',1690000)));
          v_t := 'aceptó línea negativa';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    PERFORM pg_temp.r('3.07 línea negativa que compensa otra: rechazado', v_t LIKE 'Cada línea debe tener monto mayor%', v_t);
    BEGIN PERFORM rpc_banco_confirmar(v_mov3, jsonb_build_array(
              jsonb_build_object('destino','cxc','cod_aux','ZZADV1','tipo_doc','V1','folio',990770002,'monto',50000)));
          v_t := 'un cargo pagó una factura';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    PERFORM pg_temp.r('3.08 un cargo no paga facturas de clientes', v_t LIKE 'Un cargo no paga%', v_t);
    PERFORM rpc_banco_confirmar(v_mov1, jsonb_build_array(
        jsonb_build_object('destino','cxc','cod_aux','ZZADV1','tipo_doc','V1','folio',990770001,'monto',1190000)), false);
    BEGIN PERFORM rpc_banco_confirmar(v_mov1, jsonb_build_array(
              jsonb_build_object('destino','cxc','cod_aux','ZZADV1','tipo_doc','V1','folio',990770001,'monto',1190000)), false);
          v_t := 'confirmó dos veces';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    PERFORM pg_temp.r('3.09 doble confirmación del mismo movimiento: la segunda se rechaza', v_t LIKE '%ya está conciliado%', v_t);
    BEGIN PERFORM rpc_banco_confirmar(v_mov2, jsonb_build_array(
              jsonb_build_object('destino','cxc','cod_aux','ZZADV1','tipo_doc','V1','folio',990770001,'monto',1190000)), false);
          v_t := 'pagó dos veces la misma factura';
    EXCEPTION WHEN OTHERS THEN v_t := SQLSTATE || ' ' || SQLERRM; END;
    PERFORM pg_temp.r('3.10 otro abono a la MISMA factura ya pagada: sin saldo (P0002)', v_t LIKE 'P0002%', v_t);
    BEGIN PERFORM rpc_banco_confirmar(v_mov2, jsonb_build_array(
              jsonb_build_object('destino','cxc','cod_aux','ZZADV1','tipo_doc','V1','folio',990770002,'monto',400000),
              jsonb_build_object('destino','cxc','cod_aux','ZZADV1','tipo_doc','V1','folio',990770002,'monto',400000),
              jsonb_build_object('destino','cuenta','cuenta_contable','4-2-01-05','monto',390000)), false);
          v_t := 'aplicó 800.000 a una factura de 500.000';
    EXCEPTION WHEN OTHERS THEN v_t := SQLSTATE || ' ' || SQLERRM; END;
    PERFORM pg_temp.r('3.11 dos líneas a la misma factura que exceden su saldo: rechazado', v_t LIKE 'P0002%', v_t);
    PERFORM rpc_banco_confirmar(v_mov2, jsonb_build_array(
        jsonb_build_object('destino','cxc','cod_aux','ZZADV1','tipo_doc','V1','folio',990770002,'monto',500000),
        jsonb_build_object('destino','cuenta','cuenta_contable','4-2-01-05','monto',690000)), false);
    v_j := rpc_banco_exportar('2026-11-20', '2026-11-22', false, true);
    v_n := (v_j->>'n')::INT;
    v_j := rpc_banco_exportar('2026-11-20', '2026-11-22', false, true);
    PERFORM pg_temp.r('3.12 exportar dos veces seguidas: la segunda no repite filas', v_n >= 3 AND (v_j->>'n')::INT = 0,
                      format('1ª %s filas, 2ª %s', v_n, v_j->>'n'));
    v_j := rpc_banco_deshacer(v_mov2, 'prueba de deshacer');
    PERFORM pg_temp.r('3.13 deshacer algo ya exportado avisa (ya_exportado)', v_j->>'ya_exportado' = 'true', v_j::text);
    RESET ROLE;
    v_t := pg_get_functiondef('rpc_banco_confirmar(uuid,jsonb,boolean)'::regprocedure)
        || pg_get_functiondef('rpc_banco_confirmar_lote(uuid[])'::regprocedure)
        || pg_get_functiondef('rpc_banco_exportar(date,date,boolean,boolean)'::regprocedure);
    PERFORM pg_temp.r('3.14 carrera: confirmar/lote/exportar se serializan (dos personas a la vez)',
                      (SELECT count(*) FROM regexp_matches(v_t, 'pg_advisory_xact_lock', 'g')) >= 3,
                      CASE WHEN (SELECT count(*) FROM regexp_matches(v_t, 'pg_advisory_xact_lock', 'g')) >= 3 THEN 'candado de transacción en las 3 (MIG770)' ELSE
                      'sin candado: dos confirmaciones simultáneas a la misma factura pueden aplicar 2× su saldo, y dos exportaciones simultáneas sacan las mismas filas dos veces' END);

    -- 3b. Promesas de pago
    PERFORM pg_temp.claims(u_adm); SET LOCAL ROLE authenticated;
    PERFORM rpc_cobranza_registrar_promesa('ZZADV2', 100000, CURRENT_DATE + 5, 'primera');
    PERFORM rpc_cobranza_registrar_promesa('ZZADV2', 200000, CURRENT_DATE + 7, 'segunda');
    RESET ROLE;
    SELECT count(*) FILTER (WHERE estado = 'pendiente') INTO v_n FROM cobranza_promesa WHERE cod_aux = 'ZZADV2';
    PERFORM pg_temp.r('3.15 doble promesa: queda UNA pendiente, la anterior «reemplazada»',
                      v_n = 1 AND (SELECT count(*) FROM cobranza_promesa WHERE cod_aux = 'ZZADV2' AND estado = 'reemplazada') = 1,
                      format('pendientes %s', v_n));
    PERFORM pg_temp.r('3.16 carrera de promesas: índice único parcial (una pendiente por cliente)',
                      EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'uq_cobranza_promesa_pendiente'));
    PERFORM pg_temp.claims(u_adm); SET LOCAL ROLE authenticated;
    BEGIN PERFORM rpc_cobranza_registrar_promesa('ZZADV2', 300001, CURRENT_DATE + 5); v_t := 'prometió más de lo que debe';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    PERFORM pg_temp.r('3.17 promesa mayor que la deuda: rechazada', v_t LIKE 'El monto prometido%supera%', v_t);
    BEGIN PERFORM rpc_cobranza_registrar_promesa('ZZADV2', -5, CURRENT_DATE + 5); v_t := 'aceptó negativo';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    PERFORM pg_temp.r('3.18 promesa negativa: rechazada', v_t LIKE 'El monto prometido debe ser mayor%', v_t);
    BEGIN PERFORM rpc_cobranza_registrar_promesa('ZZADV2', 0.4, CURRENT_DATE + 5); v_t := 'aceptó 0,4 (se guarda 0)';
    EXCEPTION WHEN OTHERS THEN v_t := SQLSTATE || ' ' || SQLERRM; END;
    PERFORM pg_temp.r('3.19 promesa de $0,4: rechazada con mensaje claro', v_t LIKE 'El monto%',
                      v_t || ' (no se guarda nada, pero el mensaje es técnico)', 'INFO');
    -- «Ayer» en hora de Chile (fn_cobranza_hoy), NO CURRENT_DATE: la sesión corre en UTC y
    -- entre ~21:00 y 24:00 de Chile CURRENT_DATE ya es mañana → CURRENT_DATE - 1 = hoy en
    -- Chile, que la RPC acepta con razón (falso FALLA visto el 05-12-2026 de noche).
    BEGIN PERFORM rpc_cobranza_registrar_promesa('ZZADV2', 1000, fn_cobranza_hoy() - 1); v_t := 'aceptó fecha pasada';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    PERFORM pg_temp.r('3.20 promesa con fecha pasada: rechazada', v_t LIKE 'La fecha comprometida%', v_t);
    PERFORM rpc_cobranza_contacto_guardar('ZZADV2', 'Contacto Adversarial', 'contacto@example.com', NULL, 'pagos');
    RESET ROLE;
    SELECT id INTO v_id FROM cobranza_contacto WHERE cod_aux = 'ZZADV2' LIMIT 1;
    PERFORM pg_temp.claims(u_adm); SET LOCAL ROLE authenticated;
    BEGIN PERFORM rpc_cobranza_registrar_gestion('ZZADV1', 'llamada', 'texto', NULL, v_id); v_t := 'usó contacto de otro cliente';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    RESET ROLE;
    PERFORM pg_temp.r('3.21 gestión con contacto de OTRO cliente: rechazada', v_t LIKE 'El contacto no es%', v_t);

    -- 3c. Agente SII / Softland con secreto
    PERFORM pg_temp.claims(NULL); SET LOCAL ROLE anon;
    v_n := 0;
    FOREACH v_t IN ARRAY ARRAY[NULL, '', 'corto', 'x' || S_SII, S_SOFT] LOOP
        BEGIN PERFORM rpc_sii_cola_pendiente(v_t); EXCEPTION WHEN insufficient_privilege THEN v_n := v_n + 1; END;
        BEGIN PERFORM rpc_sii_cargar_dte(v_t, '[]'::jsonb); EXCEPTION WHEN insufficient_privilege THEN v_n := v_n + 1; END;
        BEGIN PERFORM rpc_sii_por_consultar(v_t); EXCEPTION WHEN insufficient_privilege THEN v_n := v_n + 1; END;
        BEGIN PERFORM rpc_sii_cola_resultado(v_t, gen_random_uuid(), 0, 'x'); EXCEPTION WHEN insufficient_privilege THEN v_n := v_n + 1; END;
        BEGIN PERFORM rpc_sii_agente_latido(v_t, '{}'::jsonb); EXCEPTION WHEN insufficient_privilege THEN v_n := v_n + 1; END;
    END LOOP;
    PERFORM pg_temp.r('3.22 agente SII: secreto nulo/vacío/corto/alterado/de Softland → 42501 en las 5 RPC', v_n = 25, format('%s de 25 rechazos', v_n));
    v_n := 0; v_res := '';
    FOREACH v_t IN ARRAY ARRAY[NULL, '', S_SII] LOOP
        BEGIN PERFORM rpc_softland_cargar_cxc(v_t, 'mov', '[]'::jsonb); v_n := v_n + 1;
        EXCEPTION WHEN OTHERS THEN v_res := v_res || SQLSTATE || ' '; END;
        BEGIN PERFORM rpc_softland_cargar_compras(v_t, gen_random_uuid(), '[]'::jsonb); v_n := v_n + 1;
        EXCEPTION WHEN OTHERS THEN v_res := v_res || SQLSTATE || ' '; END;
    END LOOP;
    PERFORM pg_temp.r('3.23 agente Softland: secreto nulo/vacío/el del SII → rechazado', v_n = 0, format('%s aceptados; códigos: %s', v_n, v_res));
    v_j := '[{"rut_emisor":"99.000.771-3","tipo_dte":33,"folio":771001,"fecha_emision":"2026-11-25","fecha_recepcion_sii":"2026-11-25T10:00:00-03:00","neto":100000,"iva":19000,"total":119000,"fuente":"rcv_csv"},
             {"rut_emisor":"99000771-3","tipo_dte":33,"folio":771002,"fecha_emision":"2026-11-26","fecha_recepcion_sii":"2026-11-26T10:00:00-03:00","neto":200000,"iva":38000,"total":238000,"fuente":"rcv_csv"}]'::jsonb;
    PERFORM rpc_sii_cargar_dte(S_SII, v_j);
    v_j := rpc_sii_cargar_dte(S_SII, v_j);
    BEGIN PERFORM rpc_sii_cola_resultado(S_SII, gen_random_uuid(), 0, 'x'); v_t := 'aceptó id inexistente';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    RESET ROLE;
    PERFORM pg_temp.r('3.24 re-subir el mismo CSV del RCV: 0 nuevos, sin duplicados',
                      (v_j->>'nuevos')::INT = 0 AND (SELECT count(*) FROM sii_dte_recibido WHERE rut_emisor = '99000771-3') = 2, v_j::text);
    PERFORM pg_temp.r('3.25 resultado del agente para una acción inexistente: rechazado', v_t LIKE 'Acción no encontrada%', v_t);

    -- 3d. Regenerar un estado de pago ya aprobado / enviado
    PERFORM pg_temp.claims(u_com); SET LOCAL ROLE authenticated;
    BEGIN PERFORM rpc_estado_pago_generar(v_ctr1, '2025-02-01', NULL); v_t := 'regeneró un aprobado';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    RESET ROLE;
    PERFORM pg_temp.r('3.26 regenerar un estado de pago aprobado: rechazado', v_t LIKE '%ya está aprobado%', v_t);
    PERFORM pg_temp.r('3.27 carrera al generar: índice único (contrato, mes) sin anulados',
                      EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'uq_estado_pago_contrato_periodo'));

    -- ══════════════════════════════════════════════════════════════════════
    -- 5. SEGREGACIÓN: CIERRE MENSUAL, BITÁCORA, AUDITORÍA DE DESPACHOS
    -- ══════════════════════════════════════════════════════════════════════
    -- A (u_adm) firma los 5 ítems; B (u_adm2) vuelve a firmarlos todos (pisa la firma de A) y envía.
    PERFORM pg_temp.claims(u_adm); SET LOCAL ROLE authenticated;
    BEGIN PERFORM rpc_cierre_firmar_item(CURRENT_DATE, 'costos_revisados', 'mes en curso'); v_t := 'firmó el mes en curso';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    PERFORM pg_temp.r('5.01 no se firma el mes en curso', v_t LIKE 'El mes en curso%', v_t);
    BEGIN PERFORM rpc_cierre_firmar_item('2025-04-01', 'item_inventado', 'nota larga'); v_t := 'firmó un ítem inventado';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    PERFORM pg_temp.r('5.02 ítem inventado: rechazado', v_t LIKE 'Ítem desconocido%', v_t);
    BEGIN PERFORM rpc_cierre_firmar_item('2025-04-01', 'costos_revisados', NULL); v_t := 'firmó';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    RESET ROLE;
    IF v_t = 'firmó' THEN
        v_t := CASE WHEN (fn_cierre_items_calcular('2025-04-01')->'costos_revisados'->>'estado') = 'ok' THEN 'ok-sin-nota' ELSE 'firmó sin nota algo no OK' END;
    END IF;
    PERFORM pg_temp.r('5.03 firmar un ítem no OK sin nota: rechazado', v_t LIKE 'Este ítem no está OK%' OR v_t = 'ok-sin-nota', v_t);
    FOREACH v_t IN ARRAY ARRAY['cartola_conciliada','rcv_cuadrado','estados_pago_facturados','recobros_emitidos','costos_revisados'] LOOP
        PERFORM pg_temp.claims(u_adm); SET LOCAL ROLE authenticated;
        PERFORM rpc_cierre_firmar_item('2025-04-01', v_t, 'revisado por A en la prueba');
        RESET ROLE;
    END LOOP;
    PERFORM pg_temp.claims(u_adm); SET LOCAL ROLE authenticated;
    PERFORM rpc_cierre_enviar_revision('2025-04-01');
    BEGIN PERFORM rpc_cierre_aprobar('2025-04-01'); v_t := 'el preparador aprobó';
    EXCEPTION WHEN OTHERS THEN v_t := SQLSTATE; END;
    PERFORM pg_temp.r('5.04 el preparador no aprueba su cierre', v_t = '42501', v_t);
    RESET ROLE;
    PERFORM pg_temp.claims(u_adm2); SET LOCAL ROLE authenticated;
    BEGIN PERFORM rpc_cierre_devolver('2025-04-01', 'no'); v_t := 'devolvió sin motivo';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    PERFORM pg_temp.r('5.05 devolver sin motivo: rechazado', v_t LIKE 'Escriba el motivo%', v_t);
    PERFORM rpc_cierre_devolver('2025-04-01', 'falta revisar la cartola');
    FOREACH v_t IN ARRAY ARRAY['cartola_conciliada','rcv_cuadrado','estados_pago_facturados','recobros_emitidos','costos_revisados'] LOOP
        PERFORM rpc_cierre_firmar_item('2025-04-01', v_t, 'revisado otra vez por B');
    END LOOP;
    PERFORM rpc_cierre_enviar_revision('2025-04-01');
    RESET ROLE;
    PERFORM pg_temp.claims(u_adm); SET LOCAL ROLE authenticated;
    BEGIN PERFORM rpc_cierre_aprobar('2025-04-01'); v_t := 'A (que firmó ítems antes) aprobó';
    EXCEPTION WHEN OTHERS THEN v_t := SQLSTATE; END;
    RESET ROLE;
    PERFORM pg_temp.r('5.06 quien firmó ítems (aunque otro los volvió a firmar) no aprueba', v_t = '42501',
                      CASE WHEN v_t = '42501' THEN 'bloqueado' ELSE 'la bitácora muestra que A firmó, pero la regla solo mira la firma vigente' END);
    -- Aprueba un tercero (gerencia) si A no pudo.
    IF (SELECT estado FROM cierre_mes WHERE periodo = '2025-04-01') = 'en_revision' THEN
        PERFORM pg_temp.claims(u_ger); SET LOCAL ROLE authenticated;
        PERFORM rpc_cierre_aprobar('2025-04-01');
        RESET ROLE;
    END IF;
    PERFORM pg_temp.claims(u_ger); SET LOCAL ROLE authenticated;
    BEGIN PERFORM rpc_cierre_aprobar('2025-04-01'); v_t := 'aprobó dos veces';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    PERFORM pg_temp.r('5.07 doble aprobación: la segunda se rechaza', v_t LIKE 'Solo se aprueba un mes en revisión%', v_t);
    BEGIN PERFORM rpc_cierre_reabrir('2025-04-01', 'corto'); v_t := 'reabrió con motivo corto';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    PERFORM pg_temp.r('5.08 reabrir sin motivo suficiente: rechazado', v_t LIKE 'Para reabrir%', v_t);
    BEGIN PERFORM rpc_cierre_reabrir('2025-04-01', NULL); v_t := 'reabrió sin motivo';
    EXCEPTION WHEN OTHERS THEN v_t := SQLERRM; END;
    PERFORM pg_temp.r('5.09 reabrir con motivo nulo: rechazado', v_t LIKE 'Para reabrir%', v_t);
    PERFORM rpc_cierre_reabrir('2025-04-01', 'se reabre por una factura que faltaba');
    RESET ROLE;
    PERFORM pg_temp.r('5.10 reabrir borra firmas, cuenta la reapertura y guarda la foto en la bitácora',
                      (SELECT reaperturas = 1 AND estado = 'abierto' AND snapshot IS NULL FROM cierre_mes WHERE periodo = '2025-04-01')
                      AND NOT EXISTS (SELECT 1 FROM cierre_mes_item WHERE periodo = '2025-04-01')
                      AND EXISTS (SELECT 1 FROM cierre_mes_evento WHERE periodo = '2025-04-01' AND evento = 'reabierto' AND datos ? 'snapshot_anterior'));
    -- Bitácora inmutable: ni postgres (trigger) ni la API (sin privilegios), incluso administrador.
    v_ok := false; BEGIN UPDATE cierre_mes_evento SET detalle = 'x' WHERE periodo = '2025-04-01'; EXCEPTION WHEN insufficient_privilege THEN v_ok := true; END;
    PERFORM pg_temp.r('5.11 bitácora: UPDATE prohibido incluso al dueño (trigger)', v_ok);
    v_ok := false; BEGIN DELETE FROM cierre_mes_evento WHERE periodo = '2025-04-01'; EXCEPTION WHEN insufficient_privilege THEN v_ok := true; END;
    PERFORM pg_temp.r('5.12 bitácora: DELETE prohibido incluso al dueño (trigger)', v_ok);
    PERFORM pg_temp.r('5.13 bitácora: administrador vía API no la modifica (UPDATE/DELETE/INSERT → 42501)',
                      pg_temp.intentar(u_adm, 'UPDATE cierre_mes_evento SET detalle = ''x''') = '42501'
                      AND pg_temp.intentar(u_adm, 'DELETE FROM cierre_mes_evento') = '42501'
                      AND pg_temp.intentar(u_adm, 'INSERT INTO cierre_mes_evento (periodo, evento) VALUES (''2025-04-01'', ''aprobado'')') = '42501');
    PERFORM pg_temp.r('5.14 bitácora: TRUNCATE también bloqueado (el trigger por fila no lo ve)',
                      NOT has_table_privilege('anon', 'cierre_mes_evento', 'TRUNCATE')
                      AND NOT has_table_privilege('authenticated', 'cierre_mes_evento', 'TRUNCATE')
                      AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'cierre_mes_evento'::regclass AND (tgtype & 32) <> 0),
                      format('service_role TRUNCATE=%s; trigger BEFORE TRUNCATE=%s', has_table_privilege('service_role', 'cierre_mes_evento', 'TRUNCATE'),
                             EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'cierre_mes_evento'::regclass AND (tgtype & 32) <> 0)));
    PERFORM pg_temp.r('5.15 estado_pago_evento (historial del cliente) no se edita por API',
                      pg_temp.intentar(u_adm, 'UPDATE estado_pago_evento SET detalle = ''x''') = '42501'
                      AND pg_temp.intentar(u_adm, 'DELETE FROM estado_pago_evento') = '42501');
    -- Valor del equipo fuera de rango.
    PERFORM pg_temp.r('5.16 valor del equipo 0 / negativo / 1e12: rechazado',
                      pg_temp.intentar(u_adm, format('SELECT rpc_resultado_valor_equipo(%L, 0)', v_act)) LIKE '22023%'
                      AND pg_temp.intentar(u_adm, format('SELECT rpc_resultado_valor_equipo(%L, -1)', v_act)) LIKE '22023%'
                      AND pg_temp.intentar(u_adm, format('SELECT rpc_resultado_valor_equipo(%L, 1e12)', v_act)) LIKE '22023%');
    -- MIG753: no se audita el despacho propio.
    SELECT k.id, k.created_by INTO v_k FROM combustible_kardex_valorizado k JOIN usuarios_perfil u ON u.id = k.created_by
     WHERE u.activo AND u.rol::text IN ('administrador','jefe_operaciones','operador_abastecimiento') LIMIT 1;
    IF v_k.id IS NOT NULL THEN
        v_t := pg_temp.intentar(v_k.created_by, format('SELECT rpc_combustible_auditar(ARRAY[%L]::uuid[], ''ok'', NULL)', v_k.id));
        PERFORM pg_temp.r('5.17 MIG753: nadie audita un despacho que hizo él mismo', v_t LIKE 'P0001%No puede auditar%', v_t);
    ELSE
        PERFORM pg_temp.info('5.17 MIG753 auditar despacho propio', 'sin despachos de un rol auditor para probar');
    END IF;

    -- ══════════════════════════════════════════════════════════════════════
    -- 1. MATRIZ DE PERMISOS (tablas + RPC) Y CATÁLOGO
    -- ══════════════════════════════════════════════════════════════════════
    -- 1a. Tablas: quién ve filas. FIN = finanzas (admin, gerencia); TAR = Comercial o finanzas;
    --     EP = estado de pago (Comercial o finanzas); NADIE = sin grant; TODOS = cualquier sesión.
    FOR r IN SELECT * FROM (VALUES
        ('banco_cartola','FIN'),('banco_movimiento','FIN'),('banco_regla','FIN'),('banco_conciliacion','FIN'),
        ('cobranza_gestion','FIN'),('cobranza_promesa','FIN'),('cobranza_contacto','FIN'),('cobranza_recordatorio_config','FIN'),
        ('contrato_tarifa','TAR'),('contrato_condicion','TAR'),('contrato_condicion_historial','TAR'),
        ('cliente_regla_referencia','TAR'),('cliente_regla_referencia_historial','TAR'),
        ('estado_pago','EP'),('estado_pago_linea','EP'),('estado_pago_evento','EP'),('estado_pago_referencia','EP'),
        ('cierre_mes','NADIE'),('cierre_mes_item','NADIE'),('cierre_mes_evento','NADIE'),
        ('sii_dte_recibido','NADIE'),('sii_accion_cola','NADIE'),('sii_agente_estado','NADIE'),
        ('softland_cxc_mov','NADIE'),('softland_cxc_linea','NADIE'),('softland_auxiliar','NADIE'),('softland_doc_compra','NADIE'),
        ('softland_oc','NADIE'),('softland_cc','NADIE'),('indicador_llamada','NADIE'),('sistema_secretos','NADIE'),
        ('v_cxc_documento','NADIE'),('v_cxc_factura_equipo','NADIE'),
        ('indicador_valor','TODOS')) t(tabla, grupo)
    LOOP
        EXECUTE format('SELECT count(*) FROM %I', r.tabla) INTO v_m;   -- filas totales (como dueño)
        v_vis := '{}';
        FOREACH v_rol IN ARRAY v_roles LOOP
            v_uid := CASE v_rol WHEN 'anon' THEN NULL WHEN 'bodeguero' THEN u_bod WHEN 'operador_taller' THEN u_opt
                                WHEN 'prevencionista' THEN u_pre WHEN 'comercial' THEN u_com WHEN 'gerencia' THEN u_ger
                                WHEN 'administrador' THEN u_adm WHEN 'jefe_operaciones' THEN u_jop END;
            IF v_rol = 'jefe_operaciones' AND u_jop IS NULL THEN CONTINUE; END IF;
            v_esperado := CASE r.grupo
                WHEN 'FIN'   THEN v_rol IN ('gerencia','administrador')
                WHEN 'TAR'   THEN v_rol IN ('gerencia','administrador','comercial','jefe_operaciones')
                WHEN 'EP'    THEN v_rol IN ('gerencia','administrador','comercial','jefe_operaciones')
                WHEN 'TODOS' THEN v_rol <> 'anon'
                ELSE false END;
            BEGIN
                PERFORM pg_temp.claims(v_uid);
                IF v_uid IS NULL THEN SET LOCAL ROLE anon; ELSE SET LOCAL ROLE authenticated; END IF;
                EXECUTE format('SELECT count(*) FROM %I', r.tabla) INTO v_cnt;
                RESET ROLE;
                v_res := CASE WHEN v_cnt > 0 THEN 've' ELSE 'vacío' END;
            EXCEPTION WHEN insufficient_privilege THEN v_res := 'denegado';
            END;
            RESET ROLE;
            IF v_res = 've' THEN v_vis := v_vis || v_rol; END IF;
            IF v_res = 've' AND NOT v_esperado THEN
                PERFORM pg_temp.r(format('1.T %s · %s', r.tabla, v_rol), false, format('ve %s filas sin tener permiso', v_cnt));
            ELSIF v_res <> 've' AND v_esperado AND v_m > 0 THEN
                PERFORM pg_temp.info(format('1.T %s · %s', r.tabla, v_rol), format('con permiso pero «%s» (hay %s filas)', v_res, v_m));
            END IF;
        END LOOP;
        PERFORM pg_temp.info(format('1.T %s (%s)', r.tabla, r.grupo), 'ven filas: ' || coalesce(nullif(array_to_string(v_vis, ', '), ''), 'nadie'));
    END LOOP;
    PERFORM pg_temp.r('1.T matriz de tablas: ningún rol sin permiso ve filas financieras',
                      NOT EXISTS (SELECT 1 FROM _adv_res WHERE caso LIKE '1.T %·%' AND estado = 'FALLA'));

    -- 1b. RPC: lectura (sin efectos) y escritura (con efectos deshechos por P0099).
    FOR r IN SELECT * FROM (VALUES
        ('SELECT rpc_cxc_cartera()','FIN'), ('SELECT rpc_cxc_cliente(''ZZADV1'')','FIN'),
        ('SELECT rpc_banco_bandeja()','FIN'), ('SELECT rpc_banco_buscar(''adv'')','FIN'),
        ('SELECT rpc_cobranza_hoy()','FIN'), ('SELECT rpc_cobranza_dso()','FIN'), ('SELECT rpc_cobranza_flujo_caja(12)','FIN'),
        ('SELECT rpc_cobranza_ficha(''ZZADV1'')','FIN'), ('SELECT rpc_sii_bandeja(90)','FIN'),
        ('SELECT rpc_resultado_mes(''2025-04-01'')','FIN'), ('SELECT rpc_cierre_mes(''2025-04-01'')','FIN'),
        ('SELECT rpc_tarifas_panel()','TAR'), ('SELECT rpc_reglas_referencia_lista()','TAR'),
        ('SELECT rpc_estado_pago_lista(''2025-02-01'')','EP'), ('SELECT rpc_estado_pago_fuga(''2025-02-01'')','EP'),
        -- escrituras
        ('SELECT rpc_banco_cargar_cartola(''{"cuenta":"ZZ","archivo_hash":"zz-matriz"}'', ''[{"fecha":"2026-11-01","glosa":"x","monto":1}]'')','FINW'),
        (format('SELECT rpc_banco_ignorar(ARRAY[%L]::uuid[], ''motivo de prueba'')', v_mov3),'FINW'),
        ('SELECT rpc_banco_exportar(NULL, NULL, true, true)','FINW'),
        ('SELECT rpc_cobranza_registrar_gestion(''ZZADV1'', ''nota'', ''intento'')','FINW'),
        ('SELECT rpc_cobranza_registrar_promesa(''ZZADV1'', 1000, CURRENT_DATE + 3)','FINW'),
        ('SELECT rpc_cierre_firmar_item(''2025-05-01'', ''costos_revisados'', ''intento de firma'')','FINW'),
        (format('SELECT rpc_resultado_valor_equipo(%L, 1000000)', v_act),'FINW'),
        (format('SELECT rpc_sii_decidir(%L, ''ACD'', NULL)', (SELECT id FROM sii_dte_recibido WHERE folio = 771001 AND rut_emisor = '99000771-3')),'SIIW'),
        (format('SELECT rpc_tarifa_guardar(''{"contrato_id":"%s","modalidad":"diaria","valor":1,"vigente_desde":"2030-01-01"}'')', v_ctr3),'TARW'),
        (format('SELECT rpc_estado_pago_generar(%L, ''2025-07-01'')', v_ctr3),'EPW'),
        (format('SELECT rpc_estado_pago_anular(%L, ''intento de anular'')', v_ep3),'EPW')) t(sql, grupo)
    LOOP
        v_vis := '{}';
        FOREACH v_rol IN ARRAY v_roles LOOP
            v_uid := CASE v_rol WHEN 'anon' THEN NULL WHEN 'bodeguero' THEN u_bod WHEN 'operador_taller' THEN u_opt
                                WHEN 'prevencionista' THEN u_pre WHEN 'comercial' THEN u_com WHEN 'gerencia' THEN u_ger
                                WHEN 'administrador' THEN u_adm WHEN 'jefe_operaciones' THEN u_jop END;
            IF v_rol = 'jefe_operaciones' AND u_jop IS NULL THEN CONTINUE; END IF;
            v_esperado := CASE r.grupo
                WHEN 'FIN' THEN v_rol IN ('gerencia','administrador')
                WHEN 'FINW' THEN v_rol IN ('gerencia','administrador')
                WHEN 'SIIW' THEN v_rol IN ('gerencia','administrador')
                WHEN 'TAR' THEN v_rol IN ('gerencia','administrador','comercial','jefe_operaciones')
                WHEN 'TARW' THEN v_rol IN ('administrador','comercial','jefe_operaciones')
                WHEN 'EP' THEN v_rol IN ('gerencia','administrador','comercial','jefe_operaciones')
                WHEN 'EPW' THEN v_rol IN ('gerencia','administrador','comercial','jefe_operaciones')
                ELSE false END;
            v_res := pg_temp.intentar(v_uid, r.sql);
            IF v_res = 'ok' THEN v_vis := v_vis || v_rol; END IF;
            -- FALLA: alguien sin permiso lo logra. Un rol con permiso que recibe 42501 también es FALLA (rompe la pantalla).
            IF (v_res = 'ok' AND NOT v_esperado) OR (v_res = '42501' AND v_esperado) THEN
                PERFORM pg_temp.r(format('1.R %s · %s', left(r.sql, 60), v_rol), false, v_res);
            ELSIF v_res NOT IN ('ok','42501') AND NOT v_esperado THEN
                PERFORM pg_temp.info(format('1.R %s · %s', left(r.sql, 60), v_rol), 'denegado con otro error (revisa el orden de las validaciones): ' || v_res);
            ELSIF v_res NOT IN ('ok','42501') AND v_esperado THEN
                PERFORM pg_temp.info(format('1.R %s · %s', left(r.sql, 60), v_rol), 'con permiso, pero falló: ' || v_res);
            END IF;
        END LOOP;
        PERFORM pg_temp.info(format('1.R %s (%s)', left(r.sql, 70), r.grupo), 'lo logran: ' || coalesce(nullif(array_to_string(v_vis, ', '), ''), 'nadie'));
    END LOOP;
    PERFORM pg_temp.r('1.R matriz de RPC: ningún rol sin permiso lee ni escribe finanzas',
                      NOT EXISTS (SELECT 1 FROM _adv_res WHERE caso LIKE '1.R %·%' AND estado = 'FALLA'));

    -- 1c. Catálogo.
    SELECT string_agg(c.relname, ', ') INTO v_t
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
     WHERE c.relkind IN ('r','v','m','p')
       AND c.relname ~ '^(v_)?(softland|banco|cobranza|estado_pago|contrato_tarifa|contrato_condicion|cliente_regla|indicador|sii|cierre_mes|cxc|sistema_secreto)'
       AND (has_table_privilege('anon', c.oid, 'SELECT') OR has_table_privilege('anon', c.oid, 'INSERT')
            OR has_table_privilege('anon', c.oid, 'UPDATE') OR has_table_privilege('anon', c.oid, 'DELETE'));
    PERFORM pg_temp.r('1.C1 ninguna tabla/vista financiera con privilegios para anon', v_t IS NULL, v_t);
    SELECT string_agg(c.relname, ', ') INTO v_t
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
     WHERE c.relkind IN ('r','p')
       AND c.relname ~ '^(softland|banco|cobranza|estado_pago|contrato_tarifa|contrato_condicion|cliente_regla|indicador|sii|cierre_mes|sistema_secreto)'
       AND NOT c.relrowsecurity;
    PERFORM pg_temp.r('1.C2 toda tabla financiera con RLS activo', v_t IS NULL, v_t);
    SELECT string_agg(c.relname, ', ') INTO v_t
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
     WHERE c.relkind IN ('r','p')
       AND c.relname ~ '^(softland|banco|cobranza|estado_pago|contrato_tarifa|contrato_condicion|cliente_regla|indicador|sii|cierre_mes|sistema_secreto)'
       AND (has_table_privilege('authenticated', c.oid, 'INSERT') OR has_table_privilege('authenticated', c.oid, 'UPDATE')
            OR has_table_privilege('authenticated', c.oid, 'DELETE') OR has_table_privilege('authenticated', c.oid, 'TRUNCATE'));
    PERFORM pg_temp.r('1.C3 authenticated no escribe directo ninguna tabla financiera (solo RPC)', v_t IS NULL, v_t);
    SELECT string_agg(c.relname, ', ') INTO v_t
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
     WHERE c.relkind IN ('v','m')
       AND c.relname ~ '^v_(cxc|banco|cobranza|estado_pago|sii|cierre|resultado|finanz|softland|costos)'
       AND c.relname !~ '^v_(costos_|cierres_parciales)'
       AND has_table_privilege('authenticated', c.oid, 'SELECT')
       AND NOT coalesce(c.reloptions::text[] @> ARRAY['security_invoker=true'], false);
    PERFORM pg_temp.r('1.C4 vista financiera (MIG730-769) legible por authenticated → debe ser security_invoker', v_t IS NULL, v_t);
    SELECT string_agg(c.relname, ', ') INTO v_t
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
     WHERE c.relkind IN ('v','m') AND c.relname IN ('v_costos_por_ot','v_costos_por_activo','v_costos_por_faena','v_cierres_parciales_recepcion','v_activo_dias_contrato')
       AND has_table_privilege('authenticated', c.oid, 'SELECT')
       AND NOT coalesce(c.reloptions::text[] @> ARRAY['security_invoker=true'], false);
    PERFORM pg_temp.r('1.C4b vistas de costos de taller (fuera de MIG730-769) sin security_invoker', v_t IS NULL,
                      coalesce(v_t, '') || ' — corren como dueño (saltan RLS) y cualquier sesión las lee', 'ABIERTA');
    SELECT string_agg(p.oid::regprocedure::text, ', ') INTO v_t
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
     WHERE p.prosecdef AND NOT coalesce(array_to_string(p.proconfig, ',') ~ 'search_path', false)
       AND p.proname ~ '^(rpc|fn)_(softland|banco|cobranza|estado_pago|ep|tarifa|tarifas|indicador|sii|cierre|resultado|finanzas|cxc|contrato_condicion|cliente_regla|reglas_referencia|uf|edf|sistema)';
    PERFORM pg_temp.r('1.C5 toda función SECURITY DEFINER de finanzas con search_path fijo', v_t IS NULL OR v_t = 'fn_cierre_parcial_recepcion(uuid,text)',
                      coalesce(v_t, '') || CASE WHEN v_t = 'fn_cierre_parcial_recepcion(uuid,text)' THEN ' (taller, no finanzas: se reporta aparte)' ELSE '' END);
    -- Funciones internas (fn_*, no ayudantes inmutables ni predicados de permiso) ejecutables por la API.
    SELECT string_agg(p.oid::regprocedure::text || CASE WHEN has_function_privilege('anon', p.oid, 'EXECUTE') THEN ' [anon]' ELSE ' [auth]' END, ', ') INTO v_t
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
     WHERE p.proname ~ '^fn_(softland|banco|cobranza|estado_pago|ep|tarifa|indicador|sii|cierre|resultado|cxc|uf|edf|sistema)'
       AND p.provolatile <> 'i' AND p.prorettype <> 'trigger'::regtype
       AND p.proname !~ '_puede_' AND p.proname NOT IN ('fn_cobranza_hoy', 'fn_ep_fecha_uf', 'fn_uf_del_dia', 'fn_softland_cc_activo', 'fn_softland_cc_clasificar')
       AND p.proname <> 'fn_cierre_parcial_recepcion'
       AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'));
    PERFORM pg_temp.r('1.C6 ninguna función interna de finanzas ejecutable por anon/authenticated', v_t IS NULL, v_t);
    PERFORM pg_temp.r('1.C6b fn_cierre_parcial_recepcion (taller): SECURITY DEFINER sin search_path y ejecutable por anon',
                      NOT has_function_privilege('anon', 'fn_cierre_parcial_recepcion(uuid,text)'::regprocedure, 'EXECUTE'),
                      'fuera del alcance de finanzas: se reporta, no se corrige aquí', 'ABIERTA');
    SELECT string_agg(p.oid::regprocedure::text, ', ') INTO v_t
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
     WHERE p.proname ~ '^rpc_' AND has_function_privilege('anon', p.oid, 'EXECUTE')
       AND p.proname ~ '(softland|banco|cobranza|estado_pago|tarifa|sii|cierre|resultado|cxc|contrato_condicion|cliente_regla|reglas_referencia)'
       AND p.proname NOT IN ('rpc_estado_pago_publico','rpc_estado_pago_responder')
       AND p.proname !~ '^rpc_comb_'   -- combustible (no finanzas): exigen auth.uid()/permiso adentro
       AND NOT (pg_get_function_identity_arguments(p.oid) ~ '^p_secreto');
    PERFORM pg_temp.r('1.C7 anon solo ejecuta el link del cliente y las RPC con secreto del agente', v_t IS NULL, v_t);
    SELECT string_agg(p.oid::regprocedure::text, ', ') INTO v_t
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
     WHERE p.proname ~ '^rpc_' AND has_function_privilege('anon', p.oid, 'EXECUTE')
       AND pg_get_function_identity_arguments(p.oid) ~ '^p_secreto'
       AND p.proname ~ '(softland|sii)'
       AND pg_get_functiondef(p.oid) !~ '(fn_sii_exigir_secreto|fn_sistema_secreto_valido)';
    PERFORM pg_temp.r('1.C8 toda RPC con p_secreto valida el secreto', v_t IS NULL, v_t);
    PERFORM pg_temp.r('1.C9 crons de la UF activos', (SELECT count(*) FROM cron.job WHERE jobname IN ('indicador-uf-solicitar','indicador-procesar') AND active) = 2);
    -- Fuera de finanzas, visto de pasada (se reporta, no se corrige aquí).
    PERFORM pg_temp.r('1.C10 tarifas_hh (costo HH del taller): cualquier sesión la edita',
                      NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'tarifas_hh'::regclass AND polcmd = '*' AND pg_get_expr(polqual, polrelid) = 'true'),
                      'política FOR ALL USING (true) a authenticated: un bodeguero puede cambiar el valor HH', 'ABIERTA');

    -- ══════════════════════════════════════════════════════════════════════
    -- 6. RENDIMIENTO: RPC de pantalla como administrador (EXPLAIN ANALYZE BUFFERS)
    -- ══════════════════════════════════════════════════════════════════════
    FOR r IN SELECT * FROM (VALUES
        ('bandeja conciliación', 'SELECT rpc_banco_bandeja()'),
        ('cobranza hoy', 'SELECT rpc_cobranza_hoy()'),
        ('flujo de caja 12 sem', 'SELECT rpc_cobranza_flujo_caja(12)'),
        ('DSO', 'SELECT rpc_cobranza_dso()'),
        ('cartera CxC', 'SELECT rpc_cxc_cartera()'),
        ('estados de pago del mes', format('SELECT rpc_estado_pago_lista(%L)', date_trunc('month', CURRENT_DATE)::DATE)),
        ('fuga de ingresos', format('SELECT rpc_estado_pago_fuga(%L)', date_trunc('month', CURRENT_DATE - 30)::DATE)),
        ('proveedores SII', 'SELECT rpc_sii_bandeja(90)'),
        ('resultado por equipo', format('SELECT rpc_resultado_mes(%L)', date_trunc('month', CURRENT_DATE - 30)::DATE)),
        ('cierre del mes', format('SELECT rpc_cierre_mes(%L)', date_trunc('month', CURRENT_DATE - 30)::DATE)),
        ('tarifas', 'SELECT rpc_tarifas_panel()'),
        ('buscar en conciliación', 'SELECT rpc_banco_buscar(''a'')')) t(nombre, sql)
    LOOP
        BEGIN
            PERFORM pg_temp.claims(u_adm); SET LOCAL ROLE authenticated;
            EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' || r.sql INTO v_plan;
            RESET ROLE;
            v_ms := round((v_plan->0->>'Execution Time')::NUMERIC, 1);
            v_hit := (v_plan->0->'Plan'->>'Shared Hit Blocks')::BIGINT;
            v_read := (v_plan->0->'Plan'->>'Shared Read Blocks')::BIGINT;
            PERFORM pg_temp.r(format('6 %s', r.nombre), v_ms <= 300, format('%s ms · buffers hit %s read %s', v_ms, v_hit, v_read), 'LENTA');
        EXCEPTION WHEN OTHERS THEN
            RESET ROLE;
            PERFORM pg_temp.info(format('6 %s', r.nombre), 'error: ' || SQLERRM);
        END;
    END LOOP;

    -- ══════════════════════════════════════════════════════════════════════
    -- RESUMEN (y ROLLBACK forzado)
    -- ══════════════════════════════════════════════════════════════════════
    FOR r IN SELECT * FROM _adv_res ORDER BY n LOOP
        RAISE NOTICE '% | % | %', rpad(r.estado, 7), r.caso, coalesce(r.detalle, '');
    END LOOP;
    SELECT string_agg(estado || '=' || n, ' ') INTO v_t FROM (SELECT estado, count(*) n FROM _adv_res GROUP BY 1 ORDER BY 1) x;
    RAISE EXCEPTION 'ROLLBACK_OK %', v_t;
END $suite$;
