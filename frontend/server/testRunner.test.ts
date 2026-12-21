import test from "node:test";
import assert from "node:assert/strict";
import { executeTestSuite, type TestExecutionPlan } from "./testRunner.ts";

const configuredEnv = {
  NODE_ENV: "test",
  QA_RUNNER_TARGET_URL: "https://staging.example.test",
  QA_RUNNER_ALLOWED_PATH_PREFIXES: "/api/auth,/api/health",
  QA_RUNNER_SECRET_USERNAME: "qa-user@example.test",
  QA_RUNNER_SECRET_PASSWORD: "test-only-password"
};

const plan: TestExecutionPlan = {
  requests: [{
    method: "POST",
    path: "/api/auth/login",
    headers: { "content-type": "application/json" },
    body: { email: "{{secret:USERNAME}}", password: "{{secret:PASSWORD}}" },
    expect: { status: 401, jsonPath: "$.success", equals: false }
  }]
};

test("blocks execution when a server target is not configured", async () => {
  let calls = 0;
  const result = await executeTestSuite({
    suiteName: "login",
    cases: [{ id: "1", title: "login", executionPlan: plan }],
    env: { NODE_ENV: "test" },
    fetchImpl: async () => { calls += 1; return new Response("{}"); }
  });
  assert.equal(result.status, "Blocked");
  assert.equal(result.cases[0].status, "Blocked");
  assert.equal(calls, 0);
});

test("executes an allowlisted request and checks HTTP plus JSON assertions", async () => {
  let capturedBody = "";
  const result = await executeTestSuite({
    suiteName: "login",
    cases: [{ id: "1", title: "invalid login", executionPlan: plan }],
    env: configuredEnv,
    fetchImpl: async (_url, init) => {
      capturedBody = String(init?.body || "");
      return new Response(JSON.stringify({ success: false }), {
        status: 401,
        headers: { "content-type": "application/json" }
      });
    }
  });
  assert.equal(result.status, "Passed");
  assert.equal(result.cases[0].status, "Passed");
  assert.match(capturedBody, /qa-user@example\.test/);
  assert.doesNotMatch(JSON.stringify(result), /test-only-password|qa-user@example\.test/);
});

test("blocks a path outside the configured allowlist without making a request", async () => {
  let calls = 0;
  const result = await executeTestSuite({
    suiteName: "login",
    cases: [{
      id: "1",
      title: "outside path",
      executionPlan: { requests: [{ method: "GET", path: "/admin/users", expect: { status: 200 } }] }
    }],
    env: configuredEnv,
    fetchImpl: async () => { calls += 1; return new Response("{}"); }
  });
  assert.equal(result.status, "Blocked");
  assert.equal(calls, 0);
});

test("supports server-side bearer token placeholders without returning the token", async () => {
  let authorization = "";
  const result = await executeTestSuite({
    suiteName: "authenticated API",
    cases: [{
      id: "auth",
      title: "token-authenticated request",
      executionPlan: {
        requests: [{
          method: "GET",
          path: "/api/health",
          headers: { authorization: "Bearer {{secret:ACCESS_TOKEN}}" },
          expect: { status: 200 }
        }]
      }
    }],
    env: { ...configuredEnv, QA_RUNNER_SECRET_ACCESS_TOKEN: "staging-access-token" },
    fetchImpl: async (_url, init) => {
      authorization = new Headers(init?.headers).get("authorization") || "";
      return new Response("ok", { status: 200 });
    }
  });
  assert.equal(result.status, "Passed");
  assert.equal(authorization, "Bearer staging-access-token");
  assert.doesNotMatch(JSON.stringify(result), /staging-access-token/);
});

test("blocks query strings so credentials cannot leak into stored request paths", async () => {
  let calls = 0;
  const result = await executeTestSuite({
    suiteName: "unsafe URL",
    cases: [{
      id: "query",
      title: "query token",
      executionPlan: {
        requests: [{
          method: "GET",
          path: "/api/health?token=plain-text-secret",
          expect: { status: 200 }
        }]
      }
    }],
    env: configuredEnv,
    fetchImpl: async () => { calls += 1; return new Response("ok"); }
  });
  assert.equal(result.status, "Blocked");
  assert.equal(calls, 0);
  assert.doesNotMatch(JSON.stringify(result), /plain-text-secret/);
});

