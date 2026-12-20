import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityEvent,
  AdminUser,
  BugReport,
  BugSeverity,
  BugStatus,
  MemoryCategory,
  MemoryNode,
  MemoryOpLog,
  PageId,
  ProjectWorkspace,
  TestRun,
  WorkspaceNotification,
  WorkspaceSettings,
} from "../types";
import {
  INITIAL_ACTIVITIES,
  INITIAL_ADMINS,
  INITIAL_BUGS,
  INITIAL_MEMORIES,
  INITIAL_MEMORY_OPS,
  INITIAL_NOTIFICATIONS,
  INITIAL_PROJECTS,
  INITIAL_SETTINGS,
  INITIAL_TEST_RUNS,
} from "../data/seedData";
import {
  buildHindsightSuggestion,
  ConfirmedTaskRecord,
  HindsightTaskSuggestion,
  normalizeTaskKey,
  TaskOrigin,
} from "../utils/hindsightEngine";
import { supabase } from "../lib/supabase";

const MEMORIES_PREFIX = "autopilot_qa_hindsight_v2";
const TASKS_PREFIX = "autopilot_qa_tasks_v2";
const BUGS_PREFIX = "autopilot_qa_bugs_v2";
const RUNS_PREFIX = "autopilot_qa_runs_v2";
const SETTINGS_KEY = "autopilot_qa_settings_v1";
const PROJECT_KEY = "autopilot_qa_project_v1";
const LAST_WORKSPACE_KEY = "autopilot_qa_last_route_v1";

export const ADMIN_EMAIL = "codecatalystera@gmail.com";

export const ADMIN_ONLY_PAGES: PageId[] = [
  "overview",
  "admin-overview",
  "admin-users",
  "admin-registrations",
  "admin-hindsight",
  "admin-ai-performance",
  "admin-feedback",
  "admin-health",
  "admin-audit",
  "admin-settings",
  "analytics",
];

const PUBLIC_PAGES: PageId[] = ["sign-in", "unauthorized"];

const DEFAULT_GUEST_USER: AdminUser = {
  name: "Developer",
  email: "user@workspace.local",
  role: "Standard User",
  initials: "DV",
  isAdmin: false,
  verifiedVia: "normal",
};

function safeReadStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function safeWriteStorage(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Sandboxed opaque origin fallback
  }
}

function buildScopeKey(email: string, projectId: string): string {
  return `${email.trim().toLowerCase()}::${projectId}`;
}

function isDefaultSampleScope(email: string, projectId: string): boolean {
  const norm = email.trim().toLowerCase();
  return (
    (norm === "dhanraj@codecatalyst.dev" || norm === ADMIN_EMAIL) &&
    projectId === "proj-core"
  );
}

function loadScopedRuns(email: string, projectId: string): TestRun[] {
  const key = `${RUNS_PREFIX}::${buildScopeKey(email, projectId)}`;
  const fallback = isDefaultSampleScope(email, projectId) ? INITIAL_TEST_RUNS : [];
  const stored = safeReadStorage<TestRun[] | null>(key, null);
  return Array.isArray(stored) ? stored : fallback;
}

function loadScopedBugs(email: string, projectId: string): BugReport[] {
  const key = `${BUGS_PREFIX}::${buildScopeKey(email, projectId)}`;
  const fallback = isDefaultSampleScope(email, projectId) ? INITIAL_BUGS : [];
  const stored = safeReadStorage<BugReport[] | null>(key, null);
  return Array.isArray(stored) ? stored : fallback;
}

function loadScopedMemories(email: string, projectId: string): MemoryNode[] {
  const key = `${MEMORIES_PREFIX}::${buildScopeKey(email, projectId)}`;
  const fallback = isDefaultSampleScope(email, projectId) ? INITIAL_MEMORIES : [];
  const stored = safeReadStorage<MemoryNode[] | null>(key, null);
  return Array.isArray(stored) ? stored : fallback;
}

function loadScopedTasks(email: string, projectId: string): ConfirmedTaskRecord[] {
  const key = `${TASKS_PREFIX}::${buildScopeKey(email, projectId)}`;
  const stored = safeReadStorage<ConfirmedTaskRecord[] | null>(key, null);
  return Array.isArray(stored) ? stored : [];
}

