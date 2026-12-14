param([switch]$Live, [switch]$Stop, [switch]$NoBrowser, [switch]$Topology)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'scripts\dashboard-v2-common.ps1')
Set-Location -LiteralPath $PSScriptRoot
$terrainUrl = 'http://127.0.0.1:8785'
$terrainData = Join-Path $PSScriptRoot 'data\terrain'
$terrainVite = Join-Path $PSScriptRoot 'frontend\node_modules\vite\bin\vite.js'
if ($Topology -and -not (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'frontend\terrain\topology\index.html'))) {
    throw 'The optional topology viewer is not included in this checkout.'
}

function Get-TerrainService {
    $listener = Get-DeskListener 8785
    if (-not $listener) { return $null }
    $identity = Invoke-RestMethod -Uri "$terrainUrl/api/health" -TimeoutSec 2
    $owner = Get-CimInstance Win32_Process -Filter "ProcessId = $($listener.OwningProcess)"
    if ($identity.service -ne 'wind-terrain' -or $identity.root -ine $PSScriptRoot -or
        $identity.pid -ne $listener.OwningProcess -or $owner.CommandLine -notmatch '\s-m\s+app\.terrain(\s|$)') {
        throw 'Port 8785 belongs to another process or repository. No action taken.'
    }
    $process = Get-Process -Id $owner.ProcessId
    if ([math]::Abs(($process.StartTime - $owner.CreationDate).TotalSeconds) -gt 1) {
        throw 'Terrain process identity changed.'
    }
    return $process
}

$control = Open-V2ControlLock
try {
    $service = Get-TerrainService
    if ($Stop) {
        if ($service) {
            $service.Kill()
            if (-not $service.WaitForExit(5000)) { throw 'Timed out waiting for the 3D service to exit.' }
        }
        Write-Output '3D viewer stopped. Shared backend unchanged.'
        exit 0
    }
    if (-not $service -or ($Topology -and -not (Test-Path -LiteralPath (Join-Path $terrainData 'site\topology\index.html')))) {
        if (-not (Test-Path -LiteralPath $v2Python) -or -not (Test-Path -LiteralPath $terrainVite)) {
            throw 'Run install.ps1 first.'
        }
        & node $terrainVite build --config (Join-Path $PSScriptRoot 'frontend\terrain\vite.config.js')
        if ($LASTEXITCODE -ne 0) { throw '3D build failed.' }
    }
    if (-not $service) {
        $launcher = Start-Process -FilePath $v2Python -ArgumentList '-X','utf8','-m','app.terrain' -WindowStyle Hidden -WorkingDirectory $PSScriptRoot -PassThru -RedirectStandardOutput (Join-Path $terrainData 'out.log') -RedirectStandardError (Join-Path $terrainData 'error.log')
        for ($attempt=0; $attempt -lt 24; $attempt++) {
            Start-Sleep -Milliseconds 350
            if ($launcher.HasExited) { break }
            $service = Get-TerrainService
            if ($service) { break }
        }
        if (-not $service) { throw '3D startup failed. Check data\terrain\error.log.' }
    }
    if ($Live) { Start-SharedDeskIfNeeded }
    $pageUrl = if ($Topology) { "$terrainUrl/topology/" } else { $terrainUrl }
    if (-not $NoBrowser) { Start-Process $pageUrl }
    Write-Output "3D viewer: $pageUrl"
} finally {
    $control.Dispose()
}
