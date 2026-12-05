import express from "express";
import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { User } from "../models/User.js";
import { hashApiKey, requireAuth, signUserToken } from "../middleware/auth.js";
import { seedDefaults } from "../utils/seed.js";

const router = express.Router();

router.post("/register", async (req, res, next) => {
  try {
    const { name, email, password } = req.body || {};
    if (!name || !email || !password || password.length < 6) {
      return res.status(400).json({ error: "Name, valid email, and password (>= 6 chars) are required" });
    }
    const existing = await User.findOne({ email: email.toLowerCase() });
    if (existing) {
      return res.status(409).json({ error: "Email already registered" });
    }
    const passwordHash = await bcrypt.hash(password, 10);
    const user = await User.create({ name, email, passwordHash });
    const token = signUserToken(user);
    return res.status(201).json({
      token,
      user: { id: user._id, name: user.name, email: user.email },
    });
  } catch (err) {
    next(err);
  }
});

router.post("/login", async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: "Email and password are required" });
    }
    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      return res.status(401).json({ error: "Invalid email or password" });
    }
    const token = signUserToken(user);
    return res.json({
      token,
      user: { id: user._id, name: user.name, email: user.email },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * One-Click Demo Login for instant viva / local dashboard entry
 */
router.post("/demo", async (_req, res, next) => {
  try {
    const { user } = await seedDefaults();
    const token = signUserToken(user);
    return res.json({
      token,
      user: { id: user._id, name: user.name, email: user.email },
    });
  } catch (err) {
    next(err);
  }
});

router.get("/me", requireAuth, async (req, res, next) => {
  try {
    const user = await User.findById(req.user.sub).select("-passwordHash -apiKeys.keyHash");
    if (!user) return res.status(404).json({ error: "User not found" });
    return res.json({ user });
  } catch (err) {
    next(err);
  }
});

router.get("/api-keys", requireAuth, async (req, res, next) => {
  try {
    const user = await User.findById(req.user.sub).select("apiKeys");
    if (!user) return res.status(404).json({ error: "User not found" });
    const keys = (user.apiKeys || []).map((k) => ({
      _id: k._id,
      label: k.label,
      tokenPrefix: k.tokenPrefix,
      createdAt: k.createdAt,
    }));
    return res.json({ apiKeys: keys });
  } catch (err) {
    next(err);
  }
});

router.post("/api-keys", requireAuth, async (req, res, next) => {
  try {
    const { label = "CI / SDK Key" } = req.body || {};
    const rawKey = `fl_live_${crypto.randomBytes(16).toString("hex")}`;
    const tokenPrefix = rawKey.slice(0, 14);
    const keyHash = hashApiKey(rawKey);

    const user = await User.findById(req.user.sub);
    if (!user) return res.status(404).json({ error: "User not found" });
    user.apiKeys.push({ label: String(label).trim(), tokenPrefix, keyHash });
    await user.save();

    const created = user.apiKeys[user.apiKeys.length - 1];
    return res.status(201).json({
      rawKey,
      apiKey: {
        _id: created._id,
        label: created.label,
        tokenPrefix: created.tokenPrefix,
        createdAt: created.createdAt,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.delete("/api-keys/:keyId", requireAuth, async (req, res, next) => {
  try {
    const user = await User.findById(req.user.sub);
    if (!user) return res.status(404).json({ error: "User not found" });
    user.apiKeys = user.apiKeys.filter((k) => k._id.toString() !== req.params.keyId);
    await user.save();
    return res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

export default router;
