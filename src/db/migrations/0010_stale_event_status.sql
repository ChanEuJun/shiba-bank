ALTER TABLE "provider_events" DROP CONSTRAINT "provider_events_status_check";--> statement-breakpoint
ALTER TABLE "provider_events" ADD CONSTRAINT "provider_events_status_check" CHECK ("provider_events"."status" in ('received','applied','parked','stale'));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION guard_provider_events() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'provider_events is append-only (DELETE rejected)';
  END IF;
  IF (to_jsonb(NEW) - 'status' - 'business_id') IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'business_id') THEN
    RAISE EXCEPTION 'provider_events is append-only (UPDATE rejected)';
  END IF;
  IF OLD.business_id IS NOT NULL AND NEW.business_id IS DISTINCT FROM OLD.business_id THEN
    RAISE EXCEPTION 'provider_events business_id is already set';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status = 'received' AND NEW.status IN ('applied', 'parked', 'stale'))
    OR (OLD.status = 'parked' AND NEW.status IN ('applied', 'stale'))
  ) THEN
    RAISE EXCEPTION 'provider_events status cannot move % to %', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END $$;
