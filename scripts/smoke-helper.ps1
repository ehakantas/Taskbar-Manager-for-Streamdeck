# Starts the built helper, checks that it answers the protocol, and stops it.
# Used in CI on a clean Windows runner.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root "com.taskviewmanager.plugin.sdPlugin/native/windows/TaskviewHelper.exe"

$info = New-Object System.Diagnostics.ProcessStartInfo
$info.FileName = $exe
$info.UseShellExecute = $false
$info.RedirectStandardInput = $true
$info.RedirectStandardOutput = $true
$info.RedirectStandardError = $true
$info.CreateNoWindow = $true
$process = [System.Diagnostics.Process]::Start($info)

function Read-Event([int]$timeoutMs) {
	$task = $process.StandardOutput.ReadLineAsync()
	if (-not $task.Wait($timeoutMs)) { throw "Helper did not answer within $timeoutMs ms" }
	if ($null -eq $task.Result) { throw "Helper closed its output. stderr: $($process.StandardError.ReadToEnd())" }
	return $task.Result | ConvertFrom-Json
}

try {
	$hello = Read-Event 10000
	if ($hello.type -ne "hello") { throw "Expected hello, got $($hello.type)" }
	Write-Host "hello: version $($hello.version) on $($hello.platform)"

	$process.StandardInput.WriteLine('{"cmd":"icon","path":"C:\\Windows\\explorer.exe","requestId":1}')
	$process.StandardInput.Flush()
	$sawIcon = $false
	$sawResult = $false
	for ($i = 0; $i -lt 20 -and -not $sawResult; $i++) {
		$evt = Read-Event 10000
		if ($evt.type -eq "icon" -and $evt.png.Length -gt 100) { $sawIcon = $true }
		if ($evt.type -eq "result" -and $evt.requestId -eq 1) {
			$sawResult = $true
			if (-not $evt.ok) { throw "icon command failed: $($evt.message)" }
		}
	}
	if (-not $sawIcon) { throw "No icon was returned for explorer.exe" }
	Write-Host "icon: ok"

	# Store apps: a pin that still points at an older, removed version must find the installed
	# package, both for its icon and for launching.
	$family = $null
	foreach ($package in Get-AppxPackage) {
		if ($package.IsFramework -or $package.InstallLocation -notlike "*\WindowsApps\*") { continue }
		$app = @((Get-AppxPackageManifest $package).Package.Applications.Application) | Where-Object { $_.Executable } | Select-Object -First 1
		if ($app) { $family = $package.PackageFamilyName; break }
	}
	if (-not $family) {
		Write-Host "store app: SKIPPED (no packaged app on this machine)"
	}
	else {
		$name, $publisher = $family -split "_"
		$stale = "C:\Program Files\WindowsApps\${name}_0.0.0.1_x64__$publisher\$($app.Executable)"
		Write-Host "store app: $family!$($app.Id), pinned as $stale"
		$id = 2
		foreach ($cmd in "icon", "launch") {
			$process.StandardInput.WriteLine((@{ cmd = $cmd; path = $stale; requestId = $id } | ConvertTo-Json -Compress))
			$process.StandardInput.Flush()
			do { $evt = Read-Event 30000 } until ($evt.type -eq "result" -and $evt.requestId -eq $id)
			if (-not $evt.ok) { throw "store app $cmd failed: $($evt.message)" }
			Write-Host "store app ${cmd}: ok $($evt.message)"
			$id++
		}
	}

	$process.StandardInput.Close()
	if (-not $process.WaitForExit(5000)) { throw "Helper did not exit when its input closed" }
	Write-Host "exit: ok (code $($process.ExitCode))"
}
finally {
	if (-not $process.HasExited) { $process.Kill() }
}
