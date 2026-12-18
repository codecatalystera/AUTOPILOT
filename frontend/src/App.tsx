/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { lazy, Suspense } from "react";
import { Loader2 } from "lucide-react";
import { ADMIN_ONLY_PAGES, WorkspaceProvider, useWorkspace } from "./context/WorkspaceContext";
const AdminDashboardPage = lazy(() => import("./pages/AdminDashboardPage").then((module) => ({ default: module.AdminDashboardPage })));
const AiTestingPage = lazy(() => import("./pages/AiTestingPage").then((module) => ({ default: module.AiTestingPage })));
const AnalyticsPage = lazy(() => import("./pages/AnalyticsPage").then((module) => ({ default: module.AnalyticsPage })));
const BugDetailPage = lazy(() => import("./pages/BugDetailPage").then((module) => ({ default: module.BugDetailPage })));
const BugIntelligencePage = lazy(() => import("./pages/BugIntelligencePage").then((module) => ({ default: module.BugIntelligencePage })));
const BugManagementPage = lazy(() => import("./pages/BugManagementPage").then((module) => ({ default: module.BugManagementPage })));
const MemoryCenterPage = lazy(() => import("./pages/MemoryCenterPage").then((module) => ({ default: module.MemoryCenterPage })));
const OverviewPage = lazy(() => import("./pages/OverviewPage").then((module) => ({ default: module.OverviewPage })));
const SettingsPage = lazy(() => import("./pages/SettingsPage").then((module) => ({ default: module.SettingsPage })));
const SignInPage = lazy(() => import("./pages/SignInPage").then((module) => ({ default: module.SignInPage })));
const TestGeneratorPage = lazy(() => import("./pages/TestGeneratorPage").then((module) => ({ default: module.TestGeneratorPage })));
const TestHistoryPage = lazy(() => import("./pages/TestHistoryPage").then((module) => ({ default: module.TestHistoryPage })));
const UnauthorizedPage = lazy(() => import("./pages/UnauthorizedPage").then((module) => ({ default: module.UnauthorizedPage })));
import { ThemeProvider } from "./context/ThemeContext";

function ActiveView() {
  const { currentPage, isAdminVerified, isAuthenticated, authLoading } = useWorkspace();

  if (authLoading) {
    return (
      <div className="min-h-screen bg-surface text-on-surface flex items-center justify-center p-gutter-lg">
        <div className="flex items-center gap-gutter-sm text-secondary">
          <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
          <span className="font-label text-label-lg">Restoring session...</span>
        </div>
      </div>
    );
  }

  if (currentPage === "sign-in") {
    return <SignInPage />;
  }

  if (!isAuthenticated) {
    return <SignInPage />;
  }

  if (currentPage === "unauthorized" || (ADMIN_ONLY_PAGES.includes(currentPage) && !isAdminVerified)) {
    return <UnauthorizedPage />;
  }

  switch (currentPage) {
    case "admin-overview":
    case "admin-users":
    case "admin-registrations":
    case "admin-hindsight":
    case "admin-ai-performance":
    case "admin-feedback":
    case "admin-health":
    case "admin-audit":
    case "admin-settings":
      return <AdminDashboardPage section={currentPage} />;
    case "overview":
      return <OverviewPage />;
    case "ai-testing":
      return <AiTestingPage />;
    case "test-generator":
      return <TestGeneratorPage />;
    case "test-history":
      return <TestHistoryPage />;
    case "bug-intelligence":
      return <BugIntelligencePage />;
    case "bug-reports":
      return <BugManagementPage />;
    case "bug-detail":
      return <BugDetailPage />;
    case "memory-center":
      return <MemoryCenterPage />;
    case "analytics":
      return <AnalyticsPage />;
    case "settings":
      return <SettingsPage />;
    default:
      return isAdminVerified ? <AdminDashboardPage section="admin-overview" /> : <AiTestingPage />;
  }
}

export default function App() {
  return (
    <ThemeProvider>
      <WorkspaceProvider>
        <Suspense
          fallback={
            <div className="min-h-screen bg-surface text-on-surface flex items-center justify-center p-gutter-lg">
              <div className="flex items-center gap-gutter-sm text-secondary">
                <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
                <span className="font-label text-label-lg">Loading workspace...</span>
              </div>
            </div>
          }
        >
          <ActiveView />
        </Suspense>
      </WorkspaceProvider>
    </ThemeProvider>
  );
}
