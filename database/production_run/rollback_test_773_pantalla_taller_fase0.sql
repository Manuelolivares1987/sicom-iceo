-- Prueba de MIG773 (pantalla de taller, Fase 0) contra producción. Todo se
-- deshace con RAISE 'ROLLBACK_OK'. Para probar ANTES de aplicar se corre
-- concatenada después del cuerpo de la migración (sin BEGIN/COMMIT); después de
-- aplicada, sola: node database/scripts/aplicar-migracion.mjs <este archivo>.
--
-- Si antes del cuerpo de la migración se crea la tabla temporal _tok773 con los
-- tokens vigentes (CREATE TEMP TABLE _tok773 AS SELECT id, token FROM
-- pantalla_taller_accesos WHERE revocado_at IS NULL), se verifica además que el
-- enlace que ya está en el televisor sigue sirviendo después del hash.
--
-- Datos INVENTADOS: el equipo de prueba TEST-01 pasa a la operación PRUEBA773 y
-- recibe una actividad con notas, fotos y certificado de juguete (textos
-- «SECRETO773»). Ningún token real se imprime.

DO $$
DECLARE
    v_admin UUID := (SELECT id FROM usuarios_perfil WHERE rol::text = 'administrador' AND activo ORDER BY nombre_completo LIMIT 1);
    v_act   UUID := (SELECT id FROM activos WHERE codigo = 'TEST-01');
    v_tec   UUID := (SELECT id FROM taller_tecnicos WHERE activo ORDER BY nombre LIMIT 1);
    v_tec_nombre TEXT;
    v_j JSONB; v_r JSONB; v_tok TEXT; v_tok2 TEXT; v_id UUID; v_id2 UUID; v_msg TEXT; v_ts TIMESTAMPTZ;
    v_claves TEXT[]; v_malas TEXT[]; v_n INT; v_ftok TEXT;
    -- Lo que la página /pantalla-taller/[token] dibuja (más llaves opacas para React).
    c_permitidas CONSTANT TEXT[] := ARRAY['valido','nombre','hoy','desde','hasta','camiones','sin_agendar',
        'activo_id','patente','estado_codigo','dias','en_taller','papeles','barras',
        'tipo','etiqueta','estado','id','origen','titulo','corto','inicio','fin','vista','evidencia','responsable'];
