-- 746 — Detección precisa de puntos de retención y de severidad Crítica
-- (corrige MIG744-745, revisión del 05-12-2026).
--
-- Qué estaba mal (visto en producción):
--   * Los puntos se detectaban con palabras sueltas sobre el NOMBRE del ítem:
--     «Rueda de repuesto» → torque, «Luces de freno» → frenos, «Estado mangueras
--     (sin fisuras…)» → soldadura, «ALJIBE estanque» → hermeticidad.
--   * Se colgaban también de la OT de inspección (NC sin planificar) y del texto
--     de observaciones de la OT, donde nadie está reparando ese sistema.
--   * Nunca se retiraban: NC cerrada, archivada, movida o borrada y el punto
--     seguía bloqueando; uno anulado volvía a nacer.
--   * La misma regla de palabras sueltas subía a Crítica NC que no lo son, y
--     forzaba Crítica sobre las «Observación:» diferibles (rompe MIG673).
--
-- Ahora:
--   * Solo cuentan NC planificadas en ESA OT (plan_ot_id) — el trabajo que se hace.
--   * Patrón más estricto + patrón de exclusión por plantilla.
--   * Cada cambio de NC recalcula: el punto automático sin NC que lo justifique se
--     anula solo (si no estaba firmado); uno anulado no se recrea.
--   * Al aceptar un punto, su NC de retrabajo se cierra.
--   * Las vistas de Calidad excluyen el equipo de prueba (es_prueba).

BEGIN;

-- 1. Patrones más estrictos + exclusiones -----------------------------------------
ALTER TABLE calidad_pr_plantilla ADD COLUMN IF NOT EXISTS excluir TEXT;

UPDATE calidad_pr_plantilla SET
  patron  = '(torque de rueda|apriete de rueda|esp[aá]rrago|tuercas? de rueda|indicador(es)? de tuerca|traba ?tuercas|cambio de (neum[aá]tico|rueda|llanta)|neum[aá]tico pos|\mmaza\M|rodamiento de rueda)',
  excluir = '(repuesto|anti ?empotramiento)'
WHERE codigo = 'TORQUE_RUEDAS';

UPDATE calidad_pr_plantilla SET
  patron  = '(freno|frenos|frenado|balata|pastilla|tambor|pulm[oó]n|\mEBS\M|\mABS\M)',
  excluir = '(luz|luces|foco|freno de motor|freno motor|retardador|freno de parqueo el[eé]ctrico)'
WHERE codigo = 'FRENOS';

UPDATE calidad_pr_plantilla SET
  patron  = '(direcci[oó]n|r[oó]tula|terminal de direcci|barra de direcci)',
  excluir = '(nivel|luz|luces|intermitente|direccional)'
WHERE codigo = 'DIRECCION';

UPDATE calidad_pr_plantilla SET
  patron  = '(soldadura|soldar|grieta|fisura (en|de|del) (chasis|bastidor|larguero|travesa)|chasis (fisurado|quebrado|roto|trizado)|quinta rueda|tornamesa|bastidor|larguero|travesa[ñn]o)',
  excluir = '(limpieza|lavado|manguera|parabrisas|vidrio|mica|sin fisuras)'
WHERE codigo = 'SOLDADURA';

UPDATE calidad_pr_plantilla SET
  patron  = '(hermeticidad|fuga de combustible|fuga combustible|v[aá]lvula de fondo|manhole|tapa de domo|sobrellenado|estanque de combustible|cisterna)',
  excluir = '(certificado|aceite|hidr[aá]ulic|agua|aljibe|refrigerante|adblue|urea)'
WHERE codigo = 'HERMETICIDAD';

