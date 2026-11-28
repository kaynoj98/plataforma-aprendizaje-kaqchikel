# Official Assessment Migrations — Stage 7.2

## Status

Implemented and verified in an isolated development database.

Not authorized for deployment to the main database.

## Migration

20261119090000_add_official_assessments

## SHA256

c1b9c3218d1481cd4cd162b852b874b37261e1652a9c02ced5013f72f25e13bc

## Purpose

Preserve the original PostgreSQL migration for the official assessment module, including its database models, constraints, indexes and integrity mechanisms.

## Isolation

This directory is intentionally separated from the active Prisma migration history.

The official assessment module remains protected by its isolated environment configuration and feature flag.

The main Prisma schema contains the official assessment models, but the corresponding migration has not been incorporated into the active migration history.

## Deployment Restrictions

- Do not modify the original migration.
- Preserve its SHA256 checksum.
- Do not apply this migration to the main database without explicit authorization.
- Do not use Prisma db push to bypass the migration history.
- Do not generate a replacement migration automatically.
- Review schema and migration consistency before production deployment.
- Create and verify a database backup before any authorized deployment.

## Verification

The original migration was previously applied and verified in the isolated Stage 7.2 database.

The official assessment creation, draft replacement, administrative editor and preview have been tested against the isolated environment.

The migration is retained here for version control and future controlled deployment.
