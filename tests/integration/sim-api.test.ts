import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { POST as advanceClockRoute } from "@/app/api/ops/sim/businesses/[businessId]/advance-clock/route";
import { POST as authoriseRoute } from "@/app/api/ops/sim/businesses/[businessId]/authorise/route";
import { POST as clearingRoute } from "@/app/api/ops/sim/businesses/[businessId]/clearing/route";
import { POST as resendRoute } from "@/app/api/ops/sim/businesses/[businessId]/resend/route";
import { POST as reversalRoute } from "@/app/api/ops/sim/businesses/[businessId]/reversal/route";
import { GET as snapshotRoute } from "@/app/api/ops/sim/businesses/[businessId]/route";
import { POST as createRoute } from "@/app/api/ops/sim/businesses/route";
import { SESSION_COOKIE, sessionSecret } from "@/auth/session";
import { signSession } from "@/core/session";
import { pool } from "@/db/client";

const opsCookie = `${SESSION_COOKIE}=${signSession(
  { userId: `ops-${randomUUID()}`, role: "ops", businessId: null },
  sessionSecret(),
  Date.now(),
)}`;
const ownerCookie = `${SESSION_COOKIE}=${signSession(
  { userId: `owner-${randomUUID()}`, role: "owner", businessId: "1" },
  sessionSecret(),
  Date.now(),
)}`;

const BASE = "http://localhost/api/ops/sim/businesses";

