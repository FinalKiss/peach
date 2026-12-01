/**
 * Fixed roles with a single permission matrix (blueprint section 3:
 * "Roles and permissions: a pushback"). Database RLS enforces the same rules;
 * this module drives server-side checks and what the UI shows.
 */

export const BUSINESS_ROLES = ['owner', 'manager', 'staff', 'front_desk'] as const;
export type BusinessRole = (typeof BUSINESS_ROLES)[number];

export const PLATFORM_ROLES = ['owner', 'admin', 'support', 'read_only'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const BUSINESS_PERMISSIONS = [
  'appointments.read_own',
  'appointments.read_all',
  'appointments.manage',
  'customers.read',
  'customers.manage',
  'customers.delete',
  'catalogue.manage',          // services, staff, availability
  'settings.manage',
  'site_content.manage',
  'payments.read',
  'payments.refund',
  'payments.connect_provider',
  'reports.financial',
  'team.manage',
  'billing.manage',
] as const;
export type BusinessPermission = (typeof BUSINESS_PERMISSIONS)[number];

const BUSINESS_MATRIX: Record<BusinessRole, ReadonlySet<BusinessPermission>> = {
  owner: new Set(BUSINESS_PERMISSIONS),
  manager: new Set<BusinessPermission>([
    'appointments.read_own',
    'appointments.read_all',
    'appointments.manage',
    'customers.read',
    'customers.manage',
    'customers.delete',
    'catalogue.manage',
    'settings.manage',
    'site_content.manage',
    'payments.read',
    'payments.refund',
    'reports.financial',
  ]),
  front_desk: new Set<BusinessPermission>([
    'appointments.read_own',
    'appointments.read_all',
    'appointments.manage',
    'customers.read',
    'customers.manage',
  ]),
  staff: new Set<BusinessPermission>(['appointments.read_own']),
};

/** Permissions that additionally require the session to have completed MFA (aal2). */
const MFA_REQUIRED: ReadonlySet<BusinessPermission> = new Set<BusinessPermission>([
  'payments.refund',
  'payments.connect_provider',
  'team.manage',
  'billing.manage',
]);

export const PLATFORM_PERMISSIONS = [
  'platform.read',
  'businesses.manage',
  'websites.manage',
  'deployments.manage',
  'support.open_session',
  'webhooks.replay',
  'billing.manage',
  'admins.manage',
] as const;
export type PlatformPermission = (typeof PLATFORM_PERMISSIONS)[number];

const PLATFORM_MATRIX: Record<PlatformRole, ReadonlySet<PlatformPermission>> = {
  owner: new Set(PLATFORM_PERMISSIONS),
  admin: new Set<PlatformPermission>([
    'platform.read',
    'businesses.manage',
    'websites.manage',
    'deployments.manage',
    'support.open_session',
    'webhooks.replay',
    'billing.manage',
  ]),
  support: new Set<PlatformPermission>(['platform.read', 'support.open_session', 'webhooks.replay']),
  read_only: new Set<PlatformPermission>(['platform.read']),
};

export type AuthAssurance = 'aal1' | 'aal2';

export interface BusinessActor {
  kind: 'business_user';
  userId: string;
  businessId: string;
  role: BusinessRole;
  aal: AuthAssurance;
}

export interface PlatformActor {
  kind: 'platform_admin';
  userId: string;
  role: PlatformRole;
  aal: AuthAssurance;
}

export function businessCan(actor: BusinessActor, permission: BusinessPermission): boolean {
  if (!BUSINESS_MATRIX[actor.role].has(permission)) return false;
  if (MFA_REQUIRED.has(permission) && actor.aal !== 'aal2') return false;
  return true;
}

/** Platform admins must always have completed MFA, for every permission. */
export function platformCan(actor: PlatformActor, permission: PlatformPermission): boolean {
  return actor.aal === 'aal2' && PLATFORM_MATRIX[actor.role].has(permission);
}

export class ForbiddenError extends Error {
  readonly status = 403;
  constructor(readonly permission: string, readonly reason: 'role' | 'mfa_required') {
    super(`Forbidden: ${permission} (${reason})`);
    this.name = 'ForbiddenError';
  }
}

export function assertBusinessCan(actor: BusinessActor, permission: BusinessPermission): void {
  if (!BUSINESS_MATRIX[actor.role].has(permission)) throw new ForbiddenError(permission, 'role');
  if (MFA_REQUIRED.has(permission) && actor.aal !== 'aal2') throw new ForbiddenError(permission, 'mfa_required');
}

export function assertPlatformCan(actor: PlatformActor, permission: PlatformPermission): void {
  if (actor.aal !== 'aal2') throw new ForbiddenError(permission, 'mfa_required');
  if (!PLATFORM_MATRIX[actor.role].has(permission)) throw new ForbiddenError(permission, 'role');
}

export function requiresMfa(permission: BusinessPermission): boolean {
  return MFA_REQUIRED.has(permission);
}
