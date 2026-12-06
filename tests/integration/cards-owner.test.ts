import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { sessionSecret } from "@/auth/session";
import { signSession } from "@/core/session";
import { persistLithicCard } from "@/db/cards";
import { pool } from "@/db/client";
import { openBusiness } from "@/db/open-business";

const PAN = "4111111111111111";
const jar: { value: string | undefined } = { value: undefined };

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "shiba_session" && jar.value !== undefined
        ? { name, value: jar.value }
        : undefined,
  }),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const lithic = vi.hoisted(() => ({
  readLithicCardSecrets: vi.fn(),
  simulateAuthorize: vi.fn(),
  simulateClearing: vi.fn(),
  simulateReturn: vi.fn(),
  issueLithicCard: vi.fn(),
  readLithicAuthorizationResult: vi.fn(),
}));

vi.mock("@/providers/lithic/card-secrets", () => ({
  readLithicCardSecrets: lithic.readLithicCardSecrets,
}));
vi.mock("@/providers/lithic/simulate", () => ({
  simulateAuthorize: lithic.simulateAuthorize,
  simulateClearing: lithic.simulateClearing,
  simulateReturn: lithic.simulateReturn,
}));
vi.mock("@/providers/lithic/issue", () => ({
  issueLithicCard: lithic.issueLithicCard,
}));
vi.mock("@/providers/lithic/authorization-result", () => ({
  readLithicAuthorizationResult: lithic.readLithicAuthorizationResult,
}));

const { GET: secretsRoute } = await import(
  "@/app/api/app/cards/[cardId]/secrets/route"
);
const { addCard, clearPurchase, makePurchase, refundToCard } = await import(
  "@/app/app/cards/actions"
);

type Owner = {
  businessId: string;
  userId: string;
  name: string;
  cardId: string;
  cardToken: string;
};

const idle = { status: "idle" } as const;

async function owner(label: string): Promise<Owner> {
  const name = `${label} ${randomUUID()}`;
  const opened = await openBusiness({
    name,
    handle: `cards-owner-${randomUUID()}`,
    password: "pw",
  });
  if (!opened.ok) throw new Error(opened.reason);
  const cardToken = `card_${randomUUID()}`;
  await persistLithicCard(opened.businessId, {
    lastFour: "4242",
    providerToken: cardToken,
  });
  const { rows } = await pool().query<{ id: string }>(
    "SELECT id::text AS id FROM cards WHERE provider_token = $1",
    [cardToken],
  );
  return {
    businessId: opened.businessId,
    userId: opened.userId,
    name,
    cardId: rows[0]?.id ?? "",
    cardToken,
  };
}

function signIn(who: Owner): string {
  const token = signSession(
    { userId: who.userId, role: "owner", businessId: who.businessId },
    sessionSecret(),
    Date.now(),
  );
  jar.value = token;
  return token;
}

function secretsRequest(cookie: string | null, cardId: string) {
  const request = new Request(
    `http://localhost/api/app/cards/${cardId}/secrets`,
    { headers: cookie === null ? {} : { cookie: `shiba_session=${cookie}` } },
  );
  return secretsRoute(request, { params: Promise.resolve({ cardId }) });
}

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

async function insertAuthorisation(who: Owner, token: string, state: string) {
  await pool().query(
    `INSERT INTO card_authorizations (business_id, card_id, provider_auth_token, amount, decision, state)
     VALUES ($1, $2, $3, 1234, 'approved', $4)`,
    [who.businessId, who.cardId, token, state],
  );
}

function noLithicCalls(): void {
  expect(lithic.readLithicCardSecrets).not.toHaveBeenCalled();
  expect(lithic.simulateAuthorize).not.toHaveBeenCalled();
  expect(lithic.simulateClearing).not.toHaveBeenCalled();
  expect(lithic.simulateReturn).not.toHaveBeenCalled();
}

let a: Owner;
let b: Owner;

beforeAll(async () => {
  a = await owner("Owner Cards A");
  b = await owner("Owner Cards B");
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  jar.value = undefined;
});

afterAll(async () => {
  await pool().end();
});

