# Integración real de publicación oficial — C3

Suite de integración contra PostgreSQL para el endpoint administrativo de publicación de evaluaciones oficiales.

## Archivos

| Archivo                | Responsabilidad                                       |
| ---------------------- | ----------------------------------------------------- |
| authorization.ts       | Autorización explícita y preflight                    |
| database.ts            | Transacciones verificadas y observación independiente |
| fixtures.ts            | Contenido académico sintético                         |
| execution.ts           | Reserva, manifiesto y cierre de ejecución             |
| scenarios.ts           | Escenarios de publicación, rollback y concurrencia    |
| publish.http.ts        | Servidor HTTP, autenticación y coordinación           |
| setup.ts               | Configuración aislada                                 |
| transaction-control.ts | Intercepción temporal del fallo de auditoría          |
| reconciliation.ts      | Cierre específico de la primera ejecución fallida C3  |

## Condiciones de ejecución

- NODE_ENV=test.
- OFFICIAL_TEST_ENV=disposable-development.
- OFFICIAL_TEST_DATABASE_URL configurada y validada.
- OFFICIAL_C3_RUN_ID con UUID nuevo.
- OFFICIAL_C3_WRITE_AUTHORIZATION=C3_PUBLISH_RETAIN_SYNTHETIC_AND_AUDIT.
- Ausencia de ejecuciones pendientes.
- PostgreSQL de ensayo con la migración oficial verificada.

La suite no utiliza la base principal como destino alternativo.

## Ejecución

```powershell
pnpm --filter @kaqchikel/api test:official:publish-real
```

Este comando requiere configurar previamente las condiciones de autorización.

## Evidencias

Los manifiestos se almacenan en:

`.cache/official-draft/<runId>/manifest.json`

El directorio es compartido con B3 para impedir ejecuciones incompatibles y mantener el control de reconciliación.

Una ejecución satisfactoria debe finalizar en retained-and-verified.

Una ejecución fallida requiere diagnóstico y reconciliación antes de iniciar otra.

No se permiten reintentos automáticos, eliminación manual de bloqueos ni reutilización de UUID.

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
