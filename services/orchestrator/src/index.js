import "dotenv/config";
import http from "node:http";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import mongoose from "mongoose";
import { Server as SocketIOServer } from "socket.io";

import authRoutes from "./routes/auth.js";
import projectRoutes from "./routes/projects.js";
import runRoutes from "./routes/runs.js";
import goldenTraceRoutes from "./routes/goldenTraces.js";
import ciRoutes from "./routes/ci.js";
import workflowRoutes from "./routes/workflows.js";
import analyticsRoutes from "./routes/analytics.js";
import reportRoutes from "./routes/reports.js";
import { seedDefaults } from "./utils/seed.js";
import { assertProductionSecrets } from "./middleware/auth.js";
import { createRateLimiter } from "./middleware/rateLimit.js";
import { initChaosQueue } from "./queue/chaosQueue.js";

const PORT = Number(process.env.PORT || 5000);
const HOST = process.env.HOST || "127.0.0.1";
const MONGODB_URI = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/faultline";
const RAW_ORIGINS = process.env.CLIENT_ORIGIN || "http://localhost:5173";
const ALLOWED_ORIGINS = [
  ...new Set([
    ...RAW_ORIGINS.split(",")
      .map((o) => o.trim().replace(/\/+$/, ""))
      .filter(Boolean),
    "http://localhost:5173",
    "http://127.0.0.1:5173",
  ]),
];
const INTERNAL_SHARED_SECRET = process.env.INTERNAL_SHARED_SECRET || "faultline_internal_secret";

const app = express();
const server = http.createServer(app);
const io = new SocketIOServer(server, {
  cors: {
    origin: ALLOWED_ORIGINS,
    methods: ["GET", "POST"],
  },
});

app.set("io", io);

app.use(helmet({ crossOriginResourcePolicy: false }));
app.use(
  cors({
    origin: ALLOWED_ORIGINS,
    credentials: true,
  })
);
app.use(express.json({ limit: "2mb" }));

const authLimiter = createRateLimiter({ windowMs: 60_000, max: 40, message: "Too many auth attempts" });
const probeLimiter = createRateLimiter({ windowMs: 60_000, max: 30, message: "Chaos probe rate limit exceeded" });

app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    service: "faultline-orchestrator",
    mongoConnected: mongoose.connection.readyState === 1,
  });
});

/**
 * Internal telemetry webhook called by Python FastAPI Chaos Engine
 * and relayed live to connected React clients via Socket.io.
 */
app.post("/api/internal/telemetry", (req, res) => {
  const secret = req.header("x-internal-secret");
  if (secret && secret !== INTERNAL_SHARED_SECRET) {
    return res.status(403).json({ error: "Invalid internal secret" });
  }
  const event = req.body || {};
  io.emit("probe:log", event);
  return res.json({ ok: true });
});

app.use("/api/auth", authLimiter, authRoutes);
app.use("/api/projects", projectRoutes);
app.use("/api/runs/launch", probeLimiter);
app.use("/api/runs", runRoutes);
app.use("/api/golden-traces", goldenTraceRoutes);
app.use("/api/ci", ciRoutes);
app.use("/api/workflows", workflowRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/reports", reportRoutes);

app.use((err, _req, res, _next) => {
  console.error("[Orchestrator Error]", err);
  res.status(500).json({ error: err.message || "Internal server error" });
});

io.on("connection", (socket) => {
  socket.emit("probe:log", {
    runId: "system",
    ts: new Date().toTimeString().split(" ")[0],
    level: "info",
    message: "Socket.io telemetry stream connected (Python FastAPI -> Express -> React)",
  });
});

async function start() {
  assertProductionSecrets();
  try {
    await mongoose.connect(MONGODB_URI);
    console.log(`Connected to MongoDB at ${MONGODB_URI}`);
    await seedDefaults();
    console.log("Seeded default user, MiniWallet project, and GoldenTrace preview");
  } catch (err) {
    console.error("MongoDB connection failed:", err.message);
    process.exit(1);
  }

  const queueInfo = initChaosQueue(io);
  console.log(`Chaos job queue initialized (mode=${queueInfo.mode})`);

  server.listen(PORT, HOST, () => {
    console.log(`FaultLine Orchestrator listening on http://${HOST}:${PORT}`);
  });
}

start();
