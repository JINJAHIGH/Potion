@echo off
pushd "%~dp0.."
python -m potion.release preview
if errorlevel 1 goto end
call build\Potion_PREVIEW.cmd
:end
popd