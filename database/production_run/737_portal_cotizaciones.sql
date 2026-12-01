-- ============================================================================
-- MIG737 — Portal externo de cotizaciones de equipos (01-12-2026)
-- ----------------------------------------------------------------------------
-- Para gerencia, comercial, administración y finanzas sin cuenta SICOM:
-- /portal-cotizaciones/ → correo autorizado → código de 6 dígitos al correo →
-- sesión de 12 h. Todo el flujo pasa por rutas del servidor (/api/portal-
-- cotizaciones/*) con la llave de servidor: las tablas de códigos y sesiones
-- no tienen políticas, así que desde el navegador no se leen.
--
-- La lista de autorizados la administra quien puede cargar cotizaciones
-- (fn_cotiz_puede_cargar) desde /dashboard/comercial/cotizaciones-equipos.
-- Solo agrega objetos; idempotente.
-- ============================================================================

CREATE TABLE IF NOT EXISTS cotiz_portal_autorizados (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email       TEXT NOT NULL UNIQUE CHECK (email = lower(btrim(email)) AND email LIKE '%@%'),
    nombre      TEXT,
    area        TEXT,                       -- Gerencia, Comercial, Administración, Finanzas…
    activo      BOOLEAN NOT NULL DEFAULT TRUE,
    creado_por  UUID DEFAULT auth.uid(),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cotiz_portal_codigos (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email        TEXT NOT NULL,
    codigo_hash  TEXT NOT NULL,             -- sha256 del código; el código no se guarda
    expira_at    TIMESTAMPTZ NOT NULL,
    intentos     INTEGER NOT NULL DEFAULT 0,
    usado_at     TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cotiz_portal_codigos_email ON cotiz_portal_codigos (email, created_at DESC);

CREATE TABLE IF NOT EXISTS cotiz_portal_sesiones (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email        TEXT NOT NULL,
    token_hash   TEXT NOT NULL UNIQUE,      -- sha256 del token de sesión
    expira_at    TIMESTAMPTZ NOT NULL,
    user_agent   TEXT,
    ultimo_uso_at TIMESTAMPTZ,
    descargas    INTEGER NOT NULL DEFAULT 0,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cotiz_portal_sesiones_email ON cotiz_portal_sesiones (email, created_at DESC);

ALTER TABLE cotiz_portal_autorizados ENABLE ROW LEVEL SECURITY;
ALTER TABLE cotiz_portal_codigos     ENABLE ROW LEVEL SECURITY;
ALTER TABLE cotiz_portal_sesiones    ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN SELECT * FROM (VALUES
        ('cotiz_portal_autorizados', 'cotiz_portal_aut_ver',      'SELECT', 'USING (fn_cotiz_puede_cargar())'),
        ('cotiz_portal_autorizados', 'cotiz_portal_aut_insertar', 'INSERT', 'WITH CHECK (fn_cotiz_puede_cargar())'),
        ('cotiz_portal_autorizados', 'cotiz_portal_aut_editar',   'UPDATE', 'USING (fn_cotiz_puede_cargar()) WITH CHECK (fn_cotiz_puede_cargar())'),
        -- Ingresos: quien administra ve quién entró (solo lectura).
        ('cotiz_portal_sesiones',    'cotiz_portal_ses_ver',      'SELECT', 'USING (fn_cotiz_puede_cargar())')
    ) AS t(tabla, nombre, accion, cuerpo)
    LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = r.tabla AND policyname = r.nombre) THEN
            EXECUTE format('CREATE POLICY %I ON public.%I FOR %s TO authenticated %s', r.nombre, r.tabla, r.accion, r.cuerpo);
        END IF;
    END LOOP;
END $$;

SELECT 'MIG737 ok' AS resultado,
       (SELECT count(*) FROM cotiz_portal_autorizados) AS autorizados;
