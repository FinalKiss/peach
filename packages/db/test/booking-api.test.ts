import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asUser, expectQueryError, inTx, newClient } from './helpers';

const A = 'aa000000-0000-4000-8000-000000000001';
const B = 'bb000000-0000-4000-8000-000000000001';
const C = 'cc000000-0000-4000-8000-000000000001';
const KEY_A = Buffer.from([1]); // fixture site key hashes
const KEY_B = Buffer.from([2]);
const SERVICE_A = 'aa000000-0000-4000-8000-000000000020';
const SERVICE_B = 'bb000000-0000-4000-8000-000000000020';
const OWNER_A = 'ee000000-0000-4000-8000-0000000000a1';

const CATALOG = 'select public.api_catalog($1) as r';
const INPUTS = `select public.api_availability_inputs($1, $2, '2026-12-06T00:00Z', '2026-12-13T00:00Z') as r`;

let db: pg.Client;
beforeAll(async () => {
  db = newClient();
  await db.connect();
});
afterAll(async () => {
  await db.end();
});

async function asService<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  return inTx(db, async (c) => {
    await c.query('set local role service_role');
    return fn(c);
  });
}

describe('public booking API functions', () => {
  it('run as the restricted booking_api role, so row-level security applies', async () => {
    const res = await db.query(`
      select p.proname, r.rolname from pg_proc p join pg_roles r on r.oid = p.proowner
       where p.proname in ('api_catalog', 'api_availability_inputs') order by 1`);
    expect(res.rows).toEqual([
      { proname: 'api_availability_inputs', rolname: 'booking_api' },
      { proname: 'api_catalog', rolname: 'booking_api' },
    ]);
    const create = await db.query(`select has_schema_privilege('booking_api', 'public', 'CREATE') as c`);
    expect(create.rows[0]!.c).toBe(false);
  });

  it('return only the site key’s own business', async () => {
    await asService(async (c) => {
      const a = (await c.query(CATALOG, [KEY_A])).rows[0]!.r;
      expect(a.business).toEqual({ name: 'Lash A', slug: 'lash-a' });
      expect(a.services.map((s: { id: string }) => s.id)).toEqual([SERVICE_A]);
      expect(a.services[0].staff).toHaveLength(2);
      expect(a.location.timezone).toBe('America/New_York');
      const b = (await c.query(CATALOG, [KEY_B])).rows[0]!.r;
      expect(b.services.map((s: { id: string }) => s.id)).toEqual([SERVICE_B]);
    });
  });

  it('refuse unknown, revoked, disabled-site and non-active-business keys', async () => {
    await asService(async (c) => {
      await expectQueryError(c, CATALOG, [Buffer.alloc(32)], /invalid site key/);
    });
    await inTx(db, async (c) => {
      await c.query(`update public.site_keys set revoked_at = now() where business_id = $1`, [A]);
      await c.query('set local role service_role');
      await expectQueryError(c, CATALOG, [KEY_A], /invalid site key/);
    });
    await inTx(db, async (c) => {
      await c.query(`update public.websites set status = 'disabled' where business_id = $1`, [A]);
      await c.query('set local role service_role');
      await expectQueryError(c, CATALOG, [KEY_A], /invalid site key/);
    });
    await inTx(db, async (c) => {
      await c.query(`insert into public.websites (id, business_id, slug, status) values ('cc000000-0000-4000-8000-000000000080', $1, 'closed-c', 'live')`, [C]);
      await c.query(`insert into public.site_keys (business_id, website_id, key_prefix, key_hash) values ($1, 'cc000000-0000-4000-8000-000000000080', 'sk_site_cccc', '\\x03')`, [C]);
      await c.query('set local role service_role');
      await expectQueryError(c, CATALOG, [Buffer.from([3])], /invalid site key/);
    });
  });

  it('give availability inputs for the tenant only, with no customer details', async () => {
    await asService(async (c) => {
      const r = (await c.query(INPUTS, [KEY_A, SERVICE_A])).rows[0]!.r;
      expect(r.timezone).toBe('America/New_York');
      expect(r.service.duration_minutes).toBe(120);
      expect(r.staff).toHaveLength(2);
      expect(r.location_hours).toEqual([{ weekday: 1, start: '08:00:00', end: '18:00:00' }]);
      expect(r.busy).toHaveLength(2); // A's two confirmed appointments, not B's
      for (const b of r.busy) expect(Object.keys(b).sort()).toEqual(['end', 'staff_id', 'start']);
      expect(JSON.stringify(r)).not.toContain('shared@example.test');
    });
  });

  it('cannot reach another tenant’s service through its own key', async () => {
    await asService(async (c) => {
      await expectQueryError(c, INPUTS, [KEY_A, SERVICE_B], /service not found/);
    });
  });

  it('ignore expired holds and refuse oversized windows', async () => {
    await inTx(db, async (c) => {
      await c.query(`
        insert into public.appointments (business_id, location_id, service_id, staff_id, status, source, starts_at, ends_at,
                                         price_cents, currency, hold_expires_at)
        values ($1, 'aa000000-0000-4000-8000-000000000010', $2, 'aa000000-0000-4000-8000-000000000030', 'held', 'online',
                '2026-12-08 14:00Z', '2026-12-08 16:00Z', 15000, 'USD', now() - interval '1 minute')`, [A, SERVICE_A]);
      await c.query('set local role service_role');
      const r = (await c.query(INPUTS, [KEY_A, SERVICE_A])).rows[0]!.r;
      expect(r.busy).toHaveLength(2);
      await expectQueryError(
        c,
        `select public.api_availability_inputs($1, $2, '2026-12-01T00:00Z', '2027-02-01T00:00Z')`,
        [KEY_A, SERVICE_A],
        /at most 35 days/,
      );
    });
  });

  it('are not callable by browsers or signed-in users', async () => {
    await asUser(db, { sub: OWNER_A, aal: 'aal2' }, async (c) => {
      await expectQueryError(c, CATALOG, [KEY_A], /permission denied/);
    });
    await inTx(db, async (c) => {
      await c.query('set local role anon');
      await expectQueryError(c, CATALOG, [KEY_A], /permission denied/);
    });
  });

  it('the tenant setting does not leak past the transaction', async () => {
    await asService(async (c) => {
      await c.query(CATALOG, [KEY_A]);
    });
    const after = await db.query(`select current_setting('app.business_id', true) as v`);
    expect(after.rows[0]!.v ?? '').toBe('');
    void B;
  });
});
