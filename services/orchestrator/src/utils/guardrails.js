import dns from "node:dns/promises";
import net from "node:net";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

function isPrivateOrMetadataIp(ip) {
  if (!ip) return true;
  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map(Number);
    const [a, b] = parts;
    // Block 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16 (AWS/GCP metadata), 0.0.0.0/8
    if (a === 10 || a === 0) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true;
    if (a === 127) return true;
  }
  if (net.isIPv6(ip)) {
    const norm = ip.toLowerCase();
    if (norm === "::1" || norm.startsWith("fe80:") || norm.startsWith("fc") || norm.startsWith("fd")) {
      return true;
    }
  }
  return false;
}

export function isLocalhostUrl(rawUrl) {
  const parsed = new URL(rawUrl);
  return LOCAL_HOSTS.has(parsed.hostname.toLowerCase());
}

/**
 * Enforces SSRF & anti-DDoS guardrails:
 * 1. Only http/https URLs permitted.
 * 2. Localhost/127.0.0.1 permitted for safe local dev + built-in Demo Sandbox.
 * 3. Private network & cloud metadata IPs blocked for external URLs.
 * 4. External domains must have passed `.well-known/faultline-verify.txt` ownership check.
 * 5. Concurrency capped at 50 threads per run.
 */
export async function validateChaosTarget({ targetUrl, project, concurrency }) {
  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return { allowed: false, reason: "Invalid target URL format" };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { allowed: false, reason: "Only http:// and https:// targets are supported" };
  }

  const host = parsed.hostname.toLowerCase();
  if (host === "metadata.google.internal" || host === "169.254.169.254") {
    return { allowed: false, reason: "SSRF Guardrail: Cloud metadata endpoints are strictly blocked" };
  }

  const cappedConcurrency = Math.min(Math.max(Number(concurrency) || 15, 1), 50);

  if (LOCAL_HOSTS.has(host)) {
    return { allowed: true, isLocal: true, cappedConcurrency };
  }

  if (net.isIP(host) && isPrivateOrMetadataIp(host)) {
    return { allowed: false, reason: "SSRF Guardrail: Private/internal IP ranges are blocked" };
  }

  try {
    const resolved = await dns.lookup(host, { all: true });
    if (resolved.some((entry) => isPrivateOrMetadataIp(entry.address))) {
      return {
        allowed: false,
        reason: "SSRF Guardrail: Target domain resolves to a private or metadata IP",
      };
    }
  } catch {
    return { allowed: false, reason: `DNS resolution failed for ${host}` };
  }

  const projectOrigin = new URL(project.baseUrl).origin;
  if (!project.isVerified || parsed.origin !== projectOrigin) {
    return {
      allowed: false,
      reason:
        "Domain Verification Required: Host your token at /.well-known/faultline-verify.txt and verify ownership first",
    };
  }

  return { allowed: true, isLocal: false, cappedConcurrency };
}