test("blocks arbitrary methods and unsafe absolute paths", async () => {
  const arbitraryMethod = await executeTestSuite({
    suiteName: "bad",
    cases: [{
      id: "1", title: "delete",
      executionPlan: { requests: [{ method: "DELETE", path: "/api/auth", expect: { status: 200 } }] } as unknown as TestExecutionPlan
    }],
    env: configuredEnv
  });
  assert.equal(arbitraryMethod.cases[0].status, "Blocked");

  const absolutePath = await executeTestSuite({
    suiteName: "bad",
    cases: [{
      id: "2", title: "external",
      executionPlan: { requests: [{ method: "GET", path: "https://evil.example", expect: { status: 200 } }] }
    }],
    env: configuredEnv
  });
  assert.equal(absolutePath.cases[0].status, "Blocked");
});

test("blocks missing required secrets without sending a request", async () => {
  let calls = 0;
  const result = await executeTestSuite({
    suiteName: "login",
    cases: [{ id: "1", title: "secret", executionPlan: plan }],
    env: { ...configuredEnv, QA_RUNNER_SECRET_PASSWORD: "" },
    fetchImpl: async () => { calls += 1; return new Response("{}"); }
  });
  assert.equal(result.cases[0].status, "Blocked");
  assert.equal(result.cases[0].detail.includes("PASSWORD"), true);
  assert.equal(calls, 0);
});

test("blocks literal passwords and tokens in request bodies before making a network call", async () => {
  let calls = 0;
  const result = await executeTestSuite({
    suiteName: "login",
    cases: [{
      id: "sensitive",
      title: "literal password",
      executionPlan: {
        requests: [{
          method: "POST",
          path: "/api/auth/login",
          body: { email: "person@example.test", password: "plain-text-secret" },
          expect: { status: 401 }
        }]
      }
    }],
    env: configuredEnv,
    fetchImpl: async () => { calls += 1; return new Response("{}", { status: 401 }); }
  });
  assert.equal(result.status, "Blocked");
  assert.equal(result.cases[0].status, "Blocked");
  assert.equal(calls, 0);
  assert.doesNotMatch(JSON.stringify(result), /plain-text-secret/);
});

test("records an actual HTTP assertion mismatch as failed", async () => {
  const result = await executeTestSuite({
    suiteName: "login",
    cases: [{ id: "1", title: "wrong status", executionPlan: plan }],
    env: configuredEnv,
    fetchImpl: async () => new Response("{}", { status: 500 })
  });
  assert.equal(result.status, "Failed");
  assert.equal(result.cases[0].requests[0].statusCode, 500);
});

test("does not follow redirects", async () => {
  let redirectMode = "";
  const result = await executeTestSuite({
    suiteName: "login",
    cases: [{ id: "1", title: "redirect", executionPlan: plan }],
    env: configuredEnv,
    fetchImpl: async (_url, init) => {
      redirectMode = String(init?.redirect);
      return new Response("", { status: 302 });
    }
  });
  assert.equal(redirectMode, "manual");
  assert.equal(result.cases[0].status, "Failed");
});

