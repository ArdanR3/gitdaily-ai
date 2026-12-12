import { NextResponse } from "next/server";
import { withPulseScope } from "@/lib/pulsescope";
import { SESSION_COOKIE_NAME, verifyDashboardPassword } from "@/lib/auth";
import { createSession } from "@/lib/serverAuth";
import { getDashboardPassword } from "@/lib/env";
import {
  computeNextFailedAttempt,
  evaluateLoginLockout,
  extractClientIp,
  GLOBAL_LOCKOUT_MS,
  GLOBAL_LOGIN_KEY,
  LOGIN_ATTEMPT_RETENTION_MS,
  MAX_GLOBAL_FAILED_ATTEMPTS,
  MAX_LOGIN_ATTEMPT_ROWS,
} from "@/lib/loginRateLimit";
import { prisma } from "@/lib/prisma";

async function pruneLoginAttempts(now: Date): Promise<void> {
  try {
    const cutoff = new Date(now.getTime() - LOGIN_ATTEMPT_RETENTION_MS);
    await prisma.loginAttempt.deleteMany({
      where: {
        ip: { not: GLOBAL_LOGIN_KEY },
        updatedAt: { lt: cutoff },
      },
    });

    const total = await prisma.loginAttempt.count();
    if (total > MAX_LOGIN_ATTEMPT_ROWS) {
      const excess = total - MAX_LOGIN_ATTEMPT_ROWS;
      const oldest = await prisma.loginAttempt.findMany({
        where: {
          ip: { not: GLOBAL_LOGIN_KEY },
          OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }],
        },
        select: { ip: true },
        orderBy: { updatedAt: "asc" },
        take: excess,
      });

      if (oldest.length > 0) {
        await prisma.loginAttempt.deleteMany({
          where: { ip: { in: oldest.map((r) => r.ip) } },
        });
      }
    }
  } catch {
    // Cleanup is best-effort and must not disrupt authentication flow
  }
}

async function handlePost(request: Request) {
  try {
    const body = (await request.json()) as { password?: string };
    const expected = getDashboardPassword();

    if (!expected) {
      return NextResponse.json(
        { error: "DASHBOARD_PASSWORD belum diatur di environment variable." },
        { status: 500 }
      );
    }

    const ip = extractClientIp(request.headers);
    const now = new Date();
    const [ipRecord, globalRecord] = await Promise.all([
      prisma.loginAttempt.findUnique({ where: { ip } }).catch(() => null),
      prisma.loginAttempt.findUnique({ where: { ip: GLOBAL_LOGIN_KEY } }).catch(() => null),
    ]);

    const ipLock = evaluateLoginLockout(ipRecord, now);
    const globalLock = evaluateLoginLockout(globalRecord, now);
    if (ipLock.locked || globalLock.locked) {
      const retryAfterSec = Math.max(
        ipLock.locked ? ipLock.retryAfterSec : 0,
        globalLock.locked ? globalLock.retryAfterSec : 0
      );
      return NextResponse.json(
        { error: `Terlalu banyak percobaan login. Coba lagi dalam ${Math.ceil(retryAfterSec / 60)} menit.` },
        { status: 429, headers: { "Retry-After": String(retryAfterSec) } }
      );
    }

    const valid = typeof body.password === "string" && (await verifyDashboardPassword(body.password));

    if (!valid) {
      const nextIpAttempt = computeNextFailedAttempt(ipRecord, now);
      const nextGlobalAttempt = computeNextFailedAttempt(globalRecord, now, {
        maxAttempts: MAX_GLOBAL_FAILED_ATTEMPTS,
        lockoutMs: GLOBAL_LOCKOUT_MS,
      });

      await Promise.all([
        prisma.loginAttempt
          .upsert({
            where: { ip },
            update: nextIpAttempt,
            create: {
              ip,
              failedCount: nextIpAttempt.failedCount,
              windowStart: nextIpAttempt.windowStart,
              lockedUntil: nextIpAttempt.lockedUntil,
            },
          })
          .catch(() => {}),
        prisma.loginAttempt
          .upsert({
            where: { ip: GLOBAL_LOGIN_KEY },
            update: nextGlobalAttempt,
            create: {
              ip: GLOBAL_LOGIN_KEY,
              failedCount: nextGlobalAttempt.failedCount,
              windowStart: nextGlobalAttempt.windowStart,
              lockedUntil: nextGlobalAttempt.lockedUntil,
            },
          })
          .catch(() => {}),
      ]);

      await pruneLoginAttempts(now);

      return NextResponse.json({ error: "Password / PIN salah." }, { status: 401 });
    }

    await Promise.all([
      ipRecord ? prisma.loginAttempt.delete({ where: { ip } }).catch(() => {}) : Promise.resolve(),
      globalRecord ? prisma.loginAttempt.delete({ where: { ip: GLOBAL_LOGIN_KEY } }).catch(() => {}) : Promise.resolve(),
    ]);

    const token = await createSession(expected);
    const response = NextResponse.json({ ok: true });
    response.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
    });

    return response;
  } catch {
    return NextResponse.json({ error: "Request body tidak valid." }, { status: 400 });
  }
}

export const POST = withPulseScope("/api/auth/login", "POST", handlePost);
