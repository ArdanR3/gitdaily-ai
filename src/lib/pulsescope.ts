import { after } from "next/server";

export interface PulseTelemetryEvent {
  routePattern: string;
  method: string;
  statusCode: number;
  durationMs: number;
  recordedAt: string;
}

const UUID_SEGMENT_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NUMERIC_SEGMENT_RE = /^\d+$/;
const DEFAULT_INGEST_URL = "https://pulsescope-lovat.vercel.app/api/ingest";
const INGEST_TIMEOUT_MS = 1500;

export function normalizePulseRoute(rawPath: string): string {
  const pathOnly = rawPath.split("?")[0] ?? "/";
  const segments = pathOnly
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      if (NUMERIC_SEGMENT_RE.test(segment) || UUID_SEGMENT_RE.test(segment)) {
        return ":id";
      }
      return segment;
    });
  return `/${segments.join("/")}`;
}

async function postTelemetryEvent(
  ingestUrl: string,
  apiKey: string,
  event: PulseTelemetryEvent
): Promise<void> {
  try {
    await fetch(ingestUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
      },
      body: JSON.stringify({ events: [event] }),
      signal: AbortSignal.timeout(INGEST_TIMEOUT_MS),
    });
  } catch {
    // Non-blocking: silently drop telemetry errors so API responses are never affected.
  }
}

export function emitPulseTelemetry(event: Omit<PulseTelemetryEvent, "recordedAt">): void {
  const apiKey = process.env.PULSESCOPE_API_KEY?.trim();
  if (!apiKey) {
    return;
  }

  const ingestUrl = process.env.PULSESCOPE_INGEST_URL?.trim() || DEFAULT_INGEST_URL;
  const payload: PulseTelemetryEvent = {
    routePattern: normalizePulseRoute(event.routePattern),
    method: event.method.toUpperCase(),
    statusCode: Math.min(599, Math.max(100, Math.round(event.statusCode))),
    durationMs: Math.max(0, Math.round(event.durationMs * 100) / 100),
    recordedAt: new Date().toISOString(),
  };

  try {
    after(async () => {
      await postTelemetryEvent(ingestUrl, apiKey, payload);
    });
  } catch {
    void postTelemetryEvent(ingestUrl, apiKey, payload);
  }
}

export function withPulseScope<TArgs extends unknown[]>(
  routePattern: string,
  method: string,
  handler: (...args: TArgs) => Promise<Response>
): (...args: TArgs) => Promise<Response> {
  return async (...args: TArgs): Promise<Response> => {
    const start = performance.now();
    let statusCode = 500;
    try {
      const response = await handler(...args);
      statusCode = response.status;
      return response;
    } finally {
      emitPulseTelemetry({
        routePattern,
        method,
        statusCode,
        durationMs: performance.now() - start,
      });
    }
  };
}
