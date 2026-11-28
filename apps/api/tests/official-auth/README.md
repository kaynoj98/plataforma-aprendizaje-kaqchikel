# A2.2a — preparación, NO autorización de ejecución

Esta suite contiene escrituras futuras. Codex solo ejecutó validaciones estáticas,
unitarias con pg simulado y un arranque deliberadamente rechazado sin autorización.
No ejecutar el comando real antes de aprobar creación, revocaciones y limpieza.

## Configuración separada

vitest.official-auth.config.ts selecciona únicamente *.auth-http.ts en esta carpeta.
No altera vitest.official.config.ts ni el setup READ ONLY de A1/A2.1.
El setup exige primero:

- NODE_ENV=test (lo establece Vitest).
- OFFICIAL_TEST_ENV=disposable-development.
- OFFICIAL_TEST_DATABASE_URL: destino y rol exactos del ensayo de A1.
- OFFICIAL_AUTH_WRITE_AUTHORIZATION=A2.2_TEMPORARY_USERS_AND_SESSIONS.
- OFFICIAL_AUTH_RUN_ID: UUID v4 nuevo; no reutilizar ejecuciones.

La autorización adicional se comprueba antes de abrir conexiones. Después se
reutiliza verifyDestination (host/puerto/base/rol/servidor/versión/checksum).
Con otra conexión READ ONLY se verifican SELECT y ausencia de RLS que oculte filas
en todas las tablas públicas, e INSERT/UPDATE/DELETE sobre users y sessions.
Si falta un permiso, falla sin GRANT ni cambio de rol.

Solo tras esos controles se configura el proceso dedicado para escritura temporal:
PGOPTIONS con default_transaction_read_only=off y statement_timeout=10000.
No hay ALTER ROLE/DATABASE ni cambios de .env. Prisma y Express se importan después.
Cada transacción del preparador, inventario y limpieza comprueba identidad usando
el singleton Prisma que también usa Express, y exige el modo READ ONLY/WRITE esperado.
El repositorio académico conserva sus transacciones READ ONLY.

El flag oficial se habilita solo en este proceso contra el ensayo. Las suites
anteriores y la aplicación normal continúan con sus reglas previas.

## Datos y efectos previstos

Seis usuarios nuevos con UUID independientes: ADMIN/ACTIVE, USER/STUDENT/ACTIVE,
USER/TEACHER/ACTIVE y USER para PENDING, BLOCKED y DISABLED.
Correo único example.invalid, marcador de ejecución en lastName, passwordHash
Argon2id; la contraseña aleatoria original solo existe en memoria.
Se respetan los campos requeridos de User y Session; no se cambia el esquema.

Cinco sesiones se preparan con UUID y token aleatorio: vencida y revocada del ADMIN,
y una vigente para cada cuenta inactiva. Solo se almacena SHA-256 del token en DB.
Tres login HTTP reales crean las otras tres sesiones. El token sale por Set-Cookie,
se mantiene en agentes Supertest independientes y nunca se guarda en el manifiesto.
Cada sesión de login se localiza por hash y se valida contra su usuario antes de
registrar su UUID.

Operaciones futuras:

| Tabla | Operaciones |
|---|---|
| users | INSERT 6; UPDATE last_login_at/updated_at en los 3 usuarios activos por login; DELETE 6 al limpiar |
| sessions | INSERT 5 por preparador + 3 por login; UPDATE revoked_at en 3 sesiones de cuentas inactivas; DELETE 8 al limpiar |
| Otras tablas públicas | SELECT para fixtures académicas, inventario y relaciones; ninguna escritura |

No se utilizan register, verify-email, reset-password, logout ni logout-all.
No se cambia ninguna contraseña histórica ni se crean inscripciones.

## HTTP y garantías

App, Prisma, authService, repositorio de autenticación, cookies, Argon2 y autorización
son reales. No se simula validateSession. Solo se sanea console.error para evitar
que un error inesperado imprima diagnósticos privados; cualquier llamada marca la
ejecución como fallida y bloquea su limpieza automática.

Servidor efímero exclusivo de 127.0.0.1. La barrera HTTP permite únicamente el login
para los seis correos exactos de la ejecución y los dos GET de la evaluación/curso
de ensayo seleccionados. Los demás endpoints existentes no quedan accesibles.
Login usa seis solicitudes en total, por debajo del límite real de diez; el
limitador no se desactiva.

Once casos preparados: ADMIN, USER, TEACHER/USER, cookie ausente, token desconocido,
sesión vencida, revocada, PENDING, BLOCKED, DISABLED y módulo deshabilitado.
Cada caso pertinente recorre ambos GET. Los activos inician sesión en beforeAll;
los inactivos reciben 403 al intentar login y 401 al presentar su sesión preparada.
Solo esta última se revoca. Las sesiones vencida/revocada deben quedar iguales.
Se verifican HttpOnly, SameSite=Lax, Path=/, Expires y ausencia de Secure en test,
además de ausencia de token/contraseña/passwordHash en el JSON.
No valida TLS ni cookies Secure del despliegue de producción.

