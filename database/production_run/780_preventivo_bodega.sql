-- ============================================================================
-- [MIG780] Bodega ve el mantenimiento preventivo
-- ----------------------------------------------------------------------------
-- Manuel (16-12-2026): bodega, jefe de taller y jefe de operaciones con acceso
-- al preventivo. Los dos jefes ya lo tenían. Se suma el cargo bodeguero SOLO a
-- esta lectura, con proveedor y precio; no al módulo de mantenimiento, que le
-- abriría el resto del taller. Sigue sin editar (fn_programa_servicio_puede_editar).
-- Es la función de la MIG779 con «bodeguero» en sus dos listas de cargos.
-- Vuelta atrás: reaplicar la función de la MIG779.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_preventivo_datos()
 RETURNS JSONB
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_equipos JSONB; v_cambios JSONB; v_ots JSONB; v_regs JSONB; v_compras JSONB; v_al TIMESTAMPTZ;
    -- Precio y proveedor solo para quien compra o aprueba; el resto ve qué y cuándo.
    v_precios BOOLEAN := coalesce(fn_user_rol()::text, '') IN ('administrador','gerencia','subgerente_operaciones',
        'jefe_operaciones','jefe_mantenimiento','planificador','auditor','auditor_calidad','bodeguero');
    v_ids UUID[];  -- camiones con programa que esta persona puede ver
