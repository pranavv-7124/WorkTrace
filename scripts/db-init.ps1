# WorkTrace - create the local PostgreSQL cluster, roles and databases (one-time).
# Generates random passwords and stores them ONLY in E:\Project\WorkTrace\.env (git-ignored).
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "dev-env.ps1")
$root = $env:WT_ROOT

if (Test-Path (Join-Path $env:PGDATA "PG_VERSION")) {
  Write-Host "Database cluster already exists at $env:PGDATA - nothing to do." -ForegroundColor Yellow
  exit 0
}
$envFile = Join-Path $root ".env"
if (Test-Path $envFile) { throw ".env already exists. Not overwriting it. Move it aside first if you want fresh passwords." }

$chars = [char[]]'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'
function New-Secret([int]$n) {
  $b = New-Object byte[] $n
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  -join ($b | ForEach-Object { $chars[$_ % $chars.Length] })
}
$superPw = New-Secret 24; $appPw = New-Secret 24; $aiPw = New-Secret 24; $jwt = New-Secret 64

New-Item -ItemType Directory -Force -Path (Join-Path $root "logs"), (Split-Path $env:PGDATA) | Out-Null
$pwFile = Join-Path $root ".tools\_initdb_pw.txt"
Set-Content -Path $pwFile -Value $superPw -NoNewline -Encoding Ascii
try {
  Write-Host "Creating database cluster..."
  & initdb.exe -D $env:PGDATA -U postgres --pwfile=$pwFile -E UTF8 --locale=C --auth=scram-sha-256
  if ($LASTEXITCODE -ne 0) { throw "initdb failed" }
} finally { Remove-Item $pwFile -ErrorAction SilentlyContinue }

# Use 5432 unless another PostgreSQL (or anything else) already listens there; then the next free port.
function Test-PortFree([int]$p) {
  $l = $null
  try { $l = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $p); $l.Start(); return $true } catch { return $false } finally { if ($l) { $l.Stop() } }
}
$port = 5432
while (-not (Test-PortFree $port) -and $port -lt 5450) { $port++ }
if ($port -ne 5432) { Write-Host "Port 5432 is in use (another PostgreSQL?). WorkTrace's database will use port $port." -ForegroundColor Yellow }
$env:PGPORT = "$port"
Add-Content -Path (Join-Path $env:PGDATA "postgresql.conf") -Value "`nlisten_addresses = 'localhost'`nport = $port`n"

# Started through Start-Process so the server doesn't inherit this window's output pipe
# (otherwise PowerShell waits for it to exit when the output is redirected, e.g. to a log).
$pg = Start-Process -FilePath (Get-Command pg_ctl.exe).Source -ArgumentList @("-D", "`"$env:PGDATA`"", "-l", "`"$(Join-Path $root 'logs\postgres.log')`"", "-w", "start") -NoNewWindow -PassThru
$null = $pg.Handle; $pg.WaitForExit()   # waits for pg_ctl only (Start-Process -Wait would also wait for the server)
if ($pg.ExitCode -ne 0) { throw "PostgreSQL failed to start; see logs\postgres.log" }

$env:PGPASSWORD = $superPw
$sql = @"
CREATE ROLE worktrace_app LOGIN PASSWORD '$appPw';
CREATE ROLE worktrace_ai  LOGIN PASSWORD '$aiPw';
CREATE DATABASE worktrace      OWNER worktrace_app ENCODING 'UTF8';
CREATE DATABASE worktrace_test OWNER worktrace_app ENCODING 'UTF8';
"@
$sql | & psql.exe -U postgres -d postgres -v ON_ERROR_STOP=1
if ($LASTEXITCODE -ne 0) { throw "Role/database creation failed" }
Remove-Item Env:PGPASSWORD

# Write .env from the template with generated secrets
$content = Get-Content (Join-Path $root ".env.example")
$content = $content -replace '^DB_PASSWORD=.*', "DB_PASSWORD=$appPw" `
                    -replace '^AI_DB_PASSWORD=.*', "AI_DB_PASSWORD=$aiPw" `
                    -replace '^JWT_SECRET=.*', "JWT_SECRET=$jwt" `
                    -replace '^DB_PORT=.*', "DB_PORT=$port"
$content += "", "# Local PostgreSQL superuser (admin tasks only, never used by the app)", "POSTGRES_SUPERUSER_PASSWORD=$superPw"
Set-Content -Path $envFile -Value $content -Encoding Ascii

Write-Host ""
Write-Host "Done: databases 'worktrace' and 'worktrace_test' created; passwords saved in .env" -ForegroundColor Green
Write-Host "PostgreSQL is running. Stop it with: .\scripts\db.ps1 stop"
