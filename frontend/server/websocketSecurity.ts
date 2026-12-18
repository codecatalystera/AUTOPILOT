import type { IncomingHttpHeaders } from "node:http";

export type FixedWindowRateLimiter = {
  allow: (key: string, now?: number) => boolean;
};

export function getSessionTokenFromUpgrade(
  headers: IncomingHttpHeaders,
  cookieName: string
): string | undefined {
  const authorization = headers.authorization;
  if (typeof authorization === "string") {
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    const token = match?.[1]?.trim();
    if (token && /^[a-f0-9]{64}$/i.test(token)) return token;
  }

  const cookieHeader = headers.cookie;
  if (typeof cookieHeader !== "string") return undefined;
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== cookieName) continue;
    try {
      const token = decodeURIComponent(part.slice(separator + 1).trim());
      return /^[a-f0-9]{64}$/i.test(token) ? token : undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function getAllowedWebSocketOrigins(options: {
  appUrl?: string;
  configuredOrigins?: string;
  isProduction: boolean;
}): ReadonlySet<string> {
  const values = [
    ...(options.configuredOrigins || "").split(","),
    options.appUrl || (options.isProduction ? "" : "http://localhost:3000"),
  ];
  const origins = new Set<string>();
  for (const value of values) {
    const candidate = value.trim();
    if (!candidate) continue;
    try {
      const parsed = new URL(candidate);
      if (
        (parsed.protocol === "https:" || (!options.isProduction && parsed.protocol === "http:")) &&
        parsed.username === "" &&
        parsed.password === ""
      ) {
        origins.add(parsed.origin);
      }
    } catch {
      // Ignore malformed configuration; an empty allowlist fails closed.
    }
  }
  return origins;
}

export function isAllowedWebSocketOrigin(
  origin: string | string[] | undefined,
  allowedOrigins: ReadonlySet<string>
): boolean {
  if (typeof origin !== "string" || !origin || origin === "null") return false;
  try {
    const parsed = new URL(origin);
    return (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      parsed.origin === origin &&
      allowedOrigins.has(parsed.origin)
    );
  } catch {
    return false;
  }
}

export function createFixedWindowRateLimiter(
  limit: number,
  windowMs: number,
  maxKeys = 10_000
): FixedWindowRateLimiter {
  const windows = new Map<string, { count: number; resetAt: number }>();
  return {
    allow(key, now = Date.now()) {
      if (!key) return false;
      let entry = windows.get(key);
      if (!entry || now >= entry.resetAt) {
        if (!entry && windows.size >= maxKeys) {
          for (const [candidate, value] of windows) {
            if (now >= value.resetAt) windows.delete(candidate);
          }
          if (windows.size >= maxKeys) return false;
        }
        entry = { count: 0, resetAt: now + windowMs };
        windows.set(key, entry);
      }
      if (entry.count >= limit) return false;
      entry.count += 1;
      return true;
    },
  };
}
