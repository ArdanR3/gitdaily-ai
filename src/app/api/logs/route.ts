import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/serverAuth";
import { prisma } from "@/lib/prisma";
import { safeApiError } from "@/lib/apiError";

export async function GET() {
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
