import "dotenv/config";
import http from "node:http";
import crypto from "node:crypto";
import { isIP } from "node:net";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cookieParser from "cookie-parser";
import { applySecurityHeaders } from "./server/securityHeaders.ts";
import express from "express";
import { WebSocket, WebSocketServer } from "ws";
import { executeTestSuite } from "./server/testRunner.ts";
import { registerAdminRoutes } from "./server/adminRoutes.ts";
import { checkRateLimit, getAuthFromRequest, registerAuthRoutes, requireAuth } from "./server/authRoutes.ts";
import { db, recordAiRequestLog, resolveSessionById, resolveSessionByRawToken, type AuthenticatedContext } from "./server/db.ts";
import { SESSION_COOKIE_NAME } from "./server/oauth.ts";
import { enforceDiagnosisRelevance, type DiagnosisResult } from "./server/diagnosisValidation.ts";
import {
  createFixedWindowRateLimiter,
  getAllowedWebSocketOrigins,
  getSessionTokenFromUpgrade,
  isAllowedWebSocketOrigin,
} from "./server/websocketSecurity.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env["PORT"] || 3000);
const isProduction = process.env["NODE_ENV"] === "production";

type GroqInteractionInput = {
  model?: string;
  system_instruction?: string;
  input?: string | Array<{ type: string; data?: string; mime_type?: string; text?: string }> ;
  response_format?: unknown;
  store?: boolean;
};

function getGroqClient(): { interactions: { create: (input: GroqInteractionInput) => Promise<any> } } | null {
  const apiKey = process.env["GROQ_API_KEY"]?.trim();
  if (!apiKey) return null;
  return {
    interactions: {
      create: async (input) => {
        // Groq Whisper handles audio; chat completions handle text/JSON QA workflows.
        if (Array.isArray(input.input) && input.input.some((part) => part.type === "audio")) {
          const audio = input.input.find((part) => part.type === "audio");
          if (!audio?.data) throw new Error("Audio data is missing.");
          const mime = audio.mime_type || "audio/webm";
          const extension = mime.includes("wav") ? "wav" : mime.includes("mp4") ? "mp4" : "webm";
          const form = new FormData();
          form.append("file", new Blob([Buffer.from(audio.data, "base64")], { type: mime }), `recording.${extension}`);
          form.append("model", "whisper-large-v3-turbo");
          form.append("response_format", "json");
          const response = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
            method: "POST", headers: { Authorization: `Bearer ${apiKey}` }, body: form,
          });
          const result = await response.json().catch(() => ({})) as any;
          if (!response.ok) throw new Error(result.error?.message || `Groq transcription failed (${response.status}).`);
          return { output_text: result.text || "", usage: {} };
        }
        const textInput = typeof input.input === "string" ? input.input : (input.input || []).map((part) => part.text || "").join("\n");
        const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            model: process.env["GROQ_MODEL"] || input.model || "openai/gpt-oss-120b",
            temperature: 0.2,
            messages: [
              ...(input.system_instruction ? [{ role: "system", content: `${input.system_instruction}\n\nReturn only a valid JSON object. Do not include Markdown fences or prose outside the JSON object.` }] : [{ role: "system", content: "Return only a valid JSON object. Do not include Markdown fences or prose outside the JSON object." }]),
              { role: "user", content: textInput },
            ],
            response_format: { type: "json_object" },
          }),
        });
        const result = await response.json().catch(() => ({})) as any;
        if (!response.ok) throw new Error(result.error?.message || `Groq request failed (${response.status}).`);
        return { output_text: typeof result.choices?.[0]?.message?.content === "string" ? result.choices[0].message.content : "", usage: result.usage || {} };
      },
    },
  };
}

function getGroqAudioClient() { return getGroqClient(); }

function handleGroqError(
  res: express.Response,
  err: unknown,
  meta: { userId?: string | null; endpoint: string; model: string; startedAt: number }
) {
  const message = err instanceof Error ? err.message : "Unknown AI service error";
  if (meta.endpoint === "/api/ai/diagnose") {
    console.error("[AI_DIAGNOSE] provider failure", {
      message,
      elapsedMs: Math.round(performance.now() - meta.startedAt),
    });
  }
  const statusMatch = message.match(/\b(400|401|403|404|429|500|502|503)\b/);
  const status = statusMatch ? Number(statusMatch[1]) : 502;
  const code =
    status === 429
      ? "RESOURCE_EXHAUSTED"
      : status === 403
      ? "PERMISSION_DENIED"
      : "AI_ERROR";

  recordAiRequestLog({
    userId: meta.userId,
    endpoint: meta.endpoint,
    provider: "groq",
    model: meta.model,
    status: status === 429 ? "rate_limited" : "failed",
    httpStatus: status,
    latencyMs: performance.now() - meta.startedAt,
    errorCode: code,
    errorMessage: message,
  });

  return res.status(status).json({ error: message, code });
}

function extractUsageTokens(interaction: unknown): {
  promptTokens: number | null;
  completionTokens: number | null;
} {
  if (!interaction || typeof interaction !== "object") {
    return { promptTokens: null, completionTokens: null };
  }
  const usage = (interaction as { usage?: Record<string, unknown> }).usage;
  if (!usage) return { promptTokens: null, completionTokens: null };
  const prompt =
    typeof usage.total_input_tokens === "number"
      ? usage.total_input_tokens
      : typeof usage.prompt_tokens === "number"
      ? usage.prompt_tokens
      : null;
  const completion =
    typeof usage.total_output_tokens === "number"
      ? usage.total_output_tokens
      : typeof usage.completion_tokens === "number"
      ? usage.completion_tokens
      : null;
  return { promptTokens: prompt, completionTokens: completion };
}

