-- ============================================================================
-- SICOM-ICEO | MIG770 — Correcciones de la prueba adversarial de finanzas
-- ----------------------------------------------------------------------------
-- La suite database/tests/finanzas_adversarial.sql (verificador independiente)
-- encontró estas fallas en lo construido en MIG762-769. Todas son acotadas: se
-- reemplazan funciones completas (mismo nombre, misma firma, mismos permisos).
--
--  1. Ajuste GENERAL del estado de pago (sin equipo, opción «General» de la
--     pantalla) fallaba siempre: «record v_a is not assigned yet». Además un
--     ajuste de $0,4 dejaba una línea de $0.
--  2. Un estado de pago con TOTAL NEGATIVO (un descuento mayor que lo cobrado)
--     se podía enviar al cliente para su aprobación.
--  3. Carrera en el link del cliente: rpc_estado_pago_responder leía la fila sin
--     bloquearla; si Comercial anulaba o reenviaba en el mismo instante, la
--     respuesta del cliente podía pisar «anulado» con «aprobado». Ahora bloquea
--     la fila (FOR UPDATE) y vuelve a verificar el token sobre la versión
--     vigente. El historial (estado_pago_evento) ahora también recorta el
--     comentario a 2.000 caracteres (antes guardaba lo que mandara el link).
--  4. Carrera en la conciliación: dos personas confirmando a la vez podían
--     aplicar dos veces el saldo de la misma factura, y dos exportaciones a la
--     vez sacaban las mismas filas dos veces. Confirmar, confirmar en lote y
--     exportar se serializan con un candado de transacción.
--  5. Segregación del cierre: quien firmó un ítem podía aprobar si otra persona
--     volvía a firmar ese ítem (la regla miraba solo la firma vigente). Ahora
--     también cuenta la bitácora desde la última reapertura.
--  6. Bitácora del cierre: TRUNCATE no pasaba por el trigger por fila. Se agrega
--     un trigger BEFORE TRUNCATE.
-- destructivo-ok: las menciones de TRUNCATE solo PROTEGEN la bitácora (trigger BEFORE TRUNCATE que lo prohíbe y REVOKE TRUNCATE); no se vacía ninguna tabla.
--  7. fn_sistema_secreto_valido (interna) era ejecutable por anon/authenticated
--     desde la API. Todas sus llamadas son SECURITY DEFINER: se cierra.
-- ============================================================================
BEGIN;

