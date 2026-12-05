import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asBookingApi, asRole, asUser, expectQueryError, inTx, newClient } from './helpers';

const A = 'aa000000-0000-4000-8000-000000000001';
const B = 'bb000000-0000-4000-8000-000000000001';
const C = 'cc000000-0000-4000-8000-000000000001';
const OWNER_A = 'ee000000-0000-4000-8000-0000000000a1';
const STAFF_A = 'ee000000-0000-4000-8000-0000000000a2';
const DESK_A = 'ee000000-0000-4000-8000-0000000000a3';
const PLATFORM_ADMIN = 'ee000000-0000-4000-8000-0000000000f1';
const STRANGER = 'ee000000-0000-4000-8000-0000000000f9';

// Every table that carries business_id, with the column holding the tenant.
const TENANT_TABLES: Array<[table: string, tenantColumn: string]> = [
  ['businesses', 'id'],
  ['business_users', 'business_id'],
  ['business_invitations', 'business_id'],
  ['business_onboarding', 'business_id'],
  ['locations', 'business_id'],
  ['location_hours', 'business_id'],
  ['booking_settings', 'business_id'],
  ['services', 'business_id'],
  ['staff', 'business_id'],
  ['staff_services', 'business_id'],
  ['availability_rules', 'business_id'],
  ['availability_exceptions', 'business_id'],
  ['customers', 'business_id'],
  ['customer_notes', 'business_id'],
  ['appointments', 'business_id'],
  ['appointment_events', 'business_id'],
  ['payment_integrations', 'business_id'],
  ['payments', 'business_id'],
  ['refunds', 'business_id'],
  ['websites', 'business_id'],
  ['domains', 'business_id'],
  ['deployments', 'business_id'],
  ['site_content', 'business_id'],
  ['site_keys', 'business_id'],
  ['notification_outbox', 'business_id'],
  ['subscriptions', 'business_id'],
  ['audit_logs', 'business_id'],
];

let db: pg.Client;

beforeAll(async () => {
  db = newClient();
  await db.connect();
});

afterAll(async () => {
  await db.end();
});

async function count(client: pg.Client, sql: string, params: unknown[] = []): Promise<number> {
  const res = await client.query<{ n: string }>(`select count(*)::text as n from (${sql}) q`, params);
  return Number(res.rows[0]?.n ?? 0);
}

describe('schema guarantees', () => {
  it('enables row-level security on every public table', async () => {
    const res = await db.query<{ relname: string }>(`
      select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`);
    expect(res.rows.map((r) => r.relname)).toEqual([]);
  });

  it('covers every tenant table in this test suite', async () => {
    const res = await db.query<{ table_name: string }>(`
      select table_name from information_schema.columns
       where table_schema = 'public' and column_name = 'business_id'`);
    const covered = new Set(TENANT_TABLES.map(([t]) => t));
    const missing = res.rows.map((r) => r.table_name).filter((t) => !covered.has(t));
    expect(missing).toEqual([]);
  });

  it('gives anonymous clients no table access at all', async () => {
    for (const [table] of TENANT_TABLES) {
      await asRole(db, 'anon', async (c) => {
        await expectQueryError(c, `select 1 from public.${table} limit 1`, [], /permission denied/);
      });
    }
  });
});

