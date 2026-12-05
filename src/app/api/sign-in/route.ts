import { clearedSessionCookie, sessionCookie } from "@/auth/session";
import { signIn } from "@/auth/sign-in";
import { homeFor } from "@/core/session";

function redirectTo(location: string, cookie: string): Response {
  return new Response(null, {
    status: 303,
    headers: { Location: location, "Set-Cookie": cookie },
  });
}

export async function POST(request: Request) {
  const form = await request.formData();
  const handle = form.get("handle");
  const password = form.get("password");
  if (typeof handle !== "string" || typeof password !== "string")
    return redirectTo("/sign-in?error=1", clearedSessionCookie());
  const result = await signIn(handle.trim(), password, Date.now());
  if (!result.ok) return redirectTo("/sign-in?error=1", clearedSessionCookie());
  return redirectTo(homeFor(result.role), sessionCookie(result.token));
}
