import { createHash, randomBytes } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asUser, expectQueryError, inTx, newClient } from './helpers';

const A = 'aa000000-0000-4000-8000-000000000001';
const B = 'bb000000-0000-4000-8000-000000000001';
const C = 'cc000000-0000-4000-8000-000000000001';
const OWNER_A = 'ee000000-0000-4000-8000-0000000000a1';
const STAFF_A = 'ee000000-0000-4000-8000-0000000000a2';
const OWNER_B = 'ee000000-0000-4000-8000-0000000000b1';
const PLATFORM_ADMIN = 'ee000000-0000-4000-8000-0000000000f1';
const STRANGER = 'ee000000-0000-4000-8000-0000000000f9';

const CREATE = `select * from public.admin_create_business($1, $2, $3, $4, $5, $6, $7, now() + interval '7 days')`;

function newToken(): { token: string; hash: Buffer } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: createHash('sha256').update(token).digest() };
}

let db: pg.Client;
beforeAll(async () => {
  db = newClient();
  await db.connect();
});
afterAll(async () => {
  await db.end();
});

/** Create a business as the service role. Returns ids and the invitation token hash. */
async function createBusiness(c: pg.Client, slug: string, ownerEmail: string) {
  const { hash } = newToken();
  await c.query('set local role service_role');
  const res = await c.query<{ business_id: string; invitation_id: string }>(CREATE, [
    PLATFORM_ADMIN, `Biz ${slug}`, slug, 'America/New_York', ownerEmail, 'starter', hash,
  ]);
  await c.query('reset role');
  return { ...res.rows[0]!, hash };
}

async function stage(c: pg.Client, businessId: string): Promise<string> {
  const res = await c.query<{ stage: string }>('select stage from public.business_onboarding where business_id = $1', [businessId]);
  return res.rows[0]!.stage;
}

async function asService<T>(c: pg.Client, fn: () => Promise<T>): Promise<T> {
  await c.query('set local role service_role');
  try {
    return await fn();
  } finally {
    await c.query('reset role');
  }
}

