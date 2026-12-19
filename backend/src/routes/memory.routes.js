import express from "express";
import { createBoundedFixedWindowRateLimiter, createBoundedLruSet } from "../security/workspace-guards.js";
import crypto from "node:crypto";
import {
  getHindsightBankId,
  getHindsightClient
} from "../config/hindsight.js";

const router = express.Router();

function handleHindsightError(res, error) {
  console.error("Hindsight request failed:", {
    message: error?.message,
    status: error?.status || error?.statusCode,
    code: error?.code
  });

  const upstreamStatus = Number(error?.status || error?.statusCode);
  const knownStatuses = [400, 401, 402, 403, 404, 409, 422];
  const status = knownStatuses.includes(upstreamStatus)
    ? upstreamStatus
    : upstreamStatus === 503
      ? 503
      : 502;
  const safeMessages = {
    400: "Hindsight rejected the memory request. Check the query and memory details.",
    401: "Hindsight API authentication failed. Check the configured API key.",
    402: "Hindsight account quota or billing limit was reached.",
    403: "Hindsight denied access to this memory bank.",
    404: "The requested Hindsight bank or API resource was not found.",
    409: "The Hindsight bank already exists or conflicts with the requested operation.",
    422: "Hindsight could not validate the memory request.",
    503: "Hindsight is temporarily unavailable."
  };

  res.status(status).json({
    success: false,
    message: process.env.NODE_ENV === "production"
      ? (safeMessages[status] || "Could not complete the Hindsight request. Check backend logs.")
      : error?.message || "Hindsight request failed",
    code: typeof error?.code === "string" ? error.code : "HINDSIGHT_REQUEST_FAILED",
    upstreamStatus: Number.isFinite(upstreamStatus) ? upstreamStatus : null
  });
}

// This service uses one server-configured bank. Do not let clients select
// arbitrary bank IDs using request bodies.
function getBankId() {
  return getHindsightBankId();
}

// Bound the per-process readiness cache: project IDs are user-controlled inputs.
const scopedBanksReady = createBoundedLruSet(5_000);
// A single developer may make at most 60 workspace-memory operations per minute.
const workspaceOperationLimiter = createBoundedFixedWindowRateLimiter({
  limit: 60,
  windowMs: 60_000,
  maxKeys: 10_000
});

function requireInternalToken(req, res, next) {
  const expected = process.env.AUTOPILOT_INTERNAL_API_KEY || "";
  const supplied = req.get("x-autopilot-internal-key") || "";
  const expectedBuffer = Buffer.from(expected);
  const suppliedBuffer = Buffer.from(supplied);
  if (
    !expected ||
    expectedBuffer.length !== suppliedBuffer.length ||
    !crypto.timingSafeEqual(expectedBuffer, suppliedBuffer)
  ) {
    return res.status(401).json({ success: false, message: "Unauthorized internal request" });
  }
  next();
}

function getScopedBankId(userId, projectId) {
  const digest = crypto.createHash("sha256")
    .update(`${userId.trim()}::${projectId.trim()}`)
    .digest("hex")
    .slice(0, 32);
  return `autopilot-qa-${digest}`;
}

async function ensureScopedBank(bankId) {
  if (scopedBanksReady.has(bankId)) return;
  try {
    await getHindsightClient().createBank(bankId, {
      name: "AUTOPILOT QA Workspace",
      background: "Private long-term memory for one AUTOPILOT QA developer and project workspace."
    });
  } catch (error) {
    // A Render restart clears this process cache while the persistent Hindsight
    // bank remains. Treat an already-created bank as ready instead of failing
    // every subsequent retain/recall/reflect request.
    const status = Number(error?.status || error?.statusCode);
    const message = String(error?.message || "").toLowerCase();
    const alreadyExists = status === 409 || status === 422 ||
      message.includes("already exists") || message.includes("bank exists");
    if (!alreadyExists) throw error;
  }
  scopedBanksReady.add(bankId);
}

function enforceWorkspaceRequestLimit(scope, res) {
  if (workspaceOperationLimiter.allow(scope.userId)) return true;
  res.set("Retry-After", "60");
  res.status(429).json({
    success: false,
    message: "Too many workspace memory requests. Please retry shortly.",
    code: "RATE_LIMITED"
  });
  return false;
}

