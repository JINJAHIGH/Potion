@echo off
setlocal
pushd "%~dp0"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -File "%~dp0scripts\build.ps1" -Mode Development %*
set "RESULT=%errorlevel%"
popd
pause
exit /b %RESULT%