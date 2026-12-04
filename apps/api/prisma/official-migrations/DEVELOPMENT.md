# Entorno funcional de evaluaciones oficiales — F1

## 1. Propósito

Entorno independiente para desarrollar y probar las
interfaces administrativas y estudiantiles de evaluaciones.

No está autorizado para producción ni para la base principal.

## 2. Infraestructura

- PostgreSQL: contenedor kaqchikel-postgres.
- Puerto PostgreSQL: localhost:5433.
- Base: kaqchikel_evaluaciones_dev.
- Usuario: kaqchikel_evaluaciones_dev_app.
- Backend: http://127.0.0.1:4001.
- Frontend: http://127.0.0.1:3002.
- NODE_ENV: development.
- ASSESSMENTS_DEV_MODE: local-functional.

La base utiliza un usuario sin privilegios especiales.

## 3. Migraciones

El historial funcional contiene:

- 16 migraciones habituales.
- Una migración derivada de evaluaciones oficiales.
- 38 tablas en el esquema public.
- 15 triggers de integridad académica habilitados.

Migración original:

20261119090000_add_official_assessments

SHA256:

c1b9c3218d1481cd4cd162b852b874b37261e1652a9c02ced5013f72f25e13bc

Migración derivada:

20261119090001_add_official_assessments_dev

SHA256:

e2c0027912e4b286e1b4e4656c91bcf098c8e312e33ab4f21079d4f4b94e564a

La migración original permanece intacta.

La variante modifica exclusivamente el bloque inicial
de autorización del destino y establece el marcador
transaccional requerido.

## 4. Reproducibilidad

Desde la raíz del repositorio:

    powershell.exe -NoProfile -File ".\scripts\prepare-assessments-dev.ps1"

El generador prepara un historial combinado dentro de
apps/api/.cache y verifica ambos checksums.

No realiza operaciones sobre PostgreSQL.

Para aprovisionar una base nueva:

1. Crear la base y el usuario de desarrollo autorizados.
2. Revocar los privilegios de PUBLIC sobre la nueva base.
3. Verificar la identidad y los privilegios del usuario.
4. Aplicar las 16 migraciones habituales mediante una
   configuración Prisma aislada.
5. Generar la migración derivada.
6. Ejecutarla mediante psql con ON_ERROR_STOP=1.
7. Confirmar COMMIT y verificar tablas y triggers.
8. Registrar la variante mediante prisma migrate resolve
   --applied, utilizando el historial combinado.
9. Verificar prisma migrate status.
10. Crear un administrador mediante el seed existente,
    después de validar el destino.

Este procedimiento requiere una base de desarrollo nueva.
No debe repetirse sobre una base ya aprovisionada.

## 5. Verificar el entorno

Desde la raíz:

    powershell.exe -NoProfile -File ".\scripts\assessments-dev.ps1" -Mode verify

Resultado esperado:

- DEV_DATABASE_IDENTITY_OK
- DEV_MIGRATION_CHECKSUM_OK
- DEV_DATABASE_PREFLIGHT_OK

## 6. Iniciar el backend

    powershell.exe -NoProfile -File ".\scripts\assessments-dev.ps1" -Mode api

Introducir la contraseña del usuario PostgreSQL.

## 7. Iniciar el frontend

En una terminal independiente:

    powershell.exe -NoProfile -File ".\scripts\assessments-dev.ps1" -Mode web

Acceder a:

http://127.0.0.1:3002/login

Administrador de desarrollo:

admin-evaluaciones@example.invalid

Las contraseñas no deben almacenarse en el repositorio.

## 8. Restricciones

- No modificar el archivo .env habitual.
- No ejecutar migrate reset ni db push.
- No modificar la migración oficial original.
- No utilizar datos personales reales.
- No habilitar el módulo en producción.
- No utilizar la base de ensayo automatizado.
- No publicar archivos de .cache.
- No utilizar el almacenamiento multimedia compartido.

El backend escucha exclusivamente en 127.0.0.1.

El almacenamiento multimedia está deshabilitado
y el correo funciona en modalidad log.

## 9. Verificaciones de F1

Fecha: diciembre de 2026.

- Migraciones aplicadas: 17.
- Intentos revertidos históricos: 2.
- Migraciones sin resolver: 0.
- Tablas: 38.
- Triggers habilitados: 15.
- Pruebas de configuración funcional: 25 aprobadas.
- Pruebas administrativas: 98 aprobadas.
- Pruebas de aislamiento oficial: 28 aprobadas.
- ESLint y TypeScript: aprobados.
- Pruebas funcionales manuales: aprobadas.
- Verificación del script de arranque: aprobada.

## 10. Limitaciones

El entorno comparte la instancia PostgreSQL con las
otras bases, aunque utiliza una base y un usuario propios.

La variante es exclusiva para desarrollo funcional.

Su existencia no constituye una autorización para
desplegar las evaluaciones oficiales en producción.
