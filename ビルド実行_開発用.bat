@echo off
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0"
if errorlevel 1 exit /b 1
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -File ".\scripts\build.ps1" -Mode Development -PauseOnExit %*
set "RESULT=%errorlevel%"
popd
exit /b %RESULT%
