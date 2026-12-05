-- ============================================================================
-- SICOM-ICEO | 751 — Bodega: el conteo físico ajusta el stock + mínimos reales
-- ============================================================================
-- Contexto (05-12-2026, auditoría de bodega):
--
--   1. CRÍTICO — «Finalizar conteo» solo dejaba el conteo en 'completado'. No
--      había pantalla que llamara a rpc_aprobar_conteo_inventario, así que el
--      stock nunca se corregía. Un conteo lleva 140 días 'en_proceso' (0 líneas).
--      Al revisar el backend:
--        · rpc_aprobar_conteo_inventario y rpc_registrar_ajuste_inventario son
--          SECURITY DEFINER, GRANT a authenticated y NO validan rol: cualquier
--          usuario con sesión (un operador de taller) podía ajustar stock a mano
--          y además firmar a nombre de otro (p_usuario_id / p_supervisor_id /
--          p_autorizado_por venían del cliente). MIG563 los reescribió y no
--          tenían el chequeo de MIG189.
--        · El ajuste en sí está bien (MIG563): movimiento + stock (upsert) +
--          kardex + capas FIFO. No se toca esa lógica.
--      → Ambas funciones exigen ahora fn_inventario_puede_aprobar():
--        inventario/approve con default administrador + subgerente_operaciones
--        (respeta overrides de Admin: hoy jefe_operaciones lo tiene, y a un
--        jefe de bodega se le da con usuario_permisos_extra). Una conexión
--        directa/servicio (scripts de carga, auth.uid() NULL y sin JWT
--        authenticated) sigue pudiendo, como en MIG563.
--      → Con sesión, quien firma es SIEMPRE auth.uid() (no lo que mande el
--        cliente).
--      → Estado nuevo 'cancelado' + rpc_cancelar_conteo_inventario con motivo
--        obligatorio (para cerrar el conteo pegado).
--      → Trigger: un conteo no pasa a 'aprobado'/'cancelado' por UPDATE directo
--        (la RLS de bodeguero permite UPDATE): solo por las RPC. Y un conteo
--        aprobado/cancelado ya no admite cambios en sus líneas.
--
--   2. ALTO — 1.682 productos con stock_minimo = 10 (el maestro del 10-06-2026
--      lo puso de relleno; la columna tiene DEFAULT 0). 1.188 de 1.722 filas de
--      stock salían «bajo mínimo»: la alerta no servía.
--      Cómo se distingue el relleno de un mínimo real:
--        · productos no tiene auditoría de cambios (auditoria_eventos tiene 0
--          filas de productos), pero sí updated_at con trigger.
--        · 1.660 productos con 10 tienen updated_at = created_at (± 1 min):
--          nadie los tocó desde la carga → relleno seguro → mínimo 0.
--        · 22 sí se tocaron después (21-25/09, en lotes con la misma hora:
--          costos de ingresos, no edición del mínimo). Como no se puede saber
--          qué cambió, se aplica la regla conservadora: se ponen en 0 solo si
--          no tuvieron movimientos en 180 días. Los demás quedan en 10.
--      Respaldo: bk_751_stock_minimo (id, codigo, valor anterior, updated_at).
--      Reversa: UPDATE productos p SET stock_minimo = b.stock_minimo_anterior
--               FROM bk_751_stock_minimo b WHERE b.producto_id = p.id;
--
-- IDEMPOTENTE: CREATE OR REPLACE / IF NOT EXISTS; el respaldo no se pisa.
-- ============================================================================

BEGIN;

-- ── 0. PRECHECKS ─────────────────────────────────────────────────────────────
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_tiene_permiso_modulo') THEN
        RAISE EXCEPTION 'STOP — falta fn_tiene_permiso_modulo (MIG189/656).';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_consumir_inventario_fifo') THEN
        RAISE EXCEPTION 'STOP — falta fn_consumir_inventario_fifo.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_stock_bodega_producto') THEN
        RAISE EXCEPTION 'STOP — falta uq_stock_bodega_producto (MIG563).';
    END IF;
