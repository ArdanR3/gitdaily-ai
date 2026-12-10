export const MAX_FAILED_ATTEMPTS = 8;
export const WINDOW_MS = 15 * 60 * 1000;
export const LOCKOUT_MS = 15 * 60 * 1000;

export const GLOBAL_LOGIN_KEY = "__global__";
export const MAX_GLOBAL_FAILED_ATTEMPTS = 30;
export const GLOBAL_LOCKOUT_MS = 15 * 60 * 1000;

export const LOGIN_ATTEMPT_RETENTION_MS = 24 * 60 * 60 * 1000;
export const MAX_LOGIN_ATTEMPT_ROWS = 500;

export interface LoginAttemptRecord {
  failedCount: number;
  windowStart: Date;
  lockedUntil: Date | null;
}

export interface RateLimitPolicy {
  maxAttempts?: number;
  windowMs?: number;
  lockoutMs?: number;
}

const IPV4_REGEX = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const IPV6_CHARS_REGEX = /^[0-9a-f:.]+$/i;

export function normalizeClientIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let candidate = raw.trim();
  if (!candidate || candidate.length > 64) return null;

  // Strip IPv6 brackets and optional port: "[::1]:12345" -> "::1"
  if (candidate.startsWith("[")) {
    const endBracket = candidate.indexOf("]");
    if (endBracket === -1) return null;
    candidate = candidate.slice(1, endBracket).trim();
  } else if (candidate.includes(".") && candidate.includes(":")) {
    // Strip IPv4 port: "1.2.3.4:5678" -> "1.2.3.4", but preserve IPv4-mapped IPv6 like "::ffff:1.2.3.4"
    const colonCount = (candidate.match(/:/g) ?? []).length;
    if (colonCount === 1) {
      candidate = candidate.slice(0, candidate.indexOf(":")).trim();
    }
  }

  // Validate IPv4
  const ipv4Match = IPV4_REGEX.exec(candidate);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map((n) => Number.parseInt(n, 10));
    if (octets.every((n) => n >= 0 && n <= 255)) {
      return octets.join(".");
    }
    return null;
  }

  // Validate IPv6 (must contain at least two colons and valid hex/colon/dot chars)
  if (candidate.includes(":") && IPV6_CHARS_REGEX.test(candidate)) {
    const colonCount = (candidate.match(/:/g) ?? []).length;
    if (colonCount >= 2 && colonCount <= 7) {
      return candidate.toLowerCase().slice(0, 64);
    }
  }

  return null;
}

function extractRightmostValidIp(headerValue: string | null): string | null {
  if (!headerValue) return null;
  const parts = headerValue.split(",");
  for (let i = parts.length - 1; i >= 0; i--) {
    const normalized = normalizeClientIp(parts[i]);
    if (normalized) return normalized;
  }
  return null;
}

/**
 * Extracts client IP while preventing left-most X-Forwarded-For spoofing.
 * Prioritizes headers set directly by trusted reverse proxies (Vercel, Cloudflare),
 * then falls back to the rightmost valid IP in X-Forwarded-For.
 */
export function extractClientIp(headers: Pick<Headers, "get">): string {
  const vercelIp = extractRightmostValidIp(headers.get("x-vercel-forwarded-for"));
  if (vercelIp) return vercelIp;

  const cfIp = normalizeClientIp(headers.get("cf-connecting-ip"));
  if (cfIp) return cfIp;

  const realIp = normalizeClientIp(headers.get("x-real-ip"));
  if (realIp) return realIp;

  const forwardedRightmost = extractRightmostValidIp(headers.get("x-forwarded-for"));
  if (forwardedRightmost) return forwardedRightmost;

  return "unknown";
}

export function evaluateLoginLockout(
  record: LoginAttemptRecord | null,
  now: Date
): { locked: false } | { locked: true; retryAfterSec: number } {
  if (record?.lockedUntil && record.lockedUntil > now) {
    const retryAfterSec = Math.max(1, Math.ceil((record.lockedUntil.getTime() - now.getTime()) / 1000));
    return { locked: true, retryAfterSec };
  }
  return { locked: false };
}

export function computeNextFailedAttempt(
  record: LoginAttemptRecord | null,
  now: Date,
  policy: RateLimitPolicy = {}
): { failedCount: number; windowStart: Date; lockedUntil: Date | null } {
  const maxAttempts = policy.maxAttempts ?? MAX_FAILED_ATTEMPTS;
  const windowMs = policy.windowMs ?? WINDOW_MS;
  const lockoutMs = policy.lockoutMs ?? LOCKOUT_MS;

  const windowExpired = !record || now.getTime() - record.windowStart.getTime() > windowMs;
  const failedCount = windowExpired ? 1 : record.failedCount + 1;
  const lockedUntil = failedCount >= maxAttempts ? new Date(now.getTime() + lockoutMs) : null;
  return {
    failedCount,
    windowStart: windowExpired ? now : record.windowStart,
    lockedUntil,
  };
}
