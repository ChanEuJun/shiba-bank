import { createHmac } from "node:crypto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  authorise,
  homeFor,
  SESSION_LIFETIME_SECONDS,
  signSession,
  verifySession,
} from "@/core/session";

const secret = "a-secret-that-is-long-enough-for-the-tests";
const now = 1_800_000_000_000;
const owner = { userId: "7", role: "owner", businessId: "3" } as const;
const ops = { userId: "9", role: "ops", businessId: null } as const;

function reencode(token: string, change: (body: object) => object): string {
  const [body = "", signature = ""] = token.split(".");
  const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  const forged = Buffer.from(JSON.stringify(change(parsed))).toString(
    "base64url",
  );
  return `${forged}.${signature}`;
}

describe("session cookie", () => {
  it("lasts twelve hours", () => {
    expect(SESSION_LIFETIME_SECONDS).toBe(43_200);
  });

  it("round-trips identifiers longer than one character", () => {
    const identity = {
      userId: "1234567890",
      role: "owner",
      businessId: "9876543210",
    } as const;
    const verdict = verifySession(
      signSession(identity, secret, now),
      secret,
      now,
    );
    expect(verdict.ok && verdict.session.businessId).toBe("9876543210");
    expect(verdict.ok && verdict.session.userId).toBe("1234567890");
  });

  it("round-trips an owner and an ops session", () => {
    for (const identity of [owner, ops]) {
      const verdict = verifySession(
        signSession(identity, secret, now),
        secret,
        now,
      );
      expect(verdict).toEqual({
        ok: true,
        session: {
          ...identity,
          expiresAt: now + SESSION_LIFETIME_SECONDS * 1000,
        },
      });
    }
  });

  it("rejects a token signed with another secret", () => {
    const token = signSession(owner, "another-secret-another-secret-0000", now);
    expect(verifySession(token, secret, now)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("rejects a payload edited after signing, such as a role change", () => {
    const token = signSession(owner, secret, now);
    const forged = reencode(token, (b) => ({ ...b, role: "ops" }));
    expect(verifySession(forged, secret, now)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("rejects a flipped signature byte", () => {
    const token = signSession(owner, secret, now);
    const flipped = token.slice(0, -2) + (token.endsWith("AA") ? "BB" : "AA");
    expect(verifySession(flipped, secret, now).ok).toBe(false);
  });

  it("accepts a session one millisecond before expiry and rejects it at expiry", () => {
    const token = signSession(owner, secret, now);
    const expiresAt = now + SESSION_LIFETIME_SECONDS * 1000;
    expect(verifySession(token, secret, expiresAt - 1).ok).toBe(true);
    expect(verifySession(token, secret, expiresAt)).toEqual({
      ok: false,
      reason: "expired",
    });
    expect(verifySession(token, secret, expiresAt + 1).ok).toBe(false);
  });

  it("rejects tokens that are not two parts", () => {
    for (const token of ["", "abc", "a.b.c"])
      expect(verifySession(token, secret, now)).toEqual({
        ok: false,
        reason: expect.stringMatching(/malformed|bad_signature/),
      });
    for (const token of ["a.b.c", "abc", "..", "a..b"])
      expect(verifySession(token, secret, now)).toEqual({
        ok: false,
        reason: "malformed",
      });
    expect(verifySession(".abc", secret, now)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("rejects a correctly signed body that is not JSON", () => {
    const body = Buffer.from("not json").toString("base64url");
    const signature = createHmac("sha256", secret)
      .update(body)
      .digest("base64url");
    expect(verifySession(`${body}.${signature}`, secret, now)).toEqual({
      ok: false,
      reason: "malformed",
    });
  });

  it("rejects a correctly signed body with the wrong shape", () => {
    for (const value of [
      { userId: "1", role: "owner", businessId: null, expiresAt: now + 1000 },
      { userId: "1", role: "ops", businessId: "4", expiresAt: now + 1000 },
      { userId: "1", role: "admin", businessId: null, expiresAt: now + 1000 },
      { userId: "", role: "ops", businessId: null, expiresAt: now + 1000 },
    ]) {
      const body = Buffer.from(JSON.stringify(value)).toString("base64url");
      const signature = createHmac("sha256", secret)
        .update(body)
        .digest("base64url");
      expect(verifySession(`${body}.${signature}`, secret, now)).toEqual({
        ok: false,
        reason: "malformed",
      });
    }
  });

  it("never accepts a token whose signature part is changed", () => {
    fc.assert(
      fc.property(fc.string(), (junk) => {
        const token = signSession(owner, secret, now);
        const [body = "", signature = ""] = token.split(".");
        fc.pre(junk !== signature);
        return !verifySession(`${body}.${junk}`, secret, now).ok;
      }),
    );
  });
});

describe("authorise", () => {
  const owned = verifySession(signSession(owner, secret, now), secret, now);
  const opsVerdict = verifySession(signSession(ops, secret, now), secret, now);

  it("lets a role through to its own area", () => {
    expect(authorise(owned, "owner").ok).toBe(true);
    expect(authorise(opsVerdict, "ops").ok).toBe(true);
  });

  it("sends a signed-out visitor to sign-in", () => {
    expect(authorise(null, "owner")).toEqual({
      ok: false,
      reason: "signed_out",
      redirectTo: "/sign-in",
    });
    expect(authorise({ ok: false, reason: "expired" }, "ops")).toMatchObject({
      reason: "signed_out",
    });
  });

  it("sends the wrong role to its own home", () => {
    expect(authorise(owned, "ops")).toEqual({
      ok: false,
      reason: "wrong_role",
      redirectTo: "/app",
    });
    expect(authorise(opsVerdict, "owner")).toEqual({
      ok: false,
      reason: "wrong_role",
      redirectTo: "/ops",
    });
  });

  it("names the home of each role", () => {
    expect(homeFor("owner")).toBe("/app");
    expect(homeFor("ops")).toBe("/ops");
  });
});
