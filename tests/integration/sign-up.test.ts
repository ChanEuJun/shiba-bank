import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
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
const { POST: signUpRoute } = await import("@/app/api/sign-up/route");

afterAll(async () => {
  await pool().end();
});

function signUpRequest(input: {
  name: string;
  handle: string;
  password: string;
}): Request {
  const body = new URLSearchParams(input);
  return new Request("http://localhost/api/sign-up", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
}

function tokenOf(setCookie: string): string {
  const first = setCookie.split(";")[0] ?? "";
  return first.slice(`${SESSION_COOKIE}=`.length);
}

describe("public sign-up", () => {
  it("creates a business, sets a session cookie, and lands on /app", async () => {
    const handle = `signup-${randomUUID()}`;
    const password = `pw-${randomUUID()}`;
    const name = `Signup Cafe ${randomUUID()}`;
    const response = await signUpRoute(
      signUpRequest({ name, handle, password }),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/app");
    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie.startsWith(`${SESSION_COOKIE}=`)).toBe(true);

    jar.value = tokenOf(setCookie);
    const session = await requireRole("owner");
    expect(session.role).toBe("owner");
    expect(session.businessId.length).toBeGreaterThan(0);

    const business = await pool().query<{ is_test: boolean; name: string }>(
      "SELECT is_test, name FROM businesses WHERE id = $1",
      [session.businessId],
    );
    expect(business.rows[0]).toEqual({ is_test: false, name });

    const users = await pool().query<{ role: string }>(
      "SELECT role FROM users WHERE handle = $1",
      [handle],
    );
    expect(users.rows.map((row) => row.role)).toEqual(["owner"]);
  });

  it("rejects a duplicate handle", async () => {
    const handle = `taken-${randomUUID()}`;
    const first = await signUpRoute(
      signUpRequest({
        name: "First",
        handle,
        password: "secret-one",
      }),
    );
    expect(first.headers.get("location")).toBe("/app");
    const second = await signUpRoute(
      signUpRequest({
        name: "Second",
        handle,
        password: "secret-two",
      }),
    );
    expect(second.headers.get("location")).toBe("/sign-up?error=handle_taken");
  });

  it("lets a new owner see only their own business", async () => {
    const password = `pw-${randomUUID()}`;
    const a = await signUpRoute(
      signUpRequest({
        name: `Owner A ${randomUUID()}`,
        handle: `a-${randomUUID()}`,
        password,
      }),
    );
    const b = await signUpRoute(
      signUpRequest({
        name: `Owner B ${randomUUID()}`,
        handle: `b-${randomUUID()}`,
        password,
      }),
    );
    jar.value = tokenOf(a.headers.get("set-cookie") ?? "");
    const sessionA = await requireRole("owner");
    jar.value = tokenOf(b.headers.get("set-cookie") ?? "");
    const sessionB = await requireRole("owner");
    expect(sessionA.businessId).not.toBe(sessionB.businessId);

    const homeA = await scopedTo(sessionA).home();
    const homeB = await scopedTo(sessionB).home();
    expect(homeA?.name).not.toBe(homeB?.name);
    expect(homeA?.name.startsWith("Owner A")).toBe(true);
    expect(homeB?.name.startsWith("Owner B")).toBe(true);

    const otherHome = await scopedTo({
      role: "owner",
      businessId: sessionB.businessId,
    }).home();
    expect(otherHome?.name).toBe(homeB?.name);
    const crossed = await scopedTo(sessionA).home();
    expect(crossed?.name).toBe(homeA?.name);
    expect(crossed?.facts.entries).toEqual([]);
  });
});
