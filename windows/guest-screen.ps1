# Kassapro: open guest screens full-screen on the extra monitors / TVs connected to the kassa PC.
# Started by start.bat. Pages go to the extra screens in order, left to right:
#   2nd screen -> first page (display = guest screen), 3rd screen -> second page (board = order screen on TV).
# Pages without a free screen are skipped; with one monitor nothing opens.
# Each page uses its own Edge profile, so logging out on the kassa does not log it out,
# and the PIN entered there once is remembered.
param(
  [int]$Port = 3000,
  [string]$Pages = 'display,board'
)

$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms

$pageList = @($Pages.Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ -match '^[a-z]+$' })
if ($pageList.Count -eq 0) { exit 0 }

# Wait until the server answers (up to 60 seconds)
for ($i = 0; $i -lt 60; $i++) {
  try {
    Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop "http://localhost:$Port/" | Out-Null
    break
  } catch { Start-Sleep -Seconds 1 }
}

# Monitors can be detected a bit late after boot: wait up to 20 seconds for as many extra screens as pages
$screens = @()
for ($i = 0; $i -lt 10; $i++) {
  $screens = @([System.Windows.Forms.Screen]::AllScreens | Where-Object { -not $_.Primary } |
    Sort-Object { $_.Bounds.X }, { $_.Bounds.Y })
  if ($screens.Count -ge $pageList.Count) { break }
  Start-Sleep -Seconds 2
}

$n = [Math]::Min($screens.Count, $pageList.Count)
for ($k = 0; $k -lt $n; $k++) {
  $page = $pageList[$k]
  $b = $screens[$k].Bounds
  $x = $b.X + 40
  $y = $b.Y + 40
  $profileDir = Join-Path $env:LOCALAPPDATA "Kassapro\screen-$page"
  $edgeArgs = @(
    "--user-data-dir=`"$profileDir`"",
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-session-crashed-bubble',
    '--disable-features=Translate',
    "--window-position=$x,$y",
    '--window-size=800,600',
    '--start-fullscreen',
    "--app=http://localhost:$Port/$page"
  )
  try {
    Start-Process 'msedge' -ArgumentList $edgeArgs -ErrorAction Stop
  } catch {
    Start-Process 'chrome' -ArgumentList $edgeArgs
  }
  Start-Sleep -Seconds 2
}
