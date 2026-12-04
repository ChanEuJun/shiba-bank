import {
  bigserial,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

/** Every event a provider has told us about, stored raw. One row per (provider, event_id). */
export const providerEvents = pgTable(
  "provider_events",
  {
    id: bigserial("id", { mode: "bigint" }).primaryKey(),
    provider: text("provider").notNull(), // lithic | increase
    eventId: text("event_id").notNull(),
    eventType: text("event_type").notNull(),
    payload: jsonb("payload").notNull(),
    payloadSha256: text("payload_sha256").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("provider_events_provider_event_id").on(t.provider, t.eventId),
  ],
);

/** Every inbound delivery attempt, including rejected and duplicate ones. Append-only. */
export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: bigserial("id", { mode: "bigint" }).primaryKey(),
    provider: text("provider").notNull(),
    channel: text("channel").notNull(), // webhook | asa | poll
    eventId: text("event_id"),
    outcome: text("outcome").notNull(), // accepted | duplicate | conflict | rejected_signature | rejected_stale | malformed
    payloadSha256: text("payload_sha256"),
    detail: text("detail"),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("webhook_deliveries_received_at").on(t.receivedAt)],
);
