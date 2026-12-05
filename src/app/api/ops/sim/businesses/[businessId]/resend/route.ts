import { requireRoleForRequest } from "@/auth/session";
import { resend } from "@/db/sim";
import { resendBody, runForBusiness } from "@/sim/http";

export async function POST(
  request: Request,
  ctx: RouteContext<"/api/ops/sim/businesses/[businessId]/resend">,
) {
  const access = requireRoleForRequest(request, "ops");
  if (!access.ok) return access.response;
  return runForBusiness(request, ctx.params, resendBody, (businessId, body) =>
    resend({ businessId, eventId: body.eventId }),
  );
}
