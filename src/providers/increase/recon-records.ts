import { z } from "zod";
import type { Cents } from "@/core/money";
import {
  creditKey,
  type Direction,
  type ProviderRecord,
  type ProviderTransfer,
  transferKey,
} from "@/core/recon";
import { fetchIncreaseJson } from "./client";

export type IncreaseGet = (path: string) => Promise<unknown>;

export type IncreaseAccountScope = { accountId: string; businessId: string };

export type FetchOutcome =
  | { ok: true; records: ProviderRecord[]; fetched: number }
  | { ok: false; reason: string };

const page = z.object({
  data: z.array(z.unknown()),
  next_cursor: z.string().nullable().optional(),
});

const transferRef = z.object({ transfer_id: z.string().min(1) });

const increaseRecord = z.object({
  id: z.string().min(1),
  account_id: z.string().min(1),
  amount: z.number().int(),
  source: z.object({
    category: z.string().min(1),
    ach_transfer_intention: transferRef.nullable().optional(),
    ach_transfer_return: transferRef.nullable().optional(),
  }),
});

const achTransfer = z.object({
  id: z.string().min(1),
  amount: z.number().int(),
  status: z.string().min(1),
  settlement: z
    .object({ settled_at: z.string().nullable().optional() })
    .nullable()
    .optional(),
});

const PAGE_LIMIT = 100;
const MAX_PAGES = 200;

async function listAll(
  get: IncreaseGet,
  path: string,
): Promise<{ ok: true; items: unknown[] } | { ok: false; reason: string }> {
  const items: unknown[] = [];
  let cursor: string | null = null;
  for (let n = 0; n < MAX_PAGES; n += 1) {
    const separator = path.includes("?") ? "&" : "?";
    const url = `${path}${separator}limit=${PAGE_LIMIT}${
      cursor === null ? "" : `&cursor=${encodeURIComponent(cursor)}`
    }`;
    let body: unknown;
    try {
      body = await get(url);
    } catch (error) {
      return {
        ok: false,
        reason: error instanceof Error ? error.message : "request_failed",
      };
    }
    const parsed = page.safeParse(body);
    if (!parsed.success) {
      return { ok: false, reason: `malformed_page ${path}` };
    }
    items.push(...parsed.data.data);
    cursor = parsed.data.next_cursor ?? null;
    if (cursor === null) {
      return { ok: true, items };
    }
  }
  return { ok: false, reason: `too_many_pages ${path}` };
}

function magnitude(amount: number): Cents {
  return BigInt(Math.abs(amount));
}

export function transferFacts(
  items: readonly unknown[],
): Map<string, ProviderTransfer> {
  const transfers = new Map<string, ProviderTransfer>();
  for (const item of items) {
    const parsed = achTransfer.safeParse(item);
    if (!parsed.success) {
      continue;
    }
    const transfer = parsed.data;
    transfers.set(transfer.id, {
      direction: transfer.amount < 0 ? "funding_pull" : "outbound_payment",
      settled:
        transfer.status === "settled" ||
        typeof transfer.settlement?.settled_at === "string",
    });
  }
  return transfers;
}

export function increaseRecords(
  items: readonly unknown[],
  scope: IncreaseAccountScope,
  transfers: ReadonlyMap<string, ProviderTransfer>,
): { ok: true; records: ProviderRecord[] } | { ok: false; reason: string } {
  const records: ProviderRecord[] = [];
  for (const item of items) {
    const parsed = increaseRecord.safeParse(item);
    if (!parsed.success) {
      return { ok: false, reason: "malformed_record" };
    }
    const row = parsed.data;
    if (row.amount === 0) {
      continue;
    }
    const direction: Direction = row.amount > 0 ? "in" : "out";
    const base = {
      provider: "increase" as const,
      direction,
      amountCents: magnitude(row.amount),
      businessId: scope.businessId,
      ref: row.id,
    };
    const intention = row.source.ach_transfer_intention?.transfer_id;
    const returned = row.source.ach_transfer_return?.transfer_id;
    if (
      row.source.category === "ach_transfer_intention" &&
      intention !== undefined
    ) {
      records.push({
        ...base,
        key: transferKey("increase", intention, "intention"),
        category: "ach_transfer_intention",
        transfer: transfers.get(intention) ?? null,
      });
      continue;
    }
    if (
      row.source.category === "ach_transfer_return" &&
      returned !== undefined
    ) {
      records.push({
        ...base,
        key: transferKey("increase", returned, "return"),
        category: "ach_transfer_return",
        transfer: transfers.get(returned) ?? null,
      });
      continue;
    }
    records.push({
      ...base,
      key: creditKey("increase", row.id),
      category: "standard",
      transfer: null,
    });
  }
  return { ok: true, records };
}

export async function fetchIncreaseRecords(
  accounts: readonly IncreaseAccountScope[],
  get: IncreaseGet = (path) => fetchIncreaseJson("GET", path),
): Promise<FetchOutcome> {
  const records: ProviderRecord[] = [];
  let fetched = 0;
  for (const scope of accounts) {
    const account = encodeURIComponent(scope.accountId);
    const transferItems = await listAll(
      get,
      `/ach_transfers?account_id=${account}`,
    );
    if (!transferItems.ok) {
      return transferItems;
    }
    const transfers = transferFacts(transferItems.items);
    const items = await listAll(get, `/transactions?account_id=${account}`);
    if (!items.ok) {
      return items;
    }
    fetched += items.items.length;
    const mapped = increaseRecords(items.items, scope, transfers);
    if (!mapped.ok) {
      return mapped;
    }
    records.push(...mapped.records);
  }
  return { ok: true, records, fetched };
}

const eventObject = z.object({ associated_object_id: z.string().min(1) });

export async function increaseCreditRecordId(
  eventId: string,
  get: IncreaseGet = (path) => fetchIncreaseJson("GET", path),
): Promise<string | null> {
  try {
    const parsed = eventObject.safeParse(
      await get(`/events/${encodeURIComponent(eventId)}`),
    );
    return parsed.success ? parsed.data.associated_object_id : null;
  } catch {
    return null;
  }
}
