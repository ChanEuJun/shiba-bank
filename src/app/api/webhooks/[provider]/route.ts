import { applySignedWebhook } from "@/providers/apply-webhook";
import {
  logDelivery,
  type Provider,
  sha256,
  verifyRequest,
} from "@/providers/inbound";

export async function POST(
  req: Request,
  ctx: RouteContext<"/api/webhooks/[provider]">,
) {
  const { provider } = await ctx.params;
  if (provider !== "lithic" && provider !== "increase")
    return new Response(null, { status: 404 });
  const body = await req.text();
  const hash = sha256(body);
  const eventId = req.headers.get("webhook-id");
  const check = verifyRequest(provider as Provider, req, body);
  if (!check.ok) {
    const outcome =
      check.reason === "stale" ? "rejected_stale" : "rejected_signature";
    await logDelivery({
      provider,
      channel: "webhook",
      eventId,
      outcome,
      payloadSha256: hash,
      detail: check.reason,
    });
    return new Response(null, { status: 401 });
  }
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    await logDelivery({
      provider,
      channel: "webhook",
      eventId,
      outcome: "malformed",
      payloadSha256: hash,
    });
    return new Response(null, { status: 400 });
  }
  const result = await applySignedWebhook({
    provider: provider as Provider,
    eventId,
    body,
    payload,
    now: new Date(),
  });
  return Response.json(
    { received: true, outcome: result.outcome },
    { status: result.httpStatus },
  );
}
