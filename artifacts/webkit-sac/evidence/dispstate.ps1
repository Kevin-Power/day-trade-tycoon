$src = Get-Content -Raw (Join-Path $PSScriptRoot 'DispState.cs')
Add-Type -TypeDefinition $src -ReferencedAssemblies System.Windows.Forms, System.Drawing
[DispState]::Run()
