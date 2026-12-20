export type PageId =
  | "sign-in"
  | "overview"
  | "admin-overview"
  | "admin-users"
  | "admin-registrations"
  | "admin-hindsight"
  | "admin-ai-performance"
  | "admin-feedback"
  | "admin-health"
  | "admin-audit"
  | "admin-settings"
  | "ai-testing"
  | "test-generator"
  | "test-history"
  | "bug-intelligence"
  | "bug-reports"
  | "bug-detail"
  | "memory-center"
  | "analytics"
  | "settings"
  | "unauthorized";

export interface AdminUser {
  id?: string;
  name: string;
  email: string;
  role: string;
  initials: string;
  provider?: string;
  isAdmin?: boolean;
  adminTier?: "Super Admin" | "Admin" | null;
  verifiedVia?: string;
  emailVerified?: boolean;
  avatarUrl?: string;
  githubUsername?: string;
  skills?: string[];
  teamName?: string;
  developerRole?: string;
  projectDetails?: string;
  linkedProviders?: string[];
  primaryProvider?: string;
  status?: "active" | "inactive" | "suspended";
}

export interface ProjectWorkspace {
  id: string;
  name: string;
  environment: string;
}

export type TestStatus = "Passed" | "Failed" | "Running" | "Blocked" | "Timeout";

export interface TestHttpAssertion {
  status: number;
  jsonPath?: string;
  equals?: string | number | boolean | null;
  contains?: string;
  exists?: boolean;
}

export interface TestHttpRequest {
  method: "GET" | "POST";
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
  expect: TestHttpAssertion;
}

export interface TestExecutionPlan {
  requests: TestHttpRequest[];
}

export interface TestRun {
  id: string;
  name: string;
  executedAt: string;
  type: "Source Code" | "Bug Repro" | "Scenario" | "Requirement" | "Generated Suite";
  status: TestStatus;
  duration: string;
  issues: number;
  summary?: string;
  logs?: string[];
  relatedBugId?: string;
  serverRunId?: string;
  targetProfile?: "internal" | "external";
}

export type BugSeverity = "Critical" | "High" | "Medium" | "Low";
export type BugStatus = "Open" | "In Progress" | "Resolved" | "Closed" | "Reopened";

export interface BugHistoryEntry {
  event: string;
  timestamp: string;
  tone?: "secondary" | "success" | "warning" | "error" | "default";
}

export interface BugReport {
  id: string;
  title: string;
  description: string;
  severity: BugSeverity;
  status: BugStatus;
  priority: string;
  relatedTest: string;
  created: string;
  updated: string;
  stepsToReproduce: string[];
  expectedResult: string;
  actualResult: string;
  suggestedFix: string;
  linkedMemory?: string;
  history: BugHistoryEntry[];
}

export type MemoryCategory =
  | "Previous test results"
  | "Repeated bugs"
  | "Known issues"
  | "Successful fixes"
  | "Application behaviour"
  | "Testing patterns"
  | "Developer observations";

export interface MemoryNode {
  memId: string;
  category: MemoryCategory;
  title: string;
  body: string;
  fix?: string;
  reason: string;
  date: string;
  shortDate: string;
  confidence: string;
  relevance: string;
  source: string;
  test: string;
  bug: string;
  recalls: number;
  verified?: boolean;
  projectId?: string;
  ownerEmail?: string;
}

export interface MemoryOpLog {
  id: string;
  opType: string;
  summary: string;
  toneClass: string;
  time: string;
}

export interface ActivityEvent {
  id: string;
  label: string;
  tone: "success" | "error" | "secondary";
  time: string;
  description: string;
}

export interface WorkspaceNotification {
  id: string;
  title: string;
  detail: string;
  time: string;
  unread: boolean;
  targetPage: PageId;
  bugId?: string;
}

export interface WorkspaceSettings {
  displayName: string;
  email: string;
  defaultLanguage: "TypeScript" | "JavaScript" | "Python" | "Go";
  themePreference: "dark" | "system";
  failureNotifications: boolean;
}
