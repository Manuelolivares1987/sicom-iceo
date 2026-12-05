-- ============================================================================
-- MIG753 · La bodega en «mundos» + auditoría de lo que se despacha de combustible
-- ============================================================================
--
-- LO QUE PIDIÓ MANUEL (05-12-2026)
-- «Hay que auditar lo que despache de combustible. Necesito que la pantalla del
-- bodeguero sea distinta, donde pueda ver el stock de combustible y de su
-- bodega de Coquimbo, y pueda ver los despachos. En general lo vemos en
-- mundos: el mundo de taller, el mundo de despacho de combustible de Coquimbo,
-- el mundo del lubricante y el mundo de las bodegas de Franke, Romeral y
-- Coquimbo, y todo esto tiene que convivir».
--
-- QUÉ SE ENCONTRÓ
-- Los despachos reales de Coquimbo viven en combustible_kardex_valorizado
-- (89 a externos MYG/Lisset en 30 días). Los datos vienen bien: 0 sin foto de
-- patente, 0 sin firma, 0 sin km, 0 medidores que no cuadran. Lo que NO
-- existía es alguien que mire: no hay revisión de cada despacho ni señales de
-- lo raro (segunda carga del día, km que retrocede, litros fuera de lo normal
-- para esa patente, fuera de horario, foto tomada a otra hora o sin GPS).
--
-- QUÉ QUEDA
-- 1. v_combustible_auditoria_despachos: cada salida de 60 días con sus señales
--    y un nivel (rojo / ámbar / ok) en palabras simples.
-- 2. combustible_auditoria_revision + rpc_combustible_auditar: la jefatura
--    marca «Revisado OK» u «Observado» con nota. El que despachó NO se audita
--    a sí mismo (lo bloquea la función).
-- 3. rpc_bodega_mundos(): en una llamada, los 4 mundos con sus números:
--    taller · combustible Coquimbo · lubricantes · bodegas (Coquimbo, Franke,
--    Romeral, con su combustible de faena).
-- ============================================================================

BEGIN;

-- ── 1. Revisión de despachos ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.combustible_auditoria_revision (
    kardex_id     uuid PRIMARY KEY REFERENCES public.combustible_kardex_valorizado(id) ON DELETE CASCADE,
    estado        text NOT NULL CHECK (estado IN ('ok', 'observado')),
    nota          text,
    revisado_por  uuid NOT NULL REFERENCES public.usuarios_perfil(id),
    revisado_at   timestamptz NOT NULL DEFAULT NOW()
);
ALTER TABLE public.combustible_auditoria_revision ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS pol_comb_aud_select ON public.combustible_auditoria_revision;
CREATE POLICY pol_comb_aud_select ON public.combustible_auditoria_revision
    FOR SELECT TO authenticated USING (true);
-- Escritura sólo por la RPC (SECURITY DEFINER).

