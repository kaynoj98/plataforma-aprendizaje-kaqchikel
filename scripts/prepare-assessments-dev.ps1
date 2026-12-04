$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$apiRoot = Join-Path $root "apps\api"

$originalName = "20261119090000_add_official_assessments"
$devName = "20261119090001_add_official_assessments_dev"

$expectedOriginalHash = "C1B9C3218D1481CD4CD162B852B874B37261E1652A9C02CED5013F72F25E13BC"

$expectedDevHash = "E2C0027912E4B286E1B4E4656C91BCF098C8E312E33AB4F21079D4F4B94E564A"

$source = Join-Path $apiRoot `
    "prisma\official-migrations\$originalName\migration.sql"

# ==========================================
# VALIDAR MIGRACION ORIGINAL
# ==========================================

$originalHash = (
    Get-FileHash -LiteralPath $source -Algorithm SHA256
).Hash

if ($originalHash -cne $expectedOriginalHash) {
    throw "DEV_ORIGINAL_CHECKSUM_MISMATCH"
}

$utf8 = [System.Text.UTF8Encoding]::new($false, $true)

$originalSql = [System.IO.File]::ReadAllText(
    $source,
    $utf8
)

$start = $originalSql.IndexOf(
    'DO $$ BEGIN',
    [System.StringComparison]::Ordinal
)

$end = $originalSql.IndexOf(
    '-- CreateEnum',
    [System.StringComparison]::Ordinal
)

if ($start -lt 0 -or $end -le $start) {
    throw "DEV_ORIGINAL_GUARD_NOT_FOUND"
}

# ==========================================
# GENERAR PROTECCION DE DESARROLLO
# ==========================================

$guard = @'
DO $$ BEGIN
 IF current_database() <> 'kaqchikel_evaluaciones_dev'
 OR current_user <> 'kaqchikel_evaluaciones_dev_app'
 OR session_user <> 'kaqchikel_evaluaciones_dev_app' THEN
   RAISE EXCEPTION 'Destino de desarrollo no autorizado';
 END IF;

 PERFORM set_config(
   'kaqchikel.official_ddl_transaction',
   txid_current()::text,
   true
 );
END $$;
'@

$devSql =
    $originalSql.Substring(0, $start) +
    ($guard -replace "`r`n", "`n").TrimEnd() +
    "`n" +
    $originalSql.Substring($end)

# ==========================================
# PREPARAR DIRECTORIO TEMPORAL
# ==========================================

$regularPath = Join-Path $apiRoot "prisma\migrations"

$regular = @(
    Get-ChildItem -LiteralPath $regularPath -Directory
)

if ($regular.Count -ne 16) {
    throw "DEV_UNEXPECTED_BASE_MIGRATION_COUNT"
}

$work = Join-Path $apiRoot (
    ".cache\f1-reproducible-" +
    [guid]::NewGuid().ToString()
)

$target = Join-Path $work "migrations"

New-Item -ItemType Directory -Path $target -Force |
    Out-Null

# ==========================================
# COPIAR HISTORIAL BASE
# ==========================================

foreach ($migration in $regular) {

    Copy-Item `
        -LiteralPath $migration.FullName `
        -Destination $target `
        -Recurse

    $sourceSql = Join-Path `
        $migration.FullName "migration.sql"

    $destinationSql = Join-Path `
        $target "$($migration.Name)\migration.sql"

    $sourceHash = (
        Get-FileHash -LiteralPath $sourceSql -Algorithm SHA256
    ).Hash

    $destinationHash = (
        Get-FileHash -LiteralPath $destinationSql -Algorithm SHA256
    ).Hash

    if ($sourceHash -cne $destinationHash) {
        throw "DEV_BASE_MIGRATION_CHANGED"
    }
}

Copy-Item `
    -LiteralPath (Join-Path $regularPath "migration_lock.toml") `
    -Destination $target

# ==========================================
# GUARDAR MIGRACION DERIVADA
# ==========================================

$devFolder = Join-Path $target $devName

New-Item -ItemType Directory -Path $devFolder |
    Out-Null

$derived = Join-Path $devFolder "migration.sql"

[System.IO.File]::WriteAllText(
    $derived,
    $devSql,
    $utf8
)

$devHash = (
    Get-FileHash -LiteralPath $derived -Algorithm SHA256
).Hash

if ($devHash -cne $expectedDevHash) {
    throw "DEV_DERIVED_CHECKSUM_MISMATCH"
}

# ==========================================
# CONFIGURACION TEMPORAL PRISMA
# ==========================================

$config = @'
import { defineConfig, env } from "prisma/config";

export default defineConfig({
  schema: "../../prisma/schema.prisma",

  migrations: {
    path: "./migrations",
  },

  datasource: {
    url: env("ASSESSMENTS_DEV_DATABASE_URL"),
  },
});
'@

$configPath = Join-Path $work "prisma.config.ts"

[System.IO.File]::WriteAllText(
    $configPath,
    $config,
    $utf8
)

# ==========================================
# RESULTADOS
# ==========================================

Write-Host ""
Write-Host "DEV_ORIGINAL_CHECKSUM_OK"
Write-Host "DEV_DERIVED_CHECKSUM_OK"
Write-Host "DEV_BASE_MIGRATIONS_OK"
Write-Host "DEV_MIGRATION_PREPARATION_OK"
Write-Host ""
Write-Host "Migraciones: 17"
Write-Host "Original SHA256: $originalHash"
Write-Host "Derived SHA256:  $devHash"
Write-Host ""
Write-Host "Directorio: $work"
Write-Host "Configuracion: $configPath"
Write-Host "Migracion: $derived"
