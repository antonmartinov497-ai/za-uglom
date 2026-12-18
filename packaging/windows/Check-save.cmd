@echo off
setlocal
"%~dp0za-uglom.exe" --check
set "result=%ERRORLEVEL%"
pause
exit /b %result%
