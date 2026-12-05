-- ============================================================================
-- SICOM-ICEO | 766 — Facturas de proveedores con conexión directa al SII
-- ============================================================================
-- Problema: ninguna factura a crédito se acepta o reclama en el SII dentro de
-- los 8 días corridos de la Ley 19.983 (art. 3-5, mod. Ley 20.956): todas
-- quedan aceptadas tácitamente, incluidas las que vienen mal (monto distinto
-- de la OC, sin OC, mercadería que no llegó). Además 20-30 % de las facturas
-- no alcanzan a entrar al DTE de Softland.
--
-- Diseño (decisión del dueño 05-12-2026: «Conectar al SII directo»):
--   * El CERTIFICADO DIGITAL nunca sale del PC de la oficina. El agente local
--     database/scripts/sii-sync.ps1 obtiene el token del SII, lee las facturas
--     recibidas (RCV) y la fecha de recepción SII, y las sube aquí con un
--     secreto propio ('sii_sync', patrón MIG301: solo se guarda el hash).
--   * La base cruza cada factura con la OC (softland_oc, MIG628) y con la
--     recepción (lo recibido de la OC en Softland + recepciones_bodega MIG566)
--     y lo explica en palabras.
--   * Las ACCIONES LEGALES (aceptar ACD / reclamar RCD-RFP-RFT) las decide una
--     persona en SICOM: quedan en sii_accion_cola con quién y cuándo. El
--     agente las envía al SII (si está en modo real) y devuelve la respuesta.
--     Nada se envía solo.
--
-- Permisos: ver = fn_finanzas_puede_ver() (finanzas/view, MIG730);
--           decidir = finanzas/approve (por defecto administrador y gerencia;
--           configurable por rol en Admin › Permisos, MIG126/656).
-- Las tablas no se leen ni escriben directo: solo por estas RPC.
-- ADITIVA, IDEMPOTENTE. No toca datos existentes.
-- ============================================================================

-- ── 0. PRECHECKS ─────────────────────────────────────────────────────────────
DO $$
BEGIN
    IF to_regprocedure('fn_sistema_secreto_valido(text,text)') IS NULL THEN
        RAISE EXCEPTION 'STOP — falta fn_sistema_secreto_valido (MIG301).';
    END IF;
    IF to_regprocedure('fn_finanzas_puede_ver()') IS NULL THEN
        RAISE EXCEPTION 'STOP — falta fn_finanzas_puede_ver (MIG730).';
    END IF;
    IF to_regclass('public.softland_oc') IS NULL OR to_regclass('public.softland_oc_linea') IS NULL THEN
        RAISE EXCEPTION 'STOP — faltan softland_oc / softland_oc_linea (MIG628).';
    END IF;
    IF to_regprocedure('fn_normalizar_rut(text)') IS NULL THEN
        RAISE EXCEPTION 'STOP — falta fn_normalizar_rut (MIG566).';
    END IF;
END $$;


-- ############################################################################
-- 1. TABLAS
-- ############################################################################

CREATE TABLE IF NOT EXISTS sii_dte_recibido (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    rut_emisor          TEXT NOT NULL CHECK (rut_emisor ~ '^[1-9][0-9]{0,8}-[0-9K]$'),  -- '12345678-9'
    razon_social        TEXT,
    tipo_dte            SMALLINT NOT NULL,          -- 33 factura, 34 exenta, 43 liquidación, 56/61 notas
    folio               BIGINT NOT NULL CHECK (folio > 0),
    fecha_emision       DATE,
    fecha_recepcion_sii TIMESTAMPTZ,                -- cuenta el plazo legal
    plazo_vence         TIMESTAMPTZ,                -- recepción + 8 días corridos (trigger)
    neto                NUMERIC NOT NULL DEFAULT 0,
    exento              NUMERIC NOT NULL DEFAULT 0,
    iva                 NUMERIC NOT NULL DEFAULT 0,
    total               NUMERIC NOT NULL DEFAULT 0,
    referencias         JSONB NOT NULL DEFAULT '[]'::jsonb,  -- [{tipo:'801', folio:'1234', fecha}]
    eventos             JSONB NOT NULL DEFAULT '[]'::jsonb,  -- listarEventosHistDoc
    estado_sii          TEXT,                       -- último evento de acuse/reclamo: ACD, ERM, RCD, RFP, RFT
    seccion_rcv         TEXT,                       -- registro / pendiente / reclamado / no_incluir
    fuente              TEXT[] NOT NULL DEFAULT '{}',
    estado              TEXT NOT NULL DEFAULT 'por_revisar'
                        CHECK (estado IN ('por_revisar','calza','diferencia','aceptar','reclamar','enviado','tacita')),
    accion              TEXT CHECK (accion IN ('ACD','ERM','RCD','RFP','RFT')),
    accion_motivo       TEXT,
    decidido_por        UUID REFERENCES auth.users (id),
    decidido_at         TIMESTAMPTZ,
    cruce               JSONB,                      -- hechos del cruce (OC, recepción, montos)
    cruce_estado        TEXT CHECK (cruce_estado IN ('calza','diferencia','sin_oc')),
    cruce_razon         TEXT,
    cruce_at            TIMESTAMPTZ,
    creado_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actualizado_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (rut_emisor, tipo_dte, folio)
);
CREATE INDEX IF NOT EXISTS idx_sii_dte_plazo     ON sii_dte_recibido (plazo_vence);
CREATE INDEX IF NOT EXISTS idx_sii_dte_recepcion ON sii_dte_recibido (fecha_recepcion_sii);
CREATE INDEX IF NOT EXISTS idx_sii_dte_estado    ON sii_dte_recibido (estado);

COMMENT ON TABLE sii_dte_recibido IS
    'Facturas recibidas de proveedores según el SII (RCV + Registro de Reclamo). Las sube el agente sii-sync.ps1. MIG766.';
