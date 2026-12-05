-- ============================================================================
-- SICOM-ICEO | Pruebas MIG767 — facturas que solo están en el SII
-- ----------------------------------------------------------------------------
-- UNA transacción que termina en ROLLBACK. Datos ficticios (RUT 99.000.00x).
-- Uso (con MIG766 y MIG767 aplicadas):
--   node database/scripts/psql-cli.mjs -f database/tests/finanzas_proveedores_solo_sii.sql
--
--   S01 secreto inválido en la carga de Softland → 42501
--   S02 factura del RCV sin XML ni Softland entra con su plazo y se puede reclamar
--   S03 en_softland: por folio+monto, por tipo aprendido; false = «solo en el SII»
--   S04 KPI solo_sii / sin_xml y cruce inverso (Softland sin RCV) sin ruido
--   S02b ERM (acuse de recibo) se acepta como decisión
--   S05 cerrar la ventana borra lo que ya no viene de Softland
-- ============================================================================
BEGIN;

CREATE OR REPLACE FUNCTION pg_temp.como_usuario(p_uid UUID) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;

SELECT fn_sistema_set_secreto('sii_sync', 'secreto-de-prueba-0123456789abcdef', 'prueba MIG767 (rollback)');
SELECT fn_sistema_set_secreto('softland_sync', 'secreto-softland-prueba-0123456789', 'prueba MIG767 (rollback)');

DO $$
DECLARE
    v_admin UUID; v_r JSONB; v_ok BOOLEAN; v_id UUID; v_run UUID := gen_random_uuid(); v_d JSONB;
    S  CONSTANT TEXT := 'secreto-de-prueba-0123456789abcdef';
    SS CONSTANT TEXT := 'secreto-softland-prueba-0123456789';
