import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { readBalance } from "@/db/balances";
import { pool, tx } from "@/db/client";
import { armFault } from "@/db/faults";
import { lockBusiness } from "@/db/ledger";
import { loadDeliveries, loadEventTrail, loadTimeline } from "@/db/ops-read";
import { processEvent } from "@/db/pipeline";
import {
  authorise,
  clear,
  createFundedBusiness,
  moveClock,
  replayDropped,
  resend,
  reverse,
  SIM_MERCHANT,
} from "@/db/sim";
import { fakeDelivery, fakeEventId } from "@/providers/fake/events";

afterAll(async () => {
  await pool().end();
});

function figures(row: {
  balances: { recorded: bigint; cardHolds: bigint; available: bigint };
}): bigint[] {
  return [
    row.balances.recorded,
    row.balances.cardHolds,
    row.balances.available,
  ];
}

describe("ops timeline and trail", () => {
  it("shows every event of the specified scenario with its outcome and balances", async () => {
    const created = await createFundedBusiness({
      name: `Timeline ${randomUUID()}`,
      amount: 50000n,
    });
    if (!created.ok) {
      throw new Error("create failed");
    }
    const businessId = created.businessId;
    const authorised = await authorise({ businessId, amount: 8000n });
    if (!authorised.ok || authorised.authorizationToken === undefined) {
      throw new Error("authorise failed");
    }
    const token = authorised.authorizationToken;
    await moveClock({
      businessId,
      seconds: 2n * 86_400n,
      direction: "forward",
    });
    const cleared = await clear({
      businessId,
      authorizationToken: token,
      amount: 6500n,
    });
    if (!cleared.ok) {
      throw new Error("clear failed");
    }
    const resent = await resend({ businessId, eventId: cleared.eventId });
    expect(resent.ok && resent.outcome).toBe("duplicate");
    const reversed = await reverse({
      businessId,
      authorizationToken: token,
      amount: 6500n,
    });
    expect(reversed.ok && reversed.outcome).toBe("applied");

    const staleId = fakeEventId();
    const staleAt = new Date(reversed.ok ? reversed.balances.now : "");
    const stale = await processEvent(
      fakeDelivery(staleId, {
        type: "card_authorization",
        businessId,
        occurredAt: staleAt,
        authorizationToken: token,
        cardId: created.cardId,
        merchantDescriptor: SIM_MERCHANT,
        amount: 8000n,
      }),
      staleAt,
    );
    expect(stale).toEqual({ status: "stale" });

    const timeline = await loadTimeline(businessId);
    if (timeline === null) {
      throw new Error("no timeline");
    }
    const stepNows = [created, authorised, cleared, resent, reversed].map(
      (step) => (step.ok ? step.balances.now : "failed"),
    );
    stepNows.push(staleAt.toISOString());
    expect(timeline.rows.map((row) => row.at.toISOString())).toEqual(stepNows);
    expect(
      timeline.rows.map((row) => [row.eventType, row.outcome, ...figures(row)]),
    ).toEqual([
      ["credit_received", "applied", 50000n, 0n, 50000n],
      ["card_authorization", "applied", 50000n, 8000n, 42000n],
      ["card_clearing", "applied", 43500n, 0n, 43500n],
      ["card_clearing", "duplicate", 43500n, 0n, 43500n],
      ["card_reversal", "applied", 50000n, 0n, 50000n],
      ["card_authorization", "stale", 50000n, 0n, 50000n],
    ]);
    const stored = await pool().query(
      "SELECT status FROM provider_events WHERE event_id = $1",
      [staleId],
    );
    expect(stored.rows).toEqual([{ status: "stale" }]);
    expect(timeline.rows[3]?.providerEventId).toBe(cleared.eventId);

    const last = timeline.rows.at(-1);
    if (last === undefined) {
      throw new Error("no rows");
    }
    const current = await tx(async (c) => {
      await lockBusiness(c, businessId);
      return readBalance(c, businessId, last.at);
    });
    expect(last.balances).toEqual(current);

    const clearingRow = timeline.rows[2];
    if (clearingRow === undefined) {
      throw new Error("no clearing row");
    }
    const trail = await loadEventTrail(clearingRow.eventId);
    if (trail === null) {
      throw new Error("no trail");
    }
    expect(trail.decision).toBe("applied");
    expect(trail.authorisation).toMatchObject({
      token,
      lastFour: "4242",
      amount: 8000n,
    });
    expect(trail.holds).toHaveLength(1);
    expect(
      trail.holds[0]?.events.map((event) => [
        event.type,
        event.amount,
        event.fromThisEvent,
      ]),
    ).toEqual([
      ["captured", 6500n, true],
      ["released", 1500n, true],
    ]);
    expect(trail.entries).toHaveLength(1);
    expect(trail.entries[0]?.kind).toBe("card_settlement");
    expect(
      trail.entries[0]?.lines.map((line) => [
        line.account.split(":")[0],
        line.direction,
        line.amount,
      ]),
    ).toEqual([
      ["customer_deposits", "debit", 6500n],
      ["card_settlement_clearing", "credit", 6500n],
    ]);
    expect(trail.balancesAfter).toMatchObject({
      recorded: 43500n,
      cardHolds: 0n,
      available: 43500n,
    });
    expect(trail.deliveries.map((delivery) => delivery.outcome)).toEqual([
      "accepted",
      "duplicate",
    ]);
    expect(trail.payloadSha256).toMatch(/^[0-9a-f]{64}$/);

    const reversalRow = timeline.rows[4];
    const reversalTrail = await loadEventTrail(reversalRow?.eventId ?? "0");
    expect(reversalTrail?.entries[0]?.links).toEqual([
      {
        kind: "reverses",
        direction: "from",
        entryId: trail.entries[0]?.entryId,
        amount: 6500n,
      },
    ]);

    const log = await loadDeliveries(1000);
    const mine = log.filter((row) => row.businessId === businessId);
    expect(mine.map((row) => row.outcome).sort()).toEqual([
      "accepted",
      "accepted",
      "accepted",
      "accepted",
      "duplicate",
      "stale",
    ]);
    const times = mine.map((row) => row.at.getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
  });

  it("writes the delivery with the event and rolls both back when the delivery cannot be written", async () => {
    const created = await createFundedBusiness({
      name: `Atomic ${randomUUID()}`,
      amount: 1000n,
    });
    if (!created.ok) {
      throw new Error("create failed");
    }
    const eventId = fakeEventId();
    const delivery = fakeDelivery(eventId, {
      type: "credit_received",
      businessId: created.businessId,
      occurredAt: new Date(),
      amount: 500n,
    });
    await expect(
      processEvent(delivery, new Date(), async () => {
        throw new Error("delivery log unavailable");
      }),
    ).rejects.toThrow("delivery log unavailable");
    const events = await pool().query(
      "SELECT 1 FROM provider_events WHERE event_id = $1",
      [eventId],
    );
    expect(events.rowCount).toBe(0);
    const entries = await pool().query(
      "SELECT 1 FROM journal_entries WHERE business_id = $1",
      [created.businessId],
    );
    expect(entries.rowCount).toBe(1);
  });

  it("credits a replayed delivery, not the one the fault dropped", async () => {
    const created = await createFundedBusiness({
      name: `Dropped ${randomUUID()}`,
      amount: 50000n,
    });
    if (!created.ok) {
      throw new Error("create failed");
    }
    const businessId = created.businessId;
    const authorised = await authorise({ businessId, amount: 2000n });
    if (!authorised.ok || authorised.authorizationToken === undefined) {
      throw new Error("authorise failed");
    }
    await armFault({
      businessId,
      kind: "drop_next_webhook",
      actorUserId: null,
    });
    const dropped = await clear({
      businessId,
      authorizationToken: authorised.authorizationToken,
      amount: 2000n,
    });
    if (!dropped.ok) {
      throw new Error("clear failed");
    }
    expect(dropped.outcome).toBe("dropped_by_fault");
    const replayed = await replayDropped({
      businessId,
      eventId: dropped.eventId,
      actorUserId: null,
    });
    expect(replayed.ok && replayed.outcome).toBe("applied");

    const timeline = await loadTimeline(businessId);
    const clearing = timeline?.rows.filter(
      (row) => row.providerEventId === dropped.eventId,
    );
    expect(clearing?.map((row) => [row.outcome, ...figures(row)])).toEqual([
      ["applied", 48000n, 0n, 48000n],
    ]);
  });

  it("returns null for a business or event that does not exist", async () => {
    expect(await loadTimeline("999999999999")).toBeNull();
    expect(await loadEventTrail("999999999999")).toBeNull();
  });
});