function secretsOk() {
  lithic.readLithicCardSecrets.mockResolvedValue({
    ok: true,
    secrets: { pan: PAN, cvv: "123", expMonth: "07", expYear: "2031" },
  });
}

describe("GET /api/app/cards/[cardId]/secrets", () => {
  it("returns the card details for the business's own card, never cached", async () => {
    vi.stubEnv("LITHIC_ENV", "sandbox");
    secretsOk();
    const response = await secretsRequest(signIn(a), a.cardId);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store, private");
    expect(await response.json()).toEqual({
      pan: PAN,
      cvv: "123",
      expMonth: "07",
      expYear: "2031",
    });
    expect(lithic.readLithicCardSecrets).toHaveBeenCalledWith(a.cardToken);
  });

  it("answers 404 for another business's card without calling Lithic", async () => {
    vi.stubEnv("LITHIC_ENV", "sandbox");
    secretsOk();
    const response = await secretsRequest(signIn(a), b.cardId);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
    noLithicCalls();
  });

  it("answers 404 for a non-numeric card id", async () => {
    vi.stubEnv("LITHIC_ENV", "sandbox");
    const response = await secretsRequest(signIn(a), "abc");
    expect(response.status).toBe(404);
    noLithicCalls();
  });

  it("answers 403 not_sandbox in production without calling Lithic", async () => {
    vi.stubEnv("LITHIC_ENV", "production");
    const response = await secretsRequest(signIn(a), a.cardId);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "not_sandbox" });
    noLithicCalls();
  });

  it("answers 401 when signed out", async () => {
    const response = await secretsRequest(null, a.cardId);
    expect(response.status).toBe(401);
    noLithicCalls();
  });

  it("answers 502 with the reason only when Lithic fails", async () => {
    vi.stubEnv("LITHIC_ENV", "sandbox");
    lithic.readLithicCardSecrets.mockResolvedValue({
      ok: false,
      reason: "http_error",
    });
    const response = await secretsRequest(signIn(a), a.cardId);
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "http_error" });
  });

  it("sends no-store on every refusal too", async () => {
    vi.stubEnv("LITHIC_ENV", "sandbox");
    lithic.readLithicCardSecrets.mockResolvedValue({
      ok: false,
      reason: "http_error",
    });
    const cookie = signIn(a);
    const failed = await secretsRequest(cookie, a.cardId);
    const foreign = await secretsRequest(cookie, b.cardId);
    vi.stubEnv("LITHIC_ENV", "production");
    const production = await secretsRequest(cookie, a.cardId);
    expect(
      [failed, foreign, production].map((response) => [
        response.status,
        response.headers.get("cache-control"),
      ]),
    ).toEqual([
      [502, "no-store, private"],
      [404, "no-store, private"],
      [403, "no-store, private"],
    ]);
  });
});

describe("card actions refuse another business's card", () => {
  it.each([
    ["makePurchase", makePurchase],
    ["refundToCard", refundToCard],
  ] as const)("%s refuses without calling Lithic", async (_name, action) => {
    vi.stubEnv("LITHIC_ENV", "sandbox");
    secretsOk();
    signIn(a);
    const state = await action(
      idle,
      form({ cardId: b.cardId, amount: "12.34", merchant: "SHIBA COFFEE" }),
    );
    expect(state).toEqual({
      status: "error",
      message: "That card is not on this business.",
    });
    noLithicCalls();
  });

  it("clearPurchase refuses another business's card without calling Lithic", async () => {
    vi.stubEnv("LITHIC_ENV", "sandbox");
    const token = `auth_${randomUUID()}`;
    await insertAuthorisation(b, token, "approved");
    signIn(a);
    const state = await clearPurchase(
      idle,
      form({ cardId: b.cardId, token, amount: "12.34" }),
    );
    expect(state.status).toBe("error");
    noLithicCalls();
  });

  it("clearPurchase refuses another business's authorisation on the owner's own card", async () => {
    vi.stubEnv("LITHIC_ENV", "sandbox");
    const token = `auth_${randomUUID()}`;
    await insertAuthorisation(b, token, "approved");
    signIn(a);
    const state = await clearPurchase(
      idle,
      form({ cardId: a.cardId, token, amount: "12.34" }),
    );
    expect(state).toEqual({
      status: "error",
      message: "That authorisation is not on this card.",
    });
    noLithicCalls();
  });

  it("refuses everything in production without calling Lithic", async () => {
    vi.stubEnv("LITHIC_ENV", "production");
    signIn(a);
    for (const action of [makePurchase, refundToCard, clearPurchase, addCard]) {
      const state = await action(
        idle,
        form({ cardId: a.cardId, amount: "1.00", token: "t" }),
      );
      expect(state.status).toBe("error");
    }
    noLithicCalls();
    expect(lithic.issueLithicCard).not.toHaveBeenCalled();
  });
});

