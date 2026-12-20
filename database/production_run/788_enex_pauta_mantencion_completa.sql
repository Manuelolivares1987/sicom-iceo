-- SICOM-ICEO | 788 — Pauta de mantención ENEX completa (aplicada en producción el 19-12-2026, antes que la 787)
-- Los textos ya van con su redacción final: en producción se corrigieron en un segundo paso.
-- Pautas de mantención ENEX: la unión más completa (OT Fortuna 28-10-26 + OT Valle Amanda + correo supervisor 18-12)
-- Solo agrega ítems y corre al final el bloque de fotos. No borra ni cambia ítems usados.
CREATE TEMP TABLE nuevos(pauta text, bo int, bloque text, orden int, codigo text, descripcion text, tipo text) ON COMMIT DROP;
INSERT INTO nuevos VALUES
('PAUTA-MANT-EESS',0,'0. Datos del servicio',8,'EQ.1','Surtidor N.º 1: estado al terminar','texto'),
('PAUTA-MANT-EESS',0,'0. Datos del servicio',9,'EQ.2','Surtidor N.º 2: estado al terminar','texto'),
('PAUTA-MANT-EESS',0,'0. Datos del servicio',10,'EQ.3','Surtidor N.º 3: estado al terminar','texto'),
('PAUTA-MANT-EESS',0,'0. Datos del servicio',11,'EQ.4','Surtidor N.º 4: estado al terminar','texto'),
('PAUTA-MANT-EESS',1,'1. Surtidores EESS',9,'SUR.9','Revisión del conjunto hidráulico: mangueras, acoples, niveles y fugas','ok_nook'),
('PAUTA-MANT-EESS',1,'1. Surtidores EESS',10,'SUR.10','Revisión del compartimiento eléctrico y electrónico: conexiones, cableado, polvo, humedad y temperatura','ok_nook'),
('PAUTA-MANT-EESS',1,'1. Surtidores EESS',11,'SUR.11','Sellos instalados o verificados, con su número','ok_nook'),
('PAUTA-MANT-EESS',1,'1. Surtidores EESS',12,'SUR.12','Limpieza general del surtidor y del área de trabajo','ok_nook'),
('PAUTA-MANT-EESS',9,'9. Estanques verticales / horizontales',1,'ESA.1','Limpieza y reapriete de conexiones a tierra','ok_nook'),
('PAUTA-MANT-EESS',9,'9. Estanques verticales / horizontales',2,'ESA.2','Revisión de medidor mecánico de nivel / telemedición y control','ok_nook'),
('PAUTA-MANT-EESS',9,'9. Estanques verticales / horizontales',3,'ESA.3','Revisión de fundación','ok_nook'),
('PAUTA-MANT-EESS',9,'9. Estanques verticales / horizontales',4,'ESA.4','Revisión de anclajes','ok_nook'),
('PAUTA-MANT-EESS',10,'10. Tubería y válvulas',1,'TVA.1','Pruebas de presión','ok_nook'),
('PAUTA-MANT-EESS',10,'10. Tubería y válvulas',2,'TVA.2','Revisión de operación de válvulas','ok_nook');
INSERT INTO nuevos
SELECT p.pauta, x.* FROM (VALUES ('PAUTA-MANT-PET'),('PAUTA-MANT-SM')) p(pauta), (VALUES
(3,'3. Tableros eléctricos',5,'TAB.5','Mediciones de voltaje y amperaje','ok_nook'),
(3,'3. Tableros eléctricos',6,'TAB.6','Revisión / cambio de rótulos','ok_nook'),
(3,'3. Tableros eléctricos',7,'TAB.7','Revisión de la estructura del gabinete','ok_nook'),
(3,'3. Tableros eléctricos',8,'TAB.8','Revisión de protectores diferenciales','ok_nook'),
(3,'3. Tableros eléctricos',9,'TAB.9','Verificación de existencia de planos unilineales','ok_nook'),
(3,'3. Tableros eléctricos',10,'TAB.10','Revisión del compartimiento eléctrico y electrónico: conexiones, cableado, polvo, humedad y temperatura','ok_nook'),
(4,'4. Bombas y medición',6,'BOM.6','Revisión del conjunto hidráulico: mangueras, acoples, niveles y fugas','ok_nook'),
(4,'4. Bombas y medición',7,'BOM.7','Sellos instalados o verificados, con su número','ok_nook'),
(6,'6. Instalación y entorno',1,'IEL.1','Revisión de compuestos de sellos de la instalación eléctrica','ok_nook'),
(6,'6. Instalación y entorno',2,'CAR.1','Mantenimiento de carretes de cable a tierra','ok_nook'),
(6,'6. Instalación y entorno',3,'LUM.1','Revisar luminaria','ok_nook'),
(6,'6. Instalación y entorno',4,'LIM.1','Limpieza general del equipo y del área de trabajo','ok_nook')) x;
INSERT INTO nuevos VALUES
('PAUTA-MANT-PET',0,'0. Datos del servicio',8,'EQ.1','Petrolera: estado al terminar','texto'),
('PAUTA-MANT-SM',0,'0. Datos del servicio',8,'EQ.1','Semimóvil: estado al terminar','texto');

DO $g$ DECLARE c text; BEGIN
  SELECT string_agg(DISTINCT v.codigo, ',') INTO c FROM v_enex_pauta_lugar_items v JOIN nuevos n ON n.codigo = v.codigo;
  IF c IS NOT NULL THEN RAISE EXCEPTION 'Código ya usado en el plan por lugar: %', c; END IF;
END $g$;

-- El registro fotográfico queda siempre al final
UPDATE enex_pauta_items i SET bloque_orden = 11, bloque = '11. Registro fotográfico'
  FROM enex_pautas p WHERE p.id = i.pauta_id AND p.codigo = 'PAUTA-MANT-EESS' AND i.activo AND i.codigo LIKE 'FOT.%';
UPDATE enex_pauta_items i SET bloque_orden = 7, bloque = '7. Registro fotográfico'
  FROM enex_pautas p WHERE p.id = i.pauta_id AND p.codigo IN ('PAUTA-MANT-PET','PAUTA-MANT-SM') AND i.activo AND i.codigo LIKE 'FOT.%';

INSERT INTO enex_pauta_items (pauta_id, bloque, bloque_orden, orden, codigo, descripcion, periodicidad, tipo_campo, requiere_foto, obligatorio, activo)
SELECT p.id, n.bloque, n.bo, n.orden, n.codigo, n.descripcion, 'trimestral', n.tipo, false, false, true
  FROM nuevos n JOIN enex_pautas p ON p.codigo = n.pauta
 WHERE NOT EXISTS (SELECT 1 FROM enex_pauta_items i WHERE i.pauta_id = p.id AND i.codigo = n.codigo AND i.activo);

DO $c$ DECLARE r record; m text := ''; BEGIN
  FOR r IN SELECT p.codigo, count(*) n, count(DISTINCT i.codigo) d, count(DISTINCT i.bloque) b, count(DISTINCT i.bloque_orden) bo
             FROM enex_pauta_items i JOIN enex_pautas p ON p.id = i.pauta_id
            WHERE i.activo AND p.codigo LIKE 'PAUTA-MANT-%' GROUP BY 1 LOOP
    m := m || format('%s: %s items, %s bloques; ', r.codigo, r.n, r.b);
    IF r.n <> r.d OR r.b <> r.bo THEN RAISE EXCEPTION 'Duplicados en %', m; END IF;
  END LOOP;
  RAISE NOTICE '%', m;
END $c$;
