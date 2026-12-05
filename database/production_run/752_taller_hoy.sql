-- ============================================================================
-- MIG752 · «Hoy en el taller»: lo que el jefe tiene que hacer hoy, en una llamada
-- ============================================================================
--
-- Manuel (05-12-2026): el jefe de taller sabe poco de tecnología; necesita
-- flujos claros y de fácil análisis. Hoy salta entre 5+ pantallas para saber
-- qué hacer en la mañana. Esta función junta las 6 cosas que piden acción:
--
--   1. Repuestos por aprobar          (ot_recursos_solicitados 'solicitado')
--   2. Problemas sin planificar       (NC registradas, vigentes, no diferibles)
--   3. Trabajos atrasados             (OT abiertas con fecha programada vencida)
--   4. Esperando a Calidad            (puntos de retención abiertos)
--   5. Por revisar y cerrar           (OT ejecutadas sin cerrar + por validar)
--   6. Camiones para salir            (disponibles sin informe de salida vigente)
--
-- Más «el equipo ahora»: qué está haciendo cada mecánico.
-- Excluye el equipo de prueba (es_prueba).
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.rpc_taller_hoy()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_rol text := fn_user_rol();
    v_res jsonb;
BEGIN
    IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado'; END IF;
    IF v_rol NOT IN ('administrador','gerencia','subgerente_operaciones','jefe_operaciones',
                     'jefe_mantenimiento','supervisor','planificador','auditor_calidad') THEN
        RAISE EXCEPTION 'Pantalla de la jefatura de taller (rol: %)', v_rol USING ERRCODE = '42501';
    END IF;

    WITH ot AS (
        SELECT o.*, COALESCE(a.patente, a.codigo) AS patente
          FROM ordenes_trabajo o
          LEFT JOIN activos a ON a.id = o.activo_id
         WHERE NOT COALESCE(a.es_prueba, false)
    ),
    atrasadas AS (
        SELECT ot.id, ot.folio, ot.patente, ot.tipo::text AS tipo, ot.estado::text AS estado,
               ot.fecha_programada,
               (current_date - ot.fecha_programada::date) AS dias,
               COALESCE(tt.nombre, up.nombre_completo) AS mecanico
          FROM ot
          LEFT JOIN taller_tecnicos tt ON tt.id = ot.tecnico_id
          LEFT JOIN usuarios_perfil up ON up.id = ot.responsable_id
         WHERE ot.estado::text IN ('creada','asignada','en_ejecucion','pausada')
           AND ot.fecha_programada IS NOT NULL
           AND ot.fecha_programada::date < current_date
    ),
    por_cerrar AS (
        SELECT ot.id, ot.folio, ot.patente, ot.estado::text AS estado,
               ot.cierre_validacion_estado, ot.updated_at
          FROM ot
         WHERE ot.estado::text IN ('ejecutada_ok','ejecutada_con_observaciones')
            OR ot.cierre_validacion_estado = 'por_validar'
    ),
    nc AS (
        SELECT n.id, n.created_at
          FROM no_conformidades n
          LEFT JOIN activos a ON a.id = n.activo_id
         WHERE n.estado_planificacion IN ('registrada','con_recursos')
           AND n.archivado_at IS NULL AND NOT n.resuelto
           AND NOT COALESCE(n.diferible, false)
           AND NOT COALESCE(a.es_prueba, false)
    ),
    rep AS (
        SELECT r.id, r.created_at
          FROM ot_recursos_solicitados r
          JOIN ot ON ot.id = r.ot_id
         WHERE r.estado = 'solicitado'
    ),
    pr AS (
        SELECT p.id, p.estado
          FROM calidad_puntos_retencion p
          JOIN ot ON ot.id = p.ot_id
         WHERE p.estado IN ('pendiente','solicitado','rechazado')
           AND ot.estado::text NOT IN ('cancelada','cerrada')
    ),
    salida AS (
        SELECT a.id, COALESCE(a.patente, a.codigo) AS patente, a.operacion,
               COALESCE((fn_calidad_liberacion_vigente(a.id)->>'ok')::boolean, false) AS liberado
          FROM activos a
         WHERE a.estado_comercial = 'disponible' AND NOT COALESCE(a.es_prueba, false)
    ),
    ahora AS (
        SELECT ot.id, ot.folio, ot.patente, COALESCE(tt.nombre, up.nombre_completo, 'Sin mecánico') AS mecanico,
               ot.estado::text AS estado, ot.updated_at
          FROM ot
          LEFT JOIN taller_tecnicos tt ON tt.id = ot.tecnico_id
          LEFT JOIN usuarios_perfil up ON up.id = ot.responsable_id
         WHERE ot.estado::text IN ('en_ejecucion','pausada')
    )
    SELECT jsonb_build_object(
        'repuestos_por_aprobar', (SELECT count(*) FROM rep),
        'repuestos_mas_viejo_dias', (SELECT (current_date - min(created_at)::date) FROM rep),
        'nc_sin_planificar', (SELECT count(*) FROM nc),
        'nc_mas_vieja_dias', (SELECT (current_date - min(created_at)::date) FROM nc),
        'atrasadas', (SELECT count(*) FROM atrasadas),
        'atrasadas_lista', COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.dias DESC)
                                       FROM (SELECT * FROM atrasadas ORDER BY dias DESC LIMIT 8) x), '[]'::jsonb),
        'calidad_abiertos', (SELECT count(*) FROM pr),
        'calidad_por_firmar', (SELECT count(*) FROM pr WHERE estado = 'solicitado'),
        'calidad_rechazados', (SELECT count(*) FROM pr WHERE estado = 'rechazado'),
        'por_cerrar', (SELECT count(*) FROM por_cerrar),
        'por_cerrar_lista', COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.updated_at)
                                        FROM (SELECT * FROM por_cerrar ORDER BY updated_at LIMIT 8) x), '[]'::jsonb),
        'salida_disponibles', (SELECT count(*) FROM salida),
        'salida_sin_liberar', (SELECT count(*) FROM salida WHERE NOT liberado),
        'salida_sin_liberar_lista', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'patente', patente, 'operacion', operacion) ORDER BY patente)
                                                FROM salida WHERE NOT liberado), '[]'::jsonb),
        'equipo_ahora', COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.mecanico)
                                    FROM (SELECT * FROM ahora ORDER BY mecanico LIMIT 20) x), '[]'::jsonb),
        'calculado_at', NOW()
    ) INTO v_res;

    RETURN v_res;
END $$;

REVOKE ALL ON FUNCTION public.rpc_taller_hoy() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_taller_hoy() TO authenticated;

COMMENT ON FUNCTION public.rpc_taller_hoy() IS
  'MIG752: portada «Hoy en el taller» — 6 cosas que piden acción del jefe + qué hace cada mecánico ahora.';

-- Prueba como el primer jefe de taller activo.
DO $$
DECLARE v_u uuid;
BEGIN
    SELECT id INTO v_u FROM usuarios_perfil WHERE activo AND rol = 'jefe_mantenimiento' LIMIT 1;
    IF v_u IS NULL THEN SELECT id INTO v_u FROM usuarios_perfil WHERE activo AND rol = 'administrador' LIMIT 1; END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_u)::text, true);
END $$;

SELECT rpc_taller_hoy() - 'atrasadas_lista' - 'por_cerrar_lista' - 'salida_sin_liberar_lista' - 'equipo_ahora' AS resultado;

COMMIT;
