import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  formatUsd,
  isPositiveCents,
  MAX_AMOUNT,
  parseUsd,
  sumCents,
} from "@/core/money";

function cents(input: string): bigint | string {
  const result = parseUsd(input);
  return result.ok ? result.cents : result.reason;
}

describe("parseUsd", () => {
  it("parses a whole dollar amount", () => {
    expect(cents("12")).toBe(1200n);
  });

  it("parses one decimal digit as tens of cents", () => {
    expect(cents("12.3")).toBe(1230n);
  });

  it("parses two decimal digits", () => {
    expect(cents("12.34")).toBe(1234n);
  });

  it("accepts a leading dollar sign", () => {
    expect(cents("$12.34")).toBe(1234n);
  });

  it("accepts thousands separators", () => {
    expect(cents("1,234.56")).toBe(123456n);
  });

  it("ignores surrounding whitespace", () => {
    expect(cents(" 12.34 ")).toBe(1234n);
  });

  it("treats a leading dot as a fraction of a dollar", () => {
    expect(cents(".5")).toBe(50n);
  });

  it("rejects blank input as empty", () => {
    expect(cents("")).toBe("empty");
    expect(cents("   ")).toBe("empty");
  });

  it("rejects negative amounts", () => {
    expect(cents("-5")).toBe("invalid_format");
    expect(cents("-$5.00")).toBe("invalid_format");
  });

  it("rejects more than two decimal places", () => {
    expect(cents("1.234")).toBe("too_many_decimals");
  });

  it("rejects a trailing dot", () => {
    expect(cents("12.")).toBe("invalid_format");
  });

  it("rejects a lone dot or dollar sign", () => {
    expect(cents(".")).toBe("invalid_format");
    expect(cents("$")).toBe("invalid_format");
  });

  it("rejects exponent notation", () => {
    expect(cents("1e3")).toBe("invalid_format");
    expect(cents("1.5e2")).toBe("invalid_format");
  });

  it("rejects multiple dots", () => {
    expect(cents("1.2.3")).toBe("invalid_format");
  });

  it("rejects misplaced commas", () => {
    expect(cents("1,23.00")).toBe("invalid_format");
    expect(cents(",123")).toBe("invalid_format");
    expect(cents("1,2345")).toBe("invalid_format");
    expect(cents("1,234,5")).toBe("invalid_format");
    expect(cents("12.3,4")).toBe("invalid_format");
  });

  it("rejects non-numeric text", () => {
    expect(cents("abc")).toBe("invalid_format");
    expect(cents("$$5")).toBe("invalid_format");
  });

  it("rejects zero", () => {
    expect(cents("0")).toBe("not_positive");
    expect(cents("0.00")).toBe("not_positive");
  });

  it("accepts the maximum amount", () => {
    expect(cents("100,000,000.00")).toBe(MAX_AMOUNT);
  });

  it("rejects amounts above the maximum", () => {
    expect(cents("100,000,000.01")).toBe("too_large");
  });
});

describe("formatUsd", () => {
  it("formats cents with separators and two decimals", () => {
    expect(formatUsd(123456n)).toBe("$1,234.56");
  });

  it("pads small amounts", () => {
    expect(formatUsd(5n)).toBe("$0.05");
  });

  it("prefixes negative values with a minus sign", () => {
    expect(formatUsd(-123456n)).toBe("-$1,234.56");
  });

  it("adds a plus sign to positive values when signed", () => {
    expect(formatUsd(500n, { signed: true })).toBe("+$5.00");
  });

  it("keeps the minus sign on negative values when signed", () => {
    expect(formatUsd(-500n, { signed: true })).toBe("-$5.00");
  });

  it("formats zero without a sign even when signed", () => {
    expect(formatUsd(0n, { signed: true })).toBe("$0.00");
    expect(formatUsd(0n)).toBe("$0.00");
  });
});

describe("sumCents", () => {
  it("returns zero for no values", () => {
    expect(sumCents([])).toBe(0n);
  });

  it("adds values from any iterable", () => {
    expect(sumCents(new Set([100n, 250n]))).toBe(350n);
  });

  it("equals a reduce with addition", () => {
    fc.assert(
      fc.property(
        fc.array(fc.bigInt({ min: -MAX_AMOUNT, max: MAX_AMOUNT })),
        (values) => {
          expect(sumCents(values)).toBe(values.reduce((a, b) => a + b, 0n));
        },
      ),
    );
  });
});

describe("isPositiveCents", () => {
  it("is true only for values above zero", () => {
    expect(isPositiveCents(1n)).toBe(true);
    expect(isPositiveCents(0n)).toBe(false);
    expect(isPositiveCents(-1n)).toBe(false);
  });
});

describe("formatUsd and parseUsd together", () => {
  it("round-trips every valid amount", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 1n, max: MAX_AMOUNT }), (value) => {
        expect(parseUsd(formatUsd(value))).toEqual({ ok: true, cents: value });
      }),
    );
  });
});
