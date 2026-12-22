@echo off
pushd "%~dp0.."
.venv\Scripts\python.exe -m potion.release preview
if errorlevel 1 goto end
call build\Potion_PREVIEW.cmd
:end
popd