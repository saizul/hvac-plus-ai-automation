import type { IndustryConfig } from './config/industry.js';
import type { Intake } from './intake.js';

export type LeadCategory =
  | 'Emergency'
  | 'High Priority'
  | 'Qualified'
  | 'General Inquiry'
  | 'Unqualified'
  | 'Existing Customer'
  | 'Spam';

export type LeadAction =
  | 'immediate_human_escalation'
  | 'priority_service_request'
  | 'crm_and_booking_request'
  | 'information_provided'
  | 'record_and_close'
  | 'existing_record_lookup'
  | 'flag_for_review';

export interface Qualification {
  category: LeadCategory;
  action: LeadAction;
  reasons: string[];
  in_service_area: boolean;
  escalate: boolean;
}

const ACTION: Record<LeadCategory, LeadAction> = {
  Emergency: 'immediate_human_escalation',
  'High Priority': 'priority_service_request',
  Qualified: 'crm_and_booking_request',
  'General Inquiry': 'information_provided',
  Unqualified: 'record_and_close',
  'Existing Customer': 'existing_record_lookup',
  Spam: 'flag_for_review',
};

const has = (text: string, words: string[]) => words.filter((w) => text.includes(w.toLowerCase()));

export function inServiceArea(cfg: IndustryConfig, zip: string, state?: string): boolean {
  const zipOk = cfg.service_area.zip_prefixes.some((p) => zip.startsWith(p));
  const stateOk = !state || cfg.service_area.states.some((s) => s.toLowerCase() === state.toLowerCase());
  return zipOk && stateOk;
}

/**
 * Deterministic, configurable lead rules. Order matters: safety first, then spam,
 * then area/category eligibility, then urgency. The LLM never decides the category alone.
 */
export function qualify(intake: Intake, cfg: IndustryConfig, opts: { existingCustomer?: boolean } = {}): Qualification {
  const text = `${intake.service.issue} ${intake.transcript_summary ?? ''}`.toLowerCase();
  const reasons: string[] = [];
  const area = inServiceArea(cfg, intake.customer.zip_code, intake.customer.state);
  const done = (category: LeadCategory): Qualification => ({
    category,
    action: ACTION[category],
    reasons,
    in_service_area: area,
    escalate: category === 'Emergency' || intake.intent === 'human_requested',
  });

  const danger = has(text, cfg.emergency_keywords);
  if (danger.length || intake.service.urgency === 'Emergency') {
    reasons.push(danger.length ? `safety keywords: ${danger.join(', ')}` : 'caller marked emergency');
    return done('Emergency');
  }
  const spam = has(text, cfg.spam_keywords);
  if (spam.length) {
    reasons.push(`spam keywords: ${spam.join(', ')}`);
    return done('Spam');
  }
  if (intake.intent === 'information') {
    reasons.push('caller asked for information only');
    return done('General Inquiry');
  }
  if (!area) {
    reasons.push(`ZIP ${intake.customer.zip_code} is outside the service area`);
    return done('Unqualified');
  }
  if (!cfg.service_categories.includes(intake.service.category)) {
    reasons.push(`service "${intake.service.category}" is not offered`);
    return done('Unqualified');
  }
  if (opts.existingCustomer) reasons.push('matched an existing customer record');
  const hot = has(text, cfg.high_priority_keywords);
  if (hot.length || intake.service.urgency === 'High') {
    reasons.push(hot.length ? `priority keywords: ${hot.join(', ')}` : 'caller marked high urgency');
    return done('High Priority');
  }
  if (opts.existingCustomer) return done('Existing Customer');
  reasons.push('in area, offered service, booking intent');
  return done('Qualified');
}

/** Categories that create a CRM record and a booking request. */
export const bookable = (c: LeadCategory) => c === 'Qualified' || c === 'High Priority' || c === 'Existing Customer';
