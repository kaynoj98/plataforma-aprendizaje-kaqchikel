# D1 — Integración estudiantil completada y cierre documental D1.8

Estado: **D1.7.4 completada y verificada el 30 de noviembre de 2026** por el
propietario; D1.8 registra sus resultados sin repetir la ejecución. Cualquier
corrida futura requiere autorización específica y control del propietario.
El UUID completado y su autorización no son reutilizables. Este cierre no cambia
producción, frontend, esquema, migraciones, políticas ni el opt-in por defecto.
Contratos y lista de archivos para cierre Git: [D1.md](../../src/modules/assessments/D1.md).

## Resultado real confirmado

- UUID: fa727726-6a88-40f0-a293-802fcda7fa17, sin reintentos.
- Destino: localhost:5433/kaqchikel_ensayo_20261119_72a1b2c3.
- Preflight: D1_PREFLIGHT_OK, salida 0; PostgreSQL 18.4 y kaqchikel-postgres healthy.
- Vitest 3.2.6: tests/official-student/read.student-http.ts, 1 archivo y 1 test
  aprobados, salida 0. Escenario: 22.730 s; duración total: 29.68 s.
- Manifiesto local conservado en
  apps/api/.cache/official-draft/fa727726-6a88-40f0-a293-802fcda7fa17/manifest.json.

| Evidencia | Resultado |
| --- | --- |
| phase | retained-and-verified |
| persistence / credentialsDisabled | true / true |
| rollback / raceVerified | false / no establecido |
| failure | Vacío |
| d1-http | requests=54, ok=true |
| d1-read-only | academicReads=32, sameTransaction=true, isolation=repeatable read, ok=true |
| d1-academic-unchanged | tables=6, authRevocations=3, ok=true |
| d1-credentials-disabled | users=8, sessions=10, ok=true |
| HistoricalTables / HistoricalDifferences | 38 / 0 |
| UnexpectedDeltas | 0 |
| HistoricalIntegrity / ExactInventory | true / true |
| LocksPresent / ActiveD1Authorizations | 0 / 0, comprobados por el propietario |

D1.8 confirmó mediante lectura local del manifiesto sus flags, las cuatro
evidencias, las 38 huellas históricas coincidentes, los deltas y las 98 filas
propias retenidas. No abrió una conexión PostgreSQL ni copió el manifiesto al
repositorio. Los tiempos, preflight y estado de autorizaciones proceden del
informe del propietario. Las credenciales están deshabilitadas; las filas se
conservan, no se eliminaron. rollback=false no es un fallo: D1 no prueba carreras
ni rollback.

Acumulado confirmado: 969/969 en 17 archivos (151 D1 y 818 anteriores),
20 de infraestructura, 47 de fixtures/instrumentación, 23 de ciclo de ejecución
y 1 integración real. Total: **1 059 simuladas distintas + 1 real = 1 060**.
No se ejecutaron todas conjuntamente. Las 54 solicitudes y las 32 verificaciones
transaccionales no son pruebas Vitest independientes. No se repitieron en D1.8.

## Arquitectura

Se conservan authorization/setup/preflight/database y withStudentRun. Se reutilizan
makePlan, journal, assertDelta, sameInventory, withExclusiveMaintenance y los
checked/observe/inventory compartidos. El directorio real permanece
apps/api/.cache/official-draft; las pruebas unitarias usan exclusivamente
directorios temporales kaq-d1-* que ellas mismas crean y eliminan.

- fixtures.ts: plan sin secretos; UUID v4 para todas las entidades y requestId antes
  de cualquier escritura, relaciones verificadas y 98 claves propias exactas.
- prepare.ts: una transacción ReadCommitted crea las fixtures con triggers activos;
  hashToken/generateSecureToken reales para diez sesiones. No invoca login ni
  genera correos. Los tokens existen únicamente en memoria.
- finalization.ts: bloqueo y comprobación de UUID, correo, marcador de usuario,
  userAgent y relaciones antes de modificar credenciales propias; observación
  independiente posterior. Retiene todas las filas académicas.
- read-proof.ts: instrumentación observacional de la transacción real.
- read.student-http.ts: Express completo, autenticación/router/repositorio/Prisma
  reales, Supertest y servidor loopback efímero; solo admite GET a rutas propias.
