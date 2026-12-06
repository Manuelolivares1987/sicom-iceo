-- ============================================================================
-- MIG773 · Pantalla de taller, Fase 0: lo justo para el televisor
-- ============================================================================
-- Decisiones del dueño (06-12-2026, informe «Pantalla de taller mejor práctica»):
--
--  1. La RPC anónima del televisor (rpc_pantalla_taller, MIG668) devolvía TODO
--     lo de fn_taller_gantt_json: rutas de fotos de evidencia, URL y número de
--     certificados, notas, motivos de rechazo, tecnico_id, folio y fechas de
--     vencimiento. Quien tuviera el enlace podía leerlo en la respuesta JSON.
--     Ahora pasa por fn_pantalla_taller_json, una LISTA BLANCA de lo que la
--     página /pantalla-taller/[token] dibuja, campo por campo. De los mecánicos
--     solo el NOMBRE en la barra en que trabajan: nunca horas por persona,
--     eficiencia, bono, costos, RUT ni teléfonos.
--     fn_taller_gantt_json NO cambia: sigue alimentando el Gantt interno
--     (rpc_taller_gantt, con sesión y permiso).
--     activo_id e id de barra se mantienen: son llaves opacas que la página usa
--     para no confundir filas al refrescar (no dicen nada de nadie).
--
--  2. El enlace guarda último acceso (como máximo una escritura por minuto: la
--     pantalla consulta cada 60 s) y vencimiento opcional. Se puede «Cambiar
--     enlace»: rota el token y el viejo deja de servir.
--     El token se guarda SOLO como hash SHA-256 (sha256() nativo de Postgres,
--     sin extensión). El enlace que ya está en el televisor sigue sirviendo:
--     su hash se calcula aquí y se busca por hash. El costo: el planificador ya
--     no puede volver a copiar un enlace existente; lo ve una vez al crearlo o
--     al cambiarlo (como una contraseña).
--
--  3. fn_reporte_flota_publico() era pública SIN token (GRANT anon desde MIG96).
--     La usa la página /reporte-flota, a la que llevan los correos del reporte
--     de flota, y devuelve patentes, último cliente y días arrendado por
--     equipo. Se cierra igual que fiabilidad y costos (reporte_tokens, MIG200):
--       · con sesión: fn_reporte_flota_publico() como siempre (authenticated);
--       · sin sesión: fn_reporte_flota_link(p_token) con el token del correo;
--       · anon ya no puede llamar fn_reporte_flota_publico().
--     El QR público (rpc_documentos_activo_publico) y el portal de flota del
--     cliente NO la usan: no se tocan.
--
-- Prueba: rollback_test_773_pantalla_taller_fase0.sql
-- ============================================================================

BEGIN;

