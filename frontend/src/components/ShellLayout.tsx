import React, { useEffect, useRef, useState } from "react";
import {
  Activity,
  BarChart3,
  Bell,
  Bot,
  Brain,
  Bug,
  ChevronRight,
  Cpu,
  HeartPulse,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Radar,
  ScrollText,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Terminal,
  TrendingUp,
  Users,
  Wand2,
  X,
} from "lucide-react";
import { useWorkspace } from "../context/WorkspaceContext";
import { ThemeToggle } from "./ThemeToggle";
import { PageId } from "../types";

interface ShellLayoutProps {
  breadcrumbLabel: string;
  searchPlaceholder?: string;
  showSearch?: boolean;
  headerAction?: React.ReactNode;
  children: React.ReactNode;
}

interface NavItemDef {
  id: PageId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  group: string;
  matchPages?: PageId[];
}

const DEVELOPER_NAV_ITEMS: NavItemDef[] = [
  { id: "ai-testing", label: "AI Testing", icon: Sparkles, group: "BUILD & TEST" },
  { id: "test-generator", label: "Test Generator", icon: Wand2, group: "BUILD & TEST" },
  { id: "test-history", label: "Test History", icon: History, group: "BUILD & TEST" },
  { id: "bug-intelligence", label: "Bug Intelligence", icon: Radar, group: "QUALITY INTELLIGENCE" },
  { id: "bug-reports", label: "Bug Reports", icon: Bug, group: "QUALITY INTELLIGENCE", matchPages: ["bug-reports", "bug-detail"] },
  { id: "memory-center", label: "Memory Center", icon: Brain, group: "QUALITY INTELLIGENCE" },
  { id: "settings", label: "Profile & Settings", icon: Settings, group: "WORKSPACE" },
];

const ADMIN_NAV_ITEMS: NavItemDef[] = [
  { id: "admin-overview", label: "Admin Overview", icon: LayoutDashboard, group: "CONTROL CENTER" },
  { id: "admin-users", label: "Users", icon: Users, group: "PEOPLE & ACCESS" },
  { id: "admin-registrations", label: "Registrations", icon: TrendingUp, group: "PEOPLE & ACCESS" },
  { id: "admin-hindsight", label: "Hindsight Memory", icon: Activity, group: "AI & OBSERVABILITY" },
  { id: "admin-ai-performance", label: "AI Performance", icon: Bot, group: "AI & OBSERVABILITY" },
  { id: "admin-health", label: "System Health", icon: HeartPulse, group: "AI & OBSERVABILITY" },
  { id: "admin-audit", label: "Audit Logs", icon: ScrollText, group: "GOVERNANCE" },
  { id: "admin-feedback", label: "Feedback", icon: MessageSquare, group: "GOVERNANCE" },
  { id: "admin-settings", label: "Admin Settings", icon: ShieldCheck, group: "GOVERNANCE" },
  { id: "overview", label: "QA Code Runner", icon: Terminal, group: "DEVELOPER TOOLS" },
  { id: "analytics", label: "Quality Coverage", icon: BarChart3, group: "DEVELOPER TOOLS" },
];

