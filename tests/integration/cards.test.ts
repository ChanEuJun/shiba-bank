import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { recentAuthorisationsForCard } from "@/db/card-activity";
import {
  cardTokenForBusiness,
  listCardsForBusiness,
  persistLithicCard,
} from "@/db/cards";
import { pool } from "@/db/client";
import { openBusiness } from "@/db/open-business";
import { scopedTo } from "@/db/scoped";

type Opened = { businessId: string; name: string; token: string };

const issued: { businessId: string; name: string }[] = [];

async function open(label: string): Promise<Opened> {
  const name = `${label} ${randomUUID()}`;
  const token = `card_${randomUUID()}`;
  const result = await openBusiness(
    { name: `  ${name}  `, handle: `cards-${randomUUID()}`, password: "pw" },
    {
      async issueLithicCard(input) {
        issued.push(input);
        return { lastFour: "1111", providerToken: token };
      },
    },
  );
  if (!result.ok) throw new Error(result.reason);
  return { businessId: result.businessId, name, token };
}

async function cardIdFor(token: string): Promise<string> {
  const { rows } = await pool().query<{ id: string }>(
    "SELECT id::text AS id FROM cards WHERE provider_token = $1",
    [token],
  );
  return rows[0]?.id ?? "";
}

async function insertAuthorisation(input: {
  businessId: string;
  cardId: string;
  amount: bigint;
  merchant?: string;
  state?: string;
  createdAt: string;
}): Promise<string> {
  const token = `auth_${randomUUID()}`;
  await pool().query(
    `INSERT INTO card_authorizations (business_id, card_id, provider_auth_token, amount, decision, state, created_at)
     VALUES ($1, $2, $3, $4, 'approved', $5, $6)`,
    [
      input.businessId,
      input.cardId,
      token,
      input.amount.toString(),
      input.state ?? "approved",
      input.createdAt,
    ],
  );
  if (input.merchant !== undefined) {
    await pool().query(
      `INSERT INTO provider_events (provider, event_id, event_type, payload, payload_sha256, business_id)
       VALUES ('lithic', $1, 'card_authorization', $2, 'test', $3)`,
      [
        `evt_${randomUUID()}`,
        JSON.stringify({
          authorizationToken: token,
          merchantDescriptor: input.merchant,
        }),
        input.businessId,
      ],
    );
  }
  return token;
}

let a: Opened;
let b: Opened;
let aCards: { first: string; second: string; third: string };
let bCard: string;

beforeAll(async () => {
  a = await open("Cards A");
  b = await open("Cards B");
  const secondToken = `card_${randomUUID()}`;
  const thirdToken = `card_${randomUUID()}`;
  await persistLithicCard(a.businessId, {
    lastFour: "2222",
    providerToken: secondToken,
  });
  await persistLithicCard(a.businessId, {
    lastFour: "3333",
    providerToken: thirdToken,
  });
  aCards = {
    first: await cardIdFor(a.token),
    second: await cardIdFor(secondToken),
    third: await cardIdFor(thirdToken),
  };
  bCard = await cardIdFor(b.token);
});

afterAll(async () => {
  await pool().end();
});

describe("openBusiness with a Lithic card", () => {
  it("passes the trimmed business name to issueLithicCard and persists the card", async () => {
    expect(issued).toContainEqual({ businessId: a.businessId, name: a.name });
    expect(issued).toContainEqual({ businessId: b.businessId, name: b.name });
    const { rows } = await pool().query<{
      business_id: string;
      provider: string;
      last_four: string;
      status: string;
    }>(
      "SELECT business_id::text AS business_id, provider, last_four, status FROM cards WHERE provider_token = $1",
      [a.token],
    );
    expect(rows).toEqual([
      {
        business_id: a.businessId,
        provider: "lithic",
        last_four: "1111",
        status: "open",
      },
    ]);
  });
});

