CREATE TABLE "audit_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"actor_user_id" bigint,
	"business_id" bigint,
	"action" text NOT NULL,
	"label" text NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fault_switches" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"business_id" bigint NOT NULL,
	"kind" text NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"armed" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"consumed_at" timestamp with time zone,
	CONSTRAINT "fault_switches_kind_check" CHECK ("kind" in ('drop_next_webhook', 'skew_next_amount'))
);
--> statement-breakpoint
CREATE TABLE "recon_runs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"counts" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "recon_breaks" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"run_id" bigint NOT NULL,
	"business_id" bigint,
	"kind" text NOT NULL,
	"provider_ref" text NOT NULL,
	"our_ref" text,
	"state" text DEFAULT 'open' NOT NULL,
	"resolution" text,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "recon_breaks_kind_check" CHECK ("kind" in ('missing_internally', 'amount_mismatch')),
	CONSTRAINT "recon_breaks_state_check" CHECK ("state" in ('open', 'investigating', 'resolved')),
	CONSTRAINT "recon_breaks_resolution_check" CHECK ("resolution" is null or "resolution" in ('replayed', 'corrected', 'explained')),
	CONSTRAINT "recon_breaks_resolved_coherence" CHECK (("state" = 'resolved') = ("resolved_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "fault_switches" ADD CONSTRAINT "fault_switches_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "recon_breaks" ADD CONSTRAINT "recon_breaks_run_id_recon_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."recon_runs"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "recon_breaks" ADD CONSTRAINT "recon_breaks_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "audit_log_created_at" ON "audit_log" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX "fault_switches_business_armed" ON "fault_switches" USING btree ("business_id","armed");
--> statement-breakpoint
CREATE INDEX "recon_breaks_state" ON "recon_breaks" USING btree ("state");
--> statement-breakpoint
CREATE INDEX "recon_breaks_business" ON "recon_breaks" USING btree ("business_id");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION reject_audit_log_mutation() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only (% rejected)', TG_OP;
END $$;
--> statement-breakpoint
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION reject_audit_log_mutation();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION fault_switches_test_only() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
DECLARE
  test_business boolean;
BEGIN
  SELECT is_test INTO test_business FROM businesses WHERE id = NEW.business_id;
  IF test_business IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'fault_switches only allowed on is_test businesses';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER fault_switches_test_only BEFORE INSERT OR UPDATE ON fault_switches
  FOR EACH ROW EXECUTE FUNCTION fault_switches_test_only();
