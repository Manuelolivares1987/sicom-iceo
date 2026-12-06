-- ============================================================================
-- MIG772 · Hallazgos abiertos de la batería de verificación contable (A-H)
-- ============================================================================
-- Decisiones del dueño / coordinador (05-12-2026). Cada punto reemplaza la
-- función completa (mismo nombre y permisos) salvo donde se dice otra cosa.
--
--  A. Código «L» (Leasing) = arriendo cobrable. Entra por defecto en los
--     códigos que se cobran del estado de pago (contrato_condicion) y en la
--     utilización del resultado por equipo (MIG769), que ahora usa la regla
--     de cada contrato. Los contratos con los códigos por defecto (A/C) pasan a
--     A/C/L; los que Comercial personalizó no se tocan. La regla sigue siendo
--     por contrato: el formulario de condiciones la muestra y la guarda, y
--     guardar sin mandar los códigos YA NO los resetea al valor por defecto.
--  B. Cambio de tarifa a mitad de mes: si en el mes hay más de una tarifa
--     para la patente, cada tramo se prorratea SIEMPRE por sus días, con el
--     tope y el mínimo de horas también prorrateados («no prorratea» queda
--     solo para meses parciales de entrada/salida). Antes, con «no prorratea»,
--     cada tramo cobraba el mes completo y duplicaba tope y mínimo (caso 4.06).
--     Espejo: frontend/src/lib/finanzas/calculo-estado-pago.ts (variasTarifas).
--  C. Horas por día: se topan a 24 h en el cálculo horario y en la fuga. Un
--     día con más de 24 h deja el aviso «Horómetro con salto: N h en un día»
--     en el estado de pago; el exceso solo se cobra con ajuste manual y motivo.
--  D. Proveedores SII: el RCV manda sobre el XML. El XML ya no reemplaza neto,
--     IVA ni total de una factura que vino del RCV; solo aporta referencias
--     (OC 801, guía 52). Si el total del XML difiere del RCV → aviso «XML no
--     coincide con el SII». Además, en un mismo lote el RCV entra primero y el
--     XML después (antes uno de los dos se perdía al azar). El agente descarta
--     los XML sin RUTRecep o con otro receptor (sii-sync.ps1).
--  E. UF: un valor que varía más de 1 % respecto del día anterior se rechaza
--     (no se aplica; la llamada queda en error) y una fecha ya cargada no se
--     reescribe con otro valor: queda el conflicto en indicador_conflicto para
--     revisión (rpc_indicador_conflicto_resolver, con motivo).
--  F. Link público del estado de pago: vence también 30 días después de la
--     respuesta del cliente. Una referencia del cliente no pisa la que cargó
--     Comercial con el mismo número: queda la de Comercial y lo que dijo el
--     cliente se registra en el historial.
--  G. Seguridad (taller): v_costos_por_ot/activo/faena, v_cierres_parciales_
--     recepcion y v_activo_dias_contrato pasan a security_invoker (sus tablas
--     base ya permiten leer a toda sesión interna; anon queda fuera);
--     fn_cierre_parcial_recepcion con search_path fijo y sin anon; tarifas_hh
--     se lee con sesión y se escribe solo con permiso de aprobar OT
--     (administrador, gerencia, subgerente de operaciones, jefe de taller).
--  H. SII al pasar a modo real: lo decidido durante la simulación NO se envía
--     de golpe. Queda «por confirmar»; el agente envía solo lo confirmado
--     después de activar el modo real o lo decidido después de activarlo.
-- ============================================================================
BEGIN;

-- ############################################################################
-- A. «L» cobrable por defecto
-- ############################################################################
ALTER TABLE contrato_condicion ALTER COLUMN codigos_facturables SET DEFAULT ARRAY['A','C','L'];

-- Contratos con los códigos por defecto de MIG764 (A/C) y sin historial de
-- otra regla → A/C/L. Queda en el historial de condiciones.
DO $$
DECLARE r contrato_condicion%ROWTYPE;
BEGIN
    FOR r IN
        SELECT k.* FROM contrato_condicion k
         WHERE k.codigos_facturables = ARRAY['A','C']::TEXT[]
           AND NOT EXISTS (SELECT 1 FROM contrato_condicion_historial h
                            WHERE h.contrato_id = k.contrato_id
                              AND ((h.antes ? 'codigos_facturables' AND h.antes->'codigos_facturables' <> '["A","C"]'::jsonb)
                                OR (h.despues->'codigos_facturables') <> '["A","C"]'::jsonb))
         FOR UPDATE
    LOOP
        UPDATE contrato_condicion SET codigos_facturables = ARRAY['A','C','L'], actualizado_at = NOW()
         WHERE contrato_id = r.contrato_id;
        INSERT INTO contrato_condicion_historial (contrato_id, antes, despues, por)
        SELECT r.contrato_id, to_jsonb(r), to_jsonb(k), NULL FROM contrato_condicion k WHERE k.contrato_id = r.contrato_id;
    END LOOP;
END $$;

-- ############################################################################
-- Columnas y tablas nuevas (D, E, H)
-- ############################################################################
ALTER TABLE sii_dte_recibido ADD COLUMN IF NOT EXISTS xml_montos JSONB;   -- neto/exento/iva/total según el XML
COMMENT ON COLUMN sii_dte_recibido.xml_montos IS
    'Montos que trae el XML del proveedor. Solo informativo: si la factura vino del RCV, mandan los montos del SII. MIG772.';

ALTER TABLE sii_agente_estado ADD COLUMN IF NOT EXISTS modo_real_desde TIMESTAMPTZ;
COMMENT ON COLUMN sii_agente_estado.modo_real_desde IS
    'Desde cuándo el agente está en modo real. Lo decidido antes se envía solo si alguien lo confirma después. MIG772.';

