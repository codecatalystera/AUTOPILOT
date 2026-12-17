import {
  ActivityEvent,
  AdminUser,
  BugReport,
  MemoryNode,
  MemoryOpLog,
  ProjectWorkspace,
  TestRun,
  WorkspaceNotification,
  WorkspaceSettings,
} from "../types";

export const INITIAL_PROJECTS: ProjectWorkspace[] = [
  { id: "proj-core", name: "AUTOPILOT Core", environment: "Production Staging" },
  { id: "proj-checkout", name: "Checkout & Webhooks", environment: "Sandbox" },
  { id: "proj-auth", name: "Auth & Identity", environment: "Staging" },
];

export const INITIAL_ADMINS: AdminUser[] = [
  { name: "Dhanraj", email: "dhanraj@codecatalyst.dev", role: "Integration Lead", initials: "DK" },
  { name: "Bunny", email: "bunny@codecatalyst.dev", role: "Backend 1", initials: "BN" },
  { name: "Prasad", email: "prasad@codecatalyst.dev", role: "Backend 2", initials: "PR" },
  { name: "Vasathya", email: "vasathya@codecatalyst.dev", role: "Frontend 1", initials: "VS" },
  { name: "Sahasra", email: "sahasra@codecatalyst.dev", role: "Frontend 2", initials: "SH" },
  { name: "Karthik", email: "karthik@codecatalyst.dev", role: "QA & Testing", initials: "KR" },
];

export const TEAM_MEMBERS = [
  { name: "Dhanraj", role: "Team Leader & Integration Lead" },
  { name: "Bunny", role: "Backend 1 · Node.js, Express & Groq API" },
  { name: "Prasad", role: "Backend 2 · Hindsight Memory & Runner" },
  { name: "Vasathya", role: "Frontend 1 · AI Testing & Bug Submission" },
  { name: "Sahasra", role: "Frontend 2 · Dashboard, History & Memory" },
  { name: "Karthik", role: "QA & Testing" },
];

export const INITIAL_TEST_RUNS: TestRun[] = [
  {
    id: "TEST-210",
    name: "Auth JWT Refresh Flow",
    executedAt: "Dec 16, 00:02",
    type: "Source Code",
    status: "Passed",
    duration: "1.18s",
    issues: 0,
    summary: "Single-flight mutex queue prevented concurrent 401 refresh collisions across 25 parallel requests.",
    logs: [
      "> Target: src/auth/refreshInterceptor.ts",
      "> Spawning 25 parallel 401 refresh assertions...",
      "> PASS: Single refresh token issued and shared across callers (1.18s)",
    ],
  },
  {
    id: "TEST-209",
    name: "Checkout Stripe Webhook",
    executedAt: "Dec 15, 23:18",
    type: "Bug Repro",
    status: "Failed",
    duration: "2.45s",
    issues: 3,
    relatedBugId: "QA-104",
    summary: "Concurrent Stripe webhook deliveries bypassed !existing check before record(event.id) committed.",
    logs: [
      "> Target: src/webhooks/stripeHandler.ts:6-9",
      "> Sending 2 concurrent payment_intent.succeeded webhooks (evt_3Qx9Lk2e)...",
      "> FAIL: Order ord_98412 marked paid twice before DB event lock committed.",
    ],
  },
  {
    id: "TEST-208",
    name: "Hindsight Memory Recall",
    executedAt: "Dec 15, 22:40",
    type: "Scenario",
    status: "Running",
    duration: "—",
    issues: 0,
    summary: "Evaluating semantic recall relevance across 412 indexed QA knowledge nodes.",
    logs: [
      "> Querying Hindsight vector context for webhook idempotency...",
      "> Matched MEM-412 (96% relevance) · awaiting verification pass...",
    ],
  },
  {
    id: "TEST-191",
    name: "Rate Limiter Middleware",
    executedAt: "Dec 15, 21:05",
    type: "Requirement",
    status: "Passed",
    duration: "0.84s",
    issues: 0,
    summary: "Sliding window counter accurately emitted HTTP 429 and Retry-After headers under 25-request burst.",
    logs: [
      "> Target: src/middleware/rateLimit.ts",
      "> Burst check: 25 concurrent POST /api/auth/login requests",
      "> PASS: Requests 6-25 rejected with 429 Too Many Requests (0.84s)",
    ],
  },
];

