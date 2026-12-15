@echo off
chcp 65001 >nul
rem Kassapro: ustanovka na noutbuk kassy (Windows 10/11). Zapuskat odin raz.
cd /d "%~dp0\.."
echo === Ustanovka Kassapro ===
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js ne nayden. Probuem ustanovit cherez winget...
  winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
  echo.
  echo Esli ustanovka ne udalas - skachayte Node.js 22 LTS s https://nodejs.org i zapustite install.bat snova.
  echo Posle ustanovki Node.js ZAKROYTE eto okno i zapustite install.bat eshyo raz.
  pause
  exit /b 1
)
for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set NODEMAJOR=%%v
if %NODEMAJOR% LSS 22 (
  echo Nuzhen Node.js 22 ili novee. Seychas: & node -v
  echo Skachayte s https://nodejs.org
  pause
  exit /b 1
)
call npm ci --omit=dev || call npm install --omit=dev
if errorlevel 1 ( echo Oshibka ustanovki paketov & pause & exit /b 1 )
if not exist data mkdir data

rem Avtozapusk pri vklyuchenii noutbuka
powershell -NoProfile -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup')+'\Kassapro.lnk');$s.TargetPath='%~dp0start.bat';$s.WorkingDirectory='%~dp0..';$s.WindowStyle=7;$s.Save()"
rem Yarlyk na rabochem stole
powershell -NoProfile -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Desktop')+'\Kassapro.lnk');$s.TargetPath='%~dp0start.bat';$s.WorkingDirectory='%~dp0..';$s.Save()"
rem Razreshit kuhne i drugim ustroystvam podklyuchatsya po seti (port 3000)
netsh advfirewall firewall show rule name="Kassapro" >nul 2>nul || netsh advfirewall firewall add rule name="Kassapro" dir=in action=allow protocol=TCP localport=3000 >nul 2>nul

echo.
echo Gotovo. Kassapro budet zapuskatsya avtomaticheski pri vklyuchenii kompyutera.
echo Seychas zapuskaem...
start "" "%~dp0start.bat"
