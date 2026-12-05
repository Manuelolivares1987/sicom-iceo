-- ============================================================================
-- MIG759 · Búsqueda global (Ctrl+K)
-- ============================================================================
-- Un solo buscador arriba de todas las pantallas: se escribe «rpsy68» y sale el
-- equipo RPSY-68, sus OT y sus problemas; se escribe un código y sale el
-- repuesto; un folio y sale el vale o la OC. Lo usan el jefe de taller, los
-- mecánicos, bodega y gerencia, así que tiene que perdonar: sin guiones, sin
-- espacios, sin tildes y sin mayúsculas.
--
-- PERMISOS
-- SECURITY INVOKER: cada tabla responde con SU RLS para quien pregunta. Como
-- varias tablas dejan leer a cualquier autenticado (activos, OT, OC, vales,
-- productos, perfiles) y no_conformidades no tiene RLS, encima se filtra cada
-- tipo con fn_tiene_permiso_modulo y los MISMOS defaults del menú
-- (use-permissions.ts): lo que no está en tu menú, no sale en tu búsqueda.
--   equipos     activos o flota (view)
--   OT          ordenes_trabajo
--   NC          mantenimiento
--   repuestos   inventario o bodega
--   vales       bodega
--   OC          abastecimiento
--   personal    fn_prevencion_personal_puede_ver (RUT solo ahí) + RLS
--   mecánicos   mantenimiento
--   cuentas     admin (sin RUT)
-- Además: quien está acotado a su faena (solo_su_faena) o al ámbito Calama
-- ve solo esos equipos/OT/NC, y los perfiles restringidos a Calama
-- (operador/supervisor Calama puros) no reciben nada, como en el menú.
--
-- RENDIMIENTO
-- pg_trgm NO está instalado y la base es NANO: no se agregan índices. Las
-- tablas son chicas (≈80 equipos, ≈2.000 productos, ≈300 NC): un ILIKE
-- secuencial con límite por tipo queda muy por debajo de 150 ms (medido con
-- EXPLAIN ANALYZE en rollback antes de aplicar).
-- ============================================================================
BEGIN;

-- Clave compacta: sin tildes, sin nada que no sea letra o número, mayúsculas.
-- «rpsy 68», «RPSY-68» y «rpsy68» dan «RPSY68». Sin SET search_path a
-- propósito: así Postgres la «inlinea» dentro de la consulta (con SET no
-- puede, y cada fila pagaría una llamada a función). El diccionario va
-- calificado, así no depende del search_path de quien llama.
CREATE OR REPLACE FUNCTION public.fn_busqueda_compacta(p text)
RETURNS text
LANGUAGE sql STABLE PARALLEL SAFE
AS $$
    SELECT upper(regexp_replace(public.unaccent('public.unaccent'::regdictionary, coalesce(p, '')), '[^[:alnum:]]', '', 'g'));
$$;

-- Texto para buscar por palabras: sin tildes y en minúsculas.
CREATE OR REPLACE FUNCTION public.fn_busqueda_texto(p text)
RETURNS text
LANGUAGE sql STABLE PARALLEL SAFE
AS $$
    SELECT lower(public.unaccent('public.unaccent'::regdictionary, coalesce(p, '')));
$$;

CREATE OR REPLACE FUNCTION public.buscar_global(p_q text, p_limite int DEFAULT 8)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_uid        uuid := auth.uid();
    v_rol        text;
    v_faena      uuid;
    v_solo_faena boolean;
    v_ambito     text;
    v_admin_glob boolean;
    v_lim        int := least(greatest(coalesce(p_limite, 8), 1), 20);
    v_q          text := btrim(coalesce(p_q, ''));
    v_comp       text;
    v_pal        text[];
    v_faena_fil  uuid;     -- equipos/OT/NC solo de esta faena (NULL = todas)
    v_op_fil     text;     -- equipos solo de esta operación (NULL = todas)
    v_out        jsonb := '[]'::jsonb;
    v_parte      jsonb;
