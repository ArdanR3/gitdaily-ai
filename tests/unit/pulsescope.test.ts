import { afterEach, describe, expect, it, vi } from "vitest";
import { emitPulseTelemetry, normalizePulseRoute, withPulseScope } from "@/lib/pulsescope";

describe("PulseScope telemetry helper", () => {
  const originalKey = process.env.PULSESCOPE_API_KEY;
  const originalUrl = process.env.PULSESCOPE_INGEST_URL;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalKey === undefined) delete process.env.PULSESCOPE_API_KEY;
    else process.env.PULSESCOPE_API_KEY = originalKey;
    if (originalUrl === undefined) delete process.env.PULSESCOPE_INGEST_URL;
    else process.env.PULSESCOPE_INGEST_URL = originalUrl;
  });

  it("normalizes numeric IDs and UUIDs into :id", () => {
    expect(normalizePulseRoute("/api/suggestions/42/execute")).toBe("/api/suggestions/:id/execute");
    expect(
      normalizePulseRoute("/api/services/47303303-91f2-4063-b444-60c5c19d847d/metrics?range=1h")
    ).toBe("/api/services/:id/metrics");
  });

  it("silently no-ops when PULSESCOPE_API_KEY is not configured", async () => {
    delete process.env.PULSESCOPE_API_KEY;
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const wrapped = withPulseScope("/api/health", "GET", async () => {
      return Response.json({ ok: true }, { status: 200 });
    });

    const response = await wrapped();
    expect(response.status).toBe(200);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("posts non-blocking event payload and never throws when ingest fails", async () => {
    process.env.PULSESCOPE_API_KEY = "ps_live_test_key";
    process.env.PULSESCOPE_INGEST_URL = "https://pulsescope-lovat.vercel.app/api/ingest";

    const fetchMock = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network down"));

    emitPulseTelemetry({
      routePattern: "/api/repos",
      method: "GET",
      statusCode: 200,
      latencyMs: 14.5,
    });

    await new Promise((r) => setTimeout(r, 10));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://pulsescope-lovat.vercel.app/api/ingest");
    expect((init?.headers as Record<string, string>)["x-api-key"]).toBe("ps_live_test_key");
    const parsed = JSON.parse(String(init?.body)) as {
      events: Array<{ latencyMs: number; routePattern: string; method: string; statusCode: number }>;
    };
    expect(parsed.events[0]).toMatchObject({
      method: "GET",
      routePattern: "/api/repos",
      statusCode: 200,
      latencyMs: 14.5,
    });
  });
});
