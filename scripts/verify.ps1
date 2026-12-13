# Run in PowerShell 7 with JDK 21, Node 24 and a local Linux Docker engine.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$root = Split-Path -Parent $PSScriptRoot
$build = Join-Path ([IO.Path]::GetTempPath()) ("werewolf-build-" + [guid]::NewGuid().ToString('N'))
docker version --format '{{.Server.Version}}'
Push-Location (Join-Path $root 'frontend')
try {
    npm ci --no-audit --no-fund
    npm test
    npm run build
} finally {
    Pop-Location
}
Push-Location (Join-Path $root 'backend')
try {
    $wrapper = if ($IsWindows) { '.\gradlew.bat' } else { './gradlew' }
    & $wrapper "-PwerewolfBuildDir=$build" "-PfrontendDist=$root/frontend/dist" '-Pkotlin.compiler.execution.strategy=in-process' --no-daemon --no-build-cache --max-workers=2 build --rerun-tasks
    $jar = @(Get-ChildItem -Path "$build/libs/*.jar" | Where-Object { $_.Name -notlike '*-plain.jar' })
    if ($jar.Count -ne 1) { throw 'Expected one executable JAR' }
    & "$PSScriptRoot/check-artifacts.ps1" -Jar $jar[0].FullName
} finally {
    Pop-Location
    Write-Host "Test results in $build/test-results/test"
}