-- ─── 1. Ajuste general + monto que redondea a 0 ─────────────────────────────
CREATE OR REPLACE FUNCTION rpc_estado_pago_ajuste(p_id UUID, p_monto NUMERIC, p_motivo TEXT, p_activo_id UUID DEFAULT NULL,
                                                  p_glosa TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v estado_pago%ROWTYPE; v_patente TEXT; v_ceco TEXT;
BEGIN
    v := fn_ep_editable(p_id);
    IF length(btrim(coalesce(p_motivo, ''))) < 5 THEN
        RAISE EXCEPTION 'Escriba el motivo del ajuste (lo verá el cliente).' USING ERRCODE = '22023';
    END IF;
    IF round(coalesce(p_monto, 0)) = 0 THEN RAISE EXCEPTION 'El ajuste debe tener monto.' USING ERRCODE = '22023'; END IF;
    IF p_activo_id IS NOT NULL THEN
        SELECT patente, codigo INTO v_patente, v_ceco FROM activos WHERE id = p_activo_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Equipo inexistente.' USING ERRCODE = '22023'; END IF;
    END IF;
    INSERT INTO estado_pago_linea (estado_pago_id, activo_id, patente, ceco, concepto, glosa, cantidad, unidad,
                                   precio_unitario, monto, motivo, automatica, orden, origen)
    VALUES (p_id, p_activo_id, v_patente, v_ceco, 'ajuste',
            coalesce(nullif(btrim(p_glosa), ''), CASE WHEN p_monto < 0 THEN 'Descuento' ELSE 'Cargo adicional' END),
            1, 'un', round(p_monto), round(p_monto), btrim(p_motivo), FALSE,
            1000 + (SELECT count(*) FROM estado_pago_linea WHERE estado_pago_id = p_id AND NOT automatica)::INTEGER,
            jsonb_build_object('por', fn_ep_actor()));
    PERFORM fn_ep_totales(p_id);
    PERFORM fn_ep_evento(p_id, 'ajuste', format('%s · %s', round(p_monto), btrim(p_motivo)));
    RETURN jsonb_build_object('ok', TRUE);
END $$;

-- ─── 2. No se envía un estado de pago con total negativo ────────────────────
CREATE OR REPLACE FUNCTION rpc_estado_pago_enviar(p_id UUID, p_dias INTEGER DEFAULT 15)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v estado_pago%ROWTYPE; v_token TEXT; v_vence TIMESTAMPTZ;
BEGIN
    IF NOT fn_estado_pago_puede_gestionar() THEN
        RAISE EXCEPTION 'Sin permiso para enviar estados de pago.' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v FROM estado_pago WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Estado de pago inexistente.' USING ERRCODE = '22023'; END IF;
    IF v.estado NOT IN ('borrador','observado','enviado') THEN
        RAISE EXCEPTION 'No se puede enviar un estado de pago %.', v.estado USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM estado_pago_linea WHERE estado_pago_id = p_id) THEN
        RAISE EXCEPTION 'El estado de pago no tiene líneas.' USING ERRCODE = '22023';
    END IF;
    IF v.total < 0 THEN
        RAISE EXCEPTION 'El total del estado de pago es negativo (%): revise los descuentos; un saldo a favor del cliente va por nota de crédito.',
            v.total USING ERRCODE = '22023';
    END IF;
    v_token := replace(gen_random_uuid()::TEXT, '-', '') || replace(gen_random_uuid()::TEXT, '-', '');
    v_vence := NOW() + make_interval(days => greatest(1, least(coalesce(p_dias, 15), 60)));
    UPDATE estado_pago
       SET estado = 'enviado', token_hash = encode(extensions.digest(v_token, 'sha256'), 'hex'), token_vence = v_vence,
           enviado_at = NOW(), enviado_por = auth.uid(), respuesta_nombre = NULL, respuesta_comentario = NULL,
           respondido_at = NULL, respuesta_ip = NULL, respuesta_agente = NULL, updated_at = NOW()
     WHERE id = p_id;
    PERFORM fn_ep_evento(p_id, 'enviado', format('Link vigente hasta %s%s', to_char(v_vence AT TIME ZONE 'America/Santiago', 'DD-MM-YYYY'),
                                                 CASE WHEN v.estado = 'enviado' THEN ' (reemplaza el link anterior)' ELSE '' END));
    RETURN jsonb_build_object('token', v_token, 'vence', v_vence);
END $$;

