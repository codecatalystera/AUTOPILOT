import test from "node:test";
import assert from "node:assert/strict";
import { enforceDiagnosisRelevance, type DiagnosisResult } from "./diagnosisValidation.ts";

const base: DiagnosisResult = {
  assessment: "Potential issue",
  testId: "diagnosis-1",
  findingTitle: "Webhook duplicate event handling",
  fileLine: "active editor",
  likelyCause: "Redis lock prevents duplicate webhook processing",
  suggestedFix: "Use redis.set for webhook event idempotency",
  matchedMemoryId: "",
  matchReason: "",
  issuesCount: 1,
};

test("suppresses a Redis webhook fix for an unrelated addition function", () => {
  const result = enforceDiagnosisRelevance("function add(a, b) { return a + b; }", base);
  assert.equal(result.assessment, "No obvious issue");
  assert.equal(result.suggestedFix, "");
  assert.equal(result.issuesCount, 0);
  assert.match(result.matchReason, /suppressed/i);
});

test("keeps a finding anchored to a submitted function identifier", () => {
  const result = enforceDiagnosisRelevance(
    "function add(a, b) { return a + b; }",
    { ...base, findingTitle: "add does not validate numeric inputs", likelyCause: "add accepts unexpected values", suggestedFix: "Validate inputs in add before returning" },
  );
  assert.equal(result.assessment, "Potential issue");
  assert.notEqual(result.suggestedFix, "");
});

test("does not invent a finding when the model provides no source-linked anchor", () => {
  const result = enforceDiagnosisRelevance("const total = price * quantity;", base);
  assert.equal(result.assessment, "No obvious issue");
  assert.equal(result.suggestedFix, "");
});
