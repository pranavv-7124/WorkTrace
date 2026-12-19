# WorkTrace - download portable PostgreSQL 17 into .tools\ (no installer, no Windows service)
# Safe to re-run: anything already present is skipped.
# Writes only inside E:\Project\WorkTrace\.tools
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$root  = Split-Path $PSScriptRoot -Parent
$tools = Join-Path $root ".tools"
$dl    = Join-Path $tools "downloads"
New-Item -ItemType Directory -Force -Path $tools, $dl | Out-Null

function Extract-Zip($zip, $dest, [string[]]$exclude) {
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  $tarArgs = @("-xf", $zip, "-C", $dest)
  foreach ($e in $exclude) { $tarArgs += @("--exclude", $e) }
  & tar.exe @tarArgs
  if ($LASTEXITCODE -ne 0) { throw "Extraction failed for $zip" }
}

# ---------- PostgreSQL 17.12 binaries (EDB, linked from postgresql.org) ----------
$pgDir = Join-Path $tools "pgsql"
if (Test-Path (Join-Path $pgDir "bin\postgres.exe")) {
  Write-Host "[PostgreSQL] Already present - skipping." -ForegroundColor Yellow
} else {
  $pgZip = Join-Path $dl "postgresql-17.12-windows-x64-binaries.zip"
  if (-not (Test-Path $pgZip)) {
    Write-Host "[PostgreSQL] Downloading 17.12 binaries from EDB (~300 MB, may take a few minutes)..."
    Invoke-WebRequest -UseBasicParsing -Uri "https://sbp.enterprisedb.com/getfile.jsp?fileid=1260827" -OutFile $pgZip
  }
  if ((Get-Item $pgZip).Length -lt 50MB) { throw "[PostgreSQL] Download looks incomplete. Delete $pgZip and re-run." }
  Write-Host "[PostgreSQL] Extracting (skipping pgAdmin and StackBuilder)..."
  Extract-Zip $pgZip $tools @("pgsql/pgAdmin 4", "pgsql/StackBuilder", "pgsql/symbols")
}

# ---------- Verify ----------
$ErrorActionPreference = "Continue"
Write-Host ""
Write-Host "=== Verification ===" -ForegroundColor Cyan
& (Join-Path $pgDir "bin\postgres.exe") --version
& (Join-Path $pgDir "bin\psql.exe") --version
Write-Host ""
Write-Host "Setup complete. Next: run scripts\db-init.ps1" -ForegroundColor Green
