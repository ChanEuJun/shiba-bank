export type Cents = bigint;

export const MAX_AMOUNT: Cents = 10_000_000_000n;

export type ParseUsdResult =
  | { ok: true; cents: Cents }
  | {
      ok: false;
      reason:
        | "empty"
        | "invalid_format"
        | "too_many_decimals"
        | "not_positive"
        | "too_large";
    };

const WHOLE_PATTERN = /^(?:\d+|\d{1,3}(?:,\d{3})+)$/;
const FRACTION_PATTERN = /^\d+$/;

export function parseUsd(input: string): ParseUsdResult {
  const trimmed = input.trim();
  if (trimmed === "") {
    return { ok: false, reason: "empty" };
  }
  const body = trimmed.startsWith("$") ? trimmed.slice(1) : trimmed;
  const parts = body.split(".");
  if (parts.length > 2) {
    return { ok: false, reason: "invalid_format" };
  }
  const whole = parts[0] ?? "";
  const fraction = parts[1];
  if (whole === "" && fraction === undefined) {
    return { ok: false, reason: "invalid_format" };
  }
  if (whole !== "" && !WHOLE_PATTERN.test(whole)) {
    return { ok: false, reason: "invalid_format" };
  }
  if (fraction !== undefined && !FRACTION_PATTERN.test(fraction)) {
    return { ok: false, reason: "invalid_format" };
  }
  if (fraction !== undefined && fraction.length > 2) {
    return { ok: false, reason: "too_many_decimals" };
  }
  const digits = whole.replaceAll(",", "") || "0";
  const cents = BigInt(digits) * 100n + BigInt((fraction ?? "").padEnd(2, "0"));
  if (cents <= 0n) {
    return { ok: false, reason: "not_positive" };
  }
  if (cents > MAX_AMOUNT) {
    return { ok: false, reason: "too_large" };
  }
  return { ok: true, cents };
}

export function formatUsd(
  cents: Cents,
  options?: { signed?: boolean },
): string {
  const negative = cents < 0n;
  const magnitude = negative ? -cents : cents;
  const dollars = (magnitude / 100n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const remainder = (magnitude % 100n).toString().padStart(2, "0");
  const body = `$${dollars}.${remainder}`;
  if (negative) {
    return `-${body}`;
  }
  if (options?.signed === true && magnitude > 0n) {
    return `+${body}`;
  }
  return body;
}

export function sumCents(values: Iterable<Cents>): Cents {
  let total: Cents = 0n;
  for (const value of values) {
    total += value;
  }
  return total;
}

export function isPositiveCents(value: Cents): boolean {
  return value > 0n;
}
