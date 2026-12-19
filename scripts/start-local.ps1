<#
.SYNOPSIS
    Docker-free Windows-native one-command startup, readiness check, and safe stop script for QureSight.

.DESCRIPTION
    Starts the FastAPI backend and Next.js frontend natively on Windows without Docker,
    virtualization, BIOS changes, or privileged installs.
    - Uses repo lock/dependency files (Backend\requirements.txt, Backend\requirements-dev.txt,
      Frontend\package-lock.json via `npm.cmd ci`).
    - Reads .env.example / Backend\.env.example / Frontend\.env.example safely without printing
      secret values and never overwrites existing .env, .env.local, or Backend\quresight.db.
    - Reuses healthy already-running QureSight services on the requested ports without killing
      or adopting them; refuses to kill unrelated processes on occupied ports.
    - Waits for HTTP health checks (/health and /api/health) before succeeding.
    - Records only newly launched PIDs (with CreationDate + CommandLine fingerprints) under
      $env:TEMP\quresight-local\ so `-Stop` terminates strictly the processes it started.

.EXAMPLE
    powershell.exe -ExecutionPolicy Bypass -File .\scripts\start-local.ps1 -CheckOnly
    powershell.exe -ExecutionPolicy Bypass -File .\scripts\start-local.ps1
    powershell.exe -ExecutionPolicy Bypass -File .\scripts\start-local.ps1 -InitEnv -Install
    powershell.exe -ExecutionPolicy Bypass -File .\scripts\start-local.ps1 -BackendPort 8011 -FrontendPort 3011 -ProductionFrontend -DatabaseUrl "sqlite+aiosqlite:///$env:TEMP/qs_test.db"
    powershell.exe -ExecutionPolicy Bypass -File .\scripts\start-local.ps1 -Stop
    powershell.exe -ExecutionPolicy Bypass -File .\scripts\start-local.ps1 -BackendPort 8011 -FrontendPort 3011 -Stop
#>

[CmdletBinding()]
param(
    [int]$BackendPort = 8000,
    [int]$FrontendPort = 3000,
    [switch]$CheckOnly,
    [switch]$Install,
    [switch]$SkipInstall,
    [switch]$InitEnv,
    [switch]$ProductionFrontend,
    [switch]$DisableWarmup,
    [string]$DatabaseUrl = "",
    [int]$HealthTimeoutSec = 60,
    [switch]$Stop
)

$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$BackendDir = Join-Path $RepoRoot "Backend"
$FrontendDir = Join-Path $RepoRoot "Frontend"
$NextBuildDirectoryName = if ([string]::IsNullOrWhiteSpace($env:QURESIGHT_NEXT_DIST_DIR)) { ".next" } else { $env:QURESIGHT_NEXT_DIST_DIR }
$NextBuildDirectory = [System.IO.Path]::GetFullPath((Join-Path $FrontendDir $NextBuildDirectoryName))
$FrontendRootFull = [System.IO.Path]::GetFullPath($FrontendDir)
if (-not $NextBuildDirectory.StartsWith($FrontendRootFull + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "QURESIGHT_NEXT_DIST_DIR must resolve to a directory inside Frontend\."
}
$StateDir = Join-Path $env:TEMP "quresight-local"
$StateFile = Join-Path $StateDir ("state-b{0}-f{1}.json" -f $BackendPort, $FrontendPort)
$BackendOutLog = Join-Path $StateDir ("backend-{0}.out.log" -f $BackendPort)
$BackendErrLog = Join-Path $StateDir ("backend-{0}.err.log" -f $BackendPort)
$FrontendOutLog = Join-Path $StateDir ("frontend-{0}.out.log" -f $FrontendPort)
$FrontendErrLog = Join-Path $StateDir ("frontend-{0}.err.log" -f $FrontendPort)

function Write-Section([string]$Title) {
    Write-Host "`n=== $Title ===" -ForegroundColor Cyan
}

function Get-EnvFileKeys([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { return @() }
    $keys = @()
    foreach ($line in (Get-Content -LiteralPath $Path -ErrorAction SilentlyContinue)) {
        if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=') {
            $keys += $Matches[1]
        }
    }
    return $keys
}

function Test-IsPlaceholderValue([string]$Value) {
    $v = ($Value -replace '^"|"$', '').Trim()
    if ([string]::IsNullOrEmpty($v)) { return $false }
    return (
        $v -match '^your-' -or
        $v -match '^replace_with_' -or
        $v -match '^0{8,}$' -or
        $v -match ':placeholder$' -or
        $v -match 'web:0{8,}$'
    )
}

function New-RandomSecret {
    $bytes = New-Object byte[] 48
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $rng.GetBytes($bytes)
    } finally {
        $rng.Dispose()
    }
    return ([Convert]::ToBase64String($bytes).Replace('+', '-').Replace('/', '_').TrimEnd('='))
}

