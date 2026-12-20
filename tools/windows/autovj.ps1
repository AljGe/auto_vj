<#
  auto-vj Windows launcher.

  Starts the bridge (and, in dev mode, Vite) inside WSL, opens the browser on
  the chosen GPU, and keeps a tray icon for the HUD, Stage Mode, the VJ remote,
  logs, restart and stop. When the laptop panel is the only display it runs at its
  highest refresh rate during the show (-Refresh keep leaves it alone); Stop, Exit
  and connecting a second display restore it.

  Installed by tools/windows/install.ps1; config.json holds the WSL distro and
  the repo path. One-shot actions: -Status, -Stop, -Logs, -Open hud|stage|vj.
#>
param(
  [ValidateSet('show', 'dev')] [string] $Mode = 'show',
  [ValidateSet('auto', 'dgpu', 'igpu', 'cpu')] [string] $Gpu = 'auto',
  [string] $Browser = 'auto',
  [string] $Wled = '',
  [string] $Osc = '',
  [int] $Port = 8787,
  [int] $DevPort = 5173,
  [switch] $Lan,
  [switch] $Tunnel,
  [string] $PublicUrl = '',
  [switch] $Stage,
  [switch] $NoBrowser,
  [switch] $NoBuild,
  [switch] $NoWait,
  [switch] $Tray,
  [switch] $Stop,
  [switch] $Status,
  [switch] $Logs,
  [ValidateSet('', 'hud', 'stage', 'vj')] [string] $Open = '',
  [ValidateSet('max', 'keep')] [string] $Refresh = 'max',
  [string] $Distro = '',
  [string] $Repo = ''
)

$ErrorActionPreference = 'Stop'

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$configPath = Join-Path $here 'config.json'
$config = $null
if (Test-Path $configPath) {
  try {
    $config = Get-Content $configPath -Raw | ConvertFrom-Json
  } catch {
    throw "Cannot read $configPath`: $($_.Exception.Message)"
  }
}
if (-not $Distro -and $config) { $Distro = $config.distro }
if (-not $Repo -and $config) { $Repo = $config.repo }
if (-not $Distro) { throw 'No WSL distro configured. Run pnpm windows:install (or tools/windows/install.ps1) first.' }
if (-not $Repo) { throw 'No repo path configured. Run pnpm windows:install (or tools/windows/install.ps1) first.' }

$wsl = Join-Path $env:SystemRoot 'System32\wsl.exe'
if (-not (Test-Path $wsl)) { $wsl = 'wsl.exe' }

function Quote-Bash([string] $value) {
  return "'" + $value.Replace("'", "'\''") + "'"
}

function Get-WslHome {
  $out = & $wsl -d $Distro -- bash -lc 'printf %s "$HOME"' 2>$null
  if ($LASTEXITCODE -ne 0 -or -not $out) {
    throw "WSL distro '$Distro' did not answer. Is it installed and running?"
  }
  return (($out -join '') -replace "`r", '').Trim()
}

$wslHome = Get-WslHome
$linuxState = "$wslHome/.local/state/autovj"
$winState = "\\wsl.localhost\$Distro" + ($linuxState -replace '/', '\')
New-Item -ItemType Directory -Force -Path $winState | Out-Null

function Invoke-WslScript([string] $script, [switch] $Capture) {
  $path = Join-Path $winState 'command.sh'
  [IO.File]::WriteAllText($path, $script.Replace("`r`n", "`n"), [Text.UTF8Encoding]::new($false))
  $linuxPath = "$linuxState/command.sh"
  if ($Capture) {
    $out = & $wsl -d $Distro -- bash -lc "exec bash '$linuxPath'" 2>&1
    return [pscustomobject]@{ Output = ($out -join "`n"); Code = $LASTEXITCODE }
  }
  & $wsl -d $Distro -- bash -lc "exec bash '$linuxPath'"
  if ($LASTEXITCODE -ne 0) { throw "WSL command failed with exit code $LASTEXITCODE" }
}

function Test-Port([int] $port) {
  $client = New-Object Net.Sockets.TcpClient
  try {
    $iar = $client.BeginConnect('127.0.0.1', $port, $null, $null)
    if (-not $iar.AsyncWaitHandle.WaitOne(500)) { return $false }
    $client.EndConnect($iar)
    return $true
  } catch {
    return $false
  } finally {
    $client.Dispose()
  }
}

function Wait-Port([int] $port, [int] $seconds) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) {
    if (Test-Port $port) { return $true }
    Start-Sleep -Milliseconds 250
  }
  return $false
}

