import { NextResponse } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import { getSessionCookieToken, revokeSessionToken } from "@/lib/serverAuth";
import { withPulseScope } from "@/lib/pulsescope";

async function handlePost(request: Request) {
  try {
    const token = await getSessionCookieToken(request);
    await revokeSessionToken(token);
  } catch {
    // Always clear the client cookie even if session revocation encounters a transient DB issue
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
  return response;
}

export const POST = withPulseScope("/api/auth/logout", "POST", handlePost);
