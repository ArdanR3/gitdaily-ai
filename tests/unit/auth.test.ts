import { afterEach, describe, expect, it } from "vitest";
import { createSessionToken, parseSessionToken, verifyAndParseSessionToken, verifySessionToken } from "@/lib/auth";

const ORIGINAL_PASSWORD = process.env.DASHBOARD_PASSWORD;
const ORIGINAL_CRON_SECRET = process.env.CRON_SECRET;

afterEach(() => {
  if (ORIGINAL_PASSWORD === undefined) delete process.env.DASHBOARD_PASSWORD;
  else process.env.DASHBOARD_PASSWORD = ORIGINAL_PASSWORD;

  if (ORIGINAL_CRON_SECRET === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = ORIGINAL_CRON_SECRET;
});

describe("auth token parsing & verification", () => {
  it("creates, parses, and verifies valid signed tokens", async () => {
    process.env.DASHBOARD_PASSWORD = "test-strong-password";
    process.env.CRON_SECRET = "test-cron-secret";

    const token = await createSessionToken("test-strong-password");
    const parsed = parseSessionToken(token);
    expect(parsed).not.toBeNull();
    expect(parsed?.nonce).toMatch(/^[a-f0-9]{32}$/i);

    const verified = await verifyAndParseSessionToken(token);
    expect(verified).not.toBeNull();
    expect(verified?.nonce).toBe(parsed?.nonce);
    expect(await verifySessionToken(token)).toBe(true);
  });

  it("rejects tampered, malformed, or expired tokens", async () => {
    process.env.DASHBOARD_PASSWORD = "test-strong-password";

    const token = await createSessionToken("test-strong-password");
    const tampered = `${token.slice(0, -1)}${token.endsWith("a") ? "b" : "a"}`;
    expect(await verifyAndParseSessionToken(tampered)).toBeNull();
    expect(await verifySessionToken("not-a-token")).toBe(false);
    expect(parseSessionToken("12345.bad$nonce.abcdef")).toBeNull();
  });

  it("fails closed when DASHBOARD_PASSWORD is unset", async () => {
    const token = await createSessionToken("some-password");
    delete process.env.DASHBOARD_PASSWORD;
    expect(await verifyAndParseSessionToken(token)).toBeNull();
  });
});