-- ─── 3. Respuesta del cliente: bloquea la fila y re-verifica el token ───────
CREATE OR REPLACE FUNCTION rpc_estado_pago_responder(p_token TEXT, p_accion TEXT, p_nombre TEXT, p_comentario TEXT,
                                                     p_referencias JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v estado_pago%ROWTYPE; v_h JSONB; v_ip TEXT; v_ag TEXT; v_r JSONB; v_n INTEGER := 0;
BEGIN
    -- FOR UPDATE: si Comercial anula, retira o reenvía en el mismo instante, esta
    -- lectura espera y vuelve a evaluar el token sobre la fila vigente (si el
    -- token cambió o se borró, ya no encuentra nada).
    SELECT * INTO v FROM estado_pago
     WHERE p_token ~ '^[0-9a-f]{64}$' AND token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
       FOR UPDATE;
    IF v.id IS NULL OR v.estado <> 'enviado' THEN
        RAISE EXCEPTION 'Este link ya no admite respuesta.' USING ERRCODE = '22023';
    END IF;
    IF v.token_vence < NOW() THEN RAISE EXCEPTION 'Este link venció; pida uno nuevo.' USING ERRCODE = '22023'; END IF;
    IF p_accion NOT IN ('aprobar','observar') THEN RAISE EXCEPTION 'Acción inválida.' USING ERRCODE = '22023'; END IF;
    IF length(btrim(coalesce(p_nombre, ''))) < 3 THEN RAISE EXCEPTION 'Escriba su nombre y cargo.' USING ERRCODE = '22023'; END IF;
    IF p_accion = 'observar' AND length(btrim(coalesce(p_comentario, ''))) < 5 THEN
        RAISE EXCEPTION 'Escriba qué hay que corregir.' USING ERRCODE = '22023';
    END IF;
    IF p_referencias IS NOT NULL AND (jsonb_typeof(p_referencias) <> 'array' OR jsonb_array_length(p_referencias) > 10) THEN
        RAISE EXCEPTION 'Referencias inválidas (máximo 10).' USING ERRCODE = '22023';
    END IF;
    -- Las referencias se guardan solo al aprobar (si algo está mal, falla todo y el cliente corrige).
    IF p_accion = 'aprobar' AND p_referencias IS NOT NULL THEN
        FOR v_r IN SELECT * FROM jsonb_array_elements(p_referencias) LOOP
            IF btrim(coalesce(v_r->>'numero', '')) = '' THEN CONTINUE; END IF;   -- fila vacía del formulario
            PERFORM fn_ep_ref_insertar(v.id, v_r, 'cliente', left(btrim(p_nombre), 120) || ' (cliente)');
            v_n := v_n + 1;
        END LOOP;
    END IF;
    BEGIN v_h := current_setting('request.headers', TRUE)::JSONB; EXCEPTION WHEN OTHERS THEN v_h := NULL; END;
    v_ip := left(btrim(split_part(coalesce(v_h->>'x-forwarded-for', v_h->>'x-real-ip', ''), ',', 1)), 64);
    v_ag := left(v_h->>'user-agent', 300);
    UPDATE estado_pago
       SET estado = CASE WHEN p_accion = 'aprobar' THEN 'aprobado' ELSE 'observado' END,
           respuesta_nombre = left(btrim(p_nombre), 120), respuesta_comentario = left(nullif(btrim(p_comentario), ''), 2000),
           respondido_at = NOW(), respuesta_ip = nullif(v_ip, ''), respuesta_agente = v_ag,
           aprobado_por_nombre = CASE WHEN p_accion = 'aprobar' THEN left(btrim(p_nombre), 120) END,
           aprobado_at = CASE WHEN p_accion = 'aprobar' THEN NOW() END, updated_at = NOW()
     WHERE id = v.id AND estado = 'enviado' AND token_hash = v.token_hash;
    IF NOT FOUND THEN RAISE EXCEPTION 'Este link ya no admite respuesta.' USING ERRCODE = '22023'; END IF;
    PERFORM fn_ep_evento(v.id, CASE WHEN p_accion = 'aprobar' THEN 'aprobado' ELSE 'observado' END,
                         concat_ws(' · ', left(nullif(btrim(p_comentario), ''), 2000),
                                   CASE WHEN v_n > 0 THEN format('%s referencia(s) del cliente', v_n) END),
                         left(btrim(p_nombre), 120) || ' (cliente)', nullif(v_ip, ''));
    RETURN jsonb_build_object('ok', TRUE, 'estado', CASE WHEN p_accion = 'aprobar' THEN 'aprobado' ELSE 'observado' END,
                              'referencias', v_n);
END $$;

-- ─── 4. Conciliación: una confirmación/exportación a la vez ─────────────────
-- Candado de transacción (se suelta solo al terminar). Tras tomarlo, cada
-- sentencia ve lo que la otra persona ya confirmó (READ COMMITTED), así el
-- saldo disponible de cada factura se recalcula con datos frescos.
CREATE OR REPLACE FUNCTION rpc_banco_confirmar(p_movimiento_id UUID, p_lineas JSONB, p_aprender BOOLEAN DEFAULT TRUE)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_grupo UUID; v_docs JSONB;
BEGIN
    PERFORM fn_banco_exigir(TRUE);
    PERFORM pg_advisory_xact_lock(hashtext('sicom.banco_conciliacion'));
    PERFORM fn_banco_preparar_docs(NULL);   -- lo que elige la persona manda sobre otras sugerencias
    v_grupo := fn_banco_confirmar_interno(p_movimiento_id, p_lineas,
                   CASE WHEN (SELECT sugerencia->'lineas' FROM banco_movimiento WHERE id = p_movimiento_id) @> p_lineas
                             AND (SELECT jsonb_array_length(sugerencia->'lineas') FROM banco_movimiento WHERE id = p_movimiento_id) = jsonb_array_length(p_lineas)
                        THEN 'sugerencia' ELSE 'manual' END,
                   p_aprender);
    SELECT coalesce(jsonb_agg(jsonb_build_object('cod_aux', l->>'cod_aux', 'tipo_doc', l->>'tipo_doc', 'folio', l->>'folio')), '[]')
      INTO v_docs FROM jsonb_array_elements(p_lineas) l WHERE l->>'destino' = 'cxc';
    PERFORM fn_banco_resugerir_afectados(v_docs);
    RETURN jsonb_build_object('grupo', v_grupo);
END $$;

CREATE OR REPLACE FUNCTION rpc_banco_confirmar_lote(p_ids UUID[])
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id UUID; v_ok INTEGER := 0; v_saltados JSONB := '[]'; m banco_movimiento%ROWTYPE;
BEGIN
    PERFORM fn_banco_exigir(TRUE);
    IF coalesce(array_length(p_ids, 1), 0) > 500 THEN RAISE EXCEPTION 'Máximo 500 por lote.'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('sicom.banco_conciliacion'));
    PERFORM fn_banco_preparar_docs(NULL);
    FOREACH v_id IN ARRAY coalesce(p_ids, '{}') LOOP
        SELECT * INTO m FROM banco_movimiento WHERE id = v_id;
        IF NOT FOUND OR m.estado <> 'sugerido' OR m.sugerencia->>'confianza' <> 'exacta' THEN
            v_saltados := v_saltados || jsonb_build_object('id', v_id, 'motivo', 'Ya no está lista para confirmar');
            CONTINUE;
        END IF;
        BEGIN
            PERFORM fn_banco_confirmar_interno(v_id, m.sugerencia->'lineas', 'lote', TRUE);
            v_ok := v_ok + 1;
        EXCEPTION WHEN OTHERS THEN
            v_saltados := v_saltados || jsonb_build_object('id', v_id, 'motivo', SQLERRM);
        END;
    END LOOP;
    -- Lo que quedó abierto se recalcula con los saldos nuevos.
    PERFORM fn_banco_sugerir_interno(NULL);
    RETURN jsonb_build_object('confirmados', v_ok, 'saltados', v_saltados);
