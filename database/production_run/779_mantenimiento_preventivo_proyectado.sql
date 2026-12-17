-- MIG779 · Mantenimiento preventivo: qué toca, cuándo y qué repuestos comprar
-- ============================================================================
-- 15-12-2026, Manuel: «Horas por equipo» pasa a ser el mantenimiento
-- preventivo. Debe proyectar según el uso, la última mantención Y LO QUE SE LE
-- HIZO en ella: cuándo toca la próxima, qué se le hace y qué repuestos hay que
-- comprar con anticipación.
--
-- QUÉ FALTABA (MIG647): programa_servicio existía solo para Volvo y
-- programa_servicio_repuesto tenía 0 filas. El «qué» salía de round(H/400):
-- múltiplos del horómetro, sin mirar lo último que se cambió.
--
-- QUÉ QUEDA
-- 1. Topes por calendario: cada_meses por operación y meses_max por modelo
--    (un camión que trabaja poco igual vence: lo primero que se cumpla).
-- 2. Repuesto con su código Softland, equivalentes, condición de aplicación,
--    N° por confirmar y días de entrega (para saber ANTES DE CUÁNDO pedir).
-- 3. Programa + repuestos de los 15 modelos de camión (recetas por ítem de
--    nov-2026, con pautas de fabricante y facturas). Las operaciones Volvo ya
--    aprobadas conservan su «cada N».
-- 4. rpc_preventivo_datos(): una sola lectura con equipos, último cambio de
--    cada repuesto por patente (salidas de bodega y OC de Softland), OT
--    preventivas cerradas, registros a mano y última compra. El cálculo corre
--    en el navegador (lib/proyeccion-preventiva.ts): no carga la base.
-- 5. preventiva_operacion_registro: «esto se le hizo tal día» por operación.
--
-- Sin precios ni proveedores en este archivo: se leen de Softland.
-- No toca planes, OT, horómetros ni v_equipo_horas.
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. Columnas nuevas ─────────────────────────────────────────────────────
ALTER TABLE programa_servicio
    ADD COLUMN IF NOT EXISTS meses_max INT DEFAULT 12 CHECK (meses_max BETWEEN 1 AND 60);

ALTER TABLE programa_servicio_operacion
    ADD COLUMN IF NOT EXISTS cada_meses INT CHECK (cada_meses BETWEEN 1 AND 120),
    ADD COLUMN IF NOT EXISTS sistema TEXT;
ALTER TABLE programa_servicio_operacion ALTER COLUMN cada_servicios DROP NOT NULL;
ALTER TABLE programa_servicio_operacion DROP CONSTRAINT IF EXISTS chk_prog_op_cadencia;
ALTER TABLE programa_servicio_operacion ADD CONSTRAINT chk_prog_op_cadencia
    CHECK (cada_servicios IS NOT NULL OR cada_meses IS NOT NULL);

ALTER TABLE programa_servicio_repuesto
    ADD COLUMN IF NOT EXISTS cod_softland     TEXT,
    ADD COLUMN IF NOT EXISTS cods_equivalentes TEXT[],
    ADD COLUMN IF NOT EXISTS condicion        TEXT,
    ADD COLUMN IF NOT EXISTS solo_patentes    TEXT[],
    ADD COLUMN IF NOT EXISTS confirmar_aplica BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS confirmar_parte  BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS segun_indicador  BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS dias_entrega     INT NOT NULL DEFAULT 15 CHECK (dias_entrega BETWEEN 0 AND 365),
    ADD COLUMN IF NOT EXISTS contenido_envase NUMERIC NOT NULL DEFAULT 1 CHECK (contenido_envase > 0),
    ADD COLUMN IF NOT EXISTS nota             TEXT;

COMMENT ON COLUMN programa_servicio.meses_max IS 'Tope por calendario entre servicios: lo primero que se cumpla, horas o meses.';
COMMENT ON COLUMN programa_servicio_repuesto.contenido_envase IS 'Litros o kilos por unidad de compra en Softland (balde 19 L = 19). 1 si el código se maneja por unidad o por litro.';
COMMENT ON COLUMN programa_servicio_repuesto.confirmar_aplica IS 'Depende del equipamiento (retardador, SCR, tipo de secador…). Si Softland muestra que ese camión ya lo usó, aplica solo.';
COMMENT ON COLUMN programa_servicio_repuesto.confirmar_parte IS 'El N° de parte se debe confirmar por VIN antes de comprar.';
COMMENT ON COLUMN programa_servicio_repuesto.dias_entrega IS 'Días desde la OC hasta tenerlo en bodega. Valor inicial supuesto: lubricantes 7, repuestos ya comprados antes 15, nunca comprados 30.';

-- ── 2. «Esto se le hizo tal día» (la tabla se crea en el punto 7) ──────────
CREATE OR REPLACE FUNCTION public.rpc_preventiva_operacion_registrar(
    p_activo_id UUID, p_operacion_id UUID, p_fecha DATE, p_horas NUMERIC, p_nota TEXT)
 RETURNS UUID
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_id  UUID;
    v_hoy DATE := (NOW() AT TIME ZONE 'America/Santiago')::DATE;
    v_h   NUMERIC;
BEGIN
    IF NOT fn_programa_servicio_puede_editar() THEN
        RAISE EXCEPTION 'No autorizado para registrar mantenciones.' USING ERRCODE = '42501';
    END IF;
    SELECT a.horas_uso_actual INTO v_h
      FROM activos a JOIN programa_servicio_operacion o ON o.modelo_id = a.modelo_id AND o.id = p_operacion_id AND o.activo
     WHERE a.id = p_activo_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Esa operación no es del programa de este equipo.' USING ERRCODE = 'P0001';
    END IF;
    IF p_fecha IS NULL OR p_fecha > v_hoy THEN
        RAISE EXCEPTION 'La fecha no puede ser futura.' USING ERRCODE = 'P0001';
    END IF;
    IF p_horas IS NOT NULL AND (p_horas < 0 OR (coalesce(v_h, 0) > 0 AND p_horas > v_h + 50)) THEN
        RAISE EXCEPTION 'El horómetro (%) no puede superar el actual del equipo (%).', p_horas, v_h USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO preventiva_operacion_registro (activo_id, operacion_id, fecha, horas, nota, creado_por)
    VALUES (p_activo_id, p_operacion_id, p_fecha, p_horas, nullif(btrim(coalesce(p_nota, '')), ''), auth.uid())
    ON CONFLICT (activo_id, operacion_id, fecha) WHERE anulado_at IS NULL
    DO UPDATE SET horas = EXCLUDED.horas, nota = EXCLUDED.nota, creado_por = EXCLUDED.creado_por
    RETURNING id INTO v_id;
    RETURN v_id;
END $function$;

CREATE OR REPLACE FUNCTION public.rpc_preventiva_operacion_anular(p_id UUID)
 RETURNS VOID
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
    IF NOT fn_programa_servicio_puede_editar() THEN
        RAISE EXCEPTION 'No autorizado para registrar mantenciones.' USING ERRCODE = '42501';
    END IF;
    UPDATE preventiva_operacion_registro SET anulado_at = NOW(), anulado_por = auth.uid()
     WHERE id = p_id AND anulado_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'El registro no existe o ya estaba anulado.' USING ERRCODE = 'P0001'; END IF;
END $function$;

-- ── 3. Edición del programa con los campos nuevos ──────────────────────────
DROP FUNCTION IF EXISTS public.rpc_programa_operacion_guardar(UUID, UUID, TEXT, TEXT, INT, TEXT, INT);
CREATE OR REPLACE FUNCTION public.rpc_programa_operacion_guardar(
    p_id UUID, p_modelo_id UUID, p_operacion TEXT, p_accion TEXT, p_cada INT, p_nota TEXT, p_orden INT,
    p_meses INT DEFAULT -1)
 RETURNS UUID
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_id UUID;
    -- -1 = no lo mandó (página antigua abierta): se conserva lo que había. NULL = quitar el tope.
    v_meses INT := CASE WHEN p_meses = -1 THEN (SELECT cada_meses FROM programa_servicio_operacion WHERE id = p_id) ELSE p_meses END;
BEGIN
    IF NOT fn_programa_servicio_puede_editar() THEN
        RAISE EXCEPTION 'No autorizado para editar el programa de servicio.' USING ERRCODE = '42501';
    END IF;
    IF coalesce(p_cada, 0) < 1 AND coalesce(v_meses, 0) < 1 THEN
        RAISE EXCEPTION 'Indica cada cuántos servicios o cada cuántos meses se hace.' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO programa_servicio (modelo_id, updated_by) VALUES (p_modelo_id, auth.uid())
    ON CONFLICT (modelo_id) DO NOTHING;
    IF p_id IS NULL THEN
        INSERT INTO programa_servicio_operacion (modelo_id, orden, operacion, accion, cada_servicios, cada_meses, nota, updated_by)
        VALUES (p_modelo_id, coalesce(p_orden, 999), btrim(p_operacion), coalesce(p_accion, 'sustituir'),
                p_cada, v_meses, nullif(btrim(coalesce(p_nota, '')), ''), auth.uid())
        RETURNING id INTO v_id;
    ELSE
        UPDATE programa_servicio_operacion
           SET operacion = btrim(p_operacion), accion = coalesce(p_accion, accion),
               cada_servicios = p_cada, cada_meses = v_meses, nota = nullif(btrim(coalesce(p_nota, '')), ''),
               orden = coalesce(p_orden, orden), updated_at = NOW(), updated_by = auth.uid()
         WHERE id = p_id
        RETURNING id INTO v_id;
        IF v_id IS NULL THEN RAISE EXCEPTION 'La operación no existe.' USING ERRCODE = 'P0001'; END IF;
    END IF;
    RETURN v_id;
END $function$;

DROP FUNCTION IF EXISTS public.rpc_programa_intervalo(UUID, NUMERIC);
CREATE OR REPLACE FUNCTION public.rpc_programa_intervalo(p_modelo_id UUID, p_horas NUMERIC, p_meses_max INT DEFAULT NULL)
 RETURNS VOID
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
    IF NOT fn_programa_servicio_puede_editar() THEN
        RAISE EXCEPTION 'No autorizado para editar el programa de servicio.' USING ERRCODE = '42501';
    END IF;
    INSERT INTO programa_servicio (modelo_id, intervalo_horas, meses_max, updated_by)
    VALUES (p_modelo_id, p_horas, coalesce(p_meses_max, 12), auth.uid())
    ON CONFLICT (modelo_id) DO UPDATE
       SET intervalo_horas = EXCLUDED.intervalo_horas,
           meses_max = coalesce(p_meses_max, programa_servicio.meses_max),
           updated_at = NOW(), updated_by = auth.uid();
END $function$;

CREATE OR REPLACE FUNCTION public.rpc_programa_repuestos_guardar(p_operacion_id UUID, p_items JSONB)
 RETURNS INT
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    it    JSONB;
    v_np  TEXT;
    v_cod TEXT;
    v_pid UUID;
    v_n   INT := 0;
BEGIN
    IF NOT fn_programa_servicio_puede_editar() THEN
        RAISE EXCEPTION 'No autorizado para editar el programa de servicio.' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM programa_servicio_operacion WHERE id = p_operacion_id) THEN
        RAISE EXCEPTION 'La operación no existe.' USING ERRCODE = 'P0001';
    END IF;
    IF jsonb_typeof(coalesce(p_items, '[]')) <> 'array' THEN
        RAISE EXCEPTION 'Formato de repuestos inválido.' USING ERRCODE = 'P0001';
    END IF;

    -- Una página antigua no manda los campos nuevos: guardaría borrándolos.
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(p_items, '[]')) x WHERE NOT x ? 'contenido_envase') THEN
        RAISE EXCEPTION 'Hay una versión nueva de esta página: recárgala antes de editar repuestos.' USING ERRCODE = 'P0001';
    END IF;

    DELETE FROM programa_servicio_repuesto WHERE operacion_id = p_operacion_id;

    FOR it IN SELECT * FROM jsonb_array_elements(coalesce(p_items, '[]'))
    LOOP
        v_np  := nullif(btrim(coalesce(it->>'n_parte', '')), '');
        v_cod := nullif(upper(btrim(coalesce(it->>'cod_softland', ''))), '');
        v_pid := nullif(it->>'producto_id', '')::UUID;
        IF v_pid IS NULL AND v_cod IS NOT NULL THEN
            SELECT p.id INTO v_pid FROM productos p WHERE p.codigo = v_cod LIMIT 1;
        END IF;
        IF v_pid IS NULL AND v_np IS NOT NULL AND length(v_np) >= 5 THEN
            SELECT CASE WHEN count(*) = 1 THEN min(p.id::text)::UUID END INTO v_pid
              FROM productos p
             WHERE p.codigo = v_np
                OR p.nombre ILIKE '%' || v_np || '%';
        END IF;
        IF v_cod IS NULL AND v_pid IS NOT NULL THEN
            SELECT p.codigo INTO v_cod FROM productos p WHERE p.id = v_pid;
        END IF;
        IF nullif(btrim(coalesce(it->>'descripcion', '')), '') IS NULL THEN
            RAISE EXCEPTION 'Cada repuesto necesita una descripción (fila %).', v_n + 1 USING ERRCODE = 'P0001';
        END IF;
        IF coalesce((it->>'cantidad')::NUMERIC, 0) <= 0 THEN
            RAISE EXCEPTION 'Cantidad inválida en «%».', it->>'descripcion' USING ERRCODE = 'P0001';
        END IF;
        INSERT INTO programa_servicio_repuesto
               (operacion_id, orden, n_parte, descripcion, cantidad, unidad, producto_id, created_by,
                cod_softland, cods_equivalentes, condicion, solo_patentes, confirmar_aplica, confirmar_parte,
                segun_indicador, dias_entrega, nota, contenido_envase)
        VALUES (p_operacion_id, v_n, v_np, btrim(it->>'descripcion'), (it->>'cantidad')::NUMERIC,
                coalesce(nullif(btrim(coalesce(it->>'unidad', '')), ''), 'un'), v_pid, auth.uid(),
                v_cod,
                CASE WHEN jsonb_typeof(it->'cods_equivalentes') = 'array'
                     THEN (SELECT array_agg(x) FROM jsonb_array_elements_text(it->'cods_equivalentes') x) END,
                nullif(btrim(coalesce(it->>'condicion', '')), ''),
                CASE WHEN jsonb_typeof(it->'solo_patentes') = 'array'
                     THEN (SELECT array_agg(x) FROM jsonb_array_elements_text(it->'solo_patentes') x) END,
                coalesce((it->>'confirmar_aplica')::BOOLEAN, FALSE),
                coalesce((it->>'confirmar_parte')::BOOLEAN, FALSE),
                coalesce((it->>'segun_indicador')::BOOLEAN, FALSE),
                coalesce((it->>'dias_entrega')::INT, 15),
                nullif(btrim(coalesce(it->>'nota', '')), ''),
                coalesce(nullif((it->>'contenido_envase')::NUMERIC, 0), 1));
        v_n := v_n + 1;
    END LOOP;
    RETURN v_n;
END $function$;

-- ── 4. Repuestos con producto y stock (columnas nuevas al final) ───────────
CREATE OR REPLACE VIEW v_programa_repuesto WITH (security_invoker = true) AS
SELECT r.id, r.operacion_id, o.modelo_id, r.orden, r.n_parte, r.descripcion, r.cantidad, r.unidad,
       r.producto_id, p.codigo AS producto_codigo, p.nombre AS producto_nombre,
       p.costo_unitario_actual,
       coalesce(s.cantidad, 0) AS stock_total,
       r.cod_softland, r.cods_equivalentes, r.condicion, r.solo_patentes, r.confirmar_aplica,
       r.confirmar_parte, r.segun_indicador, r.dias_entrega, r.nota, r.contenido_envase,
       p.unidad_medida AS producto_unidad,
       coalesce((SELECT sum(sb.cantidad) FROM productos pe JOIN stock_bodega sb ON sb.producto_id = pe.id
                  WHERE pe.codigo = ANY (r.cods_equivalentes)), 0) AS stock_equivalente
  FROM programa_servicio_repuesto r
  JOIN programa_servicio_operacion o ON o.id = r.operacion_id AND o.activo
  LEFT JOIN productos p ON p.id = r.producto_id
  LEFT JOIN (SELECT producto_id, sum(cantidad) AS cantidad FROM stock_bodega GROUP BY producto_id) s
         ON s.producto_id = r.producto_id;
GRANT SELECT ON v_programa_repuesto TO authenticated;

