# ============================================================================
# sii-funciones.ps1 - Funciones del agente SII (MIG766), sin efectos.
# ----------------------------------------------------------------------------
# Las usa sii-sync.ps1 y las prueba tests/sii-sync.tests.ps1 (sin certificado
# real ni llamadas al SII: certificado de prueba generado en memoria y las
# respuestas de ejemplo de la documentacion oficial del SII).
#
# Fuentes oficiales:
#  - Autenticacion automatica (semilla -> firma -> token):
#    https://www.sii.cl/factura_electronica/factura_mercado/autenticacion.pdf
#    WSDL: https://palena.sii.cl/DTEWS/CrSeed.jws?WSDL y GetTokenFromSeed.jws?WSDL
#    (certificacion: maullin.sii.cl). Firma XMLDSig enveloped, C14N
#    20010315, RSA-SHA1, digest SHA1, KeyInfo con RSAKeyValue + X509Certificate.
#  - Registro de Aceptacion/Reclamo a DTE recibido v1.2:
#    https://www.sii.cl/factura_electronica/Webservice_Registro_Reclamo_DTE_V1.2.pdf
#    WSDL produccion: https://ws1.sii.cl/WSREGISTRORECLAMODTE/registroreclamodteservice?wsdl
#    certificacion:   https://ws2.sii.cl/WSREGISTRORECLAMODTECERT/registroreclamodteservice?wsdl
#    Metodos: ingresarAceptacionReclamoDoc, listarEventosHistDoc,
#    consultarDocDteCedible, consultarFechaRecepcionSii (rutEmisor, dvEmisor,
#    tipoDoc 33/34/43, folio[, accionDoc ACD/ERM/RCD/RFP/RFT]).
#  - Registro de Compras y Ventas: https://www.sii.cl/servicios_online/1039-3256.html
#    (detalle descargable en CSV desde el sitio; el SII no publica un web
#    service documentado para el detalle).
# ============================================================================

Add-Type -AssemblyName System.Security
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$script:SII_HOST = @{
    produccion    = @{ auth = 'https://palena.sii.cl/DTEWS'; reclamo = 'https://ws1.sii.cl/WSREGISTRORECLAMODTE/registroreclamodteservice' }
    certificacion = @{ auth = 'https://maullin.sii.cl/DTEWS'; reclamo = 'https://ws2.sii.cl/WSREGISTRORECLAMODTECERT/registroreclamodteservice' }
}

# ── RUT ─────────────────────────────────────────────────────────────────────
function Get-DvRut([string]$numero) {
    $s = 0; $m = 2
    for ($i = $numero.Length - 1; $i -ge 0; $i--) {
        $s += [int]::Parse($numero[$i]) * $m
        $m = if ($m -eq 7) { 2 } else { $m + 1 }
    }
    $r = 11 - ($s % 11)
    if ($r -eq 11) { return '0' } elseif ($r -eq 10) { return 'K' } else { return [string]$r }
}
function Split-Rut([string]$rut) {
    $limpio = ($rut -replace '[^0-9kK]', '').ToUpper()
    if ($limpio.Length -lt 2) { throw "RUT invalido: '$rut'" }
    $num = $limpio.Substring(0, $limpio.Length - 1).TrimStart('0')
    $dv = $limpio.Substring($limpio.Length - 1)
    return [pscustomobject]@{ numero = $num; dv = $dv; valido = ((Get-DvRut $num) -eq $dv); texto = "$num-$dv" }
}

# ── Fechas (hora de Chile) ──────────────────────────────────────────────────
$script:ZonaChile = [TimeZoneInfo]::FindSystemTimeZoneById('Pacific SA Standard Time')
function ConvertTo-IsoChile([string]$texto) {
    # El SII entrega fechas locales: '04-12-2026 10:15:30', '04/12/2026 10:15:30', '2026-12-04 10:15:30'...
    if ([string]::IsNullOrWhiteSpace($texto)) { return $null }
    $formatos = @('dd-MM-yyyy HH:mm:ss', 'dd/MM/yyyy HH:mm:ss', 'yyyy-MM-dd HH:mm:ss', "yyyy-MM-dd'T'HH:mm:ss",
                  'dd-MM-yyyy HH:mm', 'dd/MM/yyyy HH:mm', 'dd-MM-yyyy', 'dd/MM/yyyy', 'yyyy-MM-dd')
    $d = [datetime]::MinValue
    if (-not [datetime]::TryParseExact($texto.Trim(), [string[]]$formatos, [Globalization.CultureInfo]::InvariantCulture,
                                       [Globalization.DateTimeStyles]::None, [ref]$d)) { return $null }
    $off = $script:ZonaChile.GetUtcOffset($d)
    return ([DateTimeOffset]::new([datetime]::SpecifyKind($d, 'Unspecified'), $off)).ToString('yyyy-MM-ddTHH:mm:sszzz')
}
function ConvertTo-FechaIso([string]$texto) {
    $iso = ConvertTo-IsoChile $texto
    if ($iso) { return $iso.Substring(0, 10) } else { return $null }
}

