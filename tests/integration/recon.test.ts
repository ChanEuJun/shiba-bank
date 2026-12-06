import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { NormalisedEvent } from "@/core/events";
import { creditKey, type ProviderRecord } from "@/core/recon";
import { pool } from "@/db/client";
import { encodeEvent } from "@/db/event-codec";
import { armFault } from "@/db/faults";
import { processEvent } from "@/db/pipeline";
import {
  LIVE_SOURCES,
  latestReconRun,
  listOpenBreaks,
  type ReconSources,
  runRecon,
} from "@/db/recon";
import {
  authorise,
  clear,
  createFundedBusiness,
  replayDropped,
} from "@/db/sim";

function sources(overrides: Partial<ReconSources> = {}): ReconSources {
  return {
    increase: async () => ({ ok: true, records: [], fetched: 0 }),
    lithic: async () => ({ ok: true, records: [], fetched: 0 }),
    fake: LIVE_SOURCES.fake,
    increaseCreditRecordId: async () => null,
    ...overrides,
  };
}

async function fundedWithAuth(): Promise<{
  businessId: string;
  authorizationToken: string;
}> {
  const funded = await createFundedBusiness({
    name: `Recon ${randomUUID()}`,
    amount: 500_00n,
  });
  if (!funded.ok) throw new Error(funded.reason);
  const auth = await authorise({
    businessId: funded.businessId,
    amount: 80_00n,
  });
  if (!auth.ok || auth.authorizationToken === undefined) {
    throw new Error("authorise failed");
  }
  return {
    businessId: funded.businessId,
    authorizationToken: auth.authorizationToken,
  };
}

async function openBreaksFor(businessId: string) {
  return (await listOpenBreaks()).filter(
    (row) => row.businessId === businessId,
  );
}

async function increaseBusiness(): Promise<{
  businessId: string;
  accountId: string;
}> {
  const accountId = `acct_${randomUUID()}`;
  const { rows } = await pool().query<{ id: string }>(
    "INSERT INTO businesses (name, is_test) VALUES ($1, true) RETURNING id::text AS id",
    [`Recon Increase ${randomUUID()}`],
  );
  const businessId = rows[0]?.id ?? "";
  await pool().query(
    `INSERT INTO external_accounts
       (business_id, kind, name, routing_number, account_number_last_four, provider_ref, status)
     VALUES ($1, 'funding_account', 'Funding', '101050001', '4321', $2, 'active')`,
    [businessId, accountId],
  );
  return { businessId, accountId };
}

async function applyIncrease(event: NormalisedEvent): Promise<string> {
  const eventId = `evt_${randomUUID()}`;
  const outcome = await processEvent(
    {
      provider: "increase",
      eventId,
      payloadSha256: createHash("sha256")
        .update(JSON.stringify(encodeEvent(event)))
        .digest("hex"),
      event,
    },
    new Date(),
  );
  expect(outcome.status).toBe("applied");
  return eventId;
}

function increaseRecord(
  businessId: string,
  recordId: string,
  direction: "in" | "out",
  amount: bigint,
): ProviderRecord {
  return {
    provider: "increase",
    key: creditKey("increase", recordId),
    direction,
    amountCents: amount,
    businessId,
    ref: recordId,
    category: "standard",
    transfer: null,
  };
}

