import crypto from "node:crypto";
import express from "express";
import {
  AuthenticatedContext,
  DbUserRow,
  PRIMARY_ADMIN_EMAIL,
  db,
  hashPassword,
  isValidEmail,
  normalizeEmail,
  recordAuditLog,
  toSafeUserDTO,
} from "./db.ts";
import { getProviderConfigs, requireVerifiedAdmin } from "./authRoutes.ts";

function resolveDateRange(query: Record<string, unknown>): {
  fromIso: string;
  toIso: string;
  prevFromIso: string;
  prevToIso: string;
  rangeLabel: string;
} {
  const range = String(query.range || "30d");
  const now = new Date();
  let toDate = now;
  let days = 30;

  if (range === "7d") days = 7;
  else if (range === "30d") days = 30;
  else if (range === "90d") days = 90;
  else if (range === "12m") days = 365;
  else if (range === "custom" && typeof query.from === "string" && typeof query.to === "string") {
    const parsedFrom = Date.parse(query.from);
    const parsedTo = Date.parse(query.to);
    if (!Number.isNaN(parsedFrom) && !Number.isNaN(parsedTo) && parsedTo >= parsedFrom) {
      const fromDate = new Date(parsedFrom);
      toDate = new Date(parsedTo + 24 * 60 * 60 * 1000 - 1);
      const spanMs = Math.max(24 * 60 * 60 * 1000, toDate.getTime() - fromDate.getTime());
      const prevTo = new Date(fromDate.getTime() - 1);
      const prevFrom = new Date(prevTo.getTime() - spanMs);
      return {
        fromIso: fromDate.toISOString(),
        toIso: toDate.toISOString(),
        prevFromIso: prevFrom.toISOString(),
        prevToIso: prevTo.toISOString(),
        rangeLabel: "custom",
      };
    }
  }

  const fromDate = new Date(toDate.getTime() - days * 24 * 60 * 60 * 1000);
  const prevTo = new Date(fromDate.getTime() - 1);
  const prevFrom = new Date(prevTo.getTime() - days * 24 * 60 * 60 * 1000);

  return {
    fromIso: fromDate.toISOString(),
    toIso: toDate.toISOString(),
    prevFromIso: prevFrom.toISOString(),
    prevToIso: prevTo.toISOString(),
    rangeLabel: range,
  };
}

function pctChange(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Number((((current - previous) / previous) * 100).toFixed(1));
}

function csvSafeCell(val: unknown): string {
  let s = String(val ?? "");
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  return `"${s.replace(/"/g, '""')}"`;
}

