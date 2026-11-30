import { IntegrationError } from '../retry.js';
import type { CrmAdapter, CrmRecord, Props } from './adapter.js';

export type FailureMode =
  | { kind: 'transient'; times: number; status?: number }
  | { kind: 'permanent'; status?: number }
  | { kind: 'uncertain'; times: number }
  | { kind: 'drop_property'; property: string };

/**
 * In-memory stand-in for a HubSpot portal. Behaves like the real API for the calls
 * the engine uses and lets tests and the demo inject failures. No network.
 */
export class MockHubSpot implements CrmAdapter {
  readonly name = 'hubspot-mock';
  contacts = new Map<string, CrmRecord>();
  deals = new Map<string, CrmRecord & { contactId: string }>();
  calls: { op: string; ok: boolean }[] = [];
  private seq = 1000;
  private failure: FailureMode | null = null;

  /** Inject a failure for the next write calls. */
  failNext(mode: FailureMode | null): void {
    this.failure = mode ? { ...mode } : null;
  }

  private gate(op: string, isWrite: boolean): 'ok' | 'after' {
    const f = this.failure;
    if (!f || !isWrite || f.kind === 'drop_property') return 'ok';
    if (f.kind === 'permanent') {
      this.calls.push({ op, ok: false });
      throw new IntegrationError(`HubSpot ${op} rejected (${f.status ?? 400})`, 'permanent', f.status ?? 400);
    }
    if (f.times <= 0) {
      this.failure = null;
      return 'ok';
    }
    f.times -= 1;
    this.calls.push({ op, ok: false });
    if (f.kind === 'uncertain') return 'after';
    throw new IntegrationError(`HubSpot ${op} unavailable (${f.status ?? 503})`, 'transient', f.status ?? 503);
  }

  private store(props: Props): Props {
    const p = { ...props };
    if (this.failure?.kind === 'drop_property') delete p[this.failure.property];
    return p;
  }

  async searchContact(by: { email?: string; phone?: string; sourceEventId?: string }): Promise<CrmRecord | null> {
    this.calls.push({ op: 'searchContact', ok: true });
    for (const c of this.contacts.values()) {
      if (by.email && c.properties.email === by.email) return structuredClone(c);
      if (by.phone && c.properties.phone === by.phone) return structuredClone(c);
      if (by.sourceEventId && c.properties.hvacplus_source_event_id === by.sourceEventId) return structuredClone(c);
    }
    return null;
  }

  async createContact(props: Props): Promise<CrmRecord> {
    const g = this.gate('createContact', true);
    const rec = { id: String(++this.seq), properties: this.store(props) };
    this.contacts.set(rec.id, rec);
    if (g === 'after') throw new IntegrationError('HubSpot createContact timed out after send', 'uncertain');
    this.calls.push({ op: 'createContact', ok: true });
    return structuredClone(rec);
  }

  async updateContact(id: string, props: Props): Promise<CrmRecord> {
    const g = this.gate('updateContact', true);
    const cur = this.contacts.get(id);
    if (!cur) throw new IntegrationError(`contact ${id} not found`, 'permanent', 404);
    cur.properties = { ...cur.properties, ...this.store(props) };
    if (g === 'after') throw new IntegrationError('HubSpot updateContact timed out after send', 'uncertain');
    this.calls.push({ op: 'updateContact', ok: true });
    return structuredClone(cur);
  }

  async getContact(id: string, properties: string[]): Promise<CrmRecord | null> {
    this.calls.push({ op: 'getContact', ok: true });
    const c = this.contacts.get(id);
    if (!c) return null;
    return { id, properties: Object.fromEntries(properties.filter((k) => k in c.properties).map((k) => [k, c.properties[k]!])) };
  }

  async searchDeal(sourceEventId: string): Promise<CrmRecord | null> {
    this.calls.push({ op: 'searchDeal', ok: true });
    for (const d of this.deals.values()) if (d.properties.hvacplus_source_event_id === sourceEventId) return structuredClone(d);
    return null;
  }

  async createDeal(props: Props, contactId: string): Promise<CrmRecord> {
    const g = this.gate('createDeal', true);
    const rec = { id: String(++this.seq), properties: this.store(props), contactId };
    this.deals.set(rec.id, rec);
    if (g === 'after') throw new IntegrationError('HubSpot createDeal timed out after send', 'uncertain');
    this.calls.push({ op: 'createDeal', ok: true });
    return structuredClone(rec);
  }

  async getDeal(id: string, properties: string[]): Promise<CrmRecord | null> {
    this.calls.push({ op: 'getDeal', ok: true });
    const d = this.deals.get(id);
    if (!d) return null;
    return { id, properties: Object.fromEntries(properties.filter((k) => k in d.properties).map((k) => [k, d.properties[k]!])) };
  }
}
