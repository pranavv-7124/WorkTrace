# WorkTrace - one-time setup after unzipping. Safe to run again: finished steps are skipped.
#   1. Portable PostgreSQL into .tools\   2. Database + .env with fresh passwords   3. npm and Python packages
$ErrorActionPreference = "Stop"
Write-Host "WorkTrace setup`n" -ForegroundColor Cyan
& (Join-Path $PSScriptRoot "setup-tools.ps1")
& (Join-Path $PSScriptRoot "db-init.ps1")
& (Join-Path $PSScriptRoot "install.ps1")
Write-Host "`nSetup complete. Start WorkTrace with Start.cmd (or scripts\start-dev.ps1)." -ForegroundColor Green
