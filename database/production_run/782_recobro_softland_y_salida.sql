-- ============================================================================
-- MIG782 · Recobro con valores de Softland y respaldo de «cómo salió» el camión
-- ============================================================================
-- 17-12-2026, Manuel: «quisiera que sacara los valores automáticos desde
-- Softland y sacar a la brevedad el informe de recobro» y «el control de calidad
-- es la última puerta antes de entregar el camión: debería quedar con todas las
-- fotos de cómo se despachó, para así después recobrar».
--
--   1. rpc_recobro_softland: salidas de bodega y órdenes de compra cargadas al
--      camión (todos sus centros de costo) desde una fecha, con precio. Avisa lo
--      que es mantención, lo repetido entre OC y bodega y lo ya recobrado.
--   2. rpc_recobro_softland_agregar: las elegidas entran como partidas; el precio
--      lo pone la base, no la pantalla, y queda la referencia al documento.
--   3. rpc_recobro_completar_precios: partidas en $0 con producto conocido toman
--      el último precio de Softland.
--   4. El cliente del informe es el que tenía el camión al abrir la OT.
--   5. La auditoría de salida pide 8 fotos generales y la foto de lo que se
--      discute en un recobro. Solo las auditorías que se inicien desde ahora.
--   6. rpc_recobro_respaldo_salida: la foto de salida de cada hallazgo.
-- ============================================================================

BEGIN;

ALTER TABLE informe_recepcion_costos ADD COLUMN IF NOT EXISTS softland_ref TEXT;
COMMENT ON COLUMN informe_recepcion_costos.softland_ref IS
    '[MIG782] Línea de Softland que respalda la partida: B|tipo|bodega|nro_int|n (salida) u O|num_inter_oc|linea (OC).';
CREATE INDEX IF NOT EXISTS idx_irc_softland_ref
    ON informe_recepcion_costos (softland_ref) WHERE softland_ref IS NOT NULL;

-- ── Cliente que tenía el camión en una fecha ────────────────────────────────
CREATE OR REPLACE FUNCTION fn_recobro_cliente_en(p_activo_id UUID, p_en TIMESTAMPTZ)
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
    SELECT trim(h.cliente)
      FROM v_historial_arriendos h
     WHERE h.activo_id = p_activo_id
       AND h.fecha_inicio <= p_en
       AND trim(COALESCE(h.cliente, '')) !~* '^(sin contrato|arriendo)?$'
     ORDER BY h.fecha_inicio DESC
     LIMIT 1
$$;

