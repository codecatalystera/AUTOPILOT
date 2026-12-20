import test from "node:test";
import assert from "node:assert/strict";
import { applySecurityHeaders } from "./security-headers.js";

function createResponse() {
  const headers = new Map();
  return {
    headers,
    setHeader(name, value) {
      headers.set(name.toLowerCase(), value);
    }
  };
}

test("sets baseline security headers", () => {
  const res = createResponse();
  applySecurityHeaders(res, false);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("x-frame-options"), "DENY");
  assert.equal(res.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.equal(res.headers.get("permissions-policy"), "camera=(), microphone=(self), geolocation=()");
  assert.equal(res.headers.get("x-permitted-cross-domain-policies"), "none");
  assert.equal(res.headers.has("strict-transport-security"), false);
});

test("adds HSTS only for secure transport", () => {
  const res = createResponse();
  applySecurityHeaders(res, true);
  assert.equal(res.headers.get("strict-transport-security"), "max-age=31536000; includeSubDomains");
});
