import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  BookmarkCheck,
  Bot,
  Bug,
  CheckCircle2,
  Clock,
  Code2,
  Copy,
  Cpu,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Square,
  Unplug,
} from "lucide-react";
import { HindsightSuggestionCard } from "../components/HindsightSuggestionCard";
import { ShellLayout } from "../components/ShellLayout";
import { useWorkspace } from "../context/WorkspaceContext";
import { MemoryCategory } from "../types";
import { MISSING_BACKEND_CAPABILITIES } from "../utils/codeRunner";

type ExecutionPreviewState =
  | "Analyzed"
  | "PotentialIssues"
  | "Running"
  | "Empty"
  | "InvalidInput"
  | "Timeout"
  | "Disconnected";

type InputTabType =
  | "Source code"
  | "Test scenarios"
  | "Bug reproduction steps"
  | "Functional requirements";

interface AgentMessage {
  id: string;
  role: "user" | "agent" | "error";
  meta: string;
  text: string;
  suggestedFix?: string;
  category?: MemoryCategory;
  confirmedMemId?: string;
  confirmFeedback?: string;
}

interface FindingState {
  testId: string;
  findingTitle: string;
  fileLine: string;
  likelyCause: string;
  suggestedFix: string;
  matchedMemoryId: string;
  matchedMemoryTitle: string;
  matchedMemorySource: string;
  matchedMemoryDate: string;
  matchedMemoryVerified: boolean;
  matchReason: string;
  relevance: string;
}

const DEFAULT_CODE = `export async function handleStripeWebhook(req: Request, res: Response) {
  const sig = req.headers['stripe-signature'];
  const event = stripe.webhooks.constructEvent(req.rawBody, sig, process.env.WEBHOOK_SECRET);

  // Potential race: order status updated before idempotency lock is acquired
  const existing = await db.orders.findByEventId(event.id);
  if (!existing) {
    await db.orders.markPaid(event.data.object.id);
    await db.events.record(event.id);
  }
  return res.status(200).json({ received: true });
}`;

const DEFAULT_ERROR_LOG =
  "Error: Order ord_98412 already marked paid for event evt_3Qx9Lk2e (concurrent retry at src/webhooks/stripeHandler.ts:7)";

const STARTER_CODE = `function add(a: number, b: number): number {
  return a + b;
}`;

function hasCodeLinkedFix(source: string, fix: string): boolean {
  if (!source.trim() || !fix.trim()) return false;
  const ignored = new Set([
    "const", "let", "var", "function", "return", "async", "await", "new",
    "true", "false", "null", "undefined", "string", "number", "object",
    "array", "the", "and", "for", "with", "from", "that", "this", "when",
    "then", "else", "should", "could", "would", "issue", "code", "fix",
    "test", "tests", "line", "file", "potential", "possible", "error",
  ]);
  const tokenize = (value: string) =>
    (value.toLowerCase().match(/[a-z_$][a-z0-9_$]*/g) || [])
      .filter((token) => !ignored.has(token));
  const sourceTokens = new Set(tokenize(source));
  return tokenize(fix).some((token) => sourceTokens.has(token));
}

const EMPTY_FINDING: FindingState = {
  testId: "—", findingTitle: "No AI review yet", fileLine: "Not established",
  likelyCause: "Run an AI static review to see code-linked findings.", suggestedFix: "",
  matchedMemoryId: "NONE", matchedMemoryTitle: "No matched workspace memory",
  matchedMemorySource: "None", matchedMemoryDate: "—", matchedMemoryVerified: false,
  matchReason: "No review has been run.", relevance: "No relevance score",
};

const DEFAULT_FINDING: FindingState = {
  testId: "SAMPLE-ANALYSIS",
  findingTitle: "Sample AI Review · Concurrent Stripe webhook retry",
  fileLine: "src/webhooks/stripeHandler.ts:6–9",
  likelyCause:
    "Likely cause: Non-atomic check-then-act allows concurrent retries to call markPaid() twice before record(event.id) commits.",
  suggestedFix:
    "const locked = await redis.set(`webhook:${event.id}`, '1', 'NX', 'EX', 300); if (!locked) return res.status(200).json({ duplicate: true });",
  matchedMemoryId: "MEM-412",
  matchedMemoryTitle: "Enforce idempotency keys on Stripe webhook retries",
  matchedMemorySource: "QA-104 · TEST-209",
  matchedMemoryDate: "2026-12-14 14:22 UTC",
  matchedMemoryVerified: false,
  matchReason:
    "Concurrent Stripe webhook retry / duplicate event.id signature matches prior order-state race in QA-104.",
  relevance: "96% relevance",
};

const INPUT_TABS: InputTabType[] = [
  "Source code",
  "Test scenarios",
  "Bug reproduction steps",
  "Functional requirements",
];

const PREVIEW_STATES: Array<{
  id: ExecutionPreviewState;
  label: string;
  textClass: string;
}> = [
  { id: "Analyzed", label: "AI Review Complete", textClass: "text-success" },
  { id: "PotentialIssues", label: "Potential Issue", textClass: "text-warning" },
  { id: "Running", label: "Running", textClass: "text-running" },
  { id: "Empty", label: "Empty", textClass: "text-text-secondary" },
  { id: "InvalidInput", label: "Invalid Input", textClass: "text-warning" },
  { id: "Timeout", label: "Timeout", textClass: "text-warning" },
  { id: "Disconnected", label: "Backend Offline", textClass: "text-text-secondary" },
];