function Initialize-Display {
  if ('AutoVjDisplay' -as [type]) { return }
  Add-Type -TypeDefinition @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class AutoVjDisplay {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct DEVMODE {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
    public short dmSpecVersion, dmDriverVersion, dmSize, dmDriverExtra;
    public int dmFields, dmPositionX, dmPositionY, dmDisplayOrientation, dmDisplayFixedOutput;
    public short dmColor, dmDuplex, dmYResolution, dmTTOption, dmCollate;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
    public short dmLogPixels;
    public int dmBitsPerPel, dmPelsWidth, dmPelsHeight, dmDisplayFlags, dmDisplayFrequency, dmICMMethod, dmICMIntent,
      dmMediaType, dmDitherType, dmReserved1, dmReserved2, dmPanningWidth, dmPanningHeight;
  }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct DISPLAY_DEVICE {
    public int cb;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceString;
    public int StateFlags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceID;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceKey;
  }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettingsW(string dev, int mode, ref DEVMODE dm);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int ChangeDisplaySettingsExW(string dev, ref DEVMODE dm, IntPtr hwnd, int flags, IntPtr param);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplayDevicesW(string dev, int i, ref DISPLAY_DEVICE dd, int flags);
  static DEVMODE Mode(string dev, int i) { var d = new DEVMODE(); d.dmSize = (short)Marshal.SizeOf(typeof(DEVMODE)); return EnumDisplaySettingsW(dev, i, ref d) ? d : default(DEVMODE); }
  /// Active monitors as "source|monitor interface id", one per monitor on the desktop.
  public static string[] Monitors() {
    var list = new List<string>();
    for (int i = 0; ; i++) {
      var src = new DISPLAY_DEVICE(); src.cb = Marshal.SizeOf(src);
      if (!EnumDisplayDevicesW(null, i, ref src, 0)) break;
      if ((src.StateFlags & 1) == 0) continue;
      for (int j = 0; ; j++) {
        var mon = new DISPLAY_DEVICE(); mon.cb = Marshal.SizeOf(mon);
        if (!EnumDisplayDevicesW(src.DeviceName, j, ref mon, 1)) break;
        if ((mon.StateFlags & 1) != 0) list.Add(src.DeviceName + "|" + mon.DeviceID);
      }
    }
    return list.ToArray();
  }
  public static int Current(string dev) { return Mode(dev, -1).dmDisplayFrequency; }
  public static int Highest(string dev) {
    var cur = Mode(dev, -1); int best = cur.dmDisplayFrequency;
    for (int i = 0; ; i++) {
      var d = new DEVMODE(); d.dmSize = (short)Marshal.SizeOf(typeof(DEVMODE));
      if (!EnumDisplaySettingsW(dev, i, ref d)) break;
      if (d.dmPelsWidth == cur.dmPelsWidth && d.dmPelsHeight == cur.dmPelsHeight && d.dmBitsPerPel == cur.dmBitsPerPel && d.dmDisplayFrequency > best) best = d.dmDisplayFrequency;
    }
    return best;
  }
  // Not written to the registry: a reboot brings the saved rate back.
  public static int Set(string dev, int hz) { var d = Mode(dev, -1); d.dmDisplayFrequency = hz; d.dmFields = 0x400000; return ChangeDisplaySettingsExW(dev, ref d, IntPtr.Zero, 0, IntPtr.Zero); }
}
"@
}

