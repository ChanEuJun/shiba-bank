import { z } from "zod";
import { requireRoleForRequest } from "@/auth/session";
import { armFault, type FaultKind, listArmedFaults } from "@/db/faults";

const armBody = z.object({
  businessId: z.string().regex(/^[0-9]{1,18}$/),
  kind: z.enum(["drop_next_webhook", "skew_next_amount"]),
  skewCents: z
    .string()
    .regex(/^[1-9][0-9]*$/)
    .optional(),
});

export async function GET(request: Request) {
  const access = requireRoleForRequest(request, "ops");
  if (!access.ok) return access.response;
  const url = new URL(request.url);
  const businessId = url.searchParams.get("businessId");
  if (businessId === null || !/^[0-9]{1,18}$/.test(businessId)) {
    return Response.json({ error: "business_id_required" }, { status: 400 });
  }
  return Response.json({ ok: true, faults: await listArmedFaults(businessId) });
}

export async function POST(request: Request) {
  const access = requireRoleForRequest(request, "ops");
  if (!access.ok) return access.response;
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return Response.json({ error: "malformed" }, { status: 400 });
  }
  const parsed = armBody.safeParse(json);
  if (!parsed.success) {
    return Response.json({ error: "invalid_body" }, { status: 400 });
  }
  const kind: FaultKind = parsed.data.kind;
  const armed = await armFault({
    businessId: parsed.data.businessId,
    kind,
    params:
      kind === "skew_next_amount"
        ? { skewCents: parsed.data.skewCents ?? "100" }
        : {},
    actorUserId: access.session.userId,
  });
  if (!armed.ok) {
    return Response.json({ error: armed.reason }, { status: 400 });
  }
  return Response.json({ ok: true, faultId: armed.faultId });
}
