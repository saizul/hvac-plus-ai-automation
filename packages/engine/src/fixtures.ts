import type { IntakeInput } from './intake.js';

/** Synthetic callers. 555-01xx numbers and example.com addresses are reserved for fiction. */
export const DEMO_TENANT = 'tx-comfort-hvac';

let n = 0;
export function makeIntake(over: Partial<IntakeInput> & { issue?: string; zip?: string } = {}): IntakeInput {
  n += 1;
  const id = String(n).padStart(3, '0');
  const { issue, zip, ...rest } = over;
  return {
    event_id: `evt_demo_${id}`,
    call_id: `call_demo_${id}`,
    tenant_id: DEMO_TENANT,
    customer: {
      first_name: 'John',
      last_name: 'Smith',
      phone: `+1202555${String(100 + n).slice(-4).padStart(4, '0')}`,
      email: `caller${id}@example.com`,
      city: 'Houston',
      state: 'Texas',
      zip_code: zip ?? '77001',
    },
    service: { category: 'AC Repair', issue: issue ?? 'AC making a rattling noise', property_type: 'Residential', urgency: 'Normal' },
    intent: 'service_request',
    booking: { preferred_date: '2026-12-01', preferred_time: 'Morning', timezone: 'America/Chicago' },
    recording_consent: true,
    ...rest,
  };
}

export const sampleConversation = [
  { who: 'agent', text: "Thank you for calling Texas Comfort HVAC. I'm the virtual assistant. How can I help you today?" },
  { who: 'caller', text: "My air conditioner is running, but it's not cooling the house." },
  { who: 'agent', text: "I'm sorry to hear that. I can request a service visit for you. May I have your name and the service address?" },
  { who: 'caller', text: "John Smith. I'm in Houston, 77001." },
  { who: 'agent', text: 'Thank you, John. What day and time would work best for a technician?' },
  { who: 'caller', text: 'Tomorrow morning, if possible.' },
  {
    who: 'agent',
    text: "I've recorded a request for tomorrow morning. It is not confirmed yet: our service team will check availability and confirm by text or email.",
  },
] as const;

export const demoCallers: { first: string; last: string; category: string; issue: string; zip?: string; urgency?: 'High' | 'Normal' }[] = [
  { first: 'John', last: 'Smith', category: 'AC Repair', issue: 'AC running but not cooling' },
  { first: 'Sarah', last: 'Miller', category: 'Heating Repair', issue: 'Furnace short cycling at night' },
  { first: 'David', last: 'Reyes', category: 'Installation', issue: 'Quote for a new heat pump' },
  { first: 'Emily', last: 'Tran', category: 'Maintenance', issue: 'Annual tune-up before summer' },
  { first: 'Marcus', last: 'Lee', category: 'AC Repair', issue: 'I smell gas near the furnace closet' },
  { first: 'Priya', last: 'Shah', category: 'Thermostat', issue: 'Thermostat screen is blank' },
  { first: 'Tom', last: 'Baker', category: 'AC Repair', issue: 'Unit not cooling, elderly parent at home', urgency: 'High' },
  { first: 'Ana', last: 'Lopez', category: 'Ductwork', issue: 'Weak airflow upstairs', zip: '90210' },
];
