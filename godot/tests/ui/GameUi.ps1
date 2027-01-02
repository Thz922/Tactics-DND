# Real-window Godot UI probe for quick manual checks.
# Coordinates passed to click/move/wheel are window-relative pixels (same as shot output image).
$ErrorActionPreference = "Stop"
$Action = if ($args.Length -ge 1) { [string]$args[0] } else { "help" }
$Rest = @()
if ($args.Length -ge 2) {
  $Rest = [string[]]($args[1..($args.Length - 1)])
}

$statePath = Join-Path $env:TEMP "tactics-ui-probe.json"
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class ProbeWinApi {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr SetFocus(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
  public struct RECT { public int Left, Top, Right, Bottom; }
}
'@
[ProbeWinApi]::SetProcessDPIAware() | Out-Null
Add-Type -AssemblyName System.Drawing

function Read-State {
  if (-not (Test-Path $statePath)) { return $null }
  try { return Get-Content -Raw -Path $statePath | ConvertFrom-Json } catch { return $null }
}

function Save-State($obj) {
  $obj | ConvertTo-Json -Compress | Set-Content -Path $statePath -Encoding ASCII
}

function Get-Option([string[]]$items, [string]$name, [string]$default) {
  for ($i = 0; $i -lt $items.Count - 1; $i++) {
    if ($items[$i] -eq $name) { return $items[$i + 1] }
  }
  return $default
}

function Get-WindowInfo {
  $state = Read-State
  if ($null -eq $state -or -not $state.pid) { throw "no probe game running; run: GameUi.ps1 launch" }
  $proc = Get-Process -Id ([int]$state.pid) -ErrorAction SilentlyContinue
  if ($null -eq $proc) { throw "probe pid $($state.pid) is not running" }
  $proc.Refresh()
  $handle = $proc.MainWindowHandle
  if ($handle -eq [IntPtr]::Zero) { throw "game window not ready" }
  $rect = New-Object ProbeWinApi+RECT
  [ProbeWinApi]::GetWindowRect($handle, [ref]$rect) | Out-Null
  return @{ Proc = $proc; Handle = $handle; Left = $rect.Left; Top = $rect.Top; Width = $rect.Right - $rect.Left; Height = $rect.Bottom - $rect.Top; State = $state }
}

function Focus-Window($handle) {
  for ($attempt = 0; $attempt -lt 3; $attempt++) {
    [ProbeWinApi]::ShowWindow($handle, 9) | Out-Null
    if ([ProbeWinApi]::GetForegroundWindow() -eq $handle) { return }
    $fg = [ProbeWinApi]::GetForegroundWindow()
    [uint32]$fgPid = 0
    [uint32]$targetPid = 0
    $fgThread = [ProbeWinApi]::GetWindowThreadProcessId($fg, [ref]$fgPid)
    $targetThread = [ProbeWinApi]::GetWindowThreadProcessId($handle, [ref]$targetPid)
    $curThread = [ProbeWinApi]::GetCurrentThreadId()
    [ProbeWinApi]::AttachThreadInput($curThread, $fgThread, $true) | Out-Null
    [ProbeWinApi]::AttachThreadInput($curThread, $targetThread, $true) | Out-Null
    [ProbeWinApi]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
    [ProbeWinApi]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
    [ProbeWinApi]::BringWindowToTop($handle) | Out-Null
    [ProbeWinApi]::SetForegroundWindow($handle) | Out-Null
    [ProbeWinApi]::SetFocus($handle) | Out-Null
    [ProbeWinApi]::AttachThreadInput($curThread, $targetThread, $false) | Out-Null
    [ProbeWinApi]::AttachThreadInput($curThread, $fgThread, $false) | Out-Null
    if ([ProbeWinApi]::GetForegroundWindow() -ne $handle) {
      [ProbeWinApi]::SetWindowPos($handle, [IntPtr](-1), 0, 0, 0, 0, 0x43) | Out-Null
      [ProbeWinApi]::SetWindowPos($handle, [IntPtr](-2), 0, 0, 0, 0, 0x43) | Out-Null
      [ProbeWinApi]::SetForegroundWindow($handle) | Out-Null
      [ProbeWinApi]::SetFocus($handle) | Out-Null
    }
    Start-Sleep -Milliseconds 250
  }
}

function Show-Usage {
  Write-Output "GameUi.ps1 commands (window-relative pixels = screenshot pixels):"
  Write-Output "  launch [--data-dir DIR] [--campaign ID] [--seed N] [--menu]   start Godot (default direct battle; --menu main menu)"
  Write-Output "  shot <out.png>                                       capture game window"
  Write-Output "  click <x> <y> [count]                                click inside window"
  Write-Output "  move <x> <y>                                         hover inside window"
  Write-Output "  wheel <x> <y> <up|down> [count]                      scroll inside window"
  Write-Output "  key <SendKeys>                                       send keys to window"
  Write-Output "  rect                                                 print window rect"
  Write-Output "  stop                                                 stop the launched game"
}

switch ($Action.ToLowerInvariant()) {
  "help" { Show-Usage }
  "launch" {
    $prev = Read-State
    if ($null -ne $prev -and $prev.pid) {
      Stop-Process -Id ([int]$prev.pid) -Force -ErrorAction SilentlyContinue
    }
    $repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "../../..")).Path
    $dataDir = Get-Option $Rest "--data-dir" (Join-Path $env:TEMP "tactics-ui-probe-data")
    $menuMode = @($Rest | Where-Object { $_ -eq "--menu" }).Count -gt 0
    $campaign = Get-Option $Rest "--campaign" "dnd_5e.campaign.goblin_warren"
    $seed = Get-Option $Rest "--seed" "20261212"
    $dotnetRoot = if ($env:DOTNET_ROOT) { $env:DOTNET_ROOT } else { "C:/Users/32474/Tools/dotnet-sdk-10.0.405" }
    $godot = if ($env:GODOT_EXE) { $env:GODOT_EXE } else { "C:/Users/32474/Tools/godot-4.8-mono/Godot_v4.8-stable_mono_win64/Godot_v4.8-stable_mono_win64.exe" }
    if (-not (Test-Path $godot)) { throw "Godot executable not found: $godot (set GODOT_EXE)" }
    if (-not (Test-Path $dataDir)) { New-Item -ItemType Directory -Force -Path $dataDir | Out-Null }
    $env:DOTNET_ROOT = $dotnetRoot
    $env:PATH = "$dotnetRoot;" + $env:PATH
    $argList = @("--path", (Join-Path $repoRoot "godot"), "--log-file", (Join-Path $dataDir "game.log"), "--")
    if (-not $menuMode) {
      $argList += @("--campaign", $campaign, "--seed", $seed)
    }
    $argList += @("--data-dir", $dataDir)
    $proc = Start-Process -FilePath $godot -ArgumentList $argList -PassThru
    $deadline = (Get-Date).AddSeconds(15)
    $handle = [IntPtr]::Zero
    do {
      Start-Sleep -Milliseconds 200
      $proc.Refresh()
      $handle = $proc.MainWindowHandle
    } while ($handle -eq [IntPtr]::Zero -and (Get-Date) -lt $deadline)
    if ($handle -eq [IntPtr]::Zero) { throw "game window did not appear within 15s" }
    Save-State @{ pid = $proc.Id; dataDir = $dataDir; campaign = $campaign; seed = $seed }
    $rect = New-Object ProbeWinApi+RECT
    [ProbeWinApi]::GetWindowRect($handle, [ref]$rect) | Out-Null
    Write-Output "launched pid=$($proc.Id) rect=$($rect.Left),$($rect.Top),$($rect.Right),$($rect.Bottom) size=$($rect.Right - $rect.Left)x$($rect.Bottom - $rect.Top)"
  }
  "rect" {
    $w = Get-WindowInfo
    Write-Output "pid=$($w.Proc.Id) rect=$($w.Left),$($w.Top),$($w.Left + $w.Width),$($w.Top + $w.Height) size=$($w.Width)x$($w.Height)"
  }
  "shot" {
    if ($Rest.Count -lt 1) { throw "usage: shot <out.png>" }
    $out = $Rest[0]
    $w = Get-WindowInfo
    $dir = Split-Path -Parent $out
    if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    Focus-Window $w.Handle
    Start-Sleep -Milliseconds 300
    for ($i = 0; $i -lt 3 -and [ProbeWinApi]::GetForegroundWindow() -ne $w.Handle; $i++) {
      Focus-Window $w.Handle
      Start-Sleep -Milliseconds 200
    }
    if ([ProbeWinApi]::GetForegroundWindow() -ne $w.Handle) { throw "game window is not foreground; capture aborted" }
    $bmp = New-Object System.Drawing.Bitmap $w.Width, $w.Height
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($w.Left, $w.Top, 0, 0, (New-Object System.Drawing.Size $w.Width, $w.Height))
    $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    Write-Output "saved $out ($($w.Width)x$($w.Height))"
  }
  "click" {
    if ($Rest.Count -lt 2) { throw "usage: click <x> <y> [count]" }
    $x = [int]$Rest[0]; $y = [int]$Rest[1]
    $count = if ($Rest.Count -ge 3) { [int]$Rest[2] } else { 1 }
    $w = Get-WindowInfo
    Focus-Window $w.Handle
    Start-Sleep -Milliseconds 120
    [ProbeWinApi]::SetCursorPos($w.Left + $x - 4, $w.Top + $y - 2) | Out-Null
    Start-Sleep -Milliseconds 50
    [ProbeWinApi]::SetCursorPos($w.Left + $x, $w.Top + $y) | Out-Null
    Start-Sleep -Milliseconds 120
    for ($i = 0; $i -lt $count; $i++) {
      [ProbeWinApi]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
      Start-Sleep -Milliseconds 50
      [ProbeWinApi]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
      Start-Sleep -Milliseconds 140
    }
    Write-Output "clicked $x,$y"
  }
  "move" {
    if ($Rest.Count -lt 2) { throw "usage: move <x> <y>" }
    $x = [int]$Rest[0]; $y = [int]$Rest[1]
    $w = Get-WindowInfo
    Focus-Window $w.Handle
    Start-Sleep -Milliseconds 100
    [ProbeWinApi]::SetCursorPos($w.Left + $x - 4, $w.Top + $y - 2) | Out-Null
    Start-Sleep -Milliseconds 50
    [ProbeWinApi]::SetCursorPos($w.Left + $x, $w.Top + $y) | Out-Null
    Start-Sleep -Milliseconds 180
    Write-Output "moved $x,$y"
  }
  "wheel" {
    if ($Rest.Count -lt 3) { throw "usage: wheel <x> <y> <up|down> [count]" }
    $x = [int]$Rest[0]; $y = [int]$Rest[1]
    $dir = ([string]$Rest[2]).ToLowerInvariant()
    $count = if ($Rest.Count -ge 4) { [int]$Rest[3] } else { 1 }
    $w = Get-WindowInfo
    Focus-Window $w.Handle
    Start-Sleep -Milliseconds 100
    [ProbeWinApi]::SetCursorPos($w.Left + $x, $w.Top + $y) | Out-Null
    Start-Sleep -Milliseconds 120
    $delta = if ($dir -eq "up") { 120 } else { -120 }
    for ($i = 0; $i -lt $count; $i++) {
      [ProbeWinApi]::mouse_event(0x0800, 0, 0, [uint32]$delta, [UIntPtr]::Zero)
      Start-Sleep -Milliseconds 70
    }
    Write-Output "wheel $dir x$count at $x,$y"
  }
  "key" {
    if ($Rest.Count -lt 1) { throw "usage: key <SendKeys>" }
    Add-Type -AssemblyName System.Windows.Forms
    $w = Get-WindowInfo
    Focus-Window $w.Handle
    Start-Sleep -Milliseconds 200
    [System.Windows.Forms.SendKeys]::SendWait([string]$Rest[0])
    Write-Output "sent key $($Rest[0])"
  }
  "stop" {
    $state = Read-State
    if ($null -eq $state -or -not $state.pid) { Write-Output "no probe game recorded"; break }
    $pidValue = [int]$state.pid
    Stop-Process -Id $pidValue -Force -ErrorAction SilentlyContinue
    Remove-Item -Force -ErrorAction SilentlyContinue $statePath
    Write-Output "stopped pid=$pidValue"
  }
  default { Show-Usage; throw "unknown command: $Action" }
}
