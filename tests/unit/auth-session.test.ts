import { afterEach, describe, expect, it, vi } from "vitest";

async function load() {
  vi.resetModules();
  return import("@/auth/session");
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("session cookie attributes", () => {
  it("is HttpOnly, SameSite=Lax and Path=/ without Secure outside production", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const { sessionCookie } = await load();
    expect(sessionCookie("token")).toBe(
      "shiba_session=token; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200",
    );
  });

  it("adds Secure in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { sessionCookie, clearedSessionCookie } = await load();
    expect(sessionCookie("token")).toBe(
      "shiba_session=token; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200; Secure",
    );
    expect(clearedSessionCookie()).toBe(
      "shiba_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure",
    );
  });
});

describe("session secret", () => {
  it("throws in production when SESSION_SECRET is unset", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", "postgres://u:p@localhost:5432/d");
    vi.stubEnv("SESSION_SECRET", undefined);
    const { sessionSecret } = await load();
    expect(() => sessionSecret()).toThrow("Missing environment variable");
  });

  it("returns the configured secret in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", "postgres://u:p@localhost:5432/d");
    vi.stubEnv("SESSION_SECRET", "x".repeat(40));
    const { sessionSecret } = await load();
    expect(sessionSecret()).toBe("x".repeat(40));
  });

  it("falls back to a development secret outside production", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("DATABASE_URL", "postgres://u:p@localhost:5432/d");
    vi.stubEnv("SESSION_SECRET", undefined);
    const { sessionSecret } = await load();
    expect(sessionSecret().length).toBeGreaterThanOrEqual(32);
  });
});
