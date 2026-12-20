import express from "express";
import healthRoutes from "./routes/health.routes.js";
import aiRoutes from "./routes/ai.routes.js";
import memoryRoutes from "./routes/memory.routes.js";
import { applySecurityHeaders } from "./security/security-headers.js";

const app = express();

app.set("trust proxy", 1);
app.use((req, res, next) => {
  applySecurityHeaders(res, process.env.NODE_ENV === "production" && req.secure);
  next();
});
app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));

app.get("/", (_req, res) => {
  res.json({ name: "AUTOPILOT QA API", status: "running" });
});

app.use("/api/health", healthRoutes);
app.use("/api/ai", aiRoutes);
app.use("/api/memory", memoryRoutes);

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.path}`
  });
});

app.use((err, _req, res, _next) => {
  console.error("Unhandled API error:", err);
  res.status(err.status || 500).json({
    success: false,
    message: process.env.NODE_ENV === "production"
      ? "Internal server error"
      : err.message || "Internal server error"
  });
});

export default app;
