-- ============================================================================
-- MIG769 · Resultado por equipo / contrato / faena + primer cierre mensual
-- ============================================================================
-- La investigación «Contabilidad SICOM vs mejores del mundo» (05-12-2026)
-- encontró que el hueco más rentable es el estado de resultados por equipo:
-- los ingresos por patente ya están (softland_cxc_linea, MIG730) y los costos
-- por equipo también (v_costos_linea, MIG628-630), pero nada los restaba.
--
-- REGLA DEL DUEÑO: Softland es la contabilidad oficial y SICOM solo LEE.
-- Este resultado SUMA lo operacional (días del estado diario, horas GPS) a lo
-- que ya está en Softland y lo cruza; no es un libro ni reemplaza a Softland.
--
-- 1. Resultado del mes por equipo (fn_resultado_mes_calcular):
--    · Ingreso = líneas de factura Softland del mes con la patente en el texto
--      (fn_patente_en_texto). Si el equipo no tiene factura, el estado de pago
--      aprobado/facturado del mes (MIG764) entra como «estimado», aparte.
--    · Las líneas sin patente (o con una patente que no es de SICOM) van a
--      «ingresos sin equipo»: equipos + sin equipo = total Softland del mes.
--    · Costo directo = OC aprobadas (fuente 'oc', la base del panel de costos)
--      con el CC del equipo: combustible (CLUPET*) y mantención (el resto).
--      Lo que no tiene CC de equipo va a «costos sin equipo» (taller, oficina).
--      El combustible por tarjeta NO se suma aparte: ya llega como OC al CC del
--      equipo (verificado: los 10 vehículos con tarjeta en sep-oct tienen su OC
--      CLUPET); sumarlo sería contarlo dos veces.
--    · Utilización de tiempo = días A/C ÷ días con estado que no sea S/V
--      (siniestrado y vendido salen del denominador, MIG306/585).
--    · Utilización $ y payback necesitan activos.valor_adquisicion; si falta,
--      la pantalla dice «falta valor del equipo» (no se inventa).
-- 2. Cierre del mes (cierre_mes): abierto → en_revision → cerrado. Checklist de
--    5 ítems con estado calculado desde los módulos (conciliación MIG762, SII
--    MIG766-767, estados de pago MIG764, recobros MIG576, costos) y firma de
--    quién/cuándo. Quien prepara o firma NO aprueba. Al cerrar se guarda una
--    foto (snapshot) del resultado: desde ahí la pantalla muestra la foto.
--    Reabrir exige motivo y queda en la bitácora (append-only).
--
-- Base NANO: se calcula al pedirlo (un mes, consultas por índice de fecha);
-- sin cron ni vista materializada nueva. Todo por RPC con permiso; sin anon.
-- ADITIVA: no modifica datos existentes.
-- ============================================================================
BEGIN;

-- ############################################################################
-- 1. PERMISOS
-- ############################################################################

-- Ver el resultado: finanzas (MIG730) o gerencia.
CREATE OR REPLACE FUNCTION fn_resultado_puede_ver()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT fn_finanzas_puede_ver()
        OR fn_tiene_permiso_modulo('gerencia', 'view', ARRAY['administrador','gerencia']);
$$;

-- Operar el cierre (firmar, enviar, aprobar, reabrir, valor del equipo) = finanzas/edit.
CREATE OR REPLACE FUNCTION fn_cierre_puede_operar()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT fn_tiene_permiso_modulo('finanzas', 'edit', ARRAY['administrador','gerencia','subgerente_operaciones']);
$$;

REVOKE ALL ON FUNCTION fn_resultado_puede_ver(), fn_cierre_puede_operar() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION fn_resultado_puede_ver(), fn_cierre_puede_operar() TO authenticated;

CREATE OR REPLACE FUNCTION fn_cierre_exigir(p_operar BOOLEAN)
RETURNS VOID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NOT fn_resultado_puede_ver() THEN
        RAISE EXCEPTION 'Sin permiso para ver el resultado y el cierre.' USING ERRCODE = '42501';
    END IF;
    IF p_operar AND NOT fn_cierre_puede_operar() THEN
        RAISE EXCEPTION 'Sin permiso para operar el cierre (finanzas: editar).' USING ERRCODE = '42501';
    END IF;
END $$;
REVOKE ALL ON FUNCTION fn_cierre_exigir(BOOLEAN) FROM PUBLIC, anon, authenticated;


-- ############################################################################
-- 2. RESULTADO DEL MES (cálculo; lo llaman las RPC de abajo)
-- ############################################################################

