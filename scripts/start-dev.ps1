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

$envLine = ". '$root\scripts\dev-env.ps1';"
Start-Process powershell -ArgumentList "-NoExit", "-Command", "`$host.UI.RawUI.WindowTitle='WorkTrace API'; $envLine Set-Location '$root\backend'; npm run start:dev"
Start-Process powershell -ArgumentList "-NoExit", "-Command", "`$host.UI.RawUI.WindowTitle='WorkTrace AI service'; $envLine Set-Location '$root\ai-service'; .\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000"
Start-Process powershell -ArgumentList "-NoExit", "-Command", "`$host.UI.RawUI.WindowTitle='WorkTrace web'; $envLine Set-Location '$root\frontend'; npm run dev"

Write-Host "Starting. In about 15 seconds, open http://localhost:5173" -ForegroundColor Green
Start-Sleep -Seconds 12
Start-Process "http://localhost:5173"
