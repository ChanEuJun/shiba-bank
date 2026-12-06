ALTER TABLE "recon_breaks" DROP CONSTRAINT "recon_breaks_kind_check";
--> statement-breakpoint
ALTER TABLE "recon_breaks" ADD CONSTRAINT "recon_breaks_kind_check" CHECK ("kind" in ('missing_internally', 'missing_externally', 'amount_mismatch'));
--> statement-breakpoint
ALTER TABLE "recon_runs" ADD COLUMN "status" text DEFAULT 'complete' NOT NULL;
--> statement-breakpoint
ALTER TABLE "recon_runs" ADD CONSTRAINT "recon_runs_status_check" CHECK ("status" in ('complete', 'partial', 'failed'));
--> statement-breakpoint
UPDATE "recon_breaks" b
   SET "state" = 'resolved', "resolution" = 'explained', "resolved_at" = now()
 WHERE b."state" IN ('open', 'investigating')
   AND EXISTS (
     SELECT 1 FROM "recon_breaks" newer
      WHERE newer."provider_ref" = b."provider_ref"
        AND newer."kind" = b."kind"
        AND newer."state" IN ('open', 'investigating')
        AND newer."id" > b."id"
   );
--> statement-breakpoint
CREATE UNIQUE INDEX "recon_breaks_one_open" ON "recon_breaks" USING btree ("provider_ref", "kind") WHERE "state" IN ('open', 'investigating');
--> statement-breakpoint
CREATE TABLE "fake_provider_records" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"business_id" bigint NOT NULL,
	"event_id" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fake_provider_records_event_id_unique" UNIQUE("event_id")
);
--> statement-breakpoint
ALTER TABLE "fake_provider_records" ADD CONSTRAINT "fake_provider_records_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "fake_provider_records_business" ON "fake_provider_records" USING btree ("business_id");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION reject_fake_provider_records_mutation() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'fake_provider_records is append-only (% rejected)', TG_OP;
END $$;
--> statement-breakpoint
CREATE TRIGGER fake_provider_records_append_only BEFORE UPDATE OR DELETE ON fake_provider_records
  FOR EACH ROW EXECUTE FUNCTION reject_fake_provider_records_mutation();
--> statement-breakpoint
INSERT INTO "fake_provider_records" ("business_id", "event_id", "payload", "created_at")
SELECT p."business_id", p."event_id", p."payload", p."received_at"
  FROM "provider_events" p
 WHERE p."provider" = 'fake' AND p."business_id" IS NOT NULL
ON CONFLICT ("event_id") DO NOTHING;
--> statement-breakpoint
INSERT INTO "fake_provider_records" ("business_id", "event_id", "payload", "created_at")
SELECT DISTINCT ON (d."event_id")
       (d."detail"::jsonb ->> 'businessId')::bigint, d."event_id", d."detail"::jsonb -> 'event', d."received_at"
  FROM "webhook_deliveries" d
 WHERE d."outcome" = 'dropped_by_fault'
   AND d."provider" = 'fake'
   AND d."event_id" IS NOT NULL
   AND d."detail" LIKE '{%'
   AND (d."detail"::jsonb ->> 'businessId') ~ '^[0-9]+$'
   AND d."detail"::jsonb ? 'event'
   AND EXISTS (SELECT 1 FROM "businesses" b WHERE b."id" = (d."detail"::jsonb ->> 'businessId')::bigint)
 ORDER BY d."event_id", d."id"
ON CONFLICT ("event_id") DO NOTHING;
