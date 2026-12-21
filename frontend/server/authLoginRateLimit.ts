export const DEFAULT_LOGIN_PASSWORD_RATE_LIMIT = 30;

/**
 * Allows a deliberately lower password-login threshold only on an explicitly
 * marked staging deployment. Production retains the fixed default of 30.
 */
export function getLoginPasswordRateLimit(
  env: Record<string, string | undefined> = process.env
): number {
  if (env.AUTOPILOT_STAGING_MODE !== "true") {
    return DEFAULT_LOGIN_PASSWORD_RATE_LIMIT;
  }

  const configured = Number(env.QA_AUTH_LOGIN_RATE_LIMIT_MAX);
  if (
    !Number.isInteger(configured) ||
    configured < 1 ||
    configured > DEFAULT_LOGIN_PASSWORD_RATE_LIMIT
  ) {
    return DEFAULT_LOGIN_PASSWORD_RATE_LIMIT;
  }

  return configured;
}