- execution.ts: conserva la fase original y registra también un fallo secundario
  de finalización; ningún error crudo ni secreto se guarda. La finalización usa
  una copia privada del plan reservado, aunque work altere su copia.
- Las pruebas nuevas de fixtures y ciclo de vida simulan TODO acceso a base y usan
  errores sintéticos. Nunca ejecutan el archivo *.student-http.ts.

## Aislamiento y permisos

OFFICIAL_D1_RUN_ID requiere UUID v4 nuevo y OFFICIAL_D1_WRITE_AUTHORIZATION debe ser
D1_STUDENT_READ_RETAIN_SYNTHETIC. Se rechaza cualquier autorización simultánea de
otra etapa, incluso parcial. NODE_ENV=test y
OFFICIAL_TEST_ENV=disposable-development son obligatorios.

Solo OFFICIAL_TEST_DATABASE_URL: localhost:5433/kaqchikel_ensayo_20261119_72a1b2c3,
rol kaqchikel_ensayo_72a1b2c3. Nunca se usa DATABASE_URL como fallback.
setup espera el preflight antes de configurar DATABASE_URL del proceso e importar
Prisma/app. Comprueba identidad exacta, versión y checksum mediante isolation.ts.
Los valores vigentes del validador son la autoridad: no editarlos para sortear
una discrepancia. Se reutilizan los permisos académicos de C5, incluidos los
permisos UPDATE necesarios para bloqueos de triggers. No se conceden privilegios.

El servidor solo escucha 127.0.0.1 en puerto efímero. Las rutas de login, mutación,
administración, progreso y multimedia quedan fuera de su allowlist. La creación
de sesiones sintéticas es directa, con utilidades de token reales y hashes
persistidos. La validación de cookies/sesiones sí usa producción; esta prueba no
verifica el formulario/login, el envío de Set-Cookie ni el navegador Firefox.

## Inventario reservado: 98 registros, sin ajustes

| Tabla | Filas |
|---|---:|
| users | 8 |
| sessions | 10 |
| courses | 2 |
| course_levels | 3 |
| course_units | 4 |
| enrollments | 4 |
| assessments | 11 |
| assessment_versions | 12 |
| assessment_questions | 12 |
| assessment_options | 24 |
| assessment_attempts | 3 |
| assessment_responses | 2 |
| assessment_submissions | 1 |
| assessment_item_results | 1 |
| assessment_grade_reviews | 1 |

No hay audit_logs, LessonProgress ni medios nuevos: son fixtures SQL/Prisma
técnicas para lecturas, no operaciones administrativas HTTP. Los registros
históricos y todas las demás tablas deben mantener sus conteos/huellas.

Usuarios: ADMIN ACTIVE/OTHER; USER ACTIVE con perfiles STUDENT, TEACHER y OTHER;
USER ACTIVE fuera del curso principal; USER PENDING, BLOCKED y DISABLED.
Cada usuario tiene una sesión; STUDENT tiene además una vencida y otra revocada.
Las cuatro inscripciones son los tres USER activos del curso principal y el
usuario externo en el segundo curso. Ninguna inscripción preexistente se utiliza.

Evaluaciones:
available, future, closed, exhausted, historical, archived, expired, draft,
hiddenLevel, deletedUnit, foreign. Cada versión tiene una pregunta MC completa,
dos opciones y rúbrica; solo historical tiene V1 y V2. No se muestran contenidos
privados en HTTP ni en los reportes.

La evaluación exhausted usa **maxAttempts=1**, permitido por el esquema SQL,
con un intento SUBMITTED, respuesta, recibo 100, resultado y rectificación a 90.
Es una configuración sintética explícita, no un cambio a valores predeterminados
del piloto. Las demás usan dos oportunidades. Un solo intento entregado permite
mantener el inventario acordado de tres intentos.

historical: se sella/publica V1, se crea OPEN con respuesta sobre V1, se
sella/publica V2 y finalmente se archiva el padre. El puntero apunta a V2 y el
intento conserva V1. No se actualiza ninguna versión sellada.

