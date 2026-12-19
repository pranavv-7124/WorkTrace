# WorkTrace - development environment inspection (read-only, changes nothing)
$out = Join-Path $PSScriptRoot "..\docs\env-report.txt"
New-Item -ItemType Directory -Force -Path (Split-Path $out) | Out-Null
function Check($name, [scriptblock]$cmd) {
  try { $r = (& $cmd 2>&1 | Out-String).Trim(); if (-not $r) { $r = "(no output)" } }
  catch { $r = "NOT FOUND: $($_.Exception.Message)" }
  "=== $name ===`r`n$r`r`n"
}
$report = @()
$report += "Generated: $(Get-Date -Format o)"
$report += Check "OS" { Get-CimInstance Win32_OperatingSystem | Select-Object Caption, Version, BuildNumber | Format-List | Out-String }
$report += Check "CPU/RAM" { $c=Get-CimInstance Win32_Processor; $m=Get-CimInstance Win32_ComputerSystem; "$($c.Name) | RAM GB: $([math]::Round($m.TotalPhysicalMemory/1GB,1))" }
$report += Check "Free RAM now (GB)" { [math]::Round((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1MB,1) }
$report += Check "Disks" { Get-PSDrive -PSProvider FileSystem | Select-Object Name, @{n='FreeGB';e={[math]::Round($_.Free/1GB,1)}}, @{n='UsedGB';e={[math]::Round($_.Used/1GB,1)}} | Format-Table | Out-String }
$report += Check "GPU" { nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv }
$report += Check "PowerShell" { $PSVersionTable.PSVersion.ToString() }
$report += Check "java -version" { cmd /c "java -version 2>&1" }
$report += Check "where java" { where.exe java }
$report += Check "JAVA_HOME" { $env:JAVA_HOME }
$report += Check "javac -version" { cmd /c "javac -version 2>&1" }
$report += Check "JDK folders" { Get-ChildItem "C:\Program Files\Java","C:\Program Files\Eclipse Adoptium","C:\Program Files\Microsoft","E:\java 17","E:\jdk-24_windows-x64_bin" -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName }
$report += Check "mvn -v" { cmd /c "mvn -v 2>&1" }
$report += Check "where mvn / mvnd" { cmd /c "where mvn 2>&1"; cmd /c "where mvnd 2>&1" }
$report += Check "node -v" { node -v }
$report += Check "npm -v" { cmd /c "npm -v" }
$report += Check "where node" { where.exe node }
$report += Check "python --version" { cmd /c "python --version 2>&1" }
$report += Check "where python" { cmd /c "where python 2>&1" }
$report += Check "py launcher list" { cmd /c "py -0p 2>&1" }
$report += Check "E:\pythoncc python" { & "E:\pythoncc\python.exe" --version }
$report += Check "git --version" { git --version }
$report += Check "git user" { git config --global user.name; git config --global user.email }
$report += Check "docker --version" { cmd /c "docker --version 2>&1" }
$report += Check "WSL" { cmd /c "wsl --status 2>&1" }
$report += Check "psql --version" { cmd /c "psql --version 2>&1" }
$report += Check "PostgreSQL services" { Get-Service | Where-Object { $_.Name -like '*postgres*' } | Format-Table Name, Status, StartType | Out-String }
$report += Check "PostgreSQL install dirs" { Get-ChildItem "C:\Program Files\PostgreSQL","E:\Program Files\PostgreSQL" -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName }
$report += Check "MySQL services" { Get-Service | Where-Object { $_.Name -like '*mysql*' } | Format-Table Name, Status | Out-String }
$report += Check "redis / memurai" { cmd /c "redis-server --version 2>&1"; Get-Service | Where-Object { $_.Name -like '*redis*' -or $_.Name -like '*memurai*' } | Format-Table Name, Status | Out-String }
$report += Check "ollama --version" { cmd /c "ollama --version 2>&1" }
$report += Check "ollama list" { cmd /c "ollama list 2>&1" }
$report += Check "Ollama API :11434" { (Invoke-WebRequest -UseBasicParsing http://localhost:11434/api/tags -TimeoutSec 5).Content }
$report += Check "VS Code" { cmd /c "code --version 2>&1" }
$report += Check "Ports listening (5173 8080 8000 5432 6379 11434)" { Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in 5173,8080,8000,5432,6379,11434 } | Select-Object LocalAddress, LocalPort, OwningProcess | Format-Table | Out-String }
$report += Check "PATH" { $env:Path -split ';' }
$report | Out-File -FilePath $out -Encoding utf8
Write-Host "Done. Report written to $out" -ForegroundColor Green