describe('admin_create_business', () => {
  it('creates business, location, settings, trial, owner invitation and audit entries atomically', async () => {
    await inTx(db, async (c) => {
      const { business_id: id, invitation_id: inv } = await createBusiness(c, 'glow-lash', 'New.Owner@Example.test');
      const b = await c.query('select slug, status, contact_email from public.businesses where id = $1', [id]);
      expect(b.rows[0]).toEqual({ slug: 'glow-lash', status: 'onboarding', contact_email: 'new.owner@example.test' });
      expect((await c.query('select 1 from public.locations where business_id = $1', [id])).rowCount).toBe(1);
      expect((await c.query('select 1 from public.booking_settings where business_id = $1', [id])).rowCount).toBe(1);
      expect((await c.query(`select 1 from public.subscriptions where business_id = $1 and status = 'trialing'`, [id])).rowCount).toBe(1);
      // No owner membership until the invitation is accepted.
      expect((await c.query('select 1 from public.business_users where business_id = $1', [id])).rowCount).toBe(0);
      const i = await c.query('select email, role, accepted_at from public.business_invitations where id = $1', [inv]);
      expect(i.rows[0]).toEqual({ email: 'new.owner@example.test', role: 'owner', accepted_at: null });
      const audit = await c.query('select action from public.audit_logs where business_id = $1 order by id', [id]);
      expect(audit.rows.map((r) => r.action)).toEqual(['business.created', 'invitation.created']);
      expect(await stage(c, id)).toBe('invitation_pending');
    });
  });

  it('refuses actors who are not platform owners or admins', async () => {
    for (const actor of [OWNER_A, STRANGER]) {
      await inTx(db, async (c) => {
        await c.query('set local role service_role');
        await expectQueryError(c, CREATE, [actor, 'X', 'x-biz', 'America/New_York', 'x@example.test', 'starter', newToken().hash], /not allowed/);
      });
    }
    await inTx(db, async (c) => {
      await c.query(`insert into public.platform_admins (user_id, role) values ($1, 'support')`, [STRANGER]);
      await c.query('set local role service_role');
      await expectQueryError(c, CREATE, [STRANGER, 'X', 'x-biz', 'America/New_York', 'x@example.test', 'starter', newToken().hash], /not allowed/);
    });
  });

  it('leaves nothing behind when any step fails', async () => {
    await inTx(db, async (c) => {
      await c.query('set local role service_role');
      await expectQueryError(c, CREATE, [PLATFORM_ADMIN, 'X', 'x-biz', 'Not/AZone', 'x@example.test', 'starter', newToken().hash], /check constraint/);
      await expectQueryError(c, CREATE, [PLATFORM_ADMIN, 'X', 'x-biz', 'America/New_York', 'not-an-email', 'starter', newToken().hash], /check constraint/);
      await expectQueryError(c, CREATE, [PLATFORM_ADMIN, 'X', 'x-biz', 'America/New_York', 'x@example.test', 'no-such-plan', newToken().hash], /foreign key/);
      await expectQueryError(c, CREATE, [PLATFORM_ADMIN, 'X', 'lash-a', 'America/New_York', 'x@example.test', 'starter', newToken().hash], /23505|duplicate/);
      await c.query('reset role');
      expect((await c.query(`select 1 from public.businesses where slug = 'x-biz'`)).rowCount).toBe(0);
      expect((await c.query(`select 1 from public.business_invitations where email = 'x@example.test'`)).rowCount).toBe(0);
    });
  });

  it('rejects malformed token hashes and out-of-range expiry', async () => {
    await inTx(db, async (c) => {
      await c.query('set local role service_role');
      await expectQueryError(c, CREATE, [PLATFORM_ADMIN, 'X', 'x-biz', 'America/New_York', 'x@example.test', 'starter', Buffer.from('short')], /check constraint/);
      await expectQueryError(
        c,
        `select * from public.admin_create_business($1, 'X', 'x-biz', 'America/New_York', 'x@example.test', 'starter', $2, now() + interval '30 days')`,
        [PLATFORM_ADMIN, newToken().hash],
        /between 1 hour and 14 days/,
      );
    });
  });

  it('cannot be called by signed-in users, even platform admins with MFA', async () => {
    await asUser(db, { sub: PLATFORM_ADMIN, aal: 'aal2' }, async (c) => {
      await expectQueryError(c, CREATE, [PLATFORM_ADMIN, 'X', 'x-biz', 'America/New_York', 'x@example.test', 'starter', newToken().hash], /permission denied/);
    });
  });

});

