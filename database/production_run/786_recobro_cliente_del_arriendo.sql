-- ============================================================================
-- MIG786 · Recobro: el cliente y los trabajos del arriendo de esa OT
-- ============================================================================
-- 18-12-2026, Manuel: se recobran «los trabajos del último contrato» y el
-- contrato termina cuando el camión pasa a recepción. El cliente sugerido es el
-- del arriendo vigente al abrir la OT (la OT de recepción cae en el contrato que
-- terminó aunque la ficha no se haya cerrado). Reemplaza la regla de MIG784, que
-- cobraba la OT del 04-09 del SVCZ-38 a un cliente que partió el 08-10.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.fn_recobro_arriendo_en(p_activo_id uuid, p_en timestamp with time zone)
 RETURNS TABLE(cliente text, desde timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
    -- En el arriendo vigente manda el nombre de la ficha.
    SELECT COALESCE(CASE WHEN h.vigente AND trim(COALESCE(a.cliente_actual, '')) !~* '^(sin contrato|arriendo)?$'
                         THEN trim(a.cliente_actual) END,
                    trim(h.cliente)),
           h.fecha_inicio
      FROM v_historial_arriendos h
      JOIN activos a ON a.id = h.activo_id
     WHERE h.activo_id = p_activo_id
       AND h.tipo_uso IN ('arrendado', 'leasing')
       AND h.fecha_inicio <= p_en
       AND trim(COALESCE(h.cliente, '')) !~* '^(sin contrato|arriendo)?$'
     ORDER BY h.fecha_inicio DESC
     LIMIT 1
$function$;
REVOKE ALL ON FUNCTION public.fn_recobro_arriendo_en(uuid, timestamptz) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn_recobro_cliente_en(p_activo_id uuid, p_en timestamp with time zone)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
    -- [MIG786] El del arriendo en esa fecha; sin historial, el de la ficha o el último.
    SELECT COALESCE(
        (SELECT r.cliente FROM fn_recobro_arriendo_en(p_activo_id, p_en) r),
        (SELECT NULLIF(trim(a.cliente_actual), '') FROM activos a
          WHERE a.id = p_activo_id
            AND trim(COALESCE(a.cliente_actual, '')) !~* '^(sin contrato|arriendo)?$'),
        (SELECT trim(h.cliente) FROM v_historial_arriendos h
          WHERE h.activo_id = p_activo_id
            AND trim(COALESCE(h.cliente, '')) !~* '^(sin contrato|arriendo)?$'
          ORDER BY h.fecha_inicio DESC LIMIT 1))
$function$;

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
    v_desde   TIMESTAMPTZ;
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

    -- [MIG786] Se recobra lo del arriendo de esta OT, no lo que el camión traía de antes.
    SELECT r.desde INTO v_desde FROM fn_recobro_arriendo_en(v_ot.activo_id, v_ot.created_at) r;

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
           AND (v_desde IS NULL OR n.created_at >= v_desde)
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

NOTIFY pgrst, 'reload schema';
COMMIT;
