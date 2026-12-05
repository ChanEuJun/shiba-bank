import { z } from "zod";
import { requireRoleForRequest } from "@/auth/session";
import { replayDropped } from "@/db/sim";

const bodySchema = z.object({
  businessId: z.string().regex(/^[0-9]{1,18}$/),
  eventId: z.string().min(1),
});

export async function POST(request: Request) {
  const access = requireRoleForRequest(request, "ops");
  if (!access.ok) return access.response;
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return Response.json({ error: "malformed" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return Response.json({ error: "invalid_body" }, { status: 400 });
  }
  const result = await replayDropped({
    businessId: parsed.data.businessId,
    eventId: parsed.data.eventId,
    actorUserId: access.session.userId,
  });
  if (!result.ok) {
    return Response.json({ error: result.reason }, { status: 400 });
  }
  return Response.json({
    ok: true,
    eventId: result.eventId,
    outcome: result.outcome,
  });
}
