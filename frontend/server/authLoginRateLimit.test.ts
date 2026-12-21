import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_LOGIN_PASSWORD_RATE_LIMIT,
  getLoginPasswordRateLimit,
} from "./authLoginRateLimit.ts";

test("keeps the production login limit at the default", () => {
  assert.equal(getLoginPasswordRateLimit({ NODE_ENV: "production", QA_AUTH_LOGIN_RATE_LIMIT_MAX: "9" }), DEFAULT_LOGIN_PASSWORD_RATE_LIMIT);
});

test("ignores a lower limit unless staging mode is explicitly enabled", () => {
  assert.equal(getLoginPasswordRateLimit({ QA_AUTH_LOGIN_RATE_LIMIT_MAX: "9" }), DEFAULT_LOGIN_PASSWORD_RATE_LIMIT);
  assert.equal(getLoginPasswordRateLimit({ AUTOPILOT_STAGING_MODE: "false", QA_AUTH_LOGIN_RATE_LIMIT_MAX: "9" }), DEFAULT_LOGIN_PASSWORD_RATE_LIMIT);
});

test("uses a valid lower staging limit when explicitly enabled", () => {
  assert.equal(getLoginPasswordRateLimit({ AUTOPILOT_STAGING_MODE: "true", QA_AUTH_LOGIN_RATE_LIMIT_MAX: "9" }), 9);
});

test("rejects invalid or unsafe staging limits and falls back to default", () => {
  for (const value of ["0", "-1", "31", "1.5", "invalid", ""]) {
    assert.equal(
      getLoginPasswordRateLimit({ AUTOPILOT_STAGING_MODE: "true", QA_AUTH_LOGIN_RATE_LIMIT_MAX: value }),
      DEFAULT_LOGIN_PASSWORD_RATE_LIMIT,
      `expected ${JSON.stringify(value)} to fall back to the default`
    );
  }
});
