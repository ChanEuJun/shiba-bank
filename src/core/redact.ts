const PAN_IN_TEXT = /(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/g;
const DIGIT = /\d/g;
const PAN_KEY = /^(pan|card_?number|primary_account_number)$/i;
const MASK = "*";

function maskDigitsButLastFour(match: string): string {
  const total = match.match(DIGIT)?.length ?? 0;
  let seen = 0;
  return match.replace(DIGIT, (digit) => {
    seen += 1;
    return seen > total - 4 ? digit : MASK;
  });
}

function maskAllButLastFour(digits: string): string {
  return `${MASK.repeat(Math.max(digits.length - 4, 0))}${digits.slice(-4)}`;
}

export function redactPan(value: unknown): unknown {
  if (typeof value === "string") {
    return value.replace(PAN_IN_TEXT, maskDigitsButLastFour);
  }
  if (typeof value === "number") {
    const text = String(value);
    const masked = text.replace(PAN_IN_TEXT, maskDigitsButLastFour);
    return masked === text ? value : masked;
  }
  if (Array.isArray(value)) {
    return value.map(redactPan);
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [
        key,
        PAN_KEY.test(key) &&
        (typeof inner === "string" || typeof inner === "number")
          ? maskAllButLastFour(String(inner))
          : redactPan(inner),
      ]),
    );
  }
  return value;
}
