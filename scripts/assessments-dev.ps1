param(
    [Parameter(Mandatory = $true)]
    [ValidateSet("api", "web", "verify")]
    [string]$Mode
)

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot

# ==========================================
# FRONTEND
# ==========================================

if ($Mode -eq "web") {

    Set-Location -LiteralPath (Join-Path $root "apps\web")

    $env:NODE_ENV = "development"
    $env:API_INTERNAL_URL = "http://127.0.0.1:4001"

    Write-Host ""
    Write-Host "=========================================="
    Write-Host " FRONTEND EVALUACIONES DEV"
    Write-Host " http://127.0.0.1:3002"
    Write-Host "=========================================="
    Write-Host ""

    pnpm dev --hostname 127.0.0.1 --port 3002

    exit $LASTEXITCODE
}

# ==========================================
# BACKEND
# ==========================================

Set-Location -LiteralPath (Join-Path $root "apps\api")

if (-not (Test-Path ".\src\assessments-dev.ts")) {
    throw "DEV_ENTRYPOINT_NOT_FOUND"
}

$securePassword = Read-Host `
    "Contrasena de PostgreSQL evaluaciones dev" `
    -AsSecureString

try {

    $password = [System.Net.NetworkCredential]::new(
        "",
        $securePassword
    ).Password

    if ([string]::IsNullOrEmpty($password)) {
        throw "DEV_DATABASE_PASSWORD_REQUIRED"
    }

    $encodedPassword = [System.Uri]::EscapeDataString(
        $password
    )

    $env:ASSESSMENTS_DEV_DATABASE_URL = "postgresql://kaqchikel_evaluaciones_dev_app:${encodedPassword}@localhost:5433/kaqchikel_evaluaciones_dev"

    $env:DATABASE_URL = $env:ASSESSMENTS_DEV_DATABASE_URL

}
finally {

    $securePassword.Dispose()

    Remove-Variable password, encodedPassword, securePassword `
        -ErrorAction SilentlyContinue
}

# ==========================================
# ENTORNO AISLADO
# ==========================================

$env:NODE_ENV = "development"

$env:OFFICIAL_ASSESSMENTS_ENABLED = "true"

$env:ASSESSMENTS_DEV_MODE = "local-functional"

$env:PORT = "4001"

$env:WEB_ORIGIN = "http://127.0.0.1:3002"

$env:APP_URL = "http://127.0.0.1:3002"

$env:MAIL_MODE = "log"

$env:S3_ENDPOINT = "http://127.0.0.1:1"

$env:S3_ACCESS_KEY = "evaluaciones-dev-disabled"

$env:S3_SECRET_KEY = "evaluaciones-dev-disabled"

$env:S3_BUCKET = "evaluaciones-dev-disabled"

$env:DOTENV_CONFIG_PATH = Join-Path `
    (Get-Location).Path `
    (".cache\no-dotenv-" + [guid]::NewGuid())

$env:DOTENV_CONFIG_OVERRIDE = "false"

$env:PGOPTIONS = "-c default_transaction_read_only=off"

Remove-Item Env:OFFICIAL_TEST_ENV `
    -ErrorAction SilentlyContinue

Remove-Item Env:OFFICIAL_TEST_DATABASE_URL `
    -ErrorAction SilentlyContinue

# ==========================================
# VERIFICACION
# ==========================================

if ($Mode -eq "verify") {

    pnpm exec tsx src/assessments-dev.ts verify

    exit $LASTEXITCODE
}

# ==========================================
# ARRANQUE API
# ==========================================

Write-Host ""
Write-Host "=========================================="
Write-Host " BACKEND EVALUACIONES DEV"
Write-Host " http://127.0.0.1:4001"
Write-Host "=========================================="
Write-Host ""

pnpm exec tsx src/assessments-dev.ts serve

exit $LASTEXITCODE