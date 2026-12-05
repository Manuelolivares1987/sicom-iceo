-- Prueba de MIG761 contra producción: todo se deshace al final con RAISE ROLLBACK_OK.
-- ============================================================================
-- MIG761 · Bodega y combustible del panel sin señal (Ola 2 offline)
-- ============================================================================
-- Manuel (05-12-2026), «ver todo + operar»: sin señal se ve lo último cargado
-- y lo operacional se encola en el teléfono y se sube solo. Para que reintentar
-- nunca duplique, los dos RPC que usa la bodega en el patio aceptan ahora un
-- identificador del teléfono (p_client_uuid, opcional):
--
-- 1. rpc_registrar_salida_combustible_valorizada (Cargar combustible): la carga
--    queda con client_uuid en combustible_kardex_valorizado (índice único
--    parcial). Repetir el mismo client_uuid devuelve la misma carga con
--    ya_registrado = true, ANTES de validar: si no, la regla «una patente
--    externa, una carga al día» (MIG437) rechazaría el reintento contra la
--    misma carga. Una carga NUEVA sigue pasando por todas las reglas: si el
--    servidor la rechaza al subir, queda «no aceptada» en Pendientes.
-- 2. rpc_entregar_ticket_bodega (Entregar vales): cada entrega (puede ser
--    parcial) se anota en bodega_ticket_entregas_cliente con su resultado.
--
-- Compatibilidad: el parámetro nuevo va al final con DEFAULT NULL. Quien llama
-- sin él (pantallas viejas, rpc_registrar_despacho_combustible_con_sellos y
-- rpc_registrar_venta_franke, que usan argumentos con nombre) sigue igual.
-- Se borra la firma vieja para no dejar dos versiones (PostgREST no sabría
-- cuál elegir).
-- ============================================================================

-- ── 1. Carga de combustible ────────────────────────────────────────────────
ALTER TABLE combustible_kardex_valorizado ADD COLUMN IF NOT EXISTS client_uuid UUID;
COMMENT ON COLUMN combustible_kardex_valorizado.client_uuid IS
    'MIG761: identificador del teléfono (carga hecha sin señal). Reintentar con el mismo no duplica.';
CREATE UNIQUE INDEX IF NOT EXISTS uq_comb_kardex_client_uuid
    ON combustible_kardex_valorizado (client_uuid) WHERE client_uuid IS NOT NULL;

DROP FUNCTION IF EXISTS public.rpc_registrar_salida_combustible_valorizada(p_estanque_id uuid, p_litros numeric, p_destino_tipo character varying, p_motivo text, p_equipo_id uuid, p_ot_id uuid, p_ceco_id uuid, p_faena_id uuid, p_cliente_nombre character varying, p_fecha_movimiento timestamp with time zone, p_observacion text, p_evidencia_url text, p_vehiculo_externo_id uuid, p_foto_medidor_inicial_url text, p_foto_medidor_final_url text, p_foto_patente_url text, p_firma_receptor_url text, p_nombre_receptor character varying, p_rut_receptor character varying, p_foto_patente_lat numeric, p_foto_patente_lon numeric, p_foto_patente_ts timestamp with time zone, p_foto_medidor_inicial_lat numeric, p_foto_medidor_inicial_lon numeric, p_foto_medidor_inicial_ts timestamp with time zone, p_foto_medidor_final_lat numeric, p_foto_medidor_final_lon numeric, p_foto_medidor_final_ts timestamp with time zone, p_lectura_medidor_inicial_lt numeric, p_lectura_medidor_final_lt numeric, p_kilometraje_vehiculo numeric, p_autorizar_recarga_dia boolean, p_motivo_recarga_dia text);

