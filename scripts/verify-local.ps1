# WorkTrace - end-to-end check of a running local install (after Start.cmd).
# Signs up a throwaway company with a random password, uploads a short meeting transcript, processes it
# with the configured AI provider, and reports what was found. Writes everything to logs\verify-local.txt.
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-local.ps1
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$root = Split-Path $PSScriptRoot -Parent
$log = Join-Path $root "logs\verify-local.txt"
New-Item -ItemType Directory -Force -Path (Split-Path $log) | Out-Null
"[$(Get-Date -Format s)] WorkTrace local check" | Set-Content $log -Encoding UTF8
function Say($m) { Write-Host $m; Add-Content $log "[$(Get-Date -Format HH:mm:ss)] $m" -Encoding UTF8 }

$apiPort = 8080; $aiPort = 8000; $webPort = 5173
$envFile = Join-Path $root ".env"
if (Test-Path $envFile) {
  $m = Select-String -Path $envFile -Pattern '^SERVER_PORT=(\d+)' | Select-Object -First 1; if ($m) { $apiPort = $m.Matches[0].Groups[1].Value }
  $m = Select-String -Path $envFile -Pattern '^AI_SERVICE_PORT=(\d+)' | Select-Object -First 1; if ($m) { $aiPort = $m.Matches[0].Groups[1].Value }
  $m = Select-String -Path $envFile -Pattern '^WEB_PORT=(\d+)' | Select-Object -First 1; if ($m) { $webPort = $m.Matches[0].Groups[1].Value }
}
$api = "http://127.0.0.1:$apiPort/api/v1"

function Wait-Up($name, $url, $seconds) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) {
    try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 $url; Say "$name is up ($($r.StatusCode))"; return $r.Content } catch { Start-Sleep -Seconds 3 }
  }
  throw "$name did not answer at $url within $seconds s"
}

$ok = $true
try {
  $apiHealth = Wait-Up "API" "$api/health" 180
  Say ("API:        " + $apiHealth)
  if ($apiHealth -notmatch "worktrace-api") { throw "Something else answers on port $apiPort, not the WorkTrace API. Start WorkTrace with Start.cmd, which moves it to a free port." }
  $aiHealth = Wait-Up "AI service" "http://127.0.0.1:$aiPort/health" 120
  Say ("AI service: " + $aiHealth)
  if ($aiHealth -notmatch "worktrace-ai") { throw "Something else answers on port $aiPort, not the WorkTrace AI service." }
  $null = Wait-Up "Web app" "http://localhost:$webPort" 120   # Vite listens on localhost (IPv6 ::1 on Windows)

  # Throwaway account for this check: random password, never shown or stored.
  $stamp = Get-Date -Format "yyyyMMddHHmmss"
  $bytes = New-Object byte[] 18; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $pw = [Convert]::ToBase64String($bytes) + "9a"
  $reg = Invoke-RestMethod -Method Post "$api/auth/register" -ContentType "application/json" -Body (@{
    email = "local-check-$stamp@example.com"; password = $pw; displayName = "Local Check"; companyName = "Local Check $stamp" } | ConvertTo-Json)
  $h = @{ Authorization = "Bearer $($reg.data.accessToken)" }
  $org = $reg.data.organizationId
  Say "Signed up a test company ($org)"

  $proj = Invoke-RestMethod -Method Post "$api/organizations/$org/projects" -Headers $h -ContentType "application/json" -Body (@{ name = "Customer Portal" } | ConvertTo-Json)
  $meet = Invoke-RestMethod -Method Post "$api/organizations/$org/meetings" -Headers $h -ContentType "application/json" -Body (@{
    title = "Release sync"; projectId = $proj.data.id; meetingDate = (Get-Date).ToUniversalTime().ToString("o") } | ConvertTo-Json)
  $mid = $meet.data.id
  Say "Created project and meeting ($mid)"

  $vtt = @"
WEBVTT

00:00:05.000 --> 00:00:12.000
<v Neha Kapoor>Thanks everyone. Let's lock the release plan for the customer portal.

00:00:13.000 --> 00:00:21.000
<v Arjun Rao>I'll finish the token refresh endpoint by Wednesday, and then the login flow is complete.

00:00:22.000 --> 00:00:30.000
<v Priya Nair>Once Arjun's endpoint is ready, I will wire the frontend session handling by Friday.

00:00:31.000 --> 00:00:40.000
<v Neha Kapoor>We decided to ship the portal to the pilot customer on the 28th. Vikram, can you set up database backups before then?

00:00:41.000 --> 00:00:47.000
<v Vikram Shah>Yes, I'll have the backups running by next Tuesday.
"@
  $file = Join-Path $env:TEMP "worktrace-check-$stamp.vtt"
  [IO.File]::WriteAllText($file, $vtt, (New-Object Text.UTF8Encoding $false))
  $up = & curl.exe -s -S -X POST "$api/organizations/$org/meetings/$mid/documents" -H "Authorization: Bearer $($reg.data.accessToken)" -F "file=@$file;type=text/vtt"
  Remove-Item $file -ErrorAction SilentlyContinue
  $res = $up | ConvertFrom-Json
  if (-not $res.data) { throw "Upload failed: $up" }
  $doc = @($res.data.documents)[-1]
  Say "Uploaded transcript: $($doc.sourceFormat) format, $($doc.lineCount) lines, speakers: $($doc.speakers -join ', ')"

  $t0 = Get-Date
  $null = Invoke-RestMethod -Method Post "$api/organizations/$org/meetings/$mid/process" -Headers $h -ContentType "application/json" -Body (@{ provider = "auto" } | ConvertTo-Json)
  Say "Processing started"
  do {
    Start-Sleep -Seconds 3
    $job = (Invoke-RestMethod "$api/organizations/$org/meetings/$mid/processing" -Headers $h).data
  } while ($job.status -in @("QUEUED", "RUNNING") -and ((Get-Date) - $t0).TotalSeconds -lt 300)
  $secs = [int]((Get-Date) - $t0).TotalSeconds
  Say "Job $($job.status) using '$($job.provider)' ($($job.model)) in $secs s: $($job.itemsFound) found, $($job.itemsDropped) dropped $(if ($job.error) { '- ' + $job.error })"
  if ($job.status -ne "SUCCEEDED") { $ok = $false }

  $items = (Invoke-RestMethod "$api/organizations/$org/meetings/$mid/extracted-items" -Headers $h).data
  Say "Found $($items.Count) items:"
  foreach ($i in $items) { Say ("  - [{0}] {1} | owner: {2} | due: {3} | line {4}: {5}" -f $i.type, $i.description, $i.ownerText, $i.deadlineExpression, $i.lineNumber, $i.evidenceText) }
  if ($items.Count -lt 3) { $ok = $false; Say "Expected at least 3 items" }
} catch {
  $ok = $false
  Say "ERROR: $($_.Exception.Message) $(if ($_.ErrorDetails.Message) { $_.ErrorDetails.Message })"
}
Say ($(if ($ok) { "RESULT: PASS" } else { "RESULT: FAIL" }))