expired: se crea al final de la transacción, con cierre a 15 segundos del reloj
real SQL; se sella, publica, inicia OPEN antes del cierre y archiva. El trigger
asigna started_at/expires_at. Después del commit se consulta el reloj SQL hasta
observar expires_at <= clock_timestamp(), verificando identidad, versión,
inscripción, estado/revisión y ventana temporal. Se usan pausas de máximo 250 ms
calculadas según el tiempo restante; límites de 120 consultas y 30 segundos
monotónicos. No se falsea el reloj, no se cambian fechas selladas y no se actualiza
el intento a EXPIRED: queda OPEN vencido, que debe permanecer oculto.
Si el servidor no logra iniciar antes de su cierre o comprobarlo dentro de los
límites, la corrida falla y exige conciliación; no amplía ventanas ni reintenta.

## Escenarios y evidencia

54 solicitudes GET verificadas en la corrida completada:
- Ambos endpoints: ausente/desconocida/vencida/revocada, tres cuentas inactivas,
  ADMIN rechazado y USER sin inscripción.
- STUDENT, TEACHER/USER y OTHER/USER inscritos aceptados; aislamiento entre cursos.
- AVAILABLE, NOT_YET_OPEN, CLOSED, ATTEMPTS_EXHAUSTED y RESUMABLE.
- DRAFT, archivadas sin OPEN vigente, nivel DRAFT y unidad eliminada ocultos.
- Propiedad del intento y consumo de oportunidades en versiones diferentes.
- Paginación 2/2/1 y página vacía; repetición estable con timestamps iguales y
  desempate por UUID.
- UUID inválido, query extra, page=0 y pageSize=101.
- Contrato exacto de campos, proyección sin preguntas/opciones/rúbricas/payloads,
  calificaciones privadas ni otros usuarios; Cache-Control private, no-store.

32 solicitudes requieren transacción académica. La fachada de pruebas conserva
el cliente real y todos sus resultados. Antes de reenviar el primer query del
repositorio, consulta identidad y current_setting(transaction_read_only /
transaction_isolation) **sobre el mismo tx**, después de que producción ejecute
SET TRANSACTION READ ONLY. Exige on y repeatable read. También verifica las
opciones de la transacción. Cada solicitud debe aportar exactamente una prueba
cuando corresponde, o ninguna si fue rechazada antes del repositorio.
No se presenta una conexión observe independiente como prueba de ese aislamiento.

Las consultas HTTP deben conservar las huellas de attempts/responses/submissions/
item_results/grade_reviews/lesson_progress. validateSession sí debe revocar las
tres sesiones propias de PENDING/BLOCKED/DISABLED; se comprueba ese efecto antes
del cierre. No se confunde con una mutación académica.

Para cerrar retained-and-verified son obligatorias evidencias únicas d1-http
(54), d1-read-only (32, misma transacción), d1-academic-unchanged (6 tablas,
3 revocaciones legítimas) y d1-credentials-disabled (8 usuarios, 10 sesiones);
credentialsDisabled, persistence, inventarios históricos idénticos, delta y
claves propias exactos y ausencia de fallos. rollback permanece false y no se
marca raceVerified. No hay carreras ni pruebas de rollback en D1.

En finally se intentan deshabilitar los ocho usuarios, sustituir sus hashes por
un secreto aleatorio descartado y revocar las diez sesiones. Se comprueba
pertenencia antes de cada grupo de modificaciones. Si aparecen sesiones ajenas,
se falla sin modificarlas. Una preparación revertida puede tener cero filas:
se registra finalización parcial y jamás se declara éxito de escenarios.
Ante fallo se conserva active-run.lock, manifiesto y filas confirmadas. La
liberación de maintenance.lock al terminar el proceso no acredita éxito.

## Procedimiento conservado de D1.7.4: solo para futuras corridas autorizadas

El procedimiento ya fue ejecutado en la corrida documentada arriba. Los comandos
siguientes NO forman parte del cierre D1.8 ni autorizan una repetición. No usar el
UUID completado ni reactivar su autorización. Para una nueva corrida, únicamente
después de revisión y autorización expresa, usar una sesión PowerShell que ya tenga
OFFICIAL_TEST_DATABASE_URL segura. No copiarla al chat, imprimirla ni persistirla.
No ejecutar otra suite ni proceso escritor contra ensayo simultáneamente.

