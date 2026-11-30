import { bookable, qualify, type Qualification } from './qualify.js';
import { assertTransition, notifyOn, type BookingState } from './booking.js';
import type { IndustryConfig } from './config/industry.js';
import type { CrmAdapter } from './crm/adapter.js';
import { syncToCrm } from './crm/sync.js';
import { parseIntake, type Intake, type IntakeError } from './intake.js';
import { decide, defaultPolicy, IntegrationError, type RetryPolicy } from './retry.js';
import { authorize, redact, type Principal } from './security.js';

export interface Mailer {
  send(msg: { to: string; subject: string; text: string }): Promise<{ id: string }>;
}

/** Controlled demo inbox: every message is captured, nothing leaves the process. */
export class TestInbox implements Mailer {
  messages: { id: string; to: string; subject: string; text: string }[] = [];
  failTimes = 0;
  async send(msg: { to: string; subject: string; text: string }) {
    if (this.failTimes > 0) {
      this.failTimes -= 1;
      throw new IntegrationError('mail provider unavailable', 'transient', 503);
    }
    const id = `msg_${this.messages.length + 1}`;
    this.messages.push({ id, ...msg });
    return { id };
  }
}

export type JobType = 'crm.sync' | 'email.customer' | 'handoff.notify';
export interface Job {
  id: string;
  tenant_id: string;
  type: JobType;
  ref: string;
  template?: string;
  attempts: number;
  status: 'pending' | 'done' | 'dead';
  next_run_at: number;
  last_error?: string;
}

export interface Booking {
  id: string;
  tenant_id: string;
  source_event_id: string;
  customer_id: string;
  service: string;
  preferred_date?: string;
  preferred_time?: string;
  status: BookingState;
  crm_verified: boolean;
  history: { at: number; from: BookingState | null; to: BookingState; by: string }[];
}

export interface Handoff {
  id: string;
  tenant_id: string;
  call_id: string;
  reason: string;
  priority: 'urgent' | 'normal';
  status: 'open' | 'notified' | 'acknowledged' | 'callback_queue';
  assigned_to?: string;
  ack_deadline?: number;
  acknowledged_at?: number;
}

export interface Customer {
  id: string;
  tenant_id: string;
  first_name: string;
  last_name: string;
  phone: string;
  email?: string;
  zip_code: string;
}

export interface CallRecord {
  id: string;
  tenant_id: string;
  event_id: string;
  customer_id: string;
  intake: Intake;
  qualification: Qualification;
  outcome: string;
  received_at: number;
}

export type IngestResult =
  | { status: 'accepted'; call_id: string; booking_id?: string; handoff_id?: string; qualification: Qualification }
  | { status: 'duplicate'; call_id: string }
  | { status: 'invalid'; errors: IntakeError[] }
  | { status: 'unknown_tenant' };

export interface EngineOptions {
  crm: CrmAdapter;
  mailer: Mailer;
  tenants: Record<string, IndustryConfig>;
  now?: () => number;
  policy?: RetryPolicy;
  /** Address all customer email is redirected to while in demo mode. */
  testInbox?: string;
}

const key = (t: string, id: string) => `${t}:${id}`;

/**
 * The durable core. Every inbound event is persisted (and deduplicated on
 * tenant + event_id) before any side effect; side effects run from an outbox
 * with bounded retries, a dead-letter queue and a notification ledger.
 * This in-memory store mirrors the Postgres schema in db/migrations.
 */
export class Engine {
  readonly crm: CrmAdapter;
  readonly mailer: Mailer;
  readonly now: () => number;
  private readonly tenants: Record<string, IndustryConfig>;
  private readonly policy: RetryPolicy;
  private readonly testInbox?: string;
  private seq = 0;

  webhookEvents = new Map<string, { tenant_id: string; event_id: string; received_at: number; call_id: string }>();
  customers = new Map<string, Customer>();
  calls = new Map<string, CallRecord>();
  bookings = new Map<string, Booking>();
  handoffs = new Map<string, Handoff>();
  crmMappings = new Map<string, { tenant_id: string; local_id: string; contact_id: string; deal_id: string; verified_at: number }>();
  notifications = new Map<string, { tenant_id: string; dedupe_key: string; template: string; to: string; provider_id: string; sent_at: number }>();
  jobs = new Map<string, Job>();
  deadLetters = new Map<string, Job & { reason: string; dead_at: number }>();
  integrationLogs: { at: number; tenant_id: string; integration: string; op: string; ok: boolean; detail: string }[] = [];
  auditLogs: { at: number; tenant_id: string; actor: string; action: string; target: string }[] = [];
  duplicatesBlocked = 0;
  recovered = 0;

