// Generates the 18 importable n8n workflow exports in n8n/workflows from one spec.
// No credentials are embedded: Postgres nodes need a credential picked after import,
// and HTTP nodes read ENGINE_URL / ENGINE_TOKEN from n8n variables ($vars).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const out = join(import.meta.dirname, '..', 'n8n', 'workflows');
mkdirSync(out, { recursive: true });

const engine = (method, path, body) => ({
  type: 'n8n-nodes-base.httpRequest',
  typeVersion: 4.2,
  parameters: {
    method,
    url: `={{ $vars.ENGINE_URL }}${path}`,
    sendHeaders: true,
    headerParameters: { parameters: [{ name: 'Authorization', value: '=Bearer {{ $vars.ENGINE_TOKEN }}' }] },
    ...(body ? { sendBody: true, specifyBody: 'json', jsonBody: body } : {}),
    options: { timeout: 10000 },
  },
});
const sql = (query) => ({ type: 'n8n-nodes-base.postgres', typeVersion: 2.5, parameters: { operation: 'executeQuery', query, options: {} } });
const code = (js) => ({ type: 'n8n-nodes-base.code', typeVersion: 2, parameters: { jsCode: js } });
const iff = (left, op, right) => ({
  type: 'n8n-nodes-base.if',
  typeVersion: 2,
  parameters: {
    conditions: {
      options: { caseSensitive: true, typeValidation: 'loose' },
      combinator: 'and',
      conditions: [{ leftValue: left, rightValue: right, operator: { type: 'string', operation: op } }],
    },
    options: {},
  },
});
const webhook = (path) => ({
  type: 'n8n-nodes-base.webhook',
  typeVersion: 2,
  parameters: { httpMethod: 'POST', path, authentication: 'headerAuth', responseMode: 'responseNode', options: {} },
});
const schedule = (cron) => ({ type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, parameters: { rule: { interval: [{ field: 'cronExpression', expression: cron }] } } });
const sub = () => ({ type: 'n8n-nodes-base.executeWorkflowTrigger', typeVersion: 1, parameters: {} });
const call = (wf) => ({ type: 'n8n-nodes-base.executeWorkflow', typeVersion: 1, parameters: { source: 'parameter', workflowId: { __rl: true, mode: 'list', value: wf } } });
const respond = (code) => ({ type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.1, parameters: { respondWith: 'json', responseBody: '={{ $json }}', options: { responseCode: code } } });

