import { requireRoleForRequest } from "@/auth/session";
import { snapshot } from "@/db/sim";
import { readForBusiness } from "@/sim/http";

export async function GET(
  request: Request,
  ctx: RouteContext<"/api/ops/sim/businesses/[businessId]">,
) {
  const access = requireRoleForRequest(request, "ops");
  if (!access.ok) return access.response;
  return readForBusiness(ctx.params, snapshot);
}
