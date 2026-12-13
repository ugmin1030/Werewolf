# PowerShell 7. No OS root certificates or firewall rules are changed.
[CmdletBinding()]
param(
    [ValidatePattern('^werewolf(-[a-z0-9]+)?$')][string]$Project = 'werewolf',
    [switch]$DbOnly, [switch]$Monitor,
    [switch]$Pair, [switch]$SkipBuild, [switch]$Detached,
    [ValidateRange(1024,65535)][int]$Port = 8443
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$dir = node scripts/runtime.mjs $Project
$null = New-Item -Path $dir -ItemType Directory -Force
if (!$IsWindows) { chmod 700 -- $dir }
$envPath = Join-Path $dir 'runtime.env'
$legacy = Join-Path $root ".local/$Project/runtime.env"
if (!(Test-Path -LiteralPath $envPath) -and (Test-Path -LiteralPath $legacy)) {
    # Copy once. The user retains the original and decides when to retire it.
    [IO.File]::Copy($legacy, $envPath, $false)
    Write-Warning 'Copied legacy runtime.env. Secure the original after verifying the database.'
}
if (!(Test-Path -LiteralPath $envPath)) {
    $volume = docker volume ls --format '{{.Name}}' --filter "name=^${Project}_data$"
    if ($volume) { throw 'Existing data volume. Restore the matching runtime.env before startup.' }
    $values = foreach ($key in 'DB_PASSWORD','APP_PASSWORD','MIGRATION_PASSWORD') {
        $bytes = [byte[]]::new(32)
        [Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
        "$key=$([Convert]::ToHexString($bytes))"
    }
    $stream = [IO.File]::Open($envPath, 'CreateNew', 'Write', 'None')
    try {
        $stream.Write([Text.Encoding]::UTF8.GetBytes(($values -join "`n") + "`n"))
    } finally { $stream.Dispose() }
}
if (!$IsWindows) { chmod 600 -- $envPath }
if ($DbOnly) {
    docker compose -p $Project --env-file $envPath up -d --wait db
    return
}
if (!$SkipBuild) {
    if ($IsWindows -and (Test-Path "$HOME/.jdks/ms-21.0.10/bin/java.exe")) {
        $env:JAVA_HOME = "$HOME/.jdks/ms-21.0.10"
        $env:Path = "$env:JAVA_HOME/bin;$env:Path"
    }
    Push-Location frontend
    try {
        npm ci --no-audit --no-fund
        npm run build
    } finally { Pop-Location }
    $build = Join-Path ([IO.Path]::GetTempPath()) "werewolf-local-build-$Project"
    Push-Location backend
    try {
        $wrapper = if ($IsWindows) {'.\gradlew.bat'} else {'./gradlew'}
        & $wrapper "-PwerewolfBuildDir=$build" "-PfrontendDist=$root/frontend/dist" '-Pkotlin.compiler.execution.strategy=in-process' --max-workers=2 --no-daemon bootJar
    } finally { Pop-Location }
    $jar = @(Get-ChildItem -Path "$build/libs/*.jar" | Where-Object { $_.Name -notlike '*-plain.jar' })
    if ($jar.Count -ne 1) { throw "Expected one executable JAR" }
    & "$PSScriptRoot/check-artifacts.ps1" -Jar $jar[0].FullName
    $null = New-Item -Path '.local' -ItemType Directory -Force
    Copy-Item -LiteralPath $jar[0].FullName -Destination '.local/app.jar'
}
if (!(Test-Path '.local/app.jar')) { throw "Build first" }
$flags = @('compose','-p',$Project,'--env-file',$envPath)
$env:UPSTREAMS = 'app-a:8080'
if ($Pair) {
    $flags += @('--profile','pair')
    $env:UPSTREAMS = 'app-a:8080 app-b:8080'
}
if ($Monitor) {
    $flags += @('--profile','monitor')
    $env:MONITOR_TARGETS = if ($Pair) {'pair'} else {'single'}
}
docker @flags config --quiet
docker @flags build app-a
docker @flags up -d --no-build --wait --wait-timeout 240
& "$PSScriptRoot/wait-app.ps1" -Project $Project -Pair:$Pair
docker cp "${Project}-gateway-1:/data/caddy/pki/authorities/local/root.crt" "$dir/root.crt"
if ($Detached) {
    Write-Host "node scripts/loopback.mjs $Project $Port"
} else {
    node scripts/loopback.mjs $Project $Port
}
