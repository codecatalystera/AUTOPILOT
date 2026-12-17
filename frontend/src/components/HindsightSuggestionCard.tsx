import { Brain, CheckCircle2, ShieldAlert, Sparkles } from "lucide-react";
import { HindsightTaskSuggestion } from "../utils/hindsightEngine";

interface HindsightSuggestionCardProps {
  suggestion: HindsightTaskSuggestion | null;
  contextLabel?: string;
  onApplyFix?: (fixCode: string) => void;
  applyLabel?: string;
  onOpenMemoryCenter?: () => void;
}

export function HindsightSuggestionCard({
  suggestion,
  contextLabel = "Hindsight Suggested Solution",
  onApplyFix,
  applyLabel = "Apply Suggested Solution",
  onOpenMemoryCenter,
}: HindsightSuggestionCardProps) {
  if (!suggestion) return null;

  return (
    <div
      role="region"
      aria-label={contextLabel}
      className="rounded-md border border-primary bg-surface-elevated p-gutter-md flex flex-col gap-gutter-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
        <div className="flex flex-wrap items-center gap-gutter-xs">
          <Brain className="w-4 h-4 text-secondary shrink-0" aria-hidden="true" />
          <span className="font-label text-label-md text-secondary">{contextLabel}</span>
          <span className="font-mono text-mono-sm text-success tabular-nums">
            {suggestion.confidencePct}% match
          </span>
          <span className="px-gutter-xs py-0.5 rounded bg-surface border border-warning text-warning font-label text-label-sm">
            Suggestion · Verify with test rerun
          </span>
        </div>
        {onOpenMemoryCenter && (
          <button
            type="button"
            onClick={onOpenMemoryCenter}
            className="font-label text-label-sm text-text-secondary hover:text-secondary hover:underline"
          >
            Memory Center →
          </button>
        )}
      </div>

      <p className="font-title text-title-md text-on-surface">{suggestion.headline}</p>
      <p className="font-body text-body-sm text-text-secondary">{suggestion.summary}</p>

      {/* Recalled Memory Metadata: Source, Date, Memory ID, Verification distinction */}
      {suggestion.matchedMemories.length > 0 && (
        <ul className="flex flex-col gap-gutter-xs pt-gutter-xs border-t border-outline">
          {suggestion.matchedMemories.map(({ memory, score }) => (
            <li
              key={memory.memId}
              className="p-gutter-sm rounded bg-surface border border-outline flex flex-col gap-1"
            >
              <div className="flex flex-wrap items-center justify-between gap-gutter-xs">
                <div className="flex flex-wrap items-center gap-gutter-xs font-mono text-mono-sm">
                  <span className="text-secondary font-medium">{memory.memId}</span>
                  <span className="text-text-muted" aria-hidden="true">·</span>
                  <span className="text-on-surface">Source: {memory.source}</span>
                  <span className="text-text-muted" aria-hidden="true">·</span>
                  <span className="text-text-secondary">Date: {memory.date}</span>
                </div>
                <div className="flex items-center gap-gutter-xs">
                  <span
                    className={`inline-flex items-center gap-1 px-gutter-xs py-0.5 rounded-full border font-label text-label-sm ${
                      memory.verified
                        ? "border-success text-success bg-surface-secondary"
                        : "border-warning text-warning bg-surface-secondary"
                    }`}
                  >
                    {memory.verified ? (
                      <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                    ) : (
                      <ShieldAlert className="w-3 h-3" aria-hidden="true" />
                    )}
                    <span>{memory.verified ? "Verified Fix" : "Unverified Note"}</span>
                  </span>
                  <span className="font-mono text-mono-sm text-success tabular-nums">
                    {Math.round(score * 100)}%
                  </span>
                </div>
              </div>
              <p className="font-body text-body-sm text-text-secondary">
                {memory.fix || memory.body}
              </p>
            </li>
          ))}
        </ul>
      )}

      {suggestion.suggestedFixCode && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-sm p-gutter-sm rounded bg-surface border border-outline">
          <pre className="font-mono text-mono-sm text-secondary whitespace-pre-wrap break-words flex-1 min-w-0">
            {suggestion.suggestedFixCode}
          </pre>
          {onApplyFix && (
            <button
              type="button"
              onClick={() => onApplyFix(suggestion.suggestedFixCode!)}
              className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-primary text-on-primary hover:opacity-90 font-label text-label-sm shrink-0 whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{applyLabel}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