describe("card actions on the owner's own card", () => {
  it("makePurchase authorises with the card's PAN in cents and reports our approval", async () => {
    vi.stubEnv("LITHIC_ENV", "sandbox");
    secretsOk();
    const token = `auth_${randomUUID()}`;
    await insertAuthorisation(a, token, "approved");
    lithic.simulateAuthorize.mockResolvedValue({ ok: true, token, body: {} });
    signIn(a);
    const state = await makePurchase(
      idle,
      form({ cardId: a.cardId, amount: "12.34", merchant: "" }),
    );
    expect(lithic.simulateAuthorize).toHaveBeenCalledWith({
      amountCents: 1234,
      descriptor: "SHIBA COFFEE",
      pan: PAN,
    });
    expect(state.status).toBe("ok");
    expect(JSON.stringify(state).includes(PAN)).toBe(false);
  });

  it("makePurchase reports a decline from Lithic when our ASA recorded nothing", async () => {
    vi.stubEnv("LITHIC_ENV", "sandbox");
    secretsOk();
    lithic.simulateAuthorize.mockResolvedValue({
      ok: true,
      token: `auth_${randomUUID()}`,
      body: {},
    });
    lithic.readLithicAuthorizationResult.mockResolvedValue({
      ok: true,
      declined: true,
      result: "INSUFFICIENT_FUNDS",
    });
    signIn(a);
    const state = await makePurchase(
      idle,
      form({ cardId: a.cardId, amount: "900.00", merchant: "BIG SHOP" }),
    );
    expect(state).toEqual({
      status: "declined",
      message: "Declined: $900.00 is more than the available balance.",
    });
  });

  it.each([
    [
      "CARD_PAUSED",
      "Declined: this card is not known to the bank that decides purchases. Card activity is decided by the deployed app, so try it there.",
    ],
    [
      "UNAUTHORIZED_MERCHANT",
      "Declined: the bank that decides purchases could not read this purchase, so it refused it.",
    ],
    ["CARD_CLOSED", "Declined by Lithic (CARD_CLOSED)."],
  ])("makePurchase explains a %s decline in plain words", async (result, message) => {
    vi.stubEnv("LITHIC_ENV", "sandbox");
    secretsOk();
    lithic.simulateAuthorize.mockResolvedValue({
      ok: true,
      token: `auth_${randomUUID()}`,
      body: {},
    });
    lithic.readLithicAuthorizationResult.mockResolvedValue({
      ok: true,
      declined: true,
      result,
    });
    signIn(a);
    const state = await makePurchase(
      idle,
      form({ cardId: a.cardId, amount: "4.00", merchant: "SHIBA COFFEE" }),
    );
    expect(state).toEqual({ status: "declined", message });
  });

  it.each([
    ["makePurchase", makePurchase],
    ["refundToCard", refundToCard],
  ] as const)("%s refuses a merchant Lithic would not accept, before calling Lithic", async (_name, action) => {
    vi.stubEnv("LITHIC_ENV", "sandbox");
    lithic.readLithicCardSecrets.mockResolvedValue({
      ok: false,
      reason: "http_error",
    });
    signIn(a);
    for (const merchant of ["M".repeat(41), "CAFE <b>", "CAFÉ"]) {
      const state = await action(
        idle,
        form({ cardId: a.cardId, amount: "1.00", merchant }),
      );
      expect(state).toEqual({
        status: "error",
        message: "Use up to 40 letters, digits or spaces for the merchant.",
      });
    }
    noLithicCalls();
    const longest = await action(
      idle,
      form({ cardId: a.cardId, amount: "1.00", merchant: "M".repeat(40) }),
    );
    expect(longest).toEqual({
      status: "error",
      message: "Could not read the card from Lithic (http_error).",
    });
  });

  it("makePurchase rejects a float-like amount before calling Lithic", async () => {
    vi.stubEnv("LITHIC_ENV", "sandbox");
    signIn(a);
    const state = await makePurchase(
      idle,
      form({ cardId: a.cardId, amount: "12.345", merchant: "X" }),
    );
    expect(state.status).toBe("error");
    noLithicCalls();
  });

  it("a failed authorise never puts the PAN in the message", async () => {
    vi.stubEnv("LITHIC_ENV", "sandbox");
    secretsOk();
    lithic.simulateAuthorize.mockResolvedValue({
      ok: false,
      reason: "http_error",
      body: { pan: PAN },
    });
    signIn(a);
    const state = await makePurchase(
      idle,
      form({ cardId: a.cardId, amount: "1.00", merchant: "X" }),
    );
    expect(state.status).toBe("error");
    expect(JSON.stringify(state).includes(PAN)).toBe(false);
  });

  it("clearPurchase clears an approved authorisation on the owner's card", async () => {
    vi.stubEnv("LITHIC_ENV", "sandbox");
    const token = `auth_${randomUUID()}`;
    await insertAuthorisation(a, token, "approved");
    lithic.simulateClearing.mockResolvedValue({ ok: true, token, body: {} });
    signIn(a);
    const state = await clearPurchase(
      idle,
      form({ cardId: a.cardId, token, amount: "10.00" }),
    );
    expect(state.status).toBe("ok");
    expect(lithic.simulateClearing).toHaveBeenCalledWith({
      token,
      amountCents: 1000,
    });
  });

  it("clearPurchase refuses an authorisation that has already settled", async () => {
    vi.stubEnv("LITHIC_ENV", "sandbox");
    const token = `auth_${randomUUID()}`;
    await insertAuthorisation(a, token, "settled");
    signIn(a);
    const state = await clearPurchase(
      idle,
      form({ cardId: a.cardId, token, amount: "10.00" }),
    );
    expect(state.status).toBe("error");
    noLithicCalls();
  });

  it("refundToCard sends a return to the card's PAN", async () => {
    vi.stubEnv("LITHIC_ENV", "sandbox");
    secretsOk();
    lithic.simulateReturn.mockResolvedValue({
      ok: true,
      token: "ret",
      body: {},
    });
    signIn(a);
    const state = await refundToCard(
      idle,
      form({ cardId: a.cardId, amount: "5", merchant: "SHIBA COFFEE" }),
    );
    expect(state).toEqual({
      status: "ok",
      message:
        "Refund of $5.00 from SHIBA COFFEE sent to Lithic. Your balance does not change yet: Lithic reports a refund as a separate card event that does not name the purchase, so the bank sets it aside for ops to review.",
    });
    expect(lithic.simulateReturn).toHaveBeenCalledWith({
      amountCents: 500,
      descriptor: "SHIBA COFFEE",
      pan: PAN,
    });
  });

  it("addCard issues a card named after the business and links it to the business", async () => {
    vi.stubEnv("LITHIC_ENV", "sandbox");
    const providerToken = `card_${randomUUID()}`;
    lithic.issueLithicCard.mockResolvedValue({
      lastFour: "9999",
      providerToken,
    });
    signIn(b);
    const state = await addCard(idle, form({}));
    expect(state).toEqual({ status: "ok", message: "Card ending 9999 added." });
    expect(lithic.issueLithicCard).toHaveBeenCalledWith({
      businessId: b.businessId,
      name: b.name,
    });
    const { rows } = await pool().query<{ business_id: string }>(
      "SELECT business_id::text AS business_id FROM cards WHERE provider_token = $1",
      [providerToken],
    );
    expect(rows).toEqual([{ business_id: b.businessId }]);
  });
});
