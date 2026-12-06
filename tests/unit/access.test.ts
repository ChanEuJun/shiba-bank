import { describe, expect, it } from "vitest";
import { decideAccess } from "@/core/access";
import { signSession, verifySession } from "@/core/session";

const secret = "a-secret-that-is-long-enough-for-the-tests";
const now = 1_800_000_000_000;
const later = now + 13 * 60 * 60 * 1000;

function verdictFor(role: "owner" | "ops", at = now, checkAt = now) {
  const token =
    role === "owner"
      ? signSession({ userId: "1", role: "owner", businessId: "2" }, secret, at)
      : signSession({ userId: "3", role: "ops", businessId: null }, secret, at);
  return verifySession(token, secret, checkAt);
}

const owner = verdictFor("owner");
const ops = verdictFor("ops");
const tampered = verifySession(
  `${signSession({ userId: "1", role: "owner", businessId: "2" }, secret, now)}x`,
  secret,
  now,
);
const expired = verdictFor("owner", now, later);

const signedOut = { action: "redirect", to: "/sign-in" } as const;

describe("page access", () => {
  it("sends a visitor with no cookie, a tampered one or an expired one to sign-in", () => {
    for (const verdict of [null, tampered, expired])
      for (const path of [
        "/app",
        "/app/activity",
        "/app/cards",
        "/ops",
        "/ops/events",
      ])
        expect(decideAccess(path, verdict)).toEqual(signedOut);
  });

  it("sends an owner away from ops pages and ops away from owner pages", () => {
    expect(decideAccess("/ops", owner)).toEqual({
      action: "redirect",
      to: "/app",
    });
    expect(decideAccess("/ops/events/4", owner)).toEqual({
      action: "redirect",
      to: "/app",
    });
    expect(decideAccess("/app", ops)).toEqual({
      action: "redirect",
      to: "/ops",
    });
    expect(decideAccess("/app/activity", ops)).toEqual({
      action: "redirect",
      to: "/ops",
    });
  });

  it("lets each role into its own pages", () => {
    expect(decideAccess("/app", owner)).toEqual({ action: "allow" });
    expect(decideAccess("/app/activity", owner)).toEqual({ action: "allow" });
    expect(decideAccess("/ops", ops)).toEqual({ action: "allow" });
    expect(decideAccess("/ops/events", ops)).toEqual({ action: "allow" });
  });
});

describe("api access", () => {
  it("answers 401 when signed out, tampered or expired", () => {
    for (const verdict of [null, tampered, expired])
      for (const path of [
        "/api/app/summary",
        "/api/app/cards/1/secrets",
        "/api/ops/whoami",
      ])
        expect(decideAccess(path, verdict)).toEqual({
          action: "deny",
          status: 401,
          error: "signed_out",
        });
  });

  it("answers 403 for the wrong role on each prefix", () => {
    expect(decideAccess("/api/app/summary", ops)).toEqual({
      action: "deny",
      status: 403,
      error: "wrong_role",
    });
    expect(decideAccess("/api/ops/whoami", owner)).toEqual({
      action: "deny",
      status: 403,
      error: "wrong_role",
    });
  });

  it("lets each role into its own api prefix", () => {
    expect(decideAccess("/api/app/summary", owner)).toEqual({
      action: "allow",
    });
    expect(decideAccess("/api/ops", ops)).toEqual({ action: "allow" });
  });
});

describe("open paths", () => {
  it("leaves public routes and look-alike prefixes open to everyone", () => {
    for (const path of [
      "/",
      "/sign-in",
      "/api/sign-in",
      "/api/sign-out",
      "/api/health",
      "/api/webhooks/lithic",
      "/api/webhooks/increase",
      "/api/lithic/asa",
      "/application",
      "/operations",
      "/api/apple",
      "/api/opsec",
      "/other/app",
    ])
      for (const verdict of [null, owner, ops])
        expect(decideAccess(path, verdict)).toEqual({ action: "allow" });
  });
});
