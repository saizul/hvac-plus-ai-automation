# Infrastructure options

Nothing here has been purchased or provisioned. Prices are not quoted: check each provider's current pricing page before committing.

| Need | Option A: developer-provisioned demo | Option B: customer-provided test accounts |
|---|---|---|
| U.S. phone number | Developer's Twilio (or equivalent) account; U.S. numbers may need address / A2P registration | Customer's existing number forwarded to the voice platform |
| Voice platform | Retell AI or Vapi developer account | Customer account with an API key scoped to one agent |
| LLM | OpenAI or Gemini key with a spend cap | Customer key, or platform-bundled model |
| CRM | HubSpot developer test account (free) | Customer's HubSpot **test** portal or sandbox; private app with `crm.objects.contacts.read/write` and `crm.objects.deals.read/write` scopes |
| Email | Controlled inbox (Mailpit or a test mailbox) | Customer's transactional provider in sandbox mode |
| Handoff destination | Dashboard + test inbox | Customer's on-call email, Slack or Teams channel |
| Hosting | Small VPS with Docker (engine, Postgres, n8n, dashboard) | Customer cloud account |

Usage costs come from: phone minutes, voice-platform minutes, LLM tokens, and email volume. Measure them on the demo before estimating production.
