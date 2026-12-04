import { logDelivery, sha256, verifyRequest } from "@/providers/inbound";

/**
 * Lithic Auth Stream Access. Must answer within 6s (Lithic recommends < 3s).
 * M0: verify (once the ASA secret is set), log, approve. M2 replaces the
 * decision with our available-balance check under SELECT ... FOR UPDATE.
 */
export async function POST(req: Request) {
  const started = Date.now();
  const body = await req.text();
  const hash = sha256(body);
  const eventId = req.headers.get("webhook-id");
  const hasSigHeaders = req.headers.has("webhook-signature");
  if (hasSigHeaders || process.env.LITHIC_ASA_SECRET) {
    const check = verifyRequest("lithic_asa", req, body);
    if (!check.ok) {
      await logDelivery({
        provider: "lithic",
        channel: "asa",
        eventId,
        outcome: "rejected_signature",
        payloadSha256: hash,
        detail: check.reason,
      });
      return new Response(null, { status: 401 });
    }
  }
  let token: string | null = null;
  try {
    token = (JSON.parse(body) as { token?: string }).token ?? null;
  } catch {}
  await logDelivery({
    provider: "lithic",
    channel: "asa",
    eventId: eventId ?? token,
    outcome: hasSigHeaders ? "accepted" : "accepted_unsigned",
    payloadSha256: hash,
    detail: `APPROVED in ${Date.now() - started}ms (M0 stub)`,
  });
  return Response.json({ result: "APPROVED" });
}
