import React, { useEffect, useRef, useState } from "react";
import { BookmarkCheck, Bot, Play, Sparkles, Terminal, Wand2 } from "lucide-react";
import { HindsightSuggestionCard } from "../components/HindsightSuggestionCard";
import { ShellLayout } from "../components/ShellLayout";
import { useWorkspace } from "../context/WorkspaceContext";
import { MISSING_BACKEND_CAPABILITIES } from "../utils/codeRunner";

type SourceTab = "Natural Language" | "Source Code" | "API Docs" | "Feature Spec";
type CaseCategory = "Positive" | "Negative" | "Security" | "Boundary" | "Edge Case";

interface GeneratedCase {
  id: string;
  title: string;
  expected: string;
  category: CaseCategory;
  selected: boolean;
}

const INITIAL_CASES: GeneratedCase[] = [
  {
    id: "gc-1",
    title: "Valid login with registered email & password",
    expected: "Expected: 200 OK, JWT issued, redirect to dashboard",
    category: "Positive",
    selected: true,
  },
  {
    id: "gc-2",
    title: "Reject login with incorrect password",
    expected: "Expected: 401 Unauthorized, generic error message",
    category: "Negative",
    selected: true,
  },
  {
    id: "gc-3",
    title: "Block SQL injection payload in email field",
    expected: "Expected: 400 Validation Error, parameterized query safe",
    category: "Security",
    selected: true,
  },
  {
    id: "gc-4",
    title: "Empty email or whitespace-only password",
    expected: "Expected: Client & server 422 field validation error",
    category: "Boundary",
    selected: true,
  },
  {
    id: "gc-5",
    title: "Trigger rate limit after 5 failed attempts",
    expected: "Expected: 429 Too Many Requests with Retry-After header",
    category: "Edge Case",
    selected: true,
  },
];

const SOURCE_TABS: SourceTab[] = ["Natural Language", "Source Code", "API Docs", "Feature Spec"];

function categoryBadgeClass(category: CaseCategory): string {
  switch (category) {
    case "Positive":
      return "border-success text-success";
    case "Negative":
      return "border-warning text-warning";
    case "Security":
      return "border-error text-error";
    case "Boundary":
      return "border-info text-info";
    case "Edge Case":
      return "border-secondary text-secondary";
  }
}

