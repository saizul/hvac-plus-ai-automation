import { z } from 'zod';

/** E.164 phone, e.g. +12025550142. */
const phone = z.string().regex(/^\+[1-9]\d{7,14}$/, 'phone must be E.164, e.g. +12025550142');
const zip = z.string().regex(/^\d{5}(-\d{4})?$/, 'zip_code must be a 5-digit U.S. ZIP');

export const urgencyLevels = ['Emergency', 'High', 'Normal', 'Low'] as const;
export const propertyTypes = ['Residential', 'Commercial'] as const;

export const intakeSchema = z.object({
  event_id: z.string().min(3).max(128),
  call_id: z.string().min(3).max(128),
  tenant_id: z.string().min(3).max(64),
  occurred_at: z.string().datetime().optional(),
  customer: z.object({
    first_name: z.string().trim().min(1).max(80),
    last_name: z.string().trim().max(80).default(''),
    phone,
    email: z.string().email().optional(),
    street: z.string().max(200).optional(),
    city: z.string().max(80).optional(),
    state: z.string().max(40).optional(),
    zip_code: zip,
  }),
  service: z.object({
    category: z.string().min(2).max(60),
    issue: z.string().min(2).max(1000),
    property_type: z.enum(propertyTypes).default('Residential'),
    urgency: z.enum(urgencyLevels).default('Normal'),
  }),
  intent: z.enum(['service_request', 'information', 'human_requested', 'other']).default('service_request'),
  booking: z
    .object({
      preferred_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      preferred_time: z.enum(['Morning', 'Afternoon', 'Evening', 'Any']),
      timezone: z.string().min(3),
    })
    .optional(),
  transcript_summary: z.string().max(4000).optional(),
  recording_consent: z.boolean().default(false),
});

export type Intake = z.infer<typeof intakeSchema>;
export type IntakeInput = z.input<typeof intakeSchema>;

export interface IntakeError {
  path: string;
  message: string;
}

/** Validate a voice-agent intake payload. Never throws; returns field-level errors. */
export function parseIntake(raw: unknown): { ok: true; value: Intake } | { ok: false; errors: IntakeError[] } {
  const r = intakeSchema.safeParse(raw);
  if (r.success) return { ok: true, value: r.data };
  return {
    ok: false,
    errors: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
  };
}

/** Required fields the voice agent must still ask for (used to drive follow-up questions). */
export function missingFields(partial: Record<string, unknown>): string[] {
  const c = (partial.customer ?? {}) as Record<string, unknown>;
  const s = (partial.service ?? {}) as Record<string, unknown>;
  const need: [string, unknown][] = [
    ['customer.first_name', c.first_name],
    ['customer.phone', c.phone],
    ['customer.zip_code', c.zip_code],
    ['service.category', s.category],
    ['service.issue', s.issue],
  ];
  return need.filter(([, v]) => v === undefined || v === null || v === '').map(([k]) => k);
}
