import { requireRoleForRequest } from "@/auth/session";
import { reverse } from "@/db/sim";
import { cardFollowUpBody, runForBusiness } from "@/sim/http";

export async function POST(
  request: Request,
  ctx: RouteContext<"/api/ops/sim/businesses/[businessId]/reversal">,
) {
  const access = requireRoleForRequest(request, "ops");
  if (!access.ok) return access.response;
  return runForBusiness(
    request,
    ctx.params,
    cardFollowUpBody,
    (businessId, body) => reverse({ businessId, ...body }),
  );
}
