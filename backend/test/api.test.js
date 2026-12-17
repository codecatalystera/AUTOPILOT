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

test("AI analysis rejects missing scenario without calling Groq", async () => {
  const response = await post("/api/ai/analyze", {});
  assert.equal(response.status, 400);
});

test("AI analysis rejects too-short scenario", async () => {
  const response = await post("/api/ai/analyze", { scenario: "short" });
  assert.equal(response.status, 400);
});

test("memory retain rejects empty content without calling Hindsight", async () => {
  const response = await post("/api/memory/retain", { content: " " });
  assert.equal(response.status, 400);
});

test("memory recall rejects missing query without calling Hindsight", async () => {
  const response = await post("/api/memory/recall", {});
  assert.equal(response.status, 400);
});

test("memory recall validates maxTokens", async () => {
  const response = await post("/api/memory/recall", {
    query: "previous login failures",
    maxTokens: 1
  });
  assert.equal(response.status, 400);
});

test("memory reflect rejects missing query without calling Hindsight", async () => {
  const response = await post("/api/memory/reflect", {});
  assert.equal(response.status, 400);
});
