import { describe, expect, it, vi } from 'vitest';
import { parseIntake, missingFields } from '../src/intake.js';
import { qualify, inServiceArea, bookable } from '../src/qualify.js';
import { canTransition, assertTransition, InvalidTransitionError, bookingStates, transitions } from '../src/booking.js';
import { decide, classifyStatus, IntegrationError } from '../src/retry.js';
import { authorize, AccessDenied, redact } from '../src/security.js';
import { sign, verifyWebhook } from '../src/webhook.js';
import { hvac } from '../src/config/hvac.js';
import { industries, loadIndustry } from '../src/config/industry.js';
import { makeIntake } from '../src/fixtures.js';
import { HubSpotHttp } from '../src/crm/hubspot-http.js';
import { mapContact, diff } from '../src/crm/sync.js';

const ok = (over = {}) => {
  const r = parseIntake(makeIntake(over));
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.value;
};

describe('intake schema', () => {
  it('accepts the documented payload and applies defaults', () => {
    const v = ok();
    expect(v.service.property_type).toBe('Residential');
    expect(v.intent).toBe('service_request');
  });
  it.each([
    ['phone', { customer: { first_name: 'A', phone: '555-0100', zip_code: '77001' } }, 'customer.phone'],
    ['zip', { customer: { first_name: 'A', phone: '+12025550100', zip_code: '7700' } }, 'customer.zip_code'],
    ['email', { customer: { first_name: 'A', phone: '+12025550100', zip_code: '77001', email: 'nope' } }, 'customer.email'],
  ])('rejects a bad %s with a field path', (_n, over, path) => {
    const r = parseIntake(makeIntake(over as never));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.map((e) => e.path)).toContain(path);
  });
  it('rejects non-objects without throwing', () => {
    expect(parseIntake(null).ok).toBe(false);
    expect(parseIntake('x').ok).toBe(false);
  });
  it('rejects an unknown urgency', () => {
    expect(parseIntake(makeIntake({ service: { category: 'AC Repair', issue: 'x y', urgency: 'Panic' as never } })).ok).toBe(false);
  });
  it('lists the fields the agent still has to ask for', () => {
    expect(missingFields({ customer: { first_name: 'A' }, service: { category: 'AC Repair' } })).toEqual([
      'customer.phone',
      'customer.zip_code',
      'service.issue',
    ]);
    expect(missingFields({})).toHaveLength(5);
  });
});

describe('qualification rules', () => {
  it.each([
    ['I smell gas in the hallway', 'Emergency'],
    ['carbon monoxide detector is beeping', 'Emergency'],
    ['there is smoke coming from the vent', 'Emergency'],
    ['AC is not cooling at all', 'High Priority'],
    ['no heat and we have a baby', 'High Priority'],
    ['annual tune-up please', 'Qualified'],
    ['press 1 for your extended warranty', 'Spam'],
  ])('"%s" -> %s', (issue, cat) => {
    expect(qualify(ok({ issue }), hvac).category).toBe(cat);
  });
  it('safety wins over spam and area checks', () => {
    expect(qualify(ok({ issue: 'smell gas, also seo services', zip: '90210' }), hvac).category).toBe('Emergency');
  });
  it('out-of-area ZIP is Unqualified', () => {
    const q = qualify(ok({ zip: '90210' }), hvac);
    expect(q.category).toBe('Unqualified');
    expect(q.in_service_area).toBe(false);
  });
  it('service not offered is Unqualified', () => {
    expect(qualify(ok({ service: { category: 'Roofing', issue: 'roof leak' } }), hvac).category).toBe('Unqualified');
  });
  it('information intent is a General Inquiry', () => {
    expect(qualify(ok({ intent: 'information' }), hvac).category).toBe('General Inquiry');
  });
  it('existing customer is recognised, priority still wins', () => {
    expect(qualify(ok(), hvac, { existingCustomer: true }).category).toBe('Existing Customer');
    expect(qualify(ok({ issue: 'not cooling' }), hvac, { existingCustomer: true }).category).toBe('High Priority');
  });
  it('caller-marked urgency is respected', () => {
    expect(qualify(ok({ service: { category: 'AC Repair', issue: 'odd noise', urgency: 'High' } }), hvac).category).toBe('High Priority');
    expect(qualify(ok({ service: { category: 'AC Repair', issue: 'odd noise', urgency: 'Emergency' } }), hvac).escalate).toBe(true);
  });
  it('human request escalates without changing category', () => {
    const q = qualify(ok({ intent: 'human_requested' }), hvac);
    expect(q.escalate).toBe(true);
    expect(q.category).toBe('Qualified');
  });
  it('service area needs ZIP prefix and matching state', () => {
    expect(inServiceArea(hvac, '77001', 'TX')).toBe(true);
    expect(inServiceArea(hvac, '77001', 'Ohio')).toBe(false);
    expect(inServiceArea(hvac, '78701')).toBe(false);
  });
  it('bookable categories', () => {
    expect(bookable('Qualified') && bookable('High Priority') && bookable('Existing Customer')).toBe(true);
    expect(bookable('Emergency') || bookable('Spam') || bookable('Unqualified')).toBe(false);
  });
});

