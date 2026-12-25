# WorkTrace - start everything for development.
# Starts PostgreSQL if needed, then opens one window each for the API, the AI service and the web app.
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-dev.ps1
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "dev-env.ps1")
$root = $env:WT_ROOT
if (-not (Test-Path (Join-Path $root ".env"))) { throw "No .env yet. Run Setup.cmd first." }
if (-not (Test-Path (Join-Path $root "backend\node_modules"))) { throw "Packages aren't installed. Run Setup.cmd first." }

& pg_ctl.exe -D $env:PGDATA status | Out-Null
if ($LASTEXITCODE -ne 0) { & (Join-Path $PSScriptRoot "db.ps1") start }

# Ports: if another program already uses one of WorkTrace's ports, move WorkTrace to a free one and
# save it in .env (the API, AI service and web app all read it). If it's WorkTrace itself, don't start it twice.
$envFile = Join-Path $root ".env"
function Get-EnvPort($key, $default) {
  $m = Select-String -Path $envFile -Pattern "^$key=(\d+)" | Select-Object -First 1
  if ($m) { [int]$m.Matches[0].Groups[1].Value } else { $default }
}
function Set-EnvValue($key, $value) {
  $lines = @(Get-Content $envFile)
  if ($lines -match "^$key=") { $lines = $lines -replace "^$key=.*", "$key=$value" } else { $lines += "$key=$value" }
  Set-Content -Path $envFile -Value $lines -Encoding Ascii
}
function Test-PortFree([int]$p) {
  $addrs = @([Net.IPAddress]::Loopback); if ([Net.Sockets.Socket]::OSSupportsIPv6) { $addrs += [Net.IPAddress]::IPv6Loopback }
  foreach ($addr in $addrs) {
    $l = $null
    try { $l = [Net.Sockets.TcpListener]::new($addr, $p); $l.Start() } catch { return $false } finally { if ($l) { $l.Stop() } }
  }
  return $true
}
# Asks the exact address the web app's proxy uses (127.0.0.1), so a different program there is never mistaken for WorkTrace.
function Test-Ours($url, $marker) {
  try { return (Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 $url).Content -match $marker } catch { return $false }
}
$services = @(
  @{ Name = "API"; Key = "SERVER_PORT"; Default = 8080; Health = "/api/v1/health"; Marker = "worktrace-api" },
  @{ Name = "AI service"; Key = "AI_SERVICE_PORT"; Default = 8000; Health = "/health"; Marker = "worktrace-ai" },
  @{ Name = "web app"; Key = "WEB_PORT"; Default = 5173; Health = "/"; Marker = "WorkTrace" }
)
$running = @{}
foreach ($svc in $services) {
  $port = Get-EnvPort $svc.Key $svc.Default
  if (Test-PortFree $port) { continue }
  $hostName = if ($svc.Key -eq "WEB_PORT") { "localhost" } else { "127.0.0.1" }
  if (Test-Ours "http://${hostName}:$port$($svc.Health)" $svc.Marker) {
    Write-Host "The WorkTrace $($svc.Name) is already running on port $port." -ForegroundColor Yellow
    $running[$svc.Key] = $true; continue
  }
  $new = $port + 1
  while (-not (Test-PortFree $new) -and $new -lt $port + 50) { $new++ }
  Write-Host "Port $port is used by another program. The WorkTrace $($svc.Name) will use port $new (saved in .env)." -ForegroundColor Yellow
  Set-EnvValue $svc.Key $new
  if ($svc.Key -eq "WEB_PORT") {
    Set-EnvValue "APP_BASE_URL" "http://localhost:$new"
    Set-EnvValue "CORS_ALLOWED_ORIGINS" "http://localhost:$new"
  }
}
$webPort = Get-EnvPort "WEB_PORT" 5173
$aiPort = Get-EnvPort "AI_SERVICE_PORT" 8000

$envLine = ". '$root\scripts\dev-env.ps1';"
if (-not $running["SERVER_PORT"]) { Start-Process powershell -ArgumentList "-NoExit", "-Command", "`$host.UI.RawUI.WindowTitle='WorkTrace API'; $envLine Set-Location '$root\backend'; npm run start:dev" }
if (-not $running["AI_SERVICE_PORT"]) { Start-Process powershell -ArgumentList "-NoExit", "-Command", "`$host.UI.RawUI.WindowTitle='WorkTrace AI service'; $envLine Set-Location '$root\ai-service'; .\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port $aiPort" }
if (-not $running["WEB_PORT"]) { Start-Process powershell -ArgumentList "-NoExit", "-Command", "`$host.UI.RawUI.WindowTitle='WorkTrace web'; $envLine Set-Location '$root\frontend'; npm run dev" }

Write-Host "Starting. In about 15 seconds, open http://localhost:$webPort" -ForegroundColor Green
Start-Sleep -Seconds 12
Start-Process "http://localhost:$webPort"
