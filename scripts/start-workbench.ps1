param([switch]$OpenBrowser)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$version = [version](Get-Content -LiteralPath (Join-Path $root '.codex-plugin\plugin.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
$port = if ($env:GO_COACH_PORT) { [int]$env:GO_COACH_PORT } else { 18769 }
$url = "http://127.0.0.1:$port"

function Get-CoachHealth {
    try { $health = Invoke-RestMethod "$url/health" -TimeoutSec 1 -ErrorAction Stop }
    catch { return $null }
    if ($health.app -ne 'go-coach') { throw "Another application is using port $port." }
    return $health
}

$running = Get-CoachHealth
if ($running -and [version]$running.version -lt $version) {
    $listener = Get-NetTCPConnection -LocalAddress '127.0.0.1' -LocalPort $port -State Listen
    $old = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
    if ($old.Name -ne 'node.exe' -or $old.CommandLine -notmatch '\s"?server\.cjs"?\s*$') {
        throw "Close the old Go Coach service on port $port before starting the update."
    }
    Stop-Process -Id $old.ProcessId
    $running = $null
}
if (-not $running) {
    $node = (Get-Command node.exe -ErrorAction Stop).Source
    $logs = Join-Path $env:LOCALAPPDATA 'GoCoach'
    New-Item -ItemType Directory -Path $logs -Force | Out-Null
    $service = Start-Process -FilePath $node -ArgumentList 'server.cjs' -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $logs 'server.log') -RedirectStandardError (Join-Path $logs 'error.log')
    $ready = $false
    for ($i = 0; $i -lt 30; $i++) {
        $health = Get-CoachHealth
        if ($health -and [version]$health.version -ge $version) { $ready = $true; break }
        if ($service.HasExited) { break }
        Start-Sleep -Milliseconds 200
    }
    if (-not $ready) { throw "Go Coach did not start. See $logs\error.log" }
}
if ($OpenBrowser) { Start-Process $url }
Write-Output "$url/"