BEGIN
    IF NOT fn_tiene_permiso_modulo('mantenimiento', 'view', ARRAY['administrador','gerencia',
            'subgerente_operaciones','jefe_operaciones','jefe_mantenimiento','supervisor','planificador',
            'tecnico_mantenimiento','auditor','auditor_calidad','bodeguero']::text[]) THEN
        RAISE EXCEPTION 'No autorizado para ver el mantenimiento preventivo.' USING ERRCODE = '42501';
    END IF;

    SELECT array_agg(a.id) INTO v_ids
      FROM activos a JOIN programa_servicio ps ON ps.modelo_id = a.modelo_id
     WHERE NOT fn_usuario_acotado() OR a.faena_id = fn_user_faena_id();

    SELECT coalesce(jsonb_agg(to_jsonb(q)), '[]') INTO v_equipos FROM (
        SELECT e.activo_id, e.patente, e.codigo, e.nombre, e.faena, a.estado::text AS estado,
               a.modelo_id, concat_ws(' ', ma.nombre, mo.nombre) AS modelo,
               ps.intervalo_horas AS intervalo, ps.meses_max, a.anio_fabricacion AS anio,
               e.horometro, e.horas_por_dia, e.horas_30d, e.ultima_lectura,
               e.plan_id, e.proxima_pauta, e.horas_faltan, e.estado_preventiva, e.ot_abierta,
               coalesce(e.ultima_preventiva_fecha::date, pl.f) AS ultima_fecha,
               coalesce(e.ultima_preventiva_horas, pl.h) AS ultima_horas
          FROM v_equipo_horas e
          JOIN activos a ON a.id = e.activo_id
          JOIN programa_servicio ps ON ps.modelo_id = a.modelo_id
          JOIN modelos mo ON mo.id = a.modelo_id
          LEFT JOIN marcas ma ON ma.id = mo.marca_id
          -- Franke lleva sus servicios en la app de faena: planes apagados, pero con su última ejecución.
          LEFT JOIN LATERAL (
              SELECT pm.ultima_ejecucion_fecha::date AS f, pm.ultima_ejecucion_horas AS h
                FROM planes_mantenimiento pm
               WHERE pm.activo_id = a.id AND pm.ultima_ejecucion_horas > 0
                 AND pm.frecuencia_horas = ps.intervalo_horas
               ORDER BY pm.ultima_ejecucion_horas DESC LIMIT 1) pl ON e.plan_id IS NULL
         WHERE e.activo_id = ANY (v_ids)
    ) q;

    WITH cod AS MATERIALIZED (
        SELECT DISTINCT c FROM programa_servicio_repuesto r
         CROSS JOIN LATERAL unnest(array_append(r.cods_equivalentes, r.cod_softland)) c WHERE c IS NOT NULL
    ), cc AS MATERIALIZED (
        SELECT s.codigo, s.activo_id FROM softland_cc s WHERE s.activo_id = ANY (v_ids)
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('a', z.activo_id, 'c', z.cod_prod, 'o', z.o, 'f', z.fecha, 'q', z.q)
                              ORDER BY z.fecha DESC), '[]')
      INTO v_cambios FROM (
        SELECT cc.activo_id, l.cod_prod, 'bodega' AS o, d.fecha, sum(l.cantidad) AS q
          FROM cc JOIN softland_doc d ON d.codi_cc = cc.codigo AND d.tipo = 'S' AND d.fecha > CURRENT_DATE - 1100
          JOIN softland_linea l ON l.tipo = d.tipo AND l.cod_bode = d.cod_bode AND l.nro_int = d.nro_int
          JOIN cod ON cod.c = l.cod_prod
         GROUP BY 1, 2, 4
        UNION ALL
        SELECT cc.activo_id, l.cod_prod, 'compra', oc.fecha_oc, sum(l.cantidad)
          FROM cc JOIN softland_oc_linea l ON l.codi_cc = cc.codigo
          JOIN cod ON cod.c = l.cod_prod
          JOIN softland_oc oc ON oc.num_inter_oc = l.num_inter_oc AND oc.estado = 'AP'
               AND oc.fecha_oc > CURRENT_DATE - 1100
         GROUP BY 1, 2, 4
      ) z;

    SELECT coalesce(jsonb_agg(to_jsonb(q)), '[]') INTO v_ots FROM (
        SELECT DISTINCT ON (o.activo_id, pm.frecuencia_horas)
               o.activo_id, o.folio, o.fecha_termino::date AS fecha, pm.nombre AS pauta, pm.frecuencia_horas AS horas
          FROM ordenes_trabajo o
          JOIN planes_mantenimiento pm ON pm.id = o.plan_mantenimiento_id
         WHERE o.activo_id = ANY (v_ids) AND o.estado = 'cerrada' AND o.fecha_termino IS NOT NULL AND pm.frecuencia_horas IS NOT NULL
         ORDER BY o.activo_id, pm.frecuencia_horas, o.fecha_termino DESC) q;

    SELECT coalesce(jsonb_agg(to_jsonb(q)), '[]') INTO v_regs FROM (
        SELECT r.id, r.activo_id, r.operacion_id, r.fecha, r.horas, r.nota, u.nombre_completo AS quien
          FROM preventiva_operacion_registro r LEFT JOIN usuarios_perfil u ON u.id = r.creado_por
         WHERE r.anulado_at IS NULL AND r.activo_id = ANY (v_ids)) q;

    SELECT coalesce(jsonb_agg(to_jsonb(q)), '[]') INTO v_compras FROM (
        SELECT DISTINCT ON (l.cod_prod) l.cod_prod AS cod, oc.fecha_oc AS fecha, oc.proveedor,
               l.precio_unit AS precio, oc.num_oc AS oc
          FROM softland_oc_linea l JOIN softland_oc oc ON oc.num_inter_oc = l.num_inter_oc
         WHERE v_precios AND oc.estado = 'AP' AND l.precio_unit > 0 AND oc.fecha_oc > CURRENT_DATE - 1100
           AND l.cod_prod IN (SELECT r.cod_softland FROM programa_servicio_repuesto r WHERE r.cod_softland IS NOT NULL)
         ORDER BY l.cod_prod, oc.fecha_oc DESC, oc.num_inter_oc DESC) q;

    SELECT max(fin) INTO v_al FROM softland_sync_log;

    RETURN jsonb_build_object('equipos', v_equipos, 'cambios', v_cambios, 'ots', v_ots,
                              'registros', v_regs, 'compras', v_compras, 'softland_al', v_al, 've_precios', v_precios);
END $function$;

REVOKE ALL ON FUNCTION rpc_preventivo_datos() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_preventivo_datos() TO authenticated;