# ── Autenticacion: semilla -> firma -> token ────────────────────────────────
function New-SoapGetSeed {
    return '<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><getSeed/></soapenv:Body></soapenv:Envelope>'
}
function New-SoapGetToken([string]$xmlFirmado) {
    $esc = [Security.SecurityElement]::Escape($xmlFirmado)
    return "<?xml version=`"1.0`" encoding=`"UTF-8`"?><soapenv:Envelope xmlns:soapenv=`"http://schemas.xmlsoap.org/soap/envelope/`"><soapenv:Body><getToken><pszXml>$esc</pszXml></getToken></soapenv:Body></soapenv:Envelope>"
}

# [Seguridad 05-12] XML que llega de la red (SII): sin resolver entidades
# externas. En powershell.exe 5.1 un XmlDocument nuevo SI resuelve
# <!ENTITY x SYSTEM 'file:///...'> (verificado): una respuesta adulterada
# podria leer archivos del PC (p. ej. .env.supabase-admin.local) — XXE.
function New-XmlSeguro([string]$texto, [switch]$PreservarEspacios) {
    $x = New-Object Xml.XmlDocument
    $x.XmlResolver = $null
    if ($PreservarEspacios) { $x.PreserveWhitespace = $true }
    $x.LoadXml($texto)
    return ,$x
}

# Lee la respuesta SOAP de CrSeed/GetTokenFromSeed: el retorno es un XML
# escapado dentro de getSeedReturn/getTokenReturn (SII:RESPUESTA).
function ConvertFrom-RespuestaAuth([string]$soap) {
    $x = New-XmlSeguro $soap
    $ret = $x.SelectSingleNode("//*[local-name()='getSeedReturn' or local-name()='getTokenReturn']")
    if (-not $ret) { throw 'Respuesta del SII sin getSeedReturn/getTokenReturn.' }
    $inner = New-XmlSeguro $ret.InnerText.Trim()
    $val = { param($n) $nodo = $inner.SelectSingleNode("//*[local-name()='$n']"); if ($nodo) { $nodo.InnerText.Trim() } else { $null } }
    return [pscustomobject]@{
        estado  = (& $val 'ESTADO')
        glosa   = (& $val 'GLOSA')
        semilla = $(if (& $val 'SEMILLA') { & $val 'SEMILLA' } else { & $val 'SEED' })
        token   = (& $val 'TOKEN')
    }
}

