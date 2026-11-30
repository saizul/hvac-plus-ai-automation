# Security and data protection

| Control | Implementation |
|---|---|
| Webhook authentication | HMAC-SHA256 over `timestamp.body`, constant-time compare, 5-minute replay window (`src/webhook.ts`). |
| API authentication | Bearer token mapped to a principal (`userId`, `tenantId`, `role`). Swap `authenticate` for your identity provider. |
| RBAC | `admin`, `operator`, `viewer` with explicit permissions (`src/security.ts`). Viewers cannot acknowledge, retry or change bookings. |
| Tenant isolation | Every engine call is checked against the principal's tenant. In Postgres every tenant table has `tenant_id` plus `ENABLE` and `FORCE ROW LEVEL SECURITY` with a policy on `current_setting('app.tenant_id')`; the app role has no `BYPASSRLS`. Checked in CI by `db/tests/rls.sql`. |
| Input validation | zod schema with E.164 phone, U.S. ZIP and enum checks; body size limit 64 KB. |
| Idempotency | Unique `(tenant_id, event_id)`, unique booking per source event, notification ledger, search-first CRM upsert. |
| Secrets | Read from env only (`.env.example`). No credentials in n8n exports (checked by a test). HubSpot token only for a developer test portal. |
| Log redaction | Phone numbers and emails are redacted before integration logs and error summaries (`redact`, WF-17). |
| Email safety | Demo mode redirects all customer email to one controlled test inbox. |
| Data retention | WF-18 deletes transcripts after 90 days, integration logs and idempotency keys after 30 days. |
| Call recording | Off by default; disclosure line in the prompt when enabled. Check federal and state consent rules (Texas is one-party consent, callers may be in two-party states). |

## Not done yet
- Rate limiting at the edge (put the engine behind a reverse proxy or Cloudflare rule).
- Secret manager integration (Docker secrets, Vault or the host platform).
- Penetration test and dependency audit beyond Dependabot.

Report vulnerabilities privately: see the repository `SECURITY.md`.
