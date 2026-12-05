import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { redactPan } from "@/core/redact";

describe("redactPan", () => {
  it("keeps only the last four digits of a card number under a pan key", () => {
    expect(redactPan({ pan: "4111111111111111", last_four: "1111" })).toEqual({
      pan: "************1111",
      last_four: "1111",
    });
  });

  it("masks a card number found inside free text, nested objects and arrays", () => {
    expect(
      redactPan({
        memo: "card 4111111111111111 used",
        nested: [{ card_number: 4111111111111111 }],
      }),
    ).toEqual({
      memo: "card ************1111 used",
      nested: [{ card_number: "************1111" }],
    });
  });

  it("masks whatever is under a card number key, spaced or short, and only those keys", () => {
    expect(
      redactPan({
        pan: "4111 1111 1111 1111",
        cardnumber: "4111-1111",
        card_number: 411111,
        primary_account_number: "5555555555554444",
      }),
    ).toEqual({
      pan: "***************1111",
      cardnumber: "*****1111",
      card_number: "**1111",
      primary_account_number: "************4444",
    });
    const twelveDigits = "123456789012";
    const twelve = {
      my_pan: twelveDigits,
      pan_x: twelveDigits,
      xcard_number: twelveDigits,
      card_number_x: twelveDigits,
    };
    expect(redactPan(twelve)).toEqual(twelve);
    const other = {
      my_pan: "1234",
      pan_x: "1234",
      xcard_number: "1234",
      pan: { last_four: "1111" },
      card_number: true,
    };
    expect(redactPan(other)).toEqual(other);
  });

  it("leaves short numbers, amounts and ids alone", () => {
    const value = {
      amount: 6500,
      token: "auth_123",
      n: [1, 2],
      ok: true,
      x: null,
    };
    expect(redactPan(value)).toEqual(value);
  });

  it("masks a bare 13 to 19 digit number but not 12 or 20 digits", () => {
    expect(redactPan("1234567890123")).toBe("*********0123");
    expect(redactPan("1234567890123456789")).toBe("***************6789");
    expect(redactPan("123456789012")).toBe("123456789012");
    expect(redactPan("12345678901234567890")).toBe("12345678901234567890");
    expect(redactPan(1234567890123)).toBe("*********0123");
  });

  it("masks card numbers glued to other characters, spaced or dashed", () => {
    expect(
      redactPan({
        a: "card_4111111111111111",
        b: "x4111111111111111y",
        c: "paid with 4111 1111 1111 1111 today",
        d: "4111-1111-1111-1111",
        e: "378282246310005",
      }),
    ).toEqual({
      a: "card_************1111",
      b: "x************1111y",
      c: "paid with **** **** **** 1111 today",
      d: "****-****-****-1111",
      e: "***********0005",
    });
  });

  it("leaves dates, times and short digit groups alone", () => {
    const value = {
      at: "2026-12-04 10:00:00 UTC",
      iso: "2026-12-04T10:00:00.000Z",
      phone: "555 1234",
      long: "12345678901234567890",
    };
    expect(redactPan(value)).toEqual(value);
  });

  it("never leaves a 13 to 19 digit run in the output", () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[0-9]{13,19}$/),
        fc.string({ maxLength: 10 }),
        (digits, filler) => {
          const out = JSON.stringify(
            redactPan({ memo: `${filler} ${digits}` }),
          );
          expect(/\d{13}/.test(out)).toBe(false);
          expect(out).toContain(digits.slice(-4));
        },
      ),
    );
  });
});
