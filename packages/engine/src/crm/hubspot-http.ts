import { IntegrationError, classifyStatus } from '../retry.js';
import type { CrmAdapter, CrmRecord, Props } from './adapter.js';

/**
 * HubSpot CRM v3 adapter (private-app token). Implemented against the public v3
 * objects API but NOT verified against a live portal in this repository: it is
 * unit-tested with a stubbed fetch only. See docs/STATUS.md.
 *
 * Requires custom properties `hvacplus_source_event_id` on contacts and deals.
 */
export class HubSpotHttp implements CrmAdapter {
  readonly name = 'hubspot';
  constructor(
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly base = 'https://api.hubapi.com',
    private readonly timeoutMs = 10_000,
  ) {
    if (!token) throw new Error('HubSpot token is required (HUBSPOT_PRIVATE_APP_TOKEN)');
  }

  private async req<T>(method: string, path: string, body?: unknown, write = false): Promise<T | null> {
    let res: Response;
    try {
      res = await this.fetchImpl(this.base + path, {
        method,
        headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      // A write that timed out may still have landed: reconcile, do not blindly retry.
      throw new IntegrationError(`HubSpot ${method} ${path} failed: ${(e as Error).message}`, write ? 'uncertain' : 'transient');
    }
    if (res.status === 404 && method === 'GET') return null;
    if (!res.ok) throw new IntegrationError(`HubSpot ${method} ${path} -> ${res.status}`, classifyStatus(res.status), res.status);
    return (await res.json()) as T;
  }

  private async search(object: 'contacts' | 'deals', property: string, value: string): Promise<CrmRecord | null> {
    const r = await this.req<{ results: CrmRecord[] }>('POST', `/crm/v3/objects/${object}/search`, {
      filterGroups: [{ filters: [{ propertyName: property, operator: 'EQ', value }] }],
      properties: ['email', 'phone', 'firstname', 'lastname', 'hvacplus_source_event_id'],
      limit: 1,
    });
    return r?.results[0] ?? null;
  }

  async searchContact(by: { email?: string; phone?: string; sourceEventId?: string }): Promise<CrmRecord | null> {
    if (by.sourceEventId) {
      const hit = await this.search('contacts', 'hvacplus_source_event_id', by.sourceEventId);
      if (hit) return hit;
    }
    if (by.email) {
      const hit = await this.search('contacts', 'email', by.email);
      if (hit) return hit;
    }
    return by.phone ? this.search('contacts', 'phone', by.phone) : null;
  }

  async createContact(props: Props): Promise<CrmRecord> {
    return (await this.req<CrmRecord>('POST', '/crm/v3/objects/contacts', { properties: props }, true))!;
  }

  async updateContact(id: string, props: Props): Promise<CrmRecord> {
    return (await this.req<CrmRecord>('PATCH', `/crm/v3/objects/contacts/${encodeURIComponent(id)}`, { properties: props }, true))!;
  }

  async getContact(id: string, properties: string[]): Promise<CrmRecord | null> {
    const q = encodeURIComponent(properties.join(','));
    return this.req<CrmRecord>('GET', `/crm/v3/objects/contacts/${encodeURIComponent(id)}?properties=${q}`);
  }

  async searchDeal(sourceEventId: string): Promise<CrmRecord | null> {
    return this.search('deals', 'hvacplus_source_event_id', sourceEventId);
  }

  async createDeal(props: Props, contactId: string): Promise<CrmRecord> {
    return (await this.req<CrmRecord>(
      'POST',
      '/crm/v3/objects/deals',
      {
        properties: props,
        // 3 = HubSpot-defined deal-to-contact association
        associations: [{ to: { id: contactId }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 3 }] }],
      },
      true,
    ))!;
  }

  async getDeal(id: string, properties: string[]): Promise<CrmRecord | null> {
    const q = encodeURIComponent(properties.join(','));
    return this.req<CrmRecord>('GET', `/crm/v3/objects/deals/${encodeURIComponent(id)}?properties=${q}`);
  }
}
