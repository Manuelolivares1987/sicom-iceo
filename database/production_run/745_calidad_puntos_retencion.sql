-- =============================================================================
-- MIG745 — Puntos de retención de Calidad en la OT
-- -----------------------------------------------------------------------------
-- Decisión de Manuel (05-12-2026): reemplazan al chequeo cruzado automático
-- (apagado en MIG744). Un punto de retención (hold point, ITP) detiene la OT
-- hasta que Calidad acepta el trabajo crítico con valor medido y foto.
--
-- - AUTOMÁTICOS: cuando una NC de la OT toca un sistema crítico (ruedas,
--   frenos, dirección, estructura/soldadura, hermeticidad del estanque) SICOM
--   agrega el punto. Calidad, el jefe de taller o el planificador pueden
--   agregar más a mano.
-- - BLOQUEAN: la OT no pasa a ejecutada con un punto pendiente, solicitado o
--   rechazado.
-- - FIRMA: Calidad (auditor_calidad, administrador). Suplente: jefe de taller
--   (jefe_mantenimiento, supervisor), marcado «suplente». NADIE firma un punto
--   de una OT en la que trabajó (segregación de funciones).
-- - RECHAZO: crea una NC de retrabajo en la OT y el mecánico vuelve a pedir
--   inspección cuando corrige.
-- Se ancla a la OT (no a la OS): las OS casi no se usan (28, 1 finalizada).
-- =============================================================================

