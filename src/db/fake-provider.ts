import type { NormalisedEvent } from "@/core/events";
import { ourRecordKey, type ProviderRecord } from "@/core/recon";
import { pool } from "./client";
import { decodeEvent, encodeEvent } from "./event-codec";

export async function recordFakeEmission(input: {
  businessId: string;
  eventId: string;
  event: NormalisedEvent;
}): Promise<void> {
  await pool().query(
    `INSERT INTO fake_provider_records (business_id, event_id, payload)
     VALUES ($1, $2, $3)
     ON CONFLICT (event_id) DO NOTHING`,
    [input.businessId, input.eventId, JSON.stringify(encodeEvent(input.event))],
  );
}

type FakeRow = { business_id: string; event_id: string; payload: unknown };

export async function loadFakeProviderRecords(): Promise<ProviderRecord[]> {
  const { rows } = await pool().query<FakeRow>(
    `SELECT business_id::text AS business_id, event_id, payload
       FROM fake_provider_records
      ORDER BY id`,
  );
  return rows.flatMap((row) => {
    const event = decodeEvent(row.payload);
    const keyed = ourRecordKey("fake", row.event_id, event);
    if (keyed === null || !("amount" in event) || event.amount === 0n) {
      return [];
    }
    return [
      {
        provider: "fake" as const,
        key: keyed.key,
        direction: keyed.direction,
        amountCents: event.amount,
        businessId: row.business_id,
        ref: row.event_id,
        category: "standard" as const,
        transfer: null,
      },
    ];
  });
}
