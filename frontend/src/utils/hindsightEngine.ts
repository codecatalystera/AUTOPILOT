import { MemoryCategory, MemoryNode } from "../types";

export type TaskOrigin =
  | "Overview Code Runner"
  | "AI Testing Agent"
  | "AI Testing Diagnostics"
  | "Test Generator"
  | "Bug Report"
  | "Bug Intelligence RCA"
  | "Memory Center";

export interface ConfirmedTaskRecord {
  id: string;
  origin: TaskOrigin;
  title: string;
  queryText: string;
  outcome: "Passed" | "Failed" | "Logged" | "Resolved" | "Analyzed";
  solutionSummary: string;
  fixSnippet?: string;
  verified: boolean;
  category: MemoryCategory;
  memoryId: string;
  source: string;
  date: string;
  projectId: string;
  ownerEmail: string;
}

export interface HindsightMatchedMemory {
  memory: MemoryNode;
  score: number;
  matchedTerms: string[];
}

export interface HindsightTaskSuggestion {
  query: string;
  confidencePct: number;
  headline: string;
  summary: string;
  recommendedSteps: string[];
  suggestedFixCode?: string;
  matchedMemories: HindsightMatchedMemory[];
  relatedTasks: ConfirmedTaskRecord[];
}

const SYNONYMS: Record<string, string[]> = {
  payment: ["stripe", "checkout", "webhook", "order", "charge", "invoice"],
  stripe: ["payment", "webhook", "checkout", "idempotency", "event"],
  webhook: ["callback", "stripe", "retry", "duplicate", "idempotency", "setnx"],
  callback: ["webhook", "async", "retry"],
  duplicate: ["idempotency", "concurrency", "concurrent", "race", "setnx", "mutex"],
  race: ["concurrency", "concurrent", "mutex", "lock", "idempotency", "setnx"],
  concurrency: ["concurrent", "parallel", "race", "mutex", "lock", "burst"],
  auth: ["jwt", "token", "login", "401", "refresh", "session"],
  jwt: ["auth", "token", "refresh", "401", "mutex"],
  token: ["jwt", "auth", "refresh", "401"],
  "401": ["jwt", "auth", "token", "refresh", "unauthorized"],
  rate: ["limit", "limiter", "429", "burst", "throttle"],
  "429": ["rate", "limiter", "burst", "throttle"],
  burst: ["rate", "limiter", "429", "concurrent", "pool"],
  storage: ["localstorage", "sessionstorage", "safari", "sandbox", "securityerror"],
  safari: ["sandbox", "storage", "localstorage"],
  null: ["undefined", "empty", "boundary", "validation", "cart", "npe"],
  undefined: ["null", "empty", "boundary", "validation"],
  database: ["db", "pool", "sql", "release", "connection", "transaction"],
  pool: ["db", "connection", "exhaustion", "release", "finally"],
  login: ["auth", "password", "sql", "injection", "rate"],
  checkout: ["cart", "order", "stripe", "webhook", "payment"],
};

export function extractExpandedTerms(text: string): string[] {
  const raw = text
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length > 2);
  const expanded = new Set<string>(raw);
  for (const term of raw) {
    const extra = SYNONYMS[term];
    if (extra) {
      for (const s of extra) expanded.add(s);
    }
  }
  return Array.from(expanded);
}

export function scoreMemoryAgainstQuery(
  entry: MemoryNode,
  query: string
): { score: number; matchedTerms: string[] } {
  const rawTerms = query
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length > 2);
  if (rawTerms.length === 0) {
    return { score: 0, matchedTerms: [] };
  }

  const expanded = extractExpandedTerms(query);
  const hay = `${entry.memId} ${entry.title} ${entry.body} ${entry.category} ${entry.fix || ""} ${
    entry.reason
  } ${entry.source} ${entry.test} ${entry.bug}`.toLowerCase();

  const matchedTerms: string[] = [];
  let weightedHits = 0;

  for (const term of expanded) {
    if (hay.includes(term)) {
      matchedTerms.push(term);
      weightedHits += rawTerms.includes(term) ? 1.4 : 0.85;
    }
  }

  if (matchedTerms.length === 0) {
    return { score: 0, matchedTerms: [] };
  }

  const titleHay = `${entry.title} ${entry.fix || ""}`.toLowerCase();
  const titleBonus = rawTerms.some((t) => titleHay.includes(t)) ? 0.1 : 0;
  const categoryBonus = entry.verified || entry.category === "Successful fixes" ? 0.05 : 0;
  const denominator = Math.max(2.5, Math.min(expanded.length, 6));
  const rawScore = 0.56 + (weightedHits / denominator) * 0.34 + titleBonus + categoryBonus;

  return {
    score: Math.min(0.98, Math.max(0.55, rawScore)),
    matchedTerms: matchedTerms.slice(0, 6),
  };
}

export function normalizeTaskKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .slice(0, 80);
}

export function buildHindsightSuggestion(
  query: string,
  memories: MemoryNode[],
  confirmedTasks: ConfirmedTaskRecord[]
): HindsightTaskSuggestion | null {
  const clean = query.trim();
  if (!clean || (memories.length === 0 && confirmedTasks.length === 0)) return null;

  const scoredMemories = memories
    .map((memory) => {
      const { score, matchedTerms } = scoreMemoryAgainstQuery(memory, clean);
      return { memory, score, matchedTerms };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  const terms = extractExpandedTerms(clean);
  const relatedTasks = confirmedTasks
    .filter((task) => {
      const hay = `${task.title} ${task.queryText} ${task.solutionSummary} ${task.fixSnippet || ""}`.toLowerCase();
      return terms.some((t) => hay.includes(t));
    })
    .slice(0, 3);

  if (scoredMemories.length === 0 && relatedTasks.length === 0) {
    return null;
  }

  const topMatch = scoredMemories[0];
  const confidencePct = topMatch ? Math.round(topMatch.score * 100) : 78;

  const recommendedSteps: string[] = [];
  for (const item of scoredMemories) {
    const action = item.memory.fix || item.memory.body;
    const statusTag = item.memory.verified ? "Verified Fix" : "Suggested Pattern";
    recommendedSteps.push(
      `[${item.memory.memId} · ${item.memory.source} · ${item.memory.shortDate} · ${statusTag}] ${action}`
    );
  }
  for (const task of relatedTasks) {
    if (!scoredMemories.some((m) => m.memory.memId === task.memoryId)) {
      recommendedSteps.push(
        `[${task.memoryId} · ${task.source} · ${task.date}] ${task.solutionSummary}`
      );
    }
  }

  const suggestedFixCode =
    scoredMemories.find((m) => m.memory.fix)?.memory.fix ||
    relatedTasks.find((t) => t.fixSnippet)?.fixSnippet;

  const headline = topMatch
    ? `Recalled ${topMatch.memory.memId} (${confidencePct}% match): ${topMatch.memory.title}`
    : `Recalled from ${relatedTasks[0].source}: ${relatedTasks[0].title}`;

  const summary = topMatch ? topMatch.memory.body : relatedTasks[0].solutionSummary;

  return {
    query: clean.slice(0, 120),
    confidencePct,
    headline,
    summary,
    recommendedSteps: recommendedSteps.slice(0, 4),
    suggestedFixCode,
    matchedMemories: scoredMemories,
    relatedTasks,
  };
}
