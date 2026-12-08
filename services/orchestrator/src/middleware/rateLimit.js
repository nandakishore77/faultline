/**
 * Lightweight in-memory sliding-window rate limiter to protect auth and chaos-launch routes
 * from abuse without requiring Redis in Phase 1/2.
 */
export function createRateLimiter({ windowMs = 60_000, max = 60, message = "Too many requests" } = {}) {
  const hits = new Map();

  return function rateLimitMiddleware(req, res, next) {
    const key = req.ip || req.socket?.remoteAddress || "unknown";
    const now = Date.now();
    const cutoff = now - windowMs;

    const prev = hits.get(key) || [];
    const recent = prev.filter((ts) => ts > cutoff);
    if (recent.length >= max) {
      return res.status(429).json({ error: message });
    }
    recent.push(now);
    hits.set(key, recent);

    if (hits.size > 5000) {
      for (const [k, list] of hits.entries()) {
        if (list.length === 0 || list[list.length - 1] <= cutoff) {
          hits.delete(k);
        }
      }
    }
    return next();
  };
}
