@echo off
setlocal
pushd "%~dp0"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -File "%~dp0scripts\build.ps1" -Mode Release %*
set "RESULT=%errorlevel%"
popd
pause
exit /b %RESULT%