describe("recon against the fake provider's own records", () => {
  it("raises missing_internally for a dropped clearing and replay resolves it", async () => {
    const { businessId, authorizationToken } = await fundedWithAuth();
    const armed = await armFault({
      businessId,
      kind: "drop_next_webhook",
      actorUserId: null,
    });
    expect(armed.ok).toBe(true);
    const dropped = await clear({
      businessId,
      authorizationToken,
      amount: 65_00n,
    });
    if (!dropped.ok) throw new Error(dropped.reason);
    expect(dropped.outcome).toBe("dropped_by_fault");

    const first = await runRecon(sources());
    expect(first.status).toBe("complete");
    const open = await openBreaksFor(businessId);
    expect(
      open.map((row) => [row.kind, row.providerRef, row.replayEventId]),
    ).toEqual([
      [
        "missing_internally",
        `fake:card:${authorizationToken}:clearing`,
        dropped.eventId,
      ],
    ]);

    const again = await runRecon(sources());
    expect(again.breaks.some((item) => item.businessId === businessId)).toBe(
      true,
    );
    expect(await openBreaksFor(businessId)).toHaveLength(1);

    const replay = await replayDropped({
      businessId,
      eventId: dropped.eventId,
      actorUserId: null,
    });
    expect(replay.ok && replay.outcome).toBe("applied");
    expect(await openBreaksFor(businessId)).toEqual([]);

    const after = await runRecon(sources());
    expect(
      after.breaks.filter((item) => item.businessId === businessId),
    ).toEqual([]);
  });

  it("raises amount_mismatch for a skewed clearing, which stays open and is not duplicated", async () => {
    const { businessId, authorizationToken } = await fundedWithAuth();
    const armed = await armFault({
      businessId,
      kind: "skew_next_amount",
      params: { skewCents: "100" },
      actorUserId: null,
    });
    expect(armed.ok).toBe(true);
    const skewed = await clear({
      businessId,
      authorizationToken,
      amount: 65_00n,
    });
    if (!skewed.ok) throw new Error(skewed.reason);
    expect(skewed.outcome).toBe("applied");

    await runRecon(sources());
    await runRecon(sources());
    const open = await openBreaksFor(businessId);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({
      kind: "amount_mismatch",
      providerRef: `fake:card:${authorizationToken}:clearing`,
      replayEventId: null,
    });
    expect(open[0]?.detail).toMatchObject({
      provider: { direction: "out", amount: "6500" },
      ours: { direction: "out", amount: "6600" },
    });
  });

  it("raises nothing for a clean scenario", async () => {
    const { businessId, authorizationToken } = await fundedWithAuth();
    const cleared = await clear({
      businessId,
      authorizationToken,
      amount: 65_00n,
    });
    expect(cleared.ok).toBe(true);
    const result = await runRecon(sources());
    expect(
      result.breaks.filter((item) => item.businessId === businessId),
    ).toEqual([]);
  });
});

