import { describe, expect, it } from "vitest";
import { normalizeLithicWebhook } from "@/providers/lithic/normalize";

const at = "2026-12-05T12:00:00.000Z";

function body(events: { type: string; amount: number }[]) {
  return {
    token: "txn_1",
    card_token: "card_abc",
    created: at,
    merchant: { descriptor: "MOCHI CAFE" },
    events: events.map((event) => ({ ...event, created: at })),
  };
}

describe("normalizeLithicWebhook", () => {
  it("maps the latest AUTHORIZATION event to a card authorisation draft", () => {
    const result = normalizeLithicWebhook(
      body([{ type: "AUTHORIZATION", amount: 8000 }]),
    );
    expect(result).toEqual({
      ok: true,
      cardToken: "card_abc",
      draft: {
        type: "card_authorization",
        authorizationToken: "txn_1",
        merchantDescriptor: "MOCHI CAFE",
        amount: 8000n,
        occurredAt: new Date(at),
      },
    });
  });

  it("maps CLEARING and RETURN from the latest event only", () => {
    const clearing = normalizeLithicWebhook(
      body([
        { type: "AUTHORIZATION", amount: 8000 },
        { type: "CLEARING", amount: 6500 },
      ]),
    );
    expect(clearing).toMatchObject({
      ok: true,
      draft: { type: "card_clearing", amount: 6500n },
    });
    expect(
      normalizeLithicWebhook(body([{ type: "RETURN", amount: -6500 }])),
    ).toMatchObject({
      ok: true,
      draft: { type: "card_reversal", amount: 6500n },
    });
  });

  it("maps AUTHORIZATION_REVERSAL to card expiry and rejects empty bodies", () => {
    expect(
      normalizeLithicWebhook(
        body([{ type: "AUTHORIZATION_REVERSAL", amount: -2000 }]),
      ),
    ).toEqual({
      ok: true,
      cardToken: "card_abc",
      draft: {
        type: "card_expiry",
        authorizationToken: "txn_1",
        occurredAt: new Date(at),
      },
    });
    expect(normalizeLithicWebhook({})).toEqual({
      ok: false,
      reason: "malformed",
    });
  });

  it("reads a wrapped card_transaction payload", () => {
    const result = normalizeLithicWebhook({
      event_type: "card_transaction.updated",
      card_transaction: body([{ type: "AUTHORIZATION", amount: 100 }]),
    });
    expect(result.ok).toBe(true);
  });
});
