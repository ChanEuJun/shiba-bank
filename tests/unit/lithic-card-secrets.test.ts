import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  parseLithicCardSecrets,
  readLithicCardSecrets,
} from "@/providers/lithic/card-secrets";

const wellFormed = {
  token: "card_1",
  last_four: "1111",
  pan: "4111111111111111",
  cvv: "123",
  exp_month: "07",
  exp_year: "2031",
};

function without(key: keyof typeof wellFormed) {
  const copy: Record<string, string> = { ...wellFormed };
  delete copy[key];
  return copy;
}

describe("parseLithicCardSecrets", () => {
  it("reads pan, cvv and expiry from a well-formed card body", () => {
    expect(parseLithicCardSecrets(wellFormed)).toEqual({
      pan: "4111111111111111",
      cvv: "123",
      expMonth: "07",
      expYear: "2031",
    });
  });

  it.each([
    "pan",
    "cvv",
    "exp_month",
    "exp_year",
  ] as const)("refuses a body without %s", (key) => {
    expect(parseLithicCardSecrets(without(key))).toBeNull();
  });

  it.each([
    ["letters in the pan", { pan: "4111x11111111111" }],
    ["a pan with spaces", { pan: "4111 1111 1111 1111" }],
    ["a pan that is too short", { pan: "41111111111" }],
    ["a pan that is too long", { pan: "41111111111111111111" }],
    ["a cvv of two digits", { cvv: "12" }],
    ["a cvv with letters", { cvv: "12a" }],
    ["month 13", { exp_month: "13" }],
    ["month 00", { exp_month: "00" }],
    ["a one-digit month", { exp_month: "7" }],
    ["a two-digit year", { exp_year: "31" }],
    ["a numeric pan", { pan: 4111111111111111 }],
  ])("refuses %s", (_label, patch) => {
    expect(parseLithicCardSecrets({ ...wellFormed, ...patch })).toBeNull();
  });

  it("accepts the boundaries: 12 and 19 digit pans, 4 digit cvv, months 01 and 12", () => {
    for (const patch of [
      { pan: "411111111111" },
      { pan: "4111111111111111111" },
      { cvv: "1234" },
      { exp_month: "01" },
      { exp_month: "12" },
    ]) {
      expect(
        parseLithicCardSecrets({ ...wellFormed, ...patch }),
      ).not.toBeNull();
    }
  });

  it("refuses a body that is not an object", () => {
    expect(parseLithicCardSecrets(null)).toBeNull();
    expect(parseLithicCardSecrets("4111111111111111")).toBeNull();
  });
});

describe("readLithicCardSecrets", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "postgres://u:p@localhost:5432/unit");
    vi.stubEnv("LITHIC_API_KEY", "unit-key");
    vi.stubEnv("LITHIC_ENV", "sandbox");
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("reads the card from the sandbox by token", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify(wellFormed)));
    const result = await readLithicCardSecrets("card_abc");
    expect(result).toEqual({
      ok: true,
      secrets: {
        pan: "4111111111111111",
        cvv: "123",
        expMonth: "07",
        expYear: "2031",
      },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://sandbox.lithic.com/v1/cards/card_abc");
    expect(init.method).toBe("GET");
  });

  it("refuses in production without calling Lithic", async () => {
    vi.stubEnv("LITHIC_ENV", "production");
    const result = await readLithicCardSecrets("card_abc");
    expect(result).toEqual({ ok: false, reason: "not_sandbox" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a malformed body without echoing it", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ ...wellFormed, cvv: undefined })),
    );
    const result = await readLithicCardSecrets("card_abc");
    expect(result).toEqual({ ok: false, reason: "malformed" });
  });

  it("reports an HTTP error without echoing the body", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify(wellFormed), { status: 404 }),
    );
    const result = await readLithicCardSecrets("card_abc");
    expect(result).toEqual({ ok: false, reason: "http_error" });
  });
});