export function TestGeneratorPage() {
  const {
    addTestRun,
    activeProject,
    memories,
    navigate,
    incrementRetrieval,
    confirmSaveMemory,
    suggestSolutionForTask,
  } = useWorkspace();
  const runTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (runTimerRef.current) window.clearTimeout(runTimerRef.current);
    };
  }, []);

  const [activeTab, setActiveTab] = useState<SourceTab>("Natural Language");
  const [prompt, setPrompt] = useState(
    "Test whether a registered user can log in with the correct password and cannot log in with an incorrect password. Include rate-limiting and SQL injection checks."
  );
  const [suiteName, setSuiteName] = useState("Sample login suite");
  const [cases, setCases] = useState<GeneratedCase[]>(INITIAL_CASES);
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);

  const [activeStep, setActiveStep] = useState<number>(2);
  const [consoleStatus, setConsoleStatus] = useState<"Ready" | "Running" | "Completed" | "Error">(
    "Ready"
  );
  const [consoleOutput, setConsoleOutput] = useState<string>(
    `> Test Generator ready.\n> Click "Generate Test Cases" to call POST /api/ai/generate-tests.`
  );

  const [assistantBusy, setAssistantBusy] = useState(false);
  const [assistantReply, setAssistantReply] = useState<string>(
    "Select a prompt above or ask about root causes, flaky patterns, or Hindsight memories for the active test suite."
  );
  const [assistantError, setAssistantError] = useState<string | null>(null);
  const [customAssistantPrompt, setCustomAssistantPrompt] = useState("");
  const [confirmMsg, setConfirmMsg] = useState<string | null>(null);

  const handleGenerateCases = async () => {
    if (!prompt.trim() || generating) return;
    setGenerating(true);
    setGenError(null);
    setActiveStep(2);

    try {
      const resp = await fetch("/api/ai/generate-tests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceType: activeTab,
          content: prompt.trim(),
          memories: memories.slice(0, 5),
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data?.error || `Generation failed (HTTP ${resp.status})`);
      }

      const generated = Array.isArray(data.cases) ? data.cases : [];
      if (generated.length > 0) {
        setCases(
          generated.map(
            (c: { title: string; expected: string; category: CaseCategory }, idx: number) => ({
              id: `gen-${Date.now()}-${idx}`,
              title: c.title,
              expected: c.expected.startsWith("Expected:") ? c.expected : `Expected: ${c.expected}`,
              category: c.category || "Positive",
              selected: true,
            })
          )
        );
        setSuiteName(data.suiteName || "AI Generated Suite");
        setConsoleStatus("Ready");
        setConsoleOutput(
          `> Generated ${generated.length} test cases for "${data.suiteName || "AI Suite"}" via /api/ai/generate-tests.\n> Source type: ${activeTab}\n> Review cases and dispatch when backend runner is available.`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to generate test cases.";
      setGenError(`${msg} Synthesized a local draft spec template from your requirement below.`);

      const cleanTopic = prompt.trim().split(/[.!?\n]/)[0].slice(0, 48);
      const suggestion = suggestSolutionForTask(prompt);
      const matchedMem = suggestion?.matchedMemories[0]?.memory;
      if (matchedMem) {
        incrementRetrieval(cleanTopic, 1, [matchedMem.memId]);
      }
      const fallbackSuite = `${cleanTopic || "Specification"} Suite`;
      const fallbackCases: GeneratedCase[] = [
        {
          id: `gen-${Date.now()}-1`,
          title: `Valid execution path for ${cleanTopic || "target flow"}`,
          expected: "Expected: Nominal response 200 OK with expected payload state",
          category: "Positive",
          selected: true,
        },
        {
          id: `gen-${Date.now()}-2`,
          title: `Reject malformed or unauthorized input on ${activeTab}`,
          expected: "Expected: Explicit 400/401 error without partial state mutation",
          category: "Negative",
          selected: true,
        },
        {
          id: `gen-${Date.now()}-3`,
          title: matchedMem
            ? `Regression guard (${matchedMem.memId} · ${matchedMem.source}): ${matchedMem.title}`
            : "Sanitize untrusted input payloads & injection vectors",
          expected: matchedMem?.fix
            ? `Expected: Enforces "${matchedMem.fix}" cleanly`
            : "Expected: Parameterized handling blocks injection",
          category: "Security",
          selected: true,
        },
        {
          id: `gen-${Date.now()}-4`,
          title: "Handle empty, null, and zero-length boundary values",
          expected: "Expected: Deterministic 422 validation or safe fallback value",
          category: "Boundary",
          selected: true,
        },
        {
          id: `gen-${Date.now()}-5`,
          title: "Concurrent duplicate request & burst rate-limit check",
          expected: "Expected: Single atomic mutation; retries deduplicated or 429 throttled",
          category: "Edge Case",
          selected: true,
        },
      ];
      setSuiteName(fallbackSuite);
      setCases(fallbackCases);
      setConsoleStatus("Error");
      setConsoleOutput(
        `> Notice: ${msg}\n> Synthesized 5 draft test cases from "${cleanTopic}"${
          matchedMem ? ` + recalled ${matchedMem.memId} (${matchedMem.source}, ${matchedMem.date})` : ""
        }.`
      );
    } finally {
      setGenerating(false);
    }
  };

  const toggleCase = (id: string) => {
    setCases((prev) => prev.map((c) => (c.id === id ? { ...c, selected: !c.selected } : c)));
  };

  const handleRunSelected = () => {
    const selectedCases = cases.filter((c) => c.selected);
    if (selectedCases.length === 0) return;

    setActiveStep(3);
    setConsoleStatus("Error");
    const lines = [
      `> Suite queued: ${suiteName} (${selectedCases.length} selected cases)`,
      `> Blocked: Isolated backend runner endpoint (${MISSING_BACKEND_CAPABILITIES.testRunner.endpoint}) is not implemented yet.`,
      `> Action required: Implement ${MISSING_BACKEND_CAPABILITIES.testRunner.endpoint} on the backend to execute generated cases without faking pass results.`,
    ];
    setConsoleOutput(lines.join("\n"));

    addTestRun({
      name: suiteName,
      type: "Generated Suite",
      status: "Failed",
      duration: "0ms",
      issues: 1,
      summary: `Blocked: ${MISSING_BACKEND_CAPABILITIES.testRunner.endpoint} not implemented on backend.`,
      logs: lines,
    });
  };

  const handleConfirmSaveSuite = () => {
    const res = confirmSaveMemory({
      origin: "Test Generator",
      title: `Suite Spec: ${suiteName}`,
      body: `Generated ${cases.length} cases for ${activeTab}: ${prompt.trim().slice(0, 180)}`,
      category: "Testing patterns",
      source: `Test Generator · ${activeProject.name}`,
      verifiedByPassingRun: false,
    });
    setConfirmMsg(
      `${res.duplicate ? `Duplicate merged (${res.memory.memId}). ` : `Saved locally as ${res.memory.memId}. `}${
        res.backendError
      }`
    );
  };

  const handleAskAssistant = async (promptText: string) => {
    const clean = promptText.trim();
    if (!clean || assistantBusy) return;
    setAssistantBusy(true);
    setAssistantError(null);

    try {
      const resp = await fetch("/api/ai/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: `${clean}\n\nActive Suite: ${suiteName}\nRequirement: ${prompt}`,
          memories: memories.slice(0, 5),
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data?.error || `Assistant failed (${resp.status})`);
      }
      const recalledIds = Array.isArray(data.recalledIds) ? data.recalledIds : [];
      if (recalledIds.length > 0) {
        incrementRetrieval(clean.slice(0, 40), recalledIds.length, recalledIds);
      }
      setAssistantReply(data.reply || "Analysis completed.");
      setCustomAssistantPrompt("");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to reach AI Assistant.";
      setAssistantError(msg);
      const matched = suggestSolutionForTask(`${clean} ${prompt}`)?.matchedMemories[0]?.memory;
      if (matched) {
        incrementRetrieval(clean.slice(0, 40), 1, [matched.memId]);
      }
      setAssistantReply(
        matched
          ? `Hindsight insight (${matched.memId} · Source: ${matched.source} · Date: ${matched.date}): "${matched.title}". ${
              matched.fix || matched.body
            }`
          : `No direct Hindsight match found in ${activeProject.name} for "${clean}".`
      );
      setCustomAssistantPrompt("");
    } finally {
      setAssistantBusy(false);
    }
  };

  const workflowSteps = [
    { num: 1, label: "1. Requirement", dot: "bg-primary", border: "border-primary", page: null },
    { num: 2, label: "2. AI Generate", dot: "bg-secondary", border: "border-secondary", page: null },
    { num: 3, label: "3. Execute", dot: "bg-running", border: "border-running", page: null },
    { num: 4, label: "4. Root Cause", dot: "bg-info", border: "border-info", page: "bug-intelligence" as const },
    { num: 5, label: "5. Bug Report", dot: "bg-error", border: "border-error", page: "bug-reports" as const },
    { num: 6, label: "6. Hindsight", dot: "bg-success", border: "border-success", page: "memory-center" as const },
  ];

  const selectedCount = cases.filter((c) => c.selected).length;

  return (
    <ShellLayout breadcrumbLabel="Test Generator" searchPlaceholder="Search tests, suites, or memories...">
      <section className="flex flex-col md:flex-row md:items-center md:justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <h2 className="font-headline text-headline-lg text-on-surface">AI Test Case Generator</h2>
            <span className="inline-flex items-center gap-gutter-xs px-gutter-sm py-0.5 rounded-full bg-primary-container border border-primary text-on-primary-container">
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="font-label text-label-md">QA Intelligence Engine</span>
            </span>
          </div>
          <p className="font-body text-body-md text-text-secondary">
            Turn requirements, source code, or API docs into structured test suites via /api/ai/generate-tests.
          </p>
        </div>
      </section>

      <section aria-label="Unified AI QA Workflow" className="bg-surface-card border border-outline rounded-md p-gutter-md">
        <ol className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-gutter-sm">
          {workflowSteps.map((step) => {
            const highlighted = step.num <= activeStep;
            return (
              <li key={step.num}>
                <button
                  type="button"
                  onClick={() => {
                    if (step.page) navigate(step.page);
                    else setActiveStep(step.num);
                  }}
                  className={`w-full p-gutter-sm rounded flex items-center gap-gutter-xs border text-left transition-colors ${
                    highlighted
                      ? `bg-surface-elevated ${step.border} text-on-surface`
                      : "bg-surface-secondary border-outline text-text-secondary hover:text-on-surface"
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full shrink-0 ${step.dot}`} />
                  <span className="font-label text-label-md">{step.label}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-gutter-lg items-start">
        <div className="xl:col-span-7 flex flex-col gap-gutter-lg">
          <section className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
            <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
              <span className="font-title text-title-md text-on-surface">Input Source</span>
              <div className="flex flex-wrap items-center gap-gutter-xs" role="tablist">
                {SOURCE_TABS.map((tab) => {
                  const active = activeTab === tab;
                  return (
                    <button
                      key={tab}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setActiveTab(tab)}
                      className={`px-gutter-sm py-gutter-xs rounded transition-colors ${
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

            <textarea
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={`Enter ${activeTab.toLowerCase()} specification...`}
              className="w-full p-gutter-md rounded bg-surface border border-outline text-body-md text-on-surface focus:outline-none focus:border-primary focus-visible:ring-2 focus-visible:ring-primary"
            />

            {genError && (
              <p role="alert" className="font-body text-body-sm text-warning">
                AI Generator notice: {genError}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
              <button
                type="button"
                onClick={handleConfirmSaveSuite}
                className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded bg-surface-secondary border border-outline text-secondary hover:border-secondary font-label text-label-sm"
              >
                <BookmarkCheck className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Confirm &amp; Save Pattern</span>
              </button>

              <button
                type="button"
                onClick={() => void handleGenerateCases()}
                disabled={generating || !prompt.trim()}
                className="inline-flex items-center gap-gutter-sm px-gutter-md py-gutter-sm rounded bg-primary text-on-primary hover:opacity-90 disabled:opacity-60 transition-opacity duration-state-change"
              >
                <Wand2 className="w-4 h-4" aria-hidden="true" />
                <span className="font-label text-label-lg">
                  {generating ? "Generating..." : "Generate Test Cases"}
                </span>
              </button>
            </div>

            {confirmMsg && (
              <p role="status" className="font-mono text-mono-sm text-warning">
                {confirmMsg}
              </p>
            )}

            <HindsightSuggestionCard
              suggestion={suggestSolutionForTask(`${prompt} ${suiteName} ${customAssistantPrompt}`)}
              contextLabel="Hindsight Patterns & Solutions from Confirmed Tasks"
              applyLabel="Add Guard to Spec"
              onApplyFix={(fix) => {
                if (!prompt.includes(fix)) {
                  setPrompt((prev) => `${prev.trim()}\nVerify regression guard: ${fix}`);
                }
              }}
              onOpenMemoryCenter={() => navigate("memory-center")}
            />
          </section>

          <section className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
            <header className="flex flex-wrap items-center justify-between gap-gutter-sm pb-gutter-sm border-b border-outline">
              <div>
                <h3 className="font-title text-title-lg text-on-surface">
                  Generated Test Cases ({cases.length})
                </h3>
                <p className="font-body text-body-sm text-text-secondary">
                  {suiteName} — select cases to queue for backend execution
                </p>
              </div>
              <button
                type="button"
                disabled={selectedCount === 0}
                onClick={handleRunSelected}
                className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-secondary text-on-secondary hover:opacity-90 disabled:opacity-50 transition-opacity duration-state-change"
              >
                <Play className="w-4 h-4" aria-hidden="true" />
                <span className="font-label text-label-md">Queue Selected ({selectedCount})</span>
              </button>
            </header>

            <ul className="flex flex-col gap-gutter-sm">
              {cases.map((tc) => (
                <li
                  key={tc.id}
                  className="p-gutter-md rounded bg-surface-secondary border border-outline flex items-start justify-between gap-gutter-md"
                >
                  <label className="flex items-start gap-gutter-sm cursor-pointer">
                    <input
                      type="checkbox"
                      checked={tc.selected}
                      onChange={() => toggleCase(tc.id)}
                      className="mt-1 rounded bg-surface border-outline text-primary focus:ring-primary"
                    />
                    <span className="flex flex-col gap-gutter-xs">
                      <span className="font-title text-title-md text-on-surface">{tc.title}</span>
                      <span className="font-body text-body-sm text-text-secondary">{tc.expected}</span>
                    </span>
                  </label>
                  <span
                    className={`px-gutter-sm py-0.5 rounded-full bg-surface border shrink-0 ${categoryBadgeClass(
                      tc.category
                    )}`}
                  >
                    <span className="font-label text-label-md">{tc.category}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <div className="xl:col-span-5 flex flex-col gap-gutter-lg">
          <section className="bg-surface-card border border-outline rounded-md overflow-hidden flex flex-col">
            <header className="px-gutter-lg py-gutter-md bg-surface-secondary border-b border-outline flex items-center justify-between">
              <div className="flex items-center gap-gutter-sm">
                <Terminal className="w-4 h-4 text-secondary" aria-hidden="true" />
                <h3 className="font-title text-title-md text-on-surface">Execution Console</h3>
              </div>
              <span
                className={`font-mono text-mono-sm ${
                  consoleStatus === "Running"
                    ? "text-running"
                    : consoleStatus === "Error"
                    ? "text-error"
                    : "text-success"
                }`}
              >
                {consoleStatus}
              </span>
            </header>
            <pre className="p-gutter-md bg-surface font-mono text-mono-sm text-text-secondary leading-relaxed overflow-x-auto min-h-[200px] whitespace-pre-wrap">
              {consoleOutput}
            </pre>
          </section>

          <section className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
            <header className="flex items-center justify-between">
              <div className="flex items-center gap-gutter-sm">
                <Bot className="w-4 h-4 text-primary" aria-hidden="true" />
                <h3 className="font-title text-title-lg text-on-surface">AI QA Assistant</h3>
              </div>
              <span className="font-label text-label-md text-text-secondary">Context-Aware</span>
            </header>

            <div className="flex flex-wrap gap-gutter-xs">
              {[
                { label: "Why did this test fail?", prompt: "Why did the 401 refresh test fail?" },
                { label: "Find similar bugs", prompt: "Find similar bugs in Hindsight memory" },
                { label: "Suggest a fix", prompt: "Suggest a fix for rate-limit bypass" },
              ].map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  disabled={assistantBusy}
                  onClick={() => void handleAskAssistant(chip.prompt)}
                  className="px-gutter-sm py-gutter-xs rounded-full bg-surface-secondary border border-outline text-text-secondary hover:text-on-surface hover:border-primary transition-colors"
                >
                  <span className="font-label text-label-md">{chip.label}</span>
                </button>
              ))}
            </div>

            <div className="p-gutter-md rounded bg-surface-secondary border border-outline flex flex-col gap-gutter-xs">
              {assistantError && (
                <p className="font-mono text-mono-sm text-warning">AI Service: {assistantError}</p>
              )}
              <p className="font-body text-body-sm text-text-secondary whitespace-pre-wrap">
                {assistantBusy ? "Consulting AUTOPILOT QA Agent..." : assistantReply}
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleAskAssistant(customAssistantPrompt);
              }}
              className="flex items-center gap-gutter-xs"
            >
              <input
                type="text"
                value={customAssistantPrompt}
                onChange={(e) => setCustomAssistantPrompt(e.target.value)}
                placeholder="Ask about test coverage or edge cases..."
                className="flex-1 min-w-0 px-gutter-md py-gutter-xs rounded bg-surface-secondary border border-outline text-body-sm text-on-surface placeholder-text-muted focus:outline-none focus:border-primary"
              />
              <button
                type="submit"
                disabled={assistantBusy || !customAssistantPrompt.trim()}
                className="px-gutter-md py-gutter-xs rounded bg-primary text-on-primary font-label text-label-md hover:opacity-90 disabled:opacity-50"
              >
                Ask
              </button>
            </form>
          </section>
        </div>
      </div>
    </ShellLayout>
  );
}
