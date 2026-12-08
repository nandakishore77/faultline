import express from "express";
import cors from "cors";
import { state, resetSandboxState, getPublicState, delay } from "./store.js";

const app = express();
const PORT = Number(process.env.PORT || process.env.SANDBOX_PORT || 5050);

app.use(cors());
app.use(express.json({ limit: "1mb" }));

/**
 * Simple in-process async mutex queue used ONLY in Hardened Mode
 * to emulate MongoDB atomic conditional updates ($gte + $inc).
 */
let hardenedLock = Promise.resolve();
function withAtomicLock(fn) {
  const next = hardenedLock.then(fn, fn);
  hardenedLock = next.catch(() => {});
  return next;
}

app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    service: "miniwallet-sandbox",
    mode: state.mode,
    balance: state.wallets.nanda_01,
  });
});

app.get("/api/sandbox/state", (_req, res) => {
  res.json(getPublicState());
});

app.post("/api/sandbox/mode", (req, res) => {
  const { mode } = req.body || {};
  if (mode !== "vulnerable" && mode !== "hardened") {
    return res.status(400).json({ error: "mode must be 'vulnerable' or 'hardened'" });
  }
  state.mode = mode;
  res.json({ ok: true, ...getPublicState() });
});

app.post("/api/sandbox/reset", (_req, res) => {
  const snapshot = resetSandboxState({ preserveMode: true });
  res.json({ ok: true, ...snapshot });
});

/**
 * Endpoint 1: POST /api/wallet/transfer
 * Vulnerable mode: non-atomic read-check-delay-write (classic TOCTOU double-spend).
 * Hardened mode: strict input checks + Idempotency-Key deduplication + atomic conditional debit.
 */