BEGIN
    IF v_admin IS NULL OR v_act IS NULL OR v_tec IS NULL THEN
        RAISE EXCEPTION 'FALLO: faltan datos de prueba (% % %)', v_admin, v_act, v_tec;
    END IF;
    SELECT nombre INTO v_tec_nombre FROM taller_tecnicos WHERE id = v_tec;

    -- ── 0. El enlace que ya está en el televisor sigue sirviendo ────────
    IF to_regclass('pg_temp._tok773') IS NOT NULL THEN
        SELECT count(*) INTO v_n FROM _tok773;
        IF v_n = 0 THEN RAISE EXCEPTION 'FALLO: _tok773 vacía'; END IF;
        FOR v_ftok IN SELECT token FROM _tok773 LOOP
            IF NOT (rpc_pantalla_taller(v_ftok)->>'valido')::boolean THEN
                RAISE EXCEPTION 'FALLO: el enlace existente dejó de servir tras el hash';
            END IF;
        END LOOP;
        RAISE NOTICE '0 enlaces existentes siguen sirviendo: %', v_n;
    ELSE
        RAISE NOTICE '0 (sin _tok773: se omite la prueba del enlace existente)';
    END IF;
    IF EXISTS (SELECT 1 FROM pantalla_taller_accesos WHERE token IS NOT NULL OR token_hash IS NULL) THEN
        RAISE EXCEPTION 'FALLO: queda un token en claro o sin hash';
    END IF;
    BEGIN
        INSERT INTO pantalla_taller_accesos (nombre, operacion, token, token_hash) VALUES ('x', 'x', 'claro', 'h773');
        RAISE EXCEPTION 'FALLO: aceptó un token en claro';
    EXCEPTION WHEN check_violation THEN RAISE NOTICE '0b token en claro: rechazado por el CHECK';
    END;

    -- ── Datos de juguete ────────────────────────────────────────────────
    UPDATE activos SET operacion = 'PRUEBA773' WHERE id = v_act;
    INSERT INTO taller_actividades (activo_id, tipo, fecha_inicio, fecha_fin, tecnico_id, notas, estado,
                                    fotos, cert_archivo_url, cert_emision, cert_vencimiento, cert_numero, rechazo_motivo)
    VALUES (v_act, 'revision_tecnica', fn_taller_hoy(), fn_taller_hoy(), v_tec, 'NOTA SECRETO773', 'por_aprobar',
            '[{"url":"https://ejemplo.invalid/SECRETO773.jpg"}]', 'https://ejemplo.invalid/cert-SECRETO773.pdf',
            fn_taller_hoy(), fn_taller_hoy() + 365, 'NUM-SECRETO773', 'MOTIVO SECRETO773');

    -- ── 1. Crear enlace (jefatura) ──────────────────────────────────────
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    v_r := rpc_pantalla_taller_crear_enlace('Pantalla de prueba 773', 'PRUEBA773', NULL);
    v_id := (v_r->>'id')::uuid; v_tok := v_r->>'token';
    IF length(v_tok) <> 64 THEN RAISE EXCEPTION 'FALLO: token de largo %', length(v_tok); END IF;
    IF (SELECT token_hash FROM pantalla_taller_accesos WHERE id = v_id) <> encode(sha256(convert_to(v_tok, 'UTF8')), 'hex') THEN
        RAISE EXCEPTION 'FALLO: no guardó el hash SHA-256';
    END IF;
    v_j := rpc_pantalla_taller_listar();
    IF v_j::text LIKE '%' || v_tok || '%' OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_j) e WHERE e ? 'token') THEN
        RAISE EXCEPTION 'FALLO: la lista devuelve el token';
    END IF;
    BEGIN
        PERFORM rpc_pantalla_taller_crear('Vieja', 'PRUEBA773');
        RAISE EXCEPTION 'FALLO: la creación vieja sigue creando';
    EXCEPTION WHEN raise_exception THEN
        GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
        IF v_msg LIKE 'FALLO%' THEN RAISE; END IF;
        RAISE NOTICE '1 creado; lista sin token; creación vieja avisa: %', v_msg;
    END;

    -- El Gantt interno (con sesión) sigue trayendo todo: no se tocó.
    v_j := rpc_taller_gantt(date_trunc('week', fn_taller_hoy())::date, date_trunc('week', fn_taller_hoy())::date + 12, 'PRUEBA773');
    IF v_j::text NOT LIKE '%cert-SECRETO773%' OR v_j::text NOT LIKE '%tecnico_id%' THEN
        RAISE EXCEPTION 'FALLO: el Gantt interno perdió campos';
    END IF;
    RAISE NOTICE '2 Gantt interno intacto';

    -- ── 2. Como anon (el televisor): solo los campos permitidos ─────────
    PERFORM set_config('request.jwt.claims', '', true);
    SET LOCAL ROLE anon;
    v_j := rpc_pantalla_taller(v_tok);
    RESET ROLE;
    IF NOT (v_j->>'valido')::boolean THEN RAISE EXCEPTION 'FALLO: token válido rechazado'; END IF;
    IF jsonb_array_length(v_j->'camiones') <> 1 THEN RAISE EXCEPTION 'FALLO: esperaba 1 camión, hay %', jsonb_array_length(v_j->'camiones'); END IF;
    IF v_j->'camiones'->0->'barras'->0->>'responsable' IS DISTINCT FROM v_tec_nombre
       OR v_j->'camiones'->0->'barras'->0->>'evidencia' <> 'certificado'
       OR v_j->'camiones'->0->'barras'->0->>'vista' <> 'por_aprobar' THEN
        RAISE EXCEPTION 'FALLO: la barra no trae lo que la pantalla dibuja: %', v_j->'camiones'->0->'barras'->0;
    END IF;
    IF v_j::text LIKE '%SECRETO773%' THEN RAISE EXCEPTION 'FALLO: se filtró un dato de la actividad: %', v_j; END IF;

    WITH RECURSIVE r(v, k) AS (
        SELECT v_j, NULL::text
        UNION ALL
        SELECT e.value, e.key
          FROM r, LATERAL (
              SELECT o.key, o.value FROM jsonb_each(CASE WHEN jsonb_typeof(r.v) = 'object' THEN r.v ELSE '{}'::jsonb END) o
              UNION ALL
              SELECT NULL, a.value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.v) = 'array' THEN r.v ELSE '[]'::jsonb END) a
          ) e
    )
    SELECT array_agg(DISTINCT k) INTO v_claves FROM r WHERE k IS NOT NULL;
    SELECT array_agg(k) INTO v_malas FROM unnest(v_claves) k WHERE NOT (k = ANY (c_permitidas))
        OR k ~* '(foto|url|nota|motivo|tecnico|cert|folio|vence|rut|telefono|fono|bono|costo|hora|sueldo|eficiencia)';
    IF v_malas IS NOT NULL THEN RAISE EXCEPTION 'FALLO: claves no permitidas para anon: %', v_malas; END IF;
    RAISE NOTICE '3 anon recibe solo: %', v_claves;

    -- Lo mismo sobre la operación real de los televisores (con OT del plan).
    FOR v_msg IN SELECT DISTINCT operacion FROM pantalla_taller_accesos WHERE revocado_at IS NULL AND operacion <> 'PRUEBA773' LOOP
        v_r := fn_pantalla_taller_json(date_trunc('week', fn_taller_hoy())::date, date_trunc('week', fn_taller_hoy())::date + 12, v_msg);
        WITH RECURSIVE r(v, k) AS (
            SELECT v_r, NULL::text
            UNION ALL
            SELECT e.value, e.key
              FROM r, LATERAL (
                  SELECT o.key, o.value FROM jsonb_each(CASE WHEN jsonb_typeof(r.v) = 'object' THEN r.v ELSE '{}'::jsonb END) o
                  UNION ALL
                  SELECT NULL, a.value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.v) = 'array' THEN r.v ELSE '[]'::jsonb END) a
              ) e
        )
        SELECT array_agg(DISTINCT k) INTO v_claves FROM r WHERE k IS NOT NULL;
        SELECT array_agg(k) INTO v_malas FROM unnest(v_claves) k WHERE NOT (k = ANY (c_permitidas));
        IF v_malas IS NOT NULL THEN RAISE EXCEPTION 'FALLO: claves no permitidas en %: %', v_msg, v_malas; END IF;
        RAISE NOTICE '3b operación real %: % camiones, solo claves permitidas', v_msg, jsonb_array_length(v_r->'camiones');
    END LOOP;

    -- anon no llega a las funciones internas ni a la administración
    BEGIN
        SET LOCAL ROLE anon;
        PERFORM fn_taller_gantt_json(fn_taller_hoy(), fn_taller_hoy(), 'PRUEBA773');
        RAISE EXCEPTION 'FALLO: anon llamó fn_taller_gantt_json';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        SET LOCAL ROLE anon;
        PERFORM fn_pantalla_taller_json(fn_taller_hoy(), fn_taller_hoy(), 'PRUEBA773');
        RAISE EXCEPTION 'FALLO: anon llamó fn_pantalla_taller_json';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        SET LOCAL ROLE anon;
        PERFORM rpc_pantalla_taller_rotar(v_id, NULL);
        RAISE EXCEPTION 'FALLO: anon rotó un enlace';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    IF current_user <> 'postgres' THEN RESET ROLE; END IF;
    RAISE NOTICE '4 anon no llega a lo interno';

    -- ── 3. Último acceso: se anota, pero no más de una vez por minuto ───
    v_ts := (SELECT ultimo_acceso_at FROM pantalla_taller_accesos WHERE id = v_id);
    IF v_ts IS DISTINCT FROM NOW() THEN RAISE EXCEPTION 'FALLO: no anotó el último acceso (%)', v_ts; END IF;
    UPDATE pantalla_taller_accesos SET ultimo_acceso_at = NOW() - INTERVAL '30 seconds' WHERE id = v_id;
    PERFORM rpc_pantalla_taller(v_tok);
    IF (SELECT ultimo_acceso_at FROM pantalla_taller_accesos WHERE id = v_id) <> NOW() - INTERVAL '30 seconds' THEN
        RAISE EXCEPTION 'FALLO: escribió el último acceso antes de un minuto';
    END IF;
    UPDATE pantalla_taller_accesos SET ultimo_acceso_at = NOW() - INTERVAL '2 minutes' WHERE id = v_id;
    PERFORM rpc_pantalla_taller(v_tok);
    IF (SELECT ultimo_acceso_at FROM pantalla_taller_accesos WHERE id = v_id) <> NOW() THEN
        RAISE EXCEPTION 'FALLO: no actualizó el último acceso pasado el minuto';
    END IF;
    RAISE NOTICE '5 último acceso: anota y respeta el minuto';

    -- ── 4. Cambiar enlace: el viejo deja de servir ──────────────────────
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    v_r := rpc_pantalla_taller_rotar(v_id, NULL);
    v_tok2 := v_r->>'token';
    PERFORM set_config('request.jwt.claims', '', true);
    SET LOCAL ROLE anon;
    IF (rpc_pantalla_taller(v_tok)->>'valido')::boolean THEN RESET ROLE; RAISE EXCEPTION 'FALLO: el token rotado sigue sirviendo'; END IF;
    IF NOT (rpc_pantalla_taller(v_tok2)->>'valido')::boolean THEN RESET ROLE; RAISE EXCEPTION 'FALLO: el token nuevo no sirve'; END IF;
    IF (rpc_pantalla_taller('no-es-un-token')->>'valido')::boolean THEN RESET ROLE; RAISE EXCEPTION 'FALLO: aceptó basura'; END IF;
    IF (rpc_pantalla_taller(NULL)->>'valido')::boolean THEN RESET ROLE; RAISE EXCEPTION 'FALLO: aceptó NULL'; END IF;
    RESET ROLE;
    RAISE NOTICE '6 token rotado deja de servir; el nuevo sirve';

    -- ── 5. Vencimiento y revocación ─────────────────────────────────────
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    v_r := rpc_pantalla_taller_crear_enlace('Pantalla que vence 773', 'PRUEBA773', 30);
    v_id2 := (v_r->>'id')::uuid;
    IF (SELECT vence_at FROM pantalla_taller_accesos WHERE id = v_id2) <> NOW() + INTERVAL '30 days' THEN
        RAISE EXCEPTION 'FALLO: vencimiento mal calculado';
    END IF;
    IF NOT (rpc_pantalla_taller(v_r->>'token')->>'valido')::boolean THEN RAISE EXCEPTION 'FALLO: enlace vigente rechazado'; END IF;
    UPDATE pantalla_taller_accesos SET vence_at = NOW() - INTERVAL '1 second' WHERE id = v_id2;
    IF (rpc_pantalla_taller(v_r->>'token')->>'valido')::boolean THEN RAISE EXCEPTION 'FALLO: enlace vencido sirve'; END IF;
    IF NOT (SELECT (e->>'vencido')::boolean FROM jsonb_array_elements(rpc_pantalla_taller_listar()) e WHERE e->>'id' = v_id2::text) THEN
        RAISE EXCEPTION 'FALLO: la lista no marca el vencido';
    END IF;
    PERFORM rpc_pantalla_taller_revocar(v_id);
    IF (rpc_pantalla_taller(v_tok2)->>'valido')::boolean THEN RAISE EXCEPTION 'FALLO: enlace revocado sirve'; END IF;
    BEGIN
        PERFORM rpc_pantalla_taller_rotar(v_id, NULL);
        RAISE EXCEPTION 'FALLO: rotó un revocado';
    EXCEPTION WHEN raise_exception THEN
        GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
        IF v_msg LIKE 'FALLO%' THEN RAISE; END IF;
    END;
    RAISE NOTICE '7 vencido y revocado no sirven';

    -- ── 6. Reporte de flota: anon solo con token ────────────────────────
    PERFORM set_config('request.jwt.claims', '', true);
    BEGIN
        SET LOCAL ROLE anon;
        PERFORM fn_reporte_flota_publico();
        RAISE EXCEPTION 'FALLO: anon sigue llamando fn_reporte_flota_publico sin token';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        SET LOCAL ROLE anon;
        PERFORM fn_reporte_flota_link('token-inventado-773');
        RAISE EXCEPTION 'FALLO: anon entró con un token inventado';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        SET LOCAL ROLE anon;
        PERFORM fn_reporte_flota_link_token();
        RAISE EXCEPTION 'FALLO: anon obtuvo el token del reporte';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    IF current_user <> 'postgres' THEN RESET ROLE; END IF;
    v_ftok := fn_reporte_flota_link_token();   -- como postgres (el script del correo)
    IF v_ftok IS NULL THEN RAISE EXCEPTION 'FALLO: no hay token de flota'; END IF;
    SET LOCAL ROLE anon;
    v_j := fn_reporte_flota_link(v_ftok);
    RESET ROLE;
    IF v_j->'total' IS NULL OR v_j->'equipos' IS NULL THEN RAISE EXCEPTION 'FALLO: el reporte por token vino incompleto'; END IF;
    IF v_j <> fn_reporte_flota_publico() THEN RAISE EXCEPTION 'FALLO: el reporte por token difiere del interno'; END IF;
    -- Con sesión sigue igual que siempre.
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_j := fn_reporte_flota_publico();
    IF fn_reporte_flota_link_token() IS NULL THEN RESET ROLE; RAISE EXCEPTION 'FALLO: con sesión no obtiene el token'; END IF;
    RESET ROLE;
    IF v_j->'total' IS NULL THEN RAISE EXCEPTION 'FALLO: con sesión no ve el reporte'; END IF;
    RAISE NOTICE '8 reporte de flota: anon solo con token (% equipos); con sesión igual que antes', v_j->>'total';

    RAISE EXCEPTION 'ROLLBACK_OK %', 'todas las pruebas de MIG773 pasaron';
END $$;