END $$;


-- ── 1. Conteo cancelable ─────────────────────────────────────────────────────
ALTER TABLE public.conteos_inventario
    ADD COLUMN IF NOT EXISTS motivo_cancelacion TEXT,
    ADD COLUMN IF NOT EXISTS cancelado_por UUID REFERENCES public.usuarios_perfil(id),
    ADD COLUMN IF NOT EXISTS cancelado_at TIMESTAMPTZ;

ALTER TABLE public.conteos_inventario DROP CONSTRAINT IF EXISTS conteos_inventario_estado_check;
ALTER TABLE public.conteos_inventario ADD CONSTRAINT conteos_inventario_estado_check
    CHECK (estado::text = ANY (ARRAY['en_proceso', 'completado', 'aprobado', 'cancelado']));


-- ── 2. Quién aprueba (una sola regla para backend y pantalla) ───────────────
CREATE OR REPLACE FUNCTION public.fn_inventario_puede_aprobar()
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT CASE
        -- Conexión directa / service_role (scripts de carga): sin JWT de usuario.
        WHEN auth.uid() IS NULL AND COALESCE(auth.role(), '') NOT IN ('authenticated', 'anon') THEN true
        ELSE public.fn_tiene_permiso_modulo('inventario', 'approve',
                 ARRAY['administrador', 'subgerente_operaciones']::text[])
    END;
$$;
REVOKE ALL ON FUNCTION public.fn_inventario_puede_aprobar() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_inventario_puede_aprobar() TO authenticated;


-- ── 3. Guardas: el estado final solo lo ponen las RPC ───────────────────────
CREATE OR REPLACE FUNCTION public.fn_trg_conteo_estado_guarda()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    -- Scripts por conexión directa quedan libres (cargar-conteo-fisico.mjs).
    IF auth.uid() IS NULL THEN RETURN NEW; END IF;
    IF current_setting('sicom.conteo_rpc', true) = 'on' THEN RETURN NEW; END IF;

    IF OLD.estado IN ('aprobado', 'cancelado') THEN
        RAISE EXCEPTION 'Este conteo ya está %: no admite cambios.', OLD.estado;
    END IF;
    IF NEW.estado IN ('aprobado', 'cancelado') AND NEW.estado IS DISTINCT FROM OLD.estado THEN
        RAISE EXCEPTION 'Para % un conteo use el botón de la pantalla de conteos.',
            CASE NEW.estado WHEN 'aprobado' THEN 'aprobar' ELSE 'cancelar' END;
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_conteo_estado_guarda ON public.conteos_inventario;
CREATE TRIGGER trg_conteo_estado_guarda
    BEFORE UPDATE ON public.conteos_inventario
    FOR EACH ROW EXECUTE FUNCTION public.fn_trg_conteo_estado_guarda();

CREATE OR REPLACE FUNCTION public.fn_trg_conteo_detalle_guarda()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    v_estado TEXT;
BEGIN
    IF auth.uid() IS NULL THEN RETURN COALESCE(NEW, OLD); END IF;
    IF current_setting('sicom.conteo_rpc', true) = 'on' THEN RETURN COALESCE(NEW, OLD); END IF;
    SELECT estado INTO v_estado FROM conteos_inventario
     WHERE id = COALESCE(NEW.conteo_id, OLD.conteo_id);
    IF v_estado IN ('aprobado', 'cancelado') THEN
        RAISE EXCEPTION 'El conteo ya está %: no se pueden cambiar sus líneas.', v_estado;
    END IF;
    RETURN COALESCE(NEW, OLD);
END;
$$;
DROP TRIGGER IF EXISTS trg_conteo_detalle_guarda ON public.conteo_detalle;
CREATE TRIGGER trg_conteo_detalle_guarda
    BEFORE INSERT OR UPDATE OR DELETE ON public.conteo_detalle
    FOR EACH ROW EXECUTE FUNCTION public.fn_trg_conteo_detalle_guarda();


