import Groq from "groq-sdk";

/**
 * Create the Groq SDK client only when an AI operation needs it.
 * The API server can still start before GROQ_API_KEY is configured.
 */
export function getGroqClient() {
  const apiKey = process.env.GROQ_API_KEY;

  if (!apiKey) {
    const error = new Error("GROQ_API_KEY is not configured");
    error.status = 503;
    throw error;
  }

  return new Groq({ apiKey });
}

export const GROQ_MODEL =
  process.env.GROQ_MODEL || "openai/gpt-oss-120b";
