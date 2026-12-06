# ============================================================================
# Pruebas del agente SII (MIG766) - sin certificado real y sin llamar al SII.
#   powershell -NoProfile -ExecutionPolicy Bypass -File database\scripts\tests\sii-sync.tests.ps1
# - La firma de la semilla se prueba con un certificado RSA de PRUEBA creado en
#   memoria (no se guarda en ningun almacen ni archivo) y se verifica como lo
#   hace el SII: firma valida con la llave del KeyInfo y la forma exacta del
#   ejemplo oficial (Figura 1.4 de autenticacion.pdf).
# - Las respuestas de semilla y token son las de las Figuras 1.8 y 1.9 del
#   mismo manual. Lo que NO se puede verificar aqui: que el SII acepte la
#   firma de un certificado real (requiere el certificado de la empresa).
# - Datos ficticios: RUT 99.000.00x, folios y montos inventados.
# ============================================================================
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '..\lib\sii-funciones.ps1')

$script:fallas = 0; $script:ok = 0
function Afirmar([bool]$cond, [string]$nombre) {
    if ($cond) { $script:ok++; Write-Output "  ok    $nombre" }
    else { $script:fallas++; Write-Output "  FALLA $nombre" }
}
function Debe-Fallar([scriptblock]$b, [string]$nombre) {
    $fallo = $false; try { & $b | Out-Null } catch { $fallo = $true }
    Afirmar $fallo $nombre
}

Write-Output 'RUT'
Afirmar ((Get-DvRut '12345678') -eq '5') 'DV modulo 11 (12.345.678-5)'
$r = Split-Rut '012.345.678-5'
Afirmar ($r.numero -eq '12345678' -and $r.dv -eq '5' -and $r.valido -and $r.texto -eq '12345678-5') 'Split-Rut normaliza y valida'
Afirmar (-not (Split-Rut '12345678-9').valido) 'Split-Rut detecta DV malo'

Write-Output 'XML solo de la empresa (RUTRecep, MIG772)'
$lote = @(
    [ordered]@{ rut_emisor = '99000001-K'; folio = 1; total = 100; rut_receptor = '12345678-5' },
    [ordered]@{ rut_emisor = '99000001-K'; folio = 2; total = 200; rut_receptor = $null },
    [ordered]@{ rut_emisor = '99000001-K'; folio = 3; total = 300; rut_receptor = '99000000-0' },
    [ordered]@{ rut_emisor = '99000001-K'; folio = 4; total = 400; rut_receptor = '012.345.678-5' })
$sel = Select-DteDeEmpresa $lote '12.345.678-5'
Afirmar (@($sel.conservados).Count -eq 2 -and $sel.conservados[0].folio -eq 1 -and $sel.conservados[1].folio -eq 4) 'conserva los emitidos a la empresa (RUT normalizado)'
Afirmar (-not $sel.conservados[0].Contains('rut_receptor')) 'lo que se sube no lleva rut_receptor'
Afirmar (@($sel.descartados).Count -eq 2 -and $sel.descartados[0].folio -eq 2 -and $sel.descartados[1].folio -eq 3) 'descarta sin RUTRecep y con otro RUTRecep'

Write-Output 'Respuestas de autenticacion (ejemplos oficiales)'
$semillaSoap = @'
<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
 <soapenv:Body>
  <ns1:getSeedResponse soapenv:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/" xmlns:ns1="https://palena.sii.cl/DTEWS/CrSeed.jws">
   <getSeedReturn xsi:type="xsd:string">&lt;?xml version=&quot;1.0&quot; encoding=&quot;UTF-8&quot;?&gt;
&lt;SII:RESPUESTA xmlns:SII=&quot;http://www.sii.cl/XMLSchema&quot;&gt;&lt;SII:RESP_HDR&gt;&lt;ESTADO&gt;00&lt;/ESTADO&gt;&lt;/SII:RESP_HDR&gt;&lt;SII:RESP_BODY&gt;&lt;SEMILLA&gt;000000000078&lt;/SEMILLA&gt;&lt;/SII:RESP_BODY&gt;&lt;/SII:RESPUESTA&gt;</getSeedReturn>
  </ns1:getSeedResponse>
 </soapenv:Body>
