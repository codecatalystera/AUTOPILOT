# Supabase PostgreSQL migration runbook

## Status

This branch contains the PostgreSQL schema, server-side pool foundation, and a guarded one-time SQLite data migration utility. The application still uses SQLite for request handling; it has **not** switched to PostgreSQL. Do not merge or deploy as a completed persistence migration.

Supabase project: `ifsgjstixurnufnektwt` (Mumbai / ap-south-1).

## Current application constraints

- The frontend server uses Node.js `node:sqlite` through `DatabaseSync` in `frontend/server/db.ts`.
- Database calls are synchronous and spread across authentication, OAuth, admin, telemetry, feedback, and reporting routes.
- The current session cookie is only useful while its matching server-side session row and user row survive.
- Admin authentication state is also persisted in a local JSON file (`.autopilot-auth.json`).
- Replacing the SQLite connection with an asynchronous PostgreSQL driver requires converting callers to async operations and updating route handlers. A connection-string-only change is not sufficient.

## Supabase schema foundation

The initial schema covers:
- users and linked OAuth accounts
- sessions, email verification tokens, and password reset tokens
- GitHub repository connections
- Hindsight and AI request telemetry
- feedback submissions and admin audit logs
- admin TOTP secrets and singleton admin auth state

RLS is enabled on every table. No `anon` or `authenticated` grants or policies are present; this is intentional for server-only access. A privileged backend connection is required. Never put its credentials in frontend code or any `VITE_*` / `NEXT_PUBLIC_*` variable.

## Current code foundations (18 December 2026)

- `frontend/server/postgres.ts` provides a server-only `pg.Pool`, verified TLS, a startup connection check, parameterized query helper, transaction helper, and pool shutdown helper.
- `frontend/scripts/migrate-sqlite-to-postgres.ts` transfers the 11 SQLite tables and the existing `.autopilot-auth.json` values into the 12 PostgreSQL tables. It uses one PostgreSQL transaction, locks the destination tables, refuses to proceed unless every destination table is empty, and checks row counts before commit.
- The utility does not delete or modify the SQLite source. It also refuses to generate missing auth-state values; the existing team-code salt/hash and primary TOTP secret must be present.
- The utility is a one-time guarded import, not an automatic startup task. Do not run it against the live Supabase project until a verified SQLite backup and an isolated rehearsal are available.

Example command (run only in a trusted server-side environment where both source files are present; never put credentials in shell history or commit them):

```sh
npm run migrate:sqlite-to-postgres
```

The command reads `DATABASE_URL`, `SQLITE_DB_PATH` (default `.autopilot-qa.db`), and `AUTH_STATE_PATH` (default `.autopilot-auth.json`). The database URL must be a private environment secret. A destination containing any records is intentionally rejected; do not truncate production tables to make this utility run.

## Connection configuration

Render runs a persistent Node server, but its outbound network may be IPv4-only. Use the Supabase **shared pooler, session mode** connection string copied from the project's Connect dialog unless the Render service's network is confirmed to support the direct IPv6 endpoint.

Add the connection string only as a private Render environment secret named:

```text
DATABASE_URL
```

Use SSL. Do not commit the connection string, database password, service-role key, or any token to Git. Do not paste credentials into chat.

Supabase's current connection guidance:
- https://supabase.com/docs/guides/database/connecting-to-postgres
- https://supabase.com/docs/guides/database/connecting-to-postgres/pooling-and-limits

## Required implementation sequence

1. Keep the PostgreSQL driver and lockfile synchronized with the package manager.
2. Complete the server-only connection pool with SSL configuration appropriate to the Supabase pooler, bounded pool size, startup validation, graceful shutdown, and health checks.
3. Introduce typed repository functions for each domain. Use parameterized SQL; never interpolate user input into SQL.
4. Convert every SQLite call site. Preserve transaction boundaries, uniqueness constraints, case-insensitive email lookup, timestamps, and SQLite boolean/integer semantics.
5. Move admin auth state from local JSON to durable PostgreSQL storage or explicitly retain stable secret-backed environment configuration. Do not silently regenerate TOTP material on restart.
6. Add tests for registration, email verification, login, cookie restoration after process restart, session expiry/revocation, OAuth linking, admin authorization, feedback, audit logging, and telemetry.
7. Review and test the guarded one-time migration utility before running it. It requires an empty PostgreSQL destination and refuses to overwrite existing records. Preserve password hashes, encrypted OAuth tokens, team-code hash, and TOTP secret. Require the same stable encryption key. Do not print secrets or token material.
8. Deploy to a staging service with a separate database or isolated schema. Verify health and functional flows before switching production.
9. Keep a rollback path. Do not delete or overwrite the old SQLite database until the PostgreSQL cutover has been verified and a backup exists.

## Acceptance criteria

- No application route imports or calls `node:sqlite`.
- All persisted account/session/admin state survives a Render restart and redeploy.
- Login remains restored after browser refresh and server restart until the session expires or is revoked.
- Anonymous and ordinary authenticated Data API roles cannot access server-only tables.
- Backend database credentials never appear in built frontend assets or logs.
- TypeScript, lint, backend tests, migration tests, and staging smoke tests pass.
- The live Render service is not switched until the above criteria are met.

## Source audit (18 December 2026)

