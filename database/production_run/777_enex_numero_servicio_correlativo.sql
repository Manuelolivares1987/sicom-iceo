-- ============================================================================
-- SICOM-ICEO | 777 — ENEX: número único correlativo por servicio
-- ============================================================================
-- Manuel (10-12-2026): «toda calibración y mantenimiento genere un número único
-- correlativo, de más de 5 dígitos». Decidido: todas las faenas ENEX
-- (Centinela, Lomas Bayas, Spence) comparten la serie; una serie por tipo con
-- prefijo: CAL-100001 (calibración), MAN-100001 (mantención) y OC-100001
-- (obra civil). Los ya registrados se numeran por fecha de ejecución.
--
-- Cómo se asigna:
--   · Lo pone el SERVIDOR cuando la ejecución se CREA (AFTER INSERT). La app
--     guarda avance muchas veces sobre la misma fila (UPSERT): un BEFORE
--     INSERT gastaría un número en cada guardado aunque terminara en UPDATE.
--     El AFTER INSERT de fila solo corre si la fila se insertó de verdad.
--   · Contador en tabla con bloqueo de fila (no secuencia): dentro de la
--     transacción, así un rollback no deja saltos. Varios teléfonos que cierran
--     sin señal a la vez reciben números distintos al sincronizar.
--   · Inmutable: una vez asignado no se cambia ni se borra.
-- destructivo-ok: UPDATE intencional que numera las ejecuciones existentes.
-- ============================================================================

ALTER TABLE enex_ejecuciones ADD COLUMN IF NOT EXISTS numero_servicio text;
CREATE UNIQUE INDEX IF NOT EXISTS uq_enex_ejecuciones_numero_servicio
  ON enex_ejecuciones (numero_servicio) WHERE numero_servicio IS NOT NULL;

CREATE TABLE IF NOT EXISTS enex_correlativos (
  prefijo text PRIMARY KEY,
  ultimo  bigint NOT NULL
);
ALTER TABLE enex_correlativos ENABLE ROW LEVEL SECURITY;   -- solo funciones SECURITY DEFINER
REVOKE ALL ON enex_correlativos FROM PUBLIC, anon, authenticated;
INSERT INTO enex_correlativos (prefijo, ultimo) VALUES ('CAL', 100000), ('MAN', 100000), ('OC', 100000)
ON CONFLICT (prefijo) DO NOTHING;