test("keeps internal and external target origins and secrets isolated", async () => {
  const captured: string[] = [];
  const env = {
    NODE_ENV: "test",
    QA_RUNNER_INTERNAL_TARGET_URL: "https://internal-staging.example.test",
    QA_RUNNER_INTERNAL_ALLOWED_PATH_PREFIXES: "/api/auth",
    QA_RUNNER_INTERNAL_SECRET_USERNAME: "internal-qa-user",
    QA_RUNNER_INTERNAL_SECRET_PASSWORD: "internal-only-password",
    QA_RUNNER_EXTERNAL_TARGET_URL: "https://partner-staging.example.test",
    QA_RUNNER_EXTERNAL_ALLOWED_PATH_PREFIXES: "/v2/login",
    QA_RUNNER_EXTERNAL_SECRET_USERNAME: "external-qa-user",
    QA_RUNNER_EXTERNAL_SECRET_PASSWORD: "external-only-password"
  };
  const internal = await executeTestSuite({
    suiteName: "internal auth",
    targetProfile: "internal",
    cases: [{ id: "internal", title: "internal login", executionPlan: plan }],
    env,
    fetchImpl: async (url, init) => {
      captured.push(String(url), String(init?.body || ""));
      return new Response(JSON.stringify({ success: false }), { status: 401 });
    }
  });
  assert.equal(internal.status, "Passed");
  assert.match(captured[0], /^https:\/\/internal-staging\.example\.test/);
  assert.match(captured[1], /internal-qa-user/);
  assert.doesNotMatch(captured[1], /external-qa-user|external-only-password/);
  assert.doesNotMatch(JSON.stringify(internal), /internal-only-password/);

  const external = await executeTestSuite({
    suiteName: "external auth",
    targetProfile: "external",
    cases: [{ id: "external", title: "external login", executionPlan: {
      requests: [{ method: "POST", path: "/v2/login", body: { username: "{{secret:USERNAME}}", password: "{{secret:PASSWORD}}" }, expect: { status: 401 } }]
    } }],
    env,
    fetchImpl: async (url, init) => {
      captured.push(String(url), String(init?.body || ""));
      return new Response("{}", { status: 401 });
    }
  });
  assert.equal(external.status, "Passed");
  assert.match(captured[2], /^https:\/\/partner-staging\.example\.test/);
  assert.match(captured[3], /external-qa-user/);
  assert.doesNotMatch(captured[3], /internal-qa-user|internal-only-password/);
});

test("internal profile never falls back to legacy external runner secrets or target", async () => {
  let calls = 0;
  const result = await executeTestSuite({
    suiteName: "internal should stay isolated",
    targetProfile: "internal",
    cases: [{ id: "1", title: "login", executionPlan: plan }],
    env: configuredEnv,
    fetchImpl: async () => { calls += 1; return new Response("{}", { status: 401 }); }
  });
  assert.equal(result.status, "Blocked");
  assert.equal(calls, 0);
  assert.match(result.cases[0].detail, /Internal runner is not configured/);
});


test("allows the internal backend key only through the internal profile secret", async () => {
  let observedHeader = "";
  const internalPlan: TestExecutionPlan = {
    requests: [{
      method: "POST",
      path: "/api/ai/analyze",
      headers: { "x-autopilot-internal-key": "{{secret:BACKEND_API_KEY}}" },
      body: { scenario: "Validate a staging API health scenario." },
      expect: { status: 200 }
    }]
  };
  const result = await executeTestSuite({
    suiteName: "internal backend authentication",
    targetProfile: "internal",
    cases: [{ id: "internal-auth", title: "internal key is resolved server-side", executionPlan: internalPlan }],
    env: {
      NODE_ENV: "test",
      QA_RUNNER_INTERNAL_TARGET_URL: "https://autopilot-qa-api-staging.onrender.com",
      QA_RUNNER_INTERNAL_ALLOWED_PATH_PREFIXES: "/api/ai/analyze",
      QA_RUNNER_INTERNAL_SECRET_BACKEND_API_KEY: "internal-backend-only-secret"
    },
    fetchImpl: async (_url, init) => {
      observedHeader = new Headers(init?.headers).get("x-autopilot-internal-key") || "";
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }
  });
  assert.equal(result.status, "Passed");
  assert.equal(observedHeader, "internal-backend-only-secret");
  assert.doesNotMatch(JSON.stringify(result), /internal-backend-only-secret/);
});

