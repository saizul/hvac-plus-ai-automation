# Contributing

1. `npm ci`
2. `npm run typecheck && npm run lint && npm test`
3. If you change `scripts/gen-workflows.mjs`, run `npm run workflows` and commit the regenerated `n8n/` files (CI checks they match).
4. If a module moves between Proposed, Simulated and Implemented, update `docs/STATUS.md`, and run `npm run acceptance`.

Use synthetic data only. Never commit real phone numbers, customer data or API keys.

## Good first issues
- Plumbing industry config (`packages/engine/src/config/plumbing.ts`) with tests
- Postgres-backed store implementing the same methods as the in-memory one
- Rate limiting middleware for the engine API
- Dashboard: search and pagination on Calls and Leads
- Appointment reminder job (WF-10) in the engine
- SMS notification adapter interface (mock only)
- Spanish greeting and safety script in the HVAC config
- Export the dashboard counters as Prometheus metrics