describe('invitation acceptance', () => {
  const getInv = 'select * from public.get_invitation($1)';
  const accept = 'select public.accept_invitation($1, $2) as business_id';

  it('describes an invitation without exposing secrets', async () => {
    await inTx(db, async (c) => {
      const { hash } = await createBusiness(c, 'desc-biz', 'stranger@example.test');
      const res = await asService(c, () => c.query(getInv, [hash]));
      expect(res.rows).toHaveLength(1);
      expect(res.rows[0]).toMatchObject({ business_name: 'Biz desc-biz', email: 'stranger@example.test', role: 'owner', state: 'pending', account_exists: true });
      expect(Object.keys(res.rows[0]!)).not.toContain('token_hash');
      const none = await asService(c, () => c.query(getInv, [newToken().hash]));
      expect(none.rowCount).toBe(0);
    });
  });

  it('creates the owner membership once, for the invited email only', async () => {
    await inTx(db, async (c) => {
      const { business_id: id, hash } = await createBusiness(c, 'acc-biz', 'stranger@example.test');
      await c.query('set local role service_role');
      await expectQueryError(c, accept, [hash, OWNER_B], /different email/);
      const ok = await c.query(accept, [hash, STRANGER]);
      expect(ok.rows[0]!.business_id).toBe(id);
      // Single use: the same link cannot be used again, by anyone.
      await expectQueryError(c, accept, [hash, STRANGER], /no longer valid/);
      const st = await c.query(getInv, [hash]);
      expect(st.rows[0]!.state).toBe('accepted');
      await c.query('reset role');
      const m = await c.query('select user_id, role, activated_at from public.business_users where business_id = $1', [id]);
      expect(m.rows).toEqual([{ user_id: STRANGER, role: 'owner', activated_at: null }]);
      const audit = await c.query(`select actor_id from public.audit_logs where business_id = $1 and action = 'invitation.accepted'`, [id]);
      expect(audit.rows).toEqual([{ actor_id: STRANGER }]);
      expect(await stage(c, id)).toBe('invitation_accepted');
    });
  });

  it('rejects expired, revoked and unknown invitations', async () => {
    await inTx(db, async (c) => {
      const exp = await createBusiness(c, 'exp-biz', 'stranger@example.test');
      // Age the invitation past its expiry (as the table owner).
      await c.query(`update public.business_invitations set created_at = now() - interval '9 days', expires_at = now() - interval '1 day' where id = $1`, [exp.invitation_id]);
      expect(await stage(c, exp.business_id)).toBe('invitation_expired');
      await c.query('set local role service_role');
      await expectQueryError(c, accept, [exp.hash, STRANGER], /expired/);
      await expectQueryError(c, accept, [newToken().hash, STRANGER], /not found/);
      await c.query('reset role');

      const rev = await createBusiness(c, 'rev-biz', 'stranger@example.test');
      await asService(c, () => c.query('select public.admin_revoke_invitation($1, $2, $3)', [PLATFORM_ADMIN, rev.invitation_id, 'typo']));
      await c.query('set local role service_role');
      await expectQueryError(c, accept, [rev.hash, STRANGER], /no longer valid/);
      // Revoking twice is an error, not a silent success.
      await expectQueryError(c, 'select public.admin_revoke_invitation($1, $2, null)', [PLATFORM_ADMIN, rev.invitation_id], /not open/);
      await c.query('reset role');
      const audit = await c.query(`select 1 from public.audit_logs where business_id = $1 and action = 'invitation.revoked'`, [rev.business_id]);
      expect(audit.rowCount).toBe(1);
    });
  });

  it('refuses invitations to suspended businesses', async () => {
    await inTx(db, async (c) => {
      const { hash } = newToken();
      await c.query(`insert into public.business_invitations (business_id, email, token_hash, expires_at) values ($1, 'stranger@example.test', $2, now() + interval '1 day')`, [C, hash]);
      await c.query('set local role service_role');
      expect((await c.query(getInv, [hash])).rows[0]!.state).toBe('unavailable');
      await expectQueryError(c, accept, [hash, STRANGER], /not accepting/);
    });
  });

  it('closed invitations cannot be reopened or altered', async () => {
    await inTx(db, async (c) => {
      await expectQueryError(c, `update public.business_invitations set accepted_at = null where business_id = $1`, [A], /already closed/);
      await expectQueryError(c, `update public.business_invitations set email = 'evil@example.test' where business_id = $1`, [B], /immutable/);
    });
  });

  it('resending revokes the old link and issues a new one', async () => {
    await inTx(db, async (c) => {
      const first = await createBusiness(c, 'resend-biz', 'typo@example.test');
      const second = newToken();
      const newId = await asService(c, () =>
        c.query<{ id: string }>(`select public.admin_reissue_owner_invitation($1, $2, $3, now() + interval '7 days', 'stranger@example.test') as id`, [PLATFORM_ADMIN, first.business_id, second.hash]),
      );
      await c.query('set local role service_role');
      await expectQueryError(c, accept, [first.hash, STRANGER], /no longer valid/);
      expect((await c.query(getInv, [first.hash])).rows[0]!.state).toBe('revoked');
      await c.query(accept, [second.hash, STRANGER]);
      // Once an owner exists, no more owner invitations can be issued.
      await expectQueryError(
        c,
        `select public.admin_reissue_owner_invitation($1, $2, $3, now() + interval '7 days')`,
        [PLATFORM_ADMIN, first.business_id, newToken().hash],
        /already has an owner/,
      );
      await c.query('reset role');
      const row = await c.query('select revoke_reason from public.business_invitations where id = $1', [first.invitation_id]);
      expect(row.rows[0]!.revoke_reason).toBe('superseded');
      expect(newId.rows[0]!.id).not.toBe(first.invitation_id);
    });
  });

  it('only one of two simultaneous acceptances of the same link succeeds', async () => {
    const { token, hash } = newToken();
    const slug = `race-${token.slice(0, 6).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`;
    const setup = newClient();
    await setup.connect();
    let businessId = '';
    try {
      await setup.query('set role service_role');
      const res = await setup.query<{ business_id: string }>(CREATE, [PLATFORM_ADMIN, 'Race', slug, 'America/New_York', 'stranger@example.test', null, hash]);
      businessId = res.rows[0]!.business_id;
      await setup.query('reset role');

      const clients = [newClient(), newClient()];
      await Promise.all(clients.map((x) => x.connect()));
      const results = await Promise.allSettled(
        clients.map(async (x) => {
          await x.query('set role service_role');
          return x.query(accept, [hash, STRANGER]);
        }),
      );
      await Promise.all(clients.map((x) => x.end()));
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const members = await setup.query('select 1 from public.business_users where business_id = $1', [businessId]);
      expect(members.rowCount).toBe(1);
    } finally {
      // Committed rows: remove them without firing the audit-log immutability triggers.
      if (businessId) {
        await setup.query('begin');
        await setup.query(`set local session_replication_role = replica`);
        for (const t of ['audit_logs', 'business_users', 'business_invitations', 'subscriptions', 'booking_settings', 'locations']) {
          await setup.query(`delete from public.${t} where business_id = $1`, [businessId]);
        }
        await setup.query('delete from public.businesses where id = $1', [businessId]);
        await setup.query('commit');
      }
      await setup.end();
    }
  });

  it('signed-in users cannot look up or accept invitations directly', async () => {
    await asUser(db, { sub: STRANGER, aal: 'aal2' }, async (c) => {
      await expectQueryError(c, getInv, [Buffer.alloc(32)], /permission denied/);
      await expectQueryError(c, accept, [Buffer.alloc(32), STRANGER], /permission denied/);
    });
  });
});

