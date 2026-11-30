-- HVAC Plus: core schema (19 tables). PostgreSQL 15+.
-- Tenant isolation: every tenant table carries tenant_id and is protected by
-- row-level security keyed on the session setting app.tenant_id.
-- The application connects as role hvac_app (no BYPASSRLS).

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hvac_app') THEN
    CREATE ROLE hvac_app NOLOGIN;
  END IF;
END $$;

CREATE TYPE booking_status AS ENUM ('Requested','Pending','Confirmed','Rescheduled','Assigned','Completed','Cancelled');
CREATE TYPE lead_category AS ENUM ('Emergency','High Priority','Qualified','General Inquiry','Unqualified','Existing Customer','Spam');
CREATE TYPE job_status AS ENUM ('pending','running','done','dead');
CREATE TYPE handoff_status AS ENUM ('open','notified','acknowledged','callback_queue');
CREATE TYPE user_role AS ENUM ('admin','operator','viewer');

CREATE TABLE tenants (
  id           text PRIMARY KEY,
  name         text NOT NULL,
  industry     text NOT NULL CHECK (industry IN ('hvac','roofing','restoration','plumbing','electrical')),
  timezone     text NOT NULL DEFAULT 'America/Chicago',
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tenant_settings (
  tenant_id    text PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  config       jsonb NOT NULL,          -- industry config: service area, keywords, CRM property map
  test_inbox   text,                    -- when set, all customer email is redirected here
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email        text NOT NULL,
  role         user_role NOT NULL DEFAULT 'viewer',
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, email)
);

CREATE TABLE customers (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  first_name   text NOT NULL,
  last_name    text NOT NULL DEFAULT '',
  phone_e164   text NOT NULL CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  email        text,
  street       text,
  city         text,
  state        text,
  zip_code     text NOT NULL CHECK (zip_code ~ '^[0-9]{5}(-[0-9]{4})?$'),
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, phone_e164)
);

CREATE TABLE webhook_events (
  id           bigserial PRIMARY KEY,
  tenant_id    text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  event_id     text NOT NULL,
  source       text NOT NULL DEFAULT 'voice',
  payload      jsonb NOT NULL,
  signature_ok boolean NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, event_id)                 -- duplicate deliveries hit this constraint
);

CREATE TABLE calls (
  id           text PRIMARY KEY,
  tenant_id    text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  event_id     text NOT NULL,
  customer_id  uuid REFERENCES customers(id),
  started_at   timestamptz,
  ended_at     timestamptz,
  outcome      text NOT NULL,
  summary      text,
  recording_consent boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, event_id) REFERENCES webhook_events(tenant_id, event_id)
);

CREATE TABLE call_transcripts (
  call_id      text PRIMARY KEY REFERENCES calls(id) ON DELETE CASCADE,
  tenant_id    text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  transcript   text NOT NULL,               -- stored only with consent; purged by WF-18
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE leads (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  call_id      text NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
  category     lead_category NOT NULL,
  reasons      text[] NOT NULL DEFAULT '{}',
  in_service_area boolean NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (call_id)
);

CREATE TABLE service_requests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  call_id      text NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
  category     text NOT NULL,
  issue        text NOT NULL,
  property_type text NOT NULL DEFAULT 'Residential',
  urgency      text NOT NULL DEFAULT 'Normal',
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE bookings (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  service_request_id uuid NOT NULL REFERENCES service_requests(id) ON DELETE CASCADE,
  source_event_id  text NOT NULL,
  status           booking_status NOT NULL DEFAULT 'Requested',
  preferred_date   date,
  preferred_window text,
  assigned_to      text,
  crm_verified_at  timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, source_event_id)          -- one booking per inbound event
);

CREATE TABLE crm_mappings (
  id           bigserial PRIMARY KEY,
  tenant_id    text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  local_type   text NOT NULL CHECK (local_type IN ('customer','booking')),
  local_id     uuid NOT NULL,
  crm          text NOT NULL DEFAULT 'hubspot',
  crm_object   text NOT NULL,                  -- contacts | deals
  crm_id       text NOT NULL,
  verified_at  timestamptz,
  UNIQUE (tenant_id, local_type, local_id, crm),
  UNIQUE (tenant_id, crm, crm_object, crm_id)
);

