# Contributing

This repository is published for viewing only (see [LICENSE](LICENSE)). Outside pull requests, forks for reuse and redistribution are not accepted.

For bug reports or a licensed build, use https://saizul.com/contact/.

## Maintainer checks
1. `npm ci`
2. `npm run typecheck && npm run lint && npm test`
3. If `scripts/gen-workflows.mjs` changes, run `npm run workflows` and commit the regenerated `n8n/` files (CI checks they match).
4. If a module moves between Proposed, Simulated and Implemented, update `docs/STATUS.md` and run `npm run acceptance`.

Use synthetic data only. Never commit real phone numbers, customer data or API keys.