export function registerAdminRoutes(
  app: express.Express,
  getWsClientCount: () => number
): void {
  const startedAt = Date.now();

  // Protect all /api/admin/* endpoints strictly on the server
  app.use("/api/admin", requireVerifiedAdmin);

  // 1. ADMIN DASHBOARD OVERVIEW
  app.get("/api/admin/overview", (req, res) => {
    const { fromIso, toIso, prevFromIso, prevToIso, rangeLabel } = resolveDateRange(req.query);
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
    const startOfWeek = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const startOfMonth = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();

    const totalUsers = (db.prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number }).c;
    const activeUsers = (
      db
        .prepare(
          `SELECT COUNT(DISTINCT user_id) AS c FROM sessions
           WHERE revoked_at IS NULL AND expires_at > ? AND last_active_at >= ?`
        )
        .get(now.toISOString(), startOfWeek) as { c: number }
    ).c;

    const regsToday = (
      db.prepare("SELECT COUNT(*) AS c FROM users WHERE created_at >= ?").get(startOfToday) as {
        c: number;
      }
    ).c;
    const regsWeek = (
      db.prepare("SELECT COUNT(*) AS c FROM users WHERE created_at >= ?").get(startOfWeek) as {
        c: number;
      }
    ).c;
    const regsMonth = (
      db.prepare("SELECT COUNT(*) AS c FROM users WHERE created_at >= ?").get(startOfMonth) as {
        c: number;
      }
    ).c;

    const regsInRange = (
      db
        .prepare("SELECT COUNT(*) AS c FROM users WHERE created_at BETWEEN ? AND ?")
        .get(fromIso, toIso) as { c: number }
    ).c;
    const regsPrevRange = (
      db
        .prepare("SELECT COUNT(*) AS c FROM users WHERE created_at BETWEEN ? AND ?")
        .get(prevFromIso, prevToIso) as { c: number }
    ).c;

    const aiTotal = (
      db
        .prepare("SELECT COUNT(*) AS c FROM ai_request_logs WHERE created_at BETWEEN ? AND ?")
        .get(fromIso, toIso) as { c: number }
    ).c;
    const aiPrev = (
      db
        .prepare("SELECT COUNT(*) AS c FROM ai_request_logs WHERE created_at BETWEEN ? AND ?")
        .get(prevFromIso, prevToIso) as { c: number }
    ).c;
    const aiFailed = (
      db
        .prepare(
          "SELECT COUNT(*) AS c FROM ai_request_logs WHERE status != 'success' AND created_at BETWEEN ? AND ?"
        )
        .get(fromIso, toIso) as { c: number }
    ).c;
    const aiFailedPrev = (
      db
        .prepare(
          "SELECT COUNT(*) AS c FROM ai_request_logs WHERE status != 'success' AND created_at BETWEEN ? AND ?"
        )
        .get(prevFromIso, prevToIso) as { c: number }
    ).c;

    const hindsightRetained = (
      db
        .prepare(
          "SELECT COUNT(*) AS c FROM hindsight_events WHERE operation = 'retain' AND status = 'success' AND created_at BETWEEN ? AND ?"
        )
        .get(fromIso, toIso) as { c: number }
    ).c;
    const hindsightRecalled = (
      db
        .prepare(
          "SELECT COUNT(*) AS c FROM hindsight_events WHERE operation = 'recall' AND status = 'success' AND created_at BETWEEN ? AND ?"
        )
        .get(fromIso, toIso) as { c: number }
    ).c;
    const hindsightRetainedPrev = (
      db
        .prepare(
          "SELECT COUNT(*) AS c FROM hindsight_events WHERE operation = 'retain' AND status = 'success' AND created_at BETWEEN ? AND ?"
        )
        .get(prevFromIso, prevToIso) as { c: number }
    ).c;
    const hindsightRecalledPrev = (
      db
        .prepare(
          "SELECT COUNT(*) AS c FROM hindsight_events WHERE operation = 'recall' AND status = 'success' AND created_at BETWEEN ? AND ?"
        )
        .get(prevFromIso, prevToIso) as { c: number }
    ).c;

    const feedbackAgg = db
      .prepare(
        "SELECT COUNT(*) AS c, AVG(rating) AS avg_rating FROM feedback_submissions WHERE created_at BETWEEN ? AND ?"
      )
      .get(fromIso, toIso) as { c: number; avg_rating: number | null };
    const feedbackPrev = (
      db
        .prepare(
          "SELECT COUNT(*) AS c FROM feedback_submissions WHERE created_at BETWEEN ? AND ?"
        )
        .get(prevFromIso, prevToIso) as { c: number }
    ).c;

    const regSpark = db
      .prepare(
        `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS value
         FROM users WHERE created_at BETWEEN ? AND ?
         GROUP BY day ORDER BY day ASC LIMIT 14`
      )
      .all(fromIso, toIso) as Array<{ day: string; value: number }>;

    const aiSpark = db
      .prepare(
        `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS value
         FROM ai_request_logs WHERE created_at BETWEEN ? AND ?
         GROUP BY day ORDER BY day ASC LIMIT 14`
      )
      .all(fromIso, toIso) as Array<{ day: string; value: number }>;

    const hindsightSpark = db
      .prepare(
        `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS value
         FROM hindsight_events WHERE created_at BETWEEN ? AND ?
         GROUP BY day ORDER BY day ASC LIMIT 14`
      )
      .all(fromIso, toIso) as Array<{ day: string; value: number }>;

    const aiConfigured = Boolean(
      process.env["GROQ_API_KEY"]?.trim()
    );

    res.json({
      range: rangeLabel,
      fromIso,
      toIso,
      metrics: {
        totalUsers: { value: totalUsers, changePct: pctChange(regsInRange, regsPrevRange), spark: regSpark },
        activeUsers: { value: activeUsers, changePct: null, spark: regSpark },
        registrationsToday: { value: regsToday, changePct: null },
        registrationsWeek: { value: regsWeek, changePct: null },
        registrationsMonth: { value: regsMonth, changePct: null },
        totalAiConversations: { value: aiTotal, changePct: pctChange(aiTotal, aiPrev), spark: aiSpark },
        totalHindsightRecords: {
          value: hindsightRetained,
          changePct: pctChange(hindsightRetained, hindsightRetainedPrev),
          spark: hindsightSpark,
        },
        totalSuccessfulRecalls: {
          value: hindsightRecalled,
          changePct: pctChange(hindsightRecalled, hindsightRecalledPrev),
          spark: hindsightSpark,
        },
        totalFeedback: { value: feedbackAgg.c, changePct: pctChange(feedbackAgg.c, feedbackPrev) },
        avgSatisfaction: {
          value:
            feedbackAgg.avg_rating !== null ? Number(feedbackAgg.avg_rating.toFixed(2)) : null,
          changePct: null,
        },
        failedAiRequests: { value: aiFailed, changePct: pctChange(aiFailed, aiFailedPrev) },
        systemStatus: aiConfigured ? "Operational" : "Degraded",
      },
    });
  });

  // 2. USER MANAGEMENT (Paginated, Searchable, Filterable)
  app.get("/api/admin/users", (req, res) => {
    const search = String(req.query.search || "").trim();
    const provider = String(req.query.provider || "all").toLowerCase();
    const status = String(req.query.status || "all").toLowerCase();
    const dateFrom = String(req.query.dateFrom || "").trim();
    const dateTo = String(req.query.dateTo || "").trim();
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(5, Number(req.query.limit || 15)));
    const sortByRaw = String(req.query.sortBy || "created_at");
    const sortDirRaw = String(req.query.sortDir || "desc").toUpperCase() === "ASC" ? "ASC" : "DESC";

    const allowedSortCols = new Set(["created_at", "last_login_at", "email", "full_name", "status"]);
    const sortCol = allowedSortCols.has(sortByRaw) ? sortByRaw : "created_at";

    const where: string[] = [];
    const params: Array<string | number> = [];

    if (search) {
      where.push("(u.id LIKE ? OR u.email LIKE ? OR u.full_name LIKE ?)");
      const pat = `%${search}%`;
      params.push(pat, pat, pat);
    }
    if (provider !== "all" && ["google", "github", "email", "apple"].includes(provider)) {
      where.push("u.primary_provider = ?");
      params.push(provider);
    }
    if (status !== "all" && ["active", "inactive", "suspended"].includes(status)) {
      where.push("u.status = ?");
      params.push(status);
    }
    if (dateFrom) {
      where.push("u.created_at >= ?");
      params.push(new Date(dateFrom).toISOString());
    }
    if (dateTo) {
      where.push("u.created_at <= ?");
      params.push(new Date(Date.parse(dateTo) + 24 * 60 * 60 * 1000 - 1).toISOString());
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const total = (
      db.prepare(`SELECT COUNT(*) AS c FROM users u ${whereSql}`).get(...params) as { c: number }
    ).c;

    const offset = (page - 1) * limit;
    const rows = db
      .prepare(
        `SELECT u.*,
          (SELECT COUNT(*) FROM ai_request_logs a WHERE a.user_id = u.id) AS ai_requests_count,
          (SELECT COUNT(*) FROM hindsight_events h WHERE h.user_id = u.id) AS hindsight_ops_count,
          (SELECT COUNT(*) FROM feedback_submissions f WHERE f.user_id = u.id) AS feedback_count
         FROM users u
         ${whereSql}
         ORDER BY u.${sortCol} ${sortDirRaw}
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as unknown as Array<
      DbUserRow & { ai_requests_count: number; hindsight_ops_count: number; feedback_count: number }
    >;

    res.json({
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      users: rows.map((row) => ({
        ...toSafeUserDTO(row),
        usage: {
          aiRequests: row.ai_requests_count,
          hindsightOps: row.hindsight_ops_count,
          feedbackCount: row.feedback_count,
        },
      })),
    });
  });

  app.patch("/api/admin/users/:id/status", (req, res) => {
    const auth = (req as unknown as express.Request & { auth: AuthenticatedContext }).auth;
    const targetId = String(req.params.id || "");
    const { status } = req.body as { status?: "active" | "inactive" | "suspended" };
    if (!status || !["active", "inactive", "suspended"].includes(status)) {
      return res.status(400).json({ error: "Invalid status value." });
    }

    const target = db.prepare("SELECT * FROM users WHERE id = ?").get(targetId) as unknown as DbUserRow | undefined;
    if (!target) {
      return res.status(404).json({ error: "User not found." });
    }
    if (target.email === PRIMARY_ADMIN_EMAIL || target.id === auth.user.id) {
      return res.status(400).json({
        error: "Cannot deactivate or suspend the active administrator account.",
      });
    }

    const prevStatus = target.status;
    const now = new Date().toISOString();
    db.prepare("UPDATE users SET status = ?, updated_at = ? WHERE id = ?").run(status, now, targetId);
    if (status !== "active") {
      db.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").run(
        now,
        targetId
      );
    }

    const actionName =
      status === "suspended"
        ? "user.suspend"
        : prevStatus === "suspended" && status === "active"
        ? "user.restore"
        : status === "active"
        ? "user.activate"
        : "user.deactivate";

    recordAuditLog({
      adminEmail: auth.user.email,
      adminRole: auth.adminTier || "Admin",
      action: actionName,
      targetType: "user",
      targetId: target.email,
      result: "success",
      details: `${prevStatus} -> ${status}`,
      ipAddress: req.ip || "",
    });

    const updated = db.prepare("SELECT * FROM users WHERE id = ?").get(targetId) as unknown as unknown as DbUserRow;
    return res.json({ user: toSafeUserDTO(updated) });
  });

  app.delete("/api/admin/users/:id", (req, res) => {
    const auth = (req as unknown as express.Request & { auth: AuthenticatedContext }).auth;
    const targetId = String(req.params.id || "");
    const { confirmEmail } = (req.body || {}) as { confirmEmail?: string };

    const target = db.prepare("SELECT * FROM users WHERE id = ?").get(targetId) as unknown as DbUserRow | undefined;
    if (!target) {
      return res.status(404).json({ error: "User not found." });
    }
    if (target.email === PRIMARY_ADMIN_EMAIL || target.id === auth.user.id) {
      return res.status(400).json({ error: "Cannot delete an active administrator account." });
    }
    if (normalizeEmail(confirmEmail || "") !== target.email) {
      return res.status(400).json({
        error: "Confirmation failed. Provide the exact user email to delete.",
      });
    }

    db.prepare("DELETE FROM users WHERE id = ?").run(targetId);

    recordAuditLog({
      adminEmail: auth.user.email,
      adminRole: auth.adminTier || "Admin",
      action: "user.delete",
      targetType: "user",
      targetId: target.email,
      result: "success",
      details: `Deleted account ${target.id}`,
      ipAddress: req.ip || "",
    });

    return res.json({ deleted: true, email: target.email });
  });

  // 3. REGISTRATION ANALYTICS + CSV EXPORT
  app.get("/api/admin/registrations", (req, res) => {
    const { fromIso, toIso, rangeLabel } = resolveDateRange(req.query);

    const daily = db
      .prepare(
        `SELECT substr(created_at, 1, 10) AS period, COUNT(*) AS registrations
         FROM users WHERE created_at BETWEEN ? AND ?
         GROUP BY period ORDER BY period ASC`
      )
      .all(fromIso, toIso) as Array<{ period: string; registrations: number }>;

    const weekly = db
      .prepare(
        `SELECT strftime('%Y-W%W', created_at) AS period, COUNT(*) AS registrations
         FROM users WHERE created_at BETWEEN ? AND ?
         GROUP BY period ORDER BY period ASC`
      )
      .all(fromIso, toIso) as Array<{ period: string; registrations: number }>;

    const monthly = db
      .prepare(
        `SELECT strftime('%Y-%m', created_at) AS period, COUNT(*) AS registrations
         FROM users WHERE created_at BETWEEN ? AND ?
         GROUP BY period ORDER BY period ASC`
      )
      .all(fromIso, toIso) as Array<{ period: string; registrations: number }>;

    const providers = db
      .prepare(
        `SELECT primary_provider AS provider, COUNT(*) AS count
         FROM users WHERE created_at BETWEEN ? AND ?
         GROUP BY primary_provider`
      )
      .all(fromIso, toIso) as Array<{ provider: string; count: number }>;

    const activeCount = (
      db.prepare("SELECT COUNT(*) AS c FROM users WHERE status = 'active'").get() as { c: number }
    ).c;
    const inactiveCount = (
      db.prepare("SELECT COUNT(*) AS c FROM users WHERE status != 'active'").get() as { c: number }
    ).c;

    const returningUsers = (
      db
        .prepare(
          "SELECT COUNT(*) AS c FROM users WHERE last_login_at IS NOT NULL AND last_login_at != created_at"
        )
        .get() as { c: number }
    ).c;
    const totalUsers = activeCount + inactiveCount;
    const newOnlyUsers = Math.max(0, totalUsers - returningUsers);

    let cumulative = 0;
    const growthSeries = daily.map((d) => {
      cumulative += d.registrations;
      return { period: d.period, newUsers: d.registrations, cumulative };
    });

    res.json({
      range: rangeLabel,
      fromIso,
      toIso,
      daily,
      weekly,
      monthly,
      growthSeries,
      providers,
      statusSplit: { active: activeCount, inactive: inactiveCount },
      retentionSplit: {
        returning: returningUsers,
        newOnly: newOnlyUsers,
        retentionRatePct:
          totalUsers > 0 ? Number(((returningUsers / totalUsers) * 100).toFixed(1)) : null,
      },
    });
  });

  app.get("/api/admin/registrations/export", (req, res) => {
    const auth = (req as express.Request & { auth: AuthenticatedContext }).auth;
    const { fromIso, toIso } = resolveDateRange(req.query);
    const rows = db
      .prepare(
        `SELECT id, email, full_name, primary_provider, role, status, email_verified, created_at, last_login_at
         FROM users WHERE created_at BETWEEN ? AND ?
         ORDER BY created_at DESC`
      )
      .all(fromIso, toIso) as Array<Record<string, unknown>>;

    const headers = [
      "User ID",
      "Email",
      "Full Name",
      "Provider",
      "Role",
      "Status",
      "Email Verified",
      "Registered At",
      "Last Login At",
    ];
    const lines = [
      headers.map(csvSafeCell).join(","),
      ...rows.map((r) =>
        [
          r.id,
          r.email,
          r.full_name,
          r.primary_provider,
          r.role,
          r.status,
          r.email_verified ? "Yes" : "No",
          r.created_at,
          r.last_login_at || "",
        ]
          .map(csvSafeCell)
          .join(",")
      ),
    ];

    recordAuditLog({
      adminEmail: auth.user.email,
      adminRole: auth.adminTier || "Admin",
      action: "analytics.export_csv",
      targetType: "registrations",
      result: "success",
      details: `Exported ${rows.length} user registration records`,
      ipAddress: req.ip || "",
    });

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="autopilot-qa-registrations.csv"');
    res.send(lines.join("\n"));
  });

  // 4. HINDSIGHT MEMORY MONITORING
  app.get("/api/admin/hindsight", (req, res) => {
    const { fromIso, toIso, rangeLabel } = resolveDateRange(req.query);

    const byOp = db
      .prepare(
        `SELECT operation,
                COUNT(*) AS total,
                SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS succeeded,
                SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
                AVG(latency_ms) AS avg_latency
         FROM hindsight_events
         WHERE created_at BETWEEN ? AND ?
         GROUP BY operation`
      )
      .all(fromIso, toIso) as Array<{
      operation: string;
      total: number;
      succeeded: number;
      failed: number;
      avg_latency: number | null;
    }>;

    const mapOp = (op: string) =>
      byOp.find((r) => r.operation === op) || {
        operation: op,
        total: 0,
        succeeded: 0,
        failed: 0,
        avg_latency: null,
      };

    const retain = mapOp("retain");
    const recall = mapOp("recall");
    const reflect = mapOp("reflect");

    const totalOps = retain.total + recall.total + reflect.total;
    const totalSuccess = retain.succeeded + recall.succeeded + reflect.succeeded;
    const totalFailed = retain.failed + recall.failed + reflect.failed;

    const trends = db
      .prepare(
        `SELECT substr(created_at, 1, 10) AS day,
                SUM(CASE WHEN operation = 'retain' THEN 1 ELSE 0 END) AS retain,
                SUM(CASE WHEN operation = 'recall' THEN 1 ELSE 0 END) AS recall,
                SUM(CASE WHEN operation = 'reflect' THEN 1 ELSE 0 END) AS reflect
         FROM hindsight_events
         WHERE created_at BETWEEN ? AND ?
         GROUP BY day ORDER BY day ASC`
      )
      .all(fromIso, toIso);

    // Sanitized technical logs (no private conversation/memory text)
    const technicalLogs = db
      .prepare(
        `SELECT id, project_id, operation, status, latency_ms, memory_id, error_message, created_at
         FROM hindsight_events
         WHERE created_at BETWEEN ? AND ?
         ORDER BY created_at DESC LIMIT 40`
      )
      .all(fromIso, toIso);

    res.json({
      range: rangeLabel,
      summary: {
        retainCount: retain.total,
        recallCount: recall.total,
        reflectCount: reflect.total,
        totalOps,
        successfulOps: totalSuccess,
        failedOps: totalFailed,
        avgRetrievalLatencyMs:
          recall.avg_latency !== null ? Number(recall.avg_latency.toFixed(1)) : null,
        retrievalSuccessRatePct:
          recall.total > 0 ? Number(((recall.succeeded / recall.total) * 100).toFixed(1)) : null,
      },
      breakdown: [
        { operation: "Retain", succeeded: retain.succeeded, failed: retain.failed, total: retain.total },
        { operation: "Recall", succeeded: recall.succeeded, failed: recall.failed, total: recall.total },
        { operation: "Reflect", succeeded: reflect.succeeded, failed: reflect.failed, total: reflect.total },
      ],
      trends,
      technicalLogs,
    });
  });

  // 5. AI PERFORMANCE MONITORING
  app.get("/api/admin/ai-performance", (req, res) => {
    const { fromIso, toIso, rangeLabel } = resolveDateRange(req.query);

    const totals = db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS succeeded,
                SUM(CASE WHEN status != 'success' THEN 1 ELSE 0 END) AS failed,
                SUM(CASE WHEN status = 'rate_limited' OR http_status = 429 THEN 1 ELSE 0 END) AS rate_limited,
                AVG(latency_ms) AS avg_latency,
                SUM(COALESCE(prompt_tokens, 0)) AS prompt_tokens,
                SUM(COALESCE(completion_tokens, 0)) AS completion_tokens,
                COUNT(prompt_tokens) AS token_rows
         FROM ai_request_logs
         WHERE created_at BETWEEN ? AND ?`
      )
      .get(fromIso, toIso) as {
      total: number;
      succeeded: number;
      failed: number;
      rate_limited: number;
      avg_latency: number | null;
      prompt_tokens: number;
      completion_tokens: number;
      token_rows: number;
    };

    const models = db
      .prepare(
        `SELECT model, provider, COUNT(*) AS requests, AVG(latency_ms) AS avg_latency
         FROM ai_request_logs
         WHERE created_at BETWEEN ? AND ?
         GROUP BY model, provider
         ORDER BY requests DESC`
      )
      .all(fromIso, toIso);

    const latencyTrend = db
      .prepare(
        `SELECT substr(created_at, 1, 10) AS day,
                ROUND(AVG(latency_ms), 1) AS avgLatencyMs,
                COUNT(*) AS requests
         FROM ai_request_logs
         WHERE created_at BETWEEN ? AND ?
         GROUP BY day ORDER BY day ASC`
      )
      .all(fromIso, toIso);

    const recentErrors = db
      .prepare(
        `SELECT id, endpoint, provider, model, http_status, error_code, error_message, created_at
         FROM ai_request_logs
         WHERE status != 'success' AND created_at BETWEEN ? AND ?
         ORDER BY created_at DESC LIMIT 30`
      )
      .all(fromIso, toIso);

    const groqConfigured = Boolean(process.env["GROQ_API_KEY"]?.trim());
    const hindsightExternalConfigured = Boolean(process.env["HINDSIGHT_API_URL"]?.trim());

    res.json({
      range: rangeLabel,
      summary: {
        totalRequests: totals.total,
        successfulResponses: totals.succeeded || 0,
        failedResponses: totals.failed || 0,
        rateLimitErrors: totals.rate_limited || 0,
        avgResponseTimeMs:
          totals.avg_latency !== null ? Number(totals.avg_latency.toFixed(1)) : null,
        totalTokens:
          totals.token_rows > 0 ? totals.prompt_tokens + totals.completion_tokens : null,
      },
      connectivity: {
        groq: groqConfigured ? "Operational" : "Configuration required",
        hindsight: hindsightExternalConfigured
          ? "External Configured"
          : "Local Telemetry Active (External API URL unconfigured)",
      },
      models,
      latencyTrend,
      recentErrors,
    });
  });

  // 6. USER FEEDBACK MANAGEMENT
  app.get("/api/admin/feedback", (req, res) => {
    const ratingFilter = Number(req.query.rating || 0);
    const statusFilter = String(req.query.status || "all").toLowerCase();
    const { fromIso, toIso } = resolveDateRange(req.query);

    const where = ["created_at BETWEEN ? AND ?"];
    const params: Array<string | number> = [fromIso, toIso];
    if (ratingFilter >= 1 && ratingFilter <= 5) {
      where.push("rating = ?");
      params.push(ratingFilter);
    }
    if (statusFilter !== "all" && ["open", "reviewed", "resolved"].includes(statusFilter)) {
      where.push("status = ?");
      params.push(statusFilter);
    }

    const items = db
      .prepare(
        `SELECT * FROM feedback_submissions WHERE ${where.join(" AND ")} ORDER BY created_at DESC LIMIT 100`
      )
      .all(...params);

    const distribution = db
      .prepare(
        `SELECT rating, COUNT(*) AS count FROM feedback_submissions WHERE created_at BETWEEN ? AND ? GROUP BY rating ORDER BY rating ASC`
      )
      .all(fromIso, toIso);

    const trend = db
      .prepare(
        `SELECT substr(created_at, 1, 10) AS day, ROUND(AVG(rating), 2) AS avgRating, COUNT(*) AS count
         FROM feedback_submissions WHERE created_at BETWEEN ? AND ? GROUP BY day ORDER BY day ASC`
      )
      .all(fromIso, toIso);

    res.json({ items, distribution, trend });
  });

  app.patch("/api/admin/feedback/:id", (req, res) => {
    const auth = (req as unknown as express.Request & { auth: AuthenticatedContext }).auth;
    const id = String(req.params.id || "");
    const { status, adminNotes } = req.body as {
      status?: "open" | "reviewed" | "resolved";
      adminNotes?: string;
    };
    if (!status || !["open", "reviewed", "resolved"].includes(status)) {
      return res.status(400).json({ error: "Invalid feedback status." });
    }
    const now = new Date().toISOString();
    const info = db
      .prepare(
        "UPDATE feedback_submissions SET status = ?, admin_notes = ?, reviewed_by = ?, updated_at = ? WHERE id = ?"
      )
      .run(status, (adminNotes || "").slice(0, 600), auth.user.email, now, id);

    if (info.changes === 0) {
      return res.status(404).json({ error: "Feedback submission not found." });
    }

    recordAuditLog({
      adminEmail: auth.user.email,
      adminRole: auth.adminTier || "Admin",
      action: "feedback.update",
      targetType: "feedback",
      targetId: id,
      result: "success",
      details: `Status set to ${status}`,
      ipAddress: req.ip || "",
    });

    const updated = db.prepare("SELECT * FROM feedback_submissions WHERE id = ?").get(id);
    return res.json({ item: updated });
  });

  // 7. SYSTEM HEALTH & MONITORING
  app.get("/api/admin/health", async (_req, res) => {
    let dbHealthy = false;
    try {
      db.prepare("SELECT 1 AS ok").get();
      dbHealthy = true;
    } catch {
      dbHealthy = false;
    }

    const providers = getProviderConfigs();
    const groqConfigured = Boolean(process.env["GROQ_API_KEY"]?.trim());
    const groqKey = process.env["GROQ_API_KEY"]?.trim();
    let groqStatus: "Operational" | "Degraded" | "Offline" | "Configuration required" =
      "Configuration required";
    if (groqKey) {
      try {
        const gRes = await fetch("https://api.groq.com/openai/v1/models", {
          headers: { Authorization: `Bearer ${groqKey}` },
        });
        groqStatus = gRes.ok ? "Operational" : "Degraded";
      } catch {
        groqStatus = "Offline";
      }
    }

    const hindsightUrl = process.env["HINDSIGHT_API_URL"]?.trim();
    let hindsightStatus: "Operational" | "Degraded" | "Offline" | "Configuration required" =
      "Configuration required";
    if (hindsightUrl) {
      try {
        const hRes = await fetch(hindsightUrl);
        hindsightStatus = hRes.ok ? "Operational" : "Degraded";
      } catch {
        hindsightStatus = "Offline";
      }
    }

    const last24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const aiStats24h = db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN status != 'success' THEN 1 ELSE 0 END) AS failed
         FROM ai_request_logs WHERE created_at >= ?`
      )
      .get(last24h) as { total: number; failed: number };

    const hindsightFailures24h = (
      db
        .prepare(
          "SELECT COUNT(*) AS c FROM hindsight_events WHERE status = 'failed' AND created_at >= ?"
        )
        .get(last24h) as { c: number }
    ).c;

    const services = [
      { name: "Express Backend Server", status: "Operational", detail: "Port 3000 HTTP + /ws" },
      {
        name: "SQLite Persistence Database",
        status: dbHealthy ? "Operational" : "Offline",
        detail: dbHealthy ? "WAL mode active" : "Database check failed",
      },
      {
        name: "Authentication & Session Service",
        status: dbHealthy ? "Operational" : "Offline",
        detail: "HttpOnly SameSite=None + Bearer HMAC/Token DB",
      },
      {
        name: "Google OAuth 2.0 / OIDC",
        status: providers.google.configured ? "Operational" : "Configuration required",
        detail: providers.google.configured
          ? "GOOGLE_CLIENT_ID configured"
          : "Missing GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET",
      },
      {
        name: "GitHub OAuth Login",
        status: providers.github.configured ? "Operational" : "Configuration required",
        detail: providers.github.configured
          ? "GITHUB_CLIENT_ID configured"
          : "Missing GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET",
      },
      {
        name: "GitHub Repository Integration",
        status: providers.githubRepos.configured ? "Operational" : "Configuration required",
        detail: providers.githubRepos.configured
          ? "Repo connection OAuth ready"
          : "Missing GITHUB_APP_CLIENT_ID / GITHUB_APP_CLIENT_SECRET",
      },
      {
        name: "Groq AI Engine",
        status: groqConfigured ? "Operational" : "Configuration required",
        detail: groqConfigured ? "GROQ_API_KEY active" : "Missing GROQ_API_KEY",
      },
      {
        name: "Groq API Connectivity",
        status: groqStatus,
        detail: groqKey ? "Probed Groq /v1/models" : "Missing GROQ_API_KEY",
      },
      {
        name: "External Hindsight Memory Service",
        status: hindsightStatus,
        detail: hindsightUrl
          ? `Probed ${hindsightUrl}`
          : "Missing HINDSIGHT_API_URL (Local telemetry active)",
      },
    ];

    res.json({
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
      websocketClients: getWsClientCount(),
      apiErrorRate24hPct:
        aiStats24h.total > 0
          ? Number((((aiStats24h.failed || 0) / aiStats24h.total) * 100).toFixed(1))
          : null,
      backgroundTaskFailures24h: hindsightFailures24h,
      services,
    });
  });

  // 8. ADMIN AUDIT LOGS (Read-Only Immutable Trail)
  app.get("/api/admin/audit-logs", (req, res) => {
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(10, Number(req.query.limit || 25)));
    const actionFilter = String(req.query.action || "").trim();

    const whereSql = actionFilter ? "WHERE action LIKE ?" : "";
    const params = actionFilter ? [`%${actionFilter}%`] : [];
    const total = (
      db.prepare(`SELECT COUNT(*) AS c FROM admin_audit_logs ${whereSql}`).get(...params) as {
        c: number;
      }
    ).c;

    const logs = db
      .prepare(
        `SELECT * FROM admin_audit_logs ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`
      )
      .all(...params, limit, (page - 1) * limit);

    res.json({
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      logs,
    });
  });

  // 9. AUTHORIZED ADMINISTRATORS MANAGEMENT (Supports 2 verified admin accounts)
  app.get("/api/admin/admins", (_req, res) => {
    const rows = db
      .prepare("SELECT * FROM users WHERE role = 'admin' AND admin_tier IS NOT NULL ORDER BY created_at ASC")
      .all() as unknown as unknown as DbUserRow[];
    res.json({
      admins: rows.map((r) => toSafeUserDTO(r)),
      maxAdmins: 2,
    });
  });

  app.post("/api/admin/admins/secondary", (req, res) => {
    const auth = (req as express.Request & { auth: AuthenticatedContext }).auth;
    if (auth.adminTier !== "Super Admin") {
      return res.status(403).json({
        error: "Only the Super Admin can configure the secondary administrator account.",
      });
    }
    const { email, fullName, password } = req.body as {
      email?: string;
      fullName?: string;
      password?: string;
    };
    const cleanEmail = normalizeEmail(email || "");
    if (!cleanEmail || !isValidEmail(cleanEmail) || cleanEmail === PRIMARY_ADMIN_EMAIL) {
      return res.status(400).json({
        error: "Provide a valid secondary administrator email distinct from the primary admin email.",
      });
    }
    if (!password || password.length < 8) {
      return res.status(400).json({ error: "Secondary admin password must be at least 8 characters." });
    }

    const otherAdmins = db
      .prepare("SELECT id, email FROM users WHERE role = 'admin' AND email != ?")
      .all(PRIMARY_ADMIN_EMAIL) as Array<{ id: string; email: string }>;

    const existing = db.prepare("SELECT * FROM users WHERE email = ?").get(cleanEmail) as unknown as DbUserRow | undefined;
    if (!existing && otherAdmins.length >= 1) {
      return res.status(409).json({
        error: "Maximum of 2 authorized administrator accounts reached. Demote existing secondary admin first.",
      });
    }

    const now = new Date().toISOString();
    const passHash = hashPassword(password);
    if (existing) {
      db.prepare(
        "UPDATE users SET role = 'admin', admin_tier = 'Admin', email_verified = 1, password_hash = ?, full_name = ?, updated_at = ? WHERE id = ?"
      ).run(passHash, (fullName || existing.full_name || "Secondary Admin").slice(0, 80), now, existing.id);
    } else {
      db.prepare(
        `INSERT INTO users (
          id, email, password_hash, email_verified, full_name, avatar_url, github_username,
          skills_json, team_name, developer_role, project_details, role, admin_tier, status,
          primary_provider, created_at, last_login_at, updated_at
        ) VALUES (?, ?, ?, 1, ?, '', '', '[]', 'CODE CATALYST', 'Secondary Admin', 'AUTOPILOT QA', 'admin', 'Admin', 'active', 'email', ?, NULL, ?)`
      ).run(crypto.randomUUID(), cleanEmail, passHash, (fullName || "Secondary Admin").slice(0, 80), now, now);
    }

    recordAuditLog({
      adminEmail: auth.user.email,
      adminRole: auth.adminTier || "Super Admin",
      action: "admin.configure_secondary",
      targetType: "admin",
      targetId: cleanEmail,
      result: "success",
      details: "Provisioned secondary verified administrator account",
      ipAddress: req.ip || "",
    });

    const updated = db.prepare("SELECT * FROM users WHERE email = ?").get(cleanEmail) as unknown as unknown as DbUserRow;
    return res.status(201).json({ admin: toSafeUserDTO(updated) });
  });
}