function Initialize-EnvFromExample {
    param(
        [string]$ExamplePath,
        [string]$TargetPath,
        [hashtable]$Overrides,
        [switch]$GenerateJwtSecret
    )
    if (Test-Path -LiteralPath $TargetPath) {
        Write-Host "[SKIP] Existing env file preserved: $TargetPath" -ForegroundColor DarkGray
        return
    }
    if (-not (Test-Path -LiteralPath $ExamplePath)) {
        throw "Missing template file: $ExamplePath"
    }
    $outLines = @()
    foreach ($line in (Get-Content -LiteralPath $ExamplePath)) {
        if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$') {
            $key = $Matches[1]
            $val = $Matches[2].Trim()
            if ($Overrides -and $Overrides.ContainsKey($key)) {
                $outLines += ("{0}={1}" -f $key, $Overrides[$key])
            } elseif ($GenerateJwtSecret -and $key -eq "JWT_SECRET_KEY" -and (Test-IsPlaceholderValue $val)) {
                $outLines += ("{0}={1}" -f $key, (New-RandomSecret))
            } elseif (Test-IsPlaceholderValue $val) {
                $outLines += ("{0}=" -f $key)
            } else {
                $outLines += $line
            }
        } else {
            $outLines += $line
        }
    }
    Set-Content -LiteralPath $TargetPath -Value $outLines -Encoding UTF8
    Write-Host "[INIT] Created $TargetPath from template (values not printed; optional placeholders left blank)." -ForegroundColor Green
}

