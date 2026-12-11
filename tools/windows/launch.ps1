<#
  Starts Chrome, Brave, Edge or Chromium for auto-vj on a chosen GPU, in its own
  profile, with the throttling that hurts a live show turned off.

  .\launch.ps1                          # high-performance GPU, first browser found
  .\launch.ps1 -Gpu igpu -Browser brave
  .\launch.ps1 -Gpu cpu                 # WARP software rendering (no usable GPU)
  .\launch.ps1 -List                    # show the GPUs and browsers found
  .\launch.ps1 -DryRun                  # print the command instead of starting it
#>
param(
  [ValidateSet('auto', 'dgpu', 'igpu', 'cpu')] [string] $Gpu = 'auto',
  [string] $Browser = 'auto',
  [string] $Url = 'http://localhost:8787/',
  [string] $UserDataDir = (Join-Path $env:LOCALAPPDATA 'auto-vj\browser'),
  [switch] $List,
  [switch] $DryRun
)

$ErrorActionPreference = 'Stop'

function Get-Adapters {
  # DXGI writes each adapter's current LUID here at boot; stale entries carry 0.
  Get-ChildItem 'HKLM:\SOFTWARE\Microsoft\DirectX' -ErrorAction SilentlyContinue | ForEach-Object {
    $p = Get-ItemProperty $_.PSPath
    if ($p.Description -and $p.AdapterLuid) {
      $vendor = [int]$p.VendorId
      $kind = if ($vendor -eq 0x1414) { 'cpu' }
              elseif ($vendor -eq 0x10DE -or ($vendor -eq 0x1002 -and $p.Description -notmatch 'Radeon\(TM\) Graphics|Vega \d+ Graphics')) { 'dgpu' }
              elseif ($vendor -eq 0x8086 -and $p.Description -match 'Arc') { 'dgpu' }
              else { 'igpu' }
      [pscustomobject]@{ Name = $p.Description; Kind = $kind; Luid = [int64]$p.AdapterLuid }
    }
  } | Sort-Object Name, Luid -Unique
}

function Find-Browser([string] $want) {
  if ($want -ne 'auto' -and (Test-Path $want)) { return $want }
  $roots = @($env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:LOCALAPPDATA) | Where-Object { $_ }
  $known = [ordered]@{
    chrome   = 'Google\Chrome\Application\chrome.exe'
    brave    = 'BraveSoftware\Brave-Browser\Application\brave.exe'
    edge     = 'Microsoft\Edge\Application\msedge.exe'
    chromium = 'Chromium\Application\chrome.exe'
  }
  $names = if ($want -eq 'auto') { $known.Keys } else { @($want) }
  foreach ($name in $names) {
    if (-not $known.Contains($name)) { throw "Unknown browser '$name' (chrome, brave, edge, chromium or a path)" }
    foreach ($root in $roots) {
      $path = Join-Path $root $known[$name]
      if (Test-Path $path) { return $path }
    }
  }
  throw "No browser found for '$want'"
}

$adapters = @(Get-Adapters)
if ($List) {
  $adapters | Format-Table -AutoSize
  foreach ($b in 'chrome', 'brave', 'edge', 'chromium') { try { "{0,-9} {1}" -f $b, (Find-Browser $b) } catch {} }
  return
}

$exe = Find-Browser $Browser
$want = if ($Gpu -eq 'auto') { if ($adapters | Where-Object Kind -eq 'dgpu') { 'dgpu' } else { 'igpu' } } else { $Gpu }
$adapter = $adapters | Where-Object Kind -eq $want | Select-Object -First 1
if (-not $adapter) { throw "No $want adapter found. Run with -List to see the GPUs." }

$flags = @(
  "--user-data-dir=$UserDataDir",
  "--use-adapter-luid=$($adapter.Luid -shr 32),$($adapter.Luid -band 0xFFFFFFFF)",
  # The control window hosts the audio and analysis: keep it at full priority when the output covers it.
  '--disable-renderer-backgrounding',
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  # A covered output window keeps drawing (setup on one screen, a window over the projector).
  '--disable-features=CalculateNativeWinOcclusion',
  '--autoplay-policy=no-user-gesture-required',
  '--no-first-run',
  '--no-default-browser-check',
  $Url
)

Write-Host "auto-vj: $([IO.Path]::GetFileName($exe)) on $($adapter.Name) ($want), profile $UserDataDir"
if ($DryRun) { "`"$exe`" $($flags -join ' ')"; return }
Start-Process -FilePath $exe -ArgumentList $flags