/** id, name, trigger label, [ [nodeName, node] ... ] linear chain; optional `branch` = [ifNodeName, trueChain, falseChain]. */
const W = [
  ['WF-01', 'Inbound Call Initialization', 'Voice API', [
    ['Call started webhook', webhook('hvac/call-started')],
    ['Load tenant config', sql("SELECT config, test_inbox FROM tenant_settings WHERE tenant_id = '{{ $json.body.tenant_id }}'")],
    ['Build agent context', code("const c = $input.first().json.config; return [{ json: { greeting: c.voice?.greeting, business_hours: c.business?.hours, service_area: c.service_area } }];")],
    ['Return context to voice agent', respond(200)],
  ]],
  ['WF-02', 'Customer Intake Processing', 'Voice Webhook', [
    ['Intake webhook', webhook('hvac/intake')],
    ['Forward signed intake to engine', { ...engine('POST', '/v1/webhooks/voice', '={{ JSON.stringify($json.body) }}') }],
    ['Acknowledge to voice platform', respond(202)],
  ]],
  ['WF-03', 'Lead Qualification', 'Internal Event', [
    ['When called by WF-02', sub()],
    ['Read engine qualification', code("const q = $json.qualification; return [{ json: { call_id: $json.call_id, category: q.category, escalate: q.escalate, reasons: q.reasons } }];")],
    ['Store lead row', sql("INSERT INTO leads (tenant_id, call_id, category, reasons, in_service_area) VALUES ('{{ $json.tenant_id }}', '{{ $json.call_id }}', '{{ $json.category }}', ARRAY[]::text[], true) ON CONFLICT (call_id) DO NOTHING")],
  ]],
  ['WF-04', 'HubSpot Contact Upsert', 'Qualified Lead', [
    ['When a lead is bookable', sub()],
    ['Queue crm.sync in outbox', sql("INSERT INTO outbox_events (tenant_id, type, ref) VALUES ('{{ $json.tenant_id }}', 'crm.sync', '{{ $json.call_id }}') ON CONFLICT (tenant_id, type, ref) DO NOTHING RETURNING id")],
    ['Run due jobs now', engine('POST', '/v1/jobs/run')],
  ]],
  ['WF-05', 'CRM Write & Readback Verification', 'CRM Response', [
    ['After crm.sync attempt', sub()],
    ['Verified?', iff('={{ $json.verified }}', 'equals', 'true')],
    ['Mark mapping verified', sql("UPDATE crm_mappings SET verified_at = now() WHERE tenant_id = '{{ $json.tenant_id }}' AND crm_id = '{{ $json.contact_id }}'")],
    ['Raise readback mismatch', call('WF-17')],
  ], 'Verified?'],
  ['WF-06', 'Booking Request Creation', 'Booking Intent', [
    ['When booking intent detected', sub()],
    ['Persist booking (idempotent)', sql("INSERT INTO bookings (tenant_id, service_request_id, source_event_id, preferred_date, preferred_window) VALUES ('{{ $json.tenant_id }}', '{{ $json.service_request_id }}', '{{ $json.event_id }}', '{{ $json.preferred_date }}', '{{ $json.preferred_time }}') ON CONFLICT (tenant_id, source_event_id) DO NOTHING RETURNING id")],
    ['Queue confirmation email', call('WF-09')],
  ]],
  ['WF-07', 'Human Escalation', 'Escalation Intent', [
    ['When escalation required', sub()],
    ['Create handoff record', sql("INSERT INTO handoffs (tenant_id, call_id, reason, priority, destination, ack_deadline) VALUES ('{{ $json.tenant_id }}', '{{ $json.call_id }}', '{{ $json.reason }}', '{{ $json.priority }}', 'operators', now() + interval '5 minutes') RETURNING id")],
    ['Notify operators via engine outbox', engine('POST', '/v1/jobs/run')],
  ]],
  ['WF-08', 'Handoff Acknowledgement', 'Operator Action', [
    ['Operator ack webhook', webhook('hvac/handoff-ack')],
    ['Acknowledge in engine', engine('POST', '/v1/handoffs/{{ $json.body.handoff_id }}/ack')],
    ['Return result', respond(200)],
  ]],
  ['WF-09', 'Customer Confirmation', 'Booking Persisted', [
    ['When booking persisted', sub()],
    ['Queue email in outbox', sql("INSERT INTO outbox_events (tenant_id, type, ref, payload) VALUES ('{{ $json.tenant_id }}', 'email.customer', '{{ $json.booking_id }}', '{\"template\":\"booking_request_received\"}') ON CONFLICT DO NOTHING")],
    ['Deliver via engine (ledger dedupes)', engine('POST', '/v1/jobs/run')],
  ]],
  ['WF-10', 'Appointment Reminder', 'Schedule Trigger', [
    ['Every day 17:00', schedule('0 17 * * *')],
    ['Find tomorrow\'s confirmed bookings', sql("SELECT id, tenant_id FROM bookings WHERE status IN ('Confirmed','Assigned') AND preferred_date = current_date + 1")],
    ['Queue reminder (one per booking)', sql("INSERT INTO outbox_events (tenant_id, type, ref, payload) VALUES ('{{ $json.tenant_id }}', 'email.customer', '{{ $json.id }}:reminder', '{\"template\":\"appointment_reminder\"}') ON CONFLICT DO NOTHING")],
  ]],
  ['WF-11', 'Booking Status Notification', 'Status Change', [
    ['Status change webhook', webhook('hvac/booking-status')],
    ['Should notify?', iff('={{ $json.body.status }}', 'regex', '^(Confirmed|Rescheduled|Cancelled)$')],
    ['Queue status email', sql("INSERT INTO outbox_events (tenant_id, type, ref, payload) VALUES ('{{ $json.body.tenant_id }}', 'email.customer', '{{ $json.body.booking_id }}:{{ $json.body.status }}', '{}') ON CONFLICT DO NOTHING")],
    ['No customer message', respond(204)],
  ], 'Should notify?'],
  ['WF-12', 'Retry & Recovery', 'Failed Job', [
    ['Every minute', schedule('* * * * *')],
    ['Run due outbox and retry jobs', engine('POST', '/v1/jobs/run')],
    ['Any dead letters?', sql("SELECT count(*)::int AS dead FROM dead_letter_jobs WHERE resolved_at IS NULL")],
    ['Alert if new dead letters', call('WF-17')],
  ]],
  ['WF-13', 'Duplicate Event Prevention', 'Incoming Event', [
    ['When an event arrives', sub()],
    ['Claim event id', sql("INSERT INTO webhook_events (tenant_id, event_id, payload, signature_ok) VALUES ('{{ $json.tenant_id }}', '{{ $json.event_id }}', '{{ JSON.stringify($json) }}'::jsonb, true) ON CONFLICT (tenant_id, event_id) DO NOTHING RETURNING event_id")],
    ['First delivery?', iff('={{ $json.event_id }}', 'notEmpty', '')],
    ['Continue to intake', call('WF-03')],
    ['Drop duplicate and audit', sql("INSERT INTO audit_logs (tenant_id, actor, action, target) VALUES ('{{ $json.tenant_id }}', 'system', 'duplicate_event_blocked', '{{ $json.event_id }}')")],
  ], 'First delivery?'],
  ['WF-14', 'Dashboard Synchronization', 'Database Event', [
    ['Every 30 seconds', { type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, parameters: { rule: { interval: [{ field: 'seconds', secondsInterval: 30 }] } } }],
    ['Fetch tenant counters', engine('GET', '/v1/stats')],
    ['Push snapshot', sql("INSERT INTO integration_logs (tenant_id, integration, operation, ok, detail) VALUES ('{{ $json.tenant_id }}', 'dashboard', 'snapshot', true, '{{ JSON.stringify($json) }}')")],
  ]],
  ['WF-15', 'Integration Health Monitoring', 'Schedule Trigger', [
    ['Every 5 minutes', schedule('*/5 * * * *')],
    ['Engine liveness', { ...engine('GET', '/healthz'), continueOnFail: true }],
    ['Healthy?', iff('={{ $json.ok }}', 'equals', 'true')],
    ['Record healthy', sql("INSERT INTO integration_logs (tenant_id, integration, operation, ok) SELECT id, 'engine', 'healthz', true FROM tenants")],
    ['Page on-call', call('WF-17')],
  ], 'Healthy?'],
  ['WF-16', 'Daily Operations Report', 'Schedule Trigger', [
    ['Every day 20:00', schedule('0 20 * * *')],
    ['Collect counters', engine('GET', '/v1/stats')],
    ['Format report', code("const s = $json; return [{ json: { subject: 'Daily operations report', text: `Calls ${s.calls}, qualified ${s.qualified}, bookings ${s.bookings}, handoffs ${s.handoffs}, dead letters ${s.deadLetters}` } }];")],
    ['Queue report email', sql("INSERT INTO outbox_events (tenant_id, type, ref, payload) VALUES ('{{ $json.tenant_id }}', 'email.report', to_char(now(), 'YYYY-MM-DD'), '{}') ON CONFLICT DO NOTHING")],
  ]],
  ['WF-17', 'Global Error Handler', 'Workflow Error', [
    ['On any workflow error', { type: 'n8n-nodes-base.errorTrigger', typeVersion: 1, parameters: {} }],
    ['Redact and summarise', code("const e = $json.execution || {}; const msg = String(e.error?.message || 'unknown').replace(/[\\w.+-]+@[\\w-]+\\.[\\w.-]+/g, '[email]').replace(/\\+?\\d[\\d\\s().-]{7,}\\d/g, '[phone]'); return [{ json: { workflow: $json.workflow?.name, message: msg } }];")],
    ['Write audit log', sql("INSERT INTO audit_logs (tenant_id, actor, action, target) SELECT id, 'n8n', 'workflow_error', '{{ $json.workflow }}: {{ $json.message }}' FROM tenants")],
  ]],
  ['WF-18', 'Data Retention & Cleanup', 'Schedule Trigger', [
    ['Every day 03:00', schedule('0 3 * * *')],
    ['Purge transcripts past retention', sql("DELETE FROM call_transcripts WHERE created_at < now() - interval '90 days'")],
    ['Purge old integration logs', sql("DELETE FROM integration_logs WHERE at < now() - interval '30 days'")],
    ['Expire idempotency keys', sql("DELETE FROM idempotency_keys WHERE created_at < now() - interval '30 days'")],
  ]],
];