describe('invitation visibility', () => {
  it('nobody but the service role can read token hashes', async () => {
    for (const claims of [{ sub: OWNER_A, aal: 'aal2' as const }, { sub: PLATFORM_ADMIN, aal: 'aal2' as const }]) {
      await asUser(db, claims, async (c) => {
        await expectQueryError(c, 'select token_hash from public.business_invitations', [], /permission denied/);
      });
    }
  });

  it('owners see their own invitations; staff and other tenants do not', async () => {
    await asUser(db, { sub: OWNER_A }, async (c) => {
      const res = await c.query('select business_id from public.business_invitations');
      expect(res.rows.map((r) => r.business_id)).toEqual([A]);
    });
    await asUser(db, { sub: STAFF_A }, async (c) => {
      expect((await c.query('select 1 from public.business_invitations')).rowCount).toBe(0);
    });
  });

  it('platform admins see every invitation only with MFA', async () => {
    await asUser(db, { sub: PLATFORM_ADMIN, aal: 'aal1' }, async (c) => {
      expect((await c.query('select 1 from public.business_invitations')).rowCount).toBe(0);
      expect((await c.query('select 1 from public.business_onboarding')).rowCount).toBe(0);
    });
    await asUser(db, { sub: PLATFORM_ADMIN, aal: 'aal2' }, async (c) => {
      expect((await c.query('select 1 from public.business_invitations')).rowCount).toBeGreaterThanOrEqual(2);
      const stages = await c.query('select business_id, stage from public.business_onboarding order by slug');
      expect(stages.rows).toEqual(
        expect.arrayContaining([
          { business_id: A, stage: 'ready' },
          { business_id: C, stage: 'suspended' },
        ]),
      );
    });
  });

  it('signed-in users cannot write invitations', async () => {
    await asUser(db, { sub: OWNER_A, aal: 'aal2' }, async (c) => {
      await expectQueryError(
        c,
        `insert into public.business_invitations (business_id, email, token_hash, expires_at) values ($1, 'x@example.test', $2, now() + interval '1 day')`,
        [A, Buffer.alloc(32)],
        /permission denied/,
      );
      await expectQueryError(c, `update public.business_invitations set revoked_at = now()`, [], /permission denied/);
    });
  });
});