ALTER TABLE sii_accion_cola
    ADD COLUMN IF NOT EXISTS confirmado_por UUID REFERENCES auth.users (id),
    ADD COLUMN IF NOT EXISTS confirmado_at  TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS indicador_conflicto (
    id            BIGSERIAL PRIMARY KEY,
    codigo        TEXT NOT NULL,
    fecha         DATE NOT NULL,
    motivo        TEXT NOT NULL CHECK (motivo IN ('salto','distinto')),
    valor_actual  NUMERIC(14,4),          -- lo cargado (distinto) o el del día anterior (salto)
    valor_nuevo   NUMERIC(14,4) NOT NULL,
    fuente        TEXT,
    llamada_id    BIGINT,
    detectado_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revisado_por  UUID,
    revisado_at   TIMESTAMPTZ,
    decision      TEXT CHECK (decision IN ('aplicar','descartar')),
    decision_motivo TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_indicador_conflicto_abierto
    ON indicador_conflicto (codigo, fecha, valor_nuevo) WHERE revisado_at IS NULL;
COMMENT ON TABLE indicador_conflicto IS
    'Valores de UF rechazados (salto > 1 % o fecha ya cargada con otro valor) que esperan revisión. MIG772.';
ALTER TABLE indicador_conflicto ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS indicador_conflicto_ver ON indicador_conflicto;
CREATE POLICY indicador_conflicto_ver ON indicador_conflicto FOR SELECT TO authenticated USING (fn_estado_pago_puede_ver());
REVOKE ALL ON indicador_conflicto FROM PUBLIC, anon, authenticated;
GRANT SELECT ON indicador_conflicto TO authenticated;
REVOKE ALL ON SEQUENCE indicador_conflicto_id_seq FROM PUBLIC, anon, authenticated;

-- ############################################################################
-- B. fn_ep_calcular con «varias tarifas en el mes» (espejo en calculo-estado-pago.ts)
-- ############################################################################
-- Nueva firma (+ p_varias_tarifas DEFAULT FALSE). Se borra la de 15
-- argumentos para que una llamada de 15 no quede ambigua; su único llamador
-- es fn_ep_construir (reemplazada abajo).
DROP FUNCTION IF EXISTS fn_ep_calcular(TEXT, NUMERIC, INTEGER, INTEGER, BOOLEAN, INTEGER, INTEGER, BOOLEAN, INTEGER, TEXT,
                                       NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC);
CREATE OR REPLACE FUNCTION fn_ep_calcular(
    p_modalidad TEXT, p_valor NUMERIC, p_dias_mes INTEGER, p_base_dias INTEGER, p_prorratea BOOLEAN,
    p_dias_fact INTEGER, p_dias_indisp INTEGER, p_descuenta BOOLEAN, p_umbral_horas INTEGER, p_modo_umbral TEXT,
    p_horas NUMERIC, p_minimo NUMERIC, p_incluidas NUMERIC, p_extra NUMERIC, p_tope NUMERIC,
    p_varias_tarifas BOOLEAN DEFAULT FALSE)
RETURNS TABLE (concepto TEXT, cantidad NUMERIC, unidad TEXT, precio NUMERIC, monto NUMERIC)
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
    v_desc NUMERIC := 0; v_vd NUMERIC; v_sub NUMERIC := 0; v_m NUMERIC;
    v_incl NUMERIC; v_exc NUMERIC; v_minb NUMERIC; v_falta NUMERIC; v_red NUMERIC; v_tope NUMERIC;
    v_horas NUMERIC := greatest(coalesce(p_horas, 0), 0);
    -- [MIG772] Con varias tarifas en el mes cada tramo se prorratea siempre;
    -- «no prorratea» vale solo para meses parciales de entrada/salida.
    v_parcial BOOLEAN := (p_prorratea OR coalesce(p_varias_tarifas, FALSE)) AND p_dias_fact < p_dias_mes;
BEGIN
    IF coalesce(p_dias_fact, 0) <= 0 THEN RETURN; END IF;
    -- Días a descontar por indisponibilidad (cada día indisponible = 24 h).
    IF p_descuenta AND p_dias_indisp > 0 AND p_dias_indisp * 24 >= coalesce(p_umbral_horas, 0) THEN
        v_desc := CASE WHEN p_modo_umbral = 'exceso'
                       THEN round((p_dias_indisp * 24 - coalesce(p_umbral_horas, 0)) / 24.0, 2)
                       ELSE p_dias_indisp END;
    END IF;

    IF p_modalidad = 'mensual' THEN
        v_vd := p_valor / p_base_dias;
        IF NOT v_parcial THEN
            concepto := 'arriendo'; cantidad := 1; unidad := 'mes'; precio := round(p_valor, 2); monto := round(p_valor);
        ELSE
            concepto := 'arriendo'; cantidad := p_dias_fact; unidad := 'día'; precio := round(v_vd, 2);
            monto := round(least(p_valor, v_vd * p_dias_fact));
        END IF;
        v_sub := v_sub + monto; RETURN NEXT;
        IF v_desc > 0 THEN
            concepto := 'indisponibilidad'; cantidad := v_desc; unidad := 'día'; precio := round(v_vd, 2);
            monto := -round(v_vd * v_desc); v_sub := v_sub + monto; RETURN NEXT;
        END IF;
    ELSIF p_modalidad = 'diaria' THEN
        concepto := 'arriendo'; cantidad := p_dias_fact; unidad := 'día'; precio := round(p_valor, 2);
        monto := round(p_valor * p_dias_fact); v_sub := v_sub + monto; RETURN NEXT;
        IF v_desc > 0 THEN
            concepto := 'indisponibilidad'; cantidad := v_desc; unidad := 'día'; precio := round(p_valor, 2);
            monto := -round(p_valor * v_desc); v_sub := v_sub + monto; RETURN NEXT;
        END IF;
    ELSIF p_modalidad = 'horaria' THEN
        IF v_horas > 0 THEN
            concepto := 'arriendo'; cantidad := round(v_horas, 2); unidad := 'hora'; precio := round(p_valor, 2);
            monto := round(p_valor * v_horas); v_sub := v_sub + monto; RETURN NEXT;
        END IF;
        IF coalesce(p_minimo, 0) > 0 THEN
            v_minb := CASE WHEN v_parcial THEN p_minimo * p_dias_fact / p_dias_mes ELSE p_minimo END;
            v_falta := v_minb - v_horas;
            IF v_falta > 0 THEN
                concepto := 'minimo_horas'; cantidad := round(v_falta, 2); unidad := 'hora'; precio := round(p_valor, 2);
                monto := round(p_valor * v_falta); v_sub := v_sub + monto; RETURN NEXT;
                -- La indisponibilidad rebaja el mínimo garantizado (lo trabajado se cobra siempre).
                IF v_desc > 0 THEN
                    v_red := least(v_falta, p_minimo * v_desc / p_dias_mes);
                    concepto := 'indisponibilidad'; cantidad := round(v_red, 2); unidad := 'hora'; precio := round(p_valor, 2);
                    monto := -round(p_valor * v_red); v_sub := v_sub + monto; RETURN NEXT;
                END IF;
            END IF;
        END IF;
    ELSE
        RAISE EXCEPTION 'Modalidad desconocida: %', p_modalidad;
    END IF;

    -- Horas extra (mensual / diaria): sobre las horas incluidas del mes.
    IF p_modalidad IN ('mensual','diaria') AND coalesce(p_incluidas, 0) > 0 AND coalesce(p_extra, 0) > 0 THEN
        v_incl := CASE WHEN v_parcial THEN p_incluidas * p_dias_fact / p_dias_mes ELSE p_incluidas END;
        v_exc := v_horas - v_incl;
        IF v_exc > 0 THEN
            concepto := 'horas_extra'; cantidad := round(v_exc, 2); unidad := 'hora'; precio := round(p_extra, 2);
            monto := round(p_extra * v_exc); v_sub := v_sub + monto; RETURN NEXT;
        END IF;
    END IF;

    -- Tope: con varias tarifas en el mes, cada tramo tiene su parte del tope.
    v_tope := CASE WHEN coalesce(p_varias_tarifas, FALSE) AND p_dias_fact < p_dias_mes
                   THEN p_tope * p_dias_fact / p_dias_mes ELSE p_tope END;
    IF coalesce(v_tope, 0) > 0 AND v_sub > round(v_tope) THEN
        v_m := round(v_tope) - v_sub;
        concepto := 'tope'; cantidad := 1; unidad := 'mes'; precio := v_m; monto := v_m; RETURN NEXT;
    END IF;
END $$;
REVOKE ALL ON FUNCTION fn_ep_calcular(TEXT, NUMERIC, INTEGER, INTEGER, BOOLEAN, INTEGER, INTEGER, BOOLEAN, INTEGER, TEXT,
                                      NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION fn_ep_calcular(TEXT, NUMERIC, INTEGER, INTEGER, BOOLEAN, INTEGER, INTEGER, BOOLEAN, INTEGER, TEXT,
                                         NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, BOOLEAN) TO authenticated;

-- ############################################################################
-- A + B + C. Construcción del estado de pago
-- ############################################################################
CREATE OR REPLACE FUNCTION fn_ep_construir(p_ep UUID) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_ep estado_pago%ROWTYPE; v_cond contrato_condicion%ROWTYPE;
    v_ini DATE; v_fin DATE; v_dias_mes INTEGER; v_base INTEGER;
    v_seg RECORD; v_l RECORD; v_avisos JSONB := '[]'::jsonb; v_orden INTEGER := 0;
    v_fac NUMERIC; v_txt TEXT; v_regla TEXT; v_glosa TEXT; v_n INTEGER;
BEGIN
    SELECT * INTO v_ep FROM estado_pago WHERE id = p_ep;
    SELECT * INTO v_cond FROM contrato_condicion WHERE contrato_id = v_ep.contrato_id;
    IF NOT FOUND THEN
        v_cond.contrato_id := v_ep.contrato_id; v_cond.descuenta_indisponibilidad := FALSE; v_cond.umbral_horas := 0;
        v_cond.modo_umbral := 'total'; v_cond.codigos_indisponible := ARRAY['M','T','F'];
        v_cond.codigos_facturables := ARRAY['A','C','L']; v_cond.prorratea := TRUE; v_cond.base_dias := 'calendario';
        v_cond.incluye_combustible := TRUE; v_cond.incluye_recobros := TRUE;
        v_avisos := v_avisos || to_jsonb('El contrato no tiene condiciones cargadas: se usó «no descuenta indisponibilidad» y prorrateo por días calendario.'::TEXT);
    END IF;
    v_ini := v_ep.periodo; v_fin := (v_ep.periodo + INTERVAL '1 month - 1 day')::DATE;
    v_dias_mes := v_fin - v_ini + 1;
    v_base := CASE WHEN v_cond.base_dias = '30' THEN 30 ELSE v_dias_mes END;
    v_regla := CASE WHEN NOT v_cond.descuenta_indisponibilidad THEN 'el contrato no descuenta indisponibilidad'
                    WHEN v_cond.umbral_horas = 0 THEN 'el contrato descuenta desde la primera hora'
                    ELSE format('el contrato descuenta desde %s h%s', v_cond.umbral_horas,
                                CASE WHEN v_cond.modo_umbral = 'exceso' THEN ', solo el exceso' ELSE '' END) END;

    DELETE FROM estado_pago_linea WHERE estado_pago_id = p_ep AND automatica;

    -- Día a día de cada equipo del contrato, con su tarifa vigente ese día.
    DROP TABLE IF EXISTS _ep_dia;
    CREATE TEMP TABLE _ep_dia ON COMMIT DROP AS
    WITH eq AS (
        SELECT a.id, a.patente, a.codigo, a.contrato_id FROM activos a
         WHERE a.contrato_id = v_ep.contrato_id
            OR EXISTS (SELECT 1 FROM estado_diario_flota e WHERE e.activo_id = a.id AND e.contrato_id = v_ep.contrato_id
                                                            AND e.fecha BETWEEN v_ini AND v_fin)
            OR EXISTS (SELECT 1 FROM contrato_tarifa t WHERE t.activo_id = a.id AND t.contrato_id = v_ep.contrato_id
                                                         AND t.vigente_desde <= v_fin AND coalesce(t.vigente_hasta, v_fin) >= v_ini)
    )
    SELECT eq.id AS activo_id, eq.patente, eq.codigo, d.d::DATE AS fecha, e.estado_codigo::TEXT AS codigo_dia,
           (e.id IS NULL) AS sin_registro,
           CASE WHEN e.id IS NULL THEN eq.contrato_id ELSE coalesce(e.contrato_id, eq.contrato_id) END AS contrato_dia,
           t.id AS tarifa_id,
           -- [MIG772] Un día no tiene más de 24 h: el exceso es un salto del horómetro.
           least(greatest(coalesce(h.horometro_fin - h.horometro_ini, 0), 0), 24) AS horas_dia,
           greatest(coalesce(h.horometro_fin - h.horometro_ini, 0), 0) AS horas_crudas
      FROM eq
     CROSS JOIN generate_series(v_ini, v_fin, INTERVAL '1 day') d(d)
      LEFT JOIN estado_diario_flota e ON e.activo_id = eq.id AND e.fecha = d.d::DATE
      LEFT JOIN activo_horas_dia h ON h.activo_id = eq.id AND h.fecha = d.d::DATE
      LEFT JOIN LATERAL (
          SELECT t.id FROM contrato_tarifa t
           WHERE t.contrato_id = v_ep.contrato_id AND (t.activo_id = eq.id OR t.activo_id IS NULL)
             AND d.d::DATE BETWEEN t.vigente_desde AND coalesce(t.vigente_hasta, 'infinity'::DATE)
           ORDER BY (t.activo_id IS NULL), t.vigente_desde DESC, t.created_at DESC LIMIT 1
      ) t ON TRUE;

    DELETE FROM _ep_dia WHERE contrato_dia IS DISTINCT FROM v_ep.contrato_id;

    -- Días sin estado diario (el planificador no cerró): aviso, no se cobran.
    FOR v_seg IN SELECT patente, count(*) n FROM _ep_dia WHERE sin_registro AND fecha <= CURRENT_DATE GROUP BY patente ORDER BY patente LOOP
        v_avisos := v_avisos || to_jsonb(format('%s: %s día(s) sin estado diario en el mes; no se cobran. Revise el cierre del planificador.', v_seg.patente, v_seg.n));
    END LOOP;
    -- Días que se cobrarían pero sin tarifa.
    FOR v_seg IN SELECT patente, count(*) n FROM _ep_dia
                  WHERE tarifa_id IS NULL AND (codigo_dia = ANY (v_cond.codigos_facturables) OR codigo_dia = ANY (v_cond.codigos_indisponible))
                  GROUP BY patente ORDER BY patente LOOP
        v_avisos := v_avisos || to_jsonb(format('%s: %s día(s) en contrato SIN tarifa vigente; pida a Comercial cargarla.', v_seg.patente, v_seg.n));
    END LOOP;

    -- [MIG772] Horómetro con salto (más de 24 h en un día): se cobran 24 h y queda el aviso.
    FOR v_seg IN SELECT patente, fecha, horas_crudas FROM _ep_dia
                  WHERE horas_crudas > 24 AND codigo_dia = ANY (v_cond.codigos_facturables) ORDER BY patente, fecha LOOP
        v_avisos := v_avisos || to_jsonb(format('%s: Horómetro con salto: %s h en un día (%s). Se cobraron 24 h; si corresponde cobrar más, agregue un ajuste manual con motivo.',
                                                v_seg.patente, round(v_seg.horas_crudas), to_char(v_seg.fecha, 'DD-MM')));
    END LOOP;
    -- [MIG772] Tarifa que cambia dentro del mes: cada tramo se prorratea por sus días.
    FOR v_seg IN SELECT patente, count(DISTINCT tarifa_id) n FROM _ep_dia WHERE tarifa_id IS NOT NULL
                  GROUP BY activo_id, patente HAVING count(DISTINCT tarifa_id) > 1 ORDER BY patente LOOP
        v_avisos := v_avisos || to_jsonb(format('%s: la tarifa cambió dentro del mes (%s tarifas); cada tramo se cobró por sus días, con el tope y el mínimo de horas prorrateados.',
                                                v_seg.patente, v_seg.n));
    END LOOP;

    -- Un tramo por patente y tarifa (si la tarifa cambia a mitad de mes, son dos tramos).
    FOR v_seg IN
        SELECT d.activo_id, d.patente, d.codigo, d.tarifa_id, t.modalidad, t.valor, t.moneda, t.minimo_horas_mes,
               t.horas_incluidas_mes, t.valor_hora_extra, t.tope_monto,
               (SELECT count(DISTINCT x.tarifa_id) FROM _ep_dia x WHERE x.activo_id = d.activo_id AND x.tarifa_id IS NOT NULL)::INTEGER AS n_tarifas,
               count(*) FILTER (WHERE d.codigo_dia = ANY (v_cond.codigos_facturables) OR d.codigo_dia = ANY (v_cond.codigos_indisponible))::INTEGER AS dias_fact,
               count(*) FILTER (WHERE d.codigo_dia = ANY (v_cond.codigos_indisponible) AND NOT (d.codigo_dia = ANY (v_cond.codigos_facturables)))::INTEGER AS dias_indisp,
               coalesce(sum(d.horas_dia) FILTER (WHERE d.codigo_dia = ANY (v_cond.codigos_facturables)), 0) AS horas,
               (SELECT jsonb_object_agg(c, n) FROM (SELECT x.codigo_dia c, count(*) n FROM _ep_dia x
                                                     WHERE x.activo_id = d.activo_id AND x.tarifa_id = d.tarifa_id AND x.codigo_dia IS NOT NULL
                                                     GROUP BY 1) z) AS dias_codigo,
               to_jsonb(array_agg(d.fecha ORDER BY d.fecha) FILTER (WHERE d.codigo_dia = ANY (v_cond.codigos_indisponible))) AS fechas_indisp,
               min(d.fecha) FILTER (WHERE d.codigo_dia = ANY (v_cond.codigos_facturables) OR d.codigo_dia = ANY (v_cond.codigos_indisponible)) AS desde,
               max(d.fecha) FILTER (WHERE d.codigo_dia = ANY (v_cond.codigos_facturables) OR d.codigo_dia = ANY (v_cond.codigos_indisponible)) AS hasta
          FROM _ep_dia d JOIN contrato_tarifa t ON t.id = d.tarifa_id
         GROUP BY d.activo_id, d.patente, d.codigo, d.tarifa_id, t.modalidad, t.valor, t.moneda, t.minimo_horas_mes,
                  t.horas_incluidas_mes, t.valor_hora_extra, t.tope_monto
         ORDER BY d.patente, min(d.fecha)
    LOOP
        IF v_seg.dias_fact = 0 THEN CONTINUE; END IF;
        IF v_seg.moneda = 'UF' AND v_ep.valor_uf IS NULL THEN
            RAISE EXCEPTION 'Hay tarifas en UF (%): indique el valor de la UF para generar.', v_seg.patente
                USING ERRCODE = '22023';
        END IF;
        v_fac := CASE WHEN v_seg.moneda = 'UF' THEN v_ep.valor_uf ELSE 1 END;
        v_txt := (SELECT string_agg(format('%s día%s %s', n, CASE WHEN n::INT = 1 THEN '' ELSE 's' END, c), ', ' ORDER BY n::INT DESC, c)
                    FROM jsonb_each_text(coalesce(v_seg.dias_codigo, '{}'::jsonb)) AS j(c, n));
        FOR v_l IN SELECT * FROM fn_ep_calcular(
                v_seg.modalidad, v_seg.valor * v_fac, v_dias_mes, v_base, v_cond.prorratea,
                v_seg.dias_fact, v_seg.dias_indisp, v_cond.descuenta_indisponibilidad, v_cond.umbral_horas, v_cond.modo_umbral,
                v_seg.horas, v_seg.minimo_horas_mes, v_seg.horas_incluidas_mes, v_seg.valor_hora_extra * v_fac, v_seg.tope_monto * v_fac,
                v_seg.n_tarifas > 1)
        LOOP
            v_orden := v_orden + 1;
            v_glosa := CASE v_l.concepto
                WHEN 'arriendo' THEN format('Arriendo %s · %s', v_seg.modalidad, coalesce(v_txt, 'sin días'))
                WHEN 'indisponibilidad' THEN format('Indisponibilidad: %s día(s) %s descontados (%s)', v_seg.dias_indisp,
                                                    array_to_string(v_cond.codigos_indisponible, '/'), v_regla)
                WHEN 'minimo_horas' THEN format('Mínimo garantizado: %s h trabajadas de %s h', round(v_seg.horas, 1), v_seg.minimo_horas_mes)
                WHEN 'horas_extra' THEN format('Horas extra sobre %s h incluidas', v_seg.horas_incluidas_mes)
                WHEN 'tope' THEN CASE WHEN v_seg.n_tarifas > 1
                                      THEN format('Tope mensual del contrato, prorrateado a %s día(s) de esta tarifa', v_seg.dias_fact)
                                      ELSE 'Tope mensual del contrato' END
            END;
            INSERT INTO estado_pago_linea (estado_pago_id, activo_id, patente, ceco, concepto, glosa, cantidad, unidad,
                                           precio_unitario, monto, origen, automatica, orden)
            VALUES (p_ep, v_seg.activo_id, v_seg.patente, v_seg.codigo, v_l.concepto, v_glosa, v_l.cantidad, v_l.unidad,
                    v_l.precio, v_l.monto,
                    jsonb_build_object('tarifa_id', v_seg.tarifa_id, 'modalidad', v_seg.modalidad, 'moneda', v_seg.moneda,
                        'valor_origen', v_seg.valor, 'valor_uf', CASE WHEN v_seg.moneda = 'UF' THEN v_ep.valor_uf END,
                        'dias_mes', v_dias_mes, 'base_dias', v_base, 'dias_codigo', coalesce(v_seg.dias_codigo, '{}'::jsonb),
                        'dias_facturables', v_seg.dias_fact, 'dias_indisponibles', v_seg.dias_indisp,
                        'fechas_indisponibles', coalesce(v_seg.fechas_indisp, '[]'::jsonb), 'horas', round(v_seg.horas, 2),
                        'desde', v_seg.desde, 'hasta', v_seg.hasta, 'regla', v_regla,
                        'descuenta', v_cond.descuenta_indisponibilidad, 'umbral_horas', v_cond.umbral_horas,
                        'modo_umbral', v_cond.modo_umbral, 'varias_tarifas', v_seg.n_tarifas > 1),
                    TRUE, v_orden);
        END LOOP;
    END LOOP;

    -- Combustible vendido a terceros del contrato (salida_externa por patente autorizada + salida_venta por alias).
    IF v_cond.incluye_combustible THEN
        FOR v_seg IN
            WITH mov AS (
                SELECT k.id, (k.fecha_movimiento AT TIME ZONE 'America/Santiago')::DATE AS fecha, k.litros_salida AS litros,
                       upper(coalesce(v.patente, k.cliente_nombre_manual, 'VENTA')) AS patente
                  FROM combustible_kardex_valorizado k
                  LEFT JOIN vehiculos_autorizados_externos v ON v.id = k.vehiculo_externo_id
                 WHERE k.anulado_at IS NULL AND coalesce(k.litros_salida, 0) > 0
                   AND (k.fecha_movimiento AT TIME ZONE 'America/Santiago')::DATE BETWEEN v_ini AND v_fin
                   AND ((k.tipo_movimiento = 'salida_externa' AND v.contrato_id = v_ep.contrato_id)
                     OR (k.tipo_movimiento = 'salida_venta' AND v_cond.alias_combustible IS NOT NULL
                         AND lower(btrim(k.cliente_nombre_manual)) = lower(btrim(v_cond.alias_combustible))))
            ), con_precio AS (
                SELECT m.*, (SELECT p.precio_clp_lt FROM precios_venta_combustible p
                              WHERE (p.contrato_id = v_ep.contrato_id
                                     OR (v_cond.alias_combustible IS NOT NULL
                                         AND lower(btrim(p.empresa_externa)) = lower(btrim(v_cond.alias_combustible))))
                                AND (p.vigente_desde AT TIME ZONE 'America/Santiago')::DATE <= m.fecha
                                AND (p.vigente_hasta IS NULL OR (p.vigente_hasta AT TIME ZONE 'America/Santiago')::DATE >= m.fecha)
                              ORDER BY (p.contrato_id = v_ep.contrato_id) DESC NULLS LAST, p.vigente_desde DESC LIMIT 1) AS precio
                  FROM mov m
            )
            SELECT patente, precio, sum(litros) AS litros, count(*) AS n, jsonb_agg(id) AS ids
              FROM con_precio GROUP BY patente, precio ORDER BY patente
        LOOP
            v_orden := v_orden + 1;
            IF v_seg.precio IS NULL THEN
                v_avisos := v_avisos || to_jsonb(format('Combustible %s: %s L sin precio de venta vigente (cárguelo en Comercial → Precios combustible).',
                                                        v_seg.patente, round(v_seg.litros, 1)));
            END IF;
            INSERT INTO estado_pago_linea (estado_pago_id, patente, concepto, glosa, cantidad, unidad, precio_unitario, monto,
                                           origen, automatica, orden)
            VALUES (p_ep, v_seg.patente, 'combustible',
                    format('Combustible diésel · %s despacho(s)%s', v_seg.n, CASE WHEN v_seg.precio IS NULL THEN ' · SIN PRECIO' ELSE '' END),
                    round(v_seg.litros, 2), 'L', coalesce(v_seg.precio, 0), round(coalesce(v_seg.precio, 0) * v_seg.litros),
                    jsonb_build_object('kardex_ids', v_seg.ids, 'sin_precio', v_seg.precio IS NULL), TRUE, v_orden);
        END LOOP;
    END IF;

    -- Recobros emitidos en el mes (informe de recepción con doble firma, MIG576): monto cobrable neto.
    IF v_cond.incluye_recobros THEN
        FOR v_seg IN
            SELECT i.id, i.folio, i.total_cobrable_cliente AS monto, a.id AS activo_id, a.patente, a.codigo
              FROM informes_recepcion i LEFT JOIN activos a ON a.id = i.activo_id
             WHERE i.estado::TEXT = 'emitido' AND i.contrato_id = v_ep.contrato_id
               AND coalesce(i.total_cobrable_cliente, 0) > 0
               AND (i.emitido_en AT TIME ZONE 'America/Santiago')::DATE BETWEEN v_ini AND v_fin
             ORDER BY i.emitido_en
        LOOP
            v_orden := v_orden + 1;
            INSERT INTO estado_pago_linea (estado_pago_id, activo_id, patente, ceco, concepto, glosa, cantidad, unidad,
                                           precio_unitario, monto, origen, automatica, orden)
            VALUES (p_ep, v_seg.activo_id, v_seg.patente, v_seg.codigo, 'recobro',
                    format('Recobro por daños · informe %s', coalesce(v_seg.folio, '—')), 1, 'un', v_seg.monto, round(v_seg.monto),
                    jsonb_build_object('informe_recepcion_id', v_seg.id, 'folio', v_seg.folio), TRUE, v_orden);
        END LOOP;
    END IF;

    -- Los ajustes manuales quedan al final.
    UPDATE estado_pago_linea SET orden = 1000 + orden WHERE estado_pago_id = p_ep AND NOT automatica AND orden < 1000;

    IF v_cond.cod_aux IS NULL THEN
        v_avisos := v_avisos || to_jsonb('El contrato no tiene cliente Softland (cod. auxiliar): no se podrá exportar el archivo de carga.'::TEXT);
    END IF;
    SELECT count(*) INTO v_n FROM estado_pago_linea WHERE estado_pago_id = p_ep;
    IF v_n = 0 THEN
        v_avisos := v_avisos || to_jsonb('No hay nada que cobrar en el mes con las tarifas y estados diarios actuales.'::TEXT);
    END IF;

    UPDATE estado_pago
       SET avisos = v_avisos, cod_aux = v_cond.cod_aux,
           cliente_nombre = coalesce((SELECT nombre FROM softland_auxiliar WHERE cod_aux = v_cond.cod_aux),
                                     (SELECT cliente FROM contratos WHERE id = v_ep.contrato_id)),
           generado_at = NOW(), generado_por = auth.uid()
     WHERE id = p_ep;
    PERFORM fn_ep_totales(p_ep);
    DROP TABLE IF EXISTS _ep_dia;
END $$;
REVOKE ALL ON FUNCTION fn_ep_construir(UUID) FROM PUBLIC, anon, authenticated;

-- ─── A. Condiciones del contrato: L por defecto y no se resetean los códigos ───
CREATE OR REPLACE FUNCTION rpc_contrato_condicion_guardar(p_contrato_id UUID, p JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_antes JSONB; v_despues JSONB;
BEGIN
    IF NOT fn_tarifas_puede_editar() THEN
        RAISE EXCEPTION 'Solo Comercial puede cambiar las condiciones del contrato.' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM contratos WHERE id = p_contrato_id) THEN
        RAISE EXCEPTION 'Contrato inexistente.' USING ERRCODE = '22023';
    END IF;
    IF nullif(p->>'cod_aux', '') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM softland_auxiliar WHERE cod_aux = p->>'cod_aux') THEN
        RAISE EXCEPTION 'El cliente Softland % no existe.', p->>'cod_aux' USING ERRCODE = '22023';
    END IF;
    IF coalesce(nullif(p->>'regla_uf', ''), 'ultimo_dia') NOT IN ('ultimo_dia','primer_dia','dia_generacion') THEN
        RAISE EXCEPTION 'Regla de UF inválida.' USING ERRCODE = '22023';
    END IF;
    -- [MIG772] Códigos de día: una letra cada uno; al menos un código que se cobra.
    IF (jsonb_typeof(p->'codigos_facturables') = 'array'
        AND (jsonb_array_length(p->'codigos_facturables') = 0
             OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p->'codigos_facturables') x WHERE upper(btrim(x)) !~ '^[A-Z]$')))
       OR (jsonb_typeof(p->'codigos_indisponible') = 'array'
           AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(p->'codigos_indisponible') x WHERE upper(btrim(x)) !~ '^[A-Z]$')) THEN
        RAISE EXCEPTION 'Códigos de día inválidos (una letra cada uno; al menos un código que se cobra).' USING ERRCODE = '22023';
    END IF;
    SELECT to_jsonb(k) INTO v_antes FROM contrato_condicion k WHERE contrato_id = p_contrato_id;
    INSERT INTO contrato_condicion AS k (contrato_id, cod_aux, descuenta_indisponibilidad, umbral_horas, modo_umbral,
        codigos_indisponible, codigos_facturables, prorratea, base_dias, incluye_combustible, alias_combustible,
        incluye_recobros, contacto_nombre, contacto_email, notas, regla_uf, actualizado_por, actualizado_at)
    VALUES (p_contrato_id, nullif(p->>'cod_aux', ''), coalesce((p->>'descuenta_indisponibilidad')::BOOLEAN, FALSE),
        coalesce((p->>'umbral_horas')::INTEGER, 0), coalesce(nullif(p->>'modo_umbral', ''), 'total'),
        -- [MIG772] Sin códigos en el pedido se conservan los del contrato (antes volvían al valor por defecto).
        coalesce((SELECT array_agg(DISTINCT upper(btrim(x))) FROM jsonb_array_elements_text(
                     CASE WHEN jsonb_typeof(p->'codigos_indisponible') = 'array' THEN p->'codigos_indisponible' END) x),
                 (SELECT codigos_indisponible FROM contrato_condicion WHERE contrato_id = p_contrato_id), ARRAY['M','T','F']),
        coalesce((SELECT array_agg(DISTINCT upper(btrim(x))) FROM jsonb_array_elements_text(
                     CASE WHEN jsonb_typeof(p->'codigos_facturables') = 'array' THEN p->'codigos_facturables' END) x),
                 (SELECT codigos_facturables FROM contrato_condicion WHERE contrato_id = p_contrato_id), ARRAY['A','C','L']),
        coalesce((p->>'prorratea')::BOOLEAN, TRUE), coalesce(nullif(p->>'base_dias', ''), 'calendario'),
        coalesce((p->>'incluye_combustible')::BOOLEAN, TRUE), nullif(btrim(p->>'alias_combustible'), ''),
        coalesce((p->>'incluye_recobros')::BOOLEAN, TRUE), nullif(btrim(p->>'contacto_nombre'), ''),
        nullif(lower(btrim(p->>'contacto_email')), ''), nullif(btrim(p->>'notas'), ''),
        coalesce(nullif(p->>'regla_uf', ''), 'ultimo_dia'), auth.uid(), NOW())
    ON CONFLICT (contrato_id) DO UPDATE SET
        cod_aux = EXCLUDED.cod_aux, descuenta_indisponibilidad = EXCLUDED.descuenta_indisponibilidad,
        umbral_horas = EXCLUDED.umbral_horas, modo_umbral = EXCLUDED.modo_umbral,
        codigos_indisponible = EXCLUDED.codigos_indisponible, codigos_facturables = EXCLUDED.codigos_facturables,
        prorratea = EXCLUDED.prorratea, base_dias = EXCLUDED.base_dias, incluye_combustible = EXCLUDED.incluye_combustible,
        alias_combustible = EXCLUDED.alias_combustible, incluye_recobros = EXCLUDED.incluye_recobros,
        contacto_nombre = EXCLUDED.contacto_nombre, contacto_email = EXCLUDED.contacto_email, notas = EXCLUDED.notas,
        regla_uf = EXCLUDED.regla_uf, actualizado_por = auth.uid(), actualizado_at = NOW();
    SELECT to_jsonb(k) INTO v_despues FROM contrato_condicion k WHERE contrato_id = p_contrato_id;
    IF v_antes IS DISTINCT FROM v_despues THEN
        INSERT INTO contrato_condicion_historial (contrato_id, antes, despues) VALUES (p_contrato_id, v_antes, v_despues);
    END IF;
    RETURN jsonb_build_object('ok', TRUE);
