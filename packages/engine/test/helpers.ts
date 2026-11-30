import { Engine, TestInbox } from '../src/engine.js';
import { MockHubSpot } from '../src/crm/mock-hubspot.js';
import { hvac } from '../src/config/hvac.js';
import { roofing } from '../src/config/roofing.js';
import { DEMO_TENANT } from '../src/fixtures.js';
import type { Principal } from '../src/security.js';

export function setup() {
  let t = Date.UTC(2026, 10, 30, 15, 0, 0);
  const crm = new MockHubSpot();
  const inbox = new TestInbox();
  const engine = new Engine({
    crm,
    mailer: inbox,
    tenants: { [DEMO_TENANT]: hvac, 'demo-roofing': roofing },
    now: () => t,
    testInbox: 'demo-inbox@example.test',
  });
  const advance = (ms: number) => {
    t += ms;
  };
  return { engine, crm, inbox, advance, now: () => t };
}

export const operator: Principal = { userId: 'op_1', tenantId: DEMO_TENANT, role: 'operator' };
export const viewer: Principal = { userId: 'view_1', tenantId: DEMO_TENANT, role: 'viewer' };
export const otherTenantAdmin: Principal = { userId: 'adm_9', tenantId: 'demo-roofing', role: 'admin' };