test("blocks internal backend key on the external profile and blocks literal key values", async () => {
  let calls = 0;
  const internalHeaderPlan: TestExecutionPlan = {
    requests: [{
      method: "POST",
      path: "/api/ai/analyze",
      headers: { "x-autopilot-internal-key": "{{secret:BACKEND_API_KEY}}" },
      body: { scenario: "Validate a staging API health scenario." },
      expect: { status: 200 }
    }]
  };
  const external = await executeTestSuite({
    suiteName: "external must not receive internal credentials",
    targetProfile: "external",
    cases: [{ id: "external-auth", title: "internal header forbidden externally", executionPlan: internalHeaderPlan }],
    env: {
      NODE_ENV: "test",
      QA_RUNNER_EXTERNAL_TARGET_URL: "https://partner-staging.example.test",
      QA_RUNNER_EXTERNAL_ALLOWED_PATH_PREFIXES: "/api/ai/analyze",
      QA_RUNNER_EXTERNAL_SECRET_BACKEND_API_KEY: "external-secret-must-not-be-used"
    },
    fetchImpl: async () => { calls += 1; return new Response("{}", { status: 200 }); }
  });
  assert.equal(external.status, "Blocked");
  assert.equal(calls, 0);

  const literalSecret = await executeTestSuite({
    suiteName: "literal internal credential",
    targetProfile: "internal",
    cases: [{
      id: "literal",
      title: "literal internal key is forbidden",
      executionPlan: {
        requests: [{
          method: "POST",
          path: "/api/ai/analyze",
          headers: { "x-autopilot-internal-key": "do-not-allow-literal-secrets" },
          body: { scenario: "Validate a staging API health scenario." },
          expect: { status: 200 }
        }]
      }
    }],
    env: {
      NODE_ENV: "test",
      QA_RUNNER_INTERNAL_TARGET_URL: "https://autopilot-qa-api-staging.onrender.com",
      QA_RUNNER_INTERNAL_ALLOWED_PATH_PREFIXES: "/api/ai/analyze",
      QA_RUNNER_INTERNAL_SECRET_BACKEND_API_KEY: "some-secret"
    },
    fetchImpl: async () => { calls += 1; return new Response("{}", { status: 200 }); }
  });
  assert.equal(literalSecret.status, "Blocked");
  assert.equal(calls, 0);
});


test("executes ten sequential login attempts and validates the final rate-limit response", async () => {
  let calls = 0;
  const result = await executeTestSuite({
    suiteName: "staging login rate limit",
    cases: [{
      id: "burst",
      title: "nine invalid attempts are followed by a rate-limit response",
      executionPlan: {
        requests: Array.from({ length: 10 }, (_, index) => ({
          method: "POST" as const,
          path: "/api/auth/login-password",
          headers: { "content-type": "application/json" },
          body: { email: "{{secret:USERNAME}}", password: "{{secret:PASSWORD}}" },
          expect: index === 9
            ? { status: 429, jsonPath: "$.code", equals: "RATE_LIMITED" }
            : { status: 401, jsonPath: "$.code", equals: "INVALID_CREDENTIALS" }
        }))
      }
    }],
    env: configuredEnv,
    fetchImpl: async () => {
      calls += 1;
      const limited = calls === 10;
      return new Response(JSON.stringify({
        code: limited ? "RATE_LIMITED" : "INVALID_CREDENTIALS"
      }), {
        status: limited ? 429 : 401,
        headers: { "content-type": "application/json" }
      });
    }
  });
  assert.equal(result.status, "Passed");
  assert.equal(result.cases[0].requests.length, 10);
  assert.equal(calls, 10);
  assert.doesNotMatch(JSON.stringify(result), /test-only-password|qa-user@example\.test/);
});

test("blocks an eleven-request case before making a network call", async () => {
  let calls = 0;
  const result = await executeTestSuite({
    suiteName: "oversized burst",
    cases: [{
      id: "oversized",
      title: "eleven requests are rejected",
      executionPlan: {
        requests: Array.from({ length: 11 }, () => ({
          method: "GET" as const,
          path: "/api/health",
          expect: { status: 200 }
        }))
      }
    }],
    env: configuredEnv,
    fetchImpl: async () => {
      calls += 1;
      return new Response("{}", { status: 200 });
    }
  });
  assert.equal(result.status, "Blocked");
  assert.equal(calls, 0);
});
