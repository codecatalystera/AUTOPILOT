import { Fragment, useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BookmarkCheck,
  Brain,
  Bug,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Code2,
  FlaskConical,
  Info,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Square,
  Terminal,
  TrendingUp,
  Unplug,
  XCircle,
} from "lucide-react";
import { HindsightSuggestionCard } from "../components/HindsightSuggestionCard";
import { ShellLayout } from "../components/ShellLayout";
import {
  bugStatusBadgeClass,
  severityBadgeClass,
  useWorkspace,
} from "../context/WorkspaceContext";
import { WEEKLY_EXECUTION_ACTIVITY } from "../data/seedData";
import { TestStatus } from "../types";
import {
  CODE_TEST_PRESETS,
  CodePreset,
  MISSING_BACKEND_CAPABILITIES,
} from "../utils/codeRunner";

type OverviewState = "ready" | "loading" | "disconnected" | "empty" | "error";
type RunnerState =
  | "Idle"
  | "Loading"
  | "Passed"
  | "Failed"
  | "Timeout"
  | "InvalidInput"
  | "BackendOffline";
type RunFilter = "All" | TestStatus;

interface DiagnosisResult {
  status: "Passed" | "Failed";
  fileLine: string;
  likelyCause: string;
  suggestedFix: string;
  matchedMemoryId?: string;
  logs: string[];
  verifiedByRunner: boolean;
}

const STATE_COPY: Record<
  Exclude<OverviewState, "ready">,
  { title: string; desc: string }
> = {
  loading: {
    title: "Loading Workspace Telemetry...",
    desc: "Fetching project-scoped test runs, bugs, and confirmed Hindsight memory entries.",
  },
  disconnected: {
    title: "Backend Services Offline / Incomplete",
    desc: "Isolated backend code runner and Hindsight persistence endpoints are not connected. No submitted code is ever executed in the browser.",
  },
  empty: {
    title: "No Test Executions Yet",
    desc: "Submit code and target settings below to run diagnostics against existing backend APIs.",
  },
  error: {
    title: "Backend Runner Unavailable (503)",
    desc: "Unable to reach the backend test runner endpoint. Review required backend contracts or return to Overview.",
  },
};