-- ── Líneas de Softland cargadas a un camión ─────────────────────────────────
CREATE OR REPLACE FUNCTION fn_recobro_softland_lineas(p_activo_id UUID, p_desde DATE)
RETURNS TABLE (clave TEXT, fuente TEXT, fecha DATE, numero INT, origen TEXT, cod_prod TEXT,
               descripcion TEXT, cantidad NUMERIC, precio_unit NUMERIC, total NUMERIC, aviso TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
    WITH cc AS (SELECT codigo::text AS codigo FROM softland_cc WHERE activo_id = p_activo_id),
    bodega AS (
        SELECT concat_ws('|', 'B', d.tipo, d.cod_bode, d.nro_int, l.n) AS clave,
               d.fecha, d.folio AS numero, d.glosa AS origen,
               l.cod_prod::text AS cod_prod, l.des_prod AS descripcion,
               l.cantidad, l.precio_unit, l.total
          FROM softland_doc d
          JOIN softland_linea l USING (tipo, cod_bode, nro_int)
         WHERE d.codi_cc IN (SELECT codigo FROM cc)
           AND d.tipo = 'S' AND d.fecha >= p_desde
    ),
    compra AS (
        SELECT concat_ws('|', 'O', o.num_inter_oc, l.num_linea) AS clave,
               o.fecha_oc AS fecha, o.num_oc AS numero, o.proveedor AS origen,
               l.cod_prod, l.det_prod AS descripcion, l.cantidad, l.precio_unit, l.total
          FROM softland_oc o
          JOIN softland_oc_linea l USING (num_inter_oc)
         WHERE COALESCE(NULLIF(l.codi_cc, ''), o.codi_cc) IN (SELECT codigo FROM cc)
           AND o.estado = 'AP' AND o.fecha_oc >= p_desde
    ),
    todo AS (
        SELECT b.*, 'bodega'::text AS fuente, false AS repetida FROM bodega b
        UNION ALL
        SELECT c.*, 'oc', EXISTS (SELECT 1 FROM bodega b
                                   WHERE b.cod_prod = c.cod_prod
                                     AND b.fecha BETWEEN c.fecha AND c.fecha + 60)
          FROM compra c
    )
    SELECT t.clave, t.fuente, t.fecha, t.numero, t.origen, t.cod_prod,
           COALESCE(NULLIF(trim(t.descripcion), ''), t.cod_prod),
           t.cantidad, round(t.precio_unit), round(t.total),
           CASE WHEN t.repetida THEN 'Ya está en una salida de bodega: cobrarlo aquí lo duplica'
                WHEN t.descripcion ~* '(filtro|aceite|grasa|lubricante)'
                     THEN 'Parece mantención preventiva: no se recobra' END
      FROM todo t
     WHERE t.cantidad > 0 AND t.precio_unit > 0
       -- Seguros, GPS, permisos, revisión técnica, petróleo y compra del equipo.
       AND t.cod_prod !~ '^(SERSEGSEG|SERSEGMEN|SERSEGPCI|SERSEGSRT|CLUPETPET003|EQUMAQ)'
$$;

-- ── Lo que se puede traer al informe ────────────────────────────────────────
CREATE OR REPLACE FUNCTION rpc_recobro_softland(p_informe_id UUID, p_desde DATE DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
    v_activo UUID;
    v_desde  DATE;
BEGIN
    PERFORM fn_recobro_puede_editar(p_informe_id, true);
    SELECT i.activo_id, COALESCE(p_desde, (ot.created_at AT TIME ZONE 'America/Santiago')::date,
                                 i.fecha_recepcion, i.created_at::date)
      INTO v_activo, v_desde
      FROM informes_recepcion i
      LEFT JOIN ordenes_trabajo ot ON ot.id = i.ot_correctiva_id
     WHERE i.id = p_informe_id;

    RETURN jsonb_build_object(
        'desde', v_desde,
        'centros', (SELECT COALESCE(jsonb_agg(codigo ORDER BY codigo), '[]') FROM softland_cc WHERE activo_id = v_activo),
        'actualizado', (SELECT max(sincronizado_at) FROM softland_doc),
        'lineas', (
            SELECT COALESCE(jsonb_agg(to_jsonb(l) || jsonb_build_object('ya_en', u.folio)
                                      ORDER BY l.fecha, l.clave), '[]')
              FROM fn_recobro_softland_lineas(v_activo, v_desde) l
              LEFT JOIN LATERAL (
                    SELECT COALESCE(i.folio, 'otro informe') AS folio
                      FROM informe_recepcion_costos c
                      JOIN informes_recepcion i ON i.id = c.informe_id
                     WHERE c.softland_ref = l.clave AND i.estado <> 'cancelado'
                     LIMIT 1) u ON true));
END;
$$;

CREATE OR REPLACE FUNCTION rpc_recobro_softland_agregar(p_informe_id UUID, p_claves TEXT[])
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
    v_activo   UUID;
    v_producto UUID;
    v_partida  UUID;
    v_n        INT := 0;
    l          RECORD;
BEGIN
    PERFORM fn_recobro_puede_editar(p_informe_id, true);
    SELECT activo_id INTO v_activo FROM informes_recepcion WHERE id = p_informe_id;
    -- Dos personas a la vez no pueden cobrar la misma línea.
    PERFORM pg_advisory_xact_lock(hashtext('recobro_softland'), hashtext(v_activo::text));

    FOR l IN
        SELECT x.* FROM fn_recobro_softland_lineas(v_activo, DATE '2000-01-01') x
         WHERE x.clave = ANY (p_claves)
           AND NOT EXISTS (SELECT 1 FROM informe_recepcion_costos c
                             JOIN informes_recepcion i ON i.id = c.informe_id
                            WHERE c.softland_ref = x.clave AND i.estado <> 'cancelado')
         ORDER BY x.fecha, x.clave
    LOOP
        SELECT p.id INTO v_producto FROM productos p WHERE p.codigo = l.cod_prod LIMIT 1;
        -- Si el jefe ya anotó ese repuesto, se completa su partida: agregar otra
        -- cobraría dos veces lo mismo. Manda la cantidad del documento.
        v_partida := NULL;
        IF v_producto IS NOT NULL THEN
            SELECT c.id INTO v_partida FROM informe_recepcion_costos c
             WHERE c.informe_id = p_informe_id AND c.producto_id = v_producto AND c.softland_ref IS NULL
             ORDER BY c.cobrable_cliente DESC, c.created_at LIMIT 1;
        END IF;

        IF v_partida IS NOT NULL THEN
            UPDATE informe_recepcion_costos
               SET cantidad = l.cantidad, unidad = NULL, precio_unitario = l.precio_unit,
                   cobrable_cliente = true, softland_ref = l.clave,
                   editado_por = auth.uid(), editado_en = NOW()
             WHERE id = v_partida;
        ELSE
            INSERT INTO informe_recepcion_costos (
                informe_id, tipo, producto_id, descripcion, cantidad, precio_unitario,
                cobrable_cliente, softland_ref, editado_por, editado_en)
            VALUES (p_informe_id,
                    (CASE WHEN l.cod_prod LIKE 'SER%' THEN 'servicio_externo' ELSE 'repuesto' END)::tipo_costo_recepcion_enum,
                    v_producto, left(l.descripcion, 300), l.cantidad, l.precio_unit,
                    true, l.clave, auth.uid(), NOW());
        END IF;
        v_n := v_n + 1;
    END LOOP;
    RETURN v_n;
END;
$$;

-- ── Precio para lo que el jefe ya anotó ─────────────────────────────────────
CREATE OR REPLACE FUNCTION rpc_recobro_completar_precios(p_informe_id UUID)
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_n INT;
BEGIN
    PERFORM fn_recobro_puede_editar(p_informe_id, true);
    WITH falta AS (
        SELECT c.id, p.codigo::text AS codigo
          FROM informe_recepcion_costos c
          JOIN productos p ON p.id = c.producto_id
         WHERE c.informe_id = p_informe_id AND c.cobrable_cliente AND COALESCE(c.precio_unitario, 0) = 0
    ),
    precios AS (
        SELECT l.cod_prod::text AS codigo, d.fecha, 1 AS prioridad, l.precio_unit
          FROM softland_linea l JOIN softland_doc d USING (tipo, cod_bode, nro_int)
         WHERE l.cod_prod IN (SELECT codigo FROM falta) AND d.tipo = 'S' AND l.precio_unit > 0
        UNION ALL
        SELECT l.cod_prod, o.fecha_oc, 2, l.precio_unit
          FROM softland_oc_linea l JOIN softland_oc o USING (num_inter_oc)
         WHERE l.cod_prod IN (SELECT codigo FROM falta) AND o.estado = 'AP' AND l.precio_unit > 0
    ),
    ultimo AS (SELECT DISTINCT ON (codigo) codigo, round(precio_unit) AS precio
                 FROM precios ORDER BY codigo, fecha DESC, prioridad)
    UPDATE informe_recepcion_costos c
       SET precio_unitario = u.precio, editado_por = auth.uid(), editado_en = NOW()
      FROM falta f JOIN ultimo u USING (codigo)
     WHERE c.id = f.id;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RETURN v_n;
END;
$$;

-- ── Cómo salió el camión ────────────────────────────────────────────────────
-- La auditoría de salida y la recepción usan el mismo checklist: el punto se
-- empareja por bloque y descripción.
CREATE OR REPLACE FUNCTION rpc_recobro_respaldo_salida(p_informe_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
    v_inf RECORD;
    v_aud RECORD;
BEGIN
    IF auth.uid() IS NULL OR fn_recobro_perfil() IS NULL THEN
        RAISE EXCEPTION 'Tu perfil no puede ver el recobro' USING ERRCODE = '42501';
    END IF;
    SELECT i.activo_id, COALESCE(ot.created_at, i.created_at) AS corte INTO v_inf
      FROM informes_recepcion i
      LEFT JOIN ordenes_trabajo ot ON ot.id = i.ot_correctiva_id
     WHERE i.id = p_informe_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Informe % no existe', p_informe_id; END IF;

    SELECT a.id, a.folio, a.fecha_auditoria INTO v_aud
      FROM auditorias_calidad a
     WHERE a.activo_id = v_inf.activo_id
       AND NOT COALESCE(a.anulada, false)
       AND a.folio IS NOT NULL
       AND a.resultado::text IN ('aprobado', 'aprobado_con_observaciones')
       AND a.fecha_auditoria <= v_inf.corte
     ORDER BY a.fecha_auditoria DESC LIMIT 1;
    IF NOT FOUND THEN RETURN NULL; END IF;

    RETURN jsonb_build_object(
        'auditoria_id', v_aud.id, 'folio', v_aud.folio, 'fecha', v_aud.fecha_auditoria,
        'generales', (SELECT COALESCE(jsonb_agg(jsonb_build_object('descripcion', g.descripcion, 'foto_url', g.foto_url)
                                                ORDER BY g.orden), '[]')
                        FROM auditoria_calidad_items g
                       WHERE g.auditoria_id = v_aud.id AND g.bloque = 'b0_registro_salida' AND g.foto_url IS NOT NULL),
        'hallazgos', (SELECT COALESCE(jsonb_object_agg(h.id, jsonb_build_object(
                                 'resultado', s.resultado, 'observacion', s.observacion, 'foto_url', s.foto_url)), '{}')
                        FROM informe_recepcion_hallazgos h
                        JOIN checklist_v2_instance_item ii ON ii.id = h.checklist_v2_item_id
                        JOIN checklist_template_v2_item ti ON ti.id = ii.template_item_id
                        JOIN LATERAL (SELECT x.resultado, x.observacion, x.foto_url
                                        FROM auditoria_calidad_items x
                                       WHERE x.auditoria_id = v_aud.id
                                         AND x.bloque = ti.bloque::text AND x.descripcion = ti.descripcion
                                       ORDER BY (x.foto_url IS NULL), x.orden LIMIT 1) s ON true
                       WHERE h.informe_id = p_informe_id));
END;
$$;

-- ── El cliente del informe sale del arriendo ────────────────────────────────
CREATE OR REPLACE FUNCTION public.rpc_recobro_ot_preparar(p_ot_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_user    UUID := auth.uid();
    v_perfil  TEXT := fn_recobro_perfil();
    v_ot      RECORD;
    v_activo  RECORD;
    v_inf     RECORD;
    v_nuevo   BOOLEAN := false;
    v_periodo VARCHAR(6);
    v_sec     INT;
    v_yo      TEXT;
    v_hallazgo UUID;
    v_traidas INT := 0;
    v_costos  INT := 0;
    nc  RECORD;
    mat RECORD;
BEGIN
    IF v_user IS NULL THEN RAISE EXCEPTION 'No autenticado'; END IF;
    IF v_perfil IS NULL THEN
        RAISE EXCEPTION 'Tu perfil no puede armar el recobro' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_ot FROM ordenes_trabajo WHERE id = p_ot_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'OT % no existe', p_ot_id; END IF;
    SELECT * INTO v_activo FROM activos WHERE id = v_ot.activo_id;
    SELECT nombre_completo INTO v_yo FROM usuarios_perfil WHERE id = v_user;

    SELECT * INTO v_inf FROM informes_recepcion
     WHERE ot_correctiva_id = p_ot_id AND estado IN ('en_inspeccion', 'borrador');

    IF NOT FOUND THEN
        PERFORM pg_advisory_xact_lock(hashtext('ir_folio_lock'));
        v_periodo := TO_CHAR(NOW(), 'YYYYMM');
        SELECT COALESCE(MAX(CAST(SUBSTRING(folio FROM 11 FOR 5) AS INTEGER)), 0) + 1
          INTO v_sec FROM informes_recepcion WHERE folio LIKE 'IR-' || v_periodo || '-%';
        INSERT INTO informes_recepcion (
            activo_id, contrato_id, cliente_nombre, fecha_recepcion, ot_correctiva_id,
            estado, folio, observaciones_finales,
            n_chasis, kilometraje, horometro, lugar_chequeo, elaborado_por
        ) VALUES (
            v_ot.activo_id, COALESCE(v_ot.contrato_id, fn_contrato_para_ot(v_ot.activo_id)),
            -- [MIG782] El cliente que lo tenía al abrir la OT, no el de hoy.
            COALESCE(fn_recobro_cliente_en(v_ot.activo_id, v_ot.created_at), v_activo.cliente_actual),
            CURRENT_DATE, p_ot_id,
            'borrador', 'IR-' || v_periodo || '-' || LPAD(v_sec::TEXT, 5, '0'),
            'Recobro de la ' || v_ot.folio || '. El jefe de taller arma las partidas; el planificador carga los costos y emite.',
            COALESCE(v_activo.vin_chasis, v_activo.numero_serie),
            CASE WHEN v_activo.kilometraje_actual IS NOT NULL
                 THEN to_char(v_activo.kilometraje_actual, 'FM999G999G999D0') || ' km' END,
            CASE WHEN v_activo.horas_uso_actual IS NOT NULL
                 THEN to_char(v_activo.horas_uso_actual, 'FM999G999D0') || ' hrs' END,
            v_activo.ubicacion_actual, v_yo
        ) RETURNING * INTO v_inf;
        v_nuevo := true;
    ELSIF v_perfil = 'jefe' AND v_inf.ok_jefe_at IS NOT NULL THEN
        -- Ya dio el OK: no se le agregan cosas por detrás al planificador.
        RETURN jsonb_build_object('ok', true, 'informe_id', v_inf.id, 'folio', v_inf.folio,
                                  'nuevo', false, 'nc_traidas', 0, 'partidas_creadas', 0);
    END IF;

    -- NC cobrables de ESTA OT que todavía no están en ningún informe.
    FOR nc IN
        SELECT n.id, n.descripcion, n.severidad, n.foto_url, n.checklist_item_ref,
               n.horas_estimadas, n.grupo_trabajo, n.recobro_nota, v.recobro, v.observacion_item
          FROM no_conformidades n
          JOIN v_nc_recepcion v ON v.id = n.id
         WHERE (n.ot_id = p_ot_id OR n.plan_ot_id = p_ot_id)
           AND v.recobro IN ('cliente', 'compartido')
           AND n.estado_planificacion <> 'descartada'
           AND n.recobro_informe_id IS NULL
         ORDER BY n.created_at
    LOOP
        INSERT INTO informe_recepcion_hallazgos (
            informe_id, seccion, descripcion, gravedad, atribuible_cliente,
            fotos, observacion, checklist_v2_item_id, diagnostico, amerita_recobro
        ) VALUES (
            v_inf.id, 'No Conformidad del taller', nc.descripcion,
            (CASE nc.severidad WHEN 'critica' THEN 'critica' WHEN 'alta' THEN 'mayor'
                               ELSE 'menor' END)::gravedad_hallazgo_enum,
            (nc.recobro = 'cliente'),
            CASE WHEN nc.foto_url IS NOT NULL THEN jsonb_build_array(nc.foto_url) ELSE '[]'::JSONB END,
            NULLIF(concat_ws(' · ', nc.observacion_item, nc.recobro_nota), ''),
            nc.checklist_item_ref, nc.observacion_item,
            CASE nc.recobro WHEN 'cliente' THEN 'Si Amerita recobro' ELSE 'Recobro compartido' END
        ) RETURNING id INTO v_hallazgo;
        v_traidas := v_traidas + 1;

        UPDATE no_conformidades
           SET recobro_informe_id = v_inf.id, recobro_hallazgo_id = v_hallazgo, updated_at = NOW()
         WHERE id = nc.id;

        FOR mat IN
            SELECT descripcion, cantidad, unidad, producto_id
              FROM v_nc_insumos WHERE nc_id = nc.id AND estado <> 'rechazado'
        LOOP
            INSERT INTO informe_recepcion_costos (
                informe_id, tipo, producto_id, descripcion, cantidad, unidad,
                precio_unitario, cobrable_cliente, hallazgo_id, editado_por, editado_en
            ) VALUES (
                v_inf.id, 'repuesto', mat.producto_id, COALESCE(mat.descripcion, 'Material'),
                COALESCE(NULLIF(mat.cantidad, 0), 1), mat.unidad, 0, true, v_hallazgo, v_user, NOW()
            );
            v_costos := v_costos + 1;
        END LOOP;

        IF COALESCE(nc.horas_estimadas, 0) > 0 THEN
            INSERT INTO informe_recepcion_costos (
                informe_id, tipo, descripcion, cantidad, unidad,
                precio_unitario, cobrable_cliente, hallazgo_id, editado_por, editado_en
            ) VALUES (
                v_inf.id, 'mano_obra',
                'Mano de obra — ' || left(nc.descripcion, 200) || COALESCE(' (' || nc.grupo_trabajo || ')', ''),
                nc.horas_estimadas, 'HH', 0, true, v_hallazgo, v_user, NOW()
            );
            v_costos := v_costos + 1;
        END IF;
    END LOOP;

    RETURN jsonb_build_object('ok', true, 'informe_id', v_inf.id, 'folio', v_inf.folio,
                              'nuevo', v_nuevo, 'nc_traidas', v_traidas, 'partidas_creadas', v_costos);
END;
$function$;

-- ── Auditoría de salida con las fotos que respaldan un recobro ──────────────
CREATE OR REPLACE FUNCTION public.fn_iniciar_auditoria_calidad(p_activo_id uuid, p_ot_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_user UUID := auth.uid();
    v_aud  UUID;
    v_tot  INT := 0;
    v_tipo tipo_equipamiento_enum;
    v_tpl  UUID;
    v_tpl_nombre TEXT;
    v_fotos INT := 0;
    v_foto_recobro CONSTANT TEXT :=
        '^(neumaticos? pos\.|rueda de repuesto|espejos|estado de los asientos|estructura de la cabina'
        || '|estado faros|panel de instrumentos|extintor|gata$|llave de ruedas|triangulos|conos$|cunas'
        || '|botiquin|radio de comunicacion|tele comando|aljibe - carrete)';
BEGIN
    IF v_user IS NULL THEN RAISE EXCEPTION 'No autenticado.'; END IF;
    IF NOT EXISTS (SELECT 1 FROM activos WHERE id = p_activo_id) THEN
        RAISE EXCEPTION 'Activo % no existe', p_activo_id;
    END IF;

    -- [MIG271] Retomar en vez de duplicar.
    SELECT id INTO v_aud FROM auditorias_calidad
     WHERE activo_id = p_activo_id AND resultado = 'pendiente' AND anulada = FALSE
     ORDER BY created_at DESC LIMIT 1;
    IF v_aud IS NOT NULL THEN
        IF p_ot_id IS NOT NULL THEN
            UPDATE auditorias_calidad SET ot_id = COALESCE(ot_id, p_ot_id) WHERE id = v_aud;
        END IF;
        RETURN jsonb_build_object(
            'auditoria_id', v_aud, 'retomada', TRUE,
            'items_total', (SELECT count(*) FROM auditoria_calidad_items WHERE auditoria_id = v_aud),
            'items_marcados', (SELECT count(*) FROM auditoria_calidad_items
                                WHERE auditoria_id = v_aud AND resultado <> 'pendiente'),
            'fuente', 'auditoría en curso');
    END IF;

    SELECT COALESCE(tipo_equipamiento, 'generico') INTO v_tipo FROM activos WHERE id = p_activo_id;
    SELECT id, nombre INTO v_tpl, v_tpl_nombre FROM checklist_template_v2
     WHERE codigo = 'CL-INSPECCION-V03' AND activo = TRUE LIMIT 1;
    IF v_tpl IS NULL THEN
        SELECT id, nombre INTO v_tpl, v_tpl_nombre FROM checklist_template_v2
         WHERE momento_uso = 'recepcion_devolucion' AND activo = TRUE
         ORDER BY version DESC LIMIT 1;
    END IF;
    IF v_tpl IS NULL THEN
        RAISE EXCEPTION 'No hay Check-List de Inspección V03 activo.';
    END IF;

    INSERT INTO auditorias_calidad (activo_id, ot_id, iniciada_por, created_by)
    VALUES (p_activo_id, p_ot_id, v_user, v_user)
    RETURNING id INTO v_aud;

    INSERT INTO auditoria_calidad_items
        (auditoria_id, categoria, orden, descripcion, obligatorio, critico,
         referencia_cert_id, resultado, bloque, bloque_orden, requiere_foto, aplica_tipo)
    SELECT v_aud, ti.categoria_calidad, ti.bloque_orden * 1000 + ti.orden,
           ti.descripcion, ti.obligatorio, ti.critico,
           c.cert_id,
           CASE WHEN ti.categoria_calidad = 'documentacion' AND ti.cert_tipo IS NOT NULL THEN
                    CASE WHEN c.estado = 'vigente' THEN 'ok'
                         WHEN c.estado IS NULL THEN 'pendiente'
                         ELSE 'no_ok' END
                ELSE 'pendiente' END,
           ti.bloque::text, ti.bloque_orden,
           -- [MIG782] Lo que después se discute en un recobro sale con foto.
           COALESCE(ti.requiere_foto, FALSE) OR ti.descripcion ~* v_foto_recobro,
           COALESCE(v_tipo = ANY(ti.tipos_equipamiento), TRUE)
      FROM checklist_template_v2_item ti
      LEFT JOIN LATERAL (
            SELECT cc.id AS cert_id, cc.estado AS estado
              FROM certificaciones cc
             WHERE cc.activo_id = p_activo_id
               AND ti.cert_tipo IS NOT NULL
               AND cc.tipo::TEXT = ti.cert_tipo
             ORDER BY cc.fecha_vencimiento DESC NULLS LAST LIMIT 1
      ) c ON TRUE
     WHERE ti.template_id = v_tpl
       AND ti.categoria_calidad IS NOT NULL
     ORDER BY ti.bloque_orden, ti.orden;
    GET DIAGNOSTICS v_tot = ROW_COUNT;

    -- [MIG782] Vistas generales: cómo salió el camión por la puerta.
    INSERT INTO auditoria_calidad_items
        (auditoria_id, categoria, orden, descripcion, obligatorio, critico,
         resultado, bloque, bloque_orden, requiere_foto, aplica_tipo)
    SELECT v_aud, 'tecnica', x.n, x.d, TRUE, FALSE, 'pendiente', 'b0_registro_salida', 0, TRUE, TRUE
      FROM (VALUES (1, 'Vista frontal completa, con patente legible'),
                   (2, 'Vista trasera completa'),
                   (3, 'Costado izquierdo completo'),
                   (4, 'Costado derecho completo'),
                   (5, 'Tablero encendido: horometro, kilometraje y nivel de combustible'),
                   (6, 'Interior de la cabina'),
                   (7, 'Equipo montado: estanque, bomba o grua'),
                   (8, 'Accesorios que se entregan, juntos en una foto')) AS x(n, d);
    GET DIAGNOSTICS v_fotos = ROW_COUNT;
    v_tot := v_tot + v_fotos;

    UPDATE auditorias_calidad SET items_total = v_tot WHERE id = v_aud;

    RETURN jsonb_build_object(
        'auditoria_id', v_aud, 'retomada', FALSE,
        'items_total', v_tot,
        'fuente', v_tpl_nombre,
        'no_aplican_al_tipo', (SELECT count(*) FROM auditoria_calidad_items
                                WHERE auditoria_id = v_aud AND aplica_tipo = FALSE));
END;
$function$;

REVOKE ALL ON FUNCTION fn_recobro_cliente_en(UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION fn_recobro_softland_lineas(UUID, DATE) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION rpc_recobro_softland(UUID, DATE) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION rpc_recobro_softland_agregar(UUID, TEXT[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION rpc_recobro_completar_precios(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION rpc_recobro_respaldo_salida(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_recobro_softland(UUID, DATE) TO authenticated;
GRANT EXECUTE ON FUNCTION rpc_recobro_softland_agregar(UUID, TEXT[]) TO authenticated;
GRANT EXECUTE ON FUNCTION rpc_recobro_completar_precios(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION rpc_recobro_respaldo_salida(UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
