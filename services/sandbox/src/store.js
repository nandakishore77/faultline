/**
 * In-memory ledger & state store for the built-in MiniWallet Demo Sandbox.
 * Deliberately models non-atomic read-then-write vs. atomic hardened mutations
 * so FaultLine can demonstrate real TOCTOU race conditions in 2 seconds.
 */

export function createInitialState() {
  return {
    mode: "vulnerable",
    checkoutSchemaMode: "v1.4",
    wallets: {
      nanda_01: 500,
      merchant_99: 0,
    },
    coupons: {
      WELCOME50: {
        code: "WELCOME50",
        discount: 50,
        maxClaims: 1,
        claimedBy: [],
      },
    },
    orders: [],
    transactions: [],
    idempotencyCache: new Map(),
  };
}

export const state = createInitialState();

export function resetSandboxState({ preserveMode = true } = {}) {
  const currentMode = state.mode;
  const fresh = createInitialState();
  state.wallets = fresh.wallets;
  state.coupons = fresh.coupons;
  state.orders = [];
  state.transactions = [];
  state.idempotencyCache = new Map();
  state.mode = preserveMode ? currentMode : "vulnerable";
  return getPublicState();
}

export function getPublicState() {
  return {
    mode: state.mode,
    checkoutSchemaMode: state.checkoutSchemaMode,
    wallets: { ...state.wallets },
    coupons: {
      WELCOME50: {
        ...state.coupons.WELCOME50,
        claimedBy: [...state.coupons.WELCOME50.claimedBy],
      },
    },
    ordersCount: state.orders.length,
    recentOrders: state.orders.slice(-10).reverse(),
    transactionsCount: state.transactions.length,
    recentTransactions: state.transactions.slice(-15).reverse(),
    idempotencyKeysCount: state.idempotencyCache.size,
  };
}

export const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
