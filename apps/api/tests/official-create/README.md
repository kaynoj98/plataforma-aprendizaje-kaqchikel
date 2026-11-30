# B1.2 — Preparación de integración real con conservación

Estado: preparada; **no ejecutar escrituras sin una autorización posterior específica**.
No cambia endpoints, esquema, migraciones, credenciales ni configuraciones A1/A2.
La prueba es un único escenario secuencial (Vitest retry=0), con fases en el manifiesto.
No se contabilizan las fases como pruebas independientes aprobadas.

## Aislamiento y permisos

La configuración exclusiva es vitest.official-create.config.ts. Su setup verifica la
autorización B1 y reutiliza readConfig/verifyDestination antes de cargar Express,
Prisma, dotenv o las fixtures. OFFICIAL_TEST_DATABASE_URL es obligatoria; DATABASE_URL
no sirve como alternativa. Solo después del preflight se asigna al entorno del proceso
de pruebas la URL oficial verificada. No se escribe .env.

Destino único: localhost:5433/kaqchikel_ensayo_20261119_72a1b2c3,
rol kaqchikel_ensayo_72a1b2c3. Se conservan las verificaciones A1 de dirección interna
172.19.0.2, puerto 5432, versión 180004, identidad de usuario/session_user, ausencia
de pertenencia a roles privilegiados, recuperación desactivada y checksum de la
migración 20261119090000_add_official_assessments.
No se añaden lecturas de pg_control_system ni privilegios para realizarlas.

Preflight de permisos, exclusivamente SELECT:

- SELECT sin RLS activo en todas las tablas públicas, para inventario íntegro.
- INSERT en users, sessions, courses, course_levels, course_units, assessments,
  assessment_versions y audit_logs.
- UPDATE en users y sessions para el login real y la desactivación final.
- UPDATE sobre al menos una columna de courses, course_levels y course_units,
  requerido por PostgreSQL para FOR SHARE. La suite no actualiza estas tablas.
- No se exige DELETE. No se ejecutan GRANT ni se amplían permisos.

Si falta algún permiso se aborta antes de crear datos. La disponibilidad efectiva
de estos permisos queda pendiente de la ejecución autorizada; no se consultó PostgreSQL
durante esta preparación. Usar la misma instalación y checksum ya validados.

## Datos y autenticación

Un UUID v4 de ejecución y cuatro UUID v4 exclusivos reservan usuario, curso, nivel y
unidad. La jerarquía completa nace DRAFT, con posiciones 0, sin inscripciones ni
lecciones. El ADMIN tiene perfil OTHER, email sintético example.invalid y contraseña
aleatoria Argon2; no se usan cuentas existentes. Solo se permite un login, a ese email.

La aplicación real, autenticación, sesión, CSRF, middleware ADMIN, Zod, repositorio y
Prisma no se simulan. El servidor solo escucha 127.0.0.1 con puerto efímero.
Un guard previo permite únicamente ese login y el POST al curso propio.
Supertest conserva la cookie exclusivamente en memoria. No se almacenan contraseñas,
tokens, cookies, cadenas de conexión ni respuestas completas. Solo console.error
se intercepta para no propagar diagnósticos potencialmente sensibles; cualquier
error inesperado de servidor hace fallar el escenario.

La finalización conserva al autor y la sesión, desactiva la cuenta, sustituye el hash
por otro de secreto aleatorio descartado y revoca exclusivamente sus sesiones.
Comprueba la propiedad exacta del usuario antes de actualizarlo. No elimina AuditLog
ni registros académicos. También intenta esta finalización de seguridad ante un
fallo después de intentar preparar fixtures; si falla, marca revisión obligatoria.
Una terminación forzada puede impedirla: nunca declarar finalización sin revisar el
manifiesto. No hay limpieza automática posterior.

## Verificaciones

1. Inventario inicial: conteos y huellas agregadas por tabla pública, máximo 20 000
   filas por tabla. Sin exportar datos personales. Detectar colisiones UUID y slug
   exacto de la ejecución antes de preparar datos.
2. Login ADMIN real; cookie HttpOnly y SameSite=Lax; exactamente una sesión propia.
3. Sin sesión -> 401, Origin ajeno -> 403, campo multimedia desconocido -> 400,
   módulo sin flag -> 404. Inventario completo idéntico antes/después de negativos.
   El bloqueo de activación contra la base principal se cubre adicionalmente en los
   tests con mocks existentes: no se conecta a esa base para probarlo.
4. Rollback real separado del POST: invocar directamente el repositorio con fechas
   invertidas, manteniendo READ COMMITTED de producción. El primer INSERT de
   Assessment ocurre antes del CHECK de AssessmentVersion. Exigir SQLSTATE 23514 y
   assessment_versions_check en los diagnósticos del adaptador (sin imprimirlos);
   no aceptar errores de permiso, FK u otro CHECK. Inventario completo debe quedar
   idéntico: sin evaluación parcial, versión ni auditoría.
