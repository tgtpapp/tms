# TMS Windows test-host preflight — read-only, PowerShell 5.1 compatible.
# This script does not install software, change Windows features, start services,
# access Production credentials, or modify any TMS/Supabase data.

$ErrorActionPreference = 'Continue'
$checks = New-Object System.Collections.Generic.List[object]

function Add-Check {
    param([string]$Name, [bool]$Pass, [string]$Detail, [bool]$Blocker = $false)
    $checks.Add([pscustomobject]@{
        Name = $Name
        Status = if ($Pass) { 'PASS' } elseif ($Blocker) { 'BLOCKED' } else { 'WARN' }
        Detail = $Detail
        Blocker = $Blocker -and (-not $Pass)
    })
}

$os = Get-CimInstance Win32_OperatingSystem
$cs = Get-CimInstance Win32_ComputerSystem
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$build = 0
[void][int]::TryParse([string]$os.BuildNumber, [ref]$build)
$ramGb = [math]::Round(($cs.TotalPhysicalMemory / 1GB), 1)
$is64 = [Environment]::Is64BitOperatingSystem

$supportedWindows = if ($os.Caption -match 'Windows 11') { $build -ge 22631 } else { $build -ge 19045 }
Add-Check 'Windows version' ($is64 -and $supportedWindows) ("$($os.Caption), build $build; yêu cầu Windows 10 22H2 build 19045+ hoặc Windows 11 23H2 build 22631+ cho Docker Desktop hiện hành.") $true
Add-Check 'RAM' ($ramGb -ge 8) ("$ramGb GB RAM; 8 GB là mức tối thiểu Docker Desktop công bố, 16 GB trở lên phù hợp hơn cho Supabase local.") ($ramGb -lt 8)
Add-Check 'CPU virtualization + SLAT' ([bool]$cpu.VirtualizationFirmwareEnabled -and [bool]$cpu.SecondLevelAddressTranslationExtensions) ("VirtualizationFirmwareEnabled=$($cpu.VirtualizationFirmwareEnabled); SLAT=$($cpu.SecondLevelAddressTranslationExtensions); cần CPU hỗ trợ SLAT và bật Intel VT-x/AMD-V trong BIOS/UEFI.") $true

$node = Get-Command node -ErrorAction SilentlyContinue
if ($node) {
    $nodeVersion = (& node --version 2>$null | Select-Object -First 1)
    $nodeMajor = 0
    if ($nodeVersion -match '^v(\d+)') { $nodeMajor = [int]$Matches[1] }
    Add-Check 'Node.js' ($nodeMajor -eq 22) ("$nodeVersion; dự án kiểm thử đang cố định Node 22.") $true
} else {
    Add-Check 'Node.js' $false 'Không tìm thấy node trong PATH.' $true
}

$git = Get-Command git -ErrorAction SilentlyContinue
Add-Check 'Git' ([bool]$git) $(if ($git) { (& git --version 2>$null | Select-Object -First 1) } else { 'Không tìm thấy Git trong PATH.' }) $true

$bash = Get-Command bash -ErrorAction SilentlyContinue
Add-Check 'Bash' ([bool]$bash) $(if ($bash) { $bash.Source } else { 'CLI hiện gọi bash -lc; cần Git Bash hoặc môi trường Linux tương thích.' }) $true

$docker = Get-Command docker -ErrorAction SilentlyContinue
if ($docker) {
    $dockerInfo = & docker info --format '{{.ServerVersion}}' 2>$null
    $dockerReady = ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace(($dockerInfo | Out-String).Trim()))
    Add-Check 'Docker Engine' $dockerReady $(if ($dockerReady) { "Docker server $dockerInfo" } else { 'Docker CLI có nhưng daemon chưa chạy/không truy cập được.' }) $true
} else {
    Add-Check 'Docker Engine' $false 'Không tìm thấy Docker CLI.' $true
}

$wsl = Get-Command wsl -ErrorAction SilentlyContinue
if ($wsl) {
    $wslVersion = & wsl --version 2>&1 | Select-Object -First 3
    Add-Check 'WSL' $true (($wslVersion -join '; ') -replace '\s+', ' ')
} else {
    Add-Check 'WSL' $false 'Không tìm thấy WSL; kiểm tra backend Docker Desktop/Hyper-V phù hợp.' $false
}

$repo = 'D:\TMS'
$cliPath = Join-Path $repo '.github\scripts\test-env\cli.mjs'
Add-Check 'D:\TMS repository' (Test-Path $cliPath) $(if (Test-Path $cliPath) { 'Tìm thấy test-environment CLI.' } else { "Không tìm thấy $cliPath." }) $true

foreach ($tool in @('supabase', 'deno', 'psql')) {
    $cmd = Get-Command $tool -ErrorAction SilentlyContinue
    Add-Check $tool ([bool]$cmd) $(if ($cmd) { $cmd.Source } else { "Chưa có $tool trong PATH; cần cho full-stack test." }) $false
}

Write-Host ''
Write-Host 'TMS TEST HOST PREFLIGHT (READ-ONLY)' -ForegroundColor Cyan
Write-Host "Computer: $($cs.Name) | $($os.Caption) | build $build | RAM $ramGb GB"
Write-Host ''
$checks | ForEach-Object {
    $color = switch ($_.Status) { 'PASS' { 'Green' } 'BLOCKED' { 'Red' } default { 'Yellow' } }
    Write-Host ("[{0}] {1}: {2}" -f $_.Status, $_.Name, $_.Detail) -ForegroundColor $color
}
$blockers = @($checks | Where-Object { $_.Blocker }).Count
Write-Host ''
if ($blockers -gt 0) {
    Write-Host "RESULT: BLOCKED ($blockers blocker(s)). Do not register this host as a full-stack TMS runner yet." -ForegroundColor Red
    exit 2
}
Write-Host 'RESULT: PREREQUISITES PASSED. This is only a preflight; it has not started Supabase or run tests.' -ForegroundColor Green
Write-Host 'Next, from D:\TMS run: node .github/scripts/test-env/cli.mjs doctor'
Write-Host 'Then: node .github/scripts/test-env/cli.mjs start'
Write-Host 'Then: node .github/scripts/test-env/cli.mjs health --expect-stack --require supabase-cli,docker,psql'