describe('industry configs', () => {
  it('ships hvac, roofing and restoration with the same shape', () => {
    expect(Object.keys(industries).sort()).toEqual(['hvac', 'restoration', 'roofing']);
    for (const c of Object.values(industries)) {
      expect(c.service_categories.length).toBeGreaterThan(3);
      expect(c.crm.property_map['event_id']).toBe('hvacplus_source_event_id');
    }
  });
  it('the same engine rules apply to roofing', () => {
    const r = loadIndustry('roofing');
    const v = ok({ zip: '75201', service: { category: 'Leak Repair', issue: 'active leak in bedroom' } });
    expect(qualify(v, r).category).toBe('High Priority');
    expect(qualify(ok({ zip: '75201', service: { category: 'Leak Repair', issue: 'tree on roof' } }), r).category).toBe('Emergency');
  });
  it('unknown industry throws a clear error', () => {
    expect(() => loadIndustry('pest')).toThrow(/unknown industry "pest"/);
  });
});

describe('booking state machine', () => {
  it('allows the documented happy path', () => {
    for (const [a, b] of [
      ['Requested', 'Pending'],
      ['Pending', 'Confirmed'],
      ['Confirmed', 'Assigned'],
      ['Assigned', 'Completed'],
    ] as const)
      expect(canTransition(a, b)).toBe(true);
  });
  it('terminal states have no exits', () => {
    expect(transitions.Completed).toEqual([]);
    expect(transitions.Cancelled).toEqual([]);
  });
  it('rejects skipping to Completed', () => {
    expect(() => assertTransition('Requested', 'Completed')).toThrow(InvalidTransitionError);
  });
  it('every state is covered', () => {
    expect(Object.keys(transitions).sort()).toEqual([...bookingStates].sort());
  });
});

describe('retry policy', () => {
  const transient = new IntegrationError('503', 'transient', 503);
  it('backs off 30s, 2m, 5m then dead-letters', () => {
    expect(decide(transient, 1)).toEqual({ action: 'retry', attempt: 2, delaySeconds: 30 });
    expect(decide(transient, 2)).toEqual({ action: 'retry', attempt: 3, delaySeconds: 120 });
    expect(decide(transient, 3)).toEqual({ action: 'retry', attempt: 4, delaySeconds: 300 });
    expect(decide(transient, 4).action).toBe('dead_letter');
  });
  it('never retries auth or validation errors', () => {
    expect(decide(new IntegrationError('401', 'permanent', 401), 1).action).toBe('dead_letter');
  });
  it('reconciles uncertain outcomes instead of retrying blindly', () => {
    expect(decide(new IntegrationError('timeout', 'uncertain'), 1)).toEqual({ action: 'reconcile' });
  });
  it('classifies HTTP statuses', () => {
    expect([429, 500, 503, 408].map(classifyStatus)).toEqual(['transient', 'transient', 'transient', 'transient']);
    expect([400, 401, 403, 404, 409].map(classifyStatus).every((k) => k === 'permanent')).toBe(true);
  });
  it('unknown errors count as transient', () => {
    expect(decide(new Error('boom'), 1).action).toBe('retry');
  });
});

