import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  FolderGit2,
  KeyRound,
  Link2,
  Lock,
  MailCheck,
  MessageSquarePlus,
  RefreshCw,
  ShieldCheck,
  Star,
  Trash2,
  Unlink,
  Upload,
  UserCheck,
} from "lucide-react";
import { ShellLayout } from "../components/ShellLayout";
import { ADMIN_EMAIL, useWorkspace } from "../context/WorkspaceContext";
import { TEAM_MEMBERS } from "../data/seedData";
import { WorkspaceSettings } from "../types";

interface TotpSetupInfo {
  account: string;
  issuer: string;
  manualKey: string;
  otpauthUri: string;
  qrDataUrl: string;
  teamCodeUpdatedAt: string;
}

interface SessionItem {
  id: string;
  current: boolean;
  isAdminSession: boolean;
  verifiedVia: string;
  ipAddress: string;
  userAgent: string;
  createdAt: string;
  expiresAt: string;
  lastActiveAt: string;
}

interface AvailableRepo {
  id: string;
  fullName: string;
  isPrivate: boolean;
  defaultBranch: string;
  url: string;
  language: string;
}

interface ConnectedRepo {
  id: string;
  github_login: string;
  repo_full_name: string;
  repo_id: string;
  permissions_scope: string;
  connected_at: string;
}

interface AdminAccountSummary {
  id: string;
  email: string;
  fullName: string;
  adminTier: string | null;
  status: string;
  lastLoginAt: string | null;
}