export function AiTestingPage() {
  const {
    memories,
    activeProject,
    confirmSaveMemory,
    addBug,
    settings,
    aiConfigured,
    backendReachable,
    navigate,
    incrementRetrieval,
    suggestSolutionForTask,
  } = useWorkspace();

  const [agentInput, setAgentInput] = useState("");
  const [includeEditorCode, setIncludeEditorCode] = useState(false);
  const [agentBusy, setAgentBusy] = useState(false);
  const [messages, setMessages] = useState<AgentMessage[]>([
    {
      id: "init-1",
      role: "agent",
      meta: aiConfigured ? "Groq Live Mode" : "Backend Notice",
      text: "Describe an engineering incident, include editor code, or query prior confirmed fixes. Submitted code is analyzed via existing backend APIs and never executed in the browser.",
    },
  ]);

  useEffect(() => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === "init-1"
          ? { ...m, meta: aiConfigured ? "Groq Live Mode" : "Backend Diagnostics Mode" }
          : m
      )
    );
  }, [aiConfigured]);

  // Test configuration & editor state
  const [testName, setTestName] = useState("Addition Function Unit Tests");
  const [language, setLanguage] = useState<string>(settings.defaultLanguage || "TypeScript");
  const [target, setTarget] = useState("Unit / Function");
  const [errorLog, setErrorLog] = useState("");
  const [inputType, setInputType] = useState<InputTabType>("Source code");
  const [code, setCode] = useState(STARTER_CODE);
  const [validationError, setValidationError] = useState<string | null>(null);

  // Execution & Results state
  const [execState, setExecState] = useState<ExecutionPreviewState>("Empty");
  const [durationLabel, setDurationLabel] = useState("2.45s");
  const [apiErrorDetail, setApiErrorDetail] = useState<string | null>(null);
  const [finding, setFinding] = useState<FindingState>(EMPTY_FINDING);
  const [copiedFix, setCopiedFix] = useState(false);
  const [draftedBugId, setDraftedBugId] = useState<string | null>(null);
  const [rememberNotice, setRememberNotice] = useState<{
    memId: string;
    duplicate: boolean;
    backendError: string;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const abortReasonRef = useRef<"timeout" | "user" | null>(null);
  const timerRef = useRef<number | null>(null);
  const timeoutRef = useRef<number | null>(null);

  const stopTimers = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (timeoutRef.current) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      stopTimers();
      abortRef.current?.abort();
    };
  }, []);

  const handleSendAgent = async (promptText: string) => {
    const clean = promptText.trim();
    if (!clean || agentBusy) return;

    const userMsg: AgentMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      meta: includeEditorCode && code.trim() ? "[with Editor Code]" : "Prompt",
      text: clean,
    };
    setMessages((prev) => [...prev, userMsg]);
    setAgentInput("");
    setAgentBusy(true);

    const wantsTestGeneration =
      /\b(generate|create|write|prepare)\b[\s\S]*\b(test cases?|test suite|tests?)\b/i.test(clean) ||
      /\b(test cases?|test suite)\b[\s\S]*\b(generate|create|write)\b/i.test(clean) ||
      (/\b(test|testing)\b/i.test(clean) &&
        /\b(page|form|login|sign[\s-]?in|authentication|endpoint|api|feature|workflow|flow)\b/i.test(clean) &&
        /\b(with|cover|include|valid|invalid|empty|expected|cases?)\b/i.test(clean));
    const endpoint = wantsTestGeneration ? "/api/ai/generate-tests" : "/api/ai/agent";

    try {
      const requestBody = wantsTestGeneration
        ? {
            sourceType: "Natural Language",
            projectId: activeProject.id,
            content: [clean, includeEditorCode && code.trim() ? `Editor code:\n${code}` : ""]
              .filter(Boolean)
              .join("\n\n"),
            memories: memories.slice(0, 5),
          }
        : {
            prompt: clean,
            projectId: activeProject.id,
            code: includeEditorCode ? code : undefined,
            memories: memories.slice(0, 5),
          };
      const resp = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data?.error || `${endpoint} returned HTTP ${resp.status}`);
      }

      if (wantsTestGeneration) {
        const cases = Array.isArray(data.cases) ? data.cases : [];
        if (cases.length === 0) {
          throw new Error("The test-generation endpoint returned no test cases. Please retry or check the Groq server response.");
        }
        const formattedCases = cases
          .map((testCase: { title?: string; expected?: string; category?: string }, index: number) =>
            `${index + 1}. [${testCase.category || "Test"}] ${testCase.title || "Untitled test"}\n   Expected: ${testCase.expected || "Not provided"}`
          )
          .join("\n\n");
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: "agent",
            meta: `Groq Test Generation · ${cases.length} cases`,
            text: `${data.suiteName || "Generated Test Suite"}\n\n${formattedCases}\n\nAI-generated suggestions only; no tests were executed.`,
            category: "Testing patterns",
          },
        ]);
        return;
      }

      const recalledIds = Array.isArray(data.recalledIds) ? data.recalledIds : [];
      if (recalledIds.length > 0) {
        incrementRetrieval(clean.slice(0, 48), recalledIds.length, recalledIds);
      }
      if (typeof data.reply !== "string" || !data.reply.trim()) {
        throw new Error("The AI agent returned an empty reply. No analysis was displayed.");
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "agent",
          meta:
            recalledIds.length > 0
              ? `Groq + Hindsight Recall · ${recalledIds.join(", ")}`
              : "Groq AI Analysis",
          text: data.reply,
          suggestedFix: data.suggestedFix,
          category: (data.category as MemoryCategory) || "Developer observations",
        },
      ]);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : `Failed to reach ${endpoint}.`;
      const suggestion = suggestSolutionForTask(`${clean} ${includeEditorCode ? code : ""}`);
      const top = suggestion?.matchedMemories[0]?.memory;

      if (top) {
        incrementRetrieval(clean.slice(0, 48), 1, [top.memId]);
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: "error",
          meta: top
            ? `Hindsight Local Recall · ${top.memId} · ${top.source} · ${top.date}`
            : "Backend AI Unavailable",
          text: top
            ? `${errMsg} Scoped Hindsight recall matched ${top.memId} (${top.source}, ${top.date}): "${top.title}". ${
                top.fix || top.body
              } `
            : `${errMsg} Groq analysis failed. No matching scoped local memory was found; Hindsight recall is available separately through the configured workspace endpoint.`,
          suggestedFix: top?.fix || top?.body,
          category: top?.category || "Developer observations",
        },
      ]);
    } finally {
      setAgentBusy(false);
    }
  };

  const handleConfirmAgentFix = async (
    msgId: string,
    fixText: string,
    category: MemoryCategory = "Developer observations"
  ) => {
    try {
      const res = await confirmSaveMemory({
        origin: "AI Testing Agent",
        title: fixText.slice(0, 68),
        body: fixText,
        category,
        fix: fixText,
        source: `AI Testing Agent · ${activeProject.name}`,
        verifiedByPassingRun: false,
      });
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId
            ? {
                ...m,
                confirmedMemId: res.memory.memId,
                confirmFeedback: res.duplicate
                  ? `Already saved to Hindsight as ${res.memory.memId}. ${res.backendError}`
                  : `Saved to Hindsight as ${res.memory.memId} (unverified). ${res.backendError}`,
              }
            : m
        )
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Hindsight retain failed.";
      setMessages((prev) =>
        prev.map((m) => m.id === msgId ? { ...m, confirmFeedback: message } : m)
      );
    }
  };

  const startDiagnosticRun = async () => {
    if (execState === "Running") return;

    if (!testName.trim() || !code.trim()) {
      setValidationError(
        "Invalid input: provide both a Test Name and non-empty source code or scenario before running."
      );
      setExecState("InvalidInput");
      setDurationLabel("—");
      setApiErrorDetail(null);
      return;
    }

    setValidationError(null);
    setApiErrorDetail(null);
    setDraftedBugId(null);
    setRememberNotice(null);
    setCopiedFix(false);
    setFinding(EMPTY_FINDING);
    setExecState("Running");
    setDurationLabel("0.1s");

    stopTimers();
    const startMs = Date.now();
    timerRef.current = window.setInterval(() => {
      const elapsed = ((Date.now() - startMs) / 1000).toFixed(1);
      setDurationLabel(`${elapsed}s`);
    }, 150);

    const controller = new AbortController();
    abortRef.current = controller;
    abortReasonRef.current = null;
    timeoutRef.current = window.setTimeout(() => {
      abortReasonRef.current = "timeout";
      controller.abort();
    }, 30000);

    try {
      const resp = await fetch("/api/ai/diagnose", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          testName: testName.trim(),
          projectId: activeProject.id,
          language,
          target,
          inputType,
          errorLog: errorLog.trim(),
          code,
          memories: memories.slice(0, 5),
        }),
      });
      const data = await resp.json().catch(() => ({}));
      stopTimers();
      const totalSec = ((Date.now() - startMs) / 1000).toFixed(2) + "s";
      setDurationLabel(totalSec);

      if (!resp.ok) {
        const msg = data?.error || `Backend returned HTTP ${resp.status}`;
        setApiErrorDetail(
          `${msg} The AI review service is unavailable. No code was executed and no test result was recorded.`
        );
        setExecState("Disconnected");
        return;
      }

      if (data.assessment !== "No obvious issue" && data.assessment !== "Potential issue") {
        throw new Error("The AI response did not contain a valid static-review assessment.");
      }
      const nextStatus: ExecutionPreviewState = data.assessment === "No obvious issue" ? "Analyzed" : "PotentialIssues";
      const aiMatchedNode = data.matchedMemoryId
        ? memories.find((memory) => memory.memId === data.matchedMemoryId)
        : undefined;
      if (aiMatchedNode) incrementRetrieval(testName.trim(), 1, [aiMatchedNode.memId]);
      const analysisId = "AI-ANALYSIS-" + Date.now();
      const suggestedFix =
        nextStatus === "PotentialIssues" && typeof data.suggestedFix === "string" &&
        hasCodeLinkedFix(code, data.suggestedFix)
          ? data.suggestedFix.trim()
          : "";
      setFinding({
        testId: analysisId,
        findingTitle: `${analysisId} · ${data.findingTitle || testName.trim()}`,
        fileLine: data.fileLine || `${target} (active editor)`,
        likelyCause: data.likelyCause || "Diagnostic complete.",
        suggestedFix,
        matchedMemoryId: aiMatchedNode?.memId || "NONE",
        matchedMemoryTitle: aiMatchedNode?.title || "No matched workspace memory",
        matchedMemorySource: aiMatchedNode?.source || "None",
        matchedMemoryDate: aiMatchedNode?.date || "—",
        matchedMemoryVerified: Boolean(aiMatchedNode?.verified),
        matchReason: data.matchReason || aiMatchedNode?.reason || "No workspace memory matched this review.",
        relevance: aiMatchedNode?.relevance ? `${aiMatchedNode.relevance} relevance` : "No relevance score",
      });

      setApiErrorDetail(
        `AI static review completed via /api/ai/diagnose in ${totalSec}. No code was executed and no test run was recorded. Automated execution requires ${MISSING_BACKEND_CAPABILITIES.testRunner.endpoint}.`
      );
      setExecState(nextStatus);
    } catch (err) {
      stopTimers();
      if (err instanceof DOMException && err.name === "AbortError") {
        if (abortReasonRef.current === "timeout") {
          setExecState("Timeout");
          setDurationLabel("30.00s");
          setApiErrorDetail("AI review request exceeded 30.00s and was aborted.");
        } else {
          setExecState("Empty");
          setDurationLabel("—");
          setApiErrorDetail("AI review stopped by developer. Adjust code or target and try again.");
        }
        return;
      }
      setDurationLabel("—");
      setApiErrorDetail(err instanceof Error ? err.message : "Failed to reach /api/ai/diagnose.");
      setExecState("Disconnected");
    } finally {
      abortRef.current = null;
      abortReasonRef.current = null;
    }
  };

  const handleStopRun = () => {
    if (execState !== "Running") return;
    abortReasonRef.current = "user";
    abortRef.current?.abort();
  };

  const handleCodeChange = (nextCode: string) => {
    if (abortRef.current) {
      abortReasonRef.current = "user";
      abortRef.current.abort();
    }
    setCode(nextCode);
    setFinding(EMPTY_FINDING);
    setExecState("Empty");
    setApiErrorDetail(null);
    setCopiedFix(false);
    setDraftedBugId(null);
    setRememberNotice(null);
    setDurationLabel("—");
  };

  const handleClear = () => {
    setTestName("");
    setErrorLog("");
    setCode("");
    setFinding(EMPTY_FINDING);
    setCopiedFix(false);
    setDraftedBugId(null);
    setRememberNotice(null);
    setValidationError(null);
    setApiErrorDetail(null);
    setExecState("Empty");
    setDurationLabel("—");
  };

  const handleRestoreSample = () => {
    setTestName("Checkout Stripe Webhook Validation");
    setErrorLog(DEFAULT_ERROR_LOG);
    setCode(DEFAULT_CODE);
    setFinding(DEFAULT_FINDING);
    setValidationError(null);
    setApiErrorDetail(null);
    setRememberNotice(null);
    setExecState("PotentialIssues");
    setDurationLabel("2.45s");
  };

  const handleCopySuggestion = () => {
    if (!finding.suggestedFix.trim()) return;
    try {
      navigator.clipboard?.writeText(finding.suggestedFix);
    } catch {
      // ignore clipboard errors
    }
    setCopiedFix(true);
    window.setTimeout(() => setCopiedFix(false), 1500);
  };

  const handleApplyFixToEditor = () => {
    if (!finding.suggestedFix.trim()) return;
    if (!code.includes(finding.suggestedFix)) {
      const updated = code.replace(
        "const existing = await db.orders.findByEventId(event.id);",
        `${finding.suggestedFix}\n  const existing = await db.orders.findByEventId(event.id);`
      );
      handleCodeChange(updated !== code ? updated : `${finding.suggestedFix}\n\n${code}`);
      setErrorLog("");
    }
  };

  const handleDraftBug = () => {
    if (execState !== "PotentialIssues") return;
    if (draftedBugId) {
      navigate("bug-detail", draftedBugId);
      return;
    }
    const created = addBug({
      title: testName.trim() || finding.findingTitle,
      description: `AI-suggested finding — not yet confirmed by execution. ${finding.likelyCause}`,
      severity: "Medium",
      status: "Open",
      priority: "P2",
      relatedTest: finding.testId,
      stepsToReproduce: [
        `Inspect ${finding.fileLine}`,
        errorLog ? `Trigger condition: ${errorLog}` : "Run an isolated test for the suspected behavior",
        "Observe defect reported by AI Testing Workspace",
      ],
      expectedResult: "Verify the suspected behavior with an isolated test runner; the AI review did not execute code.",
      actualResult: errorLog || finding.likelyCause,
      suggestedFix: finding.suggestedFix,
      linkedMemory: finding.matchedMemoryId !== "NONE" ? finding.matchedMemoryId : undefined,
    });
    setDraftedBugId(created.id);
  };

  const handleSaveFindingToHindsight = async () => {
    if (execState !== "PotentialIssues" || !finding.suggestedFix.trim()) return;
    try {
      const res = await confirmSaveMemory({
        origin: "AI Testing Diagnostics",
        title: `AI finding: ${testName.trim() || "Code review"}`,
        body: finding.likelyCause,
        category: "Developer observations",
        fix: finding.suggestedFix,
        source: `${finding.testId} · AI Static Review`,
        test: finding.testId,
        ...(draftedBugId ? { bug: draftedBugId } : {}),
        relevance: finding.relevance,
        verifiedByPassingRun: false,
      });
      setRememberNotice({
        memId: res.memory.memId,
        duplicate: res.duplicate,
        backendError: res.backendError,
      });
    } catch (error) {
      setRememberNotice({
        memId: "NOT-SAVED",
        duplicate: false,
        backendError: error instanceof Error ? error.message : "Hindsight retain failed. Nothing was saved.",
      });
    }
  };

  const statusMeta = (() => {
    switch (execState) {
      case "Analyzed":
        return {
          badgeText: "AI Review Complete",
          badgeClass: "bg-surface border-success text-success",
          icon: CheckCircle2,
          width: "100%",
          barClass: "bg-success",
          step: "Static AI review completed — actual tests are still required",
        };
      case "PotentialIssues":
        return {
          badgeText: "Potential Issue",
          badgeClass: "bg-surface border-warning text-warning",
          icon: AlertTriangle,
          width: "100%",
          barClass: "bg-warning",
          step: "AI review identified a possible issue — verify with actual tests",
        };
      case "Running":
        return {
          badgeText: "Running...",
          badgeClass: "bg-surface border-running text-running",
          icon: RefreshCw,
          width: "55%",
          barClass: "bg-running",
          step: "Submitting code for AI static review...",
        };
      case "Empty":
        return {
          badgeText: apiErrorDetail ? "Stopped" : "Not reviewed",
          badgeClass: "bg-surface-secondary border-outline text-text-secondary",
          icon: Clock,
          width: "0%",
          barClass: "bg-secondary",
          step: apiErrorDetail ? "AI review stopped" : "No AI review requested yet",
        };
      case "InvalidInput":
        return {
          badgeText: "Invalid Input",
          badgeClass: "bg-surface border-warning text-warning",
          icon: AlertTriangle,
          width: "0%",
          barClass: "bg-warning",
          step: "Missing Test Name or code/scenario input",
        };
      case "Timeout":
        return {
          badgeText: "Timeout",
          badgeClass: "bg-surface border-warning text-warning",
          icon: Clock,
          width: "100%",
          barClass: "bg-warning",
          step: "Request exceeded 30s limit and was aborted",
        };
      case "Disconnected":
        return {
          badgeText: "Backend Offline",
          badgeClass: "bg-surface border-warning text-warning",
          icon: Unplug,
          width: "100%",
          barClass: "bg-warning",
          step: "AI review service unavailable — no test run was created",
        };
    }
  })();

  const noticeContent = (() => {
    if (execState === "Running") {
      return {
        title: "Running AI code review...",
        desc: "Calling POST /api/ai/diagnose (30s timeout). This is static AI review only; submitted code is not executed. Click Stop Review to cancel.",
      };
    }
    if (execState === "Empty") {
      return {
        title: apiErrorDetail ? "AI Review Stopped" : "No AI Review Yet",
        desc:
          apiErrorDetail ||
          "Paste code, select language and test target, optionally add an error log, and click Run AI Review.",
      };
    }
    if (execState === "InvalidInput") {
      return {
        title: "Invalid Input",
        desc:
          validationError ||
          "Please provide both a Test Name and non-empty code or scenario before requesting AI review.",
      };
    }
    if (execState === "Timeout") {
      return {
        title: "AI Review Timeout (30.00s)",
        desc:
          apiErrorDetail ||
          "AI review did not finish within the 30s timeout window. Narrow the target and retry.",
      };
    }
    if (execState === "Disconnected") {
      return {
        title: "AI Review Service Unavailable",
        desc:
          apiErrorDetail ||
          "The AI review endpoint is unavailable. No code was executed; the isolated test runner is not implemented yet.",
      };
    }
    return null;
  })();

  const StatusIcon = statusMeta.icon;
  const lineCount = code ? code.split("\n").length : 0;

  return (
    <ShellLayout breadcrumbLabel="AI Testing" searchPlaceholder="Search tests, bugs, or memories...">
      {/* Workspace Header */}
      <section className="flex flex-col md:flex-row md:items-center md:justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <h2 className="font-headline text-headline-lg text-on-surface">AI Testing Workspace</h2>
            <span
              role="status"
              className={`inline-flex items-center gap-gutter-xs px-gutter-sm py-0.5 rounded-full bg-surface-card border ${
                aiConfigured ? "border-secondary text-secondary" : "border-warning text-warning"
              }`}
            >
              <Cpu className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="font-label text-label-md">
                {!backendReachable
                  ? "Backend Offline"
                  : aiConfigured
                  ? "Groq API Connected"
                  : "Groq Key Missing · Runner API Needed"}
              </span>
            </span>
          </div>
          <p className="font-body text-body-md text-text-secondary">
            Submit code for AI static review, inspect potential issues and suggested fixes, and save unverified observations to {activeProject.name} Hindsight memory.
          </p>
        </div>
      </section>

      {/* A. Previous Debugging Knowledge & AI Assistant */}
      <section
        aria-label="Previous debugging knowledge"
        className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md"
      >
        <header className="flex flex-col md:flex-row md:items-center md:justify-between gap-gutter-sm pb-gutter-md border-b border-outline">
          <div className="flex flex-col gap-gutter-xs">
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <h3 className="font-title text-title-lg text-on-surface">
                Previous Debugging Knowledge
              </h3>
              <span className="px-gutter-sm py-0.5 rounded-full bg-surface-secondary border border-outline text-secondary">
                <span className="font-mono text-mono-sm tabular-nums">
                  {memories.length} Scoped Memories ({activeProject.id})
                </span>
              </span>
            </div>
            <p className="font-body text-body-sm text-text-secondary">
              Only developer-confirmed fixes and observations are saved. Recalled items display Memory ID, source, date, and verification status.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-gutter-xs shrink-0">
            <button
              type="button"
              onClick={() =>
                void handleSendAgent(
                  "Investigate: Checkout webhook fails with duplicate order state under concurrent Stripe retries"
                )
              }
              className="px-gutter-sm py-gutter-xs rounded bg-surface-secondary border border-outline text-text-secondary hover:text-on-surface hover:border-secondary transition-colors"
            >
              <span className="font-label text-label-sm">Log Incident</span>
            </button>
            <button
              type="button"
              onClick={() =>
                void handleSendAgent("Ask: Why did payment callback race happen before and what fixed it?")
              }
              className="px-gutter-sm py-gutter-xs rounded bg-surface-secondary border border-outline text-text-secondary hover:text-on-surface hover:border-secondary transition-colors"
            >
              <span className="font-label text-label-sm">Ask Previous Fix</span>
            </button>
            <button
              type="button"
              onClick={() => void handleSendAgent("Generate tests for parallel JWT 401 refresh race")}
              className="px-gutter-sm py-gutter-xs rounded bg-surface-secondary border border-outline text-text-secondary hover:text-on-surface hover:border-secondary transition-colors"
            >
              <span className="font-label text-label-sm">Request Tests</span>
            </button>
          </div>
        </header>

        {/* Chat Transcript */}
        <div className="flex flex-col gap-gutter-sm p-gutter-md rounded bg-surface-secondary border border-outline max-h-80 overflow-y-auto">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`p-gutter-sm rounded border flex flex-col gap-gutter-xs ${
                msg.role === "user"
                  ? "bg-surface-elevated border-primary"
                  : msg.role === "error"
                  ? "bg-surface border-warning"
                  : "bg-surface border-outline"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                <span
                  className={`font-mono text-mono-sm flex items-center gap-1.5 ${
                    msg.role === "user"
                      ? "text-on-surface"
                      : msg.role === "error"
                      ? "text-warning"
                      : "text-secondary"
                  }`}
                >
                  {msg.role === "agent" && <Bot className="w-3.5 h-3.5" aria-hidden="true" />}
                  {msg.role === "user"
                    ? "DEVELOPER"
                    : msg.role === "error"
                    ? "AUTOPILOT AGENT · NOTICE"
                    : "AUTOPILOT AGENT"}
                </span>
                <span className="font-mono text-mono-sm text-text-secondary">{msg.meta}</span>
              </div>
              <p className="font-body text-body-sm text-on-surface whitespace-pre-wrap">{msg.text}</p>
              {msg.suggestedFix && (
                <div className="flex flex-col gap-1 pt-gutter-xs border-t border-outline">
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <span className="font-mono text-mono-sm text-text-secondary truncate">
                      Suggestion (Unverified): {msg.suggestedFix}
                    </span>
                    <button
                      type="button"
                      disabled={Boolean(msg.confirmedMemId)}
                      onClick={() => handleConfirmAgentFix(msg.id, msg.suggestedFix!, msg.category)}
                      className={`px-gutter-sm py-0.5 rounded border font-label text-label-sm shrink-0 ${
                        msg.confirmedMemId
                          ? "bg-surface-secondary border-outline text-text-muted cursor-default"
                          : "bg-surface-secondary border-outline text-secondary hover:border-secondary"
                      }`}
                    >
                      {msg.confirmedMemId
                        ? `Confirmed (${msg.confirmedMemId})`
                        : "Confirm & Save Note"}
                    </button>
                  </div>
                  {msg.confirmFeedback && (
                    <span className="font-mono text-mono-sm text-warning">{msg.confirmFeedback}</span>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Chat Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSendAgent(agentInput);
          }}
          className="flex flex-col sm:flex-row gap-gutter-sm items-stretch sm:items-center"
        >
          <input
            type="text"
            value={agentInput}
            onChange={(e) => setAgentInput(e.target.value)}
            placeholder="Describe an engineering problem, ask a question, or request tests..."
            className="flex-1 min-w-0 px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-sm text-on-surface placeholder-text-muted focus:outline-none focus:border-primary focus-visible:ring-2 focus-visible:ring-primary"
          />
          <div className="flex items-center gap-gutter-xs shrink-0">
            <button
              type="button"
              onClick={() => setIncludeEditorCode((v) => !v)}
              className={`inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-surface-secondary border transition-colors duration-state-change ${
                includeEditorCode
                  ? "border-secondary text-secondary"
                  : "border-outline text-text-secondary hover:text-on-surface"
              }`}
            >
              <Code2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="font-label text-label-md">Include Editor Code</span>
            </button>
            <button
              type="submit"
              disabled={agentBusy || !agentInput.trim()}
              className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary hover:opacity-90 disabled:opacity-50 transition-opacity duration-state-change"
            >
              <Send className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="font-label text-label-md">{agentBusy ? "Thinking..." : "Send to Agent"}</span>
            </button>
          </div>
        </form>

        <HindsightSuggestionCard
          suggestion={suggestSolutionForTask(`${agentInput} ${testName} ${errorLog} ${code.slice(0, 400)}`)}
          contextLabel="Live Hindsight Recall for Current Task"
          applyLabel="Apply to Editor"
          onApplyFix={(fix) => {
            if (fix.trim() && !code.includes(fix)) {
              handleCodeChange(`${fix}\n\n${code}`);
            }
          }}
          onOpenMemoryCenter={() => navigate("memory-center")}
        />
      </section>

      {/* Split Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-gutter-lg items-start">
        {/* Left Column: Test Configuration & Code Editor */}
        <section className="xl:col-span-7 bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-gutter-md">
            <label className="sm:col-span-2 flex flex-col gap-gutter-xs">
              <span className="font-label text-label-md text-on-surface">Test Name</span>
              <input
                type="text"
                value={testName}
                aria-invalid={Boolean(validationError) && !testName.trim()}
                onChange={(e) => {
                  setTestName(e.target.value);
                  if (validationError) setValidationError(null);
                }}
                placeholder="e.g. Auth JWT Refresh Suite"
                className="w-full px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-md text-on-surface placeholder-text-muted focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
              />
            </label>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-md text-on-surface">Language</span>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="w-full px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-md text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
              >
                <option value="TypeScript">TypeScript</option>
                <option value="JavaScript">JavaScript</option>
                <option value="Python">Python</option>
                <option value="Go">Go</option>
              </select>
            </label>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-md text-on-surface">Test Target</span>
              <select
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                className="w-full px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-md text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
              >
                <option value="Integration / Webhook">Integration / Webhook</option>
                <option value="Unit / Handler">Unit / Handler</option>
                <option value="API Endpoint">API Endpoint</option>
                <option value="E2E Flow">E2E Flow</option>
              </select>
            </label>
          </div>

          <label className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-on-surface">
              Error Log / Stack Trace (optional)
            </span>
            <textarea
              rows={2}
              spellCheck={false}
              value={errorLog}
              onChange={(e) => setErrorLog(e.target.value)}
              placeholder="Paste failing test output, HTTP status, or stack trace..."
              className="w-full px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline font-mono text-mono-sm text-on-surface placeholder-text-muted focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary resize-y"
            />
          </label>

          <div className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-on-surface">Test Input Type</span>
            <div className="flex flex-wrap items-center gap-gutter-xs" role="tablist">
              {INPUT_TABS.map((tab) => {
                const active = inputType === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setInputType(tab)}
                    className={`px-gutter-md py-gutter-xs rounded transition-colors duration-state-change ${
                      active
                        ? "bg-primary text-on-primary"
                        : "bg-surface-secondary border border-outline text-text-secondary hover:text-on-surface"
                    }`}
                  >
                    <span className="font-label text-label-md">{tab}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-gutter-xs">
            <div className="flex items-center justify-between">
              <span className="font-label text-label-md text-on-surface">Code / Scenario</span>
              <span className="font-mono text-mono-sm text-text-secondary">
                {inputType === "Source code" ? `${language} · Ctrl/Cmd+Enter to run` : `${inputType} · ${lineCount} lines`}
              </span>
            </div>
            <div className="rounded border border-outline bg-surface overflow-hidden">
              <div className="px-gutter-md py-gutter-xs bg-surface-secondary border-b border-outline flex items-center justify-between">
                <span className="font-mono text-mono-sm text-text-secondary truncate">
                  {testName || "Untitled Test"}
                </span>
                <span className="font-mono text-mono-sm text-secondary shrink-0">{lineCount} lines</span>
              </div>
              <textarea
                rows={10}
                spellCheck={false}
                aria-label="Code or scenario input"
                aria-invalid={Boolean(validationError) && !code.trim()}
                value={code}
                onChange={(e) => {
                  handleCodeChange(e.target.value);
                  if (validationError) setValidationError(null);
                }}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                    e.preventDefault();
                    void startDiagnosticRun();
                  }
                }}
                placeholder="Paste source code, scenario steps, or functional requirements..."
                className="w-full p-gutter-md bg-surface text-on-surface font-mono text-mono-md border-0 focus:ring-0 focus:outline-none resize-y"
              />
            </div>
            {validationError && (
              <p role="alert" className="text-body-sm text-error">
                {validationError}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-gutter-sm pt-gutter-sm border-t border-outline">
            <div className="flex items-center gap-gutter-xs">
              <button
                type="button"
                onClick={handleClear}
                className="inline-flex items-center gap-gutter-sm px-gutter-md py-gutter-sm rounded text-text-secondary hover:text-on-surface hover:bg-surface-elevated transition-colors duration-state-change"
              >
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
                <span className="font-label text-label-lg">Clear / Reset</span>
              </button>
              {(!code.trim() || !testName.trim()) && (
                <button
                  type="button"
                  onClick={handleRestoreSample}
                  className="px-gutter-sm py-gutter-xs rounded bg-surface-secondary border border-outline font-label text-label-md text-secondary hover:border-secondary"
                >
                  Load Stripe Sample
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => void startDiagnosticRun()}
              disabled={execState === "Running"}
              className="inline-flex items-center gap-gutter-sm px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary hover:opacity-90 disabled:opacity-60 transition-opacity duration-state-change"
            >
              <Play className="w-4 h-4" aria-hidden="true" />
              <span className="font-label text-label-lg">
                {execState === "Running" ? "Reviewing..." : "Run AI Review"}
              </span>
            </button>
          </div>
        </section>

        {/* Right Column: AI Review & Findings */}
        <section className="xl:col-span-5 flex flex-col gap-gutter-lg">
          {/* AI Review Status */}
          <article className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
            <header className="flex items-center justify-between gap-gutter-sm">
              <h3 className="font-title text-title-lg text-on-surface">AI Review Status</h3>
              <div className="flex items-center gap-gutter-xs">
                {execState === "Running" && (
                  <button
                    type="button"
                    onClick={handleStopRun}
                    className="inline-flex items-center gap-gutter-xs px-gutter-sm py-0.5 rounded bg-surface border border-error text-error hover:bg-surface-elevated transition-colors duration-state-change"
                  >
                    <Square className="w-3 h-3" aria-hidden="true" />
                    <span className="font-label text-label-sm">Stop Review</span>
                  </button>
                )}
                <span
                  className={`inline-flex items-center gap-gutter-xs px-gutter-sm py-0.5 rounded-full border ${statusMeta.badgeClass}`}
                >
                  <StatusIcon
                    className={`w-3.5 h-3.5 ${execState === "Running" ? "animate-spin" : ""}`}
                    aria-hidden="true"
                  />
                  <span className="font-label text-label-md">{statusMeta.badgeText}</span>
                </span>
              </div>
            </header>

            <div className="flex flex-col gap-gutter-xs">
              <div
                role="progressbar"
                aria-label="Test execution progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={
                  execState === "Empty" || execState === "InvalidInput"
                    ? 0
                    : execState === "Running"
                    ? 55
                    : 100
                }
                className="w-full h-2 rounded-full bg-surface-secondary overflow-hidden border border-outline"
              >
                <div
                  className={`h-full transition-all duration-surface-enter ${statusMeta.barClass}`}
                  style={{ width: statusMeta.width }}
                />
              </div>
              <div className="flex items-center justify-between gap-gutter-sm">
                <span className="font-body text-body-sm text-text-secondary">{statusMeta.step}</span>
                <span className="font-mono text-mono-sm text-text-secondary tabular-nums shrink-0">
                  {durationLabel}
                </span>
              </div>
            </div>

            {/* 7-State Selector Preview */}
            <div className="flex flex-wrap items-center gap-gutter-xs pt-gutter-sm border-t border-outline">
              <span className="font-label text-label-md text-text-secondary mr-gutter-xs">
                UI State Preview:
              </span>
              {PREVIEW_STATES.map((st) => {
                const active = execState === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => {
                      stopTimers();
                      setApiErrorDetail(null);
                      setExecState(st.id);
                      setDurationLabel(
                        st.id === "Analyzed"
                          ? "1.84s"
                          : st.id === "PotentialIssues"
                          ? "2.45s"
                          : st.id === "Running"
                          ? "0.4s"
                          : st.id === "Timeout"
                          ? "30.00s"
                          : "—"
                      );
                    }}
                    className={`px-gutter-sm py-0.5 rounded-full border transition-colors ${
                      active
                        ? `bg-surface border-current ${st.textClass}`
                        : `bg-surface-secondary border-outline ${st.textClass} opacity-80 hover:opacity-100`
                    }`}
                  >
                    <span className="font-label text-label-md">{st.label}</span>
                  </button>
                );
              })}
            </div>
          </article>

          {/* AI Review Findings */}
          <article className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
            <header className="flex items-center justify-between pb-gutter-sm border-b border-outline">
              <div>
                <h3 className="font-title text-title-lg text-on-surface">
                  AI Review Findings &amp; Suggested Fix
                </h3>
                <p className="font-body text-body-sm text-text-secondary">
                  AI static-review findings, unverified suggestions, and Hindsight metadata
                </p>
              </div>
            </header>

            {noticeContent ? (
              <div
                role="status"
                aria-live="polite"
                className="p-gutter-md rounded bg-surface-secondary border border-outline flex flex-col gap-gutter-sm"
              >
                <span className="font-title text-title-md text-on-surface">{noticeContent.title}</span>
                <p className="font-body text-body-sm text-text-secondary">{noticeContent.desc}</p>
                {execState === "Disconnected" && (
                  <div className="p-gutter-sm rounded bg-surface border border-outline font-mono text-mono-sm text-text-secondary flex flex-col gap-1">
                    <span className="text-secondary">Missing Backend Contracts:</span>
                    <span>• {MISSING_BACKEND_CAPABILITIES.testRunner.endpoint} (automated execution only)</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-gutter-md">
                {apiErrorDetail && (
                  <p className="font-mono text-mono-sm text-secondary px-gutter-sm py-gutter-xs rounded bg-surface-secondary border border-outline">
                    {apiErrorDetail}
                  </p>
                )}

                {/* Failing/Passing Finding */}
                <div className="p-gutter-md rounded bg-surface-secondary border border-outline flex flex-col gap-gutter-sm">
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <span className="font-title text-title-md text-on-surface">{finding.findingTitle}</span>
                    <span
                      className={`px-gutter-sm py-0.5 rounded-full bg-surface border shrink-0 ${
                        execState === "Analyzed"
                          ? "border-success text-success"
                          : "border-warning text-warning"
                      }`}
                    >
                      <span className="font-label text-label-md">
                        {execState === "Analyzed" ? "AI Review Complete" : "Potential Issue"}
                      </span>
                    </span>
                  </div>
                  <span className="font-mono text-mono-sm text-secondary">
                    File &amp; Line: {finding.fileLine}
                  </span>
                  <p className="font-body text-body-sm text-text-secondary">{finding.likelyCause}</p>
                  <div className="flex flex-wrap items-center justify-between gap-gutter-xs pt-gutter-xs border-t border-outline">
                    <span
                      className={`inline-flex items-center gap-1 font-mono text-mono-sm ${
                        execState === "Analyzed" ? "text-success" : "text-warning"
                      }`}
                    >
                      {execState === "Analyzed" ? (
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {execState === "Analyzed"
                          ? "AI review only — not execution verified"
                          : "Suggested Fix Unverified (rerun pass required)"}
                      </span>
                    </span>
                    {execState === "PotentialIssues" && (
                      <button
                        type="button"
                        onClick={handleDraftBug}
                        className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-surface-elevated border border-outline text-on-surface hover:border-secondary transition-colors duration-state-change"
                      >
                        <Bug className="w-3.5 h-3.5 text-error" aria-hidden="true" />
                        <span className="font-label text-label-md">
                          {draftedBugId ? `View ${draftedBugId} →` : "Draft Bug Report"}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Suggested Fix */}
                {finding.suggestedFix.trim() ? (
                <div className="p-gutter-md rounded bg-surface-elevated border border-secondary flex flex-col gap-gutter-sm">
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <span className="font-label text-label-md text-on-surface">
                      {execState === "Analyzed"
                        ? "Suggested Fix (Unverified)"
                        : "Suggested Fix (Unverified)"}
                    </span>
                    <div className="flex items-center gap-gutter-xs">
                      <button
                        type="button"
                        onClick={handleApplyFixToEditor}
                        className="px-gutter-sm py-0.5 rounded bg-surface border border-outline text-on-surface hover:border-primary font-label text-label-sm"
                      >
                        Apply to Editor
                      </button>
                      <button
                        type="button"
                        onClick={handleCopySuggestion}
                        className="inline-flex items-center gap-gutter-xs px-gutter-sm py-0.5 rounded bg-surface border border-outline text-secondary hover:border-secondary transition-colors duration-state-change"
                      >
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        <span className="font-label text-label-sm">
                          {copiedFix ? "Copied" : "Copy"}
                        </span>
                      </button>
                    </div>
                  </div>
                  <p className="font-mono text-mono-sm text-on-surface break-words">
                    {finding.suggestedFix}
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-gutter-sm pt-gutter-xs border-t border-outline">
                    <span className="font-body text-body-sm text-text-secondary">
                      Apply suggestion, then rerun tests to verify.
                    </span>
                    <button
                      type="button"
                      onClick={() => void startDiagnosticRun()}
                      className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-primary text-on-primary hover:opacity-90 transition-opacity duration-state-change"
                    >
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span className="font-label text-label-md">Run AI Review</span>
                    </button>
                  </div>
                </div>
                ) : (
                  <div role="status" className="p-gutter-md rounded bg-surface-secondary border border-outline">
                    <span className="font-label text-label-md text-on-surface">No suggested fix</span>
                    <p className="font-body text-body-sm text-text-secondary">
                      No code-linked suggested fix is available for this review.
                    </p>
                  </div>
                )}

                {/* Recalled Memory with ID, Source, Date & Verification badge */}
                <div className="p-gutter-md rounded bg-surface-elevated border border-primary flex flex-col gap-gutter-xs">
                  <div className="flex flex-wrap items-center justify-between gap-gutter-xs">
                    <span className="font-mono text-mono-sm text-secondary">
                      HINDSIGHT MEMORY · {finding.matchedMemoryId}
                    </span>
                    <div className="flex items-center gap-gutter-xs">
                      <span
                        className={`px-gutter-xs py-0.5 rounded-full border font-label text-label-sm ${
                          finding.matchedMemoryVerified
                            ? "bg-surface border-success text-success"
                            : "bg-surface border-warning text-warning"
                        }`}
                      >
                        {finding.matchedMemoryVerified ? "Verified Fix" : "Unverified"}
                      </span>
                      <span className="px-gutter-sm py-0.5 rounded-full bg-surface border border-success text-success">
                        <span className="font-mono text-mono-sm tabular-nums">{finding.relevance}</span>
                      </span>
                    </div>
                  </div>
                  <span className="font-title text-title-md text-on-surface">
                    {finding.matchedMemoryTitle}
                  </span>
                  <div className="flex flex-wrap items-center gap-gutter-sm font-mono text-mono-sm text-text-secondary">
                    <span>Source: {finding.matchedMemorySource}</span>
                    <span aria-hidden="true">·</span>
                    <span>Date: {finding.matchedMemoryDate}</span>
                  </div>
                  <span className="font-body text-body-sm text-secondary">
                    Match reason: {finding.matchReason}
                  </span>
                </div>

                {/* Save AI Finding to Hindsight */}
                {execState === "PotentialIssues" && finding.suggestedFix.trim() && (
                <div className="p-gutter-sm rounded bg-surface-secondary border border-outline flex flex-col gap-gutter-xs">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-sm">
                    <div className="flex flex-col gap-gutter-xs">
                      <span className="font-label text-label-md text-on-surface">
                        Save AI Finding to Hindsight
                      </span>
                      <span className="font-body text-body-sm text-text-secondary">
                        This AI finding is unverified and will be retained as a developer observation.
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={!finding.suggestedFix.trim() || (execState !== "Analyzed" && execState !== "PotentialIssues")}
                      onClick={handleSaveFindingToHindsight}
                      className={`inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded shrink-0 transition-opacity ${
                        finding.suggestedFix.trim() && (execState === "Analyzed" || execState === "PotentialIssues")
                          ? "bg-primary text-on-primary hover:opacity-90"
                          : "bg-surface-elevated border border-outline text-text-secondary opacity-60 cursor-not-allowed"
                      }`}
                    >
                      <BookmarkCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span className="font-label text-label-md">
                        {rememberNotice ? `Saved (${rememberNotice.memId})` : "Save AI Finding"}
                      </span>
                    </button>
                  </div>
                  {rememberNotice && (
                    <p role="status" className="font-mono text-mono-sm text-warning">
                      {rememberNotice.duplicate
                        ? `Duplicate retained in Hindsight (${rememberNotice.memId}). `
                        : `Saved to Hindsight (${rememberNotice.memId}). `}
                      {rememberNotice.backendError}
                    </p>
                  )}
                </div>
                )}
              </div>
            )}
          </article>
        </section>
      </div>
    </ShellLayout>
  );
}
