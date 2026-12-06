-- ============================================================================
-- SICOM-ICEO | Pruebas MIG766 — facturas de proveedores con el SII
-- ----------------------------------------------------------------------------
-- TODO corre en UNA transacción que termina en ROLLBACK: no deja nada.
-- Datos ficticios (RUT 99.000.00x, OC 99xxx). Simula anon / authenticated con
-- SET LOCAL ROLE + request.jwt.claims, como PostgREST.
--
-- Uso (con MIG766 ya aplicada):
--   node database/scripts/psql-cli.mjs -f database/tests/finanzas_proveedores_sii.sql
-- Antes de aplicar: anteponer el archivo de la migración (ver PR).
--
--   T01 plazo: 8 días corridos (cruza fin de semana) y cambio de horario
--   T02 secreto inválido → 42501;   T03 anon no lee la tabla directo
--   T04 carga del agente + cruce en palabras (calza / % mayor / sin OC /
--       sin recepción / OC de otro proveedor)
--   T05 bodeguero sin permiso: no ve la bandeja ni decide
--   T06 administrador: bandeja con KPI; reclamo sin motivo rechazado;
--       reclamo con motivo → fila en la cola; vencida → rechazada
--   T07 agente procesa la cola: código 0 → enviado; -1 → reintento
--   T08 cancelar una decisión pendiente
-- ============================================================================
BEGIN;

CREATE OR REPLACE FUNCTION pg_temp.como_usuario(p_uid UUID) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;
CREATE OR REPLACE FUNCTION pg_temp.como_anon() RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
$$;

SELECT fn_sistema_set_secreto('sii_sync', 'secreto-de-prueba-0123456789abcdef', 'prueba MIG766 (rollback)');

-- Fixtures Softland (ficticias): proveedor 99000001 y otro 99000002.
INSERT INTO softland_oc (num_inter_oc, num_oc, fecha_oc, estado, cod_aux, proveedor, neto, total_oc) VALUES
  (990000001, 99001, CURRENT_DATE - 20, 'AP', '99000001', 'PROVEEDOR DEMO', 1000000, 1190000),
  (990000002, 99002, CURRENT_DATE - 20, 'AP', '99000001', 'PROVEEDOR DEMO',  500000,  595000),
  (990000003, 99003, CURRENT_DATE - 20, 'AP', '99000002', 'OTRO DEMO',       200000,  238000),
  (990000004, 99004, CURRENT_DATE - 20, 'AP', '99000001', 'PROVEEDOR DEMO',  300000,  357000);
INSERT INTO softland_oc_linea (num_inter_oc, num_linea, cantidad, recibido, saldo, precio_unit, total) VALUES
  (990000001, 1, 10, 10, 0, 100000, 1000000),
  (990000002, 1,  5,  5, 0, 100000,  500000),
  (990000003, 1,  2,  2, 0, 100000,  200000),
  (990000004, 1,  3,  0, 3, 100000,  300000);

DO $$
DECLARE
    v_admin UUID; v_bod UUID; v_r JSONB; v_ok BOOLEAN; v_txt TEXT; v_id UUID; v_id6 UUID; v_cola UUID; v_n INT;
    S CONSTANT TEXT := 'secreto-de-prueba-0123456789abcdef';
