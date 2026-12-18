import "dotenv/config";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cookieParser from "cookie-parser";
import express from "express";
import { WebSocket, WebSocketServer } from "ws";
import { registerAdminRoutes } from "./server/adminRoutes.ts";
import { checkRateLimit, getAuthFromRequest, registerAuthRoutes, requireAuth } from "./server/authRoutes.ts";
import { recordAiRequestLog } from "./server/db.ts";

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
        return { output_text: result.choices?.[0]?.message?.content || "{}", usage: result.usage || {} };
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
  app.use(express.json({ limit: "15mb" }));
  app.use(express.urlencoded({ extended: false }));
  app.use(cookieParser());

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  const wsClients = new Set<WebSocket>();

  const broadcastWs = (event: { type: string; payload: unknown }) => {
    const serialized = JSON.stringify({ ...event, ts: new Date().toISOString() });
    for (const client of wsClients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(serialized);
      }
    }
  };

  wss.on("connection", (ws) => {
    wsClients.add(ws);
    (ws as WebSocket & { isAlive?: boolean }).isAlive = true;

    ws.send(
      JSON.stringify({
        type: "ws:connected",
        payload: {
          connectedClients: wsClients.size,
          serverTime: new Date().toISOString(),
        },
      })
    );

    ws.on("pong", () => {
      (ws as WebSocket & { isAlive?: boolean }).isAlive = true;
    });

    ws.on("message", (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as { type?: string };
        if (msg.type === "ping") {
          ws.send(JSON.stringify({ type: "pong", ts: new Date().toISOString() }));
        }
      } catch {
        // Ignore malformed client frames safely
      }
    });

    ws.on("close", () => {
      wsClients.delete(ws);
    });

    ws.on("error", () => {
      wsClients.delete(ws);
    });
  });

  const heartbeatInterval = setInterval(() => {
    for (const ws of wsClients) {
      const tracked = ws as WebSocket & { isAlive?: boolean };
      if (tracked.isAlive === false) {
        wsClients.delete(ws);
        ws.terminate();
        continue;
      }
      tracked.isAlive = false;
      if (ws.readyState === WebSocket.OPEN) {
        ws.ping();
      }
    }
  }, 20000);

  wss.on("close", () => {
    clearInterval(heartbeatInterval);
  });

  server.on("upgrade", (request, socket, head) => {
    const urlPath = (request.url || "").split("?")[0];
    if (urlPath === "/ws" || urlPath === "/ws/") {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit("connection", ws, request);
      });
    }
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

  const proxyHindsightWorkspaceRequest = async (
    req: express.Request,
    res: express.Response,
    operation: "retain" | "recall" | "reflect"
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

  const recallWorkspaceMemories = async (
    req: express.Request,
    query: string
  ): Promise<Array<{ memId: string; title: string; body: string; fix?: string; source?: string; category?: string; verified?: boolean }>> => {
    const auth = getAuthFromRequest(req);
    const projectId = typeof req.body?.projectId === "string" ? req.body.projectId.trim() : "";
    const backendUrl = process.env["AUTOPILOT_BACKEND_URL"]?.trim().replace(/\/$/, "");
    const internalKey = process.env["AUTOPILOT_INTERNAL_API_KEY"]?.trim();
    if (!auth || !/^[a-zA-Z0-9_-]{1,80}$/.test(projectId) || !backendUrl || !internalKey || !query.trim()) {
      return [];
    }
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
      });
      if (!response.ok) return [];
      const payload = await response.json().catch(() => ({}));
      const raw = Array.isArray(payload?.memories) ? payload.memories : [];
      return raw.slice(0, 5).map((value: unknown, index: number) => {
        const item = value && typeof value === "object" ? value as Record<string, unknown> : {};
        const metadata = item.metadata && typeof item.metadata === "object"
          ? item.metadata as Record<string, unknown>
          : {};
        const body = String(item.text || item.content || item.memory || JSON.stringify(value));
        return {
          memId: String(metadata.memId || item.id || item.memory_id || `HINDSIGHT-${index + 1}`),
          title: String(metadata.title || body.slice(0, 96) || "Hindsight memory"),
          body,
          fix: typeof metadata.fix === "string" ? metadata.fix : undefined,
          source: typeof metadata.source === "string" ? metadata.source : "Hindsight workspace",
          category: typeof metadata.category === "string" ? metadata.category : "Developer observations",
          verified: metadata.verified === true,
        };
      }).filter((memory: { body: string }) => Boolean(memory.body.trim()));
    } catch (error) {
      console.error("AI Hindsight recall failed:", error);
      return [];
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

      const remoteMemories = await recallWorkspaceMemories(req, prompt.trim());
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
          "You are AUTOPILOT QA Agent by CODE CATALYST. Provide concise, actionable software quality engineering answers referencing relevant Hindsight memories (by MEM-xxx ID if applicable), root causes, and concrete fixes.",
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

      const parsed = JSON.parse(interaction.output_text?.trim() || "{}");
      const modelRecalledIds = Array.isArray(parsed.recalledIds) ? parsed.recalledIds : [];
      const remoteRecalledIds = remoteMemories.map((memory) => memory.memId);
      return res.json({
        ...parsed,
        recalledIds: [...new Set([...remoteRecalledIds, ...modelRecalledIds])],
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
      const { testName, language, target, inputType, errorLog, code, memories } = req.body as {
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

      const remoteMemories = await recallWorkspaceMemories(
        req,
        `${testName || ""} ${errorLog || ""} ${code || ""}`
      );
      const combinedMemories = mergeMemoryContext(remoteMemories, memories);
      const memoryContext = combinedMemories
        .map((m) => `- ${m.memId}: ${m.title} (${m.source || "Hindsight"}) — ${m.body}`)
        .join("\n");

      const prompt = [
        `Test Name: ${testName}`,
        `Language: ${language || "TypeScript"}`,
        `Target: ${target || "Integration / Webhook"}`,
        `Input Type: ${inputType || "Source code"}`,
        errorLog ? `Error Log / Stack Trace:\n${errorLog}` : "Error Log: None provided",
        `Code / Scenario:\n\`\`\`\n${code.slice(0, 6000)}\n\`\`\``,
        memoryContext ? `Hindsight Memories:\n${memoryContext}` : "",
        `Perform a static QA review of the submitted code/scenario. Identify potential defects, race conditions, and edge-case risks. Do not state that tests passed or failed and do not claim execution. Return an assessment of either No obvious issue or Potential issue, with a concise finding and a concrete one-to-three line code fix.`,
      ]
        .filter(Boolean)
        .join("\n\n");

      const interaction = await ai.interactions.create({
        model,
        system_instruction:
          "You are a senior QA & reliability engineer. Analyze code, error traces, and scenarios accurately. Do not claim that tests passed or failed and do not claim that code was executed. Assess only whether this static review identified a potential issue. Return assessment 'No obvious issue' when none is apparent, or 'Potential issue' when a risk or defect is identified, with the exact file/line, likely root cause, and a concise code fix.",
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

      const parsed = JSON.parse(interaction.output_text?.trim() || "{}");
      return res.json(parsed);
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

      const remoteMemories = await recallWorkspaceMemories(req, content);
      const combinedMemories = mergeMemoryContext(remoteMemories, memories);
      const memoryContext = combinedMemories
        .map((m) => `- ${m.memId}: ${m.title}. ${m.body}${m.fix ? ` Fix: ${m.fix}` : ""}`)
        .join("\n");

      const interaction = await ai.interactions.create({
        model,
        system_instruction:
          "You are an automated QA test architect. Generate 5 high-signal test cases covering Positive, Negative, Security, Boundary, and Edge Case categories, incorporating relevant Hindsight memories when applicable.",
        input: [
          `Input Source Type: ${sourceType || "Natural Language"}`,
          `Specification / Code:\n${content.slice(0, 6000)}`,
          memoryContext ? `Relevant Hindsight Memories from Previous Tasks:\n${memoryContext}` : "",
        ]
          .filter(Boolean)
          .join("\n\n"),
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              suiteName: { type: "string" },
              cases: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    title: { type: "string" },
                    expected: { type: "string" },
                    category: {
                      type: "string",
                      enum: ["Positive", "Negative", "Security", "Boundary", "Edge Case"],
                    },
                  },
                  required: ["title", "expected", "category"],
                },
              },
            },
            required: ["suiteName", "cases"],
          },
        },
      });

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

      const parsed = JSON.parse(interaction.output_text?.trim() || "{}");
      return res.json(parsed);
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

      const remoteMemories = await recallWorkspaceMemories(
        req,
        `${bugId || ""} ${title || ""} ${description || ""} ${relatedTest || ""}`
      );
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
