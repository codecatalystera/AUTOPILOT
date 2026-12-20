import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const configuredDataDir = process.env["AUTOPILOT_DATA_DIR"]?.trim();
export const DATA_DIR = configuredDataDir ? path.resolve(configuredDataDir) : ROOT_DIR;
fs.mkdirSync(DATA_DIR, { recursive: true });
if (process.env["NODE_ENV"] === "production" && !configuredDataDir) {
  console.warn(
    "AUTOPILOT_DATA_DIR is not configured. SQLite and auth state are stored on the service filesystem and may be lost on Render redeploy/restart. Attach a persistent disk and set AUTOPILOT_DATA_DIR."
  );
}
export const DB_PATH = path.join(DATA_DIR, ".autopilot-qa.db");
export const AUTH_STATE_PATH = path.join(DATA_DIR, ".autopilot-auth.json");
export const PRIMARY_ADMIN_EMAIL = (
  process.env["ADMIN_EMAIL_PRIMARY"] || "codecatalystera@gmail.com"
)
  .trim()
  .toLowerCase();

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

const configuredSessionSecret = process.env["AUTH_SESSION_SECRET"]?.trim();
if (
  process.env["NODE_ENV"] === "production" &&
  (!configuredSessionSecret || configuredSessionSecret === "MY_AUTH_SESSION_SECRET")
) {
  throw new Error("AUTH_SESSION_SECRET must be configured with a stable, unique value in production.");
}

const SESSION_SECRET_KEY =
  configuredSessionSecret && configuredSessionSecret !== "MY_AUTH_SESSION_SECRET"
    ? configuredSessionSecret
    : crypto
        .createHash("sha256")
        .update(
          fs.existsSync(AUTH_STATE_PATH)
            ? fs.readFileSync(AUTH_STATE_PATH, "utf8")
            : crypto.randomBytes(32).toString("hex")
        )
        .digest("hex");

const TOKEN_ENCRYPTION_KEY = crypto
  .createHash("sha256")
  .update(`enc:${SESSION_SECRET_KEY}`)
  .digest();

export interface DbUserRow {
  id: string;
  email: string;
  password_hash: string | null;
  email_verified: number;
  full_name: string;
  avatar_url: string;
  github_username: string;
  skills_json: string;
  team_name: string;
  developer_role: string;
  project_details: string;
  role: "user" | "admin";
  admin_tier: "Super Admin" | "Admin" | null;
  status: "active" | "inactive" | "suspended";
  primary_provider: "email" | "google" | "github" | "apple" | "supabase";
  created_at: string;
  last_login_at: string | null;
  updated_at: string;
}

export interface SafeUserDTO {
  id: string;
  email: string;
  emailVerified: boolean;
  fullName: string;
  avatarUrl: string;
  githubUsername: string;
  skills: string[];
  teamName: string;
  developerRole: string;
  projectDetails: string;
  role: "user" | "admin";
  adminTier: "Super Admin" | "Admin" | null;
  isAdmin: boolean;
  status: "active" | "inactive" | "suspended";
  primaryProvider: "email" | "google" | "github" | "apple" | "supabase";
  createdAt: string;
  lastLoginAt: string | null;
  linkedProviders: string[];
  verifiedVia?: string;
}

