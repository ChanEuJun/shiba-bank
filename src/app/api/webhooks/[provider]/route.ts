import { pool } from "@/db/client";
import {
  logDelivery,
  type Provider,
  sha256,
  verifyRequest,
} from "@/providers/inbound";

/**
 * M0: verify, store the raw event once, log every delivery. Posting to the
 * ledger arrives in M1 (same transaction as the insert).
 */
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

  let payload: {
    event_type?: string;
    category?: string;
    created?: string;
    created_at?: string;
  };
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
  const eventType = payload.event_type ?? payload.category ?? "unknown";
  const occurredAt = payload.created ?? payload.created_at ?? null;

  const inserted = await pool().query(
    `INSERT INTO provider_events (provider, event_id, event_type, payload, payload_sha256, occurred_at)
     VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (provider, event_id) DO NOTHING`,
    [provider, eventId, eventType, body, hash, occurredAt],
  );
  let outcome = "accepted";
  if (inserted.rowCount === 0) {
    const { rows } = await pool().query(
      "SELECT payload_sha256 FROM provider_events WHERE provider=$1 AND event_id=$2",
      [provider, eventId],
    );
    outcome = rows[0]?.payload_sha256 === hash ? "duplicate" : "conflict";
  }
  await logDelivery({
    provider,
    channel: "webhook",
    eventId,
    outcome,
    payloadSha256: hash,
    detail: eventType,
  });
  return Response.json({ received: true });
}
