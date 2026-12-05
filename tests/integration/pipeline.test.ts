import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import type { NormalisedEvent } from "@/core/events";
import { readBalance } from "@/db/balances";
import { pool, tx } from "@/db/client";
import { lockBusiness, placeHold } from "@/db/ledger";
import { processEvent } from "@/db/pipeline";
import { fakeDelivery, fakeEventId } from "@/providers/fake/events";

const DAY_MS = 86_400_000;
const START = new Date("2026-12-01T10:00:00.000Z");

function day(days: number): Date {
  return new Date(START.getTime() + days * DAY_MS);
}

async function scalar(sql: string, params: unknown[] = []): Promise<string> {
  const { rows } = await pool().query(sql, params);
  return String(Object.values(rows[0])[0]);
}

type World = { businessId: string; cardId: string; token: string };

async function newWorld(): Promise<World> {
  const businessId = await scalar(
    "INSERT INTO businesses (name, is_test) VALUES ($1, true) RETURNING id::text",
    [`pipeline_${randomUUID()}`],
  );
  const cardId = await scalar(
    "INSERT INTO cards (business_id, provider, provider_token, last_four, status) VALUES ($1, 'fake', $2, '4242', 'open') RETURNING id::text",
    [businessId, `card_${randomUUID()}`],
  );
  return { businessId, cardId, token: `auth_${randomUUID()}` };
}

function cardFields(world: World, days: number, amount: bigint) {
  return {
    businessId: world.businessId,
    occurredAt: day(days),
    authorizationToken: world.token,
    cardId: world.cardId,
    merchantDescriptor: "BAKERY",
    amount,
  };
}

async function balance(world: World, days: number) {
  return tx(async (c) => {
    await lockBusiness(c, world.businessId);
    return readBalance(c, world.businessId, day(days));
  });
}

async function send(eventId: string, event: NormalisedEvent, days: number) {
  return processEvent(fakeDelivery(eventId, event), day(days));
}

async function entryCount(world: World): Promise<number> {
  return Number(
    await scalar(
      "SELECT count(*) FROM journal_entries WHERE business_id = $1",
      [world.businessId],
    ),
  );
}

afterAll(async () => {
  await pool().end();
});