app.post("/api/wallet/transfer", async (req, res, next) => {
  try {
    const { fromUser = "nanda_01", toUser = "merchant_99", amount } = req.body || {};
    const idempotencyKey = req.header("Idempotency-Key");

    if (state.mode === "vulnerable") {
      // Simulate async DB read latency creating the TOCTOU danger window
      const currentBalance = state.wallets[fromUser];
      if (currentBalance === undefined) {
        return res.status(404).json({ error: "Sender wallet not found" });
      }
      await delay(50);

      if (currentBalance < amount) {
        return res.status(400).json({
          error: "Insufficient Funds",
          balance: state.wallets[fromUser],
        });
      }

      // Non-atomic write back using stale read!
      state.wallets[fromUser] = state.wallets[fromUser] - Number(amount);
      state.wallets[toUser] = (state.wallets[toUser] || 0) + Number(amount);
      const tx = {
        id: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        fromUser,
        toUser,
        amount: Number(amount),
        balAfter: state.wallets[fromUser],
        mode: "vulnerable",
        ts: new Date().toISOString(),
      };
      state.transactions.push(tx);

      return res.status(200).json({
        tx: "success",
        txId: tx.id,
        balAfter: state.wallets[fromUser],
      });
    }

    // HARDENED MODE
    if (
      typeof fromUser !== "string" ||
      typeof toUser !== "string" ||
      !fromUser.trim() ||
      !toUser.trim() ||
      typeof amount !== "number" ||
      !Number.isFinite(amount) ||
      amount <= 0
    ) {
      return res.status(400).json({
        error: "Validation failed: fromUser, toUser must be strings and amount must be a positive number",
      });
    }

    if (idempotencyKey && state.idempotencyCache.has(`transfer:${idempotencyKey}`)) {
      const cached = state.idempotencyCache.get(`transfer:${idempotencyKey}`);
      return res.status(cached.status).json({
        ...cached.body,
        idempotentReplay: true,
      });
    }

    const result = await withAtomicLock(async () => {
      if (idempotencyKey && state.idempotencyCache.has(`transfer:${idempotencyKey}`)) {
        const cached = state.idempotencyCache.get(`transfer:${idempotencyKey}`);
        return { status: cached.status, body: { ...cached.body, idempotentReplay: true } };
      }

      const currentBalance = state.wallets[fromUser];
      if (currentBalance === undefined) {
        return { status: 404, body: { error: "Sender wallet not found" } };
      }

      await delay(12);

      if (currentBalance < amount) {
        return {
          status: 400,
          body: { error: "Insufficient Funds", balance: currentBalance },
        };
      }

      state.wallets[fromUser] = currentBalance - amount;
      state.wallets[toUser] = (state.wallets[toUser] || 0) + amount;

      const tx = {
        id: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        fromUser,
        toUser,
        amount,
        balAfter: state.wallets[fromUser],
        mode: "hardened",
        ts: new Date().toISOString(),
      };
      state.transactions.push(tx);

      const response = {
        status: 200,
        body: {
          tx: "success",
          txId: tx.id,
          balAfter: state.wallets[fromUser],
        },
      };
      if (idempotencyKey) {
        state.idempotencyCache.set(`transfer:${idempotencyKey}`, response);
      }
      return response;
    });

    return res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});

/**
 * Endpoint 2: POST /api/orders/create
 * Vulnerable mode: blindly calls .toUpperCase() / .toFixed() causing unhandled 500 crashes on null or wrong types.
 * Hardened mode: strict payload validation returning clean 400 responses.
 */
app.post("/api/orders/create", (req, res, next) => {
  try {
    const { item, qty, price } = req.body || {};

    if (state.mode === "vulnerable") {
      // Deliberately unsafe property access to trigger real 500 crashes under edge fuzzing
      const normalizedItem = item.trim().toUpperCase();
      const formattedPrice = price.toFixed(2);
      const count = Number(qty);
      const order = {
        id: `ord_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        item: normalizedItem,
        qty: count,
        total: Number((Number(formattedPrice) * count).toFixed(2)),
        ts: new Date().toISOString(),
      };
      state.orders.push(order);
      return res.status(201).json({ order });
    }

    // HARDENED MODE
    if (typeof item !== "string" || !item.trim() || item.length > 120) {
      return res.status(400).json({ error: "Invalid 'item': expected non-empty string (<= 120 chars)" });
    }
    if (typeof qty !== "number" || !Number.isInteger(qty) || qty < 1 || qty > 1000) {
      return res.status(400).json({ error: "Invalid 'qty': expected integer between 1 and 1000" });
    }
    if (typeof price !== "number" || !Number.isFinite(price) || price <= 0 || price > 1000000) {
      return res.status(400).json({ error: "Invalid 'price': expected positive finite number" });
    }

    const order = {
      id: `ord_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      item: item.trim().toUpperCase(),
      qty,
      total: Number((price * qty).toFixed(2)),
      ts: new Date().toISOString(),
    };
    state.orders.push(order);
    return res.status(201).json({ order });
  } catch (err) {
    next(err);
  }
});

/**
 * Endpoint 3: POST /api/coupons/claim
 * Vulnerable mode: TOCTOU race allows claiming WELCOME50 multiple times concurrently.
 * Hardened mode: atomic single-claim guard returning 409 Conflict after first claim.
 */
app.post("/api/coupons/claim", async (req, res, next) => {
  try {
    const { userId = "nanda_01", couponCode = "WELCOME50" } = req.body || {};

    if (state.mode === "vulnerable") {
      const coupon = state.coupons[couponCode];
      if (!coupon) {
        return res.status(404).json({ error: "Coupon not found" });
      }
      const alreadyUsed = coupon.claimedBy.length >= coupon.maxClaims;
      await delay(50);
      if (alreadyUsed) {
        return res.status(409).json({ error: "Coupon already claimed" });
      }
      coupon.claimedBy.push(userId);
      state.wallets[userId] = (state.wallets[userId] || 0) + coupon.discount;
      return res.status(200).json({
        claimed: true,
        couponCode,
        credited: coupon.discount,
        newBalance: state.wallets[userId],
        totalClaims: coupon.claimedBy.length,
      });
    }

    // HARDENED MODE
    if (typeof userId !== "string" || !userId.trim() || typeof couponCode !== "string") {
      return res.status(400).json({ error: "Invalid userId or couponCode" });
    }

    const result = await withAtomicLock(async () => {
      const coupon = state.coupons[couponCode];
      if (!coupon) {
        return { status: 404, body: { error: "Coupon not found" } };
      }
      await delay(10);
      if (coupon.claimedBy.length >= coupon.maxClaims) {
        return { status: 409, body: { error: "Coupon already claimed" } };
      }
      coupon.claimedBy.push(userId);
      state.wallets[userId] = (state.wallets[userId] || 0) + coupon.discount;
      return {
        status: 200,
        body: {
          claimed: true,
          couponCode,
          credited: coupon.discount,
          newBalance: state.wallets[userId],
          totalClaims: coupon.claimedBy.length,
        },
      };
    });

    return res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});

/**
 * Endpoint 4: GET /api/users/profile
 * Protected route used to verify JWT / Bearer auth handling.
 */
app.get("/api/users/profile", (req, res) => {
  const auth = req.header("Authorization") || "";
  if (!auth.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Missing Bearer token" });
  }
  const token = auth.slice("Bearer ".length).trim();
  if (!token || token === "expired" || token.includes("expired") || token.includes("tampered")) {
    return res.status(401).json({ error: "Invalid or expired JWT token" });
  }

  // Check real JWT exp claim if a 3-part JWT is passed
  const parts = token.split(".");
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
      if (payload.exp && payload.exp * 1000 < Date.now()) {
        return res.status(401).json({ error: "Token expired" });
      }
      if (parts[2] === "tampered" || parts[2] === "bad_sig") {
        return res.status(401).json({ error: "Invalid signature" });
      }
    } catch {
      return res.status(401).json({ error: "Malformed JWT token" });
    }
  } else if (token !== "demo-valid-token") {
    return res.status(401).json({ error: "Unauthorized token" });
  }

  return res.status(200).json({
    userId: "nanda_01",
    name: "Nanda Kishore",
    role: "pro",
    balance: state.wallets.nanda_01,
  });
});

/**
 * Endpoint 5 (Phase 2 TraceReplay target): GET /api/user/checkout
 * Lets you flip between v1.4 (Golden contract) and v2-drift (renamed field + type flip).
 */
app.post("/api/sandbox/drift-mode", (req, res) => {
  const { schemaMode } = req.body || {};
  if (schemaMode !== "v1.4" && schemaMode !== "v2-drift") {
    return res.status(400).json({ error: "schemaMode must be 'v1.4' or 'v2-drift'" });
  }
  state.checkoutSchemaMode = schemaMode;
  return res.json({ ok: true, checkoutSchemaMode: state.checkoutSchemaMode });
});

app.get("/api/user/checkout", (_req, res) => {
  if (state.checkoutSchemaMode === "v2-drift") {
    return res.status(200).json({
      username: "Nanda",
      totalAmount: "500",
      currency: "INR",
      meta: { branch: "feature/checkout-refactor" },
    });
  }
  return res.status(200).json({
    user_name: "Nanda",
    totalAmount: 500,
    currency: "INR",
    meta: { branch: "main-v1.4" },
  });
});

/**
 * OpenAPI 3.0 Spec for One-Click OpenAPI Import testing
 */
app.get("/openapi.json", (_req, res) => {
  res.json({
    openapi: "3.0.3",
    info: {
      title: "MiniWallet Target API (FaultLine Sandbox)",
      version: "1.0.0",
    },
    servers: [{ url: `http://localhost:${PORT}/api` }],
    paths: {
      "/wallet/transfer": {
        post: {
          summary: "Transfer funds between wallets",
          "x-faultline-probe": "race_burst",
          requestBody: {
            content: {
              "application/json": {
                example: { fromUser: "nanda_01", toUser: "merchant_99", amount: 500 },
              },
            },
          },
        },
      },
      "/orders/create": {
        post: {
          summary: "Create a new order",
          "x-faultline-probe": "payload_fuzzer",
          requestBody: {
            content: {
              "application/json": {
                example: { item: "mechanical-keyboard", qty: 1, price: 2499 },
              },
            },
          },
        },
      },
      "/coupons/claim": {
        post: {
          summary: "Claim one-time promo coupon",
          "x-faultline-probe": "race_burst",
          requestBody: {
            content: {
              "application/json": {
                example: { userId: "nanda_01", couponCode: "WELCOME50" },
              },
            },
          },
        },
      },
      "/users/profile": {
        get: {
          summary: "Fetch authenticated user profile",
          "x-faultline-probe": "jwt_expiry",
        },
      },
    },
  });
});

// Intentionally returns 500 stack info in vulnerable mode to mimic unhardened production leaks
app.use((err, _req, res, _next) => {
  if (state.mode === "vulnerable") {
    return res.status(500).json({
      error: "Internal Server Error",
      message: err.message,
      stack: err.stack?.split("\n").slice(0, 3),
    });
  }
  return res.status(500).json({ error: "Internal Server Error" });
});

const HOST = process.env.HOST || "127.0.0.1";
app.listen(PORT, HOST, () => {
  console.log(`MiniWallet Demo Sandbox listening on http://${HOST}:${PORT} (mode=${state.mode})`);
});
