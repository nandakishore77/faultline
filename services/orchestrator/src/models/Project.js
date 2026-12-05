import mongoose from "mongoose";

const endpointSpecSchema = new mongoose.Schema(
  {
    method: { type: String, default: "POST" },
    path: { type: String, required: true },
    summary: { type: String, default: "" },
    sampleBody: { type: mongoose.Schema.Types.Mixed, default: {} },
    defaultProbeType: { type: String, default: "race_burst" },
  },
  { _id: false }
);

const projectSchema = new mongoose.Schema(
  {
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, trim: true },
    baseUrl: { type: String, required: true, trim: true },
    isVerified: { type: Boolean, default: false },
    verifyToken: { type: String, required: true },
    healthScore: { type: Number, default: 100, min: 0, max: 100 },
    endpoints: { type: [endpointSpecSchema], default: [] },
  },
  { timestamps: true }
);

export const Project = mongoose.model("Project", projectSchema);