CREATE TABLE handoffs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  call_id          text NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
  reason           text NOT NULL,
  priority         text NOT NULL CHECK (priority IN ('urgent','normal')),
  status           handoff_status NOT NULL DEFAULT 'open',
  destination      text NOT NULL,
  assigned_to      uuid REFERENCES users(id),
  ack_deadline     timestamptz,
  acknowledged_at  timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notifications (
  id           bigserial PRIMARY KEY,
  tenant_id    text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  dedupe_key   text NOT NULL,                  -- booking id + template: the delivery ledger
  template     text NOT NULL,
  channel      text NOT NULL DEFAULT 'email',
  recipient    text NOT NULL,
  provider_id  text,
  status       text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed')),
  sent_at      timestamptz,
  UNIQUE (tenant_id, dedupe_key)
);

CREATE TABLE idempotency_keys (
  tenant_id    text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  key          text NOT NULL,
  scope        text NOT NULL,                  -- e.g. crm.sync, email
  result       jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, scope, key)
);

CREATE TABLE outbox_events (
  id           bigserial PRIMARY KEY,
  tenant_id    text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  type         text NOT NULL,                  -- crm.sync | email.customer | handoff.notify
  ref          text NOT NULL,
  payload      jsonb NOT NULL DEFAULT '{}',
  status       job_status NOT NULL DEFAULT 'pending',
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, type, ref)
);

CREATE TABLE retry_jobs (
  id           bigserial PRIMARY KEY,
  tenant_id    text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  outbox_id    bigint NOT NULL REFERENCES outbox_events(id) ON DELETE CASCADE,
  attempts     int NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 10),
  next_run_at  timestamptz NOT NULL DEFAULT now(),
  last_error   text,
  UNIQUE (outbox_id)
);

CREATE TABLE dead_letter_jobs (
  id           bigserial PRIMARY KEY,
  tenant_id    text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  outbox_id    bigint NOT NULL REFERENCES outbox_events(id) ON DELETE CASCADE,
  attempts     int NOT NULL,
  reason       text NOT NULL,
  dead_at      timestamptz NOT NULL DEFAULT now(),
  resolved_at  timestamptz,
  resolved_by  uuid REFERENCES users(id)
);

CREATE TABLE integration_logs (
  id           bigserial PRIMARY KEY,
  tenant_id    text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  integration  text NOT NULL,
  operation    text NOT NULL,
  ok           boolean NOT NULL,
  http_status  int,
  detail       text,                           -- redacted: no phone numbers or emails
  at           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_logs (
  id           bigserial PRIMARY KEY,
  tenant_id    text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  actor        text NOT NULL,
  action       text NOT NULL,
  target       text NOT NULL,
  at           timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ON calls (tenant_id, created_at DESC);
CREATE INDEX ON leads (tenant_id, category);
CREATE INDEX ON bookings (tenant_id, status);
CREATE INDEX ON handoffs (tenant_id, status) WHERE status IN ('open','notified');
CREATE INDEX ON outbox_events (tenant_id, status);
CREATE INDEX ON retry_jobs (next_run_at);
CREATE INDEX ON dead_letter_jobs (tenant_id) WHERE resolved_at IS NULL;
CREATE INDEX ON integration_logs (tenant_id, at DESC);
CREATE INDEX ON audit_logs (tenant_id, at DESC);

-- Row-level security on every tenant table (tenants itself is admin-only).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tenant_settings','users','customers','webhook_events','calls','call_transcripts','leads',
    'service_requests','bookings','crm_mappings','handoffs','notifications','idempotency_keys','outbox_events',
    'retry_jobs','dead_letter_jobs','integration_logs','audit_logs']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true))$p$, t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO hvac_app', t);
  END LOOP;
END $$;

GRANT SELECT ON tenants TO hvac_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO hvac_app;

COMMIT;
