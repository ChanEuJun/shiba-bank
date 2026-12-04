CREATE OR REPLACE FUNCTION check_new_line() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
DECLARE
  entry_xmin text;
  entry_business bigint;
  account_kind text;
  account_business bigint;
BEGIN
  SELECT xmin::text, business_id INTO entry_xmin, entry_business
    FROM journal_entries WHERE id = NEW.entry_id;
  IF entry_xmin IS DISTINCT FROM (pg_current_xact_id()::text::bigint % 4294967296)::text THEN
    RAISE EXCEPTION 'entry % is not new', NEW.entry_id;
  END IF;
  SELECT kind, business_id INTO account_kind, account_business
    FROM ledger_accounts WHERE id = NEW.account_id;
  IF account_kind = 'customer_deposits' AND account_business <> entry_business THEN
    RAISE EXCEPTION 'line account % belongs to another business', NEW.account_id;
  END IF;
  RETURN NEW;
END $$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION check_entry_balanced() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
DECLARE
  target bigint;
  line_count bigint;
  debits numeric;
  credits numeric;
BEGIN
  IF TG_TABLE_NAME = 'journal_entries' THEN
    target := NEW.id;
  ELSE
    target := NEW.entry_id;
  END IF;
  SELECT count(*),
         COALESCE(sum(amount) FILTER (WHERE direction = 'debit'), 0),
         COALESCE(sum(amount) FILTER (WHERE direction = 'credit'), 0)
    INTO line_count, debits, credits
    FROM journal_lines WHERE entry_id = target;
  IF line_count < 2 THEN
    RAISE EXCEPTION 'entry % has fewer than 2 lines', target;
  END IF;
  IF debits <> credits THEN
    RAISE EXCEPTION 'unbalanced entry %', target;
  END IF;
  RETURN NULL;
END $$;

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
    (OLD.status = 'received' AND NEW.status IN ('applied', 'parked'))
    OR (OLD.status = 'parked' AND NEW.status = 'applied')
  ) THEN
    RAISE EXCEPTION 'provider_events status cannot move % to %', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END $$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION check_hold_event() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
DECLARE
  hold_amount bigint;
  used numeric;
BEGIN
  SELECT amount INTO hold_amount FROM holds WHERE id = NEW.hold_id FOR NO KEY UPDATE;
  IF EXISTS (SELECT 1 FROM hold_events WHERE hold_id = NEW.hold_id AND type = 'expired') THEN
    RAISE EXCEPTION 'hold % already expired', NEW.hold_id;
  END IF;
  IF NEW.type IN ('captured', 'released') THEN
    SELECT COALESCE(sum(amount), 0) INTO used
      FROM hold_events WHERE hold_id = NEW.hold_id AND type IN ('captured', 'released');
    IF used + NEW.amount > hold_amount THEN
      RAISE EXCEPTION 'hold % over-allocated', NEW.hold_id;
    END IF;
  END IF;
  RETURN NEW;
END $$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION check_entry_link() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
DECLARE
  from_business bigint;
  to_business bigint;
  entry_amount numeric;
  linked numeric;
BEGIN
  SELECT business_id INTO to_business FROM journal_entries WHERE id = NEW.to_entry_id FOR NO KEY UPDATE;
  SELECT business_id INTO from_business FROM journal_entries WHERE id = NEW.from_entry_id;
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

--> statement-breakpoint
CREATE OR REPLACE FUNCTION account_now(business bigint) RETURNS timestamptz LANGUAGE sql STABLE SET search_path = public, pg_catalog AS $$
  SELECT now() + make_interval(secs => COALESCE((SELECT clock_offset_seconds FROM businesses WHERE id = business), 0))
$$;
