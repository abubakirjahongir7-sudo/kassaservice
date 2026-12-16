# Kassapro: open the guest screen full-screen on the second monitor.
# Started by start.bat. Does nothing if only one monitor is connected.
# Uses its own Edge profile, so logging out on the kassa does not log out the guest screen,
# and the cashier PIN entered here once is remembered.
param(
  [int]$Port = 3000,
  [string]$Page = 'display'
)

$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms

# Wait until the server answers (up to 60 seconds)
$url = "http://localhost:$Port/$Page"
for ($i = 0; $i -lt 60; $i++) {
  try {
    Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop "http://localhost:$Port/" | Out-Null
    break
  } catch { Start-Sleep -Seconds 1 }
}

# Monitors can be detected a bit late after boot: look for a second one for up to 20 seconds
$screen = $null
for ($i = 0; $i -lt 10 -and -not $screen; $i++) {
  $screen = [System.Windows.Forms.Screen]::AllScreens | Where-Object { -not $_.Primary } | Select-Object -First 1
  if (-not $screen) { Start-Sleep -Seconds 2 }
}
if (-not $screen) { exit 0 }

$b = $screen.Bounds
$x = $b.X + 40
$y = $b.Y + 40
$profileDir = Join-Path $env:LOCALAPPDATA 'Kassapro\guest-screen'
$edgeArgs = @(
  "--user-data-dir=`"$profileDir`"",
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-session-crashed-bubble',
  '--disable-features=Translate',
  "--window-position=$x,$y",
  '--window-size=800,600',
  '--start-fullscreen',
  "--app=$url"
)

try {
  Start-Process 'msedge' -ArgumentList $edgeArgs -ErrorAction Stop
} catch {
  Start-Process 'chrome' -ArgumentList $edgeArgs
}