function Test-PortListening([int]$Port) {
    try {
        $conns = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop
        if ($conns) { return $true }
    } catch {
        # Fall back to TcpClient probe below if Get-NetTCPConnection is restricted/unavailable
    }
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $iar = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
        if ($iar.AsyncWaitHandle.WaitOne(300, $false)) {
            $client.EndConnect($iar)
            return $true
        }
        return $false
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

function Get-HealthResponse([string]$Url, [string]$ExpectedService) {
    try {
        $resp = Invoke-RestMethod -Uri $Url -Method Get -TimeoutSec 3 -ErrorAction Stop
        if ($resp -and $resp.status -eq "healthy" -and $resp.service -eq $ExpectedService) {
            return @{ Ok = $true; Service = [string]$resp.service; Status = [string]$resp.status }
        }
        return @{ Ok = $false; Detail = "Unexpected JSON payload from $Url" }
    } catch {
        return @{ Ok = $false; Detail = $_.Exception.Message }
    }
}

function Get-ProcessFingerprint([int]$TargetPid) {
    $proc = Get-CimInstance Win32_Process -Filter ("ProcessId = {0}" -f $TargetPid) -ErrorAction SilentlyContinue
    if (-not $proc) { return $null }
    return @{
        Pid = [int]$proc.ProcessId
        Name = [string]$proc.Name
        CommandLine = [string]$proc.CommandLine
        CreationDate = if ($proc.CreationDate) { $proc.CreationDate.ToUniversalTime().ToString("o") } else { "" }
    }
}

function Stop-OwnedProcessTree {
    param(
        [int]$RootPid,
        [string]$ExpectedToken,
        [string]$ExpectedCreationDate,
        [string]$Label
    )
    if ($RootPid -le 0) { return }
    $root = Get-ProcessFingerprint -TargetPid $RootPid
    if (-not $root) {
        Write-Host "[STOP] $Label PID $RootPid already exited." -ForegroundColor DarkGray
        return
    }
    $cmdLower = ($root.CommandLine).ToLowerInvariant()
    if (-not $cmdLower.Contains($ExpectedToken.ToLowerInvariant())) {
        Write-Host "[WARN] Refusing to stop PID $RootPid ($Label): command line no longer matches '$ExpectedToken'." -ForegroundColor Yellow
        return
    }
    if (-not [string]::IsNullOrEmpty($ExpectedCreationDate) -and -not [string]::IsNullOrEmpty($root.CreationDate)) {
        if ($root.CreationDate -ne $ExpectedCreationDate) {
            Write-Host "[WARN] Refusing to stop PID $RootPid ($Label): CreationDate mismatch (possible recycled PID)." -ForegroundColor Yellow
            return
        }
    }

    # Collect strictly descendants of RootPid (depth-first, children stopped first)
    $allProcs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue
    $toStop = New-Object System.Collections.Generic.List[int]
    $queue = New-Object System.Collections.Generic.Queue[int]
    $visited = @{}
    $queue.Enqueue($RootPid)
    $visited[$RootPid] = $true
    while ($queue.Count -gt 0) {
        $current = $queue.Dequeue()
        $toStop.Add($current)
        if ($allProcs) {
            foreach ($p in $allProcs) {
                $childPid = [int]$p.ProcessId
                if ([int]$p.ParentProcessId -eq $current -and -not $visited.ContainsKey($childPid)) {
                    $visited[$childPid] = $true
                    $queue.Enqueue($childPid)
                }
            }
        }
    }

    for ($i = $toStop.Count - 1; $i -ge 0; $i--) {
        $targetId = $toStop[$i]
        try {
            Stop-Process -Id $targetId -Force -ErrorAction Stop
        } catch {
            # Ignore race if child exited between snapshot and Stop-Process
        }
    }
    Write-Host "[STOP] Stopped $Label (root PID $RootPid, tree size $($toStop.Count))." -ForegroundColor Green
}

function Read-StateFile {
    if (-not (Test-Path -LiteralPath $StateFile)) { return $null }
    try {
        return (Get-Content -LiteralPath $StateFile -Raw | ConvertFrom-Json)
    } catch {
        return $null
    }
}

function Save-StateFile($StateObj) {
    if (-not (Test-Path -LiteralPath $StateDir)) {
        New-Item -ItemType Directory -Path $StateDir -Force | Out-Null
    }
    ($StateObj | ConvertTo-Json -Depth 5) | Set-Content -LiteralPath $StateFile -Encoding UTF8
}

function Invoke-WithEnvOverrides {
    param(
        [hashtable]$EnvVars,
        [scriptblock]$Action
    )
    $saved = @{}
    foreach ($k in $EnvVars.Keys) {
        $saved[$k] = [System.Environment]::GetEnvironmentVariable($k, "Process")
        [System.Environment]::SetEnvironmentVariable($k, [string]$EnvVars[$k], "Process")
    }
    try {
        return (& $Action)
    } finally {
        foreach ($k in $saved.Keys) {
            [System.Environment]::SetEnvironmentVariable($k, $saved[$k], "Process")
        }
    }
}

function Wait-ForHealthyService {
    param(
        [string]$Label,
        [string]$Url,
        [string]$ExpectedService,
        [System.Diagnostics.Process]$ProcessObj,
        [string]$ErrLogPath,
        [int]$TimeoutSec
    )
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline) {
        if ($ProcessObj -and $ProcessObj.HasExited) {
            Write-Host "[FAIL] $Label exited early with code $($ProcessObj.ExitCode)." -ForegroundColor Red
            if (Test-Path -LiteralPath $ErrLogPath) {
                Write-Host "--- Last 20 lines of $ErrLogPath ---" -ForegroundColor Yellow
                Get-Content -LiteralPath $ErrLogPath -Tail 20 | ForEach-Object { Write-Host $_ }
            }
            return $false
        }
        $check = Get-HealthResponse -Url $Url -ExpectedService $ExpectedService
        if ($check.Ok) {
            Write-Host "[OK]   $Label healthy at $Url" -ForegroundColor Green
            return $true
        }
        Start-Sleep -Seconds 1
    }
    Write-Host "[FAIL] $Label did not become healthy within ${TimeoutSec}s ($Url)." -ForegroundColor Red
    if (Test-Path -LiteralPath $ErrLogPath) {
        Write-Host "--- Last 20 lines of $ErrLogPath ---" -ForegroundColor Yellow
        Get-Content -LiteralPath $ErrLogPath -Tail 20 | ForEach-Object { Write-Host $_ }
    }
    return $false
}

