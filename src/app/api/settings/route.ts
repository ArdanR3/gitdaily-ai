import { NextResponse } from "next/server";
import { withPulseScope } from "@/lib/pulsescope";
import { requireAuth } from "@/lib/serverAuth";
import { prisma } from "@/lib/prisma";
import { safeApiError } from "@/lib/apiError";

async function handleGet() {
  const authError = await requireAuth();
  if (authError) return authError;

  try {
    const settings = await prisma.appSettings.upsert({
      where: { id: 1 },
      update: {},
      create: { id: 1 },
    });
    return NextResponse.json({ settings });
  } catch (error) {
    return safeApiError(error, "Gagal memuat pengaturan.", 500);
  }
}

async function handlePatch(request: Request) {
  const authError = await requireAuth(request);
  if (authError) return authError;

  try {
    const body = (await request.json()) as {
      mode?: "APPROVAL" | "AUTOPILOT";
      pushMode?: "DIRECT_MAIN" | "BRANCH_PR";
      morningCronTime?: string;
      autopilotCronTime?: string;
      techPreferences?: string[];
      notificationChannel?: "TELEGRAM" | "DISCORD" | "NONE";
    };

    const hhmmRegex = /^([01]\d|2[0-3]):([0-5]\d)$/;
    const data: Record<string, string> = {};
    if (body.mode === "APPROVAL" || body.mode === "AUTOPILOT") data.mode = body.mode;
    if (body.pushMode === "DIRECT_MAIN" || body.pushMode === "BRANCH_PR") data.pushMode = body.pushMode;
    if (body.morningCronTime && hhmmRegex.test(body.morningCronTime)) {
      data.morningCronTime = body.morningCronTime;
    }
    if (body.autopilotCronTime && hhmmRegex.test(body.autopilotCronTime)) {
      data.autopilotCronTime = body.autopilotCronTime;
    }
    if (Array.isArray(body.techPreferences)) {
      data.techPreferences = JSON.stringify(
        body.techPreferences
          .filter((t): t is string => typeof t === "string")
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 30)
      );
    }
    if (
      body.notificationChannel === "TELEGRAM" ||
      body.notificationChannel === "DISCORD" ||
      body.notificationChannel === "NONE"
    ) {
      data.notificationChannel = body.notificationChannel;
    }

    const settings = await prisma.appSettings.upsert({
      where: { id: 1 },
      update: data,
      create: { id: 1, ...data },
    });

    return NextResponse.json({ ok: true, settings });
  } catch (error) {
    return safeApiError(error, "Gagal menyimpan pengaturan.", 400);
  }
}

export const GET = withPulseScope("/api/settings", "GET", handleGet);
export const PATCH = withPulseScope("/api/settings", "PATCH", handlePatch);
