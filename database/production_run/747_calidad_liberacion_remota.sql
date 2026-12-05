-- 747 — Liberación REMOTA de Calidad para equipos atendidos en taller externo
-- (Manuel 05-12-2026).
--
-- Coquimbo: todo camión disponible pasa por Control de Calidad Coquimbo
-- (presencial, como hoy). Calama: los camiones se reparan en un taller externo
-- que no es de Pillado; el camión no pasa por nuestras manos. En vez de una
-- excepción permanente (salida «sin control», indicador sucio), una
-- liberación remota:
--   1. El supervisor de Operaciones Calama hace el MISMO checklist de salida
--      en su teléfono al recibir el camión, con las fotos de siempre.
--   2. Adjunta el informe / OT del taller externo y firma.
--   3. Felipe (Calidad) revisa la evidencia y firma a distancia con
--      fn_resolver_auditoria_calidad: sale el INF-SAL con modalidad «remota».
-- La excepción de 48 h de gerencia queda solo para urgencias.

BEGIN;

-- 1. Columnas de la modalidad remota ----------------------------------------------
ALTER TABLE auditorias_calidad
    ADD COLUMN IF NOT EXISTS modalidad TEXT NOT NULL DEFAULT 'presencial',
    ADD COLUMN IF NOT EXISTS taller_externo TEXT,
    ADD COLUMN IF NOT EXISTS informe_externo_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS terreno_por UUID REFERENCES usuarios_perfil(id),
    ADD COLUMN IF NOT EXISTS terreno_firma_url TEXT,
    ADD COLUMN IF NOT EXISTS terreno_observaciones TEXT,
    ADD COLUMN IF NOT EXISTS enviada_calidad_at TIMESTAMPTZ;