describe("listCardsForBusiness", () => {
  it("returns only that business's cards, newest first", async () => {
    const cards = await listCardsForBusiness(a.businessId);
    expect(cards.map((card) => card.id)).toEqual([
      aCards.third,
      aCards.second,
      aCards.first,
    ]);
    expect(cards.map((card) => card.lastFour)).toEqual([
      "3333",
      "2222",
      "1111",
    ]);
    expect(cards.every((card) => card.status === "open")).toBe(true);
    const others = await listCardsForBusiness(b.businessId);
    expect(others.map((card) => card.id)).toEqual([bCard]);
  });

  it("is what scopedTo(session).cards() returns", async () => {
    const scoped = await scopedTo({
      role: "owner",
      businessId: b.businessId,
    }).cards();
    expect(scoped.map((card) => card.id)).toEqual([bCard]);
  });
});

describe("cardTokenForBusiness", () => {
  it("returns the provider token for the business's own card", async () => {
    expect(await cardTokenForBusiness(a.businessId, aCards.first)).toBe(
      a.token,
    );
    expect(
      await scopedTo({ role: "owner", businessId: b.businessId }).cardToken(
        bCard,
      ),
    ).toBe(b.token);
  });

  it("returns null for another business's card", async () => {
    expect(await cardTokenForBusiness(a.businessId, bCard)).toBeNull();
    expect(
      await scopedTo({ role: "owner", businessId: b.businessId }).cardToken(
        aCards.first,
      ),
    ).toBeNull();
  });

  it.each([
    "",
    "abc",
    "1 OR 1=1",
    "-1",
    "1.5",
    "9".repeat(19),
  ])("returns null for the non-numeric or out-of-range id %j", async (id) => {
    expect(await cardTokenForBusiness(a.businessId, id)).toBeNull();
  });
});

describe("recentAuthorisationsForCard", () => {
  it("returns the card's authorisations newest first, limited, with the merchant", async () => {
    const older = await insertAuthorisation({
      businessId: a.businessId,
      cardId: aCards.first,
      amount: 1234n,
      merchant: "SHIBA COFFEE",
      createdAt: "2026-01-01T10:00:00Z",
    });
    const newer = await insertAuthorisation({
      businessId: a.businessId,
      cardId: aCards.first,
      amount: 500n,
      state: "settled",
      createdAt: "2026-01-02T10:00:00Z",
    });
    const newest = await insertAuthorisation({
      businessId: a.businessId,
      cardId: aCards.first,
      amount: 700n,
      createdAt: "2026-01-03T10:00:00Z",
    });
    await insertAuthorisation({
      businessId: a.businessId,
      cardId: aCards.second,
      amount: 900n,
      createdAt: "2026-01-04T10:00:00Z",
    });

    const all = await recentAuthorisationsForCard(
      a.businessId,
      aCards.first,
      10,
    );
    expect(all.map((row) => row.token)).toEqual([newest, newer, older]);
    expect(all[2]).toMatchObject({
      token: older,
      amount: 1234n,
      merchant: "SHIBA COFFEE",
      decision: "approved",
      state: "approved",
    });
    expect(all[1]).toMatchObject({ merchant: null, state: "settled" });

    const two = await recentAuthorisationsForCard(
      a.businessId,
      aCards.first,
      2,
    );
    expect(two.map((row) => row.token)).toEqual([newest, newer]);
  });

  it("returns nothing for another business's card or a non-numeric id", async () => {
    await insertAuthorisation({
      businessId: b.businessId,
      cardId: bCard,
      amount: 100n,
      createdAt: "2026-01-05T10:00:00Z",
    });
    expect(await recentAuthorisationsForCard(a.businessId, bCard, 10)).toEqual(
      [],
    );
    expect(await recentAuthorisationsForCard(a.businessId, "x", 10)).toEqual(
      [],
    );
    const own = await recentAuthorisationsForCard(b.businessId, bCard, 10);
    expect(own).toHaveLength(1);
  });

  it("finds one authorisation by token only on the business's own card", async () => {
    const token = await insertAuthorisation({
      businessId: b.businessId,
      cardId: bCard,
      amount: 250n,
      createdAt: "2026-01-06T10:00:00Z",
    });
    const scopeA = scopedTo({ role: "owner", businessId: a.businessId });
    const scopeB = scopedTo({ role: "owner", businessId: b.businessId });
    expect(await scopeA.cardAuthorisation(bCard, token)).toBeNull();
    expect(await scopeA.cardAuthorisation(aCards.first, token)).toBeNull();
    expect(await scopeB.cardAuthorisation(bCard, token)).toMatchObject({
      token,
      amount: 250n,
    });
  });
});
