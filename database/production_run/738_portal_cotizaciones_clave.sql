-- ============================================================================
-- MIG738 — Portal de cotizaciones: ingreso con usuario y contraseña (01-12-2026)
-- ----------------------------------------------------------------------------
-- Decisión de Manuel (01-12): el portal se entra SOLO con usuario y
-- contraseña (sin código al correo). La contraseña la fija quien administra
-- el portal desde SICOM y se guarda solo como hash bcrypt. La verificación la
-- hace el servidor con la llave de servidor; 10 intentos fallidos por usuario
-- en una hora bloquean temporalmente ese usuario. Cada intento queda registrado.
-- Solo agrega objetos; idempotente.
-- ============================================================================

ALTER TABLE cotiz_portal_autorizados ADD COLUMN IF NOT EXISTS clave_hash TEXT;
ALTER TABLE cotiz_portal_autorizados ADD COLUMN IF NOT EXISTS clave_cambiada_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS cotiz_portal_intentos (
    id          BIGSERIAL PRIMARY KEY,
    email       TEXT NOT NULL,
    ok          BOOLEAN NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cotiz_portal_intentos ON cotiz_portal_intentos (email, created_at DESC);
ALTER TABLE cotiz_portal_intentos ENABLE ROW LEVEL SECURITY;   -- sin políticas: solo el servidor

-- Fija (o cambia) la contraseña de un usuario del portal. Lo crea si no existe.
CREATE OR REPLACE FUNCTION rpc_cotiz_portal_fijar_clave(p_email TEXT, p_clave TEXT, p_nombre TEXT DEFAULT NULL, p_area TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE v_email TEXT := lower(btrim(p_email));
BEGIN
    IF NOT fn_cotiz_puede_cargar() THEN
        RAISE EXCEPTION 'Su cuenta no puede administrar el portal' USING ERRCODE = '42501';
    END IF;
    IF v_email IS NULL OR v_email NOT LIKE '%@%' THEN
        RAISE EXCEPTION 'Usuario no válido: use un correo, por ejemplo cotizacion@pillado.cl';
    END IF;
    IF p_clave IS NULL OR length(p_clave) < 8 THEN
        RAISE EXCEPTION 'La contraseña debe tener al menos 8 caracteres';
    END IF;
    INSERT INTO cotiz_portal_autorizados (email, nombre, area, activo, clave_hash, clave_cambiada_at)
    VALUES (v_email, NULLIF(btrim(p_nombre), ''), COALESCE(NULLIF(btrim(p_area), ''), 'Cuenta del portal'), true,
            extensions.crypt(p_clave, extensions.gen_salt('bf', 10)), now())
    ON CONFLICT (email) DO UPDATE SET clave_hash = EXCLUDED.clave_hash, clave_cambiada_at = now(), activo = true,
        nombre = COALESCE(EXCLUDED.nombre, cotiz_portal_autorizados.nombre), updated_at = now();
    RETURN jsonb_build_object('email', v_email, 'ok', true);
END $$;
REVOKE ALL ON FUNCTION rpc_cotiz_portal_fijar_clave(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_cotiz_portal_fijar_clave(TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- Solo para el servidor: verifica usuario y contraseña y registra el intento.
CREATE OR REPLACE FUNCTION fn_cotiz_portal_verificar_clave(p_email TEXT, p_clave TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE v_email TEXT := lower(btrim(p_email)); v_fallos INTEGER; r RECORD; v_ok BOOLEAN := false;
BEGIN
    SELECT count(*) INTO v_fallos FROM cotiz_portal_intentos
     WHERE email = v_email AND NOT ok AND created_at > now() - interval '1 hour';
    IF v_fallos >= 10 THEN
        RETURN jsonb_build_object('bloqueado', true);
    END IF;
    SELECT nombre, clave_hash INTO r FROM cotiz_portal_autorizados WHERE email = v_email AND activo AND clave_hash IS NOT NULL;
    IF FOUND AND r.clave_hash = extensions.crypt(COALESCE(p_clave, ''), r.clave_hash) THEN
        v_ok := true;
    END IF;
    INSERT INTO cotiz_portal_intentos (email, ok) VALUES (v_email, v_ok);
    IF v_ok THEN RETURN jsonb_build_object('ok', true, 'nombre', r.nombre); END IF;
    RETURN jsonb_build_object('ok', false);
END $$;
REVOKE ALL ON FUNCTION fn_cotiz_portal_verificar_clave(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION fn_cotiz_portal_verificar_clave(TEXT, TEXT) TO service_role;

SELECT 'MIG738 ok' AS resultado;
