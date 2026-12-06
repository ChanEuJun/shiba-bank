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

export const CLOCK_DIRECTIONS = ["forward", "back"] as const;

export type ClockDirection = (typeof CLOCK_DIRECTIONS)[number];

export type OffsetResult =
  | { ok: true; offsetSeconds: bigint }
  | { ok: false; reason: "before_real_time" };

export function movedOffset(
  offsetSeconds: bigint,
  seconds: bigint,
  direction: ClockDirection,
): OffsetResult {
  const next =
    direction === "forward" ? offsetSeconds + seconds : offsetSeconds - seconds;
  if (next < 0n) {
    return { ok: false, reason: "before_real_time" };
  }
  return { ok: true, offsetSeconds: next };
}

function unit(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

export function offsetWords(offsetSeconds: bigint): string {
  const total = Number(offsetSeconds);
  if (total <= 0) {
    return "Real time";
  }
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  const parts = [
    days > 0 ? unit(days, "day") : null,
    hours > 0 ? unit(hours, "hour") : null,
    minutes > 0 ? unit(minutes, "minute") : null,
  ].filter((part) => part !== null);
  const span = parts.length === 0 ? unit(total, "second") : parts.join(" ");
  return `${span} ahead of real time`;
}