The first implementation audit inspected the current branch versions of:
- `frontend/server/db.ts` (761 lines)
- `frontend/server/authRoutes.ts` (2,132 lines)
- `frontend/server/adminRoutes.ts` (1,025 lines)

The complete `frontend/server/` directory contains four modules: `db.ts`, `authRoutes.ts`, `adminRoutes.ts`, and `oauth.ts`. The separate `frontend/server.ts` is the HTTP entry point. The full inventory found **134 synchronous `db.prepare(...)` call sites**:
- `frontend/server/db.ts`: 16
- `frontend/server/authRoutes.ts`: 59
- `frontend/server/adminRoutes.ts`: 59
- `frontend/server/oauth.ts`: 0 (OAuth state is held in an in-memory map, not SQLite)
- `frontend/server.ts`: 0 direct SQL call sites; it imports the synchronous AI telemetry writer and calls it from AI request handlers.

The 134 SQL call sites are therefore the complete count for the inspected server modules, not just a lower bound. The authentication module also exposes synchronous session resolution, session creation, linked-provider lookup, and admin TOTP access; the Express entry point calls the session resolver directly. The database module performs schema creation and admin seeding during module import, so startup must become an explicit awaited initialization step before the HTTP listener starts.

### Migration hazards confirmed in source

- Authentication middleware currently resolves sessions synchronously. It must become async-aware and propagate database errors without accidentally treating infrastructure failures as unauthenticated users.
- Session creation, session lookup/last-active update, user lookup, OAuth account linking, token verification/reset consumption, and admin TOTP reads/writes must preserve their existing atomicity and expiry semantics.
- Route handlers in both route modules use synchronous database reads/writes inside Express callbacks. They must be converted end-to-end; wrapping only the driver or changing `?` placeholders to `$1` would leave broken behavior.
- The current primary admin TOTP secret and team-code hash are loaded from `.autopilot-auth.json`. The primary TOTP secret is not currently read from `admin_totp_secrets`; migration must explicitly preserve the existing secret and team-code hash or use stable secret-backed configuration. Generating a replacement on startup would lock out administrators.
- The encryption key for stored OAuth/GitHub tokens is derived from `AUTH_SESSION_SECRET`. That secret must remain identical across the cutover or previously encrypted tokens cannot be decrypted.
- The schema has both SQLite-era integer boolean fields and PostgreSQL boolean columns/types to reconcile. Repository mappers must normalize PostgreSQL return values to the existing DTO expectations.
- Admin/reporting SQL uses SQLite-specific constructs such as `substr(...)`, positional `?` parameters, and SQLite result metadata (`changes`). These need deliberate PostgreSQL equivalents and route-level tests.

### Safe implementation gate

Do not introduce a partial adapter that makes synchronous functions return promises, and do not switch the production service to PostgreSQL until the complete call-site inventory, async conversion, transaction review, test suite, and staging verification are complete. The current branch remains schema + runbook only; no application persistence code or Render environment has been changed by this audit.

### Complete module inventory (18 December 2026)

| File | Lines | SQL call sites | Database integration notes |
|---|---:|---:|---|
| `frontend/server/db.ts` | 761 | 16 | SQLite connection, schema DDL, admin seeding, session/auth helpers, audit and telemetry writers |
| `frontend/server/authRoutes.ts` | 2,132 | 59 | Registration, login, OAuth callbacks/linking, verification/reset, admin authentication, feedback and Hindsight event routes |
| `frontend/server/adminRoutes.ts` | 1,025 | 59 | Admin user management, analytics/reporting, feedback review, health checks, audit logs |
| `frontend/server/oauth.ts` | 139 | 0 | OAuth state/nonce/PKCE records are process-memory only; multi-instance/restart behavior should be reviewed separately, but it is not a SQLite call site |
| `frontend/server.ts` | 885 | 0 direct | HTTP entry point; imports session lookup and synchronous AI telemetry writer, and calls them in request handlers |

The inventory was based on the complete directory listing and complete source contents on `feat/supabase-postgres-persistence`. No additional source modules exist under `frontend/server/` in that branch at the time of this audit.


### Express route conversion inventory (18 December 2026)

A route-by-route scan found 31 routes in `authRoutes.ts` and 14 in `adminRoutes.ts`.

- In `authRoutes.ts`, 8 routes already declare an async handler and 23 use synchronous handlers. Many synchronous handlers perform multiple SQL operations. All database-dependent handlers must be audited individually; routes that currently have no direct SQL may still depend on the session middleware.
- In `adminRoutes.ts`, only 1 of 14 routes is async today (the health endpoint); the other 13 are synchronous. The overview endpoint alone contains 20 SQL call sites.
- The Express entry point's `requireAuth` middleware and `getAuthFromRequest` helper currently rely on synchronous session resolution. Converting the database driver requires converting this middleware and all call sites, including AI endpoints that call `getAuthFromRequest` directly.
- The current telemetry write helpers (`recordAiRequestLog`, `recordHindsightEvent`, and `recordAuditLog`) are synchronous and are called from request paths. Their callers must await durable writes or deliberately handle failures without creating unhandled promise rejections.

This route inventory is a conversion checklist, not a claim that the handlers have been refactored. No application source has been changed in this audit step.
