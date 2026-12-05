-- ============================================================================
-- SICOM-ICEO | 750 — Entrega de EPP simple (taller Coquimbo, faena del
--                    trabajador, tallas recordadas, estado por trabajador)
-- ============================================================================
-- Revisión de la entrega de EPP (MIG687), 05-12-2026:
--
--   1. Los mecánicos del taller de Coquimbo no aparecían: el buscador lee
--      prevencion_personal y ahí solo estaban ROMERAL y CALAMA.
--        · Se cargan los técnicos activos del taller (taller_tecnicos) y las
--          cuentas de taller (operador_taller / tecnico_mantenimiento) que
--          trabajan en Coquimbo, con grupo COQUIMBO. RUT «PEND-…» hasta que
--          prevención lo complete (igual que PEND-CAL-xx).
--        · fn_prevencion_epp_agregar_trabajador: quien puede registrar EPP
--          puede dar de alta a un trabajador desde el mismo formulario
--          (nombre, RUT validado, cargo, faena). Si el RUT ya existe, devuelve
--          esa persona (sirve para reintentos desde el teléfono sin señal).
--   2. La faena sale del trabajador: prevencion_personal.faena_id. Si el
--      trabajador no tiene faena (CALAMA rota entre Centinela, Spence y
--      Lomas), se pregunta una vez y queda guardada.
--   3. Tallas recordadas por trabajador (prevencion_personal.tallas) y tipo de
--      talla por elemento (ropa XS–XXL, calzado 36–46, …).
--   4. v_epp_estado_trabajador: trabajador × elemento → al_dia / por_vencer
--      (≤ 30 días) / vencido / nunca (elementos básicos que nunca recibió).
--
-- ADITIVA. No toca bodega ni stock. No borra datos.
-- ============================================================================

BEGIN;

-- ── 1. Columnas nuevas ──────────────────────────────────────────────────────
ALTER TABLE prevencion_personal
    ADD COLUMN IF NOT EXISTS faena_id UUID REFERENCES faenas(id),
    ADD COLUMN IF NOT EXISTS tallas   JSONB NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN prevencion_personal.faena_id IS
    'Faena donde trabaja (la entrega de EPP la toma de acá). MIG750.';
COMMENT ON COLUMN prevencion_personal.tallas IS
    'Tallas recordadas por tipo: {"ropa":"L","calzado":"42",...}. MIG750.';

ALTER TABLE prevencion_epp_catalogo
    ADD COLUMN IF NOT EXISTS tipo_talla VARCHAR(20),
    ADD COLUMN IF NOT EXISTS basico     BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN prevencion_epp_catalogo.tipo_talla IS
    'ropa | calzado | guantes | respirador | arnes. Define las opciones de talla. MIG750.';
COMMENT ON COLUMN prevencion_epp_catalogo.basico IS
    'Lo mínimo que todo trabajador debe tener: si nunca lo recibió, sale en rojo. MIG750.';

UPDATE prevencion_epp_catalogo SET tipo_talla = 'ropa'
 WHERE codigo IN ('ropa_trabajo','overol','chaleco_reflectante','traje_quimico','chaqueta_termica') AND tipo_talla IS NULL;
UPDATE prevencion_epp_catalogo SET tipo_talla = 'calzado'
 WHERE codigo IN ('zapatos','botas_goma') AND tipo_talla IS NULL;
UPDATE prevencion_epp_catalogo SET tipo_talla = 'guantes'
 WHERE codigo IN ('guantes_cabritilla','guantes_nitrilo','guantes_anticorte') AND tipo_talla IS NULL;
UPDATE prevencion_epp_catalogo SET tipo_talla = 'respirador'
 WHERE codigo = 'respirador' AND tipo_talla IS NULL;
UPDATE prevencion_epp_catalogo SET tipo_talla = 'arnes'
 WHERE codigo = 'arnes' AND tipo_talla IS NULL;

-- Kit básico: casco, lentes, zapatos y ropa de trabajo. Ajustable con UPDATE.
UPDATE prevencion_epp_catalogo SET basico = true
 WHERE codigo IN ('casco','lentes_claros','zapatos','ropa_trabajo') AND NOT basico;

-- Faena de los grupos que tienen una sola faena. CALAMA queda vacía a
-- propósito: se pregunta en la primera entrega y queda guardada.
UPDATE prevencion_personal p SET faena_id = f.id
  FROM faenas f
 WHERE p.faena_id IS NULL AND p.faena_codigo = 'ROMERAL' AND f.codigo = 'FAE-CMP-ROMERAL';