function validateWorkspaceScope(req, res) {
  const userId = typeof req.body?.userId === "string" ? req.body.userId.trim() : "";
  const projectId = typeof req.body?.projectId === "string" ? req.body.projectId.trim() : "";
  if (!userId || userId.length > 160 || !/^[a-zA-Z0-9_-]{1,80}$/.test(projectId)) {
    res.status(400).json({ success: false, message: "A valid user and project scope are required" });
    return null;
  }
  return { userId, projectId, bankId: getScopedBankId(userId, projectId) };
}

// Authenticated readiness check used by Memory Center. It verifies the Hindsight
// API key against the live API and ensures the developer/project bank exists.
router.post("/workspace/status", requireInternalToken, async (req, res) => {
  const scope = validateWorkspaceScope(req, res);
  if (!scope) return;
  try {
    const client = getHindsightClient();
    const version = await client.getVersion();
    await ensureScopedBank(scope.bankId);
    return res.status(200).json({
      success: true,
      status: "connected",
      message: "Hindsight API reachable; developer/project bank is ready.",
      bankId: scope.bankId,
      apiVersion: typeof version?.api_version === "string" ? version.api_version : null
    });
  } catch (error) {
    return handleHindsightError(res, error);
  }
});

// These workspace routes are server-to-server only. The frontend authenticates
// the developer session and supplies the immutable account ID from that session.
router.post("/workspace/retain", requireInternalToken, async (req, res) => {
  const scope = validateWorkspaceScope(req, res);
  if (!scope) return;
  if (!enforceWorkspaceRequestLimit(scope, res)) return;
  const { title, body, fix, category, source, test, bug, verified } = req.body || {};
  if (typeof body !== "string" || !body.trim() || body.length > 20000) {
    return res.status(400).json({ success: false, message: "A non-empty memory body (max 20000 characters) is required" });
  }
  const safeTitle = typeof title === "string" ? title.trim().slice(0, 160) : "Developer memory";
  const content = [
    `Title: ${safeTitle}`,
    `Observation: ${body.trim()}`,
    typeof fix === "string" && fix.trim() ? `Fix: ${fix.trim()}` : "",
    `Verification: ${verified === true ? "Developer marked verified after a passing run" : "Unverified observation"}`
  ].filter(Boolean).join("\n");
  try {
    await ensureScopedBank(scope.bankId);
    await getHindsightClient().retain(scope.bankId, content, {
      async: false,
      context: `AUTOPILOT QA developer workspace. Project: ${scope.projectId}. Source: ${typeof source === "string" ? source.slice(0, 160) : "Memory Center"}.`,
      metadata: {
        ownerId: scope.userId,
        projectId: scope.projectId,
        title: safeTitle,
        category: typeof category === "string" ? category.slice(0, 80) : "Developer observations",
        source: typeof source === "string" ? source.slice(0, 160) : "Memory Center",
        test: typeof test === "string" ? test.slice(0, 100) : "",
        bug: typeof bug === "string" ? bug.slice(0, 100) : "",
        verified: verified === true,
        retainedAt: new Date().toISOString()
      }
    });
    return res.status(200).json({ success: true, message: "Workspace memory retained in Hindsight", bankId: scope.bankId });
  } catch (error) {
    return handleHindsightError(res, error);
  }
});

router.post("/workspace/recall", requireInternalToken, async (req, res) => {
  const scope = validateWorkspaceScope(req, res);
  if (!scope) return;
  if (!enforceWorkspaceRequestLimit(scope, res)) return;
  const query = typeof req.body?.query === "string" ? req.body.query.trim() : "";
  if (!query) return res.status(400).json({ success: false, message: "query is required" });
  try {
    await ensureScopedBank(scope.bankId);
    const result = await getHindsightClient().recall(scope.bankId, query, { budget: "mid" });
    return res.json({
      success: true,
      bankId: scope.bankId,
      memories: Array.isArray(result?.results) ? result.results : []
    });
  } catch (error) {
    return handleHindsightError(res, error);
  }
});

