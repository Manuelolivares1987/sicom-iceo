-- ============================================================================
-- SICOM-ICEO | 781 — Portal del mandante ESM: informes y avance del contrato
-- ============================================================================
-- Manuel (16-12-2026): «quiero que construyas una plataforma para que el
-- mandante ESM pueda ver los diferentes informes y avances». Decidido:
--   · Una sola cuenta ESM que ve todas las faenas del contrato.
--   · Ve lo REALIZADO (firmado o esperando su firma) y la agenda desde hoy.
--   · NO ve: lo atrasado, % de cumplimiento, montos, recobros ni notas internas.
--
-- Reutiliza el acceso del Portal de Flota (MIG609): correo + clave, token con
-- hash, bloqueo a los 5 intentos, 12 h de sesión. La cuenta no es un usuario de
-- Supabase: sigue siendo `anon` y solo ve lo que entregan estas funciones.
-- `portal_esm` separa los dos portales: una cuenta ESM no tiene contratos de
-- flota (ve 0 equipos allá) y una cuenta de flota no entra acá.
-- ============================================================================

ALTER TABLE portal_flota_cuentas ADD COLUMN IF NOT EXISTS portal_esm BOOLEAN NOT NULL DEFAULT false;
COMMENT ON COLUMN portal_flota_cuentas.portal_esm IS
  'MIG781: la cuenta entra al portal del mandante ESM (/portal-esm) y no al de flota.';

-- ── Lo que se le muestra de un nombre: sin RUT, cargos ni aclaraciones nuestras.
CREATE OR REPLACE FUNCTION fn_portal_esm_nombre(p TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT NULLIF(trim(regexp_replace(COALESCE(p, ''), '\s*([(/·—]|\s-\s|\mRUT\M).*$', '', 'i')), '')
$$;

-- ── Cuenta del token, exigiendo que sea del portal ESM ───────────────────────
CREATE OR REPLACE FUNCTION fn_portal_esm_cuenta(p_token TEXT)
RETURNS portal_flota_cuentas
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_c portal_flota_cuentas;
BEGIN
  v_c := fn_portal_flota_cuenta(p_token);
  IF NOT v_c.portal_esm THEN
    RAISE EXCEPTION 'Su cuenta no tiene acceso a este portal. Vuelva a ingresar.' USING ERRCODE = '42501';
  END IF;
  RETURN v_c;
END $$;

-- ── Todo lo que ve el portal, en una llamada ─────────────────────────────────
CREATE OR REPLACE FUNCTION rpc_portal_esm_datos(p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_c   portal_flota_cuentas;
  v_hoy DATE := (NOW() AT TIME ZONE 'America/Santiago')::date;
  v_cta JSONB;
BEGIN
  v_c := fn_portal_esm_cuenta(p_token);
  v_cta := jsonb_build_object('nombre', v_c.nombre, 'empresa', v_c.empresa, 'email', v_c.email,
                              'debe_cambiar', v_c.debe_cambiar_password);
  -- Con la clave temporal todavía no se entrega nada.
  IF v_c.debe_cambiar_password THEN
    RETURN jsonb_build_object('cuenta', v_cta, 'generado_at', NOW(), 'servicios', '[]'::jsonb, 'agenda', '[]'::jsonb);
  END IF;

  RETURN jsonb_build_object(
    'cuenta', v_cta,
    'generado_at', NOW(),
    'servicios', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
          'id',           v.ejecucion_id,
          'numero',       v.numero_servicio,
          'fecha',        v.fecha_ejecucion,
          'faena',        CASE WHEN v.faena_codigo = 'NCEN_DES' THEN 'Centinela' ELSE v.faena END,
          'instalacion',  v.instalacion,
          'patente',      v.patente,
          'tipo',         v.tipo_servicio,
          'firmado',      v.cumplida,
          'firmado_por',  CASE WHEN v.cumplida THEN fn_portal_esm_nombre(v.firmante_mandante_nombre) END,
          'tecnico',      fn_portal_esm_nombre(v.tecnico_nombre),
          'informe_url',  v.informe_pdf_url
        ) ORDER BY v.fecha_ejecucion DESC, v.numero_servicio DESC)
        FROM v_enex_panel_mensual v
       WHERE v.ejecucion_id IS NOT NULL
         AND v.estado IN ('ejecutada', 'cumplida')
         AND v.fecha_ejecucion IS NOT NULL
         -- Sin firma y sin informe es un avance a medio llenar: todavía no se muestra.
         AND (v.cumplida OR v.informe_pdf_url IS NOT NULL)
    ), '[]'::jsonb),
    'agenda', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
          'id',           v.programacion_id,
          'fecha',        v.fecha_programada,
          'faena',        CASE WHEN v.faena_codigo = 'NCEN_DES' THEN 'Centinela' ELSE v.faena END,
          'instalacion',  v.instalacion,
          'patente',      v.patente,
          'tipo',         v.tipo_servicio
        ) ORDER BY v.fecha_programada, v.faena, v.instalacion)
        FROM v_enex_panel_mensual v
       WHERE v.fecha_programada >= v_hoy
         AND v.ejecucion_id IS NULL
         AND v.por_reprogramar_motivo IS NULL
         AND v.cambio_tarea_id IS NULL
         -- Los comodines son cupos internos de planificación, no una instalación de ESM.
         AND NOT COALESCE(v.es_comodin, false)
    ), '[]'::jsonb)
  );