COMMENT ON COLUMN sii_dte_recibido.plazo_vence IS
    'Fecha-hora de recepción en el SII + 8 días corridos (Ley 19.983). Pasado este instante el SII ya no registra acuse ni reclamo.';

CREATE TABLE IF NOT EXISTS sii_accion_cola (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dte_id         UUID NOT NULL REFERENCES sii_dte_recibido (id) ON DELETE CASCADE,
    accion         TEXT NOT NULL CHECK (accion IN ('ACD','ERM','RCD','RFP','RFT')),
    motivo         TEXT,
    solicitado_por UUID NOT NULL REFERENCES auth.users (id),
    solicitado_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    estado         TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','enviado','error','cancelado')),
    intentos       INTEGER NOT NULL DEFAULT 0,
    cod_resp       INTEGER,                  -- codResp del web service (0 = OK)
    glosa_resp     TEXT,
    respuesta      JSONB,
    enviado_at     TIMESTAMPTZ,
    cancelado_por  UUID REFERENCES auth.users (id),
    cancelado_at   TIMESTAMPTZ,
    CHECK (accion = 'ACD' OR accion = 'ERM' OR length(btrim(coalesce(motivo, ''))) >= 10)
);
-- Una sola acción viva por factura.
CREATE UNIQUE INDEX IF NOT EXISTS uq_sii_cola_pendiente ON sii_accion_cola (dte_id) WHERE estado = 'pendiente';
CREATE INDEX IF NOT EXISTS idx_sii_cola_estado ON sii_accion_cola (estado, solicitado_at);

COMMENT ON TABLE sii_accion_cola IS
    'Acciones legales (aceptar/reclamar) decididas por una persona, por enviar al SII por el agente local. MIG766.';

CREATE TABLE IF NOT EXISTS sii_agente_estado (
    id              SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    modo            TEXT NOT NULL DEFAULT 'simulacion' CHECK (modo IN ('simulacion','real')),
    ambiente        TEXT,                    -- certificacion / produccion
    equipo          TEXT,
    version         TEXT,
    ultimo_latido   TIMESTAMPTZ,
    ultima_descarga TIMESTAMPTZ,
    ultimo_error    TEXT,
    stats           JSONB NOT NULL DEFAULT '{}'::jsonb
);

ALTER TABLE sii_dte_recibido  ENABLE ROW LEVEL SECURITY;
ALTER TABLE sii_accion_cola   ENABLE ROW LEVEL SECURITY;
ALTER TABLE sii_agente_estado ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sii_dte_recibido, sii_accion_cola, sii_agente_estado FROM PUBLIC, anon, authenticated;


-- ############################################################################
-- 2. PLAZO LEGAL (8 días corridos desde la recepción en el SII)
-- ############################################################################
-- Días CORRIDOS: cuentan sábados, domingos y feriados. Se suma en hora de
-- Chile para que un cambio de horario no corra el vencimiento una hora.
CREATE OR REPLACE FUNCTION fn_sii_plazo_vence(p_recepcion TIMESTAMPTZ)
RETURNS TIMESTAMPTZ LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE WHEN p_recepcion IS NULL THEN NULL
                ELSE ((p_recepcion AT TIME ZONE 'America/Santiago') + INTERVAL '8 days') AT TIME ZONE 'America/Santiago' END;
$$;

CREATE OR REPLACE FUNCTION fn_sii_dte_antes_de_guardar()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
    NEW.plazo_vence := fn_sii_plazo_vence(NEW.fecha_recepcion_sii);
    NEW.actualizado_at := NOW();
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_sii_dte_antes_de_guardar ON sii_dte_recibido;
CREATE TRIGGER trg_sii_dte_antes_de_guardar BEFORE INSERT OR UPDATE ON sii_dte_recibido
    FOR EACH ROW EXECUTE FUNCTION fn_sii_dte_antes_de_guardar();

-- Sólo facturas (33, 34, 43) admiten acuse/reclamo en el Registro de Reclamo.
CREATE OR REPLACE FUNCTION fn_sii_tipo_con_plazo(p_tipo SMALLINT)
RETURNS BOOLEAN LANGUAGE sql IMMUTABLE AS $$ SELECT p_tipo IN (33, 34, 43); $$;


