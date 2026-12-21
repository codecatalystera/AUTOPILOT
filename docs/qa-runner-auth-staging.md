# Isolated authentication test target

This guide configures login tests without sending test credentials to the production AUTOPILOT QA service or its production identity store.

## Why a separate frontend staging service is required

The current internal backend staging service is a backend-only service. It exposes backend health, AI, and memory routes; it does not host the frontend authentication routes.

The password endpoint `POST /api/auth/login-password` is implemented by the frontend server. It is a secondary-admin password login route, not the normal developer Supabase sign-in flow. It requires an active, verified secondary-admin record in that frontend service's own database. The primary team-admin account is deliberately excluded from this password route.

Do not point these tests at the production frontend URL, and do not use production user credentials.

## Create a separate staging frontend

Create a second Render Web Service from the same repository and `main` branch:

- Name: `autopilot-qa-app-staging`
- Root directory: `frontend`
- Runtime: Node
- Build command: `npm install && npm run build`
- Start command: `npm start`
- Health check: `/api/health`
- Use a staging-only `APP_URL`, `AUTH_SESSION_SECRET`, and separate Supabase project URL/publishable key.
- Use a staging-only application database and data directory. Never reuse production auth/database credentials.

Keep the service access and its test accounts restricted to the team where possible. If using Render's free ephemeral filesystem, treat local SQLite/auth state as disposable: it can be lost on restart or redeploy. Use a supported persistent database/disk strategy before relying on long-lived test accounts.

## Staging-only rate-limit configuration

Set these variables on the staging frontend service only:

```env
AUTOPILOT_STAGING_MODE=true
QA_AUTH_LOGIN_RATE_LIMIT_MAX=9
```

The override is applied only when `AUTOPILOT_STAGING_MODE` is exactly `true`. Without that explicit flag, the login-password route keeps the default limit of 30 attempts per five-minute window. Values outside 1–30 are ignored.

Never add these two variables to the production frontend service.

## Configure the staging app's runner

For the staging frontend service, configure its internal runner profile to target its own staging URL:

```env
QA_RUNNER_INTERNAL_TARGET_URL=https://YOUR-STAGING-FRONTEND.onrender.com
QA_RUNNER_INTERNAL_ALLOWED_PATH_PREFIXES=/api/auth/login-password
QA_RUNNER_INTERNAL_SECRET_TEST_ADMIN_EMAIL=your-secondary-admin-test-email
QA_RUNNER_INTERNAL_SECRET_TEST_ADMIN_PASSWORD=your-test-account-password
QA_RUNNER_INTERNAL_SECRET_TEST_ADMIN_WRONG_PASSWORD=a-deliberately-wrong-test-password
```

Replace the example hostname and secret values in Render, not in the browser or Git repository. The test account must be a staging-only secondary admin with a verified email, active status, and a password. Do not configure `ADMIN_SECONDARY_TOTP_SECRET` on this test service if the intended fixture is password-only. Do not use the primary team-admin email.

The current production app's internal runner profile should remain pointed at the backend-only staging service; do not overwrite it with the auth staging URL. This keeps the existing backend test target isolated from the new authentication target.

## Use the contract example in Test Generator

On the staging AUTOPILOT QA app:

1. Open **Test Generator**.
2. Keep the login requirement or describe the desired authentication behavior.
3. Select **Insert AUTOPILOT login example** under **Execution API Contract**.
4. Select **AUTOPILOT QA (internal staging)**.
5. Generate the cases and inspect every request plan before execution.
6. Run the positive, invalid-password, injection, and missing-password cases only against the isolated staging app.
7. Wait until five minutes have passed since the last login attempt from the runner's egress IP, then select the rate-limit case by itself. It deliberately contains ten sequential attempts and uses the full ten-request suite budget.

The example uses server-side secret placeholders. The runner resolves them from the internal profile's Render environment variables. Actual values are never included in the generated plan, browser payload, or run result.

## Boundaries and expected behavior

- Runner supports only declarative GET/POST requests; it does not run arbitrary source code or shell commands.
- The suite budget is 10 HTTP requests total; a single case may use up to 10 sequential requests.
- The login rate-limit counter is per client IP and endpoint and has a five-minute window. A rate-limit test can affect additional tests from the same egress IP until that window resets.
- The positive login test needs a valid staging-only secondary-admin fixture. If the fixture is absent, keep the case blocked or failed; do not substitute production credentials.
- SQL-injection input should be a harmless validation probe. It must not attempt destructive statements or data extraction.
- A generated plan is still only a proposal. Inspect it and confirm its paths are on the configured staging allowlist before running.