export function OverviewPage() {
  const {
    navigate,
    globalSearch,
    activeProject,
    currentUser,
    testRuns,
    addTestRun,
    updateTestRun,
    bugs,
    addBug,
    openBugsCount,
    totalMemoryCount,
    memories,
    confirmSaveMemory,
    suggestSolutionForTask,
    incrementRetrieval,
    activities,
    aiConfigured,
    backendReachable,
  } = useWorkspace();

  const [viewState, setViewState] = useState<OverviewState>("ready");
  const [hoveredDay, setHoveredDay] = useState<string | null>(null);
  const [runFilter, setRunFilter] = useState<RunFilter>("All");
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);

  // Code submission & test runner state
  const initialPreset = CODE_TEST_PRESETS[0];
  const [selectedPresetId, setSelectedPresetId] = useState<string>(initialPreset.id);
  const [testName, setTestName] = useState<string>(initialPreset.testName);
  const [language, setLanguage] = useState<CodePreset["language"]>(initialPreset.language);
  const [target, setTarget] = useState<CodePreset["target"]>(initialPreset.target);
  const [errorLog, setErrorLog] = useState<string>(initialPreset.errorLog);
  const [code, setCode] = useState<string>(initialPreset.code);
  const [runnerState, setRunnerState] = useState<RunnerState>("Idle");
  const [validationMessage, setValidationMessage] = useState<string | null>(null);
  const [runnerStatusDetail, setRunnerStatusDetail] = useState<string | null>(null);
  const [liveElapsedMs, setLiveElapsedMs] = useState<number>(0);
  const [lastDiagnosis, setLastDiagnosis] = useState<DiagnosisResult | null>(null);
  const [lastRunId, setLastRunId] = useState<string | null>(null);
  const [lastLoggedBugId, setLastLoggedBugId] = useState<string | null>(null);
  const [memoryConfirmNotice, setMemoryConfirmNotice] = useState<{
    memId: string;
    duplicate: boolean;
    backendError: string;
  } | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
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
      abortControllerRef.current?.abort();
    };
  }, []);

  // Dynamic QA Metrics derived from scoped workspace runs & bugs
  const isDemoWorkspace =
    ["dhanraj@codecatalyst.dev", "codecatalystera@gmail.com"].includes(currentUser.email.toLowerCase()) &&
    activeProject.id === "proj-core";
  const passedInList = testRuns.filter((r) => r.status === "Passed").length;
  const failedInList = testRuns.filter((r) => r.status === "Failed").length;
  const activeRunsCount = testRuns.filter((r) => r.status === "Running").length;

  // Report only records in this workspace. Demo records are explicitly labeled below.
  const totalTests = testRuns.length;
  const testsPassed = passedInList;
  const testsFailed = failedInList;
  const completedTotal = Math.max(1, testsPassed + testsFailed);
  const successRate =
    testsPassed + testsFailed === 0
      ? "0.0"
      : ((testsPassed / completedTotal) * 100).toFixed(1);
  const failureRate =
    testsPassed + testsFailed === 0
      ? "0.0"
      : ((testsFailed / completedTotal) * 100).toFixed(1);
  const totalBugs = bugs.length;
  const criticalBugs = bugs.filter((b) => b.severity === "Critical").length;
  const activeBugsList = bugs.filter(
    (b) => b.status === "Open" || b.status === "In Progress" || b.status === "Reopened"
  );

  const query = globalSearch.trim().toLowerCase();
  const liveHindsightSuggestion = suggestSolutionForTask(
    `${testName} ${errorLog} ${lastDiagnosis?.likelyCause || ""} ${code.slice(0, 600)}`
  );

  const visibleRuns = testRuns
    .filter((r) => (runFilter === "All" ? true : r.status === runFilter))
    .filter((r) =>
      !query ? true : `${r.name} ${r.type} ${r.status} ${r.id}`.toLowerCase().includes(query)
    )
    .slice(0, 6);

  const visibleBugs = bugs
    .filter((b) =>
      !query
        ? true
        : `${b.id} ${b.title} ${b.severity} ${b.status} ${b.relatedTest}`
            .toLowerCase()
            .includes(query)
    )
    .slice(0, 4);

  const donutCircumference = 301.59;
  const passArc = (testsPassed / completedTotal) * donutCircumference;
  const failArc = (testsFailed / completedTotal) * donutCircumference;

  const handleSelectPreset = (presetId: string) => {
    const preset = CODE_TEST_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setSelectedPresetId(preset.id);
    setTestName(preset.testName);
    setLanguage(preset.language);
    setTarget(preset.target);
    setErrorLog(preset.errorLog);
    setCode(preset.code);
    setRunnerState("Idle");
    setValidationMessage(null);
    setRunnerStatusDetail(null);
    setLastDiagnosis(null);
    setLastLoggedBugId(null);
    setMemoryConfirmNotice(null);
  };

  const handleStopExecution = () => {
    if (runnerState !== "Loading") return;
    abortReasonRef.current = "user";
    abortControllerRef.current?.abort();
  };

  const handleSubmitCodeTest = async () => {
    if (runnerState === "Loading") return;

    const cleanName = testName.trim();
    const cleanCode = code.trim();
    if (!cleanName || !cleanCode) {
      setValidationMessage(
        !cleanName && !cleanCode
          ? "Provide both a Test Name and source code or scenario before running."
          : !cleanName
          ? "Test Name is required before submitting."
          : "Source code or test scenario cannot be empty."
      );
      setRunnerState("InvalidInput");
      setRunnerStatusDetail("Invalid input rejected before backend dispatch.");
      return;
    }

    setValidationMessage(null);
    setRunnerStatusDetail(null);
    setLastLoggedBugId(null);
    setMemoryConfirmNotice(null);
    setLastDiagnosis(null);
    setRunnerState("Loading");
    setLiveElapsedMs(0);

    const activeRun = addTestRun({
      name: cleanName,
      type: "Source Code",
      status: "Running",
      duration: "Running...",
      issues: 0,
      summary: `Submitted ${language} (${target}) to backend /api/ai/diagnose (no in-browser execution)...`,
      logs: [
        `> Project Scope: ${activeProject.id} (${currentUser.email})`,
        `> Target: ${language} · ${target}`,
        "> Dispatching to existing backend diagnostic API (/api/ai/diagnose)...",
      ],
    });
    setLastRunId(activeRun.id);
    setExpandedRunId(activeRun.id);

    const started = performance.now();
    stopTimers();
    timerRef.current = window.setInterval(() => {
      setLiveElapsedMs(Math.round(performance.now() - started));
    }, 100);

    const controller = new AbortController();
    abortControllerRef.current = controller;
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
          testName: cleanName,
          language,
          target,
          inputType: "Source code",
          errorLog: errorLog.trim(),
          code,
          memories: memories.slice(0, 5),
        }),
      });
      const data = await resp.json().catch(() => ({}));
      stopTimers();
      const totalMs = Math.max(1, Math.round(performance.now() - started));
      setLiveElapsedMs(totalMs);
      const durationFormatted =
        totalMs < 1000 ? `${totalMs}ms` : `${(totalMs / 1000).toFixed(2)}s`;

      if (!resp.ok) {
        const reason =
          data?.error ||
          `Backend endpoint /api/ai/diagnose returned HTTP ${resp.status}.`;
        setRunnerState("BackendOffline");
        setRunnerStatusDetail(
          `${reason} Isolated server test runner endpoint (${MISSING_BACKEND_CAPABILITIES.testRunner.endpoint}) is not provided in this backend yet.`
        );
        updateTestRun(
          activeRun.id,
          {
            status: "Failed",
            duration: durationFormatted,
            issues: 1,
            summary: `Blocked: ${reason}`,
            logs: [
              `> HTTP ${resp.status} from /api/ai/diagnose`,
              `> Error: ${reason}`,
              `> Missing Runner Contract: ${MISSING_BACKEND_CAPABILITIES.testRunner.endpoint}`,
              "> Notice: Submitted code was NOT executed in browser.",
            ],
          },
          true
        );
        return;
      }

      if (data.matchedMemoryId) {
        incrementRetrieval(cleanName, 1, [data.matchedMemoryId]);
      }

      const diagStatus: "Passed" | "Failed" = data.status === "Passed" ? "Passed" : "Failed";
      const fileLineRef = data.fileLine || `${target} (active editor)`;
      const likelyCauseText = data.likelyCause || "Diagnostic analysis completed.";
      const fixText =
        data.suggestedFix || "Review failing branch and rerun via backend isolated test runner.";

      const resultLogs = [
        `> Endpoint: POST /api/ai/diagnose (${durationFormatted})`,
        `> File & Line: ${fileLineRef}`,
        `> Analysis Status: ${diagStatus} (AI diagnostic review — isolated runner verification pending)`,
        `> Cause: ${likelyCauseText}`,
      ];

      setLastDiagnosis({
        status: diagStatus,
        fileLine: fileLineRef,
        likelyCause: likelyCauseText,
        suggestedFix: fixText,
        matchedMemoryId: data.matchedMemoryId,
        logs: resultLogs,
        verifiedByRunner: false,
      });
      setRunnerState(diagStatus);
      setRunnerStatusDetail(
        `Diagnosed via /api/ai/diagnose in ${durationFormatted}. Automated container execution requires ${MISSING_BACKEND_CAPABILITIES.testRunner.endpoint}.`
      );

      updateTestRun(
        activeRun.id,
        {
          status: diagStatus,
          duration: durationFormatted,
          issues: diagStatus === "Passed" ? 0 : Math.max(1, Number(data.issuesCount) || 1),
          summary: `${fileLineRef}: ${likelyCauseText}`,
          logs: resultLogs,
        },
        true
      );
    } catch (err) {
      stopTimers();
      const totalMs = Math.max(1, Math.round(performance.now() - started));
      setLiveElapsedMs(totalMs);
      const durationFormatted = `${(totalMs / 1000).toFixed(2)}s`;

      if (err instanceof DOMException && err.name === "AbortError") {
        if (abortReasonRef.current === "timeout") {
          setRunnerState("Timeout");
          setRunnerStatusDetail("Request timed out after 30.0s before backend responded.");
          updateTestRun(
            activeRun.id,
            {
              status: "Failed",
              duration: "30.00s",
              issues: 1,
              summary: "Timed out after 30s waiting on backend response.",
              logs: ["> TIMEOUT: Aborted after 30,000ms limit."],
            },
            true
          );
        } else {
          setRunnerState("Idle");
          setRunnerStatusDetail("Run stopped by developer.");
          updateTestRun(
            activeRun.id,
            {
              status: "Failed",
              duration: durationFormatted,
              issues: 0,
              summary: "Stopped by developer.",
              logs: [`> Stopped by developer at ${durationFormatted}.`],
            },
            false
          );
        }
        return;
      }

      const errMsg = err instanceof Error ? err.message : "Backend API unreachable.";
      setRunnerState("BackendOffline");
      setRunnerStatusDetail(`${errMsg} Check that the Express server is running on port 3000.`);
      updateTestRun(
        activeRun.id,
        {
          status: "Failed",
          duration: durationFormatted,
          issues: 1,
          summary: `Backend offline: ${errMsg}`,
          logs: [
            `> Network error calling /api/ai/diagnose: ${errMsg}`,
            "> No in-browser fallback execution performed.",
          ],
        },
        true
      );
    } finally {
      abortControllerRef.current = null;
      abortReasonRef.current = null;
    }
  };

  const handleConfirmSaveTaskMemory = () => {
    if (!lastDiagnosis) return;
    const result = confirmSaveMemory({
      origin: "Overview Code Runner",
      title: `${testName.trim() || "Code Task"} · ${lastDiagnosis.fileLine}`,
      body: lastDiagnosis.likelyCause,
      category: lastDiagnosis.verifiedByRunner ? "Successful fixes" : "Developer observations",
      fix: lastDiagnosis.suggestedFix,
      source: `Overview · ${lastRunId || "Submission"}`,
      test: lastRunId || "PENDING-RUNNER",
      bug: lastLoggedBugId || "Unlinked",
      verifiedByPassingRun: lastDiagnosis.verifiedByRunner,
    });
    setMemoryConfirmNotice({
      memId: result.memory.memId,
      duplicate: result.duplicate,
      backendError: result.backendError,
    });
  };

  const handleLogManualBug = () => {
    if (!lastDiagnosis || lastLoggedBugId) return;
    const created = addBug({
      title: `${testName.trim() || "Test Failure"} (${lastDiagnosis.fileLine})`,
      description: lastDiagnosis.likelyCause,
      severity: "High",
      status: "Open",
      priority: "P1 - High",
      relatedTest: lastRunId || "SUBMISSION",
      stepsToReproduce: [
        `Inspect ${lastDiagnosis.fileLine}`,
        `Submit "${testName.trim() || "Test"}" (${language} / ${target})`,
        `Observe error: ${errorLog || lastDiagnosis.likelyCause}`,
      ],
      expectedResult: "Isolated backend test runner passes all assertions.",
      actualResult: errorLog || lastDiagnosis.likelyCause,
      suggestedFix: lastDiagnosis.suggestedFix,
      linkedMemory: lastDiagnosis.matchedMemoryId,
    });
    setLastLoggedBugId(created.id);
    if (lastRunId) {
      updateTestRun(lastRunId, { relatedBugId: created.id }, false);
    }
  };

  const lineCount = code ? code.split("\n").length : 0;

  return (
    <ShellLayout breadcrumbLabel="Overview">
      {/* Page Title & Quick Actions Header */}
      

      {isDemoWorkspace && (
        <div
          role="note"
          className="rounded border border-warning bg-surface-secondary px-gutter-md py-gutter-sm text-body-sm text-text-secondary"
        >
          Demo workspace data: example test runs, bugs, and memories are shown for demonstration.
          These records are not evidence that tests were executed against your application.
        </div>
      )}
<section className="flex flex-col md:flex-row md:items-center md:justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <h2 className="font-headline text-headline-lg text-on-surface text-balance">
              QA Workspace Overview
            </h2>
            <span className="inline-flex items-center gap-gutter-xs text-label-md text-text-secondary">
              <Info className="w-3.5 h-3.5 text-info" aria-hidden="true" />
              <span>
                Scope: {activeProject.name} ({currentUser.email}) ·{" "}
                {backendReachable ? "Backend Online" : "Backend Offline"}
              </span>
            </span>
          </div>
          <p className="font-body text-body-md text-text-secondary">
            Submit code for backend diagnostics, inspect file/line failure references, review recalled Hindsight fixes, and manage scoped test runs.
          </p>
        </div>

        {/* Quick Action Buttons */}
        <div className="flex flex-wrap items-center gap-gutter-sm shrink-0">
          <button
            type="button"
            onClick={() => navigate("ai-testing")}
            className="inline-flex items-center justify-center gap-gutter-sm px-gutter-md py-gutter-sm rounded bg-primary text-on-primary hover:opacity-90 transition-opacity duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary whitespace-nowrap shrink-0"
          >
            <Play className="w-4 h-4" aria-hidden="true" />
            <span className="font-label text-label-lg">Open AI Testing</span>
          </button>

          <button
            type="button"
            onClick={() => navigate("memory-center")}
            className="inline-flex items-center justify-center gap-gutter-sm px-gutter-md py-gutter-sm rounded bg-surface-elevated text-on-surface-elevated border border-outline hover:border-secondary transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary whitespace-nowrap shrink-0"
          >
            <Brain className="w-4 h-4 text-secondary" aria-hidden="true" />
            <span className="font-label text-label-lg">Explore Memory</span>
          </button>

          <button
            type="button"
            onClick={() => navigate("bug-reports")}
            className="inline-flex items-center justify-center gap-gutter-sm px-gutter-md py-gutter-sm rounded text-text-secondary hover:text-on-surface hover:bg-surface-card transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary whitespace-nowrap shrink-0"
          >
            <span className="font-label text-label-lg">Bug Reports</span>
          </button>
        </div>
      </section>

      {/* Backend Honesty + Overview State Bar */}
      <section
        aria-label="Runner Status and View States"
        className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md"
      >
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-gutter-md">
          <div className="flex flex-col gap-gutter-xs">
            <div className="flex flex-wrap items-center gap-gutter-sm text-mono-sm font-mono">
              <span className="text-secondary">Security &amp; Isolation Policy</span>
              <span className="text-text-muted" aria-hidden="true">·</span>
              <span className={aiConfigured ? "text-success" : "text-warning"}>
                {aiConfigured
                  ? "Groq API Configured (/api/ai/diagnose active)"
                  : "GROQ_API_KEY not set (Backend diagnostics return 503)"}
              </span>
            </div>
            <p className="font-body text-body-sm text-on-surface">
              Submitted code is never executed in your browser. Only existing backend endpoints (
              <span className="font-mono text-secondary">/api/ai/diagnose</span>) are called; isolated sandboxed runner (
              <span className="font-mono text-warning">{MISSING_BACKEND_CAPABILITIES.testRunner.endpoint}</span>) and Hindsight storage APIs still require backend team implementation.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-gutter-xs shrink-0">
            <span className="font-label text-label-sm text-text-secondary mr-gutter-xs">
              Page State:
            </span>
            {(
              [
                ["ready", "Active"],
                ["loading", "Loading"],
                ["disconnected", "Backend Offline"],
                ["empty", "Empty"],
                ["error", "Error"],
              ] as Array<[OverviewState, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setViewState(key)}
                className={`px-gutter-sm py-1 rounded font-label text-label-sm transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary ${
                  viewState === key
                    ? "bg-primary text-on-primary"
                    : "bg-surface-secondary border border-outline text-text-secondary hover:text-on-surface"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {viewState !== "ready" ? (
        <section
          className="bg-surface-card border border-outline rounded-md p-gutter-xl flex flex-col items-center text-center gap-gutter-md"
          role="status"
          aria-live="polite"
        >
          <div className="w-12 h-12 rounded-full bg-surface-elevated border border-outline flex items-center justify-center">
            {viewState === "loading" ? (
              <Loader2 className="w-6 h-6 text-secondary animate-spin" aria-hidden="true" />
            ) : viewState === "error" ? (
              <XCircle className="w-6 h-6 text-error" aria-hidden="true" />
            ) : (
              <Unplug className="w-6 h-6 text-warning" aria-hidden="true" />
            )}
          </div>
          <div className="flex flex-col gap-gutter-xs max-w-lg">
            <h3 className="font-headline text-headline-sm text-on-surface">
              {STATE_COPY[viewState].title}
            </h3>
            <p className="font-body text-body-md text-text-secondary">
              {STATE_COPY[viewState].desc}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setViewState("ready")}
            className="px-gutter-md py-gutter-xs rounded bg-primary text-on-primary hover:opacity-90"
          >
            <span className="font-label text-label-md">Return to Overview</span>
          </button>
        </section>
      ) : (
        <div className="flex flex-col gap-gutter-lg">
          {/* 1. QA Metrics Summary Cards */}
          <section
            aria-label="QA Metrics Summary Cards"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-gutter-md items-stretch"
          >
            <article className="bg-surface-card text-on-surface-card border border-outline rounded-md p-gutter-lg flex flex-col justify-between gap-gutter-sm h-full">
              <header className="flex items-center justify-between">
                <span className="font-label text-label-md text-text-secondary">Total Tests</span>
                <FlaskConical className="w-4 h-4 text-primary" aria-hidden="true" />
              </header>
              <div className="flex items-baseline justify-between gap-gutter-sm">
                <span className="font-headline text-headline-lg text-on-surface tabular-nums">
                  {totalTests}
                </span>
                <span className="font-mono text-mono-sm text-secondary tabular-nums">
                  {activeRunsCount > 0 ? `${activeRunsCount} running` : activeProject.id}
                </span>
              </div>
              <p className="font-body text-body-sm text-text-secondary">
                {testRuns.length} tracked in {activeProject.name}
              </p>
            </article>

            <article className="bg-surface-card text-on-surface-card border border-outline rounded-md p-gutter-lg flex flex-col justify-between gap-gutter-sm h-full">
              <header className="flex items-center justify-between">
                <span className="font-label text-label-md text-text-secondary">Tests Passed</span>
                <CheckCircle2 className="w-4 h-4 text-success" aria-hidden="true" />
              </header>
              <div className="flex items-baseline justify-between gap-gutter-sm">
                <span className="font-headline text-headline-lg text-on-surface tabular-nums">
                  {testsPassed}
                </span>
                <span className="font-mono text-mono-sm text-success tabular-nums">
                  {successRate}%
                </span>
              </div>
              <p className="font-body text-body-sm text-text-secondary">
                Scoped to current project &amp; account
              </p>
            </article>

            <article className="bg-surface-card text-on-surface-card border border-outline rounded-md p-gutter-lg flex flex-col justify-between gap-gutter-sm h-full">
              <header className="flex items-center justify-between">
                <span className="font-label text-label-md text-text-secondary">Tests Failed</span>
                <XCircle className="w-4 h-4 text-error" aria-hidden="true" />
              </header>
              <div className="flex items-baseline justify-between gap-gutter-sm">
                <span className="font-headline text-headline-lg text-on-surface tabular-nums">
                  {testsFailed}
                </span>
                <span className="font-mono text-mono-sm text-error tabular-nums">
                  {failureRate}% fail rate
                </span>
              </div>
              <p className="font-body text-body-sm text-text-secondary">
                Flagged for triage &amp; root cause
              </p>
            </article>

            <article className="bg-surface-card text-on-surface-card border border-outline rounded-md p-gutter-lg flex flex-col justify-between gap-gutter-sm h-full">
              <header className="flex items-center justify-between">
                <span className="font-label text-label-md text-text-secondary">Total Bugs</span>
                <Bug className="w-4 h-4 text-warning" aria-hidden="true" />
              </header>
              <div className="flex items-baseline justify-between gap-gutter-sm">
                <span className="font-headline text-headline-lg text-on-surface tabular-nums">
                  {totalBugs}
                </span>
                <span className="font-mono text-mono-sm text-warning tabular-nums">
                  {criticalBugs} critical
                </span>
              </div>
              <p className="font-body text-body-sm text-text-secondary">
                {Math.max(0, totalBugs - openBugsCount)} resolved or closed
              </p>
            </article>

            <article className="bg-surface-card text-on-surface-card border border-outline rounded-md p-gutter-lg flex flex-col justify-between gap-gutter-sm h-full">
              <header className="flex items-center justify-between">
                <span className="font-label text-label-md text-text-secondary">Open Bugs</span>
                <ShieldAlert className="w-4 h-4 text-error" aria-hidden="true" />
              </header>
              <div className="flex items-baseline justify-between gap-gutter-sm">
                <span className="font-headline text-headline-lg text-on-surface tabular-nums">
                  {openBugsCount}
                </span>
                <span className="font-mono text-mono-sm text-running tabular-nums">
                  {activeBugsList.length} active logs
                </span>
              </div>
              <p className="font-body text-body-sm text-text-secondary">
                Isolated to {activeProject.name}
              </p>
            </article>

            <article className="bg-surface-card text-on-surface-card border border-outline rounded-md p-gutter-lg flex flex-col justify-between gap-gutter-sm h-full">
              <header className="flex items-center justify-between">
                <span className="font-label text-label-md text-text-secondary">
                  Test Success Rate
                </span>
                <TrendingUp className="w-4 h-4 text-secondary" aria-hidden="true" />
              </header>
              <div className="flex items-baseline justify-between gap-gutter-sm">
                <span className="font-headline text-headline-lg text-on-surface tabular-nums">
                  {successRate}%
                </span>
                <span className="font-mono text-mono-sm text-success tabular-nums">
                  {testsPassed + testsFailed} completed
                </span>
              </div>
              <p className="font-body text-body-sm text-text-secondary">
                Updated from completed project runs
              </p>
            </article>
          </section>

          {/* 2. Code Submission & Backend Test Runner */}
          <section
            aria-label="Developer Code Submission and Test Runner"
            className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md"
          >
            <header className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-gutter-sm pb-gutter-md border-b border-outline">
              <div className="flex flex-col gap-gutter-xs">
                <div className="flex flex-wrap items-center gap-gutter-sm">
                  <Code2 className="w-5 h-5 text-secondary" aria-hidden="true" />
                  <h3 className="font-title text-title-lg text-on-surface">
                    Code Submission &amp; Backend Diagnostics
                  </h3>
                  <span className="font-mono text-mono-sm text-text-secondary tabular-nums">
                    {runnerState === "Loading"
                      ? `Running (${liveElapsedMs}ms)...`
                      : runnerState === "Idle"
                      ? "Ready"
                      : `${runnerState} · ${liveElapsedMs}ms`}
                  </span>
                </div>
                <p className="font-body text-body-sm text-text-secondary">
                  Submit code with language and test target, inspect failure file/line locations and suggested fixes, and rerun via the backend API (Ctrl/Cmd+Enter).
                </p>
              </div>

              {/* Explicit Runner State Preview Buttons */}
              <div className="flex flex-wrap items-center gap-gutter-xs shrink-0">
                <span className="font-label text-label-sm text-text-secondary mr-1">
                  UI States:
                </span>
                {(
                  [
                    ["Loading", "Loading"],
                    ["Passed", "Passed"],
                    ["Failed", "Failed"],
                    ["Timeout", "Timeout"],
                    ["InvalidInput", "Invalid Input"],
                    ["BackendOffline", "Backend Offline"],
                  ] as Array<[RunnerState, string]>
                ).map(([st, label]) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => {
                      stopTimers();
                      setRunnerState(st);
                      setValidationMessage(
                        st === "InvalidInput"
                          ? "Invalid input: Test Name and source code are both required."
                          : null
                      );
                      setRunnerStatusDetail(
                        st === "Timeout"
                          ? "Preview: Backend runner exceeded the 30.0s execution time limit."
                          : st === "BackendOffline"
                          ? `Preview: ${MISSING_BACKEND_CAPABILITIES.testRunner.endpoint} is not available.`
                          : null
                      );
                    }}
                    className={`px-gutter-xs py-0.5 rounded font-label text-label-sm border transition-colors ${
                      runnerState === st
                        ? "bg-primary text-on-primary border-primary"
                        : "bg-surface-secondary border-outline text-text-secondary hover:text-on-surface"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </header>

            {/* Runner Configuration & Presets */}
            <div className="flex flex-col gap-gutter-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-sm">
                <label className="sm:col-span-2 flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-md text-on-surface">Test Name</span>
                  <input
                    type="text"
                    value={testName}
                    aria-invalid={runnerState === "InvalidInput" && !testName.trim()}
                    onChange={(e) => {
                      setTestName(e.target.value);
                      if (runnerState === "InvalidInput") setRunnerState("Idle");
                    }}
                    placeholder="e.g. Stripe Webhook Idempotency Check"
                    className="w-full px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-sm text-on-surface placeholder-text-muted focus:outline-none focus:border-primary focus-visible:ring-2 focus-visible:ring-primary"
                  />
                </label>

                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-md text-on-surface">Language</span>
                  <select
                    value={language}
                    onChange={(e) => setLanguage(e.target.value as CodePreset["language"])}
                    className="w-full px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-sm text-on-surface focus:outline-none focus:border-primary focus-visible:ring-2 focus-visible:ring-primary"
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
                    onChange={(e) => setTarget(e.target.value as CodePreset["target"])}
                    className="w-full px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-sm text-on-surface focus:outline-none focus:border-primary focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <option value="Integration / Webhook">Integration / Webhook</option>
                    <option value="Unit / Handler">Unit / Handler</option>
                    <option value="API Endpoint">API Endpoint</option>
                    <option value="E2E Flow">E2E Flow</option>
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-gutter-xs">
                <span className="font-label text-label-sm text-text-secondary mr-gutter-xs">
                  Sample Inputs:
                </span>
                {CODE_TEST_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectPreset(preset.id)}
                    className={`px-gutter-sm py-1 rounded font-label text-label-sm transition-colors whitespace-nowrap shrink-0 ${
                      selectedPresetId === preset.id
                        ? "bg-surface-elevated border border-secondary text-secondary"
                        : "bg-surface-secondary border border-outline text-text-secondary hover:text-on-surface"
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Editor & Result Output Split */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-md items-stretch">
              {/* Left: Code & Error Log Submission */}
              <div className="lg:col-span-7 flex flex-col gap-gutter-sm">
                <div className="flex flex-col rounded border border-outline bg-surface overflow-hidden flex-1">
                  <div className="px-gutter-md py-gutter-xs bg-surface-secondary border-b border-outline flex items-center justify-between gap-gutter-sm">
                    <span className="font-mono text-mono-sm text-text-secondary truncate">
                      {testName || "untitled-task"} · {language} · {target}
                    </span>
                    <span className="font-mono text-mono-sm text-secondary tabular-nums shrink-0">
                      {lineCount} lines
                    </span>
                  </div>

                  <textarea
                    rows={10}
                    spellCheck={false}
                    aria-label="Submitted test code"
                    aria-invalid={runnerState === "InvalidInput" && !code.trim()}
                    value={code}
                    onChange={(e) => {
                      setCode(e.target.value);
                      if (runnerState === "InvalidInput") setRunnerState("Idle");
                    }}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                        e.preventDefault();
                        void handleSubmitCodeTest();
                      }
                    }}
                    placeholder="Paste function, handler, or test suite to submit to backend..."
                    className="w-full flex-1 p-gutter-md bg-surface text-on-surface font-mono text-mono-md border-0 focus:ring-0 focus:outline-none resize-y min-h-[210px]"
                  />

                  <div className="px-gutter-md py-gutter-xs bg-surface-secondary border-t border-outline">
                    <label className="flex flex-col gap-1">
                      <span className="font-label text-label-sm text-text-secondary">
                        Failing Log / File &amp; Line Context (optional)
                      </span>
                      <input
                        type="text"
                        value={errorLog}
                        onChange={(e) => setErrorLog(e.target.value)}
                        placeholder="e.g. Error at src/webhooks/stripeHandler.ts:7"
                        className="w-full px-gutter-sm py-1 rounded bg-surface border border-outline font-mono text-mono-sm text-on-surface placeholder-text-muted focus:outline-none focus:border-primary"
                      />
                    </label>
                  </div>

                  <div className="px-gutter-md py-gutter-sm bg-surface-secondary border-t border-outline flex flex-wrap items-center justify-between gap-gutter-sm">
                    <span className="font-mono text-mono-sm text-text-secondary">
                      Ctrl/Cmd+Enter to submit · Backend-only execution
                    </span>
                    <div className="flex items-center gap-gutter-sm shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setCode("");
                          setErrorLog("");
                          setLastDiagnosis(null);
                          setLastLoggedBugId(null);
                          setMemoryConfirmNotice(null);
                          setRunnerState("Idle");
                        }}
                        className="inline-flex items-center gap-gutter-xs px-gutter-sm py-1.5 rounded text-text-secondary hover:text-on-surface hover:bg-surface-elevated transition-colors whitespace-nowrap shrink-0"
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        <span className="font-label text-label-md">Clear</span>
                      </button>

                      {runnerState === "Loading" ? (
                        <button
                          type="button"
                          onClick={handleStopExecution}
                          className="inline-flex items-center gap-gutter-xs px-gutter-md py-1.5 rounded bg-surface border border-error text-error hover:bg-surface-elevated whitespace-nowrap shrink-0"
                        >
                          <Square className="w-3.5 h-3.5" aria-hidden="true" />
                          <span className="font-label text-label-md">Stop</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleSubmitCodeTest()}
                          className="inline-flex items-center gap-gutter-xs px-gutter-md py-1.5 rounded bg-primary text-on-primary hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
                        >
                          <Play className="w-4 h-4" aria-hidden="true" />
                          <span className="font-label text-label-md">Submit &amp; Diagnose</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {validationMessage && (
                  <p role="alert" className="font-body text-body-sm text-warning">
                    {validationMessage}
                  </p>
                )}
              </div>

              {/* Right: Execution Progress, Failure File/Line & Suggested Fix */}
              <div className="lg:col-span-5 flex flex-col rounded border border-outline bg-surface-secondary overflow-hidden">
                <div className="px-gutter-md py-gutter-xs bg-surface border-b border-outline flex items-center justify-between gap-gutter-sm">
                  <span className="inline-flex items-center gap-gutter-xs font-mono text-mono-sm text-on-surface">
                    <Terminal className="w-3.5 h-3.5 text-secondary" aria-hidden="true" />
                    <span>Execution &amp; Diagnosis</span>
                  </span>
                  <span
                    className={`font-mono text-mono-sm tabular-nums ${
                      runnerState === "Passed"
                        ? "text-success"
                        : runnerState === "Failed"
                        ? "text-error"
                        : runnerState === "Loading"
                        ? "text-running"
                        : runnerState === "Idle"
                        ? "text-text-secondary"
                        : "text-warning"
                    }`}
                  >
                    {runnerState}
                  </span>
                </div>

                {/* Progress Bar */}
                <div
                  role="progressbar"
                  aria-label="Test execution progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={
                    runnerState === "Idle" || runnerState === "InvalidInput"
                      ? 0
                      : runnerState === "Loading"
                      ? 55
                      : 100
                  }
                  className="w-full h-1.5 bg-surface border-b border-outline"
                >
                  <div
                    className={`h-full transition-all duration-surface-enter ${
                      runnerState === "Passed"
                        ? "w-full bg-success"
                        : runnerState === "Failed"
                        ? "w-full bg-error"
                        : runnerState === "Loading"
                        ? "w-3/5 bg-running"
                        : runnerState === "Timeout" || runnerState === "BackendOffline"
                        ? "w-full bg-warning"
                        : "w-0"
                    }`}
                  />
                </div>

                <div className="flex-1 p-gutter-md flex flex-col gap-gutter-sm overflow-y-auto max-h-[360px]">
                  {runnerState === "Idle" && (
                    <div className="flex-1 flex flex-col items-center justify-center text-center gap-gutter-xs py-gutter-lg">
                      <Clock className="w-6 h-6 text-text-secondary" aria-hidden="true" />
                      <p className="font-body text-body-sm text-text-secondary max-w-xs">
                        Click <span className="text-on-surface font-medium">Submit &amp; Diagnose</span> to dispatch code to{" "}
                        <span className="font-mono text-secondary">/api/ai/diagnose</span>.
                      </p>
                    </div>
                  )}

                  {runnerState === "Loading" && (
                    <div
                      role="status"
                      aria-live="polite"
                      className="flex items-center gap-gutter-sm p-gutter-sm rounded bg-surface border border-running text-running font-mono text-mono-sm"
                    >
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                      <span>
                        Sending {language} ({target}) to backend... {liveElapsedMs}ms
                      </span>
                    </div>
                  )}

                  {runnerState === "InvalidInput" && (
                    <div
                      role="alert"
                      className="p-gutter-sm rounded bg-surface border border-warning text-warning flex flex-col gap-1"
                    >
                      <div className="flex items-center gap-gutter-xs font-label text-label-md">
                        <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>Invalid Input</span>
                      </div>
                      <p className="font-body text-body-sm text-text-secondary">
                        {validationMessage || "Both Test Name and code/scenario are required."}
                      </p>
                    </div>
                  )}

                  {runnerState === "Timeout" && (
                    <div
                      role="alert"
                      className="p-gutter-sm rounded bg-surface border border-warning text-warning flex flex-col gap-1"
                    >
                      <div className="flex items-center gap-gutter-xs font-label text-label-md">
                        <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>Execution Timeout (30.0s)</span>
                      </div>
                      <p className="font-body text-body-sm text-text-secondary">
                        {runnerStatusDetail ||
                          "The backend did not respond within the 30-second timeout limit."}
                      </p>
                    </div>
                  )}

                  {runnerState === "BackendOffline" && (
                    <div
                      role="alert"
                      className="p-gutter-sm rounded bg-surface border border-warning flex flex-col gap-gutter-xs"
                    >
                      <div className="flex items-center gap-gutter-xs font-label text-label-md text-warning">
                        <Unplug className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>Backend Runner / Service Unavailable</span>
                      </div>
                      <p className="font-body text-body-sm text-text-secondary">
                        {runnerStatusDetail ||
                          "Cannot execute submitted code: no isolated backend test runner endpoint exists yet."}
                      </p>
                      <div className="p-gutter-xs rounded bg-surface-secondary border border-outline font-mono text-mono-sm text-text-secondary flex flex-col gap-1">
                        <span className="text-secondary">Required Backend Endpoints:</span>
                        <span>• {MISSING_BACKEND_CAPABILITIES.testRunner.endpoint}</span>
                        <span>• {MISSING_BACKEND_CAPABILITIES.hindsightSave.endpoint}</span>
                      </div>
                    </div>
                  )}

                  {(runnerState === "Passed" || runnerState === "Failed") && (
                    <>
                      <div
                        className={`p-gutter-sm rounded border flex flex-col gap-1 ${
                          runnerState === "Passed"
                            ? "bg-surface border-success"
                            : "bg-surface border-error"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-gutter-sm">
                          <span
                            className={`inline-flex items-center gap-gutter-xs font-label text-label-md ${
                              runnerState === "Passed" ? "text-success" : "text-error"
                            }`}
                          >
                            {runnerState === "Passed" ? (
                              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                            ) : (
                              <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                            )}
                            <span>
                              {runnerState === "Passed" ? "Checks Passed" : "Defect Detected"}
                            </span>
                          </span>
                          <span className="font-mono text-mono-sm text-secondary">
                            {lastDiagnosis?.fileLine || initialPreset.fileLine}
                          </span>
                        </div>
                        <p className="font-body text-body-sm text-on-surface">
                          {lastDiagnosis?.likelyCause ||
                            (runnerState === "Passed"
                              ? "All assertions passed cleanly."
                              : "Sample failure preview at src/webhooks/stripeHandler.ts:6-9.")}
                        </p>
                      </div>

                      <div className="p-gutter-sm rounded bg-surface border border-secondary flex flex-col gap-1">
                        <div className="flex items-center justify-between gap-gutter-xs">
                          <span className="font-label text-label-sm text-secondary">
                            Suggested Fix (Unverified until container pass)
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              const fix =
                                lastDiagnosis?.suggestedFix ||
                                "const locked = await redis.set(`webhook:${event.id}`, '1', 'EX', 300, 'NX');";
                              if (!code.includes(fix)) {
                                setCode((prev) => `// Applied Suggestion:\n${fix}\n\n${prev}`);
                              }
                            }}
                            className="font-label text-label-sm text-secondary hover:underline"
                          >
                            Insert in Editor
                          </button>
                        </div>
                        <pre className="font-mono text-mono-sm text-on-surface whitespace-pre-wrap break-words">
                          {lastDiagnosis?.suggestedFix ||
                            "Acquire atomic Redis SET NX EX lock before mutating order state."}
                        </pre>
                      </div>

                      {runnerStatusDetail && (
                        <p className="font-body text-body-sm text-text-secondary">
                          {runnerStatusDetail}
                        </p>
                      )}
                    </>
                  )}
                </div>

                {/* Output Footer Actions */}
                <div className="px-gutter-md py-gutter-sm bg-surface border-t border-outline flex flex-wrap items-center justify-between gap-gutter-xs">
                  <div className="flex flex-wrap items-center gap-gutter-xs">
                    {lastLoggedBugId ? (
                      <button
                        type="button"
                        onClick={() => navigate("bug-detail", lastLoggedBugId)}
                        className="inline-flex items-center gap-gutter-xs font-label text-label-sm text-error hover:underline"
                      >
                        <Bug className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Bug {lastLoggedBugId} →</span>
                      </button>
                    ) : (
                      lastDiagnosis && (
                        <button
                          type="button"
                          onClick={handleLogManualBug}
                          className="inline-flex items-center gap-gutter-xs px-gutter-sm py-1 rounded bg-surface-elevated border border-outline text-error hover:border-error font-label text-label-sm"
                        >
                          <Bug className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Log Bug</span>
                        </button>
                      )
                    )}

                    {lastDiagnosis && (
                      <button
                        type="button"
                        onClick={handleConfirmSaveTaskMemory}
                        className="inline-flex items-center gap-gutter-xs px-gutter-sm py-1 rounded bg-surface-elevated border border-outline text-secondary hover:border-secondary font-label text-label-sm"
                      >
                        <BookmarkCheck className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Confirm &amp; Save to Hindsight</span>
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={runnerState === "Loading"}
                    onClick={() => void handleSubmitCodeTest()}
                    className="inline-flex items-center gap-gutter-xs px-gutter-sm py-1 rounded bg-surface-elevated border border-outline text-on-surface hover:border-primary disabled:opacity-50 font-label text-label-sm"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Rerun Check</span>
                  </button>
                </div>
              </div>
            </div>

            {memoryConfirmNotice && (
              <div
                role="status"
                className="p-gutter-sm rounded bg-surface-secondary border border-warning flex flex-col gap-1"
              >
                <span className="font-mono text-mono-sm text-on-surface">
                  {memoryConfirmNotice.duplicate
                    ? `Duplicate skipped — existing entry ${memoryConfirmNotice.memId} retained in ${activeProject.name}.`
                    : `Confirmed locally as ${memoryConfirmNotice.memId} (Unverified until backend test runner passes).`}
                </span>
                <span className="font-body text-body-sm text-warning">
                  {memoryConfirmNotice.backendError}
                </span>
              </div>
            )}

            {liveHindsightSuggestion && (
              <HindsightSuggestionCard
                suggestion={liveHindsightSuggestion}
                contextLabel="Hindsight Recall for Active Task"
                applyLabel="Copy Suggested Pattern to Editor"
                onApplyFix={(fix) => {
                  if (!code.includes(fix)) {
                    setCode((prev) => `// Hindsight Suggestion (Unverified):\n${fix}\n\n${prev}`);
                  }
                }}
                onOpenMemoryCenter={() => navigate("memory-center")}
              />
            )}
          </section>

          {/* 3. Active Test Runs & Recent Bug Logs */}
          <section className="grid grid-cols-1 xl:grid-cols-3 gap-gutter-lg items-start">
            {/* Active & Recent Test Runs Table */}
            <article className="xl:col-span-2 bg-surface-card border border-outline rounded-md overflow-hidden">
              <header className="px-gutter-lg py-gutter-md border-b border-outline flex flex-col sm:flex-row sm:items-center sm:justify-between gap-gutter-sm">
                <div>
                  <div className="flex flex-wrap items-center gap-gutter-sm">
                    <Activity className="w-4 h-4 text-running" aria-hidden="true" />
                    <h3 className="font-title text-title-lg text-on-surface">
                      Active &amp; Recent Test Runs
                    </h3>
                    <span className="font-mono text-mono-sm text-secondary tabular-nums">
                      {activeRunsCount} running · {testRuns.length} total
                    </span>
                  </div>
                  <p className="font-body text-body-sm text-text-secondary">
                    Scoped to {activeProject.name} (click or press Enter on a row to inspect logs)
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-gutter-xs shrink-0">
                  {(["All", "Running", "Passed", "Failed"] as RunFilter[]).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setRunFilter(tab)}
                      className={`px-gutter-sm py-1 rounded font-label text-label-sm transition-colors whitespace-nowrap shrink-0 ${
                        runFilter === tab
                          ? "bg-primary text-on-primary"
                          : "bg-surface-secondary border border-outline text-text-secondary hover:text-on-surface"
                      }`}
                    >
                      {tab}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => navigate("test-history")}
                    className="inline-flex items-center gap-gutter-xs text-label-md text-secondary hover:underline ml-gutter-xs whitespace-nowrap shrink-0"
                  >
                    <span>All runs</span>
                    <ChevronRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </header>

              <div className="w-full overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-surface-secondary border-b border-outline">
                    <tr>
                      <th scope="col" className="px-gutter-lg py-gutter-sm text-text-secondary font-label text-label-md">
                        Test Name
                      </th>
                      <th scope="col" className="px-gutter-md py-gutter-sm text-text-secondary font-label text-label-md">
                        Type
                      </th>
                      <th scope="col" className="px-gutter-md py-gutter-sm text-text-secondary font-label text-label-md">
                        Status
                      </th>
                      <th scope="col" className="px-gutter-md py-gutter-sm text-text-secondary font-label text-label-md">
                        Duration
                      </th>
                      <th scope="col" className="px-gutter-lg py-gutter-sm text-text-secondary font-label text-label-md text-right">
                        Issues
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline">
                    {visibleRuns.map((run) => {
                      const isExpanded = expandedRunId === run.id;
                      return (
                        <Fragment key={run.id}>
                          <tr
                            tabIndex={0}
                            aria-expanded={isExpanded}
                            onClick={() => setExpandedRunId(isExpanded ? null : run.id)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                setExpandedRunId(isExpanded ? null : run.id);
                              }
                            }}
                            className="hover:bg-surface-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary transition-colors duration-state-change cursor-pointer"
                          >
                            <td className="px-gutter-lg py-gutter-md text-on-surface font-body text-body-md">
                              <div className="flex items-center gap-gutter-sm min-w-0">
                                {isExpanded ? (
                                  <ChevronUp className="w-4 h-4 text-text-secondary shrink-0" aria-hidden="true" />
                                ) : (
                                  <ChevronDown className="w-4 h-4 text-text-secondary shrink-0" aria-hidden="true" />
                                )}
                                <div className="flex flex-col min-w-0">
                                  <span className="truncate font-medium text-on-surface">{run.name}</span>
                                  <span className="font-mono text-mono-sm text-text-secondary">
                                    {run.id} · {run.executedAt}
                                  </span>
                                </div>
                              </div>
                            </td>
                            <td className="px-gutter-md py-gutter-md text-text-secondary font-body text-body-sm whitespace-nowrap">
                              {run.type}
                            </td>
                            <td className="px-gutter-md py-gutter-md whitespace-nowrap">
                              {run.status === "Passed" ? (
                                <span className="inline-flex items-center gap-gutter-xs font-label text-label-md text-success">
                                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Passed</span>
                                </span>
                              ) : run.status === "Failed" ? (
                                <span className="inline-flex items-center gap-gutter-xs font-label text-label-md text-error">
                                  <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Failed</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-gutter-xs font-label text-label-md text-running">
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                  <span>Running</span>
                                </span>
                              )}
                            </td>
                            <td className="px-gutter-md py-gutter-md text-text-secondary font-mono text-mono-sm tabular-nums whitespace-nowrap">
                              {run.duration}
                            </td>
                            <td className="px-gutter-lg py-gutter-md text-on-surface text-right font-mono text-mono-sm tabular-nums whitespace-nowrap">
                              {run.issues}
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr key={`${run.id}-logs`} className="bg-surface-secondary">
                              <td colSpan={5} className="px-gutter-lg py-gutter-md">
                                <div className="flex flex-col gap-gutter-xs">
                                  {run.summary && (
                                    <p className="font-body text-body-sm text-on-surface">{run.summary}</p>
                                  )}
                                  {run.logs && run.logs.length > 0 && (
                                    <div className="p-gutter-sm rounded bg-surface border border-outline font-mono text-mono-sm text-text-secondary flex flex-col gap-0.5">
                                      {run.logs.map((line, idx) => (
                                        <span key={idx} className="break-words">
                                          {line}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  <div className="flex flex-wrap items-center justify-between gap-gutter-sm pt-gutter-xs">
                                    {run.relatedBugId ? (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          navigate("bug-detail", run.relatedBugId);
                                        }}
                                        className="font-label text-label-sm text-error hover:underline"
                                      >
                                        Inspect Linked Bug {run.relatedBugId} →
                                      </button>
                                    ) : (
                                      <span className="font-mono text-mono-sm text-text-muted">
                                        No linked bug report
                                      </span>
                                    )}
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        navigate("test-history");
                                      }}
                                      className="font-label text-label-sm text-secondary hover:underline"
                                    >
                                      Open in Test History →
                                    </button>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                    {visibleRuns.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-gutter-lg py-gutter-lg text-center text-text-secondary font-body text-body-sm">
                          {query
                            ? `No matching test runs for "${globalSearch}".`
                            : `No ${runFilter.toLowerCase()} test runs recorded in ${activeProject.name}.`}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </article>

            {/* Right Column: Recent Bug Logs & Hindsight Memory Summary */}
            <div className="flex flex-col gap-gutter-lg">
              <article className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
                <header className="flex items-center justify-between">
                  <div className="flex items-center gap-gutter-sm">
                    <Bug className="w-4 h-4 text-error" aria-hidden="true" />
                    <h3 className="font-title text-title-lg text-on-surface">Recent Bug Logs</h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate("bug-reports")}
                    className="font-label text-label-md text-secondary hover:underline whitespace-nowrap"
                  >
                    View all
                  </button>
                </header>

                <ul className="flex flex-col divide-y divide-outline">
                  {visibleBugs.map((bug) => (
                    <li key={bug.id} className="py-gutter-sm first:pt-0 last:pb-0">
                      <button
                        type="button"
                        onClick={() => navigate("bug-detail", bug.id)}
                        className="w-full text-left py-gutter-xs px-gutter-xs rounded hover:bg-surface-elevated flex flex-col gap-gutter-xs transition-colors"
                      >
                        <div className="flex items-start justify-between gap-gutter-sm">
                          <span className="font-title text-title-md text-on-surface text-balance">
                            {bug.title}
                          </span>
                          <span
                            className={`px-gutter-xs py-0.5 rounded font-label text-label-sm shrink-0 ${severityBadgeClass(
                              bug.severity
                            )}`}
                          >
                            {bug.severity}
                          </span>
                        </div>
                        <p className="font-body text-body-sm text-text-secondary line-clamp-2">
                          {bug.actualResult || bug.description}
                        </p>
                        <div className="flex flex-wrap items-center justify-between gap-gutter-xs font-mono text-mono-sm text-text-secondary tabular-nums">
                          <span>
                            {bug.id} · {bug.relatedTest} · {bug.updated}
                          </span>
                          <span
                            className={`px-gutter-xs py-0.5 rounded font-label text-label-sm ${bugStatusBadgeClass(
                              bug.status
                            )}`}
                          >
                            {bug.status}
                          </span>
                        </div>
                      </button>
                    </li>
                  ))}
                  {visibleBugs.length === 0 && (
                    <li className="py-gutter-md text-center font-body text-body-sm text-text-secondary">
                      No matching bug logs in {activeProject.name}.
                    </li>
                  )}
                </ul>
              </article>

              <article className="bg-surface-card text-on-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
                <header className="flex items-center justify-between">
                  <div className="flex items-center gap-gutter-sm">
                    <Brain className="w-4 h-4 text-secondary" aria-hidden="true" />
                    <h3 className="font-title text-title-lg text-on-surface">Hindsight Memory</h3>
                  </div>
                  <span className="font-mono text-mono-sm text-secondary tabular-nums">
                    {totalMemoryCount} nodes
                  </span>
                </header>
                <p className="font-body text-body-sm text-text-secondary text-balance">
                  Stores developer-confirmed bug patterns &amp; verified fixes scoped to {activeProject.name}.
                </p>
                <footer className="flex items-center justify-between pt-gutter-sm border-t border-outline">
                  <span className="font-label text-label-md text-text-secondary">
                    User &amp; project isolated
                  </span>
                  <button
                    type="button"
                    onClick={() => navigate("memory-center")}
                    className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-surface-elevated text-on-surface-elevated border border-outline hover:border-secondary transition-colors duration-state-change whitespace-nowrap shrink-0"
                  >
                    <span className="font-label text-label-md">Explore Memory</span>
                  </button>
                </footer>
              </article>
            </div>
          </section>

          {/* 4. Charts Row */}
          <section className="grid grid-cols-1 lg:grid-cols-3 gap-gutter-lg items-stretch">
            <article className="lg:col-span-2 bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col justify-between gap-gutter-md">
              <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
                <div>
                  <h3 className="font-title text-title-lg text-on-surface">
                    Test Execution Activity
                  </h3>
                  <p className="font-body text-body-sm text-text-secondary">
                    Daily test runs over the past 7 days
                  </p>
                </div>
                <div className="flex items-center gap-gutter-md">
                  {hoveredDay && (
                    <span className="font-mono text-mono-sm text-secondary tabular-nums">
                      {hoveredDay}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-gutter-xs text-label-md text-text-secondary">
                    <span className="w-2.5 h-2.5 rounded-sm bg-primary" />
                    <span className="font-label text-label-md">Passed</span>
                  </span>
                  <span className="inline-flex items-center gap-gutter-xs text-label-md text-text-secondary">
                    <span className="w-2.5 h-2.5 rounded-sm bg-error" />
                    <span className="font-label text-label-md">Failed</span>
                  </span>
                </div>
              </header>

              <div className="w-full pt-gutter-sm">
                <svg
                  viewBox="0 0 640 200"
                  className="w-full h-48 overflow-visible"
                  role="img"
                  aria-label="7-day test execution activity bar chart"
                >
                  <line x1="36" y1="20" x2="620" y2="20" stroke="#263449" strokeDasharray="4 4" />
                  <line x1="36" y1="65" x2="620" y2="65" stroke="#263449" strokeDasharray="4 4" />
                  <line x1="36" y1="110" x2="620" y2="110" stroke="#263449" strokeDasharray="4 4" />
                  <line x1="36" y1="155" x2="620" y2="155" stroke="#263449" />
                  <text x="26" y="24" textAnchor="end" fill="#94A3B8" fontSize="11" fontFamily="Spline Sans Mono">30</text>
                  <text x="26" y="69" textAnchor="end" fill="#94A3B8" fontSize="11" fontFamily="Spline Sans Mono">20</text>
                  <text x="26" y="114" textAnchor="end" fill="#94A3B8" fontSize="11" fontFamily="Spline Sans Mono">10</text>
                  <text x="26" y="159" textAnchor="end" fill="#94A3B8" fontSize="11" fontFamily="Spline Sans Mono">0</text>

                  {WEEKLY_EXECUTION_ACTIVITY.map((d, idx) => {
                    const sessionPassedDelta = Math.max(0, passedInList - 2);
                    const sessionFailedDelta = Math.max(0, failedInList - 1);
                    const dayPassed = isDefaultSeedScope
                      ? d.highlight
                        ? d.passed + sessionPassedDelta
                        : d.passed
                      : d.highlight
                      ? passedInList
                      : 0;
                    const dayFailed = isDefaultSeedScope
                      ? d.highlight
                        ? d.failed + sessionFailedDelta
                        : d.failed
                      : d.highlight
                      ? failedInList
                      : 0;
                    const baseX = 65 + idx * 83;
                    const pHeight = Math.min(135, Math.round((dayPassed / 30) * 135));
                    const fHeight = Math.min(135, Math.round((dayFailed / 30) * 135));
                    return (
                      <g
                        key={d.day}
                        className="cursor-pointer"
                        onMouseEnter={() =>
                          setHoveredDay(`${d.day}: ${dayPassed} Passed · ${dayFailed} Failed`)
                        }
                        onMouseLeave={() => setHoveredDay(null)}
                      >
                        <rect
                          x={baseX}
                          y={155 - pHeight}
                          width="22"
                          height={pHeight}
                          rx="4"
                          fill={d.highlight ? "#22D3EE" : "#8B5CF6"}
                        />
                        <rect
                          x={baseX + 26}
                          y={155 - fHeight}
                          width="22"
                          height={fHeight}
                          rx="4"
                          fill="#EF4444"
                        />
                        <text
                          x={baseX + 24}
                          y="178"
                          textAnchor="middle"
                          fill={d.highlight ? "#F8FAFC" : "#94A3B8"}
                          fontSize="12"
                          fontWeight={d.highlight ? "600" : "400"}
                        >
                          {d.day}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            </article>

            <article className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col justify-between gap-gutter-md">
              <header>
                <h3 className="font-title text-title-lg text-on-surface">
                  Pass vs Fail Distribution
                </h3>
                <p className="text-body-sm text-text-secondary">Scoped execution ratio</p>
              </header>

              <div className="flex items-center justify-center py-gutter-sm">
                <div className="relative w-36 h-36 flex items-center justify-center">
                  <svg
                    viewBox="0 0 120 120"
                    className="w-full h-full -rotate-90"
                    role="img"
                    aria-label={`${successRate}% pass rate donut chart`}
                  >
                    <circle cx="60" cy="60" r="48" fill="none" stroke="#263449" strokeWidth="12" />
                    <circle
                      cx="60"
                      cy="60"
                      r="48"
                      fill="none"
                      stroke="#22C55E"
                      strokeWidth="12"
                      strokeDasharray={`${passArc} ${donutCircumference}`}
                      strokeLinecap="round"
                    />
                    <circle
                      cx="60"
                      cy="60"
                      r="48"
                      fill="none"
                      stroke="#EF4444"
                      strokeWidth="12"
                      strokeDasharray={`${failArc} ${donutCircumference}`}
                      strokeDashoffset={-passArc}
                      strokeLinecap="round"
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center">
                    <span className="font-headline text-headline-md text-on-surface tabular-nums">
                      {successRate}%
                    </span>
                    <span className="font-label text-label-md text-text-secondary">Pass Rate</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-gutter-sm pt-gutter-sm border-t border-outline">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-gutter-sm text-body-sm text-on-surface">
                    <span className="w-2.5 h-2.5 rounded-full bg-success" />
                    <span>Passed Executions</span>
                  </span>
                  <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                    {testsPassed}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-gutter-sm text-body-sm text-on-surface">
                    <span className="w-2.5 h-2.5 rounded-full bg-error" />
                    <span>Failed Executions</span>
                  </span>
                  <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                    {testsFailed}
                  </span>
                </div>
              </div>
            </article>
          </section>

          {/* 5. Testing Activity Timeline */}
          <section className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
            <header className="flex items-center justify-between">
              <h3 className="font-title text-title-lg text-on-surface">
                Testing Activity Timeline
              </h3>
              <span className="font-label text-label-md text-text-secondary">
                {activeProject.name} · Recent events
              </span>
            </header>

            {activities.length === 0 ? (
              <p className="font-body text-body-sm text-text-secondary">
                No activity recorded yet for {activeProject.name}.
              </p>
            ) : (
              <ol className="grid grid-cols-1 md:grid-cols-3 gap-gutter-md">
                {activities.slice(0, 3).map((act) => (
                  <li
                    key={act.id}
                    className="p-gutter-md rounded bg-surface-secondary border border-outline flex flex-col gap-gutter-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className={`font-label text-label-md ${
                          act.tone === "success"
                            ? "text-success"
                            : act.tone === "error"
                            ? "text-error"
                            : "text-secondary"
                        }`}
                      >
                        {act.label}
                      </span>
                      <span className="font-mono text-mono-sm text-text-secondary tabular-nums">
                        {act.time}
                      </span>
                    </div>
                    <p className="font-body text-body-sm text-on-surface">{act.description}</p>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      )}
    </ShellLayout>
  );
}
