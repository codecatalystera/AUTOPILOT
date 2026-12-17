import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertCircle,
  ArrowUpDown,
  Bot,
  Brain,
  CheckCircle2,
  Download,
  HeartPulse,
  MessageSquare,
  RefreshCw,
  ScrollText,
  Search,
  ShieldAlert,
  Sparkles,
  Terminal,
  Trash2,
  UserCheck,
  UserMinus,
  Users,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ShellLayout } from "../components/ShellLayout";
import { useWorkspace } from "../context/WorkspaceContext";
import { PageId } from "../types";
import { SettingsPage } from "./SettingsPage";

type DatePreset = "7d" | "30d" | "90d" | "12m" | "custom";

interface OverviewResponse {
  range: string;
  metrics: {
    totalUsers: { value: number; changePct: number | null; spark?: Array<{ day: string; value: number }> };
    activeUsers: { value: number; changePct: number | null; spark?: Array<{ day: string; value: number }> };
    registrationsToday: { value: number; changePct: number | null };
    registrationsWeek: { value: number; changePct: number | null };
    registrationsMonth: { value: number; changePct: number | null };
    totalAiConversations: { value: number; changePct: number | null; spark?: Array<{ day: string; value: number }> };
    totalHindsightRecords: { value: number; changePct: number | null; spark?: Array<{ day: string; value: number }> };
    totalSuccessfulRecalls: { value: number; changePct: number | null; spark?: Array<{ day: string; value: number }> };
    totalFeedback: { value: number; changePct: number | null };
    avgSatisfaction: { value: number | null; changePct: number | null };
    failedAiRequests: { value: number; changePct: number | null };
    systemStatus: string;
  };
}

interface AdminUserRow {
  id: string;
  email: string;
  emailVerified: boolean;
  fullName: string;
  avatarUrl: string;
  githubUsername: string;
  skills: string[];
  teamName: string;
  developerRole: string;
  projectDetails: string;
  role: string;
  adminTier: string | null;
  status: "active" | "inactive" | "suspended";
  primaryProvider: string;
  linkedProviders: string[];
  createdAt: string;
  lastLoginAt: string | null;
  usage: { aiRequests: number; hindsightOps: number; feedbackCount: number };
}

interface UsersResponse {
  total: number;
  page: number;
  totalPages: number;
  users: AdminUserRow[];
}

interface RegistrationsResponse {
  daily: Array<{ period: string; registrations: number }>;
  weekly: Array<{ period: string; registrations: number }>;
  monthly: Array<{ period: string; registrations: number }>;
  growthSeries: Array<{ period: string; newUsers: number; cumulative: number }>;
  providers: Array<{ provider: string; count: number }>;
  statusSplit: { active: number; inactive: number };
  retentionSplit: { returning: number; newOnly: number; retentionRatePct: number | null };
}

interface HindsightResponse {
  summary: {
    retainCount: number;
    recallCount: number;
    reflectCount: number;
    totalOps: number;
    successfulOps: number;
    failedOps: number;
    avgRetrievalLatencyMs: number | null;
    retrievalSuccessRatePct: number | null;
  };
  breakdown: Array<{ operation: string; succeeded: number; failed: number; total: number }>;
  trends: Array<{ day: string; retain: number; recall: number; reflect: number }>;
  technicalLogs: Array<{
    id: string;
    project_id: string;
    operation: string;
    status: string;
    latency_ms: number;
    memory_id: string | null;
    error_message: string | null;
    created_at: string;
  }>;
}

interface AiPerformanceResponse {
  summary: {
    totalRequests: number;
    successfulResponses: number;
    failedResponses: number;
    rateLimitErrors: number;
    avgResponseTimeMs: number | null;
    totalTokens: number | null;
  };
  connectivity: { groq: string; hindsight: string };
  models: Array<{ model: string; provider: string; requests: number; avg_latency: number | null }>;
  latencyTrend: Array<{ day: string; avgLatencyMs: number; requests: number }>;
  recentErrors: Array<{
    id: string;
    endpoint: string;
    provider: string;
    model: string;
    http_status: number | null;
    error_code: string | null;
    error_message: string | null;
    created_at: string;
  }>;
}

interface FeedbackItem {
  id: string;
  user_email: string;
  rating: number;
  category: string;
  message: string;
  status: "open" | "reviewed" | "resolved";
  admin_notes: string;
  reviewed_by: string | null;
  created_at: string;
}

interface FeedbackResponse {
  items: FeedbackItem[];
  distribution: Array<{ rating: number; count: number }>;
  trend: Array<{ day: string; avgRating: number; count: number }>;
}

interface HealthResponse {
  uptimeSeconds: number;
  websocketClients: number;
  apiErrorRate24hPct: number | null;
  backgroundTaskFailures24h: number;
  services: Array<{ name: string; status: string; detail: string }>;
}

interface AuditLogRow {
  id: string;
  admin_email: string;
  admin_role: string;
  action: string;
  target_type: string;
  target_id: string | null;
  result: string;
  details: string;
  ip_address: string;
  created_at: string;
}

interface AuditResponse {
  total: number;
  page: number;
  totalPages: number;
  logs: AuditLogRow[];
}

const CHART_COLORS = ["#22D3EE", "#8B5CF6", "#22C55E", "#F59E0B", "#38BDF8"];

function StatusPill({ status }: { status: string }) {
  const lower = status.toLowerCase();
  const cls =
    lower === "operational" || lower === "active" || lower === "success" || lower === "resolved" || lower === "configured" || lower.includes("local telemetry")
      ? "border-success text-success"
      : lower === "degraded" || lower === "open" || lower === "configuration required" || lower === "inactive"
      ? "border-warning text-warning"
      : lower === "reviewed"
      ? "border-secondary text-secondary"
      : "border-error text-error";
  return (
    <span className={`inline-flex px-2 py-0.5 rounded bg-surface border font-label text-label-sm ${cls}`}>
      {status}
    </span>
  );
}

function ChangeBadge({ pct }: { pct: number | null }) {
  if (pct === null) {
    return <span className="font-mono text-mono-sm text-text-muted">Data not available</span>;
  }
  const positive = pct >= 0;
  return (
    <span className={`font-mono text-mono-sm ${positive ? "text-success" : "text-error"}`}>
      {positive ? `+${pct}%` : `${pct}%`} vs prior
    </span>
  );
}