</soapenv:Envelope>
'@
$s = ConvertFrom-RespuestaAuth $semillaSoap
Afirmar ($s.estado -eq '00' -and $s.semilla -eq '000000000078') 'Figura 1.8: semilla 000000000078, estado 00'

$tokenSoap = @'
<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
 <soapenv:Body>
  <ns1:getTokenResponse soapenv:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/" xmlns:ns1="http://palena.sii.cl/DTEWS/GetTokenFromSeed.jws">
   <getTokenReturn xsi:type="xsd:string">&lt;?xml version=&quot;1.0&quot; encoding=&quot;UTF-8&quot;?&gt;
&lt;SII:RESPUESTA xmlns:SII=&quot;http://www.sii.cl/XMLSchema&quot;&gt;&lt;SII:RESP_HDR&gt;&lt;ESTADO&gt;00&lt;/ESTADO&gt;&lt;GLOSA&gt;Token Creado&lt;/GLOSA&gt;&lt;/SII:RESP_HDR&gt;&lt;SII:RESP_BODY&gt;&lt;TOKEN&gt;XAuSbYXiNh9Ik&lt;/TOKEN&gt;&lt;/SII:RESP_BODY&gt;&lt;/SII:RESPUESTA&gt;</getTokenReturn>
  </ns1:getTokenResponse>
 </soapenv:Body>
</soapenv:Envelope>
'@
$t = ConvertFrom-RespuestaAuth $tokenSoap
Afirmar ($t.estado -eq '00' -and $t.token -eq 'XAuSbYXiNh9Ik' -and $t.glosa -eq 'Token Creado') 'Figura 1.9: token creado'

