# WorkTrace - start / stop / status of the portable PostgreSQL.
# Usage: .\scripts\db.ps1 start | stop | status
param([ValidateSet("start","stop","status")][string]$Action = "status")
. (Join-Path $PSScriptRoot "dev-env.ps1")
$log = Join-Path $env:WT_ROOT "logs\postgres.log"
switch ($Action) {
  # Start-Process: the server must not inherit this window's output pipe (see db-init.ps1).
  "start"  { $p = Start-Process -FilePath (Get-Command pg_ctl.exe).Source -ArgumentList @("-D", "`"$env:PGDATA`"", "-l", "`"$log`"", "-w", "start") -NoNewWindow -PassThru; $null = $p.Handle; $p.WaitForExit(); if ($p.ExitCode -ne 0) { Write-Host "PostgreSQL failed to start; see logs\postgres.log" -ForegroundColor Red; exit 1 } }
  "stop"   { & pg_ctl.exe -D $env:PGDATA -m fast -w stop }
  "status" { & pg_ctl.exe -D $env:PGDATA status }
}
