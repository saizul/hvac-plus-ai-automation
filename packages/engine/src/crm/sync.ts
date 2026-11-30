import type { IndustryConfig } from '../config/industry.js';
import type { Intake } from '../intake.js';
import { IntegrationError } from '../retry.js';
import type { CrmAdapter, Props } from './adapter.js';

export interface SyncResult {
  contactId: string;
  dealId: string;
  created: { contact: boolean; deal: boolean };
  verified: true;
}

function get(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj);
}

/** Map intake fields to CRM properties using the industry's configurable property map. */
export function mapContact(intake: Intake, cfg: IndustryConfig): Props {
  const out: Props = {};
  for (const [src, dest] of Object.entries(cfg.crm.property_map)) {
    const v = get(intake, src);
    if (v !== undefined && v !== null && v !== '') out[dest] = String(v);
  }
  return out;
}

export function mapDeal(intake: Intake, cfg: IndustryConfig, category: string): Props {
  const name = `${intake.service.category} - ${intake.customer.first_name} ${intake.customer.last_name}`.trim();
  return {
    dealname: name,
    pipeline: cfg.crm.pipeline,
    dealstage: cfg.crm.dealstage,
    service_category: intake.service.category,
    lead_category: category,
    hvacplus_source_event_id: intake.event_id,
  };
}

export function diff(expected: Props, actual: Props): string[] {
  return Object.entries(expected)
    .filter(([k, v]) => actual[k] !== v)
    .map(([k, v]) => `${k}: expected "${v}", got "${actual[k] ?? '(missing)'}"`);
}

/**
 * Search-first upsert of contact + deal, then read both back and compare.
 * Safe to re-run after an uncertain outcome: it finds what a lost response created
 * instead of creating a second record. A success response alone is never trusted.
 */
export async function syncToCrm(crm: CrmAdapter, intake: Intake, cfg: IndustryConfig, category: string, knownContactId?: string): Promise<SyncResult> {
  const contactProps = mapContact(intake, cfg);
  const existing = knownContactId
    ? { id: knownContactId }
    : await crm.searchContact({ email: intake.customer.email, phone: intake.customer.phone });
  const contact = existing ? await crm.updateContact(existing.id, contactProps) : await crm.createContact(contactProps);

  const dealProps = mapDeal(intake, cfg, category);
  const foundDeal = await crm.searchDeal(intake.event_id);
  const deal = foundDeal ?? (await crm.createDeal(dealProps, contact.id));

  const backC = await crm.getContact(contact.id, Object.keys(contactProps));
  const backD = await crm.getDeal(deal.id, Object.keys(dealProps));
  if (!backC || !backD) throw new IntegrationError('readback failed: record not found after write', 'transient');
  // hvacplus_source_event_id on the contact is the first event only; skip it on updates.
  const expectC = existing ? Object.fromEntries(Object.entries(contactProps).filter(([k]) => k !== 'hvacplus_source_event_id')) : contactProps;
  const problems = [...diff(expectC, backC.properties), ...diff(dealProps, backD.properties)];
  if (problems.length) throw new IntegrationError(`readback mismatch: ${problems.join('; ')}`, 'permanent');
  return { contactId: contact.id, dealId: deal.id, created: { contact: !existing, deal: !foundDeal }, verified: true };
}
