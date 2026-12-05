import { requireRoleForRequest } from "@/auth/session";
import { advanceClock } from "@/db/sim";
import { advanceClockBody, runForBusiness } from "@/sim/http";

export async function POST(
  request: Request,
  ctx: RouteContext<"/api/ops/sim/businesses/[businessId]/advance-clock">,
) {
  const access = requireRoleForRequest(request, "ops");
  if (!access.ok) return access.response;
  return runForBusiness(
    request,
    ctx.params,
    advanceClockBody,
    (businessId, body) => advanceClock({ businessId, seconds: body }),
  );
}