$refreshFile = Join-Path $winState 'refresh.txt'

# The laptop's own panel, when it is the only display: its source name, else $null.
# With a projector or monitor attached the output is there, and a fast panel next to
# a 60 Hz projector can make Chrome pace the output to the panel.
function Get-LonePanel {
  $monitors = @([AutoVjDisplay]::Monitors())
  if ($monitors.Count -ne 1) { return $null }
  $source, $id = $monitors[0] -split '\|', 2
  # Internal panels: DISPLAYCONFIG_OUTPUT_TECHNOLOGY INTERNAL, DISPLAYPORT_EMBEDDED, UDI_EMBEDDED.
  $internal = Get-CimInstance -Namespace root\wmi -ClassName WmiMonitorConnectionParams -ErrorAction SilentlyContinue |
    Where-Object { $_.Active -and @(2147483648, 11, 13) -contains [int64][uint32]$_.VideoOutputTechnology } |
    ForEach-Object { ($_.InstanceName -replace '^DISPLAY\\', '' -replace '_\d+$', '' -replace '\\', '#') }
  foreach ($key in $internal) {
    if ($id.IndexOf($key, [StringComparison]::OrdinalIgnoreCase) -ge 0) { return $source }
  }
  return $null
}

# A 240 Hz laptop panel cuts the wait for the screen to a quarter of 60 Hz, and the load
# keeps a hybrid laptop's discrete GPU at full clocks.
function Set-ShowRefresh {
  if ($Refresh -ne 'max') { return }
  try {
    Initialize-Display
    $panel = Get-LonePanel
    if (-not $panel) { Write-Host 'auto-vj: refresh rate left alone (not the laptop panel alone).'; return }
    $current = [AutoVjDisplay]::Current($panel)
    $highest = [AutoVjDisplay]::Highest($panel)
    if ($highest -le $current) { return }
    if (-not (Test-Path $refreshFile)) { Set-Content -Path $refreshFile -Value "$panel|$current" -Encoding ASCII }
    $result = [AutoVjDisplay]::Set($panel, $highest)
    if ($result -ne 0) { Write-Warning "Could not switch the panel to $highest Hz (code $result)." }
    else { Write-Host "auto-vj: laptop panel at $highest Hz for the show (was $current Hz)." }
  } catch {
    Write-Warning "Could not change the refresh rate: $($_.Exception.Message)"
  }
}

function Restore-Refresh {
  if (-not (Test-Path $refreshFile)) { return }
  try {
    $panel, $saved = (Get-Content -Path $refreshFile -Raw).Trim() -split '\|', 2
    Initialize-Display
    if ([int]$saved -gt 0 -and [AutoVjDisplay]::Current($panel) -ne [int]$saved) { [void][AutoVjDisplay]::Set($panel, [int]$saved) }
  } catch {
    Write-Warning "Could not restore the refresh rate: $($_.Exception.Message)"
  }
  Remove-Item -Path $refreshFile -ErrorAction SilentlyContinue
}

$bindHost = if ($Lan) { '0.0.0.0' } else { '127.0.0.1' }
$hudUrl = if ($Mode -eq 'dev') { "http://localhost:$DevPort/" } else { "http://localhost:$Port/" }
$stageUrl = "http://localhost:$Port/stage"

function Get-WslPath([string] $command) {
  $out = & $wsl -d $Distro -- bash -lc "command -v $command" 2>$null
  if ($LASTEXITCODE -ne 0 -or -not $out) {
    throw "Cannot find '$command' in WSL distro '$Distro'."
  }
  return (($out -join '') -replace "`r", '').Trim()
}

