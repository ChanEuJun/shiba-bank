CREATE UNIQUE INDEX "hold_events_hold_source_event" ON "hold_events" USING btree ("hold_id","source_event_id") WHERE "hold_events"."source_event_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "journal_entries_kind_source_event" ON "journal_entries" USING btree ("kind","source_event_id") WHERE "journal_entries"."source_event_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "journal_entries_kind_correction" ON "journal_entries" USING btree ("kind","correction_id") WHERE "journal_entries"."correction_id" is not null;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION check_entry_link() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
DECLARE
  from_business bigint;
  to_business bigint;
  entry_amount numeric;
  linked numeric;
BEGIN
  SELECT business_id INTO to_business FROM journal_entries WHERE id = NEW.to_entry_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'entry % does not exist', NEW.to_entry_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  SELECT business_id INTO from_business FROM journal_entries WHERE id = NEW.from_entry_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'entry % does not exist', NEW.from_entry_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF from_business IS DISTINCT FROM to_business THEN
    RAISE EXCEPTION 'link % to % crosses businesses', NEW.from_entry_id, NEW.to_entry_id;
  END IF;
  IF NEW.kind IN ('reverses', 'returns') THEN
    SELECT COALESCE(sum(amount), 0) INTO entry_amount
      FROM journal_lines WHERE entry_id = NEW.to_entry_id AND direction = 'debit';
    SELECT COALESCE(sum(amount), 0) INTO linked
      FROM entry_links WHERE to_entry_id = NEW.to_entry_id AND kind IN ('reverses', 'returns');
    IF linked + NEW.amount > entry_amount THEN
      RAISE EXCEPTION 'entry % over-linked', NEW.to_entry_id;
    END IF;
  END IF;
  RETURN NEW;
END $$;