function Find-SystemPython {
    foreach ($candidate in @(
        @{ Exe = "python"; Args = @() },
        @{ Exe = "py"; Args = @("-3.12") },
        @{ Exe = "py"; Args = @("-3") }
    )) {
        $cmd = Get-Command $candidate.Exe -ErrorAction SilentlyContinue
        if ($cmd) {
            try {
                $verOut = & $cmd.Source @($candidate.Args + @("--version")) 2>&1
                if ($LASTEXITCODE -eq 0 -and ($verOut -match 'Python\s+(\d+)\.(\d+)')) {
                    $major = [int]$Matches[1]
                    $minor = [int]$Matches[2]
                    if ($major -gt 3 -or ($major -eq 3 -and $minor -ge 11)) {
                        return @{ Exe = $cmd.Source; Args = $candidate.Args; Version = ($verOut -join " ").Trim() }
                    }
                }
            } catch {
                continue
            }
        }
    }
    return $null
}

# ==============================================================================
# STOP MODE
# ==============================================================================
if ($Stop) {
    Write-Section ("Stopping QureSight local stack (backend:{0}, frontend:{1})" -f $BackendPort, $FrontendPort)
    $state = Read-StateFile
    if (-not $state) {
        Write-Host "No managed local state file found at $StateFile." -ForegroundColor Yellow
        Write-Host "Pre-existing or externally launched processes were left untouched." -ForegroundColor DarkGray
        exit 0
    }
    if ($state.frontend -and $state.frontend.pid) {
        Stop-OwnedProcessTree -RootPid ([int]$state.frontend.pid) -ExpectedToken ([string]$state.frontend.matchToken) -ExpectedCreationDate ([string]$state.frontend.creationDate) -Label "Frontend"
    }
    if ($state.backend -and $state.backend.pid) {
        Stop-OwnedProcessTree -RootPid ([int]$state.backend.pid) -ExpectedToken ([string]$state.backend.matchToken) -ExpectedCreationDate ([string]$state.backend.creationDate) -Label "Backend"
    }
    Remove-Item -LiteralPath $StateFile -Force -ErrorAction SilentlyContinue
    Write-Host "[DONE] Cleaned up state file: $StateFile" -ForegroundColor Green
    exit 0
}

# ==============================================================================
# PRE-FLIGHT CHECKS (Runtimes, Lockfiles, Templates, Config Keys, Ports)
# ==============================================================================
Write-Section "QureSight Windows-Native Startup Pre-Flight (No Docker Required)"

$missingFatal = @()

# 1. Runtimes
$venvPython = Join-Path $BackendDir ".venv\Scripts\python.exe"
$sysPython = Find-SystemPython
if (Test-Path -LiteralPath $venvPython) {
    $venvVer = (& $venvPython --version 2>&1) -join " "
    Write-Host "[OK]   Backend venv Python: $($venvVer.Trim()) ($venvPython)" -ForegroundColor Green
} elseif ($sysPython) {
    Write-Host "[INFO] Backend .venv missing; system Python found: $($sysPython.Version)" -ForegroundColor Yellow
} else {
    Write-Host "[FAIL] No Python 3.11+ interpreter or Backend\.venv found." -ForegroundColor Red
    $missingFatal += "Python 3.12+"
}

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
$npmCmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
if ($nodeCmd -and $npmCmd) {
    $nodeVer = (& $nodeCmd.Source --version 2>&1).Trim()
    $npmVer = (& $npmCmd.Source --version 2>&1).Trim()
    Write-Host "[OK]   Node.js: $nodeVer | npm: $npmVer" -ForegroundColor Green
} else {
    Write-Host "[FAIL] Node.js (20+) and npm.cmd are required." -ForegroundColor Red
    $missingFatal += "Node.js / npm"
}

# 2. Dependency / Lockfiles & Env Templates
$requiredFiles = @(
    (Join-Path $RepoRoot ".env.example"),
    (Join-Path $BackendDir ".env.example"),
    (Join-Path $BackendDir "requirements.txt"),
    (Join-Path $BackendDir "requirements-dev.txt"),
    (Join-Path $FrontendDir ".env.example"),
    (Join-Path $FrontendDir "package.json"),
    (Join-Path $FrontendDir "package-lock.json")
)
foreach ($f in $requiredFiles) {
    if (Test-Path -LiteralPath $f) {
        $rel = $f.Substring($RepoRoot.Length + 1)
        Write-Host "[OK]   Lockfile/template present: $rel" -ForegroundColor Green
    } else {
        Write-Host "[FAIL] Missing required file: $f" -ForegroundColor Red
        $missingFatal += $f
    }
}