describe('business users only see their own tenant', () => {
  for (const [table, col] of TENANT_TABLES) {
    it(`owner of A sees no rows of B in ${table}`, async () => {
      await asUser(db, { sub: OWNER_A }, async (c) => {
        // Some tables are deliberately hidden from hub users entirely.
        try {
          await c.query('savepoint s');
          const other = await count(c, `select 1 from public.${table} where ${col} <> $1`, [A]);
          expect(other).toBe(0);
          await c.query('release savepoint s');
        } catch (err) {
          await c.query('rollback to savepoint s');
          expect((err as Error).message).toMatch(/permission denied/);
        }
      });
    });
  }

  it('owner of A does see their own core rows', async () => {
    await asUser(db, { sub: OWNER_A }, async (c) => {
      expect(await count(c, 'select 1 from public.services')).toBe(1);
      expect(await count(c, 'select 1 from public.appointments')).toBe(2);
      expect(await count(c, 'select 1 from public.customers')).toBe(2);
      expect(await count(c, 'select 1 from public.payments')).toBe(1);
    });
  });

  it('a user with no membership sees nothing', async () => {
    await asUser(db, { sub: STRANGER }, async (c) => {
      expect(await count(c, 'select 1 from public.businesses')).toBe(0);
      expect(await count(c, 'select 1 from public.appointments')).toBe(0);
      expect(await count(c, 'select 1 from public.customers')).toBe(0);
    });
  });

  it('owner of A cannot write into B', async () => {
    await asUser(db, { sub: OWNER_A }, async (c) => {
      await expectQueryError(
        c,
        `insert into public.services (business_id, name, duration_minutes, price_cents) values ($1, 'x', 30, 100)`,
        [B],
        /row-level security/,
      );
      const upd = await c.query(`update public.services set name = 'hacked' where business_id = $1`, [B]);
      expect(upd.rowCount).toBe(0);
      const del = await c.query(`delete from public.customers where business_id = $1`, [B]);
      expect(del.rowCount).toBe(0);
    });
  });

  it('owner of A cannot add themselves to B', async () => {
    await asUser(db, { sub: OWNER_A }, async (c) => {
      await expectQueryError(
        c,
        `insert into public.business_users (business_id, user_id, role) values ($1, $2, 'owner')`,
        [B, OWNER_A],
        /row-level security/,
      );
    });
  });

  it('owner of A cannot move a row into B by changing business_id', async () => {
    await asUser(db, { sub: OWNER_A }, async (c) => {
      await expectQueryError(
        c,
        `update public.services set business_id = $1 where business_id = $2`,
        [B, A],
        /row-level security|foreign key/,
      );
    });
  });
});

describe('roles inside one business', () => {
  it('staff see only their own appointments and those customers', async () => {
    await asUser(db, { sub: STAFF_A }, async (c) => {
      const appts = await c.query<{ id: string }>('select id from public.appointments');
      expect(appts.rows.map((r) => r.id)).toEqual(['aa000000-0000-4000-8000-000000000050']);
      const customers = await c.query<{ id: string }>('select id from public.customers');
      expect(customers.rows.map((r) => r.id)).toEqual(['aa000000-0000-4000-8000-000000000040']);
    });
  });

  it('staff and front desk cannot see payments, refunds or integrations', async () => {
    for (const user of [STAFF_A, DESK_A]) {
      await asUser(db, { sub: user }, async (c) => {
        expect(await count(c, 'select 1 from public.payments')).toBe(0);
        expect(await count(c, 'select 1 from public.refunds')).toBe(0);
        expect(await count(c, 'select id from public.payment_integrations')).toBe(0);
      });
    }
  });

  it('front desk cannot change services or settings', async () => {
    await asUser(db, { sub: DESK_A }, async (c) => {
      const upd = await c.query(`update public.services set price_cents = 1 where business_id = $1`, [A]);
      expect(upd.rowCount).toBe(0);
    });
  });

  it('nobody in the hub can read encrypted payment tokens', async () => {
    await asUser(db, { sub: OWNER_A }, async (c) => {
      await expectQueryError(
        c,
        'select access_token_ciphertext from public.payment_integrations',
        [],
        /permission denied/,
      );
      expect(await count(c, 'select id, provider, status from public.payment_integrations')).toBe(1);
    });
  });

  it('hub users cannot write payments, refunds or money columns', async () => {
    await asUser(db, { sub: OWNER_A }, async (c) => {
      await expectQueryError(
        c,
        `update public.payments set status = 'refunded' where business_id = $1`,
        [A],
        /permission denied/,
      );
      await expectQueryError(
        c,
        `insert into public.refunds (business_id, payment_id, amount_cents, idempotency_key)
         values ($1, 'aa000000-0000-4000-8000-000000000070', 100, 'x')`,
        [A],
        /permission denied/,
      );
      await expectQueryError(
        c,
        `update public.appointments set amount_paid_cents = 15000 where business_id = $1`,
        [A],
        /permission denied/,
      );
    });
  });

  it('site keys and the webhook inbox are invisible to the hub', async () => {
    await asUser(db, { sub: OWNER_A }, async (c) => {
      await expectQueryError(c, 'select 1 from public.site_keys', [], /permission denied/);
      await expectQueryError(c, 'select 1 from public.webhook_events', [], /permission denied/);
    });
  });
});

