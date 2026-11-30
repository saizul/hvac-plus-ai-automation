-- Database acceptance checks (run after migrations + seed as a superuser).
-- Fails with an exception on the first broken rule. Used for T06, T13 (DB layer) and T16.
\set ON_ERROR_STOP on
SET ROLE hvac_app;

-- T16: tenant A sees only its own rows
SELECT set_config('app.tenant_id', 'tx-comfort-hvac', false);
DO $$ BEGIN
  IF (SELECT count(*) FROM customers) <> 1 THEN RAISE EXCEPTION 'T16: expected 1 visible customer for tx-comfort-hvac'; END IF;
  IF EXISTS (SELECT 1 FROM customers WHERE tenant_id = 'demo-roofing') THEN RAISE EXCEPTION 'T16: cross-tenant row visible'; END IF;
END $$;

-- T16: writing a row for another tenant is rejected by WITH CHECK
DO $$ BEGIN
  BEGIN
    INSERT INTO customers (tenant_id, first_name, phone_e164, zip_code) VALUES ('demo-roofing', 'X', '+12025550199', '75201');
    RAISE EXCEPTION 'T16: cross-tenant insert was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

-- T16: with no tenant set, nothing is visible
SELECT set_config('app.tenant_id', '', false);
DO $$ BEGIN
  IF (SELECT count(*) FROM bookings) <> 0 THEN RAISE EXCEPTION 'T16: rows visible without tenant context'; END IF;
END $$;

SELECT set_config('app.tenant_id', 'tx-comfort-hvac', false);

-- T06: the booking request is durable and linked to its source event
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM bookings WHERE source_event_id = 'evt_demo_001' AND status = 'Requested') THEN
    RAISE EXCEPTION 'T06: booking for evt_demo_001 missing';
  END IF;
END $$;

-- T13 (DB layer): the same event id cannot be stored twice, nor a second booking or email for it
DO $$ BEGIN
  BEGIN
    INSERT INTO webhook_events (tenant_id, event_id, payload, signature_ok) VALUES ('tx-comfort-hvac', 'evt_demo_001', '{}', true);
    RAISE EXCEPTION 'T13: duplicate webhook event accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO bookings (tenant_id, service_request_id, source_event_id)
      SELECT tenant_id, service_request_id, source_event_id FROM bookings WHERE source_event_id = 'evt_demo_001';
    RAISE EXCEPTION 'T13: duplicate booking accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  INSERT INTO notifications (tenant_id, dedupe_key, template, recipient) VALUES ('tx-comfort-hvac', 'bkg:evt_demo_001:booking_request_received', 'booking_request_received', 'demo-inbox@example.test');
  BEGIN
    INSERT INTO notifications (tenant_id, dedupe_key, template, recipient) VALUES ('tx-comfort-hvac', 'bkg:evt_demo_001:booking_request_received', 'booking_request_received', 'demo-inbox@example.test');
    RAISE EXCEPTION 'T13: duplicate notification accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
END $$;

-- Booking status is constrained to the state machine's values
DO $$ BEGIN
  BEGIN
    UPDATE bookings SET status = 'Shipped' WHERE source_event_id = 'evt_demo_001';
    RAISE EXCEPTION 'invalid booking status accepted';
  EXCEPTION WHEN invalid_text_representation THEN NULL;
  END;
END $$;

SELECT 'db acceptance checks passed' AS result;
