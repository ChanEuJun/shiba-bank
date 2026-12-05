import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const SESSION_LIFETIME_SECONDS = 12 * 60 * 60;

export type Role = "owner" | "ops";

export type OwnerSession = {
  userId: string;
  role: "owner";
  businessId: string;
  expiresAt: number;
};

export type OpsSession = {
  userId: string;
  role: "ops";
  businessId: null;
  expiresAt: number;
};

export type Session = OwnerSession | OpsSession;

export type SessionIdentity =
  | Omit<OwnerSession, "expiresAt">
  | Omit<OpsSession, "expiresAt">;

export type SessionOf<R extends Role> = Extract<Session, { role: R }>;

export type SessionVerdict =
  | { ok: true; session: Session }
  | { ok: false; reason: "malformed" | "bad_signature" | "expired" };

const payloadSchema = z.discriminatedUnion("role", [
  z.object({
    userId: z.string().min(1),
    role: z.literal("owner"),
    businessId: z.string().min(1),
    expiresAt: z.number().int(),
  }),
  z.object({
    userId: z.string().min(1),
    role: z.literal("ops"),
    businessId: z.null(),
    expiresAt: z.number().int(),
  }),
]);

function mac(body: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(body).digest();
}

export function signSession(
  identity: SessionIdentity,
  secret: string,
  now: number,
): string {
  const session: Session = {
    ...identity,
    expiresAt: now + SESSION_LIFETIME_SECONDS * 1000,
  };
  const body = Buffer.from(JSON.stringify(session)).toString("base64url");
  return `${body}.${mac(body, secret).toString("base64url")}`;
}

function parseJson(text: string): { value: unknown } | null {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return null;
  }
}

export function verifySession(
  token: string,
  secret: string,
  now: number,
): SessionVerdict {
  const dot = token.indexOf(".");
  if (dot < 0 || token.includes(".", dot + 1))
    return { ok: false, reason: "malformed" };
  const body = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  const given = Buffer.from(signature, "base64url");
  const expected = mac(body, secret);
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    return { ok: false, reason: "bad_signature" };
  const json = parseJson(Buffer.from(body, "base64url").toString("utf8"));
  if (json === null) return { ok: false, reason: "malformed" };
  const parsed = payloadSchema.safeParse(json.value);
  if (!parsed.success) return { ok: false, reason: "malformed" };
  if (parsed.data.expiresAt <= now) return { ok: false, reason: "expired" };
  return { ok: true, session: parsed.data };
}

export type Access<R extends Role> =
  | { ok: true; session: SessionOf<R> }
  | { ok: false; reason: "signed_out" | "wrong_role"; redirectTo: string };

export function homeFor(role: Role): string {
  return role === "owner" ? "/app" : "/ops";
}

function hasRole<R extends Role>(
  session: Session,
  role: R,
): session is SessionOf<R> {
  return session.role === role;
}

export function authorise<R extends Role>(
  verdict: SessionVerdict | null,
  required: R,
): Access<R> {
  if (!verdict || !verdict.ok)
    return { ok: false, reason: "signed_out", redirectTo: "/sign-in" };
  if (!hasRole(verdict.session, required))
    return {
      ok: false,
      reason: "wrong_role",
      redirectTo: homeFor(verdict.session.role),
    };
  return { ok: true, session: verdict.session };
}
