# Supabase PostgreSQL migration runbook

## Status

This branch contains the initial PostgreSQL schema foundation only. It does **not** yet switch the application from SQLite to PostgreSQL. Do not merge or deploy as a completed persistence migration.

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

1. Add a pinned PostgreSQL driver and update the lockfile using the package manager.
2. Implement a server-only connection pool with SSL, bounded pool size, startup validation, graceful shutdown, and health checks.
3. Introduce typed repository functions for each domain. Use parameterized SQL; never interpolate user input into SQL.
4. Convert every SQLite call site. Preserve transaction boundaries, uniqueness constraints, case-insensitive email lookup, timestamps, and SQLite boolean/integer semantics.
5. Move admin auth state from local JSON to durable PostgreSQL storage or explicitly retain stable secret-backed environment configuration. Do not silently regenerate TOTP material on restart.
6. Add tests for registration, email verification, login, cookie restoration after process restart, session expiry/revocation, OAuth linking, admin authorization, feedback, audit logging, and telemetry.
7. Add a one-time, idempotent migration utility for any existing SQLite records. Preserve password hashes and encrypted OAuth tokens; require the same stable encryption key. Do not print secrets or token material.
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