CREATE OR REPLACE FUNCTION fn_enex_prefijo_servicio(p_tipo text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_tipo WHEN 'calibracion' THEN 'CAL' WHEN 'obra_civil' THEN 'OC' ELSE 'MAN' END
$$;

CREATE OR REPLACE FUNCTION fn_enex_siguiente_numero(p_prefijo text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v bigint;
BEGIN
  UPDATE enex_correlativos SET ultimo = ultimo + 1 WHERE prefijo = p_prefijo RETURNING ultimo INTO v;
  IF v IS NULL THEN
    INSERT INTO enex_correlativos (prefijo, ultimo) VALUES (p_prefijo, 100001) RETURNING ultimo INTO v;
  END IF;
  RETURN p_prefijo || '-' || v::text;
END $$;
REVOKE ALL ON FUNCTION fn_enex_siguiente_numero(text) FROM PUBLIC, anon, authenticated;

-- Asigna al crear la ejecución.
CREATE OR REPLACE FUNCTION fn_enex_numero_al_crear()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_tipo text;
BEGIN
  IF NEW.numero_servicio IS NULL THEN
    SELECT tipo_servicio INTO v_tipo FROM enex_programaciones WHERE id = NEW.programacion_id;
    UPDATE enex_ejecuciones
       SET numero_servicio = fn_enex_siguiente_numero(fn_enex_prefijo_servicio(v_tipo))
     WHERE id = NEW.id AND numero_servicio IS NULL;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS tg_enex_numero_al_crear ON enex_ejecuciones;
CREATE TRIGGER tg_enex_numero_al_crear AFTER INSERT ON enex_ejecuciones
  FOR EACH ROW EXECUTE FUNCTION fn_enex_numero_al_crear();

-- Inmutable: una vez asignado, nadie lo cambia ni lo borra.
CREATE OR REPLACE FUNCTION fn_enex_numero_inmutable()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.numero_servicio IS NOT NULL THEN NEW.numero_servicio := OLD.numero_servicio; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS tg_enex_numero_inmutable ON enex_ejecuciones;
CREATE TRIGGER tg_enex_numero_inmutable BEFORE UPDATE ON enex_ejecuciones
  FOR EACH ROW EXECUTE FUNCTION fn_enex_numero_inmutable();

-- Históricos: por fecha de ejecución (y hora de registro), una serie por tipo.
DO $$
DECLARE r RECORD; n int := 0;
BEGIN
  FOR r IN
    SELECT e.id, p.tipo_servicio
      FROM enex_ejecuciones e JOIN enex_programaciones p ON p.id = e.programacion_id
     WHERE e.numero_servicio IS NULL
     ORDER BY COALESCE(e.fecha_ejecucion, e.created_at::date), e.created_at, e.id
  LOOP
    UPDATE enex_ejecuciones SET numero_servicio = fn_enex_siguiente_numero(fn_enex_prefijo_servicio(r.tipo_servicio))
     WHERE id = r.id;
    n := n + 1;
  END LOOP;
  RAISE NOTICE 'Ejecuciones numeradas: %', n;
END $$;

-- Vistas: la columna va al final (CREATE OR REPLACE solo permite agregar al final).
CREATE OR REPLACE VIEW v_enex_panel_mensual AS
 SELECT p.id AS programacion_id, p.periodo_anio, p.periodo_mes, p.tipo_servicio, p.fecha_programada,
    p.observacion AS prog_observacion, i.id AS instalacion_id, i.nombre AS instalacion, i.tipo AS instalacion_tipo,
    i.codigo AS instalacion_codigo, i.linea, i.patente, f.id AS faena_id, f.codigo AS faena_codigo, f.nombre AS faena,
    e.id AS ejecucion_id, e.estado, e.fecha_ejecucion, e.ot_numero, e.ejecutor, e.observacion AS ejec_observacion,
    e.evidencia_urls, e.firma_mandante_url, e.firmante_mandante_nombre, e.firmante_mandante_at,
    e.firma_mandante_url IS NOT NULL AS cumplida, e.informe_pdf_url, e.firma_tecnico_url IS NOT NULL AS firma_tecnico_lista,
    e.tecnico_nombre, i.es_comodin, i.creada_en_terreno, p.origen, p.por_reprogramar_at, p.por_reprogramar_motivo,
    ct.id AS cambio_tarea_id, ct.destino AS cambio_destino, ct.fecha AS cambio_fecha, ct.solicitante_esm AS cambio_solicitante,
    ct.motivo AS cambio_motivo, ct.nueva_fecha AS cambio_nueva_fecha, ct.adc_nombre AS cambio_adc_nombre,
    ct.adc_autorizacion_url AS cambio_adc_url, ct.evidencia_url AS cambio_evidencia_url,
    ct.destino = 'justificada_adc'::text AS justificada, p.cambio_tarea_id AS reemplaza_cambio_id,
    ri.nombre AS reemplaza_instalacion, rp.tipo_servicio AS reemplaza_tipo_servicio, f.trimestre_ancla AS faena_trimestre_ancla,
    e.numero_servicio
   FROM enex_programaciones p
     JOIN enex_instalaciones i ON i.id = p.instalacion_id
     JOIN enex_faenas f ON f.id = i.faena_id
     LEFT JOIN enex_ejecuciones e ON e.programacion_id = p.id
     LEFT JOIN enex_cambios_tarea ct ON ct.programacion_id = p.id
     LEFT JOIN enex_cambios_tarea rc ON rc.id = p.cambio_tarea_id
     LEFT JOIN enex_programaciones rp ON rp.id = rc.programacion_id
     LEFT JOIN enex_instalaciones ri ON ri.id = rp.instalacion_id;

CREATE OR REPLACE VIEW v_enex_terreno_pendientes AS
 SELECT pr.id AS programacion_id, pr.periodo_anio, pr.periodo_mes, pr.tipo_servicio, pr.fecha_programada,
    i.id AS instalacion_id, i.nombre AS instalacion, i.tipo AS instalacion_tipo, i.patente, i.linea,
    f.id AS faena_id, f.codigo AS faena_codigo, f.nombre AS faena,
    fn_enex_pauta_de_programacion(pr.id) AS pauta_id,
    ( SELECT p.nombre FROM enex_pautas p WHERE p.id = fn_enex_pauta_de_programacion(pr.id)) AS pauta_nombre,
    ( SELECT p.es_borrador FROM enex_pautas p WHERE p.id = fn_enex_pauta_de_programacion(pr.id)) AS pauta_borrador,
    ( SELECT count(*) AS count FROM enex_pauta_items it
       WHERE it.pauta_id = fn_enex_pauta_de_programacion(pr.id) AND it.activo) AS pauta_items,
    e.id AS ejecucion_id, e.estado, e.firma_mandante_url, e.firma_mandante_url IS NOT NULL AS cumplida,
    pr.tipo_servicio <> 'obra_civil'::text AND (EXISTS ( SELECT 1
           FROM enex_ejecuciones e2 JOIN enex_programaciones p2 ON p2.id = e2.programacion_id
          WHERE p2.instalacion_id = pr.instalacion_id AND p2.tipo_servicio = pr.tipo_servicio AND p2.id <> pr.id
            AND (e2.estado = ANY (ARRAY['ejecutada'::text, 'cumplida'::text])) AND e2.fecha_ejecucion IS NOT NULL
            AND fn_enex_trimestre_key(e2.fecha_ejecucion, f.trimestre_ancla::integer)
              = fn_enex_trimestre_key(COALESCE(pr.fecha_programada, make_date(pr.periodo_anio, pr.periodo_mes, 15)), f.trimestre_ancla::integer)
            AND NOT i.es_comodin)) AS es_recobro,
    i.es_comodin, pr.origen, pr.por_reprogramar_at, pr.por_reprogramar_motivo,
    e.numero_servicio
   FROM enex_programaciones pr
     JOIN enex_instalaciones i ON i.id = pr.instalacion_id
     JOIN enex_faenas f ON f.id = i.faena_id
     LEFT JOIN enex_ejecuciones e ON e.programacion_id = pr.id;

DO $$ BEGIN RAISE NOTICE 'MIG777 OK: número correlativo de servicio ENEX'; END $$;
