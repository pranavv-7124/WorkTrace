# WorkTrace - install all project dependencies (everything stays inside this folder).
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "dev-env.ps1")
$root = $env:WT_ROOT

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "Node.js 22 or newer is required (https://nodejs.org). Install it, open a new window and run this again." }
if (-not $env:WT_PYTHON) { throw "Python 3.11 or newer was not found. Install it, or set WT_PYTHON to python.exe's full path for this window, then run this again." }
$drive = (Get-Item $root).PSDrive
if ($drive.Free -and $drive.Free -lt 2GB) { Write-Host "Warning: less than 2 GB free on $($drive.Name):. Installing needs about 1.5 GB." -ForegroundColor Yellow }

Write-Host "`n[1/3] Web app packages..." -ForegroundColor Cyan
Push-Location (Join-Path $root "frontend"); npm ci; if ($LASTEXITCODE) { throw "npm ci failed in frontend" }; Pop-Location

Write-Host "`n[2/3] API packages..." -ForegroundColor Cyan
Push-Location (Join-Path $root "backend"); npm ci; if ($LASTEXITCODE) { throw "npm ci failed in backend" }
npm run build; if ($LASTEXITCODE) { throw "API build failed" }; Pop-Location

Write-Host "`n[3/3] AI service (Python $env:WT_PYTHON)..." -ForegroundColor Cyan
Push-Location (Join-Path $root "ai-service")
if (-not (Test-Path ".venv")) { & $env:WT_PYTHON -m venv .venv; if ($LASTEXITCODE) { throw "Could not create the Python virtual environment" } }
& .\.venv\Scripts\python.exe -m pip install --upgrade pip --quiet
& .\.venv\Scripts\python.exe -m pip install -r requirements.txt; if ($LASTEXITCODE) { throw "pip install failed" }
Pop-Location

Write-Host "`nAll dependencies installed." -ForegroundColor Green
