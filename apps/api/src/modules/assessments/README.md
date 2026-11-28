# Evaluaciones oficiales ADMIN: A2 y B1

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
Para A2 se exige conjuntamente NODE_ENV=test,
OFFICIAL_ASSESSMENTS_ENABLED=true, OFFICIAL_TEST_ENV=disposable-development,
OFFICIAL_TEST_DATABASE_URL con el destino exacto de A1 y DATABASE_URL idéntica.
Se valida localhost:5433, base kaqchikel_ensayo_20261119_72a1b2c3 y rol
kaqchikel_ensayo_72a1b2c3; no se admiten parámetros adicionales ni fragmentos.
Esta restricción intencional no habilita desarrollo normal ni producción.

El ejecutor real sigue siendo vitest.official.config.ts: su setup de A1 hace el
preflight antes de asignar DATABASE_URL e importar Prisma/app. El flag de activación
no sustituye ese preflight. No cargar app antes del setup ni usar la URL principal
como alternativa. No se cambian .env ni credenciales.

## Contratos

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
cupo, fechas, política de soluciones, algoritmo y _count.questions.
No se cargan preguntas, rúbricas, intentos, estudiantes, autores ni manifiestos multimedia.
404 ASSESSMENT_NOT_FOUND si no existe. Parámetros extra o inválidos: 400.
Esta vista de configuración no es un editor de preguntas.

## Lecturas y errores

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

## Verificación funcional posterior

La verificación HTTP con PostgreSQL y autenticación real queda pendiente de
autorización específica si requiere sesiones o fixtures nuevas. No iniciar el API
normal contra la base principal para probar estas rutas.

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

Sin frontend, multimedia ni migraciones. B1 no incluye edición ni publicación.
