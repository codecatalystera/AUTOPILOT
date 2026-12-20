import React, { useEffect, useMemo, useState } from "react";
import { History, Info, Terminal, X } from "lucide-react";
import { ShellLayout } from "../components/ShellLayout";
import { useWorkspace } from "../context/WorkspaceContext";
import { TestRun } from "../types";

export function TestHistoryPage() {
  const { testRuns, globalSearch, navigate, currentUser, activeProject } = useWorkspace();
  const [serverRuns, setServerRuns] = useState<TestRun[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/runner/history?projectId=" + encodeURIComponent(activeProject.id))
      .then(async (response) => {
        if (!response.ok) throw new Error("Test history could not be loaded.");
        return response.json();
      })
      .then((data) => {
        if (cancelled || data?.success !== true || !Array.isArray(data.runs)) return;
        const mapped: TestRun[] = data.runs.map((item: any) => ({
          id: "SERVER-" + String(item.id).slice(0, 8),
          serverRunId: String(item.id),
          targetProfile: item.targetProfile === "internal" || item.targetProfile === "external" ? item.targetProfile : undefined,
          name: typeof item.suiteName === "string" ? item.suiteName : "Generated Suite",
          executedAt: typeof item.executedAt === "string" ? new Date(item.executedAt).toLocaleString() : "Unknown",
          type: "Generated Suite",
          status: ["Passed", "Failed", "Blocked", "Timeout"].includes(item.status) ? item.status : "Blocked",
          duration: Math.max(0, Number(item.durationMs) || 0) + " ms",
          issues: Math.max(0, Number(item.issues) || 0),
          summary: typeof item.summary === "string" ? item.summary : "",
          logs: Array.isArray(item.logs) ? item.logs.filter((line: unknown): line is string => typeof line === "string") : [],
        }));
        setServerRuns(mapped);
      })
      .catch(() => {
        if (!cancelled) setServerRuns([]);
      });
    return () => { cancelled = true; };
  }, [activeProject.id, currentUser.email]);

  const allRuns = useMemo(() => {
    const persistedIds = new Set(serverRuns.map((run) => run.serverRunId).filter(Boolean));
    const localOnly = testRuns.filter((run) => !run.serverRunId || !persistedIds.has(run.serverRunId));
    return [...serverRuns, ...localOnly];
  }, [serverRuns, testRuns]);
  const [emptyPreview, setEmptyPreview] = useState(false);
  const isDemoWorkspace = ["dhanraj@codecatalyst.dev", "codecatalystera@gmail.com"].includes(currentUser.email.toLowerCase()) && activeProject.id === "proj-core";
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [sortOrder, setSortOrder] = useState<"newest" | "oldest">("newest");
  const [localSearch, setLocalSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const selectedRun: TestRun | null =
    selectedRunId ? allRuns.find((r) => r.id === selectedRunId) || null : null;

  const pageSize = 5;

  const filtered = useMemo(() => {
    const q = (localSearch || globalSearch).trim().toLowerCase();
    const list = allRuns.filter((run) => {
      const okStatus = statusFilter === "all" || run.status === statusFilter;
      const okQuery =
        !q ||
        run.name.toLowerCase().includes(q) ||
        run.id.toLowerCase().includes(q) ||
        run.type.toLowerCase().includes(q);
      return okStatus && okQuery;
    });
    return sortOrder === "oldest" ? [...list].reverse() : list;
  }, [allRuns, statusFilter, sortOrder, localSearch, globalSearch]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedRuns = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const statusPillClass = (status: TestRun["status"]) => {
    if (status === "Passed") return "bg-surface-elevated border-success text-success";
    if (status === "Failed" || status === "Timeout") return "bg-surface border-error text-error";
    if (status === "Blocked") return "bg-surface-secondary border-warning text-warning";
    return "bg-surface-secondary border-running text-running";
  };

  return (
    <ShellLayout breadcrumbLabel="Test History" searchPlaceholder="Search test runs...">
      {isDemoWorkspace && <div role="note" className="rounded border border-warning bg-surface-secondary px-gutter-md py-gutter-sm text-body-sm text-text-secondary">Seeded sample records are examples. Entries with a SERVER run ID are results recorded by the authenticated API runner.</div>}
      {/* Header */}
      <section className="flex flex-col md:flex-row md:items-center md:justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <h2 className="font-headline text-headline-lg text-on-surface">Test Execution History</h2>
            <span className="inline-flex items-center gap-gutter-xs px-gutter-sm py-0.5 rounded-full bg-surface-card border border-info text-info">
              <Info className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="font-label text-label-md">Execution Log</span>
            </span>
          </div>
          <p className="font-body text-body-md text-text-secondary">
            Audit past AI test executions, filter by status or date, and inspect full execution reports.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setEmptyPreview((v) => !v)}
          className="inline-flex items-center gap-gutter-sm px-gutter-md py-gutter-sm rounded bg-surface-elevated text-on-surface-elevated border border-outline hover:border-secondary shrink-0"
        >
          <span className="font-label text-label-lg">
            {emptyPreview ? "Sample Data" : "Empty State"}
          </span>
        </button>
      </section>

      {emptyPreview ? (
        <section className="bg-surface-card border border-outline rounded-md p-gutter-xl flex flex-col items-center text-center gap-gutter-md">
          <div className="w-12 h-12 rounded-full bg-surface-elevated border border-outline flex items-center justify-center">
            <History className="w-6 h-6 text-secondary" aria-hidden="true" />
          </div>
          <div className="flex flex-col gap-gutter-xs max-w-md">
            <h3 className="font-headline text-headline-sm text-on-surface">No Tests Executed Yet</h3>
            <p className="font-body text-body-md text-text-secondary">
              Run your first AI test or generated suite to populate execution history.
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate("ai-testing")}
            className="px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90"
          >
            Go to AI Testing
          </button>
        </section>
      ) : (
        <div className="flex flex-col gap-gutter-lg">
          {/* Filters */}
          <section className="bg-surface-card border border-outline rounded-md p-gutter-md flex flex-col lg:flex-row lg:items-center justify-between gap-gutter-md">
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <label className="flex items-center gap-gutter-xs">
                <span className="font-label text-label-md text-text-secondary">Status:</span>
                <select
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value);
                    setPage(1);
                  }}
                  className="px-gutter-sm py-gutter-xs rounded bg-surface-secondary border border-outline text-body-sm text-on-surface focus:outline-none focus:border-primary"
                >
                  <option value="all">All</option>
                  <option value="Passed">Passed</option>
                  <option value="Failed">Failed</option>
                  <option value="Running">Running</option>
                  <option value="Blocked">Blocked</option>
                  <option value="Timeout">Timeout</option>
                </select>
              </label>

              <label className="flex items-center gap-gutter-xs">
                <span className="font-label text-label-md text-text-secondary">Sort:</span>
                <select
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value as "newest" | "oldest")}
                  className="px-gutter-sm py-gutter-xs rounded bg-surface-secondary border border-outline text-body-sm text-on-surface focus:outline-none focus:border-primary"
                >
                  <option value="newest">Newest First</option>
                  <option value="oldest">Oldest First</option>
                </select>
              </label>
            </div>

            <div className="w-full lg:w-72">
              <input
                type="search"
                value={localSearch}
                onChange={(e) => {
                  setLocalSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search test name or ID..."
                className="w-full px-gutter-md py-gutter-xs rounded bg-surface-secondary border border-outline text-body-sm text-on-surface placeholder-text-muted focus:outline-none focus:border-secondary"
              />
            </div>
          </section>

          {/* Table */}
          <section className="bg-surface-card border border-outline rounded-md overflow-hidden">
            <div className="w-full overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-surface-secondary border-b border-outline">
                  <tr>
                    <th scope="col" className="px-gutter-lg py-gutter-sm text-text-secondary">
                      <span className="font-label text-label-md">Test Name</span>
                    </th>
                    <th scope="col" className="px-gutter-md py-gutter-sm text-text-secondary">
                      <span className="font-label text-label-md">Executed</span>
                    </th>
                    <th scope="col" className="px-gutter-md py-gutter-sm text-text-secondary">
                      <span className="font-label text-label-md">Type</span>
                    </th>
                    <th scope="col" className="px-gutter-md py-gutter-sm text-text-secondary">
                      <span className="font-label text-label-md">Status</span>
                    </th>
                    <th scope="col" className="px-gutter-md py-gutter-sm text-text-secondary">
                      <span className="font-label text-label-md">Duration</span>
                    </th>
                    <th scope="col" className="px-gutter-md py-gutter-sm text-text-secondary text-right">
                      <span className="font-label text-label-md">Issues</span>
                    </th>
                    <th scope="col" className="px-gutter-lg py-gutter-sm text-text-secondary text-right">
                      <span className="font-label text-label-md">Action</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline">
                  {pagedRuns.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-gutter-lg py-gutter-lg text-center text-body-sm text-text-secondary">
                        No matching test runs found.
                      </td>
                    </tr>
                  ) : (
                    pagedRuns.map((run) => (
                      <tr key={run.id} className="hover:bg-surface-elevated transition-colors">
                        <td className="px-gutter-lg py-gutter-md">
                          <div className="flex flex-col">
                            <span className="font-body text-body-md text-on-surface">{run.name}</span>
                            <span className="font-mono text-mono-sm text-text-muted">{run.id}</span>
                          </div>
                        </td>
                        <td className="px-gutter-md py-gutter-md text-text-secondary font-mono tabular-nums">
                          <span className="font-mono text-mono-sm">{run.executedAt}</span>
                        </td>
                        <td className="px-gutter-md py-gutter-md text-text-secondary">
                          <span className="font-body text-body-sm">{run.type}</span>
                        </td>
                        <td className="px-gutter-md py-gutter-md">
                          <span className={`px-gutter-sm py-0.5 rounded-full border ${statusPillClass(run.status)}`}>
                            <span className="font-label text-label-md">{run.status}</span>
                          </span>
                        </td>
                        <td className="px-gutter-md py-gutter-md text-text-secondary font-mono tabular-nums">
                          <span className="font-mono text-mono-sm">{run.duration}</span>
                        </td>
                        <td className="px-gutter-md py-gutter-md text-right tabular-nums">
                          <span className="font-body text-body-md text-on-surface">{run.issues}</span>
                        </td>
                        <td className="px-gutter-lg py-gutter-md text-right">
                          <button
                            type="button"
                            onClick={() => setSelectedRunId(run.id)}
                            className="px-gutter-sm py-gutter-xs rounded bg-surface-secondary border border-outline text-secondary hover:border-secondary"
                          >
                            <span className="font-label text-label-md">View</span>
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            <footer className="px-gutter-lg py-gutter-md bg-surface-secondary border-t border-outline flex items-center justify-between">
              <span className="font-body text-body-sm text-text-secondary tabular-nums">
                Showing {filtered.length === 0 ? 0 : (safePage - 1) * pageSize + 1}–
                {Math.min(safePage * pageSize, filtered.length)} of {filtered.length} runs
              </span>
              <div className="flex items-center gap-gutter-xs">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-gutter-sm py-gutter-xs rounded bg-surface-card border border-outline text-on-surface disabled:text-text-secondary disabled:opacity-50 hover:border-secondary"
                >
                  <span className="font-label text-label-md">Previous</span>
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="px-gutter-sm py-gutter-xs rounded bg-surface-card border border-outline text-on-surface disabled:text-text-secondary disabled:opacity-50 hover:border-secondary"
                >
                  <span className="font-label text-label-md">Next</span>
                </button>
              </div>
            </footer>
          </section>
        </div>
      )}

      {/* Execution Report Modal */}
      {selectedRun && (
        <div
          className="fixed inset-0 z-50 bg-surface/80 flex items-center justify-center p-gutter-md"
          role="dialog"
          aria-modal="true"
          aria-labelledby="run-report-title"
        >
          <div className="w-full max-w-2xl bg-surface-card border border-outline rounded-lg p-gutter-lg flex flex-col gap-gutter-md shadow-xl">
            <header className="flex items-center justify-between pb-gutter-sm border-b border-outline">
              <div className="flex items-center gap-gutter-sm">
                <Terminal className="w-4 h-4 text-secondary" aria-hidden="true" />
                <div>
                  <h3 id="run-report-title" className="font-title text-title-lg text-on-surface">
                    {selectedRun.id} · {selectedRun.name}
                  </h3>
                  <p className="font-mono text-mono-sm text-text-secondary">
                    {selectedRun.executedAt} · {selectedRun.type}{selectedRun.targetProfile ? " · " + selectedRun.targetProfile + " target" : ""} · Duration {selectedRun.duration}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRunId(null)}
                aria-label="Close report"
                className="p-gutter-xs rounded text-text-secondary hover:text-on-surface"
              >
                <X className="w-4 h-4" />
              </button>
            </header>

            {selectedRun.summary && (
              <p className="font-body text-body-md text-on-surface">{selectedRun.summary}</p>
            )}

            <pre className="p-gutter-md rounded bg-surface border border-outline font-mono text-mono-sm text-text-secondary overflow-x-auto whitespace-pre-wrap">
              {(selectedRun.logs && selectedRun.logs.length > 0
                ? selectedRun.logs
                : [`> Status: ${selectedRun.status}`, `> Issues detected: ${selectedRun.issues}`]
              ).join("\n")}
            </pre>

            <footer className="flex flex-wrap items-center justify-between gap-gutter-sm pt-gutter-sm border-t border-outline">
              <div className="flex items-center gap-gutter-xs">
                {selectedRun.relatedBugId && (
                  <button
                    type="button"
                    onClick={() => {
                      const bugId = selectedRun.relatedBugId!;
                      setSelectedRunId(null);
                      navigate("bug-detail", bugId);
                    }}
                    className="px-gutter-md py-gutter-xs rounded bg-surface-elevated border border-outline text-secondary hover:border-secondary font-label text-label-md"
                  >
                    Open Linked Bug {selectedRun.relatedBugId} →
                  </button>
                )}
                {selectedRun.status === "Running" && (
                  <span role="note" className="font-body text-body-sm text-warning">
                    Execution is not available yet. This record cannot be marked passed until a real backend test runner reports a result.
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedRunId(null)}
                className="px-gutter-md py-gutter-xs rounded bg-primary text-on-primary font-label text-label-md hover:opacity-90"
              >
                Close
              </button>
            </footer>
          </div>
        </div>
      )}
    </ShellLayout>
  );
}
