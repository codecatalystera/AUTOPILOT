import express from "express";
import {
  getHindsightBankId,
  getHindsightClient
} from "../config/hindsight.js";

const router = express.Router();

function handleHindsightError(res, error) {
  console.error("Hindsight request failed:", error);

  const knownStatuses = [400, 401, 402, 403, 404];
  const status = knownStatuses.includes(error?.status)
    ? error.status
    : error?.status === 503
      ? 503
      : 502;

  res.status(status).json({
    success: false,
    message: process.env.NODE_ENV === "production"
      ? "Hindsight request failed"
      : error.message || "Hindsight request failed"
  });
}

// This service uses one server-configured bank. Do not let clients select
// arbitrary bank IDs using request bodies.
function getBankId() {
  return getHindsightBankId();
}

// Create or update the configured AUTOPILOT QA memory bank.
router.post("/bank", async (_req, res) => {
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
router.post("/retain", async (req, res) => {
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
router.post("/recall", async (req, res) => {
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
router.post("/reflect", async (req, res) => {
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
