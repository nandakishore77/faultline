import mongoose from "mongoose";

const workflowStepResultSchema = new mongoose.Schema(
  {
    stepIndex: Number,
    name: String,
    method: String,
    url: String,
    faultInjection: String,
    startMs: Number,
    endMs: Number,
    durationMs: Number,
    statusCode: Number,
    burstSuccessCount: Number,
    burstTotal: Number,
    responseBody: mongoose.Schema.Types.Mixed,
    error: String,
  },
  { _id: false }
);

const workflowRunSchema = new mongoose.Schema(
  {
    runCode: { type: String, required: true },
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: "Project", required: true, index: true },
    name: { type: String, required: true },
    status: { type: String, enum: ["PASS", "FAIL", "WARN", "RUNNING"], default: "RUNNING" },
    partialCommitRisk: { type: Boolean, default: false },
    raceLeaks: { type: Number, default: 0 },
    totalDurationMs: { type: Number, default: 0 },
    diagnosis: { type: String, default: "" },
    steps: { type: [workflowStepResultSchema], default: [] },
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      index: { expireAfterSeconds: 0 },
    },
  },
  { timestamps: true }
);

export const WorkflowRun = mongoose.model("WorkflowRun", workflowRunSchema);
