# Kassapro: set up a SEPARATE computer (kitchen PC, mini-PC behind the TV) to open its screen
# automatically when it is switched on. Run once on that computer via screen-setup.bat.
# The project folder is not needed there afterwards: screen.ps1 is copied to %LOCALAPPDATA%\Kassapro.
$ErrorActionPreference = 'Stop'

Write-Host ''
Write-Host '=== Kassapro: ekran na etom kompyutere ==='
Write-Host ''
Write-Host 'Kakoy ekran otkryvat na etom kompyutere?'
Write-Host '  1 - Kuhnya (zakazy dlya povara)'
Write-Host '  2 - Ekran zakazov na TV (Gotovitsya / Gotovo)'
Write-Host '  3 - Ekran gostya'
$choice = Read-Host 'Vvedite 1, 2 ili 3'
$page = switch ($choice.Trim()) { '2' { 'board' } '3' { 'display' } default { 'kitchen' } }

$ip = ''
while ($ip -notmatch '^\d{1,3}(\.\d{1,3}){3}(:\d+)?$') {
  $ip = (Read-Host 'IP-adres kassy (on napisan na kassovom kompyutere, naprimer 192.168.1.10)').Trim()
}
if ($ip -notmatch ':\d+$') { $ip = "${ip}:3000" }
$url = "http://$ip/$page"

Write-Host ''
Write-Host "Proveryaem svyaz s kassoy: $url ..."
try {
  Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 $url | Out-Null
  Write-Host 'OK, kassa otvechaet.' -ForegroundColor Green
} catch {
  Write-Host 'Kassa ne otvechaet. Proverte: kassa vklyuchena, oba kompyutera v odnoy Wi-Fi, IP vernyy.' -ForegroundColor Yellow
  Write-Host 'Nastroyka vsyo ravno budet sohranena: ekran otkroetsya, kogda kassa zarabotaet.' -ForegroundColor Yellow
}

$dir = Join-Path $env:LOCALAPPDATA 'Kassapro'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$script = Join-Path $dir 'screen.ps1'
Copy-Item -Force (Join-Path $PSScriptRoot 'screen.ps1') $script

$titles = @{ kitchen = 'Kassapro - Kuhnya'; board = 'Kassapro - Ekran zakazov'; display = 'Kassapro - Ekran gostya' }
$psArgs = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`" -Url $url -Name $page"
$shell = New-Object -ComObject WScript.Shell
foreach ($folder in @([Environment]::GetFolderPath('Startup'), [Environment]::GetFolderPath('Desktop'))) {
  # Remove shortcuts for other screens made earlier on this computer
  Get-ChildItem -Path $folder -Filter 'Kassapro - *.lnk' -ErrorAction SilentlyContinue | Remove-Item -Force
  $lnk = $shell.CreateShortcut((Join-Path $folder ($titles[$page] + '.lnk')))
  $lnk.TargetPath = 'powershell.exe'
  $lnk.Arguments = $psArgs
  $lnk.WindowStyle = 7
  $lnk.Save()
}

Write-Host ''
Write-Host 'Gotovo. Ekran budet otkryvatsya sam pri vklyuchenii etogo kompyutera.' -ForegroundColor Green
Write-Host 'Pervyy raz vvedite PIN (povar ili kassir) - dalshe on zapomnitsya. Zakryt ekran: Alt + F4.'
Write-Host 'Seychas otkryvaem...'
Start-Process 'powershell.exe' -ArgumentList $psArgs -WindowStyle Hidden