-- ── 5. Carga del programa ──────────────────────────────────────────────────
CREATE TEMP TABLE _mod (grupo TEXT, modelo TEXT, intervalo INT, fuente TEXT) ON COMMIT DROP;
INSERT INTO _mod VALUES
    ('MACK_GU813_ALLISON','GU 813 autom',300,'Pauta Mack GU813 severa (MIG720) y compras reales'),
    ('MACK_GU813_ALLISON','GU813E Allison',300,'Pauta Mack GU813 severa (MIG720) y compras reales'),
    ('MACK_GU813_MEC','GU813E Mec',300,'Pauta Mack GU813 severa (MIG720) y compras reales'),
    ('MB_ACCELO','Accelo 1016/44',300,'Pauta Kaufmann/Mercedes-Benz y compras reales'),
    ('MB_ACTROS_3336K','Actros 3336 K',300,'Pauta Kaufmann/Mercedes-Benz y compras reales'),
    ('MB_ACTROS_3341','Actros 3341',300,'Pauta Kaufmann/Mercedes-Benz y compras reales'),
    ('MB_ATEGO','Atego 1624A 4x4',300,'Pauta Kaufmann/Mercedes-Benz y compras reales'),
    ('MB_AXOR','Axor 2633',300,'Pauta Kaufmann/Mercedes-Benz y compras reales'),
    ('MB_AXOR','Axor 2633/45',300,'Pauta Kaufmann/Mercedes-Benz y compras reales'),
    ('MITSU_CANTER','Canter 7.5',300,'Receta Canter y compras reales'),
    ('RENAULT_C440','C440',300,'Pauta Salinas y Fabres C440 y compras reales'),
    ('SCANIA_P450','P450B',400,'Pauta Scania Chile (TTPC-47) y facturas reales'),
    ('VOLVO_FMX','FMX 420',400,'Volvo Service Graph 19-10-2026'),
    ('VOLVO_FMX','FMX 540',400,'Volvo Service Graph 19-10-2026'),
    ('VOLVO_VM','VM 350',400,'Volvo Service Graph 19-10-2026');

CREATE TEMP TABLE _op (grupo TEXT, orden INT, sistema TEXT, operacion TEXT, accion TEXT, cada INT, meses INT) ON COMMIT DROP;
INSERT INTO _op VALUES
    ('MACK_GU813_ALLISON',10,'Motor','Motor: aceite y filtro(s), sustituir','sustituir',1,6),
    ('MACK_GU813_ALLISON',20,'Análisis','Análisis de aceite de motor (muestra)','otro',1,6),
    ('MACK_GU813_ALLISON',30,'Chasis','Engrase general','lubricar',1,NULL),
    ('MACK_GU813_ALLISON',40,'Admisión','Filtro de aire primario, sustituir','sustituir',2,6),
    ('MACK_GU813_ALLISON',50,'Combustible','Filtro de ventilación del estanque, sustituir','sustituir',2,6),
    ('MACK_GU813_ALLISON',60,'Cabina','Filtros de cabina y aire acondicionado, sustituir','sustituir',2,6),
    ('MACK_GU813_ALLISON',70,'Combustible','Filtros de combustible y separador de agua, sustituir','sustituir',2,6),
    ('MACK_GU813_ALLISON',80,'Ejes','Diferenciales y reductores: aceite, sustituir','sustituir',4,12),
    ('MACK_GU813_ALLISON',90,'Admisión','Filtro de aire secundario, sustituir','sustituir',4,12),
    ('MACK_GU813_ALLISON',100,'Motor','Correa(s), sustituir','sustituir',5,12),
    ('MACK_GU813_ALLISON',110,'Frenos','Cartucho secador de aire, sustituir','sustituir',5,12),
    ('MACK_GU813_ALLISON',120,'Dirección','Dirección hidráulica: aceite y filtro, sustituir','sustituir',5,12),
    ('MACK_GU813_ALLISON',130,'Refrigeración','Filtro de refrigerante, sustituir','sustituir',5,12),
    ('MACK_GU813_ALLISON',140,'Motor','Tensor(es) de correa, sustituir','sustituir',10,24),
    ('MACK_GU813_ALLISON',150,'Motor','Válvulas, ajustar (con junta de tapa)','ajustar',10,24),
    ('MACK_GU813_ALLISON',160,'Transmisión','Caja de cambios: aceite y filtro, sustituir (Kit filtros Allison 4500 RDS)','sustituir',10,36),
    ('MACK_GU813_ALLISON',170,'Postratamiento','AdBlue: filtro(s), sustituir','sustituir',15,NULL),
    ('MACK_GU813_ALLISON',180,'Transmisión','Caja de cambios: aceite y filtro, sustituir (Fluido Allison TES 295)','sustituir',20,48),
    ('MACK_GU813_ALLISON',190,'Refrigeración','Refrigerante, sustituir','sustituir',20,48),
    ('MACK_GU813_ALLISON',200,'Análisis','Análisis de aceite de caja y ejes (muestra)','otro',NULL,12),
    ('MACK_GU813_MEC',10,'Motor','Motor: aceite y filtro(s), sustituir','sustituir',1,6),
    ('MACK_GU813_MEC',20,'Análisis','Análisis de aceite de motor (muestra)','otro',1,6),
    ('MACK_GU813_MEC',30,'Chasis','Engrase general','lubricar',1,NULL),
    ('MACK_GU813_MEC',40,'Admisión','Filtro de aire primario, sustituir','sustituir',2,6),
    ('MACK_GU813_MEC',50,'Combustible','Filtro de ventilación del estanque, sustituir','sustituir',2,6),
    ('MACK_GU813_MEC',60,'Cabina','Filtros de cabina y aire acondicionado, sustituir','sustituir',2,6),
    ('MACK_GU813_MEC',70,'Combustible','Filtros de combustible y separador de agua, sustituir','sustituir',2,6),
    ('MACK_GU813_MEC',80,'Transmisión','Caja de cambios: aceite y filtro, sustituir','sustituir',4,12),
    ('MACK_GU813_MEC',90,'Ejes','Diferenciales y reductores: aceite, sustituir','sustituir',4,12),
    ('MACK_GU813_MEC',100,'Admisión','Filtro de aire secundario, sustituir','sustituir',4,12),
    ('MACK_GU813_MEC',110,'Motor','Correa(s), sustituir','sustituir',5,12),
    ('MACK_GU813_MEC',120,'Frenos','Cartucho secador de aire, sustituir','sustituir',5,12),
    ('MACK_GU813_MEC',130,'Dirección','Dirección hidráulica: aceite y filtro, sustituir','sustituir',5,12),
    ('MACK_GU813_MEC',140,'Refrigeración','Filtro de refrigerante, sustituir','sustituir',5,12),
    ('MACK_GU813_MEC',150,'Motor','Tensor(es) de correa, sustituir','sustituir',10,24),
    ('MACK_GU813_MEC',160,'Motor','Válvulas, ajustar (con junta de tapa)','ajustar',10,24),
    ('MACK_GU813_MEC',170,'Postratamiento','AdBlue: filtro(s), sustituir','sustituir',15,NULL),
    ('MACK_GU813_MEC',180,'Refrigeración','Refrigerante, sustituir','sustituir',20,48),
    ('MB_ACCELO',10,'Motor','Motor: aceite y filtro(s), sustituir','sustituir',1,12),
    ('MB_ACCELO',20,'Motor','Válvulas, ajustar (con junta de tapa)','ajustar',1,NULL),
    ('MB_ACCELO',30,'Transmisión','Caja de cambios: aceite y filtro, sustituir','sustituir',1,24),
    ('MB_ACCELO',40,'Ejes','Diferenciales y reductores: aceite, sustituir','sustituir',1,24),
    ('MB_ACCELO',50,'Chasis','Engrase general','lubricar',1,NULL),
    ('MB_ACCELO',60,'Combustible','Filtros de combustible y separador de agua, sustituir','sustituir',1,12),
    ('MB_ACCELO',70,'Análisis','Análisis de aceite de motor (muestra)','otro',2,NULL),
    ('MB_ACCELO',80,'Frenos','Cartucho secador de aire, sustituir','sustituir',2,12),
    ('MB_ACCELO',90,'Rodado','Cubos de rueda delanteros: grasa y retenes, sustituir','sustituir',2,12),
    ('MB_ACCELO',100,'Dirección','Dirección hidráulica: aceite y filtro, sustituir','sustituir',2,NULL),
    ('MB_ACCELO',110,'Embrague','Embrague: líquido de accionamiento, sustituir','sustituir',2,12),
    ('MB_ACCELO',120,'Admisión','Filtro de aire primario, sustituir','sustituir',2,24),
    ('MB_ACCELO',130,'Postratamiento','AdBlue: filtro(s), sustituir','sustituir',4,24),
    ('MB_ACCELO',140,'Cabina','Filtros de cabina y aire acondicionado, sustituir','sustituir',4,12),
    ('MB_ACCELO',150,'Refrigeración','Refrigerante, sustituir','sustituir',8,24),
    ('MB_ACCELO',160,'Motor','Correa(s), sustituir','sustituir',16,NULL),
    ('MB_ACTROS_3336K',10,'Motor','Motor: aceite y filtro(s), sustituir','sustituir',1,12),
    ('MB_ACTROS_3336K',20,'Chasis','Engrase general','lubricar',1,NULL),
    ('MB_ACTROS_3336K',30,'Combustible','Filtros de combustible y separador de agua, sustituir','sustituir',1,12),
    ('MB_ACTROS_3336K',40,'Motor','Válvulas, ajustar (con junta de tapa)','ajustar',2,NULL),
    ('MB_ACTROS_3336K',50,'Postratamiento','AdBlue: filtro(s), sustituir','sustituir',2,24),
    ('MB_ACTROS_3336K',60,'Análisis','Análisis de aceite de motor (muestra)','otro',2,NULL),
    ('MB_ACTROS_3336K',70,'Transmisión','Caja de cambios: aceite y filtro, sustituir','sustituir',2,24),
    ('MB_ACTROS_3336K',80,'Ejes','Diferenciales y reductores: aceite, sustituir','sustituir',2,24),
    ('MB_ACTROS_3336K',90,'Admisión','Filtro de aire primario, sustituir','sustituir',2,24),
    ('MB_ACTROS_3336K',100,'Transmisión','Retardador: aceite y filtro, sustituir (Aceite retardador Voith MB 228.51 SAE 10W-40)','sustituir',2,24),
    ('MB_ACTROS_3336K',110,'Transmisión','Retardador: aceite y filtro, sustituir (Filtro)','sustituir',2,NULL),
    ('MB_ACTROS_3336K',120,'Análisis','Análisis de aceite de caja y ejes (muestra)','otro',4,NULL),
    ('MB_ACTROS_3336K',130,'Frenos','Cartucho secador de aire, sustituir','sustituir',4,12),
    ('MB_ACTROS_3336K',140,'Admisión','Filtro de aire secundario, sustituir','sustituir',4,24),
    ('MB_ACTROS_3336K',150,'Cabina','Filtros de cabina y aire acondicionado, sustituir','sustituir',4,NULL),
    ('MB_ACTROS_3336K',160,'Motor','Correa(s), sustituir','sustituir',8,NULL),
    ('MB_ACTROS_3336K',170,'Motor','Inyectores: sellos al desmontar','sustituir',8,NULL),
    ('MB_ACTROS_3336K',180,'Motor','Tensor(es) de correa, sustituir','sustituir',8,NULL),
    ('MB_ACTROS_3336K',190,'Rodado','Cubos de rueda delanteros: grasa y retenes, sustituir','sustituir',8,12),
    ('MB_ACTROS_3336K',200,'Dirección','Dirección hidráulica: aceite y filtro, sustituir','sustituir',8,NULL),
    ('MB_ACTROS_3336K',210,'Embrague','Embrague: líquido de accionamiento, sustituir','sustituir',8,12),
    ('MB_ACTROS_3336K',220,'Refrigeración','Refrigerante, sustituir','sustituir',16,24),
    ('MB_ACTROS_3341',10,'Motor','Motor: aceite y filtro(s), sustituir','sustituir',1,12),
    ('MB_ACTROS_3341',20,'Chasis','Engrase general','lubricar',1,NULL),
    ('MB_ACTROS_3341',30,'Combustible','Filtros de combustible y separador de agua, sustituir','sustituir',1,12),
    ('MB_ACTROS_3341',40,'Motor','Válvulas, ajustar (con junta de tapa)','ajustar',2,NULL),
    ('MB_ACTROS_3341',50,'Postratamiento','AdBlue: filtro(s), sustituir','sustituir',2,24),
    ('MB_ACTROS_3341',60,'Análisis','Análisis de aceite de motor (muestra)','otro',2,NULL),
    ('MB_ACTROS_3341',70,'Transmisión','Caja de cambios: aceite y filtro, sustituir','sustituir',2,24),
    ('MB_ACTROS_3341',80,'Ejes','Diferenciales y reductores: aceite, sustituir','sustituir',2,24),
    ('MB_ACTROS_3341',90,'Admisión','Filtro de aire primario, sustituir','sustituir',2,24),
    ('MB_ACTROS_3341',100,'Transmisión','Retardador: aceite y filtro, sustituir (Aceite retardador Voith MB 228.51 SAE 10W-40)','sustituir',2,24),
    ('MB_ACTROS_3341',110,'Transmisión','Retardador: aceite y filtro, sustituir (Filtro)','sustituir',2,NULL),
    ('MB_ACTROS_3341',120,'Análisis','Análisis de aceite de caja y ejes (muestra)','otro',4,NULL),
    ('MB_ACTROS_3341',130,'Frenos','Cartucho secador de aire, sustituir','sustituir',4,12),
    ('MB_ACTROS_3341',140,'Admisión','Filtro de aire secundario, sustituir','sustituir',4,24),
    ('MB_ACTROS_3341',150,'Cabina','Filtros de cabina y aire acondicionado, sustituir','sustituir',4,NULL),
    ('MB_ACTROS_3341',160,'Motor','Correa(s), sustituir','sustituir',8,NULL),
    ('MB_ACTROS_3341',170,'Motor','Inyectores: sellos al desmontar','sustituir',8,NULL),
    ('MB_ACTROS_3341',180,'Motor','Tensor(es) de correa, sustituir','sustituir',8,NULL),
    ('MB_ACTROS_3341',190,'Rodado','Cubos de rueda delanteros: grasa y retenes, sustituir','sustituir',8,12),
    ('MB_ACTROS_3341',200,'Dirección','Dirección hidráulica: aceite y filtro, sustituir','sustituir',8,NULL),
    ('MB_ACTROS_3341',210,'Embrague','Embrague: líquido de accionamiento, sustituir','sustituir',8,12),
    ('MB_ACTROS_3341',220,'Refrigeración','Refrigerante, sustituir','sustituir',16,24),
    ('MB_ATEGO',10,'Motor','Motor: aceite y filtro(s), sustituir','sustituir',1,12),
    ('MB_ATEGO',20,'Chasis','Engrase general','lubricar',1,NULL),
    ('MB_ATEGO',30,'Combustible','Filtros de combustible y separador de agua, sustituir','sustituir',1,12),
    ('MB_ATEGO',40,'Motor','Válvulas, ajustar (con junta de tapa)','ajustar',2,NULL),
    ('MB_ATEGO',50,'Análisis','Análisis de aceite de motor (muestra)','otro',2,NULL),
    ('MB_ATEGO',60,'Transmisión','Caja de transferencia: aceite, sustituir','sustituir',2,24),
    ('MB_ATEGO',70,'Frenos','Cartucho secador de aire, sustituir','sustituir',2,12),
    ('MB_ATEGO',80,'Rodado','Cubos de rueda delanteros: grasa y retenes, sustituir','sustituir',2,12),
    ('MB_ATEGO',90,'Ejes','Diferenciales y reductores: aceite, sustituir','sustituir',2,24),
    ('MB_ATEGO',100,'Admisión','Filtro de aire primario, sustituir','sustituir',2,24),
    ('MB_ATEGO',110,'Cabina','Filtros de cabina y aire acondicionado, sustituir','sustituir',2,12),
    ('MB_ATEGO',120,'Postratamiento','AdBlue: filtro(s), sustituir','sustituir',4,24),
    ('MB_ATEGO',130,'Análisis','Análisis de aceite de caja y ejes (muestra)','otro',4,NULL),
    ('MB_ATEGO',140,'Transmisión','Caja de cambios: aceite y filtro, sustituir','sustituir',4,24),
    ('MB_ATEGO',150,'Embrague','Embrague: líquido de accionamiento, sustituir','sustituir',4,12),
    ('MB_ATEGO',160,'Admisión','Filtro de aire secundario, sustituir','sustituir',6,24),
    ('MB_ATEGO',170,'Dirección','Dirección hidráulica: aceite y filtro, sustituir','sustituir',8,NULL),
    ('MB_ATEGO',180,'Refrigeración','Refrigerante, sustituir','sustituir',8,24),
    ('MB_ATEGO',190,'Motor','Correa(s), sustituir','sustituir',16,NULL),
    ('MB_AXOR',10,'Motor','Motor: aceite y filtro(s), sustituir','sustituir',1,12),
    ('MB_AXOR',20,'Chasis','Engrase general','lubricar',1,NULL),
    ('MB_AXOR',30,'Combustible','Filtros de combustible y separador de agua, sustituir','sustituir',1,12),
    ('MB_AXOR',40,'Motor','Válvulas, ajustar (con junta de tapa)','ajustar',2,NULL),
    ('MB_AXOR',50,'Análisis','Análisis de aceite de motor (muestra)','otro',2,NULL),
    ('MB_AXOR',60,'Frenos','Cartucho secador de aire, sustituir','sustituir',2,12),
    ('MB_AXOR',70,'Rodado','Cubos de rueda delanteros: grasa y retenes, sustituir','sustituir',2,12),
    ('MB_AXOR',80,'Ejes','Diferenciales y reductores: aceite, sustituir','sustituir',2,24),
    ('MB_AXOR',90,'Admisión','Filtro de aire primario, sustituir','sustituir',2,24),
    ('MB_AXOR',100,'Cabina','Filtros de cabina y aire acondicionado, sustituir','sustituir',2,12),
    ('MB_AXOR',110,'Postratamiento','AdBlue: filtro(s), sustituir','sustituir',4,24),
    ('MB_AXOR',120,'Análisis','Análisis de aceite de caja y ejes (muestra)','otro',4,NULL),
    ('MB_AXOR',130,'Transmisión','Caja de cambios: aceite y filtro, sustituir','sustituir',4,24),
    ('MB_AXOR',140,'Embrague','Embrague: líquido de accionamiento, sustituir','sustituir',4,12),
    ('MB_AXOR',150,'Admisión','Filtro de aire secundario, sustituir','sustituir',6,24),
    ('MB_AXOR',160,'Dirección','Dirección hidráulica: aceite y filtro, sustituir','sustituir',8,NULL),
    ('MB_AXOR',170,'Refrigeración','Refrigerante, sustituir','sustituir',8,24),
    ('MB_AXOR',180,'Motor','Correa(s), sustituir','sustituir',16,NULL),
    ('MITSU_CANTER',10,'Motor','Motor: aceite y filtro(s), sustituir','sustituir',1,12),
    ('MITSU_CANTER',20,'Chasis','Engrase general','lubricar',1,NULL),
    ('MITSU_CANTER',30,'Insumos','Insumos de taller','otro',1,NULL),
    ('MITSU_CANTER',40,'Análisis','Análisis de aceite de motor (muestra)','otro',2,NULL),
    ('MITSU_CANTER',50,'Admisión','Filtro de aire primario, sustituir','sustituir',2,8),
    ('MITSU_CANTER',60,'Combustible','Filtros de combustible y separador de agua, sustituir','sustituir',2,12),
    ('MITSU_CANTER',70,'Motor','Respiradero del cárter (PCV), sustituir','sustituir',4,24),
    ('MITSU_CANTER',80,'Transmisión','Caja de cambios: aceite y filtro, sustituir','sustituir',4,24),
    ('MITSU_CANTER',90,'Ejes','Diferenciales y reductores: aceite, sustituir','sustituir',4,24),
    ('MITSU_CANTER',100,'Refrigeración','Refrigerante, sustituir','sustituir',5,24),
    ('MITSU_CANTER',110,'Frenos','Cartucho secador de aire, sustituir','sustituir',NULL,12),
    ('MITSU_CANTER',120,'Rodado','Cubos de rueda delanteros: grasa y retenes, sustituir','sustituir',NULL,12),
    ('MITSU_CANTER',130,'Frenos','Líquido de frenos, sustituir','sustituir',NULL,24),
    ('RENAULT_C440',10,'Motor','Motor: aceite y filtro(s), sustituir','sustituir',1,12),
    ('RENAULT_C440',20,'Análisis','Análisis de aceite de motor (muestra)','otro',1,12),
    ('RENAULT_C440',30,'Chasis','Engrase general','lubricar',1,12),
    ('RENAULT_C440',40,'Combustible','Filtros de combustible y separador de agua, sustituir','sustituir',1,12),
    ('RENAULT_C440',50,'Admisión','Filtro de aire primario, sustituir','sustituir',2,12),
    ('RENAULT_C440',60,'Cabina','Filtros de cabina y aire acondicionado, sustituir','sustituir',2,12),
    ('RENAULT_C440',70,'Transmisión','Retardador: aceite y filtro, sustituir','sustituir',3,NULL),
    ('RENAULT_C440',80,'Admisión','Filtro de aire secundario, sustituir','sustituir',4,12),
    ('RENAULT_C440',90,'Postratamiento','AdBlue: filtro(s), sustituir','sustituir',5,12),
    ('RENAULT_C440',100,'Frenos','Cartucho secador de aire, sustituir','sustituir',5,12),
    ('RENAULT_C440',110,'Combustible','Filtro de ventilación del estanque, sustituir','sustituir',5,24),
    ('RENAULT_C440',120,'Motor','Válvulas, ajustar (con junta de tapa)','ajustar',6,12),
    ('RENAULT_C440',130,'Dirección','Dirección hidráulica: aceite y filtro, sustituir','sustituir',6,12),
    ('RENAULT_C440',140,'Análisis','Análisis de aceite de caja y ejes (muestra)','otro',8,36),
    ('RENAULT_C440',150,'Transmisión','Caja de cambios: aceite y filtro, sustituir','sustituir',8,36),
    ('RENAULT_C440',160,'Ejes','Diferenciales y reductores: aceite, sustituir','sustituir',8,36),
    ('RENAULT_C440',170,'Motor','Correas y tensores (kit), sustituir','sustituir',10,24),
    ('RENAULT_C440',180,'Postratamiento','Filtro de partículas DPF: limpieza o canje','otro',15,NULL),
    ('RENAULT_C440',190,'Análisis','Análisis de refrigerante (muestra)','otro',26,36),
    ('RENAULT_C440',200,'Refrigeración','Refrigerante, sustituir','sustituir',26,36),
    ('SCANIA_P450',10,'Motor','Motor: aceite y filtro(s), sustituir','sustituir',1,12),
    ('SCANIA_P450',20,'Análisis','Análisis de aceite de motor (muestra)','otro',1,NULL),
    ('SCANIA_P450',30,'Ejes','Diferenciales y reductores: aceite, sustituir (Aceite reducción de cubo RH731)','sustituir',1,36),
    ('SCANIA_P450',40,'Chasis','Engrase general','lubricar',1,NULL),
    ('SCANIA_P450',50,'Admisión','Filtro de aire primario, sustituir','sustituir',1,24),
    ('SCANIA_P450',60,'Admisión','Filtro de aire secundario, sustituir','sustituir',1,24),
    ('SCANIA_P450',70,'Combustible','Filtros de combustible y separador de agua, sustituir','sustituir',1,12),
    ('SCANIA_P450',80,'Insumos','Insumos de taller','otro',1,NULL),
    ('SCANIA_P450',90,'Ejes','Diferenciales y reductores: aceite, sustituir (Aceite diferencial sin filtro)','sustituir',2,36),
    ('SCANIA_P450',100,'Cabina','Filtros de cabina y aire acondicionado, sustituir (Filtro de aire de cabina NTG)','sustituir',2,12),
    ('SCANIA_P450',110,'Postratamiento','AdBlue: filtro(s), sustituir','sustituir',3,60),
    ('SCANIA_P450',120,'Frenos','Cartucho secador de aire, sustituir','sustituir',3,24),
    ('SCANIA_P450',130,'Embrague','Embrague: líquido de accionamiento, sustituir','sustituir',3,24),
    ('SCANIA_P450',140,'Transmisión','Retardador: aceite y filtro, sustituir','sustituir',3,36),
    ('SCANIA_P450',150,'Análisis','Análisis de aceite de caja y ejes (muestra)','otro',4,36),
    ('SCANIA_P450',160,'Transmisión','Caja de cambios: aceite y filtro, sustituir','sustituir',4,36),
    ('SCANIA_P450',170,'Ejes','Diferenciales y reductores: aceite, sustituir (Aceite diferencial)','sustituir',4,36),
    ('SCANIA_P450',180,'Combustible','Filtro de ventilación del estanque, sustituir','sustituir',4,24),
    ('SCANIA_P450',190,'Dirección','Dirección hidráulica: aceite y filtro, sustituir','sustituir',6,24),
    ('SCANIA_P450',200,'Postratamiento','Filtro de partículas DPF: limpieza o canje','otro',8,NULL),
    ('SCANIA_P450',210,'Motor','Correa(s), sustituir','sustituir',9,24),
    ('SCANIA_P450',220,'Motor','Tensor(es) de correa, sustituir','sustituir',9,24),
    ('SCANIA_P450',230,'Refrigeración','Refrigerante, sustituir','sustituir',22,48),
    ('SCANIA_P450',240,'Cabina','Filtros de cabina y aire acondicionado, sustituir (Kit filtros A)','sustituir',NULL,24),
    ('SCANIA_P450',250,'Equipamiento','Hidráulico de pluma / wet kit: aceite y filtro, sustituir','sustituir',NULL,12),
    ('VOLVO_FMX',10,'Motor','Motor: aceite y filtro(s), sustituir','sustituir',1,12),
    ('VOLVO_FMX',20,'Chasis','Cojinetes suspensión ballestas, lubricar','lubricar',1,NULL),
    ('VOLVO_FMX',30,'Admisión','Filtro de aire primario, sustituir','sustituir',1,NULL),
    ('VOLVO_FMX',40,'Combustible','Filtro de combustible, sustituir','sustituir',1,NULL),
    ('VOLVO_FMX',50,'Combustible','Filtro separador de agua, sustituir','sustituir',1,NULL),
    ('VOLVO_FMX',60,'Combustible','Filtro ventilación estanque de combustible, sustituir','sustituir',1,NULL),
    ('VOLVO_FMX',70,'Análisis','Análisis de aceite de motor (muestra)','otro',2,NULL),
    ('VOLVO_FMX',80,'Postratamiento','Filtro bomba AdBlue, sustituir','sustituir',2,NULL),
    ('VOLVO_FMX',90,'Cabina','Filtro de aire acondicionado, sustituir','sustituir',2,12),
    ('VOLVO_FMX',100,'Motor','Correa del alternador, sustituir','sustituir',3,12),
    ('VOLVO_FMX',110,'Motor','Correa del ventilador, sustituir','sustituir',3,12),
    ('VOLVO_FMX',120,'Frenos','Cartucho secador de aire, sustituir','sustituir',3,12),
    ('VOLVO_FMX',130,'Motor','Tensor correa alternador, sustituir','sustituir',6,24),
    ('VOLVO_FMX',140,'Motor','Tensor correa ventilador, sustituir','sustituir',6,24),
    ('VOLVO_FMX',150,'Motor','Válvulas e inyectores-bomba, ajustar','ajustar',6,24),
    ('VOLVO_FMX',160,'Transmisión','Caja de cambios: aceite y filtro, sustituir','sustituir',6,24),
    ('VOLVO_FMX',170,'Ejes','Reducción de cubo: aceite, sustituir','sustituir',6,12),
    ('VOLVO_FMX',180,'Admisión','Filtro de aire secundario, sustituir','sustituir',18,24),
    ('VOLVO_FMX',190,'Refrigeración','Refrigerante, sustituir','sustituir',20,48),
    ('VOLVO_FMX',200,'Dirección','Dirección hidráulica: aceite y filtro, sustituir','sustituir',NULL,12),
    ('VOLVO_VM',10,'Motor','Motor: aceite y filtro(s), sustituir','sustituir',1,12),
    ('VOLVO_VM',20,'Combustible','Filtro de combustible, sustituir','sustituir',1,NULL),
    ('VOLVO_VM',30,'Combustible','Filtro separador de agua, sustituir','sustituir',1,NULL),
    ('VOLVO_VM',40,'Chasis','Lubricación de puntos según esquema','lubricar',1,NULL),
    ('VOLVO_VM',50,'Análisis','Análisis de aceite de motor (muestra)','otro',2,NULL),
    ('VOLVO_VM',60,'Frenos','Cartucho secador de aire, sustituir','sustituir',3,12),
    ('VOLVO_VM',70,'Cabina','Filtro de aire acondicionado, sustituir','sustituir',3,12),
    ('VOLVO_VM',80,'Admisión','Filtro de aire primario, sustituir','sustituir',3,12),
    ('VOLVO_VM',90,'Motor','Válvulas, ajustar','ajustar',4,24),
    ('VOLVO_VM',100,'Transmisión','Caja de cambios: aceite y filtro, sustituir','sustituir',4,24),
    ('VOLVO_VM',110,'Ejes','Reducción de cubo: aceite, sustituir','sustituir',4,12),
    ('VOLVO_VM',120,'Motor','Correa del ventilador, sustituir','sustituir',7,12),
    ('VOLVO_VM',130,'Motor','Tensor correa ventilador, sustituir','sustituir',7,24),
    ('VOLVO_VM',140,'Motor','Polea loca correa ventilador, sustituir','sustituir',15,NULL),
    ('VOLVO_VM',150,'Refrigeración','Refrigerante, sustituir','sustituir',31,48),
    ('VOLVO_VM',160,'Dirección','Dirección hidráulica: aceite y filtro, sustituir','sustituir',NULL,12);