-- ############################################################################
-- 3. CRUCE 3 VÍAS: factura ↔ OC ↔ recepción
-- ############################################################################
-- Tolerancia de monto: ±1 % (contra el neto de la OC). La recepción vale si
--   (a) hay un ingreso a bodega en SICOM con el folio de la factura o de la
--       guía referenciada, o
--   (b) lo recibido de la OC en Softland (owordendet.Recibido × precio)
--       cubre lo facturado a esa OC (±1 %).
-- El mismo criterio está en frontend/src/lib/finanzas-proveedores.ts
-- (evaluarCruce) con pruebas; si cambia uno, cambia el otro.
CREATE OR REPLACE FUNCTION fn_sii_calcular_cruce(p_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    d          sii_dte_recibido%ROWTYPE;
    v_rut_num  TEXT;
    v_base     NUMERIC;
    v_ref_oc   BIGINT;
    v_guias    TEXT[];
    v_oc       softland_oc%ROWTYPE;
    v_via      TEXT := NULL;
    v_otro_prov BOOLEAN := false;
    v_otras    NUMERIC := 0;
    v_rec_val  NUMERIC := NULL;
    v_rec_sicom JSONB := NULL;
    v_abiertas INTEGER := 0;
    v_fact_tot NUMERIC;
    v_estado   TEXT;
    v_razon    TEXT;
    v_pct      NUMERIC;
    v_tiene_rec BOOLEAN;
BEGIN
    SELECT * INTO d FROM sii_dte_recibido WHERE id = p_id;
    IF NOT FOUND THEN RETURN; END IF;

    v_rut_num := split_part(d.rut_emisor, '-', 1);
    v_base    := coalesce(d.neto, 0) + coalesce(d.exento, 0);

    SELECT max(nullif(regexp_replace(r->>'folio', '[^0-9]', '', 'g'), '')::BIGINT)
      INTO v_ref_oc
      FROM jsonb_array_elements(d.referencias) r
     WHERE r->>'tipo' = '801' AND length(regexp_replace(r->>'folio', '[^0-9]', '', 'g')) BETWEEN 1 AND 9;
    SELECT array_agg(DISTINCT upper(btrim(r->>'folio')))
      INTO v_guias
      FROM jsonb_array_elements(d.referencias) r
     WHERE r->>'tipo' = '52' AND nullif(btrim(r->>'folio'), '') IS NOT NULL;

    -- (1) OC por la referencia 801 de la factura.
    IF v_ref_oc IS NOT NULL THEN
        SELECT * INTO v_oc FROM softland_oc
         WHERE num_oc = v_ref_oc AND estado <> 'UN'
         ORDER BY (cod_aux = v_rut_num) DESC, fecha_oc DESC LIMIT 1;
        IF FOUND THEN
            v_via := 'referencia';
            v_otro_prov := v_oc.cod_aux IS DISTINCT FROM v_rut_num;
        END IF;
    END IF;

    -- (2) Sin referencia (o no existe): OC aprobada del mismo proveedor por monto
    --     (±1 %), emitida hasta 180 días antes, que no esté tomada por otra factura.
    IF v_via IS NULL AND v_base > 0 THEN
        SELECT o.* INTO v_oc FROM softland_oc o
         WHERE o.cod_aux = v_rut_num AND o.estado = 'AP'
           AND o.fecha_oc BETWEEN coalesce(d.fecha_emision, CURRENT_DATE) - 180 AND coalesce(d.fecha_emision, CURRENT_DATE) + 5
           AND o.neto > 0 AND abs(o.neto - v_base) <= o.neto * 0.01
           AND NOT EXISTS (SELECT 1 FROM sii_dte_recibido x
                            WHERE x.id <> d.id AND x.cruce->>'via' = 'monto'
                              AND (x.cruce->>'num_inter_oc')::INTEGER = o.num_inter_oc)
         ORDER BY abs(o.neto - v_base), o.fecha_oc DESC LIMIT 1;
        IF FOUND THEN v_via := 'monto'; END IF;
    END IF;

    IF v_via IS NULL THEN
        SELECT count(*) INTO v_abiertas FROM softland_oc o
         WHERE o.cod_aux = v_rut_num AND o.estado = 'AP'
           AND o.fecha_oc >= coalesce(d.fecha_emision, CURRENT_DATE) - 180;
    ELSE
        -- Lo ya facturado a la misma OC por otras facturas (no reclamadas).
        SELECT coalesce(sum(x.neto + x.exento), 0) INTO v_otras
          FROM sii_dte_recibido x
         WHERE x.id <> d.id AND (x.cruce->>'num_inter_oc')::INTEGER = v_oc.num_inter_oc
           AND x.tipo_dte IN (33, 34, 43)
           AND x.estado <> 'reclamar' AND coalesce(x.estado_sii, '') NOT IN ('RCD','RFT');
        SELECT sum(l.recibido * l.precio_unit) INTO v_rec_val
          FROM softland_oc_linea l WHERE l.num_inter_oc = v_oc.num_inter_oc;
    END IF;

    -- Recepción en SICOM (ingreso a bodega) con el folio de la factura o de la guía.
    SELECT jsonb_build_object('folio', r.folio_recepcion,
                              'fecha', (r.fecha_recepcion AT TIME ZONE 'America/Santiago')::DATE,
                              'documento', r.documento_proveedor_tipo::TEXT || ' ' || r.documento_proveedor_numero)
      INTO v_rec_sicom
      FROM recepciones_bodega r
      JOIN proveedores p ON p.id = r.proveedor_id
     WHERE r.estado IS DISTINCT FROM 'anulada'
       AND fn_normalizar_rut(p.rut) = fn_normalizar_rut(d.rut_emisor)
       AND (   (r.documento_proveedor_tipo::TEXT = 'factura' AND upper(btrim(r.documento_proveedor_numero)) = d.folio::TEXT)
            OR (r.documento_proveedor_tipo::TEXT = 'guia' AND upper(btrim(r.documento_proveedor_numero)) = ANY (coalesce(v_guias, '{}'))))
     ORDER BY r.fecha_recepcion DESC LIMIT 1;

    -- ── Decisión (espejo de evaluarCruce en el frontend) ────────────────────
    v_fact_tot := v_base + v_otras;
    IF v_via IS NULL THEN
        v_estado := 'sin_oc';
        v_razon := CASE
            WHEN v_ref_oc IS NOT NULL THEN format('Cita la OC %s, pero esa OC no está en Softland', v_ref_oc)
            WHEN v_abiertas > 0 THEN format('Sin OC: el proveedor tiene %s OC aprobadas y ninguna calza con este monto', v_abiertas)
            ELSE 'Sin OC' END;
    ELSIF v_otro_prov THEN
        v_estado := 'diferencia';
        v_razon := format('La OC %s es de otro proveedor', v_oc.num_oc);
    ELSIF v_oc.estado <> 'AP' THEN
        v_estado := 'diferencia';
        v_razon := format('La OC %s no está aprobada en Softland', v_oc.num_oc);
    ELSIF v_oc.neto > 0 AND v_base > v_oc.neto * 1.01 THEN
        v_pct := round((v_base - v_oc.neto) / v_oc.neto * 100);
        v_estado := 'diferencia';
        v_razon := format('Monto %s %% mayor que la OC %s', v_pct, v_oc.num_oc);
    ELSIF v_oc.neto > 0 AND v_fact_tot > v_oc.neto * 1.01 THEN
        v_pct := round((v_fact_tot - v_oc.neto) / v_oc.neto * 100);
        v_estado := 'diferencia';
        v_razon := format('Con otras facturas, la OC %s queda facturada %s %% de más', v_oc.num_oc, v_pct);
    ELSE
        v_tiene_rec := v_rec_sicom IS NOT NULL
                    OR (coalesce(v_rec_val, 0) > 0 AND v_rec_val >= v_fact_tot * 0.99);
        IF NOT v_tiene_rec THEN
            v_estado := 'diferencia';
            v_razon := CASE
                WHEN coalesce(v_rec_val, 0) > 0 AND v_fact_tot > 0
                    THEN format('OC %s recibida solo en %s %% de lo facturado', v_oc.num_oc, round(v_rec_val / v_fact_tot * 100))
                ELSE format('Calza con OC %s, pero no hay recepción registrada', v_oc.num_oc) END;
        ELSE
            v_estado := 'calza';
            v_razon := format('Calza con OC %s', v_oc.num_oc)
                || CASE WHEN v_oc.neto > 0 AND v_base < v_oc.neto * 0.99
                        THEN format(' (factura parcial: %s %% de la OC)', round(v_base / v_oc.neto * 100)) ELSE '' END
                || CASE WHEN v_rec_sicom IS NOT NULL
                        THEN ' y recepción del ' || to_char((v_rec_sicom->>'fecha')::DATE, 'DD-MM')
                        ELSE ' y recepción en Softland' END;
        END IF;
    END IF;

    UPDATE sii_dte_recibido SET
        cruce = jsonb_build_object(
            'via', v_via,
            'ref_oc', v_ref_oc,
            'num_inter_oc', v_oc.num_inter_oc,
            'num_oc', v_oc.num_oc,
            'oc_estado', v_oc.estado,
            'oc_fecha', v_oc.fecha_oc,
            'oc_neto', v_oc.neto,
            'oc_otro_proveedor', v_otro_prov,
            'facturado_otras', v_otras,
            'recibido_valor', v_rec_val,
            'recepcion_sicom', v_rec_sicom,
            'oc_abiertas_proveedor', v_abiertas,
            'base', v_base),
        cruce_estado = v_estado,
        cruce_razon  = v_razon,
        cruce_at     = NOW(),
        -- El estado interno sigue al cruce solo mientras nadie ha decidido.
        estado = CASE WHEN estado IN ('por_revisar','calza','diferencia')
                      THEN CASE WHEN v_estado = 'calza' THEN 'calza' ELSE 'diferencia' END
                      ELSE estado END
     WHERE id = p_id;
END $$;
REVOKE ALL ON FUNCTION fn_sii_calcular_cruce(UUID) FROM PUBLIC, anon, authenticated;

-- Facturas con plazo abierto sin decisión que ya vencieron → tácita.
CREATE OR REPLACE FUNCTION fn_sii_marcar_tacitas()
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n INTEGER;
BEGIN
    UPDATE sii_dte_recibido SET estado = 'tacita'
     WHERE estado IN ('por_revisar','calza','diferencia')
       AND fn_sii_tipo_con_plazo(tipo_dte)
       AND plazo_vence IS NOT NULL AND plazo_vence < NOW()
       AND coalesce(estado_sii, '') NOT IN ('ACD','ERM','RCD','RFP','RFT');
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
END $$;
REVOKE ALL ON FUNCTION fn_sii_marcar_tacitas() FROM PUBLIC, anon, authenticated;


-- ############################################################################
-- 4. RPC DEL AGENTE LOCAL (secreto 'sii_sync'; sin el secreto no abren nada)
-- ############################################################################
-- Se otorgan a anon igual que las de softland-sync (MIG594/628): el agente no
-- tiene sesión de usuario; lo autentica el secreto, cuyo hash está en
-- sistema_secretos. Un secreto inválido → 42501.

CREATE OR REPLACE FUNCTION fn_sii_exigir_secreto(p_secreto TEXT)
RETURNS VOID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NOT fn_sistema_secreto_valido('sii_sync', p_secreto) THEN
        RAISE EXCEPTION 'Secreto inválido.' USING ERRCODE = '42501';
    END IF;
END $$;
REVOKE ALL ON FUNCTION fn_sii_exigir_secreto(TEXT) FROM PUBLIC, anon, authenticated;

-- Normaliza un evento de acuse/reclamo al último vigente.
CREATE OR REPLACE FUNCTION fn_sii_ultimo_evento(p_eventos JSONB)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
    SELECT e->>'codigo' FROM jsonb_array_elements(coalesce(p_eventos, '[]'::jsonb)) WITH ORDINALITY AS t(e, n)
     WHERE e->>'codigo' IN ('ACD','ERM','RCD','RFP','RFT')
     ORDER BY CASE WHEN e->>'codigo' IN ('RCD','RFP','RFT') THEN 1 ELSE 0 END DESC, n DESC
     LIMIT 1;
$$;

-- p_dtes = [{rut_emisor, razon_social, tipo_dte, folio, fecha_emision,
--            fecha_recepcion_sii, neto, exento, iva, total, referencias:[...],
--            eventos:[{codigo, glosa, fecha, rut}], seccion_rcv, fuente}]
-- Campos ausentes o nulos NO borran lo que ya había (el XML trae referencias
-- pero no la fecha de recepción; el RCV al revés).
CREATE OR REPLACE FUNCTION rpc_sii_cargar_dte(p_secreto TEXT, p_dtes JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_ids UUID[];
    v_nuevos INTEGER;
    v_id UUID;
    v_tacitas INTEGER;
BEGIN
    PERFORM fn_sii_exigir_secreto(p_secreto);
    IF jsonb_typeof(p_dtes) IS DISTINCT FROM 'array' OR jsonb_array_length(p_dtes) > 2000 THEN
        RAISE EXCEPTION 'Lote inválido (arreglo de hasta 2000 documentos).';
    END IF;

    DROP TABLE IF EXISTS _sii_in;
    CREATE TEMP TABLE _sii_in ON COMMIT DROP AS
    SELECT DISTINCT ON (rut, tipo, folio) * FROM (
        SELECT (CASE WHEN fn_normalizar_rut(x->>'rut_emisor') ~ '^[0-9]{2,9}[0-9K]$'
                     THEN ltrim(left(fn_normalizar_rut(x->>'rut_emisor'), -1), '0') || '-' || right(fn_normalizar_rut(x->>'rut_emisor'), 1) END) AS rut,
               nullif(btrim(x->>'razon_social'), '')                AS razon,
               (x->>'tipo_dte')::SMALLINT                           AS tipo,
               (x->>'folio')::BIGINT                                AS folio,
               (x->>'fecha_emision')::DATE                          AS emision,
               (x->>'fecha_recepcion_sii')::TIMESTAMPTZ             AS recepcion,
               (x->>'neto')::NUMERIC AS neto, (x->>'exento')::NUMERIC AS exento,
               (x->>'iva')::NUMERIC AS iva,   (x->>'total')::NUMERIC AS total,
               CASE WHEN jsonb_typeof(x->'referencias') = 'array' AND jsonb_array_length(x->'referencias') > 0 THEN x->'referencias' END AS refs,
               CASE WHEN jsonb_typeof(x->'eventos') = 'array' THEN x->'eventos' END AS eventos,
               nullif(lower(btrim(x->>'seccion_rcv')), '')          AS seccion,
               nullif(btrim(x->>'fuente'), '')                      AS fuente
          FROM jsonb_array_elements(p_dtes) x
    ) s
     WHERE rut IS NOT NULL AND tipo IS NOT NULL AND folio > 0
     ORDER BY rut, tipo, folio;

    SELECT count(*) INTO v_nuevos FROM _sii_in i
     WHERE NOT EXISTS (SELECT 1 FROM sii_dte_recibido d WHERE d.rut_emisor = i.rut AND d.tipo_dte = i.tipo AND d.folio = i.folio);

    WITH up AS (
        INSERT INTO sii_dte_recibido AS d (rut_emisor, razon_social, tipo_dte, folio, fecha_emision, fecha_recepcion_sii,
                                           neto, exento, iva, total, referencias, eventos, estado_sii, seccion_rcv, fuente)
        SELECT rut, razon, tipo, folio, emision, recepcion,
               coalesce(neto, 0), coalesce(exento, 0), coalesce(iva, 0), coalesce(total, 0),
               coalesce(refs, '[]'::jsonb), coalesce(eventos, '[]'::jsonb), fn_sii_ultimo_evento(eventos), seccion,
               CASE WHEN fuente IS NULL THEN '{}'::TEXT[] ELSE ARRAY[fuente] END
          FROM _sii_in
        ON CONFLICT (rut_emisor, tipo_dte, folio) DO UPDATE SET
            razon_social        = coalesce(EXCLUDED.razon_social, d.razon_social),
            fecha_emision       = coalesce(EXCLUDED.fecha_emision, d.fecha_emision),
            fecha_recepcion_sii = coalesce(EXCLUDED.fecha_recepcion_sii, d.fecha_recepcion_sii),
            neto   = CASE WHEN EXCLUDED.total > 0 THEN EXCLUDED.neto   ELSE d.neto   END,
            exento = CASE WHEN EXCLUDED.total > 0 THEN EXCLUDED.exento ELSE d.exento END,
            iva    = CASE WHEN EXCLUDED.total > 0 THEN EXCLUDED.iva    ELSE d.iva    END,
            total  = CASE WHEN EXCLUDED.total > 0 THEN EXCLUDED.total  ELSE d.total  END,
            referencias = CASE WHEN jsonb_array_length(EXCLUDED.referencias) > 0 THEN EXCLUDED.referencias ELSE d.referencias END,
            eventos     = CASE WHEN jsonb_array_length(EXCLUDED.eventos) > 0 THEN EXCLUDED.eventos ELSE d.eventos END,
            estado_sii  = coalesce(EXCLUDED.estado_sii, d.estado_sii),
            seccion_rcv = coalesce(EXCLUDED.seccion_rcv, d.seccion_rcv),
            fuente      = coalesce((SELECT array_agg(DISTINCT f) FROM unnest(d.fuente || EXCLUDED.fuente) f), '{}')
        RETURNING d.id
    )
    SELECT array_agg(id) INTO v_ids FROM up;

    -- Si en el SII ya figura un acuse o reclamo (hecho en el sitio del SII o
    -- por el agente), la factura deja de estar «por decidir».
    UPDATE sii_dte_recibido SET estado = 'enviado', accion = coalesce(accion, estado_sii)
     WHERE id = ANY (coalesce(v_ids, '{}')) AND estado IN ('por_revisar','calza','diferencia','tacita')
       AND estado_sii IN ('ACD','ERM','RCD','RFP','RFT');

    -- Recalcula el cruce de lo recibido y de lo que sigue abierto (las OC y la
    -- recepción cambian a diario con softland-sync).
    FOR v_id IN
        SELECT id FROM sii_dte_recibido
         WHERE id = ANY (coalesce(v_ids, '{}'))
            OR (estado IN ('por_revisar','calza','diferencia') AND creado_at > NOW() - INTERVAL '60 days')
    LOOP
        PERFORM fn_sii_calcular_cruce(v_id);
    END LOOP;
    v_tacitas := fn_sii_marcar_tacitas();

    RETURN jsonb_build_object('recibidos', jsonb_array_length(p_dtes),
                              'validos', (SELECT count(*) FROM _sii_in),
                              'nuevos', v_nuevos,
                              'tacitas', v_tacitas);
END $$;
REVOKE ALL ON FUNCTION rpc_sii_cargar_dte(TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rpc_sii_cargar_dte(TEXT, JSONB) TO anon, authenticated;

-- Documentos a los que el agente debe pedir fecha de recepción y eventos al
-- Registro de Reclamo: facturas sin fecha de recepción, o con el plazo abierto
-- (o recién vencido) para saber si alguien aceptó/reclamó en el sitio del SII.
CREATE OR REPLACE FUNCTION rpc_sii_por_consultar(p_secreto TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
    PERFORM fn_sii_exigir_secreto(p_secreto);
    RETURN coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', id, 'rut_emisor', rut_emisor, 'tipo_dte', tipo_dte, 'folio', folio,
                                            'sin_recepcion', fecha_recepcion_sii IS NULL)
                         ORDER BY fecha_recepcion_sii NULLS FIRST)
          FROM (SELECT * FROM sii_dte_recibido
                 WHERE fn_sii_tipo_con_plazo(tipo_dte)
                   AND (fecha_recepcion_sii IS NULL OR plazo_vence > NOW() - INTERVAL '2 days')
                   AND creado_at > NOW() - INTERVAL '120 days'
                 LIMIT 500) s), '[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION rpc_sii_por_consultar(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rpc_sii_por_consultar(TEXT) TO anon, authenticated;

-- Acciones decididas por una persona y aún no enviadas.
CREATE OR REPLACE FUNCTION rpc_sii_cola_pendiente(p_secreto TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
    PERFORM fn_sii_exigir_secreto(p_secreto);
    RETURN coalesce((
        SELECT jsonb_agg(jsonb_build_object(
                   'id', c.id, 'accion', c.accion, 'rut_emisor', d.rut_emisor, 'tipo_dte', d.tipo_dte,
                   'folio', d.folio, 'plazo_vence', d.plazo_vence, 'intentos', c.intentos)
                 ORDER BY d.plazo_vence NULLS LAST, c.solicitado_at)
          FROM sii_accion_cola c JOIN sii_dte_recibido d ON d.id = c.dte_id
         WHERE c.estado = 'pendiente'), '[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION rpc_sii_cola_pendiente(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rpc_sii_cola_pendiente(TEXT) TO anon, authenticated;

-- Resultado de ingresarAceptacionReclamoDoc. Códigos (Webservice Registro
-- Reclamo DTE v1.2): 0 OK; 7 evento ya registrado (queda como hecho);
-- -1 error interno del SII (se reintenta, hasta 5 veces); 8 plazo vencido
-- (la factura queda tácita); el resto es rechazo con su glosa.
CREATE OR REPLACE FUNCTION rpc_sii_cola_resultado(p_secreto TEXT, p_id UUID, p_cod_resp INTEGER, p_glosa TEXT,
                                                  p_respuesta JSONB DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c sii_accion_cola%ROWTYPE; v_estado TEXT;
BEGIN
    PERFORM fn_sii_exigir_secreto(p_secreto);
    SELECT * INTO c FROM sii_accion_cola WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Acción no encontrada.'; END IF;
    IF c.estado <> 'pendiente' THEN
        RETURN jsonb_build_object('estado', c.estado, 'ignorado', true);
    END IF;

    v_estado := CASE WHEN p_cod_resp IN (0, 7) THEN 'enviado'
                     WHEN p_cod_resp = -1 AND c.intentos < 4 THEN 'pendiente'
                     ELSE 'error' END;
    UPDATE sii_accion_cola SET
        estado = v_estado, intentos = intentos + 1, cod_resp = p_cod_resp,
        glosa_resp = left(p_glosa, 500), respuesta = p_respuesta,
        enviado_at = CASE WHEN v_estado = 'enviado' THEN NOW() ELSE enviado_at END
     WHERE id = p_id;

    IF v_estado = 'enviado' THEN
        UPDATE sii_dte_recibido SET estado = 'enviado', estado_sii = c.accion WHERE id = c.dte_id;
    ELSIF v_estado = 'error' THEN
        -- Vuelve a la bandeja para que una persona vea el rechazo (o queda
        -- tácita si el SII dice que el plazo pasó).
        UPDATE sii_dte_recibido SET estado = CASE WHEN p_cod_resp = 8 THEN 'tacita'
                                                  WHEN cruce_estado = 'calza' THEN 'calza' ELSE 'diferencia' END
         WHERE id = c.dte_id;
    END IF;
    RETURN jsonb_build_object('estado', v_estado);
END $$;
REVOKE ALL ON FUNCTION rpc_sii_cola_resultado(TEXT, UUID, INTEGER, TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rpc_sii_cola_resultado(TEXT, UUID, INTEGER, TEXT, JSONB) TO anon, authenticated;

-- Latido del agente: modo (simulación/real), equipo, versión, estadísticas.
CREATE OR REPLACE FUNCTION rpc_sii_agente_latido(p_secreto TEXT, p_estado JSONB)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    PERFORM fn_sii_exigir_secreto(p_secreto);
    INSERT INTO sii_agente_estado (id, modo, ambiente, equipo, version, ultimo_latido, ultima_descarga, ultimo_error, stats)
    VALUES (1,
            CASE WHEN p_estado->>'modo' = 'real' THEN 'real' ELSE 'simulacion' END,
            left(p_estado->>'ambiente', 20), left(p_estado->>'equipo', 60), left(p_estado->>'version', 20),
            NOW(), (p_estado->>'ultima_descarga')::TIMESTAMPTZ, left(p_estado->>'ultimo_error', 500),
            coalesce(p_estado->'stats', '{}'::jsonb))
    ON CONFLICT (id) DO UPDATE SET
        modo = EXCLUDED.modo, ambiente = EXCLUDED.ambiente, equipo = EXCLUDED.equipo, version = EXCLUDED.version,
        ultimo_latido = NOW(),
        ultima_descarga = coalesce(EXCLUDED.ultima_descarga, sii_agente_estado.ultima_descarga),
        ultimo_error = EXCLUDED.ultimo_error, stats = EXCLUDED.stats;
END $$;
REVOKE ALL ON FUNCTION rpc_sii_agente_latido(TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rpc_sii_agente_latido(TEXT, JSONB) TO anon, authenticated;


-- ############################################################################
-- 5. RPC DE LA PANTALLA (sesión + permiso; nada para anon)
-- ############################################################################

CREATE OR REPLACE FUNCTION fn_sii_puede_decidir()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT fn_tiene_permiso_modulo('finanzas', 'approve', ARRAY['administrador','gerencia']);
$$;
REVOKE ALL ON FUNCTION fn_sii_puede_decidir() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION fn_sii_puede_decidir() TO authenticated;

-- Bandeja + KPI + estado del agente, en una llamada.
CREATE OR REPLACE FUNCTION rpc_sii_bandeja(p_dias INTEGER DEFAULT 90)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_desde TIMESTAMPTZ := NOW() - make_interval(days => greatest(7, least(coalesce(p_dias, 90), 400)));
BEGIN
    IF NOT fn_finanzas_puede_ver() THEN
        RAISE EXCEPTION 'Sin permiso para ver finanzas.' USING ERRCODE = '42501';
    END IF;
    RETURN (
    WITH d AS (
        SELECT x.*,
               -- Estado efectivo: lo abierto con el plazo vencido ya es tácita aunque
               -- el agente aún no haya pasado a marcarlo.
               CASE WHEN x.estado IN ('por_revisar','calza','diferencia') AND fn_sii_tipo_con_plazo(x.tipo_dte)
                         AND x.plazo_vence < NOW() THEN 'tacita' ELSE x.estado END AS estado_ef,
               (SELECT jsonb_build_object('id', c.id, 'accion', c.accion, 'estado', c.estado, 'motivo', c.motivo,
                                          'solicitado_at', c.solicitado_at, 'solicitado_por', coalesce(u.nombre_completo, u.email),
                                          'cod_resp', c.cod_resp, 'glosa_resp', c.glosa_resp, 'enviado_at', c.enviado_at)
                  FROM sii_accion_cola c LEFT JOIN usuarios_perfil u ON u.id = c.solicitado_por
                 WHERE c.dte_id = x.id AND c.estado <> 'cancelado'
                 ORDER BY c.solicitado_at DESC LIMIT 1) AS ultima_accion
          FROM sii_dte_recibido x
         WHERE coalesce(x.fecha_recepcion_sii, x.creado_at) >= v_desde
            OR x.estado IN ('por_revisar','calza','diferencia','aceptar','reclamar')
    ),
    cerradas AS (   -- facturas cuyo plazo ya terminó (base del % en plazo)
        SELECT d.*, (d.ultima_accion->>'estado' = 'enviado'
                     AND (d.ultima_accion->>'enviado_at')::TIMESTAMPTZ <= d.plazo_vence) AS en_plazo
          FROM d WHERE fn_sii_tipo_con_plazo(d.tipo_dte) AND d.plazo_vence < NOW()
    )
    SELECT jsonb_build_object(
        'ahora', NOW(),
        'puede_decidir', fn_sii_puede_decidir(),
        'agente', (SELECT to_jsonb(a) - 'id' FROM sii_agente_estado a WHERE a.id = 1),
        'kpi', jsonb_build_object(
            'cerradas', (SELECT count(*) FROM cerradas),
            'aceptadas_en_plazo', (SELECT count(*) FROM cerradas WHERE en_plazo AND ultima_accion->>'accion' IN ('ACD','ERM')),
            'reclamadas_en_plazo', (SELECT count(*) FROM cerradas WHERE en_plazo AND ultima_accion->>'accion' IN ('RCD','RFP','RFT')),
            'tacitas', (SELECT count(*) FROM d WHERE estado_ef = 'tacita'),
            'monto_en_riesgo', (SELECT coalesce(sum(total), 0) FROM d
                                 WHERE estado_ef IN ('por_revisar','calza','diferencia') AND fn_sii_tipo_con_plazo(tipo_dte)),
            'monto_en_riesgo_diferencia', (SELECT coalesce(sum(total), 0) FROM d
                                 WHERE estado_ef IN ('por_revisar','diferencia') AND fn_sii_tipo_con_plazo(tipo_dte)),
            'abiertas', (SELECT count(*) FROM d WHERE estado_ef IN ('por_revisar','calza','diferencia') AND fn_sii_tipo_con_plazo(tipo_dte)),
            'sin_oc', (SELECT count(*) FROM d WHERE cruce_estado = 'sin_oc' AND fn_sii_tipo_con_plazo(tipo_dte)),
            'por_enviar', (SELECT count(*) FROM sii_accion_cola WHERE estado = 'pendiente')),
        'dtes', coalesce((SELECT jsonb_agg(jsonb_build_object(
                    'id', id, 'rut_emisor', rut_emisor, 'razon_social', razon_social, 'tipo_dte', tipo_dte, 'folio', folio,
                    'fecha_emision', fecha_emision, 'fecha_recepcion_sii', fecha_recepcion_sii, 'plazo_vence', plazo_vence,
                    'neto', neto, 'exento', exento, 'iva', iva, 'total', total, 'referencias', referencias,
                    'estado', estado_ef, 'estado_sii', estado_sii, 'accion', accion, 'accion_motivo', accion_motivo,
                    'decidido_at', decidido_at, 'cruce', cruce, 'cruce_estado', cruce_estado, 'cruce_razon', cruce_razon,
                    'ultima_accion', ultima_accion)
                  ORDER BY (estado_ef IN ('por_revisar','calza','diferencia')) DESC, plazo_vence NULLS LAST, fecha_emision DESC)
                FROM d), '[]'::jsonb)
    ));
END $$;
REVOKE ALL ON FUNCTION rpc_sii_bandeja(INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_sii_bandeja(INTEGER) TO authenticated;

-- Una persona decide: aceptar (ACD) o reclamar (RCD contenido, RFP falta
-- parcial, RFT falta total). Queda en la cola; el agente lo envía.
CREATE OR REPLACE FUNCTION rpc_sii_decidir(p_dte_id UUID, p_accion TEXT, p_motivo TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d sii_dte_recibido%ROWTYPE; v_accion TEXT := upper(btrim(coalesce(p_accion, ''))); v_id UUID;
BEGIN
    IF auth.uid() IS NULL OR NOT fn_sii_puede_decidir() THEN
        RAISE EXCEPTION 'Sin permiso para aceptar o reclamar facturas (finanzas: aprobar).' USING ERRCODE = '42501';
    END IF;
    IF v_accion NOT IN ('ACD','RCD','RFP','RFT') THEN
        RAISE EXCEPTION 'Acción inválida: use ACD, RCD, RFP o RFT.';
    END IF;
    IF v_accion <> 'ACD' AND length(btrim(coalesce(p_motivo, ''))) < 10 THEN
        RAISE EXCEPTION 'Escriba el motivo del reclamo (al menos 10 letras).';
    END IF;

    SELECT * INTO d FROM sii_dte_recibido WHERE id = p_dte_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Factura no encontrada.'; END IF;
    IF NOT fn_sii_tipo_con_plazo(d.tipo_dte) THEN
        RAISE EXCEPTION 'Este documento (tipo %) no se acepta ni reclama en el SII.', d.tipo_dte;
    END IF;
    IF d.plazo_vence IS NULL THEN
        RAISE EXCEPTION 'Aún no se conoce la fecha de recepción en el SII; el agente la trae en la próxima pasada.';
    END IF;
    IF d.plazo_vence <= NOW() THEN
        RAISE EXCEPTION 'Pasaron los 8 días: el SII ya no registra aceptación ni reclamo (quedó aceptada tácitamente).';
    END IF;
    IF d.estado NOT IN ('por_revisar','calza','diferencia') THEN
        RAISE EXCEPTION 'Esta factura ya tiene una decisión (%).', d.estado;
    END IF;

    INSERT INTO sii_accion_cola (dte_id, accion, motivo, solicitado_por)
    VALUES (d.id, v_accion, nullif(btrim(p_motivo), ''), auth.uid())
    RETURNING id INTO v_id;

    UPDATE sii_dte_recibido SET
        estado = CASE WHEN v_accion = 'ACD' THEN 'aceptar' ELSE 'reclamar' END,
        accion = v_accion, accion_motivo = nullif(btrim(p_motivo), ''),
        decidido_por = auth.uid(), decidido_at = NOW()
     WHERE id = d.id;

    RETURN jsonb_build_object('cola_id', v_id, 'accion', v_accion, 'plazo_vence', d.plazo_vence);
END $$;
REVOKE ALL ON FUNCTION rpc_sii_decidir(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_sii_decidir(UUID, TEXT, TEXT) TO authenticated;

-- Deshacer una decisión que el agente todavía no envió.
CREATE OR REPLACE FUNCTION rpc_sii_cancelar(p_cola_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c sii_accion_cola%ROWTYPE;
BEGIN
    IF auth.uid() IS NULL OR NOT fn_sii_puede_decidir() THEN
        RAISE EXCEPTION 'Sin permiso para aceptar o reclamar facturas (finanzas: aprobar).' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO c FROM sii_accion_cola WHERE id = p_cola_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Acción no encontrada.'; END IF;
    IF c.estado <> 'pendiente' THEN
        RAISE EXCEPTION 'Ya no se puede deshacer: la acción está %.', c.estado;
    END IF;
    UPDATE sii_accion_cola SET estado = 'cancelado', cancelado_por = auth.uid(), cancelado_at = NOW() WHERE id = c.id;
    UPDATE sii_dte_recibido SET estado = CASE WHEN cruce_estado = 'calza' THEN 'calza' ELSE 'diferencia' END,
                                accion = NULL, accion_motivo = NULL, decidido_por = NULL, decidido_at = NULL
     WHERE id = c.dte_id;
    RETURN jsonb_build_object('cancelado', true);
END $$;
REVOKE ALL ON FUNCTION rpc_sii_cancelar(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_sii_cancelar(UUID) TO authenticated;

-- Las funciones internas no quedan al alcance de nadie desde la API.
REVOKE ALL ON FUNCTION fn_sii_plazo_vence(TIMESTAMPTZ), fn_sii_tipo_con_plazo(SMALLINT),
                       fn_sii_ultimo_evento(JSONB), fn_sii_dte_antes_de_guardar() FROM PUBLIC, anon, authenticated;

-- Validación final
SELECT (SELECT count(*) FROM pg_proc WHERE proname LIKE 'rpc_sii_%') AS rpc_sii,
       to_regclass('public.sii_dte_recibido') IS NOT NULL AS tabla_dte,
       to_regclass('public.sii_accion_cola') IS NOT NULL AS tabla_cola;