-- Patente sin guion ni espacios: «AAAA-11», «AAAA 11» y «AAAA11» son la misma.
CREATE OR REPLACE FUNCTION fn_patente_norm(p TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
    SELECT nullif(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')), '');
$$;

CREATE OR REPLACE FUNCTION fn_resultado_mes_calcular(p_mes DATE)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_ini  DATE := date_trunc('month', p_mes)::DATE;
    v_fin  DATE := (date_trunc('month', p_mes) + INTERVAL '1 month - 1 day')::DATE;
    -- Ventana de 12 meses para utilización $ y payback. Softland CxC parte el
    -- 01-01-2026: la ventana se recorta y se anualiza por los meses que hay.
    v_v12  DATE := greatest((date_trunc('month', p_mes) - INTERVAL '11 months')::DATE,
                            least(DATE '2026-01-01', date_trunc('month', p_mes)::DATE));
    v_meses12 INTEGER;
    r JSONB;
BEGIN
    v_meses12 := greatest(((extract(year FROM v_ini) - extract(year FROM v_v12)) * 12
                           + extract(month FROM v_ini) - extract(month FROM v_v12))::INTEGER + 1, 1);

    WITH
    act AS (   -- una fila por patente normalizada (si se repite, gana el equipo real)
        SELECT DISTINCT ON (fn_patente_norm(a.patente)) fn_patente_norm(a.patente) AS pn, a.id
          FROM activos a
         WHERE fn_patente_norm(a.patente) IS NOT NULL
         ORDER BY fn_patente_norm(a.patente), coalesce(a.es_prueba, false), a.created_at
    ),
    lin AS (   -- facturas y notas de crédito del mes (las NC ya vienen negativas)
        SELECT l.folio, l.tipo, l.cod_aux, l.total, l.patente, act.id AS activo_id
          FROM softland_cxc_linea l
          LEFT JOIN act ON act.pn = fn_patente_norm(l.patente)
         WHERE l.fecha BETWEEN v_ini AND v_fin
    ),
    ing AS (
        SELECT activo_id, sum(total) AS facturado, count(DISTINCT folio) FILTER (WHERE tipo = 'F') AS n_facturas
          FROM lin WHERE activo_id IS NOT NULL GROUP BY activo_id
    ),
    cli_eq AS (   -- cliente principal del equipo en el mes (el que más le facturó)
        SELECT DISTINCT ON (activo_id) activo_id, cod_aux
          FROM (SELECT activo_id, cod_aux, sum(total) AS t FROM lin WHERE activo_id IS NOT NULL GROUP BY 1, 2) x
         ORDER BY activo_id, t DESC
    ),
    est AS (   -- estado de pago aprobado/facturado del mes (MIG764)
        SELECT l.activo_id, sum(l.monto) AS estimado
          FROM estado_pago e JOIN estado_pago_linea l ON l.estado_pago_id = e.id
         WHERE e.periodo = v_ini AND e.estado IN ('aprobado','facturado') AND l.activo_id IS NOT NULL
         GROUP BY l.activo_id
    ),
    cos_l AS (
        SELECT v.total, v.cod_prod, v.codi_cc, c.activo_id, coalesce(c.area, 'sin_clasificar') AS area
          FROM v_costos_linea v
          LEFT JOIN softland_cc c ON c.codigo = v.codi_cc
         WHERE v.fuente = 'oc' AND NOT v.es_mercaderia AND v.fecha BETWEEN v_ini AND v_fin
    ),
    cos AS (
        SELECT activo_id,
               sum(total) FILTER (WHERE cod_prod LIKE 'CLUPET%')                    AS combustible,
               sum(total) FILTER (WHERE cod_prod NOT LIKE 'CLUPET%' OR cod_prod IS NULL) AS mantencion,
               sum(total)                                                            AS total
          FROM cos_l WHERE activo_id IS NOT NULL GROUP BY activo_id
    ),
    hrs AS (
        SELECT activo_id, sum(least(greatest(coalesce(horometro_fin - horometro_ini, 0), 0), 24)) AS horas
          FROM activo_horas_dia WHERE fecha BETWEEN v_ini AND v_fin GROUP BY activo_id
    ),
    dia AS (
        SELECT activo_id,
               count(*) FILTER (WHERE estado_codigo IN ('A','C'))          AS cobrables,
               count(*) FILTER (WHERE estado_codigo NOT IN ('S','V'))      AS disponibles
          FROM estado_diario_flota WHERE fecha BETWEEN v_ini AND v_fin GROUP BY activo_id
    ),
    ctr_eq AS (   -- contrato del mes = el de más días cobrables; si no, el del equipo
        SELECT DISTINCT ON (activo_id) activo_id, contrato_id
          FROM (SELECT activo_id, contrato_id, count(*) AS n FROM estado_diario_flota
                 WHERE fecha BETWEEN v_ini AND v_fin AND estado_codigo IN ('A','C') AND contrato_id IS NOT NULL
                 GROUP BY 1, 2) x
         ORDER BY activo_id, n DESC
    ),
    i12 AS (
        SELECT act.id AS activo_id, sum(l.total) AS ingreso
          FROM softland_cxc_linea l JOIN act ON act.pn = fn_patente_norm(l.patente)
         WHERE l.fecha BETWEEN v_v12 AND v_fin GROUP BY act.id
    ),
    c12 AS (
        SELECT c.activo_id, sum(v.total) AS costo
          FROM v_costos_linea v JOIN softland_cc c ON c.codigo = v.codi_cc
         WHERE v.fuente = 'oc' AND NOT v.es_mercaderia AND v.fecha BETWEEN v_v12 AND v_fin AND c.activo_id IS NOT NULL
         GROUP BY c.activo_id
    ),
    univ AS (
        SELECT activo_id FROM ing UNION SELECT activo_id FROM est UNION SELECT activo_id FROM cos
        UNION SELECT activo_id FROM dia WHERE cobrables > 0
    ),
    eq AS (
        SELECT a.id AS activo_id, a.patente, a.codigo,
               coalesce(a.tipo_equipamiento::TEXT, a.tipo::TEXT) AS tipo_equipo,
               fa.id AS faena_id, fa.nombre AS faena,
               ct.id AS contrato_id, ct.codigo AS contrato, ct.nombre AS contrato_nombre,
               coalesce(sa.nombre, ct.cliente, a.cliente_actual) AS cliente,
               round(coalesce(i.facturado, 0))   AS ingreso_facturado,
               coalesce(i.n_facturas, 0)          AS n_facturas,
               round(coalesce(e.estimado, 0))    AS ingreso_estimado,
               round(coalesce(c.mantencion, 0))  AS costo_mantencion,
               round(coalesce(c.combustible, 0)) AS costo_combustible,
               round(coalesce(c.total, 0))       AS costo_total,
               round(coalesce(h.horas, 0), 1)    AS horas,
               coalesce(d.cobrables, 0)          AS dias_cobrables,
               coalesce(d.disponibles, 0)        AS dias_disponibles,
               nullif(a.valor_adquisicion, 0)    AS valor_equipo,
               round(coalesce(x.ingreso, 0) * 12.0 / v_meses12) AS ingreso_anual,
               round((coalesce(x.ingreso, 0) - coalesce(y.costo, 0)) * 12.0 / v_meses12) AS margen_anual
          FROM univ u
          JOIN activos a ON a.id = u.activo_id
          LEFT JOIN faenas fa ON fa.id = a.faena_id
          LEFT JOIN ctr_eq ce ON ce.activo_id = a.id
          LEFT JOIN contratos ct ON ct.id = coalesce(ce.contrato_id, a.contrato_id)
          LEFT JOIN cli_eq ON cli_eq.activo_id = a.id
          LEFT JOIN softland_auxiliar sa ON sa.cod_aux = cli_eq.cod_aux
          LEFT JOIN ing i ON i.activo_id = a.id
          LEFT JOIN est e ON e.activo_id = a.id
          LEFT JOIN cos c ON c.activo_id = a.id
          LEFT JOIN hrs h ON h.activo_id = a.id
          LEFT JOIN dia d ON d.activo_id = a.id
          LEFT JOIN i12 x ON x.activo_id = a.id
          LEFT JOIN c12 y ON y.activo_id = a.id
         WHERE NOT coalesce(a.es_prueba, false) AND NOT coalesce(a.es_externo, false)
    ),
    eq2 AS (
        SELECT eq.*,
               (ingreso_facturado = 0 AND ingreso_estimado <> 0)                          AS ingreso_es_estimado,
               CASE WHEN ingreso_facturado <> 0 THEN ingreso_facturado ELSE ingreso_estimado END AS ingreso
          FROM eq
    ),
    eq3 AS (
        SELECT eq2.*,
               ingreso - costo_total                                                       AS margen,
               CASE WHEN ingreso > 0 THEN round((ingreso - costo_total) * 100.0 / ingreso, 1) END AS margen_pct,
               CASE WHEN horas >= 1 THEN round(costo_total / horas) END                    AS costo_hora,
               CASE WHEN dias_disponibles > 0 THEN round(dias_cobrables * 100.0 / dias_disponibles, 1) END AS utilizacion_tiempo,
               CASE WHEN valor_equipo > 0 THEN round(ingreso_anual * 100.0 / valor_equipo, 1) END AS utilizacion_dinero,
               CASE WHEN valor_equipo > 0 AND margen_anual > 0 THEN round(valor_equipo / margen_anual, 1) END AS payback_anios
          FROM eq2
    ),
    tot AS (
        SELECT round(coalesce(sum(total), 0))                                   AS total,
               round(coalesce(sum(total) FILTER (WHERE activo_id IS NOT NULL), 0)) AS con_equipo,
               round(coalesce(sum(total) FILTER (WHERE activo_id IS NULL AND patente IS NULL), 0))     AS sin_patente,
               round(coalesce(sum(total) FILTER (WHERE activo_id IS NULL AND patente IS NOT NULL), 0)) AS patente_no_sicom,
               round(coalesce(sum(total) FILTER (WHERE tipo = 'F'), 0))           AS facturas_bruto
          FROM lin
    ),
    ctot AS (
        SELECT round(coalesce(sum(total), 0)) AS total,
               round(coalesce(sum(total) FILTER (WHERE activo_id IS NOT NULL), 0)) AS con_equipo
          FROM cos_l
    )
    SELECT jsonb_build_object(
        'periodo', v_ini,
        'calculado_at', now(),
        'meses_ventana_anual', v_meses12,
        'equipos', (SELECT coalesce(jsonb_agg(to_jsonb(e3) ORDER BY e3.margen DESC), '[]') FROM eq3 e3),
        'ingresos', (SELECT jsonb_build_object(
            'total_softland', t.total,
            'con_equipo', t.con_equipo,
            -- Lo facturado a equipos de prueba/externos también es «sin equipo» en la tabla.
            'sin_equipo', t.total - coalesce((SELECT sum(ingreso_facturado) FROM eq3), 0),
            'sin_patente', t.sin_patente,
            'patente_no_sicom', t.patente_no_sicom,
            'equipos_tabla', coalesce((SELECT sum(ingreso_facturado) FROM eq3), 0),
            'estimado_no_facturado', coalesce((SELECT sum(ingreso_estimado) FROM eq3 WHERE ingreso_es_estimado), 0),
            'cobertura_pct', CASE WHEN t.total <> 0
                                  THEN round(coalesce((SELECT sum(ingreso_facturado) FROM eq3), 0) * 100.0 / t.total, 1) END,
            'sin_equipo_por_cliente', (SELECT coalesce(jsonb_agg(jsonb_build_object('cliente', cliente, 'monto', monto) ORDER BY monto DESC), '[]')
                                         FROM (SELECT coalesce(sa.nombre, l.cod_aux, 'Sin cliente') AS cliente, round(sum(l.total)) AS monto
                                                 FROM lin l LEFT JOIN softland_auxiliar sa ON sa.cod_aux = l.cod_aux
                                                WHERE l.activo_id IS NULL
                                                   OR l.activo_id NOT IN (SELECT activo_id FROM eq3)
                                                GROUP BY 1) s)
        ) FROM tot t),
        'costos', (SELECT jsonb_build_object(
            'total_softland', c.total,
            'equipos_tabla', coalesce((SELECT sum(costo_total) FROM eq3), 0),
            'sin_equipo', c.total - coalesce((SELECT sum(costo_total) FROM eq3), 0),
            'sin_equipo_por_area', (SELECT coalesce(jsonb_agg(jsonb_build_object('area', area, 'monto', monto) ORDER BY monto DESC), '[]')
                                      FROM (SELECT area, round(sum(total)) AS monto FROM cos_l
                                             WHERE activo_id IS NULL OR activo_id NOT IN (SELECT activo_id FROM eq3)
                                             GROUP BY area) s)
        ) FROM ctot c),
        'sync', jsonb_build_object(
            'cxc', (SELECT max(sincronizado_at) FROM softland_cxc_linea),
            'oc',  (SELECT max(fecha_oc) FROM softland_oc WHERE estado = 'AP'))
    ) INTO r;
    RETURN r;
END $$;
REVOKE ALL ON FUNCTION fn_resultado_mes_calcular(DATE) FROM PUBLIC, anon, authenticated;


-- ############################################################################
-- 3. CIERRE DEL MES
-- ############################################################################

CREATE TABLE IF NOT EXISTS cierre_mes (
    periodo        DATE PRIMARY KEY CHECK (extract(day FROM periodo) = 1),
    estado         TEXT NOT NULL DEFAULT 'abierto' CHECK (estado IN ('abierto','en_revision','cerrado')),
    preparado_por  UUID REFERENCES usuarios_perfil(id),
    enviado_at     TIMESTAMPTZ,
    aprobado_por   UUID REFERENCES usuarios_perfil(id),
    cerrado_at     TIMESTAMPTZ,
    snapshot       JSONB,           -- foto del resultado al cerrar: no cambia después
    reaperturas    INTEGER NOT NULL DEFAULT 0,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (estado <> 'cerrado' OR (snapshot IS NOT NULL AND aprobado_por IS NOT NULL)),
    CHECK (aprobado_por IS NULL OR preparado_por IS NULL OR aprobado_por <> preparado_por)
);
COMMENT ON TABLE cierre_mes IS 'Cierre mensual de gestión (encima de Softland): estado, preparador ≠ aprobador y foto del resultado. MIG769.';

CREATE TABLE IF NOT EXISTS cierre_mes_item (
    periodo      DATE NOT NULL REFERENCES cierre_mes(periodo),
    item         TEXT NOT NULL CHECK (item IN ('cartola_conciliada','rcv_cuadrado','estados_pago_facturados',
                                               'recobros_emitidos','costos_revisados')),
    firmado_por  UUID NOT NULL REFERENCES usuarios_perfil(id),
    firmado_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    nota         TEXT,
    evidencia    JSONB,          -- el estado calculado al momento de firmar
    PRIMARY KEY (periodo, item)
);
COMMENT ON TABLE cierre_mes_item IS 'Firma de cada ítem del checklist de cierre (quién y cuándo). MIG769.';

CREATE TABLE IF NOT EXISTS cierre_mes_evento (
    id        BIGSERIAL PRIMARY KEY,
    periodo   DATE NOT NULL REFERENCES cierre_mes(periodo),
    evento    TEXT NOT NULL CHECK (evento IN ('firmado','firma_quitada','enviado','aprobado','devuelto','reabierto')),
    item      TEXT,
    detalle   TEXT,
    datos     JSONB,
    actor     UUID REFERENCES usuarios_perfil(id),
    at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cierre_mes_evento_periodo ON cierre_mes_evento (periodo, at);
COMMENT ON TABLE cierre_mes_evento IS 'Bitácora del cierre (solo se agrega; no se edita ni borra). MIG769.';

ALTER TABLE cierre_mes        ENABLE ROW LEVEL SECURITY;
ALTER TABLE cierre_mes_item   ENABLE ROW LEVEL SECURITY;
ALTER TABLE cierre_mes_evento ENABLE ROW LEVEL SECURITY;
-- Sin políticas: solo por las RPC (SECURITY DEFINER) de abajo.
REVOKE ALL ON cierre_mes, cierre_mes_item, cierre_mes_evento FROM anon, authenticated;
REVOKE ALL ON SEQUENCE cierre_mes_evento_id_seq FROM anon, authenticated;

-- La bitácora no se edita ni se borra (ni siquiera por error desde una RPC).
CREATE OR REPLACE FUNCTION fn_trg_cierre_evento_inmutable()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'La bitácora del cierre no se modifica.' USING ERRCODE = '42501';
END $$;
DROP TRIGGER IF EXISTS trg_cierre_evento_inmutable ON cierre_mes_evento;
CREATE TRIGGER trg_cierre_evento_inmutable BEFORE UPDATE OR DELETE ON cierre_mes_evento
    FOR EACH ROW EXECUTE FUNCTION fn_trg_cierre_evento_inmutable();

-- Un mes cerrado no cambia sus firmas.
CREATE OR REPLACE FUNCTION fn_trg_cierre_item_congelado()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE v_estado TEXT;
BEGIN
    SELECT estado INTO v_estado FROM cierre_mes WHERE periodo = coalesce(NEW.periodo, OLD.periodo);
    IF v_estado IS DISTINCT FROM 'abierto' AND current_setting('sicom.cierre_reabriendo', true) IS DISTINCT FROM 'si' THEN
        RAISE EXCEPTION 'El mes está % : las firmas no se cambian.', replace(v_estado, '_', ' ') USING ERRCODE = '55000';
    END IF;
    RETURN coalesce(NEW, OLD);
END $$;
DROP TRIGGER IF EXISTS trg_cierre_item_congelado ON cierre_mes_item;
CREATE TRIGGER trg_cierre_item_congelado BEFORE INSERT OR UPDATE OR DELETE ON cierre_mes_item
    FOR EACH ROW EXECUTE FUNCTION fn_trg_cierre_item_congelado();

CREATE OR REPLACE FUNCTION fn_cierre_evento(p_periodo DATE, p_evento TEXT, p_item TEXT DEFAULT NULL,
                                            p_detalle TEXT DEFAULT NULL, p_datos JSONB DEFAULT NULL)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
    INSERT INTO cierre_mes_evento (periodo, evento, item, detalle, datos, actor)
    VALUES (p_periodo, p_evento, p_item, p_detalle, p_datos, auth.uid());
$$;
REVOKE ALL ON FUNCTION fn_cierre_evento(DATE, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION fn_cierre_periodo(p DATE)
RETURNS DATE LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
    IF p IS NULL THEN RAISE EXCEPTION 'Falta el mes.' USING ERRCODE = '22023'; END IF;
    RETURN date_trunc('month', p)::DATE;
END $$;


-- Estado calculado de cada ítem desde los módulos que ya existen.
-- estado: ok | pendiente | sin_datos | revisar
CREATE OR REPLACE FUNCTION fn_cierre_items_calcular(p_periodo DATE)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_ini DATE := date_trunc('month', p_periodo)::DATE;
    v_fin DATE := (date_trunc('month', p_periodo) + INTERVAL '1 month - 1 day')::DATE;
    v_n INTEGER; v_p INTEGER; v_x INTEGER; v_ttd TEXT[];
    v_sin_cc NUMERIC; v_sin_precio INTEGER;
    r JSONB := '{}'::jsonb;
BEGIN
    -- 1. Cartola conciliada (MIG762): ningún movimiento del mes pendiente o solo sugerido.
    SELECT count(*), count(*) FILTER (WHERE estado IN ('pendiente','sugerido'))
      INTO v_n, v_p FROM banco_movimiento WHERE fecha BETWEEN v_ini AND v_fin;
    r := r || jsonb_build_object('cartola_conciliada', jsonb_build_object(
        'estado', CASE WHEN v_n = 0 THEN 'sin_datos' WHEN v_p = 0 THEN 'ok' ELSE 'pendiente' END,
        'texto', CASE WHEN v_n = 0 THEN 'No hay cartola cargada para el mes'
                      WHEN v_p = 0 THEN format('%s movimiento(s) del banco, todos conciliados o ignorados con motivo', v_n)
                      ELSE format('%s de %s movimiento(s) del banco sin conciliar', v_p, v_n) END,
        'n', v_n, 'pendientes', v_p));

    -- 2. RCV de compras cuadrado con Softland (MIG766-767): facturas recibidas en
    --    el SII del mes que no están en Softland.
    v_ttd := fn_sii_ttd_factura();
    SELECT count(*),
           count(*) FILTER (WHERE fn_sii_en_softland(d.rut_emisor, d.folio, d.total, d.fecha_emision, v_ttd) IS FALSE),
           count(*) FILTER (WHERE fn_sii_en_softland(d.rut_emisor, d.folio, d.total, d.fecha_emision, v_ttd) IS NULL)
      INTO v_n, v_p, v_x
      FROM sii_dte_recibido d
     WHERE d.fecha_emision BETWEEN v_ini AND v_fin AND d.estado <> 'reclamar';
    r := r || jsonb_build_object('rcv_cuadrado', jsonb_build_object(
        'estado', CASE WHEN v_n = 0 OR v_x = v_n THEN 'sin_datos' WHEN v_p = 0 THEN 'ok' ELSE 'pendiente' END,
        'texto', CASE WHEN v_n = 0 THEN 'No hay facturas de proveedores del SII para el mes'
                      WHEN v_x = v_n THEN 'Aún no llegan las compras de Softland para cruzar'
                      WHEN v_p = 0 THEN format('%s factura(s) del SII, todas registradas en Softland', v_n)
                      ELSE format('%s de %s factura(s) del SII sin registrar en Softland', v_p, v_n) END,
        'n', v_n, 'pendientes', v_p));

    -- 3. Estados de pago del mes facturados (MIG764).
    SELECT count(*) FILTER (WHERE estado <> 'anulado'), count(*) FILTER (WHERE estado NOT IN ('facturado','anulado'))
      INTO v_n, v_p FROM estado_pago WHERE periodo = v_ini;
    r := r || jsonb_build_object('estados_pago_facturados', jsonb_build_object(
        'estado', CASE WHEN v_n = 0 THEN 'sin_datos' WHEN v_p = 0 THEN 'ok' ELSE 'pendiente' END,
        'texto', CASE WHEN v_n = 0 THEN 'No hay estados de pago generados para el mes'
                      WHEN v_p = 0 THEN format('%s estado(s) de pago, todos facturados en Softland', v_n)
                      ELSE format('%s de %s estado(s) de pago sin facturar', v_p, v_n) END,
        'n', v_n, 'pendientes', v_p));

    -- 4. Recobros del mes emitidos (MIG576): recepciones del mes sin informe emitido.
    SELECT count(*), count(*) FILTER (WHERE emitido_en IS NULL AND estado <> 'emitido')
      INTO v_n, v_p FROM informes_recepcion
     WHERE coalesce(fecha_recepcion, created_at::DATE) BETWEEN v_ini AND v_fin;
    r := r || jsonb_build_object('recobros_emitidos', jsonb_build_object(
        'estado', CASE WHEN v_n = 0 THEN 'sin_datos' WHEN v_p = 0 THEN 'ok' ELSE 'pendiente' END,
        'texto', CASE WHEN v_n = 0 THEN 'No hubo recepciones con recobro en el mes'
                      WHEN v_p = 0 THEN format('%s informe(s) de recobro, todos emitidos', v_n)
                      ELSE format('%s de %s informe(s) de recobro sin emitir', v_p, v_n) END,
        'n', v_n, 'pendientes', v_p));

    -- 5. Costos revisados: lo calculado avisa líneas sin precio y gasto sin centro de costo.
    SELECT coalesce(sum(total) FILTER (WHERE codi_cc IS NULL OR NOT EXISTS (SELECT 1 FROM softland_cc c WHERE c.codigo = v.codi_cc)), 0),
           count(*) FILTER (WHERE total = 0)
      INTO v_sin_cc, v_sin_precio
      FROM v_costos_linea v WHERE v.fuente = 'oc' AND NOT v.es_mercaderia AND v.fecha BETWEEN v_ini AND v_fin;
    r := r || jsonb_build_object('costos_revisados', jsonb_build_object(
        'estado', CASE WHEN v_sin_cc = 0 AND v_sin_precio = 0 THEN 'ok' ELSE 'revisar' END,
        'texto', CASE WHEN v_sin_cc = 0 AND v_sin_precio = 0 THEN 'Todas las líneas de OC del mes tienen precio y centro de costo'
                      ELSE format('%s línea(s) de OC sin precio · $%s sin centro de costo conocido',
                                  v_sin_precio, fn_banco_clp(v_sin_cc)) END,
        'sin_precio', v_sin_precio, 'sin_cc', round(v_sin_cc)));
    RETURN r;
END $$;
REVOKE ALL ON FUNCTION fn_cierre_items_calcular(DATE) FROM PUBLIC, anon, authenticated;


-- ############################################################################
-- 4. RPC DE LECTURA
-- ############################################################################

-- Resultado del mes. Si el mes está cerrado, devuelve la FOTO del cierre.
CREATE OR REPLACE FUNCTION rpc_resultado_mes(p_mes DATE)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_per DATE := fn_cierre_periodo(p_mes); v_c cierre_mes%ROWTYPE;
BEGIN
    PERFORM fn_cierre_exigir(false);
    SELECT * INTO v_c FROM cierre_mes WHERE periodo = v_per;
    IF v_c.estado = 'cerrado' THEN
        RETURN v_c.snapshot || jsonb_build_object('congelado', true, 'cerrado_at', v_c.cerrado_at,
                                                  'puede_operar', fn_cierre_puede_operar());
    END IF;
    RETURN fn_resultado_mes_calcular(v_per)
        || jsonb_build_object('congelado', false, 'estado_cierre', coalesce(v_c.estado, 'abierto'),
                              'puede_operar', fn_cierre_puede_operar());
END $$;

-- Facturas, estado de pago y costos de un equipo en el mes (drill-down).
CREATE OR REPLACE FUNCTION rpc_resultado_equipo_detalle(p_mes DATE, p_activo_id UUID)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_ini DATE := fn_cierre_periodo(p_mes);
    v_fin DATE := (fn_cierre_periodo(p_mes) + INTERVAL '1 month - 1 day')::DATE;
    v_pn TEXT; r JSONB;
BEGIN
    PERFORM fn_cierre_exigir(false);
    SELECT fn_patente_norm(patente) INTO v_pn FROM activos WHERE id = p_activo_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Equipo no encontrado.' USING ERRCODE = '22023'; END IF;
    SELECT jsonb_build_object(
        'equipo', (SELECT jsonb_build_object('activo_id', a.id, 'patente', a.patente, 'codigo', a.codigo,
                                             'valor_equipo', nullif(a.valor_adquisicion, 0))
                     FROM activos a WHERE a.id = p_activo_id),
        'facturas', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                        'tipo', l.tipo, 'folio', l.folio, 'fecha', l.fecha, 'cliente', coalesce(sa.nombre, l.cod_aux),
                        'detalle', l.detalle, 'total', l.total) ORDER BY l.fecha, l.folio, l.n), '[]')
                       FROM softland_cxc_linea l LEFT JOIN softland_auxiliar sa ON sa.cod_aux = l.cod_aux
                      WHERE l.fecha BETWEEN v_ini AND v_fin AND v_pn IS NOT NULL AND fn_patente_norm(l.patente) = v_pn),
        'estado_pago', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                        'estado', e.estado, 'concepto', l.concepto, 'glosa', l.glosa, 'monto', l.monto) ORDER BY l.orden), '[]')
                          FROM estado_pago e JOIN estado_pago_linea l ON l.estado_pago_id = e.id
                         WHERE e.periodo = v_ini AND e.estado IN ('aprobado','facturado') AND l.activo_id = p_activo_id),
        'costos', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                        'fecha', v.fecha, 'folio', v.folio, 'proveedor', v.origen, 'codigo', v.cod_prod,
                        'descripcion', v.des_prod, 'cc', v.codi_cc, 'total', v.total,
                        'tipo', CASE WHEN v.cod_prod LIKE 'CLUPET%' THEN 'combustible' ELSE 'mantencion' END)
                        ORDER BY v.fecha, v.folio), '[]')
                     FROM v_costos_linea v JOIN softland_cc c ON c.codigo = v.codi_cc
                    WHERE v.fuente = 'oc' AND NOT v.es_mercaderia AND v.fecha BETWEEN v_ini AND v_fin
                      AND c.activo_id = p_activo_id)
    ) INTO r;
    RETURN r;