-- ── 2. Las señales de cada despacho ────────────────────────────────────────
CREATE OR REPLACE VIEW public.v_combustible_auditoria_despachos
WITH (security_invoker = true) AS
WITH s AS (
    SELECT k.*,
           COALESCE(ve.patente, a.patente, a.codigo) AS patente,
           COALESCE(ve.empresa, CASE WHEN a.id IS NOT NULL THEN 'Flota Pillado' END,
                    k.cliente_nombre_manual) AS empresa,
           COALESCE(k.vehiculo_externo_id::text, k.equipo_id::text) AS vehiculo_key,
           (k.fecha_movimiento AT TIME ZONE 'America/Santiago') AS fecha_local
      FROM combustible_kardex_valorizado k
      LEFT JOIN vehiculos_autorizados_externos ve ON ve.id = k.vehiculo_externo_id
      LEFT JOIN activos a ON a.id = k.equipo_id
     WHERE k.tipo_movimiento IN ('salida_externa', 'salida_venta', 'salida_despacho', 'salida_equipo')
       AND k.anulado_at IS NULL
       AND k.fecha_movimiento > NOW() - INTERVAL '60 days'
),
h AS (
    -- Historia por vehículo (90 días) para «lo normal» de esa patente y el km anterior.
    SELECT k.id,
           COALESCE(k.vehiculo_externo_id::text, k.equipo_id::text) AS vehiculo_key,
           k.litros_salida,
           LAG(k.kilometraje_vehiculo) OVER w AS km_anterior,
           AVG(k.litros_salida) OVER (PARTITION BY COALESCE(k.vehiculo_externo_id::text, k.equipo_id::text)) AS litros_promedio,
           COUNT(*) OVER (PARTITION BY COALESCE(k.vehiculo_externo_id::text, k.equipo_id::text)) AS n_cargas
      FROM combustible_kardex_valorizado k
     WHERE k.tipo_movimiento IN ('salida_externa', 'salida_venta', 'salida_despacho', 'salida_equipo')
       AND k.anulado_at IS NULL
       AND k.fecha_movimiento > NOW() - INTERVAL '150 days'
       AND COALESCE(k.vehiculo_externo_id, k.equipo_id) IS NOT NULL
    WINDOW w AS (PARTITION BY COALESCE(k.vehiculo_externo_id::text, k.equipo_id::text) ORDER BY k.fecha_movimiento)
),
f AS (
    SELECT s.*, h.km_anterior, h.litros_promedio, h.n_cargas,
           array_remove(ARRAY[
             CASE WHEN s.tipo_movimiento IN ('salida_externa','salida_equipo') AND s.foto_patente_url IS NULL THEN 'sin_foto_patente' END,
             CASE WHEN s.tipo_movimiento = 'salida_externa' AND s.firma_receptor_url IS NULL THEN 'sin_firma' END,
             CASE WHEN s.foto_medidor_inicial_url IS NULL OR s.foto_medidor_final_url IS NULL THEN 'sin_fotos_medidor' END,
             CASE WHEN s.lectura_medidor_final_lt IS NOT NULL AND s.lectura_medidor_inicial_lt IS NOT NULL
                   AND abs((s.lectura_medidor_final_lt - s.lectura_medidor_inicial_lt) - s.litros_salida) > 1 THEN 'medidor_no_cuadra' END,
             CASE WHEN s.kilometraje_vehiculo IS NOT NULL AND h.km_anterior IS NOT NULL
                   AND s.kilometraje_vehiculo < h.km_anterior THEN 'km_retrocede' END,
             CASE WHEN COALESCE(s.recarga_dia_autorizada, false) THEN 'segunda_carga_dia' END,
             CASE WHEN h.n_cargas >= 4 AND s.litros_salida > h.litros_promedio * 1.5 THEN 'litros_altos' END,
             CASE WHEN extract(hour FROM s.fecha_local) < 6 OR extract(hour FROM s.fecha_local) >= 22 THEN 'fuera_horario' END,
             -- (foto_sin_gps queda fuera: 187 de 188 fotos no traen GPS porque la captura
             --  nunca lo guardó; marcarlo pintaría todo de ámbar. Se arregla en la captura.)
             CASE WHEN s.foto_patente_ts IS NOT NULL AND abs(extract(epoch FROM (s.foto_patente_ts - s.fecha_movimiento))) > 3 * 3600 THEN 'foto_otra_hora' END
           ], NULL) AS senales
      FROM s LEFT JOIN h ON h.id = s.id
)
SELECT f.id AS kardex_id,
       f.fecha_movimiento,
       f.folio_movimiento,
       f.tipo_movimiento,
       CASE f.tipo_movimiento
            WHEN 'salida_externa'  THEN 'Camión externo'
            WHEN 'salida_venta'    THEN 'Venta'
            WHEN 'salida_despacho' THEN 'Despacho con sellos'
            WHEN 'salida_equipo'   THEN 'Flota Pillado' END AS tipo_texto,
       e.codigo AS estanque_codigo,
       e.nombre AS estanque_nombre,
       f.patente, f.empresa,
       f.litros_salida AS litros,
       round(f.litros_promedio::numeric, 1) AS litros_promedio_patente,
       f.kilometraje_vehiculo, f.km_anterior,
       f.nombre_receptor,
       COALESCE(u.nombre_completo, u.email) AS despachado_por,
       f.created_by AS despachado_por_id,
       f.foto_patente_url, f.foto_medidor_inicial_url, f.foto_medidor_final_url, f.firma_receptor_url,
       f.recarga_dia_motivo,
       f.senales,
       CASE WHEN f.senales && ARRAY['sin_foto_patente','sin_firma','medidor_no_cuadra','km_retrocede'] THEN 'rojo'
            WHEN cardinality(f.senales) > 0 THEN 'ambar'
            ELSE 'ok' END AS nivel,
       r.estado AS revision_estado, r.nota AS revision_nota, r.revisado_at,
       COALESCE(ur.nombre_completo, ur.email) AS revisado_por
  FROM f
  LEFT JOIN combustible_estanques e ON e.id = f.estanque_id
  LEFT JOIN usuarios_perfil u ON u.id = f.created_by
  LEFT JOIN combustible_auditoria_revision r ON r.kardex_id = f.id
  LEFT JOIN usuarios_perfil ur ON ur.id = r.revisado_por;

