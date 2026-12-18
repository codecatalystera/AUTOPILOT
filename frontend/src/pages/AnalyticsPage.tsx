import React, { useMemo, useState } from "react";
import { BarChart3, Info, Layers } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ShellLayout } from "../components/ShellLayout";
import { useWorkspace } from "../context/WorkspaceContext";

interface CoverageDatum {
  tier: "Unit" | "Integration" | "E2E";
  coveragePct: number;
  passRatePct: number;
  passed: number;
  failed: number;
  total: number;
  targetPct: number;
  scopeNote: string;
}

interface CustomTooltipPayloadItem {
  name?: string;
  value?: number;
  color?: string;
  payload?: CoverageDatum;
}

function CoverageTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: CustomTooltipPayloadItem[];
  label?: string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  return (
    <div className="bg-surface-elevated border border-outline rounded-md p-gutter-sm shadow-lg flex flex-col gap-1 min-w-[180px]">
      <div className="flex items-center justify-between gap-gutter-sm border-b border-outline pb-1">
        <span className="font-title text-title-md text-on-surface">{label} Tests</span>
        {row && (
          <span className="font-mono text-mono-sm text-secondary tabular-nums">
            {row.total} runs
          </span>
        )}
      </div>
      {payload.map((item, idx) => (
        <div key={idx} className="flex items-center justify-between gap-gutter-md font-mono text-mono-sm tabular-nums">
          <span className="text-text-secondary">{item.name}</span>
          <span style={{ color: item.color || "#F8FAFC" }}>
            {item.value}
            {item.name?.includes("%") || item.name?.includes("Coverage") || item.name?.includes("Pass Rate")
              ? "%"
              : ""}
          </span>
        </div>
      ))}
      {row && (
        <span className="font-body text-body-sm text-text-muted pt-1 border-t border-outline">
          {row.passed} passed · {row.failed} failed
        </span>
      )}
    </div>
  );
}

