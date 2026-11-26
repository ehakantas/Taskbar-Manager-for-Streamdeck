# Builds the Windows window helper with NativeAOT and copies it into the plugin bundle.
# Requires the .NET 8 SDK and the "Desktop development with C++" workload (for the native linker).
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$project = Join-Path $root "native/windows/TaskviewHelper/TaskviewHelper.csproj"
$output = Join-Path $root "com.taskviewmanager.plugin.sdPlugin/native/windows"

dotnet publish $project -c Release -r win-x64 -o $output
if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed" }

# Keep only the executable in the bundle.
Get-ChildItem $output -Exclude "TaskviewHelper.exe" | Remove-Item -Recurse -Force
Write-Host "Helper built: $output\TaskviewHelper.exe"
