# WorkTrace - session-only development environment.
# Usage (from the project folder):   . .\scripts\dev-env.ps1
# Changes ONLY the current PowerShell window. No system or user settings are touched.

$WT_ROOT = Split-Path $PSScriptRoot -Parent
$env:WT_ROOT = $WT_ROOT
$tools = Join-Path $WT_ROOT ".tools"
$env:Path = "$(Join-Path $tools 'pgsql\bin');$env:Path"

# Everything the tools download or write goes inside the project folder, so nothing lands on C:.
$env:npm_config_cache = Join-Path $tools "npm-cache"
$env:PIP_CACHE_DIR    = Join-Path $tools "pip-cache"
$env:TEMP             = Join-Path $tools "tmp"
$env:TMP              = $env:TEMP
New-Item -ItemType Directory -Force -Path $env:TEMP | Out-Null

# Local PostgreSQL (portable, not a Windows service)
$env:PGDATA = Join-Path $WT_ROOT "data\postgres"
$env:PGHOST = "127.0.0.1"
# Port: DB_PORT from .env (setup picks a free one if 5432 is taken by another PostgreSQL), else 5432.
$env:PGPORT = "5432"
$envFile = Join-Path $WT_ROOT ".env"
if (Test-Path $envFile) {
  $portLine = Select-String -Path $envFile -Pattern '^DB_PORT=(\d+)' | Select-Object -First 1
  if ($portLine) { $env:PGPORT = $portLine.Matches[0].Groups[1].Value }
}

# Python 3.11+: WT_PYTHON if set, else the py launcher, else python on PATH, else E:\pythoncc.
if (-not $env:WT_PYTHON) {
  $candidates = @()
  if (Get-Command py -ErrorAction SilentlyContinue) { $candidates += , @("py", "-3") }
  if (Get-Command python -ErrorAction SilentlyContinue) { $candidates += , @("python") }
  if (Test-Path "E:\pythoncc\python.exe") { $candidates += , @("E:\pythoncc\python.exe") }
  foreach ($c in $candidates) {
    $exe = $c[0]; $pyArgs = @($c | Select-Object -Skip 1)
    $v = & $exe @pyArgs -c "import sys; print('%d.%d' % sys.version_info[:2]); print(sys.executable)" 2>$null
    if ($LASTEXITCODE -eq 0 -and $v) {
      $parts = $v[0].Split('.')
      if ([int]$parts[0] -eq 3 -and [int]$parts[1] -ge 11) { $env:WT_PYTHON = $v[1]; break }
    }
  }
}

$wtDrive = (Get-Item $WT_ROOT).PSDrive
if ($wtDrive.Free -and $wtDrive.Free -lt 5GB) {
  Write-Host ("Note: only {0:N1} GB free on {1}:. WorkTrace needs about 2 GB; another drive with more space is better." -f ($wtDrive.Free / 1GB), $wtDrive.Name) -ForegroundColor Yellow
}
Write-Host "WorkTrace dev environment active for this window ($WT_ROOT)." -ForegroundColor Green