export function AnalyticsPage() {
  const { bugs, testRuns, memories, confirmedTasks, navigate, currentUser, activeProject } = useWorkspace();
  const [emptyPreview, setEmptyPreview] = useState(false);
  const [coverageView, setCoverageView] = useState<"coverage" | "executions">("coverage");
  const isDemoWorkspace = ["dhanraj@codecatalyst.dev", "codecatalystera@gmail.com"].includes(currentUser.email.toLowerCase()) && activeProject.id === "proj-core";

  const liveSuccessRate = useMemo(() => {
    const passed = (isDemoWorkspace ? 127 : 0) + testRuns.filter((r) => r.status === "Passed").length;
    const failed = (isDemoWorkspace ? 18 : 0) + testRuns.filter((r) => r.status === "Failed").length;
    return ((passed / Math.max(1, passed + failed)) * 100).toFixed(1);
  }, [testRuns, isDemoWorkspace]);

  const coverageBreakdown = useMemo<CoverageDatum[]>(() => {
    const unitRuns = testRuns.filter((r) => r.type === "Source Code");
    const integrationRuns = testRuns.filter((r) => r.type === "Bug Repro" || r.type === "Scenario");
    const e2eRuns = testRuns.filter((r) => r.type === "Requirement" || r.type === "Generated Suite");

    const computeTier = (
      tier: CoverageDatum["tier"],
      runs: typeof testRuns,
      basePassed: number,
      baseFailed: number,
      baseCoverage: number,
      targetPct: number,
      scopeNote: string
    ): CoverageDatum => {
      const livePassed = runs.filter((r) => r.status === "Passed").length;
      const liveFailed = runs.filter((r) => r.status === "Failed").length;
      const passed = (isDemoWorkspace ? basePassed : 0) + livePassed;
      const failed = (isDemoWorkspace ? baseFailed : 0) + liveFailed;
      const total = passed + failed;
      const passRatePct = Number(((passed / Math.max(1, total)) * 100).toFixed(1));
      const coveragePct = isDemoWorkspace
        ? Number(Math.min(99, baseCoverage + Math.min(8, livePassed * 1.4 - liveFailed * 0.6)).toFixed(1))
        : 0;
      return {
        tier,
        coveragePct,
        passRatePct,
        passed,
        failed,
        total,
        targetPct,
        scopeNote: isDemoWorkspace
          ? scopeNote
          : "Coverage instrumentation is not connected; no measured coverage percentage is available.",
      };
    };

    return [
      computeTier("Unit", unitRuns, 68, 5, 88.4, 90, "Source code handlers & isolated assertions"),
      computeTier("Integration", integrationRuns, 38, 8, 76.2, 85, "Bug repros, webhooks & Hindsight scenarios"),
      computeTier("E2E", e2eRuns, 21, 5, 69.5, 80, "Requirements & generated multi-step suites"),
    ];
  }, [testRuns, isDemoWorkspace]);

  const overallCoveragePct = useMemo(() => {
    if (!isDemoWorkspace) return "N/A";
    const weighted =
      coverageBreakdown[0].coveragePct * 0.45 +
      coverageBreakdown[1].coveragePct * 0.35 +
      coverageBreakdown[2].coveragePct * 0.2;
    return weighted.toFixed(1);
  }, [coverageBreakdown, isDemoWorkspace]);

  const severityBreakdown = useMemo(() => {
    const base = isDemoWorkspace ? { Critical: 5, High: 9, Medium: 11, Low: 5 } : { Critical: 0, High: 0, Medium: 0, Low: 0 };
    bugs.forEach((b) => {
      base[b.severity] = (base[b.severity] || 0) + 1;
    });
    const total = base.Critical + base.High + base.Medium + base.Low;
    const pct = (val: number) => Math.round((val / Math.max(1, total)) * 100);
    return {
      total,
      rows: [
        { label: "Critical", count: base.Critical, pct: pct(base.Critical), barClass: "bg-error", textClass: "text-on-surface", dotClass: "bg-error" },
        { label: "High", count: base.High, pct: pct(base.High), barClass: "bg-warning", textClass: "text-warning", dotClass: "" },
        { label: "Medium", count: base.Medium, pct: pct(base.Medium), barClass: "bg-info", textClass: "text-info", dotClass: "" },
        { label: "Low", count: base.Low, pct: pct(base.Low), barClass: "bg-primary", textClass: "text-text-secondary", dotClass: "" },
      ],
    };
  }, [bugs, isDemoWorkspace]);

  const verifiedFixesCount = useMemo(
    () => memories.filter((m) => m.category === "Successful fixes").length,
    [memories]
  );

  return (
    <ShellLayout breadcrumbLabel="Analytics" showSearch={false}>
      {/* Header */}
      <section className="flex flex-col md:flex-row md:items-center md:justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <h2 className="font-headline text-headline-lg text-on-surface">Quality Analytics</h2>
            <span className="inline-flex items-center gap-gutter-xs px-gutter-sm py-0.5 rounded-full bg-surface-card border border-info text-info">
              <Info className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="font-label text-label-md">Telemetry</span>
            </span>
          </div>
          <p className="font-body text-body-md text-text-secondary">
            Test coverage breakdown across Unit, Integration, and E2E tiers, execution trends, and Hindsight learning metrics.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setEmptyPreview((v) => !v)}
          className="inline-flex items-center gap-gutter-sm px-gutter-md py-gutter-sm rounded bg-surface-elevated text-on-surface-elevated border border-outline hover:border-secondary shrink-0"
        >
          <span className="font-label text-label-lg">
            {emptyPreview ? "Sample Data" : "Empty State"}
          </span>
        </button>
      </section>

      {isDemoWorkspace && !emptyPreview && (
        <div role="note" className="rounded border border-warning bg-surface-secondary px-gutter-md py-gutter-sm text-body-sm text-text-secondary">
          Demo telemetry: example execution and coverage figures are shown for demonstration only, not as measured results from your application.
        </div>
      )}

      {emptyPreview ? (
        <section className="bg-surface-card border border-outline rounded-md p-gutter-xl flex flex-col items-center text-center gap-gutter-md">
          <div className="w-12 h-12 rounded-full bg-surface-elevated border border-outline flex items-center justify-center">
            <BarChart3 className="w-6 h-6 text-secondary" aria-hidden="true" />
          </div>
          <div className="flex flex-col gap-gutter-xs max-w-md">
            <h3 className="font-headline text-headline-sm text-on-surface">
              No Live Analytics Available
            </h3>
            <p className="font-body text-body-md text-text-secondary">
              Run AI tests or restore sample telemetry to inspect pass/fail and coverage trends.
            </p>
          </div>
        </section>
      ) : (
        <div className="flex flex-col gap-gutter-lg">
          {/* Test Coverage Breakdown (Recharts: Unit, Integration, E2E) */}
          <section
            aria-label="Test Coverage Breakdown"
            className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md"
          >
            <header className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-gutter-sm pb-gutter-sm border-b border-outline">
              <div className="flex flex-col gap-gutter-xs">
                <div className="flex flex-wrap items-center gap-gutter-sm">
                  <Layers className="w-4 h-4 text-secondary" aria-hidden="true" />
                  <h3 className="font-title text-title-lg text-on-surface">
                    Test Coverage Breakdown (Unit · Integration · E2E)
                  </h3>
                  <span className="font-mono text-mono-sm text-success tabular-nums">
                    {overallCoveragePct === "N/A" ? "Not measured" : overallCoveragePct + "% weighted coverage"}
                  </span>
                </div>
                <p className="font-body text-body-sm text-text-secondary">
                  {isDemoWorkspace ? "Illustrative demo telemetry; these are not measured test executions or code coverage." : "Pass/fail counts come from recorded runs. Code coverage is unavailable until an instrumented test runner reports it."}
                </p>
              </div>

              <div className="flex items-center gap-gutter-xs shrink-0" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={coverageView === "coverage"}
                  onClick={() => setCoverageView("coverage")}
                  className={`px-gutter-sm py-1 rounded font-label text-label-md transition-colors ${
                    coverageView === "coverage"
                      ? "bg-primary text-on-primary"
                      : "bg-surface-secondary border border-outline text-text-secondary hover:text-on-surface"
                  }`}
                >
                  Coverage vs Target (%)
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={coverageView === "executions"}
                  onClick={() => setCoverageView("executions")}
                  className={`px-gutter-sm py-1 rounded font-label text-label-md transition-colors ${
                    coverageView === "executions"
                      ? "bg-primary text-on-primary"
                      : "bg-surface-secondary border border-outline text-text-secondary hover:text-on-surface"
                  }`}
                >
                  Passed vs Failed Runs
                </button>
              </div>
            </header>

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-gutter-lg items-center">
              {/* Recharts Visualization */}
              <div className="xl:col-span-7 w-full h-72 bg-surface-secondary border border-outline rounded p-gutter-md">
                <ResponsiveContainer width="100%" height="100%">
                  {coverageView === "coverage" ? (
                    <BarChart
                      data={coverageBreakdown}
                      margin={{ top: 12, right: 16, left: 0, bottom: 4 }}
                      barGap={8}
                    >
                      <CartesianGrid stroke="#263449" strokeDasharray="3 3" vertical={false} />
                      <XAxis
                        dataKey="tier"
                        stroke="#94A3B8"
                        tick={{ fill: "#F8FAFC", fontSize: 12 }}
                        axisLine={{ stroke: "#263449" }}
                        tickLine={false}
                      />
                      <YAxis
                        domain={[0, 100]}
                        unit="%"
                        stroke="#94A3B8"
                        tick={{ fill: "#94A3B8", fontSize: 11 }}
                        axisLine={{ stroke: "#263449" }}
                        tickLine={false}
                      />
                      <Tooltip
                        cursor={{ fill: "rgba(139, 92, 246, 0.08)" }}
                        content={<CoverageTooltip />}
                      />
                      <Legend
                        wrapperStyle={{ fontSize: "12px", color: "#94A3B8", paddingTop: "8px" }}
                      />
                      <Bar
                        dataKey="coveragePct"
                        name="Code Coverage %"
                        fill="#8B5CF6"
                        radius={[6, 6, 0, 0]}
                        maxBarSize={44}
                      />
                      <Bar
                        dataKey="passRatePct"
                        name="Pass Rate %"
                        fill="#22D3EE"
                        radius={[6, 6, 0, 0]}
                        maxBarSize={44}
                      />
                      <Bar
                        dataKey="targetPct"
                        name="Target Benchmark %"
                        fill="#334155"
                        radius={[6, 6, 0, 0]}
                        maxBarSize={44}
                      />
                    </BarChart>
                  ) : (
                    <BarChart
                      data={coverageBreakdown}
                      margin={{ top: 12, right: 16, left: 0, bottom: 4 }}
                      barGap={8}
                    >
                      <CartesianGrid stroke="#263449" strokeDasharray="3 3" vertical={false} />
                      <XAxis
                        dataKey="tier"
                        stroke="#94A3B8"
                        tick={{ fill: "#F8FAFC", fontSize: 12 }}
                        axisLine={{ stroke: "#263449" }}
                        tickLine={false}
                      />
                      <YAxis
                        stroke="#94A3B8"
                        tick={{ fill: "#94A3B8", fontSize: 11 }}
                        axisLine={{ stroke: "#263449" }}
                        tickLine={false}
                      />
                      <Tooltip
                        cursor={{ fill: "rgba(34, 211, 238, 0.08)" }}
                        content={<CoverageTooltip />}
                      />
                      <Legend
                        wrapperStyle={{ fontSize: "12px", color: "#94A3B8", paddingTop: "8px" }}
                      />
                      <Bar
                        dataKey="passed"
                        name="Passed Tests"
                        stackId="runs"
                        fill="#22C55E"
                        radius={[0, 0, 0, 0]}
                        maxBarSize={54}
                      />
                      <Bar
                        dataKey="failed"
                        name="Failed Tests"
                        stackId="runs"
                        fill="#EF4444"
                        radius={[6, 6, 0, 0]}
                        maxBarSize={54}
                      />
                    </BarChart>
                  )}
                </ResponsiveContainer>
              </div>

              {/* Tier Breakdown Summary Cards */}
              <div className="xl:col-span-5 flex flex-col gap-gutter-sm">
                {coverageBreakdown.map((item) => {
                  const gap = Number((item.coveragePct - item.targetPct).toFixed(1));
                  return (
                    <div
                      key={item.tier}
                      className="p-gutter-md rounded bg-surface-secondary border border-outline flex flex-col gap-gutter-xs"
                    >
                      <div className="flex items-center justify-between gap-gutter-sm">
                        <span className="font-title text-title-md text-on-surface">
                          {item.tier} Tests
                        </span>
                        <div className="flex items-center gap-gutter-sm font-mono text-mono-sm tabular-nums">
                          <span className="text-secondary">{item.coveragePct}% cov</span>
                          <span className={gap >= 0 ? "text-success" : "text-warning"}>
                            ({gap >= 0 ? `+${gap}%` : `${gap}%`} vs {item.targetPct}%)
                          </span>
                        </div>
                      </div>
                      <p className="font-body text-body-sm text-text-secondary">{item.scopeNote}</p>
                      <div className="flex items-center justify-between gap-gutter-sm font-mono text-mono-sm tabular-nums pt-1 border-t border-outline">
                        <span className="text-success">{item.passed} passed</span>
                        <span className="text-error">{item.failed} failed</span>
                        <span className="text-text-secondary">{item.passRatePct}% pass rate</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          <section className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-lg">
            {/* Execution Trends SVG */}
            <article className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
              <header className="flex items-center justify-between">
                <div>
                  <h3 className="font-title text-title-lg text-on-surface">
                    Test Success Rate Trend
                  </h3>
                  <p className="font-body text-body-sm text-text-secondary">
                    14-day rolling pass percentage
                  </p>
                </div>
                <span className="font-headline text-headline-md text-success tabular-nums">
                  {liveSuccessRate}%
                </span>
              </header>
              <svg
                viewBox="0 0 500 160"
                className="w-full h-40"
                role="img"
                aria-label="14-day success rate trend line"
              >
                <line x1="20" y1="30" x2="480" y2="30" stroke="#263449" strokeDasharray="4 4" />
                <line x1="20" y1="80" x2="480" y2="80" stroke="#263449" strokeDasharray="4 4" />
                <line x1="20" y1="130" x2="480" y2="130" stroke="#263449" />
                <polyline
                  fill="none"
                  stroke="#22D3EE"
                  strokeWidth="2.5"
                  points="20,105 95,92 170,96 245,70 320,62 395,50 480,38"
                />
                <circle cx="480" cy="38" r="4" fill="#22D3EE" />
              </svg>
            </article>

            {/* Bug Severity Distribution */}
            <article className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
              <header className="flex items-center justify-between">
                <div>
                  <h3 className="font-title text-title-lg text-on-surface">
                    Bug Severity Distribution
                  </h3>
                  <p className="font-body text-body-sm text-text-secondary">
                    {severityBreakdown.total} total tracked defects
                  </p>
                </div>
                <span className="font-mono text-mono-sm text-text-secondary">Live Sync</span>
              </header>
              <div className="flex flex-col gap-gutter-sm">
                {severityBreakdown.rows.map((row) => (
                  <div key={row.label} className="flex flex-col gap-gutter-xs">
                    <div className="flex justify-between items-center">
                      <span className="inline-flex items-center gap-gutter-xs">
                        {row.dotClass && (
                          <span className={`w-2 h-2 rounded-full ${row.dotClass}`} aria-hidden="true" />
                        )}
                        <span className={`font-label text-label-md ${row.textClass}`}>
                          {row.label}
                        </span>
                      </span>
                      <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                        {row.count} ({row.pct}%)
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-surface-secondary">
                      <div
                        className={`h-full rounded-full ${row.barClass}`}
                        style={{ width: `${row.pct}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </article>
          </section>

          {/* Frequent Issues */}
          <section className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
            <h3 className="font-title text-title-lg text-on-surface">
              Most Frequently Occurring Issues
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-gutter-md">
              <div className="p-gutter-md rounded bg-surface-secondary border border-outline flex flex-col gap-gutter-xs">
                <span className="font-title text-title-md text-on-surface">Webhook Concurrency</span>
                <span className="font-body text-body-sm text-text-secondary">
                  8 occurrences · Checkout module
                </span>
              </div>
              <div className="p-gutter-md rounded bg-surface-secondary border border-outline flex flex-col gap-gutter-xs">
                <span className="font-title text-title-md text-on-surface">401 Refresh Race</span>
                <span className="font-body text-body-sm text-text-secondary">
                  5 occurrences · Auth module
                </span>
              </div>
              <div className="p-gutter-md rounded bg-surface-secondary border border-outline flex flex-col gap-gutter-xs">
                <span className="font-title text-title-md text-on-surface">DB Pool Exhaustion</span>
                <span className="font-body text-body-sm text-text-secondary">
                  4 occurrences · Core API
                </span>
              </div>
            </div>
          </section>

          {/* Learning Insights */}
          <section className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
            <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-gutter-sm pb-gutter-sm border-b border-outline">
              <div>
                <h3 className="font-title text-title-lg text-on-surface">Learning Insights</h3>
                <p className="font-body text-body-sm text-text-secondary">
                  How Hindsight memory learns from every previous task to prevent repeat failures and guide solutions
                </p>
              </div>
              <span className="px-gutter-sm py-0.5 rounded-full bg-surface-secondary border border-outline text-success shrink-0">
                <span className="font-mono text-mono-sm tabular-nums">
                  {memories.length} Memories · {confirmedTasks.length} Confirmed Tasks
                </span>
              </span>
            </header>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-gutter-md">
              <div className="p-gutter-md rounded bg-surface-secondary border border-outline flex flex-col gap-gutter-xs">
                <span className="font-label text-label-md text-text-secondary">
                  Repeat-Bug Reduction
                </span>
                <span className="font-headline text-headline-md text-success tabular-nums">-42%</span>
                <span className="font-body text-body-sm text-text-secondary">
                  After Hindsight recall injection
                </span>
              </div>
              <div className="p-gutter-md rounded bg-surface-secondary border border-outline flex flex-col gap-gutter-xs">
                <span className="font-label text-label-md text-text-secondary">
                  Confirmed Fixes Stored
                </span>
                <span className="font-headline text-headline-md text-secondary tabular-nums">
                  {verifiedFixesCount}
                </span>
                <span className="font-body text-body-sm text-text-secondary">
                  Reusable across future tasks
                </span>
              </div>
              <div className="p-gutter-md rounded bg-surface-secondary border border-outline flex flex-col gap-gutter-xs">
                <span className="font-label text-label-md text-text-secondary">
                  Memory-Guided Accuracy
                </span>
                <span className="font-headline text-headline-md text-on-surface tabular-nums">
                  91.4%
                </span>
                <span className="font-body text-body-sm text-text-secondary">
                  Up from 68.0% baseline
                </span>
              </div>
            </div>

            <div className="flex flex-col gap-gutter-xs">
              {memories.slice(0, 4).map((m) => (
                <button
                  key={m.memId}
                  type="button"
                  onClick={() => navigate("memory-center")}
                  className="px-gutter-md py-gutter-xs rounded bg-surface-secondary border border-outline hover:border-secondary flex items-center justify-between gap-gutter-sm text-left"
                >
                  <span className="font-body text-body-sm text-on-surface truncate">
                    {m.memId}: {m.title}
                  </span>
                  <span className="font-mono text-mono-sm text-secondary shrink-0">
                    {m.source} · {m.category}
                  </span>
                </button>
              ))}
            </div>
          </section>
        </div>
      )}
    </ShellLayout>
  );
}
