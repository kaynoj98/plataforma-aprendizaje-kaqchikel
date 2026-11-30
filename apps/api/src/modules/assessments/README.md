# Evaluaciones oficiales: ADMIN A2–C5 y consultas estudiantiles D1

## Estado actual

El backend aislado incluye consultas (A2), creación (B1), edición y vista previa
de borradores (B2), diagnóstico académico (C2), publicación transaccional (C3)
y creación de nuevas versiones editables (C4). C5 incorpora archivado con
motivo obligatorio y su integración real está completada. D1 incorpora consultas
estudiantiles, verificadas en ensayo el 30 de noviembre de 2026.
No incluye frontend ni habilita
evaluaciones oficiales en la base principal.

| Operación                               | Ruta administrativa                                    |
| --------------------------------------- | ------------------------------------------------------ |
| Listado y creación                      | GET / POST /api/v1/admin/courses/:courseId/assessments |
| Detalle e historial                     | GET /api/v1/admin/assessments/:id                      |
| Editor y vista previa                   | GET /api/v1/admin/assessments/:id/editor y /preview    |
| Sustitución del borrador                | PUT /api/v1/admin/assessments/:id/draft                |
| Diagnóstico académico                   | GET /api/v1/admin/assessments/:id/validation           |
| Publicación y sellado                   | POST /api/v1/admin/assessments/:id/publish             |
| Nuevo borrador desde la versión vigente | POST /api/v1/admin/assessments/:id/versions            |
| Archivado con motivo y revisión         | POST /api/v1/admin/assessments/:id/archive             |

Contratos: [B1](B1.md), [B2](B2.md), [C2](C2.md), [C3](C3.md) y
[C4: versionamiento, errores y evidencias](C4.md) y
[C5: archivado e integración](C5.md).

| Operación estudiantil | Ruta (Role.USER) |
| --- | --- |
| Listado del curso | GET /api/v1/courses/:courseId/assessments |
| Detalle disponible | GET /api/v1/assessments/:id |

[D1: contratos, seguridad, evidencias y cierre](D1.md) documenta inscripción,
jerarquía publicada, disponibilidad, versiones históricas y proyección privada.
ADMIN no accede a estas rutas; TEACHER con Role.USER conserva permisos de USER.
Las lecturas académicas D1 usan READ ONLY y RepeatableRead en la misma transacción.
La autenticación puede revocar sesiones de cuentas inactivas de forma independiente.
No se implementan todavía inicio, respuestas, entrega ni calificación estudiantil.

C5 acepta exclusivamente expectedRevision y reason (string obligatorio con trim,
1..1000, sin NUL ni surrogates aislados). Solo permite PUBLISHED → ARCHIVED,
conserva el puntero, el borrador y todo el historial; incrementa una revisión e
inserta ASSESSMENT_ARCHIVED con newValues.reason dentro de una transacción.
No cierra intentos OPEN ni modifica progreso. No implementa desarchivado.
La protección de nuevos inicios reutiliza el trigger existente y fue verificada
en la integración real de C5. D1 solo permite consultar una archivada cuando
existe un intento propio OPEN vigente y se mantiene la autorización académica.

Pruebas sin PostgreSQL: pnpm --filter @kaqchikel/api test:official:archive
(105 nuevas + 510 anteriores en esa etapa). Los mocks verifican la orquestación;
la conservación y rollback reales se documentan en el cierre posterior de C5.

C4 exige ADMIN activo, Origin autorizado y expectedRevision. Crea UUID nuevos,
remapea las rúbricas y conserva la publicación vigente. Borrador, contenido,
revisión y auditoría ASSESSMENT_VERSION_CREATED se guardan en una transacción.
Un POST repetido con revisión obsoleta devuelve 409; no reproduce un 201 anterior.
Solo admite el piloto MULTIPLE_CHOICE sin multimedia.

El cierre C4.8 volvió a aprobar ambos typechecks, 510 pruebas de regresión y
48 de infraestructura sin PostgreSQL. La integración C4 real, ejecutada previamente
por el propietario, aprobó 1/1 y conserva el manifiesto local
4d3f3bf0-0c54-4d68-9907-ebd7f06b5120 en retained-and-verified.
Los 28 registros propios se retienen con credenciales deshabilitadas.
Véase [el procedimiento C3/C4](../../../tests/official-publish/README.md).

Los apartados siguientes conservan el contrato de lectura A2 y el alcance
histórico de B1; sus limitaciones no describen las etapas posteriores ni D1.

## Antecedentes A2 y B1

Consultas de A2:

- /api/v1/admin/courses/:courseId/assessments
- /api/v1/admin/assessments/:id

B1 añade únicamente POST /api/v1/admin/courses/:courseId/assessments para crear
un borrador vacío. Contrato, CSRF y pruebas futuras en [B1.md](B1.md).

Se reutilizan authenticate, authorize(Role.ADMIN), validateParams, validateQuery,
AppError y el errorHandler global. ProfileType.TEACHER no concede permisos.
La respuesta privada lleva Cache-Control: private, no-store, incluso ante errores
de autenticación en las rutas habilitadas.

## Activación

Deshabilitado por defecto: rutas no registradas (404) y ninguna consulta oficial.
Para los routers oficiales ADMIN y USER se exige conjuntamente NODE_ENV=test,
OFFICIAL_ASSESSMENTS_ENABLED=true, OFFICIAL_TEST_ENV=disposable-development,
OFFICIAL_TEST_DATABASE_URL con el destino exacto de A1 y DATABASE_URL idéntica.
Se valida localhost:5433, base kaqchikel_ensayo_20261119_72a1b2c3 y rol
kaqchikel_ensayo_72a1b2c3; no se admiten parámetros adicionales ni fragmentos.
Esta restricción intencional no habilita desarrollo normal ni producción.

