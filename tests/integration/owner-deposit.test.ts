import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { pool } from "@/db/client";
import { openBusiness } from "@/db/open-business";
import { scopedTo } from "@/db/scoped";

afterAll(async () => {
  await pool().end();
});

describe("owner deposit account", () => {
  it("surfaces Increase routing from the funding account row", async () => {
    const accountId = `acct_${randomUUID()}`;
    const result = await openBusiness(
      {
        name: `Deposit ${randomUUID()}`,
        handle: `dep-${randomUUID()}`,
        password: "secret",
      },
      {
        async createIncreaseAccount() {
          return {
            accountId,
            routingNumber: "021000021",
            accountNumberLastFour: "9876",
            accountNumberId: `acn_${randomUUID()}`,
          };
        },
      },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.reason);
    }
    const home = await scopedTo({
      role: "owner",
      businessId: result.businessId,
    }).home();
    expect(home?.deposit).toEqual({
      providerRef: accountId,
      routingNumber: "021000021",
      accountNumberLastFour: "9876",
    });
  });

  it("hides another business deposit from the scoped owner", async () => {
    const mine = await openBusiness({
      name: `Mine ${randomUUID()}`,
      handle: `mine-${randomUUID()}`,
      password: "secret",
    });
    const theirs = await openBusiness(
      {
        name: `Theirs ${randomUUID()}`,
        handle: `theirs-${randomUUID()}`,
        password: "secret",
      },
      {
        async createIncreaseAccount() {
          return {
            accountId: `acct_${randomUUID()}`,
            routingNumber: "110000000",
            accountNumberLastFour: "1111",
            accountNumberId: `acn_${randomUUID()}`,
          };
        },
      },
    );
    expect(mine.ok && theirs.ok).toBe(true);
    if (!mine.ok || !theirs.ok) {
      throw new Error("open failed");
    }
    const home = await scopedTo({
      role: "owner",
      businessId: mine.businessId,
    }).home();
    expect(home?.deposit).toBeNull();
  });
});
