# Agente SII — facturas de proveedores (MIG766)

`database/scripts/sii-sync.ps1` corre en **un PC de la oficina** (el mismo de `softland-sync.ps1` sirve). Usa el **certificado digital** instalado en ese PC para leer del SII las facturas que recibe la empresa y subirlas a SICOM. En la pantalla **Finanzas › Facturas proveedores** una persona decide si **acepta** o **reclama** cada factura. Después el agente envía esa decisión al SII.

## Qué hace y qué no hace

| Hace | No hace |
|---|---|
| Pide un token al SII con el certificado: semilla, firma y token ([autenticacion.pdf](https://www.sii.cl/factura_electronica/factura_mercado/autenticacion.pdf)). | No sube el certificado ni su clave a ninguna parte (SICOM, Supabase, git). |
| Lee los CSV del **Registro de Compras y Ventas** que usted deja en la carpeta `rcv`, y los XML de facturas que deja en la carpeta `xml`. | No acepta ni reclama **nada por su cuenta**: solo envía lo que una persona decidió en SICOM. |
| Pregunta al **Registro de Reclamo** del SII la fecha de recepción y los eventos de cada factura que tiene el plazo abierto ([WS v1.2](https://www.sii.cl/factura_electronica/Webservice_Registro_Reclamo_DTE_V1.2.pdf)). | En **modo simulación** (así parte) no envía aceptaciones ni reclamos al SII, aunque las lecturas sí se hacen. |
| Sube todo a SICOM con un secreto propio (`sii_sync`). SICOM guarda solo el hash del secreto. | No escribe en Softland. |

## Antes de empezar (lo hace el dueño)

1. **El certificado digital.** Tiene que ser de una persona que el SII reconozca como **representante legal o usuario autorizado de la empresa receptora**. Si el usuario solo tiene permiso de consulta, el SII rechaza las acciones con el código 17.
   - Lo recomendado es instalar el certificado en el **almacén personal de Windows** del usuario que corre la tarea (doble clic en el `.pfx` › «Usuario actual»). Al importarlo, **no** marque «exportable».
   - La otra opción es un archivo `.pfx` en el disco del PC. Su clave queda cifrada con DPAPI y solo ese usuario de Windows en ese PC puede descifrarla.
2. **Node y el repositorio** en el PC: los mismos que usa `softland-sync.ps1`. Hacen falta `frontend\.env.local` y `.env.supabase-admin.local` para registrar el secreto.
3. Avisar a quien decide en SICOM. Por defecto pueden decidir **administrador** y **gerencia** (permiso «finanzas: aprobar»). Para que otro rol decida, se agrega en Admin › Permisos.

## Instalación paso a paso

Abra PowerShell **con el usuario de Windows que va a correr la tarea**, en `database\scripts`.

```powershell
# 1. Configurar: elige el certificado, guarda todo cifrado y registra el secreto en SICOM.
#    Parte en MODO SIMULACIÓN.
powershell -ExecutionPolicy Bypass -File .\sii-sync.ps1 -Configurar -RutEmpresa <RUT-empresa> -Ambiente certificacion
#    (con archivo: agregue -Pfx C:\ruta\certificado.pfx y le pedirá la clave)

# 2. Probar que el SII acepta el certificado (solo autentica)
powershell -ExecutionPolicy Bypass -File .\sii-sync.ps1 -ProbarToken

# 3. Una corrida a mano: lee, sube y deja en el log lo que «habría enviado»
powershell -ExecutionPolicy Bypass -File .\sii-sync.ps1

# 4. Programador de tareas: cada 2 horas de 08:00 a 20:00
powershell -ExecutionPolicy Bypass -File .\sii-sync.ps1 -InstalarTarea
```

Puede usar el ambiente de **certificación** del SII (maullin / ws2) para probar las acciones sin efecto legal, siempre que la empresa esté habilitada en ese ambiente. Cuando todo funcione, vuelva a configurar con `-Ambiente produccion`.

### Carpetas (en Documentos\SICOM-SII)

- `rcv\` — aquí van los CSV del RCV. En sii.cl › Servicios online › Factura electrónica › **Registro de Compras y Ventas** ([página oficial](https://www.sii.cl/servicios_online/1039-3256.html)), entre a **Compras** del mes actual y del anterior y use «Descargar detalles» en **Registro** y en **Pendientes**. No cambie el nombre del archivo: de ahí sale la sección.
- `xml\` — aquí van los XML de las facturas (los adjuntos del correo de intercambio, o los que guarda el DTE de Softland). Traen la **OC (801)** y la **guía (52)** que cita la factura, y con eso el cruce es exacto.
  - **Manda el SII (MIG772).** Si la factura ya vino en el RCV, el XML solo agrega las referencias (OC, guía). El neto, el IVA y el total se quedan con lo que dice el SII. Si el total del XML es distinto, la pantalla muestra **«XML no coincide con el SII»**.
  - Si el XML llega antes que el RCV, sus montos se usan mientras tanto y el RCV los corrige cuando llega.
  - El agente **descarta** el XML que no trae `RUTRecep` o que fue emitido a otro RUT: no es una factura recibida por la empresa. Lo deja anotado en el log («descartado folio … el receptor … no es la empresa»).
- `procesados\` — el agente mueve aquí lo que ya leyó.

La descarga automática del RCV (`-RcvAutomatico`) es **experimental**. Usa un servicio interno del sitio del SII que el SII **no publica** como web service, así que puede dejar de funcionar sin aviso. Si falla, el agente sigue con los CSV.

### Activar el envío real

Hágalo solo después de revisar algunos días el log y la pantalla:

```powershell
powershell -ExecutionPolicy Bypass -File .\sii-sync.ps1 -ActivarEnvioReal     # pide escribir: ENVIAR AL SII
powershell -ExecutionPolicy Bypass -File .\sii-sync.ps1 -VolverASimulacion    # para volver atrás
```

La pantalla de SICOM muestra si el agente está en simulación y cuándo se conectó por última vez.

#### Lo decidido en simulación no se envía de golpe (MIG772)

Mientras el agente está en simulación, las aceptaciones y los reclamos se guardan en la cola, pero no salen al SII.

- **Al activar el modo real**, SICOM anota la hora de activación. Desde ese momento el agente envía solo:
  - lo que se decida **después** de activar el modo real, y
  - lo que una persona **confirme** en la pantalla.
- **Lo decidido antes de activar** queda **«por confirmar»**. Puede estar desactualizado: la factura pudo cambiar o pudo quedar aceptada sola.
- **Cómo confirmar:** en *Finanzas › Facturas de proveedores* aparece el aviso «N decisiones tomadas en simulación». Hay un botón **Confirmar envío** en cada factura y otro **Confirmar todas** en el aviso. También se puede **Deshacer**.
- **Solo en modo real:** confirmar exige que el agente ya esté en modo real. Si se confirma antes, SICOM no lo acepta.
- **Al volver a simulación** (`-VolverASimulacion`) no se envía nada. Al activarlo otra vez cuenta la nueva hora: todo lo pendiente decidido o confirmado antes vuelve a quedar por confirmar.
- **El agente informa su modo** al pedir la cola. Si un agente antiguo no lo informa, SICOM le entrega solo lo habilitado, nunca lo pendiente de confirmar.

## Facturas que solo llegan al SII (MIG767)

Algunas facturas de proveedores existen en el SII, pero nunca llegan al buzón DTE de Softland y el proveedor tampoco manda el XML. Son las que hoy se pierden: quedan aceptadas tácitamente y además arriesgan el crédito fiscal si no se registran en Softland a tiempo.

- **La lista de facturas sale del RCV del SII** (CSV de Registro y de Pendientes), no de Softland ni de los XML. Una factura que está solo en el RCV entra igual a la bandeja, con su plazo (recepción SII + 8 días corridos), y se puede aceptar o reclamar. El Registro de Reclamo solo pide RUT del emisor, tipo y folio: **no necesita el XML**.
- **Fecha de recepción.** El CSV del detalle del RCV trae la columna «Fecha Recepcion». Si un CSV no la trae, o la factura llegó por otra vía, el agente la pide con `consultarFechaRecepcionSii`, empezando por las que no tienen XML.
- **En pantalla, cada factura dice su origen:**
  - «Solo en el SII: no llegó a Softland»
  - «Sin XML: pídela al proveedor o descárgala del SII»
  - «Cruce aproximado, sin XML»: sin XML no se sabe qué OC cita la factura, así que se cruza por RUT del proveedor + monto (±1 %) y por folio contra la recepción.
- **Indicador y filtro «Solo en el SII»:** cuántas facturas y cuánto monto.
- **Cruce inverso.** «En Softland pero no en el SII» lista los documentos registrados en la contabilidad de Softland que no aparecen en el RCV del mismo período.
- **De dónde sale «en Softland».** `softland-sync.ps1` copia ahora los documentos con auxiliar de la contabilidad (`cwmovim`, comprobantes vigentes desde 2026; sección 3c). Una factura del SII calza si coinciden RUT, folio y monto, o RUT y folio con un tipo de documento que ya calzó en otras 3 facturas. Mientras no haya datos de Softland para esa fecha, la pantalla no acusa «solo en el SII».
  - La consulta a `cwmovim` no se pudo probar contra el servidor Softland desde este PR. Si falla, el log lo dice («Documentos de compra: no se pudieron copiar…») y el resto de la copia sigue.

### Recomendaciones

- **Revisar la casilla de intercambio en sii.cl.** La causa más probable de que 20-30 % de las facturas no lleguen a Softland es que la casilla de correo de intercambio registrada en el SII no es la que lee Softland. Se revisa y se corrige en el sitio del SII, en la sección de factura electrónica.
- **Decidir antes del día 7.** La pantalla pone en ámbar las facturas a las que les quedan 2-3 días y en rojo las que vencen hoy o mañana.
- **Conciliar el RCV con Softland cada mes, antes del F29.** Las «solo en el SII» hay que registrarlas en Softland; las «en Softland pero no en el SII» hay que revisarlas.
- **Acuse de recibo (ERM).** Además de aceptar el contenido (ACD), se puede dar acuse de recibo de mercaderías o servicios (Ley 19.983). Con eso la factura queda aceptada sin vuelta atrás.
- **Opción B para no descargar CSV a mano (no contratada ni integrada):** hay servicios que entregan el RCV por API. Por ejemplo, Fintoc tiene una API REST del RCV que incluye la pestaña Pendientes y el estado (aceptada en plazo, tácita, reclamada), carga 12 meses y refresca el mes actual y el anterior. Otras alternativas chilenas: LibreDTE, SimpleAPI, Facturación.cl o el proveedor de factura electrónica de la empresa.

## Dónde mirar

- Log: `%LOCALAPPDATA%\SICOM\sii-sync\sii-sync.log`. Las líneas `SIMULACION:` dicen lo que se habría enviado.
- Configuración cifrada: `%LOCALAPPDATA%\SICOM\sii-sync\config.dpapi`. No sirve si la copian a otro PC o a otro usuario.
- Pruebas del agente (sin certificado real): `powershell -File database\scripts\tests\sii-sync.tests.ps1`.

## Rotar o retirar

- **Rotar el secreto:** vuelva a ejecutar `-Configurar`. El secreto anterior deja de valer.
- **Cambiar de certificado (por vencimiento):** instale el nuevo y vuelva a ejecutar `-Configurar`.
- **Retirar el agente:** borre la tarea «SICOM - SII sync» y la carpeta `%LOCALAPPDATA%\SICOM\sii-sync`. En SICOM, las decisiones pendientes quedan en la cola sin enviarse.

## Lo que no se pudo verificar sin el certificado real

- Que el SII acepte la firma de la semilla. Se probó con un certificado de prueba generado en memoria: la firma es válida y tiene la forma exacta del ejemplo oficial (C14N, RSA-SHA1, digest SHA1, KeyInfo con RSAKeyValue y X509Certificate). Lo confirma el primer `-ProbarToken`.
- El formato exacto de las respuestas SOAP del Registro de Reclamo, porque los ejemplos del manual oficial son imágenes. El agente lee las etiquetas por su nombre (`codResp`, `descResp`, `listaEventosDoc`…) y toma el namespace del WSDL.
- La descarga automática del RCV (no documentada por el SII).

## Plazos y efectos legales (resumen)

- La Ley 19.983 (modificada por la Ley 20.956) da **8 días corridos** desde la recepción de la factura en el SII para reclamar su contenido o la falta total o parcial de la mercadería. Si no se reclama en ese plazo, la factura queda **aceptada tácitamente**. Pasado el plazo, el SII responde con el código 8 y no registra nada.
- Un reclamo o una aceptación registrados en el SII **no se pueden deshacer**: el SII rechaza reclamar una factura ya aceptada (código 11) y aceptar una ya reclamada (código 12). En SICOM se puede deshacer una decisión solo mientras el agente no la haya enviado.
- El motivo que se escribe en SICOM **no viaja al SII**, porque el web service no tiene ese campo. Queda en SICOM como respaldo, para conversar con el proveedor.
