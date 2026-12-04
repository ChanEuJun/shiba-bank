import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  addBankingDays,
  fundsAvailableAt,
  isBankingDay,
} from "@/core/banking-days";

const friday = new Date("2026-12-04T10:00:00.000Z");
const saturday = new Date("2026-12-05T10:00:00.000Z");
const sunday = new Date("2026-12-06T23:00:00.000Z");
const monday = new Date("2026-12-07T10:00:00.000Z");

describe("isBankingDay", () => {
  it("treats Monday to Friday as banking days", () => {
    expect(isBankingDay(monday)).toBe(true);
    expect(isBankingDay(friday)).toBe(true);
  });

  it("treats Saturday and Sunday as non-banking days", () => {
    expect(isBankingDay(saturday)).toBe(false);
    expect(isBankingDay(sunday)).toBe(false);
  });

  it("uses the UTC weekday", () => {
    expect(isBankingDay(new Date("2026-12-05T00:30:00.000Z"))).toBe(false);
    expect(isBankingDay(new Date("2026-12-04T23:30:00.000Z"))).toBe(true);
  });
});

describe("addBankingDays", () => {
  it("skips the weekend from Friday", () => {
    expect(addBankingDays(friday, 2).toISOString()).toBe(
      "2026-12-08T10:00:00.000Z",
    );
  });

  it("stays within the week from Monday", () => {
    expect(addBankingDays(monday, 2).toISOString()).toBe(
      "2026-12-09T10:00:00.000Z",
    );
  });

  it("counts from Saturday as if the weekend were not there", () => {
    expect(addBankingDays(saturday, 2).toISOString()).toBe(
      "2026-12-08T10:00:00.000Z",
    );
  });

  it("moves Sunday evening to Monday evening for one day", () => {
    expect(addBankingDays(sunday, 1).toISOString()).toBe(
      "2026-12-07T23:00:00.000Z",
    );
  });

  it("returns the same instant for zero days", () => {
    expect(addBankingDays(saturday, 0).getTime()).toBe(saturday.getTime());
  });

  it("does not mutate the input", () => {
    const input = new Date(friday.getTime());
    addBankingDays(input, 5);
    expect(input.getTime()).toBe(friday.getTime());
  });

  it("throws for negative or fractional days", () => {
    expect(() => addBankingDays(friday, -1)).toThrow(
      new RangeError("days must be a non-negative integer"),
    );
    expect(() => addBankingDays(friday, 1.5)).toThrow(
      new RangeError("days must be a non-negative integer"),
    );
  });

  it("always lands on a banking day when adding at least one day", () => {
    fc.assert(
      fc.property(
        fc.date({
          min: new Date("2020-01-01"),
          max: new Date("2035-01-01"),
          noInvalidDate: true,
        }),
        fc.integer({ min: 1, max: 60 }),
        (at, days) => {
          expect(isBankingDay(addBankingDays(at, days))).toBe(true);
        },
      ),
    );
  });

  it("never moves earlier when more days are added", () => {
    fc.assert(
      fc.property(
        fc.date({
          min: new Date("2020-01-01"),
          max: new Date("2035-01-01"),
          noInvalidDate: true,
        }),
        fc.integer({ min: 0, max: 60 }),
        fc.integer({ min: 0, max: 60 }),
        (at, a, b) => {
          const low = Math.min(a, b);
          const high = Math.max(a, b);
          expect(addBankingDays(at, low).getTime()).toBeLessThanOrEqual(
            addBankingDays(at, high).getTime(),
          );
        },
      ),
    );
  });
});

describe("fundsAvailableAt", () => {
  it("is two banking days after settlement", () => {
    expect(fundsAvailableAt(friday).toISOString()).toBe(
      "2026-12-08T10:00:00.000Z",
    );
    expect(fundsAvailableAt(monday).toISOString()).toBe(
      "2026-12-09T10:00:00.000Z",
    );
  });
});
