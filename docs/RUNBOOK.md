# Operator runbook

## Daily
1. Open the dashboard Overview. Check **Dead letters** and **Human handoffs**.
2. **Handoffs**: acknowledge every `notified` handoff within 5 minutes. Items in `callback_queue` need a phone call back today.
3. **Bookings**: move `Requested` to `Confirmed` only after you have checked technician availability. The customer gets one email per status change.
4. **Failed Jobs**: read the reason.
   - `retries exhausted` (CRM was down): check HubSpot status, then **Retry now**.
   - `permanent error ... 400`: fix the record in HubSpot or the property mapping, then **Retry now**.
   - `readback mismatch`: a field did not save. Check the custom property exists (`hvacplus_source_event_id`) and its type, then retry.

## Incidents
| Symptom | Check | Action |
|---|---|---|
| No new calls | WF-15 health log, voice platform status | Confirm webhook URL and secret match `VOICE_WEBHOOK_SECRET`. |
| All webhooks 401 | Server clock drift > 5 min, or rotated secret | Fix NTP; update the secret on both sides. |
| Many dead letters | `integration_logs` for 401/403 | Token expired or scopes missing: rotate the HubSpot private app token. |
| Duplicate emails reported | `notifications` for the booking | Ledger key should block it; open an issue with the job ids. |

## Deploy and rollback (Docker Compose)
```bash
git pull && docker compose build && docker compose up -d
```
Rollback: `git checkout v<previous>` then `docker compose build && docker compose up -d`. Schema migrations are additive; never drop columns in the same release that stops using them. Back up first: `docker compose exec db pg_dump -U hvac hvac > backup-$(date +%F).sql`.

Restore: `docker compose exec -T db psql -U hvac hvac < backup.sql`.

These deploy steps are written but have **not** been run against a staging server yet (T17 Not Tested).
