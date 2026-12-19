import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertCircle,
  Brain,
  Bug,
  CheckCircle2,
  Database,
  FlaskConical,
  Plus,
  RefreshCw,
  Repeat,
  Save,
  Search,
  ShieldAlert,
  Sparkles,
  Unplug,
} from "lucide-react";
import { ShellLayout } from "../components/ShellLayout";
import { useWorkspace } from "../context/WorkspaceContext";
import { MemoryCategory, MemoryNode } from "../types";

type MemoryCenterState = "Success" | "Loading" | "Disconnected" | "Empty" | "Error";
type LoopTab = "retain" | "recall" | "reflect";

const CATEGORIES: Array<"all" | MemoryCategory> = [
  "all",
  "Previous test results",
  "Repeated bugs",
  "Known issues",
  "Successful fixes",
  "Application behaviour",
  "Testing patterns",
  "Developer observations",
];

function categoryTagTone(cat: MemoryCategory): string {
  switch (cat) {
    case "Successful fixes":
      return "text-secondary";
    case "Repeated bugs":
      return "text-error";
    case "Testing patterns":
      return "text-info";
    case "Known issues":
      return "text-warning";
    default:
      return "text-success";
  }
}

function mapHindsightMemory(raw: unknown, index: number): MemoryNode {
  const item = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const metadata = item.metadata && typeof item.metadata === "object" ? item.metadata as Record<string, unknown> : {};
  const body = String(item.text || item.content || item.memory || JSON.stringify(raw));
  const dateValue = item.created_at || item.createdAt || metadata.retainedAt || Date.now();
  const parsed = new Date(dateValue as string | number);
  const date = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const categoryNames: MemoryCategory[] = ["Previous test results", "Repeated bugs", "Known issues", "Successful fixes", "Application behaviour", "Testing patterns", "Developer observations"];
  const rawCategory = metadata.category;
  const category = categoryNames.includes(rawCategory as MemoryCategory) ? rawCategory as MemoryCategory : "Developer observations";
  const verified = metadata.verified === true;
  return {
    memId: String(metadata.memId || item.id || item.memory_id || ("HINDSIGHT-" + (index + 1))),
    category, title: String(metadata.title || body.slice(0, 96)), body,
    fix: typeof metadata.fix === "string" ? metadata.fix : undefined,
    reason: verified ? "Developer-confirmed verified fix" : "Hindsight workspace memory",
    date: date.toISOString().replace("T", " ").slice(0, 19) + " UTC",
    shortDate: date.toLocaleDateString(), confidence: verified ? "Verified" : "Unverified",
    relevance: typeof item.score === "number" ? String(Math.round(item.score * 100)) + "%" : "Hindsight",
    source: String(metadata.source || "Hindsight Memory Center"),
    test: String(metadata.test || "Not specified"), bug: String(metadata.bug || "Not specified"),
    recalls: 1, verified, projectId: typeof metadata.projectId === "string" ? metadata.projectId : undefined,
  };
}

