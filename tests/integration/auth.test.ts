import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { hashPassword } from "@/auth/password";
import { SESSION_COOKIE } from "@/auth/session";
import { pool } from "@/db/client";
import { scopedTo } from "@/db/scoped";

const jar: { value: string | undefined } = { value: undefined };

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "shiba_session" && jar.value !== undefined
        ? { name, value: jar.value }
        : undefined,
  }),
}));

const { requireRole } = await import("@/auth/session");
const { POST: signInRoute } = await import("@/app/api/sign-in/route");
const { POST: signOutRoute } = await import("@/app/api/sign-out/route");
const { GET: summaryRoute } = await import("@/app/api/app/summary/route");
const { GET: whoamiRoute } = await import("@/app/api/ops/whoami/route");

const run = randomUUID();
const password = `pw-${randomUUID()}`;
const handles = {
  ownerA: `owner-a-${run}`,
  ownerB: `owner-b-${run}`,
  ops: `ops-${run}`,
};
const businessNames = { a: `Bakery A ${run}`, b: `Bakery B ${run}` };
const businessIds: { a: string; b: string } = { a: "", b: "" };
const accountIds: { a: string; b: string } = { a: "", b: "" };

async function insertBusiness(name: string): Promise<string> {
  const { rows } = await pool().query<{ id: string }>(
    "INSERT INTO businesses (name) VALUES ($1) RETURNING id",
    [name],
  );
  return rows[0]?.id ?? "";
}

async function insertAccount(businessId: string): Promise<string> {
  const { rows } = await pool().query<{ id: string }>(
    "INSERT INTO ledger_accounts (kind, business_id) VALUES ('customer_deposits', $1) RETURNING id",
    [businessId],
  );
  return rows[0]?.id ?? "";
}

async function insertUser(
  handle: string,
  role: "owner" | "ops",
  businessId: string | null,
) {
  await pool().query(
    "INSERT INTO users (business_id, role, handle, display_name, password_hash) VALUES ($1, $2, $3, $3, $4)",
    [businessId, role, handle, await hashPassword(password)],
  );
}

beforeAll(async () => {
  businessIds.a = await insertBusiness(businessNames.a);
  businessIds.b = await insertBusiness(businessNames.b);
  accountIds.a = await insertAccount(businessIds.a);
  accountIds.b = await insertAccount(businessIds.b);
  await insertUser(handles.ownerA, "owner", businessIds.a);
  await insertUser(handles.ownerB, "owner", businessIds.b);
  await insertUser(handles.ops, "ops", null);
});

afterAll(async () => {
  const ids = [businessIds.a, businessIds.b];
  await pool().query("DELETE FROM users WHERE handle = ANY($1)", [
    Object.values(handles),
  ]);
  await pool().query(
    "DELETE FROM ledger_accounts WHERE business_id = ANY($1)",
    [ids],
  );
  await pool().query("DELETE FROM businesses WHERE id = ANY($1)", [ids]);
});