export function SettingsPage() {
  const {
    settings,
    updateSettings,
    currentUser,
    isAdminVerified,
    isAuthenticated,
    authFetch,
    refreshAuthSession,
    sessionExpiresAt,
    navigate,
  } = useWorkspace();

  const [draft, setDraft] = useState<WorkspaceSettings>(settings);
  const [saved, setSaved] = useState(false);

  // Developer Profile form state
  const [fullName, setFullName] = useState(currentUser.name || "");
  const [avatarUrl, setAvatarUrl] = useState(currentUser.avatarUrl || "");
  const [githubUsername, setGithubUsername] = useState(currentUser.githubUsername || "");
  const [skillsText, setSkillsText] = useState((currentUser.skills || []).join(", "));
  const [teamName, setTeamName] = useState(currentUser.teamName || "");
  const [developerRole, setDeveloperRole] = useState(currentUser.developerRole || "");
  const [projectDetails, setProjectDetails] = useState(currentUser.projectDetails || "");
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMsg, setProfileMsg] = useState<{ type: "success" | "error"; text: string } | null>(
    null
  );

  useEffect(() => {
    setFullName(currentUser.name || "");
    setAvatarUrl(currentUser.avatarUrl || "");
    setGithubUsername(currentUser.githubUsername || "");
    setSkillsText((currentUser.skills || []).join(", "));
    setTeamName(currentUser.teamName || "");
    setDeveloperRole(currentUser.developerRole || "");
    setProjectDetails(currentUser.projectDetails || "");
  }, [
    currentUser.name,
    currentUser.avatarUrl,
    currentUser.githubUsername,
    currentUser.skills,
    currentUser.teamName,
    currentUser.developerRole,
    currentUser.projectDetails,
  ]);

  // Email verification & OAuth linking
  const [verifySending, setVerifySending] = useState(false);
  const [verifyStatus, setVerifyStatus] = useState<{ type: "success" | "error"; text: string } | null>(
    null
  );
  const [linkStatus, setLinkStatus] = useState<{ type: "success" | "error"; text: string } | null>(
    null
  );
  const [linkingProvider, setLinkingProvider] = useState<string | null>(null);

  // Separate GitHub Repository Integration
  const [repoAuthorized, setRepoAuthorized] = useState(false);
  const [repoGithubLogin, setRepoGithubLogin] = useState<string | null>(null);
  const [repoScope, setRepoScope] = useState<string | null>(null);
  const [connectedRepos, setConnectedRepos] = useState<ConnectedRepo[]>([]);
  const [availableRepos, setAvailableRepos] = useState<AvailableRepo[]>([]);
  const [selectedRepoIds, setSelectedRepoIds] = useState<Record<string, boolean>>({});
  const [repoLoading, setRepoLoading] = useState(false);
  const [repoMsg, setRepoMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Sessions
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionMsg, setSessionMsg] = useState<string | null>(null);

  // Feedback form
  const [fbRating, setFbRating] = useState(5);
  const [fbCategory, setFbCategory] = useState("Suggestion");
  const [fbMessage, setFbMessage] = useState("");
  const [fbSending, setFbSending] = useState(false);
  const [fbNotice, setFbNotice] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Admin-only Google Authenticator & Team Code Rotation
  const [totpSetup, setTotpSetup] = useState<TotpSetupInfo | null>(null);
  const [loadingSetup, setLoadingSetup] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  const [newTeamCode, setNewTeamCode] = useState("");
  const [confirmTeamCode, setConfirmTeamCode] = useState("");
  const [showNewCode, setShowNewCode] = useState(false);
  const [totpCode, setTotpCode] = useState("");
  const [updatingCode, setUpdatingCode] = useState(false);
  const [rotationFeedback, setRotationFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Secondary Admin provisioning
  const [adminsList, setAdminsList] = useState<AdminAccountSummary[]>([]);
  const [secEmail, setSecEmail] = useState("");
  const [secName, setSecName] = useState("");
  const [secPassword, setSecPassword] = useState("");
  const [secSaving, setSecSaving] = useState(false);
  const [secNotice, setSecNotice] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const loadSessions = async () => {
    if (!isAuthenticated) return;
    setSessionsLoading(true);
    try {
      const res = await authFetch("/api/auth/sessions");
      if (res.ok) {
        const data = (await res.json()) as { sessions?: SessionItem[] };
        setSessions(data.sessions || []);
      }
    } finally {
      setSessionsLoading(false);
    }
  };

  const loadConnectedRepos = async () => {
    if (!isAuthenticated) return;
    try {
      const res = await authFetch("/api/github/repos");
      if (res.ok) {
        const data = (await res.json()) as {
          authorized: boolean;
          githubLogin: string | null;
          scope: string | null;
          connected: ConnectedRepo[];
        };
        setRepoAuthorized(Boolean(data.authorized));
        setRepoGithubLogin(data.githubLogin);
        setRepoScope(data.scope);
        setConnectedRepos(data.connected || []);
      }
    } catch {
      // Ignore network hiccup
    }
  };

  const loadAvailableRepos = async () => {
    setRepoLoading(true);
    setRepoMsg(null);
    try {
      const res = await authFetch("/api/github/repos/available");
      const data = (await res.json()) as {
        authorized?: boolean;
        repositories?: AvailableRepo[];
        connected?: ConnectedRepo[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || "Unable to fetch GitHub repositories.");
      }
      setRepoAuthorized(Boolean(data.authorized));
      setAvailableRepos(data.repositories || []);
      setConnectedRepos(data.connected || []);
    } catch (err) {
      setRepoMsg({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to load repositories.",
      });
    } finally {
      setRepoLoading(false);
    }
  };

  useEffect(() => {
    if (!isAuthenticated) return;
    void loadSessions();
    void loadConnectedRepos();
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAdminVerified) {
      setTotpSetup(null);
      setAdminsList([]);
      return;
    }
    let cancelled = false;
    setLoadingSetup(true);
    setSetupError(null);
    authFetch("/api/auth/totp-setup")
      .then(async (res) => {
        const data = (await res.json()) as TotpSetupInfo & { error?: string };
        if (!res.ok) throw new Error(data.error || "Unable to load Google Authenticator setup.");
        return data;
      })
      .then((data) => {
        if (!cancelled) setTotpSetup(data);
      })
      .catch((err) => {
        if (!cancelled) setSetupError(err instanceof Error ? err.message : "Failed to load setup.");
      })
      .finally(() => {
        if (!cancelled) setLoadingSetup(false);
      });

    authFetch("/api/admin/admins")
      .then(async (r) => (r.ok ? r.json() : { admins: [] }))
      .then((d: { admins?: AdminAccountSummary[] }) => {
        if (!cancelled) setAdminsList(d.admins || []);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [isAdminVerified]);

  // Listen for OAuth link or GitHub Repo popup messages strictly from same origin
  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: string; message?: string } | null;
      if (!data?.type) return;

      if (data.type === "OAUTH_LINK_SUCCESS") {
        setLinkingProvider(null);
        setLinkStatus({ type: "success", text: "External account linked successfully." });
        await refreshAuthSession();
      } else if (data.type === "GITHUB_REPOS_AUTHORIZED") {
        setRepoLoading(false);
        setRepoMsg({
          type: "success",
          text: "GitHub repository permission granted. Select repositories below to connect.",
        });
        await loadAvailableRepos();
      } else if (data.type === "OAUTH_AUTH_ERROR") {
        setLinkingProvider(null);
        setRepoLoading(false);
        setLinkStatus({
          type: "error",
          text: data.message || "Authorization cancelled or denied.",
        });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const handleSavePreferences = () => {
    updateSettings(draft);
    setSaved(true);
    window.setTimeout(() => setSaved(false), 2000);
  };

  const handleSaveDeveloperProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileMsg(null);
    setProfileSaving(true);
    try {
      const skillsArray = skillsText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await authFetch("/api/auth/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName,
          avatarUrl,
          githubUsername,
          skills: skillsArray,
          teamName,
          developerRole,
          projectDetails,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || "Unable to save developer profile.");
      }
      updateSettings({ ...draft, displayName: fullName.trim() || draft.displayName });
      await refreshAuthSession();
      setProfileMsg({ type: "success", text: "Developer profile updated." });
    } catch (err) {
      setProfileMsg({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to save profile.",
      });
    } finally {
      setProfileSaving(false);
    }
  };

  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 90_000) {
      setProfileMsg({ type: "error", text: "Uploaded avatar image must be under 90 KB." });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setAvatarUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleResendVerification = async () => {
    setVerifySending(true);
    setVerifyStatus(null);
    try {
      const res = await authFetch("/api/auth/verify-email/resend", { method: "POST" });
      const data = (await res.json()) as {
        sent?: boolean;
        alreadyVerified?: boolean;
        error?: string;
        requiredEnv?: string[];
      };
      if (data.alreadyVerified) {
        setVerifyStatus({ type: "success", text: "Your email is already verified." });
        await refreshAuthSession();
        return;
      }
      if (!res.ok) {
        const hint = data.requiredEnv ? ` Required: ${data.requiredEnv.join(", ")}.` : "";
        throw new Error((data.error || "Could not send verification email.") + hint);
      }
      setVerifyStatus({ type: "success", text: "Verification email dispatched to your inbox." });
    } catch (err) {
      setVerifyStatus({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to dispatch verification email.",
      });
    } finally {
      setVerifySending(false);
    }
  };

  const handleLinkProvider = async (provider: "google" | "github") => {
    setLinkStatus(null);
    setLinkingProvider(provider);
    try {
      const res = await authFetch(`/api/auth/oauth/${provider}/url?mode=link`);
      const data = (await res.json()) as {
        url?: string;
        error?: string;
        requiredEnv?: string[];
        callbackUrl?: string;
      };
      if (!res.ok || !data.url) {
        const hint = data.requiredEnv
          ? ` Set ${data.requiredEnv.join(", ")} (Callback: ${data.callbackUrl || ""}).`
          : "";
        throw new Error((data.error || `Unable to start ${provider} link flow.`) + hint);
      }
      const popup = window.open(data.url, `link_${provider}`, "width=520,height=640");
      if (!popup) {
        setLinkingProvider(null);
        setLinkStatus({
          type: "error",
          text: "Popup was blocked. Allow popups to link your account.",
        });
      }
    } catch (err) {
      setLinkingProvider(null);
      setLinkStatus({
        type: "error",
        text: err instanceof Error ? err.message : "Account linking failed.",
      });
    }
  };

  const handleUnlinkProvider = async (provider: "google" | "github") => {
    setLinkStatus(null);
    try {
      const res = await authFetch(`/api/auth/links/${provider}`, { method: "DELETE" });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || `Unable to unlink ${provider}.`);
      setLinkStatus({ type: "success", text: `${provider} account unlinked.` });
      await refreshAuthSession();
    } catch (err) {
      setLinkStatus({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to unlink provider.",
      });
    }
  };

  const handleConnectGithubRepos = async () => {
    setRepoMsg(null);
    setRepoLoading(true);
    try {
      const res = await authFetch("/api/github/repos/connect-url");
      const data = (await res.json()) as {
        url?: string;
        error?: string;
        requiredEnv?: string[];
        callbackUrl?: string;
      };
      if (!res.ok || !data.url) {
        const hint = data.requiredEnv
          ? ` Set ${data.requiredEnv.join(", ")} (Callback: ${data.callbackUrl || ""}).`
          : "";
        throw new Error((data.error || "GitHub repository OAuth is not configured.") + hint);
      }
      const popup = window.open(data.url, "github_repo_connect", "width=560,height=660");
      if (!popup) {
        setRepoLoading(false);
        setRepoMsg({
          type: "error",
          text: "Popup blocked. Enable popups for this site to authorize GitHub repositories.",
        });
      }
    } catch (err) {
      setRepoLoading(false);
      setRepoMsg({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to initiate repository authorization.",
      });
    }
  };

  const handleSaveSelectedRepos = async () => {
    const picked = availableRepos.filter((r) => selectedRepoIds[r.id]);
    if (picked.length === 0) {
      setRepoMsg({ type: "error", text: "Select at least one repository to connect." });
      return;
    }
    setRepoLoading(true);
    setRepoMsg(null);
    try {
      const res = await authFetch("/api/github/repos/select", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          repositories: picked.map((p) => ({ id: p.id, fullName: p.fullName })),
        }),
      });
      const data = (await res.json()) as { connected?: ConnectedRepo[]; error?: string };
      if (!res.ok) throw new Error(data.error || "Failed to connect repositories.");
      setConnectedRepos(data.connected || []);
      setRepoMsg({ type: "success", text: `${picked.length} repository connection(s) saved.` });
    } catch (err) {
      setRepoMsg({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to save repository selection.",
      });
    } finally {
      setRepoLoading(false);
    }
  };

  const handleDisconnectRepo = async (repoFullName?: string) => {
    setRepoLoading(true);
    setRepoMsg(null);
    try {
      const res = await authFetch("/api/github/repos/disconnect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(repoFullName ? { repoFullName } : {}),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Failed to disconnect repository.");
      if (!repoFullName) {
        setAvailableRepos([]);
        setSelectedRepoIds({});
      }
      await loadConnectedRepos();
      setRepoMsg({
        type: "success",
        text: repoFullName
          ? `Disconnected ${repoFullName}.`
          : "All repository connections disconnected and OAuth grant revoked.",
      });
    } catch (err) {
      setRepoMsg({
        type: "error",
        text: err instanceof Error ? err.message : "Disconnect failed.",
      });
    } finally {
      setRepoLoading(false);
    }
  };

  const handleRefreshSession = async () => {
    setSessionMsg(null);
    const res = await authFetch("/api/auth/refresh", { method: "POST" });
    if (res.ok) {
      await refreshAuthSession();
      await loadSessions();
      setSessionMsg("Session expiry extended by 7 days.");
    } else {
      setSessionMsg("Failed to refresh session.");
    }
  };

  const handleRevokeSession = async (id: string) => {
    const res = await authFetch(`/api/auth/sessions/${id}`, { method: "DELETE" });
    if (res.ok) {
      setSessions((prev) => prev.filter((s) => s.id !== id));
      setSessionMsg("Selected session revoked.");
    }
  };

  const handleSubmitFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    setFbNotice(null);
    if (fbMessage.trim().length < 3) {
      setFbNotice({ type: "error", text: "Please enter at least 3 characters of feedback." });
      return;
    }
    setFbSending(true);
    try {
      const res = await authFetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rating: fbRating,
          category: fbCategory,
          message: fbMessage.trim(),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Unable to submit feedback.");
      setFbMessage("");
      setFbNotice({
        type: "success",
        text: "Thank you. Your feedback has been recorded for administrator review.",
      });
    } catch (err) {
      setFbNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to submit feedback.",
      });
    } finally {
      setFbSending(false);
    }
  };

  const handleRotateTeamCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setRotationFeedback(null);

    if (!isAdminVerified) {
      setRotationFeedback({
        type: "error",
        text: `Only the verified ${ADMIN_EMAIL} admin session can change the Team Code.`,
      });
      return;
    }

    const cleanNew = newTeamCode.trim();
    if (cleanNew.length < 6) {
      setRotationFeedback({ type: "error", text: "New Team Code must be at least 6 characters." });
      return;
    }
    if (cleanNew !== confirmTeamCode.trim()) {
      setRotationFeedback({ type: "error", text: "Team Code confirmation does not match." });
      return;
    }
    const cleanTotp = totpCode.replace(/\D/g, "");
    if (cleanTotp.length !== 6) {
      setRotationFeedback({
        type: "error",
        text: "Enter the 6-digit code from Google Authenticator to approve this change.",
      });
      return;
    }

    setUpdatingCode(true);
    try {
      const res = await authFetch("/api/auth/change-team-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newTeamCode: cleanNew, totpCode: cleanTotp }),
      });
      const data = (await res.json()) as {
        updated?: boolean;
        updatedAt?: string;
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.updated) {
        setRotationFeedback({
          type: "error",
          text: data.error || "Google Authenticator verification failed.",
        });
        return;
      }

      setRotationFeedback({
        type: "success",
        text: data.message || "Team Code updated successfully. The previous code is now retired.",
      });
      setNewTeamCode("");
      setConfirmTeamCode("");
      setTotpCode("");
      if (data.updatedAt && totpSetup) {
        setTotpSetup({ ...totpSetup, teamCodeUpdatedAt: data.updatedAt });
      }
    } catch {
      setRotationFeedback({ type: "error", text: "Authentication server is unreachable." });
    } finally {
      setUpdatingCode(false);
    }
  };

  const handleProvisionSecondaryAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecNotice(null);
    setSecSaving(true);
    try {
      const res = await authFetch("/api/admin/admins/secondary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: secEmail, fullName: secName, password: secPassword }),
      });
      const data = (await res.json()) as { error?: string; admin?: AdminAccountSummary };
      if (!res.ok) throw new Error(data.error || "Failed to provision secondary administrator.");
      setSecNotice({ type: "success", text: `Secondary admin ${secEmail} provisioned.` });
      setSecEmail("");
      setSecName("");
      setSecPassword("");
      const listRes = await authFetch("/api/admin/admins");
      if (listRes.ok) {
        const listData = (await listRes.json()) as { admins?: AdminAccountSummary[] };
        setAdminsList(listData.admins || []);
      }
    } catch (err) {
      setSecNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to save secondary admin.",
      });
    } finally {
      setSecSaving(false);
    }
  };

  const linkedSet = new Set(currentUser.linkedProviders || []);
  const previewInitials =
    fullName.trim().slice(0, 2).toUpperCase() || currentUser.initials || "DV";

  return (
    <ShellLayout
      breadcrumbLabel={isAdminVerified ? "Admin Settings & Profile" : "Profile & Settings"}
      showSearch={false}
      headerAction={
        <button
          type="button"
          onClick={handleSavePreferences}
          className="inline-flex items-center gap-gutter-sm px-gutter-md py-gutter-xs rounded bg-primary text-on-primary hover:opacity-90 shrink-0"
        >
          <span className="font-label text-label-lg">{saved ? "Saved" : "Save Preferences"}</span>
        </button>
      }
    >
      <div>
        <h2 className="font-headline text-headline-lg text-on-surface">
          Developer Profile & Workspace Settings
        </h2>
        <p className="font-body text-body-md text-text-secondary">
          Manage your developer identity, account links, GitHub repository permissions, active
          sessions{isAdminVerified ? ", and administrator security controls" : ""}.
        </p>
      </div>

      {/* Row 1: Developer Profile + Application Preferences */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-lg items-start">
        {/* Developer Profile Form */}
        <form
          onSubmit={handleSaveDeveloperProfile}
          className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md"
        >
          <div className="flex items-center justify-between gap-gutter-sm">
            <h3 className="font-title text-title-lg text-on-surface">Developer Profile</h3>
            <span className="font-mono text-mono-sm text-secondary">
              {currentUser.primaryProvider || "email"}
            </span>
          </div>

          <div className="flex items-center gap-gutter-md">
            {avatarUrl ? (
              <img
                src={avatarUrl}
                alt={fullName || "Developer avatar"}
                className="w-12 h-12 rounded-full object-cover border border-primary shrink-0"
              />
            ) : (
              <div className="w-12 h-12 rounded-full bg-primary-container border border-primary flex items-center justify-center shrink-0">
                <span className="font-title text-title-md text-on-primary-container">
                  {previewInitials}
                </span>
              </div>
            )}
            <div className="flex flex-col min-w-0">
              <span className="font-title text-title-md text-on-surface truncate">
                {fullName || currentUser.name}
              </span>
              <span className="font-mono text-mono-sm text-text-secondary truncate">
                {currentUser.email}
              </span>
            </div>
          </div>

          {profileMsg && (
            <div
              role={profileMsg.type === "error" ? "alert" : "status"}
              className={`p-gutter-sm rounded bg-surface-secondary border flex items-center gap-gutter-xs ${
                profileMsg.type === "error" ? "border-error" : "border-success"
              }`}
            >
              {profileMsg.type === "error" ? (
                <AlertCircle className="w-4 h-4 text-error shrink-0" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-success shrink-0" aria-hidden="true" />
              )}
              <span className="font-body text-body-sm text-on-surface">{profileMsg.text}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-md text-on-surface">Full Name</span>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Jane Developer"
                className="px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-md text-on-surface focus:outline-none focus:border-primary"
              />
            </label>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-md text-on-surface">GitHub Username</span>
              <input
                type="text"
                value={githubUsername}
                onChange={(e) => setGithubUsername(e.target.value)}
                placeholder="octocat"
                className="px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline font-mono text-body-md text-on-surface focus:outline-none focus:border-primary"
              />
            </label>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-md text-on-surface">Team Name</span>
              <input
                type="text"
                value={teamName}
                onChange={(e) => setTeamName(e.target.value)}
                placeholder="CODE CATALYST"
                className="px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-md text-on-surface focus:outline-none focus:border-primary"
              />
            </label>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-md text-on-surface">Developer Role</span>
              <input
                type="text"
                value={developerRole}
                onChange={(e) => setDeveloperRole(e.target.value)}
                placeholder="QA Automation Engineer"
                className="px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-md text-on-surface focus:outline-none focus:border-primary"
              />
            </label>
          </div>

          <div className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-on-surface">Profile Picture</span>
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <input
                type="url"
                value={avatarUrl}
                onChange={(e) => setAvatarUrl(e.target.value)}
                placeholder="https://... or upload image"
                className="flex-1 min-w-48 px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-sm text-on-surface focus:outline-none focus:border-primary"
              />
              <label className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-secondary hover:bg-surface-elevated cursor-pointer">
                <Upload className="w-4 h-4" aria-hidden="true" />
                <span className="font-label text-label-md">Upload</span>
                <input type="file" accept="image/*" onChange={handleAvatarUpload} className="sr-only" />
              </label>
            </div>
          </div>

          <label className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-on-surface">
              Technical Skills (comma-separated)
            </span>
            <input
              type="text"
              value={skillsText}
              onChange={(e) => setSkillsText(e.target.value)}
              placeholder="TypeScript, Playwright, Python, Vitest"
              className="px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-md text-on-surface focus:outline-none focus:border-primary"
            />
          </label>

          <label className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-on-surface">Project Details</span>
            <textarea
              rows={2}
              value={projectDetails}
              onChange={(e) => setProjectDetails(e.target.value)}
              placeholder="Describe the application or QA test suites you are building..."
              className="px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-md text-on-surface focus:outline-none focus:border-primary resize-none"
            />
          </label>

          <button
            type="submit"
            disabled={profileSaving}
            className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary hover:opacity-90 disabled:opacity-60"
          >
            <UserCheck className="w-4 h-4" aria-hidden="true" />
            <span className="font-label text-label-lg">
              {profileSaving ? "Saving Profile..." : "Save Developer Profile"}
            </span>
          </button>
        </form>

        {/* Right Column: Application Preferences + Email Verification & Linking */}
        <div className="flex flex-col gap-gutter-lg">
          <section className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
            <h3 className="font-title text-title-lg text-on-surface">Application Preferences</h3>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-md text-on-surface">Default Testing Language</span>
              <select
                value={draft.defaultLanguage}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    defaultLanguage: e.target.value as WorkspaceSettings["defaultLanguage"],
                  })
                }
                className="px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-md text-on-surface focus:outline-none focus:border-primary"
              >
                <option value="TypeScript">TypeScript</option>
                <option value="JavaScript">JavaScript</option>
                <option value="Python">Python</option>
                <option value="Go">Go</option>
              </select>
            </label>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-md text-on-surface">Theme Preference</span>
              <select
                value={draft.themePreference}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    themePreference: e.target.value as WorkspaceSettings["themePreference"],
                  })
                }
                className="px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-md text-on-surface focus:outline-none focus:border-primary"
              >
                <option value="dark">Dark (Midnight Electric Violet)</option>
                <option value="system">System Default</option>
              </select>
            </label>

            <label className="flex items-center justify-between pt-gutter-xs cursor-pointer">
              <span className="font-body text-body-md text-on-surface">Test Failure Notifications</span>
              <input
                type="checkbox"
                checked={draft.failureNotifications}
                onChange={(e) => setDraft({ ...draft, failureNotifications: e.target.checked })}
                className="rounded bg-surface border-outline text-primary focus:ring-primary"
              />
            </label>
          </section>

          {/* Email Verification & Explicit Account Linking */}
          <section className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
            <div className="flex items-center justify-between gap-gutter-sm">
              <div className="flex items-center gap-gutter-xs">
                <MailCheck className="w-4 h-4 text-secondary" aria-hidden="true" />
                <h3 className="font-title text-title-lg text-on-surface">
                  Email Verification & Linked Accounts
                </h3>
              </div>
              <span
                className={`px-gutter-sm py-0.5 rounded border font-label text-label-sm ${
                  currentUser.emailVerified
                    ? "border-success text-success bg-surface-secondary"
                    : "border-warning text-warning bg-surface-secondary"
                }`}
              >
                {currentUser.emailVerified ? "Email Verified" : "Unverified"}
              </span>
            </div>

            {!currentUser.emailVerified && (
              <div className="p-gutter-sm rounded bg-surface-secondary border border-outline flex flex-wrap items-center justify-between gap-gutter-sm">
                <span className="font-body text-body-sm text-text-secondary">
                  Verify {currentUser.email} to confirm account ownership.
                </span>
                <button
                  type="button"
                  onClick={handleResendVerification}
                  disabled={verifySending}
                  className="px-gutter-sm py-1 rounded bg-primary text-on-primary font-label text-label-md hover:opacity-90 disabled:opacity-60"
                >
                  {verifySending ? "Sending..." : "Resend Verification"}
                </button>
              </div>
            )}

            {verifyStatus && (
              <p
                className={`font-body text-body-sm ${
                  verifyStatus.type === "error" ? "text-error" : "text-success"
                }`}
              >
                {verifyStatus.text}
              </p>
            )}

            {linkStatus && (
              <div
                role={linkStatus.type === "error" ? "alert" : "status"}
                className={`p-gutter-sm rounded bg-surface-secondary border font-body text-body-sm ${
                  linkStatus.type === "error" ? "border-error text-error" : "border-success text-success"
                }`}
              >
                {linkStatus.text}
              </div>
            )}

            <div className="flex flex-col gap-gutter-sm">
              {(["google", "github"] as const).map((prov) => {
                const isLinked = linkedSet.has(prov);
                return (
                  <div
                    key={prov}
                    className="p-gutter-sm rounded bg-surface-secondary border border-outline flex items-center justify-between gap-gutter-sm"
                  >
                    <div className="flex items-center gap-gutter-sm">
                      <Link2 className="w-4 h-4 text-secondary shrink-0" aria-hidden="true" />
                      <div>
                        <p className="font-title text-title-md text-on-surface capitalize">
                          {prov} Sign-In
                        </p>
                        <p className="font-body text-body-sm text-text-secondary">
                          {isLinked ? "Explicitly linked to your profile" : "Not linked"}
                        </p>
                      </div>
                    </div>
                    {isLinked ? (
                      <button
                        type="button"
                        onClick={() => handleUnlinkProvider(prov)}
                        className="inline-flex items-center gap-1 px-gutter-sm py-1 rounded bg-surface border border-outline text-text-secondary hover:text-error hover:border-error font-label text-label-md"
                      >
                        <Unlink className="w-3.5 h-3.5" aria-hidden="true" />
                        Unlink
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleLinkProvider(prov)}
                        disabled={linkingProvider === prov}
                        className="px-gutter-sm py-1 rounded bg-surface border border-outline text-secondary hover:bg-surface-elevated font-label text-label-md disabled:opacity-60"
                      >
                        {linkingProvider === prov ? "Authorizing..." : `Link ${prov}`}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </div>

      {/* Row 2: Separate GitHub Repository Integration + Active Sessions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-lg items-start">
        {/* GitHub Repository Integration */}
        <section className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
          <div className="flex items-center justify-between gap-gutter-sm">
            <div className="flex items-center gap-gutter-xs">
              <FolderGit2 className="w-5 h-5 text-secondary shrink-0" aria-hidden="true" />
              <div>
                <h3 className="font-title text-title-lg text-on-surface">
                  GitHub Repository Integration
                </h3>
                <p className="font-body text-body-sm text-text-secondary">
                  Separate from GitHub Sign-In. Requests least-privilege repository selection only when
                  you explicitly authorize it.
                </p>
              </div>
            </div>
          </div>

          {repoMsg && (
            <div
              role={repoMsg.type === "error" ? "alert" : "status"}
              className={`p-gutter-sm rounded bg-surface-secondary border font-body text-body-sm ${
                repoMsg.type === "error" ? "border-error text-error" : "border-success text-success"
              }`}
            >
              {repoMsg.text}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-gutter-sm">
            <button
              type="button"
              onClick={handleConnectGithubRepos}
              disabled={repoLoading}
              className="px-gutter-md py-gutter-xs rounded bg-primary text-on-primary hover:opacity-90 font-label text-label-md disabled:opacity-60"
            >
              {repoAuthorized ? "Update Repository Permissions" : "Connect GitHub Repository"}
            </button>
            {repoAuthorized && (
              <>
                <button
                  type="button"
                  onClick={loadAvailableRepos}
                  disabled={repoLoading}
                  className="px-gutter-md py-gutter-xs rounded bg-surface-secondary border border-outline text-secondary hover:bg-surface-elevated font-label text-label-md"
                >
                  Choose Repositories
                </button>
                <button
                  type="button"
                  onClick={() => handleDisconnectRepo()}
                  disabled={repoLoading}
                  className="px-gutter-md py-gutter-xs rounded bg-surface-secondary border border-error text-error hover:bg-surface font-label text-label-md"
                >
                  Disconnect & Revoke Access
                </button>
              </>
            )}
          </div>

          {repoAuthorized && (
            <p className="font-mono text-mono-sm text-text-secondary">
              Authorized GitHub account: @{repoGithubLogin} · Scope: {repoScope || "least-privilege"}
            </p>
          )}

          {availableRepos.length > 0 && (
            <div className="p-gutter-sm rounded bg-surface-secondary border border-outline flex flex-col gap-gutter-sm">
              <div className="flex items-center justify-between">
                <span className="font-title text-title-md text-on-surface">
                  Select Repositories to Connect
                </span>
                <button
                  type="button"
                  onClick={handleSaveSelectedRepos}
                  disabled={repoLoading}
                  className="px-gutter-sm py-1 rounded bg-secondary text-on-secondary font-label text-label-sm"
                >
                  Connect Selected
                </button>
              </div>
              <div className="max-h-48 overflow-y-auto flex flex-col gap-1">
                {availableRepos.map((repo) => (
                  <label
                    key={repo.id}
                    className="flex items-center justify-between px-gutter-sm py-1.5 rounded bg-surface border border-outline cursor-pointer"
                  >
                    <span className="flex items-center gap-gutter-sm min-w-0">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedRepoIds[repo.id])}
                        onChange={(e) =>
                          setSelectedRepoIds((prev) => ({ ...prev, [repo.id]: e.target.checked }))
                        }
                      />
                      <span className="font-mono text-mono-sm text-on-surface truncate">
                        {repo.fullName}
                      </span>
                    </span>
                    <span className="font-label text-label-sm text-text-secondary shrink-0">
                      {repo.language} · {repo.isPrivate ? "Private" : "Public"}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-on-surface">
              Connected Repositories ({connectedRepos.length})
            </span>
            {connectedRepos.length === 0 ? (
              <p className="font-body text-body-sm text-text-secondary">
                No repositories connected yet.
              </p>
            ) : (
              connectedRepos.map((cr) => (
                <div
                  key={cr.id}
                  className="px-gutter-sm py-gutter-xs rounded bg-surface-secondary border border-outline flex items-center justify-between gap-gutter-sm"
                >
                  <div className="min-w-0">
                    <p className="font-mono text-mono-sm text-secondary truncate">
                      {cr.repo_full_name}
                    </p>
                    <p className="font-body text-body-sm text-text-secondary">
                      @{cr.github_login} · {cr.permissions_scope}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDisconnectRepo(cr.repo_full_name)}
                    aria-label={`Disconnect ${cr.repo_full_name}`}
                    className="p-1 text-text-secondary hover:text-error"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Active Sessions + Feedback */}
        <div className="flex flex-col gap-gutter-lg">
          <section className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
            <div className="flex items-center justify-between gap-gutter-sm">
              <div>
                <h3 className="font-title text-title-lg text-on-surface">Active Sessions</h3>
                <p className="font-body text-body-sm text-text-secondary">
                  Current expires:{" "}
                  {sessionExpiresAt ? new Date(sessionExpiresAt).toLocaleString() : "Active cookie"}
                </p>
              </div>
              <button
                type="button"
                onClick={handleRefreshSession}
                className="inline-flex items-center gap-1 px-gutter-sm py-1 rounded bg-surface-secondary border border-outline text-secondary hover:bg-surface-elevated font-label text-label-md"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                Extend Session
              </button>
            </div>

            {sessionMsg && <p className="font-body text-body-sm text-success">{sessionMsg}</p>}

            {sessionsLoading ? (
              <p className="font-body text-body-sm text-text-secondary">Loading active sessions...</p>
            ) : (
              <div className="flex flex-col gap-gutter-xs max-h-48 overflow-y-auto">
                {sessions.map((s) => (
                  <div
                    key={s.id}
                    className="px-gutter-sm py-gutter-xs rounded bg-surface-secondary border border-outline flex items-center justify-between gap-gutter-sm"
                  >
                    <div className="min-w-0">
                      <p className="font-label text-label-md text-on-surface">
                        {s.verifiedVia} {s.current ? "(Current)" : ""}{" "}
                        {s.isAdminSession ? "· Admin Verified" : ""}
                      </p>
                      <p className="font-mono text-mono-sm text-text-secondary truncate">
                        Expires {new Date(s.expiresAt).toLocaleDateString()} · IP {s.ipAddress}
                      </p>
                    </div>
                    {!s.current && (
                      <button
                        type="button"
                        onClick={() => handleRevokeSession(s.id)}
                        className="px-gutter-sm py-0.5 rounded bg-surface border border-outline text-text-secondary hover:text-error font-label text-label-sm shrink-0"
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Product Feedback Form (Ingested into Real Admin Feedback Table) */}
          <form
            onSubmit={handleSubmitFeedback}
            className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md"
          >
            <div className="flex items-center gap-gutter-xs">
              <MessageSquarePlus className="w-4 h-4 text-secondary" aria-hidden="true" />
              <h3 className="font-title text-title-lg text-on-surface">Submit Workspace Feedback</h3>
            </div>

            {fbNotice && (
              <div
                role={fbNotice.type === "error" ? "alert" : "status"}
                className={`p-gutter-sm rounded bg-surface-secondary border font-body text-body-sm ${
                  fbNotice.type === "error" ? "border-error text-error" : "border-success text-success"
                }`}
              >
                {fbNotice.text}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-gutter-md">
              <div className="flex items-center gap-1" role="group" aria-label="Rating">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setFbRating(star)}
                    aria-label={`${star} stars`}
                    className="p-1 text-warning"
                  >
                    <Star
                      className={`w-5 h-5 ${star <= fbRating ? "fill-warning text-warning" : "text-text-muted"}`}
                    />
                  </button>
                ))}
              </div>

              <select
                value={fbCategory}
                onChange={(e) => setFbCategory(e.target.value)}
                aria-label="Feedback category"
                className="px-gutter-sm py-1 rounded bg-surface-secondary border border-outline text-body-sm text-on-surface"
              >
                <option value="Suggestion">Suggestion</option>
                <option value="Bug">Bug</option>
                <option value="UX / UI">UX / UI</option>
                <option value="Performance">Performance</option>
                <option value="Hindsight AI">Hindsight AI</option>
              </select>
            </div>

            <textarea
              rows={2}
              value={fbMessage}
              onChange={(e) => setFbMessage(e.target.value)}
              placeholder="Share feedback with the AUTOPILOT QA administrators..."
              className="px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-md text-on-surface focus:outline-none focus:border-primary resize-none"
            />

            <button
              type="submit"
              disabled={fbSending}
              className="self-start px-gutter-md py-gutter-xs rounded bg-primary text-on-primary font-label text-label-md hover:opacity-90 disabled:opacity-60"
            >
              {fbSending ? "Submitting..." : "Send Feedback"}
            </button>
          </form>
        </div>
      </div>

      {/* Admin-Only Team Code, Google Authenticator & Secondary Admin Controls */}
      {isAdminVerified ? (
        <>
          <section
            className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-lg"
            aria-label="Team Code and Google Authenticator Settings"
          >
            <header className="flex flex-wrap items-center justify-between gap-gutter-sm pb-gutter-sm border-b border-outline">
              <div className="flex items-center gap-gutter-sm">
                <ShieldCheck className="w-5 h-5 text-success shrink-0" aria-hidden="true" />
                <div>
                  <h3 className="font-title text-title-lg text-on-surface">
                    Team Code & Google Authenticator
                  </h3>
                  <p className="font-body text-body-sm text-text-secondary">
                    Group admin access for <span className="font-mono">{ADMIN_EMAIL}</span>. Rotating
                    the Team Code requires a live 6-digit Google Authenticator verification code.
                  </p>
                </div>
              </div>
              {totpSetup?.teamCodeUpdatedAt && (
                <span className="font-mono text-mono-sm text-text-secondary">
                  Last rotated: {new Date(totpSetup.teamCodeUpdatedAt).toLocaleString()}
                </span>
              )}
            </header>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-lg items-start">
              {/* Google Authenticator Pairing QR */}
              <div className="p-gutter-md rounded bg-surface-secondary border border-outline flex flex-col gap-gutter-md">
                <div className="flex items-center justify-between gap-gutter-sm">
                  <span className="font-title text-title-md text-on-surface">
                    Link Google Authenticator
                  </span>
                  <span className="font-label text-label-sm text-secondary">TOTP · 30s</span>
                </div>

                {loadingSetup ? (
                  <p className="font-body text-body-sm text-text-secondary">
                    Generating Authenticator QR code...
                  </p>
                ) : setupError ? (
                  <p className="font-body text-body-sm text-error">{setupError}</p>
                ) : totpSetup ? (
                  <div className="flex flex-col sm:flex-row items-center gap-gutter-md">
                    <div className="p-2 rounded bg-white shrink-0 border border-outline">
                      <img
                        src={totpSetup.qrDataUrl}
                        alt="Scan this QR code in Google Authenticator"
                        className="w-36 h-36 block"
                      />
                    </div>
                    <div className="flex flex-col gap-gutter-sm min-w-0 flex-1">
                      <p className="font-body text-body-sm text-text-secondary">
                        Open Google Authenticator and scan this QR code, or enter the setup key below
                        for <span className="font-mono">{totpSetup.account}</span>.
                      </p>
                      <div className="flex items-center justify-between gap-gutter-xs px-gutter-sm py-gutter-xs rounded bg-surface border border-outline">
                        <span className="font-mono text-mono-sm text-secondary truncate">
                          {totpSetup.manualKey}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(totpSetup.manualKey).catch(() => {});
                            setCopiedKey(true);
                            window.setTimeout(() => setCopiedKey(false), 1500);
                          }}
                          className="inline-flex items-center gap-1 text-text-secondary hover:text-on-surface shrink-0"
                        >
                          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                          <span className="font-label text-label-sm">
                            {copiedKey ? "Copied" : "Copy"}
                          </span>
                        </button>
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Rotate Team Code Form */}
              <form
                onSubmit={handleRotateTeamCode}
                className="p-gutter-md rounded bg-surface-secondary border border-outline flex flex-col gap-gutter-md"
              >
                <div className="flex items-center gap-gutter-xs">
                  <KeyRound className="w-4 h-4 text-secondary shrink-0" aria-hidden="true" />
                  <span className="font-title text-title-md text-on-surface">
                    Change Team Code
                  </span>
                </div>

                {rotationFeedback && (
                  <div
                    role={rotationFeedback.type === "error" ? "alert" : "status"}
                    className={`p-gutter-sm rounded bg-surface border flex items-start gap-gutter-xs ${
                      rotationFeedback.type === "error" ? "border-error" : "border-success"
                    }`}
                  >
                    {rotationFeedback.type === "error" ? (
                      <AlertCircle className="w-4 h-4 text-error shrink-0 mt-0.5" aria-hidden="true" />
                    ) : (
                      <CheckCircle2
                        className="w-4 h-4 text-success shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    )}
                    <span className="font-body text-body-sm text-on-surface">
                      {rotationFeedback.text}
                    </span>
                  </div>
                )}

                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-md text-on-surface">New Team Code</span>
                  <div className="relative flex items-center">
                    <input
                      type={showNewCode ? "text" : "password"}
                      value={newTeamCode}
                      onChange={(e) => setNewTeamCode(e.target.value)}
                      placeholder="Minimum 6 characters"
                      autoComplete="new-password"
                      required
                      className="w-full pl-gutter-md pr-10 py-gutter-sm rounded bg-surface border border-outline font-mono text-body-md text-on-surface focus:outline-none focus:border-primary"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewCode((s) => !s)}
                      aria-label={showNewCode ? "Hide new team code" : "Show new team code"}
                      className="absolute right-2 p-1 rounded text-text-secondary hover:text-on-surface"
                    >
                      {showNewCode ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </label>

                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-md text-on-surface">
                    Confirm New Team Code
                  </span>
                  <input
                    type={showNewCode ? "text" : "password"}
                    value={confirmTeamCode}
                    onChange={(e) => setConfirmTeamCode(e.target.value)}
                    placeholder="Re-enter new team code"
                    autoComplete="new-password"
                    required
                    className="w-full px-gutter-md py-gutter-sm rounded bg-surface border border-outline font-mono text-body-md text-on-surface focus:outline-none focus:border-primary"
                  />
                </label>

                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-md text-on-surface">
                    6-Digit Google Authenticator Code
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="000000"
                    required
                    className="w-full px-gutter-md py-gutter-sm rounded bg-surface border border-outline font-mono text-title-md text-on-surface tracking-widest tabular-nums focus:outline-none focus:border-primary"
                  />
                </label>

                <button
                  type="submit"
                  disabled={updatingCode}
                  className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary hover:opacity-90 transition-opacity"
                >
                  <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="font-label text-label-lg">
                    {updatingCode ? "Verifying Authenticator..." : "Verify & Update Team Code"}
                  </span>
                </button>
              </form>
            </div>
          </section>

          {/* Authorized Administrators (2 Max) */}
          <section className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
            <header className="flex flex-wrap items-center justify-between gap-gutter-sm pb-gutter-sm border-b border-outline">
              <div>
                <h3 className="font-title text-title-lg text-on-surface">
                  Authorized Administrator Accounts (Max 2)
                </h3>
                <p className="font-body text-body-sm text-text-secondary">
                  Only verified administrators listed here may access the Admin Dashboard.
                </p>
              </div>
              <span className="font-mono text-mono-sm text-secondary">{adminsList.length} / 2</span>
            </header>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
              {adminsList.map((adm) => (
                <div
                  key={adm.id}
                  className="p-gutter-md rounded bg-surface-secondary border border-outline flex flex-col gap-1"
                >
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <span className="font-title text-title-md text-on-surface">{adm.fullName}</span>
                    <span className="px-gutter-sm py-0.5 rounded bg-surface border border-success text-success font-label text-label-sm">
                      {adm.adminTier || "Admin"}
                    </span>
                  </div>
                  <span className="font-mono text-mono-sm text-secondary">{adm.email}</span>
                </div>
              ))}
            </div>

            {currentUser.adminTier === "Super Admin" && (
              <form
                onSubmit={handleProvisionSecondaryAdmin}
                className="p-gutter-md rounded bg-surface-secondary border border-outline flex flex-col gap-gutter-sm"
              >
                <span className="font-title text-title-md text-on-surface">
                  Configure Secondary Administrator Account
                </span>
                {secNotice && (
                  <p
                    className={`font-body text-body-sm ${
                      secNotice.type === "error" ? "text-error" : "text-success"
                    }`}
                  >
                    {secNotice.text}
                  </p>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-sm">
                  <input
                    type="email"
                    required
                    value={secEmail}
                    onChange={(e) => setSecEmail(e.target.value)}
                    placeholder="second.admin@company.com"
                    className="px-gutter-sm py-gutter-xs rounded bg-surface border border-outline text-body-sm text-on-surface"
                  />
                  <input
                    type="text"
                    value={secName}
                    onChange={(e) => setSecName(e.target.value)}
                    placeholder="Secondary Admin Name"
                    className="px-gutter-sm py-gutter-xs rounded bg-surface border border-outline text-body-sm text-on-surface"
                  />
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={secPassword}
                    onChange={(e) => setSecPassword(e.target.value)}
                    placeholder="Password (min 8 chars)"
                    className="px-gutter-sm py-gutter-xs rounded bg-surface border border-outline text-body-sm text-on-surface"
                  />
                </div>
                <button
                  type="submit"
                  disabled={secSaving}
                  className="self-start px-gutter-md py-gutter-xs rounded bg-primary text-on-primary font-label text-label-md hover:opacity-90 disabled:opacity-60"
                >
                  {secSaving ? "Saving..." : "Save Secondary Admin"}
                </button>
              </form>
            )}
          </section>

          {/* Team & Project Identity */}
          <section className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
            <header className="flex flex-wrap items-center justify-between gap-gutter-sm pb-gutter-sm border-b border-outline">
              <div>
                <h3 className="font-title text-title-lg text-on-surface">
                  Team Information — CODE CATALYST
                </h3>
                <p className="font-body text-body-sm text-text-secondary">
                  Project: AUTOPILOT QA · Shared Group Admin Account ({ADMIN_EMAIL})
                </p>
              </div>
              <span className="font-mono text-mono-sm text-secondary">
                {TEAM_MEMBERS.length} members
              </span>
            </header>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-gutter-md">
              {TEAM_MEMBERS.map((member) => (
                <div
                  key={member.name}
                  className="p-gutter-md rounded bg-surface-secondary border border-outline flex flex-col gap-gutter-xs"
                >
                  <span className="font-title text-title-md text-on-surface">{member.name}</span>
                  <span className="font-body text-body-sm text-text-secondary">{member.role}</span>
                </div>
              ))}
            </div>
          </section>
        </>
      ) : (
        <section className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-wrap items-center justify-between gap-gutter-md">
          <div className="flex items-start gap-gutter-sm">
            <Lock className="w-5 h-5 text-text-secondary shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <h3 className="font-title text-title-md text-on-surface">
                Admin Dashboard & Team Code Settings Hidden
              </h3>
              <p className="font-body text-body-sm text-text-secondary">
                Admin controls are strictly restricted to verified administrator accounts.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => navigate("sign-in")}
            className="px-gutter-md py-gutter-xs rounded bg-surface-secondary border border-outline text-secondary hover:bg-surface-elevated"
          >
            <span className="font-label text-label-md">Team Admin Sign In</span>
          </button>
        </section>
      )}
    </ShellLayout>
  );
}