function KpiCard({
  label,
  value,
  changePct,
  spark,
  icon: Icon,
}: {
  label: string;
  value: string | number | null;
  changePct: number | null;
  spark?: Array<{ day: string; value: number }>;
  icon: React.ComponentType<{ className?: string }>;
}) {
  return (
    <div className="bg-surface-card border border-outline rounded-md p-gutter-md flex flex-col justify-between gap-gutter-sm">
      <div className="flex items-start justify-between gap-gutter-sm">
        <div>
          <p className="font-label text-label-md text-text-secondary">{label}</p>
          <p className="font-headline text-headline-md text-on-surface tabular-nums mt-1">
            {value === null ? "Data not available" : value}
          </p>
        </div>
        <div className="w-8 h-8 rounded bg-surface-secondary border border-outline flex items-center justify-center shrink-0">
          <Icon className="w-4 h-4 text-secondary" aria-hidden="true" />
        </div>
      </div>
      <div className="flex items-end justify-between gap-gutter-sm">
        <ChangeBadge pct={changePct} />
        {spark && spark.length > 0 && (
          <div className="w-24 h-8 shrink-0">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={spark}>
                <Area
                  type="monotone"
                  dataKey="value"
                  stroke="#22D3EE"
                  fill="#22D3EE"
                  fillOpacity={0.18}
                  strokeWidth={1.5}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  );
}

const SECTION_LABELS: Record<PageId, string> = {
  "admin-overview": "Admin Overview",
  "admin-users": "User Management",
  "admin-registrations": "Registration Analytics",
  "admin-hindsight": "Hindsight Memory Monitoring",
  "admin-ai-performance": "AI Performance Monitoring",
  "admin-feedback": "Feedback Management",
  "admin-health": "System Health & Status",
  "admin-audit": "Admin Audit Logs",
  "admin-settings": "Admin Settings",
  "sign-in": "Sign In",
  overview: "QA Code Runner",
  "ai-testing": "AI Testing",
  "test-generator": "Test Generator",
  "test-history": "Test History",
  "bug-intelligence": "Bug Intelligence",
  "bug-reports": "Bug Reports",
  "bug-detail": "Bug Detail",
  "memory-center": "Memory Center",
  analytics: "Analytics",
  settings: "Settings",
  unauthorized: "Unauthorized",
};

export function AdminDashboardPage({ section }: { section: PageId }) {
  if (section === "admin-settings") {
    return <SettingsPage />;
  }

  const { authFetch, navigate } = useWorkspace();

  const [range, setRange] = useState<DatePreset>("30d");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  // Section payloads
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [usersData, setUsersData] = useState<UsersResponse | null>(null);
  const [registrations, setRegistrations] = useState<RegistrationsResponse | null>(null);
  const [hindsight, setHindsight] = useState<HindsightResponse | null>(null);
  const [aiPerf, setAiPerf] = useState<AiPerformanceResponse | null>(null);
  const [feedbackData, setFeedbackData] = useState<FeedbackResponse | null>(null);
  const [healthData, setHealthData] = useState<HealthResponse | null>(null);
  const [auditData, setAuditData] = useState<AuditResponse | null>(null);

  // Users filter state
  const [userSearch, setUserSearch] = useState("");
  const [userProvider, setUserProvider] = useState("all");
  const [userStatus, setUserStatus] = useState("all");
  const [userPage, setUserPage] = useState(1);
  const [userSortBy, setUserSortBy] = useState("created_at");
  const [userSortDir, setUserSortDir] = useState<"asc" | "desc">("desc");
  const [selectedUser, setSelectedUser] = useState<AdminUserRow | null>(null);
  const [confirmSuspendUser, setConfirmSuspendUser] = useState<AdminUserRow | null>(null);
  const [confirmDeleteUser, setConfirmDeleteUser] = useState<AdminUserRow | null>(null);
  const [deleteEmailInput, setDeleteEmailInput] = useState("");

  // Registration granularity
  const [regGranularity, setRegGranularity] = useState<"daily" | "weekly" | "monthly">("daily");

  // Feedback filter & notes
  const [fbFilterRating, setFbFilterRating] = useState("0");
  const [fbFilterStatus, setFbFilterStatus] = useState("all");
  const [editingFeedbackNotes, setEditingFeedbackNotes] = useState<Record<string, string>>({});

  // Audit filter
  const [auditActionFilter, setAuditActionFilter] = useState("");
  const [auditPage, setAuditPage] = useState(1);

  const rangeQuery = () => {
    const p = new URLSearchParams({ range });
    if (range === "custom" && customFrom && customTo) {
      p.set("from", customFrom);
      p.set("to", customTo);
    }
    return p.toString();
  };

  useEffect(() => {
    let cancelled = false;
    const loadSection = async () => {
      setLoading(true);
      setError(null);
      try {
        if (section === "admin-overview") {
          const res = await authFetch(`/api/admin/overview?${rangeQuery()}`);
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Failed to load admin overview.");
          if (!cancelled) setOverview(data);
        } else if (section === "admin-users") {
          const p = new URLSearchParams({
            search: userSearch,
            provider: userProvider,
            status: userStatus,
            page: String(userPage),
            sortBy: userSortBy,
            sortDir: userSortDir,
          });
          const res = await authFetch(`/api/admin/users?${p.toString()}`);
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Failed to load users.");
          if (!cancelled) setUsersData(data);
        } else if (section === "admin-registrations") {
          const res = await authFetch(`/api/admin/registrations?${rangeQuery()}`);
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Failed to load registration analytics.");
          if (!cancelled) setRegistrations(data);
        } else if (section === "admin-hindsight") {
          const res = await authFetch(`/api/admin/hindsight?${rangeQuery()}`);
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Failed to load Hindsight monitoring.");
          if (!cancelled) setHindsight(data);
        } else if (section === "admin-ai-performance") {
          const res = await authFetch(`/api/admin/ai-performance?${rangeQuery()}`);
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Failed to load AI performance.");
          if (!cancelled) setAiPerf(data);
        } else if (section === "admin-feedback") {
          const p = new URLSearchParams(rangeQuery());
          p.set("rating", fbFilterRating);
          p.set("status", fbFilterStatus);
          const res = await authFetch(`/api/admin/feedback?${p.toString()}`);
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Failed to load feedback.");
          if (!cancelled) setFeedbackData(data);
        } else if (section === "admin-health") {
          const res = await authFetch("/api/admin/health");
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Failed to load system health.");
          if (!cancelled) setHealthData(data);
        } else if (section === "admin-audit") {
          const p = new URLSearchParams({
            page: String(auditPage),
            action: auditActionFilter,
          });
          const res = await authFetch(`/api/admin/audit-logs?${p.toString()}`);
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Failed to load audit logs.");
          if (!cancelled) setAuditData(data);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load administrator data.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void loadSection();
    return () => {
      cancelled = true;
    };
  }, [
    section,
    range,
    customFrom,
    customTo,
    refreshTick,
    userSearch,
    userProvider,
    userStatus,
    userPage,
    userSortBy,
    userSortDir,
    fbFilterRating,
    fbFilterStatus,
    auditActionFilter,
    auditPage,
  ]);

  const handleUpdateUserStatus = async (
    userId: string,
    status: "active" | "inactive" | "suspended"
  ) => {
    setError(null);
    const res = await authFetch(`/api/admin/users/${userId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setError(data.error || "Unable to update user status.");
      return;
    }
    setConfirmSuspendUser(null);
    setSelectedUser(null);
    setRefreshTick((t) => t + 1);
  };

  const handleDeleteUser = async (userId: string) => {
    setError(null);
    const res = await authFetch(`/api/admin/users/${userId}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirmEmail: deleteEmailInput }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setError(data.error || "Unable to delete user.");
      return;
    }
    setConfirmDeleteUser(null);
    setDeleteEmailInput("");
    setSelectedUser(null);
    setRefreshTick((t) => t + 1);
  };

  const handleExportCsv = async () => {
    const res = await authFetch(`/api/admin/registrations/export?${rangeQuery()}`);
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "autopilot-qa-registrations.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleUpdateFeedbackStatus = async (
    id: string,
    status: "open" | "reviewed" | "resolved",
    existingNotes: string
  ) => {
    const adminNotes =
      editingFeedbackNotes[id] !== undefined ? editingFeedbackNotes[id] : existingNotes;
    const res = await authFetch(`/api/admin/feedback/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status, adminNotes }),
    });
    if (res.ok) {
      setRefreshTick((t) => t + 1);
    }
  };

  const showsDateFilter = [
    "admin-overview",
    "admin-registrations",
    "admin-hindsight",
    "admin-ai-performance",
    "admin-feedback",
  ].includes(section);

  return (
    <ShellLayout
      breadcrumbLabel={SECTION_LABELS[section]}
      showSearch={false}
      headerAction={
        <div className="flex items-center gap-gutter-xs">
          <button
            type="button"
            onClick={() => navigate("overview")}
            className="hidden sm:inline-flex items-center gap-1.5 px-gutter-sm py-gutter-xs rounded bg-surface-card border border-outline text-secondary hover:bg-surface-elevated"
          >
            <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="font-label text-label-md">QA Runner</span>
          </button>
          <button
            type="button"
            onClick={() => setRefreshTick((t) => t + 1)}
            aria-label="Refresh admin data"
            className="inline-flex items-center gap-1.5 px-gutter-sm py-gutter-xs rounded bg-surface-card border border-outline text-on-surface hover:bg-surface-elevated"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span className="font-label text-label-md">Refresh</span>
          </button>
        </div>
      }
    >
      {/* Admin Top Header + Date Filters */}
      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div>
          <h2 className="font-headline text-headline-lg text-on-surface">
            {SECTION_LABELS[section]}
          </h2>
          <p className="font-body text-body-md text-text-secondary">
            Real-time server-verified telemetry from AUTOPILOT QA persistence database.
          </p>
        </div>

        {showsDateFilter && (
          <div className="flex flex-wrap items-center gap-gutter-xs">
            {(["7d", "30d", "90d", "12m", "custom"] as DatePreset[]).map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setRange(preset)}
                className={`px-gutter-sm py-gutter-xs rounded border font-label text-label-md uppercase ${
                  range === preset
                    ? "bg-primary text-on-primary border-primary"
                    : "bg-surface-card border-outline text-text-secondary hover:text-on-surface"
                }`}
              >
                {preset}
              </button>
            ))}
            {range === "custom" && (
              <div className="flex items-center gap-1">
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="px-2 py-1 rounded bg-surface-card border border-outline text-body-sm text-on-surface"
                />
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="px-2 py-1 rounded bg-surface-card border border-outline text-body-sm text-on-surface"
                />
              </div>
            )}
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="p-gutter-md rounded bg-surface-card border border-error flex items-center gap-gutter-sm"
        >
          <AlertCircle className="w-5 h-5 text-error shrink-0" aria-hidden="true" />
          <span className="font-body text-body-md text-on-surface">{error}</span>
        </div>
      )}

      {loading && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-md">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-28 rounded-md bg-surface-card border border-outline animate-pulse"
            />
          ))}
        </div>
      )}

      {/* 1. OVERVIEW */}
      {!loading && section === "admin-overview" && overview && (
        <div className="flex flex-col gap-gutter-lg">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-md">
            <KpiCard
              label="Total Registered Users"
              value={overview.metrics.totalUsers.value}
              changePct={overview.metrics.totalUsers.changePct}
              spark={overview.metrics.totalUsers.spark}
              icon={Users}
            />
            <KpiCard
              label="Active Users (7d)"
              value={overview.metrics.activeUsers.value}
              changePct={overview.metrics.activeUsers.changePct}
              spark={overview.metrics.activeUsers.spark}
              icon={UserCheck}
            />
            <KpiCard
              label="Registrations Today / Wk / Mo"
              value={`${overview.metrics.registrationsToday.value} / ${overview.metrics.registrationsWeek.value} / ${overview.metrics.registrationsMonth.value}`}
              changePct={null}
              icon={Activity}
            />
            <KpiCard
              label="Total AI Requests"
              value={overview.metrics.totalAiConversations.value}
              changePct={overview.metrics.totalAiConversations.changePct}
              spark={overview.metrics.totalAiConversations.spark}
              icon={Bot}
            />
            <KpiCard
              label="Hindsight Memories Retained"
              value={overview.metrics.totalHindsightRecords.value}
              changePct={overview.metrics.totalHindsightRecords.changePct}
              spark={overview.metrics.totalHindsightRecords.spark}
              icon={Brain}
            />
            <KpiCard
              label="Hindsight Successful Recalls"
              value={overview.metrics.totalSuccessfulRecalls.value}
              changePct={overview.metrics.totalSuccessfulRecalls.changePct}
              spark={overview.metrics.totalSuccessfulRecalls.spark}
              icon={Sparkles}
            />
            <KpiCard
              label="Total Feedback Submissions"
              value={overview.metrics.totalFeedback.value}
              changePct={overview.metrics.totalFeedback.changePct}
              icon={MessageSquare}
            />
            <KpiCard
              label="Avg Satisfaction Rating"
              value={
                overview.metrics.avgSatisfaction.value !== null
                  ? `${overview.metrics.avgSatisfaction.value} / 5`
                  : null
              }
              changePct={overview.metrics.avgSatisfaction.changePct}
              icon={CheckCircle2}
            />
            <KpiCard
              label="Failed AI Requests"
              value={overview.metrics.failedAiRequests.value}
              changePct={overview.metrics.failedAiRequests.changePct}
              icon={ShieldAlert}
            />
            <KpiCard
              label="System Health"
              value={overview.metrics.systemStatus}
              changePct={null}
              icon={HeartPulse}
            />
          </div>
        </div>
      )}

      {/* 2. USER MANAGEMENT */}
      {!loading && section === "admin-users" && usersData && (
        <div className="flex flex-col gap-gutter-md">
          <div className="bg-surface-card border border-outline rounded-md p-gutter-md flex flex-wrap items-center gap-gutter-sm">
            <div className="relative flex-1 min-w-56">
              <Search className="w-4 h-4 text-text-secondary absolute left-3 top-2.5" />
              <input
                type="search"
                value={userSearch}
                onChange={(e) => {
                  setUserSearch(e.target.value);
                  setUserPage(1);
                }}
                placeholder="Search by name, email, or user ID..."
                className="w-full pl-9 pr-3 py-1.5 rounded bg-surface-secondary border border-outline text-body-sm text-on-surface"
              />
            </div>
            <select
              value={userProvider}
              onChange={(e) => {
                setUserProvider(e.target.value);
                setUserPage(1);
              }}
              aria-label="Filter by provider"
              className="px-3 py-1.5 rounded bg-surface-secondary border border-outline text-body-sm text-on-surface"
            >
              <option value="all">All Providers</option>
              <option value="google">Google</option>
              <option value="github">GitHub</option>
              <option value="email">Email</option>
              <option value="apple">Apple</option>
            </select>
            <select
              value={userStatus}
              onChange={(e) => {
                setUserStatus(e.target.value);
                setUserPage(1);
              }}
              aria-label="Filter by account status"
              className="px-3 py-1.5 rounded bg-surface-secondary border border-outline text-body-sm text-on-surface"
            >
              <option value="all">All Statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
              <option value="suspended">Suspended</option>
            </select>
          </div>

          <div className="bg-surface-card border border-outline rounded-md overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-outline bg-surface-secondary">
                  {[
                    { key: "full_name", label: "User" },
                    { key: "primary_provider", label: "Provider", noSort: true },
                    { key: "created_at", label: "Registered" },
                    { key: "last_login_at", label: "Last Login" },
                    { key: "status", label: "Status" },
                    { key: "usage", label: "AI / Mem / FB", noSort: true },
                    { key: "actions", label: "Actions", noSort: true },
                  ].map((col) => (
                    <th key={col.key} className="px-gutter-md py-gutter-sm font-label text-label-md text-text-secondary">
                      {col.noSort ? (
                        col.label
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            if (userSortBy === col.key) {
                              setUserSortDir((d) => (d === "asc" ? "desc" : "asc"));
                            } else {
                              setUserSortBy(col.key);
                              setUserSortDir("desc");
                            }
                          }}
                          className="inline-flex items-center gap-1 hover:text-on-surface"
                        >
                          {col.label}
                          <ArrowUpDown className="w-3 h-3" />
                        </button>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {usersData.users.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-gutter-lg text-center text-body-sm text-text-secondary">
                      No user accounts matched the active filters.
                    </td>
                  </tr>
                ) : (
                  usersData.users.map((u) => (
                    <tr key={u.id} className="border-b border-outline/60 hover:bg-surface-secondary/50">
                      <td className="px-gutter-md py-gutter-sm">
                        <button
                          type="button"
                          onClick={() => setSelectedUser(u)}
                          className="text-left hover:underline"
                        >
                          <p className="font-title text-title-md text-on-surface">
                            {u.fullName || u.email}
                          </p>
                          <p className="font-mono text-mono-sm text-text-secondary">{u.email}</p>
                        </button>
                      </td>
                      <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-secondary capitalize">
                        {u.primaryProvider}
                        {u.role === "admin" ? ` · ${u.adminTier || "Admin"}` : ""}
                      </td>
                      <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-text-secondary">
                        {new Date(u.createdAt).toLocaleDateString()}
                      </td>
                      <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-text-secondary">
                        {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : "Never"}
                      </td>
                      <td className="px-gutter-md py-gutter-sm">
                        <StatusPill status={u.status} />
                      </td>
                      <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-on-surface tabular-nums">
                        {u.usage.aiRequests} / {u.usage.hindsightOps} / {u.usage.feedbackCount}
                      </td>
                      <td className="px-gutter-md py-gutter-sm">
                        <div className="flex items-center gap-1">
                          {u.status !== "active" ? (
                            <button
                              type="button"
                              onClick={() => handleUpdateUserStatus(u.id, "active")}
                              title="Restore / Activate user"
                              className="p-1.5 rounded bg-surface-secondary border border-outline text-success hover:bg-surface-elevated"
                            >
                              <UserCheck className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmSuspendUser(u)}
                              title="Suspend user"
                              className="p-1.5 rounded bg-surface-secondary border border-outline text-warning hover:bg-surface-elevated"
                            >
                              <UserMinus className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteUser(u);
                              setDeleteEmailInput("");
                            }}
                            title="Delete user permanently"
                            className="p-1.5 rounded bg-surface-secondary border border-outline text-error hover:bg-surface-elevated"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between text-body-sm text-text-secondary">
            <span>
              Total: {usersData.total} user(s) · Page {usersData.page} of {usersData.totalPages}
            </span>
            <div className="flex items-center gap-gutter-xs">
              <button
                type="button"
                disabled={userPage <= 1}
                onClick={() => setUserPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 rounded bg-surface-card border border-outline disabled:opacity-40"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={userPage >= usersData.totalPages}
                onClick={() => setUserPage((p) => p + 1)}
                className="px-3 py-1 rounded bg-surface-card border border-outline disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>

          {/* User Profile Detail Modal */}
          {selectedUser && (
            <div className="fixed inset-0 z-50 bg-surface/80 flex items-center justify-center p-gutter-md">
              <div className="w-full max-w-lg bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
                <div className="flex items-center justify-between border-b border-outline pb-gutter-sm">
                  <div>
                    <h3 className="font-title text-title-lg text-on-surface">
                      {selectedUser.fullName || selectedUser.email}
                    </h3>
                    <p className="font-mono text-mono-sm text-secondary">{selectedUser.email}</p>
                  </div>
                  <StatusPill status={selectedUser.status} />
                </div>
                <div className="grid grid-cols-2 gap-gutter-sm font-body text-body-sm">
                  <div>
                    <span className="text-text-secondary">User ID:</span>{" "}
                    <span className="font-mono">{selectedUser.id.slice(0, 12)}...</span>
                  </div>
                  <div>
                    <span className="text-text-secondary">Primary Provider:</span>{" "}
                    <span className="capitalize">{selectedUser.primaryProvider}</span>
                  </div>
                  <div>
                    <span className="text-text-secondary">GitHub:</span>{" "}
                    <span className="font-mono">{selectedUser.githubUsername || "—"}</span>
                  </div>
                  <div>
                    <span className="text-text-secondary">Team / Role:</span>{" "}
                    <span>{selectedUser.teamName || selectedUser.developerRole || "—"}</span>
                  </div>
                  <div className="col-span-2">
                    <span className="text-text-secondary">Skills:</span>{" "}
                    <span>
                      {selectedUser.skills.length > 0 ? selectedUser.skills.join(", ") : "—"}
                    </span>
                  </div>
                  <div className="col-span-2">
                    <span className="text-text-secondary">Project:</span>{" "}
                    <span>{selectedUser.projectDetails || "—"}</span>
                  </div>
                </div>
                <div className="flex flex-wrap justify-end gap-gutter-sm pt-gutter-sm border-t border-outline">
                  <button
                    type="button"
                    onClick={() => handleUpdateUserStatus(selectedUser.id, "inactive")}
                    className="px-3 py-1.5 rounded bg-surface-secondary border border-outline text-text-secondary"
                  >
                    Deactivate
                  </button>
                  <button
                    type="button"
                    onClick={() => handleUpdateUserStatus(selectedUser.id, "suspended")}
                    className="px-3 py-1.5 rounded bg-surface-secondary border border-warning text-warning"
                  >
                    Suspend
                  </button>
                  <button
                    type="button"
                    onClick={() => handleUpdateUserStatus(selectedUser.id, "active")}
                    className="px-3 py-1.5 rounded bg-surface-secondary border border-success text-success"
                  >
                    Restore Active
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedUser(null)}
                    className="px-3 py-1.5 rounded bg-primary text-on-primary"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Confirm Suspend Modal */}
          {confirmSuspendUser && (
            <div className="fixed inset-0 z-50 bg-surface/80 flex items-center justify-center p-gutter-md">
              <div className="w-full max-w-md bg-surface-card border border-warning rounded-md p-gutter-lg flex flex-col gap-gutter-md">
                <h3 className="font-title text-title-lg text-on-surface">
                  Suspend User Account?
                </h3>
                <p className="font-body text-body-sm text-text-secondary">
                  Suspending <span className="font-mono text-on-surface">{confirmSuspendUser.email}</span>{" "}
                  immediately revokes their active sessions and blocks sign-in until restored.
                </p>
                <div className="flex justify-end gap-gutter-sm">
                  <button
                    type="button"
                    onClick={() => setConfirmSuspendUser(null)}
                    className="px-3 py-1.5 rounded bg-surface-secondary border border-outline"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => handleUpdateUserStatus(confirmSuspendUser.id, "suspended")}
                    className="px-3 py-1.5 rounded bg-warning text-on-warning font-label text-label-md"
                  >
                    Confirm Suspend
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Confirm Delete Modal */}
          {confirmDeleteUser && (
            <div className="fixed inset-0 z-50 bg-surface/80 flex items-center justify-center p-gutter-md">
              <div className="w-full max-w-md bg-surface-card border border-error rounded-md p-gutter-lg flex flex-col gap-gutter-md">
                <h3 className="font-title text-title-lg text-error">
                  Permanently Delete User Account
                </h3>
                <p className="font-body text-body-sm text-text-secondary">
                  Type <span className="font-mono text-on-surface">{confirmDeleteUser.email}</span>{" "}
                  to confirm permanent account removal.
                </p>
                <input
                  type="email"
                  value={deleteEmailInput}
                  onChange={(e) => setDeleteEmailInput(e.target.value)}
                  placeholder={confirmDeleteUser.email}
                  className="px-3 py-1.5 rounded bg-surface-secondary border border-outline font-mono text-body-sm text-on-surface"
                />
                <div className="flex justify-end gap-gutter-sm">
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteUser(null)}
                    className="px-3 py-1.5 rounded bg-surface-secondary border border-outline"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={deleteEmailInput.trim().toLowerCase() !== confirmDeleteUser.email}
                    onClick={() => handleDeleteUser(confirmDeleteUser.id)}
                    className="px-3 py-1.5 rounded bg-error text-on-error font-label text-label-md disabled:opacity-40"
                  >
                    Delete Account
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. REGISTRATION ANALYTICS */}
      {!loading && section === "admin-registrations" && registrations && (
        <div className="flex flex-col gap-gutter-lg">
          <div className="flex flex-wrap items-center justify-between gap-gutter-md">
            <div className="flex items-center gap-gutter-xs">
              {(["daily", "weekly", "monthly"] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setRegGranularity(g)}
                  className={`px-3 py-1 rounded border font-label text-label-md capitalize ${
                    regGranularity === g
                      ? "bg-secondary text-on-secondary border-secondary"
                      : "bg-surface-card border-outline text-text-secondary"
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-2 px-gutter-md py-gutter-xs rounded bg-primary text-on-primary hover:opacity-90 font-label text-label-md"
            >
              <Download className="w-4 h-4" />
              Export Registration CSV
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-lg">
            <div className="bg-surface-card border border-outline rounded-md p-gutter-md">
              <h3 className="font-title text-title-md text-on-surface mb-gutter-md">
                Registrations ({regGranularity})
              </h3>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={registrations[regGranularity]}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#263449" />
                    <XAxis dataKey="period" stroke="#94A3B8" fontSize={12} />
                    <YAxis stroke="#94A3B8" fontSize={12} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{ backgroundColor: "#101729", borderColor: "#263449" }}
                    />
                    <Bar dataKey="registrations" fill="#22D3EE" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-surface-card border border-outline rounded-md p-gutter-md">
              <h3 className="font-title text-title-md text-on-surface mb-gutter-md">
                Cumulative User Growth
              </h3>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={registrations.growthSeries}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#263449" />
                    <XAxis dataKey="period" stroke="#94A3B8" fontSize={12} />
                    <YAxis stroke="#94A3B8" fontSize={12} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{ backgroundColor: "#101729", borderColor: "#263449" }}
                    />
                    <Line
                      type="monotone"
                      dataKey="cumulative"
                      stroke="#8B5CF6"
                      strokeWidth={2}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-surface-card border border-outline rounded-md p-gutter-md">
              <h3 className="font-title text-title-md text-on-surface mb-gutter-md">
                Sign-Up Providers Breakdown
              </h3>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={registrations.providers}
                      dataKey="count"
                      nameKey="provider"
                      cx="50%"
                      cy="50%"
                      outerRadius={80}
                      label
                    >
                      {registrations.providers.map((entry, idx) => (
                        <Cell
                          key={entry.provider}
                          fill={CHART_COLORS[idx % CHART_COLORS.length]}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{ backgroundColor: "#101729", borderColor: "#263449" }}
                    />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-surface-card border border-outline rounded-md p-gutter-md flex flex-col justify-center gap-gutter-md">
              <h3 className="font-title text-title-md text-on-surface">
                Active vs Inactive & Retention Summary
              </h3>
              <div className="grid grid-cols-2 gap-gutter-md">
                <div className="p-gutter-md rounded bg-surface-secondary border border-outline">
                  <p className="font-label text-label-sm text-text-secondary">Active Users</p>
                  <p className="font-headline text-headline-md text-success tabular-nums">
                    {registrations.statusSplit.active}
                  </p>
                </div>
                <div className="p-gutter-md rounded bg-surface-secondary border border-outline">
                  <p className="font-label text-label-sm text-text-secondary">Inactive / Suspended</p>
                  <p className="font-headline text-headline-md text-warning tabular-nums">
                    {registrations.statusSplit.inactive}
                  </p>
                </div>
                <div className="p-gutter-md rounded bg-surface-secondary border border-outline">
                  <p className="font-label text-label-sm text-text-secondary">Returning Users</p>
                  <p className="font-headline text-headline-md text-secondary tabular-nums">
                    {registrations.retentionSplit.returning}
                  </p>
                </div>
                <div className="p-gutter-md rounded bg-surface-secondary border border-outline">
                  <p className="font-label text-label-sm text-text-secondary">Retention Rate</p>
                  <p className="font-headline text-headline-md text-on-surface tabular-nums">
                    {registrations.retentionSplit.retentionRatePct !== null
                      ? `${registrations.retentionSplit.retentionRatePct}%`
                      : "Data not available"}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 4. HINDSIGHT MEMORY MONITORING */}
      {!loading && section === "admin-hindsight" && hindsight && (
        <div className="flex flex-col gap-gutter-lg">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-gutter-md">
            <KpiCard
              label="Retain Operations"
              value={hindsight.summary.retainCount}
              changePct={null}
              icon={Brain}
            />
            <KpiCard
              label="Recall Operations"
              value={hindsight.summary.recallCount}
              changePct={null}
              icon={Sparkles}
            />
            <KpiCard
              label="Reflect Operations"
              value={hindsight.summary.reflectCount}
              changePct={null}
              icon={Activity}
            />
            <KpiCard
              label="Avg Retrieval Latency"
              value={
                hindsight.summary.avgRetrievalLatencyMs !== null
                  ? `${hindsight.summary.avgRetrievalLatencyMs} ms`
                  : null
              }
              changePct={null}
              icon={HeartPulse}
            />
            <KpiCard
              label="Retrieval Success Rate"
              value={
                hindsight.summary.retrievalSuccessRatePct !== null
                  ? `${hindsight.summary.retrievalSuccessRatePct}%`
                  : null
              }
              changePct={null}
              icon={CheckCircle2}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-lg">
            <div className="bg-surface-card border border-outline rounded-md p-gutter-md">
              <h3 className="font-title text-title-md text-on-surface mb-gutter-md">
                Retain / Recall / Reflect Outcome Breakdown
              </h3>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={hindsight.breakdown}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#263449" />
                    <XAxis dataKey="operation" stroke="#94A3B8" fontSize={12} />
                    <YAxis stroke="#94A3B8" fontSize={12} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{ backgroundColor: "#101729", borderColor: "#263449" }}
                    />
                    <Legend />
                    <Bar dataKey="succeeded" name="Succeeded" fill="#22C55E" />
                    <Bar dataKey="failed" name="Failed" fill="#EF4444" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-surface-card border border-outline rounded-md p-gutter-md">
              <h3 className="font-title text-title-md text-on-surface mb-gutter-md">
                Hindsight Memory Trend
              </h3>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={hindsight.trends}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#263449" />
                    <XAxis dataKey="day" stroke="#94A3B8" fontSize={12} />
                    <YAxis stroke="#94A3B8" fontSize={12} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{ backgroundColor: "#101729", borderColor: "#263449" }}
                    />
                    <Legend />
                    <Area type="monotone" dataKey="retain" stroke="#22D3EE" fill="#22D3EE" fillOpacity={0.2} />
                    <Area type="monotone" dataKey="recall" stroke="#8B5CF6" fill="#8B5CF6" fillOpacity={0.2} />
                    <Area type="monotone" dataKey="reflect" stroke="#22C55E" fill="#22C55E" fillOpacity={0.2} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Sanitized Technical Metadata Logs */}
          <div className="bg-surface-card border border-outline rounded-md overflow-x-auto">
            <div className="px-gutter-md py-gutter-sm border-b border-outline">
              <h3 className="font-title text-title-md text-on-surface">
                Technical Operation Logs (Privacy-Safe Metadata Only)
              </h3>
            </div>
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-outline bg-surface-secondary">
                  <th className="px-gutter-md py-2 font-label text-label-sm text-text-secondary">Timestamp</th>
                  <th className="px-gutter-md py-2 font-label text-label-sm text-text-secondary">Operation</th>
                  <th className="px-gutter-md py-2 font-label text-label-sm text-text-secondary">Project</th>
                  <th className="px-gutter-md py-2 font-label text-label-sm text-text-secondary">Memory ID</th>
                  <th className="px-gutter-md py-2 font-label text-label-sm text-text-secondary">Latency</th>
                  <th className="px-gutter-md py-2 font-label text-label-sm text-text-secondary">Status</th>
                </tr>
              </thead>
              <tbody>
                {hindsight.technicalLogs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-gutter-md text-center text-body-sm text-text-secondary">
                      No Hindsight operations recorded in this window.
                    </td>
                  </tr>
                ) : (
                  hindsight.technicalLogs.map((row) => (
                    <tr key={row.id} className="border-b border-outline/60">
                      <td className="px-gutter-md py-2 font-mono text-mono-sm text-text-secondary">
                        {new Date(row.created_at).toLocaleString()}
                      </td>
                      <td className="px-gutter-md py-2 font-mono text-mono-sm text-secondary uppercase">
                        {row.operation}
                      </td>
                      <td className="px-gutter-md py-2 font-mono text-mono-sm text-on-surface">
                        {row.project_id}
                      </td>
                      <td className="px-gutter-md py-2 font-mono text-mono-sm text-on-surface">
                        {row.memory_id || "—"}
                      </td>
                      <td className="px-gutter-md py-2 font-mono text-mono-sm tabular-nums">
                        {row.latency_ms} ms
                      </td>
                      <td className="px-gutter-md py-2">
                        <StatusPill status={row.status} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 5. AI PERFORMANCE MONITORING */}
      {!loading && section === "admin-ai-performance" && aiPerf && (
        <div className="flex flex-col gap-gutter-lg">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-gutter-md">
            <KpiCard label="Total Requests" value={aiPerf.summary.totalRequests} changePct={null} icon={Bot} />
            <KpiCard
              label="Successful"
              value={aiPerf.summary.successfulResponses}
              changePct={null}
              icon={CheckCircle2}
            />
            <KpiCard
              label="Failed / Errors"
              value={aiPerf.summary.failedResponses}
              changePct={null}
              icon={ShieldAlert}
            />
            <KpiCard
              label="Rate Limit (429)"
              value={aiPerf.summary.rateLimitErrors}
              changePct={null}
              icon={AlertCircle}
            />
            <KpiCard
              label="Avg Response Time"
              value={
                aiPerf.summary.avgResponseTimeMs !== null
                  ? `${aiPerf.summary.avgResponseTimeMs} ms`
                  : null
              }
              changePct={null}
              icon={Activity}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
            <div className="bg-surface-card border border-outline rounded-md p-gutter-md flex items-center justify-between">
              <span className="font-title text-title-md text-on-surface">Groq API</span>
              <StatusPill status={aiPerf.connectivity.groq} />
            </div>
            <div className="bg-surface-card border border-outline rounded-md p-gutter-md flex items-center justify-between">
              <span className="font-title text-title-md text-on-surface">Hindsight Engine</span>
              <StatusPill status={aiPerf.connectivity.hindsight} />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-lg">
            <div className="bg-surface-card border border-outline rounded-md p-gutter-md">
              <h3 className="font-title text-title-md text-on-surface mb-gutter-md">
                AI Latency Trend (ms) & Tokens (
                {aiPerf.summary.totalTokens !== null ? aiPerf.summary.totalTokens : "Data not available"})
              </h3>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={aiPerf.latencyTrend}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#263449" />
                    <XAxis dataKey="day" stroke="#94A3B8" fontSize={12} />
                    <YAxis stroke="#94A3B8" fontSize={12} />
                    <Tooltip
                      contentStyle={{ backgroundColor: "#101729", borderColor: "#263449" }}
                    />
                    <Line type="monotone" dataKey="avgLatencyMs" stroke="#22D3EE" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-surface-card border border-outline rounded-md p-gutter-md">
              <h3 className="font-title text-title-md text-on-surface mb-gutter-md">
                Model Usage Breakdown
              </h3>
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-outline">
                    <th className="py-2 font-label text-label-sm text-text-secondary">Model</th>
                    <th className="py-2 font-label text-label-sm text-text-secondary">Provider</th>
                    <th className="py-2 font-label text-label-sm text-text-secondary">Requests</th>
                    <th className="py-2 font-label text-label-sm text-text-secondary">Avg Latency</th>
                  </tr>
                </thead>
                <tbody>
                  {aiPerf.models.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-gutter-md text-text-secondary text-body-sm">
                        No AI model calls recorded in this date range.
                      </td>
                    </tr>
                  ) : (
                    aiPerf.models.map((m) => (
                      <tr key={`${m.provider}-${m.model}`} className="border-b border-outline/60">
                        <td className="py-2 font-mono text-mono-sm text-secondary">{m.model}</td>
                        <td className="py-2 font-body text-body-sm capitalize">{m.provider}</td>
                        <td className="py-2 font-mono text-mono-sm tabular-nums">{m.requests}</td>
                        <td className="py-2 font-mono text-mono-sm tabular-nums">
                          {m.avg_latency !== null ? `${Math.round(m.avg_latency)} ms` : "—"}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-surface-card border border-outline rounded-md overflow-x-auto">
            <div className="px-gutter-md py-gutter-sm border-b border-outline">
              <h3 className="font-title text-title-md text-on-surface">Recent AI API Error Logs</h3>
            </div>
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-outline bg-surface-secondary">
                  <th className="px-gutter-md py-2 font-label text-label-sm text-text-secondary">Timestamp</th>
                  <th className="px-gutter-md py-2 font-label text-label-sm text-text-secondary">Endpoint</th>
                  <th className="px-gutter-md py-2 font-label text-label-sm text-text-secondary">HTTP</th>
                  <th className="px-gutter-md py-2 font-label text-label-sm text-text-secondary">Error</th>
                </tr>
              </thead>
              <tbody>
                {aiPerf.recentErrors.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="p-gutter-md text-center text-body-sm text-text-secondary">
                      Zero AI errors recorded in this window.
                    </td>
                  </tr>
                ) : (
                  aiPerf.recentErrors.map((err) => (
                    <tr key={err.id} className="border-b border-outline/60">
                      <td className="px-gutter-md py-2 font-mono text-mono-sm text-text-secondary">
                        {new Date(err.created_at).toLocaleString()}
                      </td>
                      <td className="px-gutter-md py-2 font-mono text-mono-sm text-secondary">
                        {err.endpoint}
                      </td>
                      <td className="px-gutter-md py-2 font-mono text-mono-sm text-error">
                        {err.http_status || err.error_code || "ERR"}
                      </td>
                      <td className="px-gutter-md py-2 font-body text-body-sm text-on-surface">
                        {err.error_message}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 6. USER FEEDBACK MANAGEMENT */}
      {!loading && section === "admin-feedback" && feedbackData && (
        <div className="flex flex-col gap-gutter-lg">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-lg">
            <div className="bg-surface-card border border-outline rounded-md p-gutter-md">
              <h3 className="font-title text-title-md text-on-surface mb-gutter-md">
                Rating Distribution
              </h3>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={feedbackData.distribution}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#263449" />
                    <XAxis dataKey="rating" stroke="#94A3B8" fontSize={12} />
                    <YAxis stroke="#94A3B8" fontSize={12} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{ backgroundColor: "#101729", borderColor: "#263449" }}
                    />
                    <Bar dataKey="count" fill="#F59E0B" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-surface-card border border-outline rounded-md p-gutter-md">
              <h3 className="font-title text-title-md text-on-surface mb-gutter-md">
                Satisfaction Trend
              </h3>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={feedbackData.trend}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#263449" />
                    <XAxis dataKey="day" stroke="#94A3B8" fontSize={12} />
                    <YAxis domain={[1, 5]} stroke="#94A3B8" fontSize={12} />
                    <Tooltip
                      contentStyle={{ backgroundColor: "#101729", borderColor: "#263449" }}
                    />
                    <Line type="monotone" dataKey="avgRating" stroke="#22C55E" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="bg-surface-card border border-outline rounded-md p-gutter-md flex flex-wrap items-center gap-gutter-sm">
            <select
              value={fbFilterRating}
              onChange={(e) => setFbFilterRating(e.target.value)}
              aria-label="Filter feedback by rating"
              className="px-3 py-1.5 rounded bg-surface-secondary border border-outline text-body-sm"
            >
              <option value="0">All Ratings</option>
              {[5, 4, 3, 2, 1].map((r) => (
                <option key={r} value={String(r)}>
                  {r} Star{r > 1 ? "s" : ""}
                </option>
              ))}
            </select>
            <select
              value={fbFilterStatus}
              onChange={(e) => setFbFilterStatus(e.target.value)}
              aria-label="Filter feedback by status"
              className="px-3 py-1.5 rounded bg-surface-secondary border border-outline text-body-sm"
            >
              <option value="all">All Statuses</option>
              <option value="open">Open</option>
              <option value="reviewed">Reviewed</option>
              <option value="resolved">Resolved</option>
            </select>
          </div>

          <div className="flex flex-col gap-gutter-sm">
            {feedbackData.items.length === 0 ? (
              <div className="bg-surface-card border border-outline rounded-md p-gutter-lg text-center text-body-sm text-text-secondary">
                No feedback submissions found for the selected filters.
              </div>
            ) : (
              feedbackData.items.map((item) => (
                <div
                  key={item.id}
                  className="bg-surface-card border border-outline rounded-md p-gutter-md flex flex-col gap-gutter-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                    <div className="flex items-center gap-gutter-sm">
                      <span className="font-mono text-mono-sm text-warning font-semibold">
                        {"★".repeat(item.rating)}
                      </span>
                      <span className="font-label text-label-md text-secondary">{item.category}</span>
                      <span className="font-mono text-mono-sm text-text-secondary">
                        {item.user_email}
                      </span>
                    </div>
                    <div className="flex items-center gap-gutter-sm">
                      <span className="font-mono text-mono-sm text-text-secondary">
                        {new Date(item.created_at).toLocaleString()}
                      </span>
                      <StatusPill status={item.status} />
                    </div>
                  </div>
                  <p className="font-body text-body-md text-on-surface">{item.message}</p>
                  <div className="flex flex-wrap items-center gap-gutter-sm pt-1">
                    <input
                      type="text"
                      value={
                        editingFeedbackNotes[item.id] !== undefined
                          ? editingFeedbackNotes[item.id]
                          : item.admin_notes
                      }
                      onChange={(e) =>
                        setEditingFeedbackNotes((prev) => ({ ...prev, [item.id]: e.target.value }))
                      }
                      placeholder="Add internal review note..."
                      className="flex-1 min-w-48 px-3 py-1 rounded bg-surface-secondary border border-outline text-body-sm text-on-surface"
                    />
                    <button
                      type="button"
                      onClick={() => handleUpdateFeedbackStatus(item.id, "reviewed", item.admin_notes)}
                      className="px-3 py-1 rounded bg-surface-secondary border border-secondary text-secondary font-label text-label-sm"
                    >
                      Mark Reviewed
                    </button>
                    <button
                      type="button"
                      onClick={() => handleUpdateFeedbackStatus(item.id, "resolved", item.admin_notes)}
                      className="px-3 py-1 rounded bg-surface-secondary border border-success text-success font-label text-label-sm"
                    >
                      Resolve
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* 7. SYSTEM HEALTH & MONITORING */}
      {!loading && section === "admin-health" && healthData && (
        <div className="flex flex-col gap-gutter-lg">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-md">
            <KpiCard
              label="Server Uptime"
              value={`${Math.floor(healthData.uptimeSeconds / 60)}m ${healthData.uptimeSeconds % 60}s`}
              changePct={null}
              icon={HeartPulse}
            />
            <KpiCard
              label="Live WebSocket Clients"
              value={healthData.websocketClients}
              changePct={null}
              icon={Activity}
            />
            <KpiCard
              label="24h AI API Error Rate"
              value={
                healthData.apiErrorRate24hPct !== null ? `${healthData.apiErrorRate24hPct}%` : null
              }
              changePct={null}
              icon={ShieldAlert}
            />
            <KpiCard
              label="24h Hindsight Failures"
              value={healthData.backgroundTaskFailures24h}
              changePct={null}
              icon={Brain}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-gutter-md">
            {healthData.services.map((svc) => (
              <div
                key={svc.name}
                className="bg-surface-card border border-outline rounded-md p-gutter-md flex flex-col gap-gutter-xs"
              >
                <div className="flex items-center justify-between gap-gutter-sm">
                  <span className="font-title text-title-md text-on-surface">{svc.name}</span>
                  <StatusPill status={svc.status} />
                </div>
                <p className="font-body text-body-sm text-text-secondary">{svc.detail}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 8. AUDIT LOGS */}
      {!loading && section === "admin-audit" && auditData && (
        <div className="flex flex-col gap-gutter-md">
          <div className="bg-surface-card border border-outline rounded-md p-gutter-md flex items-center gap-gutter-sm">
            <ScrollText className="w-4 h-4 text-secondary shrink-0" />
            <input
              type="search"
              value={auditActionFilter}
              onChange={(e) => {
                setAuditActionFilter(e.target.value);
                setAuditPage(1);
              }}
              placeholder="Filter audit logs by action (e.g. admin.login, user.suspend, team_code.rotate)..."
              className="flex-1 px-3 py-1.5 rounded bg-surface-secondary border border-outline text-body-sm text-on-surface"
            />
          </div>

          <div className="bg-surface-card border border-outline rounded-md overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-outline bg-surface-secondary">
                  <th className="px-gutter-md py-2 font-label text-label-sm text-text-secondary">Timestamp</th>
                  <th className="px-gutter-md py-2 font-label text-label-sm text-text-secondary">Admin</th>
                  <th className="px-gutter-md py-2 font-label text-label-sm text-text-secondary">Action</th>
                  <th className="px-gutter-md py-2 font-label text-label-sm text-text-secondary">Target</th>
                  <th className="px-gutter-md py-2 font-label text-label-sm text-text-secondary">Result</th>
                  <th className="px-gutter-md py-2 font-label text-label-sm text-text-secondary">Details</th>
                </tr>
              </thead>
              <tbody>
                {auditData.logs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-gutter-md text-center text-body-sm text-text-secondary">
                      No audit events recorded yet.
                    </td>
                  </tr>
                ) : (
                  auditData.logs.map((log) => (
                    <tr key={log.id} className="border-b border-outline/60">
                      <td className="px-gutter-md py-2 font-mono text-mono-sm text-text-secondary">
                        {new Date(log.created_at).toLocaleString()}
                      </td>
                      <td className="px-gutter-md py-2 font-mono text-mono-sm text-on-surface">
                        {log.admin_email} ({log.admin_role})
                      </td>
                      <td className="px-gutter-md py-2 font-mono text-mono-sm text-secondary">
                        {log.action}
                      </td>
                      <td className="px-gutter-md py-2 font-mono text-mono-sm text-on-surface">
                        {log.target_type}
                        {log.target_id ? `:${log.target_id}` : ""}
                      </td>
                      <td className="px-gutter-md py-2">
                        <StatusPill status={log.result} />
                      </td>
                      <td className="px-gutter-md py-2 font-body text-body-sm text-text-secondary">
                        {log.details}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between text-body-sm text-text-secondary">
            <span>
              Total: {auditData.total} event(s) · Page {auditData.page} of {auditData.totalPages}
            </span>
            <div className="flex items-center gap-gutter-xs">
              <button
                type="button"
                disabled={auditPage <= 1}
                onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 rounded bg-surface-card border border-outline disabled:opacity-40"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={auditPage >= auditData.totalPages}
                onClick={() => setAuditPage((p) => p + 1)}
                className="px-3 py-1 rounded bg-surface-card border border-outline disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      )}
    </ShellLayout>
  );
}
