import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asUser, expectQueryError, inTx, newClient } from './helpers';

const PLATFORM_ADMIN = 'ee000000-0000-4000-8000-0000000000f1';
const OWNER_A = 'ee000000-0000-4000-8000-0000000000a1';
const STRANGER = 'ee000000-0000-4000-8000-0000000000f9';

const call = `select public.admin_provision_business($1, $2, $3, $4, $5, $6) as id`;

let db: pg.Client;
beforeAll(async () => {
  db = newClient();
  await db.connect();
});
afterAll(async () => {
  await db.end();
});

describe('admin_provision_business', () => {
  it('creates the business, location, settings, owner, trial and audit entry together', async () => {
    await inTx(db, async (c) => {
      await c.query('set local role service_role');
      const res = await c.query<{ id: string }>(call, [
        PLATFORM_ADMIN, 'Glow Lash Studio', 'glow-lash', 'America/New_York', 'Stranger@Example.test', 'starter',
      ]);
      const id = res.rows[0]!.id;
      await c.query('reset role');
      const b = await c.query('select slug, status from public.businesses where id = $1', [id]);
      expect(b.rows[0]).toEqual({ slug: 'glow-lash', status: 'onboarding' });
      const owner = await c.query('select user_id, role from public.business_users where business_id = $1', [id]);
      expect(owner.rows).toEqual([{ user_id: STRANGER, role: 'owner' }]);
      expect((await c.query('select 1 from public.locations where business_id = $1', [id])).rowCount).toBe(1);
      expect((await c.query('select 1 from public.booking_settings where business_id = $1', [id])).rowCount).toBe(1);
      const sub = await c.query('select status from public.subscriptions where business_id = $1', [id]);
      expect(sub.rows[0]).toEqual({ status: 'trialing' });
      const audit = await c.query('select action, actor_id from public.audit_logs where business_id = $1', [id]);
      expect(audit.rows).toEqual([{ action: 'business.created', actor_id: PLATFORM_ADMIN }]);
    });
  });

  it('refuses callers who are not platform owners or admins', async () => {
    await inTx(db, async (c) => {
      await c.query('set local role service_role');
      await expectQueryError(c, call, [OWNER_A, 'X', 'x-biz', 'America/New_York', 'stranger@example.test', 'starter'], /not allowed/);
    });
  });

  it('requires the owner to have been invited first', async () => {
    await inTx(db, async (c) => {
      await c.query('set local role service_role');
      await expectQueryError(c, call, [PLATFORM_ADMIN, 'X', 'x-biz', 'America/New_York', 'nobody@example.test', 'starter'], /invite the owner first/);
    });
  });

  it('rolls back everything if any part fails', async () => {
    await inTx(db, async (c) => {
      await c.query('set local role service_role');
      await expectQueryError(c, call, [PLATFORM_ADMIN, 'X', 'x-biz', 'Not/AZone', 'stranger@example.test', 'starter'], /check constraint/);
      await c.query('reset role');
      expect((await c.query(`select 1 from public.businesses where slug = 'x-biz'`)).rowCount).toBe(0);
    });
  });

  it('cannot be called by signed-in users, even platform admins with MFA', async () => {
    await asUser(db, { sub: PLATFORM_ADMIN, aal: 'aal2' }, async (c) => {
      await expectQueryError(c, call, [PLATFORM_ADMIN, 'X', 'x-biz', 'America/New_York', 'stranger@example.test', 'starter'], /permission denied/);
    });
  });
});
