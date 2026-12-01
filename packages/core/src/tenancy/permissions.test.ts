import { describe, expect, it } from 'vitest';
import {
  BUSINESS_PERMISSIONS,
  ForbiddenError,
  assertBusinessCan,
  assertPlatformCan,
  businessCan,
  platformCan,
  type BusinessActor,
  type BusinessRole,
  type PlatformActor,
} from './permissions';

const actor = (role: BusinessRole, aal: 'aal1' | 'aal2' = 'aal2'): BusinessActor => ({
  kind: 'business_user',
  userId: 'u',
  businessId: 'b',
  role,
  aal,
});

describe('business permissions', () => {
  it('owners can do everything once MFA is complete', () => {
    for (const p of BUSINESS_PERMISSIONS) expect(businessCan(actor('owner'), p)).toBe(true);
  });

  it('staff can only read their own appointments', () => {
    const allowed = BUSINESS_PERMISSIONS.filter((p) => businessCan(actor('staff'), p));
    expect(allowed).toEqual(['appointments.read_own']);
  });

  it('front desk cannot see money or change configuration', () => {
    for (const p of ['payments.read', 'payments.refund', 'reports.financial', 'catalogue.manage', 'settings.manage'] as const) {
      expect(businessCan(actor('front_desk'), p)).toBe(false);
    }
  });

  it('managers cannot connect payment providers, manage the team or billing', () => {
    for (const p of ['payments.connect_provider', 'team.manage', 'billing.manage'] as const) {
      expect(businessCan(actor('manager'), p)).toBe(false);
    }
  });

  it('refunds and provider connection require MFA even for owners', () => {
    expect(businessCan(actor('owner', 'aal1'), 'payments.refund')).toBe(false);
    expect(businessCan(actor('owner', 'aal1'), 'payments.connect_provider')).toBe(false);
    expect(businessCan(actor('owner', 'aal1'), 'appointments.manage')).toBe(true);
    expect(() => assertBusinessCan(actor('manager', 'aal1'), 'payments.refund')).toThrow(
      expect.objectContaining({ reason: 'mfa_required' }),
    );
    expect(() => assertBusinessCan(actor('staff'), 'payments.refund')).toThrow(ForbiddenError);
  });
});

describe('platform permissions', () => {
  const admin = (role: PlatformActor['role'], aal: 'aal1' | 'aal2' = 'aal2'): PlatformActor => ({
    kind: 'platform_admin',
    userId: 'a',
    role,
    aal,
  });

  it('deny everything without MFA', () => {
    expect(platformCan(admin('owner', 'aal1'), 'platform.read')).toBe(false);
    expect(() => assertPlatformCan(admin('owner', 'aal1'), 'platform.read')).toThrow(/mfa_required/);
  });

  it('only owners manage admins; support cannot deploy', () => {
    expect(platformCan(admin('owner'), 'admins.manage')).toBe(true);
    expect(platformCan(admin('admin'), 'admins.manage')).toBe(false);
    expect(platformCan(admin('support'), 'deployments.manage')).toBe(false);
    expect(platformCan(admin('support'), 'webhooks.replay')).toBe(true);
    expect(platformCan(admin('read_only'), 'support.open_session')).toBe(false);
  });
});