DO $$ BEGIN
    ALTER TABLE auditorias_calidad ADD CONSTRAINT chk_auditoria_modalidad
        CHECK (modalidad IN ('presencial', 'remota'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

COMMENT ON COLUMN auditorias_calidad.modalidad IS
    '[MIG747] presencial = Calidad revisó el camión; remota = checklist del supervisor de la operación (taller externo) + firma a distancia de Calidad.';

-- 2. ¿Quién inspecciona en terreno? ------------------------------------------------
-- Solo equipos de la operación Calama (taller externo). Pueden: Calidad,
-- administrador, jefatura de operaciones y quien tenga «editar mantenimiento»
-- como permiso extra (los supervisores de Calama, MIG656).
CREATE OR REPLACE FUNCTION public.fn_calidad_puede_terreno(p_activo_id uuid DEFAULT NULL)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
    SELECT auth.uid() IS NOT NULL
       AND (p_activo_id IS NULL
            OR EXISTS (SELECT 1 FROM activos a WHERE a.id = p_activo_id AND a.operacion = 'Calama'))
       AND (fn_user_rol() IN ('auditor_calidad', 'administrador', 'jefe_operaciones')
            OR EXISTS (SELECT 1 FROM usuario_permisos_extra x
                        WHERE x.usuario_id = auth.uid() AND x.modulo = 'mantenimiento'
                          AND 'edit' = ANY (x.permisos)));
$function$;
GRANT EXECUTE ON FUNCTION public.fn_calidad_puede_terreno(uuid) TO authenticated;

-- 3. Guardar avance: también el inspector de terreno en su equipo Calama -------
CREATE OR REPLACE FUNCTION public.rpc_guardar_avance_auditoria(p_auditoria_id uuid, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_user UUID := auth.uid();
    v_rol  TEXT := fn_user_rol();
    v_aud  RECORD;
    v_item JSONB;
    v_n    INT := 0;
    v_marcados INT;
    v_total    INT;
BEGIN
    IF v_user IS NULL THEN RAISE EXCEPTION 'No autenticado.'; END IF;

    SELECT * INTO v_aud FROM auditorias_calidad WHERE id = p_auditoria_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'La auditoría no existe.'; END IF;

    IF v_rol NOT IN ('auditor_calidad','administrador')
       AND NOT fn_calidad_puede_terreno(v_aud.activo_id) THEN
        RAISE EXCEPTION 'Solo Calidad audita (o el supervisor de la operación, en un equipo de taller externo). Rol: %', v_rol;
    END IF;
    IF v_aud.resultado <> 'pendiente' THEN
        RAISE EXCEPTION 'La auditoría ya fue resuelta (%): no admite más cambios.', v_aud.resultado;
    END IF;
    IF v_aud.anulada THEN RAISE EXCEPTION 'La auditoría está anulada.'; END IF;
    -- Enviada a Calidad: el inspector de terreno ya no la cambia (Calidad sí).
    IF v_aud.enviada_calidad_at IS NOT NULL AND v_rol NOT IN ('auditor_calidad','administrador') THEN
        RAISE EXCEPTION 'Ya se envió a Calidad para la firma: no se puede cambiar.';
    END IF;

    FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_items,'[]'::JSONB)) LOOP
        UPDATE auditoria_calidad_items SET
            resultado   = COALESCE(v_item->>'resultado', resultado),
            observacion = COALESCE(v_item->>'observacion', observacion),
            foto_url    = COALESCE(v_item->>'foto_url', foto_url),
            completado_at = NOW(), completado_por = v_user
        WHERE id = (v_item->>'id')::UUID AND auditoria_id = p_auditoria_id;
        IF FOUND THEN v_n := v_n + 1; END IF;
    END LOOP;

    SELECT count(*) FILTER (WHERE resultado <> 'pendiente'), count(*)
      INTO v_marcados, v_total
      FROM auditoria_calidad_items WHERE auditoria_id = p_auditoria_id;

    UPDATE auditorias_calidad SET updated_at = NOW() WHERE id = p_auditoria_id;

    RETURN jsonb_build_object('guardados', v_n, 'marcados', v_marcados, 'total', v_total);
END;
$function$;

-- 4. Alerta para Calidad ---------------------------------------------------------
ALTER TABLE alertas DROP CONSTRAINT IF EXISTS chk_alertas_tipo;
ALTER TABLE alertas ADD CONSTRAINT chk_alertas_tipo CHECK (tipo = ANY (ARRAY[
  'vencimiento','stock_minimo','ot_vencida','incumplimiento','bloqueante',
  'antiguedad_vehiculo','semep_vencido','fatiga_conductor','rt_por_vencer',
  'hermeticidad_vencida','sec_no_vigente','sensor_fuga','accidente_no_reportado',
  'jornada_excedida','pts_faltante','disponibilidad_vencida','gps_sin_senal',
  'no_conformidad','recurso_solicitado','recurso_por_comprar','recurso_recibido',
  'vale_emitido','doc_por_vencer','doc_vencido','doc_vencidos_equipo',
  'doc_sin_fecha','plan_papeles_equipo','preventiva_horas','conteo_por_aprobar',
  'calidad_salida','calidad_retencion','calidad_remota'
]::text[]));

CREATE OR REPLACE FUNCTION public.fn_alerta_requiere_accion(p_tipo text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
    SELECT p_tipo IN (
        'recurso_solicitado',   -- el operador pide repuestos: el jefe aprueba
        'recurso_por_comprar',  -- aprobado sin stock: hay que comprarlo
        'recurso_recibido',     -- llegó: se puede continuar la OT
        'vale_emitido',         -- vale listo: bodega prepara la entrega
        'no_conformidad',       -- hallazgo nuevo: hay que planificarlo
        'bloqueante',           -- algo detiene el trabajo
        'calidad_salida',       -- [MIG743] salió sin liberación: Calidad audita
        'calidad_retencion',    -- [MIG745] el mecánico pide inspección: la OT espera
        'calidad_remota'        -- [MIG747] supervisor de Calama envió la inspección: Calidad firma
    );
$function$;

-- 5. El supervisor envía a Calidad -------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_calidad_remota_enviar(
    p_auditoria_id uuid, p_taller_externo text, p_informe_urls jsonb,
    p_firma_url text, p_observaciones text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_user UUID := auth.uid();
    v_aud  RECORD;
    v_pend INT;
    v_falta INT;
    v_falta_txt TEXT;
    v_patente TEXT;
BEGIN
    IF v_user IS NULL THEN RAISE EXCEPTION 'No autenticado.'; END IF;
    SELECT ac.*, COALESCE(a.patente, a.codigo) AS patente INTO v_aud
      FROM auditorias_calidad ac JOIN activos a ON a.id = ac.activo_id
     WHERE ac.id = p_auditoria_id FOR UPDATE OF ac;
    IF NOT FOUND THEN RAISE EXCEPTION 'La auditoría no existe.'; END IF;
    IF NOT fn_calidad_puede_terreno(v_aud.activo_id) THEN
        RAISE EXCEPTION 'La liberación remota es para equipos de taller externo (Calama), hecha por su supervisor.'
            USING ERRCODE = '42501';
    END IF;
    IF v_aud.resultado <> 'pendiente' OR v_aud.anulada THEN
        RAISE EXCEPTION 'La auditoría ya no está abierta.';
    END IF;
    IF v_aud.enviada_calidad_at IS NOT NULL THEN
        RAISE EXCEPTION 'Ya se envió a Calidad el %.', to_char(v_aud.enviada_calidad_at AT TIME ZONE 'America/Santiago', 'DD-MM HH24:MI');
    END IF;
    IF length(btrim(COALESCE(p_taller_externo, ''))) < 3 THEN
        RAISE EXCEPTION 'Anote el taller externo que hizo el trabajo.';
    END IF;
    IF jsonb_array_length(COALESCE(p_informe_urls, '[]'::jsonb)) = 0 THEN
        RAISE EXCEPTION 'Adjunte el informe u OT del taller externo (foto o PDF): es lo que Calidad revisa.';
    END IF;
    IF length(btrim(COALESCE(p_firma_url, ''))) = 0 THEN
        RAISE EXCEPTION 'Falta su firma: usted responde por la inspección en terreno.';
    END IF;

    SELECT count(*) INTO v_pend FROM auditoria_calidad_items
     WHERE auditoria_id = p_auditoria_id AND resultado = 'pendiente' AND aplica_tipo;
    IF v_pend > 0 THEN
        RAISE EXCEPTION 'Faltan % punto(s) del checklist por marcar.', v_pend;
    END IF;

    SELECT count(*), string_agg('• ' || descripcion || ' (' || motivo || ')', E'\n')
      INTO v_falta, v_falta_txt
      FROM (SELECT * FROM fn_auditoria_evidencia_faltante(p_auditoria_id) LIMIT 8) f;
    IF v_falta > 0 THEN
        RAISE EXCEPTION 'Falta la foto de % punto(s):%s%', v_falta, E'\n', v_falta_txt;
    END IF;

    UPDATE auditorias_calidad
       SET modalidad = 'remota', taller_externo = btrim(p_taller_externo),
           informe_externo_urls = p_informe_urls, terreno_por = v_user,
           terreno_firma_url = p_firma_url,
           terreno_observaciones = NULLIF(btrim(COALESCE(p_observaciones, '')), ''),
           enviada_calidad_at = NOW(), updated_at = NOW()
     WHERE id = p_auditoria_id;

    BEGIN
        INSERT INTO alertas (tipo, titulo, mensaje, severidad, entidad_tipo, entidad_id,
                             destinatario_id, leida, created_at, requiere_accion)
        SELECT 'calidad_remota',
               v_aud.patente || ': liberación remota por firmar',
               'El supervisor revisó el equipo al salir de ' || btrim(p_taller_externo)
                 || '. Revise la evidencia y firme el informe de salida.',
               'warning', 'auditoria_calidad', p_auditoria_id, up.id, false, NOW(), true
          FROM usuarios_perfil up
         WHERE up.rol = 'auditor_calidad';
    EXCEPTION WHEN OTHERS THEN NULL;  -- el aviso nunca impide el envío
    END;

    RETURN jsonb_build_object('auditoria_id', p_auditoria_id, 'enviada', true);
END;
$function$;
GRANT EXECUTE ON FUNCTION public.rpc_calidad_remota_enviar(uuid, text, jsonb, text, text) TO authenticated;

-- 6. Vista de pendientes con la modalidad ------------------------------------------
CREATE OR REPLACE VIEW public.v_auditorias_calidad_pendientes AS
 SELECT ac.id, ac.activo_id, a.patente, a.codigo, ac.ot_id, ot.folio, ac.iniciada_por,
    ui.nombre_completo AS iniciada_nombre, ac.items_total, ac.created_at,
    ((SELECT count(*) FROM auditoria_calidad_items i
       WHERE i.auditoria_id = ac.id AND i.resultado::text <> 'pendiente'))::integer AS items_marcados,
    (SELECT max(i.completado_at) FROM auditoria_calidad_items i WHERE i.auditoria_id = ac.id) AS ultima_actividad,
    ac.modalidad, ac.taller_externo, ac.informe_externo_urls, ac.enviada_calidad_at,
    ut.nombre_completo AS terreno_nombre, ac.terreno_observaciones, a.operacion
   FROM auditorias_calidad ac
     JOIN activos a ON a.id = ac.activo_id
     LEFT JOIN ordenes_trabajo ot ON ot.id = ac.ot_id
     LEFT JOIN usuarios_perfil ui ON ui.id = ac.iniciada_por
     LEFT JOIN usuarios_perfil ut ON ut.id = ac.terreno_por
  WHERE ac.resultado = 'pendiente'::resultado_verificacion_enum AND ac.anulada = false
  ORDER BY ac.enviada_calidad_at DESC NULLS LAST, ac.created_at;

COMMIT;
