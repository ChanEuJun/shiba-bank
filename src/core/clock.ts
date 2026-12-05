const SECOND_MS = 1000;
const MAX_ADVANCE_DAYS = 3650;

export type Duration = { days: number; hours: number; minutes: number };

export type DurationResult =
  | { ok: true; seconds: bigint }
  | { ok: false; reason: "not_positive" | "too_long" };

export function durationSeconds(duration: Duration): DurationResult {
  const seconds =
    duration.days * 86_400 + duration.hours * 3_600 + duration.minutes * 60;
  if (seconds <= 0) {
    return { ok: false, reason: "not_positive" };
  }
  if (seconds > MAX_ADVANCE_DAYS * 86_400) {
    return { ok: false, reason: "too_long" };
  }
  return { ok: true, seconds: BigInt(seconds) };
}

export function simulatedNow(wall: Date, offsetSeconds: bigint): Date {
  return new Date(wall.getTime() + Number(offsetSeconds) * SECOND_MS);
}

export function advancedOffset(
  offsetSeconds: bigint,
  advanceSeconds: bigint,
): bigint {
  return offsetSeconds + advanceSeconds;
}
