import { requireRoleForRequest } from "@/auth/session";
import { moveClock } from "@/db/sim";
import { moveClockBody, runForBusiness } from "@/sim/http";

export async function POST(
  request: Request,
  ctx: RouteContext<"/api/ops/sim/businesses/[businessId]/advance-clock">,
) {
  const access = requireRoleForRequest(request, "ops");
  if (!access.ok) return access.response;
  return runForBusiness(
    request,
    ctx.params,
    moveClockBody,
    (businessId, body) => moveClock({ businessId, ...body }),
  );
}
