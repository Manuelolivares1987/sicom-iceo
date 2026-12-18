-- ============================================================================
-- MIG785 · Recobro: el cliente sale del sistema
-- ============================================================================
-- 18-12-2026, Manuel: «el informe debe tener el nombre del sistema». El cliente
-- del recobro se elige entre los nombres registrados para ese equipo (ficha,
-- contratos e historial de arriendos), no se escribe a mano. Si el nombre está
-- mal, se corrige en la ficha o el contrato y aparece aquí.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.fn_recobro_clientes_equipo(p_informe_id uuid)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
    WITH inf AS (SELECT activo_id FROM informes_recepcion WHERE id = p_informe_id),
    nombres AS (
        SELECT trim(a.cliente_actual) n, 1 orden, NULL::timestamptz f
          FROM activos a JOIN inf ON inf.activo_id = a.id
        UNION ALL
        SELECT trim(h.cliente), 2, h.fecha_inicio
          FROM v_historial_arriendos h JOIN inf ON inf.activo_id = h.activo_id
        UNION ALL
        SELECT trim(c.cliente), 3, c.fecha_inicio
          FROM contratos c
         WHERE c.id IN (SELECT a.contrato_id FROM activos a JOIN inf ON inf.activo_id = a.id
                        UNION SELECT h.contrato_id FROM v_historial_arriendos h JOIN inf ON inf.activo_id = h.activo_id)
    )
    SELECT COALESCE(array_agg(n ORDER BY orden, f DESC NULLS LAST), '{}')
      FROM (SELECT DISTINCT ON (lower(n)) n, orden, f FROM nombres
             WHERE COALESCE(n, '') !~* '^(sin contrato|arriendo)?$'
             ORDER BY lower(n), orden, f DESC NULLS LAST) x
$function$;
REVOKE ALL ON FUNCTION public.fn_recobro_clientes_equipo(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.rpc_recobro_clientes_equipo(p_informe_id uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
    IF fn_recobro_perfil() IS NULL THEN
        RAISE EXCEPTION 'Tu perfil no puede ver el recobro' USING ERRCODE = '42501';
    END IF;
    RETURN fn_recobro_clientes_equipo(p_informe_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.rpc_recobro_cliente(p_informe_id uuid, p_cliente text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_perfil TEXT := fn_recobro_puede_editar(p_informe_id, false);
        v_cliente TEXT;
BEGIN
    -- [MIG785] Solo un nombre registrado en el sistema para este equipo.
    SELECT n INTO v_cliente FROM unnest(fn_recobro_clientes_equipo(p_informe_id)) n
     WHERE lower(n) = lower(trim(COALESCE(p_cliente, ''))) LIMIT 1;
    IF v_cliente IS NULL THEN
        RAISE EXCEPTION 'Elige un cliente registrado para este equipo. Si no está, corrígelo en la ficha o el contrato.';
    END IF;
    UPDATE informes_recepcion SET cliente_nombre = v_cliente, updated_at = NOW() WHERE id = p_informe_id;
    RETURN v_cliente;
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_recobro_clientes_equipo(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_recobro_clientes_equipo(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
