import test from "node:test";
import assert from "node:assert/strict";
import {
  createFixedWindowRateLimiter,
  getAllowedWebSocketOrigins,
  getSessionTokenFromUpgrade,
  isAllowedWebSocketOrigin,
} from "./websocketSecurity.ts";

const token = "a".repeat(64);

test("session token is read from the HttpOnly session cookie", () => {
  assert.equal(
    getSessionTokenFromUpgrade(
      { cookie: `theme=dark; autopilot_session=${token}` },
      "autopilot_session"
    ),
    token
  );
});

test("session token accepts a valid Bearer header but never reads URL parameters", () => {
  assert.equal(getSessionTokenFromUpgrade({ authorization: `Bearer ${token}` }, "autopilot_session"), token);
  assert.equal(getSessionTokenFromUpgrade({ cookie: "autopilot_session=short" }, "autopilot_session"), undefined);
  assert.equal(getSessionTokenFromUpgrade({}, "autopilot_session"), undefined);
});

test("origin allowlist uses exact scheme, host, and port", () => {
  const allowed = getAllowedWebSocketOrigins({
    appUrl: "https://app.example.com/dashboard",
    configuredOrigins: "https://preview.example.com",
    isProduction: true,
  });
  assert.equal(isAllowedWebSocketOrigin("https://app.example.com", allowed), true);
  assert.equal(isAllowedWebSocketOrigin("https://preview.example.com", allowed), true);
  assert.equal(isAllowedWebSocketOrigin("http://app.example.com", allowed), false);
  assert.equal(isAllowedWebSocketOrigin("https://app.example.com.evil.test", allowed), false);
  assert.equal(isAllowedWebSocketOrigin("https://app.example.com:444", allowed), false);
  assert.equal(isAllowedWebSocketOrigin("null", allowed), false);
  assert.equal(isAllowedWebSocketOrigin(undefined, allowed), false);
});

test("production origin allowlist fails closed without configured origins", () => {
  const allowed = getAllowedWebSocketOrigins({ isProduction: true });
  assert.equal(allowed.size, 0);
  assert.equal(isAllowedWebSocketOrigin("https://app.example.com", allowed), false);
});

test("production origin allowlist rejects plaintext HTTP origins", () => {
  const allowed = getAllowedWebSocketOrigins({
    appUrl: "http://app.example.com",
    configuredOrigins: "http://preview.example.com",
    isProduction: true,
  });
  assert.equal(allowed.size, 0);
});

test("fixed-window limiter blocks excess attempts and resets after the window", () => {
  const limiter = createFixedWindowRateLimiter(2, 1_000, 10);
  assert.equal(limiter.allow("client-a", 100), true);
  assert.equal(limiter.allow("client-a", 200), true);
  assert.equal(limiter.allow("client-a", 300), false);
  assert.equal(limiter.allow("client-a", 1_101), true);
});

test("fixed-window limiter fails closed when its key budget is exhausted", () => {
  const limiter = createFixedWindowRateLimiter(1, 10_000, 1);
  assert.equal(limiter.allow("client-a", 100), true);
  assert.equal(limiter.allow("client-b", 101), false);
});
