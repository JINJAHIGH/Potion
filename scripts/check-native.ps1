$ErrorActionPreference='Stop'
$PSVersionTable.PSVersion.ToString()
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type -TypeDefinition ([IO.File]::ReadAllText((Join-Path $PSScriptRoot '../potion/native/PotionShell.cs'))) -ReferencedAssemblies System.Windows.Forms,System.Drawing,System.Core
Add-Type -TypeDefinition ([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'PotionLauncher.cs'))) -ReferencedAssemblies System.Windows.Forms,System.Drawing,System.Core
'helper compile OK'
