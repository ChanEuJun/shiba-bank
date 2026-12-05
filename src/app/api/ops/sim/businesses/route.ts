import { requireRoleForRequest } from "@/auth/session";
import { createFundedBusiness } from "@/db/sim";
import { createBusinessBody, invalid, readBody, respond } from "@/sim/http";

export async function POST(request: Request) {
  const access = requireRoleForRequest(request, "ops");
  if (!access.ok) return access.response;
  const body = await readBody(request, createBusinessBody);
  if (!body.ok) return invalid();
  return respond(await createFundedBusiness(body.data));
}
