import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  char,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const businesses = pgTable(
  "businesses",
  {
    id: bigserial("id", { mode: "bigint" }).primaryKey(),
    name: text("name").notNull(),
    isTest: boolean("is_test").notNull().default(false),
    clockOffsetSeconds: bigint("clock_offset_seconds", { mode: "bigint" })
      .notNull()
      .default(sql`0`),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "businesses_clock_offset_check",
      sql`${t.clockOffsetSeconds} >= 0 and (${t.isTest} or ${t.clockOffsetSeconds} = 0)`,
    ),
  ],
);

export const providerEvents = pgTable(
  "provider_events",
  {
    id: bigserial("id", { mode: "bigint" }).primaryKey(),
    provider: text("provider").notNull(),
    eventId: text("event_id").notNull(),
    eventType: text("event_type").notNull(),
    payload: jsonb("payload").notNull(),
    payloadSha256: text("payload_sha256").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    status: text("status").notNull().default("received"),
    businessId: bigint("business_id", { mode: "bigint" }).references(
      () => businesses.id,
    ),
  },
  (t) => [
    uniqueIndex("provider_events_provider_event_id").on(t.provider, t.eventId),
    check(
      "provider_events_status_check",
      sql`${t.status} in ('received','applied','parked','stale')`,
    ),
  ],
);

export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: bigserial("id", { mode: "bigint" }).primaryKey(),
    provider: text("provider").notNull(),
    channel: text("channel").notNull(),
    eventId: text("event_id"),
    outcome: text("outcome").notNull(),
    payloadSha256: text("payload_sha256"),
    detail: text("detail"),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("webhook_deliveries_received_at").on(t.receivedAt)],
);

function id() {
  return bigserial("id", { mode: "bigint" }).primaryKey();
}

function ref(name: string) {
  return bigint(name, { mode: "bigint" });
}

function createdAt() {
  return timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
}

function at(name: string) {
  return timestamp(name, { withTimezone: true });
}

function amount() {
  return bigint("amount", { mode: "bigint" });
}

export const cards = pgTable(
  "cards",
  {
    id: id(),
    businessId: ref("business_id")
      .notNull()
      .references(() => businesses.id),
    provider: text("provider").notNull(),
    providerToken: text("provider_token").notNull(),
    lastFour: char("last_four", { length: 4 }).notNull(),
    status: text("status").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("cards_provider_token").on(t.provider, t.providerToken),
    index("cards_business").on(t.businessId),
  ],
);

export const externalAccounts = pgTable(
  "external_accounts",
  {
    id: id(),
    businessId: ref("business_id")
      .notNull()
      .references(() => businesses.id),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    routingNumber: text("routing_number").notNull(),
    accountNumberLastFour: char("account_number_last_four", {
      length: 4,
    }).notNull(),
    providerRef: text("provider_ref"),
    status: text("status").notNull(),
    firstSeenAt: at("first_seen_at").notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      "external_accounts_kind_check",
      sql`${t.kind} in ('funding_account','payee')`,
    ),
  ],
);

export const ledgerAccounts = pgTable(
  "ledger_accounts",
  {
    id: id(),
    kind: text("kind").notNull(),
    businessId: ref("business_id").references(() => businesses.id),
    createdAt: createdAt(),
  },
  (t) => [
    unique("ledger_accounts_kind_business")
      .on(t.kind, t.businessId)
      .nullsNotDistinct(),
    check(
      "ledger_accounts_kind_check",
      sql`${t.kind} in ('customer_deposits','card_settlement_clearing','ach_clearing','suspense','ops_adjustments')`,
    ),
    check(
      "ledger_accounts_business_check",
      sql`(${t.businessId} is not null) = (${t.kind} = 'customer_deposits')`,
    ),
  ],
);