export function normalizeEmail(raw: string): string {
  return raw.normalize("NFKC").trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function normalizeColorAnswer(raw: string): string {
  return raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function hashSecret(value: string, salt?: string): { salt: string; hash: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(value, actualSalt, 32).toString("hex");
  return { salt: actualSalt, hash: derived };
}

export function verifySecretHash(candidate: string, salt: string, expectedHex: string): boolean {
  try {
    const candidateBuf = crypto.scryptSync(candidate, salt, 32);
    const expectedBuf = Buffer.from(expectedHex, "hex");
    if (candidateBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(candidateBuf, expectedBuf);
  } catch {
    return false;
  }
}

export function hashPassword(password: string): string {
  const { salt, hash } = hashSecret(password);
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string | null): boolean {
  if (!stored || !stored.includes(":")) return false;
  const [salt, hash] = stored.split(":");
  return verifySecretHash(password, salt, hash);
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

export function encryptSensitiveToken(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", TOKEN_ENCRYPTION_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

export function decryptSensitiveToken(ciphertext: string | null): string | null {
  if (!ciphertext) return null;
  const parts = ciphertext.split(":");
  if (parts.length !== 3) return null;
  try {
    const [ivHex, tagHex, dataHex] = parts;
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      TOKEN_ENCRYPTION_KEY,
      Buffer.from(ivHex, "hex")
    );
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(dataHex, "hex")),
      decipher.final(),
    ]);
    return dec.toString("utf8");
  } catch {
    return null;
  }
}

export function generateBase32Secret(byteLen = 20): string {
  const bytes = crypto.randomBytes(byteLen);
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function decodeBase32(base32: string): Buffer {
  const cleaned = base32.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpAtCounter(secretBase32: string, counter: number): string {
  const key = decodeBase32(secretBase32);
  const counterBuf = Buffer.alloc(8);
  const high = Math.floor(counter / 0x100000000);
  const low = counter >>> 0;
  counterBuf.writeUInt32BE(high, 0);
  counterBuf.writeUInt32BE(low, 4);

  const hmac = crypto.createHmac("sha1", key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  return String(code % 1_000_000).padStart(6, "0");
}

export function verifyTotpCode(secretBase32: string, rawCode: string): boolean {
  const cleanCode = rawCode.normalize("NFKC").replace(/\D/g, "");
  if (cleanCode.length !== 6) return false;
  const currentCounter = Math.floor(Date.now() / 1000 / 30);
  const candidateBuf = Buffer.from(cleanCode, "utf8");
  for (const offset of [-1, 0, 1]) {
    const expected = generateTotpAtCounter(secretBase32, currentCounter + offset);
    const expectedBuf = Buffer.from(expected, "utf8");
    if (candidateBuf.length === expectedBuf.length && crypto.timingSafeEqual(candidateBuf, expectedBuf)) {
      return true;
    }
  }
  return false;
}

export const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT,
    email_verified INTEGER NOT NULL DEFAULT 0,
    full_name TEXT NOT NULL DEFAULT '',
    avatar_url TEXT NOT NULL DEFAULT '',
    github_username TEXT NOT NULL DEFAULT '',
    skills_json TEXT NOT NULL DEFAULT '[]',
    team_name TEXT NOT NULL DEFAULT '',
    developer_role TEXT NOT NULL DEFAULT '',
    project_details TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'user',
    admin_tier TEXT DEFAULT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    primary_provider TEXT NOT NULL DEFAULT 'email',
    created_at TEXT NOT NULL,
    last_login_at TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS oauth_accounts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    provider_user_id TEXT NOT NULL,
    provider_email TEXT NOT NULL DEFAULT '',
    access_token_enc TEXT,
    refresh_token_enc TEXT,
    scope TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE(provider, provider_user_id),
    UNIQUE(user_id, provider)
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL,
    is_admin_session INTEGER NOT NULL DEFAULT 0,
    admin_tier TEXT DEFAULT NULL,
    verified_via TEXT NOT NULL DEFAULT 'email',
    ip_address TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    last_active_at TEXT NOT NULL,
    revoked_at TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS email_verifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS password_resets (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS github_repo_connections (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    github_login TEXT NOT NULL,
    repo_full_name TEXT NOT NULL,
    repo_id TEXT NOT NULL,
    permissions_scope TEXT NOT NULL DEFAULT 'public_repo',
    token_enc TEXT,
    connected_at TEXT NOT NULL,
    revoked_at TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE(user_id, repo_full_name)
  );

  CREATE TABLE IF NOT EXISTS hindsight_events (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    project_id TEXT NOT NULL DEFAULT 'proj-core',
    operation TEXT NOT NULL,
    status TEXT NOT NULL,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    memory_id TEXT,
    error_message TEXT,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ai_request_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    endpoint TEXT NOT NULL,
    provider TEXT NOT NULL DEFAULT 'groq',
    model TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    http_status INTEGER NOT NULL DEFAULT 200,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    prompt_tokens INTEGER,
    completion_tokens INTEGER,
    error_code TEXT,
    error_message TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS test_runs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    target_profile TEXT NOT NULL DEFAULT 'external' CHECK(target_profile IN ('internal', 'external')),
    suite_name TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('Passed', 'Failed', 'Blocked', 'Timeout')),
    duration_ms INTEGER NOT NULL DEFAULT 0,
    issues INTEGER NOT NULL DEFAULT 0,
    summary TEXT NOT NULL DEFAULT '',
    cases_json TEXT NOT NULL DEFAULT '[]',
    logs_json TEXT NOT NULL DEFAULT '[]',
    executed_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_test_runs_user_project_executed
    ON test_runs(user_id, project_id, executed_at DESC);

  CREATE TABLE IF NOT EXISTS feedback_submissions (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    user_email TEXT NOT NULL DEFAULT 'anonymous',
    rating INTEGER NOT NULL,
    category TEXT NOT NULL DEFAULT 'Suggestion',
    message TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    admin_notes TEXT NOT NULL DEFAULT '',
    reviewed_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS admin_audit_logs (
    id TEXT PRIMARY KEY,
    admin_email TEXT NOT NULL,
    admin_role TEXT NOT NULL,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL DEFAULT 'system',
    target_id TEXT NOT NULL DEFAULT '',
    result TEXT NOT NULL DEFAULT 'success',
    details TEXT NOT NULL DEFAULT '',
    ip_address TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS admin_totp_secrets (
    email TEXT PRIMARY KEY COLLATE NOCASE,
    totp_secret TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

const testRunColumns = db.prepare("PRAGMA table_info(test_runs)").all() as Array<{ name: string }>;
if (!testRunColumns.some((column) => column.name === "target_profile")) {
  db.exec("ALTER TABLE test_runs ADD COLUMN target_profile TEXT NOT NULL DEFAULT 'external'");
}

export interface PersistedAuthState {
  teamCodeSalt: string;
  teamCodeHash: string;
  teamCodeUpdatedAt: string;
  totpSecret: string;
}

const configuredTeamColorAnswer = process.env["ADMIN_TEAM_COLOR_ANSWER"]?.trim();
export const TEAM_COLOR_RECORD = configuredTeamColorAnswer
  ? hashSecret(normalizeColorAnswer(configuredTeamColorAnswer))
  : null;

function loadOrInitAuthState(): PersistedAuthState {
  const envTeamCode =
    process.env["ADMIN_TEAM_CODE"] && process.env["ADMIN_TEAM_CODE"].trim()
      ? process.env["ADMIN_TEAM_CODE"].trim()
      : null;
  const envTotpSecret =
    process.env["ADMIN_TOTP_SECRET"] && process.env["ADMIN_TOTP_SECRET"].trim()
      ? process.env["ADMIN_TOTP_SECRET"].trim().toUpperCase().replace(/[^A-Z2-7]/g, "")
      : null;

  if (process.env["NODE_ENV"] === "production" && !envTeamCode) {
    throw new Error("ADMIN_TEAM_CODE must be configured in production; the built-in fallback is disabled.");
  }

  if (fs.existsSync(AUTH_STATE_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(AUTH_STATE_PATH, "utf8")) as Partial<PersistedAuthState>;
      if (parsed.teamCodeSalt && parsed.teamCodeHash && parsed.totpSecret) {
        return {
          teamCodeSalt: parsed.teamCodeSalt,
          teamCodeHash: parsed.teamCodeHash,
          teamCodeUpdatedAt: parsed.teamCodeUpdatedAt || new Date().toISOString(),
          totpSecret: envTotpSecret || parsed.totpSecret,
        };
      }
    } catch {
      // Fall through to safe initialization
    }
  }

  const initialCode = envTeamCode || crypto.randomBytes(24).toString("base64url");
  const hashedCode = hashSecret(initialCode);
  const state: PersistedAuthState = {
    teamCodeSalt: hashedCode.salt,
    teamCodeHash: hashedCode.hash,
    teamCodeUpdatedAt: new Date().toISOString(),
    totpSecret: envTotpSecret || generateBase32Secret(20),
  };

  try {
    fs.writeFileSync(AUTH_STATE_PATH, JSON.stringify(state, null, 2), { mode: 0o600 });
  } catch {
    // Keep in-memory state if read-only
  }

  return state;
}

let cachedAuthState: PersistedAuthState = loadOrInitAuthState();

export function getAuthState(): PersistedAuthState {
  return cachedAuthState;
}

export function persistAuthState(next: PersistedAuthState): void {
  cachedAuthState = next;
  try {
    fs.writeFileSync(AUTH_STATE_PATH, JSON.stringify(next, null, 2), { mode: 0o600 });
  } catch {
    // Keep in-memory authoritative
  }
}

export function ensureSeededAdminAccounts(): void {
  const now = new Date().toISOString();
  const primary = db.prepare("SELECT * FROM users WHERE email = ?").get(PRIMARY_ADMIN_EMAIL) as unknown as DbUserRow | undefined;
  if (!primary) {
    db.prepare(
      `INSERT INTO users (
        id, email, password_hash, email_verified, full_name, avatar_url, github_username,
        skills_json, team_name, developer_role, project_details, role, admin_tier, status,
        primary_provider, created_at, last_login_at, updated_at
      ) VALUES (?, ?, NULL, 1, ?, '', '', '["TypeScript","QA Automation","Hindsight AI"]', 'CODE CATALYST', 'Team Group Admin', 'AUTOPILOT QA', 'admin', 'Super Admin', 'active', 'email', ?, NULL, ?)`
    ).run(crypto.randomUUID(), PRIMARY_ADMIN_EMAIL, "CODE CATALYST Team", now, now);
  } else if (primary.role !== "admin" || primary.admin_tier !== "Super Admin") {
    db.prepare("UPDATE users SET role = 'admin', admin_tier = 'Super Admin', email_verified = 1, updated_at = ? WHERE id = ?").run(
      now,
      primary.id
    );
  }

  const secondaryEmail = normalizeEmail(process.env["ADMIN_EMAIL_SECONDARY"] || "");
  if (secondaryEmail && isValidEmail(secondaryEmail) && secondaryEmail !== PRIMARY_ADMIN_EMAIL) {
    const secondaryPassword = process.env["ADMIN_SECONDARY_PASSWORD"]?.trim();
    const passwordHash = secondaryPassword ? hashPassword(secondaryPassword) : null;
    const existingSec = db.prepare("SELECT * FROM users WHERE email = ?").get(secondaryEmail) as unknown as DbUserRow | undefined;
    if (!existingSec) {
      db.prepare(
        `INSERT INTO users (
          id, email, password_hash, email_verified, full_name, avatar_url, github_username,
          skills_json, team_name, developer_role, project_details, role, admin_tier, status,
          primary_provider, created_at, last_login_at, updated_at
        ) VALUES (?, ?, ?, 1, ?, '', '', '[]', 'CODE CATALYST', 'Secondary Admin', 'AUTOPILOT QA', 'admin', 'Admin', 'active', 'email', ?, NULL, ?)`
      ).run(crypto.randomUUID(), secondaryEmail, passwordHash, "Secondary Admin", now, now);
    } else {
      db.prepare(
        `UPDATE users SET role = 'admin', admin_tier = COALESCE(admin_tier, 'Admin'), password_hash = COALESCE(?, password_hash), updated_at = ? WHERE id = ?`
      ).run(passwordHash, now, existingSec.id);
    }

    const secSecret = process.env["ADMIN_SECONDARY_TOTP_SECRET"]
      ?.trim()
      .toUpperCase()
      .replace(/[^A-Z2-7]/g, "");
    if (secSecret) {
      db.prepare(
        `INSERT INTO admin_totp_secrets (email, totp_secret, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(email) DO UPDATE SET totp_secret = excluded.totp_secret, updated_at = excluded.updated_at`
      ).run(secondaryEmail, secSecret, now);
    }
  }
}

ensureSeededAdminAccounts();

export function getAdminTotpSecret(email: string): string {
  const norm = normalizeEmail(email);
  if (norm === PRIMARY_ADMIN_EMAIL) {
    return getAuthState().totpSecret;
  }
  const row = db
    .prepare("SELECT totp_secret FROM admin_totp_secrets WHERE email = ?")
    .get(norm) as { totp_secret: string } | undefined;
  if (row?.totp_secret) return row.totp_secret;
  const generated = generateBase32Secret(20);
  db.prepare(
    "INSERT INTO admin_totp_secrets (email, totp_secret, updated_at) VALUES (?, ?, ?)"
  ).run(norm, generated, new Date().toISOString());
  return generated;
}

export function getLinkedProvidersForUser(userId: string): string[] {
  const rows = db
    .prepare("SELECT provider FROM oauth_accounts WHERE user_id = ? ORDER BY created_at ASC")
    .all(userId) as Array<{ provider: string }>;
  return rows.map((r) => r.provider);
}

export function toSafeUserDTO(row: DbUserRow, verifiedVia?: string): SafeUserDTO {
  let skills: string[] = [];
  try {
    const parsed = JSON.parse(row.skills_json || "[]");
    if (Array.isArray(parsed)) skills = parsed.map(String);
  } catch {
    skills = [];
  }
  const isAdmin = row.role === "admin" && Boolean(row.admin_tier);
  return {
    id: row.id,
    email: row.email,
    emailVerified: Boolean(row.email_verified),
    fullName: row.full_name || row.email.split("@")[0],
    avatarUrl: row.avatar_url || "",
    githubUsername: row.github_username || "",
    skills,
    teamName: row.team_name || "",
    developerRole: row.developer_role || "",
    projectDetails: row.project_details || "",
    role: row.role,
    adminTier: row.admin_tier,
    isAdmin,
    status: row.status,
    primaryProvider: row.primary_provider,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
    linkedProviders: getLinkedProvidersForUser(row.id),
    verifiedVia,
  };
}

export function createUserSession(params: {
  userId: string;
  isAdminSession: boolean;
  adminTier: "Super Admin" | "Admin" | null;
  verifiedVia: string;
  ipAddress: string;
  userAgent: string;
  ttlDays?: number;
}): { sessionId: string; rawToken: string; expiresAt: string } {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = sha256Hex(rawToken);
  const sessionId = crypto.randomUUID();
  const now = new Date();
  const expires = new Date(now.getTime() + (params.ttlDays ?? 7) * 24 * 60 * 60 * 1000);
  db.prepare(
    `INSERT INTO sessions (
      id, token_hash, user_id, is_admin_session, admin_tier, verified_via,
      ip_address, user_agent, created_at, expires_at, last_active_at, revoked_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
  ).run(
    sessionId,
    tokenHash,
    params.userId,
    params.isAdminSession ? 1 : 0,
    params.adminTier,
    params.verifiedVia,
    params.ipAddress.slice(0, 120),
    params.userAgent.slice(0, 240),
    now.toISOString(),
    expires.toISOString(),
    now.toISOString()
  );
  return { sessionId, rawToken, expiresAt: expires.toISOString() };
}

export interface AuthenticatedContext {
  sessionId: string;
  user: DbUserRow;
  isAdminSession: boolean;
  adminTier: "Super Admin" | "Admin" | null;
  verifiedVia: string;
  expiresAt: string;
}

type ResolvedSessionRow = DbUserRow & {
  session_id: string;
  is_admin_session: number;
  session_admin_tier: "Super Admin" | "Admin" | null;
  verified_via: string;
  expires_at: string;
  revoked_at: string | null;
};

function toAuthenticatedContext(row: ResolvedSessionRow | undefined): AuthenticatedContext | null {
  if (!row || row.revoked_at) return null;
  if (Date.parse(row.expires_at) <= Date.now()) return null;
  if (row.status === "suspended" || row.status === "inactive") return null;

  db.prepare("UPDATE sessions SET last_active_at = ? WHERE id = ?").run(
    new Date().toISOString(),
    row.session_id
  );

  const isAdminSession =
    Boolean(row.is_admin_session) && row.role === "admin" && Boolean(row.admin_tier);

  return {
    sessionId: row.session_id,
    user: row,
    isAdminSession,
    adminTier: isAdminSession ? row.admin_tier : null,
    verifiedVia: row.verified_via,
    expiresAt: row.expires_at,
  };
}

const SESSION_LOOKUP_SELECT = `SELECT s.id AS session_id, s.is_admin_session, s.admin_tier AS session_admin_tier,
       s.verified_via, s.expires_at, s.revoked_at, u.*
FROM sessions s
JOIN users u ON u.id = s.user_id`;

export function resolveSessionById(sessionId: string | undefined): AuthenticatedContext | null {
  if (!sessionId) return null;
  const row = db
    .prepare(`${SESSION_LOOKUP_SELECT} WHERE s.id = ?`)
    .get(sessionId) as unknown as ResolvedSessionRow | undefined;
  return toAuthenticatedContext(row);
}

export function resolveSessionByRawToken(rawToken: string | undefined): AuthenticatedContext | null {
  if (!rawToken) return null;
  const tokenHash = sha256Hex(rawToken.trim());
  const row = db
    .prepare(`${SESSION_LOOKUP_SELECT} WHERE s.token_hash = ?`)
    .get(tokenHash) as unknown as ResolvedSessionRow | undefined;
  return toAuthenticatedContext(row);
}

export function recordAuditLog(params: {
  adminEmail: string;
  adminRole: string;
  action: string;
  targetType?: string;
  targetId?: string;
  result?: "success" | "failure";
  details?: string;
  ipAddress?: string;
}): void {
  db.prepare(
    `INSERT INTO admin_audit_logs (
      id, admin_email, admin_role, action, target_type, target_id, result, details, ip_address, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    params.adminEmail,
    params.adminRole,
    params.action,
    params.targetType || "system",
    params.targetId || "",
    params.result || "success",
    (params.details || "").slice(0, 500),
    (params.ipAddress || "").slice(0, 120),
    new Date().toISOString()
  );
}

export function recordAiRequestLog(params: {
  userId?: string | null;
  endpoint: string;
  provider?: string;
  model?: string;
  status: "success" | "failed" | "rate_limited";
  httpStatus: number;
  latencyMs: number;
  promptTokens?: number | null;
  completionTokens?: number | null;
  errorCode?: string | null;
  errorMessage?: string | null;
}): void {
  db.prepare(
    `INSERT INTO ai_request_logs (
      id, user_id, endpoint, provider, model, status, http_status, latency_ms,
      prompt_tokens, completion_tokens, error_code, error_message, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    params.userId || null,
    params.endpoint,
    params.provider || "groq",
    params.model || "",
    params.status,
    params.httpStatus,
    Math.max(0, Math.round(params.latencyMs)),
    params.promptTokens ?? null,
    params.completionTokens ?? null,
    params.errorCode ?? null,
    params.errorMessage ? params.errorMessage.slice(0, 400) : null,
    new Date().toISOString()
  );
}

export function recordHindsightEvent(params: {
  userId?: string | null;
  projectId?: string;
  operation: "retain" | "recall" | "reflect";
  status: "success" | "failed";
  latencyMs: number;
  memoryId?: string | null;
  errorMessage?: string | null;
  metadata?: Record<string, unknown>;
}): void {
  db.prepare(
    `INSERT INTO hindsight_events (
      id, user_id, project_id, operation, status, latency_ms, memory_id, error_message, metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    params.userId || null,
    params.projectId || "proj-core",
    params.operation,
    params.status,
    Math.max(0, Math.round(params.latencyMs)),
    params.memoryId || null,
    params.errorMessage ? params.errorMessage.slice(0, 400) : null,
    JSON.stringify(params.metadata || {}),
    new Date().toISOString()
  );
}