function Build-BuildScript {
  $build = if ($Mode -eq 'show' -and -not $NoBuild) {
    "pnpm build > `"`$run/build.log`" 2>&1`npnpm --filter @autovj/bridge build >> `"`$run/build.log`" 2>&1"
  } else {
    'pnpm --filter @autovj/bridge build >> "$run/build.log" 2>&1'
  }
  $template = @'
set -e
cd __REPO__
mkdir -p __STATE__
run=__STATE__
__BUILD__
'@
  $script = $template.Replace('__REPO__', (Quote-Bash $Repo))
  $script = $script.Replace('__STATE__', (Quote-Bash $linuxState))
  $script = $script.Replace('__BUILD__', $build)
  return $script
}

function Start-Bridge {
  $extra = ''
  if ($Wled) { $extra += " --wled $(Quote-Bash $Wled)" }
  if ($Osc) { $extra += " --osc $(Quote-Bash $Osc)" }
  if ($PublicUrl) { $extra += " --public-url $(Quote-Bash $PublicUrl)" }
  elseif ($Tunnel) { $extra += ' --tunnel' }
  $template = @'
set -e
cd __REPO__
echo $$ > __PID__
exec __NODE__ apps/bridge/dist/cli.js --host __HOST__ --port __PORT____EXTRA__ < /dev/null > __LOG__ 2>&1
'@
  $script = $template.Replace('__REPO__', (Quote-Bash $Repo))
  $script = $script.Replace('__PID__', (Quote-Bash "$linuxState/bridge.pid"))
  $script = $script.Replace('__NODE__', (Quote-Bash $script:nodePath))
  $script = $script.Replace('__HOST__', $bindHost)
  $script = $script.Replace('__PORT__', "$Port")
  $script = $script.Replace('__EXTRA__', $extra)
  $script = $script.Replace('__LOG__', (Quote-Bash "$linuxState/bridge.log"))
  $path = "\\wsl.localhost\$Distro\tmp\autovj-bridge.sh"
  [IO.File]::WriteAllText($path, $script.Replace("`r`n", "`n"), [Text.UTF8Encoding]::new($false))
  Start-Process -FilePath $wsl -ArgumentList @('-d', $Distro, 'bash', '/tmp/autovj-bridge.sh') -WindowStyle Hidden | Out-Null
}

function Start-Vite {
  $template = @'
set -e
cd __REPO__/apps/web
echo $$ > __PID__
exec __NODE__ node_modules/vite/bin/vite.js --host __HOST__ --port __PORT__ --strictPort < /dev/null > __LOG__ 2>&1
'@
  $script = $template.Replace('__REPO__', (Quote-Bash $Repo))
  $script = $script.Replace('__PID__', (Quote-Bash "$linuxState/vite.pid"))
  $script = $script.Replace('__NODE__', (Quote-Bash $script:nodePath))
  $script = $script.Replace('__HOST__', $bindHost)
  $script = $script.Replace('__PORT__', "$DevPort")
  $script = $script.Replace('__LOG__', (Quote-Bash "$linuxState/vite.log"))
  $path = "\\wsl.localhost\$Distro\tmp\autovj-vite.sh"
  [IO.File]::WriteAllText($path, $script.Replace("`r`n", "`n"), [Text.UTF8Encoding]::new($false))
  Start-Process -FilePath $wsl -ArgumentList @('-d', $Distro, 'bash', '/tmp/autovj-vite.sh') -WindowStyle Hidden | Out-Null
}

function Start-Servers {
  Stop-Servers
  Invoke-WslScript (Build-BuildScript)
  $script:nodePath = Get-WslPath 'node'
  Start-Bridge
  if ($Mode -eq 'dev') { Start-Vite }
  if (-not (Wait-Port $Port 60)) {
    throw "The bridge did not open port $Port. See $winState\bridge.log"
  }
  if ($Mode -eq 'dev' -and -not (Wait-Port $DevPort 60)) {
    throw "Vite did not open port $DevPort. See $winState\vite.log"
  }
  $status = Get-Status
  if ($status -notmatch 'bridge running') {
    throw "The bridge exited. See $winState\bridge.log"
  }
  if ($Mode -eq 'dev' -and $status -notmatch 'vite running') {
    throw "Vite exited. See $winState\vite.log"
  }
}

