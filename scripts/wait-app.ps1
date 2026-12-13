# Compose waits for liveness. Check each instance independently before returning control.
param([Parameter(Mandatory)][string]$Project, [switch]$Pair)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$until = [DateTimeOffset]::UtcNow.AddMinutes(3)
$apps = if ($Pair) { 'app-a', 'app-b' } else { 'app-a' }
foreach ($app in $apps) {
    foreach ($group in 'startup','readiness') {
        do {
            try {
                $url = "http://127.0.0.1:8080/actuator/health/$group"
                $response = docker exec "$Project-$app-1" wget -qO- -T 3 $url 2>$null | ConvertFrom-Json
                if ($response.status -eq 'UP') { break }
            } catch [System.Management.Automation.NativeCommandExitException] {
                # Application is still starting.
            }
            if ([DateTimeOffset]::UtcNow -ge $until) { throw "$app $group unavailable" }
            Start-Sleep -Seconds 2
        } while ($true)
        Write-Host "$app $group UP"
    }
}