~~~powershell
Set-Location 'C:\Users\kayno\Desktop\Proyecto Practica Profesional MINEDUC\plataforma-kaqchikel'
if (-not $env:OFFICIAL_TEST_DATABASE_URL) { throw 'Falta configuración segura de ensayo.' }
if (@(Get-ChildItem Env: | Where-Object Name -match '^OFFICIAL_.*_(RUN_ID|AUTHORIZATION)$').Count) {
    throw 'Existe autorización previa: revisar y conciliar antes de continuar.'
}
$d1Root = Join-Path (Get-Location) 'apps\api\.cache\official-draft'
$d1Locks = @(
    (Join-Path $d1Root 'active-run.lock'),
    (Join-Path $d1Root 'closure-in-progress'),
    ($d1Root + '.closure-in-progress'),
    ($d1Root + '.maintenance.lock')
)
if (@($d1Locks | Where-Object { Test-Path -LiteralPath $_ }).Count) {
    throw 'Hay bloqueos pendientes. No eliminarlos.'
}
$env:NODE_ENV = 'test'
$env:OFFICIAL_TEST_ENV = 'disposable-development'
$d1RunId = [guid]::NewGuid().ToString()
$env:OFFICIAL_D1_RUN_ID = $d1RunId
$env:OFFICIAL_D1_WRITE_AUTHORIZATION = 'D1_STUDENT_READ_RETAIN_SYNTHETIC'
# Utilizar dependencias instaladas; no permitir una reinstalación implícita.
$env:pnpm_config_verify_deps_before_run = 'false'
pnpm --filter @kaqchikel/api test:official:student-preflight
if ($LASTEXITCODE -ne 0) { throw 'Preflight fallido: detenerse sin ejecutar integración.' }
~~~

Esperado: D1_PREFLIGHT_OK. Este comando solo lee; no crea fixtures ni diarios.
La corrida comprueba de nuevo el preflight, reserva y revisa los diarios previos.

~~~powershell
if (-not $d1RunId -or $env:OFFICIAL_D1_RUN_ID -ne $d1RunId) { throw 'UUID de reserva no coincide.' }
try {
    pnpm --filter @kaqchikel/api test:official:student-real
    if ($LASTEXITCODE -ne 0) { throw 'No reintentar. Revisar manifiesto y conciliar.' }
} finally {
    Remove-Item Env:OFFICIAL_D1_RUN_ID -ErrorAction SilentlyContinue
    Remove-Item Env:OFFICIAL_D1_WRITE_AUTHORIZATION -ErrorAction SilentlyContinue
}
~~~

Revisar localmente, sin imprimir todo el manifiesto:

~~~powershell
$d1File = Join-Path (Join-Path $d1Root $d1RunId) 'manifest.json'
$m = Get-Content -LiteralPath $d1File -Raw | ConvertFrom-Json
$m | Select-Object runId,phase,persistence,credentialsDisabled,rollback,raceVerified,failure
$m.owned.PSObject.Properties | ForEach-Object {
    [pscustomobject]@{Table=$_.Name;Count=@($_.Value).Count}
}
if ($m.runId -ne $d1RunId -or $m.phase -ne 'retained-and-verified' -or
    $m.failure -or $m.persistence -ne $true -or $m.credentialsDisabled -ne $true -or
    $m.rollback -eq $true -or $m.raceVerified -eq $true) { throw 'Cierre incompleto.' }
if (@($d1Locks | Where-Object { Test-Path -LiteralPath $_ }).Count) { throw 'Quedan bloqueos.' }
foreach ($kind in @('d1-http','d1-read-only','d1-academic-unchanged','d1-credentials-disabled')) {
    $e = @($m.diagnostics | Where-Object kind -eq $kind)
    if ($e.Count -ne 1 -or $e[0].ok -ne $true) { throw "Falta evidencia: $kind" }
}
foreach ($p in $m.baseline.PSObject.Properties) {
    $table = $p.Name
    if ($p.Value.count -ne $m.historyAfter.$table.count -or $p.Value.hash -cne $m.historyAfter.$table.hash) {
        throw "Cambio histórico: $table"
    }
    $own = 0
    if ($m.owned.PSObject.Properties.Name -contains $table) { $own = @($m.owned.$table).Count }
    if ($m.final.$table.count -ne $p.Value.count + $own) { throw "Delta incorrecto: $table" }
}
~~~