END $$;

CREATE OR REPLACE FUNCTION rpc_banco_exportar(p_desde DATE DEFAULT NULL, p_hasta DATE DEFAULT NULL,
                                              p_incluir_exportados BOOLEAN DEFAULT FALSE, p_marcar BOOLEAN DEFAULT TRUE)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_filas JSONB; v_ids UUID[];
BEGIN
    PERFORM fn_banco_exigir(TRUE);
    IF p_marcar THEN PERFORM pg_advisory_xact_lock(hashtext('sicom.banco_conciliacion')); END IF;
    WITH x AS (
        SELECT bc.id, m.fecha, c.cuenta_contable AS cuenta_banco, m.cuenta AS cuenta_corriente,
               CASE WHEN m.abono > 0 THEN 'abono' ELSE 'cargo' END AS sentido,
               bc.destino, bc.cod_aux, a.rut, coalesce(a.nombre, p.nombre) AS nombre,
               bc.tipo_doc, bc.folio, bc.cuenta_contable, bc.monto, m.glosa, bc.glosa AS glosa_linea,
               m.num_doc AS doc_banco, bc.exportado_at
          FROM banco_conciliacion bc
          JOIN banco_movimiento m ON m.id = bc.movimiento_id
          JOIN banco_cartola c ON c.id = m.cartola_id
          LEFT JOIN softland_auxiliar a ON a.cod_aux = bc.cod_aux
          LEFT JOIN proveedores p ON p.id = bc.proveedor_id
         WHERE bc.deshecho_at IS NULL
           AND (p_incluir_exportados OR bc.exportado_at IS NULL)
           AND (p_desde IS NULL OR m.fecha >= p_desde) AND (p_hasta IS NULL OR m.fecha <= p_hasta)
         ORDER BY m.fecha, m.id, bc.folio
         LIMIT 10000
    )
    SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]'), array_agg(x.id) INTO v_filas, v_ids FROM x;
    IF p_marcar AND v_ids IS NOT NULL THEN
        UPDATE banco_conciliacion SET exportado_at = NOW(), exportado_por = auth.uid()
         WHERE id = ANY(v_ids) AND exportado_at IS NULL;
    END IF;
    RETURN jsonb_build_object('filas', v_filas, 'n', coalesce(array_length(v_ids, 1), 0));
