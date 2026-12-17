export interface CodePreset {
  id: string;
  label: string;
  testName: string;
  language: "TypeScript" | "JavaScript" | "Python" | "Go";
  target: "Integration / Webhook" | "Unit / Handler" | "API Endpoint" | "E2E Flow";
  fileLine: string;
  errorLog: string;
  code: string;
}

export const MISSING_BACKEND_CAPABILITIES = {
  testRunner: {
    endpoint: "POST /api/runner/execute",
    purpose: "Execute submitted code inside an isolated, time-limited server container/sandbox (never in the browser).",
    requestShape: "{ testName, language, target, code, timeoutMs, projectId }",
    responseShape: "{ status: 'Passed' | 'Failed' | 'Timeout', durationMs, fileLine, errorMessage, logs[], tests[] }",
  },
  hindsightSave: {
    endpoint: "POST /api/hindsight/memories",
    purpose: "Persist developer-confirmed tasks and verified fixes scoped by authenticated user & project ID with idempotency keys.",
    requestShape: "{ projectId, title, body, category, fix, verified, source, testId, bugId, idempotencyKey }",
    responseShape: "{ memId, source, date, verified, duplicate }",
  },
  hindsightRecall: {
    endpoint: "POST /api/hindsight/recall",
    purpose: "Retrieve semantically relevant prior debugging tasks scoped strictly to the authenticated user & project.",
    requestShape: "{ projectId, query, limit }",
    responseShape: "{ matches: [{ memId, title, body, fix, source, date, verified, relevance }] }",
  },
  authIsolation: {
    endpoint: "Auth / Tenant Middleware on /api/*",
    purpose: "Verify user identity on every request and enforce project-level access control so users/projects cannot access each other's history.",
  },
} as const;

export const CODE_TEST_PRESETS: CodePreset[] = [
  {
    id: "webhook-race",
    label: "Stripe Webhook Concurrency",
    testName: "Checkout Stripe Webhook Validation",
    language: "TypeScript",
    target: "Integration / Webhook",
    fileLine: "src/webhooks/stripeHandler.ts:6-9",
    errorLog:
      "Error: Order ord_98412 already marked paid for event evt_3Qx9Lk2e (concurrent retry at src/webhooks/stripeHandler.ts:7)",
    code: `export async function handleStripeWebhook(req: Request, res: Response) {
  const sig = req.headers['stripe-signature'];
  const event = stripe.webhooks.constructEvent(req.rawBody, sig, process.env.WEBHOOK_SECRET);

  // Potential race: order status updated before idempotency lock is acquired
  const existing = await db.orders.findByEventId(event.id);
  if (!existing) {
    await db.orders.markPaid(event.data.object.id);
    await db.events.record(event.id);
  }
  return res.status(200).json({ received: true });
}`,
  },
  {
    id: "webhook-fixed",
    label: "Stripe Webhook (Idempotency Lock)",
    testName: "Stripe Webhook Idempotency Guard",
    language: "TypeScript",
    target: "Integration / Webhook",
    fileLine: "src/webhooks/stripeHandler.ts:5-8",
    errorLog: "",
    code: `export async function handleStripeWebhook(req: Request, res: Response) {
  const sig = req.headers['stripe-signature'];
  const event = stripe.webhooks.constructEvent(req.rawBody, sig, process.env.WEBHOOK_SECRET);

  const locked = await redis.set(\`webhook:\${event.id}\`, '1', 'EX', 300, 'NX');
  if (!locked) return res.status(200).json({ deduplicated: true });

  await db.orders.markPaid(event.data.object.id);
  await db.events.record(event.id);
  return res.status(200).json({ received: true });
}`,
  },
  {
    id: "jwt-mutex",
    label: "Auth JWT Single-Flight Mutex",
    testName: "Auth JWT Single-Flight Refresh",
    language: "TypeScript",
    target: "Unit / Handler",
    fileLine: "src/auth/refreshInterceptor.ts:4-11",
    errorLog: "",
    code: `let inflightRefresh: Promise<string> | null = null;

export function refreshTokenOnce(): Promise<string> {
  if (!inflightRefresh) {
    inflightRefresh = doRefresh().finally(() => {
      inflightRefresh = null;
    });
  }
  return inflightRefresh;
}`,
  },
  {
    id: "rate-limiter-py",
    label: "Python Rate Limiter Guard",
    testName: "Rate Limiter Remaining Header",
    language: "Python",
    target: "API Endpoint",
    fileLine: "app/middleware/rate_limit.py:12",
    errorLog: "AssertionError: X-RateLimit-Remaining header emitted -3 under 25 concurrent logins",
    code: `def compute_rate_headers(limit: int, current_count: int) -> dict:
    # Missing lower clamp can return negative remaining count under burst
    remaining = limit - current_count
    return {
        "X-RateLimit-Remaining": remaining,
        "Retry-After": 1 if remaining <= 0 else 0,
    }`,
  },
];
