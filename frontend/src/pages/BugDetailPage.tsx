import React, { useEffect, useState } from "react";
import { BookmarkCheck, CheckCircle2, Copy, Pencil, RotateCcw, Trash2, X, XCircle } from "lucide-react";
import { ConfirmModal } from "../components/ConfirmModal";
import { HindsightSuggestionCard } from "../components/HindsightSuggestionCard";
import { ShellLayout } from "../components/ShellLayout";
import { bugStatusBadgeClass, severityBadgeClass, useWorkspace } from "../context/WorkspaceContext";
import { BugSeverity, BugStatus } from "../types";

export function BugDetailPage() {
  const {
    bugs,
    selectedBugId,
    updateBug,
    deleteBug,
    confirmSaveMemory,
    suggestSolutionForTask,
    navigate,
  } = useWorkspace();

  const bug = bugs.find((b) => b.id === selectedBugId) || bugs[0];

  const [editOpen, setEditOpen] = useState(false);
  const [editTitle, setEditTitle] = useState(bug?.title || "");
  const [editDesc, setEditDesc] = useState(bug?.description || "");
  const [editStatus, setEditStatus] = useState<BugStatus>(bug?.status || "Open");
  const [editFix, setEditFix] = useState(bug?.suggestedFix || "");
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [retainedNotice, setRetainedNotice] = useState<{
    memId: string;
    duplicate: boolean;
    backendError: string;
  } | null>(null);
  const [retainingMemory, setRetainingMemory] = useState(false);
  const [retainError, setRetainError] = useState<string | null>(null);

  useEffect(() => {
    setRetainedNotice(null);
    setRetainError(null);
    setRetainingMemory(false);
    setEditOpen(false);
  }, [bug?.id]);

  useEffect(() => {
    if (!editOpen) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setEditOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editOpen]);

  if (!bug) {
    return (
      <ShellLayout breadcrumbLabel="Not Found" showSearch={false}>
        <div className="bg-surface-card border border-outline rounded-md p-gutter-xl text-center flex flex-col items-center gap-gutter-md">
          <h2 className="font-headline text-headline-sm text-on-surface">Bug Report Not Found</h2>
          <button
            type="button"
            onClick={() => navigate("bug-reports")}
            className="px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg"
          >
            Back to Bug Reports
          </button>
        </div>
      </ShellLayout>
    );
  }

  const openEditModal = () => {
    setEditTitle(bug.title);
    setEditDesc(bug.description);
    setEditStatus(bug.status);
    setEditFix(bug.suggestedFix);
    setEditOpen(true);
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    const nextTitle = editTitle.trim() || bug.title;
    const nextDesc = editDesc.trim() || bug.description;
    updateBug(
      bug.id,
      {
        title: nextTitle,
        description: nextDesc,
        status: editStatus,
        suggestedFix: editFix,
      },
      `Edited details (Status: ${editStatus})`
    );
    setEditOpen(false);
  };

  const isResolved = bug.status === "Resolved" || bug.status === "Closed";

  const handleToggleResolve = () => {
    if (isResolved) {
      updateBug(bug.id, { status: "Reopened" }, "Reopened in Bug Detail view");
    } else {
      updateBug(bug.id, { status: "Resolved" }, "Marked Resolved in Bug Detail view");
    }
  };

  const handleCopyFix = () => {
    try {
      navigator.clipboard?.writeText(bug.suggestedFix);
    } catch {
      // ignore
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <ShellLayout
      breadcrumbLabel={bug.id}
      showSearch={false}
      headerAction={
        <button
          type="button"
          onClick={openEditModal}
          className="inline-flex items-center gap-gutter-sm px-gutter-md py-gutter-xs rounded bg-surface-elevated text-on-surface-elevated border border-outline hover:border-primary transition-colors duration-state-change shrink-0"
        >
          <Pencil className="w-4 h-4" aria-hidden="true" />
          <span className="font-label text-label-lg">Edit Bug</span>
        </button>
      }
    >
      {/* Title & Key Actions Bar */}
      <section className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <h1 className="font-headline text-headline-lg text-on-surface">{bug.title}</h1>
            <span className={`px-gutter-sm py-0.5 rounded-full ${severityBadgeClass(bug.severity)}`}>
              <span className="font-label text-label-md">{bug.severity}</span>
            </span>
            <span className={`px-gutter-sm py-0.5 rounded-full ${bugStatusBadgeClass(bug.status)}`}>
              <span className="font-label text-label-md">{bug.status}</span>
            </span>
          </div>
          <p className="font-body text-body-md text-text-secondary">{bug.description}</p>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm shrink-0">
          <button
            type="button"
            onClick={handleToggleResolve}
            className="inline-flex items-center gap-gutter-sm px-gutter-md py-gutter-sm rounded bg-primary text-on-primary hover:opacity-90 transition-opacity duration-state-change"
          >
            {isResolved ? (
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
            )}
            <span className="font-label text-label-lg">
              {isResolved ? "Reopen Bug" : "Mark Resolved"}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setConfirmDeleteOpen(true)}
            className="inline-flex items-center gap-gutter-sm px-gutter-md py-gutter-sm rounded bg-surface-card border border-outline text-on-surface hover:border-error transition-colors duration-state-change"
          >
            <Trash2 className="w-4 h-4 text-error" aria-hidden="true" />
            <span className="font-label text-label-lg">Delete</span>
          </button>
        </div>
      </section>

      {/* Detail Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
        {/* Left Column */}
        <div className="lg:col-span-8 flex flex-col gap-gutter-lg">
          {/* Steps to Reproduce */}
          <article className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
            <h2 className="font-title text-title-lg text-on-surface">Steps to Reproduce</h2>
            <ol className="flex flex-col gap-gutter-sm list-decimal list-inside text-body-md text-text-secondary">
              {bug.stepsToReproduce.map((step, i) => (
                <li key={i} className="font-body text-body-md text-text-secondary">
                  {step}
                </li>
              ))}
            </ol>
          </article>

          {/* Expected vs Actual Result */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
            <article className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-sm">
              <div className="flex items-center gap-gutter-xs text-success">
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                <h3 className="font-title text-title-md text-on-surface">Expected Result</h3>
              </div>
              <p className="font-body text-body-sm text-text-secondary">{bug.expectedResult}</p>
            </article>

            <article className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-sm">
              <div className="flex items-center gap-gutter-xs text-error">
                <XCircle className="w-4 h-4" aria-hidden="true" />
                <h3 className="font-title text-title-md text-on-surface">Actual Result</h3>
              </div>
              <p className="font-body text-body-sm text-text-secondary">{bug.actualResult}</p>
            </article>
          </div>

          {/* Suggested Fix */}
          <article className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-sm">
            <div className="flex items-center justify-between gap-gutter-sm">
              <h2 className="font-title text-title-lg text-on-surface">AI Suggested Fix</h2>
              <div className="flex items-center gap-gutter-sm">
                <span className="font-mono text-mono-sm text-secondary">
                  {bug.linkedMemory ? `Groq + Hindsight ${bug.linkedMemory}` : "Groq QA Engine"}
                </span>
                <button
                  type="button"
                  onClick={handleCopyFix}
                  className="inline-flex items-center gap-gutter-xs px-gutter-sm py-0.5 rounded bg-surface border border-outline text-secondary hover:border-secondary"
                >
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="font-label text-label-sm">{copied ? "Copied" : "Copy"}</span>
                </button>
              </div>
            </div>
            <pre className="p-gutter-md rounded bg-surface border border-outline font-mono text-mono-sm text-on-surface overflow-x-auto whitespace-pre-wrap">
              {bug.suggestedFix}
            </pre>
            <div className="flex flex-col gap-gutter-xs pt-gutter-xs border-t border-outline">
              <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                <span className="font-body text-body-sm text-text-secondary">
                  {retainedNotice
                    ? retainedNotice.duplicate
                      ? `Duplicate merged under ${retainedNotice.memId} in scoped Hindsight Memory.`
                      : `Saved to Hindsight as ${retainedNotice.memId} (unverified until linked test passes).`
                    : "Confirm and store this fix suggestion in scoped Hindsight memory."}
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    if (retainedNotice) {
                      navigate("memory-center");
                      return;
                    }
                    if (retainingMemory) return;
                    setRetainingMemory(true);
                    setRetainError(null);
                    try {
                      const res = await confirmSaveMemory({
                        origin: "Bug Report",
                        title: `${bug.id}: ${bug.title}`,
                        body: bug.description,
                        category: "Developer observations",
                        fix: bug.suggestedFix,
                        source: `${bug.id} · ${bug.relatedTest}`,
                        test: bug.relatedTest,
                        bug: bug.id,
                        relevance: "88%",
                        verifiedByPassingRun: false,
                      });
                      updateBug(
                        bug.id,
                        { linkedMemory: res.memory.memId },
                        `Retained Hindsight memory ${res.memory.memId}`
                      );
                      setRetainedNotice({
                        memId: res.memory.memId,
                        duplicate: res.duplicate,
                        backendError: res.backendError,
                      });
                    } catch (error) {
                      setRetainError(error instanceof Error ? error.message : "Hindsight retain failed. Nothing was saved.");
                    } finally {
                      setRetainingMemory(false);
                    }
                  }}
                  disabled={retainingMemory}
                  className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded bg-surface-elevated border border-outline text-secondary hover:border-secondary transition-colors"
                >
                  <BookmarkCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="font-label text-label-sm">
                    {retainedNotice
                      ? `View ${retainedNotice.memId} in Memory →`
                      : "Confirm & Save Note"}
                  </span>
                </button>
              </div>
              {retainedNotice && (
                <span role="status" className="font-mono text-mono-sm text-success">
                  {retainedNotice.backendError}
                </span>
              )}
              {retainError && (
                <span role="alert" className="font-mono text-mono-sm text-error">
                  {retainError}
                </span>
              )}
            </div>
          </article>

          <HindsightSuggestionCard
            suggestion={suggestSolutionForTask(`${bug.title} ${bug.description} ${bug.actualResult}`)}
            contextLabel="Hindsight Cross-Task Solution"
            applyLabel="Apply to Suggested Fix"
            onApplyFix={(fix) =>
              updateBug(bug.id, { suggestedFix: fix }, "Applied Hindsight suggested fix")
            }
            onOpenMemoryCenter={() => navigate("memory-center")}
          />
        </div>

        {/* Right Column */}
        <aside className="lg:col-span-4 flex flex-col gap-gutter-lg">
          <article className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
            <h2 className="font-title text-title-lg text-on-surface">Attributes</h2>

            <dl className="flex flex-col gap-gutter-sm">
              <div className="flex items-center justify-between py-gutter-xs border-b border-outline">
                <dt className="font-label text-label-md text-text-secondary">Severity</dt>
                <dd>
                  <select
                    value={bug.severity}
                    onChange={(e) =>
                      updateBug(
                        bug.id,
                        { severity: e.target.value as BugSeverity },
                        `Severity updated to ${e.target.value}`
                      )
                    }
                    className="px-gutter-sm py-0.5 rounded bg-surface-secondary border border-outline text-body-sm text-on-surface"
                  >
                    <option value="Critical">Critical</option>
                    <option value="High">High</option>
                    <option value="Medium">Medium</option>
                    <option value="Low">Low</option>
                  </select>
                </dd>
              </div>

              <div className="flex items-center justify-between py-gutter-xs border-b border-outline">
                <dt className="font-label text-label-md text-text-secondary">Priority</dt>
                <dd className="font-mono text-mono-sm text-on-surface">{bug.priority}</dd>
              </div>

              <div className="flex items-center justify-between py-gutter-xs border-b border-outline">
                <dt className="font-label text-label-md text-text-secondary">Related Test</dt>
                <dd>
                  <button
                    type="button"
                    onClick={() => navigate("test-history")}
                    className="font-mono text-mono-sm text-secondary hover:underline"
                  >
                    {bug.relatedTest}
                  </button>
                </dd>
              </div>

              <div className="flex items-center justify-between py-gutter-xs border-b border-outline">
                <dt className="font-label text-label-md text-text-secondary">Created</dt>
                <dd className="font-mono text-mono-sm text-text-secondary tabular-nums">{bug.created}</dd>
              </div>

              <div className="flex items-center justify-between py-gutter-xs">
                <dt className="font-label text-label-md text-text-secondary">Updated</dt>
                <dd className="font-mono text-mono-sm text-text-secondary tabular-nums">{bug.updated}</dd>
              </div>
            </dl>
          </article>

          {/* Bug History */}
          <article className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
            <h2 className="font-title text-title-lg text-on-surface">Bug History</h2>
            <ul className="flex flex-col gap-gutter-sm">
              {bug.history.map((entry, idx) => (
                <li
                  key={idx}
                  className="p-gutter-sm rounded bg-surface-secondary border border-outline flex flex-col gap-gutter-xs"
                >
                  <span
                    className={`font-label text-label-md ${
                      entry.tone === "secondary"
                        ? "text-secondary"
                        : entry.tone === "success"
                        ? "text-success"
                        : "text-on-surface"
                    }`}
                  >
                    {entry.event}
                  </span>
                  <span className="font-mono text-mono-sm text-text-secondary">{entry.timestamp}</span>
                </li>
              ))}
            </ul>
          </article>
        </aside>
      </div>

      {/* Edit Modal */}
      {editOpen && (
        <div
          className="fixed inset-0 z-50 bg-surface/80 flex items-center justify-center p-gutter-md"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-bug-modal-title"
        >
          <div className="w-full max-w-lg bg-surface-card border border-outline rounded-lg p-gutter-lg flex flex-col gap-gutter-md">
            <header className="flex items-center justify-between pb-gutter-sm border-b border-outline">
              <h3 id="edit-bug-modal-title" className="font-title text-title-lg text-on-surface">
                Edit {bug.id}
              </h3>
              <button
                type="button"
                onClick={() => setEditOpen(false)}
                aria-label="Close dialog"
                className="p-gutter-xs rounded text-text-secondary hover:text-on-surface"
              >
                <X className="w-4 h-4" />
              </button>
            </header>
            <form onSubmit={handleSaveEdit} className="flex flex-col gap-gutter-md">
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-md text-on-surface">Title</span>
                <input
                  type="text"
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-md text-on-surface"
                />
              </label>
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-md text-on-surface">Status</span>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as BugStatus)}
                  className="px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-md text-on-surface"
                >
                  <option value="Open">Open</option>
                  <option value="In Progress">In Progress</option>
                  <option value="Resolved">Resolved</option>
                  <option value="Closed">Closed</option>
                  <option value="Reopened">Reopened</option>
                </select>
              </label>
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-md text-on-surface">Description</span>
                <textarea
                  rows={3}
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-sm text-on-surface"
                />
              </label>
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-md text-on-surface">Suggested Fix</span>
                <textarea
                  rows={3}
                  value={editFix}
                  onChange={(e) => setEditFix(e.target.value)}
                  className="px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline font-mono text-mono-sm text-on-surface"
                />
              </label>
              <footer className="flex items-center justify-end gap-gutter-sm pt-gutter-sm border-t border-outline">
                <button
                  type="button"
                  onClick={() => setEditOpen(false)}
                  className="px-gutter-md py-gutter-sm rounded text-text-secondary hover:text-on-surface"
                >
                  Cancel
                </button>
                <button type="submit" className="px-gutter-md py-gutter-sm rounded bg-primary text-on-primary">
                  Save Changes
                </button>
              </footer>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirm Modal */}
      <ConfirmModal
        open={confirmDeleteOpen}
        title={`Delete bug ${bug.id}?`}
        description="This action cannot be undone and will permanently remove this bug report from the workspace."
        confirmLabel="Delete Bug"
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={() => {
          deleteBug(bug.id);
          setConfirmDeleteOpen(false);
          navigate("bug-reports");
        }}
      />
    </ShellLayout>
  );
}
