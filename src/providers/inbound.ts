import { createHash } from "node:crypto";
import {
  increaseKey,
  lithicKey,
  verifyStandardWebhook,
} from "@/core/webhook-signature";
import { pool } from "@/db/client";
import { env } from "@/env";

export type Provider = "lithic" | "increase";

export function keysFor(provider: Provider | "lithic_asa"): Uint8Array[] {
  const e = env();
  const secrets =
    provider === "lithic"
      ? [e.LITHIC_WEBHOOK_SECRET, e.LITHIC_WEBHOOK_SECRET_PREVIOUS]
      : provider === "lithic_asa"
        ? [e.LITHIC_ASA_SECRET]
        : [e.INCREASE_WEBHOOK_SECRET, e.INCREASE_WEBHOOK_SECRET_PREVIOUS];
  const toKey = provider === "increase" ? increaseKey : lithicKey;
  return secrets.filter((s): s is string => !!s).map(toKey);
}

export const sha256 = (s: string) =>
  createHash("sha256").update(s).digest("hex");

export async function logDelivery(d: {
  provider: string;
  channel: "webhook" | "asa" | "poll";
  eventId: string | null;
  outcome: string;
  payloadSha256?: string;
  detail?: string;
}) {
  await pool().query(
    "INSERT INTO webhook_deliveries (provider, channel, event_id, outcome, payload_sha256, detail) VALUES ($1,$2,$3,$4,$5,$6)",
    [
      d.provider,
      d.channel,
      d.eventId,
      d.outcome,
      d.payloadSha256 ?? null,
      d.detail ?? null,
    ],
  );
}

/** Verify a Standard Webhooks request from its headers and raw body. */
export function verifyRequest(
  provider: Provider | "lithic_asa",
  req: Request,
  body: string,
) {
  return verifyStandardWebhook({
    id: req.headers.get("webhook-id"),
    timestamp: req.headers.get("webhook-timestamp"),
    signature: req.headers.get("webhook-signature"),
    body,
    keys: keysFor(provider),
    nowSeconds: Math.floor(Date.now() / 1000),
  });
}
