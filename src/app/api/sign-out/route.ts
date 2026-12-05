import { clearedSessionCookie } from "@/auth/session";

export async function POST() {
  return new Response(null, {
    status: 303,
    headers: { Location: "/sign-in", "Set-Cookie": clearedSessionCookie() },
  });
}
