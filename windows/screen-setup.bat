@echo off
rem Kassapro: nastroyka OTDELNOGO kompyutera (kuhnya, mini-PC u TV): ekran otkryvaetsya sam pri vklyuchenii.
rem Zapustit odin raz na tom kompyutere (papku windows mozhno prinesti na fleshke).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0screen-setup.ps1"
pause