const ids = Object.fromEntries(W.map(([id]) => [id, `hvacplus-${id.toLowerCase()}`]));
for (const [id, name, trigger, steps, branchAt] of W) {
  const nodes = steps.map(([n, node], i) => {
    const p = node.parameters?.workflowId;
    const parameters = p ? { ...node.parameters, workflowId: { ...p, value: ids[p.value], cachedResultName: p.value } } : node.parameters;
    return { id: `${ids[id]}-n${i + 1}`, name: n, ...node, parameters, position: [240 + i * 220, 300 + (branchAt && i === steps.length - 1 ? 180 : 0)] };
  });
  const connections = {};
  const bi = branchAt ? steps.findIndex(([n]) => n === branchAt) : -1;
  for (let i = 0; i < steps.length - 1; i++) {
    const from = steps[i][0];
    if (bi >= 0 && i > bi) break;
    if (i === bi) {
      // true -> next node; false -> last node (or the remaining tail for WF-13)
      const t = steps[i + 1][0];
      const f = steps[steps.length - 1][0];
      connections[from] = { main: [[{ node: t, type: 'main', index: 0 }], [{ node: f, type: 'main', index: 0 }]] };
      // nodes between true target and the last one continue linearly
      for (let j = i + 1; j < steps.length - 2; j++) connections[steps[j][0]] = { main: [[{ node: steps[j + 1][0], type: 'main', index: 0 }]] };
      break;
    }
    connections[from] = { main: [[{ node: steps[i + 1][0], type: 'main', index: 0 }]] };
  }
  const wf = {
    name: `${id} ${name}`,
    nodes,
    connections,
    active: false,
    settings: { executionOrder: 'v1', errorWorkflow: id === 'WF-17' ? undefined : ids['WF-17'], saveDataErrorExecution: 'all' },
    meta: { templateCredsSetupCompleted: false },
    tags: [{ name: 'hvac-plus' }, { name: trigger }],
    pinData: {},
  };
  writeFileSync(join(out, `${id}-${name.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/-$/, '')}.json`), JSON.stringify(wf, null, 2) + '\n');
}
writeFileSync(
  join(out, '..', 'INDEX.md'),
  '# n8n workflows\n\nGenerated by `npm run workflows` from `scripts/gen-workflows.mjs`. Import each JSON in n8n (Workflows > Import from file), then pick a Postgres credential on the Postgres nodes and set the n8n variables `ENGINE_URL` and `ENGINE_TOKEN`. Webhook nodes use Header Auth: attach a Header Auth credential before activating. Every workflow ships inactive.\n\n| ID | Workflow | Trigger | Nodes |\n|---|---|---|---|\n' +
    W.map(([id, name, trigger, steps]) => `| ${id} | ${name} | ${trigger} | ${steps.map(([n]) => n).join(' → ')} |`).join('\n') +
    '\n',
);
console.log(`wrote ${W.length} workflows to ${out}`);
