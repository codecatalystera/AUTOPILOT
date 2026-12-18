/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Loader2 } from "lucide-react";
import { ADMIN_ONLY_PAGES, WorkspaceProvider, useWorkspace } from "./context/WorkspaceContext";
import { AdminDashboardPage } from "./pages/AdminDashboardPage";
import { AiTestingPage } from "./pages/AiTestingPage";
import { AnalyticsPage } from "./pages/AnalyticsPage";
import { BugDetailPage } from "./pages/BugDetailPage";
import { BugIntelligencePage } from "./pages/BugIntelligencePage";
import { BugManagementPage } from "./pages/BugManagementPage";
import { MemoryCenterPage } from "./pages/MemoryCenterPage";
import { OverviewPage } from "./pages/OverviewPage";
import { SettingsPage } from "./pages/SettingsPage";
import { SignInPage } from "./pages/SignInPage";
import { TestGeneratorPage } from "./pages/TestGeneratorPage";
import { TestHistoryPage } from "./pages/TestHistoryPage";
import { UnauthorizedPage } from "./pages/UnauthorizedPage";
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
        <ActiveView />
      </WorkspaceProvider>
    </ThemeProvider>
  );
}
