-- Synthetic demo data only. 555-01xx numbers and example.com addresses are fictional.
BEGIN;
INSERT INTO tenants (id, name, industry) VALUES
  ('tx-comfort-hvac', 'Texas Comfort HVAC', 'hvac'),
  ('demo-roofing', 'Lone Star Roofing (demo)', 'roofing');

SELECT set_config('app.tenant_id', 'tx-comfort-hvac', true);

INSERT INTO tenant_settings (tenant_id, config, test_inbox) VALUES
  ('tx-comfort-hvac', '{"industry":"hvac","service_area":{"zip_prefixes":["770","771","772","773","774","775"]}}', 'demo-inbox@example.test');
INSERT INTO users (tenant_id, email, role) VALUES
  ('tx-comfort-hvac', 'owner@example.com', 'admin'),
  ('tx-comfort-hvac', 'dispatch@example.com', 'operator');

WITH c AS (
  INSERT INTO customers (tenant_id, first_name, last_name, phone_e164, email, city, state, zip_code)
  VALUES ('tx-comfort-hvac', 'John', 'Smith', '+12025550142', 'john@example.com', 'Houston', 'Texas', '77001')
  RETURNING id
), e AS (
  INSERT INTO webhook_events (tenant_id, event_id, payload, signature_ok)
  VALUES ('tx-comfort-hvac', 'evt_demo_001', '{"call_id":"call_demo_001"}', true)
  RETURNING event_id
), k AS (
  INSERT INTO calls (id, tenant_id, event_id, customer_id, outcome, summary, recording_consent)
  SELECT 'call_demo_001', 'tx-comfort-hvac', e.event_id, c.id, 'Booking Requested', 'AC running but not cooling', true FROM c, e
  RETURNING id
), l AS (
  INSERT INTO leads (tenant_id, call_id, category, reasons, in_service_area)
  SELECT 'tx-comfort-hvac', k.id, 'High Priority', ARRAY['priority keywords: not cooling'], true FROM k
), s AS (
  INSERT INTO service_requests (tenant_id, call_id, category, issue, urgency)
  SELECT 'tx-comfort-hvac', k.id, 'AC Repair', 'AC running but not cooling', 'High' FROM k
  RETURNING id
)
INSERT INTO bookings (tenant_id, service_request_id, source_event_id, preferred_date, preferred_window)
SELECT 'tx-comfort-hvac', s.id, 'evt_demo_001', '2026-12-01', 'Morning' FROM s;

INSERT INTO outbox_events (tenant_id, type, ref) VALUES ('tx-comfort-hvac', 'crm.sync', 'call_demo_001');
INSERT INTO audit_logs (tenant_id, actor, action, target) VALUES ('tx-comfort-hvac', 'voice-agent', 'intake_persisted', 'call_demo_001');

SELECT set_config('app.tenant_id', 'demo-roofing', true);
INSERT INTO customers (tenant_id, first_name, last_name, phone_e164, zip_code)
  VALUES ('demo-roofing', 'Rita', 'Gomez', '+12025550177', '75201');
COMMIT;