function post(path: string, body: unknown, cookie: string | null): Request {
  return new Request(`${BASE}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(cookie === null ? {} : { cookie }),
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function withId(businessId: string) {
  return { params: Promise.resolve({ businessId }) };
}

type Balances = { recorded: string; available: string; cardHolds: string };
type Step = { outcome: string; eventId: string; balances: Balances };

async function step<T = Step>(response: Response): Promise<T> {
  expect(response.status).toBe(200);
  return response.json();
}

function figures(balances: Balances): string[] {
  return [balances.recorded, balances.cardHolds, balances.available];
}

async function scalar(sql: string, params: unknown[] = []): Promise<number> {
  const { rows } = await pool().query(sql, params);
  return Number(Object.values(rows[0])[0]);
}

afterAll(async () => {
  await pool().end();
});

describe("scenario API", () => {
  it("runs the specified scenario step by step, including the resent clearing", async () => {
    const name = `Sim Bakery ${randomUUID()}`;
    const created = await step<Step & { businessId: string; cardId: string }>(
      await createRoute(post("", { name, amount: 50000 }, opsCookie)),
    );
    const id = created.businessId;
    expect(created.outcome).toBe("applied");
    expect(figures(created.balances)).toEqual(["50000", "0", "50000"]);

    const authorised = await step<Step & { authorizationToken: string }>(
      await authoriseRoute(
        post(`/${id}/authorise`, { amount: 8000 }, opsCookie),
        withId(id),
      ),
    );
    expect(authorised.outcome).toBe("applied");
    expect(figures(authorised.balances)).toEqual(["50000", "8000", "42000"]);
    const token = authorised.authorizationToken;

    const advanced = await step<{ balances: Balances }>(
      await advanceClockRoute(
        post(`/${id}/advance-clock`, { days: 2 }, opsCookie),
        withId(id),
      ),
    );
    expect(figures(advanced.balances)).toEqual(["50000", "8000", "42000"]);

    const cleared = await step(
      await clearingRoute(
        post(
          `/${id}/clearing`,
          { authorizationToken: token, amount: 6500 },
          opsCookie,
        ),
        withId(id),
      ),
    );
    expect(cleared.outcome).toBe("applied");
    expect(figures(cleared.balances)).toEqual(["43500", "0", "43500"]);

    const resent = await step(
      await resendRoute(
        post(`/${id}/resend`, { eventId: cleared.eventId }, opsCookie),
        withId(id),
      ),
    );
    expect(resent.outcome).toBe("duplicate");
    expect(resent.eventId).toBe(cleared.eventId);
    expect(figures(resent.balances)).toEqual(["43500", "0", "43500"]);
    expect(
      await scalar(
        "SELECT count(*) FROM journal_entries WHERE business_id = $1 AND kind = 'card_settlement'",
        [id],
      ),
    ).toBe(1);

    const reversed = await step(
      await reversalRoute(
        post(
          `/${id}/reversal`,
          { authorizationToken: token, amount: 6500 },
          opsCookie,
        ),
        withId(id),
      ),
    );
    expect(reversed.outcome).toBe("applied");
    expect(figures(reversed.balances)).toEqual(["50000", "0", "50000"]);

    const read = await step<{
      name: string;
      balances: Balances;
      events: { type: string; status: string; amount: string | null }[];
    }>(
      await snapshotRoute(
        new Request(`${BASE}/${id}`, { headers: { cookie: opsCookie } }),
        withId(id),
      ),
    );
    expect(read.name).toBe(name);
    expect(figures(read.balances)).toEqual(["50000", "0", "50000"]);
    expect(read.events.map((event) => [event.type, event.amount])).toEqual([
      ["credit_received", "50000"],
      ["card_authorization", "8000"],
      ["card_clearing", "6500"],
      ["card_reversal", "6500"],
    ]);
  });

  it("answers 403 to an owner and 401 to nobody on every sim route", async () => {
    const id = "1";
    const calls = (cookie: string | null) => [
      createRoute(post("", { name: "x", amount: 100 }, cookie)),
      snapshotRoute(
        new Request(`${BASE}/${id}`, {
          headers: cookie === null ? {} : { cookie },
        }),
        withId(id),
      ),
      authoriseRoute(
        post(`/${id}/authorise`, { amount: 1 }, cookie),
        withId(id),
      ),
      clearingRoute(
        post(`/${id}/clearing`, { authorizationToken: "a", amount: 1 }, cookie),
        withId(id),
      ),
      reversalRoute(
        post(`/${id}/reversal`, { authorizationToken: "a", amount: 1 }, cookie),
        withId(id),
      ),
      advanceClockRoute(
        post(`/${id}/advance-clock`, { days: 1 }, cookie),
        withId(id),
      ),
      resendRoute(post(`/${id}/resend`, { eventId: "e" }, cookie), withId(id)),
    ];
    const asOwner = await Promise.all(calls(ownerCookie));
    expect(asOwner.map((response) => response.status)).toEqual(
      Array(7).fill(403),
    );
    const signedOut = await Promise.all(calls(null));
    expect(signedOut.map((response) => response.status)).toEqual(
      Array(7).fill(401),
    );
  });

  it("rejects invalid bodies with 400 and writes nothing", async () => {
    const created = await step<Step & { businessId: string }>(
      await createRoute(
        post("", { name: `Sim ${randomUUID()}`, amount: 1000 }, opsCookie),
      ),
    );
    const id = created.businessId;
    const eventsBefore = await scalar(
      "SELECT count(*) FROM provider_events WHERE business_id = $1",
      [id],
    );
    const holdsBefore = await scalar(
      "SELECT count(*) FROM holds WHERE business_id = $1",
      [id],
    );
    const businessesBefore = await scalar("SELECT count(*) FROM businesses");
    const bad: [string, unknown][] = [
      ["/authorise", { amount: 12.5 }],
      ["/authorise", { amount: 0 }],
      ["/authorise", { amount: -5 }],
      ["/authorise", { amount: "80" }],
      ["/authorise", { amount: 100, currency: "EUR" }],
      ["/authorise", { amount: 100, extra: true }],
      ["/authorise", "not json"],
      ["/clearing", { amount: 100 }],
      ["/reversal", { authorizationToken: "t" }],
      ["/advance-clock", {}],
      ["/advance-clock", { days: -1 }],
      ["/advance-clock", { days: 1.5 }],
      ["/advance-clock", { direction: "sideways", days: 1 }],
      ["/advance-clock", { days: 4000 }],
      ["/resend", {}],
    ];
    const routes = {
      "/authorise": authoriseRoute,
      "/clearing": clearingRoute,
      "/reversal": reversalRoute,
      "/advance-clock": advanceClockRoute,
      "/resend": resendRoute,
    } as const;
    for (const [path, body] of bad) {
      const route = routes[path as keyof typeof routes];
      const response = await route(
        post(`/${id}${path}`, body, opsCookie),
        withId(id),
      );
      expect(response.status, `${path} ${JSON.stringify(body)}`).toBe(400);
    }
    for (const body of [
      { name: "", amount: 100 },
      { name: "x", amount: 1.5 },
      { name: "x", amount: 100, currency: "GBP" },
      { amount: 100 },
    ]) {
      expect((await createRoute(post("", body, opsCookie))).status).toBe(400);
    }
    const nonNumeric = await authoriseRoute(
      post("/abc/authorise", { amount: 100 }, opsCookie),
      withId("abc"),
    );
    expect(nonNumeric.status).toBe(400);
    expect(
      await scalar(
        "SELECT count(*) FROM provider_events WHERE business_id = $1",
        [id],
      ),
    ).toBe(eventsBefore);
    expect(
      await scalar("SELECT count(*) FROM holds WHERE business_id = $1", [id]),
    ).toBe(holdsBefore);
    expect(await scalar("SELECT count(*) FROM businesses")).toBe(
      businessesBefore,
    );
    expect(
      await scalar(
        "SELECT clock_offset_seconds FROM businesses WHERE id = $1",
        [id],
      ),
    ).toBe(0);
  });

  it("answers 404 for an unknown business, authorisation or event", async () => {
    const created = await step<Step & { businessId: string }>(
      await createRoute(
        post("", { name: `Sim ${randomUUID()}`, amount: 1000 }, opsCookie),
      ),
    );
    const id = created.businessId;
    const missing = "999999999999";
    const unknownBusiness = await authoriseRoute(
      post(`/${missing}/authorise`, { amount: 5 }, opsCookie),
      withId(missing),
    );
    expect(unknownBusiness.status).toBe(404);
    const unknownAuth = await clearingRoute(
      post(
        `/${id}/clearing`,
        { authorizationToken: "nope", amount: 5 },
        opsCookie,
      ),
      withId(id),
    );
    expect(unknownAuth.status).toBe(404);
    const unknownEvent = await resendRoute(
      post(`/${id}/resend`, { eventId: "fake_nope" }, opsCookie),
      withId(id),
    );
    expect(unknownEvent.status).toBe(404);
  });

  it("refuses to resend another business's event", async () => {
    const make = async () =>
      step<Step & { businessId: string }>(
        await createRoute(
          post("", { name: `Sim ${randomUUID()}`, amount: 1000 }, opsCookie),
        ),
      );
    const first = await make();
    const second = await make();
    const response = await resendRoute(
      post(
        `/${second.businessId}/resend`,
        { eventId: first.eventId },
        opsCookie,
      ),
      withId(second.businessId),
    );
    expect(response.status).toBe(404);
  });

  it("refuses a business that is not a test business", async () => {
    const { rows } = await pool().query<{ id: string }>(
      "INSERT INTO businesses (name) VALUES ($1) RETURNING id::text AS id",
      [`Real ${randomUUID()}`],
    );
    const id = rows[0]?.id ?? "";
    const response = await advanceClockRoute(
      post(`/${id}/advance-clock`, { days: 1 }, opsCookie),
      withId(id),
    );
    expect(response.status).toBe(409);
    await expect(
      pool().query(
        "UPDATE businesses SET clock_offset_seconds = 5 WHERE id = $1",
        [id],
      ),
    ).rejects.toThrow();
  });
  it("derives balances from the simulated clock, not the wall clock", async () => {
    const created = await step<Step & { businessId: string }>(
      await createRoute(
        post("", { name: `Sim ${randomUUID()}`, amount: 50000 }, opsCookie),
      ),
    );
    const id = created.businessId;
    const authorised = await step<Step>(
      await authoriseRoute(
        post(`/${id}/authorise`, { amount: 8000 }, opsCookie),
        withId(id),
      ),
    );
    expect(figures(authorised.balances)).toEqual(["50000", "8000", "42000"]);
    const twoDays = await step<{ balances: Balances & { now: string } }>(
      await advanceClockRoute(
        post(`/${id}/advance-clock`, { days: 2 }, opsCookie),
        withId(id),
      ),
    );
    const skew = Date.parse(twoDays.balances.now) - Date.now();
    expect(Math.abs(skew - 172_800_000)).toBeLessThan(5000);
    expect(
      await scalar(
        "SELECT clock_offset_seconds FROM businesses WHERE id = $1",
        [id],
      ),
    ).toBe(172800);
    expect(figures(twoDays.balances)).toEqual(["50000", "8000", "42000"]);
    const later = await step<{ balances: Balances }>(
      await advanceClockRoute(
        post(`/${id}/advance-clock`, { days: 6 }, opsCookie),
        withId(id),
      ),
    );
    expect(figures(later.balances)).toEqual(["50000", "0", "50000"]);
    const read = await step<{ balances: Balances }>(
      await snapshotRoute(
        new Request(`${BASE}/${id}`, { headers: { cookie: opsCookie } }),
        withId(id),
      ),
    );
    expect(figures(read.balances)).toEqual(["50000", "0", "50000"]);
  });

  it("answers 409 on every route for a non-test business", async () => {
    const { rows } = await pool().query<{ id: string }>(
      "INSERT INTO businesses (name) VALUES ($1) RETURNING id::text AS id",
      [`Real ${randomUUID()}`],
    );
    const id = rows[0]?.id ?? "";
    const responses = await Promise.all([
      snapshotRoute(
        new Request(`${BASE}/${id}`, { headers: { cookie: opsCookie } }),
        withId(id),
      ),
      authoriseRoute(
        post(`/${id}/authorise`, { amount: 5 }, opsCookie),
        withId(id),
      ),
      clearingRoute(
        post(
          `/${id}/clearing`,
          { authorizationToken: "a", amount: 5 },
          opsCookie,
        ),
        withId(id),
      ),
      reversalRoute(
        post(
          `/${id}/reversal`,
          { authorizationToken: "a", amount: 5 },
          opsCookie,
        ),
        withId(id),
      ),
      resendRoute(
        post(`/${id}/resend`, { eventId: "e" }, opsCookie),
        withId(id),
      ),
    ]);
    expect(responses.map((response) => response.status)).toEqual(
      Array(5).fill(409),
    );
  });

  it("enforces the clock offset check in the database", async () => {
    const test = await pool().query<{ id: string }>(
      "INSERT INTO businesses (name, is_test) VALUES ($1, true) RETURNING id::text AS id",
      [`Sim ${randomUUID()}`],
    );
    await expect(
      pool().query(
        "UPDATE businesses SET clock_offset_seconds = -1 WHERE id = $1",
        [test.rows[0]?.id],
      ),
    ).rejects.toThrow();
    const real = await pool().query<{ id: string }>(
      "INSERT INTO businesses (name) VALUES ($1) RETURNING id::text AS id",
      [`Real ${randomUUID()}`],
    );
    await pool().query(
      "UPDATE businesses SET clock_offset_seconds = 0 WHERE id = $1",
      [real.rows[0]?.id],
    );
  });

  it("rejects an amount above the maximum and writes nothing for a bad create", async () => {
    const created = await step<Step & { businessId: string }>(
      await createRoute(
        post("", { name: `Sim ${randomUUID()}`, amount: 1000 }, opsCookie),
      ),
    );
    const id = created.businessId;
    const tooMuch = await authoriseRoute(
      post(`/${id}/authorise`, { amount: 10_000_000_001 }, opsCookie),
      withId(id),
    );
    expect(tooMuch.status).toBe(400);
    const before = await scalar("SELECT count(*) FROM provider_events");
    const bad = await createRoute(
      post(
        "",
        { name: `Sim ${randomUUID()}`, amount: 10_000_000_001 },
        opsCookie,
      ),
    );
    expect(bad.status).toBe(400);
    expect(await scalar("SELECT count(*) FROM provider_events")).toBe(before);
  });

  it("changes no rows when an event is resent", async () => {
    const created = await step<Step & { businessId: string }>(
      await createRoute(
        post("", { name: `Sim ${randomUUID()}`, amount: 1000 }, opsCookie),
      ),
    );
    const id = created.businessId;
    const counts = async () => [
      await scalar(
        "SELECT count(*) FROM journal_entries WHERE business_id = $1",
        [id],
      ),
      await scalar(
        "SELECT count(*) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.business_id = $1",
        [id],
      ),
      await scalar(
        "SELECT count(*) FROM provider_events WHERE business_id = $1",
        [id],
      ),
      await scalar("SELECT count(*) FROM holds WHERE business_id = $1", [id]),
    ];
    const before = await counts();
    const resent = await step(
      await resendRoute(
        post(`/${id}/resend`, { eventId: created.eventId }, opsCookie),
        withId(id),
      ),
    );
    expect(resent.outcome).toBe("duplicate");
    expect(await counts()).toEqual(before);
  });

  it("moves the clock back, but never before real time", async () => {
    const created = await step<Step & { businessId: string }>(
      await createRoute(
        post("", { name: `Sim ${randomUUID()}`, amount: 50000 }, opsCookie),
      ),
    );
    const id = created.businessId;
    await step<Step>(
      await authoriseRoute(
        post(`/${id}/authorise`, { amount: 8000 }, opsCookie),
        withId(id),
      ),
    );
    const expired = await step<{ balances: Balances }>(
      await advanceClockRoute(
        post(`/${id}/advance-clock`, { days: 8 }, opsCookie),
        withId(id),
      ),
    );
    expect(figures(expired.balances)).toEqual(["50000", "0", "50000"]);
    const rewound = await step<{ balances: Balances }>(
      await advanceClockRoute(
        post(`/${id}/advance-clock`, { direction: "back", days: 6 }, opsCookie),
        withId(id),
      ),
    );
    expect(figures(rewound.balances)).toEqual(["50000", "8000", "42000"]);
    expect(
      await scalar(
        "SELECT clock_offset_seconds FROM businesses WHERE id = $1",
        [id],
      ),
    ).toBe(172800);
    const tooFar = await advanceClockRoute(
      post(`/${id}/advance-clock`, { direction: "back", days: 3 }, opsCookie),
      withId(id),
    );
    expect(tooFar.status).toBe(409);
    expect(await tooFar.json()).toEqual({ error: "before_real_time" });
    expect(
      await scalar(
        "SELECT clock_offset_seconds FROM businesses WHERE id = $1",
        [id],
      ),
    ).toBe(172800);
  });

  it("adds up advances made at the same time", async () => {
    const created = await step<Step & { businessId: string }>(
      await createRoute(
        post("", { name: `Sim ${randomUUID()}`, amount: 1000 }, opsCookie),
      ),
    );
    const id = created.businessId;
    const responses = await Promise.all([
      advanceClockRoute(
        post(`/${id}/advance-clock`, { days: 1 }, opsCookie),
        withId(id),
      ),
      advanceClockRoute(
        post(`/${id}/advance-clock`, { hours: 5 }, opsCookie),
        withId(id),
      ),
    ]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(
      await scalar(
        "SELECT clock_offset_seconds FROM businesses WHERE id = $1",
        [id],
      ),
    ).toBe(86400 + 18000);
  });
});