# 3. Config Key Inspection (Names Only - Never Print Secret Values!)
$backendEnvPath = Join-Path $BackendDir ".env"
$frontendEnvPath = Join-Path $FrontendDir ".env.local"
$backendKeys = Get-EnvFileKeys $backendEnvPath
$frontendKeys = Get-EnvFileKeys $frontendEnvPath

if (Test-Path -LiteralPath $backendEnvPath) {
    Write-Host ("[OK]   Backend\.env present (keys only: {0})" -f ($backendKeys -join ", ")) -ForegroundColor Green
} else {
    Write-Host "[INFO] Backend\.env not present; FastAPI uses config.py dev defaults unless -InitEnv is passed." -ForegroundColor Yellow
}

if (Test-Path -LiteralPath $frontendEnvPath) {
    Write-Host ("[OK]   Frontend\.env.local present (keys only: {0})" -f ($frontendKeys -join ", ")) -ForegroundColor Green
} else {
    Write-Host "[INFO] Frontend\.env.local not present; will initialize safely from Frontend\.env.example on start." -ForegroundColor Yellow
}

# 4. Existing SQLite DB preservation check
$defaultDbPath = Join-Path $BackendDir "quresight.db"
if (Test-Path -LiteralPath $defaultDbPath) {
    $dbBytes = (Get-Item -LiteralPath $defaultDbPath).Length
    Write-Host ("[OK]   Existing SQLite DB preserved: Backend\quresight.db ({0} bytes) — will NOT be overwritten." -f $dbBytes) -ForegroundColor Green
} else {
    Write-Host "[INFO] Backend\quresight.db not found yet; FastAPI will initialize schema on first start." -ForegroundColor DarkGray
}

# 5. Optional readiness notes (MIT-BIH cache + Windows speech voices)
$mitdbDir = Join-Path $BackendDir "data\physionet\mitdb"
$mitdbHeaCount = 0
if (Test-Path -LiteralPath $mitdbDir) {
    $mitdbHeaCount = (Get-ChildItem -LiteralPath $mitdbDir -Filter "*.hea" -ErrorAction SilentlyContinue | Measure-Object).Count
}
$mitdbModel = Join-Path $BackendDir "models_v1\artifacts_v1\ecg_mitdb\ecg_beat_classifier.joblib"
Write-Host ("[INFO] MIT-BIH local cache: {0} .hea records | trained artifact present: {1}" -f $mitdbHeaCount, (Test-Path -LiteralPath $mitdbModel)) -ForegroundColor DarkGray

try {
    Add-Type -AssemblyName System.Speech -ErrorAction Stop
    $sapiVoices = @((New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Culture.Name }) | Sort-Object -Unique
    $oneCore = @()
    $ocItems = Get-ChildItem "HKLM:\SOFTWARE\Microsoft\Speech_OneCore\Voices\Tokens" -ErrorAction SilentlyContinue
    if ($ocItems) {
        foreach ($item in $ocItems) {
            if ($item.PSChildName -match '_([a-z]{2})([A-Z]{2})_') {
                $oneCore += ("{0}-{1}" -f $Matches[1], $Matches[2])
            }
        }
    }
    $oneCore = @($oneCore | Sort-Object -Unique)
    $hasIndic = (@($sapiVoices + $oneCore) | Where-Object { $_ -in @("te-IN", "hi-IN") }).Count -gt 0
    Write-Host ("[INFO] Windows TTS cultures — System.Speech: [{0}] | OneCore: [{1}]" -f ($sapiVoices -join ", "), ($oneCore -join ", ")) -ForegroundColor DarkGray
    if (-not $hasIndic) {
        Write-Host "[INFO] No te-IN/hi-IN Windows TTS voice installed; UI keeps honest localized text fallback (user-triggered cues only)." -ForegroundColor DarkGray
    }
} catch {
    Write-Host "[INFO] Windows TTS voice probe unavailable on this shell." -ForegroundColor DarkGray
}

