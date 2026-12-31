-- APLICADA en producción el 31-12-2026, antes de publicar la app que la usa.
-- Inicio Seguro saltado tras un cambio de tarea (Manuel, 31-12-2026): con motivo
-- y sin visto bueno. Guarda el motivo, quién lo hizo y la hora. Solo agrega.
BEGIN;

CREATE TABLE IF NOT EXISTS enex_inicio_seguro_omitido (
    id              uuid PRIMARY KEY,          -- lo genera el teléfono (reintento sin duplicar)
    programacion_id uuid NOT NULL,             -- sin FK: si se borra el servicio, el registro queda
    motivo          text NOT NULL CHECK (length(btrim(motivo)) >= 10),
    omitido_por     uuid NOT NULL REFERENCES auth.users(id),
    omitido_at      timestamptz NOT NULL,      -- hora del teléfono, también sin señal
    recibido_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_enex_inicio_seguro_omitido_prog ON enex_inicio_seguro_omitido (programacion_id);

ALTER TABLE enex_inicio_seguro_omitido ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON enex_inicio_seguro_omitido FROM PUBLIC, anon, authenticated;
GRANT SELECT ON enex_inicio_seguro_omitido TO authenticated;
DROP POLICY IF EXISTS enex_inicio_seguro_omitido_leer ON enex_inicio_seguro_omitido;
CREATE POLICY enex_inicio_seguro_omitido_leer ON enex_inicio_seguro_omitido FOR SELECT TO authenticated
    USING (fn_enex_puede_ejecutar() OR fn_prevencion_personal_puede_ver() OR fn_inicio_seguro_es_aprobador());

CREATE OR REPLACE FUNCTION rpc_inicio_seguro_omitir(p_id uuid, p_programacion_id uuid, p_motivo text, p_omitido_at timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NOT fn_enex_puede_ejecutar() THEN RAISE EXCEPTION 'Sin permiso.' USING ERRCODE = '42501'; END IF;
    IF length(btrim(coalesce(p_motivo, ''))) < 10 THEN RAISE EXCEPTION 'Falta el motivo para saltar el inicio seguro.'; END IF;
    INSERT INTO enex_inicio_seguro_omitido (id, programacion_id, motivo, omitido_por, omitido_at)
    VALUES (p_id, p_programacion_id, btrim(p_motivo), auth.uid(), least(coalesce(p_omitido_at, now()), now()))
    ON CONFLICT (id) DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION rpc_inicio_seguro_omitir(uuid, uuid, text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_inicio_seguro_omitir(uuid, uuid, text, timestamptz) TO authenticated;

COMMIT;
