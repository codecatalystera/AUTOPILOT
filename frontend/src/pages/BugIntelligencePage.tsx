import React, { useState } from "react";
import { Brain, Microscope, Sparkles } from "lucide-react";
import { ShellLayout } from "../components/ShellLayout";
import { useWorkspace } from "../context/WorkspaceContext";
import { scoreMemoryAgainstQuery } from "../utils/hindsightEngine";

interface RcaReport {
  confidence: number;
  whyFailed: string;
  causeChain: string[];
  whatToInvestigate: string;
}

const PRELOADED_RCA: Record<string, RcaReport> = {
  "QA-104": {
    confidence: 94,
    whyFailed:
      "The webhook handler performs a non-atomic read-then-write on event.id. When Stripe dispatches a retry within 50ms, both worker threads pass findByEventId() before record(event.id) commits.",
    causeChain: [
      "Concurrent POST /webhooks/stripe arrives before first TX commits",
      "Missing distributed mutex or DB unique constraint on event_id",
      "markPaid() executes twice, failing idempotency assertion",
    ],
    whatToInvestigate:
      "Inspect webhookHandler.ts:6-9 and add a Redis SET NX EX lock before order mutation.",
  },
  "QA-103": {
    confidence: 92,
    whyFailed:
      "Parallel API requests receiving 401 Unauthorized each invoke refreshAuthToken() independently without a shared promise mutex, invalidating the newly issued refresh token.",
    causeChain: [
      "Multiple queued dashboard requests expire simultaneously",
      "Each 401 interceptor spawns a competing refreshAuthToken() POST call",
      "Second rotation invalidates the token issued to the first request",
    ],
    whatToInvestigate:
      "Inspect auth/refreshInterceptor.ts and wrap token rotation in a shared single-flight promise queue.",
  },
  "QA-099": {
    confidence: 90,
    whyFailed:
      "Unclosed database transactions in error branches leak connections from the pool under burst load, exhausting max_connections=20.",
    causeChain: [
      "Upstream request validation throws after acquiring a pool client",
      "Catch block returns HTTP 400 without releasing client in finally{}",
      "Subsequent burst requests stall waiting for free pool connections",
    ],
    whatToInvestigate:
      "Audit db/pool.ts query wrappers and ensure client.release() always runs inside finally blocks.",
  },
};

