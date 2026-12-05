import { signSession } from "@/core/session";
import { findUserByHandle } from "@/db/users";
import { absentUserHash, verifyPassword } from "./password";
import { sessionSecret } from "./session";

export type SignInResult =
  | { ok: true; token: string; role: "owner" | "ops" }
  | { ok: false; reason: "invalid_credentials" };

export async function signIn(
  handle: string,
  password: string,
  now: number,
): Promise<SignInResult> {
  const user = await findUserByHandle(handle);
  const hash = user ? user.passwordHash : await absentUserHash;
  const matches = await verifyPassword(password, hash);
  if (!user || !matches) return { ok: false, reason: "invalid_credentials" };
  const identity =
    user.role === "owner" && user.businessId !== null
      ? ({
          userId: user.id,
          role: "owner",
          businessId: user.businessId,
        } as const)
      : user.role === "ops"
        ? ({ userId: user.id, role: "ops", businessId: null } as const)
        : null;
  if (!identity) return { ok: false, reason: "invalid_credentials" };
  return {
    ok: true,
    token: signSession(identity, sessionSecret(), now),
    role: user.role,
  };
}
