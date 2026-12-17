import { ArrowLeft, ShieldAlert } from "lucide-react";
import { useWorkspace } from "../context/WorkspaceContext";

export function UnauthorizedPage() {
  const { currentUser, isAuthenticated, navigate, signOut } = useWorkspace();

  return (
    <main className="min-h-screen flex items-center justify-center px-gutter-md py-gutter-xl bg-surface text-on-surface">
      <section
        className="w-full max-w-lg bg-surface-card border border-error/50 rounded-md p-gutter-xl flex flex-col items-center text-center gap-gutter-md"
        aria-label="Unauthorized Access"
      >
        <div className="w-12 h-12 rounded-full bg-surface-secondary border border-error flex items-center justify-center">
          <ShieldAlert className="w-6 h-6 text-error" aria-hidden="true" />
        </div>
        <div className="flex flex-col gap-gutter-xs">
          <span className="font-mono text-mono-sm text-error">HTTP 403 · UNAUTHORIZED</span>
          <h1 className="font-headline text-headline-md text-on-surface">
            Administrator Access Required
          </h1>
          <p className="font-body text-body-md text-text-secondary">
            {isAuthenticated
              ? `Signed in as ${currentUser.email} (${currentUser.role}). Admin Dashboard pages and telemetry endpoints are restricted strictly to verified administrator accounts.`
              : "You must sign in with an authorized administrator session to view this route."}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-gutter-sm pt-gutter-sm">
          <button
            type="button"
            onClick={() => navigate(isAuthenticated ? "ai-testing" : "sign-in")}
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary hover:opacity-90"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span className="font-label text-label-md">
              {isAuthenticated ? "Return to Developer Workspace" : "Go to Sign In"}
            </span>
          </button>

          {isAuthenticated && (
            <button
              type="button"
              onClick={() => void signOut()}
              className="px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-on-surface hover:border-secondary"
            >
              <span className="font-label text-label-md">Switch to Admin Sign In</span>
            </button>
          )}
        </div>
      </section>
    </main>
  );
}