describe('account activation and lifecycle', () => {
  it('a member is activated only after verifying two-step authentication', async () => {
    await inTx(db, async (c) => {
      const { business_id: id, hash } = await createBusiness(c, 'life-biz', 'stranger@example.test');
      await asService(c, () => c.query('select public.accept_invitation($1, $2)', [hash, STRANGER]));

      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: STRANGER, role: 'authenticated', aal: 'aal1' })]);
      await c.query('set local role authenticated');
      await expectQueryError(c, 'select public.mark_membership_activated()', [], /two-step verification/);
      await c.query('reset role');
      expect(await stage(c, id)).toBe('invitation_accepted');

      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: STRANGER, role: 'authenticated', aal: 'aal2' })]);
      await c.query('set local role authenticated');
      expect((await c.query('select public.mark_membership_activated() as n')).rows[0]!.n).toBe(1);
      expect((await c.query('select public.mark_membership_activated() as n')).rows[0]!.n).toBe(0);
      await c.query('reset role');
      expect(await stage(c, id)).toBe('account_activated');

      // Activation to "ready" is refused until the business can take bookings.
      await c.query('set local role service_role');
      await expectQueryError(c, `select public.admin_set_business_status($1, $2, 'active')`, [PLATFORM_ADMIN, id], /not configured/);
      await c.query('reset role');

      const loc = await c.query<{ id: string }>('select id from public.locations where business_id = $1', [id]);
      const svc = await c.query<{ id: string }>(`insert into public.services (business_id, name, duration_minutes, price_cents) values ($1, 'Lash fill', 60, 8000) returning id`, [id]);
      const st = await c.query<{ id: string }>(`insert into public.staff (business_id, location_id, display_name) values ($1, $2, 'Lead') returning id`, [id, loc.rows[0]!.id]);
      await c.query('insert into public.staff_services (business_id, staff_id, service_id) values ($1, $2, $3)', [id, st.rows[0]!.id, svc.rows[0]!.id]);
      await c.query(`insert into public.availability_rules (business_id, staff_id, weekday, start_time, end_time) values ($1, $2, 2, '09:00', '17:00')`, [id, st.rows[0]!.id]);
      expect(await stage(c, id)).toBe('account_activated'); // policy still missing
      await c.query(`update public.booking_settings set policy_text = 'Deposits are non-refundable within 24 hours.' where business_id = $1`, [id]);
      expect(await stage(c, id)).toBe('configuration_completed');

      await c.query('set local role service_role');
      await c.query(`select public.admin_set_business_status($1, $2, 'active')`, [PLATFORM_ADMIN, id]);
      await expectQueryError(c, `select public.admin_set_business_status($1, $2, 'suspended')`, [PLATFORM_ADMIN, id], /reason is required/);
      await expectQueryError(c, `select public.admin_set_business_status($1, $2, 'suspended', 'x')`, [OWNER_A, id], /not allowed/);
      await c.query('reset role');
      expect(await stage(c, id)).toBe('ready');
      const audit = await c.query(`select action from public.audit_logs where business_id = $1 order by id`, [id]);
      expect(audit.rows.map((r) => r.action)).toEqual([
        'business.created', 'invitation.created', 'invitation.accepted', 'account.activated', 'business.status_changed',
      ]);
    });
  });

  it('members cannot mark themselves activated by writing the column', async () => {
    await asUser(db, { sub: OWNER_A, aal: 'aal2' }, async (c) => {
      await expectQueryError(c, 'update public.business_users set activated_at = now() where user_id = $1', [OWNER_A], /permission denied/);
    });
  });

  it('admin actions outside the database are recorded in the audit log', async () => {
    await inTx(db, async (c) => {
      await asService(c, () => c.query(`select public.admin_record_action($1, 'user.mfa_reset', $2, $3)`, [PLATFORM_ADMIN, OWNER_A, A]));
      await c.query('set local role service_role');
      await expectQueryError(c, `select public.admin_record_action($1, 'user.anything', $2)`, [PLATFORM_ADMIN, OWNER_A], /unknown admin action/);
      await expectQueryError(c, `select public.admin_record_action($1, 'user.mfa_reset', $2)`, [OWNER_A, OWNER_A], /not allowed/);
      await c.query('reset role');
      const res = await c.query(`select actor_id, target_id from public.audit_logs where action = 'user.mfa_reset'`);
      expect(res.rows).toEqual([{ actor_id: PLATFORM_ADMIN, target_id: OWNER_A }]);
    });
  });
});

