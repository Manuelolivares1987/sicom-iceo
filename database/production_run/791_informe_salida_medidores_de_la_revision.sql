-- ============================================================================
-- MIG791 — El informe de salida guarda los medidores de la revisión
-- ----------------------------------------------------------------------------
-- fn_informe_salida_arriendo leía activos.kilometraje_actual/horas_uso_actual:
-- el equipo seguía andando y el informe ya emitido cambiaba de número, también
-- para el cliente que lo abre por enlace. Ahora el km y las horas se guardan en
-- la auditoría al resolverla y no cambian más.
-- Aditiva: dos columnas, un trigger y la función del informe (misma definición
-- de producción, solo cambian esos dos campos). No toca activos ni el GPS.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.auditorias_calidad
    ADD COLUMN IF NOT EXISTS kilometraje_revision numeric(12,1),
    ADD COLUMN IF NOT EXISTS horas_revision       numeric(12,1);

COMMENT ON COLUMN public.auditorias_calidad.kilometraje_revision IS
    'MIG791: kilometraje al resolver la auditoría; es el que muestra el informe de salida.';
COMMENT ON COLUMN public.auditorias_calidad.horas_revision IS
    'MIG791: horómetro al resolver la auditoría; es el que muestra el informe de salida.';

CREATE OR REPLACE FUNCTION public.fn_auditoria_guarda_medidores()
 RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
    SELECT COALESCE(NEW.kilometraje_revision, a.kilometraje_actual),
           COALESCE(NEW.horas_revision, a.horas_uso_actual)
      INTO NEW.kilometraje_revision, NEW.horas_revision
      FROM activos a WHERE a.id = NEW.activo_id;
    RETURN NEW;
END $function$;

REVOKE ALL ON FUNCTION public.fn_auditoria_guarda_medidores() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_auditoria_guarda_medidores ON public.auditorias_calidad;
CREATE TRIGGER trg_auditoria_guarda_medidores
    BEFORE UPDATE OF resultado ON public.auditorias_calidad
    FOR EACH ROW
    WHEN (OLD.resultado = 'pendiente' AND NEW.resultado <> 'pendiente')
    EXECUTE FUNCTION public.fn_auditoria_guarda_medidores();

-- Único informe emitido antes de esta migración: lectura del tablero durante la
-- revisión, confirmada por Operaciones (el equipo viajó después).
UPDATE public.auditorias_calidad
   SET kilometraje_revision = 139433, horas_revision = 7895
 WHERE id = 'cf391e1a-d7fe-49d5-88f8-a759aa3c39ac'
   AND kilometraje_revision IS NULL AND horas_revision IS NULL;

CREATE OR REPLACE FUNCTION public.fn_informe_salida_arriendo(p_auditoria_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_out JSONB;
BEGIN
    SELECT jsonb_build_object(
        'auditoria_id', ac.id,
        'folio',        ac.folio,
        'resultado',    ac.resultado,
        'fecha',        COALESCE(ac.fecha_auditoria, ac.created_at),
        'vigente_hasta', ac.vigente_hasta,
        'dias_vigencia', ac.dias_vigencia,
        'observaciones', ac.observaciones,
        'motivo_rechazo', ac.motivo_rechazo,
        'puntaje',      ac.puntaje,
        'calidad_tecnica_ok', ac.calidad_tecnica_ok,
        'documentacion_ok',   ac.documentacion_ok,
        'auditor', jsonb_build_object(
            'nombre', ua.nombre_completo,
            'firma_url', ac.firma_auditor_url),
        'equipo', jsonb_build_object(
            'id', a.id, 'patente', a.patente, 'codigo', a.codigo, 'nombre', a.nombre,
            'tipo', a.tipo, 'tipo_equipamiento', a.tipo_equipamiento,
            'marca', ma.nombre, 'modelo', mo.nombre, 'anio', a.anio_fabricacion,
            -- [MIG791] los de la revisión, no los de hoy
            'kilometraje', COALESCE(ac.kilometraje_revision, a.kilometraje_actual),
            'horas_uso', COALESCE(ac.horas_revision, a.horas_uso_actual),
            'cliente', c.cliente, 'contrato', c.codigo, 'faena', f.nombre),
        'resumen', jsonb_build_object(
            'total', ac.items_total, 'ok', ac.items_ok,
            'no_ok', ac.items_no_ok, 'na', ac.items_na),
        'bloques', COALESCE((
            SELECT jsonb_agg(b ORDER BY b->>'orden')
              FROM (
                SELECT jsonb_build_object(
                        'bloque', COALESCE(i.bloque,'Sin bloque'),
                        'orden',  lpad(COALESCE(i.bloque_orden,99)::text,3,'0'),
                        'categoria', i.categoria,
                        'items', jsonb_agg(jsonb_build_object(
                            'descripcion', i.descripcion,
                            'resultado',   i.resultado,
                            'observacion', i.observacion,
                            'foto_url',    i.foto_url,
                            'mediciones',  i.mediciones,  -- [MIG778]
                            'critico',     i.critico,
                            'aplica_tipo', i.aplica_tipo) ORDER BY i.orden)) AS b
                  FROM auditoria_calidad_items i
                 WHERE i.auditoria_id = ac.id
                 GROUP BY COALESCE(i.bloque,'Sin bloque'), i.bloque_orden, i.categoria
              ) x), '[]'::jsonb),
        'hallazgos', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                    'descripcion', i.descripcion, 'observacion', i.observacion,
                    'foto_url', i.foto_url, 'critico', i.critico,
                    'bloque', i.bloque) ORDER BY i.critico DESC, i.orden)
              FROM auditoria_calidad_items i
             WHERE i.auditoria_id = ac.id AND i.resultado = 'no_ok'), '[]'::jsonb),
        'pendientes', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                    'descripcion', d.descripcion, 'sistema', d.sistema,
                    'severidad', d.severidad, 'diferible', d.diferible,
                    'plazo', d.plazo_fecha_limite, 'estado', d.estado)
                   ORDER BY d.plazo_fecha_limite NULLS LAST)
              FROM items_diferidos d
             WHERE d.activo_id = ac.activo_id AND d.estado = 'pendiente'), '[]'::jsonb),
        'documentos', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                    'tipo', ce.tipo, 'numero', ce.numero_certificado,
                    'entidad', ce.entidad_certificadora,
                    'vence', ce.fecha_vencimiento, 'estado', ce.estado,
                    'bloqueante', ce.bloqueante)
                   ORDER BY ce.fecha_vencimiento NULLS LAST)
              FROM certificaciones ce
             WHERE ce.activo_id = ac.activo_id), '[]'::jsonb)
    )
    INTO v_out
    FROM auditorias_calidad ac
    JOIN activos a            ON a.id = ac.activo_id
    LEFT JOIN modelos mo      ON mo.id = a.modelo_id
    LEFT JOIN marcas ma       ON ma.id = mo.marca_id
    LEFT JOIN contratos c     ON c.id = a.contrato_id
    LEFT JOIN faenas f        ON f.id = a.faena_id
    LEFT JOIN usuarios_perfil ua ON ua.id = COALESCE(ac.auditor_id, ac.iniciada_por)
    WHERE ac.id = p_auditoria_id;

    IF v_out IS NULL THEN RAISE EXCEPTION 'La auditoría no existe.'; END IF;
    RETURN v_out;
END;
$function$;

COMMIT;

NOTIFY pgrst, 'reload schema';