export const journalEntries = pgTable(
  "journal_entries",
  {
    id: id(),
    businessId: ref("business_id")
      .notNull()
      .references(() => businesses.id),
    kind: text("kind").notNull(),
    sourceEventId: ref("source_event_id").references(() => providerEvents.id),
    correctionId: ref("correction_id"),
    simulationLabel: text("simulation_label"),
    effectiveAt: at("effective_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      "journal_entries_kind_check",
      sql`${t.kind} in ('ach_credit_in','ach_pull_settled','ach_pull_returned','ach_out_submitted','ach_out_returned','card_settlement','card_reversal','correction')`,
    ),
    check(
      "journal_entries_one_origin",
      sql`num_nonnulls(${t.sourceEventId}, ${t.correctionId}, ${t.simulationLabel}) = 1`,
    ),
    index("journal_entries_business_effective").on(t.businessId, t.effectiveAt),
    uniqueIndex("journal_entries_kind_source_event")
      .on(t.kind, t.sourceEventId)
      .where(sql`${t.sourceEventId} is not null`),
    uniqueIndex("journal_entries_kind_correction")
      .on(t.kind, t.correctionId)
      .where(sql`${t.correctionId} is not null`),
  ],
);

export const journalLines = pgTable(
  "journal_lines",
  {
    id: id(),
    entryId: ref("entry_id")
      .notNull()
      .references(() => journalEntries.id),
    accountId: ref("account_id")
      .notNull()
      .references(() => ledgerAccounts.id),
    direction: text("direction").notNull(),
    amount: amount().notNull(),
    currency: char("currency", { length: 3 }).notNull().default("USD"),
  },
  (t) => [
    check(
      "journal_lines_direction_check",
      sql`${t.direction} in ('debit','credit')`,
    ),
    check("journal_lines_amount_check", sql`${t.amount} > 0`),
    check("journal_lines_currency_check", sql`${t.currency} = 'USD'`),
    index("journal_lines_entry").on(t.entryId),
    index("journal_lines_account").on(t.accountId),
  ],
);

export const holds = pgTable(
  "holds",
  {
    id: id(),
    businessId: ref("business_id")
      .notNull()
      .references(() => businesses.id),
    source: text("source").notNull(),
    sourceRef: text("source_ref").notNull(),
    amount: amount().notNull(),
    placedAt: at("placed_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("holds_source_ref").on(t.source, t.sourceRef),
    index("holds_business").on(t.businessId),
    check("holds_source_check", sql`${t.source} in ('card_auth','ach_out')`),
    check("holds_amount_check", sql`${t.amount} > 0`),
  ],
);

export const holdEvents = pgTable(
  "hold_events",
  {
    id: id(),
    holdId: ref("hold_id")
      .notNull()
      .references(() => holds.id),
    type: text("type").notNull(),
    amount: amount(),
    effectiveAt: at("effective_at").notNull(),
    sourceEventId: ref("source_event_id").references(() => providerEvents.id),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      "hold_events_type_check",
      sql`${t.type} in ('captured','released','expired')`,
    ),
    check(
      "hold_events_amount_shape",
      sql`(${t.type} = 'expired') = (${t.amount} is null)`,
    ),
    check(
      "hold_events_amount_check",
      sql`${t.amount} is null or ${t.amount} > 0`,
    ),
    index("hold_events_hold").on(t.holdId),
    uniqueIndex("hold_events_hold_source_event")
      .on(t.holdId, t.type, t.sourceEventId)
      .where(sql`${t.sourceEventId} is not null`),
  ],
);

export const entryLinks = pgTable(
  "entry_links",
  {
    id: id(),
    fromEntryId: ref("from_entry_id")
      .notNull()
      .references(() => journalEntries.id),
    toEntryId: ref("to_entry_id")
      .notNull()
      .references(() => journalEntries.id),
    kind: text("kind").notNull(),
    amount: amount().notNull(),
    linkedBy: text("linked_by").notNull(),
    matchRule: text("match_rule"),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      "entry_links_kind_check",
      sql`${t.kind} in ('reverses','returns','corrects')`,
    ),
    check("entry_links_amount_check", sql`${t.amount} > 0`),
    check("entry_links_distinct", sql`${t.fromEntryId} <> ${t.toEntryId}`),
    index("entry_links_to").on(t.toEntryId),
    index("entry_links_from").on(t.fromEntryId),
  ],
);

