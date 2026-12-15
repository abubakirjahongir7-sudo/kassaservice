@echo off
chcp 65001 >nul
rem Kassapro: zapusk servera + otkrytie kassy v otdelnom okne. Esli server upal - perezapusk cherez 3 sek.
cd /d "%~dp0\.."
title Kassapro (ne zakryvat)
if "%PORT%"=="" set PORT=3000
start "" /min cmd /c "timeout /t 4 >nul & (start msedge --app=http://localhost:%PORT%/kassa --start-fullscreen || start http://localhost:%PORT%/kassa)"
:loop
node --no-warnings=ExperimentalWarning src\server.js >> data\server.log 2>&1
echo [%date% %time%] Server ostanovilsya, perezapusk... >> data\server.log
timeout /t 3 >nul
goto loop