export const INITIAL_BUGS: BugReport[] = [
  {
    id: "QA-104",
    title: "Webhook signature race condition",
    description:
      "Concurrent Stripe webhook deliveries bypass idempotency check before event.id is persisted, causing duplicate order state updates.",
    severity: "Critical",
    status: "Open",
    priority: "P0 - Immediate",
    relatedTest: "TEST-209",
    created: "2026-12-15 13:40",
    updated: "2026-12-15 14:22",
    stepsToReproduce: [
      "Send two identical Stripe payment_intent.succeeded webhooks within 50ms.",
      "Observe both requests query db.orders.findByEventId(event.id) simultaneously.",
      "Verify both pass the !existing guard before record(event.id) commits.",
    ],
    expectedResult:
      "Only the first webhook processes markPaid(); the concurrent retry returns 200 OK as a deduplicated no-op.",
    actualResult:
      "Both webhook workers execute markPaid(), triggering duplicate fulfillment and invoice emails.",
    suggestedFix:
      "const locked = await redis.set(`webhook:${event.id}`, '1', 'EX', 300, 'NX');\nif (!locked) return res.status(200).json({ deduplicated: true });",
    linkedMemory: "MEM-412",
    history: [
      { event: "Linked Hindsight MEM-412", timestamp: "Dec 15 · 14:22 UTC", tone: "secondary" },
      { event: "Created from TEST-209 failure", timestamp: "Dec 15 · 13:40 UTC", tone: "default" },
    ],
  },
  {
    id: "QA-103",
    title: "Stale JWT token cached on 401 retry",
    description:
      "Parallel API requests receiving 401 Unauthorized each invoke refreshAuthToken() independently without a shared promise mutex, invalidating the newly issued refresh token.",
    severity: "High",
    status: "In Progress",
    priority: "P1 - High",
    relatedTest: "TEST-198",
    created: "2026-12-14 09:15",
    updated: "2026-12-14 11:30",
    stepsToReproduce: [
      "Allow the access JWT token to expire while 4 dashboard requests are queued.",
      "Fire all 4 API requests concurrently.",
      "Observe refreshAuthToken() executing 4 times and rotating tokens out of order.",
    ],
    expectedResult:
      "All 4 concurrent requests await a single-flight refresh promise and retry with the fresh token.",
    actualResult:
      "Requests 2-4 fail with 401 Invalid Refresh Token after request 1 rotates the token.",
    suggestedFix:
      "let inflightRefresh: Promise<string> | null = null;\nexport function refreshOnce() { return (inflightRefresh ??= doRefresh().finally(() => { inflightRefresh = null; })); }",
    linkedMemory: "MEM-409",
    history: [
      { event: "Matched Hindsight MEM-409 (92% relevance)", timestamp: "Dec 14 · 11:30 UTC", tone: "secondary" },
      { event: "Assigned to Dhanraj", timestamp: "Dec 14 · 09:20 UTC", tone: "default" },
    ],
  },
  {
    id: "QA-101",
    title: "Rate limiter header drift under burst",
    description:
      "X-RateLimit-Remaining header reported negative values during parallel burst spikes before sliding window pruning ran.",
    severity: "Medium",
    status: "Resolved",
    priority: "P2 - Normal",
    relatedTest: "TEST-191",
    created: "2026-12-12 10:12",
    updated: "2026-12-12 17:45",
    stepsToReproduce: [
      "Send 25 concurrent POST /api/auth/login requests within 100ms.",
      "Inspect X-RateLimit-Remaining headers on rejected 429 responses.",
    ],
    expectedResult: "X-RateLimit-Remaining clamps to 0 and Retry-After is an integer >= 1.",
    actualResult: "Header emitted negative counts (-3) under concurrent Redis pipeline updates.",
    suggestedFix: "const remaining = Math.max(0, limit - currentCount);",
    linkedMemory: "MEM-405",
    history: [
      { event: "Marked Resolved after TEST-191 pass", timestamp: "Dec 12 · 17:45 UTC", tone: "success" },
      { event: "Created from TEST-191", timestamp: "Dec 12 · 10:12 UTC", tone: "default" },
    ],
  },
  {
    id: "QA-097",
    title: "Sandbox storage SecurityError on Safari",
    description:
      "Direct window.localStorage access inside sandboxed preview iframes throws SecurityError on opaque origins.",
    severity: "Low",
    status: "Closed",
    priority: "P2 - Normal",
    relatedTest: "TEST-184",
    created: "2026-12-10 08:50",
    updated: "2026-12-10 15:10",
    stepsToReproduce: [
      "Open preview workspace inside a sandboxed iframe without allow-same-origin.",
      "Trigger preference persistence on initial render.",
    ],
    expectedResult: "Client falls back gracefully to in-memory session state without uncaught exceptions.",
    actualResult: "Uncaught DOMException: SecurityError prevented UI initialization.",
    suggestedFix: "try { localStorage.setItem(k, v); } catch { /* fallback to memory */ }",
    linkedMemory: "MEM-398",
    history: [
      { event: "Closed and verified across Safari 18", timestamp: "Dec 10 · 15:10 UTC", tone: "success" },
      { event: "Retained in Hindsight as MEM-398", timestamp: "Dec 10 · 11:15 UTC", tone: "secondary" },
    ],
  },
];

