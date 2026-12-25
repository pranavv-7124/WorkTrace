# WorkTrace - stop everything Start.cmd started: the API, AI service and web windows, then the database.
# Only processes running from this project folder are stopped; other programs are never touched.
. (Join-Path $PSScriptRoot "dev-env.ps1")
$root = $env:WT_ROOT
$mine = @($PID)
$p = Get-CimInstance Win32_Process -Filter "ProcessId = $PID"
while ($p -and $p.ParentProcessId) { $mine += $p.ParentProcessId; $p = Get-CimInstance Win32_Process -Filter "ProcessId = $($p.ParentProcessId)" }
$targets = Get-CimInstance Win32_Process | Where-Object {
  $_.Name -in @("node.exe", "python.exe", "powershell.exe", "pwsh.exe", "cmd.exe") -and
  $_.CommandLine -and $_.CommandLine.IndexOf($root, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and
  $mine -notcontains $_.ProcessId
}
foreach ($t in $targets) {
  Write-Host "Stopping $($t.Name) ($($t.ProcessId))"
  & taskkill.exe /PID $t.ProcessId /T /F 2>&1 | Out-Null
}
if (-not $targets) { Write-Host "No WorkTrace windows were running." }
& pg_ctl.exe -D $env:PGDATA status | Out-Null
if ($LASTEXITCODE -eq 0) { & pg_ctl.exe -D $env:PGDATA -m fast -w stop } else { Write-Host "The database was not running." }
