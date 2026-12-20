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