BEGIN
    IF v_uid IS NULL OR length(v_q) < 2 THEN
        RETURN '[]'::jsonb;
    END IF;

    SELECT up.rol::text, up.faena_id, coalesce(up.solo_su_faena, false), coalesce(up.ambito, 'todos')
      INTO v_rol, v_faena, v_solo_faena, v_ambito
      FROM public.usuarios_perfil up
     WHERE up.id = v_uid AND up.activo;
    IF v_rol IS NULL THEN
        RETURN '[]'::jsonb;
    END IF;
    v_admin_glob := v_rol IN ('administrador', 'gerencia', 'subgerente_operaciones');

    -- Perfiles encerrados en Operación Calama: el menú no les muestra módulos
    -- generales, la búsqueda tampoco (mismo criterio que esRestringidoCalama).
    IF NOT v_admin_glob AND EXISTS (
        SELECT 1 FROM public.calama_roles_proyecto c
         WHERE c.usuario_id = v_uid AND c.activo
           AND (c.rol_calama = 'operador_calama'
                OR (c.rol_calama = 'supervisor_calama'
                    AND NOT EXISTS (SELECT 1 FROM public.usuario_permisos_extra x WHERE x.usuario_id = v_uid))))
    THEN
        RETURN '[]'::jsonb;
    END IF;

    IF NOT v_admin_glob THEN
        IF v_solo_faena THEN v_faena_fil := v_faena; END IF;
        IF v_ambito = 'calama' THEN v_op_fil := 'Calama'; END IF;
    END IF;

    v_comp := public.fn_busqueda_compacta(v_q);
    -- Palabras con los comodines de LIKE escapados («50%» no es «cualquier cosa»).
    SELECT array_agg(replace(replace(replace(w, '\', '\\'), '%', '\%'), '_', '\_'))
      INTO v_pal
      FROM regexp_split_to_table(public.fn_busqueda_texto(v_q), '\s+') w
     WHERE w <> '';
    IF v_pal IS NULL THEN
        RETURN '[]'::jsonb;
    END IF;

    -- ── Equipos ────────────────────────────────────────────────────────────
    IF public.fn_tiene_permiso_modulo('activos', 'view', ARRAY['administrador','gerencia','subgerente_operaciones','jefe_operaciones','jefe_mantenimiento','prevencionista','colaborador','supervisor','planificador','tecnico_mantenimiento','bodeguero','operador_abastecimiento','auditor','auditor_calidad'])
       OR public.fn_tiene_permiso_modulo('flota', 'view', ARRAY['administrador','gerencia','subgerente_operaciones','jefe_operaciones','jefe_mantenimiento','colaborador','supervisor','planificador','auditor','auditor_calidad'])
    THEN
        SELECT coalesce(jsonb_agg(x.j ORDER BY x.score, x.titulo), '[]'::jsonb) INTO v_parte FROM (
            SELECT jsonb_build_object(
                       'tipo', 'equipo', 'id', a.id,
                       'titulo', coalesce(a.patente, a.codigo),
                       'subtitulo', concat_ws(' · ', a.nombre, nullif(a.codigo, coalesce(a.patente, a.codigo)), a.estado::text),
                       'codigo', a.codigo,
                       'href', '/dashboard/activos/' || a.id) AS j,
                   coalesce(a.patente, a.codigo) AS titulo,
                   CASE WHEN v_comp <> '' AND v_comp IN (public.fn_busqueda_compacta(a.patente), public.fn_busqueda_compacta(a.codigo), public.fn_busqueda_compacta(a.qr_code)) THEN 0
                        WHEN v_comp <> '' AND (public.fn_busqueda_compacta(a.patente) LIKE v_comp || '%'
                                            OR public.fn_busqueda_compacta(a.codigo) LIKE v_comp || '%') THEN 1
                        ELSE 2 END AS score
              FROM public.activos a
              LEFT JOIN public.modelos m ON m.id = a.modelo_id
             WHERE (v_faena_fil IS NULL OR a.faena_id = v_faena_fil)
               AND (v_op_fil IS NULL OR a.operacion = v_op_fil)
               AND ( (v_comp <> '' AND (public.fn_busqueda_compacta(a.patente) LIKE '%' || v_comp || '%'
                                     OR public.fn_busqueda_compacta(a.codigo) LIKE '%' || v_comp || '%'
                                     -- El QR pegado a cada equipo (SICOM-ACT-…) lo trae el lector.
                                     OR public.fn_busqueda_compacta(a.qr_code) = v_comp))
                  OR NOT EXISTS (SELECT 1 FROM unnest(v_pal) w
                                  WHERE public.fn_busqueda_texto(concat_ws(' ', a.patente, a.codigo, a.nombre, m.nombre, a.numero_serie))
                                        NOT LIKE '%' || w || '%') )
             ORDER BY score, titulo
             LIMIT v_lim
        ) x;
        v_out := v_out || v_parte;
    END IF;

    -- ── Órdenes de trabajo ─────────────────────────────────────────────────
    IF public.fn_tiene_permiso_modulo('ordenes_trabajo', 'view', ARRAY['administrador','gerencia','subgerente_operaciones','jefe_operaciones','jefe_mantenimiento','colaborador','supervisor','planificador','tecnico_mantenimiento','bodeguero','operador_abastecimiento','auditor','auditor_calidad'])
    THEN
        SELECT coalesce(jsonb_agg(x.j ORDER BY x.score, x.creada DESC), '[]'::jsonb) INTO v_parte FROM (
            SELECT jsonb_build_object(
                       'tipo', 'ot', 'id', o.id,
                       'titulo', o.folio,
                       'subtitulo', concat_ws(' · ', coalesce(a.patente, a.codigo), o.tipo::text, o.estado::text),
                       'href', '/dashboard/ordenes-trabajo/' || o.id) AS j,
                   o.created_at AS creada,
                   CASE WHEN public.fn_busqueda_compacta(o.folio) = v_comp THEN 0
                        WHEN public.fn_busqueda_compacta(a.patente) = v_comp THEN 1
                        ELSE 2 END AS score
              FROM public.ordenes_trabajo o
              LEFT JOIN public.activos a ON a.id = o.activo_id
             WHERE o.archivado_at IS NULL
               AND (v_faena_fil IS NULL OR o.faena_id = v_faena_fil)
               AND (v_op_fil IS NULL OR a.operacion = v_op_fil)
               AND v_comp <> ''
               AND (public.fn_busqueda_compacta(o.folio) LIKE '%' || v_comp || '%'
                    OR public.fn_busqueda_compacta(a.patente) LIKE v_comp || '%'
                    OR public.fn_busqueda_compacta(a.codigo) LIKE v_comp || '%')
             ORDER BY score, o.created_at DESC
             LIMIT v_lim
        ) x;
        v_out := v_out || v_parte;
    END IF;

    -- ── No conformidades (problemas) ───────────────────────────────────────
    IF public.fn_tiene_permiso_modulo('mantenimiento', 'view', ARRAY['administrador','gerencia','subgerente_operaciones','jefe_operaciones','jefe_mantenimiento','supervisor','planificador','tecnico_mantenimiento','auditor','auditor_calidad'])
    THEN
        SELECT coalesce(jsonb_agg(x.j ORDER BY x.resuelto, x.score, x.creada DESC), '[]'::jsonb) INTO v_parte FROM (
            SELECT jsonb_build_object(
                       'tipo', 'nc', 'id', n.id,
                       'titulo', left(coalesce(nullif(btrim(n.descripcion), ''), 'Sin descripción'), 90),
                       'subtitulo', concat_ws(' · ', coalesce(a.patente, a.codigo),
                                              CASE WHEN n.resuelto THEN 'resuelta' ELSE 'pendiente' END,
                                              to_char(coalesce(n.fecha_evento, n.created_at::date), 'DD-MM-YYYY')),
                       'href', '/dashboard/mantenimiento/no-conformidades?activo=' || n.activo_id) AS j,
                   coalesce(n.resuelto, false) AS resuelto,
                   n.created_at AS creada,
                   CASE WHEN public.fn_busqueda_compacta(a.patente) = v_comp THEN 0 ELSE 1 END AS score
              FROM public.no_conformidades n
              LEFT JOIN public.activos a ON a.id = n.activo_id
             WHERE n.archivado_at IS NULL
               AND n.activo_id IS NOT NULL
               AND (v_faena_fil IS NULL OR a.faena_id = v_faena_fil)
               AND (v_op_fil IS NULL OR a.operacion = v_op_fil)
               AND ( (v_comp <> '' AND (public.fn_busqueda_compacta(a.patente) LIKE v_comp || '%'
                                     OR public.fn_busqueda_compacta(a.codigo) LIKE v_comp || '%'))
                  OR NOT EXISTS (SELECT 1 FROM unnest(v_pal) w
                                  WHERE public.fn_busqueda_texto(n.descripcion) NOT LIKE '%' || w || '%') )
             ORDER BY coalesce(n.resuelto, false), score, n.created_at DESC
             LIMIT v_lim
        ) x;
        v_out := v_out || v_parte;
    END IF;

    -- ── Repuestos / productos de bodega ────────────────────────────────────
    IF public.fn_tiene_permiso_modulo('inventario', 'view', ARRAY['administrador','gerencia','subgerente_operaciones','jefe_operaciones','jefe_mantenimiento','supervisor','planificador','tecnico_mantenimiento','bodeguero','operador_abastecimiento','auditor','auditor_calidad'])
       OR public.fn_tiene_permiso_modulo('bodega', 'view', ARRAY['administrador','gerencia','subgerente_operaciones','jefe_operaciones','planificador','supervisor','bodeguero','operador_abastecimiento','auditor'])
    THEN
        SELECT coalesce(jsonb_agg(x.j ORDER BY x.score, x.titulo), '[]'::jsonb) INTO v_parte FROM (
            SELECT jsonb_build_object(
                       'tipo', 'producto', 'id', p.id,
                       'titulo', p.nombre,
                       'subtitulo', concat_ws(' · ', p.codigo, p.categoria, p.unidad_medida),
                       'codigo', p.codigo,
                       'href', '/dashboard/inventario?q=' || p.codigo) AS j,
                   p.nombre AS titulo,
                   CASE WHEN v_comp <> '' AND v_comp IN (public.fn_busqueda_compacta(p.codigo), public.fn_busqueda_compacta(p.codigo_barras)) THEN 0
                        WHEN v_comp <> '' AND public.fn_busqueda_compacta(p.codigo) LIKE v_comp || '%' THEN 1
                        ELSE 2 END AS score
              FROM public.productos p
             WHERE (v_comp <> '' AND (public.fn_busqueda_compacta(p.codigo) LIKE '%' || v_comp || '%'
                                   OR public.fn_busqueda_compacta(p.codigo_barras) = v_comp))
                OR NOT EXISTS (SELECT 1 FROM unnest(v_pal) w
                                WHERE public.fn_busqueda_texto(concat_ws(' ', p.nombre, p.codigo, p.categoria, p.subcategoria))
                                      NOT LIKE '%' || w || '%')
             ORDER BY score, p.nombre
             LIMIT v_lim
        ) x;
        v_out := v_out || v_parte;
    END IF;

    -- ── Vales de bodega ────────────────────────────────────────────────────
    IF v_comp <> '' AND public.fn_tiene_permiso_modulo('bodega', 'view', ARRAY['administrador','gerencia','subgerente_operaciones','jefe_operaciones','planificador','supervisor','bodeguero','operador_abastecimiento','auditor'])
    THEN
        SELECT coalesce(jsonb_agg(x.j ORDER BY x.creada DESC), '[]'::jsonb) INTO v_parte FROM (
            SELECT jsonb_build_object(
                       'tipo', 'vale', 'id', t.id,
                       'titulo', t.folio,
                       'subtitulo', concat_ws(' · ', 'Vale ' || t.estado, coalesce(a.patente, a.codigo), t.solicitante_nombre),
                       'href', '/dashboard/bodega/tickets?folio=' || t.folio) AS j,
                   t.created_at AS creada
              FROM public.bodega_tickets t
              LEFT JOIN public.activos a ON a.id = t.activo_id
             WHERE t.archivado_at IS NULL
               AND public.fn_busqueda_compacta(t.folio) LIKE '%' || v_comp || '%'
             ORDER BY t.created_at DESC
             LIMIT v_lim
        ) x;
        v_out := v_out || v_parte;
    END IF;

    -- ── Órdenes de compra ──────────────────────────────────────────────────
    IF v_comp <> '' AND public.fn_tiene_permiso_modulo('abastecimiento', 'view', ARRAY['administrador','gerencia','subgerente_operaciones','jefe_operaciones','supervisor','planificador','operador_abastecimiento','auditor'])
    THEN
        SELECT coalesce(jsonb_agg(x.j ORDER BY x.creada DESC), '[]'::jsonb) INTO v_parte FROM (
            SELECT jsonb_build_object(
                       'tipo', 'oc', 'id', oc.id,
                       'titulo', oc.numero_oc,
                       'subtitulo', concat_ws(' · ', oc.estado::text,
                                              CASE WHEN oc.numero_oc_externo IS NOT NULL THEN 'Softland ' || oc.numero_oc_externo END,
                                              to_char(coalesce(oc.fecha_oc, oc.created_at::date), 'DD-MM-YYYY')),
                       'href', '/dashboard/abastecimiento/oc/' || oc.id) AS j,
                   oc.created_at AS creada
              FROM public.ordenes_compra oc
             WHERE public.fn_busqueda_compacta(oc.numero_oc) LIKE '%' || v_comp || '%'
                OR public.fn_busqueda_compacta(oc.numero_oc_externo) = v_comp
             ORDER BY oc.created_at DESC
             LIMIT v_lim
        ) x;
        v_out := v_out || v_parte;
    END IF;

    -- ── Personas ───────────────────────────────────────────────────────────
    -- Personal de prevención: el RUT solo lo ve quien ya puede ver la ficha
    -- (la misma función que su RLS).
    IF public.fn_prevencion_personal_puede_ver() THEN
        SELECT coalesce(jsonb_agg(x.j ORDER BY x.titulo), '[]'::jsonb) INTO v_parte FROM (
            SELECT jsonb_build_object(
                       'tipo', 'persona', 'id', pp.id,
                       'titulo', concat_ws(' ', pp.nombres, pp.apellidos),
                       'subtitulo', concat_ws(' · ', pp.cargo, pp.empresa, pp.rut),
                       'href', '/dashboard/prevencion/personal?q=' || coalesce(nullif(pp.rut, ''), pp.apellidos, pp.nombres)) AS j,
                   concat_ws(' ', pp.nombres, pp.apellidos) AS titulo
              FROM public.prevencion_personal pp
             WHERE coalesce(pp.activo, true)
               AND ( NOT EXISTS (SELECT 1 FROM unnest(v_pal) w
                                  WHERE public.fn_busqueda_texto(concat_ws(' ', pp.nombres, pp.apellidos)) NOT LIKE '%' || w || '%')
                  OR (length(v_comp) >= 4 AND public.fn_busqueda_compacta(pp.rut) LIKE v_comp || '%') )
             ORDER BY titulo
             LIMIT v_lim
        ) x;
        v_out := v_out || v_parte;
    END IF;

    -- Mecánicos del taller (sin RUT).
    IF public.fn_tiene_permiso_modulo('mantenimiento', 'view', ARRAY['administrador','gerencia','subgerente_operaciones','jefe_operaciones','jefe_mantenimiento','supervisor','planificador','tecnico_mantenimiento','auditor','auditor_calidad'])
    THEN
        SELECT coalesce(jsonb_agg(x.j ORDER BY x.titulo), '[]'::jsonb) INTO v_parte FROM (
            SELECT jsonb_build_object(
                       'tipo', 'persona', 'id', tt.id,
                       'titulo', tt.nombre,
                       'subtitulo', concat_ws(' · ', 'Taller', tt.especialidad, tt.operacion),
                       'href', '/dashboard/mantenimiento/hoy') AS j,
                   tt.nombre AS titulo
              FROM public.taller_tecnicos tt
             WHERE tt.activo
               AND NOT EXISTS (SELECT 1 FROM unnest(v_pal) w
                                WHERE public.fn_busqueda_texto(tt.nombre) NOT LIKE '%' || w || '%')
             ORDER BY tt.nombre
             LIMIT v_lim
        ) x;
        v_out := v_out || v_parte;
    END IF;

    -- Cuentas de usuario: solo administración (sin RUT ni teléfono).
    IF public.fn_tiene_permiso_modulo('admin', 'view', ARRAY['administrador','gerencia','subgerente_operaciones'])
    THEN
        SELECT coalesce(jsonb_agg(x.j ORDER BY x.titulo), '[]'::jsonb) INTO v_parte FROM (
            SELECT jsonb_build_object(
                       'tipo', 'persona', 'id', up.id,
                       'titulo', up.nombre_completo,
                       'subtitulo', concat_ws(' · ', 'Cuenta', coalesce(up.cargo, up.rol::text), up.email),
                       'href', '/dashboard/admin/cuentas') AS j,
                   up.nombre_completo AS titulo
              FROM public.usuarios_perfil up
             WHERE up.activo
               AND NOT EXISTS (SELECT 1 FROM unnest(v_pal) w
                                WHERE public.fn_busqueda_texto(concat_ws(' ', up.nombre_completo, up.email)) NOT LIKE '%' || w || '%')
             ORDER BY up.nombre_completo
             LIMIT v_lim
        ) x;
        v_out := v_out || v_parte;
    END IF;

    RETURN v_out;
END $$;

COMMENT ON FUNCTION public.buscar_global(text, int) IS
  'MIG759 · Búsqueda global (Ctrl+K). INVOKER + filtro por módulo como el menú. Devuelve [{tipo,id,titulo,subtitulo,href}].';

REVOKE ALL ON FUNCTION public.buscar_global(text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.buscar_global(text, int) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
