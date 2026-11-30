/**
 * Acceptance matrix T01-T18. Test names start with the T id; scripts/acceptance-report.mjs
 * turns the vitest JSON output into docs/ACCEPTANCE.md. Tests that need a live provider
 * are declared with it.skip and reported as Blocked / Not Tested, never as Passed.
 */
import { describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { makeIntake, DEMO_TENANT, sampleConversation } from '../src/fixtures.js';
import { createApi, sign } from '../src/server.js';
import { AccessDenied } from '../src/security.js';
import { setup, operator, viewer, otherTenantAdmin } from './helpers.js';

const root = join(import.meta.dirname, '..', '..', '..');

describe('acceptance', () => {
  it.skip('T01 live inbound call is answered by the AI receptionist (Blocked: needs a U.S. number and a voice platform account)', () => {});

  it('T02 customer intake: required fields captured from the voice tool call', () => {
    const { engine } = setup();
    const r = engine.ingest(makeIntake());
    expect(r.status).toBe('accepted');
    const call = [...engine.calls.values()][0]!;
    expect(call.intake.customer).toMatchObject({ first_name: 'John', zip_code: '77001' });
    expect(sampleConversation.at(-1)!.text).toMatch(/not confirmed yet/);
    expect(engine.ingest({ ...makeIntake(), customer: { first_name: 'A' } }).status).toBe('invalid');
  });

  it('T03 lead qualification assigns the correct category for each scenario', () => {
    const { engine } = setup();
    const cats = [
      ['tune-up please', 'Qualified'],
      ['not cooling', 'High Priority'],
      ['smell gas', 'Emergency'],
      ['extended warranty offer', 'Spam'],
    ].map(([issue]) => (engine.ingest(makeIntake({ issue })) as { qualification: { category: string } }).qualification.category);
    expect(cats).toEqual(['Qualified', 'High Priority', 'Emergency', 'Spam']);
    expect((engine.ingest(makeIntake({ zip: '90210' })) as { qualification: { category: string } }).qualification.category).toBe('Unqualified');
  });

  it('T04 CRM write creates contact and deal (simulated: in-memory HubSpot mock)', async () => {
    const { engine, crm, advance } = setup();
    engine.ingest(makeIntake());
    await engine.drain(advance);
    expect(crm.contacts.size).toBe(1);
    expect(crm.deals.size).toBe(1);
    expect([...crm.deals.values()][0]!.contactId).toBe([...crm.contacts.keys()][0]);
  });

  it('T05 CRM readback detects a field that did not persist (simulated)', async () => {
    const { engine, crm, advance } = setup();
    crm.failNext({ kind: 'drop_property', property: 'zip' });
    engine.ingest(makeIntake());
    await engine.drain(advance);
    const dl = [...engine.deadLetters.values()][0]!;
    expect(dl.reason).toMatch(/readback mismatch: zip/);
    expect([...engine.bookings.values()][0]!.crm_verified).toBe(false);
  });

  it('T06 booking request is persisted before acknowledgement', () => {
    const { engine } = setup();
    const r = engine.ingest(makeIntake());
    if (r.status !== 'accepted') throw new Error(r.status);
    const b = engine.bookings.get(r.booking_id!)!;
    expect(b.status).toBe('Requested');
    expect(b.history[0]).toMatchObject({ from: null, to: 'Requested' });
  });

  it('T07 human escalation creates a handoff and notifies operators (simulated inbox)', async () => {
    const { engine, inbox, advance } = setup();
    const r = engine.ingest(makeIntake({ issue: 'carbon monoxide alarm going off' }));
    if (r.status !== 'accepted') throw new Error(r.status);
    await engine.drain(advance);
    expect(engine.handoffs.get(r.handoff_id!)!.status).toBe('notified');
    expect(inbox.messages.some((m) => m.subject.startsWith('[urgent] handoff'))).toBe(true);
  });

  it('T08 operator acknowledgement updates the handoff; timeout falls back to callback queue', async () => {
    const { engine, advance } = setup();
    const a = engine.ingest(makeIntake({ intent: 'human_requested' }));
    const b = engine.ingest(makeIntake({ issue: 'smell gas' }));
    if (a.status !== 'accepted' || b.status !== 'accepted') throw new Error('not accepted');
    await engine.runDueJobs();
    expect(engine.ackHandoff(operator, DEMO_TENANT, a.handoff_id!).status).toBe('acknowledged');
    advance(301_000);
    expect(engine.sweepHandoffTimeouts().map((h) => h.id)).toEqual([b.handoff_id]);
    expect(() => engine.ackHandoff(viewer, DEMO_TENANT, b.handoff_id!)).toThrow(AccessDenied);
  });

  it('T09 exactly one confirmation email reaches the controlled test inbox (simulated)', async () => {
    const { engine, inbox, advance } = setup();
    engine.ingest(makeIntake());
    await engine.drain(advance);
    expect(inbox.messages).toHaveLength(1);
    expect(inbox.messages[0]!.to).toBe('demo-inbox@example.test');
  });

  it('T10 status change sends the matching notification (simulated)', async () => {
    const { engine, inbox, advance } = setup();
    const r = engine.ingest(makeIntake());
    if (r.status !== 'accepted') throw new Error(r.status);
    engine.transitionBooking(operator, DEMO_TENANT, r.booking_id!, 'Confirmed');
    await engine.drain(advance);
    expect(inbox.messages.map((m) => m.subject)).toEqual([
      'Texas Comfort HVAC: booking request received',
      'Texas Comfort HVAC: appointment confirmation 2',
    ]);
    expect(() => engine.transitionBooking(operator, DEMO_TENANT, r.booking_id!, 'Completed')).toThrow(/cannot move/);
  });

  it('T11 simulated CRM outage: the event is retained with no data loss', async () => {
    const { engine, crm } = setup();
    crm.failNext({ kind: 'transient', times: 1, status: 503 });
    const r = engine.ingest(makeIntake());
    await engine.runDueJobs();
    expect(r.status).toBe('accepted');
    expect(engine.calls.size).toBe(1);
    expect(engine.bookings.size).toBe(1);
    const job = [...engine.jobs.values()].find((j) => j.type === 'crm.sync')!;
    expect(job).toMatchObject({ status: 'pending', attempts: 1 });
    expect(job.last_error).toMatch(/503/);
  });

  it('T12 bounded retry recovers after two failures, and dead-letters after the limit (simulated failures)', async () => {
    const a = setup();
    a.crm.failNext({ kind: 'transient', times: 2 });
    a.engine.ingest(makeIntake());
    await a.engine.drain(a.advance);
    expect(a.engine.stats(DEMO_TENANT)).toMatchObject({ crmVerified: 1, recovered: 1, deadLetters: 0 });

    const b = setup();
    b.crm.failNext({ kind: 'transient', times: 10 });
    b.engine.ingest(makeIntake());
    await b.engine.drain(b.advance);
    const dl = [...b.engine.deadLetters.values()][0]!;
    expect(dl.attempts).toBe(4);
    expect(dl.reason).toMatch(/retries exhausted/);
    b.crm.failNext(null);
    b.engine.requeueDeadLetter(operator, DEMO_TENANT, dl.id);
    await b.engine.drain(b.advance);
    expect(b.engine.stats(DEMO_TENANT).crmVerified).toBe(1);
  });

  it('T13 replaying the same event 3 times yields one CRM record, one booking, one email (simulated CRM)', async () => {
    const { engine, crm, inbox, advance } = setup();
    const evt = makeIntake();
    const results = [engine.ingest(evt), engine.ingest(evt), engine.ingest(evt)].map((r) => r.status);
    crm.failNext({ kind: 'uncertain', times: 1 }); // first write lands but the response is lost
    await engine.drain(advance);
    expect(results).toEqual(['accepted', 'duplicate', 'duplicate']);
    expect(crm.contacts.size).toBe(1);
    expect(crm.deals.size).toBe(1);
    expect(engine.bookings.size).toBe(1);
    expect(inbox.messages).toHaveLength(1);
    expect(engine.duplicatesBlocked).toBe(2);
  });

  it('T14 dashboard data: outcomes, handoffs and errors are exposed per tenant (synthetic data)', async () => {
    const { engine, crm, advance } = setup();
    engine.ingest(makeIntake());
    engine.ingest(makeIntake({ issue: 'smell gas' }));
    crm.failNext({ kind: 'permanent', status: 400 });
    engine.ingest(makeIntake({ issue: 'not cooling' }));
    await engine.drain(advance);
    const s = engine.stats(DEMO_TENANT);
    expect(s).toMatchObject({ calls: 3, handoffs: 1, emergencies: 1 });
    expect(s.deadLetters + s.crmVerified).toBe(2);
    const page = readFileSync(join(root, 'apps/dashboard/app/page.tsx'), 'utf8');
    for (const view of ['Overview', 'Calls', 'Bookings', 'Handoffs', 'CRM Sync', 'Failed Jobs', 'Audit Log']) expect(page).toContain(view);
  });

  it('T15 unauthorized access is denied (unsigned webhook, missing token, wrong role)', async () => {
    const { engine } = setup();
    const secret = 'whsec_test_only';
    const srv = createApi({ engine, webhookSecret: secret, authenticate: (t) => (t === 'op-token' ? operator : t === 'view-token' ? viewer : undefined) });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    try {
      const body = JSON.stringify(makeIntake());
      const ts = Math.floor(engine.now() / 1000);
      expect((await fetch(`${base}/v1/webhooks/voice`, { method: 'POST', body })).status).toBe(401);
      const bad = await fetch(`${base}/v1/webhooks/voice`, { method: 'POST', body, headers: { 'x-hvacplus-timestamp': String(ts), 'x-hvacplus-signature': sign('wrong', ts, body) } });
      expect(bad.status).toBe(401);
      const good = await fetch(`${base}/v1/webhooks/voice`, { method: 'POST', body, headers: { 'x-hvacplus-timestamp': String(ts), 'x-hvacplus-signature': sign(secret, ts, body) } });
      expect(good.status).toBe(202);
      expect((await fetch(`${base}/v1/stats`)).status).toBe(403);
      expect((await fetch(`${base}/v1/jobs/run`, { method: 'POST', headers: { authorization: 'Bearer view-token' } })).status).toBe(403);
      expect((await fetch(`${base}/v1/stats`, { headers: { authorization: 'Bearer op-token' } })).status).toBe(200);
    } finally {
      srv.close();
    }
  });

  it('T16 tenant isolation: another tenant cannot read or act on this tenant\'s data', () => {
    const { engine } = setup();
    const r = engine.ingest(makeIntake({ intent: 'human_requested' }));
    if (r.status !== 'accepted') throw new Error(r.status);
    expect(() => engine.listCalls(otherTenantAdmin, DEMO_TENANT)).toThrow(/not a member/);
    expect(() => engine.ackHandoff({ ...otherTenantAdmin, tenantId: 'demo-roofing' }, 'demo-roofing', r.handoff_id!)).toThrow(/not found/);
    expect(engine.stats('demo-roofing').calls).toBe(0);
    // The Postgres schema enforces the same rule with row-level security: see db/tests/rls.sql (run in CI).
    expect(readFileSync(join(root, 'db/migrations/001_schema.sql'), 'utf8')).toMatch(/ENABLE ROW LEVEL SECURITY/);
  });

  it.skip('T17 deployment rollback restores the previous stable version (Not Tested: no staging deployment yet)', () => {});
  it.skip('T18 an operator follows the runbook unaided (Not Tested: needs a human operator walkthrough)', () => {});

  it('n8n: 18 workflow exports exist and contain no credentials', () => {
    const dir = join(root, 'n8n/workflows');
    const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
    expect(files).toHaveLength(18);
    for (const f of files) {
      const wf = JSON.parse(readFileSync(join(dir, f), 'utf8'));
      const names = new Set(wf.nodes.map((n: { name: string }) => n.name));
      expect(names.size).toBe(wf.nodes.length);
      for (const [from, out] of Object.entries(wf.connections as Record<string, { main: { node: string }[][] }>)) {
        expect(names.has(from)).toBe(true);
        for (const branch of out.main) for (const c of branch) expect(names.has(c.node)).toBe(true);
      }
      for (const n of wf.nodes) expect(n.credentials).toBeUndefined();
      expect(JSON.stringify(wf)).not.toMatch(/pat-na1-|sk-[A-Za-z0-9]{20}|Bearer [A-Za-z0-9]{20}/);
    }
  });
});