-- ── 1. El token del televisor: hash, último acceso, vencimiento ─────────────
CREATE OR REPLACE FUNCTION public.fn_pantalla_taller_hash(p_token TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE STRICT SET search_path TO 'public', 'pg_catalog' AS $$
    SELECT encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
$$;
REVOKE ALL ON FUNCTION public.fn_pantalla_taller_hash(TEXT) FROM PUBLIC, anon, authenticated;

ALTER TABLE public.pantalla_taller_accesos
    ADD COLUMN IF NOT EXISTS token_hash       TEXT,
    ADD COLUMN IF NOT EXISTS ultimo_acceso_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS vence_at         TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS rotado_at        TIMESTAMPTZ;

-- El enlace que ya está en el televisor sigue sirviendo: se busca por su hash.
UPDATE public.pantalla_taller_accesos
   SET token_hash = fn_pantalla_taller_hash(token)
 WHERE token IS NOT NULL AND token_hash IS NULL;

-- El token en claro deja de existir en la base (quita el NOT NULL y el valor
-- por defecto de MIG668; la columna queda vacía y un CHECK impide volver a llenarla).
ALTER TABLE public.pantalla_taller_accesos ALTER COLUMN token DROP DEFAULT;
ALTER TABLE public.pantalla_taller_accesos ALTER COLUMN token DROP NOT NULL;
UPDATE public.pantalla_taller_accesos SET token = NULL WHERE token IS NOT NULL;
ALTER TABLE public.pantalla_taller_accesos ALTER COLUMN token_hash SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_pantalla_taller_token_hash ON public.pantalla_taller_accesos (token_hash);
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_pantalla_taller_sin_token_plano') THEN
        ALTER TABLE public.pantalla_taller_accesos
            ADD CONSTRAINT ck_pantalla_taller_sin_token_plano CHECK (token IS NULL);
    END IF;
END $$;
COMMENT ON COLUMN public.pantalla_taller_accesos.token IS
    'MIG773: ya no se usa. El token vive solo en el enlace; la base guarda token_hash (SHA-256).';
COMMENT ON COLUMN public.pantalla_taller_accesos.ultimo_acceso_at IS
    'MIG773: última consulta del televisor; se escribe como máximo una vez por minuto.';

-- ── 2. Lo que el televisor dibuja, y nada más ───────────────────────────────
-- Lista blanca sobre la salida del Gantt interno: si mañana el Gantt suma un
-- campo (otra foto, un costo), al televisor NO le llega.
CREATE OR REPLACE FUNCTION public.fn_pantalla_taller_json(p_desde DATE, p_hasta DATE, p_operacion TEXT)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
WITH g AS (SELECT fn_taller_gantt_json(p_desde, p_hasta, p_operacion) AS j)
SELECT jsonb_build_object(
    'hoy', g.j->'hoy', 'desde', g.j->'desde', 'hasta', g.j->'hasta',
    'camiones', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                   'activo_id', c->'activo_id', 'patente', c->'patente', 'estado_codigo', c->'estado_codigo',
                   'dias', c->'dias', 'en_taller', c->'en_taller',
                   'papeles', COALESCE((
                       SELECT jsonb_agg(jsonb_build_object(
                                  'tipo', p->'tipo', 'etiqueta', p->'etiqueta',
                                  'estado', p->'estado', 'dias', p->'dias') ORDER BY pn)
                         FROM jsonb_array_elements(c->'papeles') WITH ORDINALITY AS xp(p, pn)), '[]'::jsonb),
                   'barras', COALESCE((
                       SELECT jsonb_agg(jsonb_build_object(
                                  'id', b->'id', 'origen', b->'origen', 'titulo', b->'titulo', 'corto', b->'corto',
                                  'inicio', b->'inicio', 'fin', b->'fin', 'estado', b->'estado', 'vista', b->'vista',
                                  -- Tipo de evidencia («foto»/«certificado») para decir «Falta foto»; nunca la foto.
                                  'evidencia', b->'evidencia',
                                  -- Nombre del mecánico responsable: lo único de las personas que se muestra.
                                  'responsable', b->'responsable') ORDER BY bn)
                         FROM jsonb_array_elements(c->'barras') WITH ORDINALITY AS xb(b, bn)), '[]'::jsonb))
                 ORDER BY cn)
          FROM jsonb_array_elements(g.j->'camiones') WITH ORDINALITY AS xc(c, cn)), '[]'::jsonb),
    'sin_agendar', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('patente', s->'patente', 'dias', s->'dias') ORDER BY sn)
          FROM jsonb_array_elements(g.j->'sin_agendar') WITH ORDINALITY AS xs(s, sn)), '[]'::jsonb))
  FROM g
$$;
REVOKE ALL ON FUNCTION public.fn_pantalla_taller_json(DATE, DATE, TEXT) FROM PUBLIC, anon, authenticated;

-- ── 3. La pantalla: 2 semanas desde el lunes, solo con su token vigente ─────
-- VOLATILE porque anota el último acceso (una vez por minuto como máximo).
CREATE OR REPLACE FUNCTION public.rpc_pantalla_taller(p_token TEXT)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
    v pantalla_taller_accesos%ROWTYPE;
    v_lunes DATE := date_trunc('week', fn_taller_hoy())::date;