END $$;

-- ── Registro de lo que se abrió o descargó ───────────────────────────────────
CREATE OR REPLACE FUNCTION rpc_portal_esm_registrar_descarga(p_token TEXT, p_detalle TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_c portal_flota_cuentas;
BEGIN
  v_c := fn_portal_esm_cuenta(p_token);
  INSERT INTO portal_flota_eventos (cuenta_id, email, evento, detalle)
  VALUES (v_c.id, v_c.email, 'descargar', left(p_detalle, 300));
END $$;

-- ── Administración: crear y listar (clave y activar/desactivar usan MIG609) ──
CREATE OR REPLACE FUNCTION rpc_admin_portal_esm_crear(p_email TEXT, p_nombre TEXT, p_password TEXT)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id UUID;
BEGIN
  PERFORM fn_portal_flota_exigir_admin();
  IF p_email IS NULL OR trim(p_email) !~ '^[^@[:space:]]+@[^@[:space:]]+\.[a-zA-Z]{2,}$' THEN
    RAISE EXCEPTION 'Correo no válido.' USING ERRCODE = '22023';
  END IF;
  IF length(trim(COALESCE(p_nombre, ''))) < 3 THEN
    RAISE EXCEPTION 'Indique un nombre para la cuenta.' USING ERRCODE = '22023';
  END IF;
  PERFORM fn_portal_flota_validar_password(p_password);
  IF EXISTS (SELECT 1 FROM portal_flota_cuentas WHERE lower(email) = lower(trim(p_email))) THEN
    RAISE EXCEPTION 'Ya existe una cuenta de portal con ese correo.' USING ERRCODE = '23505';
  END IF;
  INSERT INTO portal_flota_cuentas (email, nombre, empresa, portal_esm, password_hash, created_by)
  VALUES (lower(trim(p_email)), trim(p_nombre), 'ESM', true,
          extensions.crypt(p_password, extensions.gen_salt('bf')), auth.uid())
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION rpc_admin_portal_esm_listar()
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM fn_portal_flota_exigir_admin();
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
        'id', c.id, 'email', c.email, 'nombre', c.nombre, 'activo', c.activo,
        'debe_cambiar', c.debe_cambiar_password, 'bloqueado', COALESCE(c.bloqueado_hasta > NOW(), false),
        'ultimo_acceso_at', c.ultimo_acceso_at,
        'n_ingresos',  (SELECT count(*) FROM portal_flota_eventos e WHERE e.cuenta_id = c.id AND e.evento = 'login'),
        'n_descargas', (SELECT count(*) FROM portal_flota_eventos e WHERE e.cuenta_id = c.id AND e.evento = 'descargar')
      ) ORDER BY c.nombre)
      FROM portal_flota_cuentas c WHERE c.portal_esm
  ), '[]'::jsonb);
