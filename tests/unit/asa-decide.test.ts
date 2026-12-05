import { describe, expect, it } from "vitest";
import {
  decideAgainstAvailable,
  lithicAsaResult,
} from "@/providers/lithic/asa-decide";
import { parseAsaRequest } from "@/providers/lithic/asa-parse";

describe("decideAgainstAvailable", () => {
  it("approves when the amount fits in available", () => {
    expect(decideAgainstAvailable(50000n, 30000n)).toEqual({
      result: "APPROVED",
      reason: "ok",
    });
    expect(decideAgainstAvailable(30000n, 30000n)).toEqual({
      result: "APPROVED",
      reason: "ok",
    });
  });

  it("declines when the amount exceeds available", () => {
    expect(decideAgainstAvailable(50000n, 50001n)).toEqual({
      result: "DECLINED",
      reason: "insufficient",
    });
  });
});

describe("lithicAsaResult", () => {
  it("maps internal reasons to Lithic ASA result codes", () => {
    expect(lithicAsaResult({ result: "APPROVED", reason: "ok" })).toBe(
      "APPROVED",
    );
    expect(
      lithicAsaResult({ result: "DECLINED", reason: "insufficient" }),
    ).toBe("INSUFFICIENT_FUNDS");
    expect(
      lithicAsaResult({ result: "DECLINED", reason: "unknown_card" }),
    ).toBe("CARD_PAUSED");
    expect(lithicAsaResult({ result: "DECLINED", reason: "malformed" })).toBe(
      "UNAUTHORIZED_MERCHANT",
    );
  });
});

describe("parseAsaRequest", () => {
  it("reads hold amount and card token from an ASA body", () => {
    expect(
      parseAsaRequest({
        token: "txn_asa_1",
        created: "2026-12-05T12:00:00.000Z",
        merchant: { descriptor: "CAFE" },
        card: { token: "card_1" },
        amounts: { hold: { amount: 8000, currency: "USD" } },
      }),
    ).toEqual({
      ok: true,
      request: {
        token: "txn_asa_1",
        cardToken: "card_1",
        amount: 8000n,
        merchantDescriptor: "CAFE",
        occurredAt: new Date("2026-12-05T12:00:00.000Z"),
      },
    });
  });

  it("falls back to authorization_amount and rejects missing card", () => {
    expect(
      parseAsaRequest({
        token: "txn_asa_2",
        authorization_amount: 1200,
        card: { token: "card_2" },
      }),
    ).toMatchObject({
      ok: true,
      request: { amount: 1200n, cardToken: "card_2" },
    });
    expect(parseAsaRequest({ token: "txn_x", amount: 100 })).toEqual({
      ok: false,
      reason: "malformed",
    });
  });
});