# 6. Port checks (safe detection without killing anything)
$backendUrl = "http://127.0.0.1:$BackendPort"
$frontendUrl = "http://127.0.0.1:$FrontendPort"
$backendAlreadyHealthy = $false
$frontendAlreadyHealthy = $false

if (Test-PortListening -Port $BackendPort) {
    $bCheck = Get-HealthResponse -Url "$backendUrl/health" -ExpectedService "quresight-ml-platform-backend"
    if ($bCheck.Ok) {
        $backendAlreadyHealthy = $true
        Write-Host "[OK]   Port $BackendPort already running healthy QureSight backend — will reuse without restarting." -ForegroundColor Green
    } else {
        Write-Host "[FAIL] Port $BackendPort is already occupied by a non-QureSight or unhealthy process ($($bCheck.Detail))." -ForegroundColor Red
        $missingFatal += "Port $BackendPort conflict (re-run with -BackendPort <free-port>)"
    }
} else {
    Write-Host "[OK]   Port $BackendPort is free." -ForegroundColor Green
}

if (Test-PortListening -Port $FrontendPort) {
    $fCheck = Get-HealthResponse -Url "$frontendUrl/api/health" -ExpectedService "quresight-frontend"
    if ($fCheck.Ok) {
        $frontendAlreadyHealthy = $true
        Write-Host "[OK]   Port $FrontendPort already running healthy QureSight frontend — will reuse without restarting." -ForegroundColor Green
    } else {
        Write-Host "[FAIL] Port $FrontendPort is already occupied by a non-QureSight or unhealthy process ($($fCheck.Detail))." -ForegroundColor Red
        $missingFatal += "Port $FrontendPort conflict (re-run with -FrontendPort <free-port>)"
    }
} else {
    Write-Host "[OK]   Port $FrontendPort is free." -ForegroundColor Green
}

if ($CheckOnly) {
    Write-Section "CheckOnly Summary"
    if ($missingFatal.Count -gt 0) {
        Write-Host ("Issues found: {0}" -f ($missingFatal -join "; ")) -ForegroundColor Red
        exit 1
    }
    Write-Host "All pre-flight checks passed (no processes started or modified)." -ForegroundColor Green
    exit 0
}

if ($missingFatal.Count -gt 0) {
    throw ("Pre-flight failed: {0}" -f ($missingFatal -join "; "))
}

# ==============================================================================
# SAFE ENV INITIALIZATION & DEPENDENCY INSTALL (LOCKFILES)
# ==============================================================================
if ($InitEnv) {
    Initialize-EnvFromExample -ExamplePath (Join-Path $BackendDir ".env.example") -TargetPath $backendEnvPath -Overrides @{
        "FRONTEND_URL" = "http://localhost:$FrontendPort"
    } -GenerateJwtSecret
}
if ($InitEnv -or -not (Test-Path -LiteralPath $frontendEnvPath)) {
    Initialize-EnvFromExample -ExamplePath (Join-Path $FrontendDir ".env.example") -TargetPath $frontendEnvPath -Overrides @{
        "NEXT_PUBLIC_API_URL" = "http://localhost:$BackendPort"
        "BACKEND_INTERNAL_URL" = "http://127.0.0.1:$BackendPort"
    }
}

$needBackendInstall = $Install -or (-not (Test-Path -LiteralPath $venvPython))
$needFrontendInstall = $Install -or (-not (Test-Path -LiteralPath (Join-Path $FrontendDir "node_modules")))

if (-not $SkipInstall -and ($needBackendInstall -or $needFrontendInstall)) {
    Write-Section "Installing Dependencies From Repo Lockfiles"
    if ($needBackendInstall) {
        if (-not (Test-Path -LiteralPath $venvPython)) {
            if (-not $sysPython) { throw "Cannot create Backend\.venv: no Python 3.11+ interpreter found." }
            Write-Host "Creating Backend\.venv..." -ForegroundColor Cyan
            & $sysPython.Exe @($sysPython.Args + @("-m", "venv", (Join-Path $BackendDir ".venv")))
            if ($LASTEXITCODE -ne 0) { throw "Failed to create Backend\.venv" }
        }
        Write-Host "Installing Backend\requirements.txt and Backend\requirements-dev.txt..." -ForegroundColor Cyan
        & $venvPython -m pip install -r (Join-Path $BackendDir "requirements.txt") -r (Join-Path $BackendDir "requirements-dev.txt")
        if ($LASTEXITCODE -ne 0) { throw "pip install failed" }
    }
    if ($needFrontendInstall) {
        Write-Host "Installing Frontend dependencies via npm.cmd ci (Frontend\package-lock.json)..." -ForegroundColor Cyan
        Push-Location $FrontendDir
        try {
            & npm.cmd ci
            if ($LASTEXITCODE -ne 0) { throw "npm.cmd ci failed" }
        } finally {
            Pop-Location
        }
    }
}

