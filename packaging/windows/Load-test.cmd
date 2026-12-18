@echo off
setlocal
"%~dp0shop-demo.exe" --days 1000
set "result=%ERRORLEVEL%"
pause
exit /b %result%
