-- ============================================================================
-- MIG749 · El repuesto llega solo al mecánico, y él sabe en qué va
-- ============================================================================
--
-- LO QUE PIDIÓ MANUEL (05-12-2026)
-- Bodega, EPP y el taller con flujos claros: «el jefe de taller sabe poco de
-- tecnología… y los mecánicos tampoco».
--
-- LO QUE SE ENCONTRÓ
-- 1. «Pedir insumos» desde la NC (rpc_nc_insumo_agregar) dejaba el repuesto
--    APROBADO y no emitía el vale. Es el mismo olvido que MIG395 arregló en
--    los otros caminos: 35 repuestos aprobados sin vale desde septiembre.
--    El mecánico veía «Aprobado» en verde y bodega nunca se enteraba.
-- 2. Cuando llega una compra, el repuesto pasa a «recibido» y se avisa al
--    jefe «emitir vale»: otro botón que alguien tiene que acordarse de apretar.
-- 3. El mecánico nunca sabe si su repuesto está listo ni si se lo entregaron:
--    el chip se quedaba en «En vale · TKT-…» para siempre.
-- 4. 20 vales abiertos con 89 a 151 días: nadie los cierra.
--
-- CÓMO QUEDA
-- 1. Pedir insumos desde la NC emite el vale, como todo lo aprobado.
-- 2. Lo que llega de compra entra solo al vale y bodega recibe el aviso
--    «Llegó: entregar». Si el ítem venía de un vale (bodega lo mandó a comprar),
--    se entrega con ese mismo vale.
-- 3. v_ot_recursos_estado traduce todo a 6 estados en palabras de taller:
--    esperando_jefe · bodega_consiguiendo · listo_retirar · entregado ·
--    rechazado · (y la fecha de cada paso). Lo lee el teléfono del mecánico,
--    la portada del jefe y la de bodega.
-- 4. rpc_bodega_cerrar_pendientes: bodega cierra en bloque, CON MOTIVO, vales
--    y aprobados viejos («se entregó por fuera», «ya no se necesita»).
-- ============================================================================

BEGIN;

-- ── 1. El vale automático también toma lo recibido de compra ────────────────
DO $$
DECLARE v_def text;
BEGIN
    v_def := pg_get_functiondef('public.fn_vale_auto_recurso(uuid)'::regprocedure);
    IF position($q$v_r.estado <> 'aprobado'$q$ IN v_def) = 0 THEN
        RAISE EXCEPTION 'MIG749: fn_vale_auto_recurso cambió, revisar a mano';
    END IF;
    v_def := replace(v_def, $q$v_r.estado <> 'aprobado'$q$, $q$v_r.estado NOT IN ('aprobado','recibido')$q$);
    EXECUTE v_def;
END $$;

-- ── 2. Pedir insumos desde la NC emite el vale ─────────────────────────────
DO $$
DECLARE v_def text; v_old text; v_new text;
BEGIN
    v_def := pg_get_functiondef('public.rpc_nc_insumo_agregar(uuid,numeric,uuid,text,text,text,text[])'::regprocedure);
    v_old := $q$) RETURNING id INTO v_id;$q$;
    -- La primera aparición es la del INSERT en ot_recursos_solicitados (la
    -- segunda es nc_materiales, sin OT, que entra al vale cuando haya OT).
    IF position(v_old IN v_def) = 0 OR position('fn_vale_auto_recurso' IN v_def) > 0 THEN
        RAISE EXCEPTION 'MIG749: rpc_nc_insumo_agregar cambió, revisar a mano';
    END IF;
    v_new := v_old || E'\n\n        -- [MIG749] Aprobado ES vale: antes quedaba aprobado y bodega no se enteraba.\n'
                   || E'        BEGIN PERFORM fn_vale_auto_recurso(v_id); EXCEPTION WHEN OTHERS THEN\n'
                   || E'            RAISE WARNING ''MIG749 vale auto: %'', SQLERRM; END;\n';
    v_def := overlay(v_def PLACING v_new FROM position(v_old IN v_def) FOR length(v_old));
    EXECUTE v_def;
END $$;