5. Un único POST válido con Origin http://localhost:3000 -> 201, success/data,
   DRAFT, revisión 1, HIGHEST, versión 1 no sellada, dos intentos, 70, jerarquía propia.
6. Segunda conexión pg independiente, explícitamente REPEATABLE READ READ ONLY:
   verificar persistencia, autor, Unicode, versión, auditoría ASSESSMENT_CREATED
   y sus referencias exactas. Su identidad y modo read-only se comprueban al abrirla.
7. Delta global exacto, excluyendo únicamente UUID propios al comparar historia;
   no aparecen preguntas, intentos, entregas ni relaciones adicionales.
8. Desactivar credenciales, conservar registros y verificar el inventario final.

Las lecturas de observación usan conexiones independientes; no se envuelve el POST
en una transacción externa que pretenda revertir su commit. No se desactivan triggers.
Los errores del adaptador no se convierten en filas vacías ni resultados válidos.

## Manifiesto y duplicados

apps/api/.cache/official-create/<RUN_ID>/manifest.json (ya excluido por .gitignore)
contiene IDs planeados/confirmados, fases, inventarios inicial/final/histórico,
auditoría, resultado de rollback/persistencia y desactivación.
Delta exitoso esperado: +1 users, +1 sessions (revocada), +1 courses, +1 course_levels,
+1 course_units, +1 assessments, +1 assessment_versions, +1 audit_logs.
Todas las demás tablas y todas las filas preexistentes conservan conteos/huellas.
La fase final es retained-and-verified, nunca cleaned-and-verified.

El directorio se reserva exclusivamente; active-run.lock impide ejecuciones paralelas.
Un manifiesto incompleto bloquea también una ejecución con UUID distinto. El bloqueo
solo se libera automáticamente tras verificación final satisfactoria. No borrar
manifiestos/bloqueos para reintentar. Si el archivo local se perdiera, el slug exacto
de ejecución también impide recrear su jerarquía. Conservar ambos.

Antes del POST se registra before-http-commit, y sus IDs se guardan al recibir 201.
Si se pierde la respuesta, puede existir un commit sin IDs registrados: detener,
inspeccionar únicamente el curso/autor UUID propios y conciliar manualmente.
No reintentar automáticamente ni borrar por título/fecha. Las consultas negativas
son envíos distintos inválidos; no son reintentos del POST válido.
**La idempotencia HTTP sigue pendiente y es requisito previo a habilitar el formulario
de creación en producción.**

## Ejecución futura (solo después de autorización)

Usar PowerShell donde ya existe OFFICIAL_TEST_DATABASE_URL, sin copiarla al chat,
sin cuentas administrativas y sin imprimir variables. No ejecutar otras suites en
paralelo ni realizar cambios manuales en la base durante la comparación de inventarios.

```powershell
Set-Location 'C:\Users\kayno\Desktop\Proyecto Practica Profesional MINEDUC\plataforma-kaqchikel'
$env:OFFICIAL_TEST_ENV = 'disposable-development'
$env:OFFICIAL_B1_RUN_ID = [guid]::NewGuid().ToString()
$env:OFFICIAL_B1_WRITE_AUTHORIZATION = 'B1_CREATE_RETAIN_SYNTHETIC_AND_AUDIT'
try {
  pnpm --filter @kaqchikel/api test:official:create-real
} finally {
  Remove-Item Env:OFFICIAL_B1_WRITE_AUTHORIZATION -ErrorAction SilentlyContinue
  Remove-Item Env:OFFICIAL_B1_RUN_ID -ErrorAction SilentlyContinue
}
```

No repetir el comando ante errores. Leer el manifiesto, comprobar phase,
rollback/persistence/credentialsDisabled y los inventarios. Ante discrepancia,
conservar registros y solicitar conciliación. Un fallo de teardown hace fallar
la única prueba; la ejecución nunca puede declararse exitosa solo por recibir 201.

Verificaciones permitidas ahora, sin PostgreSQL:

```powershell
pnpm typecheck
pnpm lint
pnpm --filter @kaqchikel/api typecheck:official-tests
pnpm --filter @kaqchikel/api test:official:create-unit
pnpm --filter @kaqchikel/api test:official:create
```

Resultados de preparación B1.2: TypeScript del monorepo y de las pruebas oficiales
aprobado; ESLint raíz y archivos nuevos aprobado (avisos de configuración React/Next
al usar la configuración web para archivos API). 25 pruebas nuevas sin PostgreSQL
y 120 de regresión con mocks aprobadas. La primera regresión HTTP fue bloqueada
por EACCES de loopback; se repitió con permiso de red y aprobó. No se ejecutó
test:official:create-real ni se abrió conexión PostgreSQL durante esta preparación.