  constructor(o: EngineOptions) {
    this.crm = o.crm;
    this.mailer = o.mailer;
    this.tenants = o.tenants;
    this.now = o.now ?? Date.now;
    this.policy = o.policy ?? defaultPolicy;
    this.testInbox = o.testInbox;
  }

  private id(prefix: string) {
    return `${prefix}_${String(++this.seq).padStart(4, '0')}`;
  }

  config(tenantId: string): IndustryConfig | undefined {
    return this.tenants[tenantId];
  }

  private audit(tenant_id: string, actor: string, action: string, target: string) {
    this.auditLogs.push({ at: this.now(), tenant_id, actor, action, target });
  }

  private enqueue(tenant_id: string, type: JobType, ref: string, template?: string) {
    const job: Job = { id: this.id('job'), tenant_id, type, ref, template, attempts: 0, status: 'pending', next_run_at: this.now() };
    this.jobs.set(job.id, job);
    return job;
  }

  /** WF-02/WF-13: validate, dedupe and persist an intake event, then queue side effects. */
  ingest(raw: unknown): IngestResult {
    const parsed = parseIntake(raw);
    if (!parsed.ok) return { status: 'invalid', errors: parsed.errors };
    const intake = parsed.value;
    const cfg = this.tenants[intake.tenant_id];
    if (!cfg) return { status: 'unknown_tenant' };

    const ek = key(intake.tenant_id, intake.event_id);
    const seen = this.webhookEvents.get(ek);
    if (seen) {
      this.duplicatesBlocked += 1;
      this.audit(intake.tenant_id, 'system', 'duplicate_event_blocked', intake.event_id);
      return { status: 'duplicate', call_id: seen.call_id };
    }

    const existing = [...this.customers.values()].find((c) => c.tenant_id === intake.tenant_id && c.phone === intake.customer.phone);
    const customer: Customer = existing ?? {
      id: this.id('cus'),
      tenant_id: intake.tenant_id,
      first_name: intake.customer.first_name,
      last_name: intake.customer.last_name,
      phone: intake.customer.phone,
      email: intake.customer.email,
      zip_code: intake.customer.zip_code,
    };
    this.customers.set(customer.id, customer);

    const q = qualify(intake, cfg, { existingCustomer: Boolean(existing) });
    const call: CallRecord = {
      id: intake.call_id,
      tenant_id: intake.tenant_id,
      event_id: intake.event_id,
      customer_id: customer.id,
      intake,
      qualification: q,
      outcome: 'Recorded',
      received_at: this.now(),
    };
    this.webhookEvents.set(ek, { tenant_id: intake.tenant_id, event_id: intake.event_id, received_at: this.now(), call_id: call.id });

    let booking: Booking | undefined;
    if (bookable(q.category)) {
      booking = {
        id: this.id('bkg'),
        tenant_id: intake.tenant_id,
        source_event_id: intake.event_id,
        customer_id: customer.id,
        service: intake.service.category,
        preferred_date: intake.booking?.preferred_date,
        preferred_time: intake.booking?.preferred_time,
        status: 'Requested',
        crm_verified: false,
        history: [{ at: this.now(), from: null, to: 'Requested', by: 'voice-agent' }],
      };
      this.bookings.set(booking.id, booking);
      call.outcome = 'Booking Requested';
      this.enqueue(intake.tenant_id, 'crm.sync', call.id);
      if (intake.customer.email) this.enqueue(intake.tenant_id, 'email.customer', booking.id, 'booking_request_received');
    }

    let handoff: Handoff | undefined;
    if (q.escalate) {
      handoff = {
        id: this.id('hof'),
        tenant_id: intake.tenant_id,
        call_id: call.id,
        reason: q.category === 'Emergency' ? `safety: ${q.reasons.join('; ')}` : 'caller asked for a person',
        priority: q.category === 'Emergency' ? 'urgent' : 'normal',
        status: 'open',
      };
      this.handoffs.set(handoff.id, handoff);
      call.outcome = q.category === 'Emergency' ? 'Emergency Escalated' : 'Human Handoff';
      this.enqueue(intake.tenant_id, 'handoff.notify', handoff.id);
    }
    if (q.category === 'Spam') call.outcome = 'Flagged as Spam';
    if (q.category === 'Unqualified') call.outcome = 'Closed: out of scope';
    if (q.category === 'General Inquiry') call.outcome = 'Information Provided';
    this.calls.set(call.id, call);
    this.audit(intake.tenant_id, 'voice-agent', 'intake_persisted', call.id);
    return { status: 'accepted', call_id: call.id, booking_id: booking?.id, handoff_id: handoff?.id, qualification: q };
  }

