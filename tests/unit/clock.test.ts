import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { advancedOffset, durationSeconds, simulatedNow } from "@/core/clock";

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

  it("adds an advance to the offset", () => {
    expect(advancedOffset(100n, 50n)).toBe(150n);
  });

  it("never moves the simulated clock backwards when advanced", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 1_000_000n }),
        fc.bigInt({ min: 1n, max: 1_000_000n }),
        (offset, advance) => {
          const before = simulatedNow(wall, offset).getTime();
          const after = simulatedNow(wall, advancedOffset(offset, advance));
          expect(after.getTime() - before).toBe(Number(advance) * 1000);
        },
      ),
    );
  });
});
