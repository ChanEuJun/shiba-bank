import { requireRoleForRequest } from "@/auth/session";
import { authorise } from "@/db/sim";
import { authoriseBody, runForBusiness } from "@/sim/http";

export async function POST(
  request: Request,
  ctx: RouteContext<"/api/ops/sim/businesses/[businessId]/authorise">,
) {
  const access = requireRoleForRequest(request, "ops");
  if (!access.ok) return access.response;
  return runForBusiness(
    request,
    ctx.params,
    authoriseBody,
    (businessId, body) => authorise({ businessId, amount: body.amount }),
  );
}
