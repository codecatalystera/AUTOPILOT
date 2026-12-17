import express from "express";
import {
  getHindsightBankId,
  getHindsightClient
} from "../config/hindsight.js";

const router = express.Router();

function getBankId(req) {
  return typeof req.body?.bankId === "string" && req.body.bankId.trim()
    ? req.body.bankId.trim()
    : getHindsightBankId();
}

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

// Create the AUTOPILOT QA memory bank once before using retain/recall/reflect.
router.post("/bank", async (req, res) => {
  const bankId = getBankId(req);

  try {
    const bank = await getHindsightClient().createBank(bankId, {
      name: "AUTOPILOT QA",
      background: "Long-term memory for website testing scenarios, test runs, defects, fixes, and regression history."
    });

    res.status(201).json({
      success: true,
      message: "Hindsight memory bank created",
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

  try {
    const options = { async: false };
    if (typeof context === "string" && context.trim()) {
      options.context = context.trim();
    }
    if (metadata && typeof metadata === "object" && !Array.isArray(metadata)) {
      options.metadata = metadata;
    }

    await getHindsightClient().retain(getBankId(req), content.trim(), options);

    res.status(200).json({
      success: true,
      message: "Memory retained",
      bankId: getBankId(req)
    });
  } catch (error) {
    handleHindsightError(res, error);
  }
});

// Retrieve memories relevant to a testing question.
router.post("/recall", async (req, res) => {
  const { query, limit } = req.body || {};

  if (typeof query !== "string" || !query.trim()) {
    return res.status(400).json({
      success: false,
      message: "query must be a non-empty string"
    });
  }

  try {
    const options = {};
    if (Number.isInteger(limit)) {
      options.limit = Math.min(Math.max(limit, 1), 20);
    }

    const result = await getHindsightClient().recall(
      getBankId(req),
      query.trim(),
      options
    );

    res.status(200).json({
      success: true,
      bankId: getBankId(req),
      memories: result.results || []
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
      getBankId(req),
      query.trim(),
      options
    );

    res.status(200).json({
      success: true,
      bankId: getBankId(req),
      answer: result.text,
      basedOn: result.based_on || []
    });
  } catch (error) {
    handleHindsightError(res, error);
  }
});

export default router;
