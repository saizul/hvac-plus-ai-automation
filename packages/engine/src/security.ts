export type Role = 'admin' | 'operator' | 'viewer';
export type Permission =
  | 'calls:read'
  | 'bookings:write'
  | 'handoffs:ack'
  | 'jobs:retry'
  | 'demo:simulate'
  | 'settings:write'
  | 'audit:read';

const grants: Record<Role, Permission[]> = {
  admin: ['calls:read', 'bookings:write', 'handoffs:ack', 'jobs:retry', 'demo:simulate', 'settings:write', 'audit:read'],
  operator: ['calls:read', 'bookings:write', 'handoffs:ack', 'jobs:retry'],
  viewer: ['calls:read'],
};

export interface Principal {
  userId: string;
  tenantId: string;
  role: Role;
}

export class AccessDenied extends Error {
  constructor(reason: string) {
    super(`access denied: ${reason}`);
    this.name = 'AccessDenied';
  }
}

/** RBAC + tenant scope. Every engine call that reads or writes tenant data goes through this. */
export function authorize(p: Principal | undefined, perm: Permission, tenantId: string): void {
  if (!p) throw new AccessDenied('not authenticated');
  if (p.tenantId !== tenantId) throw new AccessDenied(`user ${p.userId} is not a member of tenant ${tenantId}`);
  if (!grants[p.role].includes(perm)) throw new AccessDenied(`role ${p.role} lacks ${perm}`);
}

const PHONE = /\+?\d[\d\s().-]{7,}\d/g;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g;

/** Redact phone numbers and emails before text goes to logs. */
export function redact(text: string): string {
  return text.replace(EMAIL, '[email]').replace(PHONE, '[phone]');
}