CREATE TEMP TABLE _rep (grupo TEXT, operacion TEXT, orden INT, n_parte TEXT, descripcion TEXT, cantidad NUMERIC, unidad TEXT,
    cod TEXT, eq TEXT[], condicion TEXT, patentes TEXT[], aplica BOOLEAN, parte BOOLEAN, indicador BOOLEAN, dias INT, nota TEXT, envase NUMERIC) ON COMMIT DROP;
INSERT INTO _rep VALUES
    ('MACK_GU813_ALLISON','Motor: aceite y filtro(s), sustituir',0,'12966804N','Aceite motor Mack EOS-4.5 15W-40 (API CK-4)',38,'L','CLULUBACE067',NULL,NULL,NULL,false,false,false,7,NULL,19),
    ('MACK_GU813_ALLISON','Motor: aceite y filtro(s), sustituir',1,'0223658111I','Filtro aceite flujo pleno',2,'un','REPMOTFIL022',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MACK_GU813_ALLISON','Motor: aceite y filtro(s), sustituir',2,'0221707135I','Filtro aceite by-pass',1,'un','REPMOTFIL021',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MACK_GU813_ALLISON','Análisis de aceite de motor (muestra)',0,NULL,'Análisis de aceite motor (laboratorio)',1,'muestra',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MACK_GU813_ALLISON','Engrase general',0,NULL,'Grasa NLGI 2 EP (chasis, cardanes, pivotes, levas, suspensión)',1.5,'kg','CLUGRAGRA014',NULL,NULL,NULL,false,false,false,7,NULL,16),
    ('MACK_GU813_ALLISON','Filtro de aire primario, sustituir',0,'0225042054I','Filtro aire primario',1,'un','REPMOTFIL215',ARRAY['REPMOTFIL024'],'por indicador',NULL,false,false,true,15,NULL,1),
    ('MACK_GU813_ALLISON','Filtro de ventilación del estanque, sustituir',0,'21743197','Filtro venteo estanque combustible',1,'un',NULL,NULL,'si equipado',NULL,true,true,false,30,NULL,1),
    ('MACK_GU813_ALLISON','Filtros de cabina y aire acondicionado, sustituir',0,'0285151124I','Filtro aire cabina/A-C',1,'un','REPMOTFIL088',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MACK_GU813_ALLISON','Filtros de combustible y separador de agua, sustituir',0,'07RE171321I','Filtro combustible primario',1,'un','REPMOTFIL476',ARRAY['REPMOTFIL214'],NULL,NULL,false,false,false,15,NULL,1),
    ('MACK_GU813_ALLISON','Filtros de combustible y separador de agua, sustituir',1,'0220972295I','Filtro combustible secundario',1,'un','REPMOTFIL023',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MACK_GU813_ALLISON','Filtros de combustible y separador de agua, sustituir',2,'027005-2020V30I','Elemento separador Racor 30 micras',1,'un','REPMOTFIL025',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MACK_GU813_ALLISON','Diferenciales y reductores: aceite, sustituir',0,'12966802N','Aceite diferencial delantero+divisor (18 L) y trasero (15 L) Mack GO-J 80W-90',33,'L','CLULUBACE015',NULL,NULL,NULL,false,false,false,7,NULL,19),
    ('MACK_GU813_ALLISON','Diferenciales y reductores: aceite, sustituir',1,NULL,'Aceite cubos delanteros',1,'L','CLULUBACE015',NULL,'si cubos con aceite',NULL,true,false,false,7,NULL,19),
    ('MACK_GU813_ALLISON','Filtro de aire secundario, sustituir',0,NULL,'Filtro aire secundario (seguridad)',1,'un',NULL,NULL,'si equipado',NULL,true,true,false,30,NULL,1),
    ('MACK_GU813_ALLISON','Correa(s), sustituir',0,'0223961764I','Correa alternador/A-C poly-V',1,'un','REPMOTCOR051',ARRAY['REPMOTCOR036','REPMOTCOR010'],NULL,NULL,false,false,false,15,NULL,1),
    ('MACK_GU813_ALLISON','Correa(s), sustituir',1,'0223961878I','Correa ventilador',1,'un','REPMOTCOV002',ARRAY['REPMOTCOV003','REPMOTCOR009'],NULL,NULL,false,false,false,15,'HHWB-42 usa 0223961875I (REPMOTCOV003)',1),
    ('MACK_GU813_ALLISON','Cartucho secador de aire, sustituir',0,'02CH107796PGN','Cartucho secador AD-9',1,'un','REPMOTFIL126',NULL,'si secador AD-9',NULL,true,false,false,15,NULL,1),
    ('MACK_GU813_ALLISON','Cartucho secador de aire, sustituir',1,'84170-109493I','Cartucho secador AD-IP',1,'un','REPMOTFIL440',NULL,'si secador AD-IP',NULL,true,false,false,15,NULL,1),
    ('MACK_GU813_ALLISON','Dirección hidráulica: aceite y filtro, sustituir',0,'025839-3937557SI','Filtro dirección hidráulica',1,'un','REPMOTFIL089',ARRAY['REPMOTFIL081'],NULL,NULL,false,false,false,15,NULL,1),
    ('MACK_GU813_ALLISON','Dirección hidráulica: aceite y filtro, sustituir',1,NULL,'Fluido dirección ATF (Dexron)',3.8,'L','CLULUBACE083',NULL,NULL,NULL,false,false,false,7,NULL,1),
    ('MACK_GU813_ALLISON','Filtro de refrigerante, sustituir',0,'20539991','Filtro refrigerante',1,'un',NULL,NULL,'si equipado',NULL,true,false,false,30,NULL,1),
    ('MACK_GU813_ALLISON','Tensor(es) de correa, sustituir',0,'0223669027I','Tensor correa alternador',1,'un','REPMOTTCA004',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MACK_GU813_ALLISON','Tensor(es) de correa, sustituir',1,'0221714847I','Tensor correa ventilador',1,'un','REPMOTTCV001',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MACK_GU813_ALLISON','Válvulas, ajustar (con junta de tapa)',0,'0220538793I','Sello tapa válvulas (ajuste válvulas y freno motor)',1,'un','REPCARSTV001',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MACK_GU813_ALLISON','Caja de cambios: aceite y filtro, sustituir (Kit filtros Allison 4500 RDS)',0,'07AT357236I','Kit filtros Allison 4500 RDS (principal + lubricación, alta capacidad)',1,'kit','REPMOTFIL129',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MACK_GU813_ALLISON','AdBlue: filtro(s), sustituir',0,NULL,'Filtro bomba AdBlue (SCR)',1,'un',NULL,NULL,'si equipado con SCR',NULL,true,true,false,30,NULL,1),
    ('MACK_GU813_ALLISON','Caja de cambios: aceite y filtro, sustituir (Fluido Allison TES 295)',0,NULL,'Fluido Allison TES 295 (Cepsa ATF 3000 S)',40,'L','CLULUBACE080',NULL,NULL,NULL,false,false,false,7,NULL,20),
    ('MACK_GU813_ALLISON','Refrigerante, sustituir',0,NULL,'Refrigerante ELC 50/50 (Mobil Delvac Extended Life MP8 o equivalente)',57,'L','CLULUBREF004',NULL,NULL,NULL,false,false,false,7,NULL,20),
    ('MACK_GU813_ALLISON','Análisis de aceite de caja y ejes (muestra)',0,NULL,'Análisis de fluido Allison',1,'muestra',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MACK_GU813_MEC','Motor: aceite y filtro(s), sustituir',0,'12966804N','Aceite motor Mack EOS-4.5 15W-40 (API CK-4)',38,'L','CLULUBACE067',NULL,NULL,NULL,false,false,false,7,NULL,19),
    ('MACK_GU813_MEC','Motor: aceite y filtro(s), sustituir',1,'0223658111I','Filtro aceite flujo pleno',2,'un','REPMOTFIL022',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MACK_GU813_MEC','Motor: aceite y filtro(s), sustituir',2,'0221707135I','Filtro aceite by-pass',1,'un','REPMOTFIL021',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MACK_GU813_MEC','Análisis de aceite de motor (muestra)',0,NULL,'Análisis de aceite motor (laboratorio)',1,'muestra',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MACK_GU813_MEC','Engrase general',0,NULL,'Grasa NLGI 2 EP (chasis, cardanes, pivotes, levas, suspensión)',1.5,'kg','CLUGRAGRA014',NULL,NULL,NULL,false,false,false,7,NULL,16),
    ('MACK_GU813_MEC','Filtro de aire primario, sustituir',0,'0225042054I','Filtro aire primario',1,'un','REPMOTFIL215',ARRAY['REPMOTFIL024'],'por indicador',NULL,false,false,true,15,NULL,1),
    ('MACK_GU813_MEC','Filtro de ventilación del estanque, sustituir',0,'21743197','Filtro venteo estanque combustible',1,'un',NULL,NULL,'si equipado',NULL,true,true,false,30,NULL,1),
    ('MACK_GU813_MEC','Filtros de cabina y aire acondicionado, sustituir',0,'0285151124I','Filtro aire cabina/A-C',1,'un','REPMOTFIL088',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MACK_GU813_MEC','Filtros de combustible y separador de agua, sustituir',0,'07RE171321I','Filtro combustible primario',1,'un','REPMOTFIL476',ARRAY['REPMOTFIL214'],NULL,NULL,false,false,false,15,NULL,1),
    ('MACK_GU813_MEC','Filtros de combustible y separador de agua, sustituir',1,'0220972295I','Filtro combustible secundario',1,'un','REPMOTFIL023',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MACK_GU813_MEC','Filtros de combustible y separador de agua, sustituir',2,'027005-2020V30I','Elemento separador Racor 30 micras',1,'un','REPMOTFIL025',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MACK_GU813_MEC','Caja de cambios: aceite y filtro, sustituir',0,'Mack T310','Aceite caja manual Mack T300 (GO-J / TO-A Plus)',12,'L','CLULUBACE015',NULL,NULL,NULL,false,false,false,7,NULL,19),
    ('MACK_GU813_MEC','Diferenciales y reductores: aceite, sustituir',0,'12966802N','Aceite diferencial delantero+divisor (18 L) y trasero (15 L) Mack GO-J 80W-90',33,'L','CLULUBACE015',NULL,NULL,NULL,false,false,false,7,NULL,19),
    ('MACK_GU813_MEC','Diferenciales y reductores: aceite, sustituir',1,NULL,'Aceite cubos delanteros',1,'L','CLULUBACE015',NULL,'si cubos con aceite',NULL,true,false,false,7,NULL,19),
    ('MACK_GU813_MEC','Filtro de aire secundario, sustituir',0,NULL,'Filtro aire secundario (seguridad)',1,'un',NULL,NULL,'si equipado',NULL,true,true,false,30,NULL,1),
    ('MACK_GU813_MEC','Correa(s), sustituir',0,'0223961764I','Correa alternador/A-C poly-V',1,'un','REPMOTCOR051',ARRAY['REPMOTCOR036','REPMOTCOR010'],NULL,NULL,false,false,false,15,NULL,1),
    ('MACK_GU813_MEC','Correa(s), sustituir',1,'0223961878I','Correa ventilador',1,'un','REPMOTCOV002',ARRAY['REPMOTCOV003','REPMOTCOR009'],NULL,NULL,false,false,false,15,'HHWB-42 usa 0223961875I (REPMOTCOV003)',1),
    ('MACK_GU813_MEC','Cartucho secador de aire, sustituir',0,'02CH107796PGN','Cartucho secador AD-9',1,'un','REPMOTFIL126',NULL,'si secador AD-9',NULL,true,false,false,15,NULL,1),
    ('MACK_GU813_MEC','Cartucho secador de aire, sustituir',1,'84170-109493I','Cartucho secador AD-IP',1,'un','REPMOTFIL440',NULL,'si secador AD-IP',NULL,true,false,false,15,NULL,1),
    ('MACK_GU813_MEC','Dirección hidráulica: aceite y filtro, sustituir',0,'025839-3937557SI','Filtro dirección hidráulica',1,'un','REPMOTFIL089',ARRAY['REPMOTFIL081'],NULL,NULL,false,false,false,15,NULL,1),
    ('MACK_GU813_MEC','Dirección hidráulica: aceite y filtro, sustituir',1,NULL,'Fluido dirección ATF (Dexron)',3.8,'L','CLULUBACE083',NULL,NULL,NULL,false,false,false,7,NULL,1),
    ('MACK_GU813_MEC','Filtro de refrigerante, sustituir',0,'20539991','Filtro refrigerante',1,'un',NULL,NULL,'si equipado',NULL,true,false,false,30,NULL,1),
    ('MACK_GU813_MEC','Tensor(es) de correa, sustituir',0,'0223669027I','Tensor correa alternador',1,'un','REPMOTTCA004',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MACK_GU813_MEC','Tensor(es) de correa, sustituir',1,'0221714847I','Tensor correa ventilador',1,'un','REPMOTTCV001',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MACK_GU813_MEC','Válvulas, ajustar (con junta de tapa)',0,'0220538793I','Sello tapa válvulas (ajuste válvulas y freno motor)',1,'un','REPCARSTV001',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MACK_GU813_MEC','AdBlue: filtro(s), sustituir',0,NULL,'Filtro bomba AdBlue (SCR)',1,'un',NULL,NULL,'si equipado con SCR',NULL,true,true,false,30,NULL,1),
    ('MACK_GU813_MEC','Refrigerante, sustituir',0,NULL,'Refrigerante ELC 50/50 (Mobil Delvac Extended Life MP8 o equivalente)',57,'L','CLULUBREF004',NULL,NULL,NULL,false,false,false,7,NULL,20),
    ('MB_ACCELO','Motor: aceite y filtro(s), sustituir',0,NULL,'Aceite motor MB 228.31 / 228.3 (Kaufmann: 10W-30 semisintético)',15.8,'L','CLULUBMOB003',NULL,NULL,NULL,false,false,false,7,NULL,1),
    ('MB_ACCELO','Motor: aceite y filtro(s), sustituir',1,'A0001801609','Filtro de aceite motor OM 924',1,'un','REPMOTFIL094',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ACCELO','Motor: aceite y filtro(s), sustituir',2,NULL,'Golilla tapón de cárter',1,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ACCELO','Válvulas, ajustar (con junta de tapa)',0,'A9900160021','Junta tapa de válvulas',1,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ACCELO','Válvulas, ajustar (con junta de tapa)',1,'A9060160080','Junta adicional tapa de válvulas',5,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ACCELO','Caja de cambios: aceite y filtro, sustituir',0,NULL,'Aceite caja manual 80W mineral (ZF TE-ML 02B)',4.7,'L',NULL,NULL,'si aceite mineral 80W',NULL,true,false,false,30,NULL,1),
    ('MB_ACCELO','Diferenciales y reductores: aceite, sustituir',0,NULL,'Aceite eje trasero HL2 MB 235.20 80W-90 mineral',6,'L','CLULUBMOB004',NULL,NULL,NULL,false,false,false,7,NULL,1),
    ('MB_ACCELO','Engrase general',0,NULL,'Grasa NLGI 2 engrase general',0.5,'kg',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ACCELO','Filtros de combustible y separador de agua, sustituir',0,'A0000901551','Filtro principal de combustible',1,'un','REPMOTFIL049',ARRAY['REPMOTFIL009'],NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ACCELO','Filtros de combustible y separador de agua, sustituir',1,'A0004779915','Elemento prefiltro separador de agua (racor)',1,'un','REPMOTFIL342',ARRAY['REPMOTFIL419'],NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ACCELO','Análisis de aceite de motor (muestra)',0,NULL,'Análisis de aceite de motor',1,'muestra',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ACCELO','Cartucho secador de aire, sustituir',0,'A0004295795','Cartucho secador de aire',1,'un','REPMOTFIL329',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ACCELO','Cubos de rueda delanteros: grasa y retenes, sustituir',0,NULL,'Grasa cubos rueda delanteros',0.5,'kg',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ACCELO','Cubos de rueda delanteros: grasa y retenes, sustituir',1,'A9799970046','Retén cubo eje delantero',2,'un','REPMOTRET037',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ACCELO','Dirección hidráulica: aceite y filtro, sustituir',0,'A000989880311','Aceite dirección hidráulica MB 236.3 (ZF 8014)',2,'L','CLULUBACE061',ARRAY['CLULUBACE086'],NULL,NULL,false,false,false,7,NULL,1),
    ('MB_ACCELO','Dirección hidráulica: aceite y filtro, sustituir',1,'A0004604783','Filtro depósito dirección',1,'un','REPMOTFIL124',ARRAY['REPMOTFIL131'],'si deposito con filtro recambiable',NULL,true,false,false,15,NULL,1),
    ('MB_ACCELO','Embrague: líquido de accionamiento, sustituir',0,NULL,'Líquido accionamiento embrague DOT 4 (DBL 7760.30)',0.5,'L',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ACCELO','Filtro de aire primario, sustituir',0,'A9795280006','Filtro de aire',1,'un','REPMOTFIL398',ARRAY['REPMOTFIL096'],'por indicador',NULL,false,false,true,15,NULL,1),
    ('MB_ACCELO','AdBlue: filtro(s), sustituir',0,'A0001421089','Filtro unidad de alimentación AdBlue',1,'un','REPMOTFIL343',ARRAY['REPMOTFIL441','REPMOTFIL055'],NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ACCELO','Filtros de cabina y aire acondicionado, sustituir',0,'A0008305618','Filtro antipolen',1,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ACCELO','Refrigerante, sustituir',0,NULL,'Refrigerante MB 325.0/325.5 50/50',16,'L','CLULUBMOB006',NULL,NULL,NULL,false,false,false,7,NULL,1),
    ('MB_ACCELO','Correa(s), sustituir',0,'A9069933996','Correa Poly-V 8PK1370',1,'un','REPMOTCOR057',NULL,'por indicador',NULL,false,false,true,15,NULL,1),
    ('MB_ACTROS_3336K','Motor: aceite y filtro(s), sustituir',0,NULL,'Aceite motor MB 228.3 SAE 15W-40 (Delvac MX/Modern)',36,'L','CLULUBMOB003',NULL,NULL,NULL,false,false,false,7,NULL,1),
    ('MB_ACTROS_3336K','Motor: aceite y filtro(s), sustituir',1,'A5411800009','Filtro de aceite motor',1,'un','REPMOTFIL032',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ACTROS_3336K','Motor: aceite y filtro(s), sustituir',2,NULL,'Anillo/golilla tapón de cárter',1,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ACTROS_3336K','Engrase general',0,NULL,'Grasa EP NLGI 2 engrase general (manguetas, crucetas, ejes de freno, 5a rueda)',1,'kg',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ACTROS_3336K','Filtros de combustible y separador de agua, sustituir',0,'A5410900151','Elemento filtro de combustible principal',1,'un','REPMOTFIL031',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ACTROS_3336K','Filtros de combustible y separador de agua, sustituir',1,'A0004771302','Elemento prefiltro separador de agua (racor)',1,'un','REPMOTFIL033',ARRAY['REPMOTFIL455','REPMOTFIL439'],NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ACTROS_3336K','Válvulas, ajustar (con junta de tapa)',0,'A4570160121','Junta tapa de válvulas (con ajuste de juego de válvulas OM 501 LA)',1,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ACTROS_3336K','AdBlue: filtro(s), sustituir',0,'A0001420289','Filtro de AdBlue',1,'un','REPMOTFIL055',NULL,'solo Euro IV/V con SCR (AdBlue)',NULL,true,false,false,15,NULL,1),
    ('MB_ACTROS_3336K','Análisis de aceite de motor (muestra)',0,NULL,'Análisis de aceite motor (espectrometría)',1,'muestra',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ACTROS_3336K','Caja de cambios: aceite y filtro, sustituir',0,NULL,'Aceite caja G 240-16 MB 235.5 SAE 80W mineral',15,'L',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ACTROS_3336K','Diferenciales y reductores: aceite, sustituir',0,NULL,'Aceite ejes traseros HD7 tándem + árbol de paso MB 235.6 SAE 85W-90 mineral',25,'L','CLULUBMOB004',NULL,NULL,NULL,false,false,false,7,NULL,1),
    ('MB_ACTROS_3336K','Diferenciales y reductores: aceite, sustituir',1,NULL,'Aceite reductores de cubo (planetarios) eje trasero MB 235.6 85W-90',13,'L','CLULUBMOB004',NULL,'solo con cubo reductor',NULL,true,false,false,7,NULL,1),
    ('MB_ACTROS_3336K','Filtro de aire primario, sustituir',0,'A0040943504','Elemento filtro de aire primario',1,'un','REPMOTFIL277',ARRAY['REPMOTFIL035'],NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ACTROS_3336K','Retardador: aceite y filtro, sustituir (Aceite retardador Voith MB 228.51 SAE 10W-40)',0,'Valvoline ProFleet LS 10W-40 / Shell Rim','Aceite retardador Voith MB 228.51 SAE 10W-40',5.9,'L',NULL,NULL,'solo con retardador Voith R115H/HV',NULL,true,false,false,30,NULL,1),
    ('MB_ACTROS_3336K','Retardador: aceite y filtro, sustituir (Filtro)',0,'A0004350413','Filtro / separador de aceite retardador Voith',1,'un','REPMOTFIL424',NULL,'solo con retardador Voith R115HV',NULL,true,false,false,15,NULL,1),
    ('MB_ACTROS_3336K','Análisis de aceite de caja y ejes (muestra)',0,NULL,'Análisis de aceite caja y ejes',2,'muestra',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ACTROS_3336K','Cartucho secador de aire, sustituir',0,'A0004293795','Cartucho secador de aire',1,'un','REPMOTFIL278',ARRAY['REPMOTFIL041'],NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ACTROS_3336K','Filtro de aire secundario, sustituir',0,NULL,'Elemento de seguridad (secundario) filtro de aire',1,'un',NULL,NULL,NULL,NULL,false,true,false,30,NULL,1),
    ('MB_ACTROS_3336K','Filtros de cabina y aire acondicionado, sustituir',0,'A0008301218','Filtro de polvo calefacción/ventilación',1,'un','REPMOTFIL036',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ACTROS_3336K','Correa(s), sustituir',0,'A0019937296','Correa poly-V (2.871 mm)',1,'un','REPMOTCOR058',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ACTROS_3336K','Inyectores: sellos al desmontar',0,NULL,'Juego sellos/anillos para desmontar y montar 6 inyectores OM 501 LA',1,'juego',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ACTROS_3336K','Tensor(es) de correa, sustituir',0,'A5412002570','Tensor de correa',1,'un','REPMOTTCO005',NULL,'por indicador',NULL,false,false,true,15,NULL,1),
    ('MB_ACTROS_3336K','Cubos de rueda delanteros: grasa y retenes, sustituir',0,NULL,'Grasa cubos de rueda delanteros (DBL 6804.50, litio complejo)',1,'kg',NULL,NULL,'excepto cubos con rodamiento compacto',NULL,true,false,false,30,NULL,1),
    ('MB_ACTROS_3336K','Cubos de rueda delanteros: grasa y retenes, sustituir',1,'A9433340115','Retén cubo de rueda delantero',2,'un',NULL,NULL,'excepto cubos con rodamiento compacto',NULL,true,false,false,30,NULL,1),
    ('MB_ACTROS_3336K','Dirección hidráulica: aceite y filtro, sustituir',0,'A0009898803','Aceite dirección MB 236.3',4.5,'L','CLULUBACE061',ARRAY['CLULUBACE086'],NULL,NULL,false,false,false,7,NULL,1),
    ('MB_ACTROS_3336K','Dirección hidráulica: aceite y filtro, sustituir',1,'A0004662804','Filtro de dirección',1,'un','REPMOTFIL124',ARRAY['REPMOTFIL131'],NULL,NULL,false,false,false,15,'También se ha usado A0001842225 (REPMOTFIL131)',1),
    ('MB_ACTROS_3336K','Embrague: líquido de accionamiento, sustituir',0,'A0009890807','Líquido de frenos DOT 4 plus (acoplamiento embrague y mando hidráulico del cambio)',1,'L',NULL,NULL,'solo con DOT 4 plus (tapa depósito negra); no renovar si es Pentosin CHF 11 S (tapa verde)',NULL,true,false,false,30,NULL,1),
    ('MB_ACTROS_3336K','Refrigerante, sustituir',0,NULL,'Refrigerante MB 325.0 50/50 (OM 501 LA)',53,'L','CLULUBREF007',NULL,NULL,NULL,false,false,false,7,NULL,1),
    ('MB_ACTROS_3336K','Refrigerante, sustituir',1,NULL,'Químico limpieza sistema de refrigeración (lavado con cambio)',1,'un',NULL,NULL,NULL,NULL,false,true,false,30,NULL,1),
    ('MB_ACTROS_3341','Motor: aceite y filtro(s), sustituir',0,NULL,'Aceite motor MB 228.3 SAE 15W-40 (Delvac MX/Modern)',36,'L','CLULUBMOB003',NULL,NULL,NULL,false,false,false,7,NULL,1),
    ('MB_ACTROS_3341','Motor: aceite y filtro(s), sustituir',1,'A5411800009','Filtro de aceite motor',1,'un','REPMOTFIL032',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ACTROS_3341','Motor: aceite y filtro(s), sustituir',2,NULL,'Anillo/golilla tapón de cárter',1,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ACTROS_3341','Engrase general',0,NULL,'Grasa EP NLGI 2 engrase general (manguetas, crucetas, ejes de freno, 5a rueda)',1,'kg',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ACTROS_3341','Filtros de combustible y separador de agua, sustituir',0,'A5410900151','Elemento filtro de combustible principal',1,'un','REPMOTFIL031',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ACTROS_3341','Filtros de combustible y separador de agua, sustituir',1,'A0004771302','Elemento prefiltro separador de agua (racor)',1,'un','REPMOTFIL033',ARRAY['REPMOTFIL455','REPMOTFIL439'],NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ACTROS_3341','Válvulas, ajustar (con junta de tapa)',0,'A4570160121','Junta tapa de válvulas (con ajuste de juego de válvulas OM 501 LA)',1,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ACTROS_3341','AdBlue: filtro(s), sustituir',0,'A0001420289','Filtro de AdBlue',1,'un','REPMOTFIL055',NULL,'solo Euro IV/V con SCR (AdBlue)',NULL,true,false,false,15,NULL,1),
    ('MB_ACTROS_3341','Análisis de aceite de motor (muestra)',0,NULL,'Análisis de aceite motor (espectrometría)',1,'muestra',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ACTROS_3341','Caja de cambios: aceite y filtro, sustituir',0,NULL,'Aceite caja G 240-16 MB 235.5 SAE 80W mineral',15,'L',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ACTROS_3341','Diferenciales y reductores: aceite, sustituir',0,NULL,'Aceite ejes traseros HD7 tándem + árbol de paso MB 235.6 SAE 85W-90 mineral',25,'L','CLULUBMOB004',NULL,NULL,NULL,false,false,false,7,NULL,1),
    ('MB_ACTROS_3341','Diferenciales y reductores: aceite, sustituir',1,NULL,'Aceite reductores de cubo (planetarios) eje trasero MB 235.6 85W-90',13,'L','CLULUBMOB004',NULL,'solo con cubo reductor',NULL,true,false,false,7,NULL,1),
    ('MB_ACTROS_3341','Filtro de aire primario, sustituir',0,'A0040942404','Elemento filtro de aire primario',1,'un','REPMOTFIL035',ARRAY['REPMOTFIL277'],NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ACTROS_3341','Retardador: aceite y filtro, sustituir (Aceite retardador Voith MB 228.51 SAE 10W-40)',0,'Valvoline ProFleet LS 10W-40 / Shell Rim','Aceite retardador Voith MB 228.51 SAE 10W-40',5.9,'L',NULL,NULL,'solo con retardador Voith R115H/HV',NULL,true,false,false,30,NULL,1),
    ('MB_ACTROS_3341','Retardador: aceite y filtro, sustituir (Filtro)',0,'A0004350413','Filtro / separador de aceite retardador Voith',1,'un','REPMOTFIL424',NULL,'solo con retardador Voith R115HV',NULL,true,false,false,15,NULL,1),
    ('MB_ACTROS_3341','Análisis de aceite de caja y ejes (muestra)',0,NULL,'Análisis de aceite caja y ejes',2,'muestra',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ACTROS_3341','Cartucho secador de aire, sustituir',0,'A0004293795','Cartucho secador de aire',1,'un','REPMOTFIL278',ARRAY['REPMOTFIL041'],NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ACTROS_3341','Filtro de aire secundario, sustituir',0,'A4760940104','Elemento de seguridad (secundario) filtro de aire',1,'un','REPMOTFIL008',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ACTROS_3341','Filtros de cabina y aire acondicionado, sustituir',0,'A0008301218','Filtro de polvo calefacción/ventilación',1,'un','REPMOTFIL036',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ACTROS_3341','Correa(s), sustituir',0,'A0019937296','Correa poly-V (2.871 mm)',1,'un','REPMOTCOR058',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ACTROS_3341','Inyectores: sellos al desmontar',0,NULL,'Juego sellos/anillos para desmontar y montar 6 inyectores OM 501 LA',1,'juego',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ACTROS_3341','Tensor(es) de correa, sustituir',0,'A5412002570','Tensor de correa',1,'un','REPMOTTCO005',NULL,'por indicador',NULL,false,false,true,15,NULL,1),
    ('MB_ACTROS_3341','Cubos de rueda delanteros: grasa y retenes, sustituir',0,NULL,'Grasa cubos de rueda delanteros (DBL 6804.50, litio complejo)',1,'kg',NULL,NULL,'excepto cubos con rodamiento compacto',NULL,true,false,false,30,NULL,1),
    ('MB_ACTROS_3341','Cubos de rueda delanteros: grasa y retenes, sustituir',1,'A9433340115','Retén cubo de rueda delantero',2,'un',NULL,NULL,'excepto cubos con rodamiento compacto',NULL,true,false,false,30,NULL,1),
    ('MB_ACTROS_3341','Dirección hidráulica: aceite y filtro, sustituir',0,'A0009898803','Aceite dirección MB 236.3',4.5,'L','CLULUBACE061',ARRAY['CLULUBACE086'],NULL,NULL,false,false,false,7,NULL,1),
    ('MB_ACTROS_3341','Dirección hidráulica: aceite y filtro, sustituir',1,'A0004662804','Filtro de dirección',1,'un','REPMOTFIL124',ARRAY['REPMOTFIL131'],NULL,NULL,false,false,false,15,'También se ha usado A0001842225 (REPMOTFIL131)',1),
    ('MB_ACTROS_3341','Embrague: líquido de accionamiento, sustituir',0,'A0009890807','Líquido de frenos DOT 4 plus (acoplamiento embrague y mando hidráulico del cambio)',1,'L',NULL,NULL,'solo con DOT 4 plus (tapa depósito negra); no renovar si es Pentosin CHF 11 S (tapa verde)',NULL,true,false,false,30,NULL,1),
    ('MB_ACTROS_3341','Refrigerante, sustituir',0,NULL,'Refrigerante MB 325.0 50/50 (OM 501 LA)',53,'L','CLULUBREF007',NULL,NULL,NULL,false,false,false,7,NULL,1),
    ('MB_ACTROS_3341','Refrigerante, sustituir',1,NULL,'Químico limpieza sistema de refrigeración (lavado con cambio)',1,'un',NULL,NULL,NULL,NULL,false,true,false,30,NULL,1),
    ('MB_ATEGO','Motor: aceite y filtro(s), sustituir',0,NULL,'Aceite motor MB 228.3 15W-40 (Delvac MX/Modern; Kaufmann recomienda 228.31 10W-30)',29,'L','CLULUBMOB003',NULL,NULL,NULL,false,false,false,7,NULL,1),
    ('MB_ATEGO','Motor: aceite y filtro(s), sustituir',1,'A0001801709','Filtro de aceite motor OM 906/926',1,'un','REPMOTFIL155',ARRAY['REPMOTFIL384','REPMOTFIL050'],NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ATEGO','Motor: aceite y filtro(s), sustituir',2,NULL,'Golilla tapón de cárter',1,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ATEGO','Engrase general',0,NULL,'Grasa NLGI 2 (MB 267.1) engrase general: pivotes, ejes de freno, crucetas, cardan',1,'kg',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ATEGO','Engrase general',1,NULL,'Grasa caja de articulación eje delantero propulsado 4x4',0.3,'kg',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ATEGO','Filtros de combustible y separador de agua, sustituir',0,'A0000901551','Filtro principal de combustible',1,'un','REPMOTFIL049',ARRAY['REPMOTFIL009'],NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ATEGO','Filtros de combustible y separador de agua, sustituir',1,'A9794770015','Elemento prefiltro separador de agua (racor)',1,'un','REPMOTFIL051',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ATEGO','Válvulas, ajustar (con junta de tapa)',0,'A0000160521','Junta tapa de válvulas',1,'un','REPMOTJTV002',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ATEGO','Válvulas, ajustar (con junta de tapa)',1,'A9060160080','Junta adicional tapa de válvulas',7,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ATEGO','Análisis de aceite de motor (muestra)',0,NULL,'Análisis de aceite de motor (espectrometría)',1,'muestra',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ATEGO','Caja de transferencia: aceite, sustituir',0,NULL,'Aceite caja de transferencia VG MB 235.11 75W-90',5,'L','CLULUBACE091',ARRAY['CLULUBACE039','CLULUBACE081','CLULUBACE087'],NULL,NULL,false,false,false,7,NULL,19),
    ('MB_ATEGO','Cartucho secador de aire, sustituir',0,'A4329012231','Cartucho secador de aire',1,'un','REPMOTFIL041',ARRAY['REPMOTFIL278'],NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ATEGO','Cubos de rueda delanteros: grasa y retenes, sustituir',0,NULL,'Grasa cubos de rueda delanteros (cambio y control de rodamientos)',1,'kg',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ATEGO','Cubos de rueda delanteros: grasa y retenes, sustituir',1,'A0069979346','Retén cubo eje delantero',2,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ATEGO','Diferenciales y reductores: aceite, sustituir',0,NULL,'Aceite eje delantero motriz AL3 MB 235.20 80W-90 mineral',6.2,'L','CLULUBMOB004',NULL,'si aceite mineral',NULL,true,false,false,7,NULL,1),
    ('MB_ATEGO','Diferenciales y reductores: aceite, sustituir',1,NULL,'Aceite eje trasero HL4 MB 235.20 80W-90 mineral',12,'L','CLULUBMOB004',NULL,'si aceite mineral',NULL,true,false,false,7,NULL,1),
    ('MB_ATEGO','Filtro de aire primario, sustituir',0,'A0040947404','Filtro de aire primario (elemento)',1,'un','REPMOTFIL157',ARRAY['REPMOTFIL054'],'por indicador',NULL,false,false,true,15,NULL,1),
    ('MB_ATEGO','Filtros de cabina y aire acondicionado, sustituir',0,'A973835024764','Filtro de polvo calefacción/ventilación',1,'un','REPMOTFIL026',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ATEGO','AdBlue: filtro(s), sustituir',0,'A0001420289','Filtro unidad de alimentación AdBlue',1,'un','REPMOTFIL055',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MB_ATEGO','Análisis de aceite de caja y ejes (muestra)',0,NULL,'Análisis de aceite caja y ejes',2,'muestra',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_ATEGO','Caja de cambios: aceite y filtro, sustituir',0,NULL,'Aceite caja manual MB 235.11 75W-90 sintético (Delvac 1 Gear)',9,'L','CLULUBACE091',ARRAY['CLULUBACE039','CLULUBACE081','CLULUBACE087'],'si aceite sintetico 235.11',NULL,true,false,false,7,NULL,19),
    ('MB_ATEGO','Embrague: líquido de accionamiento, sustituir',0,'A000989560509','Líquido accionamiento embrague DOT 4 plus (MB 331.0)',1,'L',NULL,NULL,'solo si embrague con DOT 4 plus (no Pentosin 345.0)',NULL,true,false,false,30,NULL,1),
    ('MB_ATEGO','Filtro de aire secundario, sustituir',0,NULL,'Filtro de aire de seguridad (secundario)',1,'un',NULL,NULL,'si carcasa con elemento de seguridad',NULL,true,true,false,30,NULL,1),
    ('MB_ATEGO','Dirección hidráulica: aceite y filtro, sustituir',0,'A000989880311','Aceite dirección hidráulica MB 236.3',3,'L','CLULUBACE061',ARRAY['CLULUBACE086'],NULL,NULL,false,false,false,7,NULL,1),
    ('MB_ATEGO','Dirección hidráulica: aceite y filtro, sustituir',1,'Tecfil PH346','Filtro depósito dirección hidráulica',1,'un',NULL,NULL,'si deposito con filtro recambiable',NULL,true,false,false,30,NULL,1),
    ('MB_ATEGO','Refrigerante, sustituir',0,NULL,'Refrigerante MB 325.0/325.5 50/50 (-37 C)',27,'L','CLULUBMOB006',NULL,NULL,NULL,false,false,false,7,NULL,1),
    ('MB_ATEGO','Correa(s), sustituir',0,'8PK 1950','Correa Poly-V',1,'un','REPMOTCOR017',NULL,'por indicador',NULL,false,false,true,15,NULL,1),
    ('MB_AXOR','Motor: aceite y filtro(s), sustituir',0,NULL,'Aceite motor MB 228.3 15W-40 (Delvac MX/Modern; Kaufmann recomienda 228.31 10W-30)',29.3,'L','CLULUBMOB003',NULL,NULL,NULL,false,false,false,7,NULL,1),
    ('MB_AXOR','Motor: aceite y filtro(s), sustituir',1,'A0001801709','Filtro de aceite motor OM 906/926',1,'un','REPMOTFIL155',ARRAY['REPMOTFIL384','REPMOTFIL050'],NULL,NULL,false,false,false,15,NULL,1),
    ('MB_AXOR','Motor: aceite y filtro(s), sustituir',2,NULL,'Golilla tapón de cárter',1,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_AXOR','Engrase general',0,NULL,'Grasa NLGI 2 (MB 267.1) engrase general: pivotes, ejes de freno, crucetas, cardan',1,'kg',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_AXOR','Filtros de combustible y separador de agua, sustituir',0,'A0000901551','Filtro principal de combustible',1,'un','REPMOTFIL049',ARRAY['REPMOTFIL009'],NULL,NULL,false,false,false,15,NULL,1),
    ('MB_AXOR','Filtros de combustible y separador de agua, sustituir',1,'A9794770015','Elemento prefiltro separador de agua (racor)',1,'un','REPMOTFIL051',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MB_AXOR','Válvulas, ajustar (con junta de tapa)',0,'A0000160521','Junta tapa de válvulas',1,'un','REPMOTJTV002',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MB_AXOR','Válvulas, ajustar (con junta de tapa)',1,'A9060160080','Junta adicional tapa de válvulas',7,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_AXOR','Análisis de aceite de motor (muestra)',0,NULL,'Análisis de aceite de motor (espectrometría)',1,'muestra',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_AXOR','Cartucho secador de aire, sustituir',0,'A4329012231','Cartucho secador de aire',1,'un','REPMOTFIL041',ARRAY['REPMOTFIL278'],NULL,NULL,false,false,false,15,NULL,1),
    ('MB_AXOR','Cubos de rueda delanteros: grasa y retenes, sustituir',0,NULL,'Grasa cubos de rueda delanteros (cambio y control de rodamientos)',1,'kg',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_AXOR','Cubos de rueda delanteros: grasa y retenes, sustituir',1,'A0069979346','Retén cubo eje delantero',2,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_AXOR','Diferenciales y reductores: aceite, sustituir',0,NULL,'Aceite ejes traseros tándem MB 235.20 80W-90 mineral',24,'L','CLULUBMOB004',NULL,'si aceite mineral',NULL,true,false,false,7,NULL,1),
    ('MB_AXOR','Filtro de aire primario, sustituir',0,'A0040947404','Filtro de aire primario (elemento)',1,'un','REPMOTFIL157',ARRAY['REPMOTFIL054'],'por indicador',NULL,false,false,true,15,NULL,1),
    ('MB_AXOR','Filtros de cabina y aire acondicionado, sustituir',0,'A9408350447','Filtro de polvo calefacción/ventilación',1,'un','REPMOTFIL011',ARRAY['REPMOTFIL159'],NULL,NULL,false,false,false,15,NULL,1),
    ('MB_AXOR','AdBlue: filtro(s), sustituir',0,'A0001420289','Filtro unidad de alimentación AdBlue',1,'un','REPMOTFIL055',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('MB_AXOR','Análisis de aceite de caja y ejes (muestra)',0,NULL,'Análisis de aceite caja y ejes',2,'muestra',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MB_AXOR','Caja de cambios: aceite y filtro, sustituir',0,NULL,'Aceite caja manual MB 235.11 75W-90 sintético',12,'L','CLULUBACE091',ARRAY['CLULUBACE039','CLULUBACE081','CLULUBACE087'],'si aceite sintetico 235.11',NULL,true,false,false,7,NULL,19),
    ('MB_AXOR','Embrague: líquido de accionamiento, sustituir',0,NULL,'Líquido accionamiento embrague DOT 4 plus (MB 331.0)',1,'L',NULL,NULL,'solo si embrague con DOT 4 plus (no Pentosin 345.0)',NULL,true,false,false,30,NULL,1),
    ('MB_AXOR','Filtro de aire secundario, sustituir',0,NULL,'Filtro de aire de seguridad (secundario)',1,'un',NULL,NULL,'si carcasa con elemento de seguridad',NULL,true,true,false,30,NULL,1),
    ('MB_AXOR','Dirección hidráulica: aceite y filtro, sustituir',0,'A000989880311','Aceite dirección hidráulica MB 236.3',3,'L','CLULUBACE061',ARRAY['CLULUBACE086'],NULL,NULL,false,false,false,7,NULL,1),
    ('MB_AXOR','Dirección hidráulica: aceite y filtro, sustituir',1,'A0004604783','Filtro depósito dirección hidráulica',1,'un','REPMOTFIL124',ARRAY['REPMOTFIL131'],'si deposito con filtro recambiable',NULL,true,false,false,15,NULL,1),
    ('MB_AXOR','Refrigerante, sustituir',0,NULL,'Refrigerante MB 325.0/325.5 50/50 (-37 C)',30,'L','CLULUBMOB006',NULL,NULL,NULL,false,false,false,7,NULL,1),
    ('MB_AXOR','Correa(s), sustituir',0,'8PK 1940','Correa Poly-V',1,'un','REPMOTCOR047',NULL,'por indicador',NULL,false,false,true,15,NULL,1),
    ('MITSU_CANTER','Motor: aceite y filtro(s), sustituir',0,NULL,'Aceite motor 15W-40 (Mobil Delvac MX/Modern 15W-40)',10.5,'L','CLULUBMOB003',NULL,NULL,NULL,false,false,false,7,NULL,1),
    ('MITSU_CANTER','Motor: aceite y filtro(s), sustituir',1,'ME228898','Filtro de aceite',1,'un','REPMOTFIL045',ARRAY['REPMOTFIL350'],NULL,NULL,false,false,false,15,NULL,1),
    ('MITSU_CANTER','Motor: aceite y filtro(s), sustituir',2,NULL,'Golilla tapón cárter',1,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MITSU_CANTER','Engrase general',0,NULL,'Grasa chasis NLGI 2 (Lubrax Autolith 2)',0.5,'kg','CLUGRAGRA014',NULL,NULL,NULL,false,false,false,7,NULL,16),
    ('MITSU_CANTER','Insumos de taller',0,NULL,'Insumos de taller (huaipe 1 kg, desengrasante 1 L, absorbente 1 kg, guantes 2 par, bolsa residuos, sticker)',1,'lote',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MITSU_CANTER','Análisis de aceite de motor (muestra)',0,NULL,'Análisis de aceite motor',1,'muestra',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('MITSU_CANTER','Filtro de aire primario, sustituir',0,'ME017246','Filtro de aire',1,'un','REPMOTFIL048',ARRAY['REPMOTFIL348'],NULL,NULL,false,false,false,15,NULL,1),
    ('MITSU_CANTER','Filtros de combustible y separador de agua, sustituir',0,'ME222135','Filtro de combustible',1,'un','REPMOTFIL046',ARRAY['REPMOTFIL349'],NULL,NULL,false,false,false,15,NULL,1),
    ('MITSU_CANTER','Filtros de combustible y separador de agua, sustituir',1,'RC45MB','Filtro separador de agua (racor)',1,'un','REPMOTFIL090',ARRAY['REPMOTFIL351'],NULL,NULL,false,false,false,15,NULL,1),
    ('MITSU_CANTER','Respiradero del cárter (PCV), sustituir',0,'R2839P','Filtro PCV / respiradero del cárter',1,'un',NULL,NULL,'motor 4P10',NULL,true,false,false,30,NULL,1),
    ('MITSU_CANTER','Caja de cambios: aceite y filtro, sustituir',0,NULL,'Aceite caja de cambios (GL-4 80W, Shell Spirax S3 G 80W)',3,'L','CLULUBACE021',NULL,NULL,NULL,false,false,false,7,NULL,19),
    ('MITSU_CANTER','Diferenciales y reductores: aceite, sustituir',0,NULL,'Aceite diferencial 80W-90 GL-5 (Mobilube HD Plus)',5,'L','CLULUBMOB004',NULL,NULL,NULL,false,false,false,7,NULL,1),
    ('MITSU_CANTER','Refrigerante, sustituir',0,NULL,'Refrigerante 50/50 (Mobil Permazone 50 %)',12,'L','CLULUBMOB006',NULL,NULL,NULL,false,false,false,7,NULL,1),
    ('MITSU_CANTER','Cartucho secador de aire, sustituir',0,NULL,'Cartucho secador de aire',1,'un',NULL,NULL,'solo si tiene freno de aire (verificar)',NULL,true,true,false,30,NULL,1),
    ('MITSU_CANTER','Cubos de rueda delanteros: grasa y retenes, sustituir',0,NULL,'Grasa cubos de rueda (reempaque)',1,'kg','CLUGRAGRA014',NULL,NULL,NULL,false,false,false,7,NULL,16),
    ('MITSU_CANTER','Cubos de rueda delanteros: grasa y retenes, sustituir',1,NULL,'Retenes cubos delanteros',2,'un',NULL,NULL,NULL,NULL,false,true,false,30,NULL,1),
    ('MITSU_CANTER','Líquido de frenos, sustituir',0,NULL,'Líquido de frenos DOT 3/4',1,'L',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('RENAULT_C440','Motor: aceite y filtro(s), sustituir',0,'7485135454','Aceite motor RLD-3 10W-30',37,'L','CLULUBACE082',NULL,NULL,NULL,false,false,false,7,NULL,20),
    ('RENAULT_C440','Motor: aceite y filtro(s), sustituir',1,'7420579690','Golilla tapón cárter',1,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('RENAULT_C440','Motor: aceite y filtro(s), sustituir',2,'7423823966','Filtro aceite motor',2,'un',NULL,NULL,'Euro 6',ARRAY['WBFZ-22','WBGD-20','WBGD-30','WCWR-25','WCWR-33','WCWR-35'],false,false,false,30,NULL,1),
    ('RENAULT_C440','Motor: aceite y filtro(s), sustituir',3,'7421561278','Filtro aceite long life',2,'un','REPMOTFIL431',ARRAY['REPMOTFIL461'],'Euro 5',ARRAY['TCJV-15'],false,false,false,15,NULL,1),
    ('RENAULT_C440','Motor: aceite y filtro(s), sustituir',4,'7421561284','Filtro aceite turbo/by-pass',1,'un','REPMOTFIL432',ARRAY['REPMOTFIL461'],'Euro 5',ARRAY['TCJV-15'],false,false,false,15,NULL,1),
    ('RENAULT_C440','Análisis de aceite de motor (muestra)',0,NULL,'Muestra aceite motor',1,'muestra',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('RENAULT_C440','Engrase general',0,'7485136578','Grasa Superol HP2 NLGI 2',1,'kg','CLUGRAGRA014',NULL,NULL,NULL,false,false,false,7,NULL,16),
    ('RENAULT_C440','Filtros de combustible y separador de agua, sustituir',0,'7424000367','Filtro combustible primario',1,'un',NULL,NULL,'Euro 6',ARRAY['WBFZ-22','WBGD-20','WBGD-30','WCWR-25','WCWR-33','WCWR-35'],false,false,false,30,NULL,1),
    ('RENAULT_C440','Filtros de combustible y separador de agua, sustituir',1,'7424137735','Filtro combustible secundario',1,'un',NULL,NULL,'Euro 6',ARRAY['WBFZ-22','WBGD-20','WBGD-30','WCWR-25','WCWR-33','WCWR-35'],false,false,false,30,NULL,1),
    ('RENAULT_C440','Filtros de combustible y separador de agua, sustituir',2,'7421380483','Prefiltro combustible',1,'un','REPMOTFIL434',ARRAY['REPMOTFIL461'],'Euro 5',ARRAY['TCJV-15'],false,false,false,15,NULL,1),
    ('RENAULT_C440','Filtros de combustible y separador de agua, sustituir',3,'287423044513I','Filtro combustible',1,'un','REPMOTFIL452',ARRAY['REPMOTFIL461','REPMOTFIL433'],'Euro 5',ARRAY['TCJV-15'],false,false,false,15,NULL,1),
    ('RENAULT_C440','Filtro de aire primario, sustituir',0,'7421337443','Filtro aire primario',1,'un','REPMOTFIL436',ARRAY['REPMOTFIL468','REPMOTFIL462'],'por indicador',NULL,false,false,true,15,NULL,1),
    ('RENAULT_C440','Filtros de cabina y aire acondicionado, sustituir',0,'7423515403','Filtro A/C cabina',1,'un','REPMOTFIL437',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('RENAULT_C440','Filtros de cabina y aire acondicionado, sustituir',1,'7423515125','Filtro A/C ventilación 2 (calefacción)',1,'un','REPMOTFIL454',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('RENAULT_C440','Filtros de cabina y aire acondicionado, sustituir',2,'7423515423','Filtro A/C ventilación 1',1,'un','REPMOTFIL453',ARRAY['REPMOTFIL463'],NULL,NULL,false,false,false,15,NULL,1),
    ('RENAULT_C440','Retardador: aceite y filtro, sustituir',0,'7485135463','Aceite retardador Voith type C',6,'L',NULL,NULL,'si equipado con retardador',NULL,true,false,false,30,NULL,1),
    ('RENAULT_C440','Filtro de aire secundario, sustituir',0,'287421693757I','Filtro aire secundario',1,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('RENAULT_C440','AdBlue: filtro(s), sustituir',0,'7423825908','Filtro AdBlue principal',1,'un',NULL,NULL,'Euro 6',ARRAY['WBFZ-22','WBGD-20','WBGD-30','WCWR-25','WCWR-33','WCWR-35'],false,false,false,30,NULL,1),
    ('RENAULT_C440','AdBlue: filtro(s), sustituir',1,'7421954674','Prefiltro bomba DEF (azul)',1,'un',NULL,NULL,'Euro 6',ARRAY['WBFZ-22','WBGD-20','WBGD-30','WCWR-25','WCWR-33','WCWR-35'],false,false,false,30,NULL,1),
    ('RENAULT_C440','AdBlue: filtro(s), sustituir',2,'7423251838','Filtro entrada tanque AdBlue',1,'un',NULL,NULL,'Euro 6',ARRAY['WBFZ-22','WBGD-20','WBGD-30','WCWR-25','WCWR-33','WCWR-35'],false,false,false,30,NULL,1),
    ('RENAULT_C440','AdBlue: filtro(s), sustituir',3,'7424111100','Filtro aforador AdBlue',1,'un',NULL,NULL,'Euro 6',ARRAY['WBFZ-22','WBGD-20','WBGD-30','WCWR-25','WCWR-33','WCWR-35'],false,false,false,30,NULL,1),
    ('RENAULT_C440','Cartucho secador de aire, sustituir',0,'7423690621','Filtro depurador APM2 (cartucho secador de aire)',1,'un','REPMOTFIL435',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('RENAULT_C440','Filtro de ventilación del estanque, sustituir',0,'7421743197','Filtro ventilación estanque combustible',2,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('RENAULT_C440','Válvulas, ajustar (con junta de tapa)',0,'7422777560','Junta tapa de válvulas (regulación de válvulas)',1,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('RENAULT_C440','Dirección hidráulica: aceite y filtro, sustituir',0,'7420580233','Filtro dirección hidráulica',1,'un','REPMOTFIL451',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('RENAULT_C440','Dirección hidráulica: aceite y filtro, sustituir',1,'5689502891','Aceite dirección + bomba cabina ATF 97341',5,'L','CLULUBACE083',NULL,NULL,NULL,false,false,false,7,NULL,1),
    ('RENAULT_C440','Análisis de aceite de caja y ejes (muestra)',0,NULL,'Muestra aceite caja',1,'muestra',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('RENAULT_C440','Análisis de aceite de caja y ejes (muestra)',1,NULL,'Muestras aceite diferencial',2,'muestra',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('RENAULT_C440','Caja de cambios: aceite y filtro, sustituir',0,'7424074628','Filtro caja Optidriver AT2612',1,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('RENAULT_C440','Caja de cambios: aceite y filtro, sustituir',1,'7400977005','Junta tórica tapón transmisión',2,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('RENAULT_C440','Caja de cambios: aceite y filtro, sustituir',2,'7485135462','Aceite caja 75W-90 Volvo 97315',17,'L',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('RENAULT_C440','Diferenciales y reductores: aceite, sustituir',0,'7485135457','Aceite puentes traseros 75W-90 Volvo 97312 (Meritor RTH2610B)',46,'L','CLULUBACE039',NULL,NULL,NULL,false,false,false,7,NULL,1),
    ('RENAULT_C440','Diferenciales y reductores: aceite, sustituir',1,'7400949329','Golilla tapón diferenciales',8,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('RENAULT_C440','Correas y tensores (kit), sustituir',0,'7423992455','Kit tensor y correa alternador',1,'kit',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('RENAULT_C440','Correas y tensores (kit), sustituir',1,'7424367169','Kit tensor y correa ventilador',1,'kit',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('RENAULT_C440','Filtro de partículas DPF: limpieza o canje',0,'7485023141','Filtro de partículas DPF (cambio/canje)',1,'un',NULL,NULL,'Euro 6',ARRAY['WBFZ-22','WBGD-20','WBGD-30','WCWR-25','WCWR-33','WCWR-35'],false,false,false,30,NULL,1),
    ('RENAULT_C440','Análisis de refrigerante (muestra)',0,NULL,'Muestra refrigerante',1,'muestra',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('RENAULT_C440','Refrigerante, sustituir',0,'7485164172','Refrigerante RTCS-2 Ready Mix 50 %',58,'L',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('SCANIA_P450','Motor: aceite y filtro(s), sustituir',0,'134144','Aceite motor Scania LDF-3 10W-40 (cambio completo con filtro)',40,'L','CLULUBACE085',NULL,NULL,NULL,false,false,false,7,NULL,20),
    ('SCANIA_P450','Motor: aceite y filtro(s), sustituir',1,'2894256','Kit de mantención XPI DC9/DC13 (filtro aceite + filtro combustible + rotor/kit centrífuga + juntas)',1,'un','REPMOTKIT005',ARRAY['REPMOTKIT003'],NULL,NULL,false,false,false,15,NULL,1),
    ('SCANIA_P450','Motor: aceite y filtro(s), sustituir',2,NULL,'Golilla tapón cárter',1,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('SCANIA_P450','Análisis de aceite de motor (muestra)',0,NULL,'Análisis de aceite motor',1,'muestra',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('SCANIA_P450','Diferenciales y reductores: aceite, sustituir (Aceite reducción de cubo RH731)',0,NULL,'Aceite reducción de cubo RH731 (STO 1:0 / 2:0 A)',10,'L','CLULUBACE091',ARRAY['CLULUBACE039','CLULUBACE081','CLULUBACE087'],'con reducción de cubo RH731',NULL,true,false,false,7,NULL,19),
    ('SCANIA_P450','Engrase general',0,NULL,'Grasa de chasis y cabina NLGI 2 (Lubrax Autolith 2)',0.5,'kg','CLUGRAGRA014',NULL,NULL,NULL,false,false,false,7,NULL,16),
    ('SCANIA_P450','Filtro de aire primario, sustituir',0,'2437388','Filtro de aire primario, toma trasera alta',1,'un','REPMOTFIL442',NULL,'Según toma de aire (trasera o alta); por indicador',NULL,true,false,false,15,NULL,1),
    ('SCANIA_P450','Filtro de aire primario, sustituir',1,'2355128','Filtro de aire primario, toma de aire alta',1,'un','REPMOTFIL458',NULL,'Según toma de aire (trasera o alta); por indicador',NULL,true,false,false,15,NULL,1),
    ('SCANIA_P450','Filtro de aire secundario, sustituir',0,'2437390','Filtro de aire de seguridad, toma trasera alta',1,'un','REPMOTFIL443',NULL,'Según toma de aire (trasera o alta); por indicador',NULL,true,false,false,15,NULL,1),
    ('SCANIA_P450','Filtro de aire secundario, sustituir',1,'2355129','Filtro de aire de seguridad, toma de aire alta',1,'un','REPMOTFIL459',NULL,'Según toma de aire (trasera o alta); por indicador',NULL,true,false,false,15,NULL,1),
    ('SCANIA_P450','Filtros de combustible y separador de agua, sustituir',0,'1873016','Prefiltro / separador de agua (racor) si no viene en el kit',1,'un',NULL,NULL,'solo si 2894256 no trae prefiltro (verificar con Scania Chile)',NULL,true,true,false,30,NULL,1),
    ('SCANIA_P450','Insumos de taller',0,NULL,'Insumos de taller (huaipe 1 kg, desengrasante 1 L, absorbente 1 kg, guantes 2 par, bolsa residuos, sticker, limpiaparabrisas 1 L)',1,'lote',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('SCANIA_P450','Diferenciales y reductores: aceite, sustituir (Aceite diferencial sin filtro)',0,NULL,'Aceite diferencial sin filtro (STO 1:0)',26,'L','CLULUBACE091',ARRAY['CLULUBACE039','CLULUBACE081','CLULUBACE087'],'diferencial sin filtro',NULL,true,false,false,7,NULL,19),
    ('SCANIA_P450','Filtros de cabina y aire acondicionado, sustituir (Filtro de aire de cabina NTG)',0,'2095029','Filtro de aire de cabina NTG',1,'un','REPMOTFIL457',ARRAY['REPMOTFIL444'],NULL,NULL,false,false,false,15,NULL,1),
    ('SCANIA_P450','AdBlue: filtro(s), sustituir',0,'2265672','Filtro AdBlue (SCR)',1,'un',NULL,NULL,'Euro 6 / con SCR',NULL,true,true,false,30,NULL,1),
    ('SCANIA_P450','Cartucho secador de aire, sustituir',0,'2307617','Cartucho secador de aire',1,'un',NULL,NULL,NULL,NULL,false,true,false,30,NULL,1),
    ('SCANIA_P450','Embrague: líquido de accionamiento, sustituir',0,NULL,'Embrague: líquido (DOT 4)',1,'L',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('SCANIA_P450','Retardador: aceite y filtro, sustituir',0,NULL,'Filtro retarder',1,'un',NULL,NULL,'con retarder',NULL,true,true,false,30,NULL,1),
    ('SCANIA_P450','Retardador: aceite y filtro, sustituir',1,NULL,'Aceite retarder (STO 1:0 / ACEA E7 según 00:17-30)',6,'L','CLULUBACE091',ARRAY['CLULUBACE039','CLULUBACE081','CLULUBACE087'],'con retarder',NULL,true,false,false,7,NULL,19),
    ('SCANIA_P450','Análisis de aceite de caja y ejes (muestra)',0,NULL,'Análisis aceite caja y diferencial',2,'muestra',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('SCANIA_P450','Caja de cambios: aceite y filtro, sustituir',0,NULL,'Aceite caja GRS905 (STO 1:0 / STO 2:0 G)',16.5,'L','CLULUBACE091',ARRAY['CLULUBACE039','CLULUBACE081','CLULUBACE087'],NULL,NULL,false,false,false,7,NULL,19),
    ('SCANIA_P450','Caja de cambios: aceite y filtro, sustituir',1,'2002705','Filtro aceite caja de cambios',1,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('SCANIA_P450','Caja de cambios: aceite y filtro, sustituir',2,NULL,'Golilla tapón caja/puente',3,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('SCANIA_P450','Diferenciales y reductores: aceite, sustituir (Aceite diferencial)',0,NULL,'Aceite diferencial / grupo cónico tándem (STO 1:0)',26,'L','CLULUBACE091',ARRAY['CLULUBACE039','CLULUBACE081','CLULUBACE087'],'diferencial con filtro',NULL,true,false,false,7,NULL,19),
    ('SCANIA_P450','Diferenciales y reductores: aceite, sustituir (Aceite diferencial)',1,NULL,'Filtro aceite diferencial',2,'un',NULL,NULL,'diferencial con filtro',NULL,true,true,false,30,NULL,1),
    ('SCANIA_P450','Filtro de ventilación del estanque, sustituir',0,NULL,'Filtro ventilación estanque combustible',1,'un',NULL,NULL,NULL,NULL,false,true,false,30,NULL,1),
    ('SCANIA_P450','Dirección hidráulica: aceite y filtro, sustituir',0,NULL,'Aceite dirección hidráulica ATF',4,'L','CLULUBACE083',NULL,NULL,NULL,false,false,false,7,NULL,1),
    ('SCANIA_P450','Dirección hidráulica: aceite y filtro, sustituir',1,'1733658','Filtro dirección hidráulica',1,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('SCANIA_P450','Filtro de partículas DPF: limpieza o canje',0,NULL,'Limpieza DPF (ceniza)',1,'servicio',NULL,NULL,'Euro 6 con DPF',NULL,true,false,false,30,NULL,1),
    ('SCANIA_P450','Correa(s), sustituir',0,'2447572','Correa poly-V accesorios',1,'un','REPMOTCOR062',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('SCANIA_P450','Tensor(es) de correa, sustituir',0,'2863219','Tensor y rodillos correa',1,'juego','REPMOTTCO012',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('SCANIA_P450','Refrigerante, sustituir',0,'1921956','Refrigerante Scania (premezcla 50 %)',44,'L',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('SCANIA_P450','Filtros de cabina y aire acondicionado, sustituir (Kit filtros A)',0,'2608523','Kit filtros A/C NTG',1,'un','REPMOTKIT006',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('SCANIA_P450','Hidráulico de pluma / wet kit: aceite y filtro, sustituir',0,'Mobil Nuto H46','Aceite hidráulico superestructura (pluma / wet kit) ISO 46',200,'L','CLULUBACE079',NULL,'Con pluma o wet kit',ARRAY['TRSS-13','TRSS-14','TRSS-16'],false,false,false,7,NULL,1),
    ('SCANIA_P450','Hidráulico de pluma / wet kit: aceite y filtro, sustituir',1,NULL,'Filtro hidráulico superestructura',1,'un','REPMOTFIL473',NULL,'Con pluma o wet kit',ARRAY['TRSS-13','TRSS-14','TRSS-16'],false,false,false,15,NULL,1),
    ('VOLVO_FMX','Motor: aceite y filtro(s), sustituir',0,NULL,'Aceite motor VDS-4.5 10W-30',35,'L','CLULUBACE072',ARRAY['CLULUBACE076','CLULUBACE088'],NULL,NULL,false,false,false,7,NULL,19),
    ('VOLVO_FMX','Motor: aceite y filtro(s), sustituir',1,'23658092','Filtro de aceite long life (flujo pleno)',2,'un','REPMOTFIL431',ARRAY['REPMOTFIL461'],NULL,NULL,false,false,false,15,NULL,1),
    ('VOLVO_FMX','Motor: aceite y filtro(s), sustituir',2,'21707132','Filtro de aceite by-pass',1,'un','REPMOTFIL446',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('VOLVO_FMX','Motor: aceite y filtro(s), sustituir',3,'20579690','Junta tapón de cárter',1,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('VOLVO_FMX','Cojinetes suspensión ballestas, lubricar',0,NULL,'Grasa EP NLGI 2 (ballestas, levas de freno, puntos de engrase)',1,'kg','CLUGRAGRA014',NULL,NULL,NULL,false,false,false,7,NULL,16),
    ('VOLVO_FMX','Filtro de aire primario, sustituir',0,'21693755','Filtro de aire primario',1,'un','REPMOTFIL436',ARRAY['REPMOTFIL468','REPMOTFIL462'],NULL,NULL,false,false,false,15,NULL,1),
    ('VOLVO_FMX','Filtro de combustible, sustituir',0,'22480372','Filtro de combustible',1,'un','REPMOTFIL447',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('VOLVO_FMX','Filtro separador de agua, sustituir',0,'23662435','Filtro separador de agua',1,'un','REPMOTFIL448',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('VOLVO_FMX','Filtro ventilación estanque de combustible, sustituir',0,'21743197','Filtro ventilación depósito de combustible (respiradero)',1,'un','REPMOTFIL469',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('VOLVO_FMX','Análisis de aceite de motor (muestra)',0,NULL,'Análisis de aceite motor (muestra)',1,'muestra',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('VOLVO_FMX','Filtro bomba AdBlue, sustituir',0,'20877958','Filtro de la bomba AdBlue',1,'un',NULL,NULL,NULL,NULL,false,true,false,30,NULL,1),
    ('VOLVO_FMX','Filtro de aire acondicionado, sustituir',0,'84425617','Filtro de aire de cabina / climatizador (FM4)',1,'un','REPMOTFIL466',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('VOLVO_FMX','Filtro de aire acondicionado, sustituir',1,'21758906','Filtro de recirculación / polen de cabina',1,'un','REPMOTFIL445',NULL,'Sólo unidades que lo montan',ARRAY['TGGF-56','TGGF-57','TGGF-60'],false,false,false,15,NULL,1),
    ('VOLVO_FMX','Correa del alternador, sustituir',0,'24635977','Correa del alternador',1,'un','REPMOTCOR063',NULL,NULL,NULL,false,false,false,15,'Compradas juntas para FMX (24635977 y 22275091): confirmar cuál es del alternador y cuál del ventilador',1),
    ('VOLVO_FMX','Correa del ventilador, sustituir',0,'22275091','Correa del ventilador',1,'un','REPMOTCOR064',NULL,NULL,NULL,false,false,false,15,'Compradas juntas para FMX (24635977 y 22275091): confirmar cuál es del alternador y cuál del ventilador',1),
    ('VOLVO_FMX','Cartucho secador de aire, sustituir',0,'24623238','Cartucho secador de aire (juego de servicio)',1,'un','REPMOTFIL449',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('VOLVO_FMX','Tensor correa alternador, sustituir',0,NULL,'Tensor de correa del alternador',1,'un',NULL,NULL,NULL,NULL,false,true,false,30,NULL,1),
    ('VOLVO_FMX','Tensor correa ventilador, sustituir',0,NULL,'Tensor de correa del ventilador',1,'un',NULL,NULL,NULL,NULL,false,true,false,30,NULL,1),
    ('VOLVO_FMX','Válvulas e inyectores-bomba, ajustar',0,NULL,'Junta tapa de válvulas (ajuste válvulas e inyectores-bomba)',1,'un',NULL,NULL,'reemplazar solo si se dana al desmontar',NULL,false,true,false,30,NULL,1),
    ('VOLVO_FMX','Caja de cambios: aceite y filtro, sustituir',0,'85136284','Aceite caja I-Shift Volvo 97318 75W-80',16,'L',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('VOLVO_FMX','Caja de cambios: aceite y filtro, sustituir',1,'24283117','Kit filtro de aceite caja I-Shift',1,'un','REPMOTFIL430',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('VOLVO_FMX','Reducción de cubo: aceite, sustituir',0,NULL,'Aceite reducción de cubo y diferenciales 75W-90 sintético (Volvo 97312/97321)',49.5,'L','CLULUBACE091',ARRAY['CLULUBACE039','CLULUBACE081','CLULUBACE087'],NULL,NULL,false,false,false,7,NULL,19),
    ('VOLVO_FMX','Filtro de aire secundario, sustituir',0,NULL,'Filtro de aire secundario (seguridad)',1,'un',NULL,NULL,NULL,NULL,false,true,false,30,NULL,1),
    ('VOLVO_FMX','Refrigerante, sustituir',0,'24754666','Refrigerante Volvo VCS',42,'L',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('VOLVO_FMX','Dirección hidráulica: aceite y filtro, sustituir',0,'20580233','Filtro de dirección hidráulica',1,'un','REPMOTFIL451',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('VOLVO_FMX','Dirección hidráulica: aceite y filtro, sustituir',1,NULL,'Aceite dirección hidráulica ATF',5,'L','CLULUBACE083',NULL,NULL,NULL,false,false,false,7,NULL,1),
    ('VOLVO_VM','Motor: aceite y filtro(s), sustituir',0,NULL,'Aceite motor VDS-4.5 10W-30',25,'L','CLULUBACE072',ARRAY['CLULUBACE076','CLULUBACE088'],NULL,NULL,false,false,false,7,NULL,19),
    ('VOLVO_VM','Motor: aceite y filtro(s), sustituir',1,'24063074','Filtro de aceite',1,'un','REPMOTFIL405',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('VOLVO_VM','Motor: aceite y filtro(s), sustituir',2,'20579690','Junta tapón de cárter',1,'un',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('VOLVO_VM','Filtro de combustible, sustituir',0,'24275477','Filtro de combustible',1,'un','REPMOTFIL407',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('VOLVO_VM','Filtro separador de agua, sustituir',0,'24275463','Filtro separador de agua',1,'un','REPMOTFIL406',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('VOLVO_VM','Lubricación de puntos según esquema',0,NULL,'Grasa EP NLGI 2 (puntos según esquema de lubricación)',1,'kg','CLUGRAGRA014',NULL,NULL,NULL,false,false,false,7,NULL,16),
    ('VOLVO_VM','Análisis de aceite de motor (muestra)',0,NULL,'Análisis de aceite motor (muestra)',1,'muestra',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('VOLVO_VM','Cartucho secador de aire, sustituir',0,'21620181','Cartucho secador de aire',1,'un','REPMOTFIL418',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('VOLVO_VM','Filtro de aire acondicionado, sustituir',0,'85134455','Filtro ventilación de cabina',1,'un','REPMOTFIL404',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('VOLVO_VM','Filtro de aire primario, sustituir',0,'21436535','Filtro de aire primario',1,'un','REPMOTFIL399',NULL,'por indicador',NULL,false,false,true,15,NULL,1),
    ('VOLVO_VM','Válvulas, ajustar',0,NULL,'Junta tapa de válvulas (ajuste de válvulas)',1,'un',NULL,NULL,'reemplazar solo si se dana al desmontar',NULL,false,true,false,30,NULL,1),
    ('VOLVO_VM','Caja de cambios: aceite y filtro, sustituir',0,'85136284','Aceite caja Volvo 97318 75W-80',16,'L',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('VOLVO_VM','Caja de cambios: aceite y filtro, sustituir',1,'24283117','Kit filtro aceite caja (AT2612)',1,'un','REPMOTFIL430',NULL,NULL,NULL,false,false,false,15,NULL,1),
    ('VOLVO_VM','Reducción de cubo: aceite, sustituir',0,NULL,'Aceite reducción de cubo y diferenciales 75W-90 sintético (Volvo 97312/97321)',34,'L','CLULUBACE091',ARRAY['CLULUBACE039','CLULUBACE081','CLULUBACE087'],NULL,NULL,false,false,false,7,NULL,19),
    ('VOLVO_VM','Correa del ventilador, sustituir',0,'22707521','Correa del ventilador',1,'un','REPMOTCOR061',NULL,NULL,NULL,false,false,false,15,'Softland la llama «correa accesorios»: confirmar por VIN',1),
    ('VOLVO_VM','Tensor correa ventilador, sustituir',0,'22307251','Tensor de correa del ventilador',1,'un','REPMOTTCO013',NULL,NULL,NULL,false,false,false,15,'Confirmar por VIN',1),
    ('VOLVO_VM','Polea loca correa ventilador, sustituir',0,NULL,'Polea loca (idler) correa ventilador',1,'un',NULL,NULL,NULL,NULL,false,true,false,30,NULL,1),
    ('VOLVO_VM','Refrigerante, sustituir',0,'24754666','Refrigerante Volvo VCS',30,'L',NULL,NULL,NULL,NULL,false,false,false,30,NULL,1),
    ('VOLVO_VM','Dirección hidráulica: aceite y filtro, sustituir',0,'20580233','Filtro de dirección hidráulica',1,'un',NULL,NULL,NULL,NULL,false,true,false,30,NULL,1);

INSERT INTO programa_servicio (modelo_id, intervalo_horas, fuente, notas)
SELECT mo.id, m.intervalo, m.fuente, 'Programa y repuestos cargados en MIG779 (15-12-2026).'
  FROM _mod m JOIN modelos mo ON mo.nombre = m.modelo
ON CONFLICT (modelo_id) DO NOTHING;

-- Volvo: la operación ya existe → solo se le suma el tope en meses y el sistema.
UPDATE programa_servicio_operacion o
   SET cada_meses = coalesce(o.cada_meses, x.meses), sistema = coalesce(o.sistema, x.sistema), updated_at = NOW()
  FROM _op x JOIN _mod m USING (grupo) JOIN modelos mo ON mo.nombre = m.modelo
 WHERE o.modelo_id = mo.id AND o.operacion = x.operacion AND o.activo;

INSERT INTO programa_servicio_operacion (modelo_id, orden, sistema, operacion, accion, cada_servicios, cada_meses)
SELECT mo.id, x.orden, x.sistema, x.operacion, x.accion, x.cada, x.meses
  FROM _op x JOIN _mod m USING (grupo) JOIN modelos mo ON mo.nombre = m.modelo
 WHERE NOT EXISTS (SELECT 1 FROM programa_servicio_operacion o
                    WHERE o.modelo_id = mo.id AND o.operacion = x.operacion AND o.activo);

INSERT INTO programa_servicio_repuesto (operacion_id, orden, n_parte, descripcion, cantidad, unidad, producto_id,
       cod_softland, cods_equivalentes, condicion, solo_patentes, confirmar_aplica, confirmar_parte, segun_indicador, dias_entrega, nota, contenido_envase)
SELECT o.id, r.orden, r.n_parte, r.descripcion, r.cantidad, r.unidad,
       (SELECT p.id FROM productos p WHERE p.codigo = r.cod LIMIT 1),
       r.cod, r.eq, r.condicion, r.patentes, r.aplica, r.parte, r.indicador, r.dias, r.nota, r.envase
  FROM _rep r JOIN _mod m USING (grupo) JOIN modelos mo ON mo.nombre = m.modelo
  JOIN programa_servicio_operacion o ON o.modelo_id = mo.id AND o.operacion = r.operacion AND o.activo
 WHERE NOT EXISTS (SELECT 1 FROM programa_servicio_repuesto y WHERE y.operacion_id = o.id);

-- ── 6. Todo lo que necesita la proyección, en una lectura ──────────────────
CREATE OR REPLACE FUNCTION public.rpc_preventivo_datos()
 RETURNS JSONB
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_equipos JSONB; v_cambios JSONB; v_ots JSONB; v_regs JSONB; v_compras JSONB; v_al TIMESTAMPTZ;
    -- Precio y proveedor solo para quien compra o aprueba; el resto ve qué y cuándo.
    v_precios BOOLEAN := coalesce(fn_user_rol()::text, '') IN ('administrador','gerencia','subgerente_operaciones',
        'jefe_operaciones','jefe_mantenimiento','planificador','auditor','auditor_calidad');
    v_ids UUID[];  -- camiones con programa que esta persona puede ver
BEGIN
    IF NOT fn_tiene_permiso_modulo('mantenimiento', 'view', ARRAY['administrador','gerencia',
            'subgerente_operaciones','jefe_operaciones','jefe_mantenimiento','supervisor','planificador',
            'tecnico_mantenimiento','auditor','auditor_calidad']::text[]) THEN
        RAISE EXCEPTION 'No autorizado para ver el mantenimiento preventivo.' USING ERRCODE = '42501';
    END IF;

    SELECT array_agg(a.id) INTO v_ids
      FROM activos a JOIN programa_servicio ps ON ps.modelo_id = a.modelo_id
     WHERE NOT fn_usuario_acotado() OR a.faena_id = fn_user_faena_id();

    SELECT coalesce(jsonb_agg(to_jsonb(q)), '[]') INTO v_equipos FROM (
        SELECT e.activo_id, e.patente, e.codigo, e.nombre, e.faena, a.estado::text AS estado,
               a.modelo_id, concat_ws(' ', ma.nombre, mo.nombre) AS modelo,
               ps.intervalo_horas AS intervalo, ps.meses_max, a.anio_fabricacion AS anio,
               e.horometro, e.horas_por_dia, e.horas_30d, e.ultima_lectura,
               e.plan_id, e.proxima_pauta, e.horas_faltan, e.estado_preventiva, e.ot_abierta,
               coalesce(e.ultima_preventiva_fecha::date, pl.f) AS ultima_fecha,
               coalesce(e.ultima_preventiva_horas, pl.h) AS ultima_horas
          FROM v_equipo_horas e
          JOIN activos a ON a.id = e.activo_id
          JOIN programa_servicio ps ON ps.modelo_id = a.modelo_id
          JOIN modelos mo ON mo.id = a.modelo_id
          LEFT JOIN marcas ma ON ma.id = mo.marca_id
          -- Franke lleva sus servicios en la app de faena: planes apagados, pero con su última ejecución.
          LEFT JOIN LATERAL (
              SELECT pm.ultima_ejecucion_fecha::date AS f, pm.ultima_ejecucion_horas AS h
                FROM planes_mantenimiento pm
               WHERE pm.activo_id = a.id AND pm.ultima_ejecucion_horas > 0
                 AND pm.frecuencia_horas = ps.intervalo_horas
               ORDER BY pm.ultima_ejecucion_horas DESC LIMIT 1) pl ON e.plan_id IS NULL
         WHERE e.activo_id = ANY (v_ids)
    ) q;

    WITH cod AS MATERIALIZED (
        SELECT DISTINCT c FROM programa_servicio_repuesto r
         CROSS JOIN LATERAL unnest(array_append(r.cods_equivalentes, r.cod_softland)) c WHERE c IS NOT NULL
    ), cc AS MATERIALIZED (
        SELECT s.codigo, s.activo_id FROM softland_cc s WHERE s.activo_id = ANY (v_ids)
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('a', z.activo_id, 'c', z.cod_prod, 'o', z.o, 'f', z.fecha, 'q', z.q)
                              ORDER BY z.fecha DESC), '[]')
      INTO v_cambios FROM (
        SELECT cc.activo_id, l.cod_prod, 'bodega' AS o, d.fecha, sum(l.cantidad) AS q
          FROM cc JOIN softland_doc d ON d.codi_cc = cc.codigo AND d.tipo = 'S' AND d.fecha > CURRENT_DATE - 1100
          JOIN softland_linea l ON l.tipo = d.tipo AND l.cod_bode = d.cod_bode AND l.nro_int = d.nro_int
          JOIN cod ON cod.c = l.cod_prod
         GROUP BY 1, 2, 4
        UNION ALL
        SELECT cc.activo_id, l.cod_prod, 'compra', oc.fecha_oc, sum(l.cantidad)
          FROM cc JOIN softland_oc_linea l ON l.codi_cc = cc.codigo
          JOIN cod ON cod.c = l.cod_prod
          JOIN softland_oc oc ON oc.num_inter_oc = l.num_inter_oc AND oc.estado = 'AP'
               AND oc.fecha_oc > CURRENT_DATE - 1100
         GROUP BY 1, 2, 4
      ) z;

    SELECT coalesce(jsonb_agg(to_jsonb(q)), '[]') INTO v_ots FROM (
        SELECT DISTINCT ON (o.activo_id, pm.frecuencia_horas)
               o.activo_id, o.folio, o.fecha_termino::date AS fecha, pm.nombre AS pauta, pm.frecuencia_horas AS horas
          FROM ordenes_trabajo o
          JOIN planes_mantenimiento pm ON pm.id = o.plan_mantenimiento_id
         WHERE o.activo_id = ANY (v_ids) AND o.estado = 'cerrada' AND o.fecha_termino IS NOT NULL AND pm.frecuencia_horas IS NOT NULL
         ORDER BY o.activo_id, pm.frecuencia_horas, o.fecha_termino DESC) q;

    SELECT coalesce(jsonb_agg(to_jsonb(q)), '[]') INTO v_regs FROM (
        SELECT r.id, r.activo_id, r.operacion_id, r.fecha, r.horas, r.nota, u.nombre_completo AS quien
          FROM preventiva_operacion_registro r LEFT JOIN usuarios_perfil u ON u.id = r.creado_por
         WHERE r.anulado_at IS NULL AND r.activo_id = ANY (v_ids)) q;

    SELECT coalesce(jsonb_agg(to_jsonb(q)), '[]') INTO v_compras FROM (
        SELECT DISTINCT ON (l.cod_prod) l.cod_prod AS cod, oc.fecha_oc AS fecha, oc.proveedor,
               l.precio_unit AS precio, oc.num_oc AS oc
          FROM softland_oc_linea l JOIN softland_oc oc ON oc.num_inter_oc = l.num_inter_oc
         WHERE v_precios AND oc.estado = 'AP' AND l.precio_unit > 0 AND oc.fecha_oc > CURRENT_DATE - 1100
           AND l.cod_prod IN (SELECT r.cod_softland FROM programa_servicio_repuesto r WHERE r.cod_softland IS NOT NULL)
         ORDER BY l.cod_prod, oc.fecha_oc DESC, oc.num_inter_oc DESC) q;

    SELECT max(fin) INTO v_al FROM softland_sync_log;

    RETURN jsonb_build_object('equipos', v_equipos, 'cambios', v_cambios, 'ots', v_ots,
                              'registros', v_regs, 'compras', v_compras, 'softland_al', v_al, 've_precios', v_precios);
END $function$;

REVOKE ALL ON FUNCTION rpc_preventivo_datos() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION rpc_preventiva_operacion_registrar(UUID, UUID, DATE, NUMERIC, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION rpc_preventiva_operacion_anular(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION rpc_programa_operacion_guardar(UUID, UUID, TEXT, TEXT, INT, TEXT, INT, INT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION rpc_programa_intervalo(UUID, NUMERIC, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_preventivo_datos() TO authenticated;
GRANT EXECUTE ON FUNCTION rpc_preventiva_operacion_registrar(UUID, UUID, DATE, NUMERIC, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION rpc_preventiva_operacion_anular(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION rpc_programa_operacion_guardar(UUID, UUID, TEXT, TEXT, INT, TEXT, INT, INT) TO authenticated;
GRANT EXECUTE ON FUNCTION rpc_programa_intervalo(UUID, NUMERIC, INT) TO authenticated;

-- ── 7. Tabla de registros por operación ────────────────────────────────────
-- Al final: la FK a activos toma un lock que frena sus escrituras (GPS).
CREATE TABLE IF NOT EXISTS preventiva_operacion_registro (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    activo_id    UUID NOT NULL REFERENCES activos(id) ON DELETE CASCADE,
    operacion_id UUID NOT NULL REFERENCES programa_servicio_operacion(id) ON DELETE CASCADE,
    fecha        DATE NOT NULL,
    horas        NUMERIC CHECK (horas >= 0),
    nota         TEXT,
    creado_por   UUID DEFAULT auth.uid(),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    anulado_at   TIMESTAMPTZ,
    anulado_por  UUID
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_prev_op_reg_vigente
    ON preventiva_operacion_registro (activo_id, operacion_id, fecha) WHERE anulado_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_prev_op_reg_operacion ON preventiva_operacion_registro (operacion_id);
ALTER TABLE preventiva_operacion_registro ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON preventiva_operacion_registro FROM anon, authenticated;

-- ── 8. Verificación: aborta si algún modelo quedó sin programa o repuestos ─
DO $$
DECLARE v_falta TEXT;
BEGIN
    SELECT string_agg(m.modelo, ', ') INTO v_falta FROM _mod m
     WHERE NOT EXISTS (SELECT 1 FROM modelos mo
                         JOIN programa_servicio_operacion o ON o.modelo_id = mo.id AND o.activo
                         JOIN programa_servicio_repuesto r ON r.operacion_id = o.id
                        WHERE mo.nombre = m.modelo);
    IF v_falta IS NOT NULL THEN RAISE EXCEPTION 'MIG779: modelos sin repuestos: %', v_falta; END IF;
    IF (SELECT count(*) FROM _rep r WHERE NOT EXISTS (SELECT 1 FROM _op x WHERE x.grupo = r.grupo AND x.operacion = r.operacion)) > 0 THEN
        RAISE EXCEPTION 'MIG779: repuestos sin operación';
    END IF;
END $$;

NOTIFY pgrst, 'reload schema';

SELECT mo.nombre, ps.intervalo_horas, count(DISTINCT o.id) AS operaciones, count(r.id) AS repuestos,
       count(r.producto_id) AS enlazados_bodega
  FROM programa_servicio ps JOIN modelos mo ON mo.id = ps.modelo_id
  JOIN programa_servicio_operacion o ON o.modelo_id = ps.modelo_id AND o.activo
  LEFT JOIN programa_servicio_repuesto r ON r.operacion_id = o.id
 GROUP BY 1, 2 ORDER BY 1;

COMMIT;