-- ── 4. Ajuste de inventario: misma lógica MIG563 + autorización ─────────────
CREATE OR REPLACE FUNCTION public.rpc_registrar_ajuste_inventario(
    p_bodega_id      UUID,
    p_producto_id    UUID,
    p_cantidad       NUMERIC,
    p_motivo         TEXT,
    p_usuario_id     UUID,
    p_ot_id          UUID DEFAULT NULL,
    p_autorizado_por UUID DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_stock          RECORD;
    v_tipo           tipo_movimiento_enum;
    v_abs_cantidad   NUMERIC(12,3);
    v_nuevo_stock    NUMERIC(12,3);
    v_movimiento_id  UUID;
    v_costo_capa     NUMERIC;
    v_unidad         VARCHAR;
    v_disp_fifo      NUMERIC;
    v_fifo           JSONB := NULL;
    v_capa_id        UUID := NULL;
BEGIN
    -- [MIG751] Autorización fail-closed. Antes cualquier sesión podía ajustar.
    IF NOT public.fn_inventario_puede_aprobar() THEN
        RAISE EXCEPTION 'No autorizado: solo la jefatura de bodega puede ajustar el stock.'
            USING ERRCODE = '42501';
    END IF;
    -- [MIG751] Con sesión, quien registra y autoriza es quien está conectado.
    IF auth.uid() IS NOT NULL THEN
        p_usuario_id := auth.uid();
        IF p_autorizado_por IS NOT NULL THEN p_autorizado_por := auth.uid(); END IF;
    END IF;

    IF p_motivo IS NULL OR LENGTH(TRIM(p_motivo)) = 0 THEN
        RAISE EXCEPTION 'Todo ajuste de inventario requiere motivo documentado.';
    END IF;

    v_abs_cantidad := ABS(p_cantidad);

    IF p_cantidad > 0 THEN
        v_tipo := 'ajuste_positivo';
    ELSIF p_cantidad < 0 THEN
        v_tipo := 'ajuste_negativo';
        IF p_ot_id IS NULL AND p_autorizado_por IS NULL THEN
            RAISE EXCEPTION 'Ajuste negativo requiere OT asociada o autorización de un supervisor.';
        END IF;
    ELSE
        RAISE EXCEPTION 'Cantidad de ajuste no puede ser 0.';
    END IF;

    SELECT cantidad, costo_promedio INTO v_stock
      FROM stock_bodega
     WHERE bodega_id = p_bodega_id AND producto_id = p_producto_id
       FOR UPDATE;

    IF NOT FOUND THEN
        v_stock.cantidad := 0;
        v_stock.costo_promedio := 0;
    END IF;

    v_nuevo_stock := v_stock.cantidad + p_cantidad;

    IF v_nuevo_stock < 0 THEN
        RAISE EXCEPTION 'Ajuste resultaria en stock negativo. Stock actual: %, ajuste: %',
            v_stock.cantidad, p_cantidad;
    END IF;

    v_movimiento_id := gen_random_uuid();

    INSERT INTO movimientos_inventario (
        id, bodega_id, producto_id, tipo, cantidad, costo_unitario,
        ot_id, motivo, usuario_id
    ) VALUES (
        v_movimiento_id, p_bodega_id, p_producto_id, v_tipo, v_abs_cantidad,
        v_stock.costo_promedio, p_ot_id, p_motivo, p_usuario_id
    );

    INSERT INTO stock_bodega (bodega_id, producto_id, cantidad, costo_promedio, ultimo_movimiento)
    VALUES (p_bodega_id, p_producto_id, v_nuevo_stock, v_stock.costo_promedio, NOW())
    ON CONFLICT (bodega_id, producto_id) DO UPDATE
       SET cantidad = EXCLUDED.cantidad,
           ultimo_movimiento = NOW();

    INSERT INTO kardex (
        id, bodega_id, producto_id, movimiento_id, fecha, tipo,
        cantidad_movimiento, cantidad_anterior, cantidad_posterior,
        costo_unitario, costo_promedio_anterior, costo_promedio_posterior,
        valor_movimiento, valor_stock_posterior
    ) VALUES (
        gen_random_uuid(), p_bodega_id, p_producto_id, v_movimiento_id, NOW(), v_tipo,
        v_abs_cantidad, v_stock.cantidad, v_nuevo_stock,
        v_stock.costo_promedio, v_stock.costo_promedio, v_stock.costo_promedio,
        v_abs_cantidad * v_stock.costo_promedio, v_nuevo_stock * v_stock.costo_promedio
    );

    IF v_tipo = 'ajuste_positivo' THEN
        SELECT COALESCE(
                 NULLIF(v_stock.costo_promedio, 0),
                 NULLIF(p.costo_unitario_actual, 0),
                 (SELECT ic.costo_unitario FROM inventario_capas ic
                   WHERE ic.producto_id = p_producto_id AND ic.bodega_id = p_bodega_id
                     AND ic.costo_unitario > 0
                   ORDER BY ic.fecha_recepcion DESC, ic.created_at DESC LIMIT 1),
                 1),
               p.unidad_medida
          INTO v_costo_capa, v_unidad
          FROM productos p WHERE p.id = p_producto_id;

        INSERT INTO inventario_capas (
            producto_id, bodega_id, fecha_recepcion, folio_recepcion,
            cantidad_inicial, cantidad_disponible, unidad,
            costo_unitario, estado, created_by, created_at, updated_at
        ) VALUES (
            p_producto_id, p_bodega_id, CURRENT_DATE, 'AJUSTE-INVENTARIO',
            v_abs_cantidad, v_abs_cantidad, v_unidad,
            v_costo_capa, 'disponible', p_usuario_id, NOW(), NOW()
        ) RETURNING id INTO v_capa_id;
    ELSE
        SELECT COALESCE(SUM(cantidad_disponible), 0) INTO v_disp_fifo
          FROM inventario_capas
         WHERE producto_id = p_producto_id AND bodega_id = p_bodega_id
           AND estado = 'disponible';
        IF v_disp_fifo > 0 THEN
            v_fifo := fn_consumir_inventario_fifo(
                p_producto_id   := p_producto_id,
                p_bodega_id     := p_bodega_id,
                p_cantidad      := LEAST(v_disp_fifo, v_abs_cantidad),
                p_movimiento_id := v_movimiento_id,
                p_ot_id         := p_ot_id,
                p_consumido_por := p_usuario_id
            );
        END IF;
    END IF;

    RETURN jsonb_build_object(
        'movimiento_id', v_movimiento_id,
        'tipo', v_tipo,
        'impacto_valorizado', v_abs_cantidad * v_stock.costo_promedio,
        'stock_anterior', v_stock.cantidad,
        'stock_posterior', v_nuevo_stock,
        'motivo', p_motivo,
        'autorizado_por', p_autorizado_por,
        'capa_creada_id', v_capa_id,
        'fifo', v_fifo
    );
END;
$$;


-- ── 5. Aprobar conteo: autorización + firma de quien está conectado ─────────
CREATE OR REPLACE FUNCTION public.rpc_aprobar_conteo_inventario(
    p_conteo_id     UUID,
    p_supervisor_id UUID
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_conteo         RECORD;
    v_linea          RECORD;
    v_ajustes        INTEGER := 0;
    v_positivos      INTEGER := 0;
    v_negativos      INTEGER := 0;
    v_valor_pos      NUMERIC(15,2) := 0;
    v_valor_neg      NUMERIC(15,2) := 0;
    v_resultado      JSONB;
BEGIN
    IF NOT public.fn_inventario_puede_aprobar() THEN
        RAISE EXCEPTION 'No autorizado: el conteo lo aprueba la jefatura de bodega.'
            USING ERRCODE = '42501';
    END IF;
    IF auth.uid() IS NOT NULL THEN
        p_supervisor_id := auth.uid();
    END IF;
    IF p_supervisor_id IS NULL THEN
        RAISE EXCEPTION 'Falta quién aprueba el conteo.';
    END IF;

    SELECT * INTO v_conteo
      FROM conteos_inventario
     WHERE id = p_conteo_id
       FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Conteo no encontrado.';
    END IF;

    IF v_conteo.estado != 'completado' THEN
        RAISE EXCEPTION 'Solo se puede aprobar un conteo terminado. Estado actual: %.', v_conteo.estado;
    END IF;

    PERFORM set_config('sicom.conteo_rpc', 'on', true);

    FOR v_linea IN
        SELECT cd.*, p.nombre AS producto_nombre, p.codigo AS producto_codigo
          FROM conteo_detalle cd
          JOIN productos p ON p.id = cd.producto_id
         WHERE cd.conteo_id = p_conteo_id
           AND cd.diferencia != 0
           AND cd.ajuste_aplicado = false
         ORDER BY p.codigo
    LOOP
        SELECT rpc_registrar_ajuste_inventario(
            p_bodega_id      := v_conteo.bodega_id,
            p_producto_id    := v_linea.producto_id,
            p_cantidad       := v_linea.diferencia,
            p_motivo         := 'Ajuste por conteo físico #' || p_conteo_id::TEXT ||
                                ' del ' || COALESCE(v_conteo.fecha_inicio::DATE::TEXT, 's/f') ||
                                '. Sistema ' || v_linea.stock_sistema ||
                                ' → físico ' || v_linea.stock_fisico ||
                                ' (' || v_linea.producto_codigo || ' ' || v_linea.producto_nombre || ')',
            p_usuario_id     := p_supervisor_id,
            p_autorizado_por := p_supervisor_id
        ) INTO v_resultado;

        UPDATE conteo_detalle
           SET ajuste_aplicado = true,
               movimiento_ajuste_id = (v_resultado->>'movimiento_id')::UUID
         WHERE id = v_linea.id;

        v_ajustes := v_ajustes + 1;
        IF v_linea.diferencia > 0 THEN
            v_positivos := v_positivos + 1;
            v_valor_pos := v_valor_pos + COALESCE(v_linea.diferencia_valorizada, 0);
        ELSE
            v_negativos := v_negativos + 1;
            v_valor_neg := v_valor_neg + COALESCE(v_linea.diferencia_valorizada, 0);
        END IF;
    END LOOP;

    UPDATE conteos_inventario
       SET estado = 'aprobado',
           supervisor_aprobacion_id = p_supervisor_id,
           fecha_fin = COALESCE(fecha_fin, NOW())
     WHERE id = p_conteo_id;

    PERFORM set_config('sicom.conteo_rpc', 'off', true);

    RETURN jsonb_build_object(
        'conteo_id', p_conteo_id,
        'ajustes_generados', v_ajustes,
        'ajustes_positivos', v_positivos,
        'ajustes_negativos', v_negativos,
        'valor_sobrante', v_valor_pos,
        'valor_faltante', v_valor_neg,
        'valor_total_ajustes', v_valor_pos + v_valor_neg,
        'valor_neto', v_valor_pos - v_valor_neg,
        'aprobado_por', p_supervisor_id
    );
END;
$$;


-- ── 6. Cancelar un conteo (con motivo) ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.rpc_cancelar_conteo_inventario(
    p_conteo_id UUID,
    p_motivo    TEXT
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_conteo RECORD;
    v_user   UUID := auth.uid();
BEGIN
    IF v_user IS NULL THEN RAISE EXCEPTION 'No autenticado.' USING ERRCODE = '42501'; END IF;
    IF p_motivo IS NULL OR LENGTH(TRIM(p_motivo)) < 5 THEN
        RAISE EXCEPTION 'Escriba por qué se cancela el conteo (mínimo 5 letras).';
    END IF;

    SELECT * INTO v_conteo FROM conteos_inventario WHERE id = p_conteo_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Conteo no encontrado.'; END IF;
    IF v_conteo.estado NOT IN ('en_proceso', 'completado') THEN
        RAISE EXCEPTION 'Este conteo ya está %: no se puede cancelar.', v_conteo.estado;
    END IF;
    -- Cancela la jefatura, o quien lo empezó.
    IF NOT (public.fn_inventario_puede_aprobar() OR v_conteo.responsable_id = v_user) THEN
        RAISE EXCEPTION 'No autorizado: cancela quien empezó el conteo o la jefatura de bodega.'
            USING ERRCODE = '42501';
    END IF;

    PERFORM set_config('sicom.conteo_rpc', 'on', true);
    UPDATE conteos_inventario
       SET estado = 'cancelado',
           motivo_cancelacion = TRIM(p_motivo),
           cancelado_por = v_user,
           cancelado_at = NOW(),
           fecha_fin = COALESCE(fecha_fin, NOW())
     WHERE id = p_conteo_id;
    PERFORM set_config('sicom.conteo_rpc', 'off', true);

    RETURN jsonb_build_object('conteo_id', p_conteo_id, 'estado', 'cancelado');
END;
$$;
REVOKE ALL ON FUNCTION public.rpc_cancelar_conteo_inventario(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_cancelar_conteo_inventario(UUID, TEXT) TO authenticated;

-- Los GRANT de las dos funciones reescritas se conservan (CREATE OR REPLACE);
-- se reafirman por si acaso.
REVOKE EXECUTE ON FUNCTION public.rpc_aprobar_conteo_inventario(UUID, UUID) FROM anon, PUBLIC;
GRANT  EXECUTE ON FUNCTION public.rpc_aprobar_conteo_inventario(UUID, UUID) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_registrar_ajuste_inventario(UUID, UUID, NUMERIC, TEXT, UUID, UUID, UUID) FROM anon, PUBLIC;
GRANT  EXECUTE ON FUNCTION public.rpc_registrar_ajuste_inventario(UUID, UUID, NUMERIC, TEXT, UUID, UUID, UUID) TO authenticated;


-- ── 7. Mínimos de relleno → 0 (con respaldo) ────────────────────────────────
CREATE TABLE IF NOT EXISTS public.bk_751_stock_minimo (
    producto_id           UUID PRIMARY KEY,
    codigo                TEXT,
    stock_minimo_anterior NUMERIC,
    updated_at_anterior   TIMESTAMPTZ,
    criterio              TEXT NOT NULL,
    respaldado_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.bk_751_stock_minimo ENABLE ROW LEVEL SECURITY;  -- sin políticas: solo SQL
REVOKE ALL ON public.bk_751_stock_minimo FROM anon, authenticated;

INSERT INTO public.bk_751_stock_minimo (producto_id, codigo, stock_minimo_anterior, updated_at_anterior, criterio)
SELECT p.id, p.codigo, p.stock_minimo, p.updated_at,
       CASE WHEN p.updated_at <= p.created_at + INTERVAL '1 minute'
            THEN 'sin_editar_desde_carga'
            ELSE 'editado_pero_sin_movimiento_180d' END
  FROM public.productos p
 WHERE p.stock_minimo = 10
   AND (
        p.updated_at <= p.created_at + INTERVAL '1 minute'
        OR NOT EXISTS (SELECT 1 FROM public.movimientos_inventario m
                        WHERE m.producto_id = p.id
                          AND m.created_at > NOW() - INTERVAL '180 days')
   )
ON CONFLICT (producto_id) DO NOTHING;

UPDATE public.productos p
   SET stock_minimo = 0
  FROM public.bk_751_stock_minimo b
 WHERE b.producto_id = p.id
   AND p.stock_minimo = 10;


-- ── 8. Validación ────────────────────────────────────────────────────────────
SELECT 'MIG751 OK' AS resultado,
       (SELECT count(*) FROM public.bk_751_stock_minimo) AS minimos_respaldados,
       (SELECT count(*) FROM public.productos WHERE stock_minimo = 10) AS quedan_en_10,
       (SELECT count(*) FROM public.stock_bodega s JOIN public.productos p ON p.id = s.producto_id
         WHERE s.cantidad < COALESCE(p.stock_minimo, 0)) AS filas_bajo_minimo;

COMMIT;
