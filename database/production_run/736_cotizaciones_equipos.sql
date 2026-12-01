-- ============================================================================
-- MIG736 — Cotizaciones de camiones, estanques y equipamiento (01-12-2026)
-- ----------------------------------------------------------------------------
-- Portal para Comercial (y quien tenga el módulo «comercial»): ver, comparar
-- (precio y ficha técnica) y descargar las cotizaciones para armar licitaciones.
--
-- * cotiz_archivos: un archivo por contenido (sha256). La carpeta del PC trae
--   cada archivo dos veces (por proveedor y por tipo de camión): se guarda una
--   vez con su proveedor y su categoría.
-- * cotiz_ofertas: las filas con precio (hoja «Resumen cotizaciones» del Excel
--   o cargadas aparte, con `clave`) + `ficha` (jsonb) con los datos técnicos.
--   Reimportar el Excel actualiza por N° de fila y NO toca la ficha; las filas
--   que ya no vienen quedan con vigente_en_resumen = false.
-- * Bucket PRIVADO cotizaciones-equipos (precios = información comercial):
--   descarga con URL firmada.
--
-- Permisos = módulo 'comercial' (configurable en Admin › Perfiles y roles):
--   ver    → administrador, gerencia, subgerente_operaciones, jefe_operaciones,
--            comercial, auditor (mismos defaults del frontend)
--   cargar → administrador, comercial
-- Los DATOS no van en este archivo (repo público): se cargan desde la página.
-- Solo agrega objetos nuevos; idempotente.
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_cotiz_puede_ver() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT fn_tiene_permiso_modulo('comercial', 'view', ARRAY[
        'administrador','gerencia','subgerente_operaciones','jefe_operaciones','comercial','auditor']);
$$;

CREATE OR REPLACE FUNCTION fn_cotiz_puede_cargar() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT fn_tiene_permiso_modulo('comercial', 'create', ARRAY['administrador','comercial']);
$$;