-- ── 2. Grupo (faena_codigo) a partir de la faena ────────────────────────────
CREATE OR REPLACE FUNCTION fn_prevencion_grupo_de_faena(p_faena UUID)
RETURNS TEXT LANGUAGE sql STABLE SET search_path = public AS $$
    SELECT CASE
        WHEN f.codigo = 'FAE-CMP-ROMERAL' THEN 'ROMERAL'
        WHEN f.codigo IN ('FAE-TALLER-CQB','FAENA-INTERNA') THEN 'COQUIMBO'
        WHEN f.codigo IN ('FAE-TALLER-CAL','FAE-CENTINELA','FAE-SPENCE',
                          'FAE-LOMASBAYAS','FAE-LOMASBAYAS-LUB') THEN 'CALAMA'
        WHEN f.codigo = 'FAE-FRANCKE' THEN 'FRANKE'
        ELSE upper(regexp_replace(f.codigo, '^FAE-', ''))
    END
      FROM faenas f WHERE f.id = p_faena;
$$;


-- ── 3. RUT chileno ──────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION fn_rut_chileno_valido(p_rut TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
    v TEXT := upper(regexp_replace(COALESCE(p_rut, ''), '[^0-9kK]', '', 'g'));
    v_cuerpo TEXT; v_dv TEXT; s INT := 0; m INT := 2; r INT; i INT;
BEGIN
    IF length(v) < 8 OR length(v) > 9 THEN RETURN false; END IF;
    v_cuerpo := left(v, length(v) - 1);
    v_dv := right(v, 1);
    IF v_cuerpo !~ '^[0-9]+$' THEN RETURN false; END IF;
    FOR i IN REVERSE length(v_cuerpo)..1 LOOP
        s := s + substr(v_cuerpo, i, 1)::int * m;
        m := CASE WHEN m = 7 THEN 2 ELSE m + 1 END;
    END LOOP;
    r := 11 - (s % 11);
    RETURN v_dv = CASE r WHEN 11 THEN '0' WHEN 10 THEN 'K' ELSE r::text END;
END $$;


-- ── 4. Agregar trabajador desde el formulario de EPP ────────────────────────
-- p = { id?, nombre, rut, cargo?, faena_id }
-- Devuelve { id, nombre, rut, cargo, faena_codigo, faena_id, ya_existia }.
CREATE OR REPLACE FUNCTION fn_prevencion_epp_agregar_trabajador(p JSONB)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_nombre  TEXT := regexp_replace(trim(COALESCE(p->>'nombre', '')), '\s+', ' ', 'g');
    v_rut_raw TEXT := upper(regexp_replace(COALESCE(p->>'rut', ''), '[^0-9kK]', '', 'g'));
    v_rut     TEXT;
    v_faena   UUID := NULLIF(p->>'faena_id', '')::uuid;
    v_id      UUID := COALESCE(NULLIF(p->>'id', '')::uuid, gen_random_uuid());
    v_grupo   TEXT;
    r         prevencion_personal%ROWTYPE;
BEGIN
    IF NOT (fn_prevencion_reporta_puede_crear() OR fn_prevencion_reporta_puede_admin()) THEN
        RAISE EXCEPTION 'Su cuenta no puede agregar trabajadores.' USING ERRCODE = '42501';
    END IF;
    IF length(v_nombre) < 5 OR position(' ' IN v_nombre) = 0 THEN
        RAISE EXCEPTION 'Escriba nombre y apellido del trabajador.';
    END IF;
    IF NOT fn_rut_chileno_valido(v_rut_raw) THEN
        RAISE EXCEPTION 'El RUT no es válido: revise el número y el dígito final.';
    END IF;
    IF v_faena IS NULL OR NOT EXISTS (SELECT 1 FROM faenas WHERE id = v_faena) THEN
        RAISE EXCEPTION 'Indique en qué faena trabaja.';
    END IF;
    v_rut := left(v_rut_raw, length(v_rut_raw) - 1) || '-' || right(v_rut_raw, 1);

    -- Ya existe (por RUT o por el mismo id de un reintento): se devuelve tal cual.
    SELECT * INTO r FROM prevencion_personal WHERE rut = v_rut OR id = v_id LIMIT 1;
    IF FOUND THEN
        IF NOT r.activo THEN
            UPDATE prevencion_personal SET activo = true WHERE id = r.id;
        END IF;
        IF r.faena_id IS NULL THEN
            UPDATE prevencion_personal SET faena_id = v_faena WHERE id = r.id;
            r.faena_id := v_faena;
        END IF;
        RETURN jsonb_build_object(
            'id', r.id, 'nombre', trim(r.nombres || ' ' || COALESCE(r.apellidos, '')),
            'rut', r.rut, 'cargo', r.cargo, 'faena_codigo', r.faena_codigo,
            'faena_id', r.faena_id, 'tallas', r.tallas, 'ya_existia', true);
    END IF;

    v_grupo := fn_prevencion_grupo_de_faena(v_faena);
    INSERT INTO prevencion_personal (id, rut, nombres, apellidos, empresa, faena_codigo,
                                     faena_id, cargo, observacion)
    VALUES (v_id, v_rut,
            split_part(v_nombre, ' ', 1),
            NULLIF(substr(v_nombre, length(split_part(v_nombre, ' ', 1)) + 2), ''),
            'Pillado y Compañía Limitada', v_grupo, v_faena,
            NULLIF(trim(COALESCE(p->>'cargo', '')), ''),
            'Agregado desde la entrega de EPP')
    RETURNING * INTO r;

    RETURN jsonb_build_object(
        'id', r.id, 'nombre', trim(r.nombres || ' ' || COALESCE(r.apellidos, '')),
        'rut', r.rut, 'cargo', r.cargo, 'faena_codigo', r.faena_codigo,
        'faena_id', r.faena_id, 'tallas', r.tallas, 'ya_existia', false);
END $$;
REVOKE ALL ON FUNCTION fn_prevencion_epp_agregar_trabajador(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION fn_prevencion_epp_agregar_trabajador(JSONB) TO authenticated;


-- ── 5. Registrar: faena del trabajador + tallas recordadas ─────────────────
-- Igual que MIG687 (idempotente por cliente_uuid), más:
--   · faena_id vacío → la del trabajador. Trabajador sin faena → queda la de
--     esta entrega.
--   · las tallas entregadas quedan guardadas en la ficha del trabajador.
CREATE OR REPLACE FUNCTION fn_prevencion_epp_registrar(p JSONB)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_id     UUID;
    v_nombre TEXT;
    v_rut    TEXT;
    v_pers   UUID := (p->>'personal_id')::uuid;
    v_faena_pers UUID;
    v_faena  UUID;
    v_tallas JSONB;
BEGIN
    IF NOT (fn_prevencion_reporta_puede_crear() OR fn_prevencion_reporta_puede_admin()) THEN
        RAISE EXCEPTION 'Su cuenta no puede registrar entregas de EPP.' USING ERRCODE = '42501';
    END IF;

    SELECT id INTO v_id FROM prevencion_epp_entregas
     WHERE cliente_uuid = (p->>'cliente_uuid')::uuid;
    IF FOUND THEN RETURN v_id; END IF;   -- reintento: ya quedó guardada

    SELECT trim(nombres || ' ' || COALESCE(apellidos, '')),
           CASE WHEN rut LIKE 'PEND-%' THEN NULL ELSE rut END,
           faena_id
      INTO v_nombre, v_rut, v_faena_pers
      FROM prevencion_personal
     WHERE id = v_pers AND activo;
    IF v_nombre IS NULL THEN
        RAISE EXCEPTION 'El trabajador no está (o no está vigente) en el control documental.';
    END IF;
    v_faena := COALESCE(NULLIF(p->>'faena_id', '')::uuid, v_faena_pers);
    IF v_faena IS NULL THEN
        RAISE EXCEPTION 'Falta la faena del trabajador.';
    END IF;
    IF NULLIF(p->>'firma_path', '') IS NULL THEN
        RAISE EXCEPTION 'Falta la firma del trabajador.';
    END IF;
    IF jsonb_array_length(COALESCE(p->'items', '[]'::jsonb)) = 0 THEN
        RAISE EXCEPTION 'Indique al menos un elemento entregado.';
    END IF;

    INSERT INTO prevencion_epp_entregas (
        cliente_uuid, personal_id, faena_id, fecha, motivo, instruccion_uso,
        observacion, firma_path, trabajador_nombre, trabajador_rut,
        entregado_por, entregado_por_nombre)
    VALUES (
        (p->>'cliente_uuid')::uuid, v_pers, v_faena,
        COALESCE(NULLIF(p->>'fecha', '')::date, CURRENT_DATE),
        COALESCE(NULLIF(p->>'motivo', ''), 'reposicion'),
        COALESCE((p->>'instruccion_uso')::boolean, false),
        NULLIF(trim(p->>'observacion'), ''),
        p->>'firma_path', v_nombre, v_rut,
        auth.uid(), (SELECT nombre_completo FROM usuarios_perfil WHERE id = auth.uid()))
    RETURNING id INTO v_id;

    INSERT INTO prevencion_epp_entrega_items (entrega_id, epp_codigo, cantidad, talla)
    SELECT v_id, i->>'epp_codigo',
           GREATEST(COALESCE(NULLIF(i->>'cantidad', '')::int, 1), 1),
           NULLIF(trim(i->>'talla'), '')
      FROM jsonb_array_elements(p->'items') i;

    -- Tallas recordadas (por tipo de talla del elemento).
    SELECT COALESCE(jsonb_object_agg(c.tipo_talla, it.talla), '{}'::jsonb)
      INTO v_tallas
      FROM prevencion_epp_entrega_items it
      JOIN prevencion_epp_catalogo c ON c.codigo = it.epp_codigo
     WHERE it.entrega_id = v_id AND c.tipo_talla IS NOT NULL AND it.talla IS NOT NULL;

    UPDATE prevencion_personal
       SET tallas   = COALESCE(tallas, '{}'::jsonb) || v_tallas,
           faena_id = COALESCE(faena_id, v_faena)
     WHERE id = v_pers
       AND (v_tallas <> '{}'::jsonb OR faena_id IS NULL);

    RETURN v_id;
END $$;
GRANT EXECUTE ON FUNCTION fn_prevencion_epp_registrar(JSONB) TO authenticated;


-- ── 6. Taller Coquimbo al control documental ───────────────────────────────
-- Idempotente: RUT «PEND-TT-<id>» / «PEND-UP-<id>» (único) y sin repetir a
-- quien ya está por su cuenta (usuario_id) o por su nombre en COQUIMBO.
WITH cqb AS (SELECT id FROM faenas WHERE codigo = 'FAE-TALLER-CQB'),
fuente AS (
    -- Técnicos activos del taller
    SELECT 'PEND-TT-' || upper(left(t.id::text, 8)) AS rut,
           regexp_replace(trim(t.nombre), '\s+', ' ', 'g') AS nombre,
           CASE WHEN upper(t.especialidad) = 'MECANICO' THEN 'Mecánico' ELSE t.especialidad END AS cargo,
           t.usuario_perfil_id AS usuario_id
      FROM taller_tecnicos t
     WHERE t.activo AND COALESCE(t.operacion, 'Coquimbo') ILIKE 'coquimbo%'
    UNION ALL
    -- Cuentas de taller de Coquimbo que no están en taller_tecnicos
    SELECT 'PEND-UP-' || upper(left(u.id::text, 8)),
           regexp_replace(trim(u.nombre_completo), '\s+', ' ', 'g'),
           CASE u.rol WHEN 'operador_taller' THEN 'Operador de taller' ELSE 'Técnico de mantenimiento' END,
           u.id
      FROM usuarios_perfil u
     WHERE u.activo
       AND u.rol IN ('operador_taller', 'tecnico_mantenimiento')
       AND (u.faena_id IS NULL OR u.faena_id = (SELECT id FROM cqb))
       AND u.nombre_completo !~* '^(operador|t[eé]cnico|usuario|prueba|test)\y'   -- cuentas genéricas
       AND u.id::text NOT LIKE '00000000-0000-4000-a000-%'          -- cuentas de demostración
       AND NOT EXISTS (SELECT 1 FROM taller_tecnicos t WHERE t.usuario_perfil_id = u.id)
)
INSERT INTO prevencion_personal (rut, nombres, apellidos, empresa, faena_codigo, faena_id,
                                 cargo, usuario_id, observacion)
SELECT f.rut,
       split_part(f.nombre, ' ', 1),
       NULLIF(substr(f.nombre, length(split_part(f.nombre, ' ', 1)) + 2), ''),
       'Pillado y Compañía Limitada', 'COQUIMBO', (SELECT id FROM cqb),
       f.cargo,
       CASE WHEN EXISTS (SELECT 1 FROM usuarios_perfil u WHERE u.id = f.usuario_id) THEN f.usuario_id END,
       'Taller Coquimbo (MIG750): falta el RUT real'
  FROM fuente f
 WHERE length(f.nombre) > 0
   AND NOT EXISTS (SELECT 1 FROM prevencion_personal pp
                    WHERE f.usuario_id IS NOT NULL AND pp.usuario_id = f.usuario_id)
   AND NOT EXISTS (SELECT 1 FROM prevencion_personal pp
                    WHERE pp.faena_codigo = 'COQUIMBO'
                      AND lower(trim(pp.nombres || ' ' || COALESCE(pp.apellidos, ''))) = lower(f.nombre))
ON CONFLICT (rut) DO NOTHING;

UPDATE prevencion_personal p SET faena_id = f.id
  FROM faenas f
 WHERE p.faena_id IS NULL AND p.faena_codigo = 'COQUIMBO' AND f.codigo = 'FAE-TALLER-CQB';


-- ── 7. Estado del EPP por trabajador ────────────────────────────────────────
-- Una fila por trabajador vigente × elemento que recibió alguna vez o que es
-- básico. Entregas anuladas no cuentan.
CREATE OR REPLACE VIEW v_epp_estado_trabajador
WITH (security_invoker = true) AS
WITH ultima AS (
    SELECT e.personal_id, i.epp_codigo, max(e.fecha) AS ultima_entrega
      FROM prevencion_epp_entregas e
      JOIN prevencion_epp_entrega_items i ON i.entrega_id = e.id
     WHERE NOT e.anulada
     GROUP BY e.personal_id, i.epp_codigo
),
pares AS (
    SELECT u.personal_id, u.epp_codigo FROM ultima u
    UNION
    SELECT p.id, c.codigo
      FROM prevencion_personal p
      CROSS JOIN prevencion_epp_catalogo c
     WHERE p.activo AND c.activo AND c.basico
)
SELECT p.id AS personal_id,
       trim(p.nombres || ' ' || COALESCE(p.apellidos, '')) AS trabajador_nombre,
       CASE WHEN p.rut LIKE 'PEND-%' THEN NULL ELSE p.rut END AS trabajador_rut,
       p.cargo, p.faena_codigo, p.faena_id,
       c.codigo AS epp_codigo, c.nombre AS epp_nombre, c.categoria, c.orden,
       c.basico, (c.vida_util_meses IS NOT NULL AND c.vida_util_meses <= 1) AS consumible,
       u.ultima_entrega,
       x.vence,
       CASE
           WHEN u.ultima_entrega IS NULL THEN 'nunca'
           WHEN x.vence IS NULL THEN 'al_dia'
           WHEN x.vence < CURRENT_DATE THEN 'vencido'
           WHEN x.vence <= CURRENT_DATE + 30 THEN 'por_vencer'
           ELSE 'al_dia'
       END AS estado
  FROM pares pr
  JOIN prevencion_personal p ON p.id = pr.personal_id AND p.activo
  JOIN prevencion_epp_catalogo c ON c.codigo = pr.epp_codigo
  LEFT JOIN ultima u ON u.personal_id = pr.personal_id AND u.epp_codigo = pr.epp_codigo
  LEFT JOIN LATERAL (
      SELECT CASE WHEN c.vida_util_meses IS NOT NULL AND u.ultima_entrega IS NOT NULL
                  THEN (u.ultima_entrega + make_interval(months => c.vida_util_meses))::date END AS vence
  ) x ON true;

COMMENT ON VIEW v_epp_estado_trabajador IS
    'EPP por trabajador: al_dia / por_vencer (≤30 d) / vencido / nunca (básicos). MIG750.';
GRANT SELECT ON v_epp_estado_trabajador TO authenticated;

COMMIT;

SELECT
    (SELECT count(*) FROM prevencion_personal WHERE faena_codigo = 'COQUIMBO')                AS personal_coquimbo,
    (SELECT string_agg(nombres || ' ' || COALESCE(apellidos, ''), ', ' ORDER BY nombres)
       FROM prevencion_personal WHERE faena_codigo = 'COQUIMBO')                              AS nombres_coquimbo,
    (SELECT count(*) FROM prevencion_personal WHERE faena_id IS NOT NULL)                      AS con_faena,
    (SELECT count(*) FROM prevencion_personal WHERE activo)                                    AS personal_activo,
    (SELECT count(*) FROM prevencion_epp_catalogo WHERE tipo_talla IS NOT NULL)                AS con_tipo_talla,
    (SELECT count(*) FROM prevencion_epp_catalogo WHERE basico)                                AS basicos,
    (SELECT count(*) FROM v_epp_estado_trabajador)                                             AS filas_estado,
    (SELECT count(*) FROM prevencion_epp_entregas)                                             AS entregas;
