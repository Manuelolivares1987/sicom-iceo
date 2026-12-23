-- ============================================================================
-- MIG790 — Calidad verifica lo que el taller corrigió
-- ----------------------------------------------------------------------------
-- Ciclo: Calidad informa el hallazgo (NC) -> el taller lo planifica en una OT,
-- lo corrige y deja foto y comentario -> a Calidad le aparece SOLO eso, con el
-- antes y el después -> «Quedó bien» cierra la NC y marca OK el punto;
-- «Sigue mal» la devuelve.
--
-- Una NC de auditoría no nace de un checklist, así que el mecánico no tenía
-- dónde dejar la evidencia de la corrección: va en columnas propias.
-- Aditiva: columnas nuevas, una vista, dos RPC y dos triggers acotados a las NC
-- que vienen de un punto de auditoría.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.no_conformidades
    ADD COLUMN IF NOT EXISTS correccion_at          timestamptz,
    ADD COLUMN IF NOT EXISTS correccion_por         uuid,
    ADD COLUMN IF NOT EXISTS correccion_nombre      text,
    ADD COLUMN IF NOT EXISTS correccion_nota        text,
    ADD COLUMN IF NOT EXISTS correccion_foto_url    text,
    ADD COLUMN IF NOT EXISTS calidad_verificada_at  timestamptz,
    ADD COLUMN IF NOT EXISTS calidad_verificada_por uuid,
    ADD COLUMN IF NOT EXISTS calidad_verificacion_foto_url text,
    ADD COLUMN IF NOT EXISTS calidad_devoluciones   int NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS calidad_devolucion_nota text;

COMMENT ON COLUMN public.no_conformidades.correccion_at IS
    'MIG790: el taller declaró corregida la NC; queda esperando a Calidad.';

-- ── Lo que Calidad tiene por verificar ──────────────────────────────────────
-- Entra cuando el taller la marcó corregida o cuando se cerró su OT.
CREATE OR REPLACE VIEW public.v_calidad_nc_por_verificar
WITH (security_invoker = true) AS
SELECT nc.id, nc.activo_id, COALESCE(a.patente, a.codigo) AS patente, a.nombre AS equipo,
       nc.descripcion, nc.severidad, nc.foto_url AS foto_antes, nc.created_at AS informada_at,
       COALESCE(nc.correccion_at, nc.resuelto_en) AS corregida_at,
       COALESCE(nc.correccion_nombre, up.nombre_completo) AS corregida_por,
       nc.correccion_nota, nc.correccion_foto_url AS foto_despues, nc.accion_correctiva,
       ot.id AS ot_id, ot.folio AS ot_folio,
       nc.calidad_devoluciones, nc.calidad_devolucion_nota,
       i.auditoria_id, (ac.resultado = 'pendiente') AS auditoria_abierta
  FROM no_conformidades nc
  JOIN auditoria_calidad_items i ON i.id = nc.auditoria_item_id
  JOIN auditorias_calidad ac     ON ac.id = i.auditoria_id
  JOIN activos a                 ON a.id = nc.activo_id
  LEFT JOIN ordenes_trabajo ot   ON ot.id = nc.plan_ot_id
  LEFT JOIN usuarios_perfil up   ON up.id = COALESCE(nc.correccion_por, nc.resuelto_por)
 WHERE nc.origen = 'auditoria_calidad'
   AND nc.archivado_at IS NULL
   AND nc.calidad_verificada_at IS NULL
   AND nc.estado_planificacion <> 'descartada'
   AND i.resultado = 'no_ok'
   AND NOT COALESCE(ac.anulada, false)
   AND (nc.correccion_at IS NOT NULL OR nc.resuelto);

REVOKE ALL ON public.v_calidad_nc_por_verificar FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.v_calidad_nc_por_verificar TO authenticated;