BEGIN
    IF p_token IS NULL OR length(p_token) NOT BETWEEN 32 AND 128 THEN
        RETURN jsonb_build_object('valido', FALSE);
    END IF;
    SELECT * INTO v FROM pantalla_taller_accesos
     WHERE token_hash = fn_pantalla_taller_hash(p_token)
       AND revocado_at IS NULL
       AND (vence_at IS NULL OR vence_at > NOW());
    IF NOT FOUND THEN RETURN jsonb_build_object('valido', FALSE); END IF;

    IF v.ultimo_acceso_at IS NULL OR v.ultimo_acceso_at < NOW() - INTERVAL '1 minute' THEN
        UPDATE pantalla_taller_accesos SET ultimo_acceso_at = NOW()
         WHERE id = v.id AND (ultimo_acceso_at IS NULL OR ultimo_acceso_at < NOW() - INTERVAL '1 minute');
    END IF;

    RETURN fn_pantalla_taller_json(v_lunes, v_lunes + 12, v.operacion)
           || jsonb_build_object('valido', TRUE, 'nombre', v.nombre);
END $$;
REVOKE ALL ON FUNCTION public.rpc_pantalla_taller(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_pantalla_taller(TEXT) TO anon, authenticated;

-- ── 4. Administrar enlaces (planificador / jefatura) ────────────────────────
-- La lista ya no trae el token: no existe en la base.
CREATE OR REPLACE FUNCTION public.rpc_pantalla_taller_listar()
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
    IF NOT fn_taller_actividad_aprueba() THEN RETURN '[]'::jsonb; END IF;
    RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object(
                                'id', id, 'nombre', nombre, 'operacion', operacion,
                                'created_at', created_at, 'rotado_at', rotado_at,
                                'ultimo_acceso_at', ultimo_acceso_at, 'vence_at', vence_at,
                                'vencido', vence_at IS NOT NULL AND vence_at <= NOW())
                            ORDER BY created_at)
                       FROM pantalla_taller_accesos WHERE revocado_at IS NULL), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.fn_pantalla_taller_nuevo_token()
RETURNS TEXT LANGUAGE sql VOLATILE SET search_path TO 'public', 'extensions' AS $$
    SELECT encode(extensions.gen_random_bytes(32), 'hex')
$$;
REVOKE ALL ON FUNCTION public.fn_pantalla_taller_nuevo_token() FROM PUBLIC, anon, authenticated;

