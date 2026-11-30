# HVAC Plus: AI voice agent and business automation (proof of concept)

[![CI](https://github.com/saizul/hvac-plus-ai-automation/actions/workflows/ci.yml/badge.svg)](https://github.com/saizul/hvac-plus-ai-automation/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/saizul/hvac-plus-ai-automation)](https://github.com/saizul/hvac-plus-ai-automation/releases)
[![License: All rights reserved](https://img.shields.io/badge/license-all%20rights%20reserved-red.svg)](LICENSE)

A reusable, event-driven automation core for home-services businesses: an AI receptionist takes the call, and the system validates the intake, qualifies the lead, stores a durable booking request, syncs HubSpot with write **and readback** verification, escalates to a human when needed, and recovers from integration failures without losing or duplicating anything.

> **Independent proof of concept.** Built for a fictional business, **Texas Comfort HVAC** (Houston, TX), with synthetic data only. No live phone line, voice agent, HubSpot portal or email provider is connected. See [docs/STATUS.md](docs/STATUS.md) for exactly what is implemented, simulated and proposed, and [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md) for the real test results.

![Operator dashboard: overview with calls, qualified leads, bookings, handoffs, CRM verification and recovery counters](docs/screenshots/overview.webp)

## What is in the repo

| Path | What |
|---|---|
| `packages/engine` | TypeScript core: intake schema (zod), lead rules, booking state machine, HubSpot upsert + readback (mock and HTTP adapters), bounded retry with dead-letter queue, idempotent outbox, notification ledger, RBAC, signed webhooks, HTTP API |
| `apps/dashboard` | Next.js + Tailwind operator dashboard on synthetic data, with demo controls for CRM outage, invalid CRM data and duplicate replay |
| `voice-agent/` | Receptionist system prompt, tool/function definitions, provider-neutral agent config |
| `n8n/workflows` | 18 importable workflows, WF-01 to WF-18, no credentials ([index](n8n/INDEX.md)) |
| `db/` | PostgreSQL migrations (19 tables, row-level security), seed fixtures, DB acceptance checks |
| `docs/` | [Architecture](docs/ARCHITECTURE.md), [API (OpenAPI)](docs/api/openapi.yaml), [Security](docs/SECURITY.md), [Runbook](docs/RUNBOOK.md), [Infrastructure options](docs/INFRASTRUCTURE.md), [Status](docs/STATUS.md), [Acceptance](docs/ACCEPTANCE.md) |
| `docker-compose.yml`, `deploy/` | Local stack: Postgres, engine, n8n, dashboard |

## Quick start

```bash
npm ci
npm test                 # 64 engine tests incl. the T01-T18 acceptance suite
npm run acceptance       # regenerates docs/ACCEPTANCE.md from a real run
npm run build
npx serve apps/dashboard/out   # or any static server
```

Database checks (needs PostgreSQL 15+):

```bash
createdb hvac
for f in db/migrations/*.sql db/seeds/*.sql db/tests/rls.sql; do psql -v ON_ERROR_STOP=1 -d hvac -f "$f"; done
```

Full stack: `cp .env.example .env`, fill in the secrets, `docker compose up --build`. (The compose file is written but has not been run in CI.)

## How reliability works

- **Persist first.** The webhook payload is validated and stored under a unique `(tenant_id, event_id)` before anything else happens. A replayed event returns `duplicate` and changes nothing.
- **Outbox.** CRM, email and handoff calls run as jobs, never inline with the webhook.
- **Bounded retry.** 30 s, 2 min, 5 min, then the dead-letter queue and an operator alert. 4xx errors are not retried.
- **Reconcile, don't guess.** If a CRM write times out after it was sent, the job re-runs the search-first upsert and finds the record instead of creating a second one.
- **Readback.** After writing, the contact and deal are read back and every mapped field compared. A mismatch is a failure, not a success.
- **Ledger.** Each customer message is keyed by booking and template, so retries cannot send it twice.

## Test status (v0.1.0)

6 Passed, 9 Simulated, 1 Blocked (live call), 2 Not Tested (rollback drill, operator walkthrough). Passed means it ran against this repository's own code; Simulated means an external provider was replaced by a mock. Details in [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md).

## Adding an industry

Copy `packages/engine/src/config/hvac.ts`, change the service area, categories, keywords, escalation timeout and CRM property map, and register it in `industry.ts`. Roofing and restoration ship as examples.

## Roadmap
- Postgres-backed engine store (schema is ready)
- Live Retell AI or Vapi agent on a test number
- HubSpot developer-portal verification run
- Calendar / field-service scheduling
- Slack and Teams handoffs, SMS confirmations
- Staging deploy and rollback drill

## Author

Built by [Saizul Amin](https://saizul.com), AI agent and automation developer. Case study: [saizul.com/project/?id=hvac-plus](https://saizul.com/project/?id=hvac-plus). Need something similar? [Book a call](https://saizul.com/contact/).

All rights reserved. This code is published for viewing only; no use, copying, modification or deployment is permitted without written permission. See [LICENSE](LICENSE). For a licensed or custom build, [get in touch](https://saizul.com/contact/).
