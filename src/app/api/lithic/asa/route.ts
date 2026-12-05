import { logDelivery, sha256, verifyRequest } from "@/providers/inbound";
import { applyAsaRequest } from "@/providers/lithic/asa-apply";
import { lithicAsaResult } from "@/providers/lithic/asa-decide";
import { parseAsaRequest } from "@/providers/lithic/asa-parse";

export async function POST(req: Request) {
  const started = Date.now();
  const body = await req.text();
  const hash = sha256(body);
  const webhookId = req.headers.get("webhook-id");
  const hasSigHeaders = req.headers.has("webhook-signature");
  if (hasSigHeaders || process.env.LITHIC_ASA_SECRET) {
    const check = verifyRequest("lithic_asa", req, body);
    if (!check.ok) {
      await logDelivery({
        provider: "lithic",
        channel: "asa",
        eventId: webhookId,
        outcome: "rejected_signature",
        payloadSha256: hash,
        detail: check.reason,
      });
      return new Response(null, { status: 401 });
    }
  }

  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    payload = null;
  }
  const parsed = parseAsaRequest(payload);
  if (!parsed.ok) {
    const decision = {
      result: "DECLINED" as const,
      reason: "malformed" as const,
    };
    await logDelivery({
      provider: "lithic",
      channel: "asa",
      eventId: webhookId,
      outcome: "declined",
      payloadSha256: hash,
      detail: `malformed in ${Date.now() - started}ms`,
    });
    return Response.json({
      result: lithicAsaResult(decision),
    });
  }

  const applied = await applyAsaRequest({
    request: parsed.request,
    payloadSha256: hash,
    webhookId,
    now: new Date(),
  });
  if (applied.decision.result === "DECLINED") {
    await logDelivery({
      provider: "lithic",
      channel: "asa",
      eventId: webhookId ?? parsed.request.token,
      outcome: "declined",
      payloadSha256: hash,
      detail: `${applied.decision.reason} in ${Date.now() - started}ms`,
    });
  }
  return Response.json({
    result: lithicAsaResult(applied.decision),
    token: parsed.request.token,
  });
}
