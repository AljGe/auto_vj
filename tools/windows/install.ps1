<#
  Installs the auto-vj Windows launcher.

  Copies autovj.ps1, launch.ps1 and a generated icon into %LOCALAPPDATA%\auto-vj,
  writes config.json (WSL distro + repo path) and creates Desktop and Start Menu
  shortcuts. Run from WSL with `pnpm windows:install`, or from Windows:

    powershell -ExecutionPolicy Bypass -File \\wsl.localhost\<distro>\<repo>\tools\windows\install.ps1
#>
param(
  [string] $Distro = '',
  [string] $Repo = '',
  [switch] $NoShortcuts,
  [switch] $Startup
)

$ErrorActionPreference = 'Stop'

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoWin = Split-Path (Split-Path $here -Parent) -Parent

if (-not $Distro -or -not $Repo) {
  if ($repoWin -match '^\\\\wsl(?:\.localhost|\$)\\([^\\]+)\\(.+)$') {
    if (-not $Distro) { $Distro = $Matches[1] }
    if (-not $Repo) { $Repo = '/' + ($Matches[2] -replace '\\', '/') }
  }
}

if (-not $Distro) {
  $list = (& wsl.exe -l -v 2>$null) -join "`n"
  $list = $list -replace "`0", ''
  $line = ($list -split "`r?`n" | Where-Object { $_ -match '^\s*\*' } | Select-Object -First 1)
  if ($line) { $Distro = (($line -replace '^\s*\*\s*', '').Trim() -split '\s+')[0] }
}
if (-not $Distro) { throw 'Could not find a WSL distro. Pass -Distro <name>.' }
if (-not $Repo) { throw 'Could not find the repo path. Pass -Repo <linux path> (e.g. /home/you/auto_vj).' }

function Quote-Bash([string] $value) {
  return "'" + $value.Replace("'", "'\''") + "'"
}

$check = & wsl.exe -d $Distro -- bash -lc "test -d $(Quote-Bash $Repo) && echo ok" 2>$null
if (($check -join '') -notmatch 'ok') {
  throw "WSL distro '$Distro' cannot see $Repo. Pass the Linux path of this repo."
}

$installDir = Join-Path $env:LOCALAPPDATA 'auto-vj'
New-Item -ItemType Directory -Force -Path $installDir | Out-Null

foreach ($file in 'autovj.ps1', 'launch.ps1') {
  $source = Join-Path $here $file
  if (-not (Test-Path $source)) { throw "Missing $source" }
  $target = Join-Path $installDir $file
  $existing = Resolve-Path $target -ErrorAction SilentlyContinue
  if (-not $existing -or $existing.Path -ne (Resolve-Path $source).Path) {
    Copy-Item -Path $source -Destination $target -Force
  }
}

$config = [ordered]@{ distro = $Distro; repo = $Repo } | ConvertTo-Json
[IO.File]::WriteAllText((Join-Path $installDir 'config.json'), $config, [Text.UTF8Encoding]::new($false))

Add-Type -AssemblyName System.Drawing
$size = 64
$bmp = New-Object Drawing.Bitmap($size, $size)
$g = [Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.Clear([Drawing.Color]::FromArgb(16, 16, 22))
$brush = [Drawing.Drawing2D.LinearGradientBrush]::new(
  [Drawing.Point]::new(0, 0),
  [Drawing.Point]::new($size, $size),
  [Drawing.Color]::FromArgb(255, 70, 210),
  [Drawing.Color]::FromArgb(70, 220, 255)
)
$points = @(
  [Drawing.Point]::new(22, 14),
  [Drawing.Point]::new(22, 50),
  [Drawing.Point]::new(52, 32)
)
$g.FillPolygon($brush, $points)
$g.Dispose()
$icon = [Drawing.Icon]::FromHandle($bmp.GetHicon())
$stream = [IO.File]::Create((Join-Path $installDir 'auto-vj.ico'))
$icon.Save($stream)
$stream.Close()
$icon.Dispose()
$bmp.Dispose()

$vbs = @'
Set sh = CreateObject("WScript.Shell")
dir = Left(WScript.ScriptFullName, InStrRev(WScript.ScriptFullName, "\"))
sh.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & dir & "autovj.ps1"" -Tray", 0, False
'@
[IO.File]::WriteAllText((Join-Path $installDir 'auto-vj.vbs'), $vbs, [Text.Encoding]::ASCII)

$vbsDev = @'
Set sh = CreateObject("WScript.Shell")
dir = Left(WScript.ScriptFullName, InStrRev(WScript.ScriptFullName, "\"))
sh.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & dir & "autovj.ps1"" -Mode dev -Tray", 0, False
'@
[IO.File]::WriteAllText((Join-Path $installDir 'auto-vj-dev.vbs'), $vbsDev, [Text.Encoding]::ASCII)

$vbsTunnel = @'
Set sh = CreateObject("WScript.Shell")
dir = Left(WScript.ScriptFullName, InStrRev(WScript.ScriptFullName, "\"))
sh.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & dir & "autovj.ps1"" -Tunnel -Tray", 0, False
'@
[IO.File]::WriteAllText((Join-Path $installDir 'auto-vj-tunnel.vbs'), $vbsTunnel, [Text.Encoding]::ASCII)

if (-not $NoShortcuts) {
  $wscript = Join-Path $env:SystemRoot 'System32\wscript.exe'
  $shell = New-Object -ComObject WScript.Shell
  function New-LauncherShortcut([string] $path, [string] $vbsName, [string] $description) {
    $shortcut = $shell.CreateShortcut($path)
    $shortcut.TargetPath = $wscript
    $shortcut.Arguments = '"' + (Join-Path $installDir $vbsName) + '"'
    $shortcut.WorkingDirectory = $installDir
    $shortcut.IconLocation = (Join-Path $installDir 'auto-vj.ico') + ',0'
    $shortcut.Description = $description
    $shortcut.Save()
  }
  $desktop = [Environment]::GetFolderPath('Desktop')
  $programs = [Environment]::GetFolderPath('Programs')
  New-LauncherShortcut (Join-Path $desktop 'auto-vj.lnk') 'auto-vj.vbs' 'auto-vj'
  New-LauncherShortcut (Join-Path $desktop 'auto-vj dev.lnk') 'auto-vj-dev.vbs' 'auto-vj (dev, HMR)'
  New-LauncherShortcut (Join-Path $desktop 'auto-vj tunnel.lnk') 'auto-vj-tunnel.vbs' 'auto-vj (public guest QR via trycloudflare)'
  New-LauncherShortcut (Join-Path $programs 'auto-vj.lnk') 'auto-vj.vbs' 'auto-vj'
  New-LauncherShortcut (Join-Path $programs 'auto-vj tunnel.lnk') 'auto-vj-tunnel.vbs' 'auto-vj (public guest QR via trycloudflare)'
  if ($Startup) {
    $startup = [Environment]::GetFolderPath('Startup')
    Copy-Item (Join-Path $desktop 'auto-vj.lnk') (Join-Path $startup 'auto-vj.lnk') -Force
  }
  Write-Host "Desktop:    $(Join-Path $desktop 'auto-vj.lnk')"
  Write-Host "Tunnel:     $(Join-Path $desktop 'auto-vj tunnel.lnk')"
  Write-Host "Start Menu: $(Join-Path $programs 'auto-vj.lnk')"
}

Write-Host "Installed to $installDir"
Write-Host "WSL distro: $Distro"
Write-Host "Repo:       $Repo"
