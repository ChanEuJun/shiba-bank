import { afterEach, describe, expect, it, vi } from "vitest";
import { lithicIsSandbox } from "@/providers/lithic/client";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("lithicIsSandbox", () => {
  it("is false only when LITHIC_ENV is production", () => {
    vi.stubEnv("LITHIC_ENV", "production");
    expect(lithicIsSandbox()).toBe(false);
    vi.stubEnv("LITHIC_ENV", "sandbox");
    expect(lithicIsSandbox()).toBe(true);
    vi.stubEnv("LITHIC_ENV", "");
    expect(lithicIsSandbox()).toBe(true);
  });
});
