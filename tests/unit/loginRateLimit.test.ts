import { describe, expect, it } from "vitest";
import {
  computeNextFailedAttempt,
  evaluateLoginLockout,
  extractClientIp,
  GLOBAL_LOCKOUT_MS,
  LOCKOUT_MS,
  MAX_FAILED_ATTEMPTS,
  MAX_GLOBAL_FAILED_ATTEMPTS,
  normalizeClientIp,
  WINDOW_MS,
} from "@/lib/loginRateLimit";

describe("loginRateLimit sliding window", () => {
  it("does not lock when no record exists or lockout has expired", () => {
    const now = new Date("2026-11-27T10:00:00Z");
    expect(evaluateLoginLockout(null, now)).toEqual({ locked: false });
    expect(
      evaluateLoginLockout(
        { failedCount: 8, windowStart: new Date(now.getTime() - 20 * 60_000), lockedUntil: new Date(now.getTime() - 1000) },
        now
      )
    ).toEqual({ locked: false });
  });

  it("returns locked with positive retryAfterSec while lockout is active", () => {
    const now = new Date("2026-11-27T10:00:00Z");
    const res = evaluateLoginLockout(
      { failedCount: 8, windowStart: now, lockedUntil: new Date(now.getTime() + 125_000) },
      now
    );
    expect(res).toEqual({ locked: true, retryAfterSec: 125 });
  });

  it("increments failedCount within window and triggers lockout on MAX_FAILED_ATTEMPTS", () => {
    const start = new Date("2026-11-27T10:00:00Z");
    let record = computeNextFailedAttempt(null, start);
    expect(record.failedCount).toBe(1);
    expect(record.lockedUntil).toBeNull();

    for (let i = 2; i < MAX_FAILED_ATTEMPTS; i++) {
      record = computeNextFailedAttempt(record, new Date(start.getTime() + i * 1000));
      expect(record.failedCount).toBe(i);
      expect(record.lockedUntil).toBeNull();
    }

    const triggerTime = new Date(start.getTime() + 60_000);
    const locked = computeNextFailedAttempt(record, triggerTime);
    expect(locked.failedCount).toBe(MAX_FAILED_ATTEMPTS);
    expect(locked.lockedUntil?.getTime()).toBe(triggerTime.getTime() + LOCKOUT_MS);
  });

  it("resets counter when previous window has expired", () => {
    const oldStart = new Date("2026-11-27T10:00:00Z");
    const afterWindow = new Date(oldStart.getTime() + WINDOW_MS + 1000);
    const next = computeNextFailedAttempt(
      { failedCount: 6, windowStart: oldStart, lockedUntil: null },
      afterWindow
    );
    expect(next.failedCount).toBe(1);
    expect(next.windowStart).toEqual(afterWindow);
    expect(next.lockedUntil).toBeNull();
  });

  it("supports custom global lockout thresholds for distributed brute-force protection", () => {
    const start = new Date("2026-11-27T10:00:00Z");
    const almostLocked = computeNextFailedAttempt(
      { failedCount: MAX_GLOBAL_FAILED_ATTEMPTS - 1, windowStart: start, lockedUntil: null },
      new Date(start.getTime() + 5000),
      { maxAttempts: MAX_GLOBAL_FAILED_ATTEMPTS, lockoutMs: GLOBAL_LOCKOUT_MS }
    );
    expect(almostLocked.failedCount).toBe(MAX_GLOBAL_FAILED_ATTEMPTS);
    expect(almostLocked.lockedUntil?.getTime()).toBe(start.getTime() + 5000 + GLOBAL_LOCKOUT_MS);
  });
});

describe("extractClientIp anti-spoofing", () => {
  it("prioritizes trusted reverse proxy headers over x-forwarded-for", () => {
    const vercelHeaders = new Headers({
      "x-forwarded-for": "1.1.1.1, 2.2.2.2",
      "cf-connecting-ip": "3.3.3.3",
      "x-vercel-forwarded-for": "203.0.113.10",
    });
    expect(extractClientIp(vercelHeaders)).toBe("203.0.113.10");

    const cfHeaders = new Headers({
      "x-forwarded-for": "1.1.1.1, 2.2.2.2",
      "cf-connecting-ip": "198.51.100.7",
    });
    expect(extractClientIp(cfHeaders)).toBe("198.51.100.7");
  });

  it("picks the rightmost valid IP from x-forwarded-for instead of spoofable leftmost entry", () => {
    const spoofed = new Headers({
      "x-forwarded-for": "10.0.0.99, spoofed-junk, 198.51.100.42",
    });
    expect(extractClientIp(spoofed)).toBe("198.51.100.42");

    const trailingJunk = new Headers({
      "x-forwarded-for": "192.0.2.5, 198.51.100.88, not-an-ip",
    });
    expect(extractClientIp(trailingJunk)).toBe("198.51.100.88");
  });

  it("normalizes IPv4 with port and bracketed IPv6 and rejects invalid values", () => {
    expect(normalizeClientIp("203.0.113.5:54321")).toBe("203.0.113.5");
    expect(normalizeClientIp("[2001:db8::1]:443")).toBe("2001:db8::1");
    expect(normalizeClientIp("999.999.999.999")).toBeNull();
    expect(extractClientIp(new Headers({ "x-forwarded-for": "invalid" }))).toBe("unknown");
  });
});
