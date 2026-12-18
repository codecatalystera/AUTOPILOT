import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import app from "../src/app.js";

let server;
let baseUrl;

before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) {
    await new Promise((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve())
    );
  }
});

async function post(path, body) {
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
}

test("health endpoint returns healthy", async () => {
  const response = await fetch(`${baseUrl}/api/health`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.success, true);
  assert.equal(body.status, "healthy");
});

test("unknown endpoint returns JSON 404", async () => {
  const response = await fetch(`${baseUrl}/api/not-a-route`);
  assert.equal(response.status, 404);
  const body = await response.json();
  assert.equal(body.success, false);
});

test("AI analysis requires the internal API key", async () => {
  const response = await post("/api/ai/analyze", { scenario: "login form validation" });
  assert.equal(response.status, 401);
});

test("valid internal key reaches backend AI request validation", async () => {
  const previous = process.env.AUTOPILOT_INTERNAL_API_KEY;
  process.env.AUTOPILOT_INTERNAL_API_KEY = "test-internal-key";
  try {
    const response = await fetch(`${baseUrl}/api/ai/analyze`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-autopilot-internal-key": "test-internal-key"
      },
      body: JSON.stringify({ scenario: "short" })
    });
    assert.equal(response.status, 400);
  } finally {
    if (previous === undefined) delete process.env.AUTOPILOT_INTERNAL_API_KEY;
    else process.env.AUTOPILOT_INTERNAL_API_KEY = previous;
  }
});

test("all shared-bank Hindsight routes require the internal API key", async () => {
  for (const [path, body] of [
    ["/api/memory/bank", {}],
    ["/api/memory/retain", { content: "memory content" }],
    ["/api/memory/recall", { query: "login failures" }],
    ["/api/memory/reflect", { query: "summarize login failures" }]
  ]) {
    const response = await post(path, body);
    assert.equal(response.status, 401, path);
  }
});

test("workspace Hindsight routes require the internal API key", async () => {
  for (const [path, body] of [
    ["/api/memory/workspace/retain", { userId: "u1", projectId: "proj1", body: "note" }],
    ["/api/memory/workspace/recall", { userId: "u1", projectId: "proj1", query: "login" }],
    ["/api/memory/workspace/reflect", { userId: "u1", projectId: "proj1", query: "login" }]
  ]) {
    const response = await post(path, body);
    assert.equal(response.status, 401, path);
  }
});
