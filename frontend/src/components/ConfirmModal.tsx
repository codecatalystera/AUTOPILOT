import { useEffect, useRef } from "react";
import { AlertTriangle, X } from "lucide-react";

interface ConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmModal({
  open,
  title,
  description,
  confirmLabel = "Delete",
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    cancelBtnRef.current?.focus();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-surface/80 backdrop-blur-xs flex items-center justify-center p-gutter-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="w-full max-w-md bg-surface-card border border-outline rounded-lg p-gutter-lg flex flex-col gap-gutter-md">
        <header className="flex items-center justify-between pb-gutter-sm border-b border-outline">
          <div className="flex items-center gap-gutter-sm">
            <AlertTriangle className="w-4 h-4 text-error shrink-0" aria-hidden="true" />
            <h3 id="confirm-modal-title" className="font-title text-title-lg text-on-surface">
              {title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close confirmation"
            className="p-gutter-xs rounded text-text-secondary hover:text-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        <p className="font-body text-body-sm text-text-secondary">{description}</p>

        <footer className="flex items-center justify-end gap-gutter-sm pt-gutter-sm border-t border-outline">
          <button
            ref={cancelBtnRef}
            type="button"
            onClick={onCancel}
            className="px-gutter-md py-gutter-xs rounded text-text-secondary hover:text-on-surface hover:bg-surface-elevated transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary"
          >
            <span className="font-label text-label-md">Cancel</span>
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="px-gutter-md py-gutter-xs rounded bg-error text-on-error hover:opacity-90 transition-opacity duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary"
          >
            <span className="font-label text-label-md">{confirmLabel}</span>
          </button>
        </footer>
      </div>
    </div>
  );
}
