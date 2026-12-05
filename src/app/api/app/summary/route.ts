import { requireRoleForRequest } from "@/auth/session";
import { scopedTo } from "@/db/scoped";

export async function GET(request: Request) {
  const access = requireRoleForRequest(request, "owner");
  if (!access.ok) return access.response;
  const business = await scopedTo(access.session).business();
  return Response.json({ business: business?.name ?? null });
}