El ejecutor exige además el inventario y evidencia detallados; no concluir a
partir de un test aprobado solamente. Un fallo, timeout o interrupción requiere
conservar el UUID, el diario y los bloqueos. No repetir, borrar ni reutilizar
reparaciones limitadas a UUID históricos. La conciliación se autoriza por separado,
primero mediante lecturas de identidad y claves exactas del plan.

## Limitaciones

Permisos, fixtures, orden de triggers y ventana de expiración fueron verificados
en la corrida de ensayo documentada. Esto no garantiza el rendimiento de otra
máquina o corrida. El control es acotado y falla de forma cerrada si la máquina
no satisface la ventana; no simula éxito.
Los recibos y rectificaciones son evidencia sintética, no pruebas del futuro
motor de entrega/calificación. LessonProgress se compara globalmente sin crear
una fixture positiva. Multimedia y las operaciones USER de inicio/entrega no
se implementan ni se prueban. La infraestructura no verifica UI/Firefox.

No se busca ninguna credencial, no se editan .env ni permisos PostgreSQL/Docker,
ni se alteran evidencias previas. No hay commit ni push.


## Antecedente: archivos y verificación de la preparación D1.7.2.3–D1.7.3

Este apartado conserva resultados históricos de preparación; no describe
comandos ejecutados nuevamente durante D1.8.

Creados:
- tests/official-student/fixtures.ts
- tests/official-student/prepare.ts
- tests/official-student/finalization.ts
- tests/official-student/read-proof.ts
- tests/official-student/read.student-http.ts
- tests/official-student/README.md
- tests/official-student-fixtures.test.ts
- tests/official-student-lifecycle.test.ts

Modificados: tests/official-student/execution.ts, package.json y
tsconfig.official-tests.json. No se modificaron authorization/setup/preflight/
database ni el archivo de las 20 pruebas previas. No se añadieron dependencias.

Resultados:
- Typecheck API: aprobado.
- Typecheck de pruebas oficiales: aprobado.
- Pruebas simuladas D1: 90/90 (20 existentes, 47 fixtures/propiedad/instrumentación,
  23 ciclo de vida). Son 70 pruebas nuevas; no se repitieron las 969 anteriores.
- ESLint y regresión general no se ejecutaron: esta tarea solo autoriza los
  typechecks y Vitest sobre archivos simulados nuevos/modificados.
- Comparación SHA-256: 32 archivos protegidos idénticos, incluidos schema.prisma,
  migración, app.ts, módulo assessments de producción y los cambios ajenos
  enumerados por el propietario.
- git diff --check, git status --short y git diff --stat no pudieron completarse:
  el entorno devolvió "fatal: this operation must be run in a work tree".
  No se cambió configuración Git. Estado detallado del árbol pendiente de revisión
  local; no se afirma que esté limpio ni se verificó el commit actual.
- pnpm intentó su instalación automática al cambiar package.json y se detuvo por
  EPERM sobre un temporal de la raíz. Las comprobaciones posteriores usaron las
  dependencias ya instaladas, con pnpm_config_verify_deps_before_run=false solo en
  el proceso. No se instalaron dependencias ni se editaron .env.

Comandos conservados de aquella preparación (no ejecutados en D1.8):

~~~powershell
$env:pnpm_config_verify_deps_before_run = 'false'
pnpm --filter @kaqchikel/api typecheck
pnpm --filter @kaqchikel/api typecheck:official-tests
pnpm --filter @kaqchikel/api test:official:student-infra
git diff --check
git status --short
git diff --stat
~~~

Un fallo de escenarios conserva su fase antes de finally. Si también falla la
finalización, ambas incidencias se registran separadamente. Tras un fallo se
intenta capturar final/historyAfter mediante observe: si esa lectura falla,
también se registra sin ocultar el fallo inicial. Esos inventarios de fallo son
evidencia para conciliación, nunca autorización para liberar el bloqueo ni
aceptar deltas parciales. El cierre exitoso sigue exigiendo las 98 filas.

Confirmación: durante la preparación no se realizaron conexiones ni escrituras
PostgreSQL, preflight real, integración real, migraciones, cambios de credenciales
existentes, cambios a evidencias históricas, commit ni push. D1.7.4 estaba pendiente
en aquella preparación; posteriormente fue completada por el propietario y sus
resultados figuran al inicio. D1.8 solo actualiza documentación y prepara la
revisión Git; no reactiva autorizaciones ni inicia D2.
