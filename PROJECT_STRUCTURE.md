# AUTOPILOT QA — Project Structure

This repository is split into two deployable applications plus shared project documentation and CI workflows.

## Repository map

```text
AUTOPILOT/
├── .github/
│   └── workflows/                 # Frontend and backend CI checks
├── backend/
│   ├── src/
│   │   ├── config/                # Groq and Hindsight client configuration
│   │   ├── routes/                # AI, memory, and health API endpoints
│   │   ├── app.js                 # Express app and middleware wiring
│   │   └── server.js              # Backend process entry point
│   ├── test/                      # Backend API tests
│   ├── .env.example               # Backend environment variable template
│   └── package.json
├── frontend/
│   ├── server/                    # Express-side auth, admin, and database modules
│   │   ├── adminRoutes.ts
│   │   ├── authRoutes.ts
│   │   ├── db.ts
│   │   └── oauth.ts
│   ├── src/
│   │   ├── components/            # Shared UI such as the app shell and modals
│   │   ├── context/               # Workspace state, auth, navigation, and data actions
│   │   ├── data/                  # Seed/demo data
│   │   ├── pages/                 # Feature screens
│   │   ├── utils/                 # Client-side helpers and Hindsight suggestion logic
│   │   ├── App.tsx                # Auth guard and page routing
│   │   ├── types.ts               # Shared frontend TypeScript models
│   │   ├── index.css              # Theme tokens, global styles, and motion
│   │   └── main.tsx               # React entry point
│   ├── design/                    # Original screen design references
│   ├── server.ts                  # Frontend Express server and API proxy
│   ├── .env.example
│   └── package.json
└── PROJECT_STRUCTURE.md           # This guide
```

## How the application is layered

1. **Presentation — `frontend/src/pages`**: each page owns one product workflow (AI testing, test generation/history, bug intelligence/reports, memory, analytics, or settings).
2. **Shared UI — `frontend/src/components`**: reusable shell, navigation, modals, and feature cards.
3. **Workspace state — `frontend/src/context/WorkspaceContext.tsx`**: current user, active project, navigation, notifications, and shared workspace actions.
4. **Frontend server — `frontend/server.ts` and `frontend/server/`**: sessions, Google OAuth, database-backed auth/admin routes, and authenticated proxy calls.
5. **Backend API — `backend/src`**: Groq-powered analysis, Hindsight memory operations, and health checks.
6. **Quality checks — `.github/workflows` and `backend/test`**: CI lint/build and API tests.

## Main workspace navigation

Developer workspace:
- **Build & Test** — AI Testing, Test Generator, Test History.
- **Quality Intelligence** — Bug Intelligence, Bug Reports, Memory Center.
- **Workspace** — Profile & Settings.

Verified admin console:
- **Control Center** — Admin Overview.
- **People & Access** — Users, Registrations.
- **AI & Observability** — Hindsight Memory, AI Performance, System Health.
- **Governance** — Audit Logs, Feedback, Admin Settings.
- **Developer Tools** — QA Code Runner, Quality Coverage.

Admin-only pages remain protected by the workspace access checks. The navigation grouping is a presentation change; it does not grant permissions or expose admin pages to standard users.

## Important boundaries

- AI-generated analysis and suggested bugs are hypotheses for review, not proof of an executed test.
- The current code-analysis workflow does not execute submitted untrusted source code in an isolated sandbox.
- Hindsight-backed memory calls are remote API operations; local sample/preview data should not be described as remotely persisted memory.
- Keep API keys and session secrets in deployment environment variables. Never commit real `.env` files or paste credentials into source code.

## Where to start when changing something

- Change a page workflow in `frontend/src/pages/`.
- Change shared navigation/layout in `frontend/src/components/ShellLayout.tsx`.
- Change shared state or page access rules in `frontend/src/context/WorkspaceContext.tsx`.
- Change frontend proxy/auth behavior in `frontend/server.ts` or `frontend/server/`.
- Change AI or Hindsight API behavior in `backend/src/routes/`.
- Change theme, responsive polish, or motion in `frontend/src/index.css`.