export const INITIAL_MEMORIES: MemoryNode[] = [
  {
    memId: "MEM-412",
    category: "Successful fixes",
    title: "Enforce idempotency keys on Stripe webhook retries",
    body: "Deduplicating webhook events by event.id in Redis prevented duplicate order state mutations under concurrent delivery.",
    fix: "Acquire Redis SETNX lock by event.id before DB write.",
    reason:
      "Concurrent Stripe webhook retry / duplicate event.id signature matches prior order-state race in QA-104.",
    date: "2026-12-15 14:22 UTC",
    shortDate: "Dec 15",
    confidence: "96% (High)",
    relevance: "96%",
    source: "QA-104 · TEST-209",
    test: "TEST-209 · Checkout Webhook",
    bug: "QA-104 · Signature Race",
    recalls: 7,
    verified: true,
  },
  {
    memId: "MEM-409",
    category: "Repeated bugs",
    title: "Stale JWT token cached across 401 refresh interceptor",
    body: "Occurred 3 times across auth refactors when parallel requests trigger concurrent refresh calls without a mutex queue.",
    fix: "Use a single-flight mutex promise around token refresh.",
    reason:
      "Parallel 401 refresh requests without a single-flight mutex match auth concurrency failure QA-103.",
    date: "2026-12-14 09:40 UTC",
    shortDate: "Dec 14",
    confidence: "92% (High)",
    relevance: "92%",
    source: "QA-103 · TEST-198",
    test: "TEST-198 · Auth JWT Refresh",
    bug: "QA-103 · Stale Token 401",
    recalls: 5,
    verified: false,
  },
  {
    memId: "MEM-405",
    category: "Testing patterns",
    title: "Always assert rate-limiter headers under burst concurrency",
    body: "Single-threaded sequential requests miss sliding-window drift; spawn 20+ parallel calls in AI-generated scenarios.",
    fix: "Run Promise.all with 25 concurrent requests and assert Retry-After.",
    reason:
      "Burst 429 rate-limit query matches parallel concurrency assertion pattern TEST-191.",
    date: "2026-12-12 18:05 UTC",
    shortDate: "Dec 12",
    confidence: "89% (High)",
    relevance: "89%",
    source: "TEST-191",
    test: "TEST-191 · Rate Limiter",
    bug: "QA-101 · Header Drift",
    recalls: 4,
    verified: true,
  },
  {
    memId: "MEM-398",
    category: "Known issues",
    title: "Sandboxed iframe storage throws SecurityError on opaque origin",
    body: "Wrap localStorage and sessionStorage reads in try/catch blocks across all client preview bundles.",
    fix: "Guard storage access with try/catch.",
    reason: "Opaque origin storage exception matches sandboxed preview failure QA-097.",
    date: "2026-12-10 11:15 UTC",
    shortDate: "Dec 10",
    confidence: "94% (High)",
    relevance: "94%",
    source: "QA-097 · TEST-184",
    test: "TEST-184 · Preview Sandbox",
    bug: "QA-097 · Storage SecurityError",
    recalls: 3,
    verified: true,
  },
];

export const INITIAL_MEMORY_OPS: MemoryOpLog[] = [
  {
    id: "op-1",
    opType: "RECALL · Auth Refresh",
    summary: "Injected 3 prior token patterns",
    toneClass: "text-secondary",
    time: "8m ago",
  },
  {
    id: "op-2",
    opType: "RETAIN · Fix Verified",
    summary: "Stored backoff guard for 429s",
    toneClass: "text-success",
    time: "1h ago",
  },
  {
    id: "op-3",
    opType: "LINK · Bug QA-104",
    summary: "Connected to Repeated Bugs",
    toneClass: "text-info",
    time: "3h ago",
  },
];

export const INITIAL_ACTIVITIES: ActivityEvent[] = [
  {
    id: "act-1",
    label: "Test Passed",
    tone: "success",
    time: "10m ago",
    description: "Auth JWT Refresh Flow verified with 0 detected issues.",
  },
  {
    id: "act-2",
    label: "Bug Linked",
    tone: "error",
    time: "42m ago",
    description: "QA-104 created from Checkout Stripe Webhook failure.",
  },
  {
    id: "act-3",
    label: "Memory Recalled",
    tone: "secondary",
    time: "2h ago",
    description: "MEM-412 (96% relevance) matched for Stripe webhook idempotency.",
  },
];

export const INITIAL_NOTIFICATIONS: WorkspaceNotification[] = [
  {
    id: "notif-1",
    title: "Critical defect QA-104 active",
    detail: "Checkout Stripe Webhook failed concurrency assertion (TEST-209).",
    time: "12m ago",
    unread: true,
    targetPage: "bug-detail",
    bugId: "QA-104",
  },
  {
    id: "notif-2",
    title: "Hindsight recalled MEM-412 (96%)",
    detail: "Idempotency key lock pattern matched Stripe webhook failure.",
    time: "42m ago",
    unread: true,
    targetPage: "memory-center",
  },
];

export const INITIAL_SETTINGS: WorkspaceSettings = {
  displayName: "Dhanraj",
  email: "dhanraj@codecatalyst.dev",
  defaultLanguage: "TypeScript",
  themePreference: "dark",
  failureNotifications: true,
};

export const WEEKLY_EXECUTION_ACTIVITY = [
  { day: "Mon", passed: 14, failed: 3 },
  { day: "Tue", passed: 18, failed: 2 },
  { day: "Wed", passed: 16, failed: 4 },
  { day: "Thu", passed: 22, failed: 2 },
  { day: "Fri", passed: 19, failed: 3 },
  { day: "Sat", passed: 15, failed: 2 },
  { day: "Today", passed: 25, failed: 3, highlight: true },
];
