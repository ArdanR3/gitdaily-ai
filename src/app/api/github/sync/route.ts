import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/serverAuth";
import { syncRepositoriesFromGitHub } from "@/lib/services/githubService";
import { safeApiError } from "@/lib/apiError";
import { withPulseScope } from "@/lib/pulsescope";

async function handlePost() {
  const authError = await requireAuth();
  if (authError) return authError;

  try {
    const repos = await syncRepositoriesFromGitHub();
    return NextResponse.json({
      ok: true,
      syncedCount: repos.length,
      repositories: repos,
    });
  } catch (error) {
    return safeApiError(error, "Gagal sinkronisasi repository.", 500, { exposeDomainMessage: true });
  }
}

export const POST = withPulseScope("/api/github/sync", "POST", handlePost);
