@echo off
chcp 65001 >nul
rem Kassapro: zapusk servera + otkrytie kassy v otdelnom okne. Esli server upal - perezapusk cherez 3 sek.
cd /d "%~dp0\.."
title Kassapro (ne zakryvat)
if "%PORT%"=="" set PORT=3000
start "" /min cmd /c "timeout /t 4 >nul & (start msedge --app=http://localhost:%PORT%/kassa --start-fullscreen || start http://localhost:%PORT%/kassa)"
rem Ekran gostya na vtorom monitore (esli on podklyuchen). Otklyuchit: set GUEST_SCREEN=0. Ekran zakazov vmesto nego: set GUEST_SCREEN=board
if "%GUEST_SCREEN%"=="" set GUEST_SCREEN=display
if not "%GUEST_SCREEN%"=="0" start "" /min powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0guest-screen.ps1" -Port %PORT% -Page %GUEST_SCREEN%
:loop
node --no-warnings=ExperimentalWarning src\server.js >> data\server.log 2>&1
echo [%date% %time%] Server ostanovilsya, perezapusk... >> data\server.log
timeout /t 3 >nul
goto loop
