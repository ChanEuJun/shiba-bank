import { describe, expect, it } from "vitest";
import {
  authoriseForm,
  cardFollowUpForm,
  createBusinessForm,
  moveClockForm,
  parseForm,
  resendForm,
} from "@/sim/form";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    data.set(key, value);
  }
  return data;
}

function reason(
  schema: Parameters<typeof parseForm>[0],
  fields: Record<string, string>,
): string | null {
  const result = parseForm(schema, form(fields));
  return result.ok ? null : result.reason;
}

describe("scenario forms", () => {
  it("parses a valid form for every action", () => {
    expect(
      parseForm(createBusinessForm, form({ name: " Bakery ", amount: "500" })),
    ).toEqual({ ok: true, data: { name: "Bakery", amount: 50000n } });
    expect(
      parseForm(authoriseForm, form({ businessId: "7", amount: "$80.00" })),
    ).toEqual({ ok: true, data: { businessId: "7", amount: 8000n } });
    expect(
      parseForm(
        cardFollowUpForm,
        form({ businessId: "7", authorizationToken: "auth_1", amount: "65" }),
      ),
    ).toEqual({
      ok: true,
      data: { businessId: "7", authorizationToken: "auth_1", amount: 6500n },
    });
    expect(
      parseForm(
        moveClockForm,
        form({
          businessId: "7",
          direction: "back",
          days: "2",
          hours: "",
          minutes: "30",
        }),
      ),
    ).toEqual({
      ok: true,
      data: { businessId: "7", seconds: 172_800n + 1800n, direction: "back" },
    });
    expect(
      parseForm(resendForm, form({ businessId: "7", eventId: "fake_1" })),
    ).toEqual({ ok: true, data: { businessId: "7", eventId: "fake_1" } });
  });

  it("refuses a bad create form", () => {
    expect(reason(createBusinessForm, { name: " ", amount: "5" })).toBe(
      "invalid_business_details",
    );
    expect(
      reason(createBusinessForm, { name: "x".repeat(81), amount: "5" }),
    ).toBe("invalid_business_details");
    expect(reason(createBusinessForm, { name: "x", amount: "-5" })).toBe(
      "amount_invalid_format",
    );
    expect(reason(createBusinessForm, { name: "x", amount: "0" })).toBe(
      "amount_not_positive",
    );
    expect(reason(createBusinessForm, { name: "x" })).not.toBeNull();
  });

  it("refuses a bad authorise form", () => {
    expect(reason(authoriseForm, { businessId: "abc", amount: "5" })).toBe(
      "invalid_business",
    );
    expect(
      reason(authoriseForm, { businessId: "1".repeat(19), amount: "5" }),
    ).toBe("invalid_business");
    expect(reason(authoriseForm, { businessId: "1", amount: "1.234" })).toBe(
      "amount_too_many_decimals",
    );
    expect(
      reason(authoriseForm, { businessId: "1", amount: "5", extra: "x" }),
    ).not.toBeNull();
  });

  it("refuses a bad clearing or reversal form", () => {
    const base = { businessId: "1", authorizationToken: "a", amount: "5" };
    expect(reason(cardFollowUpForm, { ...base, authorizationToken: "" })).toBe(
      "invalid_authorisation",
    );
    expect(
      reason(cardFollowUpForm, {
        ...base,
        authorizationToken: "a".repeat(101),
      }),
    ).toBe("invalid_authorisation");
    expect(reason(cardFollowUpForm, { ...base, amount: "abc" })).toBe(
      "amount_invalid_format",
    );
    expect(reason(cardFollowUpForm, { ...base, businessId: "x" })).toBe(
      "invalid_business",
    );
  });

  it("refuses a bad move clock form", () => {
    const base = {
      businessId: "1",
      direction: "forward",
      days: "1",
      hours: "0",
      minutes: "0",
    };
    expect(reason(moveClockForm, { ...base, days: "-1" })).toBe(
      "invalid_duration",
    );
    expect(reason(moveClockForm, { ...base, hours: "1.5" })).toBe(
      "invalid_duration",
    );
    expect(reason(moveClockForm, { ...base, days: "0" })).toBe("not_positive");
    expect(reason(moveClockForm, { ...base, days: "9999" })).toBe("too_long");
    expect(reason(moveClockForm, { ...base, businessId: "" })).toBe(
      "invalid_business",
    );
    expect(reason(moveClockForm, { ...base, direction: "sideways" })).toBe(
      "invalid_direction",
    );
  });

  it("refuses a bad resend form", () => {
    expect(reason(resendForm, { businessId: "1", eventId: "" })).toBe(
      "invalid_event",
    );
    expect(
      reason(resendForm, { businessId: "1", eventId: "e".repeat(201) }),
    ).toBe("invalid_event");
    expect(reason(resendForm, { businessId: "x", eventId: "e" })).toBe(
      "invalid_business",
    );
  });

  it("ignores the framework's own action fields", () => {
    expect(
      parseForm(
        resendForm,
        form({ businessId: "1", eventId: "e", $ACTION_ID_abc: "" }),
      ).ok,
    ).toBe(true);
  });
});