export const cardAuthorizations = pgTable(
  "card_authorizations",
  {
    id: id(),
    businessId: ref("business_id")
      .notNull()
      .references(() => businesses.id),
    cardId: ref("card_id")
      .notNull()
      .references(() => cards.id),
    providerAuthToken: text("provider_auth_token").notNull().unique(),
    amount: amount().notNull(),
    decision: text("decision").notNull(),
    declineReason: text("decline_reason"),
    holdId: ref("hold_id").references(() => holds.id),
    state: text("state").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check("card_authorizations_amount_check", sql`${t.amount} > 0`),
    check(
      "card_authorizations_decision_check",
      sql`${t.decision} in ('approved','declined')`,
    ),
    check(
      "card_authorizations_decline_reason",
      sql`(${t.decision} = 'declined') = (${t.declineReason} is not null)`,
    ),
    check(
      "card_authorizations_state_check",
      sql`${t.state} in ('requested','approved','declined','settled','voided','expired','reversed')`,
    ),
  ],
);

export const achTransfers = pgTable(
  "ach_transfers",
  {
    id: id(),
    businessId: ref("business_id")
      .notNull()
      .references(() => businesses.id),
    externalAccountId: ref("external_account_id")
      .notNull()
      .references(() => externalAccounts.id),
    direction: text("direction").notNull(),
    amount: amount().notNull(),
    state: text("state").notNull(),
    providerTransferId: text("provider_transfer_id").unique(),
    holdId: ref("hold_id").references(() => holds.id),
    settledAt: at("settled_at"),
    availableAt: at("available_at"),
    returnedAt: at("returned_at"),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      "ach_transfers_returned_after_settled",
      sql`${t.returnedAt} is null or ${t.settledAt} is null or ${t.returnedAt} >= ${t.settledAt}`,
    ),
    check("ach_transfers_amount_check", sql`${t.amount} > 0`),
    check(
      "ach_transfers_available_after_settled",
      sql`${t.availableAt} >= ${t.settledAt}`,
    ),
    index("ach_transfers_business_state").on(t.businessId, t.state),
    check(
      "ach_transfers_direction_check",
      sql`${t.direction} in ('outbound_payment','funding_pull')`,
    ),
    check(
      "ach_transfers_state_check",
      sql`${t.state} in ('created','held_for_review','submitted','settled','returned','failed','cancelled')`,
    ),
  ],
);

export const achTransferEvents = pgTable(
  "ach_transfer_events",
  {
    id: id(),
    transferId: ref("transfer_id")
      .notNull()
      .references(() => achTransfers.id),
    fromState: text("from_state"),
    toState: text("to_state").notNull(),
    inferred: boolean("inferred").notNull(),
    sourceEventId: ref("source_event_id").references(() => providerEvents.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("ach_transfer_events_transfer").on(t.transferId),
    check(
      "ach_transfer_events_from_check",
      sql`${t.fromState} is null or ${t.fromState} in ('created','held_for_review','submitted','settled','returned','failed','cancelled')`,
    ),
    check(
      "ach_transfer_events_to_check",
      sql`${t.toState} in ('created','held_for_review','submitted','settled','returned','failed','cancelled')`,
    ),
    check(
      "ach_transfer_events_creation",
      sql`${t.fromState} is not null or ${t.toState} = 'created'`,
    ),
  ],
);

export const users = pgTable(
  "users",
  {
    id: id(),
    businessId: ref("business_id").references(() => businesses.id),
    role: text("role").notNull(),
    handle: text("handle").notNull(),
    displayName: text("display_name").notNull(),
    passwordHash: text("password_hash").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("users_handle").on(t.handle),
    check("users_role_check", sql`${t.role} in ('owner','ops')`),
    check(
      "users_business_check",
      sql`(${t.businessId} is not null) = (${t.role} = 'owner')`,
    ),
  ],
);

export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    id: id(),
    scope: text("scope").notNull(),
    key: text("key").notNull(),
    businessId: ref("business_id")
      .notNull()
      .references(() => businesses.id),
    requestHash: text("request_hash").notNull(),
    responseStatus: integer("response_status").notNull(),
    responseBody: jsonb("response_body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("idempotency_keys_scope_key").on(t.scope, t.key),
    index("idempotency_keys_business").on(t.businessId),
    check(
      "idempotency_keys_scope_check",
      sql`${t.scope} in ('owner_send_payment')`,
    ),
    check(
      "idempotency_keys_response_status_check",
      sql`${t.responseStatus} >= 100 and ${t.responseStatus} < 600`,
    ),
  ],
);