END $$;
REVOKE ALL ON FUNCTION rpc_contrato_condicion_guardar(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_contrato_condicion_guardar(UUID, JSONB) TO authenticated;

-- ─── A. Resultado por equipo: utilización con los códigos del contrato ─────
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
    -- [MIG772] Días cobrables = los códigos que cobra el contrato del día
    -- (contrato_condicion.codigos_facturables; por defecto A, C y L-Leasing).
    dia AS (
        SELECT e.activo_id,
               count(*) FILTER (WHERE e.estado_codigo::TEXT = ANY (coalesce(k.codigos_facturables, ARRAY['A','C','L']))) AS cobrables,
               count(*) FILTER (WHERE e.estado_codigo NOT IN ('S','V'))      AS disponibles
          FROM estado_diario_flota e LEFT JOIN contrato_condicion k ON k.contrato_id = e.contrato_id
         WHERE e.fecha BETWEEN v_ini AND v_fin GROUP BY e.activo_id
    ),
    ctr_eq AS (   -- contrato del mes = el de más días cobrables; si no, el del equipo
        SELECT DISTINCT ON (activo_id) activo_id, contrato_id
          FROM (SELECT e.activo_id, e.contrato_id, count(*) AS n
                  FROM estado_diario_flota e LEFT JOIN contrato_condicion k ON k.contrato_id = e.contrato_id
                 WHERE e.fecha BETWEEN v_ini AND v_fin AND e.contrato_id IS NOT NULL
                   AND e.estado_codigo::TEXT = ANY (coalesce(k.codigos_facturables, ARRAY['A','C','L']))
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

-- ─── A + C. Fuga de ingresos: L cobrable y máximo 24 h por día ─────────────
CREATE OR REPLACE FUNCTION rpc_estado_pago_fuga(p_periodo DATE)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_per DATE := date_trunc('month', p_periodo)::DATE; v_fin DATE; v_out JSONB;
BEGIN
    IF NOT fn_estado_pago_puede_ver() THEN
        RAISE EXCEPTION 'Sin permiso para ver los estados de pago.' USING ERRCODE = '42501';
    END IF;
    v_fin := (v_per + INTERVAL '1 month - 1 day')::DATE;
    WITH ep AS (
        SELECT e.id, e.contrato_id, c.codigo AS contrato, e.estado, e.valor_uf,
               coalesce(k.descuenta_indisponibilidad, FALSE) AS descuenta, coalesce(k.umbral_horas, 0) AS umbral,
               coalesce(k.codigos_indisponible, ARRAY['M','T','F']) AS cod_ind,
               coalesce(k.codigos_facturables, ARRAY['A','C','L']) AS cod_fac,
               coalesce(k.prorratea, TRUE) AS prorratea, coalesce(k.base_dias, 'calendario') AS base_dias
          FROM estado_pago e JOIN contratos c ON c.id = e.contrato_id
          LEFT JOIN contrato_condicion k ON k.contrato_id = e.contrato_id
         WHERE e.periodo = v_per AND e.estado <> 'anulado'
    ), lin AS (
        SELECT l.estado_pago_id AS ep_id, l.activo_id,
               (array_agg(l.origen->>'tarifa_id' ORDER BY l.orden) FILTER (WHERE l.concepto = 'arriendo'))[1] AS tarifa_id,
               max((l.origen->>'dias_facturables')::INTEGER) FILTER (WHERE l.concepto = 'arriendo') AS dias_fact,
               max((l.origen->>'dias_mes')::INTEGER) FILTER (WHERE l.concepto = 'arriendo') AS dias_mes,
               coalesce(sum(l.cantidad) FILTER (WHERE l.concepto = 'horas_extra'), 0) AS h_extra,
               coalesce(sum(l.cantidad) FILTER (WHERE l.concepto = 'arriendo' AND l.unidad = 'hora'), 0) AS h_arr,
               coalesce(sum(l.cantidad) FILTER (WHERE l.concepto = 'minimo_horas'), 0) AS h_min,
               bool_or(l.concepto = 'indisponibilidad') AS con_indisp,
               coalesce(sum(l.monto) FILTER (WHERE l.concepto = 'ajuste' AND l.monto > 0), 0) AS aj_pos,
               coalesce(sum(l.monto) FILTER (WHERE l.concepto = 'ajuste' AND l.monto < 0), 0) AS aj_neg
          FROM estado_pago_linea l JOIN ep ON ep.id = l.estado_pago_id
         WHERE l.activo_id IS NOT NULL
         GROUP BY l.estado_pago_id, l.activo_id
    ), eqs AS (
        SELECT DISTINCT ep.id AS ep_id, d.activo_id
          FROM ep JOIN estado_diario_flota d ON d.contrato_id = ep.contrato_id AND d.fecha BETWEEN v_per AND v_fin
         WHERE d.estado_codigo::TEXT = ANY (ep.cod_fac)
        UNION
        SELECT ep_id, activo_id FROM lin
    ), med AS (
        SELECT q.ep_id, q.activo_id,
               -- [MIG772] Máximo 24 h por día (un salto del horómetro no es trabajo).
               coalesce((SELECT sum(least(greatest(coalesce(h.horometro_fin - h.horometro_ini, 0), 0), 24))
                           FROM activo_horas_dia h
                           LEFT JOIN estado_diario_flota d ON d.activo_id = h.activo_id AND d.fecha = h.fecha
                          WHERE h.activo_id = q.activo_id AND h.fecha BETWEEN v_per AND v_fin
                            AND (d.contrato_id = ep.contrato_id OR d.contrato_id IS NULL)), 0) AS horas_gps,
               (SELECT count(*) FROM estado_diario_flota d
                 WHERE d.activo_id = q.activo_id AND d.contrato_id = ep.contrato_id AND d.fecha BETWEEN v_per AND v_fin
                   AND d.estado_codigo::TEXT = ANY (ep.cod_ind) AND NOT (d.estado_codigo::TEXT = ANY (ep.cod_fac)))::INTEGER AS dias_ind,
               (SELECT count(*) FROM estado_diario_flota d
                 WHERE d.activo_id = q.activo_id AND d.contrato_id = ep.contrato_id AND d.fecha BETWEEN v_per AND v_fin
                   AND d.estado_codigo::TEXT = ANY (ep.cod_fac))::INTEGER AS dias_fac_reales
          FROM eqs q JOIN ep ON ep.id = q.ep_id
    ), x AS (
        SELECT m.ep_id, m.activo_id, m.horas_gps, m.dias_ind, m.dias_fac_reales,
               ep.contrato, ep.estado, ep.descuenta, ep.umbral, ep.prorratea, ep.base_dias,
               a.patente, a.codigo, (l.activo_id IS NOT NULL) AS tiene_linea,
               coalesce(l.dias_fact, 0) AS dias_fact, coalesce(l.dias_mes, v_fin - v_per + 1) AS dias_mes,
               coalesce(l.h_extra, 0) AS h_extra, coalesce(l.h_arr, 0) AS h_arr, coalesce(l.h_min, 0) AS h_min,
               coalesce(l.con_indisp, FALSE) AS con_indisp, coalesce(l.aj_pos, 0) AS aj_pos, coalesce(l.aj_neg, 0) AS aj_neg,
               t.modalidad, t.valor, t.horas_incluidas_mes AS incl, t.valor_hora_extra AS v_extra,
               CASE WHEN t.moneda = 'UF' THEN ep.valor_uf ELSE 1 END AS fac
          FROM med m JOIN ep ON ep.id = m.ep_id
          JOIN activos a ON a.id = m.activo_id
          LEFT JOIN lin l ON l.ep_id = m.ep_id AND l.activo_id = m.activo_id
          LEFT JOIN contrato_tarifa t ON t.id = nullif(l.tarifa_id, '')::UUID
    ), y AS (
        SELECT x.*,
               CASE WHEN x.prorratea AND x.dias_fact > 0 AND x.dias_fact < x.dias_mes
                    THEN coalesce(x.incl, 0) * x.dias_fact / x.dias_mes ELSE coalesce(x.incl, 0) END AS incl_p
          FROM x
    ), alertas AS (
        SELECT y.ep_id, y.contrato, y.estado, y.patente, y.codigo, 'horas_extra_sin_cobrar' AS tipo, 'no_cobrado' AS sentido,
               round(y.horas_gps - y.incl_p - y.h_extra, 1) AS horas, NULL::INTEGER AS dias,
               round((y.horas_gps - y.incl_p - y.h_extra) * y.v_extra * y.fac) AS monto_estimado,
               format('GPS %s h en el mes; incluidas %s h; cobradas %s h extra%s', round(y.horas_gps, 1), round(y.incl_p, 1),
                      round(y.h_extra, 1), CASE WHEN y.v_extra IS NULL THEN ' (la tarifa no tiene valor de hora extra)' ELSE '' END) AS detalle
          FROM y
         WHERE y.modalidad IN ('mensual','diaria') AND coalesce(y.incl, 0) > 0
           AND y.horas_gps - y.incl_p - y.h_extra > 1 AND y.aj_pos = 0
        UNION ALL
        SELECT y.ep_id, y.contrato, y.estado, y.patente, y.codigo, 'horas_sin_cobrar', 'no_cobrado',
               round(y.horas_gps - y.h_arr - y.h_min, 1), NULL,
               round((y.horas_gps - y.h_arr - y.h_min) * y.valor * y.fac),
               format('GPS %s h en el mes; cobradas %s h (%s trabajadas + %s de mínimo)', round(y.horas_gps, 1),
                      round(y.h_arr + y.h_min, 1), round(y.h_arr, 1), round(y.h_min, 1))
          FROM y
         WHERE y.modalidad = 'horaria' AND y.horas_gps - y.h_arr - y.h_min > 1 AND y.aj_pos = 0
        UNION ALL
        SELECT y.ep_id, y.contrato, y.estado, y.patente, y.codigo, 'indisponibilidad_sin_descuento', 'cobrado_de_mas',
               NULL, y.dias_ind,
               -round(y.dias_ind * CASE WHEN y.modalidad = 'mensual'
                                        THEN y.valor / CASE WHEN y.base_dias = '30' THEN 30 ELSE y.dias_mes END
                                        ELSE y.valor END * y.fac),
               format('%s día(s) M/T/F que el contrato descuenta (desde %s h) y el estado de pago cobra completos', y.dias_ind, y.umbral)
          FROM y
         WHERE y.descuenta AND y.modalidad IN ('mensual','diaria') AND y.dias_ind > 0 AND y.dias_ind * 24 >= y.umbral
           AND NOT y.con_indisp AND y.aj_neg = 0
        UNION ALL
        SELECT y.ep_id, y.contrato, y.estado, y.patente, y.codigo, 'equipo_sin_cobro', 'no_cobrado',
               round(y.horas_gps, 1), y.dias_fac_reales, NULL,
               format('%s día(s) en contrato y %s h GPS sin línea en el estado de pago (¿falta la tarifa?)',
                      y.dias_fac_reales, round(y.horas_gps, 1))
          FROM y
         WHERE NOT y.tiene_linea AND y.dias_fac_reales > 0
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object(
               'estado_pago_id', ep_id, 'contrato', contrato, 'estado', estado, 'patente', patente, 'codigo', codigo,
               'tipo', tipo, 'sentido', sentido, 'horas', horas, 'dias', dias, 'monto_estimado', monto_estimado, 'detalle', detalle)
               ORDER BY sentido DESC, abs(coalesce(monto_estimado, 0)) DESC, contrato, patente), '[]'::jsonb)
      INTO v_out FROM alertas;
    RETURN jsonb_build_object('periodo', v_per, 'tolerancia_horas', 1, 'alertas', v_out);
END $$;
REVOKE ALL ON FUNCTION rpc_estado_pago_fuga(DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_estado_pago_fuga(DATE) TO authenticated;

-- ############################################################################
-- E. UF: rechaza saltos de más de 1 % y no reescribe una fecha ya cargada
-- ############################################################################
CREATE OR REPLACE FUNCTION fn_indicador_procesar()
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    r RECORD; s RECORD; v_j JSONB; v_n INTEGER; v_err TEXT; v_out JSONB := '[]'::jsonb;
    v_prev NUMERIC; v_act NUMERIC; v_rech JSONB; v_conf JSONB;
    v_fuente CONSTANT TEXT := 'mindicador.cl (valor del Banco Central de Chile)';
BEGIN
    FOR r IN
        SELECT l.id, l.creada_at, h.status_code, h.content, h.timed_out, h.error_msg
          FROM indicador_llamada l
          LEFT JOIN net._http_response h ON h.id = l.request_id
         WHERE l.estado = 'pendiente'
         ORDER BY l.id
    LOOP
        IF r.status_code IS NULL AND NOT coalesce(r.timed_out, FALSE) AND r.error_msg IS NULL THEN
            -- pg_net borra las respuestas a las 6 h: pasado eso se da por perdida.
            IF r.creada_at < NOW() - INTERVAL '6 hours' THEN
                UPDATE indicador_llamada SET estado = 'error', procesada_at = NOW(),
                       resultado = jsonb_build_object('error', 'sin respuesta') WHERE id = r.id;
            END IF;
            CONTINUE;
        END IF;
        BEGIN
            IF r.status_code IS DISTINCT FROM 200 THEN
                RAISE EXCEPTION 'HTTP % %', r.status_code,
                    left(coalesce(r.error_msg, CASE WHEN r.timed_out THEN 'timeout' END, r.content, ''), 300);
            END IF;
            v_j := r.content::JSONB;
            IF v_j->>'codigo' IS DISTINCT FROM 'uf' OR jsonb_typeof(v_j->'serie') <> 'array' THEN
                RAISE EXCEPTION 'Respuesta inesperada: %', left(r.content, 200);
            END IF;
            v_n := 0; v_rech := '[]'::jsonb; v_conf := '[]'::jsonb;
            -- Día por día, del más antiguo al más nuevo: cada valor se compara con
            -- el del día anterior (ya cargado o aceptado en esta misma respuesta).
            -- La fecha viene como medianoche de Chile en UTC (03:00Z o 04:00Z); +2 h evita el borde del cambio de hora.
            FOR s IN
                SELECT DISTINCT ON (f) f AS fecha, v AS valor FROM (
                    SELECT (((x->>'fecha')::TIMESTAMPTZ AT TIME ZONE 'America/Santiago') + INTERVAL '2 hours')::DATE AS f,
                           round((x->>'valor')::NUMERIC, 2) AS v
                      FROM jsonb_array_elements(v_j->'serie') x
                     WHERE (x->>'valor')::NUMERIC BETWEEN 10000 AND 200000) z
                 ORDER BY f
            LOOP
                SELECT valor INTO v_act FROM indicador_valor WHERE codigo = 'uf' AND fecha = s.fecha;
                IF FOUND THEN
                    IF round(v_act, 2) IS DISTINCT FROM s.valor THEN
                        -- Ya cargada con otro valor: no se reescribe sin revisión.
                        INSERT INTO indicador_conflicto (codigo, fecha, motivo, valor_actual, valor_nuevo, fuente, llamada_id)
                        VALUES ('uf', s.fecha, 'distinto', v_act, s.valor, v_fuente, r.id)
                        ON CONFLICT (codigo, fecha, valor_nuevo) WHERE revisado_at IS NULL DO NOTHING;
                        v_conf := v_conf || jsonb_build_object('fecha', s.fecha, 'cargado', v_act, 'nuevo', s.valor);
                    END IF;
                    CONTINUE;
                END IF;
                -- Día anterior: el último valor cargado hasta 7 días antes.
                SELECT valor INTO v_prev FROM indicador_valor
                 WHERE codigo = 'uf' AND fecha < s.fecha AND fecha >= s.fecha - 7 ORDER BY fecha DESC LIMIT 1;
                IF v_prev IS NOT NULL AND abs(s.valor - v_prev) > v_prev * 0.01 THEN
                    INSERT INTO indicador_conflicto (codigo, fecha, motivo, valor_actual, valor_nuevo, fuente, llamada_id)
                    VALUES ('uf', s.fecha, 'salto', v_prev, s.valor, v_fuente, r.id)
                    ON CONFLICT (codigo, fecha, valor_nuevo) WHERE revisado_at IS NULL DO NOTHING;
                    v_rech := v_rech || jsonb_build_object('fecha', s.fecha, 'valor', s.valor, 'anterior', v_prev);
                    CONTINUE;
                END IF;
                INSERT INTO indicador_valor (codigo, fecha, valor, fuente) VALUES ('uf', s.fecha, s.valor, v_fuente);
                v_n := v_n + 1;
            END LOOP;
            UPDATE indicador_llamada
               SET estado = CASE WHEN jsonb_array_length(v_rech) > 0 THEN 'error' ELSE 'ok' END, procesada_at = NOW(),
                   resultado = jsonb_strip_nulls(jsonb_build_object(
                       'filas_nuevas', v_n,
                       'error', CASE WHEN jsonb_array_length(v_rech) > 0
                                     THEN format('%s valor(es) con salto de más de 1 %% respecto del día anterior: no se aplicaron', jsonb_array_length(v_rech)) END,
                       'rechazados', CASE WHEN jsonb_array_length(v_rech) > 0 THEN v_rech END,
                       'conflictos', CASE WHEN jsonb_array_length(v_conf) > 0 THEN v_conf END))
             WHERE id = r.id;
            v_out := v_out || jsonb_build_object('id', r.id, 'filas', v_n, 'rechazados', jsonb_array_length(v_rech),
                                                 'conflictos', jsonb_array_length(v_conf));
        EXCEPTION WHEN OTHERS THEN
            GET STACKED DIAGNOSTICS v_err = MESSAGE_TEXT;
            UPDATE indicador_llamada SET estado = 'error', procesada_at = NOW(),
                   resultado = jsonb_build_object('error', left(v_err, 500)) WHERE id = r.id;
            v_out := v_out || jsonb_build_object('id', r.id, 'error', left(v_err, 200));
        END;
    END LOOP;
    DELETE FROM indicador_llamada WHERE creada_at < NOW() - INTERVAL '90 days';
    RETURN v_out;
END $$;
REVOKE ALL ON FUNCTION fn_indicador_procesar() FROM PUBLIC, anon, authenticated;

-- Revisión de un conflicto de UF: aplicar el valor nuevo o descartarlo, con motivo.
CREATE OR REPLACE FUNCTION rpc_indicador_conflicto_resolver(p_id BIGINT, p_aplicar BOOLEAN, p_motivo TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c indicador_conflicto%ROWTYPE;
BEGIN
    IF NOT fn_estado_pago_puede_gestionar() THEN
        RAISE EXCEPTION 'Sin permiso para revisar la UF.' USING ERRCODE = '42501';
    END IF;
    IF length(btrim(coalesce(p_motivo, ''))) < 5 THEN
        RAISE EXCEPTION 'Escriba el motivo (queda en el historial).' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO c FROM indicador_conflicto WHERE id = p_id FOR UPDATE;
    IF NOT FOUND OR c.revisado_at IS NOT NULL THEN
        RAISE EXCEPTION 'Conflicto inexistente o ya revisado.' USING ERRCODE = '22023';
    END IF;
    IF p_aplicar THEN
        INSERT INTO indicador_valor AS iv (codigo, fecha, valor, fuente)
        VALUES (c.codigo, c.fecha, c.valor_nuevo, left(coalesce(c.fuente, 'revisión') || ' · revisado: ' || btrim(p_motivo), 300))
        ON CONFLICT (codigo, fecha) DO UPDATE SET valor = EXCLUDED.valor, fuente = EXCLUDED.fuente, cargado_at = NOW();
    END IF;
    UPDATE indicador_conflicto
       SET revisado_por = auth.uid(), revisado_at = NOW(), decision = CASE WHEN p_aplicar THEN 'aplicar' ELSE 'descartar' END,
           decision_motivo = left(btrim(p_motivo), 300)
     WHERE id = p_id;
    RETURN jsonb_build_object('ok', TRUE, 'aplicado', p_aplicar);
END $$;
REVOKE ALL ON FUNCTION rpc_indicador_conflicto_resolver(BIGINT, BOOLEAN, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_indicador_conflicto_resolver(BIGINT, BOOLEAN, TEXT) TO authenticated;

-- ############################################################################
-- F. Link público del estado de pago
-- ############################################################################
CREATE OR REPLACE FUNCTION rpc_estado_pago_publico(p_token TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v estado_pago%ROWTYPE; v_c contratos%ROWTYPE;
BEGIN
    v := fn_ep_por_token(p_token);
    IF v.id IS NULL THEN RETURN jsonb_build_object('ok', FALSE, 'motivo', 'no_existe'); END IF;
    IF v.estado = 'anulado' THEN RETURN jsonb_build_object('ok', FALSE, 'motivo', 'revocado'); END IF;
    -- [MIG772] Respondido: el cliente puede volver a verlo 30 días; después el link vence.
    IF v.estado <> 'enviado' AND v.respondido_at IS NOT NULL AND v.respondido_at < NOW() - INTERVAL '30 days' THEN
        RETURN jsonb_build_object('ok', FALSE, 'motivo', 'vencido');
    END IF;
    IF v.estado = 'enviado' AND v.token_vence < NOW() THEN RETURN jsonb_build_object('ok', FALSE, 'motivo', 'vencido'); END IF;
    SELECT * INTO v_c FROM contratos WHERE id = v.contrato_id;
    IF v.estado = 'enviado' THEN
        UPDATE estado_pago SET visto_veces = visto_veces + 1, visto_at = NOW() WHERE id = v.id;
        IF v.visto_veces = 0 THEN PERFORM fn_ep_evento(v.id, 'visto', 'El cliente abrió el link', 'cliente'); END IF;
    END IF;
    RETURN jsonb_build_object(
        'ok', TRUE, 'estado', v.estado, 'periodo', v.periodo, 'cliente', coalesce(v.cliente_nombre, v_c.cliente),
        'contrato', v_c.codigo, 'contrato_nombre', v_c.nombre, 'valor_uf', v.valor_uf, 'valor_uf_fecha', v.valor_uf_fecha,
        'neto', v.neto, 'iva', v.iva, 'total', v.total, 'vence', v.token_vence,
        'pide', fn_ep_regla_json(v.cod_aux) - 'configurada' - 'tipo_oc' - 'tipo_hes' - 'tipo_contrato',
        'referencias', (SELECT coalesce(jsonb_agg(x - 'origen' - 'ingresado_nombre'), '[]'::jsonb)
                          FROM jsonb_array_elements(fn_ep_referencias_json(v.id, FALSE)) x),
        'respuesta', CASE WHEN v.respondido_at IS NOT NULL THEN jsonb_build_object(
            'estado', v.estado, 'nombre', v.respuesta_nombre, 'comentario', v.respuesta_comentario, 'at', v.respondido_at) END,
        'lineas', coalesce((SELECT jsonb_agg(jsonb_build_object(
                'patente', l.patente, 'concepto', l.concepto, 'glosa', l.glosa, 'cantidad', l.cantidad, 'unidad', l.unidad,
                'precio_unitario', l.precio_unitario, 'monto', l.monto, 'motivo', l.motivo,
                'desde', l.origen->>'desde', 'hasta', l.origen->>'hasta',
                'dias_codigo', l.origen->'dias_codigo', 'fechas_indisponibles', l.origen->'fechas_indisponibles')
                ORDER BY l.patente NULLS LAST, l.orden)
              FROM estado_pago_linea l WHERE l.estado_pago_id = v.id), '[]'::jsonb)
    );
END $$;
REVOKE ALL ON FUNCTION rpc_estado_pago_publico(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rpc_estado_pago_publico(TEXT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION fn_ep_ref_insertar(p_ep UUID, p JSONB, p_origen TEXT, p_nombre TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_tipo TEXT := upper(btrim(coalesce(p->>'tipo', ''))); v_num TEXT := btrim(coalesce(p->>'numero', ''));
    v_pos TEXT := nullif(btrim(coalesce(p->>'posicion', '')), ''); v_fecha DATE; v_pat TEXT[]; v_malas TEXT[]; v_id UUID;
    v_prev estado_pago_referencia%ROWTYPE;
BEGIN
    IF v_tipo NOT IN ('OC','HES','CONTRATO') THEN RAISE EXCEPTION 'Tipo de referencia inválido.' USING ERRCODE = '22023'; END IF;
    IF v_num !~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,39}$' THEN
        RAISE EXCEPTION 'N° de % inválido (letras, números, punto, guion o barra; máx. 40).', v_tipo USING ERRCODE = '22023';
    END IF;
    IF v_pos IS NOT NULL AND v_pos !~ '^[A-Za-z0-9._/-]{1,20}$' THEN
        RAISE EXCEPTION 'Posición inválida (máx. 20 caracteres).' USING ERRCODE = '22023';
    END IF;
    BEGIN v_fecha := (p->>'fecha')::DATE; EXCEPTION WHEN OTHERS THEN v_fecha := NULL; END;
    IF v_fecha IS NULL OR v_fecha < CURRENT_DATE - 730 OR v_fecha > CURRENT_DATE + 60 THEN
        RAISE EXCEPTION 'Falta la fecha de la % (o está fuera de rango).', v_tipo USING ERRCODE = '22023';
    END IF;
    SELECT coalesce(array_agg(DISTINCT fn_ep_norm_patente(x)) FILTER (WHERE fn_ep_norm_patente(x) IS NOT NULL), '{}')
      INTO v_pat FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p->'patentes') = 'array' THEN p->'patentes' ELSE '[]'::jsonb END) x;
    IF cardinality(v_pat) > 0 AND v_tipo <> 'HES' THEN v_pat := '{}'; END IF;
    SELECT array_agg(x) INTO v_malas FROM unnest(v_pat) x
     WHERE NOT EXISTS (SELECT 1 FROM estado_pago_linea l WHERE l.estado_pago_id = p_ep AND fn_ep_norm_patente(l.patente) = x);
    IF v_malas IS NOT NULL THEN
        RAISE EXCEPTION 'Patente(s) que no están en el estado de pago: %', array_to_string(v_malas, ', ') USING ERRCODE = '22023';
    END IF;
    IF (SELECT count(*) FROM estado_pago_referencia WHERE estado_pago_id = p_ep) >= 20 THEN
        RAISE EXCEPTION 'Máximo 20 referencias por estado de pago.' USING ERRCODE = '22023';
    END IF;
    INSERT INTO estado_pago_referencia (estado_pago_id, tipo, numero, fecha, posicion, patentes, orden, origen, ingresado_por, ingresado_nombre)
    VALUES (p_ep, v_tipo, v_num, v_fecha, v_pos, v_pat,
            (SELECT coalesce(max(orden), 0) + 1 FROM estado_pago_referencia WHERE estado_pago_id = p_ep AND tipo = v_tipo),
            p_origen, auth.uid(), left(p_nombre, 120))
    ON CONFLICT (estado_pago_id, tipo, numero) DO UPDATE
       SET fecha = EXCLUDED.fecha, posicion = EXCLUDED.posicion, patentes = EXCLUDED.patentes,
           origen = EXCLUDED.origen, ingresado_por = EXCLUDED.ingresado_por, ingresado_nombre = EXCLUDED.ingresado_nombre
     -- [MIG772] Lo que cargó Comercial no lo cambia el link del cliente.
     WHERE NOT (estado_pago_referencia.origen = 'sicom' AND EXCLUDED.origen = 'cliente')
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN
        SELECT * INTO v_prev FROM estado_pago_referencia WHERE estado_pago_id = p_ep AND tipo = v_tipo AND numero = v_num;
        IF v_prev.fecha IS DISTINCT FROM v_fecha OR v_prev.posicion IS DISTINCT FROM v_pos OR v_prev.patentes IS DISTINCT FROM v_pat THEN
            PERFORM fn_ep_evento(p_ep, 'referencia_cliente_distinta',
                format('El cliente indicó %s %s del %s%s%s; se mantiene la de Comercial (del %s%s%s).',
                       v_tipo, v_num, to_char(v_fecha, 'DD-MM-YYYY'), coalesce(' posición ' || v_pos, ''),
                       CASE WHEN cardinality(v_pat) > 0 THEN ' · ' || array_to_string(v_pat, ', ') ELSE '' END,
                       to_char(v_prev.fecha, 'DD-MM-YYYY'), coalesce(' posición ' || v_prev.posicion, ''),
                       CASE WHEN cardinality(v_prev.patentes) > 0 THEN ' · ' || array_to_string(v_prev.patentes, ', ') ELSE '' END),
                left(p_nombre, 120));
        END IF;
        v_id := v_prev.id;
    END IF;
    RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION fn_ep_ref_insertar(UUID, JSONB, TEXT, TEXT) FROM PUBLIC, anon, authenticated;

-- ############################################################################
-- D. Proveedores SII: el RCV manda sobre el XML
-- ############################################################################
-- p_dtes = [{rut_emisor, razon_social, tipo_dte, folio, fecha_emision,
--            fecha_recepcion_sii, neto, exento, iva, total, referencias:[...],
--            eventos:[{codigo, glosa, fecha, rut}], seccion_rcv, fuente}]
-- Campos ausentes o nulos NO borran lo que ya había (el XML trae referencias
-- pero no la fecha de recepción; el RCV al revés).
-- [MIG772] El registro del SII (RCV) es la fuente de verdad de los montos:
--   · Un XML no reemplaza neto/exento/IVA/total de una factura que vino del
--     RCV (rcv_csv / rcv_auto). Sus montos quedan en xml_montos y, si el total
--     no coincide, la bandeja avisa «XML no coincide con el SII».
--   · Si el XML llegó antes que el RCV, el RCV corrige los montos al llegar.
--   · En un mismo lote entran primero los datos del SII y después los XML
--     (antes, si venían juntos, uno de los dos se perdía al azar).
CREATE OR REPLACE FUNCTION rpc_sii_cargar_dte(p_secreto TEXT, p_dtes JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_ids UUID[] := '{}';
    v_lote UUID[];
    v_nuevos INTEGER;
    v_id UUID;
    v_tacitas INTEGER;
    v_xml BOOLEAN;
BEGIN
    PERFORM fn_sii_exigir_secreto(p_secreto);
    IF jsonb_typeof(p_dtes) IS DISTINCT FROM 'array' OR jsonb_array_length(p_dtes) > 2000 THEN
        RAISE EXCEPTION 'Lote inválido (arreglo de hasta 2000 documentos).';
    END IF;

    DROP TABLE IF EXISTS _sii_in;
    CREATE TEMP TABLE _sii_in ON COMMIT DROP AS
    SELECT DISTINCT ON (rut, tipo, folio, es_xml) * FROM (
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
               nullif(btrim(x->>'fuente'), '')                      AS fuente,
               coalesce(nullif(btrim(x->>'fuente'), '') = 'xml', FALSE) AS es_xml
          FROM jsonb_array_elements(p_dtes) x
    ) s
     WHERE rut IS NOT NULL AND tipo IS NOT NULL AND folio > 0
     ORDER BY rut, tipo, folio, es_xml;

    SELECT count(DISTINCT (i.rut, i.tipo, i.folio)) INTO v_nuevos FROM _sii_in i
     WHERE NOT EXISTS (SELECT 1 FROM sii_dte_recibido d WHERE d.rut_emisor = i.rut AND d.tipo_dte = i.tipo AND d.folio = i.folio);

    -- Primero lo que viene del SII (RCV / Registro de Reclamo), después los XML.
    FOREACH v_xml IN ARRAY ARRAY[FALSE, TRUE] LOOP
        WITH up AS (
            INSERT INTO sii_dte_recibido AS d (rut_emisor, razon_social, tipo_dte, folio, fecha_emision, fecha_recepcion_sii,
                                               neto, exento, iva, total, referencias, eventos, estado_sii, seccion_rcv, fuente,
                                               xml_montos)
            SELECT rut, razon, tipo, folio, emision, recepcion,
                   coalesce(neto, 0), coalesce(exento, 0), coalesce(iva, 0), coalesce(total, 0),
                   coalesce(refs, '[]'::jsonb), coalesce(eventos, '[]'::jsonb), fn_sii_ultimo_evento(eventos), seccion,
                   CASE WHEN fuente IS NULL THEN '{}'::TEXT[] ELSE ARRAY[fuente] END,
                   CASE WHEN es_xml THEN jsonb_build_object('neto', coalesce(neto, 0), 'exento', coalesce(exento, 0),
                                                            'iva', coalesce(iva, 0), 'total', coalesce(total, 0)) END
              FROM _sii_in WHERE es_xml = v_xml
            ON CONFLICT (rut_emisor, tipo_dte, folio) DO UPDATE SET
                razon_social        = coalesce(EXCLUDED.razon_social, d.razon_social),
                fecha_emision       = coalesce(EXCLUDED.fecha_emision, d.fecha_emision),
                fecha_recepcion_sii = coalesce(EXCLUDED.fecha_recepcion_sii, d.fecha_recepcion_sii),
                -- El XML no corrige los montos del RCV (manda el SII).
                neto   = CASE WHEN EXCLUDED.total > 0 AND NOT ('xml' = ANY (EXCLUDED.fuente) AND d.fuente && ARRAY['rcv_csv','rcv_auto']::TEXT[])
                              THEN EXCLUDED.neto   ELSE d.neto   END,
                exento = CASE WHEN EXCLUDED.total > 0 AND NOT ('xml' = ANY (EXCLUDED.fuente) AND d.fuente && ARRAY['rcv_csv','rcv_auto']::TEXT[])
                              THEN EXCLUDED.exento ELSE d.exento END,
                iva    = CASE WHEN EXCLUDED.total > 0 AND NOT ('xml' = ANY (EXCLUDED.fuente) AND d.fuente && ARRAY['rcv_csv','rcv_auto']::TEXT[])
                              THEN EXCLUDED.iva    ELSE d.iva    END,
                total  = CASE WHEN EXCLUDED.total > 0 AND NOT ('xml' = ANY (EXCLUDED.fuente) AND d.fuente && ARRAY['rcv_csv','rcv_auto']::TEXT[])
                              THEN EXCLUDED.total  ELSE d.total  END,
                referencias = CASE WHEN jsonb_array_length(EXCLUDED.referencias) > 0 THEN EXCLUDED.referencias ELSE d.referencias END,
                eventos     = CASE WHEN jsonb_array_length(EXCLUDED.eventos) > 0 THEN EXCLUDED.eventos ELSE d.eventos END,
                estado_sii  = coalesce(EXCLUDED.estado_sii, d.estado_sii),
                seccion_rcv = coalesce(EXCLUDED.seccion_rcv, d.seccion_rcv),
                xml_montos  = coalesce(EXCLUDED.xml_montos, d.xml_montos),
                fuente      = coalesce((SELECT array_agg(DISTINCT f) FROM unnest(d.fuente || EXCLUDED.fuente) f), '{}')
            RETURNING d.id
        )
        SELECT array_agg(id) INTO v_lote FROM up;
        v_ids := v_ids || coalesce(v_lote, '{}');
    END LOOP;

    -- Si en el SII ya figura un acuse o reclamo (hecho en el sitio del SII o
    -- por el agente), la factura deja de estar «por decidir».
    UPDATE sii_dte_recibido SET estado = 'enviado', accion = coalesce(accion, estado_sii)
     WHERE id = ANY (v_ids) AND estado IN ('por_revisar','calza','diferencia','tacita')
       AND estado_sii IN ('ACD','ERM','RCD','RFP','RFT');

    -- Recalcula el cruce de lo recibido y de lo que sigue abierto (las OC y la
    -- recepción cambian a diario con softland-sync).
    FOR v_id IN
        SELECT id FROM sii_dte_recibido
         WHERE id = ANY (v_ids)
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

-- ############################################################################
-- H. Envío al SII: lo decidido en simulación espera confirmación
-- ############################################################################
-- Una acción pendiente se puede enviar si el agente está en modo real y fue
-- decidida DESPUÉS de activarlo, o confirmada por una persona después.
CREATE OR REPLACE FUNCTION fn_sii_cola_habilitada(p_solicitado TIMESTAMPTZ, p_confirmado TIMESTAMPTZ)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT coalesce((SELECT a.modo_real_desde IS NOT NULL
                            AND (p_solicitado >= a.modo_real_desde OR coalesce(p_confirmado >= a.modo_real_desde, FALSE))
                       FROM sii_agente_estado a WHERE a.id = 1), FALSE);
$$;
REVOKE ALL ON FUNCTION fn_sii_cola_habilitada(TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;

-- El agente pide la cola diciendo su modo. En modo real queda marcado desde
-- cuándo (si aún no lo estaba) y solo recibe lo habilitado. Sin modo (agente
-- antiguo) también recibe solo lo habilitado. En simulación ve todo, con la
-- marca «por_confirmar», para registrar lo que habría enviado.
DROP FUNCTION IF EXISTS rpc_sii_cola_pendiente(TEXT);
CREATE OR REPLACE FUNCTION rpc_sii_cola_pendiente(p_secreto TEXT, p_modo TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    PERFORM fn_sii_exigir_secreto(p_secreto);
    IF p_modo = 'real' THEN
        INSERT INTO sii_agente_estado (id, modo, modo_real_desde) VALUES (1, 'real', NOW())
        ON CONFLICT (id) DO UPDATE SET modo = 'real', modo_real_desde = coalesce(sii_agente_estado.modo_real_desde, NOW());
    END IF;
    RETURN coalesce((
        SELECT jsonb_agg(jsonb_build_object(
                   'id', c.id, 'accion', c.accion, 'rut_emisor', d.rut_emisor, 'tipo_dte', d.tipo_dte,
                   'folio', d.folio, 'plazo_vence', d.plazo_vence, 'intentos', c.intentos,
                   'por_confirmar', NOT fn_sii_cola_habilitada(c.solicitado_at, c.confirmado_at))
                 ORDER BY d.plazo_vence NULLS LAST, c.solicitado_at)
          FROM sii_accion_cola c JOIN sii_dte_recibido d ON d.id = c.dte_id
         WHERE c.estado = 'pendiente'
           AND (p_modo = 'simulacion' OR fn_sii_cola_habilitada(c.solicitado_at, c.confirmado_at))), '[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION rpc_sii_cola_pendiente(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rpc_sii_cola_pendiente(TEXT, TEXT) TO anon, authenticated;

-- Latido: además guarda desde cuándo está en modo real (al volver a
-- simulación se borra: lo decidido mientras tanto vuelve a pedir confirmación).
CREATE OR REPLACE FUNCTION rpc_sii_agente_latido(p_secreto TEXT, p_estado JSONB)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_modo TEXT := CASE WHEN p_estado->>'modo' = 'real' THEN 'real' ELSE 'simulacion' END;
BEGIN
    PERFORM fn_sii_exigir_secreto(p_secreto);
    INSERT INTO sii_agente_estado (id, modo, modo_real_desde, ambiente, equipo, version, ultimo_latido, ultima_descarga, ultimo_error, stats)
    VALUES (1, v_modo, CASE WHEN v_modo = 'real' THEN NOW() END,
            left(p_estado->>'ambiente', 20), left(p_estado->>'equipo', 60), left(p_estado->>'version', 20),
            NOW(), (p_estado->>'ultima_descarga')::TIMESTAMPTZ, left(p_estado->>'ultimo_error', 500),
            coalesce(p_estado->'stats', '{}'::jsonb))
    ON CONFLICT (id) DO UPDATE SET
        modo = EXCLUDED.modo,
        modo_real_desde = CASE WHEN EXCLUDED.modo = 'real' THEN coalesce(sii_agente_estado.modo_real_desde, NOW()) END,
        ambiente = EXCLUDED.ambiente, equipo = EXCLUDED.equipo, version = EXCLUDED.version,
        ultimo_latido = NOW(),
        ultima_descarga = coalesce(EXCLUDED.ultima_descarga, sii_agente_estado.ultima_descarga),
        ultimo_error = EXCLUDED.ultimo_error, stats = EXCLUDED.stats;
END $$;
REVOKE ALL ON FUNCTION rpc_sii_agente_latido(TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rpc_sii_agente_latido(TEXT, JSONB) TO anon, authenticated;

-- Una persona confirma el envío de lo decidido durante la simulación (solo
-- con el agente ya en modo real y con el plazo legal abierto).
CREATE OR REPLACE FUNCTION rpc_sii_confirmar_envio(p_ids UUID[])
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_n INTEGER;
BEGIN
    IF auth.uid() IS NULL OR NOT fn_sii_puede_decidir() THEN
        RAISE EXCEPTION 'Sin permiso para aceptar o reclamar facturas (finanzas: aprobar).' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM sii_agente_estado WHERE id = 1 AND modo = 'real' AND modo_real_desde IS NOT NULL) THEN
        RAISE EXCEPTION 'El agente del SII sigue en modo simulación: confirme cuando esté en modo real.' USING ERRCODE = '22023';
    END IF;
    IF p_ids IS NULL OR cardinality(p_ids) = 0 OR cardinality(p_ids) > 500 THEN
        RAISE EXCEPTION 'Indique entre 1 y 500 acciones.' USING ERRCODE = '22023';
    END IF;
    UPDATE sii_accion_cola c SET confirmado_por = auth.uid(), confirmado_at = NOW()
      FROM sii_dte_recibido d
     WHERE c.id = ANY (p_ids) AND d.id = c.dte_id AND c.estado = 'pendiente'
       AND d.plazo_vence > NOW()
       AND NOT fn_sii_cola_habilitada(c.solicitado_at, c.confirmado_at);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RETURN jsonb_build_object('confirmadas', v_n);
END $$;
REVOKE ALL ON FUNCTION rpc_sii_confirmar_envio(UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_sii_confirmar_envio(UUID[]) TO authenticated;

-- ─── D + H. Bandeja: «XML no coincide» y «por confirmar» ───────────────────
CREATE OR REPLACE FUNCTION rpc_sii_bandeja(p_dias INTEGER DEFAULT 90)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_desde TIMESTAMPTZ := NOW() - make_interval(days => greatest(7, least(coalesce(p_dias, 90), 400)));
    v_ttd   TEXT[] := fn_sii_ttd_factura();
    v_rcv_min DATE; v_rcv_max DATE;
BEGIN
    IF NOT fn_finanzas_puede_ver() THEN
        RAISE EXCEPTION 'Sin permiso para ver finanzas.' USING ERRCODE = '42501';
    END IF;
    -- Período que cubre el RCV cargado (para el cruce inverso).
    SELECT min(fecha_emision), max(fecha_emision) INTO v_rcv_min, v_rcv_max
      FROM sii_dte_recibido WHERE 'rcv_csv' = ANY (fuente) OR 'rcv_auto' = ANY (fuente);

    RETURN (
    WITH d AS (
        SELECT x.*,
               CASE WHEN x.estado IN ('por_revisar','calza','diferencia') AND fn_sii_tipo_con_plazo(x.tipo_dte)
                         AND x.plazo_vence < NOW() THEN 'tacita' ELSE x.estado END AS estado_ef,
               ('xml' = ANY (x.fuente) OR jsonb_array_length(x.referencias) > 0) AS tiene_xml,
               fn_sii_en_softland(x.rut_emisor, x.folio, x.total, x.fecha_emision, v_ttd) AS en_softland,
               -- [MIG772] Manda el RCV: el XML con otro total solo deja un aviso.
               (x.xml_montos IS NOT NULL AND x.fuente && ARRAY['rcv_csv','rcv_auto']::TEXT[]
                AND abs(coalesce((x.xml_montos->>'total')::NUMERIC, 0) - x.total) > 1) AS xml_no_coincide,
               (SELECT jsonb_build_object('id', c.id, 'accion', c.accion, 'estado', c.estado, 'motivo', c.motivo,
                                          'solicitado_at', c.solicitado_at, 'solicitado_por', coalesce(u.nombre_completo, u.email),
                                          'cod_resp', c.cod_resp, 'glosa_resp', c.glosa_resp, 'enviado_at', c.enviado_at,
                                          'confirmado_at', c.confirmado_at,
                                          'por_confirmar', c.estado = 'pendiente' AND NOT fn_sii_cola_habilitada(c.solicitado_at, c.confirmado_at))
                  FROM sii_accion_cola c LEFT JOIN usuarios_perfil u ON u.id = c.solicitado_por
                 WHERE c.dte_id = x.id AND c.estado <> 'cancelado'
                 ORDER BY c.solicitado_at DESC LIMIT 1) AS ultima_accion
          FROM sii_dte_recibido x
         WHERE coalesce(x.fecha_recepcion_sii, x.creado_at) >= v_desde
            OR x.estado IN ('por_revisar','calza','diferencia','aceptar','reclamar')
    ),
    cerradas AS (
        SELECT d.*, (d.ultima_accion->>'estado' = 'enviado'
                     AND (d.ultima_accion->>'enviado_at')::TIMESTAMPTZ <= d.plazo_vence) AS en_plazo
          FROM d WHERE fn_sii_tipo_con_plazo(d.tipo_dte) AND d.plazo_vence < NOW()
    ),
    -- Cruce inverso: en Softland con un tipo de factura aprendido, dentro del
    -- período del RCV cargado, y sin factura en el RCV.
    inverso AS (
        SELECT c.cod_aux, c.ttd_cod, c.num_doc, c.fecha, c.monto,
               (SELECT p.nombre FROM proveedores p
                 WHERE fn_normalizar_rut(p.rut) LIKE c.cod_aux || '_' LIMIT 1) AS proveedor
          FROM softland_doc_compra c
         WHERE c.ttd_cod = ANY (v_ttd)
           AND v_rcv_min IS NOT NULL AND c.fecha BETWEEN v_rcv_min AND v_rcv_max
           AND NOT EXISTS (SELECT 1 FROM sii_dte_recibido x
                            WHERE split_part(x.rut_emisor, '-', 1) = c.cod_aux AND x.folio = c.num_doc)
    )
    SELECT jsonb_build_object(
        'ahora', NOW(),
        'puede_decidir', fn_sii_puede_decidir(),
        'agente', (SELECT to_jsonb(a) - 'id' FROM sii_agente_estado a WHERE a.id = 1),
        'softland_al', (SELECT max(sincronizado_at) FROM softland_doc_compra),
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
            'por_enviar', (SELECT count(*) FROM sii_accion_cola WHERE estado = 'pendiente'),
            'por_confirmar', (SELECT count(*) FROM sii_accion_cola
                               WHERE estado = 'pendiente' AND NOT fn_sii_cola_habilitada(solicitado_at, confirmado_at)),
            'xml_no_coincide', (SELECT count(*) FROM d WHERE xml_no_coincide),
            'solo_sii', (SELECT count(*) FROM d WHERE en_softland = false AND fn_sii_tipo_con_plazo(tipo_dte)),
            'solo_sii_monto', (SELECT coalesce(sum(total), 0) FROM d WHERE en_softland = false AND fn_sii_tipo_con_plazo(tipo_dte)),
            'sin_xml', (SELECT count(*) FROM d WHERE NOT tiene_xml AND fn_sii_tipo_con_plazo(tipo_dte)),
            'softland_sin_rcv', (SELECT count(*) FROM inverso)),
        'softland_sin_rcv', coalesce((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.fecha DESC)
                                        FROM (SELECT * FROM inverso ORDER BY fecha DESC LIMIT 50) i), '[]'::jsonb),
        'dtes', coalesce((SELECT jsonb_agg(jsonb_build_object(
                    'id', id, 'rut_emisor', rut_emisor, 'razon_social', razon_social, 'tipo_dte', tipo_dte, 'folio', folio,
                    'fecha_emision', fecha_emision, 'fecha_recepcion_sii', fecha_recepcion_sii, 'plazo_vence', plazo_vence,
                    'neto', neto, 'exento', exento, 'iva', iva, 'total', total, 'referencias', referencias,
                    'estado', estado_ef, 'estado_sii', estado_sii, 'accion', accion, 'accion_motivo', accion_motivo,
                    'decidido_at', decidido_at, 'cruce', cruce, 'cruce_estado', cruce_estado, 'cruce_razon', cruce_razon,
                    'ultima_accion', ultima_accion, 'tiene_xml', tiene_xml, 'en_softland', en_softland,
                    'xml_no_coincide', xml_no_coincide, 'xml_total', (xml_montos->>'total')::NUMERIC)
                  ORDER BY (estado_ef IN ('por_revisar','calza','diferencia')) DESC, plazo_vence NULLS LAST, fecha_emision DESC)
                FROM d), '[]'::jsonb)
    ));
END $$;
REVOKE ALL ON FUNCTION rpc_sii_bandeja(INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_sii_bandeja(INTEGER) TO authenticated;

-- ############################################################################
-- G. Seguridad del taller (fuera de finanzas)
-- ############################################################################
-- Vistas que se leían con los permisos del dueño (saltando RLS) y que anon
-- podía leer. Sus tablas base (ordenes_trabajo, movimientos_inventario,
-- activos, faenas, stock_bodega, bodegas, recepcion_cierres_parciales,
-- usuarios_perfil, estado_diario_flota, contratos) tienen política de lectura
-- para toda sesión interna, así que las pantallas que las usan (Bodega →
-- costos por OT/activo/faena, informe de recepción, fiabilidad) siguen igual;
-- anon queda fuera.
ALTER VIEW v_costos_por_ot               SET (security_invoker = true);
ALTER VIEW v_costos_por_activo           SET (security_invoker = true);
ALTER VIEW v_costos_por_faena            SET (security_invoker = true);
ALTER VIEW v_cierres_parciales_recepcion SET (security_invoker = true);
ALTER VIEW v_activo_dias_contrato        SET (security_invoker = true);
REVOKE ALL ON v_costos_por_ot, v_costos_por_activo, v_costos_por_faena, v_cierres_parciales_recepcion,
              v_activo_dias_contrato FROM PUBLIC, anon, authenticated;
GRANT SELECT ON v_costos_por_ot, v_costos_por_activo, v_costos_por_faena, v_cierres_parciales_recepcion,
                v_activo_dias_contrato TO authenticated;

-- Cierre parcial del informe de recepción: search_path fijo y sin anon (ya
-- exigía sesión adentro).
ALTER FUNCTION fn_cierre_parcial_recepcion(UUID, TEXT) SET search_path = public, pg_temp;
REVOKE ALL ON FUNCTION fn_cierre_parcial_recepcion(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION fn_cierre_parcial_recepcion(UUID, TEXT) TO authenticated;

-- Tarifas de hora hombre (recobro): cualquier sesión las podía cambiar.
-- Lectura: toda sesión interna (el informe de recepción las usa). Escritura:
-- quien puede aprobar OT (por defecto administrador, gerencia, subgerente de
-- operaciones y jefe de taller; se ajusta en Admin → permisos).
CREATE OR REPLACE FUNCTION fn_tarifas_hh_puede_editar() RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT fn_tiene_permiso_modulo('ordenes_trabajo', 'approve',
               ARRAY['administrador','gerencia','subgerente_operaciones','jefe_mantenimiento']);
$$;
REVOKE ALL ON FUNCTION fn_tarifas_hh_puede_editar() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION fn_tarifas_hh_puede_editar() TO authenticated;

ALTER TABLE tarifas_hh ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS pol_thh_all ON tarifas_hh;
DROP POLICY IF EXISTS tarifas_hh_ver ON tarifas_hh;
DROP POLICY IF EXISTS tarifas_hh_crear ON tarifas_hh;
DROP POLICY IF EXISTS tarifas_hh_editar ON tarifas_hh;
DROP POLICY IF EXISTS tarifas_hh_borrar ON tarifas_hh;
CREATE POLICY tarifas_hh_ver ON tarifas_hh FOR SELECT TO authenticated USING (TRUE);
CREATE POLICY tarifas_hh_crear ON tarifas_hh FOR INSERT TO authenticated WITH CHECK (fn_tarifas_hh_puede_editar());
CREATE POLICY tarifas_hh_editar ON tarifas_hh FOR UPDATE TO authenticated
    USING (fn_tarifas_hh_puede_editar()) WITH CHECK (fn_tarifas_hh_puede_editar());
CREATE POLICY tarifas_hh_borrar ON tarifas_hh FOR DELETE TO authenticated USING (fn_tarifas_hh_puede_editar());
REVOKE ALL ON tarifas_hh FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON tarifas_hh TO authenticated;

COMMIT;