GRANT SELECT ON public.v_combustible_auditoria_despachos TO authenticated;
COMMENT ON VIEW public.v_combustible_auditoria_despachos IS
  'MIG753: cada despacho de combustible de 60 días con señales de auditoría (rojo/ámbar/ok) y su revisión.';

-- ── 3. La jefatura revisa ──────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.rpc_combustible_auditar(p_ids uuid[], p_estado text, p_nota text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid := auth.uid(); v_rol text := fn_user_rol(); v_n int; v_propios int;
BEGIN
    IF v_user IS NULL THEN RAISE EXCEPTION 'No autenticado'; END IF;
    IF v_rol NOT IN ('administrador','gerencia','subgerente_operaciones','jefe_operaciones','operador_abastecimiento') THEN
        RAISE EXCEPTION 'Revisar despachos es de la jefatura (rol: %)', v_rol USING ERRCODE = '42501';
    END IF;
    IF p_estado NOT IN ('ok', 'observado') THEN RAISE EXCEPTION 'Estado inválido'; END IF;
    IF p_estado = 'observado' AND length(btrim(COALESCE(p_nota, ''))) < 5 THEN
        RAISE EXCEPTION 'Para observar un despacho, escriba qué está mal.';
    END IF;
    SELECT count(*) INTO v_propios FROM combustible_kardex_valorizado WHERE id = ANY (p_ids) AND created_by = v_user;
    IF v_propios > 0 THEN
        RAISE EXCEPTION 'No puede auditar despachos que hizo usted (% de los elegidos).', v_propios;
    END IF;
    INSERT INTO combustible_auditoria_revision (kardex_id, estado, nota, revisado_por, revisado_at)
    SELECT k.id, p_estado, NULLIF(btrim(COALESCE(p_nota, '')), ''), v_user, NOW()
      FROM combustible_kardex_valorizado k WHERE k.id = ANY (p_ids)
    ON CONFLICT (kardex_id) DO UPDATE
       SET estado = EXCLUDED.estado, nota = EXCLUDED.nota,
           revisado_por = EXCLUDED.revisado_por, revisado_at = EXCLUDED.revisado_at;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RETURN jsonb_build_object('revisados', v_n);
END $$;
REVOKE ALL ON FUNCTION public.rpc_combustible_auditar(uuid[], text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_combustible_auditar(uuid[], text, text) TO authenticated;

-- ── 4. Los cuatro mundos en una llamada ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.rpc_bodega_mundos()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_rol text := fn_user_rol();
    v_hoy date := (NOW() AT TIME ZONE 'America/Santiago')::date;
    v_res jsonb;
BEGIN
    IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado'; END IF;
    IF v_rol NOT IN ('administrador','gerencia','subgerente_operaciones','jefe_operaciones','jefe_mantenimiento',
                     'supervisor','bodeguero','operador_abastecimiento','planificador') THEN
        RAISE EXCEPTION 'Pantalla de bodega (rol: %)', v_rol USING ERRCODE = '42501';
    END IF;

    WITH sal AS (
        SELECT k.*, (k.fecha_movimiento AT TIME ZONE 'America/Santiago')::date AS dia
          FROM combustible_kardex_valorizado k
         WHERE k.anulado_at IS NULL
           AND k.tipo_movimiento IN ('salida_externa','salida_venta','salida_despacho','salida_equipo')
           AND k.fecha_movimiento > NOW() - INTERVAL '40 days'
    ),
    aud AS (SELECT * FROM v_combustible_auditoria_despachos),
    bod AS (
        SELECT b.id, b.codigo, b.nombre, b.faena_id FROM bodegas b
         WHERE b.codigo IN ('BOD-CQB-F01', 'BOD-FRK-F01', 'BOD-CMP-F01')
    ),
    stk AS (
        SELECT s.bodega_id,
               count(*) FILTER (WHERE s.cantidad > 0) AS items,
               COALESCE(sum(s.valor_total) FILTER (WHERE s.cantidad > 0), 0) AS valor,
               count(*) FILTER (WHERE COALESCE(p.stock_minimo, 0) > 0 AND s.cantidad < p.stock_minimo) AS bajo_minimo,
               max(s.ultimo_movimiento) AS ultimo_movimiento
          FROM stock_bodega s JOIN productos p ON p.id = s.producto_id
         GROUP BY s.bodega_id
    ),
    lub AS (
        SELECT p.id, p.nombre, s.cantidad, COALESCE(p.stock_minimo, 0) AS minimo, s.valor_total
          FROM stock_bodega s
          JOIN productos p ON p.id = s.producto_id
          JOIN bodegas b ON b.id = s.bodega_id AND b.codigo = 'BOD-CQB-F01'
         WHERE p.categoria IN ('lubricante', 'combustibles_y_lubricantes')
           AND p.nombre !~* '(diesel|petr[oó]leo|bencina|gasolina)'
    ),
    faena_comb AS (
        SELECT f.nombre AS faena, e.faena_id,
               sum(e.stock_teorico_lt) AS stock_lt, sum(e.capacidad_lt) AS capacidad_lt, count(*) AS estanques
          FROM v_comb_faena_estanque_ahora e JOIN faenas f ON f.id = e.faena_id
         WHERE e.activo
         GROUP BY f.nombre, e.faena_id
    )
    SELECT jsonb_build_object(
      'taller', jsonb_build_object(
          'vales_por_entregar', (SELECT count(*) FROM bodega_tickets WHERE estado IN ('emitido','parcial')
                                    AND created_at > NOW() - INTERVAL '30 days'),
          'vales_atrasados', (SELECT count(*) FROM bodega_tickets WHERE estado IN ('emitido','parcial')
                                    AND created_at BETWEEN NOW() - INTERVAL '30 days' AND NOW() - INTERVAL '3 days'),
          'listos_retirar', (SELECT count(*) FROM v_ot_recursos_estado WHERE estado_simple = 'listo_retirar'),
          'por_conseguir', (SELECT count(*) FROM v_ot_recursos_estado WHERE estado_simple = 'bodega_consiguiendo')),
      'combustible', jsonb_build_object(
          'estanques', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                  'id', r.id, 'codigo', r.codigo, 'nombre', r.nombre, 'capacidad_lt', r.capacidad_lt,
                  'stock_lt', r.stock_teorico_lt, 'pct', r.pct_llenado, 'bajo_minimo', r.bajo_minimo,
                  'minimo_lt', r.stock_minimo_alerta_lt) ORDER BY r.capacidad_lt DESC)
               FROM v_combustible_estanques_resumen r
              WHERE r.activo AND r.faena_id IS NULL AND (r.capacidad_lt > 0) AND r.codigo LIKE 'EST-%'), '[]'::jsonb),
          'stock_total_lt', (SELECT COALESCE(sum(r.stock_teorico_lt), 0) FROM v_combustible_estanques_resumen r
                              WHERE r.activo AND r.faena_id IS NULL AND r.codigo LIKE 'EST-%'),
          'hoy_litros', (SELECT COALESCE(sum(litros_salida), 0) FROM sal WHERE dia = v_hoy),
          'hoy_despachos', (SELECT count(*) FROM sal WHERE dia = v_hoy),
          'mes_litros', (SELECT COALESCE(sum(litros_salida), 0) FROM sal WHERE date_trunc('month', dia) = date_trunc('month', v_hoy)),
          'mes_por_empresa', COALESCE((SELECT jsonb_agg(x ORDER BY x.litros DESC) FROM (
                SELECT COALESCE(empresa, 'Sin empresa') AS empresa, sum(litros) AS litros, count(*) AS despachos
                  FROM aud WHERE date_trunc('month', (fecha_movimiento AT TIME ZONE 'America/Santiago')) = date_trunc('month', v_hoy::timestamp)
                 GROUP BY 1) x), '[]'::jsonb),
          'auditoria_rojo', (SELECT count(*) FROM aud WHERE nivel = 'rojo' AND revision_estado IS NULL),
          'auditoria_ambar', (SELECT count(*) FROM aud WHERE nivel = 'ambar' AND revision_estado IS NULL),
          'auditoria_sin_revisar', (SELECT count(*) FROM aud WHERE revision_estado IS NULL),
          'auditoria_observados', (SELECT count(*) FROM aud WHERE revision_estado = 'observado')),
      'lubricantes', jsonb_build_object(
          'productos', (SELECT count(*) FROM lub WHERE cantidad > 0),
          'valor', (SELECT COALESCE(sum(valor_total), 0) FROM lub WHERE cantidad > 0),
          'bajo_minimo', (SELECT count(*) FROM lub WHERE minimo > 0 AND cantidad < minimo),
          'lista', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'nombre', nombre, 'cantidad', cantidad, 'minimo', minimo) ORDER BY (minimo > 0 AND cantidad < minimo) DESC, nombre)
                              FROM lub WHERE cantidad > 0 OR minimo > 0), '[]'::jsonb),
          'salidas_30d', (SELECT count(*) FROM movimientos_inventario m JOIN lub ON lub.id = m.producto_id
                           WHERE m.tipo = 'salida' AND m.created_at > NOW() - INTERVAL '30 days')),
      'bodegas', COALESCE((SELECT jsonb_agg(jsonb_build_object(
              'codigo', bod.codigo, 'nombre', bod.nombre,
              'items', COALESCE(stk.items, 0), 'valor', COALESCE(stk.valor, 0),
              'bajo_minimo', COALESCE(stk.bajo_minimo, 0), 'ultimo_movimiento', stk.ultimo_movimiento,
              'combustible_lt', fc.stock_lt, 'combustible_capacidad_lt', fc.capacidad_lt,
              'envios_en_camino', (SELECT count(*) FROM bodega_envios be
                                    WHERE (be.bodega_destino_id = bod.id OR be.bodega_origen_id = bod.id)
                                      AND be.recibido_at IS NULL AND be.anulado_at IS NULL))
            ORDER BY CASE bod.codigo WHEN 'BOD-CQB-F01' THEN 1 WHEN 'BOD-FRK-F01' THEN 2 ELSE 3 END)
          FROM bod LEFT JOIN stk ON stk.bodega_id = bod.id
                   LEFT JOIN faena_comb fc ON fc.faena_id = bod.faena_id), '[]'::jsonb),
      'calculado_at', NOW()
    ) INTO v_res;
    RETURN v_res;
END $$;
REVOKE ALL ON FUNCTION public.rpc_bodega_mundos() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_bodega_mundos() TO authenticated;

COMMIT;