# ==============================================================================
# START SERVICES (ONLY THOSE NOT ALREADY HEALTHY)
# ==============================================================================
if (-not (Test-Path -LiteralPath $StateDir)) {
    New-Item -ItemType Directory -Path $StateDir -Force | Out-Null
}

$launchedBackendProc = $null
$launchedFrontendProc = $null
$stateObj = [ordered]@{
    repoRoot = $RepoRoot
    startedAtUtc = (Get-Date).ToUniversalTime().ToString("o")
    backendPort = $BackendPort
    frontendPort = $FrontendPort
    backend = $null
    frontend = $null
}

try {
    Write-Section "Starting Services & Running Health Checks"

    if (-not $backendAlreadyHealthy) {
        $backendEnvOverrides = @{
            "FRONTEND_URL" = "http://localhost:$FrontendPort"
            "PYTHONUNBUFFERED" = "1"
        }
        if (-not [string]::IsNullOrWhiteSpace($DatabaseUrl)) {
            $backendEnvOverrides["DATABASE_URL"] = $DatabaseUrl
            Write-Host "[INFO] Using explicit DATABASE_URL override (Backend\quresight.db untouched)." -ForegroundColor DarkGray
        }
        if ($DisableWarmup) {
            $backendEnvOverrides["ENABLE_STARTUP_WARMUP"] = "false"
        }

        $launchedBackendProc = Invoke-WithEnvOverrides -EnvVars $backendEnvOverrides -Action {
            Start-Process -FilePath $venvPython `
                -ArgumentList @("-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "$BackendPort") `
                -WorkingDirectory $BackendDir `
                -WindowStyle Hidden `
                -RedirectStandardOutput $BackendOutLog `
                -RedirectStandardError $BackendErrLog `
                -PassThru
        }
        Start-Sleep -Milliseconds 400
        $bFp = Get-ProcessFingerprint -TargetPid $launchedBackendProc.Id
        $stateObj.backend = [ordered]@{
            pid = $launchedBackendProc.Id
            matchToken = "uvicorn"
            creationDate = if ($bFp) { $bFp.CreationDate } else { "" }
            outLog = $BackendOutLog
            errLog = $BackendErrLog
        }
        Write-Host ("[START] Backend PID {0} launching on {1}..." -f $launchedBackendProc.Id, $backendUrl) -ForegroundColor Cyan

        if (-not (Wait-ForHealthyService -Label "Backend" -Url "$backendUrl/health" -ExpectedService "quresight-ml-platform-backend" -ProcessObj $launchedBackendProc -ErrLogPath $BackendErrLog -TimeoutSec $HealthTimeoutSec)) {
            throw "Backend health check failed."
        }
    }

    if (-not $frontendAlreadyHealthy) {
        $nextBin = Join-Path $FrontendDir "node_modules\next\dist\bin\next"
        if (-not (Test-Path -LiteralPath $nextBin)) {
            throw "Missing Next.js binary at $nextBin. Run with -Install to restore from package-lock.json."
        }

        $nextMode = "dev"
        if ($ProductionFrontend) {
            $buildId = Join-Path $NextBuildDirectory "BUILD_ID"
            if (-not (Test-Path -LiteralPath $buildId)) {
                throw "Frontend production build missing ($NextBuildDirectory\BUILD_ID). Run 'npm.cmd run build' inside Frontend\ first, or omit -ProductionFrontend."
            }
            $nextMode = "start"
        } else {
            $devLockPath = Join-Path $NextBuildDirectory "dev\lock"
            if (Test-Path -LiteralPath $devLockPath) {
                throw "Frontend Next.js dev lock is held by an existing 'next dev' process. Reuse the running dev server or pass -ProductionFrontend to start a parallel instance on port $FrontendPort."
            }
        }

        $frontendEnvOverrides = @{
            "NEXT_PUBLIC_API_URL" = "http://localhost:$BackendPort"
            "BACKEND_INTERNAL_URL" = "http://127.0.0.1:$BackendPort"
            "PORT" = "$FrontendPort"
        }

        $nextBinQuoted = '"{0}"' -f $nextBin
        $launchedFrontendProc = Invoke-WithEnvOverrides -EnvVars $frontendEnvOverrides -Action {
            Start-Process -FilePath $nodeCmd.Source `
                -ArgumentList @($nextBinQuoted, $nextMode, "-H", "127.0.0.1", "-p", "$FrontendPort") `
                -WorkingDirectory $FrontendDir `
                -WindowStyle Hidden `
                -RedirectStandardOutput $FrontendOutLog `
                -RedirectStandardError $FrontendErrLog `
                -PassThru
        }
        Start-Sleep -Milliseconds 400
        $fFp = Get-ProcessFingerprint -TargetPid $launchedFrontendProc.Id
        $stateObj.frontend = [ordered]@{
            pid = $launchedFrontendProc.Id
            matchToken = "next"
            creationDate = if ($fFp) { $fFp.CreationDate } else { "" }
            outLog = $FrontendOutLog
            errLog = $FrontendErrLog
            mode = $nextMode
        }
        Write-Host ("[START] Frontend ($nextMode) PID {0} launching on {1}..." -f $launchedFrontendProc.Id, $frontendUrl) -ForegroundColor Cyan

        if (-not (Wait-ForHealthyService -Label "Frontend" -Url "$frontendUrl/api/health" -ExpectedService "quresight-frontend" -ProcessObj $launchedFrontendProc -ErrLogPath $FrontendErrLog -TimeoutSec $HealthTimeoutSec)) {
            throw "Frontend health check failed."
        }
    }

    if ($stateObj.backend -or $stateObj.frontend) {
        Save-StateFile $stateObj
    }

    Write-Section "QureSight Local Stack Ready"
    Write-Host ("Backend API : {0}  (Swagger: {0}/docs | Health: {0}/health)" -f $backendUrl) -ForegroundColor Green
    Write-Host ("Frontend UI : {0}  (Health: {0}/api/health)" -f $frontendUrl) -ForegroundColor Green
    if ($stateObj.backend -or $stateObj.frontend) {
        Write-Host ("Managed state: {0}" -f $StateFile) -ForegroundColor DarkGray
        Write-Host ("Backend logs : {0} | {1}" -f $BackendOutLog, $BackendErrLog) -ForegroundColor DarkGray
        Write-Host ("Frontend logs: {0} | {1}" -f $FrontendOutLog, $FrontendErrLog) -ForegroundColor DarkGray
        if ($BackendPort -eq 8000 -and $FrontendPort -eq 3000) {
            Write-Host "Stop command : powershell.exe -ExecutionPolicy Bypass -File .\scripts\start-local.ps1 -Stop" -ForegroundColor Cyan
        } else {
            Write-Host ("Stop command : powershell.exe -ExecutionPolicy Bypass -File .\scripts\start-local.ps1 -BackendPort {0} -FrontendPort {1} -Stop" -f $BackendPort, $FrontendPort) -ForegroundColor Cyan
        }
    } else {
        Write-Host "Reused already-running healthy services; no new processes were launched or adopted." -ForegroundColor DarkGray
    }
    exit 0
} catch {
    Write-Host "`n[ERROR] $($_.Exception.Message)" -ForegroundColor Red
    # Clean up ONLY processes spawned during this failed invocation
    if ($launchedFrontendProc) {
        Stop-OwnedProcessTree -RootPid $launchedFrontendProc.Id -ExpectedToken "next" -ExpectedCreationDate ($(if ($stateObj.frontend) { [string]$stateObj.frontend.creationDate } else { "" })) -Label "Frontend (rollback)"
    }
    if ($launchedBackendProc) {
        Stop-OwnedProcessTree -RootPid $launchedBackendProc.Id -ExpectedToken "uvicorn" -ExpectedCreationDate ($(if ($stateObj.backend) { [string]$stateObj.backend.creationDate } else { "" })) -Label "Backend (rollback)"
    }
    exit 1
}