describe("recon against Increase records", () => {
  it("raises missing_internally, outbound, for a returned inbound credit", async () => {
    const { businessId, accountId } = await increaseBusiness();
    const creditId = `txn_${randomUUID()}`;
    const returnId = `txn_${randomUUID()}`;
    await applyIncrease({
      type: "credit_received",
      businessId,
      occurredAt: new Date(),
      amount: 500_00n,
      providerRecordId: creditId,
    });
    const scopes: string[] = [];
    const result = await runRecon(
      sources({
        increase: async (accounts) => {
          scopes.push(...accounts.map((item) => item.accountId));
          return {
            ok: true,
            fetched: 2,
            records: [
              increaseRecord(businessId, creditId, "in", 500_00n),
              increaseRecord(businessId, returnId, "out", 500_00n),
            ],
          };
        },
      }),
    );
    expect(scopes).toContain(accountId);
    expect(
      result.breaks
        .filter((item) => item.businessId === businessId)
        .map((item) => [item.kind, item.providerRef, item.detail.provider]),
    ).toEqual([
      [
        "missing_internally",
        creditKey("increase", returnId),
        { direction: "out", amount: "50000" },
      ],
    ]);
    const open = await openBreaksFor(businessId);
    expect(open.map((row) => row.replayEventId)).toEqual([null]);
  });

  it("raises missing_externally for an entry Increase does not have", async () => {
    const { businessId } = await increaseBusiness();
    await applyIncrease({
      type: "credit_received",
      businessId,
      occurredAt: new Date(),
      amount: 12_00n,
      providerRecordId: `txn_${randomUUID()}`,
    });
    const result = await runRecon(sources());
    expect(
      result.breaks
        .filter((item) => item.businessId === businessId)
        .map((item) => item.kind),
    ).toEqual(["missing_externally"]);
  });

  it("keys a legacy credit without a record id by asking Increase", async () => {
    const { businessId } = await increaseBusiness();
    const creditId = `txn_${randomUUID()}`;
    const eventId = await applyIncrease({
      type: "credit_received",
      businessId,
      occurredAt: new Date(),
      amount: 30_00n,
    });
    const asked: string[] = [];
    const result = await runRecon(
      sources({
        increase: async () => ({
          ok: true,
          fetched: 1,
          records: [increaseRecord(businessId, creditId, "in", 30_00n)],
        }),
        increaseCreditRecordId: async (id) => {
          asked.push(id);
          return id === eventId ? creditId : null;
        },
      }),
    );
    expect(asked).toContain(eventId);
    expect(
      result.breaks.filter((item) => item.businessId === businessId),
    ).toEqual([]);
  });

  it("records a partial run and raises no Increase break when the list call fails", async () => {
    const { businessId } = await increaseBusiness();
    await applyIncrease({
      type: "credit_received",
      businessId,
      occurredAt: new Date(),
      amount: 12_00n,
      providerRecordId: `txn_${randomUUID()}`,
    });
    await applyIncrease({
      type: "credit_received",
      businessId,
      occurredAt: new Date(),
      amount: 13_00n,
    });
    const asked: string[] = [];
    const result = await runRecon(
      sources({
        increase: async () => ({ ok: false, reason: "http_500" }),
        increaseCreditRecordId: async (id) => {
          asked.push(id);
          return null;
        },
      }),
    );
    expect(asked).toEqual([]);
    expect(result.status).toBe("partial");
    expect(result.counts.providers.increase).toMatchObject({
      status: "failed",
      reason: "http_500",
    });
    expect(result.breaks.some((item) => item.provider === "increase")).toBe(
      false,
    );
    expect(await latestReconRun()).toMatchObject({
      id: result.runId,
      status: "partial",
      failedProviders: [{ provider: "increase", reason: "http_500" }],
    });
  });

  it("records a failed run when every provider fails", async () => {
    const result = await runRecon(
      sources({
        increase: async () => ({ ok: false, reason: "a" }),
        lithic: async () => ({ ok: false, reason: "b" }),
        fake: async () => ({ ok: false, reason: "c" }),
      }),
    );
    expect(result.status).toBe("failed");
    expect(result.breaks).toEqual([]);
  });
});

describe("recon_breaks constraints", () => {
  it("rejects a second open break for the same key and kind", async () => {
    const run = await pool().query<{ id: string }>(
      "INSERT INTO recon_runs (provider) VALUES ('all') RETURNING id::text AS id",
    );
    const ref = `k_${randomUUID()}`;
    const insert = () =>
      pool().query(
        "INSERT INTO recon_breaks (run_id, kind, provider_ref) VALUES ($1, 'missing_externally', $2)",
        [run.rows[0]?.id, ref],
      );
    await insert();
    await expect(insert()).rejects.toThrow(/recon_breaks_one_open/);
  });

  it("rejects an unknown run status", async () => {
    await expect(
      pool().query(
        "INSERT INTO recon_runs (provider, status) VALUES ('all', 'running')",
      ),
    ).rejects.toThrow(/recon_runs_status_check/);
  });

  it("keeps the fake provider's records append-only", async () => {
    await expect(
      pool().query("DELETE FROM fake_provider_records WHERE id = -1"),
    ).resolves.toBeDefined();
    const { rows } = await pool().query<{ id: string }>(
      "SELECT id::text AS id FROM fake_provider_records LIMIT 1",
    );
    await expect(
      pool().query("DELETE FROM fake_provider_records WHERE id = $1", [
        rows[0]?.id,
      ]),
    ).rejects.toThrow(/append-only/);
  });
});