async function hindsightRequest(operation: "status" | "retain" | "recall" | "reflect", payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = await fetch("/api/hindsight/" + operation, {
    method: "POST", credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof data.message === "string" ? data.message : ("Hindsight " + operation + " failed (" + response.status + ")"));
  return data;
}
export function MemoryCenterPage() {
  const {
    memories,
    confirmedTasks,
    activeProject,
    currentUser,
    totalMemoryCount,
    recentMemoryCount,
    retrievalCount,
    confirmSaveMemory,
    incrementRetrieval,
    recentOps,
    addMemoryOp,
    globalSearch,
    navigate,
  } = useWorkspace();

  const [mcState, setMcState] = useState<MemoryCenterState>("Loading");
  const [connectionMessage, setConnectionMessage] = useState("Checking the authenticated Hindsight connection...");
  const [remoteMemories, setRemoteMemories] = useState<MemoryNode[]>([]);

  const checkHindsightConnection = async () => {
    setMcState("Loading");
    setConnectionMessage("Checking the authenticated Hindsight connection...");
    try {
      const result = await hindsightRequest("status", { projectId: activeProject.id });
      setMcState("Success");
      setConnectionMessage(typeof result.message === "string" ? result.message : "Hindsight API and scoped bank are reachable.");
    } catch (error) {
      setMcState("Disconnected");
      setConnectionMessage(error instanceof Error ? error.message : "Could not reach Hindsight.");
    }
  };

  useEffect(() => {
    void checkHindsightConnection();
  }, [activeProject.id, currentUser.email]);
  const [loopTab, setLoopTab] = useState<LoopTab>("retain");

  // Retain state (developer-confirmed only)
  const [retainTitle, setRetainTitle] = useState(
    "Stripe webhook SETNX idempotency fix (QA-104)"
  );
  const [retainCategory, setRetainCategory] = useState<MemoryCategory>("Developer observations");
  const [retainBody, setRetainBody] = useState(
    "Acquiring a Redis SETNX lock by event.id before markPaid() prevents duplicate order mutations under concurrent Stripe webhook retries."
  );
  const [verifiedByPassingRun, setVerifiedByPassingRun] = useState(false);
  const [retainNotice, setRetainNotice] = useState<{
    memId: string;
    duplicate: boolean;
    verified: boolean;
    backendError: string;
  } | null>(null);
  const [retainValidationError, setRetainValidationError] = useState<string | null>(null);

  // Recall state
  const [recallQuery, setRecallQuery] = useState("webhook retry idempotency");
  const [recalledList, setRecalledList] = useState<Array<{ entry: MemoryNode; score: number }>>([]);
  const [recallNotice, setRecallNotice] = useState<string | null>(null);

  // Reflect state
  const [reflectTask, setReflectTask] = useState("Stripe webhook retry & idempotency regression plan");
  const [reflectText, setReflectText] = useState(
    "1. Send 2 concurrent POST /api/webhook payloads with identical event.id. 2. Assert Redis SETNX idempotency lock prevents duplicate markPaid() writes (recalled from MEM-412)."
  );
  const [reflectSource, setReflectSource] = useState("Source: QA-104 · TEST-209");

  // Explorer state
  const [activeCategory, setActiveCategory] = useState<"all" | MemoryCategory>("all");
  const [localSearch, setLocalSearch] = useState("");
  const [selectedMemId, setSelectedMemId] = useState<string>(memories[0]?.memId || "");

  const runRecall = async (queryOverride?: string): Promise<Array<{ entry: MemoryNode; score: number }>> => {
    const q = (queryOverride ?? recallQuery).trim();
    if (!q) { setRecalledList([]); setRecallNotice("Enter a search query to recall memories."); return []; }
    try {
      const data = await hindsightRequest("recall", { query: q, projectId: activeProject.id });
      const raw = Array.isArray(data.memories) ? data.memories : [];
      const scored = raw.slice(0, 5).map((item, index) => {
        const entry = mapHindsightMemory(item, index);
        const score = item && typeof item === "object" && typeof (item as Record<string, unknown>).score === "number" ? Number((item as Record<string, unknown>).score) : 0.8;
        return { entry, score: Math.max(0, Math.min(1, score)) };
      });
      setRecalledList(scored);
      setRemoteMemories(scored.map((item) => item.entry));
      setRecallNotice(scored.length ? ("Retrieved " + scored.length + " item(s) from Hindsight for " + currentUser.email + " / " + activeProject.id + ".") : ("No matching memories in the Hindsight bank for " + activeProject.name + "."));
      if (scored.length) incrementRetrieval(q, scored.length, scored.map((item) => item.entry.memId));
      addMemoryOp("RECALL · Hindsight", scored.length + " result(s) · " + activeProject.id, "text-info");
      return scored;
    } catch (error) {
      setRecalledList([]);
      setRecallNotice(error instanceof Error ? error.message : "Hindsight recall failed.");
      return [];
    }
  };

  const runReflect = async (_resultsInput?: Array<{ entry: MemoryNode; score: number }>) => {
    const q = recallQuery.trim() || "regression verification";
    setReflectTask("Regression plan for \"" + q + "\"");
    try {
      const data = await hindsightRequest("reflect", { query: q, projectId: activeProject.id, context: "AUTOPILOT QA project " + activeProject.id + "; developer-confirmed fixes and observations only." });
      setReflectText(typeof data.answer === "string" && data.answer.trim() ? data.answer : "Hindsight returned no synthesis text for this query.");
      const basedOn = Array.isArray(data.basedOn) ? data.basedOn : [];
      setReflectSource("Hindsight · " + basedOn.length + " source reference(s) · " + activeProject.id);
      addMemoryOp("REFLECT · Hindsight", "Synthesis completed · " + activeProject.id, "text-info");
    } catch (error) {
      setReflectText(error instanceof Error ? error.message : "Hindsight reflect failed.");
      setReflectSource("Source: Hindsight unavailable");
    }
  };

  const handleRetainSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!retainTitle.trim() || !retainBody.trim()) { setRetainValidationError("Summary title and observation/fix details are both required."); return; }
    setRetainValidationError(null);
    const source = "Memory Center · " + activeProject.name;
    try {
      const res = await confirmSaveMemory({ origin: "Memory Center", title: retainTitle.trim(), body: retainBody.trim(), category: verifiedByPassingRun ? "Successful fixes" : retainCategory, fix: retainBody.trim(), source, verifiedByPassingRun });
      setRetainNotice({ memId: res.memory.memId, duplicate: res.duplicate, verified: Boolean(res.memory.verified), backendError: res.backendError });
      setSelectedMemId(res.memory.memId);
      setRecallQuery(retainTitle.trim().split(/\s+/).slice(0, 4).join(" "));
      addMemoryOp("RETAIN · Hindsight", res.memory.memId + " · " + activeProject.id, "text-success");
    } catch (error) {
      setRetainNotice({ memId: "NOT-SAVED", duplicate: false, verified: false, backendError: error instanceof Error ? error.message : "Hindsight retain failed. Nothing was marked as saved." });
    }
  };
  const explorerMemories = useMemo(() => {
    const remoteIds = new Set(remoteMemories.map((memory) => memory.memId));
    return [...remoteMemories, ...memories.filter((memory) => !remoteIds.has(memory.memId))];
  }, [memories, remoteMemories]);

  const filteredMemories = useMemo(() => {
    const q = (localSearch || globalSearch).trim().toLowerCase();
    return explorerMemories.filter((m) => {
      const okCat = activeCategory === "all" || m.category === activeCategory;
      const okQuery =
        !q ||
        m.memId.toLowerCase().includes(q) ||
        m.title.toLowerCase().includes(q) ||
        m.body.toLowerCase().includes(q) ||
        m.source.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q);
      return okCat && okQuery;
    });
  }, [explorerMemories, activeCategory, localSearch, globalSearch]);

  const selectedMemory =
    explorerMemories.find((m) => m.memId === selectedMemId) || filteredMemories[0] || explorerMemories[0];

  const stateNotice = mcState === "Loading"
    ? { title: "Checking Hindsight connection...", desc: "Verifying the API key and authenticated developer/project bank.", icon: RefreshCw, tone: "text-running" }
    : mcState === "Disconnected"
      ? { title: "Hindsight is disconnected", desc: connectionMessage, icon: Unplug, tone: "text-warning" }
      : null;

  return (
    <ShellLayout breadcrumbLabel="Memory Center" searchPlaceholder="Search memories, tests, or bugs...">
      {["dhanraj@codecatalyst.dev", "codecatalystera@gmail.com"].includes(currentUser.email.toLowerCase()) && activeProject.id === "proj-core" && <div role="note" className="rounded border border-warning bg-surface-secondary px-gutter-md py-gutter-sm text-body-sm text-text-secondary">Seeded example memories are shown in this default workspace. New Retain actions are stored in remote Hindsight; seeded examples are not remote-retained memories.</div>}

      {/* Header & Service State Switcher */}
      <section className="flex flex-col md:flex-row md:items-center md:justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <h2 className="font-headline text-headline-lg text-on-surface">Hindsight Memory Center</h2>
            <span className="inline-flex items-center gap-gutter-xs px-gutter-sm py-0.5 rounded-full bg-surface-card border border-info text-info">
              <Database className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="font-label text-label-md">
                {activeProject.name} · {currentUser.email}
              </span>
            </span>
          </div>
          <p className="font-body text-body-md text-text-secondary">
            Store developer-confirmed tasks and verified fixes, inspect memory ID/source/date provenance, and isolate history per user and project.
          </p>
        </div>

        <div className="flex items-center gap-gutter-sm shrink-0">
          <span className={`px-gutter-sm py-gutter-xs rounded-full border font-label text-label-md ${
            mcState === "Success" ? "border-success text-success bg-surface" :
            mcState === "Loading" ? "border-info text-info bg-surface" :
            "border-warning text-warning bg-surface"
          }`} role="status" aria-live="polite">
            {mcState === "Success" ? "Connected" : mcState === "Loading" ? "Checking..." : "Disconnected"}
          </span>
          <button type="button" onClick={() => void checkHindsightConnection()} disabled={mcState === "Loading"} className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded bg-surface-card border border-outline text-on-surface disabled:opacity-50">
            <RefreshCw className={`w-4 h-4 ${mcState === "Loading" ? "animate-spin" : ""}`} aria-hidden="true" />
            <span className="font-label text-label-md">Check connection</span>
          </button>
        </div>
      </section>

      {stateNotice ? (
        <section
          role="status"
          aria-live="polite"
          className="bg-surface-card border border-outline rounded-md p-gutter-xl flex flex-col items-center text-center gap-gutter-md"
        >
          <div className="w-12 h-12 rounded-full bg-surface-elevated border border-outline flex items-center justify-center">
            <stateNotice.icon
              className={`w-6 h-6 ${stateNotice.tone} ${mcState === "Loading" ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
          </div>
          <div className="flex flex-col gap-gutter-xs max-w-lg">
            <h3 className="font-headline text-headline-sm text-on-surface">{stateNotice.title}</h3>
            <p className="font-body text-body-md text-text-secondary">{stateNotice.desc}</p>
          </div>
          <button
            type="button"
            onClick={() => void checkHindsightConnection()}
            className="inline-flex items-center gap-gutter-sm px-gutter-md py-gutter-sm rounded bg-primary text-on-primary hover:opacity-90 transition-opacity duration-state-change"
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            <span className="font-label text-label-lg">Return to Memory Center</span>
          </button>
        </section>
      ) : (
        <div className="flex flex-col gap-gutter-lg">
          {/* 4 Memory KPI Cards */}
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-md items-stretch">
            <article className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col justify-between gap-gutter-sm">
              <header className="flex items-center justify-between">
                <span className="font-label text-label-md text-text-secondary">Scoped Memories</span>
                <Brain className="w-4 h-4 text-primary" aria-hidden="true" />
              </header>
              <div className="flex items-baseline justify-between gap-gutter-sm">
                <span className="font-headline text-headline-lg text-on-surface tabular-nums">
                  {explorerMemories.length || totalMemoryCount}
                </span>
                <span className="font-label text-label-md text-secondary tabular-nums">
                  {activeProject.id}
                </span>
              </div>
              <p className="font-body text-body-sm text-text-secondary">Isolated to current project</p>
            </article>

            <article className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col justify-between gap-gutter-sm">
              <header className="flex items-center justify-between">
                <span className="font-label text-label-md text-text-secondary">Confirmed Entries</span>
                <Sparkles className="w-4 h-4 text-secondary" aria-hidden="true" />
              </header>
              <div className="flex items-baseline justify-between gap-gutter-sm">
                <span className="font-headline text-headline-lg text-on-surface tabular-nums">
                  {recentMemoryCount}
                </span>
                <span className="font-label text-label-md text-success tabular-nums">Confirmed only</span>
              </div>
              <p className="font-body text-body-sm text-text-secondary">Verified vs unverified tagged</p>
            </article>

            <article className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col justify-between gap-gutter-sm">
              <header className="flex items-center justify-between">
                <span className="font-label text-label-md text-text-secondary">Retrieval Activity</span>
                <Activity className="w-4 h-4 text-running" aria-hidden="true" />
              </header>
              <div className="flex items-baseline justify-between gap-gutter-sm">
                <span className="font-headline text-headline-lg text-on-surface tabular-nums">
                  {retrievalCount}
                </span>
                <span className="font-label text-label-md text-running tabular-nums">Session recall</span>
              </div>
              <p className="font-body text-body-sm text-text-secondary">Context hits with provenance</p>
            </article>

            <article className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col justify-between gap-gutter-sm">
              <header className="flex items-center justify-between">
                <span className="font-label text-label-md text-text-secondary">Backend Sync</span>
                <Repeat className="w-4 h-4 text-warning" aria-hidden="true" />
              </header>
              <div className="flex items-baseline justify-between gap-gutter-sm">
                <span className="font-headline text-headline-md text-on-surface">Hindsight</span>
                <span className={`font-label text-label-md ${mcState === "Success" ? "text-success" : mcState === "Loading" ? "text-info" : "text-warning"}`}>{mcState === "Success" ? "Connected" : mcState === "Loading" ? "Checking" : "Disconnected"}</span>
              </div>
              <p className="font-body text-body-sm text-text-secondary">
                {connectionMessage}
              </p>
            </article>
          </section>

          {/* Interactive Hindsight Loop */}
          <section className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
            <header className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-gutter-md pb-gutter-md border-b border-outline">
              <div className="flex flex-col gap-gutter-xs">
                <h3 className="font-title text-title-lg text-on-surface">
                  Hindsight Workflow — Confirm, Recall &amp; Reflect
                </h3>
                <p className="font-body text-body-sm text-text-secondary">
                  Only explicit developer confirmations are stored. Recalled items always show Memory ID, source, date, and verified status.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-gutter-xs" role="tablist">
                {[
                  { id: "retain" as LoopTab, label: "1. Confirm & Save", icon: Save },
                  { id: "recall" as LoopTab, label: "2. Recall", icon: Search },
                  { id: "reflect" as LoopTab, label: "3. Reflect", icon: Sparkles },
                ].map((tab) => {
                  const Icon = tab.icon;
                  const active = loopTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        setLoopTab(tab.id);
                        if (tab.id === "recall") void runRecall();
                        if (tab.id === "reflect") void runReflect();
                      }}
                      className={`inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded transition-colors ${
                        active
                          ? "bg-primary text-on-primary"
                          : "bg-surface-secondary border border-outline text-text-secondary hover:text-on-surface"
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span className="font-label text-label-md">{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            </header>

            {loopTab === "retain" && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
                <form onSubmit={handleRetainSubmit} className="lg:col-span-7 flex flex-col gap-gutter-md">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
                    <label className="flex flex-col gap-gutter-xs">
                      <span className="font-label text-label-md text-on-surface">Task Summary Title</span>
                      <input
                        type="text"
                        value={retainTitle}
                        onChange={(e) => setRetainTitle(e.target.value)}
                        className="w-full px-gutter-md py-gutter-xs rounded bg-surface-secondary border border-outline text-body-sm text-on-surface focus:outline-none focus:border-primary"
                      />
                    </label>
                    <label className="flex flex-col gap-gutter-xs">
                      <span className="font-label text-label-md text-on-surface">Memory Category</span>
                      <select
                        value={verifiedByPassingRun ? "Successful fixes" : retainCategory}
                        disabled={verifiedByPassingRun}
                        onChange={(e) => setRetainCategory(e.target.value as MemoryCategory)}
                        className="w-full px-gutter-md py-gutter-xs rounded bg-surface-secondary border border-outline text-body-sm text-on-surface focus:outline-none focus:border-primary disabled:opacity-60"
                      >
                        {CATEGORIES.filter((c) => c !== "all" && c !== "Successful fixes").map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                        {verifiedByPassingRun && <option value="Successful fixes">Successful fixes</option>}
                      </select>
                    </label>
                  </div>

                  <label className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-md text-on-surface">
                      Confirmed Task Details / Fix
                    </span>
                    <textarea
                      rows={3}
                      value={retainBody}
                      onChange={(e) => setRetainBody(e.target.value)}
                      className="w-full px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-sm text-on-surface focus:outline-none focus:border-primary"
                    />
                  </label>

                  <label className="inline-flex items-center gap-gutter-xs cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={verifiedByPassingRun}
                      onChange={(e) => setVerifiedByPassingRun(e.target.checked)}
                      className="rounded border-outline bg-surface-secondary accent-success"
                    />
                    <span className="font-body text-body-sm text-on-surface">
                      Confirm this fix passed an automated test run (required to mark as Verified Fix)
                    </span>
                  </label>

                  {retainValidationError && (
                    <p role="alert" className="font-body text-body-sm text-error">
                      {retainValidationError}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                    <span className="font-mono text-mono-sm text-text-secondary">
                      Scope: {activeProject.id} · Deduplicated automatically
                    </span>
                    <button
                      type="submit"
                      className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-primary text-on-primary hover:opacity-90"
                    >
                      <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span className="font-label text-label-md">Confirm &amp; Save Memory</span>
                    </button>
                  </div>
                </form>

                <div className="lg:col-span-5 bg-surface-secondary border border-outline rounded p-gutter-md flex flex-col gap-gutter-sm">
                  <div className="flex items-center justify-between">
                    <span className="font-label text-label-md text-secondary">Save Status</span>
                    <span
                      className={`font-mono text-mono-sm ${
                        retainNotice ? (retainNotice.duplicate ? "text-warning" : "text-success") : "text-text-secondary"
                      }`}
                    >
                      {retainNotice
                        ? retainNotice.duplicate
                          ? `Duplicate (${retainNotice.memId})`
                          : `Saved (${retainNotice.memId})`
                        : "Ready"}
                    </span>
                  </div>
                  {retainNotice ? (
                    <>
                      <p className="font-body text-body-sm text-on-surface">
                        {retainNotice.duplicate
                          ? `Duplicate submission detected and merged cleanly under ${retainNotice.memId}.`
                          : `Confirmed and stored as ${retainNotice.memId} (${
                              retainNotice.verified ? "Verified Fix" : "Unverified Note"
                            }).`}
                      </p>
                      <p role="status" className={`font-body text-body-sm ${retainNotice.memId === "NOT-SAVED" ? "text-error" : "text-success"}`}>
                        {retainNotice.backendError}
                      </p>
                      <div className="pt-gutter-xs border-t border-outline flex items-center justify-between gap-gutter-sm">
                        <span className="font-mono text-mono-sm text-secondary">{retainNotice.memId}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setLoopTab("recall");
                            void runRecall();
                          }}
                          className="font-label text-label-md text-secondary hover:underline"
                        >
                          Test Recall Now →
                        </button>
                      </div>
                    </>
                  ) : (
                    <p className="font-body text-body-sm text-text-secondary">
                      Confirm task details on the left to save into your scoped Hindsight workspace. Duplicate titles/fixes are safely deduplicated.
                    </p>
                  )}
                </div>
              </div>
            )}

            {loopTab === "recall" && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
                <div className="lg:col-span-5 flex flex-col gap-gutter-md">
                  <div className="flex flex-col gap-gutter-xs">
                    <label htmlFor="recall-query" className="font-label text-label-md text-on-surface">
                      Query Confirmed Memories
                    </label>
                    <div className="flex gap-gutter-xs">
                      <input
                        id="recall-query"
                        type="text"
                        value={recallQuery}
                        onChange={(e) => setRecallQuery(e.target.value)}
                        className="flex-1 min-w-0 px-gutter-md py-gutter-xs rounded bg-surface-secondary border border-outline text-body-sm text-on-surface focus:outline-none focus:border-secondary"
                      />
                      <button
                        type="button"
                        onClick={() => void runRecall()}
                        className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-primary text-on-primary hover:opacity-90 shrink-0"
                      >
                        <Search className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span className="font-label text-label-md">Recall</span>
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-gutter-xs">
                    <span className="font-label text-label-sm text-text-secondary">Presets:</span>
                    {[
                      { label: "Webhook Retry", q: "webhook retry idempotency" },
                      { label: "JWT 401", q: "JWT refresh 401" },
                      { label: "Rate Limit 429", q: "rate limiter burst 429" },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setRecallQuery(preset.q);
                          void runRecall(preset.q);
                        }}
                        className="px-gutter-sm py-0.5 rounded bg-surface-secondary border border-outline text-text-secondary hover:text-on-surface font-label text-label-sm"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  {recallNotice && (
                    <p role="status" className="font-body text-body-sm text-warning">
                      {recallNotice}
                    </p>
                  )}
                </div>

                <div className="lg:col-span-7 bg-surface-secondary border border-outline rounded p-gutter-md flex flex-col gap-gutter-sm">
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <span className="font-label text-label-md text-secondary">
                      Recalled Context (Memory ID · Source · Date · Verified Status)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setLoopTab("reflect");
                        void runReflect();
                      }}
                      className="font-label text-label-md text-secondary hover:underline"
                    >
                      Apply in Reflect →
                    </button>
                  </div>
                  <div className="flex flex-col gap-gutter-xs">
                    {recalledList.length === 0 ? (
                      <p className="font-body text-body-sm text-text-secondary">
                        No memories recalled for this query yet.
                      </p>
                    ) : (
                      recalledList.map(({ entry, score }) => (
                        <div
                          key={entry.memId}
                          className="p-gutter-sm rounded bg-surface border border-outline flex items-start justify-between gap-gutter-sm"
                        >
                          <div className="flex flex-col gap-gutter-xs min-w-0">
                            <div className="flex flex-wrap items-center gap-gutter-xs">
                              <span className="font-mono text-mono-sm text-secondary">{entry.memId}</span>
                              <span className="font-label text-label-md text-on-surface">{entry.title}</span>
                              <span
                                className={`inline-flex items-center gap-1 px-gutter-xs py-0.5 rounded-full border font-label text-label-sm ${
                                  entry.verified
                                    ? "border-success text-success"
                                    : "border-warning text-warning"
                                }`}
                              >
                                {entry.verified ? (
                                  <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                                ) : (
                                  <ShieldAlert className="w-3 h-3" aria-hidden="true" />
                                )}
                                <span>{entry.verified ? "Verified Fix" : "Unverified"}</span>
                              </span>
                            </div>
                            <span className="font-mono text-mono-sm text-text-secondary">
                              Source: {entry.source} · Date: {entry.date}
                            </span>
                            <span className="font-body text-body-sm text-on-surface">
                              {entry.fix || entry.body}
                            </span>
                          </div>
                          <span className="font-mono text-mono-sm text-success shrink-0 tabular-nums">
                            {Math.round(score * 100)}% relevance
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}

            {loopTab === "reflect" && (
              <div className="flex flex-col gap-gutter-md">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-sm">
                  <div className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-md text-on-surface">
                      Target Task: <span className="font-mono text-secondary">{reflectTask}</span>
                    </span>
                    <span className="font-body text-body-sm text-text-secondary">
                      Compare a generic test plan against a regression plan informed by scoped Hindsight memories.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void runReflect()}
                    className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-primary text-on-primary hover:opacity-90 shrink-0"
                  >
                    <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span className="font-label text-label-md">Run Reflect Synthesis</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-md">
                  <div className="p-gutter-md rounded bg-surface-secondary border border-outline flex flex-col gap-gutter-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-label text-label-md text-text-secondary">
                        Without Memory (Baseline)
                      </span>
                      <span className="font-mono text-mono-sm text-warning">Generic</span>
                    </div>
                    <p className="font-body text-body-sm text-text-secondary">
                      1. Send a single POST request to /api/webhook and assert HTTP 200. (Misses concurrent duplicate event.id race.)
                    </p>
                  </div>

                  <div className="p-gutter-md rounded bg-surface-elevated border border-primary flex flex-col gap-gutter-xs">
                    <div className="flex items-center justify-between gap-gutter-sm">
                      <span className="font-label text-label-md text-on-surface">
                        With Memory Synthesis (Citations)
                      </span>
                      <span className="font-mono text-mono-sm text-success">{reflectSource}</span>
                    </div>
                    <p className="font-body text-body-sm text-on-surface">{reflectText}</p>
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Visualization Row */}
          <section className="grid grid-cols-1 lg:grid-cols-3 gap-gutter-lg items-stretch">
            <article className="lg:col-span-2 bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col justify-between gap-gutter-md">
              <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
                <div>
                  <h3 className="font-title text-title-lg text-on-surface">
                    Connected Testing Knowledge
                  </h3>
                  <p className="font-body text-body-sm text-text-secondary">
                    How Hindsight memories link test runs, bugs, and confirmed fixes
                  </p>
                </div>
                <div className="flex items-center gap-gutter-md">
                  <span className="inline-flex items-center gap-gutter-xs text-text-secondary">
                    <span className="w-2.5 h-2.5 rounded-full bg-primary" />
                    <span className="font-label text-label-md">Memory</span>
                  </span>
                  <span className="inline-flex items-center gap-gutter-xs text-text-secondary">
                    <span className="w-2.5 h-2.5 rounded-full bg-secondary" />
                    <span className="font-label text-label-md">Test</span>
                  </span>
                  <span className="inline-flex items-center gap-gutter-xs text-text-secondary">
                    <span className="w-2.5 h-2.5 rounded-full bg-error" />
                    <span className="font-label text-label-md">Bug</span>
                  </span>
                </div>
              </header>

              <div className="w-full bg-surface-secondary border border-outline rounded p-gutter-md">
                <svg
                  viewBox="0 0 640 210"
                  className="w-full h-52"
                  role="img"
                  aria-label="Memory relationship graph"
                >
                  <line x1="320" y1="105" x2="130" y2="50" stroke="#263449" strokeWidth="2" />
                  <line x1="320" y1="105" x2="130" y2="160" stroke="#263449" strokeWidth="2" />
                  <line x1="320" y1="105" x2="510" y2="50" stroke="#8B5CF6" strokeWidth="1.5" strokeDasharray="4 3" />
                  <line x1="320" y1="105" x2="510" y2="160" stroke="#22D3EE" strokeWidth="1.5" strokeDasharray="4 3" />

                  <g className="cursor-pointer" onClick={() => navigate("test-history")}>
                    <rect x="24" y="28" width="180" height="44" rx="8" fill="#151F33" stroke="#22D3EE" strokeWidth="1.5" />
                    <circle cx="42" cy="50" r="5" fill="#22D3EE" />
                    <text x="56" y="46" fill="#F8FAFC" fontSize="12" fontWeight="600">Checkout Webhook</text>
                    <text x="56" y="62" fill="#94A3B8" fontSize="11" className="font-mono">TEST-209 · Failed</text>
                  </g>

                  <g className="cursor-pointer" onClick={() => navigate("bug-detail", "QA-104")}>
                    <rect x="24" y="138" width="180" height="44" rx="8" fill="#151F33" stroke="#EF4444" strokeWidth="1.5" />
                    <circle cx="42" cy="160" r="5" fill="#EF4444" />
                    <text x="56" y="156" fill="#F8FAFC" fontSize="12" fontWeight="600">Signature Race Bug</text>
                    <text x="56" y="172" fill="#94A3B8" fontSize="11" className="font-mono">QA-104 · Critical</text>
                  </g>

                  <g className="cursor-pointer" onClick={() => setSelectedMemId("MEM-412")}>
                    <rect x="225" y="76" width="190" height="58" rx="12" fill="#1B2940" stroke="#8B5CF6" strokeWidth="2" />
                    <circle cx="245" cy="105" r="6" fill="#8B5CF6" />
                    <text x="260" y="99" fill="#F8FAFC" fontSize="12" fontWeight="600">Idempotency Key Fix</text>
                    <text x="260" y="117" fill="#94A3B8" fontSize="11">Verified Fix · MEM-412</text>
                  </g>

                  <g className="cursor-pointer" onClick={() => setActiveCategory("Testing patterns")}>
                    <rect x="440" y="28" width="176" height="44" rx="8" fill="#151F33" stroke="#263449" strokeWidth="1.5" />
                    <circle cx="458" cy="50" r="5" fill="#8B5CF6" />
                    <text x="472" y="46" fill="#F8FAFC" fontSize="12" fontWeight="600">Testing Patterns</text>
                    <text x="472" y="62" fill="#94A3B8" fontSize="11">Replay &amp; Concurrency</text>
                  </g>

                  <g className="cursor-pointer" onClick={() => setActiveCategory("Application behaviour")}>
                    <rect x="440" y="138" width="176" height="44" rx="8" fill="#151F33" stroke="#263449" strokeWidth="1.5" />
                    <circle cx="458" cy="160" r="5" fill="#22D3EE" />
                    <text x="472" y="156" fill="#F8FAFC" fontSize="12" fontWeight="600">App Behaviour</text>
                    <text x="472" y="172" fill="#94A3B8" fontSize="11">Stripe Retry Window</text>
                  </g>
                </svg>
              </div>
            </article>

            {/* Recent Operations */}
            <article className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
              <header className="flex items-center justify-between">
                <h3 className="font-title text-title-lg text-on-surface">Recent Operations</h3>
                <span className="font-label text-label-md text-text-secondary">Scoped Log</span>
              </header>

              {recentOps.length === 0 ? (
                <p className="font-body text-body-sm text-text-secondary">
                  No Hindsight operations recorded in {activeProject.name} yet.
                </p>
              ) : (
                <ul className="flex flex-col gap-gutter-sm">
                  {recentOps.map((op) => (
                    <li
                      key={op.id}
                      className="p-gutter-sm rounded bg-surface-secondary border border-outline flex items-center justify-between gap-gutter-sm"
                    >
                      <div className="flex flex-col gap-gutter-xs min-w-0">
                        <span className={`font-mono text-mono-sm ${op.toneClass}`}>{op.opType}</span>
                        <span className="font-body text-body-sm text-text-secondary truncate">
                          {op.summary}
                        </span>
                      </div>
                      <span className="font-mono text-mono-sm text-text-secondary tabular-nums shrink-0">
                        {op.time}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </article>
          </section>

          {/* Knowledge Explorer */}
          <section className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
            <header className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-gutter-md">
              <div>
                <h3 className="font-title text-title-lg text-on-surface">Knowledge Explorer</h3>
                <p className="font-body text-body-sm text-text-secondary">
                  Inspect Memory ID, source, date, and verification status within {activeProject.name}
                </p>
              </div>

              <div className="w-full lg:w-80">
                <label className="relative flex items-center">
                  <span className="sr-only">Search memories</span>
                  <span aria-hidden="true" className="absolute left-gutter-md text-text-secondary pointer-events-none">
                    <Search className="w-4 h-4" />
                  </span>
                  <input
                    type="search"
                    value={localSearch}
                    onChange={(e) => setLocalSearch(e.target.value)}
                    placeholder="Search memories..."
                    className="w-full pl-10 pr-gutter-md py-gutter-xs rounded bg-surface-secondary border border-outline text-body-sm text-on-surface placeholder-text-muted focus:outline-none focus:border-secondary"
                  />
                </label>
              </div>
            </header>

            <div className="flex flex-wrap items-center gap-gutter-xs" role="tablist">
              {CATEGORIES.map((cat) => {
                const active = activeCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveCategory(cat)}
                    className={`px-gutter-md py-gutter-xs rounded-full transition-colors ${
                      active
                        ? "bg-primary text-on-primary"
                        : "bg-surface-secondary border border-outline text-text-secondary hover:text-on-surface"
                    }`}
                  >
                    <span className="font-label text-label-md">
                      {cat === "all" ? "All Categories" : cat}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
              <div className="lg:col-span-7 flex flex-col gap-gutter-sm">
                {filteredMemories.length === 0 ? (
                  <div className="p-gutter-lg rounded bg-surface-secondary border border-outline text-center font-body text-body-sm text-text-secondary">
                    No scoped memories match the selected category or search query in {activeProject.name}.
                  </div>
                ) : (
                  filteredMemories.map((mem) => {
                    const isSelected = selectedMemory?.memId === mem.memId;
                    return (
                      <button
                        key={mem.memId}
                        type="button"
                        onClick={() => setSelectedMemId(mem.memId)}
                        className={`text-left p-gutter-md rounded border flex flex-col gap-gutter-xs transition-colors ${
                          isSelected
                            ? "bg-surface-elevated border-primary"
                            : "bg-surface-secondary border-outline hover:border-primary"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-gutter-sm w-full">
                          <span className="font-title text-title-md text-on-surface">
                            {mem.memId} · {mem.title}
                          </span>
                          <span className="font-mono text-mono-sm text-secondary tabular-nums shrink-0">
                            {mem.date}
                          </span>
                        </div>
                        <p className="font-body text-body-sm text-text-secondary">{mem.body}</p>
                        <div className="flex flex-wrap items-center gap-gutter-sm pt-gutter-xs">
                          <span className={`px-gutter-sm py-0.5 rounded-full bg-surface border border-outline ${categoryTagTone(mem.category)}`}>
                            <span className="font-label text-label-md">{mem.category}</span>
                          </span>
                          <span
                            className={`px-gutter-xs py-0.5 rounded-full border font-label text-label-sm ${
                              mem.verified
                                ? "bg-surface border-success text-success"
                                : "bg-surface border-warning text-warning"
                            }`}
                          >
                            {mem.verified ? "Verified Fix" : "Unverified"}
                          </span>
                          <span className="font-mono text-mono-sm text-text-secondary">
                            Source: {mem.source}
                          </span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              {selectedMemory && (
                <aside className="lg:col-span-5 bg-surface-secondary border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
                  <header className="flex items-start justify-between gap-gutter-sm pb-gutter-sm border-b border-outline">
                    <div className="flex flex-col gap-gutter-xs">
                      <span className="font-mono text-mono-sm text-secondary">
                        {selectedMemory.memId} · {selectedMemory.verified ? "Verified Fix" : "Unverified"}
                      </span>
                      <h4 className="font-title text-title-lg text-on-surface">
                        {selectedMemory.title}
                      </h4>
                    </div>
                  </header>

                  <p className="font-body text-body-md text-text-secondary">{selectedMemory.body}</p>

                  <dl className="grid grid-cols-2 gap-gutter-sm p-gutter-sm rounded bg-surface border border-outline">
                    <div className="flex flex-col">
                      <dt className="font-label text-label-md text-text-secondary">Memory ID</dt>
                      <dd className="font-mono text-mono-sm text-secondary">{selectedMemory.memId}</dd>
                    </div>
                    <div className="flex flex-col">
                      <dt className="font-label text-label-md text-text-secondary">Date</dt>
                      <dd className="font-mono text-mono-sm text-on-surface">{selectedMemory.date}</dd>
                    </div>
                    <div className="flex flex-col">
                      <dt className="font-label text-label-md text-text-secondary">Source</dt>
                      <dd className="font-mono text-mono-sm text-on-surface">{selectedMemory.source}</dd>
                    </div>
                    <div className="flex flex-col">
                      <dt className="font-label text-label-md text-text-secondary">Recalls</dt>
                      <dd className="font-mono text-mono-sm text-on-surface tabular-nums">
                        {selectedMemory.recalls} times
                      </dd>
                    </div>
                  </dl>

                  <div className="p-gutter-sm rounded bg-surface border border-outline flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-md text-secondary">Reason for Match</span>
                    <p className="font-body text-body-sm text-on-surface">{selectedMemory.reason}</p>
                  </div>

                  <div className="flex flex-col gap-gutter-sm">
                    <span className="font-label text-label-md text-text-secondary">Linked Entities</span>
                    <div className="flex flex-wrap gap-gutter-xs">
                      <button
                        type="button"
                        onClick={() => navigate("test-history")}
                        className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded bg-surface-card border border-outline text-secondary hover:border-secondary transition-colors"
                      >
                        <FlaskConical className="w-3.5 h-3.5" aria-hidden="true" />
                        <span className="font-mono text-mono-sm">{selectedMemory.test}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate("bug-reports")}
                        className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded bg-surface border border-outline text-on-surface hover:border-error transition-colors"
                      >
                        <Bug className="w-3.5 h-3.5 text-error" aria-hidden="true" />
                        <span className="font-mono text-mono-sm text-on-surface">
                          {selectedMemory.bug}
                        </span>
                      </button>
                    </div>
                  </div>
                </aside>
              )}
            </div>
          </section>

          {/* Developer-Confirmed Tasks Stream */}
          <section className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
            <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-gutter-sm pb-gutter-sm border-b border-outline">
              <div>
                <h3 className="font-title text-title-lg text-on-surface">
                  Developer-Confirmed Task Memories
                </h3>
                <p className="font-body text-body-sm text-text-secondary">
                  Only tasks and fixes explicitly confirmed by you in {activeProject.name} are saved here.
                </p>
              </div>
              <span className="font-mono text-mono-sm text-secondary tabular-nums shrink-0">
                {confirmedTasks.length} confirmed tasks
              </span>
            </header>

            {confirmedTasks.length === 0 ? (
              <p className="font-body text-body-sm text-text-secondary">
                No tasks confirmed in this workspace yet. Confirm a task or verified fix from Testing or Memory Center to store it here.
              </p>
            ) : (
              <ul className="grid grid-cols-1 md:grid-cols-2 gap-gutter-sm">
                {confirmedTasks.slice(0, 6).map((task) => (
                  <li
                    key={task.id}
                    className="p-gutter-md rounded bg-surface-secondary border border-outline flex flex-col gap-gutter-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                      <span className="font-mono text-mono-sm text-secondary">
                        {task.memoryId} · {task.source}
                      </span>
                      <span
                        className={`font-mono text-mono-sm ${
                          task.verified ? "text-success" : "text-warning"
                        }`}
                      >
                        {task.verified ? "Verified Fix" : "Unverified"} · {task.date}
                      </span>
                    </div>
                    <span className="font-title text-title-md text-on-surface">{task.title}</span>
                    <p className="font-body text-body-sm text-text-secondary line-clamp-2">
                      {task.solutionSummary}
                    </p>
                    <div className="flex items-center justify-between pt-gutter-xs">
                      <span className="font-mono text-mono-sm text-text-muted">{task.category}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setRecallQuery(task.title);
                          void runRecall(task.title).then((matched) => {
                            setLoopTab("reflect");
                            void runReflect(matched);
                          });
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                        className="font-label text-label-sm text-secondary hover:underline"
                      >
                        Reflect Solution →
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </ShellLayout>
  );
}