-- 1. Alerta nueva ---------------------------------------------------------------
ALTER TABLE alertas DROP CONSTRAINT IF EXISTS chk_alertas_tipo;
ALTER TABLE alertas ADD CONSTRAINT chk_alertas_tipo CHECK (tipo = ANY (ARRAY[
  'vencimiento','stock_minimo','ot_vencida','incumplimiento','bloqueante',
  'antiguedad_vehiculo','semep_vencido','fatiga_conductor','rt_por_vencer',
  'hermeticidad_vencida','sec_no_vigente','sensor_fuga','accidente_no_reportado',
  'jornada_excedida','pts_faltante','disponibilidad_vencida','gps_sin_senal',
  'no_conformidad','recurso_solicitado','recurso_por_comprar','recurso_recibido',
  'vale_emitido','doc_por_vencer','doc_vencido','doc_vencidos_equipo',
  'doc_sin_fecha','plan_papeles_equipo','preventiva_horas','conteo_por_aprobar',
  'calidad_salida','calidad_retencion'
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
        'calidad_retencion'     -- [MIG745] el mecánico pide inspección: la OT espera
    );
$function$;

-- 2. Plantilla: los 5 trabajos críticos -----------------------------------------
CREATE TABLE IF NOT EXISTS calidad_pr_plantilla (
    codigo         TEXT PRIMARY KEY,
    nombre         TEXT NOT NULL,
    patron         TEXT NOT NULL,        -- regex (~*) sobre la descripción de la NC o las observaciones de la OT
    criterio       TEXT NOT NULL,        -- criterio de aceptación
    requiere_valor BOOLEAN NOT NULL DEFAULT false,
    unidad         TEXT,
    valor_min      NUMERIC,
    valor_max      NUMERIC,
    requiere_foto  BOOLEAN NOT NULL DEFAULT true,
    orden          INT NOT NULL DEFAULT 0,
    activo         BOOLEAN NOT NULL DEFAULT true
);
ALTER TABLE calidad_pr_plantilla ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS calidad_pr_plantilla_select ON calidad_pr_plantilla;
CREATE POLICY calidad_pr_plantilla_select ON calidad_pr_plantilla FOR SELECT TO authenticated USING (true);

INSERT INTO calidad_pr_plantilla (codigo, nombre, patron, criterio, requiere_valor, unidad, requiere_foto, orden) VALUES
 ('TORQUE_RUEDAS', 'Torque de ruedas',
  '(rueda|neum[aá]tico|esp[aá]rrago|tuerca de rueda|llanta|maza)',
  'Apriete en cruz al torque del fabricante con torquímetro calibrado; tuercas marcadas. Anotar el torque aplicado.',
  true, 'Nm', true, 1),
 ('FRENOS', 'Frenos',
  '(freno|frenos|frenado|balata|pastilla|tambor|pulm[oó]n|v[aá]lvula de freno|ABS)',
  'Espesor de balata dentro de tolerancia, sin fugas de aire, prueba de frenado en patio. Anotar el espesor menor medido.',
  true, 'mm', true, 2),
 ('DIRECCION', 'Dirección',
  '(direcci[oó]n|terminal de direcci[oó]n|barra de direcci[oó]n|r[oó]tula|caja de direcci[oó]n|bomba de direcci[oó]n)',
  'Sin holgura fuera de tolerancia, sin fugas, giro completo de tope a tope sin ruidos.',
  false, NULL, true, 3),
 ('SOLDADURA', 'Soldadura estructural',
  '(soldadura|soldar|fisura|grieta|chasis|estructura|quinta rueda|tornamesa|bastidor)',
  'Cordón continuo sin poros ni grietas; foto del cordón antes de pintar.',
  false, NULL, true, 4),
 ('HERMETICIDAD', 'Hermeticidad del estanque',
  '(fuga de combustible|fuga combustible|estanque|hermeticidad|v[aá]lvula de fondo|manhole|tapa de domo|sobrellenado|cisterna)',
  'Prueba de hermeticidad sin pérdida durante el tiempo de prueba. Anotar los minutos de prueba.',
  true, 'min', true, 5)
ON CONFLICT (codigo) DO NOTHING;

-- 3. Puntos de retención de cada OT ---------------------------------------------
CREATE TABLE IF NOT EXISTS calidad_puntos_retencion (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ot_id            UUID NOT NULL REFERENCES ordenes_trabajo(id) ON DELETE CASCADE,
    activo_id        UUID REFERENCES activos(id),
    plantilla_codigo TEXT NOT NULL REFERENCES calidad_pr_plantilla(codigo),
    origen           TEXT NOT NULL DEFAULT 'auto' CHECK (origen IN ('auto','manual')),
    nc_ids           UUID[] NOT NULL DEFAULT '{}',
    estado           TEXT NOT NULL DEFAULT 'pendiente'
                     CHECK (estado IN ('pendiente','solicitado','aceptado','rechazado','anulado')),
    solicitado_por   UUID,
    solicitado_at    TIMESTAMPTZ,
    valor            NUMERIC,
    foto_url         TEXT,
    nota             TEXT,
    firmado_por      UUID REFERENCES usuarios_perfil(id),
    firmado_rol      TEXT,
    firmado_suplente BOOLEAN NOT NULL DEFAULT false,
    firmado_at       TIMESTAMPTZ,
    rechazos         INT NOT NULL DEFAULT 0,
    nc_retrabajo_id  UUID REFERENCES no_conformidades(id),
    anulado_motivo   TEXT,
    created_by       UUID,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_pr_ot_plantilla_vigente
    ON calidad_puntos_retencion(ot_id, plantilla_codigo) WHERE estado <> 'anulado';
CREATE INDEX IF NOT EXISTS idx_pr_estado ON calidad_puntos_retencion(estado, created_at DESC);
ALTER TABLE calidad_puntos_retencion ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS calidad_pr_select ON calidad_puntos_retencion;
CREATE POLICY calidad_pr_select ON calidad_puntos_retencion FOR SELECT TO authenticated USING (true);

-- 4. Detección automática --------------------------------------------------------
-- Las NC de inspección nacen en la OT de inspección (ot_id) y se corrigen en la
-- OT correctiva (plan_ot_id): el punto va donde se hace el trabajo.
CREATE OR REPLACE FUNCTION public.fn_pr_detectar_ot(p_ot_id uuid)
 RETURNS int
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_ot  RECORD;
    v_pl  RECORD;
    v_ncs UUID[];
    v_n   INT := 0;
BEGIN
    SELECT id, activo_id, tipo::text AS tipo, estado::text AS estado, observaciones AS descripcion
      INTO v_ot FROM ordenes_trabajo WHERE id = p_ot_id;
    IF NOT FOUND
       OR v_ot.tipo NOT IN ('correctivo','preventivo','lubricacion','regularizacion')
       OR v_ot.estado IN ('ejecutada_ok','ejecutada_con_observaciones','no_ejecutada','cancelada','cerrada') THEN
        RETURN 0;
    END IF;

    FOR v_pl IN SELECT * FROM calidad_pr_plantilla WHERE activo ORDER BY orden LOOP
        SELECT COALESCE(array_agg(nc.id), '{}') INTO v_ncs
          FROM no_conformidades nc
         WHERE (nc.plan_ot_id = p_ot_id OR (nc.plan_ot_id IS NULL AND nc.ot_id = p_ot_id))
           AND NOT nc.resuelto AND nc.archivado_at IS NULL
           AND nc.descripcion ~* v_pl.patron;

        IF array_length(v_ncs, 1) IS NULL AND NOT COALESCE(v_ot.descripcion, '') ~* v_pl.patron THEN
            CONTINUE;
        END IF;

        UPDATE calidad_puntos_retencion
           SET nc_ids = (SELECT COALESCE(array_agg(DISTINCT x), '{}') FROM unnest(nc_ids || v_ncs) x),
               updated_at = NOW()
         WHERE ot_id = p_ot_id AND plantilla_codigo = v_pl.codigo AND estado <> 'anulado';
        IF NOT FOUND THEN
            INSERT INTO calidad_puntos_retencion (ot_id, activo_id, plantilla_codigo, origen, nc_ids)
            VALUES (p_ot_id, v_ot.activo_id, v_pl.codigo, 'auto', v_ncs);
            v_n := v_n + 1;
        END IF;
    END LOOP;
    RETURN v_n;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_pr_detectar_desde_nc()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
    IF COALESCE(NEW.plan_ot_id, NEW.ot_id) IS NOT NULL AND NOT NEW.resuelto THEN
        PERFORM fn_pr_detectar_ot(COALESCE(NEW.plan_ot_id, NEW.ot_id));
    END IF;
    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RETURN NEW;  -- la detección nunca bloquea una NC
END;
$function$;

DROP TRIGGER IF EXISTS trg_pr_detectar_desde_nc ON no_conformidades;
CREATE TRIGGER trg_pr_detectar_desde_nc
    AFTER INSERT OR UPDATE OF plan_ot_id, ot_id, descripcion ON no_conformidades
    FOR EACH ROW EXECUTE FUNCTION fn_pr_detectar_desde_nc();

CREATE OR REPLACE FUNCTION public.fn_pr_detectar_desde_ot()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
    PERFORM fn_pr_detectar_ot(NEW.id);
    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_pr_detectar_desde_ot ON ordenes_trabajo;
CREATE TRIGGER trg_pr_detectar_desde_ot
    AFTER INSERT OR UPDATE OF observaciones ON ordenes_trabajo
    FOR EACH ROW EXECUTE FUNCTION fn_pr_detectar_desde_ot();

-- 5. Gate: la OT no se finaliza con puntos abiertos -------------------------------
CREATE OR REPLACE FUNCTION public.fn_validar_ot_puntos_retencion()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_lista TEXT;
BEGIN
    IF NEW.estado IN ('ejecutada_ok', 'ejecutada_con_observaciones')
       AND OLD.estado IS DISTINCT FROM NEW.estado THEN
        SELECT string_agg(p.nombre || ' (' || CASE pr.estado WHEN 'pendiente' THEN 'sin pedir inspección'
                                                             WHEN 'solicitado' THEN 'esperando a Calidad'
                                                             ELSE 'rechazado: corregir y volver a pedir' END || ')', ', ')
          INTO v_lista
          FROM calidad_puntos_retencion pr
          JOIN calidad_pr_plantilla p ON p.codigo = pr.plantilla_codigo
         WHERE pr.ot_id = NEW.id AND pr.estado IN ('pendiente', 'solicitado', 'rechazado');
        IF v_lista IS NOT NULL THEN
            RAISE EXCEPTION USING
              MESSAGE = format('PUNTO DE RETENCIÓN: la OT %s no se puede finalizar sin la firma de Calidad en: %s.',
                               NEW.folio, v_lista),
              HINT = 'Pulse «Pedir inspección» en cada punto; Calidad acepta con el valor medido y la foto.';
        END IF;
    END IF;
    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_ot_puntos_retencion ON ordenes_trabajo;
CREATE TRIGGER trg_ot_puntos_retencion
    BEFORE UPDATE OF estado ON ordenes_trabajo
    FOR EACH ROW EXECUTE FUNCTION fn_validar_ot_puntos_retencion();

-- 6. ¿Trabajó esta persona en la OT? ---------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_pr_trabajo_en_ot(p_ot_id uuid, p_user uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
    SELECT EXISTS (
        SELECT 1 FROM taller_ot_ejecuciones e
         WHERE e.ot_id = p_ot_id
           AND (e.ejecutor_id = p_user
                OR e.tecnico_id IN (SELECT t.id FROM taller_tecnicos t WHERE t.usuario_perfil_id = p_user))
    );
$function$;

-- 7. El mecánico pide la inspección ------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_pr_solicitar(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_pr  RECORD;
    v_u   RECORD;
BEGIN
    IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado.'; END IF;
    SELECT pr.*, p.nombre, o.folio, COALESCE(a.patente, a.codigo) AS patente
      INTO v_pr
      FROM calidad_puntos_retencion pr
      JOIN calidad_pr_plantilla p ON p.codigo = pr.plantilla_codigo
      JOIN ordenes_trabajo o ON o.id = pr.ot_id
      LEFT JOIN activos a ON a.id = pr.activo_id
     WHERE pr.id = p_id FOR UPDATE OF pr;
    IF NOT FOUND THEN RAISE EXCEPTION 'Punto de retención no encontrado.'; END IF;
    IF v_pr.estado NOT IN ('pendiente', 'rechazado') THEN
        RAISE EXCEPTION 'Este punto ya está %.', v_pr.estado;
    END IF;

    UPDATE calidad_puntos_retencion
       SET estado = 'solicitado', solicitado_por = auth.uid(), solicitado_at = NOW(), updated_at = NOW()
     WHERE id = p_id;

    BEGIN
        FOR v_u IN SELECT id FROM usuarios_perfil
                    WHERE activo AND rol IN ('auditor_calidad', 'jefe_mantenimiento') LOOP
            INSERT INTO alertas (tipo, titulo, mensaje, severidad, entidad_tipo, entidad_id,
                                 destinatario_id, leida, created_at, requiere_accion)
            VALUES ('calidad_retencion',
                    v_pr.patente || ': inspección pedida — ' || v_pr.nombre,
                    'OT ' || v_pr.folio || ' espera la firma de Calidad para seguir.',
                    'warning', 'ot', v_pr.ot_id, v_u.id, false, NOW(), true);
        END LOOP;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
END;
$function$;
GRANT EXECUTE ON FUNCTION public.rpc_pr_solicitar(uuid) TO authenticated;

-- 8. Calidad (o el jefe de taller como suplente) acepta o rechaza ----------------
CREATE OR REPLACE FUNCTION public.rpc_pr_resolver(
    p_id uuid, p_aceptado boolean, p_valor numeric DEFAULT NULL,
    p_foto_url text DEFAULT NULL, p_nota text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_user UUID := auth.uid();
    v_rol  TEXT := fn_user_rol();
    v_sup  BOOLEAN;
    v_pr   RECORD;
    v_nc   UUID;
BEGIN
    IF v_user IS NULL THEN RAISE EXCEPTION 'No autenticado.'; END IF;
    IF v_rol IN ('auditor_calidad', 'administrador') THEN
        v_sup := false;
    ELSIF v_rol IN ('jefe_mantenimiento', 'supervisor') THEN
        v_sup := true;
    ELSE
        RAISE EXCEPTION 'Solo Calidad (o el jefe de taller como suplente) firma un punto de retención.'
            USING ERRCODE = '42501';
    END IF;

    SELECT pr.*, p.nombre, p.requiere_valor, p.unidad, p.valor_min, p.valor_max, p.requiere_foto
      INTO v_pr
      FROM calidad_puntos_retencion pr
      JOIN calidad_pr_plantilla p ON p.codigo = pr.plantilla_codigo
     WHERE pr.id = p_id FOR UPDATE OF pr;
    IF NOT FOUND THEN RAISE EXCEPTION 'Punto de retención no encontrado.'; END IF;
    IF v_pr.estado IN ('aceptado', 'anulado') THEN
        RAISE EXCEPTION 'Este punto ya está %.', v_pr.estado;
    END IF;

    IF fn_pr_trabajo_en_ot(v_pr.ot_id, v_user) THEN
        RAISE EXCEPTION 'SEGREGACIÓN DE FUNCIONES: usted trabajó en esta OT; otra persona debe firmar el punto.';
    END IF;

    IF p_aceptado THEN
        IF v_pr.requiere_valor AND p_valor IS NULL THEN
            RAISE EXCEPTION 'Anote el valor medido (%).', COALESCE(v_pr.unidad, 'valor');
        END IF;
        IF p_valor IS NOT NULL AND v_pr.valor_min IS NOT NULL AND p_valor < v_pr.valor_min THEN
            RAISE EXCEPTION 'El valor % % está bajo el mínimo (% %): no se puede aceptar.', p_valor, v_pr.unidad, v_pr.valor_min, v_pr.unidad;
        END IF;
        IF p_valor IS NOT NULL AND v_pr.valor_max IS NOT NULL AND p_valor > v_pr.valor_max THEN
            RAISE EXCEPTION 'El valor % % supera el máximo (% %): no se puede aceptar.', p_valor, v_pr.unidad, v_pr.valor_max, v_pr.unidad;
        END IF;
        IF v_pr.requiere_foto AND COALESCE(btrim(p_foto_url), '') = '' THEN
            RAISE EXCEPTION 'Falta la foto del trabajo: es la evidencia del punto de retención.';
        END IF;
        UPDATE calidad_puntos_retencion
           SET estado = 'aceptado', valor = p_valor, foto_url = p_foto_url,
               nota = NULLIF(btrim(COALESCE(p_nota, '')), ''),
               firmado_por = v_user, firmado_rol = v_rol, firmado_suplente = v_sup,
               firmado_at = NOW(), updated_at = NOW()
         WHERE id = p_id;
    ELSE
        IF length(btrim(COALESCE(p_nota, ''))) < 5 THEN
            RAISE EXCEPTION 'Explique qué falta corregir.';
        END IF;
        -- El rechazo es retrabajo: queda como NC Mayor en la misma OT.
        INSERT INTO no_conformidades (activo_id, ot_id, plan_ot_id, tipo, descripcion, fecha_evento,
                                      severidad, origen, created_by, registrada_por, foto_url)
        SELECT v_pr.activo_id, v_pr.ot_id, v_pr.ot_id, 'otra',
               'RETRABAJO · punto de retención rechazado (' || v_pr.nombre || '): ' || btrim(p_nota),
               CURRENT_DATE, 'alta', 'auditoria_calidad', v_user, v_user, NULLIF(btrim(COALESCE(p_foto_url, '')), '')
        RETURNING id INTO v_nc;

        UPDATE calidad_puntos_retencion
           SET estado = 'rechazado', valor = p_valor, foto_url = COALESCE(NULLIF(btrim(COALESCE(p_foto_url, '')), ''), foto_url),
               nota = btrim(p_nota), firmado_por = v_user, firmado_rol = v_rol,
               firmado_suplente = v_sup, firmado_at = NOW(),
               rechazos = rechazos + 1, nc_retrabajo_id = v_nc, updated_at = NOW()
         WHERE id = p_id;
    END IF;

    RETURN jsonb_build_object('id', p_id, 'aceptado', p_aceptado, 'suplente', v_sup, 'nc_retrabajo_id', v_nc);
END;
$function$;
GRANT EXECUTE ON FUNCTION public.rpc_pr_resolver(uuid, boolean, numeric, text, text) TO authenticated;

-- 9. Agregar a mano / anular -------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_pr_agregar(p_ot_id uuid, p_codigo text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id UUID;
BEGIN
    IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado.'; END IF;
    IF fn_user_rol() NOT IN ('auditor_calidad','administrador','jefe_mantenimiento','supervisor','planificador') THEN
        RAISE EXCEPTION 'Sin permiso para agregar puntos de retención.' USING ERRCODE = '42501';
    END IF;
    INSERT INTO calidad_puntos_retencion (ot_id, activo_id, plantilla_codigo, origen, created_by)
    SELECT o.id, o.activo_id, p_codigo, 'manual', auth.uid() FROM ordenes_trabajo o WHERE o.id = p_ot_id
    ON CONFLICT DO NOTHING
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'La OT ya tiene ese punto de retención (o no existe).'; END IF;
    RETURN v_id;
END;
$function$;
GRANT EXECUTE ON FUNCTION public.rpc_pr_agregar(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_pr_anular(p_id uuid, p_motivo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
    IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado.'; END IF;
    IF fn_user_rol() NOT IN ('auditor_calidad','administrador') THEN
        RAISE EXCEPTION 'Solo Calidad anula un punto de retención.' USING ERRCODE = '42501';
    END IF;
    IF length(btrim(COALESCE(p_motivo, ''))) < 5 THEN
        RAISE EXCEPTION 'Explique por qué no aplica.';
    END IF;
    UPDATE calidad_puntos_retencion
       SET estado = 'anulado', anulado_motivo = btrim(p_motivo), updated_at = NOW()
     WHERE id = p_id AND estado <> 'aceptado';
END;
$function$;
GRANT EXECUTE ON FUNCTION public.rpc_pr_anular(uuid, text) TO authenticated;

-- 10. Vista ----------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_calidad_puntos_retencion AS
SELECT pr.id, pr.ot_id, o.folio AS ot_folio, o.estado::text AS ot_estado,
       pr.activo_id, COALESCE(a.patente, a.codigo) AS patente,
       pr.plantilla_codigo, p.nombre, p.criterio, p.requiere_valor, p.unidad, p.requiere_foto,
       pr.origen, pr.estado, pr.nc_ids, cardinality(pr.nc_ids) AS n_nc,
       pr.solicitado_at, ps.nombre_completo AS solicitado_por,
       pr.valor, pr.foto_url, pr.nota, pr.firmado_at, pf.nombre_completo AS firmado_por,
       pr.firmado_suplente, pr.rechazos, pr.created_at
  FROM calidad_puntos_retencion pr
  JOIN calidad_pr_plantilla p ON p.codigo = pr.plantilla_codigo
  JOIN ordenes_trabajo o ON o.id = pr.ot_id
  LEFT JOIN activos a ON a.id = pr.activo_id
  LEFT JOIN usuarios_perfil ps ON ps.id = pr.solicitado_por
  LEFT JOIN usuarios_perfil pf ON pf.id = pr.firmado_por
 WHERE pr.estado <> 'anulado';
GRANT SELECT ON public.v_calidad_puntos_retencion TO authenticated;

-- 11. Arranque: OT abiertas que ya tienen trabajo crítico --------------------------
SELECT fn_pr_detectar_ot(o.id)
  FROM ordenes_trabajo o
 WHERE o.estado::text IN ('creada','asignada','en_ejecucion','pausada')
   AND o.tipo::text IN ('correctivo','preventivo','lubricacion','regularizacion');
