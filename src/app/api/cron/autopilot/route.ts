import { NextResponse } from "next/server";
import { withPulseScope } from "@/lib/pulsescope";
import { verifyCronAuthorization } from "@/lib/auth";
import { safeApiError } from "@/lib/apiError";
import { prisma } from "@/lib/prisma";
import { hasExecutedToday } from "@/lib/dailyGuard";
import { syncRepositoriesFromGitHub } from "@/lib/services/githubService";
import { generateDailySuggestions } from "@/lib/services/aiSuggestionService";
import { executeSuggestionById } from "@/lib/services/executionService";
import { getTodayWibKey } from "@/lib/time";

async function handlePost(request: Request) {
  if (!(await verifyCronAuthorization(request.headers.get("authorization")))) {
    return NextResponse.json({ error: "Forbidden: invalid CRON_SECRET." }, { status: 401 });
  }

  try {
    const dateKey = getTodayWibKey();
    const settings = await prisma.appSettings.upsert({
      where: { id: 1 },
      update: {},
      create: { id: 1 },
    });

    if (settings.mode !== "AUTOPILOT") {
      return NextResponse.json({
        ok: true,
        skipped: true,
        reason: "Mode saat ini APPROVAL — Auto-Pilot dilewati.",
      });
    }

    if (await hasExecutedToday(dateKey)) {
      return NextResponse.json({
        ok: true,
        skipped: true,
        reason: `Aktivitas sukses sudah tercatat untuk ${dateKey} (WIB).`,
      });
    }

    // Refresh repository visibility/protection state from GitHub before selecting an UPDATE_REPO target
    await syncRepositoriesFromGitHub();

    let pending = await prisma.dailySuggestion.findMany({
      where: { dateKey, status: "PENDING" },
      orderBy: { id: "asc" },
    });

    if (pending.length === 0) {
      pending = await generateDailySuggestions(dateKey);
    }

    // Prefer safest UPDATE_REPO on an allowed public repo; fallback to CREATE_REPO
    const allowedRepoNames = new Set(
      (await prisma.repository.findMany({ where: { isProtected: false, isPrivate: false }, select: { name: true } })).map(
        (r) => r.name
      )
    );

    const chosen =
      pending.find((s) => s.type === "UPDATE_REPO" && allowedRepoNames.has(s.targetRepo)) ??
      pending.find((s) => s.type === "CREATE_REPO");

    if (!chosen) {
      return NextResponse.json({
        ok: true,
        skipped: true,
        reason: "Tidak ada saran aman yang memenuhi syarat untuk Auto-Pilot.",
      });
    }

    const result = await executeSuggestionById(chosen.id, "AUTOPILOT");
    return NextResponse.json({
      ok: true,
      skipped: false,
      dateKey,
      executedSuggestionId: chosen.id,
      ...result,
    });
  } catch (error) {
    return safeApiError(error, "Cron autopilot gagal.", 500, { exposeDomainMessage: true });
  }
}

export const POST = withPulseScope("/api/cron/autopilot", "POST", handlePost);