END $$;

-- Panel del cierre del mes: estado, ítems (calculado + firma), bitácora.
CREATE OR REPLACE FUNCTION rpc_cierre_mes(p_periodo DATE)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_per DATE := fn_cierre_periodo(p_periodo);
    v_c cierre_mes%ROWTYPE; v_calc JSONB; v_firmantes UUID[];
BEGIN
    PERFORM fn_cierre_exigir(false);
    SELECT * INTO v_c FROM cierre_mes WHERE periodo = v_per;
    v_calc := fn_cierre_items_calcular(v_per);
    SELECT coalesce(array_agg(firmado_por), '{}') INTO v_firmantes FROM cierre_mes_item WHERE periodo = v_per;
    RETURN jsonb_build_object(
        'periodo', v_per,
        'estado', coalesce(v_c.estado, 'abierto'),
        'preparado_por', (SELECT nombre_completo FROM usuarios_perfil WHERE id = v_c.preparado_por),
        'enviado_at', v_c.enviado_at,
        'aprobado_por', (SELECT nombre_completo FROM usuarios_perfil WHERE id = v_c.aprobado_por),
        'cerrado_at', v_c.cerrado_at,
        'reaperturas', coalesce(v_c.reaperturas, 0),
        'puede_operar', fn_cierre_puede_operar(),
        'yo_prepare', (v_c.preparado_por = auth.uid() OR auth.uid() = ANY (v_firmantes)),
        'puede_aprobar', (v_c.estado = 'en_revision' AND fn_cierre_puede_operar()
                          AND v_c.preparado_por IS DISTINCT FROM auth.uid() AND NOT (auth.uid() = ANY (v_firmantes))),
        'items', (SELECT jsonb_agg(jsonb_build_object(
                     'item', k.item,
                     'calculado', v_calc->k.item,
                     'firmado_por', (SELECT nombre_completo FROM usuarios_perfil WHERE id = i.firmado_por),
                     'firmado_at', i.firmado_at,
                     'nota', i.nota,
                     'firmado_por_mi', i.firmado_por = auth.uid()) ORDER BY k.ord)
                    FROM (VALUES (1, 'cartola_conciliada'), (2, 'rcv_cuadrado'), (3, 'estados_pago_facturados'),
                                 (4, 'recobros_emitidos'), (5, 'costos_revisados')) k(ord, item)
                    LEFT JOIN cierre_mes_item i ON i.periodo = v_per AND i.item = k.item),
        'eventos', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                       'evento', e.evento, 'item', e.item, 'detalle', e.detalle,
                       'actor', (SELECT nombre_completo FROM usuarios_perfil WHERE id = e.actor), 'at', e.at)
                       ORDER BY e.at DESC, e.id DESC), '[]')
                      FROM cierre_mes_evento e WHERE e.periodo = v_per),
        'meses', (SELECT coalesce(jsonb_agg(jsonb_build_object('periodo', periodo, 'estado', estado) ORDER BY periodo DESC), '[]')
                    FROM cierre_mes)
    );
