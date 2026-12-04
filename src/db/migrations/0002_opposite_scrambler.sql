CREATE TABLE "ach_transfer_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"transfer_id" bigint NOT NULL,
	"from_state" text,
	"to_state" text NOT NULL,
	"inferred" boolean NOT NULL,
	"source_event_id" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ach_transfer_events_from_check" CHECK ("ach_transfer_events"."from_state" is null or "ach_transfer_events"."from_state" in ('created','held_for_review','submitted','settled','returned','failed','cancelled')),
	CONSTRAINT "ach_transfer_events_to_check" CHECK ("ach_transfer_events"."to_state" in ('created','held_for_review','submitted','settled','returned','failed','cancelled')),
	CONSTRAINT "ach_transfer_events_creation" CHECK ("ach_transfer_events"."from_state" is not null or "ach_transfer_events"."to_state" = 'created')
);
--> statement-breakpoint
CREATE TABLE "ach_transfers" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"business_id" bigint NOT NULL,
	"external_account_id" bigint NOT NULL,
	"direction" text NOT NULL,
	"amount" bigint NOT NULL,
	"state" text NOT NULL,
	"provider_transfer_id" text,
	"hold_id" bigint,
	"settled_at" timestamp with time zone,
	"available_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ach_transfers_provider_transfer_id_unique" UNIQUE("provider_transfer_id"),
	CONSTRAINT "ach_transfers_amount_check" CHECK ("ach_transfers"."amount" > 0),
	CONSTRAINT "ach_transfers_available_after_settled" CHECK ("ach_transfers"."available_at" >= "ach_transfers"."settled_at"),
	CONSTRAINT "ach_transfers_direction_check" CHECK ("ach_transfers"."direction" in ('outbound_payment','funding_pull')),
	CONSTRAINT "ach_transfers_state_check" CHECK ("ach_transfers"."state" in ('created','held_for_review','submitted','settled','returned','failed','cancelled'))
);
--> statement-breakpoint
CREATE TABLE "businesses" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"is_test" boolean DEFAULT false NOT NULL,
	"clock_offset_seconds" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "card_authorizations" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"business_id" bigint NOT NULL,
	"card_id" bigint NOT NULL,
	"provider_auth_token" text NOT NULL,
	"amount" bigint NOT NULL,
	"decision" text NOT NULL,
	"decline_reason" text,
	"hold_id" bigint,
	"state" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "card_authorizations_provider_auth_token_unique" UNIQUE("provider_auth_token"),
	CONSTRAINT "card_authorizations_amount_check" CHECK ("card_authorizations"."amount" > 0),
	CONSTRAINT "card_authorizations_decision_check" CHECK ("card_authorizations"."decision" in ('approved','declined')),
	CONSTRAINT "card_authorizations_decline_reason" CHECK (("card_authorizations"."decision" = 'declined') = ("card_authorizations"."decline_reason" is not null)),
	CONSTRAINT "card_authorizations_state_check" CHECK ("card_authorizations"."state" in ('requested','approved','declined','settled','voided','expired','reversed'))
);
--> statement-breakpoint
CREATE TABLE "cards" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"business_id" bigint NOT NULL,
	"provider" text NOT NULL,
	"provider_token" text NOT NULL,
	"last_four" char(4) NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cards_provider_token" UNIQUE("provider","provider_token")
);
--> statement-breakpoint
CREATE TABLE "entry_links" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"from_entry_id" bigint NOT NULL,
	"to_entry_id" bigint NOT NULL,
	"kind" text NOT NULL,
	"amount" bigint NOT NULL,
	"linked_by" text NOT NULL,
	"match_rule" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entry_links_kind_check" CHECK ("entry_links"."kind" in ('reverses','returns','corrects')),
	CONSTRAINT "entry_links_amount_check" CHECK ("entry_links"."amount" > 0),
	CONSTRAINT "entry_links_distinct" CHECK ("entry_links"."from_entry_id" <> "entry_links"."to_entry_id")
);
--> statement-breakpoint
CREATE TABLE "external_accounts" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"business_id" bigint NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"routing_number" text NOT NULL,
	"account_number_last_four" char(4) NOT NULL,
	"provider_ref" text,
	"status" text NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "external_accounts_kind_check" CHECK ("external_accounts"."kind" in ('funding_account','payee'))
);
--> statement-breakpoint
CREATE TABLE "hold_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"hold_id" bigint NOT NULL,
	"type" text NOT NULL,
	"amount" bigint,
	"effective_at" timestamp with time zone NOT NULL,
	"source_event_id" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hold_events_type_check" CHECK ("hold_events"."type" in ('captured','released','expired')),
	CONSTRAINT "hold_events_amount_shape" CHECK (("hold_events"."type" = 'expired') = ("hold_events"."amount" is null)),
	CONSTRAINT "hold_events_amount_check" CHECK ("hold_events"."amount" is null or "hold_events"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "holds" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"business_id" bigint NOT NULL,
	"source" text NOT NULL,
	"source_ref" text NOT NULL,
	"amount" bigint NOT NULL,
	"placed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "holds_source_ref" UNIQUE("source","source_ref"),
	CONSTRAINT "holds_source_check" CHECK ("holds"."source" in ('card_auth','ach_out')),
	CONSTRAINT "holds_amount_check" CHECK ("holds"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "journal_entries" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"business_id" bigint NOT NULL,
	"kind" text NOT NULL,
	"source_event_id" bigint,
	"correction_id" bigint,
	"simulation_label" text,
	"effective_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "journal_entries_kind_check" CHECK ("journal_entries"."kind" in ('ach_credit_in','ach_pull_settled','ach_pull_returned','ach_out_submitted','ach_out_returned','card_settlement','card_reversal','correction')),
	CONSTRAINT "journal_entries_one_origin" CHECK (num_nonnulls("journal_entries"."source_event_id", "journal_entries"."correction_id", "journal_entries"."simulation_label") = 1)
);
--> statement-breakpoint
CREATE TABLE "journal_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"entry_id" bigint NOT NULL,
	"account_id" bigint NOT NULL,
	"direction" text NOT NULL,
	"amount" bigint NOT NULL,
	"currency" char(3) DEFAULT 'USD' NOT NULL,
	CONSTRAINT "journal_lines_direction_check" CHECK ("journal_lines"."direction" in ('debit','credit')),
	CONSTRAINT "journal_lines_amount_check" CHECK ("journal_lines"."amount" > 0),
	CONSTRAINT "journal_lines_currency_check" CHECK ("journal_lines"."currency" = 'USD')
);
--> statement-breakpoint
CREATE TABLE "ledger_accounts" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"business_id" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_accounts_kind_business" UNIQUE NULLS NOT DISTINCT("kind","business_id"),
	CONSTRAINT "ledger_accounts_kind_check" CHECK ("ledger_accounts"."kind" in ('customer_deposits','card_settlement_clearing','ach_clearing','suspense','ops_adjustments')),
	CONSTRAINT "ledger_accounts_business_check" CHECK (("ledger_accounts"."business_id" is not null) = ("ledger_accounts"."kind" = 'customer_deposits'))
);
--> statement-breakpoint
ALTER TABLE "provider_events" ADD COLUMN "status" text DEFAULT 'received' NOT NULL;--> statement-breakpoint
ALTER TABLE "provider_events" ADD COLUMN "business_id" bigint;--> statement-breakpoint
ALTER TABLE "ach_transfer_events" ADD CONSTRAINT "ach_transfer_events_transfer_id_ach_transfers_id_fk" FOREIGN KEY ("transfer_id") REFERENCES "public"."ach_transfers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ach_transfer_events" ADD CONSTRAINT "ach_transfer_events_source_event_id_provider_events_id_fk" FOREIGN KEY ("source_event_id") REFERENCES "public"."provider_events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ach_transfers" ADD CONSTRAINT "ach_transfers_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ach_transfers" ADD CONSTRAINT "ach_transfers_external_account_id_external_accounts_id_fk" FOREIGN KEY ("external_account_id") REFERENCES "public"."external_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ach_transfers" ADD CONSTRAINT "ach_transfers_hold_id_holds_id_fk" FOREIGN KEY ("hold_id") REFERENCES "public"."holds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_authorizations" ADD CONSTRAINT "card_authorizations_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_authorizations" ADD CONSTRAINT "card_authorizations_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_authorizations" ADD CONSTRAINT "card_authorizations_hold_id_holds_id_fk" FOREIGN KEY ("hold_id") REFERENCES "public"."holds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cards" ADD CONSTRAINT "cards_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_links" ADD CONSTRAINT "entry_links_from_entry_id_journal_entries_id_fk" FOREIGN KEY ("from_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_links" ADD CONSTRAINT "entry_links_to_entry_id_journal_entries_id_fk" FOREIGN KEY ("to_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_accounts" ADD CONSTRAINT "external_accounts_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hold_events" ADD CONSTRAINT "hold_events_hold_id_holds_id_fk" FOREIGN KEY ("hold_id") REFERENCES "public"."holds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hold_events" ADD CONSTRAINT "hold_events_source_event_id_provider_events_id_fk" FOREIGN KEY ("source_event_id") REFERENCES "public"."provider_events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holds" ADD CONSTRAINT "holds_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_source_event_id_provider_events_id_fk" FOREIGN KEY ("source_event_id") REFERENCES "public"."provider_events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_entry_id_journal_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_account_id_ledger_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."ledger_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ach_transfer_events_transfer" ON "ach_transfer_events" USING btree ("transfer_id");--> statement-breakpoint
CREATE INDEX "ach_transfers_business_state" ON "ach_transfers" USING btree ("business_id","state");--> statement-breakpoint
CREATE INDEX "cards_business" ON "cards" USING btree ("business_id");--> statement-breakpoint
CREATE INDEX "entry_links_to" ON "entry_links" USING btree ("to_entry_id");--> statement-breakpoint
CREATE INDEX "entry_links_from" ON "entry_links" USING btree ("from_entry_id");--> statement-breakpoint
CREATE INDEX "hold_events_hold" ON "hold_events" USING btree ("hold_id");--> statement-breakpoint
CREATE INDEX "holds_business" ON "holds" USING btree ("business_id");--> statement-breakpoint
CREATE INDEX "journal_entries_business_effective" ON "journal_entries" USING btree ("business_id","effective_at");--> statement-breakpoint
CREATE INDEX "journal_lines_entry" ON "journal_lines" USING btree ("entry_id");--> statement-breakpoint
CREATE INDEX "journal_lines_account" ON "journal_lines" USING btree ("account_id");--> statement-breakpoint
ALTER TABLE "provider_events" ADD CONSTRAINT "provider_events_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_events" ADD CONSTRAINT "provider_events_status_check" CHECK ("provider_events"."status" in ('received','applied','parked'));