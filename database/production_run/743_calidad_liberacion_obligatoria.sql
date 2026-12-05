-- =============================================================================
-- MIG743 — Toda salida a arriendo exige la liberación de Calidad
-- -----------------------------------------------------------------------------
-- Decisión de Manuel (05-12-2026, Departamento de Control de Calidad a cargo de
-- Felipe López): ningún equipo sale a arriendo sin el informe de salida
-- (INF-SAL) firmado por Calidad y vigente.
--
-- Dónde BLOQUEA (momentos en que la salida todavía se puede evitar):
--   1. Finalizar la OT de entrega (la que lleva el Check-List ENTREGA V02).
--   2. Registrar el acta simple de entrega de unidades (entregas_unidad).
--   3. Cambiar a mano el estado a A/C en el modal «Cambiar estado»
--      (rpc_actualizar_estado_diario_manual marca la transacción con
--      app.calidad_salida_modo = 'bloquear').
--
-- Dónde NO bloquea, pero REGISTRA y AVISA: todo otro camino que deja un equipo
-- arrendado (cierre diario masivo, reconciliación con la matriz, sugerencias
-- GPS). Ahí la salida ya ocurrió y un error botaría el cierre de toda la flota;
-- en cambio queda en calidad_salidas como «sin liberación» y suena la campanita
-- de Calidad y de gerencia.
--
-- Escape: gerencia (administrador, gerencia, subgerente_operaciones) autoriza
-- una salida excepcional con motivo, válida 48 h; Calidad recibe el aviso.
--
-- Revierte para la salida a arriendo la regla de julio (MIG242: «los gates de
-- arrendado solo advierten»). El Check-List ENTREGA V02 sigue como advertencia.
-- =============================================================================

