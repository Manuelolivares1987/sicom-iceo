# ============================================================================
# sii-sync.ps1 - Agente SII en el PC de la oficina (MIG766)
# ----------------------------------------------------------------------------
# Que hace, cada 2 horas (Programador de tareas):
#   1. Obtiene un token del SII con el CERTIFICADO DIGITAL instalado en este
#      PC (semilla -> firma -> token). El certificado y su clave NUNCA salen
#      de este PC: no se suben a SICOM, Supabase ni git.
#   2. Lee las facturas recibidas: los CSV del Registro de Compras y Ventas
#      (RCV) que se dejan en la carpeta «rcv», los XML de las facturas en la
#      carpeta «xml» (traen la OC y la guia que citan) y, solo si se activa,
#      la descarga automatica experimental del RCV.
#   3. Pregunta al Registro de Reclamo del SII la fecha de recepcion y los
#      eventos (aceptada/reclamada) de cada factura con plazo abierto.
#   4. Sube todo a SICOM por RPC con el secreto 'sii_sync' (patron MIG301).
#   5. Procesa la cola «por enviar al SII»: las aceptaciones y reclamos que una
#      PERSONA decidio en SICOM. En MODO SIMULACION (por defecto) NO envia
#      nada al SII: solo anota en el log lo que habria enviado.
#
# Secretos: config cifrada con DPAPI (solo este usuario de Windows en este PC)
# en %LOCALAPPDATA%\SICOM\sii-sync. Nunca se imprimen.
#
# Uso (ver docs/operacion/sii-sync-LEEME.md):
#   powershell -File sii-sync.ps1 -Configurar -RutEmpresa 12345678-5 [-Ambiente certificacion|produccion] [-Huella <thumbprint>] [-Pfx <ruta.pfx>]
#   powershell -File sii-sync.ps1 -ProbarToken        # solo autentica y dice OK
#   powershell -File sii-sync.ps1 -InstalarTarea
#   powershell -File sii-sync.ps1                     # corrida normal
#   powershell -File sii-sync.ps1 -ActivarEnvioReal   # pide confirmacion escrita
#   powershell -File sii-sync.ps1 -VolverASimulacion
# ============================================================================
param(
    [switch]$Configurar,
    [string]$RutEmpresa = '',
    [ValidateSet('certificacion', 'produccion')][string]$Ambiente = 'produccion',
    [string]$Huella = '',
    [string]$Pfx = '',
    [switch]$ProbarToken,
    [switch]$InstalarTarea,
    [switch]$ActivarEnvioReal,
    [switch]$VolverASimulacion,
    [switch]$RcvAutomatico,
    [switch]$SinRcvAutomatico
)
$ErrorActionPreference = 'Stop'
$VERSION   = '1.1'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoDir   = (Resolve-Path (Join-Path $scriptDir '..\..')).Path
$dataDir   = Join-Path $env:LOCALAPPDATA 'SICOM\sii-sync'
$cfgFile   = Join-Path $dataDir 'config.dpapi'
$logFile   = Join-Path $dataDir 'sii-sync.log'
$bandeja   = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'SICOM-SII'
New-Item -ItemType Directory -Force $dataDir, (Join-Path $bandeja 'rcv'), (Join-Path $bandeja 'xml'), (Join-Path $bandeja 'procesados') | Out-Null
. (Join-Path $scriptDir 'lib\sii-funciones.ps1')

