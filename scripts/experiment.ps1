# Disposable synthetic projects only. Start the pair and loopback listener before running.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidatePattern('^werewolf-test[a-z0-9]+$')][string]$Project,
    [Parameter(Mandatory)][ValidateSet('pair','single','db','normal','cleanup','load','fault','monitor')][string]$Mode
)
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
Set-Location (Split-Path -Parent $PSScriptRoot)
$env:WOLF_TEST_PROJECT=$Project
$env:WOLF_TEST_PORT='8443'
$env:UPSTREAMS='app-a:8080 app-b:8080'
$env:READINESS_GROUP='readinessState'
$env:WOLF_CLEANUP_CRON='0 0 * * * *'
$dir=node scripts/runtime.mjs $Project
$flags=@('compose','-p',$Project,'--env-file',"$dir/runtime.env",'--profile','pair')
$ca="$dir/root.crt"
if (!(Test-Path -LiteralPath $ca)) { throw 'Start your disposable test pair first.' }
$label=docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}' "$Project-db-1"
if ($label -ne $Project) { throw 'Unexpected target' }
function Start-WerewolfPair {
    docker @flags up -d --no-build --wait --wait-timeout 240 app-a app-b gateway
    & "$PSScriptRoot/wait-app.ps1" -Project $Project -Pair
    Start-Sleep -Seconds 6
}
switch ($Mode) {
    'single' {
        $env:UPSTREAMS='app-a:8080'
        docker @flags up -d --no-build --wait --wait-timeout 240 app-a gateway
        docker @flags stop app-b
        & "$PSScriptRoot/wait-app.ps1" -Project $Project
        Start-Sleep -Seconds 6
    }
    'pair' { Start-WerewolfPair }
    'normal' {
        Start-WerewolfPair
        node tests/local/faults.mjs normal
    }
    'db' {
        $env:READINESS_GROUP='readinessState,db'
        Start-WerewolfPair
        node tests/local/faults.mjs db
    }
    'cleanup' {
        $env:WOLF_CLEANUP_CRON='*/10 * * * * *'
        Start-WerewolfPair
        node tests/local/cleanup.mjs
    }
    'load' {
        node tests/load/run.mjs mix 1 10
        foreach ($round in 1,2) {
            Write-Host "Round $round"
            node tests/load/run.mjs mix 2 25
            node tests/load/run.mjs hot 2 20
        }
    }
    'fault' {
        Start-WerewolfPair
        node tests/load/run.mjs mix 2 100 fault
    }
    'monitor' {
        $env:MONITOR_TARGETS='pair'
        Start-WerewolfPair
        docker @flags --profile monitor up --no-build -d prometheus grafana
        # The Grafana API starts after migrations. Verify both scrapes through its data source.
        $deadline = [DateTimeOffset]::UtcNow.AddMinutes(3)
        $base = 'http://grafana:3000/api/datasources'
        do {
            Start-Sleep -Seconds 5
            try {
                $source = docker exec "$Project-gateway-1" wget -qO- -T 5 $base 2>$null | ConvertFrom-Json
                if ($source.type -ne 'prometheus') { continue }
                $url = "$base/proxy/uid/$($source.uid)/api/v1/query?query=up"
                $query = docker exec "$Project-gateway-1" wget -qO- -T 5 $url 2>$null | ConvertFrom-Json
                $up = @($query.data.result | Where-Object { $_.value[1] -eq '1' } | ForEach-Object { $_.metric.instance })
                if ($up -contains 'app-a:8080' -and $up -contains 'app-b:8080') {
                    Write-Host 'Verified both Prometheus targets via Grafana'
                    return
                }
            } catch [System.Management.Automation.NativeCommandExitException] {
                # A refused connection while the services are starting is expected.
            }
        } while ([DateTimeOffset]::UtcNow -lt $deadline)
        throw 'Monitoring stack did not report both applications within 180 seconds.'
    }
}
