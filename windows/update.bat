@echo off
chcp 65001 >nul
rem Kassapro: obnovlenie programmy. Dannye (papka data) ne trogayutsya, pered obnovleniem delaetsya kopiya bazy.
cd /d "%~dp0\.."
if exist data\kassa.db copy /y data\kassa.db "data\kassa-before-update-%date:~-4%%date:~3,2%%date:~0,2%.db" >nul
where git >nul 2>nul
if errorlevel 1 (
  echo Git ne ustanovlen. Skachayte novuyu versiyu arhivom i zamenite fayly, krome papki data.
  pause
  exit /b 1
)
git pull --ff-only || ( echo Ne udalos obnovit & pause & exit /b 1 )
call npm ci --omit=dev || call npm install --omit=dev
echo Obnovleno. Perezagruzite kompyuter ili zakroyte okno "Kassapro" i zapustite yarlyk snova.
pause
