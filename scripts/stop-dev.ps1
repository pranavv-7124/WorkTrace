# WorkTrace - stop the database. Close the API, AI service and web windows yourself (or press Ctrl+C in each).
. (Join-Path $PSScriptRoot "dev-env.ps1")
& pg_ctl.exe -D $env:PGDATA -m fast -w stop
