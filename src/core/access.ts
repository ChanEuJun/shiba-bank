import { authorise, type Role, type SessionVerdict } from "@/core/session";

export type AccessDecision =
  | { action: "allow" }
  | { action: "redirect"; to: string }
  | { action: "deny"; status: 401 | 403; error: "signed_out" | "wrong_role" };

type Surface = { role: Role; kind: "page" | "api" };

const SURFACES: readonly { prefix: string; surface: Surface }[] = [
  { prefix: "/app", surface: { role: "owner", kind: "page" } },
  { prefix: "/ops", surface: { role: "ops", kind: "page" } },
  { prefix: "/api/app", surface: { role: "owner", kind: "api" } },
  { prefix: "/api/ops", surface: { role: "ops", kind: "api" } },
];

function surfaceOf(pathname: string): Surface | null {
  const found = SURFACES.find(
    ({ prefix }) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
  return found ? found.surface : null;
}

export function decideAccess(
  pathname: string,
  verdict: SessionVerdict | null,
): AccessDecision {
  const surface = surfaceOf(pathname);
  if (!surface) return { action: "allow" };
  const access = authorise(verdict, surface.role);
  if (access.ok) return { action: "allow" };
  if (surface.kind === "page")
    return { action: "redirect", to: access.redirectTo };
  return {
    action: "deny",
    status: access.reason === "signed_out" ? 401 : 403,
    error: access.reason,
  };
}