CREATE TABLE IF NOT EXISTS cotiz_archivos (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sha256          TEXT NOT NULL UNIQUE,
    nombre          TEXT NOT NULL,
    extension       TEXT,
    bytes           BIGINT,
    mime            TEXT,
    storage_path    TEXT,
    categoria       TEXT,
    proveedor       TEXT,
    marca           TEXT,
    modelo          TEXT,
    tipo_documento  TEXT,
    numero          TEXT,
    fecha           DATE,
    historica       BOOLEAN NOT NULL DEFAULT FALSE,
    rutas_origen    TEXT[] NOT NULL DEFAULT '{}',
    subido_por      UUID DEFAULT auth.uid(),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cotiz_archivos_categoria ON cotiz_archivos (categoria);
CREATE INDEX IF NOT EXISTS idx_cotiz_archivos_nombre ON cotiz_archivos (nombre);

CREATE TABLE IF NOT EXISTS cotiz_ofertas (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    fuente              TEXT NOT NULL DEFAULT 'manual' CHECK (fuente IN ('resumen','manual')),
    orden               INTEGER,
    clave               TEXT UNIQUE,
    categoria           TEXT NOT NULL,
    proveedor           TEXT NOT NULL,
    marca_modelo        TEXT NOT NULL,
    configuracion       TEXT,
    numero              TEXT,
    fecha_texto         TEXT,
    fecha               DATE,
    valida_hasta        TEXT,
    moneda              TEXT CHECK (moneda IS NULL OR moneda IN ('CLP','USD','UF')),
    valor_unitario      NUMERIC(16,2),
    cantidad            NUMERIC(10,2),
    total               NUMERIC(18,2),
    plazo_entrega       TEXT,
    observaciones       TEXT,
    origen              TEXT,
    archivo_nombre      TEXT,
    archivo_id          UUID REFERENCES cotiz_archivos(id) ON DELETE SET NULL,
    ficha_archivo_nombre TEXT,
    ficha_archivo_id    UUID REFERENCES cotiz_archivos(id) ON DELETE SET NULL,
    ficha               JSONB NOT NULL DEFAULT '{}'::jsonb,
    historica           BOOLEAN NOT NULL DEFAULT FALSE,
    vigente_en_resumen  BOOLEAN NOT NULL DEFAULT TRUE,
    creado_por          UUID DEFAULT auth.uid(),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cotiz_ofertas_categoria ON cotiz_ofertas (categoria);
CREATE UNIQUE INDEX IF NOT EXISTS uq_cotiz_ofertas_resumen ON cotiz_ofertas (orden) WHERE fuente = 'resumen';

ALTER TABLE cotiz_archivos ENABLE ROW LEVEL SECURITY;
ALTER TABLE cotiz_ofertas  ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN SELECT * FROM (VALUES
        ('cotiz_archivos', 'cotiz_archivos_ver',      'SELECT', 'USING (fn_cotiz_puede_ver())'),
        ('cotiz_archivos', 'cotiz_archivos_insertar', 'INSERT', 'WITH CHECK (fn_cotiz_puede_cargar())'),
        ('cotiz_archivos', 'cotiz_archivos_editar',   'UPDATE', 'USING (fn_cotiz_puede_cargar()) WITH CHECK (fn_cotiz_puede_cargar())'),
        ('cotiz_ofertas',  'cotiz_ofertas_ver',       'SELECT', 'USING (fn_cotiz_puede_ver())'),
        ('cotiz_ofertas',  'cotiz_ofertas_insertar',  'INSERT', 'WITH CHECK (fn_cotiz_puede_cargar())'),
        ('cotiz_ofertas',  'cotiz_ofertas_editar',    'UPDATE', 'USING (fn_cotiz_puede_cargar()) WITH CHECK (fn_cotiz_puede_cargar())')
    ) AS t(tabla, nombre, accion, cuerpo)
    LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = r.tabla AND policyname = r.nombre) THEN
            EXECUTE format('CREATE POLICY %I ON public.%I FOR %s TO authenticated %s', r.nombre, r.tabla, r.accion, r.cuerpo);
        END IF;
    END LOOP;
END $$;

-- Enlaza ofertas sin documento con su archivo por nombre (exacto o por el
-- comienzo: el Excel a veces abrevia con «...»).
CREATE OR REPLACE FUNCTION fn_cotiz_enlazar_archivos() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    UPDATE cotiz_ofertas o SET archivo_id = a.id
      FROM cotiz_archivos a
     WHERE o.archivo_id IS NULL AND o.archivo_nombre = a.nombre;
    UPDATE cotiz_ofertas o SET archivo_id = (
             SELECT a.id FROM cotiz_archivos a
              WHERE lower(a.nombre) LIKE lower(btrim(split_part(regexp_replace(o.archivo_nombre, '\.[A-Za-z0-9]+$', ''), '...', 1))) || '%'
              ORDER BY a.fecha DESC NULLS LAST LIMIT 1)
     WHERE o.archivo_id IS NULL AND o.archivo_nombre IS NOT NULL;
    UPDATE cotiz_ofertas o SET ficha_archivo_id = a.id
      FROM cotiz_archivos a
     WHERE o.ficha_archivo_id IS NULL AND o.ficha_archivo_nombre = a.nombre;
END $$;
REVOKE ALL ON FUNCTION fn_cotiz_enlazar_archivos() FROM PUBLIC, anon;

-- Importa la hoja «Resumen cotizaciones» (inserta o actualiza por N° de fila).
-- No toca la ficha técnica ni las ofertas cargadas aparte.
CREATE OR REPLACE FUNCTION rpc_cotiz_importar_resumen(p_filas JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_n INTEGER; v_enlazadas INTEGER;
BEGIN
    IF NOT fn_cotiz_puede_cargar() THEN
        RAISE EXCEPTION 'Su cuenta no puede cargar cotizaciones' USING ERRCODE = '42501';
    END IF;
    IF jsonb_typeof(p_filas) <> 'array' THEN
        RAISE EXCEPTION 'Se esperaba una lista de filas';
    END IF;

    UPDATE cotiz_ofertas SET vigente_en_resumen = false, updated_at = now()
     WHERE fuente = 'resumen'
       AND orden NOT IN (SELECT (f->>'orden')::int FROM jsonb_array_elements(p_filas) f WHERE f->>'orden' IS NOT NULL);

    INSERT INTO cotiz_ofertas AS o (fuente, orden, categoria, proveedor, marca_modelo, configuracion, numero, fecha_texto,
                               fecha, valida_hasta, moneda, valor_unitario, cantidad, total, plazo_entrega,
                               observaciones, origen, archivo_nombre, historica, vigente_en_resumen)
    SELECT 'resumen', (f->>'orden')::int, f->>'categoria', f->>'proveedor', f->>'marca_modelo',
           NULLIF(f->>'configuracion',''), NULLIF(f->>'numero',''), NULLIF(f->>'fecha_texto',''),
           CASE WHEN f->>'fecha' ~ '^\d{4}-\d{2}-\d{2}$' THEN (f->>'fecha')::date END,
           NULLIF(f->>'valida_hasta',''), NULLIF(f->>'moneda',''),
           NULLIF(f->>'valor_unitario','')::numeric, NULLIF(f->>'cantidad','')::numeric, NULLIF(f->>'total','')::numeric,
           NULLIF(f->>'plazo_entrega',''), NULLIF(f->>'observaciones',''), NULLIF(f->>'origen',''),
           NULLIF(f->>'archivo_nombre',''), COALESCE((f->>'historica')::boolean, false), true
      FROM jsonb_array_elements(p_filas) f
     WHERE f->>'orden' IS NOT NULL
    ON CONFLICT (orden) WHERE fuente = 'resumen' DO UPDATE SET
        categoria = EXCLUDED.categoria, proveedor = EXCLUDED.proveedor, marca_modelo = EXCLUDED.marca_modelo,
        configuracion = EXCLUDED.configuracion, numero = EXCLUDED.numero, fecha_texto = EXCLUDED.fecha_texto,
        fecha = EXCLUDED.fecha, valida_hasta = EXCLUDED.valida_hasta, moneda = EXCLUDED.moneda,
        valor_unitario = EXCLUDED.valor_unitario, cantidad = EXCLUDED.cantidad, total = EXCLUDED.total,
        plazo_entrega = EXCLUDED.plazo_entrega, observaciones = EXCLUDED.observaciones, origen = EXCLUDED.origen,
        archivo_nombre = EXCLUDED.archivo_nombre, historica = EXCLUDED.historica, vigente_en_resumen = true,
        archivo_id = CASE WHEN o.archivo_nombre IS DISTINCT FROM EXCLUDED.archivo_nombre THEN NULL ELSE o.archivo_id END,
        updated_at = now();
    GET DIAGNOSTICS v_n = ROW_COUNT;

    PERFORM fn_cotiz_enlazar_archivos();
    SELECT count(*) INTO v_enlazadas FROM cotiz_ofertas WHERE fuente = 'resumen' AND vigente_en_resumen AND archivo_id IS NOT NULL;
    RETURN jsonb_build_object('filas', v_n, 'con_archivo', v_enlazadas);
END $$;
REVOKE ALL ON FUNCTION rpc_cotiz_importar_resumen(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_cotiz_importar_resumen(JSONB) TO authenticated;

-- Carga fichas técnicas: [{orden | clave, ficha:{…}, ficha_archivo, …}].
-- Con `orden` completa la ficha de esa fila del Excel; con `clave` (y sin
-- orden) inserta o actualiza una oferta propia (cotizaciones posteriores al
-- Excel), con sus datos comerciales.
CREATE OR REPLACE FUNCTION rpc_cotiz_cargar_fichas(p_fichas JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE f JSONB; v_fichas INTEGER := 0; v_ofertas INTEGER := 0;
BEGIN
    IF NOT fn_cotiz_puede_cargar() THEN
        RAISE EXCEPTION 'Su cuenta no puede cargar cotizaciones' USING ERRCODE = '42501';
    END IF;
    FOR f IN SELECT * FROM jsonb_array_elements(p_fichas) LOOP
        IF f->>'orden' IS NOT NULL THEN
            UPDATE cotiz_ofertas SET ficha = COALESCE(f->'ficha', '{}'::jsonb),
                   ficha_archivo_nombre = NULLIF(f->>'ficha_archivo',''), ficha_archivo_id = NULL, updated_at = now()
             WHERE fuente = 'resumen' AND orden = (f->>'orden')::int;
            v_fichas := v_fichas + 1;
        ELSIF f->>'clave' IS NOT NULL AND f->>'marca_modelo' IS NOT NULL AND f->>'categoria' IS NOT NULL THEN
            INSERT INTO cotiz_ofertas AS o (fuente, clave, categoria, proveedor, marca_modelo, configuracion, numero, fecha_texto, fecha,
                                       valida_hasta, moneda, valor_unitario, cantidad, total, plazo_entrega, observaciones,
                                       archivo_nombre, ficha, ficha_archivo_nombre, origen)
            VALUES ('manual', f->>'clave', f->>'categoria', COALESCE(NULLIF(f->>'proveedor',''), '—'), f->>'marca_modelo',
                    NULLIF(f->>'configuracion',''), NULLIF(f->>'numero',''), NULLIF(f->>'fecha',''),
                    CASE WHEN f->>'fecha' ~ '^\d{4}-\d{2}-\d{2}$' THEN (f->>'fecha')::date END,
                    NULLIF(f->>'valida_hasta',''), NULLIF(upper(f->>'moneda'),''),
                    NULLIF(f->>'valor_unitario','')::numeric, NULLIF(f->>'cantidad','')::numeric,
                    COALESCE(NULLIF(f->>'total','')::numeric, NULLIF(f->>'valor_unitario','')::numeric * COALESCE(NULLIF(f->>'cantidad','')::numeric, 1)),
                    NULLIF(f->>'plazo_entrega',''), NULLIF(f->>'observaciones',''), NULLIF(f->>'archivo',''),
                    COALESCE(f->'ficha', '{}'::jsonb), NULLIF(f->>'ficha_archivo',''), 'Carpeta (posterior al Excel)')
            ON CONFLICT (clave) DO UPDATE SET
                categoria = EXCLUDED.categoria, proveedor = EXCLUDED.proveedor, marca_modelo = EXCLUDED.marca_modelo,
                configuracion = EXCLUDED.configuracion, numero = EXCLUDED.numero, fecha_texto = EXCLUDED.fecha_texto,
                fecha = EXCLUDED.fecha, valida_hasta = EXCLUDED.valida_hasta, moneda = EXCLUDED.moneda,
                valor_unitario = EXCLUDED.valor_unitario, cantidad = EXCLUDED.cantidad, total = EXCLUDED.total,
                plazo_entrega = EXCLUDED.plazo_entrega, observaciones = EXCLUDED.observaciones,
                archivo_nombre = EXCLUDED.archivo_nombre, archivo_id = NULL, ficha = EXCLUDED.ficha,
                ficha_archivo_nombre = EXCLUDED.ficha_archivo_nombre, ficha_archivo_id = NULL, updated_at = now();
            v_ofertas := v_ofertas + 1;
        END IF;
    END LOOP;
    PERFORM fn_cotiz_enlazar_archivos();
    RETURN jsonb_build_object('fichas', v_fichas, 'ofertas', v_ofertas);
END $$;
REVOKE ALL ON FUNCTION rpc_cotiz_cargar_fichas(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_cotiz_cargar_fichas(JSONB) TO authenticated;

-- Bucket privado nuevo (no toca otros buckets) y sus políticas.
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('cotizaciones-equipos', 'cotizaciones-equipos', false, 52428800)
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'cotiz_storage_ver') THEN
        CREATE POLICY cotiz_storage_ver ON storage.objects FOR SELECT TO authenticated
            USING (bucket_id = 'cotizaciones-equipos' AND public.fn_cotiz_puede_ver());
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'cotiz_storage_subir') THEN
        CREATE POLICY cotiz_storage_subir ON storage.objects FOR INSERT TO authenticated
            WITH CHECK (bucket_id = 'cotizaciones-equipos' AND public.fn_cotiz_puede_cargar());
    END IF;
END $$;

SELECT 'MIG736 ok' AS resultado,
       (SELECT count(*) FROM cotiz_archivos) AS archivos,
       (SELECT count(*) FROM cotiz_ofertas) AS ofertas,
       (SELECT public FROM storage.buckets WHERE id = 'cotizaciones-equipos') AS bucket_publico;