function Stop-Servers {
  $template = @'
run=__STATE__
for name in bridge vite; do
  if [ -f "$run/$name.pid" ]; then
    pid=$(cat "$run/$name.pid")
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      kill -TERM "$pid" 2>/dev/null || true
    fi
  fi
done
sleep 0.5
for name in bridge vite; do
  if [ -f "$run/$name.pid" ]; then
    pid=$(cat "$run/$name.pid")
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      kill -KILL "$pid" 2>/dev/null || true
    fi
    rm -f "$run/$name.pid"
  fi
done
'@
  Invoke-WslScript ($template.Replace('__STATE__', (Quote-Bash $linuxState)))
  Get-CimInstance Win32_Process -Filter "Name='wsl.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -match 'autovj-(bridge|vite)\.sh' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

function Get-Status {
  $template = @'
run=__STATE__
for name in bridge vite; do
  pid=$(cat "$run/$name.pid" 2>/dev/null || true)
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    echo "$name running (pid $pid)"
  else
    echo "$name stopped"
  fi
done
'@
  $result = Invoke-WslScript ($template.Replace('__STATE__', (Quote-Bash $linuxState))) -Capture
  return $result.Output
}

function Open-Logs {
  Start-Process -FilePath explorer.exe -ArgumentList ('"' + $winState + '"')
}

function Get-VjUrl {
  try {
    $response = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Port/api/session" -TimeoutSec 2
    $session = $response.Content | ConvertFrom-Json
    if ($session.vjUrl) { return $session.vjUrl }
  } catch { }
  $log = Join-Path $winState 'bridge.log'
  if (Test-Path $log) {
    $match = Get-Content -Path $log -Encoding UTF8 -ErrorAction SilentlyContinue |
      Select-String -Pattern 'VJ\s+->\s+(\S+)' | Select-Object -Last 1
    if ($match) { return $match.Matches[0].Groups[1].Value }
  }
  return $null
}

function Open-Hud { Start-Process $hudUrl }
function Open-Stage { Start-Process $stageUrl }
function Open-Vj {
  $url = Get-VjUrl
  if (-not $url) { throw 'The VJ remote URL is not available yet. Check the bridge log.' }
  Start-Process $url
}

function Open-Browser([string] $url) {
  $launch = Join-Path $here 'launch.ps1'
  if (Test-Path $launch) {
    try {
      & $launch -Gpu $Gpu -Browser $Browser -Url $url
      return
    } catch {
      Write-Warning "launch.ps1 failed: $($_.Exception.Message)"
    }
  }
  Start-Process $url
}

function New-Splash([string] $text) {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  $form = New-Object Windows.Forms.Form
  $form.Text = 'auto-vj'
  $form.Size = New-Object Drawing.Size(380, 120)
  $form.StartPosition = 'CenterScreen'
  $form.FormBorderStyle = 'FixedToolWindow'
  $form.TopMost = $true
  $form.ShowInTaskbar = $false
  $label = New-Object Windows.Forms.Label
  $label.Text = $text
  $label.Dock = 'Fill'
  $label.TextAlign = 'MiddleCenter'
  $label.Font = New-Object Drawing.Font('Segoe UI', 10)
  $form.Controls.Add($label)
  $form.Show()
  [Windows.Forms.Application]::DoEvents()
  return $form
}

function Start-Tray {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  $iconPath = Join-Path $here 'auto-vj.ico'
  $icon = if (Test-Path $iconPath) { New-Object Drawing.Icon($iconPath) } else { [Drawing.SystemIcons]::Application }
  $notify = New-Object Windows.Forms.NotifyIcon
  $notify.Icon = $icon
  $notify.Text = 'auto-vj'
  $notify.Visible = $true
  $menu = New-Object Windows.Forms.ContextMenuStrip

  function Add-MenuItem([string] $text, [scriptblock] $action) {
    $item = New-Object Windows.Forms.ToolStripMenuItem($text)
    $item.add_Click($action)
    [void]$menu.Items.Add($item)
    return $item
  }

  [void](Add-MenuItem 'Open HUD' { Open-Hud })
  [void](Add-MenuItem 'Open Stage Mode' { Open-Stage })
  [void](Add-MenuItem 'Open VJ remote' {
    try { Open-Vj } catch { [Windows.Forms.MessageBox]::Show($_.Exception.Message, 'auto-vj') | Out-Null }
  })
  [void]$menu.Items.Add((New-Object Windows.Forms.ToolStripSeparator))
  [void](Add-MenuItem 'Open logs folder' { Open-Logs })
  [void](Add-MenuItem 'Start / restart' {
    try {
      Start-Servers
      Set-ShowRefresh
      Open-Browser $hudUrl
      $notify.Text = 'auto-vj'
    } catch {
      [Windows.Forms.MessageBox]::Show($_.Exception.Message, 'auto-vj restart failed') | Out-Null
    }
  })
  [void](Add-MenuItem 'Stop' {
    Stop-Servers
    Restore-Refresh
    $notify.Text = 'auto-vj (stopped)'
    $notify.ShowBalloonTip(2000, 'auto-vj', 'Stopped.', [Windows.Forms.ToolTipIcon]::Info)
  })
  [void]$menu.Items.Add((New-Object Windows.Forms.ToolStripSeparator))
  [void](Add-MenuItem 'Exit' {
    Stop-Servers
    Restore-Refresh
    [Windows.Forms.Application]::Exit()
  })

  # A projector plugged in after the start: put the panel back so both run at their own rate.
  $watch = New-Object Windows.Forms.Timer
  $watch.Interval = 2000
  $watch.add_Tick({
    if ((Test-Path $refreshFile) -and @([AutoVjDisplay]::Monitors()).Count -gt 1) { Restore-Refresh }
  })
  if ($Refresh -eq 'max') { Initialize-Display; $watch.Start() }

  $notify.ContextMenuStrip = $menu
  $notify.add_DoubleClick({ Open-Hud })
  $notify.ShowBalloonTip(3000, 'auto-vj', 'Running. Double-click for the HUD.', [Windows.Forms.ToolTipIcon]::Info)
  [Windows.Forms.Application]::Run()
  $notify.Visible = $false
  $notify.Dispose()
}

if ($Stop) { Stop-Servers; Restore-Refresh; Write-Host 'auto-vj stopped.'; return }
if ($Status) { Write-Host (Get-Status); return }
if ($Logs) { Open-Logs; return }
if ($Open) {
  switch ($Open) {
    'hud' { Open-Hud }
    'stage' { Open-Stage }
    'vj' { Open-Vj }
  }
  return
}

$splash = $null
if ($Tray) { $splash = New-Splash 'Starting auto-vj...' }
try {
  Start-Servers
  Set-ShowRefresh
  if (-not $NoBrowser) {
    $url = if ($Stage) { $stageUrl } else { $hudUrl }
    Open-Browser $url
  }
} catch {
  if ($splash) { $splash.Close() }
  Restore-Refresh
  $message = $_.Exception.Message + "`n`nLogs: $winState"
  if ($Tray) {
    Add-Type -AssemblyName System.Windows.Forms
    [Windows.Forms.MessageBox]::Show($message, 'auto-vj failed to start', 'OK', 'Error') | Out-Null
  } else {
    Write-Error $message
  }
  exit 1
} finally {
  if ($splash) { $splash.Close() }
}

if ($NoWait) { return }

if ($Tray) {
  Start-Tray
} else {
  Write-Host 'auto-vj is running.'
  Write-Host "  HUD:   $hudUrl"
  Write-Host "  Stage: $stageUrl"
  Write-Host "  Logs:  $winState"
  Write-Host 'Press Enter to stop.'
  [void][Console]::ReadLine()
  Stop-Servers
  Restore-Refresh
}