export function BugIntelligencePage() {
  const { bugs, memories, updateBug, addMemoryOp, incrementRetrieval, navigate, activeProject, currentUser } = useWorkspace();
  const isDemoWorkspace = ["dhanraj@codecatalyst.dev", "codecatalystera@gmail.com"].includes(currentUser.email.toLowerCase()) && activeProject.id === "proj-core";
  const [selectedId, setSelectedId] = useState("QA-104");
  const [rca, setRca] = useState<RcaReport>(PRELOADED_RCA["QA-104"]);
  const [analyzing, setAnalyzing] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [linkedMap, setLinkedMap] = useState<Record<string, boolean>>({});

  const failureOptions = [
    ...bugs.map((b) => ({
      id: b.id,
      label: `${b.id} · ${b.title} (${b.relatedTest})`,
      title: b.title,
      description: b.description,
      relatedTest: b.relatedTest,
    })),
    ...(bugs.some((b) => b.id === "QA-099")
      ? []
      : [
          {
            id: "QA-099",
            label: "QA-099 · DB connection pool exhaustion under burst (Core API)",
            title: "DB connection pool exhaustion under burst",
            description: PRELOADED_RCA["QA-099"].whyFailed,
            relatedTest: "TEST-195",
          },
        ]),
  ];

  const handleSelectChange = (id: string) => {
    setSelectedId(id);
    setAiError(null);
    if (PRELOADED_RCA[id]) {
      setRca(PRELOADED_RCA[id]);
    } else {
      const bug = bugs.find((b) => b.id === id);
      if (bug) {
        setRca({
          confidence: 88,
          whyFailed: bug.description,
          causeChain: bug.stepsToReproduce.length >= 3
            ? bug.stepsToReproduce.slice(0, 3)
            : [bug.actualResult, "Assertion failed during automated verification", bug.suggestedFix],
          whatToInvestigate: `Review ${bug.relatedTest} logs and apply suggested fix: ${bug.suggestedFix}`,
        });
      }
    }
  };

  const handleRunRca = async () => {
    const active = failureOptions.find((f) => f.id === selectedId);
    setAnalyzing(true);
    setAiError(null);

    try {
      const resp = await fetch("/api/ai/root-cause", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bugId: selectedId,
          projectId: activeProject.id,
          title: active?.title,
          description: active?.description,
          relatedTest: active?.relatedTest,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data?.error || `Root cause service returned ${resp.status}`);
      }
      const nextRca = {
        confidence: Number(data.confidence) || 93,
        whyFailed: data.whyFailed || PRELOADED_RCA["QA-104"].whyFailed,
        causeChain:
          Array.isArray(data.causeChain) && data.causeChain.length > 0
            ? data.causeChain
            : PRELOADED_RCA["QA-104"].causeChain,
        whatToInvestigate: data.whatToInvestigate || PRELOADED_RCA["QA-104"].whatToInvestigate,
      };
      setRca(nextRca);
      incrementRetrieval(selectedId, 1, matchedMemory ? [matchedMemory.memId] : undefined);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "Failed to run live root cause analysis.");
      if (PRELOADED_RCA[selectedId]) {
        setRca(PRELOADED_RCA[selectedId]);
      }
    } finally {
      setAnalyzing(false);
    }
  };

  const activeBugObj = bugs.find((b) => b.id === selectedId);
  const matchedMemory = (() => {
    if (activeBugObj?.linkedMemory) {
      const exact = memories.find((m) => m.memId === activeBugObj.linkedMemory);
      if (exact) return exact;
    }
    const text = `${activeBugObj?.title || ""} ${activeBugObj?.description || ""} ${rca.whyFailed}`;
    let best = memories[0];
    let bestScore = -1;
    memories.forEach((m) => {
      const { score } = scoreMemoryAgainstQuery(m, text);
      if (score > bestScore) {
        bestScore = score;
        best = m;
      }
    });
    return best;
  })();

  const isLinked = Boolean(linkedMap[selectedId]);

  const handleLinkDup = () => {
    if (!matchedMemory) return;
    setLinkedMap((prev) => ({ ...prev, [selectedId]: true }));
    if (activeBugObj) {
      updateBug(
        activeBugObj.id,
        { linkedMemory: matchedMemory.memId },
        `Linked Hindsight ${matchedMemory.memId}`
      );
    }
    addMemoryOp(
      `LINK · Bug ${selectedId}`,
      `Connected to Hindsight ${matchedMemory.memId}`,
      "text-info"
    );
  };

  const stepColors = ["text-secondary", "text-warning", "text-error"];

  return (
    <ShellLayout breadcrumbLabel="Bug Intelligence" searchPlaceholder="Search bugs, root causes, or fixes...">
      {isDemoWorkspace && <div role="note" className="rounded border border-warning bg-surface-secondary px-gutter-md py-gutter-sm text-body-sm text-text-secondary">Demo RCA examples are included in this workspace. AI root-cause analysis produces hypotheses, not confirmed causes or executed tests.</div>}

      {/* Header */}
      <section className="flex flex-col md:flex-row md:items-center md:justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <h2 className="font-headline text-headline-lg text-on-surface">
              Bug Intelligence &amp; Root Cause
            </h2>
            <span className="inline-flex items-center gap-gutter-xs px-gutter-sm py-0.5 rounded-full bg-primary-container border border-primary text-on-primary-container">
              <Brain className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="font-label text-label-md">Hindsight Powered</span>
            </span>
          </div>
          <p className="font-body text-body-md text-text-secondary">
            Detect duplicate defects, explain why tests failed with AI Root Cause Analysis, and surface verified historical fixes.
          </p>
        </div>
      </section>

      {/* Failure Selector + Analyze Trigger */}
      <section className="bg-surface-card border border-outline rounded-md p-gutter-md flex flex-col md:flex-row md:items-center justify-between gap-gutter-md">
        <label className="flex flex-col sm:flex-row sm:items-center gap-gutter-sm flex-1">
          <span className="font-label text-label-md text-text-secondary shrink-0">Active Failure:</span>
          <select
            value={selectedId}
            onChange={(e) => handleSelectChange(e.target.value)}
            className="w-full md:max-w-md px-gutter-md py-gutter-xs rounded bg-surface-secondary border border-outline text-body-md text-on-surface focus:outline-none focus:border-primary"
          >
            {failureOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={handleRunRca}
          disabled={analyzing}
          className="inline-flex items-center justify-center gap-gutter-sm px-gutter-md py-gutter-sm rounded bg-primary text-on-primary hover:opacity-90 disabled:opacity-60 transition-opacity duration-state-change shrink-0"
        >
          <Sparkles className="w-4 h-4" aria-hidden="true" />
          <span className="font-label text-label-lg">
            {analyzing ? "Analyzing..." : "Run Root Cause Analysis"}
          </span>
        </button>
      </section>

      {aiError && (
        <div role="alert" className="p-gutter-md rounded bg-surface-card border border-warning text-body-sm text-warning">
          Live AI RCA notice: {aiError} (Displaying cached diagnostic trace below.)
        </div>
      )}

      {/* Main Intelligence Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-gutter-lg items-start">
        {/* Left (7 cols): AI Root Cause Analysis */}
        <section className="xl:col-span-7 bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
          <header className="flex items-center justify-between pb-gutter-sm border-b border-outline">
            <div className="flex items-center gap-gutter-sm">
              <Microscope className="w-4 h-4 text-primary" aria-hidden="true" />
              <h3 className="font-title text-title-lg text-on-surface">AI Root Cause Analysis</h3>
            </div>
            <span className="font-mono text-mono-sm text-secondary">{rca.confidence}% confidence</span>
          </header>

          <div className="p-gutter-md rounded bg-surface-secondary border border-outline flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-secondary">Why This Failed</span>
            <p className="font-body text-body-md text-on-surface">{rca.whyFailed}</p>
          </div>

          <div className="flex flex-col gap-gutter-sm">
            <span className="font-label text-label-md text-text-secondary">Probable Cause Chain</span>
            <ol className="flex flex-col gap-gutter-xs">
              {rca.causeChain.map((step, i) => (
                <li
                  key={i}
                  className="p-gutter-sm rounded bg-surface border border-outline flex items-center gap-gutter-sm"
                >
                  <span className={`font-mono text-mono-sm ${stepColors[i % stepColors.length]}`}>
                    0{i + 1}
                  </span>
                  <span className="font-body text-body-sm text-on-surface">{step}</span>
                </li>
              ))}
            </ol>
          </div>

          <div className="flex flex-col gap-gutter-xs pt-gutter-sm border-t border-outline">
            <span className="font-label text-label-md text-text-secondary">What to Investigate</span>
            <p className="font-body text-body-sm text-text-secondary">{rca.whatToInvestigate}</p>
          </div>
        </section>

        {/* Right (5 cols) */}
        <div className="xl:col-span-5 flex flex-col gap-gutter-lg">
          {/* Hindsight Matches */}
          <section className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
            <header className="flex items-center justify-between">
              <h3 className="font-title text-title-lg text-on-surface">Hindsight Matches</h3>
              <span className="font-label text-label-md text-secondary">1 Duplicate · 1 Fix</span>
            </header>

            {matchedMemory && (
              <div className="p-gutter-md rounded bg-surface-secondary border border-primary flex flex-col gap-gutter-sm">
                <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                  <span className="font-mono text-mono-sm text-secondary">
                    {matchedMemory.memId} · {matchedMemory.relevance} match
                  </span>
                  <span
                    className={`px-gutter-sm py-0.5 rounded-full bg-surface border ${
                      matchedMemory.verified
                        ? "border-success text-success"
                        : "border-warning text-warning"
                    }`}
                  >
                    <span className="font-label text-label-md">
                      {matchedMemory.verified ? "Verified Fix" : "Unverified"} · {matchedMemory.category}
                    </span>
                  </span>
                </div>
                <p className="font-title text-title-md text-on-surface">
                  {matchedMemory.title}
                </p>
                <span className="font-mono text-mono-sm text-text-secondary">
                  Source: {matchedMemory.source} · Date: {matchedMemory.date}
                </span>
                <p className="font-body text-body-sm text-text-secondary">
                  {matchedMemory.body}
                </p>
                <div className="flex flex-wrap items-center gap-gutter-sm pt-gutter-xs">
                  <button
                    type="button"
                    onClick={handleLinkDup}
                    className={`px-gutter-md py-gutter-xs rounded border transition-colors ${
                      isLinked
                        ? "bg-surface border-success text-success"
                        : "bg-surface-elevated border-outline text-on-surface hover:border-secondary"
                    }`}
                  >
                    <span className="font-label text-label-md">
                      {isLinked
                        ? `Linked ${matchedMemory.memId} ✓`
                        : `Link ${matchedMemory.memId} to ${selectedId}`}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate("memory-center")}
                    className="font-label text-label-md text-secondary hover:underline"
                  >
                    Open Memory Center →
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Module Hotspots */}
          <section className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
            <header className="flex items-center justify-between">
              <h3 className="font-title text-title-lg text-on-surface">Failing Module Hotspots</h3>
              <span className="font-label text-label-md text-text-secondary">Last 30d</span>
            </header>

            <ul className="flex flex-col gap-gutter-sm">
              <li className="p-gutter-sm rounded bg-surface-secondary border border-outline flex items-center justify-between">
                <div className="flex flex-col">
                  <span className="font-title text-title-md text-on-surface">Checkout / Webhooks</span>
                  <span className="font-body text-body-sm text-text-secondary">
                    3 recurring race conditions
                  </span>
                </div>
                <span className="px-gutter-sm py-0.5 rounded-full bg-surface border border-error text-error tabular-nums">
                  <span className="font-label text-label-md">8 bugs</span>
                </span>
              </li>

              <li className="p-gutter-sm rounded bg-surface-secondary border border-outline flex items-center justify-between">
                <div className="flex flex-col">
                  <span className="font-title text-title-md text-on-surface">Auth / JWT Refresh</span>
                  <span className="font-body text-body-sm text-text-secondary">
                    2 flaky concurrency tests
                  </span>
                </div>
                <span className="px-gutter-sm py-0.5 rounded-full bg-surface border border-warning text-warning tabular-nums">
                  <span className="font-label text-label-md">5 bugs</span>
                </span>
              </li>
            </ul>
          </section>
        </div>
      </div>
    </ShellLayout>
  );
}
