'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Engine,
  MockHubSpot,
  TestInbox,
  hvac,
  roofing,
  demoCallers,
  DEMO_TENANT,
  sampleConversation,
  transitions,
  type BookingState,
  type IntakeInput,
  type Principal,
} from '@hvac-plus/engine';

const VIEWS = ['Overview', 'Calls', 'Leads', 'Bookings', 'Handoffs', 'CRM Sync', 'Notifications', 'Integration Health', 'Failed Jobs', 'Audit Log', 'Settings'] as const;
type View = (typeof VIEWS)[number];

const operator: Principal = { userId: 'dispatch@example.com', tenantId: DEMO_TENANT, role: 'admin' };

function build() {
  const clock = { t: Date.UTC(2026, 10, 30, 14, 0, 0) };
  const crm = new MockHubSpot();
  const inbox = new TestInbox();
  const engine = new Engine({ crm, mailer: inbox, tenants: { [DEMO_TENANT]: hvac, 'demo-roofing': roofing }, now: () => clock.t, testInbox: 'demo-inbox@example.test' });
  return { engine, crm, inbox, clock, seq: 0, seeded: false, lastEvent: null as IntakeInput | null };
}

function intakeFor(i: number): IntakeInput {
  const c = demoCallers[i % demoCallers.length]!;
  const n = String(i + 1).padStart(3, '0');
  return {
    event_id: `evt_demo_${n}`,
    call_id: `call_demo_${n}`,
    tenant_id: DEMO_TENANT,
    customer: { first_name: c.first, last_name: c.last, phone: `+1202555${String(140 + i).padStart(4, '0')}`, email: `${c.first.toLowerCase()}@example.com`, city: 'Houston', state: 'Texas', zip_code: c.zip ?? '77002' },
    service: { category: c.category, issue: c.issue, property_type: 'Residential', urgency: c.urgency ?? 'Normal' },
    intent: 'service_request',
    booking: { preferred_date: '2026-12-01', preferred_time: i % 2 ? 'Afternoon' : 'Morning', timezone: 'America/Chicago' },
    recording_consent: true,
  };
}

const tone: Record<string, string> = {
  Emergency: 'bg-red-50 text-red-700 ring-1 ring-red-200',
  'High Priority': 'bg-amber-50 text-amber-800 ring-1 ring-amber-200',
  Qualified: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
  'Existing Customer': 'bg-sky-50 text-sky-700 ring-1 ring-sky-200',
  'General Inquiry': 'bg-slate-100 text-slate-700',
  Unqualified: 'bg-slate-100 text-slate-500',
  Spam: 'bg-fuchsia-50 text-fuchsia-700 ring-1 ring-fuchsia-200',
  Requested: 'bg-sky-50 text-sky-700 ring-1 ring-sky-200',
  Confirmed: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
  notified: 'bg-amber-50 text-amber-800 ring-1 ring-amber-200',
  acknowledged: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
  callback_queue: 'bg-red-50 text-red-700 ring-1 ring-red-200',
  pending: 'bg-amber-50 text-amber-800 ring-1 ring-amber-200',
  done: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
  dead: 'bg-red-50 text-red-700 ring-1 ring-red-200',
};
const Pill = ({ v }: { v: string }) => <span className={`pill ${tone[v] ?? 'bg-slate-100 text-slate-700'}`}>{v.replace('_', ' ')}</span>;
const time = (ms: number) => new Date(ms).toISOString().slice(11, 16) + ' UTC';

