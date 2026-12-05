import mongoose from "mongoose";

const goldenTraceSchema = new mongoose.Schema(
  {
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: "Project", required: true, index: true },
    flowName: { type: String, required: true },
    method: { type: String, default: "GET" },
    endpoint: { type: String, required: true },
    targetUrl: { type: String, default: "" },
    requestHeaders: { type: mongoose.Schema.Types.Mixed, default: {} },
    requestBody: { type: mongoose.Schema.Types.Mixed, default: {} },
    expectedSchema: { type: mongoose.Schema.Types.Mixed, default: {} },
    sampleResponse: { type: mongoose.Schema.Types.Mixed, default: {} },
    steps: { type: [mongoose.Schema.Types.Mixed], default: [] },
    lastReplayStatus: { type: String, enum: ["PASS", "DRIFT", "ERROR"], default: "PASS" },
    lastReplayedAt: { type: Date },
    driftReport: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

export const GoldenTrace = mongoose.model("GoldenTrace", goldenTraceSchema);