router.post("/workspace/reflect", requireInternalToken, async (req, res) => {
  const scope = validateWorkspaceScope(req, res);
  if (!scope) return;
  if (!enforceWorkspaceRequestLimit(scope, res)) return;
  const query = typeof req.body?.query === "string" ? req.body.query.trim() : "";
  if (!query) return res.status(400).json({ success: false, message: "query is required" });
  try {
    await ensureScopedBank(scope.bankId);
    const result = await getHindsightClient().reflect(scope.bankId, query, {
      context: `Use only memories from developer workspace project ${scope.projectId}.`
    });
    return res.json({
      success: true,
      bankId: scope.bankId,
      answer: typeof result?.text === "string" ? result.text : "",
      basedOn: Array.isArray(result?.based_on) ? result.based_on : []
    });
  } catch (error) {
    return handleHindsightError(res, error);
  }
});

// Create or update the configured AUTOPILOT QA memory bank.
router.post("/bank", requireInternalToken, async (_req, res) => {
  const bankId = getBankId();

  try {
    const bank = await getHindsightClient().createBank(bankId, {
      name: "AUTOPILOT QA",
      background: "Long-term memory for website testing scenarios, test runs, defects, fixes, and regression history."
    });

    res.status(201).json({
      success: true,
      message: "Hindsight memory bank is ready",
      bank
    });
  } catch (error) {
    handleHindsightError(res, error);
  }
});

// Store a testing observation, execution result, or bug report.
router.post("/retain", requireInternalToken, async (req, res) => {
  const { content, context, metadata } = req.body || {};

  if (typeof content !== "string" || !content.trim()) {
    return res.status(400).json({
      success: false,
      message: "content must be a non-empty string"
    });
  }

  if (content.length > 20000) {
    return res.status(400).json({
      success: false,
      message: "content must not exceed 20000 characters"
    });
  }

  try {
    const options = { async: false };
    if (typeof context === "string" && context.trim()) {
      options.context = context.trim();
    }
    if (metadata && typeof metadata === "object" && !Array.isArray(metadata)) {
      options.metadata = metadata;
    }

    await getHindsightClient().retain(getBankId(), content.trim(), options);

    res.status(200).json({
      success: true,
      message: "Memory retained",
      bankId: getBankId()
    });
  } catch (error) {
    handleHindsightError(res, error);
  }
});

// Retrieve memories using the SDK's documented token-budget option.
router.post("/recall", requireInternalToken, async (req, res) => {
  const { query, maxTokens } = req.body || {};

  if (typeof query !== "string" || !query.trim()) {
    return res.status(400).json({
      success: false,
      message: "query must be a non-empty string"
    });
  }

  const options = {};
  if (maxTokens !== undefined) {
    if (!Number.isInteger(maxTokens) || maxTokens < 256 || maxTokens > 8192) {
      return res.status(400).json({
        success: false,
        message: "maxTokens must be an integer between 256 and 8192"
      });
    }
    options.maxTokens = maxTokens;
  }

  try {
    const result = await getHindsightClient().recall(
      getBankId(),
      query.trim(),
      options
    );

    res.status(200).json({
      success: true,
      bankId: getBankId(),
      memories: Array.isArray(result?.results) ? result.results : []
    });
  } catch (error) {
    handleHindsightError(res, error);
  }
});

// Ask Hindsight to synthesize an answer from the memory bank.
router.post("/reflect", requireInternalToken, async (req, res) => {
  const { query, context } = req.body || {};

  if (typeof query !== "string" || !query.trim()) {
    return res.status(400).json({
      success: false,
      message: "query must be a non-empty string"
    });
  }

  try {
    const options = {};
    if (typeof context === "string" && context.trim()) {
      options.context = context.trim();
    }

    const result = await getHindsightClient().reflect(
      getBankId(),
      query.trim(),
      options
    );

    res.status(200).json({
      success: true,
      bankId: getBankId(),
      answer: typeof result?.text === "string" ? result.text : "",
      basedOn: Array.isArray(result?.based_on) ? result.based_on : []
    });
  } catch (error) {
    handleHindsightError(res, error);
  }
});

export default router;