function parseHash(): { page: PageId; bugId: string } {
  const hash = window.location.hash.replace(/^#\/?/, "").split("?")[0];
  if (!hash) return { page: "sign-in", bugId: "QA-104" };
  const [segment, param] = hash.split("/");
  const validPages: PageId[] = [
    "sign-in",
    "overview",
    "admin-overview",
    "admin-users",
    "admin-registrations",
    "admin-hindsight",
    "admin-ai-performance",
    "admin-feedback",
    "admin-health",
    "admin-audit",
    "admin-settings",
    "ai-testing",
    "test-generator",
    "test-history",
    "bug-intelligence",
    "bug-reports",
    "bug-detail",
    "memory-center",
    "analytics",
    "settings",
    "unauthorized",
  ];
  const page = validPages.includes(segment as PageId) ? (segment as PageId) : "sign-in";
  return { page, bugId: param || "QA-104" };
}

export interface ServerUserPayload {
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
  role: "user" | "admin";
  adminTier: "Super Admin" | "Admin" | null;
  isAdmin: boolean;
  status: "active" | "inactive" | "suspended";
  primaryProvider: string;
  linkedProviders: string[];
  verifiedVia?: string;
}

export function mapServerUserToAdminUser(
  u: ServerUserPayload,
  isAdminSession: boolean
): AdminUser {
  const name = u.fullName || u.email.split("@")[0];
  return {
    id: u.id,
    name,
    email: u.email,
    role: isAdminSession ? u.adminTier || "Admin" : u.developerRole || "Developer",
    initials: name.slice(0, 2).toUpperCase(),
    isAdmin: isAdminSession,
    adminTier: isAdminSession ? u.adminTier : null,
    verifiedVia: u.verifiedVia || u.primaryProvider,
    emailVerified: u.emailVerified,
    avatarUrl: u.avatarUrl,
    githubUsername: u.githubUsername,
    skills: u.skills,
    teamName: u.teamName,
    developerRole: u.developerRole,
    projectDetails: u.projectDetails,
    linkedProviders: u.linkedProviders,
    primaryProvider: u.primaryProvider,
    status: u.status,
  };
}

export interface ConfirmMemoryInput {
  origin: TaskOrigin;
  title: string;
  body: string;
  category: MemoryCategory;
  fix?: string;
  source?: string;
  test?: string;
  bug?: string;
  reason?: string;
  relevance?: string;
  verifiedByPassingRun?: boolean;
}

export interface ConfirmMemoryResult {
  memory: MemoryNode;
  duplicate: boolean;
  backendError: string;
}

interface WorkspaceContextValue {
  currentPage: PageId;
  selectedBugId: string;
  navigate: (page: PageId, bugId?: string) => void;
  globalSearch: string;
  setGlobalSearch: (q: string) => void;
  currentUser: AdminUser;
  authToken: string | null;
  isAuthenticated: boolean;
  authLoading: boolean;
  isAdminVerified: boolean;
  sessionExpiresAt: string | null;
  wsConnected: boolean;
  wsLastEventAt: string | null;
  registeredAdmins: AdminUser[];
  signInUser: (user: AdminUser) => void;
  signInWithToken: (
    user: AdminUser,
    token: string | null,
    redirectTo?: PageId,
    expiresAt?: string | null
  ) => void;
  refreshAuthSession: () => Promise<boolean>;
  signOut: () => Promise<void>;
  registerAdmin: (admin: AdminUser) => void;
  projects: ProjectWorkspace[];
  activeProject: ProjectWorkspace;
  setActiveProjectId: (projectId: string) => void;
  bugs: BugReport[];
  openBugsCount: number;
  addBug: (bug: Omit<BugReport, "id" | "created" | "updated" | "history">) => BugReport;
  updateBug: (id: string, patch: Partial<BugReport>, historyEvent?: string) => void;
  deleteBug: (id: string) => void;
  testRuns: TestRun[];
  addTestRun: (run: Omit<TestRun, "id" | "executedAt">) => TestRun;
  updateTestRun: (id: string, patch: Partial<TestRun>, logActivity?: boolean) => void;
  memories: MemoryNode[];
  totalMemoryCount: number;
  recentMemoryCount: number;
  retrievalCount: number;
  confirmedTasks: ConfirmedTaskRecord[];
  confirmSaveMemory: (input: ConfirmMemoryInput) => Promise<ConfirmMemoryResult>;
  suggestSolutionForTask: (query: string) => HindsightTaskSuggestion | null;
  incrementRetrieval: (query: string, hits: number, recalledMemIds?: string[]) => void;
  recentOps: MemoryOpLog[];
  addMemoryOp: (opType: string, summary: string, toneClass: string) => void;
  activities: ActivityEvent[];
  addActivity: (label: string, tone: ActivityEvent["tone"], description: string) => void;
  notifications: WorkspaceNotification[];
  unreadCount: number;
  markAllRead: () => void;
  settings: WorkspaceSettings;
  updateSettings: (next: WorkspaceSettings) => void;
  aiConfigured: boolean | null;
  backendReachable: boolean;
  authFetch: (input: string, init?: RequestInit) => Promise<Response>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const initialRoute = parseHash();
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [sessionExpiresAt, setSessionExpiresAt] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<AdminUser>(DEFAULT_GUEST_USER);

  const isAdminVerified = useMemo(
    () => Boolean(isAuthenticated && currentUser.isAdmin === true),
    [isAuthenticated, currentUser.isAdmin]
  );

  const authStateRef = useRef({
    authenticated: false,
    isAdmin: false,
    token: null as string | null,
  });
  authStateRef.current = {
    authenticated: isAuthenticated,
    isAdmin: isAdminVerified,
    token: authToken,
  };

  const [currentPage, setCurrentPage] = useState<PageId>(() =>
    PUBLIC_PAGES.includes(initialRoute.page) ? initialRoute.page : "sign-in"
  );
  const [selectedBugId, setSelectedBugId] = useState<string>(initialRoute.bugId);
  const [globalSearch, setGlobalSearch] = useState("");
  const [registeredAdmins, setRegisteredAdmins] = useState<AdminUser[]>(INITIAL_ADMINS);

  const [wsConnected, setWsConnected] = useState(false);
  const [wsLastEventAt, setWsLastEventAt] = useState<string | null>(null);

  const [activeProjectId, setActiveProjectIdState] = useState<string>(() =>
    safeReadStorage<string>(PROJECT_KEY, INITIAL_PROJECTS[0].id)
  );

  const activeProject = useMemo(
    () => INITIAL_PROJECTS.find((p) => p.id === activeProjectId) || INITIAL_PROJECTS[0],
    [activeProjectId]
  );

  const scopeKey = useMemo(
    () => buildScopeKey(currentUser.email, activeProject.id),
    [currentUser.email, activeProject.id]
  );

  const [bugs, setBugs] = useState<BugReport[]>(() =>
    loadScopedBugs(DEFAULT_GUEST_USER.email, activeProjectId)
  );
  const [testRuns, setTestRuns] = useState<TestRun[]>(() =>
    loadScopedRuns(DEFAULT_GUEST_USER.email, activeProjectId)
  );
  const [memories, setMemories] = useState<MemoryNode[]>(() =>
    loadScopedMemories(DEFAULT_GUEST_USER.email, activeProjectId)
  );
  const [confirmedTasks, setConfirmedTasks] = useState<ConfirmedTaskRecord[]>(() =>
    loadScopedTasks(DEFAULT_GUEST_USER.email, activeProjectId)
  );

  const [recentOps, setRecentOps] = useState<MemoryOpLog[]>(INITIAL_MEMORY_OPS);
  const [retrievalDelta, setRetrievalDelta] = useState(0);
  const [activities, setActivities] = useState<ActivityEvent[]>(INITIAL_ACTIVITIES);
  const [notifications, setNotifications] = useState<WorkspaceNotification[]>(INITIAL_NOTIFICATIONS);
  const [settings, setSettings] = useState<WorkspaceSettings>(() =>
    safeReadStorage<WorkspaceSettings>(SETTINGS_KEY, INITIAL_SETTINGS)
  );
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);
  const [backendReachable, setBackendReachable] = useState<boolean>(true);
  const seqRef = useRef(1);
  const nextUid = (prefix: string) => `${prefix}-${Date.now()}-${seqRef.current++}`;

  const authFetch = async (input: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers || {});
    if (authStateRef.current.token && !headers.has("Authorization")) {
      headers.set("Authorization", `Bearer ${authStateRef.current.token}`);
    }
    return fetch(input, { ...init, credentials: "include", headers });
  };

  const applyGuardedNavigation = (
    page: PageId,
    bugId?: string,
    overrideAuth?: { authenticated: boolean; isAdmin: boolean }
  ) => {
    const state = overrideAuth || authStateRef.current;
    let guardedPage: PageId = page;

    if (!PUBLIC_PAGES.includes(page)) {
      if (!state.authenticated) {
        if (page !== "sign-in") {
          safeWriteStorage(LAST_WORKSPACE_KEY, page);
        }
        guardedPage = "sign-in";
      } else if (ADMIN_ONLY_PAGES.includes(page) && !state.isAdmin) {
        guardedPage = "unauthorized";
      }
    }

    const nextBugId = bugId || selectedBugId;
    if (bugId) setSelectedBugId(bugId);
    setCurrentPage(guardedPage);

    if (
      state.authenticated &&
      !PUBLIC_PAGES.includes(guardedPage) &&
      (!ADMIN_ONLY_PAGES.includes(guardedPage) || state.isAdmin)
    ) {
      safeWriteStorage(LAST_WORKSPACE_KEY, guardedPage);
    }

    const targetHash =
      guardedPage === "bug-detail" ? `#/${guardedPage}/${nextBugId}` : `#/${guardedPage}`;
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const refreshAuthSession = async (): Promise<boolean> => {
    try {
      const res = await authFetch("/api/auth/session");
      if (!res.ok) return false;
      const data = (await res.json()) as {
        authenticated?: boolean;
        user?: ServerUserPayload | null;
        isAdminSession?: boolean;
        expiresAt?: string | null;
      };
      if (!data.authenticated || !data.user) {
        authStateRef.current = { authenticated: false, isAdmin: false, token: null };
        setAuthToken(null);
        setIsAuthenticated(false);
        setSessionExpiresAt(null);
        setCurrentUser(DEFAULT_GUEST_USER);
        return false;
      }

      const mapped = mapServerUserToAdminUser(data.user, Boolean(data.isAdminSession));
      const isAdmin = Boolean(data.isAdminSession && mapped.isAdmin);
      authStateRef.current = {
        authenticated: true,
        isAdmin,
        token: authStateRef.current.token,
      };
      setIsAuthenticated(true);
      setSessionExpiresAt(data.expiresAt || null);
      setCurrentUser(mapped);

      // OAuth callbacks run in a popup. Restore the workspace route here as
      // well as the session so the parent tab never needs a manual refresh.
      const savedLast = safeReadStorage<PageId | null>(LAST_WORKSPACE_KEY, null);
      const defaultHome: PageId = isAdmin ? "admin-overview" : "ai-testing";
      const target: PageId =
        savedLast &&
        savedLast !== "sign-in" &&
        savedLast !== "unauthorized" &&
        (!ADMIN_ONLY_PAGES.includes(savedLast) || isAdmin)
          ? savedLast
          : defaultHome;
      applyGuardedNavigation(target, undefined, { authenticated: true, isAdmin });
      return true;
    } catch {
      return false;
    }
  };

  // Restore persisted cookie session on initial load & redirect to previous workspace
  useEffect(() => {
    let cancelled = false;
    const bootstrapSession = async () => {
      try {
        const res = await fetch("/api/auth/session", { credentials: "include" });
        const data = (await res.json()) as {
          authenticated?: boolean;
          user?: ServerUserPayload | null;
          isAdminSession?: boolean;
          expiresAt?: string | null;
        };
        if (cancelled) return;

        if (data.authenticated && data.user) {
          const mapped = mapServerUserToAdminUser(data.user, Boolean(data.isAdminSession));
          const isAdmin = Boolean(data.isAdminSession && mapped.isAdmin);
          authStateRef.current = { authenticated: true, isAdmin, token: null };
          setIsAuthenticated(true);
          setSessionExpiresAt(data.expiresAt || null);
          setCurrentUser(mapped);

          const requested = parseHash().page;
          const savedLast = safeReadStorage<PageId | null>(LAST_WORKSPACE_KEY, null);
          const defaultHome: PageId = isAdmin ? "admin-overview" : "ai-testing";
          const target: PageId =
            requested && requested !== "sign-in" && requested !== "unauthorized"
              ? requested
              : savedLast && savedLast !== "sign-in" && savedLast !== "unauthorized"
              ? savedLast
              : defaultHome;

          applyGuardedNavigation(target, undefined, { authenticated: true, isAdmin });
        } else {
          setIsAuthenticated(false);
          setCurrentUser(DEFAULT_GUEST_USER);
          if (initialRoute.page !== "sign-in") {
            if (!PUBLIC_PAGES.includes(initialRoute.page)) {
              safeWriteStorage(LAST_WORKSPACE_KEY, initialRoute.page);
            }
            setCurrentPage("sign-in");
          }
        }
      } catch {
        if (!cancelled) {
          setIsAuthenticated(false);
        }
      } finally {
        if (!cancelled) setAuthLoading(false);
      }
    };

    void bootstrapSession();

    const hashQuery = window.location.hash.split("?")[1];
    if (hashQuery && window.location.hash.includes("verify-email")) {
      const token = new URLSearchParams(hashQuery).get("token");
      if (token) {
        void fetch("/api/auth/verify-email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token }),
        })
          .then((r) => {
            if (r.ok && !cancelled) void refreshAuthSession();
          })
          .catch(() => {});
      }
    }

    return () => {
      cancelled = true;
    };
  }, []);

  // Auto-reconnecting persistent WebSocket connection (/ws)
  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let heartbeatTimer: number | null = null;
    let stopped = false;
    let attempt = 0;

    const clearTimers = () => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (heartbeatTimer !== null) {
        window.clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
    };

    const connect = () => {
      if (stopped) return;
      clearTimers();
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const wsUrl = `${proto}//${window.location.host}/ws`;

      try {
        ws = new WebSocket(wsUrl);
      } catch {
        scheduleReconnect();
        return;
      }

      ws.onopen = () => {
        if (stopped) {
          ws?.close();
          return;
        }
        attempt = 0;
        setWsConnected(true);
        setWsLastEventAt(new Date().toISOString());
        heartbeatTimer = window.setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "ping" }));
          }
        }, 15000);
      };

      ws.onmessage = (event) => {
        setWsLastEventAt(new Date().toISOString());
        try {
          const parsed = JSON.parse(String(event.data)) as { type?: string };
          if (parsed.type === "ws:connected") {
            setWsConnected(true);
          }
        } catch {
          // Ignore non-JSON frames
        }
      };

      ws.onerror = () => {
        setWsConnected(false);
        try {
          ws?.close();
        } catch {
          // Ignore close errors
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        clearTimers();
        if (!stopped) {
          scheduleReconnect();
        }
      };
    };

    const scheduleReconnect = () => {
      if (stopped) return;
      const delay = Math.min(4000, 600 * Math.pow(1.4, Math.min(attempt, 6)));
      attempt += 1;
      reconnectTimer = window.setTimeout(() => {
        connect();
      }, delay);
    };

    connect();

    return () => {
      stopped = true;
      clearTimers();
      try {
        ws?.close();
      } catch {
        // Ignore cleanup errors
      }
    };
  }, []);

  // Periodic session refresh check while authenticated
  useEffect(() => {
    if (!isAuthenticated) return;
    const interval = window.setInterval(() => {
      if (sessionExpiresAt) {
        const msLeft = Date.parse(sessionExpiresAt) - Date.now();
        if (msLeft < 24 * 60 * 60 * 1000) {
          void authFetch("/api/auth/refresh", { method: "POST" }).then(async (r) => {
            if (r.status === 401) {
              await signOut();
            } else if (r.ok) {
              const d = (await r.json()) as { expiresAt?: string };
              if (d.expiresAt) setSessionExpiresAt(d.expiresAt);
            }
          });
        }
      }
    }, 60_000);
    return () => window.clearInterval(interval);
  }, [isAuthenticated, sessionExpiresAt]);

  // Reload strictly scoped history whenever user or project changes
  useEffect(() => {
    setBugs(loadScopedBugs(currentUser.email, activeProject.id));
    setTestRuns(loadScopedRuns(currentUser.email, activeProject.id));
    setMemories(loadScopedMemories(currentUser.email, activeProject.id));
    setConfirmedTasks(loadScopedTasks(currentUser.email, activeProject.id));
    setRetrievalDelta(0);
    if (isDefaultSampleScope(currentUser.email, activeProject.id)) {
      setRecentOps(INITIAL_MEMORY_OPS);
      setActivities(INITIAL_ACTIVITIES);
    } else {
      setRecentOps([]);
      setActivities([]);
    }
  }, [currentUser.email, activeProject.id]);

  useEffect(() => {
    fetch("/api/health")
      .then((r) => {
        if (!r.ok) throw new Error("Health check failed");
        return r.json();
      })
      .then((data) => {
        setBackendReachable(true);
        setAiConfigured(Boolean(data?.aiConfigured));
      })
      .catch(() => {
        setBackendReachable(false);
        setAiConfigured(false);
      });
  }, []);

  useEffect(() => {
    const applyTheme = () => {
      const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true;
      const shouldBeDark =
        settings.themePreference === "dark" || (settings.themePreference === "system" && prefersDark);
      document.documentElement.classList.toggle("dark", shouldBeDark);
    };
    applyTheme();
  }, [settings.themePreference]);

  // Enforce route authorization dynamically when hash changes
  useEffect(() => {
    if (authLoading) return;
    if (!isAuthenticated && !PUBLIC_PAGES.includes(currentPage)) {
      applyGuardedNavigation("sign-in");
      return;
    }
    if (isAuthenticated && !isAdminVerified && ADMIN_ONLY_PAGES.includes(currentPage)) {
      applyGuardedNavigation("unauthorized");
    }
  }, [authLoading, isAuthenticated, isAdminVerified, currentPage]);

  useEffect(() => {
    const onHashChange = () => {
      const next = parseHash();
      if (!authLoading) {
        applyGuardedNavigation(next.page, next.bugId);
      } else {
        setSelectedBugId(next.bugId);
      }
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [authLoading, isAuthenticated, isAdminVerified]);

  const navigate = (page: PageId, bugId?: string) => {
    applyGuardedNavigation(page, bugId);
  };

  const signInUser = (user: AdminUser) => {
    setCurrentUser(user);
  };

  const signInWithToken = (
    user: AdminUser,
    token: string | null,
    redirectTo?: PageId,
    expiresAt?: string | null
  ) => {
    const nextIsAdmin = Boolean(user.isAdmin === true);
    authStateRef.current = {
      authenticated: true,
      isAdmin: nextIsAdmin,
      token,
    };
    setAuthToken(token);
    setIsAuthenticated(true);
    setSessionExpiresAt(expiresAt || null);
    setCurrentUser(user);

    const savedLast = safeReadStorage<PageId | null>(LAST_WORKSPACE_KEY, null);
    const chosenTarget: PageId =
      redirectTo ||
      (savedLast &&
      savedLast !== "sign-in" &&
      savedLast !== "unauthorized" &&
      (!ADMIN_ONLY_PAGES.includes(savedLast) || nextIsAdmin)
        ? savedLast
        : nextIsAdmin
        ? "admin-overview"
        : "ai-testing");

    applyGuardedNavigation(chosenTarget, undefined, {
      authenticated: true,
      isAdmin: nextIsAdmin,
    });
  };

  const signOut = async () => {
    try {
      await authFetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Clear local session regardless of network hiccup
    }
    try {
      await supabase?.auth.signOut();
    } catch {
      // Clear the application session even if Supabase is temporarily unavailable.
    }
    authStateRef.current = { authenticated: false, isAdmin: false, token: null };
    setAuthToken(null);
    setIsAuthenticated(false);
    setSessionExpiresAt(null);
    setCurrentUser(DEFAULT_GUEST_USER);
    setCurrentPage("sign-in");
    window.location.hash = "#/sign-in";
  };

  const setActiveProjectId = (projectId: string) => {
    setActiveProjectIdState(projectId);
    safeWriteStorage(PROJECT_KEY, projectId);
  };

  const registerAdmin = (admin: AdminUser) => {
    setRegisteredAdmins((prev) => {
      if (prev.some((a) => a.email.toLowerCase() === admin.email.toLowerCase())) return prev;
      return [...prev, admin];
    });
  };

  const recordRealHindsightOp = (
    operation: "retain" | "recall" | "reflect",
    memoryId?: string,
    latencyMs = 14
  ) => {
    void authFetch("/api/hindsight/record", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        operation,
        status: "success",
        latencyMs,
        projectId: activeProject.id,
        memoryId: memoryId || null,
      }),
    }).catch(() => {
      // Telemetry recording is best-effort
    });
  };

  const openBugsCount = useMemo(() => {
    const activeCount = bugs.filter(
      (b) => b.status === "Open" || b.status === "In Progress" || b.status === "Reopened"
    ).length;
    if (isDefaultSampleScope(currentUser.email, activeProject.id)) {
      const baseOpenDelta =
        11 -
        INITIAL_BUGS.filter(
          (b) => b.status === "Open" || b.status === "In Progress" || b.status === "Reopened"
        ).length;
      return Math.max(0, activeCount + baseOpenDelta);
    }
    return activeCount;
  }, [bugs, currentUser.email, activeProject.id]);

  const addBug = (input: Omit<BugReport, "id" | "created" | "updated" | "history">): BugReport => {
    const maxNum = bugs.reduce((acc, b) => {
      const num = parseInt(b.id.replace(/\D/g, ""), 10);
      return Number.isNaN(num) ? acc : Math.max(acc, num);
    }, 104);
    const nowStr = new Date().toISOString().slice(0, 16).replace("T", " ");
    const newBug: BugReport = {
      ...input,
      id: `QA-${maxNum + 1}`,
      created: nowStr,
      updated: nowStr,
      history: [
        {
          event: `Created in ${activeProject.name} (${input.relatedTest})`,
          timestamp: "Just now",
          tone: "secondary",
        },
      ],
    };
    setBugs((prev) => {
      const next = [newBug, ...prev];
      safeWriteStorage(`${BUGS_PREFIX}::${scopeKey}`, next);
      return next;
    });
    addActivity("Bug Created", "error", `${newBug.id}: ${newBug.title}`);
    return newBug;
  };

  const updateBug = (id: string, patch: Partial<BugReport>, historyEvent?: string) => {
    setBugs((prev) => {
      const next = prev.map((b) => {
        if (b.id !== id) return b;
        const updatedHistory = historyEvent
          ? [{ event: historyEvent, timestamp: "Just now", tone: "success" as const }, ...b.history]
          : b.history;
        return {
          ...b,
          ...patch,
          updated: new Date().toISOString().slice(0, 16).replace("T", " "),
          history: updatedHistory,
        };
      });
      safeWriteStorage(`${BUGS_PREFIX}::${scopeKey}`, next);
      return next;
    });
  };

  const deleteBug = (id: string) => {
    setBugs((prev) => {
      const next = prev.filter((b) => b.id !== id);
      safeWriteStorage(`${BUGS_PREFIX}::${scopeKey}`, next);
      return next;
    });
  };

  const addTestRun = (input: Omit<TestRun, "id" | "executedAt">): TestRun => {
    const maxNum = testRuns.reduce((acc, r) => {
      const num = parseInt(r.id.replace(/\D/g, ""), 10);
      return Number.isNaN(num) ? acc : Math.max(acc, num);
    }, 210);
    const newRun: TestRun = {
      ...input,
      id: `TEST-${maxNum + 1}`,
      executedAt: "Just now",
    };
    setTestRuns((prev) => {
      const next = [newRun, ...prev];
      safeWriteStorage(`${RUNS_PREFIX}::${scopeKey}`, next);
      return next;
    });
    if (newRun.status === "Running") {
      addActivity("Run Started", "secondary", `${newRun.name} submitted to backend.`);
    } else if (newRun.status === "Blocked") {
      addActivity("Test Blocked", "secondary", `${newRun.name} could not run because execution prerequisites were missing.`);
    } else {
      addActivity(
        newRun.status === "Passed" ? "Test Passed" : "Test Failed",
        newRun.status === "Passed" ? "success" : "error",
        `${newRun.name} (${newRun.duration}) finished with ${newRun.issues} issues.`
      );
    }
    return newRun;
  };

  const updateTestRun = (id: string, patch: Partial<TestRun>, logActivity = true) => {
    const existing = testRuns.find((r) => r.id === id);
    setTestRuns((prev) => {
      const next = prev.map((r) => (r.id === id ? { ...r, ...patch } : r));
      safeWriteStorage(`${RUNS_PREFIX}::${scopeKey}`, next);
      return next;
    });
    if (logActivity && patch.status && patch.status !== "Running") {
      const runName = patch.name || existing?.name || id;
      const runDur = patch.duration || existing?.duration || "—";
      const runIssues = patch.issues ?? existing?.issues ?? 0;
      if (patch.status === "Blocked") {
        addActivity("Test Blocked", "secondary", `${runName} could not run because execution prerequisites were missing.`);
      } else {
        addActivity(
          patch.status === "Passed" ? "Test Passed" : "Test Failed",
          patch.status === "Passed" ? "success" : "error",
          `${runName} (`${runDur}`) finished with `${runIssues}` issues.`
        );
      }
    }
  };

  const addMemoryOp = (opType: string, summary: string, toneClass: string) => {
    setRecentOps((prev) =>
      [{ id: nextUid("op"), opType, summary, toneClass, time: "Just now" }, ...prev].slice(0, 6)
    );
  };

  const confirmSaveMemory = async (input: ConfirmMemoryInput): Promise<ConfirmMemoryResult> => {
    const cleanTitle = input.title.trim() || `${input.origin} Entry`;
    const cleanBody = input.body.trim();
    const cleanFix = input.fix?.trim();
    if (!cleanBody) throw new Error("Memory content cannot be empty.");

    const isVerified = Boolean(input.verifiedByPassingRun);
    const safeCategory: MemoryCategory =
      input.category === "Successful fixes" && !isVerified
        ? "Developer observations"
        : input.category;

    // Persist the complete memory remotely first. The browser copy is only a
    // convenience mirror and must never be presented as a successful Hindsight save.
    const response = await authFetch("/api/hindsight/retain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: activeProject.id,
        title: cleanTitle.slice(0, 160),
        body: cleanBody.slice(0, 20000),
        fix: cleanFix?.slice(0, 20000),
        category: safeCategory,
        source: input.source || `${input.origin} · ${activeProject.name}`,
        test: input.test || "",
        bug: input.bug || "",
        verified: isVerified,
      }),
    });
    const payload = await response.json().catch(() => ({})) as { success?: boolean; message?: string; error?: string };
    if (!response.ok || payload.success !== true) {
      throw new Error(payload.message || payload.error || `Hindsight retain failed (HTTP ${response.status}).`);
    }

    const cleanNormTitle = normalizeTaskKey(cleanTitle);
    const normFix = cleanFix ? normalizeTaskKey(cleanFix) : "";
    const existing = memories.find(
      (m) =>
        normalizeTaskKey(m.title) === cleanNormTitle &&
        (!normFix || normalizeTaskKey(m.fix || "") === normFix)
    );

    if (existing) {
      const updatedNode: MemoryNode = {
        ...existing,
        verified: existing.verified || isVerified,
        category: existing.verified || isVerified ? "Successful fixes" : existing.category,
        date: new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC",
        shortDate: "Today",
      };
      setMemories((prev) => {
        const next = prev.map((m) => (m.memId === existing.memId ? updatedNode : m));
        safeWriteStorage(`${MEMORIES_PREFIX}::${scopeKey}`, next);
        return next;
      });
      recordRealHindsightOp("retain", existing.memId);
      addMemoryOp(
        `DEDUP · ${existing.memId}`,
        `Duplicate retained/merged in Hindsight (${activeProject.id})`,
        "text-warning"
      );
      return {
        memory: updatedNode,
        duplicate: true,
        backendError: "Hindsight retained successfully; the local workspace mirror was updated.",
      };
    }

    const maxMemNum = memories.reduce((acc, m) => {
      const num = parseInt(m.memId.replace(/\D/g, ""), 10);
      return Number.isNaN(num) ? acc : Math.max(acc, num);
    }, 412);

    const node: MemoryNode = {
      memId: `MEM-${maxMemNum + 1}`,
      category: safeCategory,
      title: cleanTitle.slice(0, 96),
      body: cleanBody.slice(0, 360),
      fix: cleanFix,
      reason:
        input.reason ||
        `Developer-confirmed in ${activeProject.name} (${isVerified ? "Verified after passing run" : "Unverified observation"}).`,
      date: new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC",
      shortDate: "Today",
      confidence: isVerified ? "98% (Verified)" : "Unverified",
      relevance: input.relevance || (isVerified ? "98%" : "Hindsight"),
      source: input.source || `${input.origin} · ${activeProject.name}`,
      test: input.test || "Not specified",
      bug: input.bug || "Not specified",
      recalls: 1,
      verified: isVerified,
      projectId: activeProject.id,
      ownerEmail: currentUser.email,
    };

    setMemories((prev) => {
      const next = [node, ...prev];
      safeWriteStorage(`${MEMORIES_PREFIX}::${scopeKey}`, next);
      return next;
    });

    const taskRecord: ConfirmedTaskRecord = {
      id: nextUid("task"),
      origin: input.origin,
      title: node.title,
      queryText: `${cleanTitle} ${cleanBody} ${cleanFix || ""}`.slice(0, 500),
      outcome: isVerified ? "Passed" : "Analyzed",
      solutionSummary: cleanBody.slice(0, 320),
      fixSnippet: cleanFix,
      verified: isVerified,
      category: safeCategory,
      memoryId: node.memId,
      source: node.source,
      date: node.date,
      projectId: activeProject.id,
      ownerEmail: currentUser.email,
    };

    setConfirmedTasks((prev) => {
      const next = [taskRecord, ...prev].slice(0, 40);
      safeWriteStorage(`${TASKS_PREFIX}::${scopeKey}`, next);
      return next;
    });

    recordRealHindsightOp("retain", node.memId);
    addMemoryOp(
      `CONFIRM · ${node.memId}`,
      `${isVerified ? "Verified Fix" : "Confirmed Note"} · ${node.title}`,
      isVerified ? "text-success" : "text-secondary"
    );
    addActivity("Memory Confirmed", "secondary", `${node.memId} retained in Hindsight for ${activeProject.name}.`);

    return {
      memory: node,
      duplicate: false,
      backendError: "Hindsight retained successfully; the local workspace mirror was updated.",
    };
  };

  const suggestSolutionForTask = (query: string): HindsightTaskSuggestion | null => {
    return buildHindsightSuggestion(query, memories, confirmedTasks);
  };

  const incrementRetrieval = (query: string, hits: number, recalledMemIds?: string[]) => {
    setRetrievalDelta((d) => d + 1);
    if (recalledMemIds && recalledMemIds.length > 0) {
      const idSet = new Set(recalledMemIds);
      setMemories((prev) => {
        const next = prev.map((m) => (idSet.has(m.memId) ? { ...m, recalls: m.recalls + 1 } : m));
        safeWriteStorage(`${MEMORIES_PREFIX}::${scopeKey}`, next);
        return next;
      });
    }
    recordRealHindsightOp("recall", recalledMemIds?.[0], 11);
    addMemoryOp("RECALL · Scope", `"${query}" (${hits} hits in ${activeProject.id})`, "text-secondary");
  };

  const addActivity = (label: string, tone: ActivityEvent["tone"], description: string) => {
    setActivities((prev) =>
      [{ id: nextUid("act"), label, tone, time: "Just now", description }, ...prev].slice(0, 6)
    );
  };

  const markAllRead = () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, unread: false })));
  };

  const updateSettings = (next: WorkspaceSettings) => {
    setSettings(next);
    safeWriteStorage(SETTINGS_KEY, next);
  };

  const isDefault = isDefaultSampleScope(currentUser.email, activeProject.id);
  const totalMemoryCount = isDefault
    ? 412 + (memories.length - INITIAL_MEMORIES.length)
    : memories.length;
  const recentMemoryCount = isDefault
    ? 24 + (memories.length - INITIAL_MEMORIES.length)
    : memories.length;
  const retrievalCount = (isDefault ? 18 : 0) + retrievalDelta;
  const unreadCount = notifications.filter((n) => n.unread).length;

  return (
    <WorkspaceContext.Provider
      value={{
        currentPage,
        selectedBugId,
        navigate,
        globalSearch,
        setGlobalSearch,
        currentUser,
        authToken,
        isAuthenticated,
        authLoading,
        isAdminVerified,
        sessionExpiresAt,
        wsConnected,
        wsLastEventAt,
        registeredAdmins,
        signInUser,
        signInWithToken,
        refreshAuthSession,
        signOut,
        registerAdmin,
        projects: INITIAL_PROJECTS,
        activeProject,
        setActiveProjectId,
        bugs,
        openBugsCount,
        addBug,
        updateBug,
        deleteBug,
        testRuns,
        addTestRun,
        updateTestRun,
        memories,
        totalMemoryCount,
        recentMemoryCount,
        retrievalCount,
        confirmedTasks,
        confirmSaveMemory,
        suggestSolutionForTask,
        incrementRetrieval,
        recentOps,
        addMemoryOp,
        activities,
        addActivity,
        notifications,
        unreadCount,
        markAllRead,
        settings,
        updateSettings,
        aiConfigured,
        backendReachable,
        authFetch,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error("useWorkspace must be used inside WorkspaceProvider");
  return ctx;
}

export function severityBadgeClass(severity: BugSeverity): string {
  switch (severity) {
    case "Critical":
      return "bg-surface border border-error text-error";
    case "High":
      return "bg-surface-secondary border border-warning text-warning";
    case "Medium":
      return "bg-surface-secondary border border-info text-info";
    case "Low":
      return "bg-surface-secondary border border-outline text-text-secondary";
  }
}

export function bugStatusBadgeClass(status: BugStatus): string {
  switch (status) {
    case "Open":
      return "bg-surface-secondary border border-running text-running";
    case "In Progress":
      return "bg-surface-secondary border border-info text-info";
    case "Resolved":
      return "bg-surface-secondary border border-success text-success";
    case "Reopened":
      return "bg-surface border border-warning text-warning";
    case "Closed":
      return "bg-surface-secondary border border-outline text-text-secondary";
  }
}
