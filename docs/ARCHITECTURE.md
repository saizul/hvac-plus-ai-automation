# Architecture

HVAC Plus is a modular, event-driven automation core for a home-services business. The reference tenant is **Texas Comfort HVAC**, a fictional single-location HVAC company in Houston, Texas. All data in this repository is synthetic.

```mermaid
flowchart LR
  caller([Caller]) --> tel[U.S. telephony<br/>Twilio or equivalent]
  tel --> voice[AI voice receptionist<br/>Retell AI / Vapi + LLM]
  voice -- signed webhook --> api[Engine API<br/>HMAC verify, validate]
  api --> db[(PostgreSQL<br/>19 tables, RLS)]
  api --> outbox[[Outbox + retry jobs]]
  outbox --> crm[HubSpot CRM<br/>upsert + readback]
  outbox --> mail[Email<br/>test inbox in demo]
  outbox --> hand[Human handoff<br/>ack + timeout]
  n8n{{n8n WF-01..WF-18}} --> api
  n8n --> db
  dash[Operator dashboard<br/>Next.js] --> api
  outbox -. exhausted .-> dlq[(Dead-letter queue)] --> dash
```

## Request path

1. **Call** - the voice agent answers, follows `voice-agent/system-prompt.md`, and calls `submit_intake` (see `voice-agent/tools.json`).
2. **Webhook** - the platform posts the structured intake to `POST /v1/webhooks/voice` with `x-hvacplus-timestamp` and `x-hvacplus-signature` (HMAC-SHA256 over `timestamp.body`). Requests older than 5 minutes or with a bad signature get 401.
3. **Persist first** - `Engine.ingest` validates the payload (zod schema), claims `(tenant_id, event_id)` (duplicates return `duplicate` and change nothing), upserts the local customer, applies the lead rules, creates a `Requested` booking for bookable leads and a handoff for escalations, and writes outbox jobs. Only then does it acknowledge.
4. **Side effects from the outbox** - `runDueJobs` executes `crm.sync`, `email.customer` and `handoff.notify` jobs with the bounded retry policy (30 s, 2 min, 5 min, then dead-letter). Permanent errors (400/401/403/404) are never retried. Uncertain outcomes (a write that timed out after sending) are reconciled by re-running the search-first upsert, not by blindly creating again.
5. **CRM verification** - `syncToCrm` searches for the contact by email/phone, creates or updates it, finds or creates the deal keyed by `hvacplus_source_event_id`, then reads both back and compares every mapped field. A mismatch is a permanent failure that lands in the dead-letter queue for an operator.
6. **Notifications** - every customer message goes through a ledger keyed by `booking + template`, so a retried job cannot send a second email. In demo mode all mail is redirected to a controlled test inbox.
7. **Handoffs** - escalations notify operators and set an acknowledgement deadline (5 minutes for HVAC). Unacknowledged handoffs move to the callback queue.

## Modules

| # | Module | Where | Status |
|---|---|---|---|
| 01 | AI voice receptionist | `voice-agent/` | Configuration only |
| 02 | Structured intake | `packages/engine/src/intake.ts` | Implemented |
| 03 | Lead qualification | `src/qualify.ts` | Implemented |
| 04 | HubSpot integration | `src/crm/` | Implemented, live API not verified |
| 05 | Booking engine | `src/booking.ts`, `engine.ts` | Implemented |
| 06 | Human escalation | `engine.ts` | Implemented (email/dashboard channel simulated) |
| 07 | Customer communication | `engine.ts` (ledger + test inbox) | Simulated delivery |
| 08 | Operator dashboard | `apps/dashboard` | Implemented on synthetic data |
| 09 | Error handling and recovery | `src/retry.ts`, `engine.ts` | Implemented |
| 10 | Idempotency | `engine.ts`, DB unique constraints | Implemented |
| 11 | Database | `db/migrations` | Implemented |
| 12 | Auth and security | `src/security.ts`, `src/webhook.ts` | Implemented |
| 13 | Multi-tenant | `tenant_id` everywhere, RLS | Implemented |
| 14 | Monitoring | integration logs, WF-15/16/17 | Partly implemented |
| 15 | Deployment and rollback | `docker-compose.yml`, `deploy/` | Written, not run |
| 16 | Documentation | `docs/` | Written |

The in-memory store inside `Engine` mirrors the Postgres schema so the whole flow can be tested without a database; `db/migrations/001_schema.sql` is the production schema, verified in CI.

## Multi-industry

The engine never hard-codes HVAC. `packages/engine/src/config/` holds one config per industry (business info, service area, service categories, emergency / priority / spam keywords, escalation timeout, booking windows, CRM property map, voice greeting and safety script). `hvac`, `roofing` and `restoration` ship today; plumbing and electrical are a new config file each, not a new application.
