$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$env:DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false'
dotnet restore --locked-mode
if ($LASTEXITCODE) { throw 'Restore failed' }
dotnet publish -c Release -r win-x86 --self-contained false -o publish --no-restore --disable-build-servers -warnaserror
if ($LASTEXITCODE) { throw 'Publish failed' }
Copy-Item README.md publish
Compress-Archive -Path publish\* -DestinationPath WebView2SsoTest-win-x86.zip -Force