function Log($m) {
    $l = "{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $m
    Add-Content -Path $logFile -Value $l -Encoding UTF8
    Write-Output $l
}
function Restrict-Acl($path) {
    $a = Get-Acl $path; $a.SetAccessRuleProtection($true, $false)
    $a.SetAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($env:USERNAME, 'FullControl', 'Allow')))
    Set-Acl $path $a
}
function Guardar-Config($obj) {
    $json = $obj | ConvertTo-Json -Compress
    ConvertFrom-SecureString (ConvertTo-SecureString $json -AsPlainText -Force) | Set-Content $cfgFile
    Restrict-Acl $cfgFile
}
function Leer-Config {
    if (-not (Test-Path $cfgFile)) { throw "Falta configurar. Ejecuta: sii-sync.ps1 -Configurar -RutEmpresa <rut>" }
    $sec = Get-Content $cfgFile | ConvertTo-SecureString
    $json = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto(
        [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
    return $json | ConvertFrom-Json
}
function Config-A-Hash($cfg) { $h = @{}; $cfg.PSObject.Properties | ForEach-Object { $h[$_.Name] = $_.Value }; return $h }

# El certificado: del almacen personal de Windows (recomendado; con la llave
# marcada como no exportable) o de un .pfx cuya clave se guarda cifrada.
function Obtener-Certificado($cfg) {
    if ($cfg.huella) {
        $c = Get-Item ("Cert:\CurrentUser\My\" + $cfg.huella) -ErrorAction SilentlyContinue
        if (-not $c) { throw "No encuentro el certificado $($cfg.huella) en el almacen personal de este usuario." }
        if (-not $c.HasPrivateKey) { throw 'El certificado no tiene llave privada en este PC.' }
        return $c
    }
    if ($cfg.pfx_ruta) {
        $flags = [Security.Cryptography.X509Certificates.X509KeyStorageFlags]::UserKeySet -bor [Security.Cryptography.X509Certificates.X509KeyStorageFlags]::PersistKeySet
        return New-Object Security.Cryptography.X509Certificates.X509Certificate2($cfg.pfx_ruta, $cfg.pfx_clave, $flags)
    }
    throw 'No hay certificado configurado.'
}

function Invoke-Soap([string]$url, [string]$cuerpo, [string]$token = '') {
    $h = @{ SOAPAction = '""' }
    if ($token) { $h['Cookie'] = "TOKEN=$token" }
    for ($i = 1; $i -le 3; $i++) {
        try {
            $r = Invoke-WebRequest -Method Post -Uri $url -Headers $h -ContentType 'text/xml; charset=utf-8' `
                -Body ([Text.Encoding]::UTF8.GetBytes($cuerpo)) -UseBasicParsing -TimeoutSec 60
            return $r.Content
        } catch {
            # Un SOAP Fault llega como HTTP 500 con cuerpo: se devuelve para leerlo.
            $resp = $_.Exception.Response
            if ($resp) {
                $sr = New-Object IO.StreamReader($resp.GetResponseStream()); $txt = $sr.ReadToEnd(); $sr.Close()
                if ($txt -match 'Envelope') { return $txt }
            }
            if ($i -eq 3) { throw "SII no responde ($url): $($_.Exception.Message)" }
            Start-Sleep -Seconds (5 * $i)
        }
    }
}

function Obtener-Token($cfg) {
    $h = $script:SII_HOST[$cfg.ambiente]
    $seed = ConvertFrom-RespuestaAuth (Invoke-Soap "$($h.auth)/CrSeed.jws" (New-SoapGetSeed))
    if ($seed.estado -ne '00' -or -not $seed.semilla) { throw "CrSeed devolvio estado $($seed.estado) $($seed.glosa)" }
    $cert = Obtener-Certificado $cfg
    $firmado = New-SemillaFirmada $seed.semilla $cert
    $tok = ConvertFrom-RespuestaAuth (Invoke-Soap "$($h.auth)/GetTokenFromSeed.jws" (New-SoapGetToken $firmado))
    if ($tok.estado -ne '00' -or -not $tok.token) { throw "GetTokenFromSeed devolvio estado $($tok.estado) $($tok.glosa)" }
    return $tok.token
}

# ----------------------------------------------------------------------------
# Configuracion (una vez)
# ----------------------------------------------------------------------------
if ($Configurar) {
    $rut = Split-Rut $RutEmpresa
    if (-not $rut.valido) { throw "RUT de la empresa invalido (digito verificador): $RutEmpresa" }

    $cert = $null; $pfxClave = $null; $pfxRuta = $null; $huellaSel = $null
    if ($Pfx) {
        $pfxRuta = (Resolve-Path $Pfx).Path
        $sec = Read-Host -AsSecureString 'Clave del archivo .pfx (se guarda cifrada, solo para este usuario)'
        $pfxClave = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
        $cert = New-Object Security.Cryptography.X509Certificates.X509Certificate2($pfxRuta, $pfxClave)
    } else {
        $lista = @(Get-ChildItem Cert:\CurrentUser\My | Where-Object { $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date) })
        if ($Huella) { $lista = @($lista | Where-Object Thumbprint -eq $Huella) }
        if ($lista.Count -eq 0) { throw 'No hay certificados vigentes con llave privada en el almacen personal de este usuario.' }
        if ($lista.Count -gt 1) {
            Write-Output 'Certificados disponibles:'
            for ($i = 0; $i -lt $lista.Count; $i++) { Write-Output ("  [{0}] {1}  (vence {2:dd-MM-yyyy})" -f $i, $lista[$i].Subject, $lista[$i].NotAfter) }
            $n = [int](Read-Host 'Numero del certificado a usar')
            $cert = $lista[$n]
        } else { $cert = $lista[0] }
        $huellaSel = $cert.Thumbprint
    }
    Write-Output ("Certificado: {0} (vence {1:dd-MM-yyyy})" -f $cert.Subject, $cert.NotAfter)

    $envVars = @{}
    Get-Content (Join-Path $repoDir 'frontend\.env.local') | ForEach-Object {
        if ($_ -match '^\s*([A-Z_]+)\s*=\s*(.+)\s*$') { $envVars[$Matches[1]] = $Matches[2].Trim().Trim('"') } }
    $rb = New-Object 'System.Byte[]' 32; [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($rb)
    $secreto = -join ($rb | ForEach-Object { $_.ToString('x2') })

    # El hash del secreto se registra en Supabase con la conexion de administracion.
    $tmp = Join-Path $dataDir ("reg-{0}.sql" -f [guid]::NewGuid())
    [IO.File]::WriteAllText($tmp, "SELECT fn_sistema_set_secreto('sii_sync', '$secreto', 'Agente SII en PC de oficina ($env:COMPUTERNAME). MIG766.');", (New-Object Text.UTF8Encoding($false)))
    try {
        Push-Location $scriptDir
        $ErrorActionPreference = 'Continue'
        $out = & node aplicar-migracion.mjs $tmp 2>&1 | Out-String
        $ErrorActionPreference = 'Stop'
        Pop-Location
        if ($out -notmatch 'APLICADO OK') {
            $err = ($out -split "`n" | Where-Object { $_ -match 'error|fall' }) -join ' ' -replace $secreto, '***'
            throw "No se pudo registrar el secreto en Supabase. $err" }
    } finally { Remove-Item $tmp -Force -ErrorAction SilentlyContinue }

    Guardar-Config @{
        url = $envVars['NEXT_PUBLIC_SUPABASE_URL']; anon = $envVars['NEXT_PUBLIC_SUPABASE_ANON_KEY']; secreto = $secreto
        rut_empresa = $rut.texto; ambiente = $Ambiente; huella = $huellaSel; pfx_ruta = $pfxRuta; pfx_clave = $pfxClave
        modo = 'simulacion'; rcv_automatico = $false
    }
    Log "Configuracion guardada (cifrada). Ambiente $Ambiente, MODO SIMULACION (no envia acciones al SII)."
    Log "Deja los CSV del RCV en $bandeja\rcv y los XML de facturas en $bandeja\xml"
    exit 0
}

if ($InstalarTarea) {
    $ps  = (Get-Command powershell.exe).Source
    $act = New-ScheduledTaskAction -Execute $ps -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$($MyInvocation.MyCommand.Path)`""
    $trg = New-ScheduledTaskTrigger -Daily -At '08:00'
    $trg.Repetition = (New-ScheduledTaskTrigger -Once -At '08:00' -RepetitionInterval (New-TimeSpan -Hours 2) -RepetitionDuration (New-TimeSpan -Hours 12)).Repetition
    $set = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskName 'SICOM - SII sync' -Action $act -Trigger $trg -Settings $set `
        -Description 'Facturas recibidas del SII a SICOM y envio de aceptaciones/reclamos decididos en SICOM (MIG766).' -Force | Out-Null
    Log "Tarea programada 'SICOM - SII sync' instalada (cada 2 horas, 08-20)."
    exit 0
}

if ($ActivarEnvioReal -or $VolverASimulacion -or $RcvAutomatico -or $SinRcvAutomatico) {
    $cfg = Config-A-Hash (Leer-Config)
    if ($ActivarEnvioReal) {
        Write-Output ''
        Write-Output "ATENCION: desde ahora las aceptaciones y reclamos decididos en SICOM se ENVIAN al SII ($($cfg.ambiente))."
        Write-Output 'Son actos con efecto legal (Ley 19.983) y no se pueden deshacer una vez registrados.'
        $c = Read-Host 'Para confirmar escriba: ENVIAR AL SII'
        if ($c -cne 'ENVIAR AL SII') { Write-Output 'No se activo. Sigue en modo simulacion.'; exit 1 }
        $cfg.modo = 'real'
        Log "MODO REAL activado por $env:USERNAME en $env:COMPUTERNAME (ambiente $($cfg.ambiente))."
    }
    if ($VolverASimulacion) { $cfg.modo = 'simulacion'; Log 'Vuelta a MODO SIMULACION.' }
    if ($RcvAutomatico) { $cfg.rcv_automatico = $true; Log 'Descarga automatica del RCV ACTIVADA (experimental, ver LEEME).' }
    if ($SinRcvAutomatico) { $cfg.rcv_automatico = $false; Log 'Descarga automatica del RCV desactivada.' }
    Guardar-Config $cfg
    exit 0
}

if ($ProbarToken) {
    $cfg = Leer-Config
    $tok = Obtener-Token $cfg
    Log "Token del SII obtenido OK (ambiente $($cfg.ambiente), largo $($tok.Length))."
    exit 0
}

# ----------------------------------------------------------------------------
# Corrida
# ----------------------------------------------------------------------------
$cfg = Leer-Config
$stats = [ordered]@{ csv = 0; xml = 0; rcv_auto = 0; subidos = 0; consultados = 0; cola = 0; enviados = 0; simulados = 0; por_confirmar = 0; xml_descartados = 0; errores = 0 }
$ultimoError = $null

function Rpc($nombre, $cuerpo) {
    $json = $cuerpo | ConvertTo-Json -Depth 10 -Compress
    $h = @{ apikey = $cfg.anon; Authorization = "Bearer $($cfg.anon)" }
    for ($i = 1; $i -le 3; $i++) {
        try {
            return Invoke-RestMethod -Method Post -Uri "$($cfg.url)/rest/v1/rpc/$nombre" -Headers $h `
                -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec 120
        } catch {
            if ($i -eq 3) { throw "RPC $nombre fallo: $($_.Exception.Message)" }
            Start-Sleep -Seconds (10 * $i)
        }
    }
}
function Subir($dtes) {
    $lista = @($dtes)
    for ($i = 0; $i -lt $lista.Count; $i += 500) {
        $lote = $lista[$i..([Math]::Min($i + 499, $lista.Count - 1))]
        $r = Rpc 'rpc_sii_cargar_dte' @{ p_secreto = $cfg.secreto; p_dtes = @($lote) }
        $script:stats.subidos += [int]$r.validos
    }
}
function Latido {
    try {
        Rpc 'rpc_sii_agente_latido' @{ p_secreto = $cfg.secreto; p_estado = @{
            modo = $cfg.modo; ambiente = $cfg.ambiente; equipo = $env:COMPUTERNAME; version = $VERSION
            ultima_descarga = (Get-Date).ToString('o'); ultimo_error = $script:ultimoError; stats = $script:stats } } | Out-Null
    } catch { Log "No se pudo informar el estado a SICOM: $($_.Exception.Message)" }
}

Log "Inicio (modo $($cfg.modo), ambiente $($cfg.ambiente))"
try {
    $token = Obtener-Token $cfg
    $hReclamo = $script:SII_HOST[$cfg.ambiente].reclamo
    $ns = $script:NS_RECLAMO
    try { $ns = Get-NamespaceWsdl ((Invoke-WebRequest -Uri "$hReclamo`?wsdl" -UseBasicParsing -TimeoutSec 60).Content) } catch { Log "WSDL no leido; uso namespace por defecto." }

    # 1) Facturas recibidas: CSV del RCV y XML de las facturas.
    $dtes = New-Object Collections.ArrayList
    foreach ($a in Get-ChildItem (Join-Path $bandeja 'rcv') -Filter *.csv -File) {
        try { $l = @(Read-RcvCsv $a.FullName); $l | ForEach-Object { [void]$dtes.Add($_) }; $stats.csv += $l.Count
              Move-Item $a.FullName (Join-Path $bandeja ("procesados\{0:yyyyMMdd-HHmm}-{1}" -f (Get-Date), $a.Name)) -Force }
        catch { $stats.errores++; Log "CSV $($a.Name): $($_.Exception.Message)" }
    }
    foreach ($a in Get-ChildItem (Join-Path $bandeja 'xml') -Include *.xml -Recurse -File) {
        # MIG772: solo XML emitidos a la empresa; sin RUTRecep o con otro RUT se descartan.
        try { $sel = Select-DteDeEmpresa @(Read-DteXml $a.FullName) $cfg.rut_empresa
              foreach ($f in @($sel.descartados)) { $stats.xml_descartados++
                  Log "XML $($a.Name): descartado folio $($f.folio) de $($f.rut_emisor): el receptor '$($f.rut_receptor)' no es la empresa." }
              @($sel.conservados) | ForEach-Object { [void]$dtes.Add($_) }; $stats.xml += @($sel.conservados).Count
              Move-Item $a.FullName (Join-Path $bandeja ("procesados\{0:yyyyMMdd-HHmm}-{1}" -f (Get-Date), $a.Name)) -Force }
        catch { $stats.errores++; Log "XML $($a.Name): $($_.Exception.Message)" }
    }
    if ($cfg.rcv_automatico) {
        # EXPERIMENTAL Y NO VERIFICADO: servicio interno del sitio del RCV, no
        # publicado por el SII como web service. Puede cambiar sin aviso. Si
        # falla, se sigue con los CSV.
        $re = Split-Rut $cfg.rut_empresa
        foreach ($periodo in @((Get-Date).AddMonths(-1).ToString('yyyyMM'), (Get-Date).ToString('yyyyMM'))) {
            foreach ($estadoRcv in 'REGISTRO', 'PENDIENTE') {
                foreach ($tipo in 33, 34, 43, 56, 61) {
                    try {
                        $cuerpo = @{ metaData = @{ namespace = 'cl.sii.sdi.lob.diii.consdcv.data.api.interfaces.FacadeService/getDetalleCompra'
                                                   conversationId = $token; transactionId = [guid]::NewGuid().ToString(); page = $null }
                                     data = @{ rutEmisor = $re.numero; dvEmisor = $re.dv; ptributario = $periodo; codTipoDoc = [string]$tipo
                                               operacion = 'COMPRA'; estadoContab = $estadoRcv } } | ConvertTo-Json -Depth 5 -Compress
                        $r = Invoke-RestMethod -Method Post -Uri 'https://www4.sii.cl/consdcvinternetui/services/data/facadeService/getDetalleCompra' `
                            -Headers @{ Cookie = "TOKEN=$token" } -ContentType 'application/json' -Body $cuerpo -TimeoutSec 60
                        foreach ($d in @($r.data)) {
                            if (-not $d.detNroDoc) { continue }
                            [void]$dtes.Add([ordered]@{
                                rut_emisor = "$($d.detRutDoc)-$($d.detDvDoc)"; razon_social = $d.detRznSoc; tipo_dte = $tipo; folio = [long]$d.detNroDoc
                                fecha_emision = (ConvertTo-FechaIso $d.detFchDoc); fecha_recepcion_sii = (ConvertTo-IsoChile $d.detFecRecepcion)
                                neto = [double]$d.detMntNeto; exento = [double]$d.detMntExe; iva = [double]$d.detMntIVA; total = [double]$d.detMntTotal
                                seccion_rcv = $estadoRcv.ToLower(); fuente = 'rcv_auto' })
                            $stats.rcv_auto++
                        }
                    } catch { Log "RCV automatico $periodo $estadoRcv $tipo no disponible: $($_.Exception.Message)" }
                }
            }
        }
    }
    if ($dtes.Count) { Subir $dtes }
    Log "Facturas: $($stats.csv) del CSV, $($stats.xml) de XML, $($stats.rcv_auto) del RCV automatico; $($stats.subidos) subidas"

    # 2) Fecha de recepcion SII y eventos de las que tienen el plazo abierto (solo lectura).
    $porConsultar = @(Rpc 'rpc_sii_por_consultar' @{ p_secreto = $cfg.secreto })
    $actualizados = New-Object Collections.ArrayList
    foreach ($d in $porConsultar | Select-Object -First 300) {
        if (-not $d.rut_emisor) { continue }
        try {
            $item = [ordered]@{ rut_emisor = $d.rut_emisor; tipo_dte = [int]$d.tipo_dte; folio = [long]$d.folio; fuente = 'registro_reclamo' }
            if ($d.sin_recepcion) {
                $item.fecha_recepcion_sii = ConvertFrom-RespuestaFechaRecepcion (Invoke-Soap $hReclamo (New-SoapReclamo 'consultarFechaRecepcionSii' $d.rut_emisor $d.tipo_dte $d.folio '' $ns) $token)
            }
            $ev = ConvertFrom-RespuestaReclamo (Invoke-Soap $hReclamo (New-SoapReclamo 'listarEventosHistDoc' $d.rut_emisor $d.tipo_dte $d.folio '' $ns) $token)
            if ($ev.codResp -eq 15) { $item.eventos = @($ev.eventos) }
            [void]$actualizados.Add($item); $stats.consultados++
            Start-Sleep -Milliseconds 300
        } catch { $stats.errores++; Log "Consulta $($d.rut_emisor) $($d.tipo_dte) $($d.folio): $($_.Exception.Message)" }
    }
    if ($actualizados.Count) { Subir $actualizados }
    Log "Registro de Reclamo: $($stats.consultados) facturas consultadas"

    # 3) Cola de acciones decididas por personas en SICOM.
    # MIG772: el agente informa su modo. En modo real SICOM entrega solo lo
    # decidido despues de activarlo o lo confirmado por una persona.
    $cola = @(Rpc 'rpc_sii_cola_pendiente' @{ p_secreto = $cfg.secreto; p_modo = $cfg.modo })
    foreach ($c in $cola) {
        if (-not $c.id) { continue }
        $stats.cola++
        $desc = "$($c.accion) a $($c.rut_emisor) tipo $($c.tipo_dte) folio $($c.folio)"
        if ($cfg.modo -ne 'real') {
            $stats.simulados++
            Log "SIMULACION: habria enviado $desc (no se envio; queda pendiente en SICOM y, al activar el modo real, por confirmar)."
            continue
        }
        if ($c.por_confirmar) {
            $stats.por_confirmar++
            Log "Saltada $desc`: se decidio en simulacion y nadie confirmo el envio en SICOM."
            continue
        }
        try {
            $soap = New-SoapReclamo 'ingresarAceptacionReclamoDoc' $c.rut_emisor $c.tipo_dte $c.folio $c.accion $ns
            $res = ConvertFrom-RespuestaReclamo (Invoke-Soap $hReclamo $soap $token)
        } catch {
            $res = [pscustomobject]@{ codResp = -1; descResp = $_.Exception.Message; eventos = @() }
        }
        $r = Rpc 'rpc_sii_cola_resultado' @{ p_secreto = $cfg.secreto; p_id = $c.id; p_cod_resp = $res.codResp
                                            p_glosa = $res.descResp; p_respuesta = @{ codResp = $res.codResp; descResp = $res.descResp } }
        if ($r.estado -eq 'enviado') { $stats.enviados++ } elseif ($r.estado -eq 'error') { $stats.errores++ }
        Log "ENVIADO $desc -> codResp $($res.codResp) $($res.descResp) (SICOM: $($r.estado))"
    }
    Log "Cola: $($stats.cola) acciones, $($stats.enviados) enviadas, $($stats.simulados) en simulacion, $($stats.por_confirmar) por confirmar"
}
catch {
    $ultimoError = $_.Exception.Message
    Log "ERROR: $ultimoError"
}
finally {
    Latido
}
if ($ultimoError) { exit 1 }
