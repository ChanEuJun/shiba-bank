import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  durationSeconds,
  movedOffset,
  offsetWords,
  simulatedNow,
} from "@/core/clock";

const wall = new Date("2026-12-01T10:00:00.000Z");

describe("simulated clock", () => {
  it("equals the wall clock when the offset is zero", () => {
    expect(simulatedNow(wall, 0n).toISOString()).toBe(wall.toISOString());
  });

  it("moves the wall clock forward by the offset in seconds", () => {
    expect(simulatedNow(wall, 172_800n).toISOString()).toBe(
      "2026-12-03T10:00:00.000Z",
    );
    expect(simulatedNow(wall, 1n).getTime() - wall.getTime()).toBe(1000);
  });

  it("converts days, hours and minutes to seconds", () => {
    expect(durationSeconds({ days: 2, hours: 0, minutes: 0 })).toEqual({
      ok: true,
      seconds: 172_800n,
    });
    expect(durationSeconds({ days: 0, hours: 1, minutes: 0 })).toEqual({
      ok: true,
      seconds: 3_600n,
    });
    expect(durationSeconds({ days: 0, hours: 0, minutes: 1 })).toEqual({
      ok: true,
      seconds: 60n,
    });
  });

  it("rejects an empty duration", () => {
    expect(durationSeconds({ days: 0, hours: 0, minutes: 0 })).toEqual({
      ok: false,
      reason: "not_positive",
    });
  });

  it("accepts ten years and rejects anything longer", () => {
    expect(durationSeconds({ days: 3650, hours: 0, minutes: 0 }).ok).toBe(true);
    expect(durationSeconds({ days: 3650, hours: 0, minutes: 1 })).toEqual({
      ok: false,
      reason: "too_long",
    });
  });

  it("adds a forward move to the offset and subtracts a back move", () => {
    expect(movedOffset(100n, 50n, "forward")).toEqual({
      ok: true,
      offsetSeconds: 150n,
    });
    expect(movedOffset(100n, 50n, "back")).toEqual({
      ok: true,
      offsetSeconds: 50n,
    });
    expect(movedOffset(100n, 100n, "back")).toEqual({
      ok: true,
      offsetSeconds: 0n,
    });
  });

  it("refuses to move the clock back before real time", () => {
    expect(movedOffset(100n, 101n, "back")).toEqual({
      ok: false,
      reason: "before_real_time",
    });
  });

  it("moves the simulated clock by exactly the duration in either direction", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 1_000_000n }),
        fc.bigInt({ min: 1n, max: 1_000_000n }),
        fc.constantFrom("forward" as const, "back" as const),
        (offset, seconds, direction) => {
          const moved = movedOffset(offset, seconds, direction);
          if (!moved.ok) {
            expect(direction).toBe("back");
            expect(seconds > offset).toBe(true);
            return;
          }
          expect(moved.offsetSeconds >= 0n).toBe(true);
          const before = simulatedNow(wall, offset).getTime();
          const after = simulatedNow(wall, moved.offsetSeconds).getTime();
          const sign = direction === "forward" ? 1 : -1;
          expect(after - before).toBe(sign * Number(seconds) * 1000);
        },
      ),
    );
  });

  it("forward then back by the same duration returns to the start", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 1_000_000n }),
        fc.bigInt({ min: 1n, max: 1_000_000n }),
        (offset, seconds) => {
          const forward = movedOffset(offset, seconds, "forward");
          if (!forward.ok) throw new Error("forward refused");
          expect(movedOffset(forward.offsetSeconds, seconds, "back")).toEqual({
            ok: true,
            offsetSeconds: offset,
          });
        },
      ),
    );
  });

  it("describes the offset in plain words", () => {
    expect(offsetWords(0n)).toBe("Real time");
    expect(offsetWords(172_800n)).toBe("2 days ahead of real time");
    expect(offsetWords(86_400n + 3_600n + 60n)).toBe(
      "1 day 1 hour 1 minute ahead of real time",
    );
    expect(offsetWords(30n)).toBe("30 seconds ahead of real time");
  });
});
