const STOP_WORDS = new Set([
  "const", "let", "var", "function", "return", "async", "await", "new",
  "true", "false", "null", "undefined", "string", "number", "object",
  "array", "the", "and", "for", "with", "from", "that", "this", "when",
  "then", "else", "should", "could", "would", "issue", "code", "fix",
  "test", "tests", "line", "file", "potential", "possible", "error",
]);

function tokens(value: string): Set<string> {
  return new Set(
    (value.toLowerCase().match(/[a-z_$][a-z0-9_$]{1,}/g) || [])
      .filter((token) => !STOP_WORDS.has(token)),
  );
}

export type DiagnosisResult = {
  assessment: "No obvious issue" | "Potential issue";
  testId: string;
  findingTitle: string;
  fileLine: string;
  likelyCause: string;
  suggestedFix: string;
  matchedMemoryId: string;
  matchReason: string;
  issuesCount: number;
};

/**
 * A suggested fix must refer to at least one meaningful identifier/concept
 * present in the submitted source. Otherwise fail closed rather than showing
 * an unrelated hallucinated fix as actionable.
 */
export function enforceDiagnosisRelevance(
  source: string,
  result: DiagnosisResult,
): DiagnosisResult {
  const sourceTokens = tokens(source);
  const resultTokens = tokens([
    result.findingTitle,
    result.likelyCause,
    result.suggestedFix,
  ].join(" "));
  const hasCodeAnchor = [...resultTokens].some((token) => sourceTokens.has(token));

  if (hasCodeAnchor || sourceTokens.size === 0) return result;

  return {
    ...result,
    assessment: "No obvious issue",
    findingTitle: "No code-linked issue could be substantiated",
    fileLine: "Not established",
    likelyCause: "The model returned a finding without a verifiable connection to identifiers or concepts in the submitted input.",
    suggestedFix: "",
    issuesCount: 0,
    matchedMemoryId: "",
    matchReason: "Unrelated finding suppressed by relevance validation.",
  };
}
