import { hvac } from './hvac.js';
import { roofing } from './roofing.js';
import { restoration } from './restoration.js';

export interface IndustryConfig {
  industry: string;
  product: string;
  business: { name: string; timezone: string; phone_display: string; hours: { open: string; close: string; days: number[] } };
  service_area: { states: string[]; zip_prefixes: string[] };
  service_categories: string[];
  emergency_keywords: string[];
  high_priority_keywords: string[];
  spam_keywords: string[];
  escalation: { ack_timeout_seconds: number; channels: string[]; fallback: string };
  booking: { slot_labels: string[]; requires_operator_confirmation: boolean };
  crm: { pipeline: string; dealstage: string; property_map: Record<string, string> };
  voice: { greeting: string; safety_script: string };
}

export const industries: Record<string, IndustryConfig> = { hvac, roofing, restoration };

export function loadIndustry(key: string): IndustryConfig {
  const c = industries[key];
  if (!c) throw new Error(`unknown industry "${key}" (known: ${Object.keys(industries).join(', ')})`);
  return c;
}