describe('security', () => {
  const secret = 'whsec_test_only';
  const now = 1_800_000_000_000;
  const ts = now / 1000;
  it('accepts a valid signature', () => {
    expect(verifyWebhook(secret, '{"a":1}', sign(secret, ts, '{"a":1}'), ts, now)).toEqual({ ok: true });
  });
  it('rejects tampered bodies, missing headers and stale timestamps', () => {
    expect(verifyWebhook(secret, '{"a":2}', sign(secret, ts, '{"a":1}'), ts, now)).toEqual({ ok: false, reason: 'bad_signature' });
    expect(verifyWebhook(secret, '{}', undefined, ts, now)).toEqual({ ok: false, reason: 'missing' });
    expect(verifyWebhook(secret, '{}', sign(secret, ts - 600, '{}'), ts - 600, now)).toEqual({ ok: false, reason: 'stale' });
    expect(verifyWebhook(secret, '{}', 'abcd', ts, now)).toEqual({ ok: false, reason: 'bad_signature' });
  });
  it('RBAC: viewer can read but not acknowledge', () => {
    const v = { userId: 'v', tenantId: 't1', role: 'viewer' as const };
    expect(() => authorize(v, 'calls:read', 't1')).not.toThrow();
    expect(() => authorize(v, 'handoffs:ack', 't1')).toThrow(AccessDenied);
    expect(() => authorize(undefined, 'calls:read', 't1')).toThrow(/not authenticated/);
  });
  it('tenant scope is enforced even for admins', () => {
    expect(() => authorize({ userId: 'a', tenantId: 't2', role: 'admin' }, 'calls:read', 't1')).toThrow(/not a member/);
  });
  it('redacts phones and emails from log text', () => {
    expect(redact('call +1 202-555-0142 or jo@example.com')).toBe('call [phone] or [email]');
  });
});

describe('CRM mapping', () => {
  it('maps intake fields through the configurable property map', () => {
    const p = mapContact(ok(), hvac);
    expect(p).toMatchObject({ firstname: 'John', lastname: 'Smith', zip: '77001', hvacplus_source_event_id: expect.stringMatching(/^evt_demo_/) });
  });
  it('diff reports missing and changed fields', () => {
    expect(diff({ a: '1', b: '2' }, { a: '1' })).toEqual(['b: expected "2", got "(missing)"']);
  });
});

describe('HubSpot HTTP adapter (stubbed fetch, no network)', () => {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  it('requires a token', () => {
    expect(() => new HubSpotHttp('')).toThrow(/token is required/);
  });
  it('creates a contact with a bearer token against the v3 objects API', async () => {
    const f = vi.fn().mockResolvedValue(json(201, { id: '51', properties: { email: 'a@example.com' } }));
    const hs = new HubSpotHttp('pat-test', f as unknown as typeof fetch);
    const r = await hs.createContact({ email: 'a@example.com' });
    expect(r.id).toBe('51');
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe('https://api.hubapi.com/crm/v3/objects/contacts');
    expect(init.method).toBe('POST');
    expect(init.headers.authorization).toBe('Bearer pat-test');
  });
  it('associates a new deal to the contact', async () => {
    const f = vi.fn().mockResolvedValue(json(201, { id: '77', properties: {} }));
    await new HubSpotHttp('pat-test', f as unknown as typeof fetch).createDeal({ dealname: 'x' }, '51');
    const body = JSON.parse(f.mock.calls[0]![1].body);
    expect(body.associations[0]).toEqual({ to: { id: '51' }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 3 }] });
  });
  it('maps 429 to transient, 401 to permanent, network failure on write to uncertain', async () => {
    const mk = (r: Response | Error) =>
      new HubSpotHttp('pat-test', (r instanceof Error ? vi.fn().mockRejectedValue(r) : vi.fn().mockResolvedValue(r)) as unknown as typeof fetch);
    await expect(mk(json(429, {})).createContact({})).rejects.toMatchObject({ kind: 'transient', status: 429 });
    await expect(mk(json(401, {})).createContact({})).rejects.toMatchObject({ kind: 'permanent', status: 401 });
    await expect(mk(new Error('socket hang up')).createContact({})).rejects.toMatchObject({ kind: 'uncertain' });
    await expect(mk(new Error('socket hang up')).getContact('1', ['email'])).rejects.toMatchObject({ kind: 'transient' });
  });
  it('returns null for a missing record on GET', async () => {
    const f = vi.fn().mockResolvedValue(json(404, {}));
    expect(await new HubSpotHttp('pat-test', f as unknown as typeof fetch).getContact('9', ['email'])).toBeNull();
  });
  it('searches by source event id first', async () => {
    const f = vi.fn().mockResolvedValue(json(200, { results: [{ id: '5', properties: {} }] }));
    const r = await new HubSpotHttp('pat-test', f as unknown as typeof fetch).searchContact({ sourceEventId: 'evt_1', email: 'a@example.com' });
    expect(r?.id).toBe('5');
    expect(JSON.parse(f.mock.calls[0]![1].body).filterGroups[0].filters[0]).toEqual({ propertyName: 'hvacplus_source_event_id', operator: 'EQ', value: 'evt_1' });
  });
});