Write-Output 'Firma de la semilla (certificado de PRUEBA en memoria)'
$rsa = [Security.Cryptography.RSA]::Create(2048)
$req = New-Object Security.Cryptography.X509Certificates.CertificateRequest('CN=PRUEBA SICOM SII, O=Prueba', $rsa,
    [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pkcs1)
$cert = $req.CreateSelfSigned([DateTimeOffset]::Now.AddDays(-1), [DateTimeOffset]::Now.AddDays(1))
$firmado = New-SemillaFirmada '000000000078' $cert
$doc = New-Object Xml.XmlDocument; $doc.PreserveWhitespace = $true; $doc.LoadXml($firmado)
$ns = New-Object Xml.XmlNamespaceManager($doc.NameTable); $ns.AddNamespace('ds', 'http://www.w3.org/2000/09/xmldsig#')
Afirmar ($doc.SelectSingleNode('/getToken/item/Semilla').InnerText -eq '000000000078') 'raiz getToken/item/Semilla (Figura 1.4)'
Afirmar ($doc.SelectSingleNode('/getToken/ds:Signature/ds:SignedInfo/ds:CanonicalizationMethod', $ns).GetAttribute('Algorithm') -eq 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315') 'C14N 20010315'
Afirmar ($doc.SelectSingleNode('//ds:SignatureMethod', $ns).GetAttribute('Algorithm') -eq 'http://www.w3.org/2000/09/xmldsig#rsa-sha1') 'RSA-SHA1 (no SHA-256 por defecto de .NET 4.7.1+)'
Afirmar ($doc.SelectSingleNode('//ds:DigestMethod', $ns).GetAttribute('Algorithm') -eq 'http://www.w3.org/2000/09/xmldsig#sha1') 'digest SHA1'
Afirmar ($doc.SelectSingleNode('//ds:Reference', $ns).GetAttribute('URI') -eq '') 'Reference URI=""'
Afirmar ($doc.SelectSingleNode('//ds:Transform', $ns).GetAttribute('Algorithm') -eq 'http://www.w3.org/2000/09/xmldsig#enveloped-signature') 'transform enveloped'
Afirmar ($null -ne $doc.SelectSingleNode('//ds:KeyInfo/ds:KeyValue/ds:RSAKeyValue/ds:Modulus', $ns) -and $doc.SelectSingleNode('//ds:RSAKeyValue/ds:Exponent', $ns).InnerText -eq 'AQAB') 'KeyInfo con Modulus y Exponent'
Afirmar ($doc.SelectSingleNode('//ds:X509Data/ds:X509Certificate', $ns).InnerText -eq [Convert]::ToBase64String($cert.RawData)) 'X509Certificate es el certificado'
Afirmar (Test-SemillaFirmada $firmado) 'firma valida (CheckSignature)'
Afirmar (-not (Test-SemillaFirmada ($firmado -replace '000000000078', '000000000079'))) 'semilla alterada -> firma invalida'
Debe-Fallar { New-SemillaFirmada '12a<x>' $cert } 'semilla no numerica rechazada'
$sinLlave = New-Object Security.Cryptography.X509Certificates.X509Certificate2(, $cert.RawData)
Debe-Fallar { New-SemillaFirmada '1' $sinLlave } 'certificado sin llave privada rechazado'

$sobre = New-SoapGetToken $firmado
$xs = New-Object Xml.XmlDocument; $xs.LoadXml($sobre)
Afirmar ($xs.SelectSingleNode("//*[local-name()='pszXml']").InnerText -eq $firmado) 'getToken lleva el XML firmado escapado en pszXml'

Write-Output 'Registro de Reclamo'
$sr = New-SoapReclamo 'ingresarAceptacionReclamoDoc' '99.000.001-K' 33 1002 'RCD' 'urn:prueba'
$xr = New-Object Xml.XmlDocument; $xr.LoadXml($sr)
$val = { param($n) $xr.SelectSingleNode("//*[local-name()='$n']").InnerText }
Afirmar ((& $val 'rutEmisor') -eq '99000001' -and (& $val 'dvEmisor') -eq 'K' -and (& $val 'tipoDoc') -eq '33' -and (& $val 'folio') -eq '1002' -and (& $val 'accionDoc') -eq 'RCD') 'ingresarAceptacionReclamoDoc con sus 5 parametros'
Afirmar ($xr.SelectSingleNode("//*[local-name()='ingresarAceptacionReclamoDoc']").NamespaceURI -eq 'urn:prueba') 'namespace leido del WSDL'
$sl = New-SoapReclamo 'listarEventosHistDoc' '99000001-K' 34 5 '' 'urn:prueba'
Afirmar ($sl -notmatch 'accionDoc') 'listarEventosHistDoc sin accionDoc'
Debe-Fallar { New-SoapReclamo 'ingresarAceptacionReclamoDoc' '99000001-K' 33 1 'XXX' } 'accion invalida rechazada'
Debe-Fallar { New-SoapReclamo 'ingresarAceptacionReclamoDoc' '99000001-K' 33 1 'acd' } 'accion en minusculas rechazada'
Debe-Fallar { New-SoapReclamo 'ingresarAceptacionReclamoDoc' '99000001-K' 52 1 'ACD' } 'guia (52) no opera en el registro'
Debe-Fallar { New-SoapReclamo 'borrarTodo' '99000001-K' 33 1 } 'metodo no permitido'

$wsdl = '<definitions xmlns="http://schemas.xmlsoap.org/wsdl/" targetNamespace="http://ws.ejemplo.sii.cl"/>'
Afirmar ((Get-NamespaceWsdl $wsdl) -eq 'http://ws.ejemplo.sii.cl') 'targetNamespace del WSDL'

$resp = @'
<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body>
<ns2:listarEventosHistDocResponse xmlns:ns2="http://ws.ejemplo.sii.cl"><return>
<codResp>15</codResp><descResp>Listado de eventos del documento</descResp>
<listaEventosDoc><codEvento>ACD</codEvento><descEvento>Acepta Contenido del Documento</descEvento><rutResponsable>99000009</rutResponsable><dvResponsable>3</dvResponsable><fechaEvento>04-12-2026 11:20:05</fechaEvento></listaEventosDoc>
</return></ns2:listarEventosHistDocResponse></S:Body></S:Envelope>
'@
$e = ConvertFrom-RespuestaReclamo $resp
Afirmar ($e.codResp -eq 15 -and $e.eventos.Count -eq 1 -and $e.eventos[0].codigo -eq 'ACD' -and $e.eventos[0].rut -eq '99000009-3' -and $e.eventos[0].fecha -eq '2026-12-04T11:20:05-03:00') 'listaEventosDoc -> eventos'
$ok0 = ConvertFrom-RespuestaReclamo '<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body><x><return><codResp>0</codResp><descResp>Accion Completada OK</descResp></return></x></S:Body></S:Envelope>'
Afirmar ($ok0.codResp -eq 0) 'codResp 0'
$f = ConvertFrom-RespuestaReclamo '<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body><S:Fault><faultstring>No autenticado</faultstring></S:Fault></S:Body></S:Envelope>'
Afirmar ($f.codResp -eq -1 -and $f.descResp -match 'No autenticado') 'SOAP Fault -> -1 (se reintenta)'
$fr = ConvertFrom-RespuestaFechaRecepcion '<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body><x><return>04-12-2026 10:15:30</return></x></S:Body></S:Envelope>'
Afirmar ($fr -eq '2026-12-04T10:15:30-03:00') 'fecha de recepcion SII en hora de Chile (verano -03)'
Afirmar ((ConvertTo-IsoChile '01/07/2026 09:00:00') -eq '2026-07-01T09:00:00-04:00') 'invierno -04'

Write-Output 'RCV (CSV del sitio del SII, datos ficticios)'
$csv = @'
Nro;Tipo Doc;Tipo Compra;RUT Proveedor;Razon Social;Folio;Fecha Docto;Fecha Recepcion;Fecha Acuse;Monto Exento;Monto Neto;Monto IVA Recuperable;Monto Iva No Recuperable;Codigo IVA No Rec.;Monto Total;Monto Neto Activo Fijo
1;33;Del Giro;99000001-K;PROVEEDOR DEMO UNO SPA;1002;01/12/2026;02/12/2026 16:40:12;;0;540000;102600;0;;642600;0
2;34;Del Giro;99000002-7;OTRO PROVEEDOR DEMO LTDA;77;30/11/2026;30/11/2026 09:05:00;;300000;0;0;0;;300000;0
3;61;Del Giro;99000001-K;PROVEEDOR DEMO UNO SPA;15;03/12/2026;03/12/2026 10:00:00;;0;-10000;-1900;0;;-11900;0
'@
$rcv = @(Read-RcvCsv 'RCV_COMPRA_PENDIENTE_99000000-0_202612.csv' $csv)
Afirmar ($rcv.Count -eq 3) '3 documentos'
Afirmar ($rcv[0].rut_emisor -eq '99000001-K' -and $rcv[0].folio -eq 1002 -and $rcv[0].neto -eq 540000 -and $rcv[0].iva -eq 102600 -and $rcv[0].total -eq 642600) 'montos y RUT'
Afirmar ($rcv[0].fecha_recepcion_sii -eq '2026-12-02T16:40:12-03:00' -and $rcv[0].fecha_emision -eq '2026-12-01') 'fecha de recepcion y emision'
Afirmar ($rcv[0].seccion_rcv -eq 'pendiente' -and $rcv[0].fuente -eq 'rcv_csv') 'seccion desde el nombre del archivo'
Afirmar ($rcv[1].tipo_dte -eq 34 -and $rcv[1].exento -eq 300000) 'exenta'
Debe-Fallar { Read-RcvCsv 'x.csv' "a;b;c`n1;2;3" } 'CSV ajeno rechazado'
$sinFecha = @(Read-RcvCsv 'RCV_COMPRA_REGISTRO_x_202612.csv' "Tipo Doc;RUT Proveedor;Razon Social;Folio;Fecha Docto;Monto Neto;Monto IVA Recuperable;Monto Total`n33;99000003-5;PROVEEDOR SOLO SII DEMO;2001;01/12/2026;200000;38000;238000")
Afirmar ($sinFecha.Count -eq 1 -and $null -eq $sinFecha[0].fecha_recepcion_sii -and $sinFecha[0].total -eq 238000) 'CSV sin Fecha Recepcion: entra igual y el agente la pide al SII'

Write-Output 'XML del DTE (referencias a OC y guia)'
$xml = @'
<?xml version="1.0" encoding="ISO-8859-1"?>
<EnvioDTE xmlns="http://www.sii.cl/SiiDte" version="1.0"><SetDTE ID="SetDoc">
<DTE version="1.0"><Documento ID="F1002T33"><Encabezado>
<IdDoc><TipoDTE>33</TipoDTE><Folio>1002</Folio><FchEmis>2026-12-01</FchEmis></IdDoc>
<Emisor><RUTEmisor>99000001-K</RUTEmisor><RznSoc>PROVEEDOR DEMO UNO SPA</RznSoc></Emisor>
<Receptor><RUTRecep>99000000-0</RUTRecep></Receptor>
<Totales><MntNeto>540000</MntNeto><TasaIVA>19</TasaIVA><IVA>102600</IVA><MntTotal>642600</MntTotal></Totales>
</Encabezado>
<Referencia><NroLinRef>1</NroLinRef><TpoDocRef>801</TpoDocRef><FolioRef>99002</FolioRef><FchRef>2026-11-20</FchRef></Referencia>
<Referencia><NroLinRef>2</NroLinRef><TpoDocRef>52</TpoDocRef><FolioRef>4455</FolioRef><FchRef>2026-11-28</FchRef></Referencia>
</Documento></DTE></SetDTE></EnvioDTE>
'@
$dx = @(Read-DteXml $null $xml)
Afirmar ($dx.Count -eq 1 -and $dx[0].folio -eq 1002 -and $dx[0].total -eq 642600 -and $dx[0].rut_receptor -eq '99000000-0') 'encabezado y totales'
Afirmar ($dx[0].referencias.Count -eq 2 -and $dx[0].referencias[0].tipo -eq '801' -and $dx[0].referencias[0].folio -eq '99002' -and $dx[0].referencias[1].tipo -eq '52') 'referencias OC 801 y guia 52'

Write-Output 'XXE: el XML que llega de la red no lee archivos del PC'
$secretoXxe = Join-Path ([IO.Path]::GetTempPath()) ("sii-xxe-" + [guid]::NewGuid().ToString('N') + '.txt')
Set-Content -Path $secretoXxe -Value 'SECRETO-XXE-NO-DEBE-SALIR' -Encoding ASCII
try {
    $uri = ([Uri]$secretoXxe).AbsoluteUri
    $soapXxe = "<?xml version=`"1.0`"?><!DOCTYPE r [<!ENTITY e SYSTEM `"$uri`">]><soapenv:Envelope xmlns:soapenv=`"http://schemas.xmlsoap.org/soap/envelope/`"><soapenv:Body><return><codResp>0</codResp><descResp>&e;</descResp></return></soapenv:Body></soapenv:Envelope>"
    $leido = $null; try { $leido = (ConvertFrom-RespuestaReclamo $soapXxe).descResp } catch { $leido = $null }
    Afirmar (-not ("$leido" -match 'SECRETO-XXE')) 'respuesta de reclamo no resuelve entidad externa'
    $leido = $null; try { $leido = ConvertFrom-RespuestaFechaRecepcion ($soapXxe -replace '<descResp>&e;</descResp>', '' -replace '<codResp>0</codResp>', '&e;') } catch { $leido = $null }
    Afirmar (-not ("$leido" -match 'SECRETO-XXE')) 'fecha de recepcion no resuelve entidad externa'
    $wsdlXxe = "<?xml version=`"1.0`"?><!DOCTYPE d [<!ENTITY e SYSTEM `"$uri`">]><definitions targetNamespace=`"&e;`"/>"
    $leido = $null; try { $leido = Get-NamespaceWsdl $wsdlXxe } catch { $leido = $null }
    Afirmar (-not ("$leido" -match 'SECRETO-XXE')) 'WSDL no resuelve entidad externa'
} finally { Remove-Item $secretoXxe -Force -ErrorAction SilentlyContinue }

Write-Output ''
Write-Output "Resultado: $($script:ok) ok, $($script:fallas) fallas"
if ($script:fallas -gt 0) { exit 1 }
