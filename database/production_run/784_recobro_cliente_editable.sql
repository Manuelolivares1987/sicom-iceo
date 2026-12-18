-- ============================================================================
-- MIG784 · Recobro: el cliente se puede corregir
-- ============================================================================
-- 18-12-2026, Manuel: «los valores pueden ser editables». El informe del
-- SVCZ-38 (IR-202609-00001) quedó con cliente «Sin contrato» porque se abrió
-- antes de MIG782, y en pantalla no había cómo cambiarlo.
--   Manuel: «siempre debe tomar el último» contrato (el SVCZ-38 hoy es de
--   Mountain Drilling; a la fecha de la OT era Rentamaq). fn_recobro_cliente_en
--   ahora devuelve el cliente del último contrato: el de la ficha del equipo y,
--   si no hay, el del arriendo más reciente. Lo usa rpc_recobro_ot_preparar.
--   rpc_recobro_cliente_sugerido: ese mismo cliente, para el botón.
--   rpc_recobro_cliente: lo cambia quien puede editar el recobro abierto.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.fn_recobro_cliente_en(p_activo_id uuid, p_en timestamptz)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
    -- [MIG784] Siempre el último contrato; p_en queda por compatibilidad.
    SELECT COALESCE(
        (SELECT NULLIF(trim(a.cliente_actual), '') FROM activos a
          WHERE a.id = p_activo_id
            AND trim(COALESCE(a.cliente_actual, '')) !~* '^(sin contrato|arriendo)?$'),
        (SELECT trim(h.cliente) FROM v_historial_arriendos h
          WHERE h.activo_id = p_activo_id
            AND trim(COALESCE(h.cliente, '')) !~* '^(sin contrato|arriendo)?$'
          ORDER BY h.fecha_inicio DESC LIMIT 1))
$function$;
REVOKE ALL ON FUNCTION public.fn_recobro_cliente_en(uuid, timestamptz) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.rpc_recobro_cliente_sugerido(p_informe_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
    IF fn_recobro_perfil() IS NULL THEN
        RAISE EXCEPTION 'Tu perfil no puede ver el recobro' USING ERRCODE = '42501';
    END IF;
    RETURN (
        SELECT fn_recobro_cliente_en(i.activo_id, COALESCE(o.created_at, i.created_at))
          FROM informes_recepcion i
          LEFT JOIN ordenes_trabajo o ON o.id = i.ot_correctiva_id
         WHERE i.id = p_informe_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.rpc_recobro_cliente(p_informe_id uuid, p_cliente text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_perfil TEXT := fn_recobro_puede_editar(p_informe_id, false);
        v_cliente TEXT := left(NULLIF(trim(p_cliente), ''), 200);
BEGIN
    IF v_cliente IS NULL THEN RAISE EXCEPTION 'Escribe el nombre del cliente'; END IF;
    UPDATE informes_recepcion SET cliente_nombre = v_cliente, updated_at = NOW() WHERE id = p_informe_id;
    RETURN v_cliente;
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_recobro_cliente_sugerido(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_recobro_cliente(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_recobro_cliente_sugerido(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_recobro_cliente(uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
