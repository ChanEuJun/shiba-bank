import { describe, expect, it } from "vitest";
import { cardKey } from "@/core/recon";
import type { LithicHttpResult } from "@/providers/lithic/client";
import { fetchLithicRecords } from "@/providers/lithic/recon-records";
import recorded from "../fixtures/recon/lithic-records.json";

const CARD = "f0b86e38-31f0-48c6-a313-d57b627b0620";

function ok(body: unknown): LithicHttpResult {
  return { ok: true, status: 200, body };
}

function cardPage(card: string): { data: unknown[]; has_more: boolean } {
  return {
    data: recorded.data.filter((row) => row.card_token === card),
    has_more: false,
  };
}

async function noPause(): Promise<void> {}

describe("fetchLithicRecords on recorded sandbox payloads", () => {
  it("keeps only approved CLEARING and RETURN events, never authorisations", async () => {
    const outcome = await fetchLithicRecords(
      [{ cardToken: CARD, businessId: "3" }],
      async () => ok(cardPage(CARD)),
      noPause,
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(
      outcome.records.map((row) => [row.key, row.direction, row.amountCents]),
    ).toEqual([
      [
        cardKey("lithic", "4ba566c7-9f24-4241-894a-e336b08299b5", "clearing"),
        "out",
        1000n,
      ],
      [
        cardKey("lithic", "4ba566c7-9f24-4241-894a-e336b08299b5", "clearing"),
        "out",
        1000n,
      ],
      [
        cardKey("lithic", "66c88505-9c27-47c3-aa76-44df76bf94ac", "return"),
        "in",
        6500n,
      ],
      [
        cardKey("lithic", "31c1fd0d-79d8-459e-84d3-da75a78c30b4", "clearing"),
        "out",
        6500n,
      ],
    ]);
    expect(outcome.fetched).toBe(4);
  });

  it("pages with starting_after until has_more is false", async () => {
    const rows = cardPage(CARD).data;
    const paths: string[] = [];
    const outcome = await fetchLithicRecords(
      [{ cardToken: CARD, businessId: "3" }],
      async (path) => {
        paths.push(path);
        const index = paths.length - 1;
        return ok({
          data: rows.slice(index, index + 1),
          has_more: index + 1 < rows.length,
        });
      },
      noPause,
    );
    expect(outcome.ok && outcome.fetched).toBe(rows.length);
    expect(paths[0]).toBe(`/v1/transactions?card_token=${CARD}&page_size=100`);
    expect(paths[1]).toContain("&starting_after=");
  });

  it("retries a 429 and then succeeds", async () => {
    let calls = 0;
    const pauses: number[] = [];
    const outcome = await fetchLithicRecords(
      [{ cardToken: CARD, businessId: "3" }],
      async () => {
        calls += 1;
        return calls === 1
          ? { ok: false, reason: "http_error", status: 429 }
          : ok(cardPage(CARD));
      },
      async (ms) => {
        pauses.push(ms);
      },
    );
    expect(outcome.ok).toBe(true);
    expect(pauses).toEqual([1000]);
  });

  it("fails the provider when 429 persists or the server errors", async () => {
    expect(
      await fetchLithicRecords(
        [{ cardToken: CARD, businessId: "3" }],
        async () => ({ ok: false, reason: "http_error", status: 429 }),
        noPause,
      ),
    ).toEqual({ ok: false, reason: "http_429" });
    expect(
      await fetchLithicRecords(
        [{ cardToken: CARD, businessId: "3" }],
        async () => ({ ok: false, reason: "missing_key" }),
        noPause,
      ),
    ).toEqual({ ok: false, reason: "missing_key" });
  });

  it("fails on a malformed record instead of skipping it", async () => {
    expect(
      await fetchLithicRecords(
        [{ cardToken: CARD, businessId: "3" }],
        async () => ok({ data: [{ token: "t" }], has_more: false }),
        noPause,
      ),
    ).toEqual({ ok: false, reason: "malformed_record" });
  });
});