  private log(tenant_id: string, integration: string, op: string, ok: boolean, detail: string) {
    this.integrationLogs.push({ at: this.now(), tenant_id, integration, op, ok, detail: redact(detail) });
  }

  private async execute(job: Job): Promise<void> {
    const cfg = this.tenants[job.tenant_id]!;
    if (job.type === 'crm.sync') {
      const call = this.calls.get(job.ref)!;
      const known = [...this.crmMappings.values()].find((m) => m.tenant_id === job.tenant_id && m.local_id === call.customer_id);
      const r = await syncToCrm(this.crm, call.intake, cfg, call.qualification.category, known?.contact_id);
      this.crmMappings.set(key(job.tenant_id, call.customer_id), {
        tenant_id: job.tenant_id,
        local_id: call.customer_id,
        contact_id: r.contactId,
        deal_id: r.dealId,
        verified_at: this.now(),
      });
      for (const b of this.bookings.values()) if (b.source_event_id === call.event_id && b.tenant_id === job.tenant_id) b.crm_verified = true;
      this.log(job.tenant_id, this.crm.name, 'upsert+readback', true, `contact ${r.contactId} deal ${r.dealId} verified`);
      return;
    }
    if (job.type === 'email.customer') {
      const b = this.bookings.get(job.ref)!;
      const c = this.customers.get(b.customer_id)!;
      const dedupe = key(job.tenant_id, `${b.id}:${job.template}`);
      if (this.notifications.has(dedupe)) return; // ledger: already delivered once
      const to = this.testInbox ?? c.email!;
      const subject = `${cfg.business.name}: ${job.template!.replace(/_/g, ' ')}`;
      const text = `Hi ${c.first_name}, your ${b.service} request is ${b.status.toLowerCase()}. ${b.status === 'Requested' ? 'Our team will confirm a time with you.' : ''}`.trim();
      const r = await this.mailer.send({ to, subject, text });
      this.notifications.set(dedupe, { tenant_id: job.tenant_id, dedupe_key: dedupe, template: job.template!, to, provider_id: r.id, sent_at: this.now() });
      this.log(job.tenant_id, 'email', job.template!, true, `sent ${r.id}`);
      return;
    }
    const h = this.handoffs.get(job.ref)!;
    const dedupe = key(job.tenant_id, `${h.id}:handoff`);
    if (!this.notifications.has(dedupe)) {
      const r = await this.mailer.send({ to: this.testInbox ?? 'operators@example.test', subject: `[${h.priority}] handoff ${h.id}`, text: h.reason });
      this.notifications.set(dedupe, { tenant_id: job.tenant_id, dedupe_key: dedupe, template: 'handoff', to: 'operators', provider_id: r.id, sent_at: this.now() });
    }
    h.status = 'notified';
    h.ack_deadline = this.now() + cfg.escalation.ack_timeout_seconds * 1000;
  }

  /** WF-12 worker: run due jobs once. Returns how many ran. */
  async runDueJobs(): Promise<number> {
    let ran = 0;
    for (const job of [...this.jobs.values()]) {
      if (job.status !== 'pending' || job.next_run_at > this.now()) continue;
      ran += 1;
      job.attempts += 1;
      try {
        await this.execute(job);
        if (job.attempts > 1) this.recovered += 1;
        job.status = 'done';
        job.last_error = undefined;
      } catch (err) {
        job.last_error = (err as Error).message;
        this.log(job.tenant_id, job.type, 'attempt', false, job.last_error);
        const d = decide(err, job.attempts, this.policy);
        if (d.action === 'retry') job.next_run_at = this.now() + d.delaySeconds * 1000;
        else if (d.action === 'reconcile' && job.attempts <= this.policy.delays.length) job.next_run_at = this.now();
        else {
          job.status = 'dead';
          const reason = d.action === 'dead_letter' ? d.reason : 'unresolved uncertain outcome';
          this.deadLetters.set(job.id, { ...job, reason, dead_at: this.now() });
          this.audit(job.tenant_id, 'system', 'dead_lettered', `${job.id}: ${reason}`);
        }
      }
    }
    return ran;
  }

