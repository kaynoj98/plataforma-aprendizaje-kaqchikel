# Integración real de publicación, versionamiento y archivado — C3/C4/C5

Suite de integración contra PostgreSQL para publicación y versionamiento
administrativo. Conserva C3 y añade el modo C4: V2 se crea mediante
POST /api/v1/admin/assessments/:id/versions, con autenticación y repositorio reales.
En C3, V2 sigue siendo una fixture controlada. Contrato completo en
[C4.md](../../src/modules/assessments/C4.md).

C5 añade el archivado y la conservación académica con fixtures propias. Está
preparado; su integración real NO se ha ejecutado en C5.7. Alcance e inventario:
[C5.md](../../src/modules/assessments/C5.md#c57-preparada-ejecución-postgresql-pendiente-del-propietario).

## Archivos

| Archivo                | Responsabilidad                                                |
| ---------------------- | -------------------------------------------------------------- |
| authorization.ts       | Autorización explícita y preflight                             |
| database.ts            | Transacciones verificadas y observación independiente          |
| fixtures.ts            | Contenido académico sintético                                  |
| execution.ts           | Reserva, manifiesto y cierre de ejecución                      |
| scenarios.ts           | Publicación, clonación C4, rollback y concurrencia             |
| publish.http.ts        | Servidor HTTP, autenticación y coordinación                    |
| setup.ts               | Configuración aislada                                          |
| transaction-control.ts | Intercepción temporal del fallo de auditoría                   |
| reconciliation.ts      | Cierre específico de la primera ejecución fallida C3           |
| archive-preflight.ts   | Preflight manual C5 de solo lectura, sin Prisma/app            |
| archive-academic.ts    | Fixtures académicas propias, probes con rollback y cierre USER |
| archive-scenarios.ts   | Archivado, rollback tardío, carreras y preservación            |
| archive-evidence.ts    | Evidencias/inventario obligatorios para cerrar C5              |

## Condiciones de ejecución

- NODE_ENV=test.
- OFFICIAL_TEST_ENV=disposable-development.
- OFFICIAL_TEST_DATABASE_URL configurada y validada.
- Exactamente un modo de autorización, C3, C4 o C5, según la tabla siguiente.
- Ausencia de ejecuciones pendientes.
- PostgreSQL de ensayo con la migración oficial verificada.

La suite no utiliza la base principal como destino alternativo.

| Modo | UUID nuevo (v4)    | Autorización exacta                                                   |
| ---- | ------------------ | --------------------------------------------------------------------- |
| C3   | OFFICIAL_C3_RUN_ID | OFFICIAL_C3_WRITE_AUTHORIZATION=C3_PUBLISH_RETAIN_SYNTHETIC_AND_AUDIT |
| C4   | OFFICIAL_C4_RUN_ID | OFFICIAL_C4_WRITE_AUTHORIZATION=C4_VERSION_RETAIN_SYNTHETIC_AND_AUDIT |
| C5   | OFFICIAL_C5_RUN_ID | OFFICIAL_C5_WRITE_AUTHORIZATION=C5_ARCHIVE_RETAIN_SYNTHETIC_AND_AUDIT |

Incluso la presencia parcial de variables de varios modos se rechaza como
OFFICIAL_PUBLICATION_AMBIGUOUS_AUTHORIZATION. El directorio de una ejecución
anterior no puede reutilizarse.

setup.ts espera el preflight antes de asignar DATABASE_URL e importar Prisma/app.
Verifica el destino localhost:5433/kaqchikel_ensayo_20261119_72a1b2c3,
rol kaqchikel_ensayo_72a1b2c3, identidad PostgreSQL, checksum de la migración
y permisos mediante los controles compartidos. No amplía privilegios.
La configuración impide cargar .env, habilita el módulo solo en ese proceso
y deja Garage/S3 apuntando a un destino inerte.

vitest.official-publish.config.ts selecciona un archivo, un worker,
fileParallelism=false, retry=0 y bail=1. La suite usa HTTP loopback y dos
sesiones sintéticas propias; no usa cuentas o pestañas personales.

## Ejecución

```powershell
pnpm --filter @kaqchikel/api test:official:publish-real
```

Este comando requiere configurar previamente las condiciones de autorización.

### Reproducción futura de C4

No ejecutar durante C4.8: la integración ya fue aprobada. El procedimiento
siguiente requiere una autorización nueva para escribir fixtures de ensayo.
Desde la raíz, en una sesión PowerShell donde la URL segura ya esté disponible:

```powershell
if (-not $env:OFFICIAL_TEST_DATABASE_URL) { throw 'Falta la configuración segura de ensayo.' }
if ($null -ne $env:OFFICIAL_C3_RUN_ID -or $null -ne $env:OFFICIAL_C3_WRITE_AUTHORIZATION) {
    throw 'Hay autorización C3 presente; revisar el entorno antes de continuar.'
}
if ($null -ne $env:OFFICIAL_C4_RUN_ID -or $null -ne $env:OFFICIAL_C4_WRITE_AUTHORIZATION) {
    throw 'Hay autorización C4 previa; conciliar antes de reservar otra ejecución.'
}
$env:NODE_ENV = 'test'
$env:OFFICIAL_TEST_ENV = 'disposable-development'
$env:OFFICIAL_C4_RUN_ID = [guid]::NewGuid().ToString()
$env:OFFICIAL_C4_WRITE_AUTHORIZATION = 'C4_VERSION_RETAIN_SYNTHETIC_AND_AUDIT'
try {
    pnpm --filter @kaqchikel/api test:official:publish-real
    if ($LASTEXITCODE -ne 0) { throw 'Revisar el manifiesto; no reintentar.' }
} finally {
    Remove-Item Env:OFFICIAL_C4_RUN_ID -ErrorAction SilentlyContinue
    Remove-Item Env:OFFICIAL_C4_WRITE_AUTHORIZATION -ErrorAction SilentlyContinue
}
```

No mostrar la URL, copiar secretos al chat ni cargar DATABASE_URL como alternativa.
Una discrepancia de identidad exige diagnóstico: no editar el validador para
sortearla. Eliminar variables de autorización al salir no elimina las evidencias
ni libera bloqueos de una ejecución fallida.

Después de una ejecución autorizada, revisar el UUID del manifiesto, modo C4,
fase terminal, inventarios y flags de integridad. No concluir el cierre a partir
del contador de tests solamente.

## Evidencias

Los manifiestos se almacenan en:

`.cache/official-draft/<runId>/manifest.json`

El directorio es compartido con B3 para impedir ejecuciones incompatibles y mantener el control de reconciliación.

Una ejecución satisfactoria debe finalizar en retained-and-verified.

Una ejecución fallida requiere diagnóstico y reconciliación antes de iniciar otra.

No se permiten reintentos automáticos, eliminación manual de bloqueos ni reutilización de UUID.

Para C4, execution.ts exige además evidencias de fallo tardío de auditoría,
rollback completo, configuración conservada, UUID independientes, rúbricas
remapeadas, contenido histórico intacto, auditoría correcta, carrera 201/409 y
los tres rechazos HTTP propios de C4 con dominio esperado. Comprueba el incremento
exacto de filas propias y la igualdad del inventario histórico antes de liberar
active-run.lock. La finalización deshabilita el usuario sintético y revoca sus
sesiones; conserva sus filas, contenido y auditorías para revisión.

Ante un fallo, conservar manifiesto y bloqueos; diagnosticar localmente la fase y
los UUID confirmados frente a los planeados. Una conciliación en PostgreSQL
requiere autorización separada, empieza por lecturas del destino verificado y
compara inventarios. No ejecutar automáticamente reconciliation.ts de la primera
ejecución C3 contra un UUID C4.

## Resultados de referencia

Primera ejecución:

- UUID: 3b9b7d5a-a5ba-4076-aec4-0c0137fe4298.
- Resultado: fallida, reconciliada y retenida.
- Registros retenidos: 16.
- Credenciales recuperadas y deshabilitadas.
- Integridad histórica verificada.

Segunda ejecución:

- UUID: 2f28af8e-c2d8-4681-a7fe-39560c18662e.
- Resultado: retained-and-verified.
- Registros retenidos: 27.
- Versiones selladas: 2.
- Revisión final: 6.
- Auditorías de publicación: 2.
- Rollback, concurrencia, inmutabilidad e integridad histórica aprobados.

## Seguridad

No incluir contraseñas, tokens, URLs de conexión con credenciales ni manifiestos locales en el repositorio Git.

El interceptor de auditoría se utiliza exclusivamente en pruebas y conserva las transacciones reales de PostgreSQL.

La suite no debe habilitarse en producción.

## Resultado C4 y cierre documental

Ejecución real del propietario: 4d3f3bf0-0c54-4d68-9907-ebd7f06b5120.
Preflight C4_PREFLIGHT_OK, salida 0, 1/1; escenario 11.097 s, Vitest 13.97 s.
Manifiesto revisado localmente en C4.8: retained-and-verified, execution-mode C4,
rollback/persistence/raceVerified/credentialsDisabled verdaderos.

Se conservaron 28 filas propias: usuario (1), curso (1), nivel (1), unidad (1),
sesiones (2), evaluación (1), versiones (2), auditorías (7), preguntas (4)
y opciones (8). Revisión final 7 y dos versiones selladas según la ejecución
comunicada. Los inventarios y el contenido histórico permanecieron intactos.
Los fallos tardíos de auditoría de publicación y versionamiento fueron revertidos.

Carreras aprobadas: edición/publicación 200/409, versiones 201/409 y publicación
V2 200/409, con ambos solicitantes esperando observados en cada escenario.
La copia inicial conservó configuración, Unicode y contenido, generó nuevos UUID
y remapeó las rúbricas (dos preguntas, cuatro opciones).

C4.8 ejecutó únicamente ambos typechecks y las suites sin PostgreSQL:
test:official:version (510/510) y test:official:draft-unit (48/48).
El total histórico de 559 incluye una integración real previa; no se volvió a
ejecutar test:official:publish-real. Las pruebas unitarias no sustituyen las
garantías transaccionales verificadas en esa integración.

Limitación de diagnóstico: algunos mensajes, fases y códigos compartidos aún
dicen C3 (incluido stage: C3). No indican que C4 se haya omitido; el manifiesto
registra execution-mode: C4 y exige sus evidencias específicas. No se cambia
el código funcional por esta diferencia de nomenclatura.

## C5.7 — Ejecución manual única por el propietario

**Preparación terminada; integración real pendiente.** Revisar primero
[C5.md](../../src/modules/assessments/C5.md). Los siguientes comandos NO se
ejecutaron durante la preparación. Únicamente el preflight es de solo lectura;
el comando publish-real con modo C5 escribe y conserva las fixtures descritas.

### 1. Preparar el proceso y ejecutar solo el preflight

Desde PowerShell, con OFFICIAL_TEST_DATABASE_URL ya configurada de forma segura.
No mostrarla, copiar contraseñas al chat ni cargar .env o DATABASE_URL como
alternativa. No ejecutar otras suites ni procesos que escriban en ensayo.

```powershell
Set-Location 'C:\Users\kayno\Desktop\Proyecto Practica Profesional MINEDUC\plataforma-kaqchikel'
if (-not $env:OFFICIAL_TEST_DATABASE_URL) { throw 'Falta configuración segura de ensayo.' }
foreach ($mode in @('C3','C4','C5')) {
    foreach ($suffix in @('RUN_ID','WRITE_AUTHORIZATION')) {
        if (Test-Path ("Env:OFFICIAL_{0}_{1}" -f $mode,$suffix)) {
            throw 'Existe autorización previa; revisar antes de reservar C5.'
        }
    }
}
$c5Root = Join-Path (Get-Location) 'apps\api\.cache\official-draft'
$c5Locks = @(
    (Join-Path $c5Root 'active-run.lock'),
    (Join-Path $c5Root 'closure-in-progress'),
    ($c5Root + '.closure-in-progress'),
    ($c5Root + '.maintenance.lock')
)
if (@($c5Locks | Where-Object { Test-Path -LiteralPath $_ }).Count -ne 0) {
    throw 'Bloqueo pendiente: no borrar ni ejecutar.'
}
$env:NODE_ENV = 'test'
$env:OFFICIAL_TEST_ENV = 'disposable-development'
$c5RunId = [guid]::NewGuid().ToString()
$env:OFFICIAL_C5_RUN_ID = $c5RunId
$env:OFFICIAL_C5_WRITE_AUTHORIZATION = 'C5_ARCHIVE_RETAIN_SYNTHETIC_AND_AUDIT'
pnpm --filter @kaqchikel/api test:official:archive-preflight
if ($LASTEXITCODE -ne 0) { throw 'Preflight fallido: detenerse, no ejecutar integración.' }
```

Esperado: C5_PREFLIGHT_OK, salida 0. Este comando comprueba autorización exclusiva,
destino/rol/identidad/migración y permisos usando conexiones READ ONLY. No
reserva manifiesto ni crea fixtures. La reserva posterior vuelve a comprobar
también todos los diarios anteriores; el preflight no equivale a conciliarlos.

C5 requiere adicionalmente INSERT en enrollments, assessment_attempts,
assessment_responses, assessment_submissions, assessment_item_results y
assessment_grade_reviews; UPDATE en assessment_attempts; UPDATE sobre alguna
columna de enrollments y assessment_submissions para los bloqueos FOR SHARE/UPDATE
que realizan los triggers. No se actualizan estas últimas dos tablas. SELECT público y
los permisos previos de C3/C4 siguen siendo obligatorios. No hay GRANT automático.
Un fallo de permisos exige revisión separada, no cambiar controles para continuar.

### 2. Ejecutar UNA vez, en la misma sesión y tras revisar el preflight

```powershell
if (-not $c5RunId -or $env:OFFICIAL_C5_RUN_ID -ne $c5RunId) {
    throw 'La reserva local C5 no coincide.'
}
try {
    pnpm --filter @kaqchikel/api test:official:publish-real
    if ($LASTEXITCODE -ne 0) { throw 'C5 falló. Conservar manifiesto y bloqueos; NO reintentar.' }
} finally {
    Remove-Item Env:OFFICIAL_C5_RUN_ID -ErrorAction SilentlyContinue
    Remove-Item Env:OFFICIAL_C5_WRITE_AUTHORIZATION -ErrorAction SilentlyContinue
}
```

Se reutilizan Vitest, servidor loopback efímero, Express/Prisma reales,
autenticación con dos sesiones ADMIN propias y los controles transaccionales
anteriores. retry=0, un archivo y un worker. No iniciar servidores públicos.
No usar cuentas, cursos ni evaluaciones previas. Si se cancela después del
preflight, retirar solo las dos variables C5 de autorización de la sesión;
no eliminar directorios ni evidencias.

### 3. Revisar el manifiesto local sin acceder a PostgreSQL

Ejecutar después de que el proceso anterior termine, conservando c5RunId.
Este bloque solo lee el manifiesto nuevo y muestra datos sanitizados.

```powershell
if (-not $c5RunId -or $c5RunId -notmatch '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$') {
    throw 'Falta UUID v4 de la ejecución C5; no seleccionar otro automáticamente.'
}
$c5Root = Join-Path (Get-Location) 'apps\api\.cache\official-draft'
$c5ManifestPath = Join-Path (Join-Path $c5Root $c5RunId) 'manifest.json'
if (-not (Test-Path -LiteralPath $c5ManifestPath)) {
    throw 'Sin manifiesto: revisar si falló el preflight o la reserva. No reintentar.'
}
$c5Manifest = Get-Content -LiteralPath $c5ManifestPath -Raw | ConvertFrom-Json
$c5Mode = @($c5Manifest.diagnostics | Where-Object kind -eq 'execution-mode')
$c5Mixed = @($c5Manifest.diagnostics | Where-Object kind -eq 'c5-mixed-race')
$c5Locks = @(
    (Join-Path $c5Root 'active-run.lock'),
    (Join-Path $c5Root 'closure-in-progress'),
    ($c5Root + '.closure-in-progress'),
    ($c5Root + '.maintenance.lock')
)
$c5LocksPresent = @($c5Locks | Where-Object { Test-Path -LiteralPath $_ }).Count
[pscustomobject]@{
    RunId = $c5Manifest.runId
    Phase = $c5Manifest.phase
    Mode = ($c5Mode | Select-Object -ExpandProperty mode)
    Rollback = $c5Manifest.rollback
    Persistence = $c5Manifest.persistence
    RaceVerified = $c5Manifest.raceVerified
    CredentialsDisabled = $c5Manifest.credentialsDisabled
    LocksPresent = $c5LocksPresent
}
if ($c5Manifest.runId -ne $c5RunId -or $c5Mode.Count -ne 1 -or
    $c5Mode[0].mode -ne 'C5' -or $c5Manifest.phase -ne 'retained-and-verified' -or
    $c5LocksPresent -ne 0 -or $c5Manifest.failure -or
    $c5Manifest.rollback -ne $true -or $c5Manifest.persistence -ne $true -or
    $c5Manifest.raceVerified -ne $true -or $c5Manifest.credentialsDisabled -ne $true -or
    $c5Mixed.Count -ne 1 -or $c5Mixed[0].editWon -isnot [bool]) {
    throw 'Cierre incompleto: conservar todo y solicitar conciliación.'
}
$c5Expected = @{
    users=3; sessions=2; courses=1; course_levels=1; course_units=1; enrollments=2
    assessments=2; assessment_versions=4; assessment_questions=4; assessment_options=8
    audit_logs=10; assessment_attempts=2; assessment_responses=2
    assessment_submissions=1; assessment_item_results=1; assessment_grade_reviews=1
}
if ($c5Mixed[0].editWon) { $c5Expected.audit_logs = 11 }
foreach ($table in $c5Expected.Keys) {
    $keys = @($c5Manifest.owned.$table)
    if ($keys.Count -ne $c5Expected[$table] -or
        @($keys | Select-Object -Unique).Count -ne $keys.Count) {
        throw "Inventario propio incorrecto: $table"
    }
}
foreach ($entry in $c5Manifest.owned.PSObject.Properties) {
    if (-not $c5Expected.ContainsKey($entry.Name) -and @($entry.Value).Count -ne 0) {
        throw 'Hay claves propias de una tabla inesperada.'
    }
}
if (-not $c5Manifest.baseline -or -not $c5Manifest.final -or -not $c5Manifest.historyAfter) {
    throw 'Faltan inventarios obligatorios.'
}
$c5Tables = @($c5Manifest.baseline.PSObject.Properties.Name | Sort-Object)
foreach ($inventory in @($c5Manifest.final, $c5Manifest.historyAfter)) {
    if ((@($inventory.PSObject.Properties.Name | Sort-Object) -join ',') -ne ($c5Tables -join ',')) {
        throw 'Cambió el conjunto de tablas.'
    }
}
foreach ($table in $c5Tables) {
    $before = $c5Manifest.baseline.$table
    $history = $c5Manifest.historyAfter.$table
    if ($before.count -ne $history.count -or $before.hash -cne $history.hash) {
        throw "Diferencia histórica: $table"
    }
    $delta = 0
    if ($c5Expected.ContainsKey($table)) { $delta = $c5Expected[$table] }
    if ($c5Manifest.final.$table.count -ne ($before.count + $delta)) {
        throw "Delta incorrecto: $table"
    }
}
$c5Required = @(
    'c5-archive-primary','c5-archive-secondary','c5-rollback','c5-post-rollback',
    'c5-double-race','c5-mixed-race','c5-academic-preserved','c5-start-positive',
    'c5-start-rejected','c5-negatives','c5-read-contracts','c5-students-disabled'
)
foreach ($kind in $c5Required) {
    $items = @($c5Manifest.diagnostics | Where-Object kind -eq $kind)
    if ($items.Count -ne 1 -or $items[0].ok -ne $true) { throw "Falta evidencia: $kind" }
}
$c5Manifest.owned.PSObject.Properties |
    Sort-Object Name |
    ForEach-Object { [pscustomobject]@{ Table=$_.Name; Retained=@($_.Value).Count } }
'C5_MANIFEST_COUNTS_AND_HISTORY_OK'
```

Esperado: modo C5, retained-and-verified, cuatro flags verdaderos, cero bloqueos,
45 filas (archivo gana carrera mixta) o 46 (edición gana). El guard de ejecución
comprueba además campos específicos de cada evidencia, negativos con HTTP/dominio,
ambos bloqueados y correspondencia del ganador; no basta con un ok genérico.

Los registros permanecen: 3 usuarios DISABLED, 2 sesiones revocadas, 2 evaluaciones
ARCHIVED, 4 versiones (2 selladas + 2 borradores), 2 intentos (OPEN/SUBMITTED),
2 respuestas y 1 entrega/resultado/rectificación. Revisiones finales 5 y 5/6.
Se conservan todas las filas anteriores, incluidas B1 y las seis modalidades
formativas, mediante comparación global de conteos/huellas excluyendo únicamente
las claves propias registradas.

### Fallos y límites

No reintentar automáticamente ni ejecutar la suite de nuevo para "limpiar".
Conservar datos, manifiesto y active-run.lock; maintenance.lock normalmente se
libera al salir del proceso y su ausencia no demuestra éxito. Si hay interrupción
puede quedar también ese lock. No borrar ninguno manualmente.

Distinguir IDs planeados (fase c5-before-academic-fixtures) de confirmados
(c5-academic-fixtures-confirmed). El guard exige persistencia exacta para cerrar.
El cierre intenta deshabilitar las credenciales propias incluso tras un fallo;
no asumir que lo consiguió si falta credentialsDisabled o c5-students-disabled.
Se excluye acceso a sesiones estudiantiles inesperadas para no modificarlas.

Conciliación futura: diagnóstico local primero; lecturas SQL con identidad y
autorización separadas después. No aplicar reconciliation.ts/repair de ejecuciones
históricas a C5 ni ampliar permisos por iniciativa del ejecutor. Nunca corregir
el inventario modificando filas anteriores. No publicar manifiestos completos,
rúbricas, payloads académicos, cookies, contraseñas ni hashes de contraseñas.

LessonProgress no tiene fixture propia nueva: se compara su inventario global,
sin atribuirle cobertura positiva si no contiene filas. No se verifica continuidad
HTTP estudiantil ni multimedia Garage/S3. Los probes SQL se revierten siempre.
El único fallo inducido es la colisión de auditoría propia dentro de una
transacción que debe revertirse. Nada se elimina al concluir C5.

## Resultado real C5 — Integración aprobada

- Fecha: 30 de noviembre de 2026.
- UUID: a51d9d33-fb9c-437b-be08-219456e3093c.
- Preflight: C5_PREFLIGHT_OK.
- Vitest: 1/1 aprobada.
- Código de salida: 0.
- Duración del escenario: 9.723 segundos.
- Duración total: 12.55 segundos.
- Manifiesto: retained-and-verified.
- Registros sintéticos retenidos: 45.
- Auditorías retenidas: 10.
- Carrera mixta: archivado ganador, editWon=false.
- Rollback, persistencia, concurrencia y conservación académica verificados.
- Rechazo de nuevos intentos: SQLSTATE 23514.
- Integridad histórica: 38 tablas sin diferencias.
- Credenciales sintéticas desactivadas.
- Bloqueos y autorizaciones pendientes: ninguno.

La integración C5 fue aprobada en su primera ejecución real. No requiere reconciliación ni repetición para el cierre documental.

Consultar C5.md para las evidencias detalladas y las limitaciones de cobertura.
