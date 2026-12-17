import crypto from "node:crypto";

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;

export type OAuthProvider = "google" | "github" | "apple" | "github_repos";
export type OAuthPurpose = "login" | "link" | "github_repos";

export interface PendingOAuthState {
  nonceHash: string;
  codeVerifier: string;
  provider: OAuthProvider;
  purpose: OAuthPurpose;
  userId?: string;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __autopilotOAuthStates?: Map<string, PendingOAuthState>;
};

const pendingStates = (globalStore.__autopilotOAuthStates ??= new Map());

export const OAUTH_STATE_COOKIE_NAME = "oauth_state_nonce";
export const SESSION_COOKIE_NAME = "autopilot_session";

export function getAppUrl(): string {
  const raw = process.env["APP_URL"];
  if (!raw || raw === "MY_APP_URL") {
    return "http://localhost:3000";
  }
  return raw.replace(/\/+$/, "");
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return false;
  return originHeader === getExpectedOrigin();
}

export function getRedirectUri(callbackPath: string): string {
  return `${getAppUrl()}${callbackPath}`;
}

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

export function generateCodeChallengeS256(verifier: string): string {
  return crypto.createHash("sha256").update(verifier, "utf8").digest("base64url");
}

export function createOAuthState(
  provider: OAuthProvider,
  purpose: OAuthPurpose,
  userId?: string
): { state: string; nonce: string; codeVerifier: string; codeChallenge: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }

  const state = crypto.randomBytes(32).toString("hex");
  const nonce = crypto.randomBytes(32).toString("hex");
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = generateCodeChallengeS256(codeVerifier);

  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    provider,
    purpose,
    userId,
    expiresAt: now + STATE_TTL_MS,
  });

  return { state, nonce, codeVerifier, codeChallenge };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
  expectedProvider: OAuthProvider
): PendingOAuthState | null {
  if (!incomingState || !cookieNonce) return null;
  const entry = pendingStates.get(incomingState);
  if (!entry) return null;
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return null;
  if (entry.provider !== expectedProvider) return null;

  const expectedBuf = Buffer.from(entry.nonceHash, "utf8");
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), "utf8");
  if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    return null;
  }
  return entry;
}

export function renderOAuthCallbackHtml(
  success: boolean,
  options?: { errorMessage?: string; eventType?: string }
): string {
  const payload = success
    ? { type: options?.eventType || "OAUTH_AUTH_SUCCESS" }
    : { type: "OAUTH_AUTH_ERROR", error: options?.errorMessage || "Authentication failed" };
  const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c");
  const statusText = success
    ? "Authentication complete. This window will close automatically."
    : options?.errorMessage || "Authentication failed. You can close this window and try again.";

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>OAuth Callback</title></head>
  <body style="font-family:system-ui,sans-serif;background:#0B1020;color:#F8FAFC;padding:24px;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText.replace(/</g, "&lt;")}</p>
  </body>
</html>`;
}