END $$;

-- ─── 5. Aprueba OTRA persona: ni quien envió ni quien firmó en este ciclo ───
CREATE OR REPLACE FUNCTION rpc_cierre_aprobar(p_periodo DATE)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_per DATE := fn_cierre_periodo(p_periodo); v cierre_mes%ROWTYPE; v_snap JSONB;
BEGIN
    PERFORM fn_cierre_exigir(true);
    SELECT * INTO v FROM cierre_mes WHERE periodo = v_per FOR UPDATE;
    IF NOT FOUND OR v.estado <> 'en_revision' THEN
        RAISE EXCEPTION 'Solo se aprueba un mes en revisión.' USING ERRCODE = '55000';
    END IF;
    -- La firma vigente puede haber sido re-firmada por otro: la bitácora (desde
    -- la última reapertura) dice quién preparó de verdad.
    IF v.preparado_por = auth.uid()
       OR EXISTS (SELECT 1 FROM cierre_mes_item WHERE periodo = v_per AND firmado_por = auth.uid())
       OR EXISTS (SELECT 1 FROM cierre_mes_evento e
                   WHERE e.periodo = v_per AND e.actor = auth.uid() AND e.evento IN ('firmado','enviado')
                     AND e.id > coalesce((SELECT max(r.id) FROM cierre_mes_evento r
                                           WHERE r.periodo = v_per AND r.evento = 'reabierto'), 0)) THEN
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

-- ─── 6. Bitácora del cierre: tampoco TRUNCATE ───────────────────────────────
DROP TRIGGER IF EXISTS trg_cierre_evento_sin_truncate ON cierre_mes_evento;
CREATE TRIGGER trg_cierre_evento_sin_truncate BEFORE TRUNCATE ON cierre_mes_evento
    FOR EACH STATEMENT EXECUTE FUNCTION fn_trg_cierre_evento_inmutable();
REVOKE TRUNCATE ON cierre_mes_evento FROM anon, authenticated, service_role;

-- ─── 7. Validador de secretos: solo para las funciones del sistema ──────────
REVOKE ALL ON FUNCTION fn_sistema_secreto_valido(TEXT, TEXT) FROM PUBLIC, anon, authenticated;

-- Permisos de las funciones reemplazadas (CREATE OR REPLACE los conserva; se
-- reafirman por si alguna se creó de nuevo).
REVOKE ALL ON FUNCTION rpc_estado_pago_ajuste(UUID, NUMERIC, TEXT, UUID, TEXT), rpc_estado_pago_enviar(UUID, INTEGER),
                       rpc_banco_confirmar(UUID, JSONB, BOOLEAN), rpc_banco_confirmar_lote(UUID[]),
                       rpc_banco_exportar(DATE, DATE, BOOLEAN, BOOLEAN), rpc_cierre_aprobar(DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_estado_pago_ajuste(UUID, NUMERIC, TEXT, UUID, TEXT), rpc_estado_pago_enviar(UUID, INTEGER),
                          rpc_banco_confirmar(UUID, JSONB, BOOLEAN), rpc_banco_confirmar_lote(UUID[]),
                          rpc_banco_exportar(DATE, DATE, BOOLEAN, BOOLEAN), rpc_cierre_aprobar(DATE) TO authenticated;
REVOKE ALL ON FUNCTION rpc_estado_pago_responder(TEXT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rpc_estado_pago_responder(TEXT, TEXT, TEXT, TEXT, JSONB) TO anon, authenticated;

COMMIT;
