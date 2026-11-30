import { Engine, TestInbox } from './engine.js';
import { MockHubSpot } from './crm/mock-hubspot.js';
import { HubSpotHttp } from './crm/hubspot-http.js';
import { hvac } from './config/hvac.js';
import { createApi } from './server.js';
import type { Principal } from './security.js';

const env = (k: string, d?: string) => {
  const v = process.env[k] ?? d;
  if (v === undefined) throw new Error(`missing env ${k} (see .env.example)`);
  return v;
};

const tenant = env('DEMO_TENANT_ID', 'tx-comfort-hvac');
const live = env('CRM_MODE', 'mock') === 'hubspot';
const engine = new Engine({
  crm: live ? new HubSpotHttp(env('HUBSPOT_PRIVATE_APP_TOKEN')) : new MockHubSpot(),
  mailer: new TestInbox(),
  tenants: { [tenant]: hvac },
  testInbox: env('TEST_INBOX', 'demo-inbox@example.test'),
});
const tokens: Record<string, Principal> = {
  [env('ENGINE_TOKEN')]: { userId: 'n8n', tenantId: tenant, role: 'operator' },
};
const server = createApi({ engine, webhookSecret: env('VOICE_WEBHOOK_SECRET'), authenticate: (t) => (t ? tokens[t] : undefined) });
const port = Number(env('PORT', '8080'));
server.listen(port, () => process.stdout.write(`hvac-plus engine on :${port} (crm=${live ? 'hubspot' : 'mock'})\n`));
setInterval(() => void engine.runDueJobs(), 15_000).unref();
