import test from "node:test";
import assert from "node:assert/strict";
import {
  createBoundedFixedWindowRateLimiter,
  createBoundedLruSet
} from "../../src/security/workspace-guards.js";

test("fixed-window limiter permits the configured number of operations per user", () => {
  const limiter = createBoundedFixedWindowRateLimiter({ limit: 2, windowMs: 1_000, maxKeys: 10 });
  assert.equal(limiter.allow("user-a", 100), true);
  assert.equal(limiter.allow("user-a", 200), true);
  assert.equal(limiter.allow("user-a", 300), false);
  assert.equal(limiter.allow("user-b", 300), true);
});

test("fixed-window limiter resets after the window and removes expired keys under pressure", () => {
  const limiter = createBoundedFixedWindowRateLimiter({ limit: 1, windowMs: 100, maxKeys: 1 });
  assert.equal(limiter.allow("user-a", 100), true);
  assert.equal(limiter.allow("user-b", 150), false);
  assert.equal(limiter.allow("user-b", 201), true);
  assert.equal(limiter.size(), 1);
});

test("fixed-window limiter fails closed when its bounded key budget is full", () => {
  const limiter = createBoundedFixedWindowRateLimiter({ limit: 10, windowMs: 1_000, maxKeys: 1 });
  assert.equal(limiter.allow("user-a", 100), true);
  assert.equal(limiter.allow("user-b", 101), false);
  assert.equal(limiter.size(), 1);
});

test("LRU readiness cache stays bounded and refreshes recently used banks", () => {
  const cache = createBoundedLruSet(2);
  cache.add("bank-a");
  cache.add("bank-b");
  assert.equal(cache.has("bank-a"), true);
  cache.add("bank-c");
  assert.equal(cache.size(), 2);
  assert.equal(cache.has("bank-a"), true);
  assert.equal(cache.has("bank-b"), false);
  assert.equal(cache.has("bank-c"), true);
});