BEGIN
    SELECT id INTO v_admin FROM usuarios_perfil WHERE rol::text = 'administrador' AND activo LIMIT 1;

    -- S01
    v_ok := false;
    BEGIN PERFORM rpc_softland_cargar_compras('malo-malo-malo-malo-malo', v_run, '[]'::jsonb);
    EXCEPTION WHEN insufficient_privilege THEN v_ok := true; END;
    IF NOT v_ok THEN RAISE EXCEPTION 'S01 FALLA: aceptó secreto inválido'; END IF;
    RAISE NOTICE 'S01 OK';

    -- RCV (CSV, sin XML): folios 11-15; 16 además con XML.
    PERFORM rpc_sii_cargar_dte(S, (
        SELECT jsonb_agg(jsonb_build_object('rut_emisor','99000001-K','razon_social','PROVEEDOR DEMO','tipo_dte',33,'folio',f,
               'fecha_emision', CURRENT_DATE - 3, 'fecha_recepcion_sii', NOW() - INTERVAL '2 days',
               'neto',1000000,'iva',190000,'total',1190000,'fuente','rcv_csv','seccion_rcv','pendiente'))
          FROM generate_series(11, 16) f));
    PERFORM rpc_sii_cargar_dte(S, jsonb_build_array(jsonb_build_object('rut_emisor','99000001-K','tipo_dte',33,'folio',16,'fuente','xml',
        'referencias', jsonb_build_array(jsonb_build_object('tipo','52','folio','777')))));

    -- Softland: 11-13 calzan por monto (enseñan el tipo ZZ), 15 solo por tipo
    -- aprendido (monto distinto), 999 está en Softland y no en el RCV, CH no es factura.
    v_r := rpc_softland_cargar_compras(SS, v_run, jsonb_build_array(
        jsonb_build_object('cod_aux','99000001','ttd_cod','ZZ','num_doc',11,'fecha',CURRENT_DATE - 3,'monto',1190000),
        jsonb_build_object('cod_aux','99000001','ttd_cod','ZZ','num_doc',12,'fecha',CURRENT_DATE - 3,'monto',1190000),
        jsonb_build_object('cod_aux','99000001','ttd_cod','ZZ','num_doc',13,'fecha',CURRENT_DATE - 3,'monto',1190000),
        jsonb_build_object('cod_aux','99000001','ttd_cod','ZZ','num_doc',15,'fecha',CURRENT_DATE - 3,'monto',1000),
        jsonb_build_object('cod_aux','99000001','ttd_cod','ZZ','num_doc',999,'fecha',CURRENT_DATE - 3,'monto',50000),
        jsonb_build_object('cod_aux','99000001','ttd_cod','CH','num_doc',5000,'fecha',CURRENT_DATE - 3,'monto',50000)));
    IF (v_r->>'filas')::INT <> 6 THEN RAISE EXCEPTION 'S03 carga Softland: %', v_r; END IF;

    PERFORM pg_temp.como_usuario(v_admin);
    SET LOCAL ROLE authenticated;
    v_r := rpc_sii_bandeja(90);
    RESET ROLE;

    -- S02 + S03
    SELECT e INTO v_d FROM jsonb_array_elements(v_r->'dtes') e WHERE e->>'rut_emisor' = '99000001-K' AND (e->>'folio')::INT = 14;
    IF v_d IS NULL OR v_d->>'plazo_vence' IS NULL OR (v_d->>'en_softland')::BOOLEAN IS DISTINCT FROM false
       OR (v_d->>'tiene_xml')::BOOLEAN IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'S02/S03 folio 14 (solo SII, sin XML): %', v_d;
    END IF;
    IF (SELECT bool_and((e->>'en_softland')::BOOLEAN) FROM jsonb_array_elements(v_r->'dtes') e
         WHERE e->>'rut_emisor' = '99000001-K' AND (e->>'folio')::INT IN (11, 12, 13, 15)) IS NOT TRUE THEN
        RAISE EXCEPTION 'S03 11-13 (monto) y 15 (tipo aprendido) debían estar en Softland';
    END IF;
    IF (SELECT (e->>'tiene_xml')::BOOLEAN FROM jsonb_array_elements(v_r->'dtes') e
         WHERE e->>'rut_emisor' = '99000001-K' AND (e->>'folio')::INT = 16) IS NOT TRUE THEN
        RAISE EXCEPTION 'S03 folio 16 tiene XML';
    END IF;
    RAISE NOTICE 'S02/S03 OK solo-SII y en-Softland';

    -- S04
    IF (v_r->'kpi'->>'solo_sii')::INT < 1 OR (v_r->'kpi'->>'solo_sii_monto')::NUMERIC < 1190000 OR (v_r->'kpi'->>'sin_xml')::INT < 5 THEN
        RAISE EXCEPTION 'S04 KPI: %', v_r->'kpi';
    END IF;
    IF (SELECT count(*) FROM jsonb_array_elements(v_r->'softland_sin_rcv') e WHERE e->>'cod_aux' = '99000001' AND (e->>'num_doc')::INT = 999) <> 1
       OR (SELECT count(*) FROM jsonb_array_elements(v_r->'softland_sin_rcv') e WHERE e->>'ttd_cod' = 'CH') <> 0 THEN
        RAISE EXCEPTION 'S04 cruce inverso: %', v_r->'softland_sin_rcv';
    END IF;
    RAISE NOTICE 'S04 OK KPI y cruce inverso';

    -- La «solo en el SII» se puede reclamar igual (decisión humana a la cola).
    SELECT id INTO v_id FROM sii_dte_recibido WHERE rut_emisor = '99000001-K' AND folio = 14;
    PERFORM pg_temp.como_usuario(v_admin);
    SET LOCAL ROLE authenticated;
    v_r := rpc_sii_decidir(v_id, 'RFT', 'No llegó nada y no está en Softland');
    RESET ROLE;
    IF NOT EXISTS (SELECT 1 FROM sii_accion_cola WHERE dte_id = v_id AND accion = 'RFT' AND estado = 'pendiente') THEN
        RAISE EXCEPTION 'S02 la solo-SII no quedó en la cola';
    END IF;
    RAISE NOTICE 'S02 OK la solo-SII se reclama';
    -- ERM (acuse de recibo de mercaderías) como aceptación, sin motivo.
    SELECT id INTO v_id FROM sii_dte_recibido WHERE rut_emisor = '99000001-K' AND folio = 13;
    PERFORM pg_temp.como_usuario(v_admin);
    SET LOCAL ROLE authenticated;
    PERFORM rpc_sii_decidir(v_id, 'ERM', NULL);
    RESET ROLE;
    IF (SELECT estado FROM sii_dte_recibido WHERE id = v_id) <> 'aceptar'
       OR NOT EXISTS (SELECT 1 FROM sii_accion_cola WHERE dte_id = v_id AND accion = 'ERM' AND estado = 'pendiente') THEN
        RAISE EXCEPTION 'S02 ERM no quedó en la cola como aceptación';
    END IF;
    RAISE NOTICE 'S02 OK ERM';

    -- S05
    v_r := rpc_softland_cargar_compras(SS, gen_random_uuid(), '[]'::jsonb);
    v_r := rpc_softland_cerrar_compras(SS, v_run, CURRENT_DATE - 10);
    IF (SELECT count(*) FROM softland_doc_compra WHERE cod_aux = '99000001') <> 6 THEN
        RAISE EXCEPTION 'S05 no debía borrar lo de la corrida vigente';
    END IF;
    v_r := rpc_softland_cerrar_compras(SS, gen_random_uuid(), CURRENT_DATE - 10);
    IF (SELECT count(*) FROM softland_doc_compra WHERE cod_aux = '99000001') <> 0 THEN
        RAISE EXCEPTION 'S05 debía borrar lo que no vino';
    END IF;
    RAISE NOTICE 'S05 OK ventana';

    RAISE NOTICE 'TODAS LAS PRUEBAS MIG767 OK';
END $$;

ROLLBACK;
