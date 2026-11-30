# Evaluaciones oficiales — Bloque A1

La integración HTTP real de A2 se prepara por separado en [HTTP-A2.md](HTTP-A2.md).
El comando específico selecciona solo esa suite y no crea sesiones.

Infraestructura para Vitest y Supertest; no agrega endpoints ni fixtures. El cliente
generado incluye los diez modelos validados. No instala SQL: CHECK, funciones,
triggers y la migración histórica permanecen intactos. El esquema Prisma no es una
autorización para sincronizar la base principal, que aún no tiene estas tablas.

## Comandos sin conexión a PostgreSQL

Desde la raíz del monorepo:

```powershell
pnpm --filter @kaqchikel/api prisma:validate
pnpm --filter @kaqchikel/api prisma:generate
pnpm typecheck
pnpm --filter @kaqchikel/api typecheck:official-tests
pnpm lint
node apps/web/node_modules/eslint/bin/eslint.js --config apps/web/eslint.config.mjs apps/api/tests/official-support apps/api/tests/official-http apps/api/tests/official-isolation.test.ts apps/api/vitest.official.config.ts
pnpm --filter @kaqchikel/api test:official:unit
```

## Configuración exclusiva del proceso de pruebas

No cambiar `apps/api/.env`. En un proceso separado, proporcionar por un mecanismo
local seguro `OFFICIAL_TEST_DATABASE_URL` con la contraseña vigente del rol
`kaqchikel_ensayo_72a1b2c3`, host literal `localhost`, puerto `5433` y base exacta
`kaqchikel_ensayo_20261119_72a1b2c3`. No imprimirla ni incluirla en comandos guardados.
No se admite query string, fragmento, otro usuario, IP alternativa ni URL de desarrollo.
Los archivos `.env.*` ya están ignorados, pero este ejecutor no los carga automáticamente.

```powershell
$env:OFFICIAL_TEST_ENV = 'disposable-development'
# OFFICIAL_TEST_DATABASE_URL debe estar inyectada de forma segura en este proceso.
pnpm --filter @kaqchikel/api test:official:http
```

Vitest fuerza NODE_ENV=test. Antes de importar la aplicación o Prisma, setup.ts
valida la URL y abre una conexión pg con default_transaction_read_only=on.
Comprueba current_database, current_user, session_user, host(inet_server_addr()),
puerto interno 5432 (publicado externamente como 5433), versión 180004, ausencia de
recuperación y de pertenencia a roles privilegiados. La dirección interna aprobada
es 172.19.0.3; un cambio falla cerrado y requiere revisar la identidad del entorno.
Verifica también el registro finalizado y checksum de la migración autorizada.
No requiere pg_control_system ni amplía privilegios. Este control no sustituye un
preflight de identidad de clúster para futuras operaciones administrativas.

Solo tras superar el control asigna DATABASE_URL al proceso de pruebas. No modifica
archivos de entorno ni el proceso normal de Express. Garage recibe valores inertes
y el envío de correo usa modo log; no habilitar pruebas de correo ni multimedia aquí.
Los errores de conexión se reemplazan por un mensaje sin cadenas de conexión.

## Futuras pruebas HTTP

Ubicar suites exclusivamente en `tests/official-http/*.http.ts`; esa extensión no
entra en la búsqueda predeterminada de Vitest. El config dedicado ejecuta setup
antes de importar cada suite. Desde ellas se podrá importar `app` y usar
`request(app)` de Supertest sin abrir un servidor TCP. No importar app, env ni el
singleton Prisma desde el config o desde isolation.ts.

La suite A1 consulta realmente los diez modelos, con un caso por modelo y
findFirst con proyección mínima de claves (máximo una fila; no se imprime su contenido).
Cada caso usa una transacción interactiva Prisma READ COMMITTED cuyo primer comando
es SET TRANSACTION READ ONLY. Comprueba transaction_read_only=on, identidad y checksum
en esa misma conexión antes de consultar el modelo, y vuelve a comprobar modo y PID
al terminar. No intenta escrituras para demostrar la restricción. Una tabla vacía
es válida; cualquier error SQL hace fallar el caso, nunca se convierte en null.
Los errores muestran solo la fase fallida, sin diagnósticos crudos ni datos.
Las pruebas unitarias usan pg simulado.
Las futuras escrituras, autenticaciones que creen sesiones y fixtures necesitan
la autorización del siguiente bloque. No reutilizar la suite de actividades que
exige la base principal, no recrear el ensayo y no limpiar registros históricos.
No implementar endpoints ni avanzar a A2 como parte de esta preparación.

## Ejecución real desde PowerShell con la credencial ya disponible

Ejecutar en la misma sesión que contiene la variable temporal:

```powershell
Set-Location -LiteralPath 'C:\Users\kayno\Desktop\Proyecto Practica Profesional MINEDUC\plataforma-kaqchikel'
if ([string]::IsNullOrWhiteSpace($env:OFFICIAL_TEST_DATABASE_URL)) {
    throw 'Falta la variable exclusiva de ensayo en esta sesión.'
}
$env:OFFICIAL_TEST_ENV = 'disposable-development'
pnpm --filter @kaqchikel/api test:official:http --reporter=verbose
```

Resultado esperado: diez casos aprobados, uno por modelo. Un error de preflight
impide cargar la suite. Si falta la variable en Codex, no ejecutar desde Codex ni
copiar credenciales al chat: usar la sesión del propietario. Compartir únicamente
el resumen de pruebas y, si falla, la fase saneada. No ejecutar el comando general
de integración ni modificar permisos o contraseñas para hacer aprobar esta suite.

### Actualización de identidad — 29/11/2026

Docker reasignó la dirección interna del contenedor PostgreSQL
de 172.19.0.3 a 172.19.0.2.

La nueva identidad fue verificada mediante consultas de solo lectura,
incluyendo la base de datos, usuario, versión de PostgreSQL,
checksum de la migración oficial y conservación de los fixtures históricos.

La validación estricta de identidad permanece habilitada.