-- ── 3. Lo que llega de compra va solo al vale ──────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_trg_recurso_recibido()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE r RECORD; v_u RECORD; v_folio TEXT; v_tk UUID; v_tk_folio TEXT; v_pat TEXT;
BEGIN
    IF NEW.cantidad_recibida >= NEW.cantidad_comprada THEN
        FOR r IN
            SELECT rs.id, rs.ot_id, rs.ticket_id, COALESCE(rs.descripcion, pr.nombre) AS descripcion,
                   COALESCE(rs.cantidad_aprobada, rs.cantidad) AS cant, rs.unidad
              FROM ot_recursos_solicitados rs
              LEFT JOIN productos pr ON pr.id = rs.producto_id
             WHERE rs.oc_item_id = NEW.id AND rs.estado = 'en_compra'
        LOOP
            UPDATE ot_recursos_solicitados SET estado = 'recibido', updated_at = NOW() WHERE id = r.id;

            -- [MIG749] Si no venía de un vale, entra solo al vale del equipo.
            v_tk := r.ticket_id;
            IF v_tk IS NULL THEN
                BEGIN
                    v_tk := fn_vale_auto_recurso(r.id);
                EXCEPTION WHEN OTHERS THEN
                    RAISE WARNING 'MIG749 vale de lo recibido: %', SQLERRM;
                END;
            END IF;

            BEGIN
                SELECT o.folio, COALESCE(a.patente, a.codigo) INTO v_folio, v_pat
                  FROM ordenes_trabajo o LEFT JOIN activos a ON a.id = o.activo_id WHERE o.id = r.ot_id;
                SELECT folio INTO v_tk_folio FROM bodega_tickets WHERE id = v_tk;
                FOR v_u IN
                    SELECT id, rol FROM usuarios_perfil
                     WHERE activo = true
                       AND rol IN ('administrador','jefe_mantenimiento','supervisor','bodeguero')
                LOOP
                    INSERT INTO alertas (tipo, titulo, mensaje, severidad, entidad_tipo, entidad_id,
                                         destinatario_id, leida, created_at)
                    VALUES ('recurso_recibido',
                            'Llegó el repuesto: ' || COALESCE(v_pat, v_folio, 'equipo'),
                            'Llegó a bodega: ' || r.cant || ' ' || COALESCE(r.unidad,'un') || ' de '
                              || r.descripcion
                              || CASE WHEN v_tk_folio IS NOT NULL
                                      THEN ' — listo para entregar con el vale ' || v_tk_folio
                                      ELSE ' — preparar la entrega' END,
                            'info', 'recurso_ot', r.ot_id, v_u.id, false, NOW());
                END LOOP;
            EXCEPTION WHEN OTHERS THEN NULL;
            END;
        END LOOP;
    END IF;
    RETURN NEW;
END $function$;

-- ── 4. En qué va cada repuesto, en palabras de taller ─────────────────────
CREATE OR REPLACE VIEW public.v_ot_recursos_estado
WITH (security_invoker = true) AS
SELECT
    rs.id AS recurso_id,
    rs.ot_id,
    o.folio AS ot_folio,
    o.activo_id,
    COALESCE(a.patente, a.codigo) AS patente,
    COALESCE(rs.descripcion, pr.nombre) AS descripcion,
    COALESCE(rs.cantidad_aprobada, rs.cantidad) AS cantidad,
    COALESCE(rs.unidad, pr.unidad_medida) AS unidad,
    rs.estado AS estado_sistema,
    bt.folio AS vale_folio,
    bt.estado AS vale_estado,
    COALESCE(bti.cantidad_entregada, 0) AS cantidad_entregada,
    COALESCE(st.stock, 0) AS stock_bodega,
    CASE
        WHEN rs.estado = 'solicitado' THEN 'esperando_jefe'
        WHEN rs.estado = 'rechazado' THEN 'rechazado'
        WHEN bt.estado = 'entregado'
          OR (bti.id IS NOT NULL AND COALESCE(bti.cantidad_entregada,0) >= bti.cantidad_solicitada)
             THEN 'entregado'
        WHEN rs.estado IN ('en_vale','recibido') AND bt.estado IN ('emitido','parcial')
         AND (rs.estado = 'recibido' OR rs.producto_id IS NULL
              OR COALESCE(st.stock,0) >= COALESCE(rs.cantidad_aprobada, rs.cantidad) - COALESCE(bti.cantidad_entregada,0))
             THEN 'listo_retirar'
        ELSE 'bodega_consiguiendo'
    END AS estado_simple,
    rs.nota_jefe,
    rs.created_at AS pedido_at,
    rs.validado_at,
    CASE WHEN bt.estado IN ('entregado','parcial') THEN bt.updated_at END AS entregado_at,
    rs.solicitado_por,
    rs.no_conformidad_id
FROM ot_recursos_solicitados rs
JOIN ordenes_trabajo o ON o.id = rs.ot_id
LEFT JOIN activos a ON a.id = o.activo_id
LEFT JOIN productos pr ON pr.id = rs.producto_id
LEFT JOIN bodega_tickets bt ON bt.id = rs.ticket_id AND bt.estado <> 'anulado'
LEFT JOIN LATERAL (
    SELECT i.id, i.cantidad_solicitada, i.cantidad_entregada
      FROM bodega_ticket_items i
     WHERE i.ticket_id = rs.ticket_id AND i.recurso_id = rs.id
     ORDER BY i.created_at DESC LIMIT 1) bti ON TRUE
