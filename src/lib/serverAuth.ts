import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  createSessionToken,
  parseSessionToken,
  SESSION_COOKIE_NAME,
  verifyAndParseSessionToken,
} from "@/lib/auth";
import { prisma } from "@/lib/prisma";

function extractCookieFromHeader(cookieHeader: string | null, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const idx = pair.indexOf("=");
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(pair.slice(idx + 1).trim());
    }
  }
  return undefined;
}

export async function getSessionCookieToken(request?: Request): Promise<string | undefined> {
  if (request) {
    const headerToken = extractCookieFromHeader(request.headers.get("cookie"), SESSION_COOKIE_NAME);
    if (headerToken !== undefined) {
      return headerToken;
    }
  }
  const cookieStore = await cookies();
  return cookieStore.get(SESSION_COOKIE_NAME)?.value;
}

/**
 * Creates a signed session token and persists its session ID in PostgreSQL
 * so the session can be revoked immediately upon logout (Node.js runtime only).
 */
export async function createSession(password: string): Promise<string> {
  const token = await createSessionToken(password);
  const parsed = parseSessionToken(token);
  if (!parsed) {
    throw new Error("Gagal membuat token sesi yang valid.");
  }

  const now = new Date();
  await prisma.session.create({
    data: {
      id: parsed.nonce,
      expiresAt: new Date(parsed.exp),
    },
  });

  // Opportunistic cleanup of expired sessions so the Session table stays bounded
  await prisma.session
    .deleteMany({
      where: {
        expiresAt: { lt: now },
      },
    })
    .catch(() => {});

  return token;
}

/**
 * Revokes an existing session in PostgreSQL so a logged-out cookie cannot be replayed.
 */
export async function revokeSessionToken(token: string | undefined): Promise<void> {
  const verified = await verifyAndParseSessionToken(token);
  if (!verified) return;

  const now = new Date();
  await prisma.session.upsert({
    where: { id: verified.nonce },
    update: { revokedAt: now },
    create: {
      id: verified.nonce,
      expiresAt: new Date(verified.exp),
      revokedAt: now,
    },
  });
}

/**
 * Defense-in-depth Node.js authorization guard for private API route handlers.
 * Verifies HMAC signature, expiration, and active (non-revoked) DB session state.
 */
export async function requireAuth(request?: Request): Promise<NextResponse | null> {
  const token = await getSessionCookieToken(request);
  const verified = await verifyAndParseSessionToken(token);
  if (!verified) {
    return NextResponse.json({ error: "Unauthorized. Silakan login terlebih dahulu." }, { status: 401 });
  }

  try {
    const session = await prisma.session.findUnique({
      where: { id: verified.nonce },
      select: { expiresAt: true, revokedAt: true },
    });

    if (!session || session.revokedAt !== null || session.expiresAt <= new Date()) {
      return NextResponse.json(
        { error: "Unauthorized. Sesi telah berakhir atau dicabut. Silakan login kembali." },
        { status: 401 }
      );
    }

    return null;
  } catch {
    return NextResponse.json({ error: "Unauthorized. Sesi tidak dapat diverifikasi." }, { status: 401 });
  }
}
