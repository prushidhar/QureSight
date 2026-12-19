# Single command to run QureSight backend tests with coverage, i18n parity check,
# R5 unit tests, TypeScript check, and optional headless Chrome E2E + axe-core scan.
# Usage:
#   .\scripts\run-tests.ps1
#   .\scripts\run-tests.ps1 -IncludeE2E

param(
    [switch]$IncludeE2E
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")

Write-Host "=== [1/4] Backend pytest with coverage (app + models_v1) ===" -ForegroundColor Cyan
Push-Location (Join-Path $RepoRoot "Backend")
try {
    & ".\.venv\Scripts\python.exe" -m pytest --cov --cov-config=.coveragerc --cov-report=term-missing:skip-covered --cov-fail-under=60
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
    Pop-Location
}

Write-Host "`n=== [2/4] Frontend i18n key parity check (en / te / hi) ===" -ForegroundColor Cyan
Push-Location (Join-Path $RepoRoot "Frontend")
try {
    npm.cmd run check:i18n
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "`n=== [3/4] Frontend R5 unit tests ===" -ForegroundColor Cyan
    npm.cmd run test:unit
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "`n=== [4/4] Frontend TypeScript check ===" -ForegroundColor Cyan
    npx.cmd tsc --noEmit
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    if ($IncludeE2E) {
        Write-Host "`n=== [Bonus] Headless Chrome 360px + axe-core + R5 E2E ===" -ForegroundColor Cyan
        npm.cmd run test:e2e
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }
} finally {
    Pop-Location
}

Write-Host "`nAll checks completed successfully." -ForegroundColor Green