# Firma la semilla (XMLDSig enveloped) con el certificado. Desde .NET 4.7.1
# SignedXml usa SHA-256 por defecto: el SII exige RSA-SHA1/SHA1 explicitos.
function New-SemillaFirmada([string]$semilla, [Security.Cryptography.X509Certificates.X509Certificate2]$cert) {
    if ($semilla -notmatch '^\d+$') { throw "Semilla invalida: '$semilla'" }
    $priv = [Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPrivateKey($cert)
    if (-not $priv) { throw 'El certificado no tiene llave privada RSA accesible para este usuario.' }
    $pub = [Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPublicKey($cert)

    $doc = New-Object Xml.XmlDocument
    $doc.PreserveWhitespace = $true
    $doc.LoadXml("<getToken><item><Semilla>$semilla</Semilla></item></getToken>")

    $sx = New-Object Security.Cryptography.Xml.SignedXml($doc)
    $sx.SigningKey = $priv
    $sx.SignedInfo.CanonicalizationMethod = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315'
    $sx.SignedInfo.SignatureMethod = 'http://www.w3.org/2000/09/xmldsig#rsa-sha1'
    $ref = New-Object Security.Cryptography.Xml.Reference('')
    [void]$ref.AddTransform((New-Object Security.Cryptography.Xml.XmlDsigEnvelopedSignatureTransform))
    $ref.DigestMethod = 'http://www.w3.org/2000/09/xmldsig#sha1'
    $sx.AddReference($ref)
    $ki = New-Object Security.Cryptography.Xml.KeyInfo
    $ki.AddClause((New-Object Security.Cryptography.Xml.RSAKeyValue($pub)))
    $ki.AddClause((New-Object Security.Cryptography.Xml.KeyInfoX509Data($cert)))
    $sx.KeyInfo = $ki
    $sx.ComputeSignature()
    [void]$doc.DocumentElement.AppendChild($doc.ImportNode($sx.GetXml(), $true))
    return $doc.OuterXml
}

# Verificacion local (la misma que hace el SII: firma valida con la llave del KeyInfo).
function Test-SemillaFirmada([string]$xml) {
    $doc = New-XmlSeguro $xml -PreservarEspacios
    $sx = New-Object Security.Cryptography.Xml.SignedXml($doc)
    $sig = $doc.GetElementsByTagName('Signature', 'http://www.w3.org/2000/09/xmldsig#')[0]
    $sx.LoadXml([Xml.XmlElement]$sig)
    return $sx.CheckSignature()
}

# ── Registro de Reclamo DTE ─────────────────────────────────────────────────
# El namespace se lee del WSDL al arrancar (Get-NamespaceWsdl) para no
# depender de un valor fijo; este es el respaldo.
$script:NS_RECLAMO = 'http://ws.registroreclamodte.diii.sdi.sii.cl'

function Get-NamespaceWsdl([string]$wsdlXml) {
    $x = New-XmlSeguro $wsdlXml
    $tns = $x.DocumentElement.GetAttribute('targetNamespace')
    if ($tns) { return $tns } else { return $script:NS_RECLAMO }
}

function New-SoapReclamo([string]$metodo, [string]$rutEmisor, [int]$tipoDoc, [long]$folio, [string]$accion = '', [string]$ns = $script:NS_RECLAMO) {
    $permitidos = 'ingresarAceptacionReclamoDoc', 'listarEventosHistDoc', 'consultarDocDteCedible', 'consultarFechaRecepcionSii'
    if ($permitidos -notcontains $metodo) { throw "Metodo no permitido: $metodo" }
    if (@(33, 34, 43) -notcontains $tipoDoc) { throw "Tipo de documento $tipoDoc no opera en el Registro de Reclamo (solo 33, 34, 43)." }
    $r = Split-Rut $rutEmisor
    $acc = ''
    if ($metodo -eq 'ingresarAceptacionReclamoDoc') {
        if (@('ACD', 'ERM', 'RCD', 'RFP', 'RFT') -cnotcontains $accion) { throw "Accion invalida: '$accion'" }
        $acc = "<accionDoc>$accion</accionDoc>"
    }
    return "<?xml version=`"1.0`" encoding=`"UTF-8`"?><soapenv:Envelope xmlns:soapenv=`"http://schemas.xmlsoap.org/soap/envelope/`" xmlns:ws=`"$ns`"><soapenv:Body><ws:$metodo><rutEmisor>$($r.numero)</rutEmisor><dvEmisor>$($r.dv)</dvEmisor><tipoDoc>$tipoDoc</tipoDoc><folio>$folio</folio>$acc</ws:$metodo></soapenv:Body></soapenv:Envelope>"
}

# Respuesta de ingresarAceptacionReclamoDoc / listarEventosHistDoc:
# <return><codResp/><descResp/><listaEventosDoc>...</listaEventosDoc></return>
function ConvertFrom-RespuestaReclamo([string]$soap) {
    $x = New-XmlSeguro $soap
    $falla = $x.SelectSingleNode("//*[local-name()='Fault']")
    if ($falla) { return [pscustomobject]@{ codResp = -1; descResp = ("SOAP Fault: " + $falla.InnerText.Trim()); eventos = @() } }
    $txt = { param($n, $raiz) $nodo = $raiz.SelectSingleNode(".//*[local-name()='$n']"); if ($nodo) { $nodo.InnerText.Trim() } else { $null } }
    $cod = & $txt 'codResp' $x
    $eventos = @()
    foreach ($e in $x.SelectNodes("//*[local-name()='listaEventosDoc']")) {
        $rutR = & $txt 'rutResponsable' $e; $dvR = & $txt 'dvResponsable' $e
        $eventos += [ordered]@{
            codigo = (& $txt 'codEvento' $e); glosa = (& $txt 'descEvento' $e)
            rut = $(if ($rutR) { "$rutR-$dvR" } else { $null }); fecha = (ConvertTo-IsoChile (& $txt 'fechaEvento' $e))
        }
    }
    return [pscustomobject]@{
        codResp = $(if ($null -ne $cod -and $cod -match '^-?\d+$') { [int]$cod } else { -1 })
        descResp = (& $txt 'descResp' $x)
        eventos = $eventos
    }
}

# consultarFechaRecepcionSii devuelve un texto con la fecha-hora.
function ConvertFrom-RespuestaFechaRecepcion([string]$soap) {
    $x = New-XmlSeguro $soap
    $ret = $x.SelectSingleNode("//*[local-name()='return']")
    if (-not $ret) { return $null }
    return ConvertTo-IsoChile $ret.InnerText
}

# ── RCV: detalle descargado del sitio del SII (CSV con ';') ─────────────────
function Format-Encabezado([string]$s) {
    $n = $s.Normalize([Text.NormalizationForm]::FormD)
    $sb = New-Object Text.StringBuilder
    foreach ($c in $n.ToCharArray()) {
        if ([Globalization.CharUnicodeInfo]::GetUnicodeCategory($c) -ne 'NonSpacingMark') { [void]$sb.Append($c) }
    }
    return (($sb.ToString().ToLowerInvariant()) -replace '[^a-z0-9]+', ' ').Trim()
}
function ConvertTo-Monto($v) {
    if ([string]::IsNullOrWhiteSpace($v)) { return 0 }
    $t = ([string]$v).Trim() -replace '\.', '' -replace ',', '.'
    $d = 0.0
    if ([double]::TryParse($t, [Globalization.NumberStyles]::Float, [Globalization.CultureInfo]::InvariantCulture, [ref]$d)) { return $d }
    return 0
}

# Devuelve DTE listos para rpc_sii_cargar_dte. La seccion (registro/pendiente/
# reclamado) sale del nombre del archivo que entrega el SII.
function Read-RcvCsv([string]$ruta, [string]$texto = $null) {
    if ($null -eq $texto) {
        $bytes = [IO.File]::ReadAllBytes($ruta)
        $texto = try { (New-Object Text.UTF8Encoding($false, $true)).GetString($bytes) } catch { [Text.Encoding]::GetEncoding(1252).GetString($bytes) }
    }
    $texto = $texto.TrimStart([char]0xFEFF)
    $lineas = $texto -split "`r?`n" | Where-Object { $_.Trim() }
    if ($lineas.Count -lt 2) { return @() }
    $enc = $lineas[0].Split(';') | ForEach-Object { Format-Encabezado $_ }
    $col = @{}; for ($i = 0; $i -lt $enc.Count; $i++) { if (-not $col.ContainsKey($enc[$i])) { $col[$enc[$i]] = $i } }
    $req = 'tipo doc', 'rut proveedor', 'folio'
    foreach ($r in $req) { if (-not $col.ContainsKey($r)) { throw "El CSV no parece del RCV de compras (falta la columna '$r'): $ruta" } }
    $nombre = if ($ruta) { [IO.Path]::GetFileName($ruta).ToUpper() } else { '' }
    $seccion = if ($nombre -match 'PENDIENTE') { 'pendiente' } elseif ($nombre -match 'RECLAMAD') { 'reclamado' } elseif ($nombre -match 'NO_INCLUIR') { 'no_incluir' } else { 'registro' }
    $get = { param($f, $n) if ($col.ContainsKey($n) -and $col[$n] -lt $f.Count) { $f[$col[$n]].Trim().Trim('"') } else { $null } }
    $salida = New-Object Collections.ArrayList
    foreach ($l in $lineas[1..($lineas.Count - 1)]) {
        $f = $l.Split(';')
        $rut = & $get $f 'rut proveedor'
        $tipo = & $get $f 'tipo doc'; $folio = & $get $f 'folio'
        if (-not $rut -or $tipo -notmatch '^\d+$' -or $folio -notmatch '^\d+$') { continue }
        $iva = (ConvertTo-Monto (& $get $f 'monto iva recuperable')) + (ConvertTo-Monto (& $get $f 'monto iva no recuperable'))
        [void]$salida.Add([ordered]@{
            rut_emisor = (Split-Rut $rut).texto; razon_social = (& $get $f 'razon social')
            tipo_dte = [int]$tipo; folio = [long]$folio
            fecha_emision = (ConvertTo-FechaIso (& $get $f 'fecha docto'))
            fecha_recepcion_sii = (ConvertTo-IsoChile (& $get $f 'fecha recepcion'))
            neto = (ConvertTo-Monto (& $get $f 'monto neto')); exento = (ConvertTo-Monto (& $get $f 'monto exento'))
            iva = $iva; total = (ConvertTo-Monto (& $get $f 'monto total'))
            seccion_rcv = $seccion; fuente = 'rcv_csv'
        })
    }
    return $salida
}

# ── XML del DTE (intercambio): trae las referencias a OC (801) y guia (52) ──
function Read-DteXml([string]$ruta, [string]$texto = $null) {
    $x = New-Object Xml.XmlDocument
    $x.XmlResolver = $null
    if ($null -eq $texto) { $x.Load($ruta) } else { $x.LoadXml($texto) }
    $txt = { param($n, $raiz) $nodo = $raiz.SelectSingleNode(".//*[local-name()='$n']"); if ($nodo) { $nodo.InnerText.Trim() } else { $null } }
    $salida = New-Object Collections.ArrayList
    foreach ($doc in $x.SelectNodes("//*[local-name()='Documento' or local-name()='Liquidacion']")) {
        $tipo = & $txt 'TipoDTE' $doc; $folio = & $txt 'Folio' $doc; $rut = & $txt 'RUTEmisor' $doc
        if (-not $tipo -or -not $folio -or -not $rut) { continue }
        $refs = @()
        foreach ($r in $doc.SelectNodes(".//*[local-name()='Referencia']")) {
            $tr = & $txt 'TpoDocRef' $r; $fr = & $txt 'FolioRef' $r
            if ($tr -and $fr) { $refs += [ordered]@{ tipo = $tr.ToUpper(); folio = $fr; fecha = (& $txt 'FchRef' $r) } }
        }
        [void]$salida.Add([ordered]@{
            rut_emisor = (Split-Rut $rut).texto; razon_social = (& $txt 'RznSoc' $doc)
            tipo_dte = [int]$tipo; folio = [long]$folio; fecha_emision = (& $txt 'FchEmis' $doc)
            neto = (ConvertTo-Monto (& $txt 'MntNeto' $doc)); exento = (ConvertTo-Monto (& $txt 'MntExe' $doc))
            iva = (ConvertTo-Monto (& $txt 'IVA' $doc)); total = (ConvertTo-Monto (& $txt 'MntTotal' $doc))
            referencias = $refs; fuente = 'xml'
            rut_receptor = $(if (& $txt 'RUTRecep' $doc) { (Split-Rut (& $txt 'RUTRecep' $doc)).texto } else { $null })
        })
    }
    return $salida
}

# -- Solo facturas emitidas a la empresa (MIG772) ----------------------------
# Un XML sin RUTRecep, o emitido a otro RUT, no es una factura recibida por la
# empresa: se descarta (no se sube) y el agente lo deja anotado en el log.
# Devuelve { conservados (sin rut_receptor), descartados (con rut_receptor) }.
function Select-DteDeEmpresa($dtes, [string]$rutEmpresa) {
    $propio = (Split-Rut $rutEmpresa).texto
    $ok = New-Object Collections.ArrayList
    $fuera = New-Object Collections.ArrayList
    foreach ($d in @($dtes)) {
        if ($null -eq $d) { continue }
        $norm = $null
        if ($d.rut_receptor) { try { $norm = (Split-Rut $d.rut_receptor).texto } catch { $norm = $null } }
        if ($norm -and $norm -eq $propio) {
            $c = [ordered]@{}
            foreach ($k in $d.Keys) { if ($k -ne 'rut_receptor') { $c[$k] = $d[$k] } }
            [void]$ok.Add($c)
        } else { [void]$fuera.Add($d) }
    }
    return [pscustomobject]@{ conservados = $ok.ToArray(); descartados = $fuera.ToArray() }
}