-- 1. Tipo de alerta nuevo -------------------------------------------------------
ALTER TABLE alertas DROP CONSTRAINT IF EXISTS chk_alertas_tipo;
ALTER TABLE alertas ADD CONSTRAINT chk_alertas_tipo CHECK (tipo = ANY (ARRAY[
  'vencimiento','stock_minimo','ot_vencida','incumplimiento','bloqueante',
  'antiguedad_vehiculo','semep_vencido','fatiga_conductor','rt_por_vencer',
  'hermeticidad_vencida','sec_no_vigente','sensor_fuga','accidente_no_reportado',
  'jornada_excedida','pts_faltante','disponibilidad_vencida','gps_sin_senal',
  'no_conformidad','recurso_solicitado','recurso_por_comprar','recurso_recibido',
  'vale_emitido','doc_por_vencer','doc_vencido','doc_vencidos_equipo',
  'doc_sin_fecha','plan_papeles_equipo','preventiva_horas','conteo_por_aprobar',
  'calidad_salida'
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
        'calidad_salida'        -- [MIG743] salió sin liberación: Calidad audita
    );
$function$;

-- 2. Excepciones autorizadas por gerencia ---------------------------------------
CREATE TABLE IF NOT EXISTS calidad_salida_excepciones (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    activo_id       UUID NOT NULL REFERENCES activos(id),
    motivo          TEXT NOT NULL CHECK (length(btrim(motivo)) >= 10),
    autorizado_por  UUID NOT NULL REFERENCES usuarios_perfil(id),
    autorizado_rol  TEXT NOT NULL,
    vigente_hasta   TIMESTAMPTZ NOT NULL,
    anulada_at      TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_calidad_exc_activo ON calidad_salida_excepciones(activo_id, vigente_hasta DESC);
ALTER TABLE calidad_salida_excepciones ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS calidad_exc_select ON calidad_salida_excepciones;
CREATE POLICY calidad_exc_select ON calidad_salida_excepciones FOR SELECT TO authenticated USING (true);

-- 3. Registro de cada salida a arriendo (KPI «salidas con firma de Calidad») ----
CREATE TABLE IF NOT EXISTS calidad_salidas (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    activo_id       UUID NOT NULL REFERENCES activos(id),
    momento         TEXT NOT NULL CHECK (momento IN ('arrendado','ot_entrega','acta_entrega')),
    referencia_id   UUID,                 -- OT o acta, si aplica
    con_liberacion  BOOLEAN NOT NULL,
    auditoria_id    UUID REFERENCES auditorias_calidad(id),
    folio           TEXT,
    excepcion_id    UUID REFERENCES calidad_salida_excepciones(id),
    origen          TEXT,                 -- bloquear | registro
    usuario_id      UUID,
    revisada_at     TIMESTAMPTZ,          -- Calidad la revisó (post-auditoría)
    revisada_por    UUID,
    revisada_nota   TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_calidad_salidas_fecha ON calidad_salidas(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_calidad_salidas_activo ON calidad_salidas(activo_id, created_at DESC);
ALTER TABLE calidad_salidas ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS calidad_salidas_select ON calidad_salidas;
CREATE POLICY calidad_salidas_select ON calidad_salidas FOR SELECT TO authenticated USING (true);

-- 4. ¿Tiene el equipo una liberación vigente? -----------------------------------
CREATE OR REPLACE FUNCTION public.fn_calidad_liberacion_vigente(p_activo_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_aud RECORD;
    v_exc RECORD;
BEGIN
    SELECT ac.id, ac.folio, ac.vigente_hasta, ac.fecha_auditoria, ac.resultado::text AS resultado
      INTO v_aud
      FROM auditorias_calidad ac
     WHERE ac.activo_id = p_activo_id
       AND NOT COALESCE(ac.anulada, false)
       AND ac.resultado::text IN ('aprobado','aprobado_con_observaciones')
       AND ac.folio IS NOT NULL
       AND ac.vigente_hasta >= NOW()
     ORDER BY ac.vigente_hasta DESC
     LIMIT 1;
    IF FOUND THEN
        RETURN jsonb_build_object('ok', true, 'tipo', 'liberacion',
            'auditoria_id', v_aud.id, 'folio', v_aud.folio,
            'vigente_hasta', v_aud.vigente_hasta, 'fecha', v_aud.fecha_auditoria,
            'resultado', v_aud.resultado);
    END IF;

    SELECT e.id, e.motivo, e.vigente_hasta, e.created_at, p.nombre_completo AS autorizado_nombre
      INTO v_exc
      FROM calidad_salida_excepciones e
      LEFT JOIN usuarios_perfil p ON p.id = e.autorizado_por
     WHERE e.activo_id = p_activo_id AND e.anulada_at IS NULL AND e.vigente_hasta >= NOW()
     ORDER BY e.vigente_hasta DESC
     LIMIT 1;
    IF FOUND THEN
        RETURN jsonb_build_object('ok', true, 'tipo', 'excepcion',
            'excepcion_id', v_exc.id, 'motivo', v_exc.motivo,
            'vigente_hasta', v_exc.vigente_hasta, 'autorizado_nombre', v_exc.autorizado_nombre);
    END IF;

    -- Sin liberación: devuelve la última auditoría para orientar al usuario.
    SELECT ac.folio, ac.vigente_hasta, ac.resultado::text AS resultado
      INTO v_aud
      FROM auditorias_calidad ac
     WHERE ac.activo_id = p_activo_id AND NOT COALESCE(ac.anulada, false)
     ORDER BY ac.created_at DESC LIMIT 1;
    RETURN jsonb_build_object('ok', false, 'tipo', 'sin_liberacion',
        'ultima_folio', v_aud.folio, 'ultima_vigente_hasta', v_aud.vigente_hasta,
        'ultima_resultado', v_aud.resultado);
END;
$function$;
GRANT EXECUTE ON FUNCTION public.fn_calidad_liberacion_vigente(uuid) TO authenticated;

-- 5. Núcleo: valida, registra la salida y avisa ---------------------------------
-- p_bloquear = true  → sin liberación, RAISE EXCEPTION (nada queda registrado).
-- p_bloquear = false → registra «sin liberación» y crea alertas.
CREATE OR REPLACE FUNCTION public.fn_calidad_registrar_salida(
    p_activo_id uuid, p_momento text, p_referencia uuid, p_bloquear boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_lib     JSONB := fn_calidad_liberacion_vigente(p_activo_id);
    v_pat     TEXT;
    v_u       RECORD;
    v_titulo  TEXT;
    v_msg     TEXT;
BEGIN
    SELECT COALESCE(patente, codigo) INTO v_pat FROM activos WHERE id = p_activo_id;

    IF NOT (v_lib->>'ok')::boolean AND p_bloquear THEN
        RAISE EXCEPTION USING
          ERRCODE = 'P0001',
          MESSAGE = format('CALIDAD: %s no tiene informe de salida vigente firmado por Calidad. '
                           'Ningún equipo sale a arriendo sin la liberación de Calidad.', v_pat),
          HINT = CASE WHEN v_lib->>'ultima_folio' IS NOT NULL
                      THEN format('Su último informe (%s) venció el %s. Pida a Calidad una nueva auditoría, '
                                  'o que gerencia autorice una salida excepcional con motivo.',
                                  v_lib->>'ultima_folio',
                                  to_char((v_lib->>'ultima_vigente_hasta')::timestamptz AT TIME ZONE 'America/Santiago', 'DD-MM HH24:MI'))
                      ELSE 'Pida a Calidad la auditoría de salida, o que gerencia autorice una salida excepcional con motivo.' END;
    END IF;

    INSERT INTO calidad_salidas (activo_id, momento, referencia_id, con_liberacion,
                                 auditoria_id, folio, excepcion_id, origen, usuario_id)
    VALUES (p_activo_id, p_momento, p_referencia,
            (v_lib->>'tipo') = 'liberacion',
            NULLIF(v_lib->>'auditoria_id','')::uuid, v_lib->>'folio',
            NULLIF(v_lib->>'excepcion_id','')::uuid,
            CASE WHEN p_bloquear THEN 'bloquear' ELSE 'registro' END, auth.uid());

    -- Aviso cuando sale sin liberación (por excepción o por un camino masivo).
    IF (v_lib->>'tipo') <> 'liberacion' THEN
        BEGIN
            v_titulo := v_pat || CASE WHEN (v_lib->>'tipo') = 'excepcion'
                                      THEN ': salió a arriendo por excepción de gerencia'
                                      ELSE ': salió a arriendo SIN liberación de Calidad' END;
            v_msg := CASE WHEN (v_lib->>'tipo') = 'excepcion'
                          THEN 'Motivo: ' || COALESCE(v_lib->>'motivo','—') || ' · autorizó ' || COALESCE(v_lib->>'autorizado_nombre','—')
                          ELSE 'Registrado por ' || CASE p_momento WHEN 'arrendado' THEN 'cambio de estado (cierre diario o matriz)'
                                                                   WHEN 'ot_entrega' THEN 'OT de entrega' ELSE 'acta de entrega' END
                               || '. Audítelo y registre el informe de salida.' END;
            FOR v_u IN SELECT id FROM usuarios_perfil
                        WHERE activo = true
                          AND rol IN ('auditor_calidad','administrador','gerencia','subgerente_operaciones')
            LOOP
                INSERT INTO alertas (tipo, titulo, mensaje, severidad, entidad_tipo, entidad_id,
                                     destinatario_id, leida, created_at, requiere_accion)
                VALUES ('calidad_salida', v_titulo, v_msg,
                        CASE WHEN (v_lib->>'tipo') = 'excepcion' THEN 'warning' ELSE 'critical' END,
                        'activo', p_activo_id, v_u.id, false, NOW(),
                        fn_alerta_requiere_accion('calidad_salida'));
            END LOOP;
        EXCEPTION WHEN OTHERS THEN NULL;  -- el aviso nunca bloquea la salida
        END;
    END IF;
END;
$function$;

-- 6. Gate en activos: transición a arrendado ------------------------------------
CREATE OR REPLACE FUNCTION public.fn_validar_arrendado_requiere_liberacion()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
    IF NEW.estado_comercial = 'arrendado'
       AND (TG_OP = 'INSERT' OR OLD.estado_comercial IS DISTINCT FROM 'arrendado') THEN
        PERFORM fn_calidad_registrar_salida(
            NEW.id, 'arrendado', NULL,
            COALESCE(current_setting('app.calidad_salida_modo', true), '') = 'bloquear');
    END IF;
    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_validar_arrendado_liberacion ON activos;
CREATE TRIGGER trg_validar_arrendado_liberacion
    BEFORE UPDATE OF estado_comercial ON activos
    FOR EACH ROW EXECUTE FUNCTION fn_validar_arrendado_requiere_liberacion();

-- 7. Gate en la OT de entrega ----------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_validar_ot_entrega_requiere_liberacion()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
    IF NEW.estado IN ('ejecutada_ok', 'ejecutada_con_observaciones')
       AND OLD.estado IS DISTINCT FROM NEW.estado
       AND NEW.activo_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM checklist_v2_instance ci
                     JOIN checklist_template_v2 t ON t.id = ci.template_id
                    WHERE ci.ot_id = NEW.id AND t.momento_uso = 'entrega_arriendo'
                      AND ci.estado <> 'anulado') THEN
        PERFORM fn_calidad_registrar_salida(NEW.activo_id, 'ot_entrega', NEW.id, true);
    END IF;
    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_ot_entrega_requiere_liberacion ON ordenes_trabajo;
CREATE TRIGGER trg_ot_entrega_requiere_liberacion
    BEFORE UPDATE OF estado ON ordenes_trabajo
    FOR EACH ROW EXECUTE FUNCTION fn_validar_ot_entrega_requiere_liberacion();

-- 8. Gate en el acta simple de entrega de unidades ------------------------------
CREATE OR REPLACE FUNCTION public.fn_validar_acta_entrega_requiere_liberacion()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
    PERFORM fn_calidad_registrar_salida(NEW.activo_id, 'acta_entrega', NEW.id, true);
    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_acta_entrega_requiere_liberacion ON entregas_unidad;
CREATE TRIGGER trg_acta_entrega_requiere_liberacion
    BEFORE INSERT ON entregas_unidad
    FOR EACH ROW EXECUTE FUNCTION fn_validar_acta_entrega_requiere_liberacion();

-- 9. Salida excepcional autorizada por gerencia ----------------------------------
CREATE OR REPLACE FUNCTION public.rpc_calidad_autorizar_salida_excepcional(p_activo_id uuid, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_user UUID := auth.uid();
    v_rol  TEXT := fn_user_rol();
    v_id   UUID;
    v_vig  TIMESTAMPTZ := NOW() + INTERVAL '48 hours';
BEGIN
    IF v_user IS NULL THEN RAISE EXCEPTION 'No autenticado.'; END IF;
    IF v_rol NOT IN ('administrador','gerencia','subgerente_operaciones') THEN
        RAISE EXCEPTION 'Solo gerencia autoriza una salida sin liberación de Calidad (rol actual: %).', v_rol
            USING ERRCODE = '42501';
    END IF;
    IF length(btrim(COALESCE(p_motivo,''))) < 10 THEN
        RAISE EXCEPTION 'Explique el motivo (mínimo 10 caracteres): queda en el registro de Calidad.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM activos WHERE id = p_activo_id) THEN
        RAISE EXCEPTION 'Equipo no encontrado.';
    END IF;

    INSERT INTO calidad_salida_excepciones (activo_id, motivo, autorizado_por, autorizado_rol, vigente_hasta)
    VALUES (p_activo_id, btrim(p_motivo), v_user, v_rol, v_vig)
    RETURNING id INTO v_id;

    RETURN jsonb_build_object('excepcion_id', v_id, 'vigente_hasta', v_vig);
END;
$function$;
GRANT EXECUTE ON FUNCTION public.rpc_calidad_autorizar_salida_excepcional(uuid, text) TO authenticated;

-- 10. Calidad marca como revisada una salida sin liberación ----------------------
CREATE OR REPLACE FUNCTION public.rpc_calidad_revisar_salida(p_salida_id uuid, p_nota text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
    IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado.'; END IF;
    IF fn_user_rol() NOT IN ('auditor_calidad','administrador') THEN
        RAISE EXCEPTION 'Solo Calidad revisa las salidas.' USING ERRCODE = '42501';
    END IF;
    UPDATE calidad_salidas
       SET revisada_at = NOW(), revisada_por = auth.uid(), revisada_nota = NULLIF(btrim(p_nota),'')
     WHERE id = p_salida_id;
END;
$function$;
GRANT EXECUTE ON FUNCTION public.rpc_calidad_revisar_salida(uuid, text) TO authenticated;

-- 11. Vista para la pantalla de Calidad -------------------------------------------
CREATE OR REPLACE VIEW public.v_calidad_salidas AS
SELECT s.id, s.activo_id, COALESCE(a.patente, a.codigo) AS patente, a.nombre AS equipo,
       s.momento, s.referencia_id, s.con_liberacion, s.folio, s.auditoria_id,
       s.excepcion_id, e.motivo AS excepcion_motivo, pe.nombre_completo AS excepcion_autorizo,
       s.origen, pu.nombre_completo AS usuario, s.created_at,
       s.revisada_at, pr.nombre_completo AS revisada_por, s.revisada_nota
  FROM calidad_salidas s
  JOIN activos a ON a.id = s.activo_id
  LEFT JOIN calidad_salida_excepciones e ON e.id = s.excepcion_id
  LEFT JOIN usuarios_perfil pe ON pe.id = e.autorizado_por
  LEFT JOIN usuarios_perfil pu ON pu.id = s.usuario_id
  LEFT JOIN usuarios_perfil pr ON pr.id = s.revisada_por;
GRANT SELECT ON public.v_calidad_salidas TO authenticated;

-- 12. El modal «Cambiar estado» bloquea (definicion viva al 05-12-2026 + 1 linea)
CREATE OR REPLACE FUNCTION public.rpc_actualizar_estado_diario_manual(p_activo_id uuid, p_fecha date, p_nuevo_estado character, p_motivo text, p_crear_ot boolean DEFAULT false, p_ot_tipo tipo_ot_enum DEFAULT NULL::tipo_ot_enum, p_ot_prioridad prioridad_enum DEFAULT 'normal'::prioridad_enum, p_ot_responsable_id uuid DEFAULT NULL::uuid, p_ot_descripcion text DEFAULT NULL::text, p_ubicacion character varying DEFAULT NULL::character varying)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
    v_user_id            UUID;
    v_activo             RECORD;
    v_ot_id              UUID;
    v_ot_folio           VARCHAR(20);
    v_ot_estado_inicial  estado_ot_enum;
    v_ot_contrato_id     UUID;
    v_ot_faena_id        UUID;
    v_ot_error           TEXT;
    v_periodo            VARCHAR(6);
    v_secuencia          INTEGER;
    v_existente          UUID;
    v_nuevo_estado_act   estado_activo_enum;
    v_nuevo_estado_com   estado_comercial_enum;
    v_nueva_categoria    categoria_uso_enum;
BEGIN
    -- 1. AUTH
    v_user_id := auth.uid();
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'No autenticado.';
    END IF;

    -- 2. VALIDAR CÓDIGO
    IF p_nuevo_estado NOT IN ('A','C','D','H','R','M','T','F','V','U','L','S','B') THEN
        RAISE EXCEPTION 'Estado código inválido: %', p_nuevo_estado;
    END IF;

    SELECT * INTO v_activo FROM activos WHERE id = p_activo_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Activo % no existe', p_activo_id;
    END IF;

    -- 2b. LUGAR FÍSICO (texto libre) ANTES del cambio de estado.
    IF p_ubicacion IS NOT NULL AND length(trim(p_ubicacion)) > 0 THEN
        UPDATE activos SET ubicacion_actual = trim(p_ubicacion), updated_at = NOW()
         WHERE id = p_activo_id;
        v_activo.ubicacion_actual := trim(p_ubicacion);
    END IF;

    -- 3. CREAR OT AUTOMÁTICA (M, T, F)
    IF p_crear_ot AND p_nuevo_estado IN ('M','T','F') THEN
        IF p_ot_tipo IS NULL THEN
            p_ot_tipo := CASE
                WHEN p_nuevo_estado = 'T' THEN 'correctivo'
                WHEN p_nuevo_estado = 'F' THEN 'correctivo'
                ELSE 'preventivo'
            END;
        END IF;

        v_ot_contrato_id := COALESCE(v_activo.contrato_id, fn_contrato_interno_id());
        v_ot_faena_id    := COALESCE(v_activo.faena_id,    fn_faena_interna_id());

        v_ot_estado_inicial := CASE
            WHEN p_ot_responsable_id IS NOT NULL THEN 'asignada'::estado_ot_enum
            ELSE 'creada'::estado_ot_enum
        END;

        PERFORM pg_advisory_xact_lock(hashtext('ot_folio_lock'));

        v_periodo := TO_CHAR(NOW(), 'YYYYMM');
        SELECT COALESCE(MAX(
            CAST(SUBSTRING(folio FROM 11 FOR 5) AS INTEGER)
        ), 0) + 1
        INTO v_secuencia
        FROM ordenes_trabajo
        WHERE folio LIKE 'OT-' || v_periodo || '-%';

        v_ot_folio := 'OT-' || v_periodo || '-' || LPAD(v_secuencia::TEXT, 5, '0');

        BEGIN
            INSERT INTO ordenes_trabajo (
                folio, tipo, contrato_id, faena_id, activo_id,
                prioridad, estado, responsable_id,
                fecha_programada, observaciones,
                generada_automaticamente, created_by
            ) VALUES (
                v_ot_folio, p_ot_tipo,
                v_ot_contrato_id, v_ot_faena_id, p_activo_id,
                p_ot_prioridad, v_ot_estado_inicial, p_ot_responsable_id,
                p_fecha, COALESCE(p_ot_descripcion, p_motivo),
                true, v_user_id
            )
            RETURNING id INTO v_ot_id;
        EXCEPTION WHEN OTHERS THEN
            v_ot_error := SQLERRM;
            v_ot_id := NULL;
            v_ot_folio := NULL;
        END;
    END IF;

    -- 4. UPSERT estado_diario_flota
    SELECT id INTO v_existente
    FROM estado_diario_flota
    WHERE activo_id = p_activo_id AND fecha = p_fecha;

    IF v_existente IS NULL THEN
        INSERT INTO estado_diario_flota (
            activo_id, fecha, contrato_id, estado_codigo,
            cliente, ubicacion, operacion,
            override_manual, motivo_override, calculado_auto,
            actualizado_por, actualizado_at,
            ot_relacionada_id, observacion, registrado_por
        ) VALUES (
            p_activo_id, p_fecha, v_activo.contrato_id, p_nuevo_estado,
            v_activo.cliente_actual, v_activo.ubicacion_actual, v_activo.operacion,
            true, p_motivo, false,
            v_user_id, NOW(),
            v_ot_id, p_motivo, v_user_id
        );
    ELSE
        UPDATE estado_diario_flota
        SET estado_codigo     = p_nuevo_estado,
            ubicacion         = COALESCE(v_activo.ubicacion_actual, ubicacion),
            override_manual   = true,
            motivo_override   = p_motivo,
            actualizado_por   = v_user_id,
            actualizado_at    = NOW(),
            ot_relacionada_id = COALESCE(v_ot_id, ot_relacionada_id),
            observacion       = p_motivo,
            updated_at        = NOW()
        WHERE id = v_existente;
    END IF;

    -- 5. SINCRONIZAR LA FICHA. [MIG309] El mapeo ya no se escribe aquí: es el
    -- mismo que usa el cierre del día. Los gates que bloqueen se propagan al
    -- usuario a propósito — esto es una persona actuando sobre un equipo.
    v_nuevo_estado_act := fn_estado_ficha_desde_codigo(p_nuevo_estado);
    v_nuevo_estado_com := fn_estado_comercial_desde_codigo(p_nuevo_estado, v_activo.estado_comercial);
    v_nueva_categoria  := fn_categoria_uso_desde_codigo(p_nuevo_estado);

    -- [MIG743] Una persona pasando el equipo a arrendado: sin liberacion de
    -- Calidad vigente, el gate de activos bloquea (no solo registra).
    PERFORM set_config('app.calidad_salida_modo', 'bloquear', true);

    UPDATE activos
    SET estado           = v_nuevo_estado_act,
        estado_comercial = v_nuevo_estado_com,
        categoria_uso    = COALESCE(v_nueva_categoria, categoria_uso),
        updated_at       = NOW()
    WHERE id = p_activo_id;

    -- 6. NO CONFORMIDAD F+arrendado (protegida)
    IF p_nuevo_estado = 'F' AND v_activo.estado_comercial = 'arrendado' THEN
        BEGIN
            INSERT INTO no_conformidades (
                activo_id, fecha_evento, tipo, severidad, descripcion, created_by
            ) VALUES (
                p_activo_id, p_fecha, 'falla_en_terreno', 'alta',
                'Equipo arrendado pasa a fuera de servicio: ' || COALESCE(p_motivo,'sin motivo'),
                v_user_id
            )
            ON CONFLICT DO NOTHING;
        EXCEPTION WHEN OTHERS THEN NULL;
        END;
    END IF;

    -- 7. RESULTADO
    RETURN jsonb_build_object(
        'success',           true,
        'estado_aplicado',   p_nuevo_estado,
        'activo_estado',     v_nuevo_estado_act,
        'activo_comercial',  v_nuevo_estado_com,
        'activo_categoria',  COALESCE(v_nueva_categoria, v_activo.categoria_uso),
        'ot_creada',         v_ot_id IS NOT NULL,
        'ot_id',             v_ot_id,
        'ot_folio',          v_ot_folio,
        'ot_estado_inicial', v_ot_estado_inicial,
        'ot_error',          v_ot_error
    );
END;
$function$;
