-- ============================================================================
-- MIG760 · Seguridad: la cartera de clientes no se lee sin sesión
-- ============================================================================
-- Auditoría de finanzas 05-12-2026: v_cxc_documento y v_cxc_factura_equipo
-- (MIG730) eran vistas de postgres SIN security_invoker y con SELECT para anon:
-- con la llave pública se podía leer por REST toda la cartera (clientes, RUT,
-- montos, patentes) sin iniciar sesión, saltándose la RLS de softland_cxc_*.
-- Solo las usan rpc_cxc_cartera / rpc_cxc_cliente (SECURITY DEFINER, protegidas
-- por fn_finanzas_puede_ver), que siguen funcionando igual.
-- · v_activo_dias_contrato (MIG150) la lee fiabilidad con sesión: solo se quita anon.
-- · softland_* : RLS sin políticas (ya bloqueadas); se quita el permiso sobrante.
-- ============================================================================
BEGIN;

ALTER VIEW public.v_cxc_documento      SET (security_invoker = true);
ALTER VIEW public.v_cxc_factura_equipo SET (security_invoker = true);
REVOKE ALL ON public.v_cxc_documento, public.v_cxc_factura_equipo FROM anon, authenticated;

REVOKE ALL ON public.v_activo_dias_contrato FROM anon;

REVOKE ALL ON public.softland_auxiliar, public.softland_cxc_linea, public.softland_cxc_mov,
              public.softland_oc, public.softland_oc_linea FROM anon, authenticated;

COMMIT;