## Inventario y limpieza

Antes de escribir se comprueba ausencia de los UUID nuevos y se obtiene un
inventario de todas las tablas públicas: conteo y huella MD5 agregada de cada fila.
Solo regresan conteos/huellas, nunca datos históricos. El límite es 20.000 filas
por tabla y hay timeout; superarlo detiene el procedimiento. MD5 se usa para detectar
cambios accidentales, no como prueba frente a manipulación adversaria.

El manifiesto está en apps/api/.cache/official-auth/<runId>/manifest.json
(si se ejecuta mediante pnpm --filter). Contiene UUID, destino, fase y huellas,
no contraseñas, tokens, hashes de tokens ni cadenas de conexión. .cache ya está
excluido de Git. Se escribe antes de crear fixtures y tras cada login.

Al finalizar con todas las pruebas aprobadas:

1. Cerrar los listeners.
2. Bloquear los usuarios/sesiones propios y comprobar conjuntos exactos de UUID.
3. Comprobar marcadores y correos de ejecución.
4. Inspeccionar las FK entrantes a users/sessions. Cualquier referencia externa
   a los registros nuevos impide limpiar; una FK no contemplada también detiene.
5. Comparar el inventario histórico excluyendo solo usuarios nuevos y sus sesiones.
6. Borrar sesiones por UUID y userId exactos, después usuarios por UUID exactos.
7. Verificar cantidades y comparar nuevamente el inventario completo.

La limpieza ocurre en una transacción. Un fallo previo o una relación inesperada
impide los DELETE o revierte esa transacción. No se usan comodines, CASCADE explícito
ni limpieza global. La suite no considera los filtros de aplicación equivalentes
a RLS: el rol conserva sus permisos reales. Ejecutar sin otros escritores en ensayo.

## Interrupciones y recuperación

Si un caso/hook falla, se conservan los registros y el manifiesto para revisión.
Un cierre forzado puede dejar la última fase anterior al commit. Existe además una
ventana entre login confirmado y registro de su UUID: el manifiesto identifica
el usuario nuevo, pero podría faltar ese UUID de sesión.

No reintentar con el mismo runId ni usar el flujo automático para recuperar.
Procedimiento posterior, con autorización propia:

1. Conservar el manifiesto; repetir identidad y checksum en modo de lectura.
2. Consultar únicamente los UUID de usuario declarados y verificar marcador/correo.
3. Enumerar sus sesiones y cotejarlas con el manifiesto. Una sesión no registrada
   se investiga; no se agrega y borra automáticamente.
4. Verificar FK entrantes e inventario histórico; si hay discrepancias, detenerse.
5. Presentar los UUID exactos y operaciones de limpieza para aprobación.
6. Tras autorización, limpiar en transacción y comparar el inventario final.

Si el manifiesto falta, no deducir propiedad por prefijos ni borrar por fecha.
Si la limpieza ya confirmó pero falló la verificación posterior, no recrear filas.

## Comandos seguros ejecutables ahora

```powershell
pnpm --filter @kaqchikel/api test:official:auth-unit
pnpm --filter @kaqchikel/api test:official:unit
pnpm typecheck
pnpm --filter @kaqchikel/api typecheck:official-tests
pnpm lint
```

## Comando futuro: requiere aprobación expresa de escrituras y limpieza

Usar la sesión PowerShell con OFFICIAL_TEST_DATABASE_URL ya disponible.
No imprimir esa variable ni copiar contraseñas al chat.

```powershell
Set-Location -LiteralPath 'C:\Users\kayno\Desktop\Proyecto Practica Profesional MINEDUC\plataforma-kaqchikel'
if ([string]::IsNullOrWhiteSpace($env:OFFICIAL_TEST_DATABASE_URL)) {
    throw 'Falta la variable exclusiva de ensayo.'
}
$env:OFFICIAL_TEST_ENV = 'disposable-development'
$env:OFFICIAL_AUTH_RUN_ID = [guid]::NewGuid().ToString()
$env:OFFICIAL_AUTH_WRITE_AUTHORIZATION = 'A2.2_TEMPORARY_USERS_AND_SESSIONS'
try {
    pnpm --filter @kaqchikel/api test:official:auth
} finally {
    Remove-Item Env:OFFICIAL_AUTH_WRITE_AUTHORIZATION -ErrorAction SilentlyContinue
    Remove-Item Env:OFFICIAL_AUTH_RUN_ID -ErrorAction SilentlyContinue
}
```

No ejecutar todavía: la aprobación de A2.2a solo cubre preparar el código.