async function startServer() {
  const app = express();
  app.set("trust proxy", 1);
  app.use((req, res, next) => {
    applySecurityHeaders(res, isProduction && req.secure);
    next();
  });
  app.use(express.json({ limit: "15mb" }));
  app.use(express.urlencoded({ extended: false }));
  app.use(cookieParser());

  // Temporary production diagnostics for the AI review path. Never log cookies,
  // request bodies, API keys, or user-supplied source code.
  app.use((req, res, next) => {
    if (req.path !== "/api/ai/diagnose") return next();
    const requestStartedAt = Date.now();
    console.info("[AI_DIAGNOSE] request", {
      method: req.method,
      origin: req.headers.origin || null,
      hasSessionCookie: Boolean(req.cookies?.[SESSION_COOKIE_NAME]),
      contentLength: req.headers["content-length"] || null,
    });
    res.on("finish", () => {
      console.info("[AI_DIAGNOSE] response", {
        status: res.statusCode,
        durationMs: Date.now() - requestStartedAt,
      });
    });
    next();
  });

  const server = http.createServer(app);
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 5_000;
  server.maxRequestsPerSocket = 1_000;

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 16 * 1024,
    perMessageDeflate: false,
    clientTracking: false,
  });
  type WsClientContext = {
    auth: AuthenticatedContext;
    sessionId: string;
    ipAddress: string;
    lastSessionCheckAt: number;
    messageWindowStartedAt: number;
    messageCount: number;
    isAlive: boolean;
  };
  const wsClients = new Map<WebSocket, WsClientContext>();
  const pendingUpgradeAuth = new WeakMap<http.IncomingMessage, WsClientContext>();
  const allowedWsOrigins = getAllowedWebSocketOrigins({
    appUrl: process.env["APP_URL"],
    configuredOrigins: process.env["WS_ALLOWED_ORIGINS"],
    isProduction,
  });
  const wsAttemptLimiter = createFixedWindowRateLimiter(300, 5 * 60_000, 10_000);

  const rejectUpgrade = (socket: import("node:stream").Duplex, status: number, message: string) => {
    if (socket.destroyed) return;
    socket.write(
      `HTTP/1.1 ${status} ${status === 401 ? "Unauthorized" : status === 403 ? "Forbidden" : status === 429 ? "Too Many Requests" : status === 503 ? "Service Unavailable" : "Not Found"}\r\n` +
      "Connection: close\r\n" +
      "Content-Type: text/plain; charset=utf-8\r\n" +
      "Cache-Control: no-store\r\n" +
      `Content-Length: ${Buffer.byteLength(message)}\r\n\r\n` +
      message
    );
    socket.destroy();
  };

  const countConnections = (predicate: (context: WsClientContext) => boolean) => {
    let count = 0;
    for (const context of wsClients.values()) {
      if (predicate(context)) count += 1;
    }
    return count;
  };

  const broadcastWs = (event: { type: string; payload: unknown }) => {
    const serialized = JSON.stringify({ ...event, ts: new Date().toISOString() });
    // Registration, feedback, and Hindsight telemetry are administrative events.
    // Never fan them out to ordinary developer sessions.
    for (const [client, context] of wsClients) {
      if (
        context.auth.isAdminSession &&
        context.auth.user.role === "admin" &&
        context.auth.user.email_verified &&
        client.readyState === WebSocket.OPEN
      ) {
        if (client.bufferedAmount > 256 * 1024) {
          client.close(1013, "Slow consumer");
          continue;
        }
        client.send(serialized);
      }
    }
  };

  wss.on("connection", (ws, request) => {
    const context = pendingUpgradeAuth.get(request);
    if (!context) {
      ws.close(1008, "Authentication required");
      return;
    }
    wsClients.set(ws, context);
    context.isAlive = true;

    ws.send(
      JSON.stringify({
        type: "ws:connected",
        payload: {
          connectedClients: countConnections((entry) => entry.auth.user.id === context.auth.user.id),
          serverTime: new Date().toISOString(),
        },
      })
    );

    ws.on("pong", () => {
      context.isAlive = true;
    });

    ws.on("message", (raw, isBinary) => {
      const now = Date.now();
      if (isBinary) {
        ws.close(1003, "Text messages only");
        return;
      }
      if (now - context.messageWindowStartedAt >= 60_000) {
        context.messageWindowStartedAt = now;
        context.messageCount = 0;
      }
      context.messageCount += 1;
      if (context.messageCount > 60) {
        ws.close(1008, "Message rate limit exceeded");
        return;
      }
      try {
        const messageText = Array.isArray(raw)
          ? Buffer.concat(raw).toString("utf8")
          : Buffer.isBuffer(raw)
            ? raw.toString("utf8")
            : Buffer.from(raw as ArrayBuffer).toString("utf8");
        const message = JSON.parse(messageText) as { type?: unknown };
        if (
          !message ||
          typeof message !== "object" ||
          Array.isArray(message) ||
          message.type !== "ping" ||
          Object.keys(message).length !== 1
        ) {
          ws.close(1008, "Unsupported message");
          return;
        }
        ws.send(JSON.stringify({ type: "pong", ts: new Date().toISOString() }));
      } catch {
        ws.close(1007, "Invalid JSON message");
      }
    });

    const removeClient = () => wsClients.delete(ws);
    ws.on("close", removeClient);
    ws.on("error", removeClient);
  });

  const heartbeatInterval = setInterval(() => {
    const now = Date.now();
    for (const [ws, context] of wsClients) {
      if (context.isAlive === false) {
        wsClients.delete(ws);
        ws.terminate();
        continue;
      }

      // Re-check the persisted session so logout, revocation, suspension, and
      // expiry terminate long-lived sockets instead of preserving stale access.
      if (now - context.lastSessionCheckAt >= 60_000) {
        context.lastSessionCheckAt = now;
        let currentAuth: AuthenticatedContext | null = null;
        try {
          currentAuth = resolveSessionById(context.sessionId);
        } catch {
          // Fail closed if the session store cannot be checked.
          wsClients.delete(ws);
          ws.close(1011, "Session validation unavailable");
          continue;
        }
        if (
          !currentAuth ||
          currentAuth.sessionId !== context.auth.sessionId ||
          currentAuth.user.id !== context.auth.user.id ||
          !currentAuth.user.email_verified
        ) {
          wsClients.delete(ws);
          ws.close(1008, "Session expired or revoked");
          continue;
        }
        context.auth = currentAuth;
      }

      context.isAlive = false;
      if (ws.readyState === WebSocket.OPEN) {
        ws.ping();
      }
    }
  }, 20_000);

  wss.on("close", () => clearInterval(heartbeatInterval));
  server.on("close", () => {
    clearInterval(heartbeatInterval);
    for (const ws of wsClients.keys()) ws.terminate();
    wsClients.clear();
  });

  server.on("upgrade", (request, socket, head) => {
    socket.on("error", () => undefined);
    const upgradeSocket = socket as import("node:net").Socket;
    upgradeSocket.setTimeout(10_000, () => upgradeSocket.destroy());

    const urlPath = (request.url || "").split("?")[0];
    if (urlPath !== "/ws" && urlPath !== "/ws/") {
      rejectUpgrade(socket, 404, "Not found");
      return;
    }

    // Render's edge proxy appends the actual client address to X-Forwarded-For.
    // Use its right-most valid IP (matching the configured one-proxy trust model).
    const forwardedFor = request.headers["x-forwarded-for"];
    const forwardedCandidate = typeof forwardedFor === "string"
      ? forwardedFor.split(",").map((value) => value.trim()).at(-1)
      : undefined;
    const ipAddress = forwardedCandidate && isIP(forwardedCandidate)
      ? forwardedCandidate
      : request.socket.remoteAddress || "unknown";
    // Rate-limit before database-backed session lookup to reduce handshake abuse.
    if (!wsAttemptLimiter.allow(ipAddress)) {
      rejectUpgrade(socket, 429, "Too many WebSocket connection attempts");
      return;
    }

    if (!isAllowedWebSocketOrigin(request.headers.origin, allowedWsOrigins)) {
      rejectUpgrade(socket, 403, "WebSocket origin is not allowed");
      return;
    }

    const sessionToken = getSessionTokenFromUpgrade(request.headers, SESSION_COOKIE_NAME);
    const auth = resolveSessionByRawToken(sessionToken);
    if (!sessionToken || !auth || !auth.user.email_verified) {
      rejectUpgrade(socket, 401, "Authentication required");
      return;
    }

    const maxTotal = Number(process.env["WS_MAX_CONNECTIONS"]) || 250;
    const maxPerUser = Number(process.env["WS_MAX_CONNECTIONS_PER_USER"]) || 4;
    const maxPerIp = Number(process.env["WS_MAX_CONNECTIONS_PER_IP"]) || 250;
    if (
      wsClients.size >= maxTotal ||
      countConnections((entry) => entry.auth.user.id === auth.user.id) >= maxPerUser ||
      countConnections((entry) => entry.ipAddress === ipAddress) >= maxPerIp
    ) {
      rejectUpgrade(socket, 503, "WebSocket connection capacity reached");
      return;
    }

    const now = Date.now();
    pendingUpgradeAuth.set(request, {
      auth,
      sessionId: auth.sessionId,
      ipAddress,
      lastSessionCheckAt: now,
      messageWindowStartedAt: now,
      messageCount: 0,
      isAlive: true,
    });
    upgradeSocket.setTimeout(0);
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, request);
    });
  });

  app.get("/api/health", (_req, res) => {
    const ai = getGroqClient();
    res.json({
      ok: true,
      aiConfigured: Boolean(ai),
      aiProvider: "Groq",
      aiModel: process.env["GROQ_MODEL"] || "openai/gpt-oss-120b",
      wsClients: wsClients.size,
    });
  });

  registerAuthRoutes(app, broadcastWs);

  // Execute only declarative, allowlisted API tests. The runner never evaluates
  // user code, accepts client-supplied hostnames, or follows redirects.
  app.post("/api/runner/execute", requireAuth, (req, res, next) => {
    if (!checkRateLimit(req, "/api/runner/execute", 6)) {
      return res.status(429).json({ success: false, error: "Too many test runs. Please wait before trying again.", code: "RATE_LIMITED" });
    }
    next();
  }, async (req, res) => {
    const auth = getAuthFromRequest(req);
    const projectId = typeof req.body?.projectId === "string" ? req.body.projectId.trim() : "";
    const suiteName = typeof req.body?.suiteName === "string" ? req.body.suiteName.trim().slice(0, 120) : "";
    const targetMode = req.body?.targetMode === "self" || req.body?.targetMode === "external"
      ? req.body.targetMode as "self" | "external"
      : null;
    if (Buffer.byteLength(JSON.stringify(req.body ?? {})) > 65_536) {
      return res.status(413).json({ success: false, error: "Test execution payload exceeds the 64 KB limit.", code: "PAYLOAD_TOO_LARGE" });
    }
    const rawCases = req.body?.cases;

    if (!auth) return res.status(401).json({ success: false, error: "Authentication required.", code: "UNAUTHORIZED" });
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(projectId)) {
      return res.status(400).json({ success: false, error: "A valid projectId is required.", code: "INVALID_PROJECT" });
    }
    if (!targetMode) {
      return res.status(400).json({ success: false, error: "Choose a self or external staging target.", code: "INVALID_TARGET_MODE" });
    }
    if (!suiteName || !Array.isArray(rawCases) || rawCases.length < 1 || rawCases.length > 5) {
      return res.status(400).json({ success: false, error: "suiteName and 1–5 selected test cases are required.", code: "INVALID_INPUT" });
    }
    const cases = rawCases.map((item: unknown, index: number) => {
      const candidate = item && typeof item === "object" && !Array.isArray(item)
        ? item as Record<string, unknown>
        : {};
      return {
        id: typeof candidate.id === "string" ? candidate.id.slice(0, 100) : "case-" + (index + 1),
        title: typeof candidate.title === "string" ? candidate.title.slice(0, 300) : "Untitled test",
        executionPlan: candidate.executionPlan ?? null
      };
    }) as Parameters<typeof executeTestSuite>[0]["cases"];

    try {
      // Select exactly one server-owned target profile. Secrets from the other
      // profile are deliberately not passed into the runner environment.
      const secretPrefix = targetMode === "self"
        ? "QA_RUNNER_SELF_SECRET_"
        : "QA_RUNNER_EXTERNAL_SECRET_";
      const isolatedSecrets = Object.fromEntries(
        Object.entries(process.env)
          .filter(([key, value]) => key.startsWith(secretPrefix) && typeof value === "string" && value.length > 0)
          .map(([key, value]) => ["QA_RUNNER_SECRET_" + key.slice(secretPrefix.length), value])
      );
      const runnerEnv = {
        NODE_ENV: process.env["NODE_ENV"],
        QA_RUNNER_TARGET_URL: targetMode === "self"
          ? process.env["QA_RUNNER_SELF_TARGET_URL"]
          : process.env["QA_RUNNER_EXTERNAL_TARGET_URL"],
        QA_RUNNER_ALLOWED_PATH_PREFIXES: targetMode === "self"
          ? (process.env["QA_RUNNER_SELF_ALLOWED_PATH_PREFIXES"] || "/api/health,/api/auth/providers,/api/auth/session")
          : process.env["QA_RUNNER_EXTERNAL_ALLOWED_PATH_PREFIXES"],
        ...isolatedSecrets,
      };
      const configuredTarget = runnerEnv.QA_RUNNER_TARGET_URL?.trim();
      const productionOrigin = process.env["APP_URL"]?.trim();
      const externalOrigin = process.env["QA_RUNNER_EXTERNAL_TARGET_URL"]?.trim();
      if (configuredTarget && productionOrigin) {
        try {
          if (new URL(configuredTarget).origin === new URL(productionOrigin).origin) {
            return res.status(400).json({ success: false, error: "Test execution is blocked because the selected target is the production application. Configure a dedicated staging deployment.", code: "PRODUCTION_TARGET_BLOCKED" });
          }
        } catch { /* executeTestSuite reports invalid target configuration. */ }
      }
      if (targetMode === "self" && configuredTarget && externalOrigin) {
        try {
          if (new URL(configuredTarget).origin === new URL(externalOrigin).origin) {
            return res.status(400).json({ success: false, error: "Self and external test profiles must use different staging origins.", code: "TARGET_PROFILE_COLLISION" });
          }
        } catch { /* executeTestSuite reports invalid target configuration. */ }
      }
      const result = await executeTestSuite({ suiteName, cases, env: runnerEnv });
      result.logs.unshift("Target profile: " + (targetMode === "self" ? "AUTOPILOT QA" : "External staging API"));
      const runId = crypto.randomUUID();
      const executedAt = new Date().toISOString();

      db.prepare(
        "INSERT INTO test_runs (id, user_id, project_id, suite_name, status, duration_ms, issues, summary, cases_json, logs_json, executed_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).run(
        runId, auth.user.id, projectId, suiteName, result.status, result.durationMs,
        result.failed, result.summary, JSON.stringify(result.cases), JSON.stringify(result.logs), executedAt
      );

      return res.status(200).json({ success: true, runId, suiteName, projectId, executedAt, ...result });
    } catch (error) {
      console.error("Test runner failed:", {
        userId: auth.user.id,
        projectId,
        message: error instanceof Error ? error.message : "Unknown runner error"
      });
      return res.status(500).json({
        success: false,
        error: "The test run could not be completed or recorded. No passing result was returned.",
        code: "RUNNER_FAILURE"
      });
    }
  });

  app.get("/api/runner/history", requireAuth, (req, res) => {
    const auth = getAuthFromRequest(req);
    const projectId = typeof req.query.projectId === "string" ? req.query.projectId.trim() : "";
    if (!auth) return res.status(401).json({ success: false, error: "Authentication required.", code: "UNAUTHORIZED" });
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(projectId)) {
      return res.status(400).json({ success: false, error: "A valid projectId is required.", code: "INVALID_PROJECT" });
    }
    if (!checkRateLimit(req, "/api/runner/history", 30)) {
      return res.status(429).json({ success: false, error: "Too many history requests.", code: "RATE_LIMITED" });
    }
    const rows = db.prepare(
      "SELECT id, suite_name, status, duration_ms, issues, summary, cases_json, logs_json, executed_at " +
      "FROM test_runs WHERE user_id = ? AND project_id = ? ORDER BY executed_at DESC LIMIT 50"
    ).all(auth.user.id, projectId) as Array<{
      id: string; suite_name: string; status: string; duration_ms: number; issues: number;
      summary: string; cases_json: string; logs_json: string; executed_at: string;
    }>;
    const parseArray = (value: string): unknown[] => {
      try {
        const parsed = JSON.parse(value);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    };
    return res.json({
      success: true,
      runs: rows.map((row) => ({
        id: row.id, suiteName: row.suite_name, status: row.status,
        durationMs: row.duration_ms, issues: row.issues, summary: row.summary,
        cases: parseArray(row.cases_json), logs: parseArray(row.logs_json), executedAt: row.executed_at
      }))
    });
  });


  const proxyHindsightWorkspaceRequest = async (
    req: express.Request,
    res: express.Response,
    operation: "status" | "retain" | "recall" | "reflect"
  ) => {
    const backendUrl = process.env["AUTOPILOT_BACKEND_URL"]?.trim().replace(/\/$/, "");
    const internalKey = process.env["AUTOPILOT_INTERNAL_API_KEY"]?.trim();
    const auth = getAuthFromRequest(req);
    const projectId = typeof req.body?.projectId === "string" ? req.body.projectId.trim() : "";
    if (!auth) return res.status(401).json({ success: false, message: "Authentication required" });
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(projectId)) {
      return res.status(400).json({ success: false, message: "A valid projectId is required" });
    }
    if (!backendUrl || !internalKey) {
      return res.status(503).json({ success: false, message: "Hindsight workspace service is not configured" });
    }
    try {
      const response = await fetch(`${backendUrl}/api/memory/workspace/${operation}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-autopilot-internal-key": internalKey
        },
        body: JSON.stringify({ ...req.body, userId: auth.user.id, projectId })
      });
      const payload = await response.json().catch(() => ({}));
      return res.status(response.status).json(payload);
    } catch (error) {
      console.error("Hindsight workspace proxy failed:", error);
      return res.status(502).json({ success: false, message: "Could not reach the Hindsight backend" });
    }
  };

  app.post("/api/hindsight/status", requireAuth, (req, res) =>
    proxyHindsightWorkspaceRequest(req, res, "status")
  );
  app.post("/api/hindsight/retain", requireAuth, (req, res) =>
    proxyHindsightWorkspaceRequest(req, res, "retain")
  );
  app.post("/api/hindsight/recall", requireAuth, (req, res) =>
    proxyHindsightWorkspaceRequest(req, res, "recall")
  );
  app.post("/api/hindsight/reflect", requireAuth, (req, res) =>
    proxyHindsightWorkspaceRequest(req, res, "reflect")
  );
  registerAdminRoutes(app, () => wsClients.size);

  type WorkspaceMemory = {
    memId: string;
    title: string;
    body: string;
    fix?: string;
    source?: string;
    category?: string;
    verified?: boolean;
  };
  type RecallResult = {
    success: boolean;
    memories: WorkspaceMemory[];
    error?: string;
    status?: number;
  };

  const recallWorkspaceMemories = async (
    req: express.Request,
    query: string
  ): Promise<RecallResult> => {
    const auth = getAuthFromRequest(req);
    const projectId = typeof req.body?.projectId === "string" ? req.body.projectId.trim() : "";
    const backendUrl = process.env["AUTOPILOT_BACKEND_URL"]?.trim().replace(/\/$/, "");
    const internalKey = process.env["AUTOPILOT_INTERNAL_API_KEY"]?.trim();
    if (!auth) return { success: false, memories: [], error: "Authentication required", status: 401 };
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(projectId)) {
      return { success: false, memories: [], error: "A valid projectId is required", status: 400 };
    }
    if (!backendUrl || !internalKey) {
      return { success: false, memories: [], error: "Hindsight workspace service is not configured", status: 503 };
    }
    if (!query.trim()) return { success: true, memories: [] };

    try {
      const response = await fetch(`${backendUrl}/api/memory/workspace/recall`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-autopilot-internal-key": internalKey,
        },
        body: JSON.stringify({
          userId: auth.user.id,
          projectId,
          query: query.trim().slice(0, 1200),
          limit: 5,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
      if (!response.ok || payload.success !== true) {
        const message = typeof payload.message === "string" && payload.message.trim()
          ? payload.message.trim().slice(0, 300)
          : `Hindsight recall failed (HTTP ${response.status})`;
        console.error("AI Hindsight recall returned an error:", { status: response.status, message });
        return { success: false, memories: [], error: message, status: response.status };
      }
      const raw = Array.isArray(payload.memories) ? payload.memories : [];
      const memories = raw.slice(0, 5).map((value: unknown, index: number): WorkspaceMemory => {
        const item = value && typeof value === "object" ? value as Record<string, unknown> : {};
        const metadata = item.metadata && typeof item.metadata === "object"
          ? item.metadata as Record<string, unknown>
          : {};
        const body = String(item.text || item.content || item.memory || "");
        return {
          memId: String(metadata.memId || item.id || item.memory_id || `HINDSIGHT-${index + 1}`),
          title: String(metadata.title || body.slice(0, 96) || "Hindsight memory"),
          body,
          fix: typeof metadata.fix === "string" ? metadata.fix : undefined,
          source: typeof metadata.source === "string" ? metadata.source : "Hindsight workspace",
          category: typeof metadata.category === "string" ? metadata.category : "Developer observations",
          verified: metadata.verified === true,
        };
      }).filter((memory) => Boolean(memory.body.trim()));
      return { success: true, memories };
    } catch (error) {
      const message = error instanceof Error && error.name === "TimeoutError"
        ? "Hindsight backend request timed out"
        : "Could not reach the Hindsight backend";
      console.error("AI Hindsight recall failed:", error);
      return { success: false, memories: [], error: message, status: 502 };
    }
  };

  const mergeMemoryContext = (
    remote: Array<{ memId: string; title: string; body: string; fix?: string; source?: string }>,
    local: Array<{ memId: string; title: string; body: string; fix?: string; source?: string }> | undefined
  ) => {
    const seen = new Set<string>();
    return [...remote, ...(local || [])].filter((memory) => {
      const key = `${memory.memId}:${memory.title.trim().toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return Boolean(memory.body.trim());
    }).slice(0, 5);
  };

  app.post("/api/ai/agent", requireAuth, (req, res, next) => {
    if (!checkRateLimit(req, "/api/ai/agent", 30)) {
      return res.status(429).json({ error: "Too many AI requests. Please wait before trying again.", code: "RATE_LIMITED" });
    }
    next();
  }, async (req, res) => {
    const startedAt = performance.now();
    const auth = getAuthFromRequest(req);
    const model = process.env["GROQ_MODEL"] || "openai/gpt-oss-120b";
    const ai = getGroqClient();
    if (!ai) {
      recordAiRequestLog({
        userId: auth?.user.id,
        endpoint: "/api/ai/agent",
        model,
        status: "failed",
        httpStatus: 503,
        latencyMs: performance.now() - startedAt,
        errorCode: "API_KEY_MISSING",
        errorMessage: "GROQ_API_KEY is not configured.",
      });
      return res.status(503).json({
        error: "GROQ_API_KEY is not configured in server environment variables.",
        code: "API_KEY_MISSING",
      });
    }

    try {
      const { prompt, code, memories } = req.body as {
        prompt?: string;
        code?: string;
        memories?: Array<{ memId: string; title: string; body: string; fix?: string; source?: string }>;
      };

      if (!prompt || !prompt.trim()) {
        return res.status(400).json({ error: "Prompt is required.", code: "INVALID_INPUT" });
      }

      const recallResult = await recallWorkspaceMemories(req, prompt.trim());
      const remoteMemories = recallResult.memories;
      const combinedMemories = mergeMemoryContext(remoteMemories, memories);
      const memoryContext = combinedMemories
        .map((m) => `- ${m.memId} (${m.source || "Workspace"}): ${m.title}. ${m.body} Fix: ${m.fix || "N/A"}`)
        .join("\n");

      const input = [
        `User Request: ${prompt.trim()}`,
        code ? `\nActive Editor Code:\n\`\`\`\n${code.slice(0, 4000)}\n\`\`\`` : "",
        memoryContext ? `\nHindsight QA Memories:\n${memoryContext}` : "",
      ]
        .filter(Boolean)
        .join("\n");

      const interaction = await ai.interactions.create({
        model,
        system_instruction:
          [
            "You are AUTOPILOT QA Agent by CODE CATALYST. Provide concise, actionable software quality engineering answers referencing relevant Hindsight memories (by MEM-xxx ID if applicable), root causes, and concrete fixes.",
            "Return exactly one valid JSON object and nothing else. Do not use Markdown fences, comments, or prose outside the JSON.",
            "The object MUST contain exactly these four keys: reply (non-empty string), recalledIds (array of strings; use [] when no memories apply), suggestedFix (string; use an empty string when no code fix is needed), and category (one of: Successful fixes, Repeated bugs, Testing patterns, Known issues, Developer observations).",
            `Example shape: {"reply":"Your concise answer.","recalledIds":[],"suggestedFix":"","category":"Known issues"}.`,
            "Never omit a key. Never use null for any field. Choose the closest permitted category."
          ].join("\n"),
        input,
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              reply: { type: "string", description: "Concise QA analysis response in plain text." },
              recalledIds: {
                type: "array",
                items: { type: "string" },
                description: "IDs of relevant memories referenced, if any.",
              },
              suggestedFix: { type: "string", description: "Short actionable code or test fix summary." },
              category: {
                type: "string",
                enum: [
                  "Successful fixes",
                  "Repeated bugs",
                  "Testing patterns",
                  "Known issues",
                  "Developer observations",
                ],
              },
            },
            required: ["reply", "recalledIds", "suggestedFix", "category"],
          },
        },
      });

      const rawOutput = typeof interaction.output_text === "string" ? interaction.output_text.trim() : "";
      if (!rawOutput) throw new Error("Groq returned an empty response.");
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawOutput.replace(/^\uFEFF/, "").replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim());
      } catch {
        throw new Error("Groq returned invalid JSON.");
      }
      const allowedCategories = new Set([
        "Successful fixes",
        "Repeated bugs",
        "Testing patterns",
        "Known issues",
        "Developer observations",
      ]);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Groq response failed agent schema validation.");
      }
      const candidate = parsed as Record<string, unknown>;
      if (
        typeof candidate.reply !== "string" ||
        !candidate.reply.trim() ||
        !Array.isArray(candidate.recalledIds) ||
        !candidate.recalledIds.every((id: unknown) => typeof id === "string") ||
        typeof candidate.suggestedFix !== "string" ||
        typeof candidate.category !== "string" ||
        !allowedCategories.has(candidate.category)
      ) {
        throw new Error("Groq response failed agent schema validation.");
      }

      const validated = candidate as {
        reply: string;
        recalledIds: string[];
        suggestedFix: string;
        category: string;
      };
      const tokens = extractUsageTokens(interaction);
      recordAiRequestLog({
        userId: auth?.user.id,
        endpoint: "/api/ai/agent",
        model,
        status: "success",
        httpStatus: 200,
        latencyMs: performance.now() - startedAt,
        promptTokens: tokens.promptTokens,
        completionTokens: tokens.completionTokens,
      });

      const remoteRecalledIds = remoteMemories.map((memory) => memory.memId);
      return res.json({
        ...validated,
        reply: validated.reply.trim().slice(0, 12000),
        suggestedFix: validated.suggestedFix.trim().slice(0, 4000),
        recalledIds: [...new Set([...remoteRecalledIds, ...validated.recalledIds])],
        memoryStatus: recallResult.success ? "available" : "unavailable",
        memoryError: recallResult.error || null,
        memoryCount: remoteMemories.length,
      });
    } catch (err) {
      return handleGroqError(res, err, {
        userId: auth?.user.id,
        endpoint: "/api/ai/agent",
        model,
        startedAt,
      });
    }
  });

  app.post("/api/ai/diagnose", requireAuth, (req, res, next) => {
    if (!checkRateLimit(req, "/api/ai/diagnose", 30)) {
      return res.status(429).json({ error: "Too many AI requests. Please wait before trying again.", code: "RATE_LIMITED" });
    }
    next();
  }, async (req, res) => {
    const startedAt = performance.now();
    const auth = getAuthFromRequest(req);
    const model = process.env["GROQ_MODEL"] || "openai/gpt-oss-120b";
    const ai = getGroqClient();
    if (!ai) {
      recordAiRequestLog({
        userId: auth?.user.id,
        endpoint: "/api/ai/diagnose",
        model,
        status: "failed",
        httpStatus: 503,
        latencyMs: performance.now() - startedAt,
        errorCode: "API_KEY_MISSING",
        errorMessage: "GROQ_API_KEY is not configured.",
      });
      return res.status(503).json({
        error: "GROQ_API_KEY is not configured in server environment variables.",
        code: "API_KEY_MISSING",
      });
    }

    try {
      const { testName, language, target, inputType, errorLog, code } = req.body as {
        testName?: string;
        language?: string;
        target?: string;
        inputType?: string;
        errorLog?: string;
        code?: string;
        memories?: Array<{ memId: string; title: string; body: string; fix?: string; source?: string }>;
      };

      if (!testName?.trim() || !code?.trim()) {
        return res.status(400).json({ error: "Test Name and code/scenario are required.", code: "INVALID_INPUT" });
      }

      const prompt = [
        `Test Name: ${testName}`,
        `Language: ${language || "TypeScript"}`,
        `Target: ${target || "Integration / Webhook"}`,
        `Input Type: ${inputType || "Source code"}`,
        errorLog ? `Error Log / Stack Trace:\n${errorLog}` : "Error Log: None provided",
        `Code / Scenario:\n\`\`\`\n${code.slice(0, 6000)}\n\`\`\``,
        `Perform a static QA review ONLY of the submitted code/scenario. Treat the submitted input as the sole source of truth. Do not infer a webhook, Redis, database, framework, or other domain unless it is explicitly present in the input. Ignore Hindsight memories unless they directly match identifiers and behavior in the submitted code. Every finding and suggested fix MUST reference at least one actual identifier or concept from the submitted input. If no defensible defect exists, return assessment "No obvious issue", issuesCount 0, and an empty suggestedFix. Never invent a concrete fix merely to fill the field. Do not state that tests passed or failed and do not claim execution.`,
      ]
        .filter(Boolean)
        .join("\n\n");

      const interaction = await ai.interactions.create({
        model,
        system_instruction:
          "You are a senior QA and reliability engineer. Review only the exact submitted input. Do not import assumptions from unrelated projects, examples, or memories. A finding and its fix must be grounded in at least one identifier or concept visibly present in the submitted input. If no concrete defect is supported, return No obvious issue, issuesCount 0, and an empty suggestedFix. Never invent a fix to satisfy the schema. Do not claim execution or test results.",
        input: prompt,
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              assessment: { type: "string", enum: ["No obvious issue", "Potential issue"] },
              testId: { type: "string" },
              findingTitle: { type: "string" },
              fileLine: { type: "string" },
              likelyCause: { type: "string" },
              suggestedFix: { type: "string" },
              matchedMemoryId: { type: "string" },
              matchReason: { type: "string" },
              issuesCount: { type: "integer" },
            },
            required: [
              "assessment",
              "testId",
              "findingTitle",
              "fileLine",
              "likelyCause",
              "suggestedFix",
              "matchedMemoryId",
              "matchReason",
              "issuesCount",
            ],
          },
        },
      });

      const rawOutput = typeof interaction.output_text === "string" ? interaction.output_text.trim() : "";
      if (!rawOutput) throw new Error("Groq returned an empty diagnosis response.");
      const jsonText = rawOutput
        .replace(/^\uFEFF/, "")
        .replace(/^\s*```(?:json)?\s*/i, "")
        .replace(/\s*```\s*$/, "")
        .trim();
      let candidate: unknown;
      try {
        candidate = JSON.parse(jsonText);
      } catch {
        throw new Error("Groq returned malformed JSON for diagnosis.");
      }
      if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
        throw new Error("Groq diagnosis response must be a JSON object.");
      }

      // Groq's JSON-object mode does not guarantee every optional field in the
      // requested schema. Normalize omissions while keeping the actual finding
      // conservative; the relevance guard below still suppresses unanchored fixes.
      const value = candidate as Record<string, unknown>;
      const hasFinding =
        typeof value.findingTitle === "string" && value.findingTitle.trim().length > 0 &&
        typeof value.likelyCause === "string" && value.likelyCause.trim().length > 0;
      const suggestedFix = typeof value.suggestedFix === "string" ? value.suggestedFix.trim() : "";
      const requestedAssessment = value.assessment;
      const assessment: DiagnosisResult["assessment"] =
        requestedAssessment === "Potential issue" || requestedAssessment === "No obvious issue"
          ? requestedAssessment
          : hasFinding && suggestedFix
            ? "Potential issue"
            : "No obvious issue";
      const parsed: DiagnosisResult = {
        assessment,
        testId: typeof value.testId === "string" ? value.testId : testName,
        findingTitle: typeof value.findingTitle === "string" && value.findingTitle.trim()
          ? value.findingTitle.trim()
          : "No obvious issue identified",
        fileLine: typeof value.fileLine === "string" ? value.fileLine : "Not specified",
        likelyCause: typeof value.likelyCause === "string" ? value.likelyCause : "No specific cause established from the submitted input.",
        suggestedFix: assessment === "Potential issue" ? suggestedFix : "",
        matchedMemoryId: typeof value.matchedMemoryId === "string" ? value.matchedMemoryId : "",
        matchReason: typeof value.matchReason === "string" ? value.matchReason : "",
        issuesCount: Number.isInteger(value.issuesCount)
          ? Math.max(0, Math.min(100, value.issuesCount as number))
          : assessment === "Potential issue" ? 1 : 0,
      };
      const validated = enforceDiagnosisRelevance(code, parsed);
      const tokens = extractUsageTokens(interaction);
      recordAiRequestLog({
        userId: auth?.user.id,
        endpoint: "/api/ai/diagnose",
        model,
        status: "success",
        httpStatus: 200,
        latencyMs: performance.now() - startedAt,
        promptTokens: tokens.promptTokens,
        completionTokens: tokens.completionTokens,
      });
      return res.json(validated);
    } catch (err) {
      return handleGroqError(res, err, {
        userId: auth?.user.id,
        endpoint: "/api/ai/diagnose",
        model,
        startedAt,
      });
    }
  });

  app.post("/api/ai/generate-tests", requireAuth, (req, res, next) => {
    if (!checkRateLimit(req, "/api/ai/generate-tests", 30)) {
      return res.status(429).json({ error: "Too many AI requests. Please wait before trying again.", code: "RATE_LIMITED" });
    }
    next();
  }, async (req, res) => {
    const startedAt = performance.now();
    const auth = getAuthFromRequest(req);
    const model = process.env["GROQ_MODEL"] || "openai/gpt-oss-120b";
    const ai = getGroqClient();
    if (!ai) {
      recordAiRequestLog({
        userId: auth?.user.id,
        endpoint: "/api/ai/generate-tests",
        model,
        status: "failed",
        httpStatus: 503,
        latencyMs: performance.now() - startedAt,
        errorCode: "API_KEY_MISSING",
        errorMessage: "GROQ_API_KEY is not configured.",
      });
      return res.status(503).json({
        error: "GROQ_API_KEY is not configured in server environment variables.",
        code: "API_KEY_MISSING",
      });
    }

    try {
      const { sourceType, content, memories } = req.body as {
        sourceType?: string;
        content?: string;
        memories?: Array<{ memId: string; title: string; body: string; fix?: string }>;
      };
      if (!content?.trim()) {
        return res.status(400).json({ error: "Input content is required.", code: "INVALID_INPUT" });
      }

      const recallResult = await recallWorkspaceMemories(req, content);
      const remoteMemories = recallResult.memories;
      const combinedMemories = mergeMemoryContext(remoteMemories, memories);
      const memoryContext = combinedMemories
        .map((m) => `- ${m.memId}: ${m.title}. ${m.body}${m.fix ? ` Fix: ${m.fix}` : ""}`)
        .join("\n");

      const interaction = await ai.interactions.create({
        model,
        system_instruction:
          "You are an automated QA test architect. Generate exactly five high-signal test cases: one each in Positive, Negative, Security, Boundary, and Edge Case categories. Incorporate relevant Hindsight memories when applicable. Return one JSON object with this exact shape: {\"suiteName\":\"string\",\"cases\":[{\"title\":\"specific test action\",\"expected\":\"observable expected result\",\"category\":\"Positive|Negative|Security|Boundary|Edge Case\",\"executionPlan\":null}]}. executionPlan must be null unless the supplied specification explicitly gives enough API contract detail to construct real HTTP requests, including the exact relative endpoint path, method, request fields/body, and expected response. NEVER invent endpoint paths, field names, credential values, or expected HTTP statuses. When and only when the details are explicitly present, executionPlan may be {\"requests\":[{\"method\":\"POST\",\"path\":\"/relative/allowlisted/path\",\"headers\":{\"content-type\":\"application/json\"},\"body\":{},\"expect\":{\"status\":200,\"jsonPath\":\"$.success\",\"equals\":true}}]}. The method field must be either GET or POST (not the literal text GET|POST). Each request requires an exact expected status. Use 1 to 8 requests per case. Put credentials and sensitive request-body values behind {{secret:NAME}} placeholders; never include real secrets. Sensitive body keys such as password, token, secret, apiKey, and authorization must use these placeholders. Authentication and API-key headers must also use placeholders. Only GET and POST are supported. For a rate-limit case, represent the individual attempts as sequential requests. The cases array must contain five objects. Do not return Markdown, commentary, or any other keys.",
        input: [
          `Input Source Type: ${sourceType || "Natural Language"}`,
          `Specification / Code:\n${content.slice(0, 6000)}`,
          memoryContext ? `Relevant Hindsight Memories from Previous Tasks:\n${memoryContext}` : "",
        ]
          .filter(Boolean)
          .join("\n\n"),
        store: false,
        response_format: { type: "json_object" },
      });

      const rawOutput = typeof interaction.output_text === "string" ? interaction.output_text.trim() : "";
      if (!rawOutput) {
        throw new Error("Groq returned an empty response for test generation.");
      }

      // Some compatible models wrap JSON in Markdown despite the JSON response mode.
      const jsonText = rawOutput
        .replace(/^\uFEFF/, "")
        .replace(/^\s*```(?:json)?\s*/i, "")
        .replace(/\s*```\s*$/, "")
        .trim();
      let parsed: unknown;
      try {
        parsed = JSON.parse(jsonText);
      } catch {
        throw new Error("Groq returned malformed JSON for test generation.");
      }

      if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as { cases?: unknown }).cases)) {
        throw new Error("Groq response is missing the required cases array.");
      }

      const response = parsed as { suiteName?: unknown; cases: unknown[] };
      const validCategories = new Set(["Positive", "Negative", "Security", "Boundary", "Edge Case"]);
      const cases = response.cases
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item))
        .map((item) => ({
          title: typeof item.title === "string" ? item.title.trim().slice(0, 300) : "",
          expected: typeof item.expected === "string" ? item.expected.trim().slice(0, 1000) : "",
          category: typeof item.category === "string" && validCategories.has(item.category)
            ? item.category
            : "Edge Case",
          executionPlan: item.executionPlan && typeof item.executionPlan === "object" && !Array.isArray(item.executionPlan)
            ? item.executionPlan
            : null,
        }))
        .filter((item) => item.title && item.expected)
        .slice(0, 5);

      if (cases.length === 0) {
        throw new Error("Groq returned no usable test cases. Check the configured model and API response.");
      }

      const tokens = extractUsageTokens(interaction);
      recordAiRequestLog({
        userId: auth?.user.id,
        endpoint: "/api/ai/generate-tests",
        model,
        status: "success",
        httpStatus: 200,
        latencyMs: performance.now() - startedAt,
        promptTokens: tokens.promptTokens,
        completionTokens: tokens.completionTokens,
      });

      return res.json({
        suiteName: typeof response.suiteName === "string" && response.suiteName.trim()
          ? response.suiteName.trim().slice(0, 120)
          : "Generated Test Suite",
        cases,
      });
    } catch (err) {
      return handleGroqError(res, err, {
        userId: auth?.user.id,
        endpoint: "/api/ai/generate-tests",
        model,
        startedAt,
      });
    }
  });

  app.post("/api/ai/root-cause", requireAuth, (req, res, next) => {
    if (!checkRateLimit(req, "/api/ai/root-cause", 30)) {
      return res.status(429).json({ error: "Too many AI requests. Please wait before trying again.", code: "RATE_LIMITED" });
    }
    next();
  }, async (req, res) => {
    const startedAt = performance.now();
    const auth = getAuthFromRequest(req);
    const model = process.env["GROQ_MODEL"] || "openai/gpt-oss-120b";
    const ai = getGroqClient();
    if (!ai) {
      recordAiRequestLog({
        userId: auth?.user.id,
        endpoint: "/api/ai/root-cause",
        model,
        status: "failed",
        httpStatus: 503,
        latencyMs: performance.now() - startedAt,
        errorCode: "API_KEY_MISSING",
        errorMessage: "GROQ_API_KEY is not configured.",
      });
      return res.status(503).json({
        error: "GROQ_API_KEY is not configured in server environment variables.",
        code: "API_KEY_MISSING",
      });
    }

    try {
      const { bugId, title, description, relatedTest } = req.body as {
        bugId?: string;
        title?: string;
        description?: string;
        relatedTest?: string;
      };

      const recallResult = await recallWorkspaceMemories(
        req,
        `${bugId || ""} ${title || ""} ${description || ""} ${relatedTest || ""}`
      );
      const remoteMemories = recallResult.memories;
      const memoryContext = remoteMemories
        .map((memory) => `- ${memory.memId}: ${memory.title}. ${memory.body} Fix: ${memory.fix || "N/A"}`)
        .join("\n");
      const interaction = await ai.interactions.create({
        model,
        system_instruction:
          "You are a root cause analysis specialist. Explain why the defect occurred, produce a 3-step probable cause chain, and specify exact files/mechanisms to investigate. Use relevant scoped Hindsight memories as supporting context, not as proof.",
        input: [
          `Bug: ${bugId || "QA-104"} - ${title || "Defect"}`,
          `Related Test: ${relatedTest || "TEST-209"}`,
          `Details: ${description || "Failure under concurrent execution."}`,
          memoryContext ? `Scoped Hindsight memories:\n${memoryContext}` : "",
        ].filter(Boolean).join("\n"),
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              confidence: { type: "integer" },
              whyFailed: { type: "string" },
              causeChain: {
                type: "array",
                items: { type: "string" },
              },
              whatToInvestigate: { type: "string" },
            },
            required: ["confidence", "whyFailed", "causeChain", "whatToInvestigate"],
          },
        },
      });

      const tokens = extractUsageTokens(interaction);
      recordAiRequestLog({
        userId: auth?.user.id,
        endpoint: "/api/ai/root-cause",
        model,
        status: "success",
        httpStatus: 200,
        latencyMs: performance.now() - startedAt,
        promptTokens: tokens.promptTokens,
        completionTokens: tokens.completionTokens,
      });

      const parsed = JSON.parse(interaction.output_text?.trim() || "{}");
      return res.json(parsed);
    } catch (err) {
      return handleGroqError(res, err, {
        userId: auth?.user.id,
        endpoint: "/api/ai/root-cause",
        model,
        startedAt,
      });
    }
  });

  app.post("/api/ai/transcribe", requireAuth, (req, res, next) => {
    if (!checkRateLimit(req, "/api/ai/transcribe", 8)) {
      return res.status(429).json({ error: "Too many AI requests. Please wait before trying again.", code: "RATE_LIMITED" });
    }
    next();
  }, async (req, res) => {
    const startedAt = performance.now();
    const auth = getAuthFromRequest(req);
    const model = "whisper-large-v3-turbo";
    const audioAi = getGroqAudioClient();
    if (!audioAi) {
      recordAiRequestLog({
        userId: auth?.user.id,
        endpoint: "/api/ai/transcribe",
        model,
        status: "failed",
        httpStatus: 503,
        latencyMs: performance.now() - startedAt,
        errorCode: "API_KEY_MISSING",
        errorMessage: "GROQ_API_KEY is not configured.",
      });
      return res.status(503).json({
        error: "GROQ_API_KEY is not configured in server environment variables.",
        code: "API_KEY_MISSING",
      });
    }

    try {
      const { audioBase64, mimeType } = req.body as {
        audioBase64?: string;
        mimeType?: string;
      };

      if (!audioBase64 || !audioBase64.trim()) {
        return res.status(400).json({ error: "Audio payload is required.", code: "INVALID_INPUT" });
      }

      const cleanMime = (mimeType || "audio/webm").split(";")[0].trim() || "audio/webm";
      const interaction = await audioAi.interactions.create({
        model,
        input: [
          {
            type: "audio",
            data: audioBase64,
            mime_type: cleanMime,
          },
          {
            type: "text",
            text: "Transcribe this bug report voice recording verbatim into clear English text.",
          },
        ],
        store: false,
      });

      const tokens = extractUsageTokens(interaction);
      recordAiRequestLog({
        userId: auth?.user.id,
        endpoint: "/api/ai/transcribe",
        model,
        status: "success",
        httpStatus: 200,
        latencyMs: performance.now() - startedAt,
        promptTokens: tokens.promptTokens,
        completionTokens: tokens.completionTokens,
      });

      const transcript = interaction.output_text?.trim() || "";
      return res.json({ transcript });
    } catch (err) {
      return handleGroqError(res, err, {
        userId: auth?.user.id,
        endpoint: "/api/ai/transcribe",
        model,
        startedAt,
      });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get(/.*/, (_req, res) => {
      const indexFile = path.join(distDir, "index.html");
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send("Build output not found.");
      }
    });
  }

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`AUTOPILOT QA server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