  /** Drain jobs, advancing a simulated clock through retry delays (tests and demo). */
  async drain(advance: (ms: number) => void, maxRounds = 10): Promise<void> {
    for (let i = 0; i < maxRounds; i++) {
      await this.runDueJobs();
      const pending = [...this.jobs.values()].filter((j) => j.status === 'pending');
      if (!pending.length) return;
      advance(Math.max(0, Math.min(...pending.map((j) => j.next_run_at)) - this.now()));
    }
  }

  /** WF-08 */
  ackHandoff(p: Principal | undefined, tenantId: string, handoffId: string): Handoff {
    authorize(p, 'handoffs:ack', tenantId);
    const h = this.handoffs.get(handoffId);
    if (!h || h.tenant_id !== tenantId) throw new Error(`handoff ${handoffId} not found`);
    h.status = 'acknowledged';
    h.assigned_to = p!.userId;
    h.acknowledged_at = this.now();
    this.audit(tenantId, p!.userId, 'handoff_acknowledged', h.id);
    return h;
  }

  /** WF-07 timeout path: unacknowledged handoffs fall back to the callback queue. */
  sweepHandoffTimeouts(): Handoff[] {
    const moved: Handoff[] = [];
    for (const h of this.handoffs.values()) {
      if (h.status === 'notified' && h.ack_deadline !== undefined && this.now() > h.ack_deadline) {
        h.status = 'callback_queue';
        this.audit(h.tenant_id, 'system', 'handoff_timeout_fallback', h.id);
        moved.push(h);
      }
    }
    return moved;
  }

  /** WF-11 */
  transitionBooking(p: Principal | undefined, tenantId: string, bookingId: string, to: BookingState): Booking {
    authorize(p, 'bookings:write', tenantId);
    const b = this.bookings.get(bookingId);
    if (!b || b.tenant_id !== tenantId) throw new Error(`booking ${bookingId} not found`);
    assertTransition(b.status, to);
    b.history.push({ at: this.now(), from: b.status, to, by: p!.userId });
    b.status = to;
    this.audit(tenantId, p!.userId, `booking_${to.toLowerCase()}`, b.id);
    const tpl = notifyOn[to];
    if (tpl && this.customers.get(b.customer_id)?.email) this.enqueue(tenantId, 'email.customer', b.id, `${tpl}_${b.history.length}`);
    return b;
  }

  /** Manual recovery control on a dead-lettered job. */
  requeueDeadLetter(p: Principal | undefined, tenantId: string, jobId: string): Job {
    authorize(p, 'jobs:retry', tenantId);
    const dl = this.deadLetters.get(jobId);
    const job = this.jobs.get(jobId);
    if (!dl || !job || job.tenant_id !== tenantId) throw new Error(`dead letter ${jobId} not found`);
    this.deadLetters.delete(jobId);
    job.status = 'pending';
    job.attempts = 0;
    job.next_run_at = this.now();
    this.audit(tenantId, p!.userId, 'dead_letter_requeued', jobId);
    return job;
  }

  /** Tenant-scoped read used by the dashboard and API. */
  listCalls(p: Principal | undefined, tenantId: string): CallRecord[] {
    authorize(p, 'calls:read', tenantId);
    return [...this.calls.values()].filter((c) => c.tenant_id === tenantId);
  }

  /** WF-16 */
  stats(tenantId: string) {
    const by = <T extends { tenant_id: string }>(m: Iterable<T>) => [...m].filter((x) => x.tenant_id === tenantId);
    const calls = by(this.calls.values());
    return {
      calls: calls.length,
      qualified: calls.filter((c) => bookable(c.qualification.category)).length,
      bookings: by(this.bookings.values()).length,
      handoffs: by(this.handoffs.values()).length,
      emergencies: calls.filter((c) => c.qualification.category === 'Emergency').length,
      crmVerified: by(this.bookings.values()).filter((b) => b.crm_verified).length,
      pendingJobs: by(this.jobs.values()).filter((j) => j.status === 'pending').length,
      deadLetters: by(this.deadLetters.values()).length,
      emailsSent: by(this.notifications.values()).length,
      duplicatesBlocked: this.duplicatesBlocked,
      recovered: this.recovered,
    };
  }

  /** WF-18: drop raw intake transcripts older than the retention window. */
  purgeTranscripts(olderThanMs: number): number {
    let n = 0;
    for (const c of this.calls.values()) {
      if (this.now() - c.received_at > olderThanMs && c.intake.transcript_summary) {
        c.intake = { ...c.intake, transcript_summary: undefined };
        n += 1;
      }
    }
    return n;
  }
}