El ejecutor de lectura A2 es vitest.official.config.ts. D1 utiliza
vitest.official-student.config.ts y su setup específico. Ambos esperan el
preflight antes de asignar DATABASE_URL e importar Prisma/app. El flag de activación
no sustituye ese preflight. No cargar app antes del setup ni usar la URL principal
como alternativa. No se cambian .env ni credenciales.

## Contratos históricos de lectura ADMIN A2

Listado: page (1 por defecto), pageSize (20, máximo 100), status opcional
DRAFT/PUBLISHED/ARCHIVED. Orden creado descendente e id descendente para desempate.
Curso inexistente o eliminado: 404 COURSE_NOT_FOUND. Curso sin evaluaciones: lista vacía.
Respuesta: {success:true,data:[...],pagination:{page,pageSize,totalItems,totalPages}}.
Campos: identidad y alcance, estado, revisión, conservación, creación, resumen de
publishedVersion y draftVersion (id, number, title, sealedAt). Sin rúbricas ni claves.

Detalle: {success:true,data:{assessment:...}}. Incluye configuración de
publishedVersion (vigente), draftVersion (sealedAt nulo) y publishedVersions
(versiones selladas, incluida la vigente), ordenadas por number/id descendentes.
page/pageSize paginan únicamente publishedVersions; versionsPagination describe
esa colección. Ambas versiones destacadas se devuelven con independencia de la página.
La configuración contiene instrucciones, umbral decimal (serializado como cadena),
cupo, fechas, política de soluciones, algoritmo y \_count.questions.
No se cargan preguntas, rúbricas, intentos, estudiantes, autores ni manifiestos multimedia.
404 ASSESSMENT_NOT_FOUND si no existe. Parámetros extra o inválidos: 400.
Esta vista de configuración no es un editor de preguntas.

## Lecturas y errores ADMIN A2

El repositorio usa transacciones READ COMMITTED con SET TRANSACTION READ ONLY
antes de las consultas. Solo findFirst/findUnique/findMany/count, con select explícito.
No hay auditoría de escritura ni modificación de fixtures.
Los fallos inesperados de Prisma se traducen a ASSESSMENT_READ_FAILED (500)
sin incluir SQL, detalles de conexión ni diagnósticos privados.
Los recuentos y páginas son lecturas READ COMMITTED; cambios concurrentes futuros
pueden variar el total entre consultas. No se introducen bloqueos de contenido.

## Pruebas sin PostgreSQL

Desde la raíz:

```powershell
pnpm --filter @kaqchikel/api test:official:mock
pnpm --filter @kaqchikel/api typecheck:official-tests
pnpm typecheck
pnpm lint
node apps/web/node_modules/eslint/bin/eslint.js --config apps/web/eslint.config.mjs apps/api/src/modules/assessments apps/api/src/app.ts apps/api/tests/assessments.admin.test.ts
```

La suite mock usa Supertest, middleware y servicios oficiales reales, sustituyendo
authService.validateSession y el singleton Prisma. No inicia sesiones ni conecta a
PostgreSQL. Comprueba filtros, proyecciones y transacciones; no sustituye una prueba
real del plan SQL. Supertest requiere permiso de loopback para sus puertos temporales.

## Procedimiento histórico de verificación A2

La autenticación real A2 y la integración C4 ya fueron verificadas por el
propietario. Una nueva ejecución que cree sesiones o fixtures requiere autorización
específica. No iniciar el API normal contra la base principal para probar estas rutas.

Una vez autorizado un proceso HTTP aislado con preflight A1 y sesiones de ensayo:

1. Confirmar el destino y habilitar el flag solo en ese proceso.
2. Como ADMIN activo, consultar el listado de un curso existente: 200 y paginación.
3. Cambiar page/pageSize/status: verificar filtro, orden y curso de cada elemento.
4. Abrir el detalle: verificar borrador separado, versión vigente e historial sellado.
5. Probar UUID inválido (400), UUID inexistente (404), sin sesión (401) y USER,
   incluido TEACHER (403). No modificar cuentas para preparar estas comprobaciones.
6. Reiniciar el proceso sin el flag: ambas rutas deben responder 404.

Atención: la autenticación existente revoca sesiones de cuentas inactivas. Por ello
no se ejecuta esa comprobación con sesiones reales en este bloque de solo lectura.
Las restricciones del repositorio no convierten el subsistema de sesiones completo
en solo lectura. No se altera su seguridad para aprobar pruebas.

Sin frontend ni multimedia oficiales habilitados. B1 no incluía edición ni
publicación; B2, C3 y C4 documentan las operaciones posteriores.

### C5 — Archivado de evaluaciones oficiales

Implementado y validado contra PostgreSQL de ensayo.

- Endpoint: POST /api/v1/admin/assessments/:id/archive.
- Revisión optimista y motivo obligatorio.
- Archivado transaccional con auditoría.
- Conservación de versiones, borradores e historial académico.
- Protección contra nuevos intentos después del archivado.
- 773 pruebas aprobadas en la verificación C5.
- 38 tablas verificadas sin alteraciones históricas.
- 45 registros sintéticos retenidos.
- Integración real: retained-and-verified.

Documentación detallada: [C5.md](./C5.md).
