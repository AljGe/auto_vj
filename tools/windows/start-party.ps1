<#
  Launches auto-vj natively on Windows for a live party:
  1. Starts the Node bridge on 0.0.0.0 so phones and WLED on the flat router LAN can connect.
  2. Opens Chrome/Brave/Edge on the chosen GPU in headless Stage Mode (http://localhost:8787/stage).
  3. Keeps the bridge running in this terminal with the scannable VJ Phone QR code & PIN.

  Examples:
    .\start-party.ps1
    .\start-party.ps1 -Gpu dgpu -Wled auto
    .\start-party.ps1 -VjPin 246810 -Port 8787
    .\start-party.ps1 -Hud                 # open full desktop HUD instead of Stage Mode
#>
param(
  [ValidateSet('auto', 'dgpu', 'igpu', 'cpu')] [string] $Gpu = 'auto',
  [string] $Browser = 'auto',
  [int] $Port = 8787,
  [string] $Wled = '',
  [string] $Osc = '',
  [string] $Token = '',
  [string] $VjPin = '',
  [switch] $Hud,
  [switch] $NoBrowser
)

$ErrorActionPreference = 'Stop'

$here = Split-Path -Parent $MyInvocation.MyCommand.Path

$localNode = Join-Path $here 'node.exe'
$defaultNode = Join-Path $env:ProgramFiles 'nodejs\node.exe'
if (Test-Path $localNode) {
  $nodeExe = $localNode
} else {
  $node = Get-Command node -ErrorAction SilentlyContinue
  if ($node) {
    $nodeExe = $node.Source
  } elseif (Test-Path $defaultNode) {
    $nodeExe = $defaultNode
  } else {
    throw 'Node.js (>= 24) was not found in PATH or beside start-party.ps1. Install via "winget install OpenJS.NodeJS" (or place portable node.exe in this folder) and retry.'
  }
}

# Support both a portable bundle (bridge/dist + web/) and a repo checkout (apps/bridge/dist + apps/web/dist).
if (Test-Path (Join-Path $here 'bridge\dist\cli.js')) {
  $bridgeCli = Join-Path $here 'bridge\dist\cli.js'
  $staticDir = Join-Path $here 'web'
  $launchPs1 = Join-Path $here 'launch.ps1'
} else {
  $repo = Resolve-Path (Join-Path $here '..\..')
  $bridgeCli = Join-Path $repo 'apps\bridge\dist\cli.js'
  $staticDir = Join-Path $repo 'apps\web\dist'
  $launchPs1 = Join-Path $here 'launch.ps1'
}

if (-not (Test-Path $bridgeCli)) {
  throw "Bridge build not found at $bridgeCli. Run 'pnpm build:party' first."
}
if (-not (Test-Path $staticDir)) {
  throw "Web build not found at $staticDir. Run 'pnpm build:party' first."
}

$bridgeArgs = @(
  $bridgeCli,
  '--host', '0.0.0.0',
  '--port', "$Port",
  '--static', $staticDir
)
if ($Wled)  { $bridgeArgs += @('--wled', $Wled) }
if ($Osc)   { $bridgeArgs += @('--osc', $Osc) }
if ($Token) { $bridgeArgs += @('--token', $Token) }
if ($VjPin) { $bridgeArgs += @('--vj-pin', $VjPin) }

Write-Host "Starting auto-vj bridge on port $Port (Ctrl+C to stop)..."
$proc = Start-Process -FilePath $nodeExe -ArgumentList $bridgeArgs -NoNewWindow -PassThru

try {
  $ready = $false
  $sessionUrl = "http://127.0.0.1:$Port/api/session"
  if ($Token) { $sessionUrl += "?token=$([Uri]::EscapeDataString($Token))" }
  for ($i = 0; $i -lt 40; $i++) {
    if ($proc.HasExited) { throw "Bridge exited early with code $($proc.ExitCode)." }
    try {
      $resp = Invoke-WebRequest -UseBasicParsing -Uri $sessionUrl -TimeoutSec 1
      if ($resp.StatusCode -eq 200) { $ready = $true; break }
    } catch {
      Start-Sleep -Milliseconds 200
    }
  }

  if (-not $ready) {
    Write-Warning 'Bridge did not answer /api/session within 8 s; launching browser anyway.'
  }

  if (-not $NoBrowser) {
    $path = if ($Hud) { '/' } else { '/stage' }
    $url = "http://localhost:$Port$path"
    if ($Token) { $url += "?token=$([Uri]::EscapeDataString($Token))" }
    & $launchPs1 -Gpu $Gpu -Browser $Browser -Url $url
  }

  Wait-Process -Id $proc.Id
} finally {
  if ($proc -and -not $proc.HasExited) {
    Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
  }
}
