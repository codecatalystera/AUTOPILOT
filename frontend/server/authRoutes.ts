import crypto from "node:crypto";
import express from "express";
import QRCode from "qrcode";
import {
  AUTH_STATE_PATH,
  AuthenticatedContext,
  DbUserRow,
  PRIMARY_ADMIN_EMAIL,
  TEAM_COLOR_RECORD,
  createUserSession,
  db,
  decryptSensitiveToken,
  encryptSensitiveToken,
  getAdminTotpSecret,
  getAuthState,
  hashPassword,
  hashSecret,
  isValidEmail,
  normalizeColorAnswer,
  normalizeEmail,
  persistAuthState,
  recordAuditLog,
  recordHindsightEvent,
  resolveSessionByRawToken,
  sha256Hex,
  toSafeUserDTO,
  verifyPassword,
  verifySecretHash,
  verifyTotpCode,
} from "./db.ts";
import {
  OAUTH_STATE_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  getRedirectUri,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
} from "./oauth.ts";

const SESSION_COOKIE_OPTS = {
  httpOnly: true,
  secure: true,
  sameSite: "none" as const,
  path: "/",
};

const STATE_COOKIE_OPTS = {
  httpOnly: true,
  secure: true,
  sameSite: "none" as const,
  path: "/auth/callback",
};

const attemptWindows = new Map<string, { count: number; resetAt: number }>();
const ATTEMPT_WINDOW_MS = 5 * 60 * 1000;
const MAX_ATTEMPT_WINDOWS = 10_000;
let rateLimitChecksSincePrune = 0;

export function checkRateLimit(req: express.Request, bucket: string, max = 30): boolean {
  const key = `${req.ip || "local"}::${bucket}`;
  const now = Date.now();
  const entry = attemptWindows.get(key);

  // Bound attacker-controlled IP cardinality and periodically discard expired
  // entries so rate-limit bookkeeping itself cannot grow without limit.
  rateLimitChecksSincePrune += 1;
  if (rateLimitChecksSincePrune >= 256 || attemptWindows.size >= MAX_ATTEMPT_WINDOWS) {
    rateLimitChecksSincePrune = 0;
    for (const [candidate, value] of attemptWindows) {
      if (now >= value.resetAt) attemptWindows.delete(candidate);
    }
  }

  if (!entry || now >= entry.resetAt) {
    if (!entry && attemptWindows.size >= MAX_ATTEMPT_WINDOWS) return false;
    attemptWindows.set(key, { count: 1, resetAt: now + ATTEMPT_WINDOW_MS });
    return true;
  }
  if (entry.count >= max) return false;
  entry.count += 1;
  return true;
}

export function extractSessionToken(req: express.Request): string | undefined {
  const header = req.headers.authorization;
  if (header && header.startsWith("Bearer ")) {
    const token = header.slice("Bearer ".length).trim();
    if (token) return token;
  }
  const cookieToken = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  return cookieToken?.trim() || undefined;
}

export function getAuthFromRequest(req: express.Request): AuthenticatedContext | null {
  return resolveSessionByRawToken(extractSessionToken(req));
}

export function enforceCookieMutationOrigin(
  req: express.Request,
  res: express.Response
): boolean {
  const hasBearer = Boolean(req.headers.authorization?.startsWith("Bearer "));
  if (hasBearer) return true;
  const hasSessionCookie = Boolean(req.cookies?.[SESSION_COOKIE_NAME]);
  if (!hasSessionCookie) return true;
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: "Forbidden request origin.", code: "INVALID_ORIGIN" });
    return false;
  }
  return true;
}

export function requireAuthenticatedSession(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  if (!enforceCookieMutationOrigin(req, res)) return;
  const auth = getAuthFromRequest(req);
  if (!auth) {
    return res.status(401).json({ error: "Authentication required.", code: "UNAUTHORIZED" });
  }
  (req as express.Request & { auth?: AuthenticatedContext }).auth = auth;
  next();
}

export function requireAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  return requireAuthenticatedSession(req, res, () => {
    const auth = (req as express.Request & { auth: AuthenticatedContext }).auth;
    if (!auth.user.email_verified) {
      return res.status(403).json({
        error: "Verify your email before accessing the workspace.",
        code: "EMAIL_VERIFICATION_REQUIRED",
      });
    }
    next();
  });
}

export function requireVerifiedAdmin(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  if (!enforceCookieMutationOrigin(req, res)) return;
  const auth = getAuthFromRequest(req);
  if (!auth) {
    return res.status(401).json({ error: "Authentication required.", code: "UNAUTHORIZED" });
  }
  if (!auth.user.email_verified) {
    return res.status(403).json({
      error: "Verify your email before accessing administrator resources.",
      code: "EMAIL_VERIFICATION_REQUIRED",
    });
  }
  if (!auth.isAdminSession || auth.user.role !== "admin" || !auth.adminTier) {
    return res.status(403).json({
      error: "Administrator verification required. Normal users cannot access admin resources.",
      code: "FORBIDDEN",
    });
  }
  (req as express.Request & { auth?: AuthenticatedContext }).auth = auth;
  next();
}

async function sendTransactionalEmail(params: {
  to: string;
  subject: string;
  html: string;
}): Promise<{ sent: boolean; reason?: string }> {
  const apiKey = process.env["RESEND_API_KEY"]?.trim();
  const from = process.env["EMAIL_FROM"]?.trim() || "AUTOPILOT QA <onboarding@resend.dev>";
  if (!apiKey) {
    return {
      sent: false,
      reason: "RESEND_API_KEY is not configured in Settings > Secrets.",
    };
  }
  try {
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [params.to],
        subject: params.subject,
        html: params.html,
      }),
    });
    if (!resp.ok) {
      const errText = await resp.text();
      return { sent: false, reason: `Email API error (${resp.status}): ${errText.slice(0, 120)}` };
    }
    return { sent: true };
  } catch (err) {
    return {
      sent: false,
      reason: err instanceof Error ? err.message : "Failed to reach email delivery service.",
    };
  }
}

export function getProviderConfigs() {
  const googleConfigured = Boolean(
    process.env["GOOGLE_CLIENT_ID"]?.trim() && process.env["GOOGLE_CLIENT_SECRET"]?.trim()
  );
  const githubConfigured = Boolean(
    process.env["GITHUB_CLIENT_ID"]?.trim() && process.env["GITHUB_CLIENT_SECRET"]?.trim()
  );
  const githubAppClientId =
    process.env["GITHUB_APP_CLIENT_ID"]?.trim() || process.env["GITHUB_CLIENT_ID"]?.trim() || "";
  const githubAppClientSecret =
    process.env["GITHUB_APP_CLIENT_SECRET"]?.trim() ||
    process.env["GITHUB_CLIENT_SECRET"]?.trim() ||
    "";
  const githubReposConfigured = Boolean(githubAppClientId && githubAppClientSecret);
  const appleConfigured = Boolean(
    process.env["APPLE_CLIENT_ID"]?.trim() &&
      process.env["APPLE_TEAM_ID"]?.trim() &&
      process.env["APPLE_KEY_ID"]?.trim() &&
      process.env["APPLE_PRIVATE_KEY"]?.trim()
  );
  const emailConfigured = Boolean(process.env["RESEND_API_KEY"]?.trim());

  return {
    google: {
      configured: googleConfigured,
      callbackUrl: getRedirectUri("/auth/callback/google"),
      requiredEnv: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
    },
    github: {
      configured: githubConfigured,
      callbackUrl: getRedirectUri("/auth/callback/github"),
      requiredEnv: ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"],
    },
    githubRepos: {
      configured: githubReposConfigured,
      appSlug: process.env["GITHUB_APP_SLUG"]?.trim() || null,
      callbackUrl: getRedirectUri("/auth/callback/github-repos"),
      requiredEnv: ["GITHUB_APP_CLIENT_ID", "GITHUB_APP_CLIENT_SECRET"],
    },
    apple: {
      configured: appleConfigured,
      callbackUrl: getRedirectUri("/auth/callback/apple"),
      requiredEnv: ["APPLE_CLIENT_ID", "APPLE_TEAM_ID", "APPLE_KEY_ID", "APPLE_PRIVATE_KEY"],
    },
    emailDelivery: {
      configured: emailConfigured,
      requiredEnv: ["RESEND_API_KEY", "EMAIL_FROM"],
    },
  };
}