BEGIN
    SELECT id INTO v_admin FROM usuarios_perfil WHERE rol::text = 'administrador' AND activo LIMIT 1;
    SELECT id INTO v_bod   FROM usuarios_perfil WHERE rol::text = 'bodeguero' AND activo
       AND NOT EXISTS (SELECT 1 FROM usuario_permisos_extra x WHERE x.usuario_id = usuarios_perfil.id AND x.modulo = 'finanzas')
     LIMIT 1;
    IF v_admin IS NULL OR v_bod IS NULL THEN RAISE EXCEPTION 'faltan usuarios de prueba'; END IF;

    -- T01 ─ plazo legal
    IF fn_sii_plazo_vence('2026-12-04 10:00:00-03') <> '2026-12-12 10:00:00-03'::timestamptz THEN
        RAISE EXCEPTION 'T01a FALLA: viernes 04-12 10:00 debe vencer sábado 12-12 10:00';
    END IF;
    -- Chile adelanta la hora el 06-09-2026: el plazo sigue siendo a la misma hora local.
    IF fn_sii_plazo_vence('2026-09-01 10:00:00-04') <> '2026-09-09 10:00:00-03'::timestamptz THEN
        RAISE EXCEPTION 'T01b FALLA: el cambio de horario no debe correr el plazo';
    END IF;
    RAISE NOTICE 'T01 OK plazo 8 días corridos';

    -- T02 ─ secreto inválido
    PERFORM pg_temp.como_anon();
    SET LOCAL ROLE anon;
    v_ok := false;
    BEGIN
        PERFORM rpc_sii_cargar_dte('secreto-equivocado-0000000000', '[]'::jsonb);
    EXCEPTION WHEN insufficient_privilege THEN v_ok := true;
    END;
    IF NOT v_ok THEN RAISE EXCEPTION 'T02 FALLA: aceptó un secreto inválido'; END IF;
    v_ok := false;
    BEGIN PERFORM rpc_sii_cola_pendiente(NULL);
    EXCEPTION WHEN insufficient_privilege THEN v_ok := true; END;
    IF NOT v_ok THEN RAISE EXCEPTION 'T02 FALLA: aceptó secreto nulo'; END IF;
    RAISE NOTICE 'T02 OK secreto inválido rechazado';

    -- T03 ─ anon no lee directo
    v_ok := false;
    BEGIN PERFORM 1 FROM sii_dte_recibido LIMIT 1;
    EXCEPTION WHEN insufficient_privilege THEN v_ok := true; END;
    IF NOT v_ok THEN RAISE EXCEPTION 'T03 FALLA: anon leyó sii_dte_recibido'; END IF;
    v_ok := false;
    BEGIN PERFORM rpc_sii_bandeja(90);
    EXCEPTION WHEN insufficient_privilege THEN v_ok := true; END;
    IF NOT v_ok THEN RAISE EXCEPTION 'T03 FALLA: anon ejecutó la bandeja'; END IF;
    RAISE NOTICE 'T03 OK anon sin acceso directo';

    -- T04 ─ carga del agente (con el secreto, como anon)
    v_r := rpc_sii_cargar_dte(S, jsonb_build_array(
      jsonb_build_object('rut_emisor','99.000.001-K','razon_social','PROVEEDOR DEMO','tipo_dte',33,'folio',1,
        'fecha_emision', CURRENT_DATE - 8, 'fecha_recepcion_sii', NOW() - INTERVAL '7 days 12 hours',
        'neto',1000000,'iva',190000,'total',1190000,'fuente','rcv_csv',
        'referencias', jsonb_build_array(jsonb_build_object('tipo','801','folio','99001'))),
      jsonb_build_object('rut_emisor','99000001-K','razon_social','PROVEEDOR DEMO','tipo_dte',33,'folio',2,
        'fecha_emision', CURRENT_DATE - 2, 'fecha_recepcion_sii', NOW() - INTERVAL '2 days',
        'neto',540000,'iva',102600,'total',642600,'fuente','rcv_csv',
        'referencias', jsonb_build_array(jsonb_build_object('tipo','801','folio','99002'))),
      jsonb_build_object('rut_emisor','99000001-K','tipo_dte',33,'folio',3,'fecha_emision', CURRENT_DATE - 1,
        'fecha_recepcion_sii', NOW() - INTERVAL '1 day','neto',777777,'iva',147778,'total',925555),
      jsonb_build_object('rut_emisor','99000001-K','tipo_dte',33,'folio',4,'fecha_emision', CURRENT_DATE - 1,
        'fecha_recepcion_sii', NOW() - INTERVAL '1 day','neto',300000,'iva',57000,'total',357000),
      jsonb_build_object('rut_emisor','99000001-K','tipo_dte',33,'folio',5,'fecha_emision', CURRENT_DATE - 1,
        'fecha_recepcion_sii', NOW() - INTERVAL '1 day','neto',200000,'iva',38000,'total',238000,
        'referencias', jsonb_build_array(jsonb_build_object('tipo','801','folio','99003'))),
      jsonb_build_object('rut_emisor','99000001-K','tipo_dte',33,'folio',6,'fecha_emision', CURRENT_DATE - 10,
        'fecha_recepcion_sii', NOW() - INTERVAL '9 days','neto',100,'iva',19,'total',119),
      jsonb_build_object('rut_emisor','no-es-rut','tipo_dte',33,'folio',7)
    ));
    IF (v_r->>'nuevos')::INT <> 6 OR (v_r->>'validos')::INT <> 6 THEN
        RAISE EXCEPTION 'T04 FALLA carga: %', v_r;
    END IF;
    RESET ROLE;

    SELECT cruce_razon INTO v_txt FROM sii_dte_recibido WHERE rut_emisor = '99000001-K' AND folio = 1;
    IF v_txt <> 'Calza con OC 99001 y recepción en Softland' THEN RAISE EXCEPTION 'T04 folio 1: %', v_txt; END IF;
    SELECT cruce_razon INTO v_txt FROM sii_dte_recibido WHERE rut_emisor = '99000001-K' AND folio = 2;
    IF v_txt <> 'Monto 8 % mayor que la OC 99002' THEN RAISE EXCEPTION 'T04 folio 2: %', v_txt; END IF;
    SELECT cruce_razon INTO v_txt FROM sii_dte_recibido WHERE rut_emisor = '99000001-K' AND folio = 3;
    IF v_txt NOT LIKE 'Sin OC: el proveedor tiene % OC aprobadas y ninguna calza con este monto' THEN RAISE EXCEPTION 'T04 folio 3: %', v_txt; END IF;
    SELECT cruce_razon INTO v_txt FROM sii_dte_recibido WHERE rut_emisor = '99000001-K' AND folio = 4;
    IF v_txt <> 'Calza con OC 99004, pero no hay recepción registrada' THEN RAISE EXCEPTION 'T04 folio 4: %', v_txt; END IF;
    SELECT cruce_razon INTO v_txt FROM sii_dte_recibido WHERE rut_emisor = '99000001-K' AND folio = 5;
    IF v_txt <> 'La OC 99003 es de otro proveedor' THEN RAISE EXCEPTION 'T04 folio 5: %', v_txt; END IF;
    SELECT estado INTO v_txt FROM sii_dte_recibido WHERE rut_emisor = '99000001-K' AND folio = 6;
    IF v_txt <> 'tacita' THEN RAISE EXCEPTION 'T04 folio 6 debió quedar tácita: %', v_txt; END IF;
    SELECT estado INTO v_txt FROM sii_dte_recibido WHERE rut_emisor = '99000001-K' AND folio = 1;
    IF v_txt <> 'calza' THEN RAISE EXCEPTION 'T04 folio 1 estado: %', v_txt; END IF;
    -- Re-carga parcial (como el XML: solo referencias) no borra la fecha de recepción.
    PERFORM rpc_sii_cargar_dte(S, jsonb_build_array(jsonb_build_object('rut_emisor','99000001-K','tipo_dte',33,'folio',3,'fuente','xml')));
    IF (SELECT fecha_recepcion_sii IS NULL OR total <> 925555 OR NOT ('xml' = ANY (fuente))
          FROM sii_dte_recibido WHERE rut_emisor = '99000001-K' AND folio = 3) THEN
        RAISE EXCEPTION 'T04 la recarga parcial borró datos';
    END IF;
    RAISE NOTICE 'T04 OK carga + cruce en palabras';

    -- T05 ─ bodeguero sin permiso de finanzas
    PERFORM pg_temp.como_usuario(v_bod);
    SET LOCAL ROLE authenticated;
    v_ok := false;
    BEGIN PERFORM rpc_sii_bandeja(90);
    EXCEPTION WHEN insufficient_privilege THEN v_ok := true; END;
    IF NOT v_ok THEN RAISE EXCEPTION 'T05 FALLA: bodeguero vio la bandeja'; END IF;
    RESET ROLE;
    SELECT id INTO v_id FROM sii_dte_recibido WHERE folio = 2 AND rut_emisor = '99000001-K';
    PERFORM pg_temp.como_usuario(v_bod);
    SET LOCAL ROLE authenticated;
    v_ok := false;
    BEGIN PERFORM rpc_sii_decidir(v_id, 'RCD', 'Monto mayor que la OC');
    EXCEPTION WHEN insufficient_privilege THEN v_ok := true; END;
    IF NOT v_ok THEN RAISE EXCEPTION 'T05 FALLA: bodeguero decidió'; END IF;
    v_ok := false;
    BEGIN PERFORM 1 FROM sii_accion_cola LIMIT 1;
    EXCEPTION WHEN insufficient_privilege THEN v_ok := true; END;
    IF NOT v_ok THEN RAISE EXCEPTION 'T05 FALLA: authenticated leyó la cola directo'; END IF;
    RESET ROLE;
    RAISE NOTICE 'T05 OK bodeguero sin acceso';

    -- T06 ─ administrador
    SELECT id INTO v_id6 FROM sii_dte_recibido WHERE folio = 6 AND rut_emisor = '99000001-K';
    PERFORM pg_temp.como_usuario(v_admin);
    SET LOCAL ROLE authenticated;
    v_r := rpc_sii_bandeja(90);
    IF NOT (v_r->>'puede_decidir')::BOOLEAN THEN RAISE EXCEPTION 'T06 admin sin puede_decidir'; END IF;
    IF (SELECT count(*) FROM jsonb_array_elements(v_r->'dtes') e WHERE e->>'rut_emisor' = '99000001-K') <> 6 THEN
        RAISE EXCEPTION 'T06 bandeja incompleta';
    END IF;
    IF (v_r->'kpi'->>'sin_oc')::INT < 1 OR (v_r->'kpi'->>'monto_en_riesgo')::NUMERIC < 1190000 THEN
        RAISE EXCEPTION 'T06 KPI: %', v_r->'kpi';
    END IF;
    v_ok := false;
    BEGIN PERFORM rpc_sii_decidir(v_id, 'RCD', 'malo');
    EXCEPTION WHEN raise_exception THEN v_ok := true; END;
    IF NOT v_ok THEN RAISE EXCEPTION 'T06 FALLA: reclamo con motivo corto'; END IF;
    v_r := rpc_sii_decidir(v_id, 'RCD', 'Monto 8 % mayor que la OC acordada');
    v_cola := (v_r->>'cola_id')::UUID;
    v_ok := false;
    BEGIN PERFORM rpc_sii_decidir(v_id, 'ACD', NULL);
    EXCEPTION WHEN raise_exception THEN v_ok := true; END;
    IF NOT v_ok THEN RAISE EXCEPTION 'T06 FALLA: decidió dos veces'; END IF;
    v_ok := false;
    BEGIN PERFORM rpc_sii_decidir(v_id6, 'ACD', NULL);
    EXCEPTION WHEN raise_exception THEN v_ok := true; END;
    IF NOT v_ok THEN RAISE EXCEPTION 'T06 FALLA: aceptó una vencida'; END IF;
    RESET ROLE;
    IF (SELECT count(*) FROM sii_accion_cola WHERE id = v_cola AND estado = 'pendiente' AND accion = 'RCD'
           AND solicitado_por = v_admin AND motivo LIKE 'Monto 8 %') <> 1 THEN
        RAISE EXCEPTION 'T06 no quedó la fila en la cola';
    END IF;
    IF (SELECT estado FROM sii_dte_recibido WHERE id = v_id) <> 'reclamar' THEN RAISE EXCEPTION 'T06 estado'; END IF;
    RAISE NOTICE 'T06 OK admin decide; queda en la cola con quién y cuándo';

    -- T07 ─ el agente procesa la cola
    PERFORM pg_temp.como_anon();
    SET LOCAL ROLE anon;
    -- [MIG772] El agente pide la cola en modo real. En esta prueba todo ocurre
    -- en la misma transacción (mismo NOW()), así que la decisión cuenta como
    -- tomada al activar el modo real y sale sin confirmación.
    v_r := rpc_sii_cola_pendiente(S, 'real');
    IF (SELECT count(*) FROM jsonb_array_elements(v_r) e WHERE (e->>'id')::UUID = v_cola) <> 1 THEN
        RAISE EXCEPTION 'T07 la cola no trae la acción';
    END IF;
    v_r := rpc_sii_cola_resultado(S, v_cola, -1, 'Error Interno', NULL);
    IF v_r->>'estado' <> 'pendiente' THEN RAISE EXCEPTION 'T07 -1 debía reintentar: %', v_r; END IF;
    v_r := rpc_sii_cola_resultado(S, v_cola, 0, 'Acción Completada OK', NULL);
    IF v_r->>'estado' <> 'enviado' THEN RAISE EXCEPTION 'T07 0 debía quedar enviado: %', v_r; END IF;
    PERFORM rpc_sii_agente_latido(S, '{"modo":"simulacion","equipo":"PC-PRUEBA","version":"1.0"}'::jsonb);
    RESET ROLE;
    IF (SELECT estado || '/' || estado_sii FROM sii_dte_recibido WHERE id = v_id) <> 'enviado/RCD' THEN
        RAISE EXCEPTION 'T07 la factura no quedó enviada';
    END IF;
    IF (SELECT modo FROM sii_agente_estado WHERE id = 1) <> 'simulacion' THEN RAISE EXCEPTION 'T07 latido'; END IF;
    RAISE NOTICE 'T07 OK agente: reintento y envío';

    -- T08 ─ cancelar una decisión pendiente
    SELECT id INTO v_id FROM sii_dte_recibido WHERE folio = 1 AND rut_emisor = '99000001-K';
    PERFORM pg_temp.como_usuario(v_admin);
    SET LOCAL ROLE authenticated;
    v_r := rpc_sii_decidir(v_id, 'ACD', NULL);
    PERFORM rpc_sii_cancelar((v_r->>'cola_id')::UUID);
    RESET ROLE;
    IF (SELECT estado FROM sii_dte_recibido WHERE id = v_id) <> 'calza' THEN RAISE EXCEPTION 'T08 no volvió a calza'; END IF;
    RAISE NOTICE 'T08 OK cancelar';

    RAISE NOTICE 'TODAS LAS PRUEBAS MIG766 OK';
END $$;

ROLLBACK;
