/**
 * Normalizes service URLs from local .env or Render `fromService` (host / hostport).
 */
export function normalizeServiceUrl(raw, fallback) {
  const val = (raw || fallback || "").trim().replace(/\/+$/, "");
  if (!val) return "";
  if (val.startsWith("http://") || val.startsWith("https://")) return val;
  if (val.includes(".onrender.com")) return `https://${val}`;
  return `http://${val}`;
}