-- Devuelve el token UNA vez: la base solo guarda su hash.
CREATE OR REPLACE FUNCTION public.rpc_pantalla_taller_crear_enlace(p_nombre TEXT, p_operacion TEXT, p_vence_dias INT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_id UUID; v_tok TEXT := fn_pantalla_taller_nuevo_token();
BEGIN
    IF NOT fn_taller_actividad_aprueba() THEN
        RAISE EXCEPTION 'Sin permiso para crear pantallas.' USING ERRCODE = '42501';
    END IF;
    IF length(btrim(COALESCE(p_nombre, ''))) < 3 THEN RAISE EXCEPTION 'Ponle un nombre a la pantalla.'; END IF;
    IF length(btrim(COALESCE(p_operacion, ''))) = 0 THEN RAISE EXCEPTION 'Falta la operación.'; END IF;
    IF p_vence_dias IS NOT NULL AND p_vence_dias NOT BETWEEN 1 AND 3650 THEN
        RAISE EXCEPTION 'El vencimiento va de 1 a 3650 días.';
    END IF;
    INSERT INTO pantalla_taller_accesos (nombre, operacion, token_hash, vence_at)
    VALUES (btrim(p_nombre), p_operacion, fn_pantalla_taller_hash(v_tok),
            CASE WHEN p_vence_dias IS NOT NULL THEN NOW() + make_interval(days => p_vence_dias) END)
    RETURNING id INTO v_id;
    RETURN jsonb_build_object('id', v_id, 'token', v_tok);
END $$;

-- «Cambiar enlace»: token nuevo, el viejo deja de servir al instante.
CREATE OR REPLACE FUNCTION public.rpc_pantalla_taller_rotar(p_id UUID, p_vence_dias INT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_tok TEXT := fn_pantalla_taller_nuevo_token();
BEGIN
    IF NOT fn_taller_actividad_aprueba() THEN
        RAISE EXCEPTION 'Sin permiso para cambiar enlaces.' USING ERRCODE = '42501';
    END IF;
    IF p_vence_dias IS NOT NULL AND p_vence_dias NOT BETWEEN 1 AND 3650 THEN
        RAISE EXCEPTION 'El vencimiento va de 1 a 3650 días.';
    END IF;
    UPDATE pantalla_taller_accesos
       SET token_hash = fn_pantalla_taller_hash(v_tok), rotado_at = NOW(), ultimo_acceso_at = NULL,
           vence_at = CASE WHEN p_vence_dias IS NOT NULL THEN NOW() + make_interval(days => p_vence_dias) END
     WHERE id = p_id AND revocado_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ese enlace no existe o ya fue revocado.'; END IF;
    RETURN jsonb_build_object('id', p_id, 'token', v_tok);
END $$;

-- La versión de MIG668 devolvía solo el id y dejaba el token en la tabla. Sin
-- token en claro ese id no sirve: avisa que hay que recargar la página.
CREATE OR REPLACE FUNCTION public.rpc_pantalla_taller_crear(p_nombre TEXT, p_operacion TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
    RAISE EXCEPTION 'SICOM se actualizó: recarga la página (Ctrl+F5) para crear el enlace.';
END $$;

DO $$
DECLARE f TEXT;
BEGIN
    FOREACH f IN ARRAY ARRAY[
        'rpc_pantalla_taller_listar()',
        'rpc_pantalla_taller_crear(TEXT,TEXT)',
        'rpc_pantalla_taller_crear_enlace(TEXT,TEXT,INT)',
        'rpc_pantalla_taller_rotar(UUID,INT)',
        'rpc_pantalla_taller_revocar(UUID)'
    ] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
    END LOOP;
END $$;

-- ── 5. Reporte de flota: con sesión o con el token del correo ───────────────
INSERT INTO reporte_tokens (reporte, token, activo)
SELECT 'flota', encode(extensions.gen_random_bytes(24), 'hex'), TRUE
 WHERE NOT EXISTS (SELECT 1 FROM reporte_tokens WHERE reporte = 'flota' AND activo);

-- Para armar el enlace del correo («Ver reporte interactivo»): solo con sesión.
CREATE OR REPLACE FUNCTION public.fn_reporte_flota_link_token()
RETURNS TEXT LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
BEGIN
    IF session_user <> 'postgres' AND auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Inicia sesión para compartir el reporte.' USING ERRCODE = '42501';
    END IF;
    RETURN (SELECT token FROM reporte_tokens
             WHERE reporte = 'flota' AND activo AND (expira_at IS NULL OR expira_at > NOW())
             ORDER BY created_at DESC LIMIT 1);
END $$;
REVOKE ALL ON FUNCTION public.fn_reporte_flota_link_token() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_reporte_flota_link_token() TO authenticated;

-- Sin sesión: el mismo reporte, solo con un token vigente.
CREATE OR REPLACE FUNCTION public.fn_reporte_flota_link(p_token TEXT)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
BEGIN
    IF p_token IS NULL OR NOT EXISTS (
        SELECT 1 FROM reporte_tokens t
         WHERE t.reporte = 'flota' AND t.token = p_token AND t.activo
           AND (t.expira_at IS NULL OR t.expira_at > NOW())) THEN
        RAISE EXCEPTION 'Este enlace del reporte de flota no es válido. Pide el reporte de nuevo.' USING ERRCODE = '42501';
    END IF;
    BEGIN
        UPDATE reporte_tokens SET last_used_at = NOW(), usos = usos + 1
         WHERE reporte = 'flota' AND token = p_token;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    RETURN fn_reporte_flota_publico();
END $$;
REVOKE ALL ON FUNCTION public.fn_reporte_flota_link(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_reporte_flota_link(TEXT) TO anon, authenticated;

-- Pública sin token desde MIG96: ahora solo con sesión.
REVOKE ALL ON FUNCTION public.fn_reporte_flota_publico() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_reporte_flota_publico() TO authenticated;

SELECT count(*) AS enlaces_tv, count(*) FILTER (WHERE token IS NULL) AS sin_token_plano
  FROM public.pantalla_taller_accesos;

COMMIT;