describe("event pipeline", () => {
  it("charges a settlement sent twice once", async () => {
    const world = await newWorld();
    await send(
      fakeEventId(),
      { type: "card_authorization", ...cardFields(world, 0, 80n) },
      0,
    );
    const clearingId = fakeEventId();
    const clearing: NormalisedEvent = {
      type: "card_clearing",
      ...cardFields(world, 2, 65n),
    };
    const first = await send(clearingId, clearing, 2);
    const second = await send(clearingId, clearing, 2);
    expect(first.status).toBe("applied");
    expect(second).toEqual({ status: "duplicate" });
    expect(await entryCount(world)).toBe(1);
    expect((await balance(world, 3)).recorded).toBe(-65n);
  });

  it("reports a conflict and posts nothing when an id arrives with another payload", async () => {
    const world = await newWorld();
    await send(
      fakeEventId(),
      { type: "card_authorization", ...cardFields(world, 0, 80n) },
      0,
    );
    const clearingId = fakeEventId();
    await send(
      clearingId,
      { type: "card_clearing", ...cardFields(world, 2, 65n) },
      2,
    );
    const outcome = await send(
      clearingId,
      { type: "card_clearing", ...cardFields(world, 2, 99n) },
      2,
    );
    expect(outcome).toEqual({ status: "conflict" });
    expect(await entryCount(world)).toBe(1);
    expect((await balance(world, 3)).recorded).toBe(-65n);
  });

  it("parks a reversal that arrives before its settlement and applies it afterwards", async () => {
    const world = await newWorld();
    await send(
      fakeEventId(),
      {
        type: "credit_received",
        businessId: world.businessId,
        occurredAt: day(0),
        amount: 500n,
      },
      0,
    );
    await send(
      fakeEventId(),
      { type: "card_authorization", ...cardFields(world, 0, 80n) },
      0,
    );
    const reversalId = fakeEventId();
    const parked = await send(
      reversalId,
      { type: "card_reversal", ...cardFields(world, 3, 65n) },
      3,
    );
    expect(parked).toEqual({ status: "parked" });
    expect((await balance(world, 4)).recorded).toBe(500n);
    const settled = await send(
      fakeEventId(),
      { type: "card_clearing", ...cardFields(world, 2, 65n) },
      4,
    );
    expect(settled).toMatchObject({ status: "applied", unparked: 1 });
    const after = await balance(world, 4);
    expect(after.recorded).toBe(500n);
    expect(after.available).toBe(500n);
    const status = await scalar(
      "SELECT status FROM provider_events WHERE provider = 'fake' AND event_id = $1",
      [reversalId],
    );
    expect(status).toBe("applied");
    expect(
      await scalar(
        `SELECT count(*) FROM entry_links k JOIN journal_entries e ON e.id = k.from_entry_id
         WHERE e.business_id = $1 AND k.kind = 'reverses' AND k.linked_by = 'auto'`,
        [world.businessId],
      ),
    ).toBe("1");
  });

  it("follows the section 4 money path", async () => {
    const world = await newWorld();
    const funded = await send(
      fakeEventId(),
      {
        type: "credit_received",
        businessId: world.businessId,
        occurredAt: day(0),
        amount: 50000n,
      },
      0,
    );
    expect(funded.status).toBe("applied");
    let now = await balance(world, 0);
    expect([now.recorded, now.available]).toEqual([50000n, 50000n]);

    await send(
      fakeEventId(),
      { type: "card_authorization", ...cardFields(world, 0, 8000n) },
      0,
    );
    now = await balance(world, 0);
    expect([now.recorded, now.cardHolds, now.available]).toEqual([
      50000n,
      8000n,
      42000n,
    ]);

    now = await balance(world, 2);
    expect([now.recorded, now.cardHolds, now.available]).toEqual([
      50000n,
      8000n,
      42000n,
    ]);

    const clearingId = fakeEventId();
    const clearing: NormalisedEvent = {
      type: "card_clearing",
      ...cardFields(world, 2, 6500n),
    };
    await send(clearingId, clearing, 2);
    now = await balance(world, 2);
    expect([now.recorded, now.cardHolds, now.available]).toEqual([
      43500n,
      0n,
      43500n,
    ]);

    expect(await send(clearingId, clearing, 2)).toEqual({
      status: "duplicate",
    });
    now = await balance(world, 2);
    expect([now.recorded, now.available]).toEqual([43500n, 43500n]);

    await send(
      fakeEventId(),
      { type: "card_reversal", ...cardFields(world, 3, 6500n) },
      3,
    );
    now = await balance(world, 3);
    expect([now.recorded, now.cardHolds, now.available]).toEqual([
      50000n,
      0n,
      50000n,
    ]);

    expect(
      await scalar(
        `SELECT count(*) FROM entry_links k JOIN journal_entries e ON e.id = k.from_entry_id
         WHERE e.business_id = $1 AND k.kind = 'reverses'`,
        [world.businessId],
      ),
    ).toBe("1");
    expect(
      await scalar(
        `SELECT COALESCE(sum(CASE l.direction WHEN 'credit' THEN l.amount ELSE -l.amount END), 0)
         FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
         JOIN ledger_accounts a ON a.id = l.account_id
         WHERE e.business_id = $1 AND a.kind = 'card_settlement_clearing'`,
        [world.businessId],
      ),
    ).toBe("0");
  });

  it("settles a funding pull and links its return to the settlement", async () => {
    const world = await newWorld();
    const accountId = await scalar(
      "INSERT INTO external_accounts (business_id, kind, name, routing_number, account_number_last_four, status) VALUES ($1, 'funding_account', 'x', '110000000', '0000', 'verified') RETURNING id::text",
      [world.businessId],
    );
    const providerTransferId = `tr_${randomUUID()}`;
    await pool().query(
      "INSERT INTO ach_transfers (business_id, external_account_id, direction, amount, state, provider_transfer_id) VALUES ($1, $2, 'funding_pull', 1000, 'created', $3)",
      [world.businessId, accountId, providerTransferId],
    );
    const fields = {
      businessId: world.businessId,
      providerTransferId,
      amount: 1000n,
    };
    await send(
      fakeEventId(),
      { type: "pull_settled", occurredAt: day(1), ...fields },
      1,
    );
    let now = await balance(world, 1);
    expect([now.recorded, now.notYetAvailable, now.available]).toEqual([
      1000n,
      1000n,
      0n,
    ]);
    await send(
      fakeEventId(),
      { type: "pull_returned", occurredAt: day(2), ...fields },
      2,
    );
    now = await balance(world, 2);
    expect([now.recorded, now.available]).toEqual([0n, 0n]);
    expect(
      await scalar(
        `SELECT count(*) FROM entry_links k JOIN journal_entries e ON e.id = k.from_entry_id
         WHERE e.business_id = $1 AND k.kind = 'returns'`,
        [world.businessId],
      ),
    ).toBe("1");
  });

  it("applies parked children in the order they occurred", async () => {
    const world = await newWorld();
    await send(
      fakeEventId(),
      { type: "card_reversal", ...cardFields(world, 5, 5n) },
      6,
    );
    await send(
      fakeEventId(),
      { type: "card_clearing", ...cardFields(world, 4, 20n) },
      6,
    );
    await send(
      fakeEventId(),
      { type: "card_clearing", ...cardFields(world, 2, 30n) },
      6,
    );
    const outcome = await send(
      fakeEventId(),
      { type: "card_authorization", ...cardFields(world, 0, 80n) },
      6,
    );
    expect(outcome).toMatchObject({ status: "applied", unparked: 3 });
    const { rows } = await pool().query(
      "SELECT kind, effective_at FROM journal_entries WHERE business_id = $1 ORDER BY id",
      [world.businessId],
    );
    expect(rows.map((row) => row.kind)).toEqual([
      "card_settlement",
      "card_settlement",
      "card_reversal",
    ]);
    expect(rows.map((row) => row.effective_at.getTime())).toEqual([
      day(2).getTime(),
      day(4).getTime(),
      day(5).getTime(),
    ]);
  });

  it("rolls back everything when an effect fails and applies on retry", async () => {
    const world = await newWorld();
    await send(
      fakeEventId(),
      { type: "card_authorization", ...cardFields(world, 0, 80n) },
      0,
    );
    const clearingId = fakeEventId();
    await expect(
      send(
        clearingId,
        { type: "card_clearing", ...cardFields(world, 2, 0n) },
        2,
      ),
    ).rejects.toThrow(/pipeline aborted/);
    expect(
      await scalar(
        "SELECT count(*) FROM provider_events WHERE provider = 'fake' AND event_id = $1",
        [clearingId],
      ),
    ).toBe("0");
    expect(
      await scalar(
        "SELECT count(*) FROM hold_events e JOIN holds h ON h.id = e.hold_id WHERE h.business_id = $1",
        [world.businessId],
      ),
    ).toBe("0");
    const retry = await send(
      clearingId,
      { type: "card_clearing", ...cardFields(world, 2, 65n) },
      2,
    );
    expect(retry.status).toBe("applied");
    expect((await balance(world, 3)).recorded).toBe(-65n);
  });

  it("captures only the held amount on an over-settlement and still posts all of it", async () => {
    const world = await newWorld();
    await send(
      fakeEventId(),
      { type: "card_authorization", ...cardFields(world, 0, 80n) },
      0,
    );
    await send(
      fakeEventId(),
      { type: "card_clearing", ...cardFields(world, 2, 90n) },
      2,
    );
    const now = await balance(world, 2);
    expect([now.recorded, now.cardHolds, now.available]).toEqual([
      -90n,
      0n,
      -90n,
    ]);
    const { rows } = await pool().query(
      "SELECT e.type, e.amount::text AS amount FROM hold_events e JOIN holds h ON h.id = e.hold_id WHERE h.business_id = $1",
      [world.businessId],
    );
    expect(rows).toEqual([{ type: "captured", amount: "80" }]);
  });

  it("posts two clearings on one authorisation and holds only for the first", async () => {
    const world = await newWorld();
    await send(
      fakeEventId(),
      { type: "card_authorization", ...cardFields(world, 0, 100n) },
      0,
    );
    await send(
      fakeEventId(),
      { type: "card_clearing", ...cardFields(world, 1, 60n) },
      1,
    );
    await send(
      fakeEventId(),
      { type: "card_clearing", ...cardFields(world, 2, 30n) },
      2,
    );
    const now = await balance(world, 2);
    expect([now.recorded, now.cardHolds]).toEqual([-90n, 0n]);
    const { rows } = await pool().query(
      `SELECT e.type, e.amount::text AS amount, e.source_event_id IS NOT NULL AS sourced
       FROM hold_events e JOIN holds h ON h.id = e.hold_id WHERE h.business_id = $1 ORDER BY e.id`,
      [world.businessId],
    );
    expect(rows).toEqual([
      { type: "captured", amount: "60", sourced: true },
      { type: "released", amount: "40", sourced: true },
    ]);
  });

  it("stores the match rule and the linked amount of a partial reversal", async () => {
    const world = await newWorld();
    await send(
      fakeEventId(),
      { type: "card_authorization", ...cardFields(world, 0, 80n) },
      0,
    );
    await send(
      fakeEventId(),
      { type: "card_clearing", ...cardFields(world, 1, 65n) },
      1,
    );
    await send(
      fakeEventId(),
      { type: "card_reversal", ...cardFields(world, 2, 40n) },
      2,
    );
    const { rows } = await pool().query(
      `SELECT k.match_rule, k.linked_by, k.amount::text AS amount, k.kind
       FROM entry_links k JOIN journal_entries e ON e.id = k.from_entry_id WHERE e.business_id = $1`,
      [world.businessId],
    );
    expect(rows).toEqual([
      {
        match_rule: "card_descriptor_amount",
        linked_by: "auto",
        amount: "40",
        kind: "reverses",
      },
    ]);
  });

  it("releases an outbound payment's hold at submission, links its return and ignores a stale event", async () => {
    const world = await newWorld();
    const accountId = await scalar(
      "INSERT INTO external_accounts (business_id, kind, name, routing_number, account_number_last_four, status) VALUES ($1, 'payee', 'x', '110000000', '0000', 'verified') RETURNING id::text",
      [world.businessId],
    );
    const providerTransferId = `tr_${randomUUID()}`;
    const held = await tx((c) =>
      placeHold(c, {
        businessId: world.businessId,
        source: "ach_out",
        sourceRef: providerTransferId,
        amount: 100n,
        placedAt: day(0),
      }),
    );
    if (!held.ok) throw new Error("hold setup failed");
    await pool().query(
      "INSERT INTO ach_transfers (business_id, external_account_id, direction, amount, state, provider_transfer_id, hold_id) VALUES ($1, $2, 'outbound_payment', 100, 'created', $3, $4)",
      [world.businessId, accountId, providerTransferId, held.holdId],
    );
    await send(
      fakeEventId(),
      {
        type: "credit_received",
        businessId: world.businessId,
        occurredAt: day(0),
        amount: 500n,
      },
      0,
    );
    let now = await balance(world, 0);
    expect([now.recorded, now.outboundHolds, now.available]).toEqual([
      500n,
      100n,
      400n,
    ]);

    const fields = {
      businessId: world.businessId,
      providerTransferId,
      amount: 100n,
    };
    const submittedId = fakeEventId();
    await send(
      submittedId,
      { type: "outbound_submitted", occurredAt: day(1), ...fields },
      1,
    );
    now = await balance(world, 1);
    expect([now.recorded, now.outboundHolds, now.available]).toEqual([
      400n,
      0n,
      400n,
    ]);
    const { rows } = await pool().query(
      `SELECT e.type, e.amount::text AS amount, p.event_id
       FROM hold_events e JOIN provider_events p ON p.id = e.source_event_id WHERE e.hold_id = $1`,
      [held.holdId],
    );
    expect(rows).toEqual([
      { type: "released", amount: "100", event_id: submittedId },
    ]);

    await send(
      fakeEventId(),
      { type: "outbound_settled", occurredAt: day(2), ...fields },
      2,
    );
    const entriesBefore = await entryCount(world);
    const stale = await send(
      fakeEventId(),
      { type: "outbound_submitted", occurredAt: day(1), ...fields },
      3,
    );
    expect(stale).toEqual({ status: "applied", entryIds: [], unparked: 0 });
    expect(await entryCount(world)).toBe(entriesBefore);

    await send(
      fakeEventId(),
      { type: "outbound_returned", occurredAt: day(3), ...fields },
      3,
    );
    now = await balance(world, 3);
    expect(now.recorded).toBe(500n);
    const links = await pool().query(
      `SELECT k.amount::text AS amount, k.kind, o.kind AS original
       FROM entry_links k JOIN journal_entries e ON e.id = k.from_entry_id
       JOIN journal_entries o ON o.id = k.to_entry_id WHERE e.business_id = $1`,
      [world.businessId],
    );
    expect(links.rows).toEqual([
      { amount: "100", kind: "returns", original: "ach_out_submitted" },
    ]);
  });

  it("finds authorizations, transfers and parked events only within their own business", async () => {
    const owner = await newWorld();
    const other = await newWorld();
    await send(
      fakeEventId(),
      { type: "card_authorization", ...cardFields(owner, 0, 80n) },
      0,
    );
    const foreign = {
      ...cardFields(other, 2, 65n),
      authorizationToken: owner.token,
    };
    expect(
      await send(fakeEventId(), { type: "card_clearing", ...foreign }, 2),
    ).toEqual({ status: "parked" });
    expect((await balance(owner, 3)).recorded).toBe(0n);
    expect((await balance(other, 3)).recorded).toBe(0n);

    const accountId = await scalar(
      "INSERT INTO external_accounts (business_id, kind, name, routing_number, account_number_last_four, status) VALUES ($1, 'funding_account', 'x', '110000000', '0000', 'verified') RETURNING id::text",
      [owner.businessId],
    );
    const providerTransferId = `tr_${randomUUID()}`;
    await pool().query(
      "INSERT INTO ach_transfers (business_id, external_account_id, direction, amount, state, provider_transfer_id) VALUES ($1, $2, 'funding_pull', 10, 'created', $3)",
      [owner.businessId, accountId, providerTransferId],
    );
    const parked = await send(
      fakeEventId(),
      {
        type: "pull_settled",
        businessId: other.businessId,
        providerTransferId,
        amount: 10n,
        occurredAt: day(1),
      },
      1,
    );
    expect(parked).toEqual({ status: "parked" });

    const lateOwnerToken = `auth_${randomUUID()}`;
    const strayId = fakeEventId();
    await send(
      strayId,
      {
        type: "card_clearing",
        ...cardFields(other, 2, 5n),
        authorizationToken: lateOwnerToken,
      },
      2,
    );
    const arrival = await send(
      fakeEventId(),
      {
        type: "card_authorization",
        ...cardFields(owner, 0, 80n),
        authorizationToken: lateOwnerToken,
      },
      3,
    );
    expect(arrival).toMatchObject({ status: "applied", unparked: 0 });
    expect(
      await scalar("SELECT status FROM provider_events WHERE event_id = $1", [
        strayId,
      ]),
    ).toBe("parked");
  });

  it("serialises concurrent events on one business", async () => {
    for (let attempt = 0; attempt < 4; attempt++) {
      const world = await newWorld();
      await send(
        fakeEventId(),
        { type: "card_authorization", ...cardFields(world, 0, 80n) },
        0,
      );
      const reversalId = fakeEventId();
      const outcomes = await Promise.all([
        send(
          reversalId,
          { type: "card_reversal", ...cardFields(world, 3, 65n) },
          3,
        ),
        send(
          fakeEventId(),
          { type: "card_clearing", ...cardFields(world, 2, 65n) },
          3,
        ),
      ]);
      expect(outcomes.map((outcome) => outcome.status).sort()).toContain(
        "applied",
      );
      expect(
        await scalar(
          "SELECT status FROM provider_events WHERE provider = 'fake' AND event_id = $1",
          [reversalId],
        ),
      ).toBe("applied");
      expect((await balance(world, 4)).recorded).toBe(0n);
    }
  });

  it("keeps concurrent clearings from over-allocating one hold", async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const world = await newWorld();
      await send(
        fakeEventId(),
        { type: "card_authorization", ...cardFields(world, 0, 80n) },
        0,
      );
      const outcomes = await Promise.allSettled(
        [1, 2, 3, 4].map((offset) =>
          send(
            fakeEventId(),
            { type: "card_clearing", ...cardFields(world, offset, 30n) },
            5,
          ),
        ),
      );
      expect(outcomes.map((outcome) => outcome.status)).toEqual([
        "fulfilled",
        "fulfilled",
        "fulfilled",
        "fulfilled",
      ]);
      const now = await balance(world, 6);
      expect([now.recorded, now.cardHolds]).toEqual([-120n, 0n]);
      expect(
        await scalar(
          "SELECT COALESCE(sum(e.amount), 0) FROM hold_events e JOIN holds h ON h.id = e.hold_id WHERE h.business_id = $1",
          [world.businessId],
        ),
      ).toBe("80");
    }
  });
});
