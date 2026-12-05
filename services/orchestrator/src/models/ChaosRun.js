import mongoose from "mongoose";

const traceItemSchema = new mongoose.Schema(
  {
    requestIndex: Number,
    label: String,
    startMs: Number,
    endMs: Number,
    durationMs: Number,
    statusCode: Number,
    slippedOverlap: Boolean,
    headers: mongoose.Schema.Types.Mixed,
    requestBody: mongoose.Schema.Types.Mixed,
    responseBody: mongoose.Schema.Types.Mixed,
    error: String,
  },
  { _id: false }
);

const fixPatternSchema = new mongoose.Schema(
  {
    title: String,
    summary: String,
    snippet: String,
  },
  { _id: false }
);

const chaosRunSchema = new mongoose.Schema(
  {
    runCode: { type: String, required: true },
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: "Project", required: true, index: true },
    method: { type: String, default: "POST" },
    endpoint: { type: String, required: true },
    targetUrl: { type: String, required: true },
    probeType: {
      type: String,
      enum: ["race_burst", "payload_fuzzer", "jwt_expiry", "retry_storm"],
      required: true,
    },
    concurrency: { type: Number, default: 15 },
    expectedRule: { type: String, default: "max_one_success" },
    status: { type: String, enum: ["PASS", "FAIL", "WARN", "RUNNING"], default: "RUNNING" },
    severity: { type: String, enum: ["CRITICAL", "HIGH", "MEDIUM", "OK"], default: "OK" },
    summaryMetrics: { type: mongoose.Schema.Types.Mixed, default: {} },
    requestTraces: { type: [traceItemSchema], default: [] },
    expectedVsActual: { type: mongoose.Schema.Types.Mixed, default: {} },
    diagnosis: { type: String, default: "" },
    fixPatterns: { type: [fixPatternSchema], default: [] },
    // MongoDB TTL Index: automatically expires old trace runs after 30 days
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      index: { expireAfterSeconds: 0 },
    },
  },
  { timestamps: true }
);

export const ChaosRun = mongoose.model("ChaosRun", chaosRunSchema);
