@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-dsh-ui-beautify.ps1" %*
pause
