-- ============================================================================
-- MIG783 · Recobro: quién lo emite y un solo camino
-- ============================================================================
-- 18-12-2026, Manuel: el recobro lo pueden costear y emitir el jefe de taller,
-- los jefes de operaciones, gerencia, el planificador y Calidad; los valores se
-- pueden editar. Se mantiene la doble firma: quien dio el OK no emite.
--
--   1. fn_recobro_perfil: jefe_mantenimiento, jefe_operaciones y auditor_calidad
--      pasan a 'admin' (arman, dan OK, ponen precios y emiten). El supervisor
--      sigue armando partidas sin precio.
--   2. fn_emitir_informe_recepcion (pantalla antigua): rechaza los recobros de
--      OT y exige el mismo perfil, en la base y no solo en la pantalla.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.fn_recobro_perfil()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
    SELECT CASE
        WHEN r IN ('administrador', 'gerencia', 'subgerente_operaciones',
                   'jefe_mantenimiento', 'jefe_operaciones', 'auditor_calidad') THEN 'admin'
        WHEN r = 'planificador' THEN 'planificador'
        WHEN r = 'supervisor' THEN 'jefe'
    END
    FROM (SELECT public.fn_user_rol() AS r) x
$function$;

CREATE OR REPLACE FUNCTION public.fn_emitir_informe_recepcion(p_informe_id uuid, p_firma_encargado_url text, p_pdf_url text, p_observaciones text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_user_id  UUID;
    v_informe  RECORD;
BEGIN
    v_user_id := auth.uid();
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'No autenticado.';
    END IF;

    SELECT * INTO v_informe FROM informes_recepcion WHERE id = p_informe_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Informe % no existe', p_informe_id;
    END IF;

    -- [MIG783] El recobro de una OT tiene su propio flujo (OK, precios, doble
    -- firma) y se emite en la pestaña Recobro de esa OT, no por esta puerta.
    IF v_informe.ot_correctiva_id IS NOT NULL THEN
        RAISE EXCEPTION 'Este recobro es de la OT %: se emite en la pestaña Recobro de esa OT.',
            (SELECT folio FROM ordenes_trabajo WHERE id = v_informe.ot_correctiva_id);
    END IF;
    -- [MIG783] Antes lo revisaba solo la pantalla.
    IF COALESCE(fn_recobro_perfil(), '') NOT IN ('admin', 'planificador') THEN
        RAISE EXCEPTION 'Tu perfil no puede emitir informes de recobro' USING ERRCODE = '42501';
    END IF;

    IF v_informe.estado != 'borrador' THEN
        RAISE EXCEPTION 'Solo se puede emitir un informe en estado borrador (actual: %)', v_informe.estado;
    END IF;

    -- Doble firma: no el mismo usuario que inspecciono
    IF v_informe.inspector_id = v_user_id THEN
        RAISE EXCEPTION 'El encargado de cobros no puede ser el mismo tecnico inspector.';
    END IF;

    UPDATE informes_recepcion
       SET estado               = 'emitido',
           encargado_cobros_id  = v_user_id,
           encargado_firma_url  = p_firma_encargado_url,
           pdf_url              = p_pdf_url,
           observaciones_finales = COALESCE(p_observaciones, observaciones_finales),
           emitido_en           = NOW(),
           updated_at           = NOW()
     WHERE id = p_informe_id;

    RETURN jsonb_build_object('success', true, 'informe_id', p_informe_id, 'estado', 'emitido');
END;
$function$;

COMMIT;
