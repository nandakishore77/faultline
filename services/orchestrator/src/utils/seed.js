import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { User } from "../models/User.js";
import { Project } from "../models/Project.js";
import { GoldenTrace } from "../models/GoldenTrace.js";
import { hashApiKey } from "../middleware/auth.js";
import { normalizeServiceUrl } from "./urls.js";

export const DEMO_RAW_API_KEY = "fl_live_demo_9a2c3b4d5e6f7a8b";

export async function seedDefaults() {
  let user = await User.findOne({ email: "nanda@faultline.dev" });
  const demoKeyHash = hashApiKey(DEMO_RAW_API_KEY);

  if (!user) {
    const passwordHash = await bcrypt.hash("faultline123", 10);
    user = await User.create({
      name: "Nanda Kishore",
      email: "nanda@faultline.dev",
      passwordHash,
      apiKeys: [
        {
          label: "Local Dev CLI",
          tokenPrefix: DEMO_RAW_API_KEY.slice(0, 14),
          keyHash: demoKeyHash,
        },
      ],
    });
  } else if (user.apiKeys.length > 0 && !user.apiKeys[0].keyHash) {
    user.apiKeys[0].keyHash = demoKeyHash;
    user.apiKeys[0].tokenPrefix = DEMO_RAW_API_KEY.slice(0, 14);
    await user.save();
  }

  const sandboxOrigin = normalizeServiceUrl(
    process.env.SANDBOX_PUBLIC_URL,
    "http://localhost:5050"
  );
  const sandboxApiBase = `${sandboxOrigin}/api`;

  let project = await Project.findOne({ ownerId: user._id, name: "MiniWallet-Backend-API" });
  if (!project) {
    project = await Project.create({
      ownerId: user._id,
      name: "MiniWallet-Backend-API",
      baseUrl: sandboxApiBase,
      isVerified: true,
      verifyToken: `fl-verify-${crypto.randomBytes(6).toString("hex")}`,
      healthScore: 100,
      endpoints: [
        {
          method: "POST",
          path: "/wallet/transfer",
          summary: "Transfer funds between wallets",
          defaultProbeType: "race_burst",
          sampleBody: { fromUser: "nanda_01", toUser: "merchant_99", amount: 500 },
        },
        {
          method: "POST",
          path: "/orders/create",
          summary: "Create order with item & quantity",
          defaultProbeType: "payload_fuzzer",
          sampleBody: { item: "mechanical-keyboard", qty: 1, price: 2499 },
        },
        {
          method: "POST",
          path: "/coupons/claim",
          summary: "Claim one-time promo coupon",
          defaultProbeType: "race_burst",
          sampleBody: { userId: "nanda_01", couponCode: "WELCOME50" },
        },
        {
          method: "GET",
          path: "/users/profile",
          summary: "Fetch authenticated user profile",
          defaultProbeType: "jwt_expiry",
          sampleBody: {},
        },
      ],
    });
  }

  const existingGolden = await GoldenTrace.findOne({ projectId: project._id });
  const expectedSchema = {
    user_name: "string",
    totalAmount: "number",
    currency: "string",
    meta: { branch: "string" },
  };
  const sampleResponse = {
    user_name: "Nanda",
    totalAmount: 500,
    currency: "INR",
    meta: { branch: "main-v1.4" },
  };

  if (!existingGolden) {
    await GoldenTrace.create({
      projectId: project._id,
      flowName: "Checkout Golden Flow",
      method: "GET",
      endpoint: "/api/user/checkout",
      targetUrl: `${sandboxOrigin}/api/user/checkout`,
      expectedSchema,
      sampleResponse,
      lastReplayStatus: "PASS",
      driftReport: { drifts: [] },
    });
  } else if (!existingGolden.expectedSchema || Object.keys(existingGolden.expectedSchema).length === 0) {
    existingGolden.method = "GET";
    existingGolden.endpoint = "/api/user/checkout";
    existingGolden.targetUrl = `${sandboxOrigin}/api/user/checkout`;
    existingGolden.expectedSchema = expectedSchema;
    existingGolden.sampleResponse = sampleResponse;
    await existingGolden.save();
  }

  return { user, project };
}
