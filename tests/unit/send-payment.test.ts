import { describe, expect, it } from "vitest";
import { parseSendPayment, requestHashOf } from "@/core/send-payment";

describe("parseSendPayment", () => {
  it("accepts a positive cent amount and a nine-digit routing number", () => {
    expect(
      parseSendPayment({
        amountCents: "2500",
        payeeName: " Acme Supplies ",
        routingNumber: "110000000",
        accountNumber: "123456789",
      }),
    ).toEqual({
      ok: true,
      request: {
        amountCents: 2500n,
        payee: {
          name: "Acme Supplies",
          routingNumber: "110000000",
          accountNumber: "123456789",
        },
      },
    });
  });

  it("rejects zero, non-digits, short accounts and bad routing", () => {
    expect(
      parseSendPayment({
        amountCents: "0",
        payeeName: "Acme",
        routingNumber: "110000000",
        accountNumber: "1234",
      }).ok,
    ).toBe(false);
    expect(
      parseSendPayment({
        amountCents: "10",
        payeeName: "",
        routingNumber: "110000000",
        accountNumber: "1234",
      }),
    ).toEqual({ ok: false, reason: "invalid_payee" });
    expect(
      parseSendPayment({
        amountCents: "10",
        payeeName: "Acme",
        routingNumber: "11000000",
        accountNumber: "1234",
      }),
    ).toEqual({ ok: false, reason: "invalid_routing" });
  });
});

describe("requestHashOf", () => {
  it("changes when any field of the body changes", () => {
    const base = {
      amountCents: 100n,
      payee: {
        name: "Acme",
        routingNumber: "110000000",
        accountNumber: "9999",
      },
    };
    const same = requestHashOf(base);
    expect(requestHashOf(base)).toBe(same);
    expect(requestHashOf({ ...base, amountCents: 101n })).not.toBe(same);
    expect(
      requestHashOf({
        ...base,
        payee: { ...base.payee, accountNumber: "8888" },
      }),
    ).not.toBe(same);
  });
});