describe('step-up authentication for team changes', () => {
  const addMember = `insert into public.business_users (business_id, user_id, role) values ($1, $2, 'staff')`;
  const nowSec = () => Math.floor(Date.now() / 1000);

  it('owners without MFA cannot change the team', async () => {
    await asUser(db, { sub: OWNER_A, aal: 'aal1' }, async (c) => {
      await expectQueryError(c, addMember, [A, STRANGER], /row-level security/);
      const upd = await c.query(`update public.business_users set role = 'manager' where user_id = $1`, [STAFF_A]);
      expect(upd.rowCount).toBe(0);
    });
  });

  it('owners whose MFA check is older than 15 minutes must verify again', async () => {
    await asUser(db, { sub: OWNER_A, aal: 'aal2', amr: [{ method: 'totp', timestamp: nowSec() - 3600 }] }, async (c) => {
      await expectQueryError(c, addMember, [A, STRANGER], /row-level security/);
    });
  });

  it('owners with a fresh MFA check can change their own team, not another tenant', async () => {
    await asUser(db, { sub: OWNER_A, aal: 'aal2', amr: [{ method: 'password', timestamp: nowSec() - 7200 }, { method: 'totp', timestamp: nowSec() - 60 }] }, async (c) => {
      await c.query(addMember, [A, STRANGER]);
      await expectQueryError(c, addMember, [B, STRANGER], /row-level security/);
    });
  });
});

describe('add_staff_member (Business Hub setup)', () => {
  const call = `select public.add_staff_member($1, $2, $3::uuid[], $4::smallint[], '09:00', '17:00') as id`;
  const SERVICE_A = 'aa000000-0000-4000-8000-000000000020';
  const SERVICE_B = 'bb000000-0000-4000-8000-000000000020';

  it('adds staff, services and hours together for the caller’s own business', async () => {
    await asUser(db, { sub: OWNER_A }, async (c) => {
      const res = await c.query<{ id: string }>(call, [A, 'New Artist', [SERVICE_A], [1, 2, 3]]);
      const id = res.rows[0]!.id;
      expect((await c.query('select 1 from public.availability_rules where staff_id = $1', [id])).rowCount).toBe(3);
      expect((await c.query('select 1 from public.staff_services where staff_id = $1', [id])).rowCount).toBe(1);
    });
  });

  it('cannot write into another tenant or link another tenant’s service', async () => {
    await asUser(db, { sub: OWNER_A }, async (c) => {
      await expectQueryError(c, call, [B, 'Intruder', [], [1]], /business not found|row-level security/);
      await expectQueryError(c, call, [A, 'Mixed', [SERVICE_B], [1]], /foreign key|row-level security/);
      // The failed call left no partial staff row behind.
      expect((await c.query(`select 1 from public.staff where display_name = 'Mixed'`)).rowCount).toBe(0);
    });
  });

  it('is refused for staff-level members', async () => {
    await asUser(db, { sub: STAFF_A }, async (c) => {
      await expectQueryError(c, call, [A, 'Sneaky', [], [1]], /row-level security/);
    });
  });
});