export const auditLog = pgTable(
  "audit_log",
  {
    id: id(),
    actorUserId: ref("actor_user_id").references(() => users.id),
    businessId: ref("business_id").references(() => businesses.id),
    action: text("action").notNull(),
    label: text("label").notNull(),
    detail: jsonb("detail").notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [index("audit_log_created_at").on(t.createdAt)],
);

export const faultSwitches = pgTable(
  "fault_switches",
  {
    id: id(),
    businessId: ref("business_id")
      .notNull()
      .references(() => businesses.id),
    kind: text("kind").notNull(),
    params: jsonb("params").notNull().default(sql`'{}'::jsonb`),
    armed: boolean("armed").notNull().default(true),
    createdAt: createdAt(),
    consumedAt: at("consumed_at"),
  },
  (t) => [
    check(
      "fault_switches_kind_check",
      sql`${t.kind} in ('drop_next_webhook', 'skew_next_amount')`,
    ),
    index("fault_switches_business_armed").on(t.businessId, t.armed),
  ],
);

export const reconRuns = pgTable(
  "recon_runs",
  {
    id: id(),
    provider: text("provider").notNull(),
    startedAt: at("started_at").notNull().defaultNow(),
    finishedAt: at("finished_at"),
    counts: jsonb("counts").notNull().default(sql`'{}'::jsonb`),
    status: text("status").notNull().default("complete"),
  },
  (t) => [
    check(
      "recon_runs_status_check",
      sql`${t.status} in ('complete', 'partial', 'failed')`,
    ),
  ],
);

export const reconBreaks = pgTable(
  "recon_breaks",
  {
    id: id(),
    runId: ref("run_id")
      .notNull()
      .references(() => reconRuns.id),
    businessId: ref("business_id").references(() => businesses.id),
    kind: text("kind").notNull(),
    providerRef: text("provider_ref").notNull(),
    ourRef: text("our_ref"),
    state: text("state").notNull().default("open"),
    resolution: text("resolution"),
    detail: jsonb("detail").notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
    resolvedAt: at("resolved_at"),
  },
  (t) => [
    check(
      "recon_breaks_kind_check",
      sql`${t.kind} in ('missing_internally', 'missing_externally', 'amount_mismatch')`,
    ),
    check(
      "recon_breaks_state_check",
      sql`${t.state} in ('open', 'investigating', 'resolved')`,
    ),
    check(
      "recon_breaks_resolution_check",
      sql`${t.resolution} is null or ${t.resolution} in ('replayed', 'corrected', 'explained')`,
    ),
    check(
      "recon_breaks_resolved_coherence",
      sql`(${t.state} = 'resolved') = (${t.resolvedAt} is not null)`,
    ),
    index("recon_breaks_state").on(t.state),
    index("recon_breaks_business").on(t.businessId),
    uniqueIndex("recon_breaks_one_open")
      .on(t.providerRef, t.kind)
      .where(sql`${t.state} in ('open', 'investigating')`),
  ],
);

export const fakeProviderRecords = pgTable(
  "fake_provider_records",
  {
    id: id(),
    businessId: ref("business_id")
      .notNull()
      .references(() => businesses.id),
    eventId: text("event_id").notNull().unique(),
    payload: jsonb("payload").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("fake_provider_records_business").on(t.businessId)],
);
