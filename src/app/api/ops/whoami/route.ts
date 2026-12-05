import { requireRoleForRequest } from "@/auth/session";

export async function GET(request: Request) {
  const access = requireRoleForRequest(request, "ops");
  if (!access.ok) return access.response;
  return Response.json({ userId: access.session.userId, role: "ops" });
}
