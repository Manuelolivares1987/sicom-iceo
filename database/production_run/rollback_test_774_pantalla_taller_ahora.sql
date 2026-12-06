-- Prueba de MIG774 (pantalla de taller «AHORA») contra producción. Todo se
-- deshace con RAISE 'ROLLBACK_OK'. Para probar ANTES de aplicar se corre
-- concatenada después del cuerpo de la migración (sin BEGIN/COMMIT); después de
-- aplicada, sola: node database/scripts/aplicar-migracion.mjs <este archivo>.
--
-- Datos INVENTADOS en la operación PRUEBA774 (patentes ZZ74-xx, mecánicos
-- «Mecánico Uno 774»…). Se insertan con session_replication_role = replica
-- (sin triggers ni FK) para armar cada caso a mano. Ningún token real.
--
-- Comprueba:
--  1. anon recibe SOLO las claves permitidas (y ningún uuid, URL ni folio);
--     anon NO puede llamar las funciones internas.
--  2. Filtra por la operación del token y excluye equipos es_prueba.
--  3. El estado derivado de cada caso: en_trabajo, espera_repuesto,
--     espera_calidad (punto pedido y falta INF-SAL), por_aprobar, listo,
--     atrasado, sin_empezar.
--  4. «desde» sale de taller_ot_ejecuciones.started_at (no de updated_at) en
--     hora de Chile.
--  5. Alertas fijas (repuesto > 2 h, sin informe de salida) y pie (plan de hoy).
--  6. Token revocado → valido=false; último acceso anotado; rpc_pantalla_taller
--     (MIG773) sigue respondiendo igual con el mismo token.

DO $$
DECLARE
    v_hoy   DATE := fn_taller_hoy();
    v_admin UUID := (SELECT id FROM usuarios_perfil WHERE rol::text = 'administrador' AND activo ORDER BY nombre_completo LIMIT 1);
    v_modelo UUID := (SELECT modelo_id FROM activos WHERE modelo_id IS NOT NULL LIMIT 1);
    v_tok   TEXT := repeat('7a74', 16);   -- token de juguete
    v_tec1 UUID := gen_random_uuid(); v_tec2 UUID := gen_random_uuid();
    a1 UUID := gen_random_uuid(); a2 UUID := gen_random_uuid(); a3 UUID := gen_random_uuid();
    a4 UUID := gen_random_uuid(); a5 UUID := gen_random_uuid(); a6 UUID := gen_random_uuid();
    a7 UUID := gen_random_uuid(); a8 UUID := gen_random_uuid(); a99 UUID := gen_random_uuid();
    a50 UUID := gen_random_uuid();
    o1 UUID := gen_random_uuid(); o2 UUID := gen_random_uuid(); o3 UUID := gen_random_uuid();
    o4 UUID := gen_random_uuid(); o6 UUID := gen_random_uuid(); o7 UUID := gen_random_uuid();
    o8 UUID := gen_random_uuid(); o99 UUID := gen_random_uuid(); o50 UUID := gen_random_uuid();
    v_plan UUID := gen_random_uuid(); v_dia UUID := gen_random_uuid(); v_pot UUID := gen_random_uuid();
    v_acc UUID;
    v_j JSONB; v_c JSONB; v_old JSONB;
    v_claves TEXT[]; v_malas TEXT[]; v_txt TEXT; v_msg TEXT;
    c_permitidas CONSTANT TEXT[] := ARRAY['valido','nombre','hoy','camiones','alertas','plan_hoy','semana',
        'patente','estado','trabajo','mas_trabajos','quien','desde','falta','atrasado_dias',
        'trabajando','tipo','texto','trabajos','terminados','a_tiempo'];
