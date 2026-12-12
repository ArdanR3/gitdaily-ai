import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/serverAuth";
import { prisma } from "@/lib/prisma";
import { safeApiError } from "@/lib/apiError";
import { withPulseScope } from "@/lib/pulsescope";

async function handleGet() {
  const authError = await requireAuth();
  if (authError) return authError;

  try {
    const logs = await prisma.activityLog.findMany({
      orderBy: { createdAt: "desc" },
      take: 30,
    });
    return NextResponse.json({ logs });
  } catch (error) {
    return safeApiError(error, "Gagal memuat activity log.", 500);
  }
}

export const GET = withPulseScope("/api/logs", "GET", handleGet);