export function ShellLayout({
  breadcrumbLabel,
  searchPlaceholder = "Filter tests, bugs, or memories...",
  showSearch = true,
  headerAction,
  children,
}: ShellLayoutProps) {
  const {
    currentPage,
    navigate,
    globalSearch,
    setGlobalSearch,
    currentUser,
    isAdminVerified,
    signOut,
    projects,
    activeProject,
    setActiveProjectId,
    openBugsCount,
    notifications,
    unreadCount,
    markAllRead,
  } = useWorkspace();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!notifOpen && !profileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setNotifOpen(false);
        setProfileOpen(false);
      }
    };
    const onMouseDown = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
        setProfileOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onMouseDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onMouseDown);
    };
  }, [notifOpen, profileOpen]);

  const renderNavButton = (item: NavItemDef) => {
    const Icon = item.icon;
    const isActive = item.matchPages
      ? item.matchPages.includes(currentPage)
      : currentPage === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => {
          navigate(item.id);
          setMobileOpen(false);
        }}
        aria-current={isActive ? "page" : undefined}
        title={collapsed ? item.label : undefined}
        className={`autopilot-nav-item flex items-center justify-between px-gutter-md py-gutter-sm rounded-lg text-left w-full border-l-2 ${
          isActive
            ? "autopilot-nav-active bg-surface-elevated text-on-surface border-y border-r border-y-outline border-r-outline border-l-secondary"
            : "text-text-secondary hover:text-on-surface border-y border-r border-y-transparent border-r-transparent border-l-transparent"
        }`}
      >
        <span className="flex items-center gap-gutter-sm min-w-0">
          <Icon
            className={`w-4 h-4 shrink-0 ${isActive ? "text-secondary" : ""}`}
            aria-hidden="true"
          />
          {!collapsed && (
            <span className="font-label text-label-lg whitespace-nowrap truncate">
              {item.label}
            </span>
          )}
        </span>
        {!collapsed && item.id === "bug-reports" && (
          <span className="inline-flex items-center justify-center px-gutter-sm py-0.5 rounded-full bg-primary text-on-primary tabular-nums shrink-0">
            <span className="font-label text-label-md">{openBugsCount}</span>
          </span>
        )}
      </button>
    );
  };

  const renderNavGroups = (items: NavItemDef[]) => {
    const groups = items.reduce<Record<string, NavItemDef[]>>((result, item) => {
      (result[item.group] ??= []).push(item);
      return result;
    }, {});

    return Object.entries(groups).map(([group, groupItems]) => (
      <div key={group} className="flex flex-col gap-1.5">
        {!collapsed && (
          <span className="px-gutter-md pt-2 pb-1 font-label text-[10px] font-semibold tracking-[0.16em] text-text-muted">
            {group}
          </span>
        )}
        <div className="flex flex-col gap-1">
          {groupItems.map(renderNavButton)}
        </div>
      </div>
    ));
  };

  const pageGuide: Record<string, { purpose: string; action: string; next: string }> = {
    overview: { purpose: "See the main testing activity and project status in one place.", action: "Review the summary and open the testing area you need.", next: "Use the latest real test results to decide what to investigate." },
    "admin-overview": { purpose: "Monitor the health and activity of the AUTOPILOT QA workspace.", action: "Review service status, usage and alerts before making admin changes.", next: "Investigate warnings and verify changes using the audit log." },
    "admin-users": { purpose: "Manage developer accounts and workspace access.", action: "Find the account you need and review its current status before changing access.", next: "Confirm that the change is recorded and the correct access remains." },
    "admin-registrations": { purpose: "Review new account registrations and verification activity.", action: "Check pending registrations and investigate unusual activity.", next: "Approve or restrict access only after checking the account details." },
    "admin-hindsight": { purpose: "Monitor Hindsight memory operations and workspace memory activity.", action: "Review connection status, operation results and error details.", next: "Investigate failed operations without exposing memory contents or API keys." },
    "admin-ai-performance": { purpose: "Review AI service usage, response times and provider errors.", action: "Choose a time range and inspect failures, latency and request volume.", next: "Use the evidence to tune limits or investigate provider outages." },
    "admin-health": { purpose: "Check whether the frontend, backend and connected services are healthy.", action: "Review each service status and its latest health-check result.", next: "Treat a successful health check as availability evidence, not proof that every workflow works." },
    "admin-audit": { purpose: "Review security-sensitive and administrative activity.", action: "Filter the audit history and inspect unexpected account or settings changes.", next: "Escalate suspicious activity and preserve the relevant event details." },
    "admin-feedback": { purpose: "Review feedback submitted by workspace users.", action: "Open a feedback item, read it and update its review status.", next: "Record the action taken so the team can follow up." },
    "admin-settings": { purpose: "Manage protected workspace-wide settings.", action: "Review each setting carefully and change only what you are authorized to manage.", next: "Verify the new configuration and check the audit history." },
    unauthorized: { purpose: "Explain why this account cannot open the requested area.", action: "Return to the workspace or sign in with an account that has the required permission.", next: "Ask an administrator to review access if you believe it is incorrect." },
    "ai-testing": { purpose: "Review a piece of code or a reported problem with AI.", action: "Paste the code, error message, or steps that reproduce the problem, then ask for a review.", next: "Read the suggestions. An AI review is not the same as running the code." },
    "test-generator": { purpose: "Create a checklist of tests from a feature description, code, or API documentation.", action: "Choose the input type, describe what should work, and select Generate Test Cases.", next: "Review the suggested cases. They are not run until a real test runner executes them." },
    "test-history": { purpose: "See the results of tests that have actually been run.", action: "Search or filter the list, then open a test run to inspect its result.", next: "Use failed results to investigate a problem. Sample records are examples only." },
    "bug-intelligence": { purpose: "Investigate why a test or feature may have failed.", action: "Choose a real bug or failure and select Root Cause Analysis.", next: "Treat AI explanations as possibilities until logs or a repeatable test confirm them." },
    "bug-reports": { purpose: "Keep track of problems found while testing your website or application.", action: "Create a report for a problem you can reproduce, or open a report to review it.", next: "Update its status after the problem has been checked and fixed." },
    "bug-detail": { purpose: "Review one reported problem and its supporting evidence.", action: "Check the reproduction steps, expected result, actual result, and suggested fix.", next: "Only confirm a fix after testing it. Save confirmed knowledge to Memory Center." },
    "memory-center": { purpose: "Save and find useful lessons from previous testing and confirmed fixes.", action: "Save a clear note after a fix is verified, or search for an earlier solution.", next: "Recall and review saved notes before applying them to another issue." },
    settings: { purpose: "Manage your developer profile and workspace preferences.", action: "Choose the profile or account setting you want to update.", next: "Save your changes and check the confirmation message." },
    analytics: { purpose: "View a summary of testing activity and quality trends.", action: "Choose the project and review the available charts and metrics.", next: "Use the trends to decide which areas need more testing." },
  };
  const guide = pageGuide[currentPage] || {
    purpose: "Manage this part of your AUTOPILOT QA workspace.",
    action: "Review the options on this page and choose the task you need.",
    next: "Follow the result shown on screen before moving to another page.",
  };

  return (
    <div className="min-h-screen flex bg-surface text-on-surface">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded-md focus:bg-surface-card focus:px-4 focus:py-3 focus:text-on-surface focus:ring-2 focus:ring-secondary">Skip to main content</a>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-surface/80 lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar Navigation */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 lg:static ${
          collapsed ? "lg:w-16" : "lg:w-60"
        } min-h-screen bg-surface-sidebar border-r border-outline flex flex-col justify-between transition-all duration-surface-enter ease-surface-enter ${
          mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        } shrink-0`}
        aria-label="Primary Navigation"
      >
        <div className="overflow-y-auto">
          {/* Brand Header */}
          <div className="h-16 px-gutter-md flex items-center justify-between border-b border-outline">
            <button
              type="button"
              onClick={() => navigate(isAdminVerified ? "admin-overview" : "ai-testing")}
              className="flex items-center gap-gutter-sm min-w-0 text-left"
            >
              <div className="w-8 h-8 rounded bg-primary-container border border-primary flex items-center justify-center shrink-0">
                <Cpu className="w-4 h-4 text-secondary" aria-hidden="true" />
              </div>
              {!collapsed && (
                <div className="flex flex-col min-w-0">
                  <span className="font-title text-title-md text-on-surface tracking-tight whitespace-nowrap">
                    AUTOPILOT QA
                  </span>
                  <span className="font-label text-label-sm text-text-secondary whitespace-nowrap">
                    CODE CATALYST
                  </span>
                </div>
              )}
            </button>
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              aria-label="Toggle sidebar"
              className="hidden lg:inline-flex items-center justify-center p-gutter-xs rounded text-text-secondary hover:text-on-surface hover:bg-surface-elevated transition-colors duration-state-change"
            >
              {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation"
              className="lg:hidden inline-flex items-center justify-center p-gutter-xs rounded text-text-secondary hover:text-on-surface hover:bg-surface-elevated transition-colors duration-state-change"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Admin Console Navigation (Verified Admins Only) */}
          {isAdminVerified && (
            <nav className="p-gutter-sm flex flex-col gap-gutter-md border-b border-outline" aria-label="Admin Console">
              {renderNavGroups(ADMIN_NAV_ITEMS)}
            </nav>
          )}

          {/* Developer QA Workspace Navigation */}
          <nav className="p-gutter-sm flex flex-col gap-gutter-md" aria-label="QA Workspace">
            {renderNavGroups(DEVELOPER_NAV_ITEMS)}
          </nav>
        </div>

        {/* Sidebar Footer */}
        <div className="p-gutter-md border-t border-outline flex flex-col gap-gutter-sm">
          <div className="flex items-center justify-between gap-gutter-sm">
            <div className="flex items-center gap-gutter-sm min-w-0">
              {currentUser.avatarUrl ? (
                <img
                  src={currentUser.avatarUrl}
                  alt={currentUser.name}
                  className="w-8 h-8 rounded-full object-cover border border-outline shrink-0"
                />
              ) : (
                <div className="w-8 h-8 rounded-full bg-surface-elevated border border-outline flex items-center justify-center shrink-0">
                  <span className="font-label text-label-md text-secondary">
                    {currentUser.initials}
                  </span>
                </div>
              )}
              {!collapsed && (
                <div className="flex flex-col min-w-0">
                  <span className="font-title text-title-md text-on-surface truncate">
                    {currentUser.name}
                  </span>
                  <span
                    className={`font-body text-body-sm truncate ${
                      isAdminVerified ? "text-success" : "text-text-secondary"
                    }`}
                  >
                    {isAdminVerified
                      ? `Verified ${currentUser.adminTier || "Admin"}`
                      : currentUser.role}
                  </span>
                </div>
              )}
            </div>
            {!collapsed && (
              <button
                type="button"
                onClick={() => void signOut()}
                title="Sign out"
                aria-label="Sign out"
                className="inline-flex items-center justify-center p-gutter-xs rounded text-text-secondary hover:text-on-surface hover:bg-surface-elevated transition-colors duration-state-change shrink-0"
              >
                <LogOut className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>
          {!collapsed && (
            <div className="flex flex-col gap-gutter-xs pt-gutter-xs border-t border-outline">
              <div className="sm:hidden">
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-text-secondary">Project Scope</span>
                  <select
                    value={activeProject.id}
                    onChange={(e) => setActiveProjectId(e.target.value)}
                    className="w-full px-gutter-sm py-1 rounded bg-surface border border-outline text-label-md text-on-surface"
                  >
                    {projects.map((proj) => (
                      <option key={proj.id} value={proj.id}>
                        {proj.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="flex items-center justify-between">
                <span className="font-label text-label-md text-text-secondary">CODE CATALYST</span>
                <span className="font-mono text-mono-sm text-text-secondary tabular-nums">v1.0.0</span>
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Main Workspace Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Navigation Bar */}
        <header className="h-16 px-gutter-lg bg-surface-secondary border-b border-outline flex items-center justify-between gap-gutter-md sticky top-0 z-30">
          <div className="flex items-center gap-gutter-md min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden inline-flex items-center justify-center p-gutter-sm rounded bg-surface-card border border-outline text-text-secondary hover:text-on-surface"
            >
              <Menu className="w-4 h-4" />
            </button>

            {currentPage === "bug-detail" ? (
              <div className="flex items-center gap-gutter-md min-w-0">
                <button
                  type="button"
                  onClick={() => navigate("bug-reports")}
                  className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded bg-surface-card border border-outline text-text-secondary hover:text-on-surface transition-colors duration-state-change"
                >
                  <span className="font-label text-label-md">← Bug Reports</span>
                </button>
                <span className="font-mono text-mono-sm text-secondary">{breadcrumbLabel}</span>
              </div>
            ) : (
              <div className="flex flex-col">
                <nav
                  aria-label="Breadcrumb"
                  className="hidden sm:flex items-center gap-gutter-xs text-text-secondary"
                >
                  <span className="font-label text-label-md">AUTOPILOT QA</span>
                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="font-label text-label-md text-on-surface">{breadcrumbLabel}</span>
                </nav>
                <h1 className="font-headline text-headline-sm text-on-surface sm:hidden">
                  {breadcrumbLabel}
                </h1>
              </div>
            )}
          </div>

          <div ref={menuContainerRef} className="flex items-center gap-gutter-sm">
            {headerAction}
            <ThemeToggle />

            {/* Isolated Project Scope Selector */}
            <label className="hidden sm:flex items-center gap-gutter-xs">
              <span className="sr-only">Active Project Workspace</span>
              <select
                aria-label="Active Project Workspace"
                value={activeProject.id}
                onChange={(e) => setActiveProjectId(e.target.value)}
                className="px-gutter-sm py-gutter-xs rounded bg-surface border border-outline text-label-md text-on-surface focus:outline-none focus:border-secondary focus-visible:ring-2 focus-visible:ring-secondary"
              >
                {projects.map((proj) => (
                  <option key={proj.id} value={proj.id}>
                    {proj.name}
                  </option>
                ))}
              </select>
            </label>

            {showSearch && (
              <div className="hidden md:block w-56 lg:w-72">
                <label className="relative flex items-center">
                  <span className="sr-only">Global search</span>
                  <span
                    aria-hidden="true"
                    className="absolute left-gutter-md text-text-secondary pointer-events-none"
                  >
                    <Search className="w-4 h-4" />
                  </span>
                  <input
                    type="search"
                    value={globalSearch}
                    onChange={(e) => setGlobalSearch(e.target.value)}
                    placeholder={searchPlaceholder}
                    className="w-full pl-10 pr-gutter-md py-gutter-xs rounded bg-surface border border-outline text-body-sm text-on-surface placeholder-text-muted focus:outline-none focus:border-secondary focus:ring-1 focus:ring-secondary transition-colors duration-state-change"
                  />
                </label>
              </div>
            )}

            {/* Notifications */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((o) => !o);
                  setProfileOpen(false);
                }}
                aria-label={`Notifications (${unreadCount} unread)`}
                className="relative inline-flex items-center justify-center p-gutter-sm rounded bg-surface-card text-text-secondary border border-outline hover:text-on-surface hover:bg-surface-elevated transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span
                    aria-hidden="true"
                    className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-secondary"
                  />
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-surface-card border border-outline rounded-md p-gutter-md shadow-lg z-50 flex flex-col gap-gutter-sm">
                  <div className="flex items-center justify-between pb-gutter-xs border-b border-outline">
                    <span className="font-title text-title-md text-on-surface">Notifications</span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={markAllRead}
                        className="font-label text-label-sm text-secondary hover:underline"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="flex flex-col gap-gutter-xs">
                    {notifications.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => {
                          setNotifOpen(false);
                          navigate(n.targetPage, n.bugId);
                        }}
                        className={`text-left p-gutter-sm rounded border transition-colors ${
                          n.unread
                            ? "bg-surface-elevated border-primary/50"
                            : "bg-surface-secondary border-outline"
                        } hover:border-secondary`}
                      >
                        <div className="flex items-center justify-between gap-gutter-sm">
                          <span className="font-label text-label-md text-on-surface">{n.title}</span>
                          <span className="font-mono text-mono-sm text-text-secondary">{n.time}</span>
                        </div>
                        <p className="font-body text-body-sm text-text-secondary mt-0.5">{n.detail}</p>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* User Profile Avatar */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((o) => !o);
                  setNotifOpen(false);
                }}
                aria-label="User profile menu"
                className="inline-flex items-center gap-gutter-sm pl-gutter-xs pr-gutter-sm py-gutter-xs rounded bg-surface-card border border-outline hover:bg-surface-elevated transition-colors duration-state-change"
              >
                {currentUser.avatarUrl ? (
                  <img
                    src={currentUser.avatarUrl}
                    alt={currentUser.name}
                    className="w-7 h-7 rounded-full object-cover border border-primary"
                  />
                ) : (
                  <span className="w-7 h-7 rounded-full bg-primary-container border border-primary flex items-center justify-center">
                    <span className="font-label text-label-md text-on-primary-container">
                      {currentUser.initials}
                    </span>
                  </span>
                )}
                <span className="hidden sm:inline font-label text-label-md text-on-surface whitespace-nowrap">
                  {currentUser.name}
                </span>
              </button>

              {profileOpen && (
                <div className="absolute right-0 mt-2 w-60 bg-surface-card border border-outline rounded-md p-gutter-sm shadow-lg z-50 flex flex-col gap-gutter-xs">
                  <div className="px-gutter-sm py-gutter-xs border-b border-outline">
                    <p className="font-title text-title-md text-on-surface truncate">
                      {currentUser.name}
                    </p>
                    <p className="font-mono text-mono-sm text-text-secondary truncate">
                      {currentUser.email}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      navigate("settings");
                    }}
                    className="text-left px-gutter-sm py-gutter-xs rounded font-label text-label-md text-on-surface hover:bg-surface-elevated"
                  >
                    Developer Profile & Settings
                  </button>
                  {isAdminVerified && (
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        navigate("admin-overview");
                      }}
                      className="text-left px-gutter-sm py-gutter-xs rounded font-label text-label-md text-success hover:bg-surface-elevated"
                    >
                      Admin Console
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      void signOut();
                    }}
                    className="text-left px-gutter-sm py-gutter-xs rounded font-label text-label-md text-secondary hover:bg-surface-elevated"
                  >
                    Sign Out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Workspace Content */}
        <main id="main-content" aria-describedby="page-guide-title" tabIndex={-1} className="flex-1 p-gutter-lg max-w-[1440px] w-full mx-auto flex flex-col gap-gutter-lg">
          <section aria-labelledby="page-guide-title" className="rounded-lg border border-secondary/30 bg-surface-card px-gutter-md py-gutter-md">
            <div className="flex items-start gap-gutter-sm">
              <div className="mt-0.5 rounded-md bg-primary-container p-2 text-secondary" aria-hidden="true">
                <Sparkles className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 id="page-guide-title" className="font-title text-title-md text-on-surface">What is this page for?</h2>
                <p className="mt-1 font-body text-body-sm text-text-secondary">{guide.purpose}</p>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  <div>
                    <p className="font-label text-label-sm text-secondary">What to do</p>
                    <p className="mt-0.5 font-body text-body-sm text-on-surface">{guide.action}</p>
                  </div>
                  <div>
                    <p className="font-label text-label-sm text-secondary">What happens next</p>
                    <p className="mt-0.5 font-body text-body-sm text-on-surface">{guide.next}</p>
                  </div>
                </div>
              </div>
            </div>
          </section>
          {children}
        </main>
      </div>
    </div>
  );
}
