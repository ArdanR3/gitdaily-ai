import { NextResponse } from "next/server";
import { withPulseScope } from "@/lib/pulsescope";

export const GET = withPulseScope("/api/health", "GET", async () => {
  return NextResponse.json({
    ok: true,
    service: "gitdaily-ai",
    timestamp: new Date().toISOString(),
  });
});
