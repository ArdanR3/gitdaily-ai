import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/serverAuth";
import { prisma } from "@/lib/prisma";
import { safeApiError } from "@/lib/apiError";
import { withPulseScope } from "@/lib/pulsescope";

async function handleGet() {
  const authError = await requireAuth();
  if (authError) return authError;

  try {
    const repositories = await prisma.repository.findMany({
      orderBy: [{ isProtected: "asc" }, { lastSyncedAt: "desc" }],
    });
    return NextResponse.json({ repositories });
  } catch (error) {
    return safeApiError(error, "Gagal memuat daftar repository.", 500);
  }
}

export const GET = withPulseScope("/api/repos", "GET", handleGet);
