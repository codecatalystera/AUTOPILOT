type HeaderResponse = {
  setHeader(name: string, value: string): unknown;
};

/**
 * Baseline browser-facing security headers.
 * Content-Security-Policy is intentionally not set here until the deployed
 * OAuth, Supabase, font, audio and WebSocket origins are validated together.
 */
export function applySecurityHeaders(res: HeaderResponse, secureTransport: boolean): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(self), geolocation=()");
  res.setHeader("X-Permitted-Cross-Domain-Policies", "none");

  if (secureTransport) {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
}