END $$;


-- ############################################################################
-- 5. RPC DEL CIERRE (escritura)
-- ############################################################################

CREATE OR REPLACE FUNCTION fn_cierre_asegurar(p_per DATE)
RETURNS cierre_mes LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v cierre_mes%ROWTYPE;
BEGIN
    INSERT INTO cierre_mes (periodo) VALUES (p_per) ON CONFLICT (periodo) DO NOTHING;
    SELECT * INTO v FROM cierre_mes WHERE periodo = p_per FOR UPDATE;
    RETURN v;
END $$;
REVOKE ALL ON FUNCTION fn_cierre_asegurar(DATE) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION rpc_cierre_firmar_item(p_periodo DATE, p_item TEXT, p_nota TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_per DATE := fn_cierre_periodo(p_periodo); v cierre_mes%ROWTYPE; v_calc JSONB; v_nota TEXT := nullif(btrim(p_nota), '');
BEGIN
    PERFORM fn_cierre_exigir(true);
    IF v_per >= date_trunc('month', (now() AT TIME ZONE 'America/Santiago'))::DATE THEN
        RAISE EXCEPTION 'El mes en curso todavía no se puede cerrar.' USING ERRCODE = '22023';
    END IF;
    v := fn_cierre_asegurar(v_per);
    IF v.estado <> 'abierto' THEN
        RAISE EXCEPTION 'El mes está %: las firmas no se cambian.', replace(v.estado, '_', ' ') USING ERRCODE = '55000';
    END IF;
    v_calc := fn_cierre_items_calcular(v_per) -> p_item;
    IF v_calc IS NULL THEN RAISE EXCEPTION 'Ítem desconocido: %', p_item USING ERRCODE = '22023'; END IF;
    -- Firmar algo que el sistema no ve OK exige explicar por qué.
    IF v_calc->>'estado' <> 'ok' AND (v_nota IS NULL OR length(v_nota) < 5) THEN
        RAISE EXCEPTION 'Este ítem no está OK (%): escriba una nota explicando por qué lo firma.', v_calc->>'texto'
            USING ERRCODE = '22023';
    END IF;
    INSERT INTO cierre_mes_item (periodo, item, firmado_por, nota, evidencia)
    VALUES (v_per, p_item, auth.uid(), v_nota, v_calc)
    ON CONFLICT (periodo, item) DO UPDATE SET firmado_por = auth.uid(), firmado_at = now(),
                                             nota = EXCLUDED.nota, evidencia = EXCLUDED.evidencia;
    UPDATE cierre_mes SET updated_at = now() WHERE periodo = v_per;
    PERFORM fn_cierre_evento(v_per, 'firmado', p_item, v_nota, v_calc);
    RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION rpc_cierre_quitar_firma(p_periodo DATE, p_item TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_per DATE := fn_cierre_periodo(p_periodo); v cierre_mes%ROWTYPE;
BEGIN
    PERFORM fn_cierre_exigir(true);
    SELECT * INTO v FROM cierre_mes WHERE periodo = v_per FOR UPDATE;
    IF NOT FOUND OR v.estado <> 'abierto' THEN
        RAISE EXCEPTION 'Solo se quitan firmas con el mes abierto.' USING ERRCODE = '55000';
    END IF;
    DELETE FROM cierre_mes_item WHERE periodo = v_per AND item = p_item;
    IF FOUND THEN PERFORM fn_cierre_evento(v_per, 'firma_quitada', p_item); END IF;
    RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION rpc_cierre_enviar_revision(p_periodo DATE)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_per DATE := fn_cierre_periodo(p_periodo); v cierre_mes%ROWTYPE; v_n INTEGER;
BEGIN
    PERFORM fn_cierre_exigir(true);
    SELECT * INTO v FROM cierre_mes WHERE periodo = v_per FOR UPDATE;
    IF NOT FOUND OR v.estado <> 'abierto' THEN
        RAISE EXCEPTION 'Solo se envía a revisión un mes abierto.' USING ERRCODE = '55000';
    END IF;
    SELECT count(*) INTO v_n FROM cierre_mes_item WHERE periodo = v_per;
    IF v_n < 5 THEN
        RAISE EXCEPTION 'Faltan % ítem(s) por firmar.', 5 - v_n USING ERRCODE = '22023';
    END IF;
    UPDATE cierre_mes SET estado = 'en_revision', preparado_por = auth.uid(), enviado_at = now(), updated_at = now()
     WHERE periodo = v_per;
    PERFORM fn_cierre_evento(v_per, 'enviado');
    RETURN jsonb_build_object('ok', true, 'estado', 'en_revision');
END $$;

-- Aprueba OTRA persona: ni quien lo envió ni quien firmó ítems.
CREATE OR REPLACE FUNCTION rpc_cierre_aprobar(p_periodo DATE)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_per DATE := fn_cierre_periodo(p_periodo); v cierre_mes%ROWTYPE; v_snap JSONB;
BEGIN
    PERFORM fn_cierre_exigir(true);
    SELECT * INTO v FROM cierre_mes WHERE periodo = v_per FOR UPDATE;
    IF NOT FOUND OR v.estado <> 'en_revision' THEN
        RAISE EXCEPTION 'Solo se aprueba un mes en revisión.' USING ERRCODE = '55000';
    END IF;
    IF v.preparado_por = auth.uid()
       OR EXISTS (SELECT 1 FROM cierre_mes_item WHERE periodo = v_per AND firmado_por = auth.uid()) THEN
        RAISE EXCEPTION 'Usted preparó este cierre: lo aprueba otra persona.' USING ERRCODE = '42501';
    END IF;
    v_snap := fn_resultado_mes_calcular(v_per)
              || jsonb_build_object('items_al_cerrar', fn_cierre_items_calcular(v_per));
    UPDATE cierre_mes SET estado = 'cerrado', aprobado_por = auth.uid(), cerrado_at = now(),
                          snapshot = v_snap, updated_at = now()
     WHERE periodo = v_per;
    PERFORM fn_cierre_evento(v_per, 'aprobado', NULL, NULL,
        jsonb_build_object('ingreso_total', v_snap->'ingresos'->'total_softland', 'costo_total', v_snap->'costos'->'total_softland'));
    RETURN jsonb_build_object('ok', true, 'estado', 'cerrado');
END $$;

-- El revisor devuelve el mes a abierto (con motivo) sin cerrarlo.
CREATE OR REPLACE FUNCTION rpc_cierre_devolver(p_periodo DATE, p_motivo TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_per DATE := fn_cierre_periodo(p_periodo); v cierre_mes%ROWTYPE; v_m TEXT := nullif(btrim(p_motivo), '');
BEGIN
    PERFORM fn_cierre_exigir(true);
    IF v_m IS NULL OR length(v_m) < 5 THEN RAISE EXCEPTION 'Escriba el motivo.' USING ERRCODE = '22023'; END IF;
    SELECT * INTO v FROM cierre_mes WHERE periodo = v_per FOR UPDATE;
    IF NOT FOUND OR v.estado <> 'en_revision' THEN
        RAISE EXCEPTION 'Solo se devuelve un mes en revisión.' USING ERRCODE = '55000';
    END IF;
    UPDATE cierre_mes SET estado = 'abierto', enviado_at = NULL, updated_at = now() WHERE periodo = v_per;
    PERFORM fn_cierre_evento(v_per, 'devuelto', NULL, v_m);
    RETURN jsonb_build_object('ok', true, 'estado', 'abierto');
END $$;

-- Reabrir un mes cerrado: exige motivo, borra las firmas (hay que volver a
-- revisar) y guarda la foto anterior en la bitácora.
CREATE OR REPLACE FUNCTION rpc_cierre_reabrir(p_periodo DATE, p_motivo TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_per DATE := fn_cierre_periodo(p_periodo); v cierre_mes%ROWTYPE; v_m TEXT := nullif(btrim(p_motivo), '');
BEGIN
    PERFORM fn_cierre_exigir(true);
    IF v_m IS NULL OR length(v_m) < 10 THEN
        RAISE EXCEPTION 'Para reabrir un mes cerrado escriba el motivo (mínimo 10 letras).' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v FROM cierre_mes WHERE periodo = v_per FOR UPDATE;
    IF NOT FOUND OR v.estado <> 'cerrado' THEN
        RAISE EXCEPTION 'Solo se reabre un mes cerrado.' USING ERRCODE = '55000';
    END IF;
    PERFORM fn_cierre_evento(v_per, 'reabierto', NULL, v_m,
        jsonb_build_object('snapshot_anterior', v.snapshot, 'aprobado_por', v.aprobado_por, 'cerrado_at', v.cerrado_at));
    PERFORM set_config('sicom.cierre_reabriendo', 'si', true);
    DELETE FROM cierre_mes_item WHERE periodo = v_per;
    PERFORM set_config('sicom.cierre_reabriendo', 'no', true);
    UPDATE cierre_mes SET estado = 'abierto', preparado_por = NULL, enviado_at = NULL, aprobado_por = NULL,
                          cerrado_at = NULL, snapshot = NULL, reaperturas = reaperturas + 1, updated_at = now()
     WHERE periodo = v_per;
    RETURN jsonb_build_object('ok', true, 'estado', 'abierto');
END $$;

-- Valor de compra del equipo (para utilización $ y payback). Solo finanzas/editar.
CREATE OR REPLACE FUNCTION rpc_resultado_valor_equipo(p_activo_id UUID, p_valor NUMERIC)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    PERFORM fn_cierre_exigir(true);
    IF p_valor IS NOT NULL AND (p_valor <= 0 OR p_valor > 1e11) THEN
        RAISE EXCEPTION 'Valor del equipo fuera de rango.' USING ERRCODE = '22023';
    END IF;
    UPDATE activos SET valor_adquisicion = p_valor, updated_at = now() WHERE id = p_activo_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Equipo no encontrado.' USING ERRCODE = '22023'; END IF;
    RETURN jsonb_build_object('ok', true);
END $$;

REVOKE ALL ON FUNCTION rpc_resultado_mes(DATE), rpc_resultado_equipo_detalle(DATE, UUID), rpc_cierre_mes(DATE),
                       rpc_cierre_firmar_item(DATE, TEXT, TEXT), rpc_cierre_quitar_firma(DATE, TEXT),
                       rpc_cierre_enviar_revision(DATE), rpc_cierre_aprobar(DATE), rpc_cierre_devolver(DATE, TEXT),
                       rpc_cierre_reabrir(DATE, TEXT), rpc_resultado_valor_equipo(UUID, NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_resultado_mes(DATE), rpc_resultado_equipo_detalle(DATE, UUID), rpc_cierre_mes(DATE),
                          rpc_cierre_firmar_item(DATE, TEXT, TEXT), rpc_cierre_quitar_firma(DATE, TEXT),
                          rpc_cierre_enviar_revision(DATE), rpc_cierre_aprobar(DATE), rpc_cierre_devolver(DATE, TEXT),
                          rpc_cierre_reabrir(DATE, TEXT), rpc_resultado_valor_equipo(UUID, NUMERIC) TO authenticated;

COMMIT;
