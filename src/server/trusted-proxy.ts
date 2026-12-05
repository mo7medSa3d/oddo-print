import { createHash, timingSafeEqual } from "node:crypto";
import { runtimeSecret } from "../lib/runtime-secret";
import { trustProxyEnabled } from "../lib/trust-proxy-config";

function configuredProxySecret(): string | null {
  const value = runtimeSecret("TRUST_PROXY_SECRET")?.trim();
  return value && value.length >= 32 ? value : null;
}

function safeEqual(left: string, right: string): boolean {
  // Hash both inputs to fixed-length SHA-256 digests before comparing,
  // so no code path branches on secret length (matching agent-auth.ts).
  const digestA = createHash("sha256").update(left, "utf8").digest();
  const digestB = createHash("sha256").update(right, "utf8").digest();
  return timingSafeEqual(digestA, digestB);
}

export { trustProxyEnabled } from "../lib/trust-proxy-config";


export function isTrustedProxyRequest(
  req: Request | { headers: Headers | Record<string, string | string[] | undefined> },
): boolean {
  if (!trustProxyEnabled()) return true;
  const secret = configuredProxySecret();
  if (!secret) return false;
  const headers = req.headers;
  if (typeof (headers as Headers).get === "function") {
    const raw = (headers as Headers).get("x-gateway-proxy-token")?.trim() ?? "";
    if (!raw || raw.includes(",")) return false;
    return safeEqual(raw, secret);
  }
  return isTrustedProxyUpgrade(headers as Record<string, string | string[] | undefined>);
}

export function isTrustedProxyUpgrade(headers: Record<string, string | string[] | undefined>): boolean {
  if (!trustProxyEnabled()) return true;
  const secret = configuredProxySecret();
  if (!secret) return false;
  const raw = headers["x-gateway-proxy-token"];
  if (Array.isArray(raw)) return false;
  const supplied = (raw ?? "").trim();
  if (!supplied || supplied.includes(",")) return false;
  return safeEqual(supplied, secret);
}
