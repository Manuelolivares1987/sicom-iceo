-- ============================================================================
-- [MIG794] Descripción de Softland junto al código en el preventivo
-- ----------------------------------------------------------------------------
-- El programa guarda solo el código. La descripción de Softland trae los
-- códigos alternativos y los «NO USAR = …», y viene en dos campos de 60
-- caracteres (DesProd y DesProd2): el segundo no se copiaba.
-- 1. softland_producto: maestro de productos, lo carga softland-sync.ps1.
-- 2. rpc_preventivo_descripciones: código → descripción, solo de los códigos
--    del programa, para los mismos cargos que ven rpc_preventivo_datos.
-- Aditivo: no cambia ninguna tabla ni función existente.
-- Vuelta atrás: DROP de las dos funciones y de la tabla.
-- ============================================================================

CREATE TABLE IF NOT EXISTS softland_producto (
    cod_prod        TEXT PRIMARY KEY,
    descripcion     TEXT NOT NULL,
    actualizado_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE softland_producto IS 'Maestro de productos de Softland (iw_tprod): DesProd + DesProd2, sin recortar. MIG794.';

-- Nadie la lee directo desde la aplicación: solo las RPC.
ALTER TABLE softland_producto ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON softland_producto FROM anon, authenticated;

-- p_filas = [{cod_prod, descripcion}]
CREATE OR REPLACE FUNCTION rpc_softland_cargar_productos(p_secreto TEXT, p_filas JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n INTEGER;
BEGIN
    IF NOT fn_sistema_secreto_valido('softland_sync', p_secreto) THEN
        RAISE EXCEPTION 'Secreto inválido.' USING ERRCODE = '42501';
    END IF;
    IF jsonb_typeof(p_filas) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Lote inválido.'; END IF;

    INSERT INTO softland_producto (cod_prod, descripcion)
    SELECT DISTINCT ON (c) c, d FROM (
        SELECT upper(btrim(f->>'cod_prod')) AS c, btrim(f->>'descripcion') AS d
          FROM jsonb_array_elements(p_filas) f) s
     WHERE c <> '' AND d <> ''
     ORDER BY c, d
    ON CONFLICT (cod_prod) DO UPDATE SET descripcion = EXCLUDED.descripcion, actualizado_at = NOW()
     WHERE softland_producto.descripcion IS DISTINCT FROM EXCLUDED.descripcion;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN jsonb_build_object('cambiados', n);
END $$;
REVOKE ALL ON FUNCTION rpc_softland_cargar_productos(TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rpc_softland_cargar_productos(TEXT, JSONB) TO anon, authenticated;

CREATE OR REPLACE FUNCTION rpc_preventivo_descripciones()
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    IF NOT fn_tiene_permiso_modulo('mantenimiento', 'view', ARRAY['administrador','gerencia',
            'subgerente_operaciones','jefe_operaciones','jefe_mantenimiento','supervisor','planificador',
            'tecnico_mantenimiento','auditor','auditor_calidad','bodeguero']::text[]) THEN
        RAISE EXCEPTION 'No autorizado para ver el mantenimiento preventivo.' USING ERRCODE = '42501';
    END IF;
    RETURN (
        SELECT coalesce(jsonb_object_agg(p.cod_prod, p.descripcion), '{}')
          FROM softland_producto p
         WHERE p.cod_prod IN (
            SELECT upper(btrim(c)) FROM programa_servicio_repuesto r
             CROSS JOIN LATERAL unnest(array_append(r.cods_equivalentes, r.cod_softland)) c
             WHERE c IS NOT NULL));
END $$;
REVOKE ALL ON FUNCTION rpc_preventivo_descripciones() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_preventivo_descripciones() TO authenticated;