CREATE OR REPLACE FUNCTION public.fn_pr_coincide(p_texto text, p_patron text, p_excluir text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
    SELECT COALESCE(p_texto, '') ~* p_patron
       AND (p_excluir IS NULL OR NOT COALESCE(p_texto, '') ~* p_excluir);
$function$;

-- 2. Detección = recálculo completo de los puntos automáticos de la OT -----------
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
    v_pr  RECORD;
    v_n   INT := 0;
BEGIN
    SELECT o.id, o.activo_id, o.tipo::text AS tipo, o.estado::text AS estado,
           COALESCE(a.es_prueba, false) AS es_prueba
      INTO v_ot
      FROM ordenes_trabajo o LEFT JOIN activos a ON a.id = o.activo_id
     WHERE o.id = p_ot_id;
    IF NOT FOUND
       OR v_ot.tipo NOT IN ('correctivo','preventivo','lubricacion','regularizacion')
       OR v_ot.estado IN ('ejecutada_ok','ejecutada_con_observaciones','no_ejecutada','cancelada','cerrada') THEN
        RETURN 0;
    END IF;

    FOR v_pl IN SELECT * FROM calidad_pr_plantilla WHERE activo ORDER BY orden LOOP
        -- Solo NC planificadas en ESTA OT: el trabajo que de verdad se hace aquí.
        SELECT COALESCE(array_agg(nc.id), '{}') INTO v_ncs
          FROM no_conformidades nc
         WHERE nc.plan_ot_id = p_ot_id
           AND NOT nc.resuelto AND nc.archivado_at IS NULL
           AND COALESCE(nc.estado_planificacion, '') <> 'descartada'
           AND NOT COALESCE(nc.diferible, false)
           AND fn_pr_coincide(nc.descripcion, v_pl.patron, v_pl.excluir);

        SELECT * INTO v_pr FROM calidad_puntos_retencion
         WHERE ot_id = p_ot_id AND plantilla_codigo = v_pl.codigo AND estado <> 'anulado';

        IF FOUND THEN
            IF v_pr.origen = 'auto' AND cardinality(v_ncs) = 0 AND v_pr.estado <> 'aceptado' THEN
                UPDATE calidad_puntos_retencion
                   SET estado = 'anulado', nc_ids = '{}', updated_at = NOW(),
                       anulado_motivo = 'Automático: ya no hay NC de este sistema planificada en la OT'
                 WHERE id = v_pr.id;
            ELSIF v_pr.estado <> 'aceptado' THEN
                UPDATE calidad_puntos_retencion SET nc_ids = v_ncs, updated_at = NOW() WHERE id = v_pr.id;
            END IF;
        ELSIF cardinality(v_ncs) > 0
              AND NOT EXISTS (SELECT 1 FROM calidad_puntos_retencion
                               WHERE ot_id = p_ot_id AND plantilla_codigo = v_pl.codigo
                                 AND estado = 'anulado' AND origen = 'auto'
                                 AND anulado_motivo NOT LIKE 'Automático:%'
                                 AND anulado_motivo NOT LIKE 'MIG746%') THEN
            -- (Uno anulado a mano por Calidad no vuelve a nacer.)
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
    IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.plan_ot_id IS NOT NULL THEN
        PERFORM fn_pr_detectar_ot(OLD.plan_ot_id);
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.plan_ot_id IS NOT NULL
       AND (TG_OP = 'INSERT' OR NEW.plan_ot_id IS DISTINCT FROM OLD.plan_ot_id OR OLD.plan_ot_id IS NULL) THEN
        PERFORM fn_pr_detectar_ot(NEW.plan_ot_id);
    END IF;
    RETURN COALESCE(NEW, OLD);
EXCEPTION WHEN OTHERS THEN
    RETURN COALESCE(NEW, OLD);  -- la detección nunca bloquea una NC
END;
$function$;

DROP TRIGGER IF EXISTS trg_pr_detectar_desde_nc ON no_conformidades;
CREATE TRIGGER trg_pr_detectar_desde_nc
    AFTER INSERT OR DELETE OR UPDATE OF plan_ot_id, descripcion, resuelto, archivado_at, estado_planificacion, diferible
    ON no_conformidades
    FOR EACH ROW EXECUTE FUNCTION fn_pr_detectar_desde_nc();

-- Las observaciones de la OT ya no crean puntos (texto libre, falsos positivos).
DROP TRIGGER IF EXISTS trg_pr_detectar_desde_ot ON ordenes_trabajo;

-- 3. Al aceptar, la NC de retrabajo se cierra --------------------------------------
CREATE OR REPLACE FUNCTION public.fn_pr_cerrar_retrabajo()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
    IF NEW.estado = 'aceptado' AND OLD.estado <> 'aceptado' THEN
        UPDATE no_conformidades
           SET resuelto = true, resuelto_en = NOW(), resuelto_por = NEW.firmado_por,
               accion_correctiva = COALESCE(accion_correctiva, 'Corregido: punto de retención aceptado por Calidad')
         WHERE NOT resuelto
           AND id IN (SELECT r.nc_retrabajo_id FROM calidad_puntos_retencion r WHERE r.id = NEW.id
                      UNION
                      SELECT n.id FROM no_conformidades n
                       WHERE n.plan_ot_id = NEW.ot_id AND n.origen = 'auditoria_calidad'
                         AND n.descripcion LIKE 'RETRABAJO · punto de retención rechazado (' ||
                             (SELECT nombre FROM calidad_pr_plantilla WHERE codigo = NEW.plantilla_codigo) || ')%');
    END IF;
    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_pr_cerrar_retrabajo ON calidad_puntos_retencion;
CREATE TRIGGER trg_pr_cerrar_retrabajo
    AFTER UPDATE OF estado ON calidad_puntos_retencion
    FOR EACH ROW EXECUTE FUNCTION fn_pr_cerrar_retrabajo();

-- 4. Severidad: misma precisión, nunca sobre «Observación:» diferibles ----------
CREATE OR REPLACE FUNCTION public.fn_nc_es_sistema_critico(p_texto text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
    SELECT COALESCE(p_texto, '') ~* (
        '(freno|frenos|frenado|balata|pastilla de freno|direcci[oó]n|r[oó]tula|'
     || 'fuga de combustible|fuga combustible|derrame|sobrellenado|antiest[aá]tic|'
     || 'chasis (fisurado|quebrado|roto|trizado)|fisura (en|de|del) (chasis|bastidor)|quinta rueda|tornamesa|'
     || 'parada de emergencia|paro de emergencia|extintor|cintur[oó]n|'
     || 'neum[aá]tico (cortado|da[ñn]ado|reventado)|corte en neum[aá]tico)'
    )
    AND NOT COALESCE(p_texto, '') ~* (
        '(luz|luces|foco|nivel|limpieza|lavado|sin fisuras|freno de motor|freno motor|retardador|'
     || 'direccional|intermitente|^observaci[oó]n:)'
    );
$function$;

CREATE OR REPLACE FUNCTION public.fn_nc_proponer_severidad()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.severidad_propuesta := COALESCE(NEW.severidad_propuesta, NEW.severidad);
        IF NEW.severidad IS NULL OR NEW.severidad = 'baja' THEN
            NEW.severidad := 'media';
        END IF;
        -- Una «Observación» (MIG673) es diferible por definición: no se sube.
        IF NEW.severidad <> 'critica' AND NOT COALESCE(NEW.diferible, false)
           AND fn_nc_es_sistema_critico(NEW.descripcion) THEN
            NEW.severidad := 'critica';
        END IF;
        NEW.severidad_confirmada := COALESCE(NEW.severidad_confirmada, false);
    ELSIF NEW.severidad = 'baja' THEN
        NEW.severidad := 'media';
    END IF;
    IF NEW.severidad = 'critica' THEN
        NEW.diferible := false;
    END IF;
    RETURN NEW;
END;
$function$;

-- Lo que MIG744 subió a Crítica sin confirmar y la regla nueva ya no ve: vuelve
-- a su severidad original (Mayor/Menor). Las «Observación:» vuelven a diferibles.
UPDATE no_conformidades
   SET severidad = CASE WHEN severidad_propuesta IN ('alta','critica') THEN 'alta' ELSE 'media' END
 WHERE NOT resuelto AND archivado_at IS NULL
   AND severidad = 'critica' AND NOT COALESCE(severidad_confirmada, false)
   AND COALESCE(severidad_propuesta, 'media') <> 'critica'
   AND NOT fn_nc_es_sistema_critico(descripcion);

UPDATE no_conformidades
   SET diferible = true
 WHERE NOT resuelto AND archivado_at IS NULL
   AND descripcion LIKE 'Observación: %' AND NOT diferible AND severidad <> 'critica'
   AND NOT COALESCE(severidad_confirmada, false);

-- 5. Recalcular los puntos vigentes con la regla nueva -----------------------------
UPDATE calidad_puntos_retencion
   SET estado = 'anulado', updated_at = NOW(),
       anulado_motivo = 'MIG746: detección corregida (se recalcula con la regla nueva)'
 WHERE origen = 'auto' AND estado IN ('pendiente', 'solicitado', 'rechazado');

SELECT fn_pr_detectar_ot(o.id)
  FROM ordenes_trabajo o
 WHERE o.estado::text NOT IN ('ejecutada_ok','ejecutada_con_observaciones','no_ejecutada','cancelada','cerrada')
   AND EXISTS (SELECT 1 FROM no_conformidades n WHERE n.plan_ot_id = o.id AND NOT n.resuelto);

-- 6. Vistas: sin el equipo de prueba; puntos de OT canceladas fuera -------------
CREATE OR REPLACE VIEW public.v_calidad_nc_abiertas AS
 SELECT nc.id, nc.activo_id, COALESCE(a.patente, a.codigo) AS patente, a.nombre AS equipo,
    nc.descripcion, nc.severidad, nc.severidad_propuesta, nc.severidad_confirmada, nc.origen,
    nc.estado_planificacion, nc.foto_url, nc.diferible, nc.created_at,
    CURRENT_DATE - nc.created_at::date AS dias_abierta,
    nc.ot_id, o.folio AS ot_folio, nc.plan_ot_id, po.folio AS plan_ot_folio,
    (EXISTS (SELECT 1 FROM items_diferidos d
              WHERE d.no_conformidad_id = nc.id AND d.estado::text = 'pendiente')) AS diferida
   FROM no_conformidades nc
     JOIN activos a ON a.id = nc.activo_id
     LEFT JOIN ordenes_trabajo o ON o.id = nc.ot_id
     LEFT JOIN ordenes_trabajo po ON po.id = nc.plan_ot_id
  WHERE NOT nc.resuelto AND nc.archivado_at IS NULL
    AND COALESCE(nc.estado_planificacion, '')::text <> 'descartada'
    AND NOT COALESCE(a.es_prueba, false);

CREATE OR REPLACE VIEW public.v_calidad_salidas AS
 SELECT s.id, s.activo_id, COALESCE(a.patente, a.codigo) AS patente, a.nombre AS equipo,
    s.momento, s.referencia_id, s.con_liberacion, s.folio, s.auditoria_id, s.excepcion_id,
    e.motivo AS excepcion_motivo, pe.nombre_completo AS excepcion_autorizo, s.origen,
    pu.nombre_completo AS usuario, s.created_at, s.revisada_at,
    pr.nombre_completo AS revisada_por, s.revisada_nota
   FROM calidad_salidas s
     JOIN activos a ON a.id = s.activo_id
     LEFT JOIN calidad_salida_excepciones e ON e.id = s.excepcion_id
     LEFT JOIN usuarios_perfil pe ON pe.id = e.autorizado_por
     LEFT JOIN usuarios_perfil pu ON pu.id = s.usuario_id
     LEFT JOIN usuarios_perfil pr ON pr.id = s.revisada_por
  WHERE NOT COALESCE(a.es_prueba, false);

CREATE OR REPLACE VIEW public.v_calidad_puntos_retencion AS
 SELECT pr.id, pr.ot_id, o.folio AS ot_folio, o.estado::text AS ot_estado, pr.activo_id,
    COALESCE(a.patente, a.codigo) AS patente, pr.plantilla_codigo, p.nombre, p.criterio,
    p.requiere_valor, p.unidad, p.requiere_foto, pr.origen, pr.estado, pr.nc_ids,
    cardinality(pr.nc_ids) AS n_nc, pr.solicitado_at, ps.nombre_completo AS solicitado_por,
    pr.valor, pr.foto_url, pr.nota, pr.firmado_at, pf.nombre_completo AS firmado_por,
    pr.firmado_suplente, pr.rechazos, pr.created_at,
    (SELECT string_agg(left(n.descripcion, 120), ' · ') FROM no_conformidades n WHERE n.id = ANY(pr.nc_ids)) AS motivo_nc
   FROM calidad_puntos_retencion pr
     JOIN calidad_pr_plantilla p ON p.codigo = pr.plantilla_codigo
     JOIN ordenes_trabajo o ON o.id = pr.ot_id
     LEFT JOIN activos a ON a.id = pr.activo_id
     LEFT JOIN usuarios_perfil ps ON ps.id = pr.solicitado_por
     LEFT JOIN usuarios_perfil pf ON pf.id = pr.firmado_por
  WHERE pr.estado <> 'anulado'
    AND o.estado::text NOT IN ('cancelada', 'no_ejecutada');

-- Resultado: los puntos que quedan, con la NC que los justifica.
SELECT plantilla_codigo, ot_folio, patente, estado, motivo_nc
  FROM v_calidad_puntos_retencion
 WHERE estado <> 'aceptado'
 ORDER BY ot_folio, plantilla_codigo;

COMMIT;
