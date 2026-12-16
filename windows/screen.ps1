# Kassapro: open one screen (kitchen, TV order board, guest screen) full-screen on THIS computer.
# Installed by screen-setup.bat into %LOCALAPPDATA%\Kassapro and started at Windows logon.
# Waits until the kassa answers (the kassa PC may be switched on later), then opens Edge.
param(
  [Parameter(Mandatory = $true)][string]$Url,
  [Parameter(Mandatory = $true)][string]$Name
)

$ErrorActionPreference = 'SilentlyContinue'

# Wait for the kassa up to 15 minutes
for ($i = 0; $i -lt 300; $i++) {
  try {
    Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop $Url | Out-Null
    break
  } catch { Start-Sleep -Seconds 3 }
}

$profileDir = Join-Path $env:LOCALAPPDATA "Kassapro\screen-$Name"
$edgeArgs = @(
  "--user-data-dir=`"$profileDir`"",
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-session-crashed-bubble',
  '--disable-features=Translate',
  '--start-fullscreen',
  "--app=$Url"
)
try {
  Start-Process 'msedge' -ArgumentList $edgeArgs -ErrorAction Stop
} catch {
  Start-Process 'chrome' -ArgumentList $edgeArgs
}