function signInRequest(handle: string, secret: string): Request {
  const body = new URLSearchParams({ handle, password: secret });
  return new Request("http://localhost/api/sign-in", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
}

async function cookieFor(handle: string): Promise<string> {
  const response = await signInRoute(signInRequest(handle, password));
  const header = response.headers.get("set-cookie") ?? "";
  return header.split(";")[0] ?? "";
}

function withCookie(cookie: string): Request {
  return new Request("http://localhost/api", { headers: { cookie } });
}

function tokenOf(cookie: string): string {
  return cookie.slice(`${SESSION_COOKIE}=`.length);
}

async function redirectTarget(role: "owner" | "ops"): Promise<string> {
  try {
    await requireRole(role);
  } catch (error) {
    const digest =
      error instanceof Error && "digest" in error ? String(error.digest) : "";
    return digest.split(";")[2] ?? "";
  }
  return "not redirected";
}

describe("sign-in", () => {
  it("rejects a wrong password and sets no session", async () => {
    const response = await signInRoute(signInRequest(handles.ownerA, "wrong"));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/sign-in?error=1");
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("rejects a handle that does not exist", async () => {
    const response = await signInRoute(
      signInRequest(`nobody-${randomUUID()}`, password),
    );
    expect(response.headers.get("location")).toBe("/sign-in?error=1");
  });

  it("accepts the right password and sends an owner to /app", async () => {
    const response = await signInRoute(signInRequest(handles.ownerA, password));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/app");
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie.startsWith(`${SESSION_COOKIE}=`)).toBe(true);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
  });

  it("sends ops to /ops", async () => {
    const response = await signInRoute(signInRequest(handles.ops, password));
    expect(response.headers.get("location")).toBe("/ops");
  });

  it("clears the cookie on sign-out", async () => {
    const response = await signOutRoute();
    expect(response.headers.get("location")).toBe("/sign-in");
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
  });
});

describe("role checks on route handlers", () => {
  it("lets an owner read their own business and nothing else", async () => {
    const response = await summaryRoute(
      withCookie(await cookieFor(handles.ownerA)),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ business: businessNames.a });
    const other = await summaryRoute(
      withCookie(await cookieFor(handles.ownerB)),
    );
    expect(await other.json()).toEqual({ business: businessNames.b });
  });

  it("keeps an owner out of ops route handlers", async () => {
    const response = await whoamiRoute(
      withCookie(await cookieFor(handles.ownerA)),
    );
    expect(response.status).toBe(403);
  });

  it("keeps ops out of owner route handlers", async () => {
    const response = await summaryRoute(
      withCookie(await cookieFor(handles.ops)),
    );
    expect(response.status).toBe(403);
  });

  it("lets ops into ops route handlers", async () => {
    const response = await whoamiRoute(
      withCookie(await cookieFor(handles.ops)),
    );
    expect(response.status).toBe(200);
  });

  it("answers 401 with no cookie or a tampered one", async () => {
    expect((await summaryRoute(withCookie(""))).status).toBe(401);
    expect((await whoamiRoute(withCookie(""))).status).toBe(401);
    const cookie = await cookieFor(handles.ownerA);
    const forged = `${cookie.slice(0, -3)}AAA`;
    expect((await summaryRoute(withCookie(forged))).status).toBe(401);
  });
});

describe("role checks on pages", () => {
  it("sends a signed-out visitor to sign-in", async () => {
    jar.value = undefined;
    expect(await redirectTarget("owner")).toBe("/sign-in");
    expect(await redirectTarget("ops")).toBe("/sign-in");
  });

  it("sends an owner away from ops pages to /app", async () => {
    jar.value = tokenOf(await cookieFor(handles.ownerA));
    expect(await redirectTarget("ops")).toBe("/app");
    expect(await requireRole("owner")).toMatchObject({
      role: "owner",
      businessId: businessIds.a,
    });
  });

  it("sends ops away from owner pages to /ops", async () => {
    jar.value = tokenOf(await cookieFor(handles.ops));
    expect(await redirectTarget("owner")).toBe("/ops");
    expect(await requireRole("ops")).toMatchObject({ role: "ops" });
  });
});

describe("business scoping", () => {
  const sessionA = { role: "owner", businessId: "" } as const;

  it("reads only the session's business", async () => {
    const scope = scopedTo({ ...sessionA, businessId: businessIds.a });
    expect((await scope.business())?.name).toBe(businessNames.a);
    const accounts = await scope.ledgerAccounts();
    expect(accounts.map((a) => a.id.toString())).toEqual([accountIds.a]);
  });

  it("cannot read another business's account by id", async () => {
    const scope = scopedTo({ ...sessionA, businessId: businessIds.a });
    expect(await scope.ledgerAccount(BigInt(accountIds.b))).toBeNull();
    expect(await scope.ledgerAccount(BigInt(accountIds.a))).not.toBeNull();
  });
});
