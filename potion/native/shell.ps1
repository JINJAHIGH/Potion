# Windows標準のWindows PowerShellと.NET Frameworkで動作する。実行ポリシーは変更しない。
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.Encoding]::UTF8
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
try {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    Add-Type -TypeDefinition ([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'PotionShell.cs'))) -ReferencedAssemblies System.Windows.Forms,System.Drawing,System.Core
    [PotionShell]::Resident([IO.File]::ReadAllBytes((Join-Path $PSScriptRoot '../web/favicon.ico')), [IO.File]::ReadAllBytes((Join-Path $PSScriptRoot '../web/potion.png')), $env:POTION_SHOW_EVENT, ($env:POTION_ANIMATION -eq '1'))
} catch { [Console]::Error.WriteLine('notification helper failed'); exit 1 }
