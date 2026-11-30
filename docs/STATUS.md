# Implementation status (v0.1.0)

This is an **independent proof of concept** built with synthetic data for a fictional business, Texas Comfort HVAC. It is not a delivered client project. No paid service, phone line, live voice agent or live CRM is connected.

## Implemented and tested in this repository
- Intake validation, lead rules, booking state machine, handoff ack and timeout, RBAC, webhook signatures, log redaction (engine, 64 tests).
- Durable flow with idempotency, outbox, bounded retry, dead-letter queue and manual requeue (engine).
- CRM search-first upsert with readback verification (against the mock).
- PostgreSQL schema: 19 tables, foreign keys, unique constraints, indexes, row-level security; migrations + seed + DB checks run in CI on PostgreSQL 16.
- Engine HTTP API with signed webhook and bearer auth (tested on a real local HTTP server).
- Operator dashboard (Next.js + Tailwind) with demo controls for CRM failure and duplicate replay, on synthetic data.

## Simulated
- HubSpot: `MockHubSpot` stands in for the portal. `HubSpotHttp` is written against the public CRM v3 objects API and unit-tested with a stubbed fetch only.
- Email: captured by `TestInbox`; no provider connected.
- Voice: tool-call payloads are fixtures; the prompt and tool definitions are not deployed.

## Proposed (not built)
- Live Retell AI / Vapi agent on a U.S. number.
- Calendar or field-service-software scheduling.
- Slack / Teams handoff channels, SMS.
- Postgres-backed engine store (the engine uses an in-memory store that mirrors the schema).
- Staging deployment, rollback drill, monitoring with Sentry or Uptime Kuma.

## n8n workflows
18 importable exports (WF-01..WF-18) generated from `scripts/gen-workflows.mjs`. They are structurally checked by a test (unique names, valid connections, no credentials) but have **not** been executed in a running n8n instance.

See `docs/ACCEPTANCE.md` for the T01-T18 results.