CREATE FUNCTION public.rpc_registrar_salida_combustible_valorizada(p_estanque_id uuid, p_litros numeric, p_destino_tipo character varying, p_motivo text, p_equipo_id uuid DEFAULT NULL::uuid, p_ot_id uuid DEFAULT NULL::uuid, p_ceco_id uuid DEFAULT NULL::uuid, p_faena_id uuid DEFAULT NULL::uuid, p_cliente_nombre character varying DEFAULT NULL::character varying, p_fecha_movimiento timestamp with time zone DEFAULT NULL::timestamp with time zone, p_observacion text DEFAULT NULL::text, p_evidencia_url text DEFAULT NULL::text, p_vehiculo_externo_id uuid DEFAULT NULL::uuid, p_foto_medidor_inicial_url text DEFAULT NULL::text, p_foto_medidor_final_url text DEFAULT NULL::text, p_foto_patente_url text DEFAULT NULL::text, p_firma_receptor_url text DEFAULT NULL::text, p_nombre_receptor character varying DEFAULT NULL::character varying, p_rut_receptor character varying DEFAULT NULL::character varying, p_foto_patente_lat numeric DEFAULT NULL::numeric, p_foto_patente_lon numeric DEFAULT NULL::numeric, p_foto_patente_ts timestamp with time zone DEFAULT NULL::timestamp with time zone, p_foto_medidor_inicial_lat numeric DEFAULT NULL::numeric, p_foto_medidor_inicial_lon numeric DEFAULT NULL::numeric, p_foto_medidor_inicial_ts timestamp with time zone DEFAULT NULL::timestamp with time zone, p_foto_medidor_final_lat numeric DEFAULT NULL::numeric, p_foto_medidor_final_lon numeric DEFAULT NULL::numeric, p_foto_medidor_final_ts timestamp with time zone DEFAULT NULL::timestamp with time zone, p_lectura_medidor_inicial_lt numeric DEFAULT NULL::numeric, p_lectura_medidor_final_lt numeric DEFAULT NULL::numeric, p_kilometraje_vehiculo numeric DEFAULT NULL::numeric, p_autorizar_recarga_dia boolean DEFAULT false, p_motivo_recarga_dia text DEFAULT NULL::text, p_client_uuid uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_user_id     UUID := auth.uid();
    v_rol         TEXT;
    v_estanque    combustible_estanques%ROWTYPE;
    v_stock_post  NUMERIC;
    v_cpp_actual  NUMERIC;
    v_valor_post  NUMERIC;
    v_costo_total NUMERIC;
    v_kardex_id   UUID;
    v_folio       VARCHAR;
    v_fecha       TIMESTAMPTZ;
    v_tipo_kardex VARCHAR(30);
    v_externo_ok  BOOLEAN;
    v_diff_med    NUMERIC;
    v_warn_med    TEXT;
    v_es_despacho_fisico BOOLEAN;
    -- MIG437
    v_cargas_previas INT := 0;
    v_detalle_previo TEXT;
    v_autoriza       BOOLEAN := false;
    -- MIG761
    v_prev           combustible_kardex_valorizado%ROWTYPE;
BEGIN
    IF v_user_id IS NULL THEN RAISE EXCEPTION 'No autenticado'; END IF;

    -- MIG761: la carga hecha sin señal se reintenta con el mismo client_uuid.
    -- Si ya entró, se devuelve la misma (sin volver a validar: la regla de
    -- «una carga al día» la rechazaría contra sí misma).
    IF p_client_uuid IS NOT NULL THEN
        SELECT * INTO v_prev FROM combustible_kardex_valorizado WHERE client_uuid = p_client_uuid;
        IF v_prev.id IS NOT NULL THEN
            RETURN jsonb_build_object(
                'success', true, 'ya_registrado', true,
                'kardex_id', v_prev.id, 'folio', v_prev.folio_movimiento,
                'litros_salida', v_prev.litros_salida,
                'cpp_vigente', v_prev.costo_unitario_movimiento,
                'costo_total', ROUND((v_prev.litros_salida * COALESCE(v_prev.costo_unitario_movimiento, 0))::numeric, 2),
                'stock_nuevo', v_prev.stock_lt_despues,
                'tipo_movimiento_kardex', v_prev.tipo_movimiento,
                'recarga_dia_autorizada', COALESCE(v_prev.recarga_dia_autorizada, false));
        END IF;
    END IF;
    v_rol := fn_user_rol();
    IF v_rol NOT IN ('administrador','supervisor','subgerente_operaciones',
                     'jefe_mantenimiento','operador_abastecimiento','bodeguero') THEN
        RAISE EXCEPTION 'Rol % no autorizado para salida de combustible', v_rol;
    END IF;

    IF p_litros IS NULL OR p_litros <= 0 THEN
        RAISE EXCEPTION 'litros debe ser > 0';
    END IF;
    IF p_motivo IS NULL OR LENGTH(TRIM(p_motivo)) < 5 THEN
        RAISE EXCEPTION 'motivo es obligatorio (min 5 caracteres)';
    END IF;
    IF p_destino_tipo NOT IN ('equipo','ot','ceco','faena','consumo_interno','venta_externa') THEN
        RAISE EXCEPTION 'destino_tipo invalido: %', p_destino_tipo;
    END IF;

    v_es_despacho_fisico := p_destino_tipo <> 'consumo_interno';
    v_fecha := COALESCE(p_fecha_movimiento, NOW());

    IF p_vehiculo_externo_id IS NOT NULL THEN
        SELECT activo INTO v_externo_ok
          FROM vehiculos_autorizados_externos WHERE id = p_vehiculo_externo_id;
        IF v_externo_ok IS NULL THEN
            RAISE EXCEPTION 'Vehiculo externo % no encontrado', p_vehiculo_externo_id;
        END IF;
        IF NOT v_externo_ok THEN
            RAISE EXCEPTION 'Vehiculo externo % NO esta autorizado (activo=false)', p_vehiculo_externo_id;
        END IF;
        IF p_kilometraje_vehiculo IS NULL OR p_kilometraje_vehiculo < 0 THEN
            RAISE EXCEPTION 'Kilometraje del vehiculo es OBLIGATORIO para despachos a vehiculo externo.';
        END IF;

        -- MIG437: una patente externa = una carga por dia. El trigger es el
        -- candado; aca se resuelve si hay autorizacion valida y se dan los
        -- mensajes que el operador puede entender.
        SELECT COUNT(*),
               STRING_AGG(FORMAT('%s a las %s (%s lt, registro de %s)',
                                 c.folio, c.hora, c.litros, c.registrado_por), ' | ')
          INTO v_cargas_previas, v_detalle_previo
          FROM fn_cargas_externo_del_dia(p_vehiculo_externo_id, v_fecha) c;

        IF v_cargas_previas > 0 THEN
            IF NOT COALESCE(p_autorizar_recarga_dia, false) THEN
                RAISE EXCEPTION
                    'Esta patente YA recibio combustible hoy: %. No se puede cargar dos veces el mismo dia.',
                    v_detalle_previo
                    USING HINT = 'Si la carga anterior fue un error, corrigela antes de repetir. Si esta segunda carga es real, un administrador o supervisor debe autorizarla indicando el motivo.';
            END IF;
            IF v_rol NOT IN ('administrador','supervisor','subgerente_operaciones') THEN
                RAISE EXCEPTION
                    'Tu rol (%) no puede autorizar una segunda carga del dia a la misma patente. Esta patente ya recibio: %',
                    v_rol, v_detalle_previo;
            END IF;
            IF p_motivo_recarga_dia IS NULL OR LENGTH(TRIM(p_motivo_recarga_dia)) < 10 THEN
                RAISE EXCEPTION 'Para autorizar la segunda carga del dia hay que declarar el motivo (minimo 10 caracteres).';
            END IF;
            v_autoriza := true;
        END IF;
    END IF;

    IF v_es_despacho_fisico THEN
        IF p_foto_patente_url IS NULL OR length(trim(p_foto_patente_url)) = 0 THEN
            RAISE EXCEPTION 'Foto de la patente del vehiculo es OBLIGATORIA para todo despacho.';
        END IF;
        IF p_foto_medidor_inicial_url IS NULL OR length(trim(p_foto_medidor_inicial_url)) = 0 THEN
            RAISE EXCEPTION 'Foto del medidor INICIAL es OBLIGATORIA para todo despacho.';
        END IF;
        IF p_foto_medidor_final_url IS NULL OR length(trim(p_foto_medidor_final_url)) = 0 THEN
            RAISE EXCEPTION 'Foto del medidor FINAL es OBLIGATORIA para todo despacho.';
        END IF;
        IF p_firma_receptor_url IS NULL OR length(trim(p_firma_receptor_url)) = 0 THEN
            RAISE EXCEPTION 'Firma del receptor es OBLIGATORIA para todo despacho.';
        END IF;
        IF p_nombre_receptor IS NULL OR length(trim(p_nombre_receptor)) < 3 THEN
            RAISE EXCEPTION 'Nombre del receptor es OBLIGATORIO (min 3 caracteres).';
        END IF;
        IF p_rut_receptor IS NULL OR length(trim(p_rut_receptor)) < 7 THEN
            RAISE EXCEPTION 'RUT del receptor es OBLIGATORIO.';
        END IF;
    END IF;

    IF p_destino_tipo = 'equipo' AND p_equipo_id IS NULL AND p_vehiculo_externo_id IS NULL THEN
        RAISE EXCEPTION 'destino=equipo requiere equipo_id O vehiculo_externo_id';
    END IF;
    IF p_destino_tipo = 'ot' AND p_ot_id IS NULL THEN
        RAISE EXCEPTION 'destino=ot requiere ot_id';
    END IF;
    IF p_destino_tipo = 'ceco' AND p_ceco_id IS NULL THEN
        RAISE EXCEPTION 'destino=ceco requiere ceco_id';
    END IF;
    IF p_destino_tipo = 'faena' AND p_faena_id IS NULL THEN
        RAISE EXCEPTION 'destino=faena requiere faena_id';
    END IF;

    SELECT * INTO v_estanque FROM combustible_estanques WHERE id = p_estanque_id FOR UPDATE;
    IF v_estanque.id IS NULL THEN
        RAISE EXCEPTION 'Estanque % no existe', p_estanque_id;
    END IF;
    IF NOT v_estanque.activo THEN
        RAISE EXCEPTION 'Estanque % no esta activo', v_estanque.codigo;
    END IF;
    IF v_estanque.stock_teorico_lt < p_litros THEN
        RAISE EXCEPTION 'Stock insuficiente en estanque %: actual % lt, solicitado % lt',
            v_estanque.codigo, v_estanque.stock_teorico_lt, p_litros;
    END IF;

    v_cpp_actual  := COALESCE(v_estanque.costo_promedio_lt, 0);
    v_costo_total := ROUND((p_litros * v_cpp_actual)::numeric, 2);
    v_stock_post  := v_estanque.stock_teorico_lt - p_litros;
    v_valor_post  := ROUND((v_stock_post * v_cpp_actual)::numeric, 2);

    v_tipo_kardex := CASE
        WHEN p_vehiculo_externo_id IS NOT NULL THEN 'salida_externa'
        WHEN p_destino_tipo = 'equipo'         THEN 'salida_equipo'
        WHEN p_destino_tipo = 'venta_externa'  THEN 'salida_venta'
        ELSE                                        'salida_despacho'
    END;

    IF p_lectura_medidor_inicial_lt IS NOT NULL
       AND p_lectura_medidor_final_lt IS NOT NULL THEN
        v_diff_med := p_lectura_medidor_final_lt - p_lectura_medidor_inicial_lt;
        IF v_diff_med > 0 AND ABS(v_diff_med - p_litros) > GREATEST(p_litros * 0.03, 1) THEN
            v_warn_med := FORMAT('Diferencia medidor %.2f lt vs declarado %.2f lt', v_diff_med, p_litros);
        END IF;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname='fn_generar_folio_salida_combustible') THEN
        SELECT fn_generar_folio_salida_combustible() INTO v_folio;
    ELSE
        v_folio := 'SCB-' || TO_CHAR(v_fecha, 'YYYYMMDD-HH24MISS');
    END IF;

    v_kardex_id := gen_random_uuid();
    INSERT INTO combustible_kardex_valorizado (
        id, estanque_id, fecha_movimiento, tipo_movimiento, folio_movimiento,
        equipo_id, ceco_id, cliente_nombre_manual,
        litros_entrada, litros_salida, costo_unitario_movimiento,
        stock_lt_despues, costo_promedio_lt_despues, valor_stock_despues,
        evidencia_url, observacion, created_by,
        vehiculo_externo_id, foto_medidor_inicial_url, foto_medidor_final_url,
        foto_patente_url, firma_receptor_url, nombre_receptor, rut_receptor,
        kilometraje_vehiculo,
        recarga_dia_autorizada, recarga_dia_motivo, recarga_dia_autorizada_por,
        client_uuid
    ) VALUES (
        v_kardex_id, p_estanque_id, v_fecha, v_tipo_kardex, v_folio,
        p_equipo_id, p_ceco_id, p_cliente_nombre,
        0, p_litros, v_cpp_actual,
        v_stock_post, v_cpp_actual, v_valor_post,
        p_evidencia_url, p_observacion, v_user_id,
        p_vehiculo_externo_id, p_foto_medidor_inicial_url, p_foto_medidor_final_url,
        p_foto_patente_url, p_firma_receptor_url, p_nombre_receptor, p_rut_receptor,
        p_kilometraje_vehiculo,
        v_autoriza,
        CASE WHEN v_autoriza THEN TRIM(p_motivo_recarga_dia) END,
        CASE WHEN v_autoriza THEN v_user_id END,
        p_client_uuid
    );

    -- FIX MIG187: la columna de valor vuelve a moverse junto con los litros,
    -- en la misma transaccion y con la fila bloqueada (FOR UPDATE de arriba).
    UPDATE combustible_estanques
       SET stock_teorico_lt  = v_stock_post,
           valor_total_stock = v_valor_post,
           updated_at        = NOW()
     WHERE id = p_estanque_id;

    RETURN jsonb_build_object(
        'success',         true,
        'kardex_id',       v_kardex_id,
        'folio',           v_folio,
        'estanque_codigo', v_estanque.codigo,
        'litros_salida',   p_litros,
        'destino_tipo',    p_destino_tipo,
        'cpp_vigente',     v_cpp_actual,
        'costo_total',     v_costo_total,
        'stock_anterior',  v_estanque.stock_teorico_lt,
        'stock_nuevo',     v_stock_post,
        'valor_stock_nuevo', v_valor_post,
        'tipo_movimiento_kardex', v_tipo_kardex,
        'warning_medidor', v_warn_med,
        'kilometraje_vehiculo', p_kilometraje_vehiculo,
        'recarga_dia_autorizada', v_autoriza,
        'ya_registrado', false
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_registrar_salida_combustible_valorizada(p_estanque_id uuid, p_litros numeric, p_destino_tipo character varying, p_motivo text, p_equipo_id uuid, p_ot_id uuid, p_ceco_id uuid, p_faena_id uuid, p_cliente_nombre character varying, p_fecha_movimiento timestamp with time zone, p_observacion text, p_evidencia_url text, p_vehiculo_externo_id uuid, p_foto_medidor_inicial_url text, p_foto_medidor_final_url text, p_foto_patente_url text, p_firma_receptor_url text, p_nombre_receptor character varying, p_rut_receptor character varying, p_foto_patente_lat numeric, p_foto_patente_lon numeric, p_foto_patente_ts timestamp with time zone, p_foto_medidor_inicial_lat numeric, p_foto_medidor_inicial_lon numeric, p_foto_medidor_inicial_ts timestamp with time zone, p_foto_medidor_final_lat numeric, p_foto_medidor_final_lon numeric, p_foto_medidor_final_ts timestamp with time zone, p_lectura_medidor_inicial_lt numeric, p_lectura_medidor_final_lt numeric, p_kilometraje_vehiculo numeric, p_autorizar_recarga_dia boolean, p_motivo_recarga_dia text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_registrar_salida_combustible_valorizada(p_estanque_id uuid, p_litros numeric, p_destino_tipo character varying, p_motivo text, p_equipo_id uuid, p_ot_id uuid, p_ceco_id uuid, p_faena_id uuid, p_cliente_nombre character varying, p_fecha_movimiento timestamp with time zone, p_observacion text, p_evidencia_url text, p_vehiculo_externo_id uuid, p_foto_medidor_inicial_url text, p_foto_medidor_final_url text, p_foto_patente_url text, p_firma_receptor_url text, p_nombre_receptor character varying, p_rut_receptor character varying, p_foto_patente_lat numeric, p_foto_patente_lon numeric, p_foto_patente_ts timestamp with time zone, p_foto_medidor_inicial_lat numeric, p_foto_medidor_inicial_lon numeric, p_foto_medidor_inicial_ts timestamp with time zone, p_foto_medidor_final_lat numeric, p_foto_medidor_final_lon numeric, p_foto_medidor_final_ts timestamp with time zone, p_lectura_medidor_inicial_lt numeric, p_lectura_medidor_final_lt numeric, p_kilometraje_vehiculo numeric, p_autorizar_recarga_dia boolean, p_motivo_recarga_dia text, uuid) TO authenticated, service_role;

-- ── 2. Entrega de vales ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS bodega_ticket_entregas_cliente (
    client_uuid UUID PRIMARY KEY,
    ticket_id   UUID NOT NULL REFERENCES bodega_tickets(id) ON DELETE CASCADE,
    resultado   JSONB NOT NULL,
    created_by  UUID,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE bodega_ticket_entregas_cliente IS
    'MIG761: entregas de vales hechas desde el teléfono (client_uuid). Solo la escribe/lee rpc_entregar_ticket_bodega.';
CREATE INDEX IF NOT EXISTS idx_bodega_ticket_entregas_cliente_ticket ON bodega_ticket_entregas_cliente (ticket_id);
-- Solo la usa el RPC (SECURITY DEFINER): sin políticas, nadie la lee por la API.
ALTER TABLE bodega_ticket_entregas_cliente ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bodega_ticket_entregas_cliente FROM anon, authenticated;

DROP FUNCTION IF EXISTS public.rpc_entregar_ticket_bodega(uuid, uuid, jsonb, character varying, text);

CREATE FUNCTION public.rpc_entregar_ticket_bodega(p_ticket_id uuid, p_bodega_id uuid, p_entregas jsonb, p_entregado_a character varying DEFAULT NULL::character varying, p_firma_bodeguero_url text DEFAULT NULL::text, p_client_uuid uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_user UUID := auth.uid(); v_rol TEXT := fn_user_rol();
    v_tk RECORD; v_ti RECORD; e RECORD;
    v_activo UUID; v_faena UUID; v_ceco UUID;
    v_items JSONB := '[]'::JSONB; v_salida JSONB; v_folio TEXT; v_falta INT;
    v_sin_prod TEXT[] := '{}';
    v_tipo tipo_salida_bodega_enum;
    v_prev JSONB; v_res JSONB;  -- MIG761
BEGIN
    IF v_user IS NULL THEN RAISE EXCEPTION 'No autenticado'; END IF;

    -- MIG761: la entrega hecha sin señal se reintenta con el mismo client_uuid;
    -- si ya entró, se devuelve lo mismo (el vale puede estar ya «entregado»).
    IF p_client_uuid IS NOT NULL THEN
        SELECT resultado INTO v_prev FROM bodega_ticket_entregas_cliente WHERE client_uuid = p_client_uuid;
        IF v_prev IS NOT NULL THEN RETURN v_prev || jsonb_build_object('ya_registrado', true); END IF;
    END IF;
    IF v_rol NOT IN ('administrador','bodeguero','supervisor','jefe_mantenimiento','subgerente_operaciones') THEN
        RAISE EXCEPTION 'Rol % no autorizado para entregar', v_rol; END IF;

    SELECT * INTO v_tk FROM bodega_tickets WHERE id = p_ticket_id;
    IF v_tk.id IS NULL THEN RAISE EXCEPTION 'Ticket no existe'; END IF;
    IF v_tk.estado IN ('entregado','anulado') THEN
        RAISE EXCEPTION 'Ticket % ya esta % — no se puede volver a usar', v_tk.folio, v_tk.estado; END IF;
    IF p_bodega_id IS NULL THEN RAISE EXCEPTION 'Debe elegir la bodega de despacho'; END IF;

    -- [MIG375] Dos formas de imputar, según cómo nació el vale.
    v_tipo := CASE WHEN v_tk.ot_id IS NOT NULL THEN 'ot' ELSE 'ceco' END::tipo_salida_bodega_enum;

    IF v_tk.ceco_id IS NOT NULL THEN
        v_ceco := v_tk.ceco_id;                       -- el vale ya dice a qué CECO va
    ELSE
        v_activo := v_tk.activo_id;
        SELECT faena_id INTO v_faena FROM ordenes_trabajo WHERE id = v_tk.ot_id;
        IF v_activo IS NULL THEN
            SELECT activo_id INTO v_activo FROM ordenes_trabajo WHERE id = v_tk.ot_id;
        END IF;
        SELECT ceco_id INTO v_ceco FROM activos WHERE id = v_activo;
        IF v_ceco IS NULL AND v_faena IS NULL THEN
            SELECT faena_id INTO v_faena FROM activos WHERE id = v_activo;
        END IF;
        IF v_ceco IS NULL THEN
            SELECT id INTO v_ceco FROM centros_costo
             WHERE faena_id = v_faena AND COALESCE(activo, TRUE) ORDER BY created_at LIMIT 1;
        END IF;
        IF v_ceco IS NULL THEN SELECT id INTO v_ceco FROM centros_costo WHERE codigo = 'CECO-BODEGA' LIMIT 1; END IF;
        IF v_ceco IS NULL THEN SELECT id INTO v_ceco FROM centros_costo WHERE COALESCE(activo, TRUE) ORDER BY created_at LIMIT 1; END IF;
    END IF;

    FOR e IN SELECT * FROM jsonb_to_recordset(p_entregas) AS x(ticket_item_id UUID, cantidad NUMERIC)
    LOOP
        IF e.cantidad IS NULL OR e.cantidad <= 0 THEN CONTINUE; END IF;
        SELECT * INTO v_ti FROM bodega_ticket_items WHERE id = e.ticket_item_id AND ticket_id = p_ticket_id;
        IF v_ti.id IS NULL THEN RAISE EXCEPTION 'Item no pertenece al ticket'; END IF;
        IF e.cantidad > (v_ti.cantidad_solicitada - v_ti.cantidad_entregada) THEN
            RAISE EXCEPTION 'Cantidad supera lo pendiente en "%"', COALESCE(v_ti.descripcion, 'item'); END IF;
        IF v_ti.producto_id IS NOT NULL THEN
            v_items := v_items || jsonb_build_object('producto_id', v_ti.producto_id,
                                                    'cantidad', e.cantidad, 'unidad', v_ti.unidad);
        ELSE
            v_sin_prod := v_sin_prod || COALESCE(v_ti.descripcion, 'un ítem')::text;
        END IF;
    END LOOP;

    IF array_length(v_sin_prod, 1) > 0 THEN
        RAISE EXCEPTION 'Falta decir qué producto del catálogo es: %. Asígnelo en el vale y vuelva a entregar — sin producto el stock no baja.',
            array_to_string(v_sin_prod, ' · ')
            USING ERRCODE = 'check_violation';
    END IF;
    IF jsonb_array_length(v_items) = 0 THEN RAISE EXCEPTION 'No hay cantidades a entregar'; END IF;

    v_salida := rpc_registrar_salida_bodega(
        v_tipo, p_bodega_id, v_ceco, v_tk.ot_id,
        'Despacho ticket ' || v_tk.folio, v_items,
        p_entregado_a, NULL, v_tk.emitido_por, p_firma_bodeguero_url,
        'Ticket bodega ' || v_tk.folio);
    v_folio := v_salida->>'folio';

    FOR e IN SELECT * FROM jsonb_to_recordset(p_entregas) AS x(ticket_item_id UUID, cantidad NUMERIC)
    LOOP
        IF e.cantidad IS NULL OR e.cantidad <= 0 THEN CONTINUE; END IF;
        UPDATE bodega_ticket_items SET cantidad_entregada = cantidad_entregada + e.cantidad
         WHERE id = e.ticket_item_id AND ticket_id = p_ticket_id;
    END LOOP;

    SELECT COUNT(*) INTO v_falta FROM bodega_ticket_items
     WHERE ticket_id = p_ticket_id AND cantidad_entregada < cantidad_solicitada;

    UPDATE bodega_tickets
       SET estado = CASE WHEN v_falta = 0 THEN 'entregado' ELSE 'parcial' END,
           bodega_id = COALESCE(bodega_id, p_bodega_id),
           entregado_por = v_user,
           entregado_at = CASE WHEN v_falta = 0 THEN NOW() ELSE entregado_at END,
           updated_at = NOW()
     WHERE id = p_ticket_id;

    v_res := jsonb_build_object('success', TRUE, 'despacho_folio', v_folio,
                                'estado', CASE WHEN v_falta = 0 THEN 'entregado' ELSE 'parcial' END);
    IF p_client_uuid IS NOT NULL THEN
        -- Dos envíos simultáneos con el mismo client_uuid: el segundo choca acá
        -- (23505) y se deshace entero; el teléfono lo da por subido.
        INSERT INTO bodega_ticket_entregas_cliente (client_uuid, ticket_id, resultado, created_by)
        VALUES (p_client_uuid, p_ticket_id, v_res, v_user);
    END IF;
    RETURN v_res || jsonb_build_object('ya_registrado', false);
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_entregar_ticket_bodega(uuid, uuid, jsonb, character varying, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_entregar_ticket_bodega(uuid, uuid, jsonb, character varying, text, uuid) TO authenticated, service_role;




-- ── Prueba (todo se deshace con el RAISE final) ────────────────────────────
DO $$
DECLARE
    v_bod UUID := '4de46aed-f813-488b-b50b-ad9e3d251556';   -- bodeguero
    v_est UUID := '12da2a69-dc1b-4c86-b18b-0ab551d03339';   -- ROM-MINA-1
    v_ext UUID := '6a89bbb4-f72f-4aca-9a78-ddfbb4a347d8';   -- HRWL-50
    u1 UUID := gen_random_uuid(); u2 UUID := gen_random_uuid();
    u3 UUID := gen_random_uuid(); u4 UUID := gen_random_uuid();
    r1 JSONB; r2 JSONB; r3 JSONB; t1 JSONB; t2 JSONB;
    v_stock0 NUMERIC; v_stock1 NUMERIC; v_stock2 NUMERIC; v_n INT; v_msg TEXT; v_ent NUMERIC;
    v_fecha TIMESTAMPTZ := '2030-01-15 12:00:00-03';
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_bod, 'role', 'authenticated')::text, true);
    SELECT stock_teorico_lt INTO v_stock0 FROM combustible_estanques WHERE id = v_est;

    -- 1. Carga a patente externa con client_uuid
    r1 := rpc_registrar_salida_combustible_valorizada(
        p_estanque_id => v_est, p_litros => 50, p_destino_tipo => 'equipo', p_motivo => 'Prueba MIG761',
        p_fecha_movimiento => v_fecha, p_vehiculo_externo_id => v_ext, p_kilometraje_vehiculo => 1000,
        p_foto_medidor_inicial_url => 'x://ini', p_foto_medidor_final_url => 'x://fin', p_foto_patente_url => 'x://pat',
        p_firma_receptor_url => 'x://firma', p_nombre_receptor => 'Juan Prueba', p_rut_receptor => '11111111-1',
        p_client_uuid => u1);
    IF (r1->>'ya_registrado')::boolean THEN RAISE EXCEPTION 'FALLO: la primera dice ya_registrado'; END IF;
    SELECT stock_teorico_lt INTO v_stock1 FROM combustible_estanques WHERE id = v_est;
    IF v_stock1 <> v_stock0 - 50 THEN RAISE EXCEPTION 'FALLO: stock % -> %', v_stock0, v_stock1; END IF;
    RAISE NOTICE '1 carga nueva % (stock % -> %)', r1->>'folio', v_stock0, v_stock1;

    -- 2. Reintento con el MISMO client_uuid: misma carga, no descuenta de nuevo,
    --    y la regla «una carga al día» no la rechaza contra sí misma.
    r2 := rpc_registrar_salida_combustible_valorizada(
        p_estanque_id => v_est, p_litros => 50, p_destino_tipo => 'equipo', p_motivo => 'Prueba MIG761',
        p_fecha_movimiento => v_fecha, p_vehiculo_externo_id => v_ext, p_kilometraje_vehiculo => 1000,
        p_foto_medidor_inicial_url => 'x://ini', p_foto_medidor_final_url => 'x://fin', p_foto_patente_url => 'x://pat',
        p_firma_receptor_url => 'x://firma', p_nombre_receptor => 'Juan Prueba', p_rut_receptor => '11111111-1',
        p_client_uuid => u1);
    IF NOT (r2->>'ya_registrado')::boolean OR r2->>'kardex_id' <> r1->>'kardex_id' THEN
        RAISE EXCEPTION 'FALLO: reintento no devolvió la misma carga: %', r2; END IF;
    SELECT stock_teorico_lt INTO v_stock2 FROM combustible_estanques WHERE id = v_est;
    SELECT COUNT(*) INTO v_n FROM combustible_kardex_valorizado WHERE client_uuid = u1;
    IF v_stock2 <> v_stock1 OR v_n <> 1 THEN RAISE EXCEPTION 'FALLO: duplicó (stock %, filas %)', v_stock2, v_n; END IF;
    RAISE NOTICE '2 reintento = misma carga %', r2->>'folio';

    -- 3. Otra carga (otro client_uuid) a la misma patente el mismo día: la regla MIG437 sigue.
    BEGIN
        PERFORM rpc_registrar_salida_combustible_valorizada(
            p_estanque_id => v_est, p_litros => 20, p_destino_tipo => 'equipo', p_motivo => 'Prueba MIG761 b',
            p_fecha_movimiento => v_fecha, p_vehiculo_externo_id => v_ext, p_kilometraje_vehiculo => 1100,
            p_foto_medidor_inicial_url => 'x://ini', p_foto_medidor_final_url => 'x://fin', p_foto_patente_url => 'x://pat',
            p_firma_receptor_url => 'x://firma', p_nombre_receptor => 'Juan Prueba', p_rut_receptor => '11111111-1',
            p_client_uuid => u2);
        RAISE EXCEPTION 'FALLO: aceptó segunda carga del día';
    EXCEPTION WHEN raise_exception THEN
        GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
        IF v_msg LIKE 'FALLO%' THEN RAISE; END IF;
        RAISE NOTICE '3 segunda carga rechazada: %', left(v_msg, 80);
    END;

    -- 4. Sin client_uuid (pantalla vieja / otros RPC): funciona igual.
    r3 := rpc_registrar_salida_combustible_valorizada(
        p_estanque_id => v_est, p_litros => 5, p_destino_tipo => 'consumo_interno', p_motivo => 'Prueba sin uuid');
    IF NOT (r3->>'success')::boolean THEN RAISE EXCEPTION 'FALLO: sin uuid'; END IF;
    RAISE NOTICE '4 sin client_uuid ok %', r3->>'folio';

    -- 5. Entrega de vale con client_uuid y su reintento (la OT del vale se deja en ejecución para la prueba).
    UPDATE ordenes_trabajo SET estado = 'en_ejecucion' WHERE id = (SELECT ot_id FROM bodega_tickets WHERE id = '99a3e293-88db-49d8-b677-b819e659c6fb');
    SELECT cantidad_entregada INTO v_ent FROM bodega_ticket_items WHERE id = 'c92bd51b-c732-4bed-b806-5ab710d140a7';
    t1 := rpc_entregar_ticket_bodega('99a3e293-88db-49d8-b677-b819e659c6fb', 'c22c6913-72dc-49be-bb73-97bb49535d5d',
        '[{"ticket_item_id":"c92bd51b-c732-4bed-b806-5ab710d140a7","cantidad":1}]'::jsonb, 'Prueba', NULL, u3);
    t2 := rpc_entregar_ticket_bodega('99a3e293-88db-49d8-b677-b819e659c6fb', 'c22c6913-72dc-49be-bb73-97bb49535d5d',
        '[{"ticket_item_id":"c92bd51b-c732-4bed-b806-5ab710d140a7","cantidad":1}]'::jsonb, 'Prueba', NULL, u3);
    IF NOT (t2->>'ya_registrado')::boolean OR t2->>'despacho_folio' IS DISTINCT FROM t1->>'despacho_folio' THEN
        RAISE EXCEPTION 'FALLO: reintento de entrega %', t2; END IF;
    IF (SELECT cantidad_entregada FROM bodega_ticket_items WHERE id = 'c92bd51b-c732-4bed-b806-5ab710d140a7') <> v_ent + 1 THEN
        RAISE EXCEPTION 'FALLO: entregó dos veces'; END IF;
    RAISE NOTICE '5 entrega % (%), reintento = misma', t1->>'despacho_folio', t1->>'estado';
    -- 6. Otra entrega nueva sobre lo ya entregado: el servidor la rechaza (regla).
    BEGIN
        PERFORM rpc_entregar_ticket_bodega('99a3e293-88db-49d8-b677-b819e659c6fb', 'c22c6913-72dc-49be-bb73-97bb49535d5d',
            '[{"ticket_item_id":"c92bd51b-c732-4bed-b806-5ab710d140a7","cantidad":1}]'::jsonb, 'Prueba', NULL, u4);
        RAISE EXCEPTION 'FALLO: entregó de más';
    EXCEPTION WHEN raise_exception THEN
        GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
        IF v_msg LIKE 'FALLO%' THEN RAISE; END IF;
        RAISE NOTICE '6 entrega de más rechazada: %', left(v_msg, 80);
    END;

    -- 7. Permisos: anon no ejecuta; la tabla no se lee por la API.
    IF has_function_privilege('anon', 'rpc_entregar_ticket_bodega(uuid, uuid, jsonb, character varying, text, uuid)', 'EXECUTE')
       OR has_table_privilege('authenticated', 'bodega_ticket_entregas_cliente', 'SELECT') THEN
        RAISE EXCEPTION 'FALLO: permisos'; END IF;
    RAISE NOTICE '7 permisos ok';

    RAISE EXCEPTION 'ROLLBACK_OK %', 'MIG761 todo bien';
END $$;