END $$;

-- La lista del Portal de Flota no mezcla las cuentas ESM (resto igual a producción).
CREATE OR REPLACE FUNCTION rpc_admin_portal_flota_listar()
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    PERFORM fn_portal_flota_exigir_admin();
    RETURN COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
            'id', c.id, 'email', c.email, 'nombre', c.nombre, 'empresa', c.empresa,
            'activo', c.activo, 'debe_cambiar', c.debe_cambiar_password,
            'bloqueado', (c.bloqueado_hasta > NOW()),
            'ultimo_acceso_at', c.ultimo_acceso_at, 'created_at', c.created_at,
            'notas', c.notas,
            'contratos', COALESCE((
                SELECT jsonb_agg(jsonb_build_object('id', k.id, 'codigo', k.codigo, 'cliente', k.cliente))
                  FROM contratos k WHERE k.id = ANY(c.contratos_ids)), '[]'::jsonb),
            'n_equipos', (SELECT count(*) FROM fn_portal_flota_activos(c)),
            'n_ingresos', (SELECT count(*) FROM portal_flota_eventos e
                            WHERE e.cuenta_id = c.id AND e.evento = 'login'),
            'n_descargas', (SELECT count(*) FROM portal_flota_eventos e
                             WHERE e.cuenta_id = c.id AND e.evento = 'descargar')
          ) ORDER BY c.empresa NULLS LAST, c.nombre)
          FROM portal_flota_cuentas c
         WHERE NOT c.portal_esm
    ), '[]'::jsonb);
END $$;

REVOKE ALL ON FUNCTION fn_portal_esm_nombre(TEXT)                        FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION fn_portal_esm_cuenta(TEXT)                        FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION rpc_portal_esm_datos(TEXT)                        FROM PUBLIC;
REVOKE ALL ON FUNCTION rpc_portal_esm_registrar_descarga(TEXT, TEXT)     FROM PUBLIC;
REVOKE ALL ON FUNCTION rpc_admin_portal_esm_crear(TEXT, TEXT, TEXT)      FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION rpc_admin_portal_esm_listar()                     FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION rpc_admin_portal_flota_listar()                   FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_portal_esm_datos(TEXT)                     TO anon, authenticated;
GRANT EXECUTE ON FUNCTION rpc_portal_esm_registrar_descarga(TEXT, TEXT)  TO anon, authenticated;
GRANT EXECUTE ON FUNCTION rpc_admin_portal_esm_crear(TEXT, TEXT, TEXT)   TO authenticated;
GRANT EXECUTE ON FUNCTION rpc_admin_portal_esm_listar()                  TO authenticated;
GRANT EXECUTE ON FUNCTION rpc_admin_portal_flota_listar()                TO authenticated;

DO $$ BEGIN
  IF has_function_privilege('anon', 'fn_portal_esm_cuenta(text)', 'EXECUTE')
     OR has_function_privilege('anon', 'rpc_admin_portal_esm_listar()', 'EXECUTE')
     OR has_function_privilege('anon', 'rpc_admin_portal_esm_crear(text,text,text)', 'EXECUTE')
     OR has_table_privilege('anon', 'portal_flota_cuentas', 'SELECT') THEN
    RAISE EXCEPTION 'MIG781: anon quedó con permisos de más';
  END IF;
  RAISE NOTICE 'MIG781 OK: portal del mandante ESM';
END $$;
