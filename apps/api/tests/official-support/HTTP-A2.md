# Validación HTTP real A2: preparada, no ejecutada por Codex

## Alcance y seguridad

Se reutiliza vitest.official.config.ts. Su setup espera readConfig y verifyDestination
antes de importar las suites: exige la URL exclusiva, base exacta, localhost:5433,
rol restringido, IP/puerto internos, versión PostgreSQL y checksum finalizado.
No hay fallback a DATABASE_URL. Solo después se selecciona DATABASE_URL para Prisma.

El setup ahora fija PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=5000
para las conexiones pg/PrismaPg del proceso de prueba. Es una configuración transitoria
de conexión; no usa ALTER ROLE ni modifica .env. La suite comprueba el modo efectivo,
la identidad y los privilegios usando consultas READ ONLY. Las consultas del
repositorio real también mantienen SET TRANSACTION READ ONLY.

La suite activa el flag oficial solo después del preflight y antes de importar app.
Restituye el flag al terminar. El módulo sigue deshabilitado en el API normal.
Express se sirve en un puerto efímero ligado exclusivamente a 127.0.0.1.
Una barrera anterior a app solo admite GET de las dos rutas A2; las rutas de login,
logout y cualquier otra ruta o método quedan inaccesibles por este servidor.

## Qué es real y qué se simula

Reales: aplicación Express, parser de cookies, authenticate, authorize(Role.ADMIN),
Zod, controladores, servicios, repositorio, cliente Prisma, adaptador y PostgreSQL.
No se simulan consultas, respuestas del repositorio ni filas.

Único mock: authService.validateSession. Reconoce tres tokens sintéticos en memoria
y devuelve un AuthContext ADMIN, USER/STUDENT o USER/TEACHER. Es exclusivo de Vitest,
no constituye un endpoint o mecanismo de autenticación en producción. No lee, crea,
revoca ni renueva sesiones. No utiliza cuentas personales ni sus cookies.

Esto prueba autorización por rol y tratamiento de cookie ausente; no prueba hashing
de tokens reales, caducidad, revocación, carga de usuario real, bloqueo de cuentas,
login, flags de cookies ni protección CSRF. Esas garantías necesitan otra autorización
y un plan de sesiones auténticas. No inferirlas de esta suite.

## Fixtures y casos

La identidad del curso proviene del inventario confirmado del ensayo:
3626434a-1d72-42ee-850e-40c781d56fd9. Se verifica mediante SELECT su existencia,
slug igual al UUID, título Ensayo y ausencia de borrado. Los identificadores de las
evaluaciones se descubren por courseId, nunca mediante creación o valores inventados.

Se requieren al menos dos evaluaciones existentes para paginación, un máximo de
100 para la comparación acotada, y otro curso existente para probar aislamiento.
Del segundo curso solo se descubre su id; no se consultan estudiantes. Si faltan
estas condiciones, falla la preparación sin recrear fixtures ni omitir casos.

Trece casos preparados:

- Listado ADMIN real y formato/enlaces de versión seguros.
- Detalle ADMIN y comparación de borrador/puntero/historial con Prisma.
- Dos páginas y repetición del orden estable.
- Filtros DRAFT, PUBLISHED y ARCHIVED, conservados en la segunda página (tres casos).
- Aislamiento respecto de otro curso existente.
- UUID inválidos.
- Recursos inexistentes comprobados mediante SELECT.
- USER y TEACHER/USER rechazados por authorize real (dos casos).
- Cookie ausente.
- Router deshabilitado por defecto.

No se presupone que las tablas estén vacías. Se aceptan resultados vacíos de un filtro
solo cuando coinciden con las consultas reales. Un fallo SQL nunca se convierte en
una respuesta vacía válida. No se imprimen cuerpos, credenciales, filas ni claves.

Antes y después se comparan en memoria id, estado, revisión, versión vigente y
recuentos de versiones/intentos del curso sintético. Esta comprobación acotada no es
un hash completo de todos los datos históricos. La protección contra escrituras
descansa además en las transacciones READ ONLY y en que no se llama a rutas mutantes.
Ejecutar sin otros procesos modificando el ensayo para evitar diferencias concurrentes.

## Ejecución autorizada desde PowerShell

Usar la sesión que ya tiene OFFICIAL_TEST_DATABASE_URL, sin copiarla al chat:

```powershell
Set-Location -LiteralPath 'C:\Users\kayno\Desktop\Proyecto Practica Profesional MINEDUC\plataforma-kaqchikel'
if ([string]::IsNullOrWhiteSpace($env:OFFICIAL_TEST_DATABASE_URL)) {
    throw 'Falta la variable exclusiva de ensayo.'
}
$env:OFFICIAL_TEST_ENV = 'disposable-development'
pnpm --filter @kaqchikel/api test:official:admin-read
```

Este comando selecciona solo admin-read.http.ts, no las suites antiguas ni los diez
casos Prisma A1. No requiere abrir una sesión de navegador ni arrancar un servidor
público. Esperado: 13 casos aprobados, sin nuevas sesiones o registros.
Si falla el preflight, permisos o fixtures, detenerse y compartir solo el resumen
saneado. No renovar credenciales, conceder permisos ni reparar fixtures automáticamente.

Codex únicamente ejecuta typecheck, lint y test:official:mock en esta preparación.
Las 13 pruebas PostgreSQL no se declaran aprobadas hasta ejecutarlas en el ensayo.