function Table({ head, rows, empty = 'Nothing here yet.' }: { head: string[]; rows: React.ReactNode[][]; empty?: string }) {
  return (
    <div className="card overflow-x-auto">
      <table className="w-full min-w-[640px]">
        <thead className="bg-slate-50">
          <tr>{head.map((h) => <th key={h}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.length ? rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>) : <tr><td colSpan={head.length} className="py-6 text-center text-slate-400">{empty}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

export default function Dashboard() {
  const ref = useRef<ReturnType<typeof build> | null>(null);
  const [view, setView] = useState<View>('Overview');
  const [, setTick] = useState(0);
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);
  if (!ref.current) ref.current = build();
  const s = ref.current;
  const { engine, crm, inbox } = s;
  const refresh = (msg?: string) => {
    setTick((x) => x + 1);
    if (msg) setToast(msg);
  };
  const advance = (ms: number) => {
    s.clock.t += ms;
  };

  const run = async (fn: () => Promise<string | void> | string | void) => {
    setBusy(true);
    try {
      const m = await fn();
      refresh(m || '');
    } catch (e) {
      refresh(`Blocked: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const simulateCall = async () => {
    const evt = intakeFor(s.seq++);
    s.lastEvent = evt;
    advance(4 * 60_000);
    const r = engine.ingest(evt);
    await engine.runDueJobs();
    return r.status === 'accepted' ? `Call ${r.call_id}: ${r.qualification.category}` : `Event ${r.status}`;
  };

  useEffect(() => {
    // Seed the demo once with the synthetic callers, then process their jobs.
    if (s.seeded) return;
    s.seeded = true;
    const fromHash = decodeURIComponent(window.location.hash.slice(1)) as View;
    if (VIEWS.includes(fromHash)) setView(fromHash);
    void (async () => {
      for (let i = 0; i < demoCallers.length; i++) {
        // Scripted demo incidents: a CRM outage that recovers, and one rejected write.
        if (i === 2) crm.failNext({ kind: 'transient', times: 2, status: 503 });
        if (i === 6) crm.failNext({ kind: 'permanent', status: 400 });
        await simulateCall();
        if (i === 6) crm.failNext(null);
      }
      const first = intakeFor(0);
      engine.ingest(first);
      engine.ingest(first);
      await engine.drain(advance);
      const b = [...engine.bookings.values()][1];
      if (b) engine.transitionBooking(operator, DEMO_TENANT, b.id, 'Confirmed');
      await engine.drain(advance);
      refresh();
    })();
  }, []);

  const st = engine.stats(DEMO_TENANT);
  const calls = [...engine.calls.values()].reverse();
  const bookings = [...engine.bookings.values()].reverse();
  const handoffs = [...engine.handoffs.values()].reverse();
  const jobs = [...engine.jobs.values()].reverse();
  const customer = (id: string) => engine.customers.get(id);

  const kpis: [string, number, string][] = [
    ['Total calls', st.calls, 'Inbound, today'],
    ['Qualified leads', st.qualified, 'Bookable categories'],
    ['Booking requests', st.bookings, 'Durable, awaiting confirmation'],
    ['Human handoffs', st.handoffs, `${st.emergencies} safety escalations`],
    ['CRM verified', st.crmVerified, 'Write + readback matched'],
    ['Duplicates blocked', st.duplicatesBlocked, 'Same event id replayed'],
    ['Recovered failures', st.recovered, 'Succeeded after retry'],
    ['Dead letters', st.deadLetters, 'Need an operator'],
  ];

  const health: [string, string, boolean][] = [
    ['Voice agent (simulated)', 'Receiving tool calls', true],
    [`CRM: ${crm.name}`, st.deadLetters ? 'Failures in queue' : 'Synchronized', !st.deadLetters],
    ['Database (in-memory demo)', 'Operational', true],
    ['Email (test inbox only)', `${inbox.messages.length} captured`, true],
    ['Outbox worker', st.pendingJobs ? `${st.pendingJobs} jobs waiting` : 'Idle', !st.pendingJobs],
  ];

  return (
    <div className="min-h-screen lg:flex">
      <aside className="border-b border-slate-200 bg-white lg:sticky lg:top-0 lg:h-screen lg:w-60 lg:shrink-0 lg:border-b-0 lg:border-r">
        <div className="flex items-center gap-2.5 px-5 py-4">
          <div className="grid h-8 w-8 place-items-center rounded-lg bg-brand text-sm font-bold text-white">H+</div>
          <div>
            <div className="text-sm font-semibold">HVAC Plus</div>
            <div className="text-xs text-slate-500">Texas Comfort HVAC</div>
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-col lg:overflow-visible" aria-label="Dashboard sections">
          {VIEWS.map((v) => (
            <button key={v} onClick={() => { setView(v); history.replaceState(null, '', `#${encodeURIComponent(v)}`); }} aria-current={view === v ? 'page' : undefined} className={`whitespace-nowrap rounded-lg px-3 py-2 text-left text-sm ${view === v ? 'bg-blue-50 font-semibold text-brand' : 'text-slate-600 hover:bg-slate-50'}`}>
              {v}
              {v === 'Failed Jobs' && st.deadLetters > 0 && <span className="ml-2 rounded-full bg-red-600 px-1.5 text-xs text-white">{st.deadLetters}</span>}
              {v === 'Handoffs' && handoffs.some((h) => h.status === 'notified') && <span className="ml-2 inline-block h-2 w-2 rounded-full bg-amber-500" />}
            </button>
          ))}
        </nav>
      </aside>

      <main className="flex-1 px-4 py-6 sm:px-8">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold">{view}</h1>
            <p className="text-sm text-slate-500">Operations control center · demo clock {time(s.clock.t)}</p>
          </div>
          <span className="pill bg-amber-50 text-amber-800 ring-1 ring-amber-200">Synthetic data · simulated voice, CRM and email</span>
        </div>

        <section className="card mb-6 p-4" aria-label="Demo controls">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Demo controls (demo environment only)</div>
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary" disabled={busy} onClick={() => run(simulateCall)}>Simulate inbound call</button>
            <button className="btn" disabled={busy} onClick={() => run(() => { crm.failNext({ kind: 'transient', times: 2, status: 503 }); return 'Next 2 CRM writes will fail with 503'; })}>Simulate CRM outage</button>
            <button className="btn" disabled={busy} onClick={() => run(() => { crm.failNext({ kind: 'permanent', status: 400 }); return 'Next CRM write will be rejected (400)'; })}>Simulate invalid CRM data</button>
            <button className="btn" disabled={busy || !s.lastEvent} onClick={() => run(async () => { const r = [1, 2, 3].map(() => engine.ingest(s.lastEvent!).status); await engine.runDueJobs(); return `Replayed ${s.lastEvent!.event_id} x3: ${r.join(', ')}`; })}>Replay last event ×3</button>
            <button className="btn" disabled={busy} onClick={() => run(async () => { advance(5 * 60_000); const n = await engine.runDueJobs(); const t = engine.sweepHandoffTimeouts(); crm.failNext(null); return `Clock +5 min: ran ${n} jobs, ${t.length} handoffs timed out`; })}>Advance 5 min + run worker</button>
          </div>
          {toast && <p role="status" className="mt-3 text-sm text-slate-600">{toast}</p>}
        </section>

        {view === 'Overview' && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {kpis.map(([k, v, sub]) => (
                <div key={k} className="card p-4">
                  <div className="text-xs font-medium text-slate-500">{k}</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums">{v}</div>
                  <div className="mt-1 text-xs text-slate-400">{sub}</div>
                </div>
              ))}
            </div>
            <div className="grid gap-6 xl:grid-cols-3">
              <div className="xl:col-span-2">
                <h2 className="mb-2 text-sm font-semibold">Recent service requests</h2>
                <Table head={['Customer', 'Service', 'Lead', 'Outcome', 'Received']} rows={calls.slice(0, 6).map((c) => {
                  const cu = customer(c.customer_id)!;
                  return [`${cu.first_name} ${cu.last_name[0]}.`, c.intake.service.category, <Pill key="q" v={c.qualification.category} />, c.outcome, time(c.received_at)];
                })} />
              </div>
              <div>
                <h2 className="mb-2 text-sm font-semibold">Integration health</h2>
                <div className="card divide-y divide-slate-100">
                  {health.map(([n, d, ok]) => (
                    <div key={n} className="flex items-center justify-between px-4 py-3 text-sm">
                      <span>{n}</span>
                      <span className={`flex items-center gap-1.5 ${ok ? 'text-emerald-700' : 'text-red-700'}`}><span className={`h-2 w-2 rounded-full ${ok ? 'bg-emerald-500' : 'bg-red-500'}`} />{d}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {view === 'Calls' && (
          <div className="grid gap-6 xl:grid-cols-3">
            <div className="xl:col-span-2">
              <Table head={['Call', 'Caller', 'Issue', 'Outcome', 'Time']} rows={calls.map((c) => {
                const cu = customer(c.customer_id)!;
                return [<code key="i" className="text-xs">{c.id}</code>, `${cu.first_name} ${cu.last_name}`, c.intake.service.issue, c.outcome, time(c.received_at)];
              })} />
            </div>
            <div className="card p-4">
              <h2 className="mb-3 text-sm font-semibold">Sample conversation (illustrative)</h2>
              <ol className="space-y-2">
                {sampleConversation.map((m, i) => (
                  <li key={i} className={`rounded-lg px-3 py-2 text-sm ${m.who === 'agent' ? 'bg-blue-50 text-slate-800' : 'ml-6 bg-slate-100 text-slate-700'}`}>
                    <span className="block text-[11px] font-semibold uppercase text-slate-500">{m.who === 'agent' ? 'AI receptionist' : 'Caller'}</span>
                    {m.text}
                  </li>
                ))}
              </ol>
            </div>
          </div>
        )}

        {view === 'Leads' && (
          <Table head={['Caller', 'ZIP', 'Category', 'Action', 'Why']} rows={calls.map((c) => {
            const cu = customer(c.customer_id)!;
            return [`${cu.first_name} ${cu.last_name}`, cu.zip_code, <Pill key="c" v={c.qualification.category} />, c.qualification.action.replace(/_/g, ' '), <span key="r" className="text-xs text-slate-500">{c.qualification.reasons.join('; ')}</span>];
          })} />
        )}

        {view === 'Bookings' && (
          <Table head={['Booking', 'Customer', 'Service', 'Window', 'Status', 'CRM', 'Actions']} rows={bookings.map((b) => {
            const cu = customer(b.customer_id)!;
            return [
              <code key="i" className="text-xs">{b.id}</code>,
              `${cu.first_name} ${cu.last_name}`,
              b.service,
              `${b.preferred_date ?? '-'} ${b.preferred_time ?? ''}`,
              <Pill key="s" v={b.status} />,
              b.crm_verified ? <span key="v" className="text-emerald-700">Verified</span> : <span key="v" className="text-amber-700">Pending</span>,
              <div key="a" className="flex flex-wrap gap-1">
                {transitions[b.status].slice(0, 2).map((to: BookingState) => (
                  <button key={to} className="btn !px-2 !py-0.5 !text-xs" onClick={() => run(async () => { engine.transitionBooking(operator, DEMO_TENANT, b.id, to); await engine.runDueJobs(); return `${b.id} → ${to}`; })}>{to}</button>
                ))}
              </div>,
            ];
          })} />
        )}

        {view === 'Handoffs' && (
          <Table head={['Handoff', 'Call', 'Priority', 'Reason', 'Status', 'Ack deadline', '']} rows={handoffs.map((h) => [
            <code key="i" className="text-xs">{h.id}</code>,
            h.call_id,
            <Pill key="p" v={h.priority} />,
            <span key="r" className="text-xs">{h.reason}</span>,
            <Pill key="s" v={h.status} />,
            h.ack_deadline ? time(h.ack_deadline) : '-',
            h.status === 'notified' || h.status === 'callback_queue' ? <button key="b" className="btn !px-2 !py-0.5 !text-xs" onClick={() => run(() => { engine.ackHandoff(operator, DEMO_TENANT, h.id); return `${h.id} acknowledged`; })}>Acknowledge</button> : h.assigned_to ?? '',
          ])} />
        )}

        {view === 'CRM Sync' && (
          <div className="space-y-6">
            <Table head={['Local customer', 'HubSpot contact', 'HubSpot deal', 'Readback verified']} rows={[...engine.crmMappings.values()].map((m) => [m.local_id, m.contact_id, m.deal_id, time(m.verified_at)])} empty="No verified CRM writes yet." />
            <div className="card p-4 text-sm text-slate-600">
              Each sync searches before it writes, then reads the contact and deal back and compares every mapped field. A success response alone is never trusted. Mock portal now holds <b>{crm.contacts.size}</b> contacts and <b>{crm.deals.size}</b> deals.
            </div>
          </div>
        )}

        {view === 'Notifications' && (
          <Table head={['Message', 'To (test inbox)', 'Subject']} rows={inbox.messages.map((m) => [m.id, m.to, m.subject])} />
        )}

        {view === 'Integration Health' && (
          <Table head={['Time', 'Integration', 'Operation', 'Result', 'Detail (redacted)']} rows={[...engine.integrationLogs].reverse().slice(0, 40).map((l) => [time(l.at), l.integration, l.op, l.ok ? <span key="o" className="text-emerald-700">ok</span> : <span key="o" className="text-red-700">failed</span>, <span key="d" className="text-xs">{l.detail}</span>])} />
        )}

        {view === 'Failed Jobs' && (
          <div className="space-y-6">
            <Table head={['Job', 'Type', 'Attempts', 'Status', 'Next run', 'Last error']} rows={jobs.filter((j) => j.status !== 'done').map((j) => [j.id, j.type, j.attempts, <Pill key="s" v={j.status} />, j.status === 'pending' ? time(j.next_run_at) : '-', <span key="e" className="text-xs">{j.last_error ?? ''}</span>])} empty="No pending or failed jobs." />
            <h2 className="text-sm font-semibold">Dead-letter queue</h2>
            <Table head={['Job', 'Reason', 'Attempts', '']} rows={[...engine.deadLetters.values()].map((d) => [d.id, <span key="r" className="text-xs">{d.reason}</span>, d.attempts, <button key="b" className="btn !px-2 !py-0.5 !text-xs" onClick={() => run(async () => { engine.requeueDeadLetter(operator, DEMO_TENANT, d.id); await engine.runDueJobs(); return `${d.id} requeued`; })}>Retry now</button>])} empty="Dead-letter queue is empty." />
          </div>
        )}

        {view === 'Audit Log' && (
          <Table head={['Time', 'Actor', 'Action', 'Target']} rows={[...engine.auditLogs].reverse().slice(0, 50).map((a) => [time(a.at), a.actor, a.action.replace(/_/g, ' '), <code key="t" className="text-xs">{a.target}</code>])} />
        )}

        {view === 'Settings' && (
          <div className="grid gap-4 md:grid-cols-2">
            {[
              ['Business', `${hvac.business.name} · ${hvac.business.timezone} · ${hvac.business.hours.open}-${hvac.business.hours.close}`],
              ['Service area ZIP prefixes', hvac.service_area.zip_prefixes.join(', ')],
              ['Services', hvac.service_categories.join(', ')],
              ['Emergency keywords', hvac.emergency_keywords.join(', ')],
              ['Escalation', `ack within ${hvac.escalation.ack_timeout_seconds / 60} min, fallback: ${hvac.escalation.fallback.replace('_', ' ')}`],
              ['Retry policy', '30 s, 2 min, 5 min, then dead-letter queue'],
            ].map(([k, v]) => (
              <div key={k} className="card p-4">
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{k}</div>
                <div className="mt-1 text-sm">{v}</div>
              </div>
            ))}
          </div>
        )}

        <p className="mt-10 text-xs text-slate-400">Independent proof of concept with synthetic data. No live telephony, CRM or email is connected to this demo.</p>
      </main>
    </div>
  );
}