BEGIN
    IF v_admin IS NULL OR v_modelo IS NULL THEN RAISE EXCEPTION 'FALLO: faltan datos base'; END IF;
    SET LOCAL session_replication_role = replica;

    -- ── Datos de juguete ────────────────────────────────────────────────
    INSERT INTO taller_tecnicos (id, nombre, operacion) VALUES
        (v_tec1, 'Mecánico Uno 774', 'PRUEBA774'), (v_tec2, 'Mecánico Dos 774', 'PRUEBA774');
    INSERT INTO activos (id, modelo_id, codigo, patente, tipo, operacion, es_prueba) VALUES
        (a1, v_modelo, 'P774-01', 'ZZ74-01', 'camion', 'PRUEBA774', FALSE),
        (a2, v_modelo, 'P774-02', 'ZZ74-02', 'camion', 'PRUEBA774', FALSE),
        (a3, v_modelo, 'P774-03', 'ZZ74-03', 'camion', 'PRUEBA774', FALSE),
        (a4, v_modelo, 'P774-04', 'ZZ74-04', 'camion', 'PRUEBA774', FALSE),
        (a5, v_modelo, 'P774-05', 'ZZ74-05', 'camion', 'PRUEBA774', FALSE),
        (a6, v_modelo, 'P774-06', 'ZZ74-06', 'camion', 'PRUEBA774', FALSE),
        (a7, v_modelo, 'P774-07', 'ZZ74-07', 'camion', 'PRUEBA774', FALSE),
        (a8, v_modelo, 'P774-08', 'ZZ74-08', 'camion', 'PRUEBA774', FALSE),
        (a99, v_modelo, 'P774-99', 'ZZ74-99', 'camion', 'PRUEBA774', TRUE),
        (a50, v_modelo, 'P774-50', 'ZZ74-50', 'camion', 'OTRA774', FALSE);
    INSERT INTO estado_diario_flota (activo_id, fecha, estado_codigo)
    SELECT x, v_hoy, 'M' FROM unnest(ARRAY[a1,a2,a3,a4,a5,a6,a7,a8,a99,a50]) x;

    INSERT INTO ordenes_trabajo (id, folio, tipo, contrato_id, faena_id, activo_id, estado, fecha_programada, updated_at, fecha_termino, cerrada_at) VALUES
        (o1, 'P774-OT1', 'correctivo', gen_random_uuid(), gen_random_uuid(), a1, 'en_ejecucion', v_hoy, NOW(), NULL, NULL),
        (o2, 'P774-OT2', 'correctivo', gen_random_uuid(), gen_random_uuid(), a2, 'asignada', v_hoy, NOW(), NULL, NULL),
        (o3, 'P774-OT3', 'correctivo', gen_random_uuid(), gen_random_uuid(), a3, 'en_ejecucion', v_hoy, NOW(), NULL, NULL),
        (o4, 'P774-OT4', 'preventivo', gen_random_uuid(), gen_random_uuid(), a4, 'ejecutada_ok', v_hoy, NOW(), NOW(), NULL),
        (o6, 'P774-OT6', 'correctivo', gen_random_uuid(), gen_random_uuid(), a6, 'asignada', v_hoy - 3, NOW(), NULL, NULL),
        (o7, 'P774-OT7', 'inspeccion', gen_random_uuid(), gen_random_uuid(), a7, 'asignada', v_hoy - 5, NOW(), NULL, NULL),
        (o8, 'P774-OT8', 'correctivo', gen_random_uuid(), gen_random_uuid(), a8, 'cerrada', v_hoy - 2, NOW(), NOW() - INTERVAL '2 days', NOW() - INTERVAL '2 days'),
        (o99, 'P774-OT99', 'correctivo', gen_random_uuid(), gen_random_uuid(), a99, 'en_ejecucion', v_hoy, NOW(), NULL, NULL),
        (o50, 'P774-OT50', 'correctivo', gen_random_uuid(), gen_random_uuid(), a50, 'en_ejecucion', v_hoy, NOW(), NULL, NULL);

    -- 1) Reloj corriendo desde las 08:15 de hoy (hora de Chile); updated_at de la OT = ahora.
    INSERT INTO taller_ot_ejecuciones (ot_id, ejecutor_id, tecnico_id, estado, started_at, last_event_at, tiempo_efectivo_segundos)
    VALUES (o1, v_admin, v_tec1, 'en_ejecucion', (v_hoy + TIME '08:15') AT TIME ZONE 'America/Santiago', NOW(), 98765),
           (o99, v_admin, v_tec2, 'en_ejecucion', NOW(), NOW(), 0),
           (o50, v_admin, v_tec2, 'en_ejecucion', NOW(), NOW(), 0);
    -- 2) Repuesto pedido hace 3 h, sin visto bueno del jefe.
    INSERT INTO ot_recursos_solicitados (ot_id, descripcion, cantidad, estado, created_at)
    VALUES (o2, 'Repuesto de juguete 774', 1, 'solicitado', NOW() - INTERVAL '3 hours');
    -- 3) Punto de Calidad pedido y sin firmar.
    INSERT INTO calidad_puntos_retencion (ot_id, activo_id, plantilla_codigo, estado, foto_url, nota)
    VALUES (o3, a3, 'prueba774', 'solicitado', 'https://ejemplo.invalid/SECRETO774.jpg', 'NOTA SECRETO774');
    -- 5) Sin trabajo pendiente y con liberación vigente (excepción autorizada).
    INSERT INTO calidad_salida_excepciones (activo_id, motivo, autorizado_por, autorizado_rol, vigente_hasta)
    VALUES (a5, 'MOTIVO SECRETO774', v_admin, 'administrador', NOW() + INTERVAL '2 days');
    -- 7) Jornada de HOY con el Mecánico Dos (por eso no está atrasada aunque la fecha programada pasó).
    INSERT INTO taller_planes_semanales (id, fecha_inicio_semana, fecha_fin_semana) VALUES (v_plan, v_hoy, v_hoy + 6);
    INSERT INTO taller_plan_semanal_dias (id, plan_semanal_id, fecha, nombre_dia, orden) VALUES (v_dia, v_plan, v_hoy, 'hoy', 1);
    INSERT INTO taller_plan_semanal_ots (id, plan_semanal_id, plan_dia_id, ot_id, tecnico_id, titulo, estado_plan, horas_planificadas)
    VALUES (v_pot, v_plan, v_dia, o7, v_tec2, 'Revisar frenos', 'asignada', 6);

    -- Enlace de juguete para PRUEBA774.
    INSERT INTO pantalla_taller_accesos (nombre, operacion, token_hash)
    VALUES ('Pantalla prueba 774', 'PRUEBA774', fn_pantalla_taller_hash(v_tok)) RETURNING id INTO v_acc;

    -- ── 1. Como anon ────────────────────────────────────────────────────
    SET LOCAL ROLE anon;
    v_j := rpc_pantalla_taller_ahora(v_tok);
    BEGIN
        PERFORM fn_pantalla_taller_ahora_json('PRUEBA774');
        RAISE EXCEPTION 'FALLO: anon llamó fn_pantalla_taller_ahora_json';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM fn_pantalla_taller_acceso(v_tok);
        RAISE EXCEPTION 'FALLO: anon llamó fn_pantalla_taller_acceso';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RESET ROLE;
    SET LOCAL session_replication_role = replica;

    IF NOT (v_j->>'valido')::boolean THEN RAISE EXCEPTION 'FALLO: token válido rechazado'; END IF;
    IF (v_j->>'hoy')::date <> v_hoy THEN RAISE EXCEPTION 'FALLO: hoy % <> hora de Chile %', v_j->>'hoy', v_hoy; END IF;

    WITH RECURSIVE k(v) AS (
        SELECT v_j
        UNION ALL
        SELECT e.value FROM k, LATERAL (
            SELECT value FROM jsonb_each(CASE WHEN jsonb_typeof(k.v) = 'object' THEN k.v ELSE '{}'::jsonb END)
            UNION ALL
            SELECT value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(k.v) = 'array' THEN k.v ELSE '[]'::jsonb END)) e
    )
    SELECT array_agg(DISTINCT kk) INTO v_claves
      FROM k, LATERAL jsonb_object_keys(CASE WHEN jsonb_typeof(k.v) = 'object' THEN k.v ELSE '{}'::jsonb END) kk;
    SELECT array_agg(x) INTO v_malas FROM unnest(v_claves) x WHERE x <> ALL (c_permitidas);
    IF v_malas IS NOT NULL THEN RAISE EXCEPTION 'FALLO: claves no permitidas para anon: %', v_malas; END IF;
    v_txt := v_j::text;
    IF v_txt ~* '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' THEN RAISE EXCEPTION 'FALLO: la respuesta trae un uuid'; END IF;
    IF v_txt ~* '(SECRETO774|https?:|P774-OT|98765|juguete)' THEN RAISE EXCEPTION 'FALLO: la respuesta trae datos que no se dibujan'; END IF;
    RAISE NOTICE '1 claves anon OK: %', v_claves;

    -- ── 2. Operación y es_prueba ────────────────────────────────────────
    IF v_txt LIKE '%ZZ74-50%' THEN RAISE EXCEPTION 'FALLO: mostró un camión de otra operación'; END IF;
    IF v_txt LIKE '%ZZ74-99%' THEN RAISE EXCEPTION 'FALLO: mostró un equipo de prueba'; END IF;
    IF jsonb_array_length(v_j->'camiones') <> 8 THEN
        RAISE EXCEPTION 'FALLO: % camiones (esperaba 8): %', jsonb_array_length(v_j->'camiones'), v_j->'camiones';
    END IF;
    IF (SELECT count(*) FROM jsonb_array_elements(fn_pantalla_taller_ahora_json('OTRA774')->'camiones') c
         WHERE c->>'patente' LIKE 'ZZ74-%') <> 1 THEN
        RAISE EXCEPTION 'FALLO: OTRA774 no ve solo su camión';
    END IF;
    RAISE NOTICE '2 filtro por operación y sin equipos de prueba OK';

    -- ── 3. Estado de cada caso ──────────────────────────────────────────
    FOR v_c IN SELECT * FROM jsonb_array_elements(v_j->'camiones') LOOP
        v_msg := CASE v_c->>'patente'
            WHEN 'ZZ74-01' THEN 'en_trabajo'   WHEN 'ZZ74-02' THEN 'espera_repuesto'
            WHEN 'ZZ74-03' THEN 'espera_calidad' WHEN 'ZZ74-04' THEN 'por_aprobar'
            WHEN 'ZZ74-05' THEN 'listo'        WHEN 'ZZ74-06' THEN 'atrasado'
            WHEN 'ZZ74-07' THEN 'sin_empezar'  WHEN 'ZZ74-08' THEN 'espera_calidad' END;
        IF v_c->>'estado' IS DISTINCT FROM v_msg THEN
            RAISE EXCEPTION 'FALLO: % quedó «%», esperaba «%» (%)', v_c->>'patente', v_c->>'estado', v_msg, v_c;
        END IF;
        RAISE NOTICE '3 % → % · %', v_c->>'patente', v_c->>'estado', v_c->'falta';
    END LOOP;
    -- El rojo (atrasado) va primero.
    IF v_j->'camiones'->0->>'patente' <> 'ZZ74-06' THEN RAISE EXCEPTION 'FALLO: el atrasado no va primero'; END IF;
    SELECT c INTO v_c FROM jsonb_array_elements(v_j->'camiones') c WHERE c->>'patente' = 'ZZ74-06';
    IF (v_c->>'atrasado_dias')::int <> 3 THEN RAISE EXCEPTION 'FALLO: atraso de % días (esperaba 3)', v_c->>'atrasado_dias'; END IF;
    SELECT c INTO v_c FROM jsonb_array_elements(v_j->'camiones') c WHERE c->>'patente' = 'ZZ74-02';
    IF NOT (v_c->'falta')::text LIKE '%visto bueno del jefe%' THEN RAISE EXCEPTION 'FALLO: no dice que el repuesto espera al jefe: %', v_c; END IF;
    SELECT c INTO v_c FROM jsonb_array_elements(v_j->'camiones') c WHERE c->>'patente' = 'ZZ74-08';
    IF NOT (v_c->'falta')::text LIKE '%Falta informe de salida%' THEN RAISE EXCEPTION 'FALLO: no pide el informe de salida: %', v_c; END IF;
    SELECT c INTO v_c FROM jsonb_array_elements(v_j->'camiones') c WHERE c->>'patente' = 'ZZ74-07';
    IF v_c->'quien' <> '[{"nombre":"Mecánico Dos 774","trabajando":false}]'::jsonb OR v_c->>'trabajo' <> 'Inspección · Revisar frenos'
       OR v_c->'atrasado_dias' <> 'null'::jsonb THEN
        RAISE EXCEPTION 'FALLO: asignado de hoy / trabajo / atraso mal: %', v_c;
    END IF;

    -- ── 4. «desde» = started_at en hora de Chile ────────────────────────
    SELECT c INTO v_c FROM jsonb_array_elements(v_j->'camiones') c WHERE c->>'patente' = 'ZZ74-01';
    IF v_c->>'desde' <> '08:15' THEN RAISE EXCEPTION 'FALLO: desde «%» (esperaba 08:15 del reloj)', v_c->>'desde'; END IF;
    IF v_c->'quien' <> '[{"nombre":"Mecánico Uno 774","trabajando":true}]'::jsonb THEN
        RAISE EXCEPTION 'FALLO: quien mal: %', v_c->'quien';
    END IF;
    RAISE NOTICE '4 reloj desde started_at OK';

    -- ── 5. Alertas y pie ────────────────────────────────────────────────
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_j->'alertas') a WHERE a->>'tipo' = 'repuestos_jefe') THEN
        RAISE EXCEPTION 'FALLO: falta la alerta de repuesto > 2 h: %', v_j->'alertas';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_j->'alertas') a
                    WHERE a->>'tipo' = 'sin_informe_salida' AND a->>'texto' LIKE '%ZZ74-08%') THEN
        RAISE EXCEPTION 'FALLO: falta la alerta sin informe de salida: %', v_j->'alertas';
    END IF;
    IF jsonb_array_length(v_j->'alertas') > 4 THEN RAISE EXCEPTION 'FALLO: más de 4 alertas'; END IF;
    IF (v_j->'plan_hoy'->>'trabajos')::int <> 1 OR (v_j->'plan_hoy'->>'terminados')::int <> 0 THEN
        RAISE EXCEPTION 'FALLO: plan de hoy %', v_j->'plan_hoy';
    END IF;
    IF (v_j->'semana'->>'terminados')::int < 1 OR (v_j->'semana'->>'a_tiempo')::int < 1 THEN
        RAISE EXCEPTION 'FALLO: semana %', v_j->'semana';
    END IF;
    RAISE NOTICE '5 alertas % · plan % · semana %', v_j->'alertas', v_j->'plan_hoy', v_j->'semana';

    -- ── 6. Último acceso, compatibilidad y revocado ─────────────────────
    IF (SELECT ultimo_acceso_at FROM pantalla_taller_accesos WHERE id = v_acc) IS NULL THEN
        RAISE EXCEPTION 'FALLO: no anotó el último acceso';
    END IF;
    SET LOCAL ROLE anon;
    v_old := rpc_pantalla_taller(v_tok);
    RESET ROLE;
    IF NOT (v_old->>'valido')::boolean OR NOT v_old ? 'camiones' OR v_old ? 'alertas' THEN
        RAISE EXCEPTION 'FALLO: rpc_pantalla_taller (MIG773) cambió: %', left(v_old::text, 200);
    END IF;
    UPDATE pantalla_taller_accesos SET revocado_at = NOW() WHERE id = v_acc;
    SET LOCAL ROLE anon;
    v_j := rpc_pantalla_taller_ahora(v_tok);
    IF (v_j->>'valido')::boolean OR v_j ? 'camiones' THEN RAISE EXCEPTION 'FALLO: token revocado sigue sirviendo'; END IF;
    v_j := rpc_pantalla_taller_ahora('corto');
    IF (v_j->>'valido')::boolean THEN RAISE EXCEPTION 'FALLO: token corto aceptado'; END IF;
    RESET ROLE;
    RAISE NOTICE '6 último acceso, MIG773 intacta y revocado OK';

    RAISE EXCEPTION 'ROLLBACK_OK';
END $$;
