import { HindsightClient } from "@vectorize-io/hindsight-client";

let client;

export function getHindsightClient() {
  if (!process.env.HINDSIGHT_API_KEY) {
    const error = new Error("HINDSIGHT_API_KEY is not configured");
    error.status = 503;
    throw error;
  }

  if (!client) {
    client = new HindsightClient({
      baseUrl: process.env.HINDSIGHT_BASE_URL || "https://api.hindsight.ai",
      apiKey: process.env.HINDSIGHT_API_KEY
    });
  }

  return client;
}

export function getHindsightBankId() {
  return process.env.HINDSIGHT_BANK_ID || "autopilot-qa";
}
