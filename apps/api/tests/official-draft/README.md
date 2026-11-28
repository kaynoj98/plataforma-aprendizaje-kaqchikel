# B3.1 — Preparación de integración real de borradores

Preparada, NO ejecutada contra PostgreSQL. Requiere autorización posterior.
No cambia código de producción, migraciones ni configuraciones A1/A2/B1.

## Revisión y aislamiento

Inspección B2: READ COMMITTED, actor FOR SHARE -> evaluación FOR UPDATE -> borrador
FOR UPDATE. Los triggers de hijos bloquean la misma versión; omisiones retiran
opciones antes de preguntas, con FK RESTRICT. Solo se escribe el borrador no sellado.
La revisión se compara bajo bloqueo; contenido, revisión y auditoría confirman juntos.
Pesos son cadenas Decimal(9,4), rúbrica objeto JSON privado correctOptionKey UUID.
P2002/P2034 se convierten en 409; otros errores SQL en 500 sanitizado.
No se identificó incompatibilidad estructural por inspección; falta prueba real.

Configuración exclusiva vitest.official-draft.config.ts, retry=0, un worker, escenario
secuencial. Setup exige OFFICIAL_B3_WRITE_AUTHORIZATION y UUID v4 OFFICIAL_B3_RUN_ID,
reutiliza readConfig/verifyDestination de A1 (destino, rol, dirección interna, puerto,
versión, recuperación, privilegios de rol y checksum), y comprueba permisos antes
de inicializar Prisma/Express. OFFICIAL_TEST_DATABASE_URL es obligatoria, sin
fallback a DATABASE_URL. No se lee .env. Servidor en 127.0.0.1 con puerto efímero.

Los auxiliares B1 se adaptaron dentro de official-draft para no cambiar la suite
validada ni compartir su autorización, datos o manifiesto. El preflight A1 sí se
reutiliza directamente. La duplicación acotada deberá mantenerse consistente.

Permisos exigidos (sin GRANT):

| Tablas/recurso                                             | Operaciones                                                                                           |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Todas las tablas públicas                                  | SELECT, sin RLS activo, para huellas completas                                                        |
| users, sessions                                            | INSERT, UPDATE; login y desactivación                                                                 |
| courses, course_levels, course_units                       | INSERT y UPDATE sobre alguna columna para FOR SHARE; no se actualizan                                 |
| assessments, assessment_versions                           | INSERT, UPDATE                                                                                        |
| assessment_questions, assessment_options                   | INSERT, DELETE; retirada solo del borrador propio                                                     |
| audit_logs                                                 | INSERT; nunca UPDATE/DELETE                                                                           |
| pg_stat_activity, pg_blocking_pids, pg_stat_clear_snapshot | Lectura/ejecución para observar las conexiones del mismo rol sin reutilizar snapshots de estadísticas |

## Escenario y datos

Un ADMIN nuevo, dos logins/sesiones/agentes independientes, un curso/nivel/unidad
propios y una evaluación creada por POST B1. Contraseñas/cookies solo en memoria.
Cada fase se registra ANTES de la operación potencialmente ambigua.

1. Preflight, inventario inicial y colisiones; preparar jerarquía y login reales.
2. Negativos B1, rollback controlado B1 y un POST 201; persistencia independiente.
3. PUT inicial: dos preguntas y cuatro opciones, pesos 1.2345 y rúbricas completas.
4. Fixture histórica exclusivamente propia: bloquear evaluación/versión, sellar
   esa versión poblada y establecer el puntero PUBLISHED. No es endpoint de
   publicación ni validación académica del Bloque C. La jerarquía permanece DRAFT.
5. PUT sin borrador -> 409, sin cambios. Crear directamente versión 2 no sellada
   bajo bloqueo de evaluación (índice único admite una sola). No clonar IDs.
6. Referencias a versión 1 -> 400; revisión obsoleta -> 409; Origin ajeno -> 403;
   multimedia -> 400. Inventario idéntico antes/después de cada negativo.
7. PUT de dos preguntas nuevas; retirar una pregunta y opciones omitidas; guardar
   cero preguntas; restaurar una pregunta con una opción. Verificar filas exactas,
   rúbricas, título, decimales, revisión y cada auditoría desde conexión distinta
   REPEATABLE READ READ ONLY con identidad/mode comprobados.
8. Rollback tardío: invocar repositorio (no HTTP/Zod) con fechas invertidas.
   El repositorio ya eliminó opciones/preguntas cuando falla el UPDATE de versión.
   Exigir 23514 y assessment_versions_check; comparar inventario completo antes/
   después, incluyendo revisión, contenido y auditoría. Error distinto no aprueba.
9. Carrera con contenido A/B diferente, dos sesiones y dos solicitudes HTTP.
10. Comprobar huella de versión sellada y su contenido; desactivar cuenta, sustituir
    hash de contraseña por secreto descartado y revocar solo sus dos sesiones.
    Mantener autor, jerarquía, evaluaciones, contenido final y auditorías.

## Coordinación real de concurrencia