export function registerAuthRoutes(
  app: express.Express,
  onBroadcastEvent?: (event: { type: string; payload: unknown }) => void
): void {
  // Provider readiness metadata (no secrets)
  app.get("/api/auth/providers", (_req, res) => {
    res.json(getProviderConfigs());
  });

  // Restore current session from cookie or Bearer header
  app.get("/api/auth/session", (req, res) => {
    const auth = getAuthFromRequest(req);
    if (!auth || !auth.user.email_verified) {
      res.clearCookie(SESSION_COOKIE_NAME, SESSION_COOKIE_OPTS);
      return res.json({
        authenticated: false,
        user: null,
        isAdminSession: false,
        expiresAt: null,
        code: auth ? "EMAIL_VERIFICATION_REQUIRED" : "UNAUTHORIZED",
      });
    }
    return res.json({
      authenticated: true,
      user: toSafeUserDTO(auth.user, auth.verifiedVia),
      isAdminSession: auth.isAdminSession,
      adminTier: auth.adminTier,
      expiresAt: auth.expiresAt,
    });
  });

  // Exchange a verified Supabase Auth identity for the app's existing HttpOnly session.
  // Supabase is the identity provider; existing app APIs and WebSockets continue to
  // validate the opaque AUTOPILOT session rather than trusting browser-supplied user data.
  app.post("/api/auth/supabase/exchange", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      return res.status(403).json({ error: "Forbidden request origin.", code: "INVALID_ORIGIN" });
    }
    if (!checkRateLimit(req, "supabase-exchange", 30)) {
      return res.status(429).json({ error: "Too many sign-in attempts.", code: "RATE_LIMITED" });
    }

    const authorization = req.headers.authorization || "";
    const match = authorization.match(/^Bearer\s+([^\s]+)$/i);
    const accessToken = match?.[1];
    if (!accessToken || accessToken.length > 8192) {
      return res.status(401).json({ error: "A valid Supabase access token is required.", code: "UNAUTHORIZED" });
    }

    const supabaseUrl = (process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"] || "").trim().replace(/\/+$/, "");
    const publishableKey = (process.env["SUPABASE_PUBLISHABLE_KEY"] || process.env["VITE_SUPABASE_PUBLISHABLE_KEY"] || "").trim();
    if (!supabaseUrl || !publishableKey) {
      return res.status(503).json({
        error: "Supabase Auth is not configured on the application server.",
        code: "SUPABASE_NOT_CONFIGURED",
      });
    }

    let authOrigin: string;
    try {
      const parsed = new URL(supabaseUrl);
      if (parsed.protocol !== "https:" && process.env["NODE_ENV"] === "production") {
        throw new Error("Supabase URL must use HTTPS in production.");
      }
      authOrigin = parsed.origin;
    } catch {
      return res.status(503).json({ error: "Supabase Auth URL is invalid.", code: "SUPABASE_NOT_CONFIGURED" });
    }

    let providerUser: {
      id?: string;
      email?: string;
      email_confirmed_at?: string | null;
      confirmed_at?: string | null;
      user_metadata?: Record<string, unknown>;
    };
    try {
      const response = await fetch(`${authOrigin}/auth/v1/user`, {
        method: "GET",
        headers: {
          apikey: publishableKey,
          Authorization: `Bearer ${accessToken}`,
        },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        return res.status(401).json({ error: "Supabase session is invalid or expired.", code: "INVALID_SUPABASE_SESSION" });
      }
      providerUser = await response.json() as typeof providerUser;
    } catch {
      return res.status(502).json({ error: "Unable to verify the Supabase session. Please retry.", code: "SUPABASE_UNAVAILABLE" });
    }

    const normalizedEmail = normalizeEmail(providerUser.email || "");
    const emailConfirmed = Boolean(providerUser.email_confirmed_at || providerUser.confirmed_at);
    if (!providerUser.id || !normalizedEmail || !isValidEmail(normalizedEmail) || !emailConfirmed) {
      return res.status(403).json({
        error: "Verify your email address with Supabase before entering the workspace.",
        code: "EMAIL_VERIFICATION_REQUIRED",
      });
    }

    // Administrator access remains on the existing Team Code / TOTP path.
    if (
      normalizedEmail === PRIMARY_ADMIN_EMAIL ||
      normalizedEmail === normalizeEmail(process.env["ADMIN_EMAIL_SECONDARY"] || "")
    ) {
      return res.status(403).json({
        error: "Administrator accounts must use the administrator verification flow.",
        code: "ADMIN_VERIFICATION_REQUIRED",
      });
    }

    const metadata = providerUser.user_metadata && typeof providerUser.user_metadata === "object"
      ? providerUser.user_metadata
      : {};
    const metadataText = (key: string, max: number) =>
      typeof metadata[key] === "string" ? (metadata[key] as string).trim().slice(0, max) : "";
    const fullName = metadataText("full_name", 80);
    const teamName = metadataText("team_name", 80);
    const developerRole = metadataText("developer_role", 80);
    const now = new Date().toISOString();

    try {
      let userRow = db.prepare("SELECT * FROM users WHERE email = ?").get(normalizedEmail) as unknown as DbUserRow | undefined;

      if (userRow && userRow.role === "admin") {
        return res.status(403).json({
          error: "Administrator accounts must use the administrator verification flow.",
          code: "ADMIN_VERIFICATION_REQUIRED",
        });
      }
      if (userRow && userRow.status !== "active") {
        return res.status(403).json({
          error: "This account is inactive or suspended. Contact an administrator.",
          code: userRow.status === "suspended" ? "ACCOUNT_SUSPENDED" : "ACCOUNT_INACTIVE",
        });
      }

      if (!userRow) {
        const existingId = db.prepare("SELECT id FROM users WHERE id = ?").get(providerUser.id);
        if (existingId) {
          return res.status(409).json({ error: "This identity is already linked to another account.", code: "ACCOUNT_LINK_CONFLICT" });
        }
        db.prepare(
          `INSERT INTO users (
            id, email, password_hash, email_verified, full_name, avatar_url, github_username,
            skills_json, team_name, developer_role, project_details, role, admin_tier, status,
            primary_provider, created_at, last_login_at, updated_at
          ) VALUES (?, ?, NULL, 1, ?, '', '', '[]', ?, ?, '', 'user', NULL, 'active', 'supabase', ?, ?, ?)`
        ).run(
          providerUser.id,
          normalizedEmail,
          fullName || normalizedEmail.split("@")[0],
          teamName,
          developerRole,
          now,
          now,
          now
        );
      } else {
        // Link an already verified developer record by its now-confirmed email.
        // Preserve its stable local user id so existing QA history stays associated.
        db.prepare(
          `UPDATE users SET
            email_verified = 1,
            password_hash = NULL,
            primary_provider = 'supabase',
            full_name = CASE WHEN ? <> '' THEN ? ELSE full_name END,
            team_name = CASE WHEN ? <> '' THEN ? ELSE team_name END,
            developer_role = CASE WHEN ? <> '' THEN ? ELSE developer_role END,
            last_login_at = ?,
            updated_at = ?
          WHERE id = ?`
        ).run(fullName, fullName, teamName, teamName, developerRole, developerRole, now, now, userRow.id);
      }

      userRow = db.prepare("SELECT * FROM users WHERE email = ?").get(normalizedEmail) as unknown as DbUserRow | undefined;
      if (!userRow || userRow.role !== "user" || userRow.status !== "active") {
        return res.status(403).json({ error: "This account is not eligible for developer workspace access.", code: "ACCOUNT_NOT_ELIGIBLE" });
      }

      const session = createUserSession({
        userId: userRow.id,
        isAdminSession: false,
        adminTier: null,
        verifiedVia: "supabase",
        ipAddress: req.ip || "",
        userAgent: String(req.headers["user-agent"] || ""),
      });
      res.cookie(SESSION_COOKIE_NAME, session.rawToken, {
        ...SESSION_COOKIE_OPTS,
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });

      onBroadcastEvent?.({
        type: "user:supabase-login",
        payload: { userId: userRow.id, createdAt: now },
      });
      return res.json({
        token: session.rawToken,
        expiresAt: session.expiresAt,
        user: toSafeUserDTO(userRow, "supabase"),
        isAdminSession: false,
      });
    } catch {
      return res.status(500).json({ error: "Unable to create the application session.", code: "SESSION_CREATION_FAILED" });
    }
  });

  // Refresh session expiration
  app.post("/api/auth/refresh", requireAuth, (req, res) => {
    const auth = (req as express.Request & { auth: AuthenticatedContext }).auth;
    const nextExpiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    db.prepare("UPDATE sessions SET expires_at = ?, last_active_at = ? WHERE id = ?").run(
      nextExpiry,
      new Date().toISOString(),
      auth.sessionId
    );
    return res.json({
      refreshed: true,
      expiresAt: nextExpiry,
      user: toSafeUserDTO(auth.user, auth.verifiedVia),
      isAdminSession: auth.isAdminSession,
    });
  });

  // List active sessions for current user
  app.get("/api/auth/sessions", requireAuth, (req, res) => {
    const auth = (req as express.Request & { auth: AuthenticatedContext }).auth;
    const rows = db
      .prepare(
        `SELECT id, is_admin_session, verified_via, ip_address, user_agent, created_at, expires_at, last_active_at
         FROM sessions
         WHERE user_id = ? AND revoked_at IS NULL
         ORDER BY last_active_at DESC
         LIMIT 20`
      )
      .all(auth.user.id) as Array<{
      id: string;
      is_admin_session: number;
      verified_via: string;
      ip_address: string;
      user_agent: string;
      created_at: string;
      expires_at: string;
      last_active_at: string;
    }>;

    res.json({
      sessions: rows.map((s) => ({
        id: s.id,
        current: s.id === auth.sessionId,
        isAdminSession: Boolean(s.is_admin_session),
        verifiedVia: s.verified_via,
        ipAddress: s.ip_address || "unknown",
        userAgent: s.user_agent || "unknown",
        createdAt: s.created_at,
        expiresAt: s.expires_at,
        lastActiveAt: s.last_active_at,
      })),
    });
  });

  // Revoke a specific session owned by the user
  app.delete("/api/auth/sessions/:id", requireAuth, (req, res) => {
    const auth = (req as express.Request & { auth: AuthenticatedContext }).auth;
    const targetId = String(req.params.id || "");
    const now = new Date().toISOString();
    const info = db
      .prepare("UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL")
      .run(now, targetId, auth.user.id);
    if (info.changes === 0) {
      return res.status(404).json({ error: "Session not found.", code: "NOT_FOUND" });
    }
    return res.json({ revoked: true });
  });

  // Secure logout (revokes session + clears cookie + audits admin logout)
  app.post("/api/auth/logout", (req, res) => {
    if (!enforceCookieMutationOrigin(req, res)) return;
    const auth = getAuthFromRequest(req);
    if (auth) {
      db.prepare("UPDATE sessions SET revoked_at = ? WHERE id = ?").run(
        new Date().toISOString(),
        auth.sessionId
      );
      if (auth.isAdminSession) {
        recordAuditLog({
          adminEmail: auth.user.email,
          adminRole: auth.adminTier || "Admin",
          action: "admin.logout",
          targetType: "session",
          targetId: auth.sessionId,
          result: "success",
          ipAddress: req.ip || "",
        });
      }
    }
    res.clearCookie(SESSION_COOKIE_NAME, SESSION_COOKIE_OPTS);
    return res.json({ ok: true });
  });

  // Email check for Admin Gate vs standard user login
  app.post("/api/auth/check-email", (req, res) => {
    const { email } = req.body as { email?: string };
    const normalized = normalizeEmail(email || "");
    if (!normalized || !isValidEmail(normalized)) {
      return res.status(400).json({ error: "Please enter a valid email address.", code: "INVALID_EMAIL" });
    }
    const userRow = db
      .prepare("SELECT role, admin_tier FROM users WHERE email = ?")
      .get(normalized) as { role: string; admin_tier: string | null } | undefined;

    const isPrimaryTeamEmail = normalized === PRIMARY_ADMIN_EMAIL;
    const isAdminEmail =
      isPrimaryTeamEmail || Boolean(userRow && userRow.role === "admin" && userRow.admin_tier);

    return res.json({
      valid: true,
      email: normalized,
      isAdminEmail,
      isPrimaryTeamEmail,
      role: isAdminEmail ? "Authorized Admin Account" : "Standard Developer Account",
    });
  });

  // New developer registrations are handled by Supabase Auth.
  app.post("/api/auth/register", (_req, res) => {
    return res.status(410).json({
      error: "Developer registration has moved to Supabase Auth. Use the AUTOPILOT QA sign-up page.",
      code: "SUPABASE_REGISTRATION_REQUIRED",
    });
  });

  // Email & Password Login (normal users + optional secondary admin with password)
  app.post("/api/auth/login-password", (req, res) => {
    if (!checkRateLimit(req, "login-password", 30)) {
      return res.status(429).json({ error: "Too many login attempts.", code: "RATE_LIMITED" });
    }
    const { email, password, totpCode } = req.body as {
      email?: string;
      password?: string;
      totpCode?: string;
    };
    const normalizedEmail = normalizeEmail(email || "");
    if (!normalizedEmail || !isValidEmail(normalizedEmail) || !password) {
      return res.status(400).json({
        error: "Valid email and password are required.",
        code: "INVALID_INPUT",
      });
    }

    const userRow = db
      .prepare("SELECT * FROM users WHERE email = ?")
      .get(normalizedEmail) as unknown as DbUserRow | undefined;

    if (!userRow || !userRow.role || userRow.role !== "admin" || !userRow.password_hash) {
      return res.status(401).json({
        error: "Invalid email or password.",
        code: "INVALID_CREDENTIALS",
      });
    }

    if (!verifyPassword(password, userRow.password_hash)) {
      return res.status(401).json({
        error: "Invalid email or password.",
        code: "INVALID_CREDENTIALS",
      });
    }

    if (!userRow.email_verified) {
      return res.status(403).json({
        error: "Verify your email before signing in. You can request a new verification email below.",
        code: "EMAIL_VERIFICATION_REQUIRED",
      });
    }

    if (userRow.status === "suspended") {
      return res.status(403).json({
        error: "This account has been suspended by an administrator.",
        code: "ACCOUNT_SUSPENDED",
      });
    }
    if (userRow.status === "inactive") {
      return res.status(403).json({
        error: "This account is currently deactivated.",
        code: "ACCOUNT_INACTIVE",
      });
    }

    let grantAdmin = false;
    let verifiedVia = "email";
    if (userRow.role === "admin" && userRow.admin_tier) {
      if (normalizedEmail === PRIMARY_ADMIN_EMAIL) {
        return res.status(403).json({
          error: "Team admin email must authenticate via Team Code or Google Authenticator.",
          code: "ADMIN_VERIFICATION_REQUIRED",
        });
      }
      // Secondary admin requires 6-digit TOTP if a TOTP secret is provisioned for them
      const secSecret = process.env["ADMIN_SECONDARY_TOTP_SECRET"]?.trim();
      if (secSecret) {
        if (!verifyTotpCode(getAdminTotpSecret(normalizedEmail), totpCode || "")) {
          return res.status(401).json({
            error: "6-digit Google Authenticator code is required for secondary admin login.",
            code: "TOTP_REQUIRED",
          });
        }
        verifiedVia = "password+totp";
      }
      grantAdmin = true;
    }

    const now = new Date().toISOString();
    db.prepare("UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?").run(
      now,
      now,
      userRow.id
    );
    const updatedUser = db.prepare("SELECT * FROM users WHERE id = ?").get(userRow.id) as unknown as unknown as DbUserRow;

    const session = createUserSession({
      userId: userRow.id,
      isAdminSession: grantAdmin,
      adminTier: grantAdmin ? userRow.admin_tier : null,
      verifiedVia,
      ipAddress: req.ip || "",
      userAgent: String(req.headers["user-agent"] || ""),
    });

    if (grantAdmin) {
      recordAuditLog({
        adminEmail: updatedUser.email,
        adminRole: updatedUser.admin_tier || "Admin",
        action: "admin.login",
        targetType: "session",
        targetId: session.sessionId,
        result: "success",
        details: `Verified via ${verifiedVia}`,
        ipAddress: req.ip || "",
      });
    }

    res.cookie(SESSION_COOKIE_NAME, session.rawToken, {
      ...SESSION_COOKIE_OPTS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    return res.json({
      token: session.rawToken,
      expiresAt: session.expiresAt,
      user: toSafeUserDTO(updatedUser, verifiedVia),
      isAdminSession: grantAdmin,
    });
  });

  // Resend verification email (authenticated)
  app.post("/api/auth/verify-email/resend", async (req, res) => {
    if (!enforceCookieMutationOrigin(req, res)) return;
    if (!checkRateLimit(req, "verify-email-resend", 5)) {
      return res.status(429).json({ sent: false, error: "Too many verification requests. Please wait and try again.", code: "RATE_LIMITED" });
    }

    const auth = getAuthFromRequest(req);
    const requestedEmail = typeof req.body?.email === "string" ? req.body.email : "";
    const normalizedEmail = normalizeEmail(auth?.user.email || requestedEmail);
    if (!normalizedEmail || !isValidEmail(normalizedEmail)) {
      return res.status(400).json({ sent: false, error: "A valid email address is required.", code: "INVALID_EMAIL" });
    }

    const userRow = db.prepare("SELECT id, email, email_verified FROM users WHERE email = ?")
      .get(normalizedEmail) as { id: string; email: string; email_verified: number } | undefined;

    // Do not disclose whether an email address has an account.
    if (!userRow || userRow.email_verified) {
      return res.json({ sent: true, alreadyVerified: Boolean(userRow?.email_verified) });
    }

    const rawToken = crypto.randomBytes(24).toString("hex");
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO email_verifications (id, user_id, token_hash, expires_at, used_at, created_at)
       VALUES (?, ?, ?, ?, NULL, ?)`
    ).run(
      crypto.randomUUID(),
      userRow.id,
      sha256Hex(rawToken),
      new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      now
    );

    const verifyUrl = `${getRedirectUri("/")}#/verify-email?token=${rawToken}`;
    const emailResult = await sendTransactionalEmail({
      to: userRow.email,
      subject: "Verify your AUTOPILOT QA email",
      html: `<p>Click to verify your email: <a href="${verifyUrl}">${verifyUrl}</a></p>`,
    });

    if (!emailResult.sent) {
      return res.status(503).json({
        sent: false,
        error: emailResult.reason,
        code: "EMAIL_PROVIDER_NOT_CONFIGURED",
        requiredEnv: ["RESEND_API_KEY", "EMAIL_FROM"],
      });
    }
    return res.json({ sent: true });
  });

  // Verify email token
  app.post("/api/auth/verify-email", (req, res) => {
    const { token } = req.body as { token?: string };
    const clean = (token || "").trim();
    if (!clean) {
      return res.status(400).json({ error: "Verification token is required.", code: "INVALID_TOKEN" });
    }
    const row = db
      .prepare(
        `SELECT * FROM email_verifications WHERE token_hash = ? AND used_at IS NULL`
      )
      .get(sha256Hex(clean)) as
      | { id: string; user_id: string; expires_at: string }
      | undefined;

    if (!row || Date.parse(row.expires_at) <= Date.now()) {
      return res.status(400).json({
        error: "Verification link is invalid or expired.",
        code: "INVALID_OR_EXPIRED_TOKEN",
      });
    }

    const now = new Date().toISOString();
    db.prepare("UPDATE email_verifications SET used_at = ? WHERE id = ?").run(now, row.id);
    db.prepare("UPDATE users SET email_verified = 1, updated_at = ? WHERE id = ?").run(
      now,
      row.user_id
    );
    return res.json({ verified: true });
  });

  // Forgot Password
  app.post("/api/auth/forgot-password", async (req, res) => {
    if (!checkRateLimit(req, "forgot-password", 15)) {
      return res.status(429).json({ error: "Too many reset requests.", code: "RATE_LIMITED" });
    }
    const { email } = req.body as { email?: string };
    const normalizedEmail = normalizeEmail(email || "");
    if (!normalizedEmail || !isValidEmail(normalizedEmail)) {
      return res.status(400).json({ error: "Please enter a valid email address.", code: "INVALID_EMAIL" });
    }

    if (!process.env["RESEND_API_KEY"]?.trim()) {
      return res.status(503).json({
        error:
          "Password reset email delivery is not configured. Add RESEND_API_KEY and EMAIL_FROM in Settings > Secrets.",
        code: "EMAIL_PROVIDER_NOT_CONFIGURED",
        requiredEnv: ["RESEND_API_KEY", "EMAIL_FROM"],
      });
    }

    const user = db
      .prepare("SELECT id, email FROM users WHERE email = ?")
      .get(normalizedEmail) as { id: string; email: string } | undefined;

    if (user) {
      const rawToken = crypto.randomBytes(24).toString("hex");
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO password_resets (id, user_id, token_hash, expires_at, used_at, created_at)
         VALUES (?, ?, ?, ?, NULL, ?)`
      ).run(
        crypto.randomUUID(),
        user.id,
        sha256Hex(rawToken),
        new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        now
      );
      const resetUrl = `${getRedirectUri("/")}#/reset-password?token=${rawToken}`;
      await sendTransactionalEmail({
        to: user.email,
        subject: "Reset your AUTOPILOT QA password",
        html: `<p>Reset your password within 1 hour: <a href="${resetUrl}">${resetUrl}</a></p>`,
      });
    }

    return res.json({
      sent: true,
      message: "If an account exists for that email, a reset link has been sent.",
    });
  });

  // Complete Password Reset
  app.post("/api/auth/reset-password", (req, res) => {
    const { token, newPassword } = req.body as { token?: string; newPassword?: string };
    const cleanToken = (token || "").trim();
    if (!cleanToken) {
      return res.status(400).json({ error: "Reset token is required.", code: "INVALID_TOKEN" });
    }
    if (!newPassword || newPassword.length < 8 || !/[A-Za-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      return res.status(400).json({
        error: "New password must be at least 8 characters and include a letter and number.",
        code: "WEAK_PASSWORD",
      });
    }

    const resetRow = db
      .prepare("SELECT * FROM password_resets WHERE token_hash = ? AND used_at IS NULL")
      .get(sha256Hex(cleanToken)) as { id: string; user_id: string; expires_at: string } | undefined;

    if (!resetRow || Date.parse(resetRow.expires_at) <= Date.now()) {
      return res.status(400).json({
        error: "Password reset link is invalid or expired.",
        code: "INVALID_OR_EXPIRED_TOKEN",
      });
    }

    const now = new Date().toISOString();
    db.prepare("UPDATE password_resets SET used_at = ? WHERE id = ?").run(now, resetRow.id);
    db.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?").run(
      hashPassword(newPassword),
      now,
      resetRow.user_id
    );
    // Invalidate existing sessions on password reset
    db.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").run(
      now,
      resetRow.user_id
    );

    return res.json({ reset: true, message: "Password updated. Sign in with your new password." });
  });

  // Preserved Team Color Question Gate -> Team Code Box for Primary Admin (codecatalystera@gmail.com)
  app.post("/api/auth/verify-team-color", (req, res) => {
    if (!checkRateLimit(req, "color-gate", 25)) {
      return res.status(429).json({
        error: "Too many verification attempts. Please wait a few minutes.",
        code: "RATE_LIMITED",
      });
    }
    const { email, colorAnswer } = req.body as { email?: string; colorAnswer?: string };
    const normalizedEmail = normalizeEmail(email || "");
    if (normalizedEmail !== PRIMARY_ADMIN_EMAIL) {
      return res.status(403).json({
        verified: false,
        error: "Team code access is only available for the verified team admin email.",
        code: "FORBIDDEN",
      });
    }
    if (!TEAM_COLOR_RECORD) {
      return res.status(503).json({
        verified: false,
        error: "The team color gate is not configured. Use Google Authenticator or configure ADMIN_TEAM_COLOR_ANSWER.",
        code: "TEAM_COLOR_GATE_NOT_CONFIGURED",
        requiredEnv: ["ADMIN_TEAM_COLOR_ANSWER"],
      });
    }
    const normalizedColor = normalizeColorAnswer(colorAnswer || "");
    if (!normalizedColor || !verifySecretHash(normalizedColor, TEAM_COLOR_RECORD.salt, TEAM_COLOR_RECORD.hash)) {
      return res.status(401).json({
        verified: false,
        error: "Incorrect answer. Enter the team color to reveal the Team Code box.",
        code: "INVALID_COLOR_ANSWER",
      });
    }

    // Bind short-lived challenge token into OAuth/challenge map via signed HMAC
    const payload = {
      email: PRIMARY_ADMIN_EMAIL,
      purpose: "team-color-gate",
      exp: Math.floor(Date.now() / 1000) + 300,
    };
    const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
    const secret = process.env["AUTH_SESSION_SECRET"]?.trim() || getAuthState().teamCodeHash;
    const sig = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");

    return res.json({
      verified: true,
      challengeToken: `${encoded}.${sig}`,
    });
  });

  app.post("/api/auth/login-team-code", (req, res) => {
    if (!checkRateLimit(req, "team-code-login", 25)) {
      return res.status(429).json({
        error: "Too many team code attempts. Please wait a few minutes.",
        code: "RATE_LIMITED",
      });
    }
    const { email, challengeToken, teamCode, memberName } = req.body as {
      email?: string;
      challengeToken?: string;
      teamCode?: string;
      memberName?: string;
    };
    const normalizedEmail = normalizeEmail(email || "");
    if (normalizedEmail !== PRIMARY_ADMIN_EMAIL) {
      return res.status(403).json({
        error: `Admin access is strictly restricted to ${PRIMARY_ADMIN_EMAIL}.`,
        code: "FORBIDDEN",
      });
    }

    // Validate challenge token
    const parts = (challengeToken || "").split(".");
    if (parts.length !== 2) {
      return res.status(401).json({
        error: "Answer the team color security question first to unlock the Team Code box.",
        code: "COLOR_GATE_REQUIRED",
      });
    }
    const secret = process.env["AUTH_SESSION_SECRET"]?.trim() || getAuthState().teamCodeHash;
    const expectedSig = crypto.createHmac("sha256", secret).update(parts[0]).digest("base64url");
    const sigBuf = Buffer.from(parts[1], "utf8");
    const expBuf = Buffer.from(expectedSig, "utf8");
    let gateValid = sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
    if (gateValid) {
      try {
        const parsed = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")) as {
          email?: string;
          purpose?: string;
          exp?: number;
        };
        gateValid =
          parsed.purpose === "team-color-gate" &&
          parsed.email === PRIMARY_ADMIN_EMAIL &&
          Boolean(parsed.exp && parsed.exp >= Math.floor(Date.now() / 1000));
      } catch {
        gateValid = false;
      }
    }
    if (!gateValid) {
      return res.status(401).json({
        error: "Answer the team color security question first to unlock the Team Code box.",
        code: "COLOR_GATE_REQUIRED",
      });
    }

    const authState = getAuthState();
    const submittedCode = (teamCode || "").normalize("NFKC").trim();
    if (!submittedCode || !verifySecretHash(submittedCode, authState.teamCodeSalt, authState.teamCodeHash)) {
      recordAuditLog({
        adminEmail: PRIMARY_ADMIN_EMAIL,
        adminRole: "Super Admin",
        action: "admin.login",
        targetType: "session",
        result: "failure",
        details: "Invalid team code attempt",
        ipAddress: req.ip || "",
      });
      return res.status(401).json({
        error: "Invalid Team Code. Verify the current code with your team or sign in with Google Authenticator.",
        code: "INVALID_TEAM_CODE",
      });
    }

    const adminRow = db
      .prepare("SELECT * FROM users WHERE email = ?")
      .get(PRIMARY_ADMIN_EMAIL) as unknown as unknown as DbUserRow;

    const cleanMember = (memberName || "").trim();
    const displayName = cleanMember ? `${cleanMember} · Team Admin` : "CODE CATALYST Team";
    const now = new Date().toISOString();
    db.prepare("UPDATE users SET full_name = ?, last_login_at = ?, updated_at = ? WHERE id = ?").run(
      displayName,
      now,
      now,
      adminRow.id
    );
    const refreshedAdmin = db.prepare("SELECT * FROM users WHERE id = ?").get(adminRow.id) as unknown as unknown as DbUserRow;

    const session = createUserSession({
      userId: refreshedAdmin.id,
      isAdminSession: true,
      adminTier: refreshedAdmin.admin_tier || "Super Admin",
      verifiedVia: "team-code",
      ipAddress: req.ip || "",
      userAgent: String(req.headers["user-agent"] || ""),
    });

    recordAuditLog({
      adminEmail: refreshedAdmin.email,
      adminRole: refreshedAdmin.admin_tier || "Super Admin",
      action: "admin.login",
      targetType: "session",
      targetId: session.sessionId,
      result: "success",
      details: `Team code login${cleanMember ? ` by ${cleanMember}` : ""}`,
      ipAddress: req.ip || "",
    });

    res.cookie(SESSION_COOKIE_NAME, session.rawToken, {
      ...SESSION_COOKIE_OPTS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    return res.json({
      token: session.rawToken,
      expiresAt: session.expiresAt,
      user: toSafeUserDTO(refreshedAdmin, "team-code"),
      isAdminSession: true,
    });
  });

  // Google Authenticator 6-digit TOTP Admin Login (supports both authorized admin accounts)
  app.post("/api/auth/login-totp", (req, res) => {
    if (!checkRateLimit(req, "totp-login", 25)) {
      return res.status(429).json({
        error: "Too many authenticator attempts. Please wait a few minutes.",
        code: "RATE_LIMITED",
      });
    }
    const { email, totpCode, memberName } = req.body as {
      email?: string;
      totpCode?: string;
      memberName?: string;
    };
    const normalizedEmail = normalizeEmail(email || "");
    const adminRow = db
      .prepare("SELECT * FROM users WHERE email = ? AND role = 'admin' AND admin_tier IS NOT NULL")
      .get(normalizedEmail) as unknown as DbUserRow | undefined;

    if (!adminRow) {
      return res.status(403).json({
        error: "Account is not an authorized administrator.",
        code: "FORBIDDEN",
      });
    }

    const secret = getAdminTotpSecret(normalizedEmail);
    if (!verifyTotpCode(secret, totpCode || "")) {
      recordAuditLog({
        adminEmail: normalizedEmail,
        adminRole: adminRow.admin_tier || "Admin",
        action: "admin.login",
        targetType: "session",
        result: "failure",
        details: "Invalid TOTP code attempt",
        ipAddress: req.ip || "",
      });
      return res.status(401).json({
        error: "Invalid 6-digit Google Authenticator code. Check your device time and try again.",
        code: "INVALID_TOTP",
      });
    }

    const cleanMember = (memberName || "").trim();
    const now = new Date().toISOString();
    if (cleanMember) {
      db.prepare("UPDATE users SET full_name = ?, last_login_at = ?, updated_at = ? WHERE id = ?").run(
        `${cleanMember} · Team Admin`,
        now,
        now,
        adminRow.id
      );
    } else {
      db.prepare("UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?").run(
        now,
        now,
        adminRow.id
      );
    }
    const refreshed = db.prepare("SELECT * FROM users WHERE id = ?").get(adminRow.id) as unknown as unknown as DbUserRow;

    const session = createUserSession({
      userId: refreshed.id,
      isAdminSession: true,
      adminTier: refreshed.admin_tier || "Admin",
      verifiedVia: "totp",
      ipAddress: req.ip || "",
      userAgent: String(req.headers["user-agent"] || ""),
    });

    recordAuditLog({
      adminEmail: refreshed.email,
      adminRole: refreshed.admin_tier || "Admin",
      action: "admin.login",
      targetType: "session",
      targetId: session.sessionId,
      result: "success",
      details: "Google Authenticator 2FA login",
      ipAddress: req.ip || "",
    });

    res.cookie(SESSION_COOKIE_NAME, session.rawToken, {
      ...SESSION_COOKIE_OPTS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    return res.json({
      token: session.rawToken,
      expiresAt: session.expiresAt,
      user: toSafeUserDTO(refreshed, "totp"),
      isAdminSession: true,
    });
  });

  // TOTP Setup QR (Admin Only)
  app.get("/api/auth/totp-setup", requireVerifiedAdmin, async (req, res) => {
    const auth = (req as express.Request & { auth: AuthenticatedContext }).auth;
    try {
      const secret = getAdminTotpSecret(auth.user.email);
      const label = encodeURIComponent(`AUTOPILOT QA:${auth.user.email}`);
      const issuer = encodeURIComponent("AUTOPILOT QA");
      const otpauthUri = `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
      const qrDataUrl = await QRCode.toDataURL(otpauthUri, {
        width: 200,
        margin: 1,
        color: { dark: "#0B1120", light: "#FFFFFF" },
      });
      return res.json({
        account: auth.user.email,
        issuer: "AUTOPILOT QA",
        manualKey: secret,
        otpauthUri,
        qrDataUrl,
        teamCodeUpdatedAt: getAuthState().teamCodeUpdatedAt,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to generate QR code.",
        code: "TOTP_QR_ERROR",
      });
    }
  });

  // Change Team Code (Primary Team Admin + Google Authenticator TOTP Required)
  app.post("/api/auth/change-team-code", requireVerifiedAdmin, (req, res) => {
    const auth = (req as express.Request & { auth: AuthenticatedContext }).auth;
    if (auth.user.email !== PRIMARY_ADMIN_EMAIL && auth.adminTier !== "Super Admin") {
      return res.status(403).json({
        error: `Only Super Admin (${PRIMARY_ADMIN_EMAIL}) can rotate the shared Team Code.`,
        code: "FORBIDDEN",
      });
    }
    const { totpCode, newTeamCode } = req.body as { totpCode?: string; newTeamCode?: string };
    const cleanNewCode = (newTeamCode || "").normalize("NFKC").trim();
    if (cleanNewCode.length < 6 || cleanNewCode.length > 64) {
      return res.status(400).json({
        error: "New Team Code must be between 6 and 64 characters.",
        code: "INVALID_NEW_TEAM_CODE",
      });
    }
    const authState = getAuthState();
    if (!verifyTotpCode(authState.totpSecret, totpCode || "")) {
      recordAuditLog({
        adminEmail: auth.user.email,
        adminRole: auth.adminTier || "Super Admin",
        action: "team_code.rotate",
        targetType: "security",
        result: "failure",
        details: "Invalid TOTP verification on team code rotation",
        ipAddress: req.ip || "",
      });
      return res.status(401).json({
        error: "Invalid 6-digit Google Authenticator code. Team Code was not changed.",
        code: "INVALID_TOTP",
      });
    }

    const updated = hashSecret(cleanNewCode);
    const updatedAt = new Date().toISOString();
    persistAuthState({
      ...authState,
      teamCodeSalt: updated.salt,
      teamCodeHash: updated.hash,
      teamCodeUpdatedAt: updatedAt,
    });

    recordAuditLog({
      adminEmail: auth.user.email,
      adminRole: auth.adminTier || "Super Admin",
      action: "team_code.rotate",
      targetType: "security",
      result: "success",
      details: "Team Code rotated with Google Authenticator 2FA",
      ipAddress: req.ip || "",
    });

    return res.json({
      updated: true,
      updatedAt,
      message: "Team Code updated after Google Authenticator verification.",
    });
  });

  // Update Developer Profile
  app.put("/api/auth/profile", requireAuth, (req, res) => {
    const auth = (req as express.Request & { auth: AuthenticatedContext }).auth;
    const {
      fullName,
      avatarUrl,
      githubUsername,
      skills,
      teamName,
      developerRole,
      projectDetails,
    } = req.body as {
      fullName?: string;
      avatarUrl?: string;
      githubUsername?: string;
      skills?: string[];
      teamName?: string;
      developerRole?: string;
      projectDetails?: string;
    };

    let safeAvatar = auth.user.avatar_url;
    if (typeof avatarUrl === "string") {
      const trimmedAvatar = avatarUrl.trim();
      if (!trimmedAvatar) {
        safeAvatar = "";
      } else if (/^(https:\/\/|http:\/\/|data:image\/(png|jpeg|jpg|webp|gif);base64,)/i.test(trimmedAvatar)) {
        safeAvatar = trimmedAvatar.slice(0, 120000);
      } else {
        return res.status(400).json({
          error: "Profile picture URL must start with https:// or be an uploaded image.",
          code: "INVALID_AVATAR_URL",
        });
      }
    }

    const cleanSkills = Array.isArray(skills)
      ? skills
          .map((s) => String(s).trim())
          .filter(Boolean)
          .slice(0, 20)
      : JSON.parse(auth.user.skills_json || "[]");

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE users SET
        full_name = ?,
        avatar_url = ?,
        github_username = ?,
        skills_json = ?,
        team_name = ?,
        developer_role = ?,
        project_details = ?,
        updated_at = ?
       WHERE id = ?`
    ).run(
      typeof fullName === "string" ? fullName.trim().slice(0, 80) : auth.user.full_name,
      safeAvatar,
      typeof githubUsername === "string"
        ? githubUsername.trim().replace(/^@/, "").slice(0, 50)
        : auth.user.github_username,
      JSON.stringify(cleanSkills),
      typeof teamName === "string" ? teamName.trim().slice(0, 80) : auth.user.team_name,
      typeof developerRole === "string"
        ? developerRole.trim().slice(0, 80)
        : auth.user.developer_role,
      typeof projectDetails === "string"
        ? projectDetails.trim().slice(0, 500)
        : auth.user.project_details,
      now,
      auth.user.id
    );

    const updated = db.prepare("SELECT * FROM users WHERE id = ?").get(auth.user.id) as unknown as unknown as DbUserRow;
    return res.json({ user: toSafeUserDTO(updated, auth.verifiedVia) });
  });

  // Unlink social provider from profile (prevent lockout)
  app.delete("/api/auth/links/:provider", requireAuth, (req, res) => {
    const auth = (req as express.Request & { auth: AuthenticatedContext }).auth;
    const provider = String(req.params.provider || "").toLowerCase();
    if (!["google", "github", "apple"].includes(provider)) {
      return res.status(400).json({ error: "Unsupported provider.", code: "INVALID_PROVIDER" });
    }

    const links = db
      .prepare("SELECT provider FROM oauth_accounts WHERE user_id = ?")
      .all(auth.user.id) as Array<{ provider: string }>;

    if (!links.some((l) => l.provider === provider)) {
      return res.status(404).json({ error: "Provider is not linked.", code: "NOT_LINKED" });
    }

    const remainingLinks = links.filter((l) => l.provider !== provider);
    if (!auth.user.password_hash && remainingLinks.length === 0) {
      return res.status(400).json({
        error: "Cannot unlink your only sign-in method without setting a password first.",
        code: "LAST_AUTH_METHOD",
      });
    }

    db.prepare("DELETE FROM oauth_accounts WHERE user_id = ? AND provider = ?").run(
      auth.user.id,
      provider
    );

    const updated = db.prepare("SELECT * FROM users WHERE id = ?").get(auth.user.id) as unknown as unknown as DbUserRow;
    return res.json({ unlinked: true, user: toSafeUserDTO(updated, auth.verifiedVia) });
  });

  // =========================================================================
  // OAUTH 2.0 / OIDC LOGIN & EXPLICIT LINKING (Google, GitHub, Apple)
  // =========================================================================

  app.get("/api/auth/oauth/:provider/url", (req, res) => {
    const provider = String(req.params.provider || "").toLowerCase();
    const mode = req.query.mode === "link" ? "link" : "login";
    const auth = getAuthFromRequest(req);

    if (mode === "link" && !auth) {
      return res.status(401).json({ error: "Sign in before linking accounts.", code: "UNAUTHORIZED" });
    }

    if (provider === "google") {
      const clientId = process.env["GOOGLE_CLIENT_ID"]?.trim();
      const clientSecret = process.env["GOOGLE_CLIENT_SECRET"]?.trim();
      if (!clientId || !clientSecret) {
        return res.status(503).json({
          error: "Google OAuth is not configured. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Settings > Secrets.",
          code: "PROVIDER_NOT_CONFIGURED",
          requiredEnv: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
          callbackUrl: getRedirectUri("/auth/callback/google"),
        });
      }
      const { state, nonce, codeChallenge } = createOAuthState("google", mode, auth?.user.id);
      res.cookie(OAUTH_STATE_COOKIE_NAME, nonce, { ...STATE_COOKIE_OPTS, maxAge: 600_000 });
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: getRedirectUri("/auth/callback/google"),
        response_type: "code",
        scope: "openid email profile",
        state,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
        prompt: "select_account",
      });
      return res.json({ url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}` });
    }

    if (provider === "github") {
      const clientId = process.env["GITHUB_CLIENT_ID"]?.trim();
      const clientSecret = process.env["GITHUB_CLIENT_SECRET"]?.trim();
      if (!clientId || !clientSecret) {
        return res.status(503).json({
          error: "GitHub OAuth is not configured. Add GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in Settings > Secrets.",
          code: "PROVIDER_NOT_CONFIGURED",
          requiredEnv: ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"],
          callbackUrl: getRedirectUri("/auth/callback/github"),
        });
      }
      const { state, nonce, codeChallenge } = createOAuthState("github", mode, auth?.user.id);
      res.cookie(OAUTH_STATE_COOKIE_NAME, nonce, { ...STATE_COOKIE_OPTS, maxAge: 600_000 });
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: getRedirectUri("/auth/callback/github"),
        scope: "read:user user:email",
        state,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
      });
      return res.json({ url: `https://github.com/login/oauth/authorize?${params.toString()}` });
    }

    if (provider === "apple") {
      const clientId = process.env["APPLE_CLIENT_ID"]?.trim();
      if (
        !clientId ||
        !process.env["APPLE_TEAM_ID"]?.trim() ||
        !process.env["APPLE_KEY_ID"]?.trim() ||
        !process.env["APPLE_PRIVATE_KEY"]?.trim()
      ) {
        return res.status(503).json({
          error:
            "Sign in with Apple is not configured. Set APPLE_CLIENT_ID, APPLE_TEAM_ID, APPLE_KEY_ID, and APPLE_PRIVATE_KEY in Settings > Secrets.",
          code: "PROVIDER_NOT_CONFIGURED",
          requiredEnv: ["APPLE_CLIENT_ID", "APPLE_TEAM_ID", "APPLE_KEY_ID", "APPLE_PRIVATE_KEY"],
          callbackUrl: getRedirectUri("/auth/callback/apple"),
        });
      }
      const { state, nonce } = createOAuthState("apple", mode, auth?.user.id);
      res.cookie(OAUTH_STATE_COOKIE_NAME, nonce, { ...STATE_COOKIE_OPTS, maxAge: 600_000 });
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: getRedirectUri("/auth/callback/apple"),
        response_type: "code",
        response_mode: "form_post",
        scope: "name email",
        state,
      });
      return res.json({ url: `https://appleid.apple.com/auth/authorize?${params.toString()}` });
    }

    return res.status(400).json({ error: "Unsupported OAuth provider.", code: "INVALID_PROVIDER" });
  });

  // Shared helper to complete OAuth login/linking without unsafe auto-email merge
  const finalizeOAuthIdentity = (params: {
    res: express.Response;
    req: express.Request;
    provider: "google" | "github" | "apple";
    purpose: "login" | "link" | "github_repos";
    linkingUserId?: string;
    providerUserId: string;
    providerEmail: string;
    emailVerified: boolean;
    fullName: string;
    avatarUrl: string;
    githubUsername?: string;
    accessToken: string;
    refreshToken?: string;
    scope: string;
  }) => {
    const now = new Date().toISOString();
    const cleanEmail = normalizeEmail(params.providerEmail);

    if (params.purpose === "link" && params.linkingUserId) {
      const conflict = db
        .prepare("SELECT user_id FROM oauth_accounts WHERE provider = ? AND provider_user_id = ?")
        .get(params.provider, params.providerUserId) as { user_id: string } | undefined;
      if (conflict && conflict.user_id !== params.linkingUserId) {
        params.res.status(400).type("html").send(
          renderOAuthCallbackHtml(false, {
            errorMessage: `This ${params.provider} account is already linked to a different user.`,
          })
        );
        return;
      }

      db.prepare(
        `INSERT INTO oauth_accounts (id, user_id, provider, provider_user_id, provider_email, access_token_enc, refresh_token_enc, scope, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, provider) DO UPDATE SET
           provider_user_id = excluded.provider_user_id,
           provider_email = excluded.provider_email,
           access_token_enc = excluded.access_token_enc,
           refresh_token_enc = excluded.refresh_token_enc,
           scope = excluded.scope`
      ).run(
        crypto.randomUUID(),
        params.linkingUserId,
        params.provider,
        params.providerUserId,
        cleanEmail,
        encryptSensitiveToken(params.accessToken),
        params.refreshToken ? encryptSensitiveToken(params.refreshToken) : null,
        params.scope,
        now
      );

      if (params.provider === "github" && params.githubUsername) {
        db.prepare(
          "UPDATE users SET github_username = COALESCE(NULLIF(github_username, ''), ?), updated_at = ? WHERE id = ?"
        ).run(params.githubUsername, now, params.linkingUserId);
      }

      params.res.type("html").send(
        renderOAuthCallbackHtml(true, { eventType: "OAUTH_LINK_SUCCESS" })
      );
      return;
    }

    // Login or Register flow
    const existingOAuth = db
      .prepare("SELECT user_id FROM oauth_accounts WHERE provider = ? AND provider_user_id = ?")
      .get(params.provider, params.providerUserId) as { user_id: string } | undefined;

    let userRow: DbUserRow | undefined;
    let isNewRegistration = false;

    if (existingOAuth) {
      userRow = db.prepare("SELECT * FROM users WHERE id = ?").get(existingOAuth.user_id) as unknown as DbUserRow | undefined;
    } else if (cleanEmail) {
      // Security requirement #6: NEVER automatically link accounts solely by matching email!
      const emailConflict = db
        .prepare("SELECT id, primary_provider FROM users WHERE email = ?")
        .get(cleanEmail) as { id: string; primary_provider: string } | undefined;
      if (emailConflict) {
        params.res.status(400).type("html").send(
          renderOAuthCallbackHtml(false, {
            errorMessage: `An account with ${cleanEmail} already exists (${emailConflict.primary_provider}). Sign in with your existing method first and explicitly link ${params.provider} in Profile & Security.`,
          })
        );
        return;
      }
    }

    if (!userRow) {
      // Register new user cleanly (NEVER auto-grant admin via social login!)
      if (!cleanEmail || !isValidEmail(cleanEmail)) {
        params.res.status(400).type("html").send(
          renderOAuthCallbackHtml(false, {
            errorMessage: `No verified email address was provided by ${params.provider}.`,
          })
        );
        return;
      }
      isNewRegistration = true;
      const newUserId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO users (
          id, email, password_hash, email_verified, full_name, avatar_url, github_username,
          skills_json, team_name, developer_role, project_details, role, admin_tier, status,
          primary_provider, created_at, last_login_at, updated_at
        ) VALUES (?, ?, NULL, ?, ?, ?, ?, '[]', '', '', '', 'user', NULL, 'active', ?, ?, ?, ?)`
      ).run(
        newUserId,
        cleanEmail,
        params.emailVerified ? 1 : 0,
        params.fullName.slice(0, 80),
        params.avatarUrl.slice(0, 500),
        (params.githubUsername || "").slice(0, 50),
        params.provider,
        now,
        now,
        now
      );

      db.prepare(
        `INSERT INTO oauth_accounts (id, user_id, provider, provider_user_id, provider_email, access_token_enc, refresh_token_enc, scope, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        newUserId,
        params.provider,
        params.providerUserId,
        cleanEmail,
        encryptSensitiveToken(params.accessToken),
        params.refreshToken ? encryptSensitiveToken(params.refreshToken) : null,
        params.scope,
        now
      );

      userRow = db.prepare("SELECT * FROM users WHERE id = ?").get(newUserId) as unknown as unknown as DbUserRow;
    } else {
      if (userRow.status === "suspended" || userRow.status === "inactive") {
        params.res.status(403).type("html").send(
          renderOAuthCallbackHtml(false, {
            errorMessage: "Your account is currently suspended or deactivated.",
          })
        );
        return;
      }
      db.prepare(
        "UPDATE users SET last_login_at = ?, updated_at = ?, avatar_url = COALESCE(NULLIF(avatar_url, ''), ?) WHERE id = ?"
      ).run(now, now, params.avatarUrl.slice(0, 500), userRow.id);
      db.prepare(
        "UPDATE oauth_accounts SET access_token_enc = ?, refresh_token_enc = COALESCE(?, refresh_token_enc) WHERE user_id = ? AND provider = ?"
      ).run(
        encryptSensitiveToken(params.accessToken),
        params.refreshToken ? encryptSensitiveToken(params.refreshToken) : null,
        userRow.id,
        params.provider
      );
    }

    if (!userRow.email_verified) {
      params.res.status(403).type("html").send(
        renderOAuthCallbackHtml(false, {
          errorMessage: "This email address is not verified with the identity provider. Verify the address or use the email verification link before signing in.",
        })
      );
      return;
    }

    // Security requirement: NEVER grant admin privileges simply by logging in via Google/GitHub
    const session = createUserSession({
      userId: userRow.id,
      isAdminSession: false,
      adminTier: null,
      verifiedVia: params.provider,
      ipAddress: params.req.ip || "",
      userAgent: String(params.req.headers["user-agent"] || ""),
    });

    params.res.cookie(SESSION_COOKIE_NAME, session.rawToken, {
      ...SESSION_COOKIE_OPTS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    if (isNewRegistration) {
      onBroadcastEvent?.({
        type: "user:registered",
        payload: { provider: params.provider, createdAt: now },
      });
    }

    params.res.type("html").send(renderOAuthCallbackHtml(true));
  };

  // Google OAuth Callback
  app.get(["/auth/callback/google", "/auth/callback/google/"], async (req, res) => {
    const error = typeof req.query.error === "string" ? req.query.error : undefined;
    const code = typeof req.query.code === "string" ? req.query.code : undefined;
    const state = typeof req.query.state === "string" ? req.query.state : undefined;
    const stateNonce = req.cookies?.[OAUTH_STATE_COOKIE_NAME] as string | undefined;

    res.clearCookie(OAUTH_STATE_COOKIE_NAME, STATE_COOKIE_OPTS);

    const pending = consumeOAuthState(state, stateNonce, "google");
    if (error || !code || !pending) {
      res.status(400).type("html").send(
        renderOAuthCallbackHtml(false, {
          errorMessage: error === "access_denied" ? "Google sign-in was cancelled." : error || "Invalid OAuth state",
        })
      );
      return;
    }

    try {
      const tokenResp = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: process.env["GOOGLE_CLIENT_ID"] || "",
          client_secret: process.env["GOOGLE_CLIENT_SECRET"] || "",
          code,
          code_verifier: pending.codeVerifier,
          redirect_uri: getRedirectUri("/auth/callback/google"),
        }),
      });
      const tokenData = (await tokenResp.json()) as {
        access_token?: string;
        refresh_token?: string;
        scope?: string;
        error_description?: string;
      };
      if (!tokenResp.ok || !tokenData.access_token) {
        throw new Error(tokenData.error_description || "Google token exchange failed");
      }

      const userResp = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      const profile = (await userResp.json()) as {
        sub?: string;
        email?: string;
        email_verified?: boolean;
        name?: string;
        picture?: string;
      };
      if (!userResp.ok || !profile.sub || !profile.email) {
        throw new Error("Unable to load Google account profile.");
      }

      finalizeOAuthIdentity({
        res,
        req,
        provider: "google",
        purpose: pending.purpose,
        linkingUserId: pending.userId,
        providerUserId: profile.sub,
        providerEmail: profile.email,
        emailVerified: Boolean(profile.email_verified),
        fullName: profile.name || profile.email.split("@")[0],
        avatarUrl: profile.picture || "",
        accessToken: tokenData.access_token,
        refreshToken: tokenData.refresh_token,
        scope: tokenData.scope || "openid email profile",
      });
    } catch (err) {
      res.status(500).type("html").send(
        renderOAuthCallbackHtml(false, {
          errorMessage: err instanceof Error ? err.message : "Google authentication failed",
        })
      );
    }
  });

  // GitHub OAuth Callback (identity-only authentication)
  app.get(["/auth/callback/github", "/auth/callback/github/"], async (req, res) => {
    const error = typeof req.query.error === "string" ? req.query.error : undefined;
    const code = typeof req.query.code === "string" ? req.query.code : undefined;
    const state = typeof req.query.state === "string" ? req.query.state : undefined;
    const stateNonce = req.cookies?.[OAUTH_STATE_COOKIE_NAME] as string | undefined;

    res.clearCookie(OAUTH_STATE_COOKIE_NAME, STATE_COOKIE_OPTS);

    const pending = consumeOAuthState(state, stateNonce, "github");
    if (error || !code || !pending) {
      res.status(400).type("html").send(
        renderOAuthCallbackHtml(false, {
          errorMessage: error === "access_denied" ? "GitHub sign-in was cancelled." : error || "Invalid OAuth state",
        })
      );
      return;
    }

    try {
      const tokenResp = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          client_id: process.env["GITHUB_CLIENT_ID"] || "",
          client_secret: process.env["GITHUB_CLIENT_SECRET"] || "",
          code,
          code_verifier: pending.codeVerifier,
          redirect_uri: getRedirectUri("/auth/callback/github"),
        }),
      });
      const tokenData = (await tokenResp.json()) as {
        access_token?: string;
        scope?: string;
        error_description?: string;
      };
      if (!tokenResp.ok || !tokenData.access_token) {
        throw new Error(tokenData.error_description || "GitHub token exchange failed");
      }

      const ghUserResp = await fetch("https://api.github.com/user", {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          "User-Agent": "AUTOPILOT-QA",
          Accept: "application/vnd.github+json",
        },
      });
      const ghUser = (await ghUserResp.json()) as {
        id?: number;
        login?: string;
        name?: string;
        avatar_url?: string;
        email?: string | null;
      };
      if (!ghUserResp.ok || !ghUser.id || !ghUser.login) {
        throw new Error("Unable to fetch GitHub user profile.");
      }

      let verifiedEmail = ghUser.email || "";
      let isEmailVerified = Boolean(ghUser.email);
      if (!verifiedEmail) {
        const emailsResp = await fetch("https://api.github.com/user/emails", {
          headers: {
            Authorization: `Bearer ${tokenData.access_token}`,
            "User-Agent": "AUTOPILOT-QA",
            Accept: "application/vnd.github+json",
          },
        });
        if (emailsResp.ok) {
          const emails = (await emailsResp.json()) as Array<{
            email: string;
            primary: boolean;
            verified: boolean;
          }>;
          const primaryVerified =
            emails.find((e) => e.primary && e.verified) || emails.find((e) => e.verified) || emails[0];
          if (primaryVerified) {
            verifiedEmail = primaryVerified.email;
            isEmailVerified = primaryVerified.verified;
          }
        }
      }

      finalizeOAuthIdentity({
        res,
        req,
        provider: "github",
        purpose: pending.purpose,
        linkingUserId: pending.userId,
        providerUserId: String(ghUser.id),
        providerEmail: verifiedEmail,
        emailVerified: isEmailVerified,
        fullName: ghUser.name || ghUser.login,
        avatarUrl: ghUser.avatar_url || "",
        githubUsername: ghUser.login,
        accessToken: tokenData.access_token,
        scope: tokenData.scope || "read:user user:email",
      });
    } catch (err) {
      res.status(500).type("html").send(
        renderOAuthCallbackHtml(false, {
          errorMessage: err instanceof Error ? err.message : "GitHub authentication failed",
        })
      );
    }
  });

  // =========================================================================
  // SEPARATE GITHUB REPOSITORY INTEGRATION (Post-Login Only, Least Privilege)
  // =========================================================================

  app.get("/api/github/repos/connect-url", requireAuth, (req, res) => {
    const auth = (req as express.Request & { auth: AuthenticatedContext }).auth;
    const appClientId =
      process.env["GITHUB_APP_CLIENT_ID"]?.trim() || process.env["GITHUB_CLIENT_ID"]?.trim();
    const appClientSecret =
      process.env["GITHUB_APP_CLIENT_SECRET"]?.trim() || process.env["GITHUB_CLIENT_SECRET"]?.trim();
    if (!appClientId || !appClientSecret) {
      return res.status(503).json({
        error:
          "GitHub repository integration requires GITHUB_APP_CLIENT_ID and GITHUB_APP_CLIENT_SECRET in Settings > Secrets.",
        code: "PROVIDER_NOT_CONFIGURED",
        requiredEnv: ["GITHUB_APP_CLIENT_ID", "GITHUB_APP_CLIENT_SECRET", "GITHUB_APP_SLUG"],
        callbackUrl: getRedirectUri("/auth/callback/github-repos"),
      });
    }

    const { state, nonce, codeChallenge } = createOAuthState("github_repos", "github_repos", auth.user.id);
    res.cookie(OAUTH_STATE_COOKIE_NAME, nonce, { ...STATE_COOKIE_OPTS, maxAge: 600_000 });

    const appSlug = process.env["GITHUB_APP_SLUG"]?.trim();
    if (appSlug && process.env["GITHUB_APP_CLIENT_ID"]?.trim()) {
      // GitHub App user-to-server authorization with fine-grained repo selection
      const params = new URLSearchParams({
        client_id: appClientId,
        redirect_uri: getRedirectUri("/auth/callback/github-repos"),
        state,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
      });
      return res.json({
        url: `https://github.com/login/oauth/authorize?${params.toString()}`,
        installUrl: `https://github.com/apps/${encodeURIComponent(appSlug)}/installations/new`,
      });
    }

    // Minimal read/public scope fallback if using standard OAuth App credentials (NEVER private repo access unless user grants public_repo)
    const params = new URLSearchParams({
      client_id: appClientId,
      redirect_uri: getRedirectUri("/auth/callback/github-repos"),
      scope: "public_repo read:user",
      state,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
    });
    return res.json({
      url: `https://github.com/login/oauth/authorize?${params.toString()}`,
    });
  });

  app.get(["/auth/callback/github-repos", "/auth/callback/github-repos/"], async (req, res) => {
    const error = typeof req.query.error === "string" ? req.query.error : undefined;
    const code = typeof req.query.code === "string" ? req.query.code : undefined;
    const state = typeof req.query.state === "string" ? req.query.state : undefined;
    const stateNonce = req.cookies?.[OAUTH_STATE_COOKIE_NAME] as string | undefined;

    res.clearCookie(OAUTH_STATE_COOKIE_NAME, STATE_COOKIE_OPTS);

    const pending = consumeOAuthState(state, stateNonce, "github_repos");
    if (error || !code || !pending || !pending.userId) {
      res.status(400).type("html").send(
        renderOAuthCallbackHtml(false, {
          errorMessage: error || "Invalid GitHub repository connection state",
        })
      );
      return;
    }

    try {
      const appClientId =
        process.env["GITHUB_APP_CLIENT_ID"]?.trim() || process.env["GITHUB_CLIENT_ID"]?.trim() || "";
      const appClientSecret =
        process.env["GITHUB_APP_CLIENT_SECRET"]?.trim() || process.env["GITHUB_CLIENT_SECRET"]?.trim() || "";

      const tokenResp = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          client_id: appClientId,
          client_secret: appClientSecret,
          code,
          code_verifier: pending.codeVerifier,
          redirect_uri: getRedirectUri("/auth/callback/github-repos"),
        }),
      });
      const tokenData = (await tokenResp.json()) as {
        access_token?: string;
        scope?: string;
        error_description?: string;
      };
      if (!tokenResp.ok || !tokenData.access_token) {
        throw new Error(tokenData.error_description || "Failed to connect GitHub repository token");
      }

      const ghUserResp = await fetch("https://api.github.com/user", {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          "User-Agent": "AUTOPILOT-QA",
          Accept: "application/vnd.github+json",
        },
      });
      const ghUser = (await ghUserResp.json()) as { login?: string };

      // Store temporary encrypted repo-grant token on user's oauth_accounts under provider='github_repos'
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO oauth_accounts (id, user_id, provider, provider_user_id, provider_email, access_token_enc, refresh_token_enc, scope, created_at)
         VALUES (?, ?, 'github_repos', ?, '', ?, NULL, ?, ?)
         ON CONFLICT(user_id, provider) DO UPDATE SET
           provider_user_id = excluded.provider_user_id,
           access_token_enc = excluded.access_token_enc,
           scope = excluded.scope`
      ).run(
        crypto.randomUUID(),
        pending.userId,
        ghUser.login || "github",
        encryptSensitiveToken(tokenData.access_token),
        tokenData.scope || "public_repo",
        now
      );

      res.type("html").send(
        renderOAuthCallbackHtml(true, { eventType: "GITHUB_REPOS_AUTHORIZED" })
      );
    } catch (err) {
      res.status(500).type("html").send(
        renderOAuthCallbackHtml(false, {
          errorMessage: err instanceof Error ? err.message : "Repository connection failed",
        })
      );
    }
  });

  // List available GitHub repositories from connected repo-access token
  app.get("/api/github/repos/available", requireAuth, async (req, res) => {
    const auth = (req as express.Request & { auth: AuthenticatedContext }).auth;
    const repoGrant = db
      .prepare("SELECT access_token_enc, scope, provider_user_id FROM oauth_accounts WHERE user_id = ? AND provider = 'github_repos'")
      .get(auth.user.id) as
      | { access_token_enc: string | null; scope: string; provider_user_id: string }
      | undefined;

    if (!repoGrant?.access_token_enc) {
      return res.json({ authorized: false, repositories: [], connected: [] });
    }
    const token = decryptSensitiveToken(repoGrant.access_token_enc);
    if (!token) {
      return res.json({ authorized: false, repositories: [], connected: [] });
    }

    try {
      const ghRes = await fetch("https://api.github.com/user/repos?per_page=50&sort=updated", {
        headers: {
          Authorization: `Bearer ${token}`,
          "User-Agent": "AUTOPILOT-QA",
          Accept: "application/vnd.github+json",
        },
      });
      if (!ghRes.ok) {
        return res.status(502).json({ error: "Unable to list repositories from GitHub.", code: "GITHUB_API_ERROR" });
      }
      const repos = (await ghRes.json()) as Array<{
        id: number;
        full_name: string;
        private: boolean;
        default_branch: string;
        html_url: string;
        language: string | null;
      }>;
      const connected = db
        .prepare("SELECT * FROM github_repo_connections WHERE user_id = ? AND revoked_at IS NULL")
        .all(auth.user.id);

      return res.json({
        authorized: true,
        githubLogin: repoGrant.provider_user_id,
        scope: repoGrant.scope,
        repositories: repos.map((r) => ({
          id: String(r.id),
          fullName: r.full_name,
          isPrivate: r.private,
          defaultBranch: r.default_branch,
          url: r.html_url,
          language: r.language || "Unknown",
        })),
        connected,
      });
    } catch {
      return res.status(502).json({ error: "Failed to contact GitHub API.", code: "GITHUB_API_ERROR" });
    }
  });

  // Get connected repositories
  app.get("/api/github/repos", requireAuth, (req, res) => {
    const auth = (req as express.Request & { auth: AuthenticatedContext }).auth;
    const grant = db
      .prepare("SELECT provider_user_id, scope FROM oauth_accounts WHERE user_id = ? AND provider = 'github_repos'")
      .get(auth.user.id) as { provider_user_id: string; scope: string } | undefined;
    const connected = db
      .prepare(
        "SELECT id, github_login, repo_full_name, repo_id, permissions_scope, connected_at FROM github_repo_connections WHERE user_id = ? AND revoked_at IS NULL ORDER BY connected_at DESC"
      )
      .all(auth.user.id);
    return res.json({
      authorized: Boolean(grant),
      githubLogin: grant?.provider_user_id || null,
      scope: grant?.scope || null,
      connected,
    });
  });

  // Select specific repositories to connect
  app.post("/api/github/repos/select", requireAuth, (req, res) => {
    const auth = (req as express.Request & { auth: AuthenticatedContext }).auth;
    const { repositories } = req.body as {
      repositories?: Array<{ id: string; fullName: string }>;
    };
    if (!Array.isArray(repositories) || repositories.length === 0) {
      return res.status(400).json({ error: "Select at least one repository.", code: "INVALID_INPUT" });
    }
    const grant = db
      .prepare("SELECT provider_user_id, scope FROM oauth_accounts WHERE user_id = ? AND provider = 'github_repos'")
      .get(auth.user.id) as { provider_user_id: string; scope: string } | undefined;
    if (!grant) {
      return res.status(403).json({
        error: "Authorize GitHub repository access first.",
        code: "REPO_AUTH_REQUIRED",
      });
    }

    const now = new Date().toISOString();
    const stmt = db.prepare(
      `INSERT INTO github_repo_connections (id, user_id, github_login, repo_full_name, repo_id, permissions_scope, token_enc, connected_at, revoked_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, NULL)
       ON CONFLICT(user_id, repo_full_name) DO UPDATE SET
         revoked_at = NULL,
         connected_at = excluded.connected_at,
         permissions_scope = excluded.permissions_scope`
    );

    for (const repo of repositories.slice(0, 20)) {
      if (!repo.fullName || !repo.id) continue;
      stmt.run(
        crypto.randomUUID(),
        auth.user.id,
        grant.provider_user_id,
        String(repo.fullName).slice(0, 140),
        String(repo.id).slice(0, 60),
        grant.scope || "public_repo",
        now
      );
    }

    const connected = db
      .prepare(
        "SELECT id, github_login, repo_full_name, repo_id, permissions_scope, connected_at FROM github_repo_connections WHERE user_id = ? AND revoked_at IS NULL"
      )
      .all(auth.user.id);
    return res.json({ connected });
  });

  // Disconnect & Revoke GitHub Repository Access
  app.post("/api/github/repos/disconnect", requireAuth, async (req, res) => {
    const auth = (req as express.Request & { auth: AuthenticatedContext }).auth;
    const { repoFullName } = (req.body || {}) as { repoFullName?: string };
    const now = new Date().toISOString();

    if (repoFullName) {
      db.prepare(
        "UPDATE github_repo_connections SET revoked_at = ? WHERE user_id = ? AND repo_full_name = ?"
      ).run(now, auth.user.id, repoFullName);
      return res.json({ disconnected: true, scope: "single" });
    }

    // Revoke all repo connections + remove stored token + attempt upstream GitHub grant revocation
    const grant = db
      .prepare("SELECT access_token_enc FROM oauth_accounts WHERE user_id = ? AND provider = 'github_repos'")
      .get(auth.user.id) as { access_token_enc: string | null } | undefined;

    const appClientId =
      process.env["GITHUB_APP_CLIENT_ID"]?.trim() || process.env["GITHUB_CLIENT_ID"]?.trim();
    const appClientSecret =
      process.env["GITHUB_APP_CLIENT_SECRET"]?.trim() || process.env["GITHUB_CLIENT_SECRET"]?.trim();

    if (grant?.access_token_enc && appClientId && appClientSecret) {
      const accessToken = decryptSensitiveToken(grant.access_token_enc);
      if (accessToken) {
        try {
          const basic = Buffer.from(`${appClientId}:${appClientSecret}`, "utf8").toString("base64");
          await fetch(`https://api.github.com/applications/${appClientId}/grant`, {
            method: "DELETE",
            headers: {
              Authorization: `Basic ${basic}`,
              Accept: "application/vnd.github+json",
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ access_token: accessToken }),
          });
        } catch {
          // Best-effort upstream revocation
        }
      }
    }

    db.prepare("UPDATE github_repo_connections SET revoked_at = ? WHERE user_id = ?").run(
      now,
      auth.user.id
    );
    db.prepare("DELETE FROM oauth_accounts WHERE user_id = ? AND provider = 'github_repos'").run(
      auth.user.id
    );

    return res.json({ disconnected: true, scope: "all", revokedToken: true });
  });

  // =========================================================================
  // REAL FEEDBACK & HINDSIGHT TELEMETRY INGESTION (For Real Admin Metrics)
  // =========================================================================

  app.post("/api/feedback", requireAuth, (req, res) => {
    if (!enforceCookieMutationOrigin(req, res)) return;
    const auth = getAuthFromRequest(req);
    const { rating, category, message } = req.body as {
      rating?: number;
      category?: string;
      message?: string;
    };
    const numRating = Number(rating);
    if (!Number.isInteger(numRating) || numRating < 1 || numRating > 5) {
      return res.status(400).json({ error: "Rating must be an integer from 1 to 5.", code: "INVALID_RATING" });
    }
    const cleanMsg = (message || "").trim();
    if (cleanMsg.length < 3) {
      return res.status(400).json({ error: "Feedback message is required.", code: "INVALID_MESSAGE" });
    }
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO feedback_submissions (
        id, user_id, user_email, rating, category, message, status, admin_notes, reviewed_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'open', '', NULL, ?, ?)`
    ).run(
      id,
      auth?.user.id || null,
      auth?.user.email || "workspace-guest",
      numRating,
      (category || "Suggestion").slice(0, 40),
      cleanMsg.slice(0, 1200),
      now,
      now
    );

    onBroadcastEvent?.({
      type: "feedback:submitted",
      payload: { id, rating: numRating, createdAt: now },
    });

    return res.status(201).json({ id, submitted: true });
  });

  app.post("/api/hindsight/record", requireAuth, (req, res) => {
    if (!enforceCookieMutationOrigin(req, res)) return;
    const auth = getAuthFromRequest(req);
    const { operation, status, latencyMs, projectId, memoryId, errorMessage, metadata } =
      req.body as {
        operation?: "retain" | "recall" | "reflect";
        status?: "success" | "failed";
        latencyMs?: number;
        projectId?: string;
        memoryId?: string;
        errorMessage?: string;
        metadata?: Record<string, unknown>;
      };

    if (!operation || !["retain", "recall", "reflect"].includes(operation)) {
      return res.status(400).json({ error: "Valid operation (retain|recall|reflect) required." });
    }

    recordHindsightEvent({
      userId: auth?.user.id || null,
      projectId: projectId || "proj-core",
      operation,
      status: status === "failed" ? "failed" : "success",
      latencyMs: typeof latencyMs === "number" ? latencyMs : 12,
      memoryId: memoryId || null,
      errorMessage: errorMessage || null,
      metadata: metadata || {},
    });

    onBroadcastEvent?.({
      type: "hindsight:event",
      payload: { operation, status: status || "success", createdAt: new Date().toISOString() },
    });

    return res.status(201).json({ recorded: true });
  });
}