describe('platform admins', () => {
  it('see nothing without MFA (aal1)', async () => {
    await asUser(db, { sub: PLATFORM_ADMIN, aal: 'aal1' }, async (c) => {
      expect(await count(c, 'select 1 from public.businesses')).toBe(0);
    });
  });

  it('can read across tenants with MFA (aal2) but not write through RLS', async () => {
    await asUser(db, { sub: PLATFORM_ADMIN, aal: 'aal2' }, async (c) => {
      expect(await count(c, 'select 1 from public.businesses')).toBe(3);
      const upd = await c.query(`update public.services set name = 'x'`);
      expect(upd.rowCount).toBe(0);
    });
  });
});

describe('public booking API role', () => {
  it('sees nothing when no tenant is set', async () => {
    await asBookingApi(db, null, async (c) => {
      expect(await count(c, 'select 1 from public.services')).toBe(0);
      expect(await count(c, 'select 1 from public.businesses')).toBe(0);
    });
  });

  it('sees only the resolved tenant', async () => {
    await asBookingApi(db, A, async (c) => {
      const svc = await c.query<{ business_id: string }>('select business_id from public.services');
      expect(svc.rows.every((r) => r.business_id === A)).toBe(true);
      expect(svc.rowCount).toBe(1);
      expect(await count(c, 'select 1 from public.customers where business_id <> $1', [A])).toBe(0);
    });
  });

  it('cannot see a suspended business', async () => {
    await asBookingApi(db, C, async (c) => {
      expect(await count(c, 'select 1 from public.businesses')).toBe(0);
    });
  });

  it('cannot read payments, integrations, site keys or audit logs', async () => {
    await asBookingApi(db, A, async (c) => {
      for (const t of ['payments', 'refunds', 'payment_integrations', 'site_keys', 'audit_logs', 'webhook_events']) {
        await expectQueryError(c, `select 1 from public.${t}`, [], /permission denied/);
      }
    });
  });

  it('cannot create a booking for another tenant', async () => {
    await asBookingApi(db, A, async (c) => {
      await expectQueryError(
        c,
        `insert into public.appointments (business_id, location_id, service_id, staff_id, status, source,
           starts_at, ends_at, price_cents, currency, hold_expires_at)
         values ($1, 'bb000000-0000-4000-8000-000000000010', 'bb000000-0000-4000-8000-000000000020',
                 'bb000000-0000-4000-8000-000000000030', 'held', 'online',
                 '2026-12-08 15:00Z', '2026-12-08 16:00Z', 6000, 'USD', now() + interval '10 minutes')`,
        [B],
        /row-level security/,
      );
    });
  });

  it('can only create online bookings', async () => {
    await asBookingApi(db, A, async (c) => {
      await expectQueryError(
        c,
        `insert into public.appointments (business_id, location_id, service_id, staff_id, status, source,
           starts_at, ends_at, price_cents, currency, hold_expires_at)
         values ($1, 'aa000000-0000-4000-8000-000000000010', 'aa000000-0000-4000-8000-000000000020',
                 'aa000000-0000-4000-8000-000000000030', 'held', 'manual',
                 '2026-12-08 15:00Z', '2026-12-08 17:00Z', 15000, 'USD', now() + interval '10 minutes')`,
        [A],
        /row-level security/,
      );
    });
  });
});

describe('composite foreign keys', () => {
  it('stop even privileged code from linking rows across tenants', async () => {
    await inTx(db, async (c) => {
      await expectQueryError(
        c,
        `insert into public.appointments (business_id, location_id, service_id, staff_id, status, source,
           starts_at, ends_at, price_cents, currency, hold_expires_at)
         values ($1, 'aa000000-0000-4000-8000-000000000010', 'bb000000-0000-4000-8000-000000000020',
                 'aa000000-0000-4000-8000-000000000030', 'held', 'online',
                 '2026-12-08 15:00Z', '2026-12-08 16:00Z', 6000, 'USD', now() + interval '10 minutes')`,
        [A],
        /foreign key/,
      );
      await expectQueryError(
        c,
        `insert into public.payments (business_id, appointment_id, integration_id, provider, kind, amount_cents,
           currency, idempotency_key)
         values ($1, 'aa000000-0000-4000-8000-000000000050', 'bb000000-0000-4000-8000-000000000060',
                 'stripe', 'full', 100, 'USD', 'cross-tenant')`,
        [A],
        /foreign key/,
      );
    });
  });
});

describe('audit log', () => {
  it('is append-only, even for the database owner', async () => {
    await inTx(db, async (c) => {
      await expectQueryError(c, `update public.audit_logs set action = 'x'`, [], /append-only/);
      await expectQueryError(c, `delete from public.audit_logs`, [], /append-only/);
    });
  });
});
