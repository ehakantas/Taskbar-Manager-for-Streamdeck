# Builds the Windows window helper with NativeAOT and copies it into the plugin bundle.
# Requires the .NET 8 SDK and the "Desktop development with C++" workload (for the native linker).
# The result is one self-contained TaskviewHelper.exe: users do not need .NET installed.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$project = Join-Path $root "native/windows/TaskviewHelper/TaskviewHelper.csproj"
$output = Join-Path $root "com.taskviewmanager.plugin.sdPlugin/native/windows"

if (Test-Path $output) { Remove-Item $output -Recurse -Force }
dotnet publish $project -c Release -r win-x64 -o $output
if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed" }

# Debug symbols are not shipped. Anything else would be a runtime dependency we must not drop silently.
Get-ChildItem $output -Filter *.pdb | Remove-Item -Force
$extra = Get-ChildItem $output | Where-Object { $_.Name -ne "TaskviewHelper.exe" }
if ($extra) { throw "Unexpected files next to the helper (it must be self-contained): $($extra.Name -join ', ')" }
Write-Host "Helper built: $output\TaskviewHelper.exe ($([math]::Round((Get-Item "$output\TaskviewHelper.exe").Length / 1MB, 2)) MB)"
