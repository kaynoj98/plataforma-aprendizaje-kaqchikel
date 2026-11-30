# Integración real de publicación y versionamiento oficial — C3/C4

Suite de integración contra PostgreSQL para publicación y versionamiento
administrativo. Conserva C3 y añade el modo C4: V2 se crea mediante
POST /api/v1/admin/assessments/:id/versions, con autenticación y repositorio reales.
En C3, V2 sigue siendo una fixture controlada. Contrato completo en
[C4.md](../../src/modules/assessments/C4.md).

## Archivos

| Archivo                | Responsabilidad                                       |
| ---------------------- | ----------------------------------------------------- |
| authorization.ts       | Autorización explícita y preflight                    |
| database.ts            | Transacciones verificadas y observación independiente |
| fixtures.ts            | Contenido académico sintético                         |
| execution.ts           | Reserva, manifiesto y cierre de ejecución             |
| scenarios.ts           | Publicación, clonación C4, rollback y concurrencia    |
| publish.http.ts        | Servidor HTTP, autenticación y coordinación           |
| setup.ts               | Configuración aislada                                 |
| transaction-control.ts | Intercepción temporal del fallo de auditoría          |
| reconciliation.ts      | Cierre específico de la primera ejecución fallida C3  |

## Condiciones de ejecución

- NODE_ENV=test.
- OFFICIAL_TEST_ENV=disposable-development.
- OFFICIAL_TEST_DATABASE_URL configurada y validada.
- Exactamente un modo de autorización, C3 o C4, según la tabla siguiente.
- Ausencia de ejecuciones pendientes.
- PostgreSQL de ensayo con la migración oficial verificada.

La suite no utiliza la base principal como destino alternativo.

| Modo | UUID nuevo (v4) | Autorización exacta |
| --- | --- | --- |
| C3 | OFFICIAL_C3_RUN_ID | OFFICIAL_C3_WRITE_AUTHORIZATION=C3_PUBLISH_RETAIN_SYNTHETIC_AND_AUDIT |
| C4 | OFFICIAL_C4_RUN_ID | OFFICIAL_C4_WRITE_AUTHORIZATION=C4_VERSION_RETAIN_SYNTHETIC_AND_AUDIT |

Incluso la presencia parcial de variables de ambos modos se rechaza como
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
