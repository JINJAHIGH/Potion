@echo off
setlocal EnableExtensions
pushd "%~dp0"
if errorlevel 1 exit /b 1
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -File ".\scripts\build.ps1" -Mode Release %*
set "RESULT=%errorlevel%"
popd
pause
exit /b %RESULT%