-- ── El taller: «Corregida» con foto y comentario ────────────────────────────
CREATE OR REPLACE FUNCTION public.rpc_nc_marcar_corregida(
    p_nc_id uuid, p_foto_url text, p_nota text DEFAULT NULL, p_nombre text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_nc RECORD;
BEGIN
    IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado.'; END IF;
    IF COALESCE(fn_user_rol(), '') NOT IN ('operador_taller', 'tecnico_mantenimiento', 'jefe_mantenimiento',
           'administrador', 'subgerente_operaciones', 'jefe_operaciones', 'planificador', 'supervisor') THEN
        RAISE EXCEPTION 'Solo el taller marca una NC como corregida.' USING ERRCODE = '42501';
    END IF;
    IF NULLIF(btrim(COALESCE(p_foto_url, '')), '') IS NULL THEN
        RAISE EXCEPTION 'Falta la foto de cómo quedó.';
    END IF;

    SELECT * INTO v_nc FROM no_conformidades WHERE id = p_nc_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'La NC no existe.'; END IF;
    IF v_nc.auditoria_item_id IS NULL THEN RAISE EXCEPTION 'Esta NC no viene de una auditoría de Calidad.'; END IF;
    IF v_nc.calidad_verificada_at IS NOT NULL THEN
        RETURN jsonb_build_object('ok', true, 'ya_verificada', true);
    END IF;
    IF v_nc.plan_ot_id IS NULL THEN
        RAISE EXCEPTION 'Primero hay que planificar esta NC en una OT y asignarle personal.';
    END IF;

    UPDATE no_conformidades
       SET correccion_at = NOW(), correccion_por = auth.uid(),
           correccion_nombre = NULLIF(btrim(COALESCE(p_nombre, '')), ''),
           correccion_nota = NULLIF(btrim(COALESCE(p_nota, '')), ''),
           correccion_foto_url = p_foto_url,
           updated_at = NOW()
     WHERE id = p_nc_id;
    RETURN jsonb_build_object('ok', true);
END $$;

-- ── Calidad: «Quedó bien» / «Sigue mal» ─────────────────────────────────────
CREATE OR REPLACE FUNCTION public.rpc_calidad_verificar_nc(
    p_nc_id uuid, p_ok boolean, p_nota text DEFAULT NULL, p_foto_url text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
    v_nc      RECORD;
    v_nota    text := NULLIF(btrim(COALESCE(p_nota, '')), '');
    v_foto    text := NULLIF(btrim(COALESCE(p_foto_url, '')), '');
    v_ot_viva boolean;
    v_patente text;
BEGIN
    IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado.'; END IF;
    IF COALESCE(fn_user_rol(), '') NOT IN ('auditor_calidad', 'administrador') THEN
        RAISE EXCEPTION 'Solo Calidad verifica las correcciones.' USING ERRCODE = '42501';
    END IF;
    IF p_ok IS NULL THEN RAISE EXCEPTION 'Falta indicar si quedó bien.'; END IF;

    SELECT * INTO v_nc FROM no_conformidades WHERE id = p_nc_id FOR UPDATE;
    IF NOT FOUND OR v_nc.auditoria_item_id IS NULL THEN
        RAISE EXCEPTION 'La NC no existe o no es de Calidad.';
    END IF;
    IF v_nc.calidad_verificada_at IS NOT NULL THEN
        RETURN jsonb_build_object('ok', true, 'ya_verificada', true);
    END IF;
    IF v_nc.correccion_at IS NULL AND NOT COALESCE(v_nc.resuelto, false) THEN
        RAISE EXCEPTION 'El taller todavía no corrige esta NC.';
    END IF;

    IF p_ok THEN
        UPDATE no_conformidades
           SET resuelto = true, resuelto_en = COALESCE(resuelto_en, NOW()),
               resuelto_por = COALESCE(resuelto_por, auth.uid()),
               estado_planificacion = 'resuelta',
               -- La app busca este texto para reabrirla si el punto vuelve a fallar.
               accion_correctiva = concat_ws(' · ', NULLIF(accion_correctiva, ''), correccion_nota, v_nota,
                                             'Verificado OK por Calidad en la auditoría'),
               calidad_verificada_at = NOW(), calidad_verificada_por = auth.uid(),
               calidad_verificacion_foto_url = v_foto, updated_at = NOW()
         WHERE id = p_nc_id;
        -- Con la auditoría abierta el punto queda OK. Un informe ya emitido no se toca.
        UPDATE auditoria_calidad_items i
           SET resultado = 'ok',
               foto_url = COALESCE(v_foto, v_nc.correccion_foto_url, i.foto_url),
               observacion = concat_ws(' · ', 'Corregido por el taller y verificado', v_nc.correccion_nota, v_nota),
               completado_at = NOW(), completado_por = auth.uid()
          FROM auditorias_calidad ac
         WHERE i.id = v_nc.auditoria_item_id AND ac.id = i.auditoria_id
           AND ac.resultado = 'pendiente' AND NOT COALESCE(ac.anulada, false);
        RETURN jsonb_build_object('ok', true, 'verificada', true);
    END IF;

    IF v_nota IS NULL OR length(v_nota) < 5 THEN
        RAISE EXCEPTION 'Escriba qué falta por corregir.';
    END IF;
    v_ot_viva := EXISTS (SELECT 1 FROM ordenes_trabajo o WHERE o.id = v_nc.plan_ot_id
                    AND o.estado::text IN ('creada', 'asignada', 'en_ejecucion', 'pausada'));
    UPDATE no_conformidades
       SET resuelto = false, resuelto_en = NULL, resuelto_por = NULL,
           plan_ot_id = CASE WHEN v_ot_viva THEN plan_ot_id END,
           estado_planificacion = CASE WHEN v_ot_viva THEN 'planificada' ELSE 'registrada' END,
           -- También la foto y el comentario: si la OT se cierra después, lo
           -- rechazado no puede volver a mostrarse como «cómo quedó».
           correccion_at = NULL, correccion_por = NULL,
           correccion_nombre = NULL, correccion_nota = NULL, correccion_foto_url = NULL,
           calidad_devoluciones = calidad_devoluciones + 1,
           calidad_devolucion_nota = v_nota,
           foto_url = COALESCE(v_foto, foto_url),
           email_notificada_at = NULL,
           updated_at = NOW()
     WHERE id = p_nc_id;

    SELECT COALESCE(patente, codigo) INTO v_patente FROM activos WHERE id = v_nc.activo_id;
    INSERT INTO alertas (tipo, titulo, mensaje, severidad, entidad_tipo, entidad_id, destinatario_id, leida, created_at)
    SELECT 'no_conformidad', COALESCE(v_patente, 'Equipo') || ': Calidad devolvió una corrección',
           v_nota || ' · ' || v_nc.descripcion, 'warning', 'activo', v_nc.activo_id, u.id, false, NOW()
      FROM usuarios_perfil u
     WHERE u.activo AND u.rol::text IN ('jefe_mantenimiento', 'planificador');
    RETURN jsonb_build_object('ok', true, 'devuelta', true);
END $$;

REVOKE ALL ON FUNCTION public.rpc_nc_marcar_corregida(uuid, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_calidad_verificar_nc(uuid, boolean, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_nc_marcar_corregida(uuid, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_calidad_verificar_nc(uuid, boolean, text, text) TO authenticated;

-- ── Campanita de Calidad cuando el taller corrige ───────────────────────────
CREATE OR REPLACE FUNCTION public.fn_nc_avisar_calidad_corregida()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_patente text;
BEGIN
    SELECT COALESCE(patente, codigo) INTO v_patente FROM activos WHERE id = NEW.activo_id;
    INSERT INTO alertas (tipo, titulo, mensaje, severidad, entidad_tipo, entidad_id, destinatario_id, leida, created_at)
    SELECT 'no_conformidad', COALESCE(v_patente, 'Equipo') || ': correcciones por verificar',
           'El taller corrigió: ' || NEW.descripcion, 'warning', 'activo', NEW.activo_id, u.id, false, NOW()
      FROM usuarios_perfil u
     WHERE u.activo AND u.rol::text = 'auditor_calidad';
    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    -- El aviso nunca impide que el taller registre su corrección.
    RAISE WARNING 'MIG790: aviso a Calidad de la NC %: %', NEW.id, SQLERRM;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fn_nc_avisar_calidad_corregida() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_nc_avisar_calidad_corregida ON public.no_conformidades;
CREATE TRIGGER trg_nc_avisar_calidad_corregida
    AFTER UPDATE OF correccion_at, resuelto ON public.no_conformidades
    FOR EACH ROW
    WHEN (NEW.auditoria_item_id IS NOT NULL AND NEW.calidad_verificada_at IS NULL
          AND ((NEW.correccion_at IS NOT NULL AND OLD.correccion_at IS NULL)
               OR (NEW.resuelto AND NOT COALESCE(OLD.resuelto, false) AND NEW.correccion_at IS NULL)))
    EXECUTE FUNCTION public.fn_nc_avisar_calidad_corregida();

-- Cerrar una NC desde la bandeja de Calidad también es verificarla (sin esto
-- volvería como «por verificar»). Reabrirla borra la corrección anterior.
CREATE OR REPLACE FUNCTION public.fn_nc_cierre_de_calidad_verifica()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
    IF NOT COALESCE(NEW.resuelto, false) THEN
        NEW.calidad_verificada_at := NULL;
        NEW.calidad_verificada_por := NULL;
        NEW.correccion_at := NULL;
        NEW.correccion_por := NULL;
        NEW.correccion_nombre := NULL;
        NEW.correccion_nota := NULL;
        NEW.correccion_foto_url := NULL;
    ELSIF NEW.calidad_verificada_at IS NULL
          AND NEW.resuelto_por = auth.uid()
          -- Profundidad 1 = cerrada a mano. El cierre de la OT llega desde otro
          -- trigger y no cuenta como verificación, aunque la cierre Calidad.
          AND pg_trigger_depth() = 1
          AND fn_user_rol() = 'auditor_calidad' THEN
        NEW.calidad_verificada_at := NOW();
        NEW.calidad_verificada_por := auth.uid();
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fn_nc_cierre_de_calidad_verifica() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_nc_cierre_de_calidad_verifica ON public.no_conformidades;
CREATE TRIGGER trg_nc_cierre_de_calidad_verifica
    BEFORE UPDATE OF resuelto ON public.no_conformidades
    FOR EACH ROW
    WHEN (NEW.auditoria_item_id IS NOT NULL AND NEW.resuelto IS DISTINCT FROM OLD.resuelto)
    EXECUTE FUNCTION public.fn_nc_cierre_de_calidad_verifica();

COMMIT;

NOTIFY pgrst, 'reload schema';
