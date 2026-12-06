import { z } from "zod";
import { cardKey, type ProviderRecord } from "@/core/recon";
import type { FetchOutcome } from "@/providers/increase/recon-records";
import { type LithicHttpResult, lithicRequest } from "./client";

export type LithicGet = (path: string) => Promise<LithicHttpResult>;

export type LithicCardScope = { cardToken: string; businessId: string };

export type Pause = (ms: number) => Promise<void>;

const page = z.object({
  data: z.array(z.unknown()),
  has_more: z.boolean(),
});

const lithicEvent = z.object({
  token: z.string().min(1),
  type: z.string().min(1),
  result: z.string().min(1),
  amount: z.number().int(),
});

const lithicRecord = z.object({
  token: z.string().min(1),
  events: z.array(lithicEvent),
});

const PAGE_SIZE = 100;
const MAX_PAGES = 200;
const RETRIES = 3;
const RATE_LIMITED = 429;
const PAUSE_MS = 1000;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function getWithRetry(
  get: LithicGet,
  path: string,
  pause: Pause,
): Promise<LithicHttpResult> {
  let result = await get(path);
  for (let attempt = 1; attempt < RETRIES; attempt += 1) {
    if (result.ok || result.status !== RATE_LIMITED) {
      return result;
    }
    await pause(PAUSE_MS * attempt);
    result = await get(path);
  }
  return result;
}

function stepOfLithic(type: string): "clearing" | "return" | null {
  if (type === "CLEARING") {
    return "clearing";
  }
  if (type === "RETURN") {
    return "return";
  }
  return null;
}

export function lithicRecords(
  items: readonly unknown[],
  scope: LithicCardScope,
): { ok: true; records: ProviderRecord[] } | { ok: false; reason: string } {
  const records: ProviderRecord[] = [];
  for (const item of items) {
    const parsed = lithicRecord.safeParse(item);
    if (!parsed.success) {
      return { ok: false, reason: "malformed_record" };
    }
    for (const event of parsed.data.events) {
      const step = stepOfLithic(event.type);
      if (step === null || event.result !== "APPROVED" || event.amount === 0) {
        continue;
      }
      records.push({
        provider: "lithic",
        key: cardKey("lithic", parsed.data.token, step),
        direction: event.amount > 0 ? "out" : "in",
        amountCents: BigInt(Math.abs(event.amount)),
        businessId: scope.businessId,
        ref: event.token,
        category: "standard",
        transfer: null,
      });
    }
  }
  return { ok: true, records };
}

function lastToken(items: readonly unknown[]): string | null {
  const last = items.at(-1);
  const parsed = z.object({ token: z.string().min(1) }).safeParse(last);
  return parsed.success ? parsed.data.token : null;
}

export async function fetchLithicRecords(
  cards: readonly LithicCardScope[],
  get: LithicGet = (path) => lithicRequest("GET", path),
  pause: Pause = wait,
): Promise<FetchOutcome> {
  const records: ProviderRecord[] = [];
  let fetched = 0;
  for (const scope of cards) {
    let after: string | null = null;
    let done = false;
    for (let n = 0; n < MAX_PAGES && !done; n += 1) {
      const path = `/v1/transactions?card_token=${encodeURIComponent(
        scope.cardToken,
      )}&page_size=${PAGE_SIZE}${
        after === null ? "" : `&starting_after=${encodeURIComponent(after)}`
      }`;
      const result = await getWithRetry(get, path, pause);
      if (!result.ok) {
        return {
          ok: false,
          reason:
            result.reason === "missing_key"
              ? "missing_key"
              : `http_${result.status ?? "error"}`,
        };
      }
      const parsed = page.safeParse(result.body);
      if (!parsed.success) {
        return { ok: false, reason: "malformed_page" };
      }
      fetched += parsed.data.data.length;
      const mapped = lithicRecords(parsed.data.data, scope);
      if (!mapped.ok) {
        return mapped;
      }
      records.push(...mapped.records);
      after = lastToken(parsed.data.data);
      done = !parsed.data.has_more || after === null;
    }
    if (!done) {
      return { ok: false, reason: "too_many_pages" };
    }
  }
  return { ok: true, records, fetched };
}
