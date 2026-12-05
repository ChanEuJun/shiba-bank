import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  authorise,
  type Role,
  SESSION_LIFETIME_SECONDS,
  type Session,
  type SessionOf,
  type SessionVerdict,
  verifySession,
} from "@/core/session";
import { requiredInProduction } from "@/env";

export const SESSION_COOKIE = "shiba_session";

export function sessionSecret(): string {
  return requiredInProduction("SESSION_SECRET");
}

function attributes(maxAge: number): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export function sessionCookie(token: string): string {
  return `${SESSION_COOKIE}=${token}; ${attributes(SESSION_LIFETIME_SECONDS)}`;
}

export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; ${attributes(0)}`;
}

function verdictFor(token: string | undefined): SessionVerdict | null {
  if (!token) return null;
  return verifySession(token, sessionSecret(), Date.now());
}

function tokenFromHeader(header: string | null): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === SESSION_COOKIE) return value.join("=");
  }
  return undefined;
}

export async function requireRole<R extends Role>(
  role: R,
): Promise<SessionOf<R>> {
  const store = await cookies();
  const access = authorise(verdictFor(store.get(SESSION_COOKIE)?.value), role);
  if (!access.ok) redirect(access.redirectTo);
  return access.session;
}

export type RequestAccess<R extends Role> =
  | { ok: true; session: SessionOf<R> }
  | { ok: false; response: Response };

export function requireRoleForRequest<R extends Role>(
  request: Request,
  role: R,
): RequestAccess<R> {
  const access = authorise(
    verdictFor(tokenFromHeader(request.headers.get("cookie"))),
    role,
  );
  if (access.ok) return { ok: true, session: access.session };
  const status = access.reason === "signed_out" ? 401 : 403;
  return {
    ok: false,
    response: Response.json({ error: access.reason }, { status }),
  };
}

export async function currentSession(): Promise<Session | null> {
  const store = await cookies();
  const verdict = verdictFor(store.get(SESSION_COOKIE)?.value);
  return verdict?.ok ? verdict.session : null;
}
