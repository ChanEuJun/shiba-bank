import { type NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, sessionSecret } from "@/auth/session";
import { decideAccess } from "@/core/access";
import { verifySession } from "@/core/session";

export function proxy(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  const verdict = token
    ? verifySession(token, sessionSecret(), Date.now())
    : null;
  const decision = decideAccess(request.nextUrl.pathname, verdict);
  if (decision.action === "redirect")
    return NextResponse.redirect(new URL(decision.to, request.url));
  if (decision.action === "deny")
    return NextResponse.json(
      { error: decision.error },
      { status: decision.status },
    );
  return NextResponse.next();
}

export const config = {
  matcher: ["/app/:path*", "/ops/:path*", "/api/app/:path*", "/api/ops/:path*"],
};