LEFT JOIN LATERAL (
    SELECT SUM(sb.cantidad) AS stock FROM stock_bodega sb WHERE sb.producto_id = rs.producto_id) st ON TRUE;

GRANT SELECT ON public.v_ot_recursos_estado TO authenticated;

COMMENT ON VIEW public.v_ot_recursos_estado IS
  'MIG749: estado del repuesto en palabras de taller (esperando_jefe, bodega_consiguiendo, listo_retirar, entregado, rechazado) para el mecánico, el jefe y bodega.';

-- ── 5. Bodega cierra lo viejo, con motivo ──────────────────────────────────
CREATE OR REPLACE FUNCTION public.rpc_bodega_cerrar_pendientes(
    p_ticket_ids uuid[] DEFAULT '{}',
    p_recurso_ids uuid[] DEFAULT '{}',
    p_motivo text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
    v_user uuid := auth.uid(); v_rol text := fn_user_rol();
    v_nom text; v_tk int := 0; v_rs int := 0; v_nota text;
BEGIN
    IF v_user IS NULL THEN RAISE EXCEPTION 'No autenticado'; END IF;
    IF v_rol NOT IN ('administrador','bodeguero','operador_abastecimiento','jefe_mantenimiento',
                     'supervisor','subgerente_operaciones') THEN
        RAISE EXCEPTION 'Solo bodega o la jefatura cierran pendientes (rol: %)', v_rol;
    END IF;
    IF length(btrim(COALESCE(p_motivo, ''))) < 5 THEN
        RAISE EXCEPTION 'Escriba por qué se cierra (ej. «se entregó sin vale», «ya no se necesita»).';
    END IF;
    SELECT COALESCE(nombre_completo, email) INTO v_nom FROM usuarios_perfil WHERE id = v_user;
    v_nota := 'Cerrado por ' || COALESCE(v_nom, 'bodega') || ' el ' || to_char(NOW(), 'DD-MM-YYYY')
              || ': ' || btrim(p_motivo);

    -- Vales: nada entregado ⇒ anulado; algo entregado ⇒ queda entregado con lo que salió.
    UPDATE bodega_tickets bt
       SET estado = CASE WHEN EXISTS (SELECT 1 FROM bodega_ticket_items i
                                       WHERE i.ticket_id = bt.id AND COALESCE(i.cantidad_entregada,0) > 0)
                         THEN 'entregado' ELSE 'anulado' END,
           observacion = COALESCE(observacion, '') || ' | ' || v_nota,
           updated_at = NOW()
     WHERE bt.id = ANY (COALESCE(p_ticket_ids, '{}'))
       AND bt.estado IN ('emitido', 'parcial');
    GET DIAGNOSTICS v_tk = ROW_COUNT;

    -- Los repuestos de esos vales (sin entregar) y los aprobados sueltos.
    UPDATE ot_recursos_solicitados rs
       SET estado = 'rechazado',
           nota_jefe = TRIM(BOTH ' · ' FROM COALESCE(nota_jefe, '') || ' · ' || v_nota),
           updated_at = NOW()
     WHERE (rs.id = ANY (COALESCE(p_recurso_ids, '{}'))
            OR rs.ticket_id = ANY (COALESCE(p_ticket_ids, '{}')))
       AND rs.estado IN ('aprobado', 'en_vale', 'recibido')
       AND NOT EXISTS (SELECT 1 FROM bodega_ticket_items i
                        WHERE i.recurso_id = rs.id AND COALESCE(i.cantidad_entregada,0) > 0);
    GET DIAGNOSTICS v_rs = ROW_COUNT;

    RETURN jsonb_build_object('vales', v_tk, 'repuestos', v_rs);
END $$;

REVOKE ALL ON FUNCTION public.rpc_bodega_cerrar_pendientes(uuid[], uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_bodega_cerrar_pendientes(uuid[], uuid[], text) TO authenticated;

SELECT json_build_object(
  'por_estado', (SELECT json_object_agg(estado_simple, n) FROM
                   (SELECT estado_simple, count(*) n FROM v_ot_recursos_estado GROUP BY 1) x),
  'vale_auto_ok', (SELECT position('recibido' IN pg_get_functiondef('public.fn_vale_auto_recurso(uuid)'::regprocedure)) > 0),
  'nc_insumo_ok', (SELECT position('fn_vale_auto_recurso' IN pg_get_functiondef('public.rpc_nc_insumo_agregar(uuid,numeric,uuid,text,text,text,text[])'::regprocedure)) > 0)
) AS resultado;

COMMIT;