Una tercera conexión del rol de ensayo valida identidad y abre READ COMMITTED,
reteniendo SELECT FOR UPDATE sobre la evaluación propia. Se lanzan ambas solicitudes.
Se recorre pg_blocking_pids desde el PID bloqueador hasta observar dos conexiones
bloqueadas. Sondeo cada 20 ms, límite 1800 ms: la condición de bloqueo, no el tiempo
transcurrido, libera la barrera. Se libera mediante ROLLBACK de la conexión auxiliar
sin escribir filas y se esperan ambas respuestas, también si falla la coordinación.
No se introducen hooks ni retrasos artificiales en producción.

Se exige exactamente 200/409, revisión +1 y una sola auditoría nueva. La definición
persistida completa (UUID, opciones, rúbrica, pesos, texto) y el título deben
coincidir con el ganador. Timeout, deadlock o falta de observabilidad hacen fallar
el escenario; no se aceptan como conflictos esperados. El límite corto evita agotar
la transacción Prisma de producción; una máquina lenta puede requerir revisar el
procedimiento, nunca relajar automáticamente la evidencia.

## Inventario y conservación

Manifiesto ignorado por Git: apps/api/.cache/official-draft/<RUN_ID>/manifest.json.
Reserva exclusiva de directorio + active-run.lock; ejecuciones incompletas bloquean
cualquier nueva ejecución. No borrar manifiestos ni locks para reintentar.

UUID planeados: cinco preguntas y diez opciones; algunas se retiran legítimamente
del borrador propio. Se registran todos en plannedContent, y solo los que deben
persistir en owned. Las preguntas de la solicitud perdedora no deben persistir.
Delta final previsto:

| Tabla                                  |                  Filas adicionales |
| -------------------------------------- | ---------------------------------: |
| users                                  |                        1, DISABLED |
| sessions                               |                       2, revocadas |
| courses / course_levels / course_units |                         1 cada una |
| assessments                            |                                  1 |
| assessment_versions                    |       2 (una sellada, un borrador) |
| assessment_questions                   |     3 (dos selladas, una ganadora) |
| assessment_options                     | 6 (cuatro selladas, dos ganadoras) |
| audit_logs                             |   7 (una creación, seis ediciones) |
| Resto                                  |                                  0 |

Las huellas iniciales se comparan con las finales excluyendo exclusivamente UUID
propios; también se exige el delta global exacto. Esto protege todas las filas
anteriores, incluidas B1, actividades, sesiones históricas y bloque EXAMPLE.
No se guardan contraseñas, cookies, tokens, rúbricas ni cuerpos privados en el
manifiesto o mensajes. Solo IDs, fases, conteos, hashes y resultados booleanos.
retained-and-verified exige todas las verificaciones, rollback, carrera y
desactivación. Ante error: revisión manual y conservación, sin reintento automático.
Una caída forzada puede impedir la desactivación; consultar el manifiesto.

## Ejecución futura — NO ejecutar todavía

En PowerShell con OFFICIAL_TEST_DATABASE_URL ya disponible; no imprimirla.
No ejecutar otras suites ni modificar la base mientras se comparan huellas.

```powershell
Set-Location 'C:\Users\kayno\Desktop\Proyecto Practica Profesional MINEDUC\plataforma-kaqchikel'
$env:OFFICIAL_TEST_ENV = 'disposable-development'
$env:OFFICIAL_B3_RUN_ID = [guid]::NewGuid().ToString()
$env:OFFICIAL_B3_WRITE_AUTHORIZATION = 'B3_EDIT_RETAIN_SYNTHETIC_AND_AUDIT'
try {
  pnpm --filter @kaqchikel/api test:official:draft-real
} finally {
  Remove-Item Env:OFFICIAL_B3_WRITE_AUTHORIZATION -ErrorAction SilentlyContinue
  Remove-Item Env:OFFICIAL_B3_RUN_ID -ErrorAction SilentlyContinue
}
```

Ante error, no repetir el comando con otro UUID: conservar y conciliar.
Permisos, tiempos, bloqueo observado y SQLSTATE real quedan pendientes de esa
ejecución autorizada. Las pruebas unitarias no acreditan esas garantías reales.

## B3.3.3 — Repair and reconciliation

### Original incident

Run ID: 3b61a3ce-30b7-4354-9af5-7b4a5b4f1ba4

Cause: Duplicate question positions in the replacement fixture.

### Implemented corrections

- Shared fixture constructors.
- Production Zod validation before fixture writes.
- Sanitized HTTP and SQL diagnostics.
- Promise.allSettled for concurrent HTTP requests.
- Read-only reconciliation audit.
- Shared exclusive maintenance lock.
- Explicit check-only and close execution modes.

### Validation results

- TypeScript: PASS.
- Unit tests: 48/48.
- Regression tests: 202/202.
- PostgreSQL read-only reconciliation: PASS.
- Historical tables preserved: 38/38.
- Retained synthetic records: 17.
- Disabled synthetic administrators: 1.
- Revoked sessions: 2.

### Reconciliation preflight

Run from apps/api:

pnpm exec tsx tests/official-draft/close-failed-run.ts --check-only

The preflight does not modify academic records,
the original manifest or the active-run lock.

### Closure policy

- Explicit authorization is required.
- A fresh read-only audit is mandatory.
- Other database clients must remain disconnected.
- Original evidence must be preserved.
- Never manually delete active-run.lock.
- Interrupted maintenance requires manual review.
- Failed runs must not be classified as successful.
- Subsequent integration runs require fresh UUIDs.

### Current status

Repair and preflight validated.
Authorized closure pending.
Real B3 integration pending.
