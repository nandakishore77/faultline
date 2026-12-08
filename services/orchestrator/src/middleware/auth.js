import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { User } from "../models/User.js";

const DEV_FALLBACK_SECRET = "faultline_dev_secret_change_in_prod";
const JWT_SECRET = process.env.JWT_SECRET || DEV_FALLBACK_SECRET;

export function assertProductionSecrets() {
  if (process.env.NODE_ENV === "production" && JWT_SECRET === DEV_FALLBACK_SECRET) {
    throw new Error("FATAL: JWT_SECRET must be explicitly configured in production");
  }
}

export function hashApiKey(rawKey) {
  return crypto.createHash("sha256").update(String(rawKey)).digest("hex");
}

export function signUserToken(user) {
  return jwt.sign(
    { sub: user._id.toString(), email: user.email, name: user.name },
    JWT_SECRET,
    { expiresIn: "7d" }
  );
}

export async function requireAuth(req, res, next) {
  const apiKey = req.header("x-api-key");
  if (apiKey) {
    try {
      const keyHash = hashApiKey(apiKey.trim());
      const user = await User.findOne({ "apiKeys.keyHash": keyHash }).select("_id email name");
      if (!user) {
        return res.status(401).json({ error: "Invalid FaultLine API Key" });
      }
      req.user = {
        sub: user._id.toString(),
        email: user.email,
        name: user.name,
        authType: "api_key",
      };
      return next();
    } catch (err) {
      return next(err);
    }
  }

  const header = req.header("Authorization") || "";
  if (!header.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Missing Bearer token or x-api-key" });
  }
  const token = header.slice("Bearer ".length).trim();
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = { ...payload, authType: "jwt" };
    return next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired session token" });
  }
}
