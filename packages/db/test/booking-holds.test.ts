import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expectQueryError, inTx, newClient } from './helpers';

const A = 'aa000000-0000-4000-8000-000000000001';
const KEY_A = Buffer.from([1]);
const KEY_B = Buffer.from([2]);
const SERVICE_A = 'aa000000-0000-4000-8000-000000000020'; // 120 min, $150, $50 fixed deposit, 15 min buffer after
const STAFF_A1 = 'aa000000-0000-4000-8000-000000000030';
const STAFF_A2 = 'aa000000-0000-4000-8000-000000000031';
const STAFF_B1 = 'bb000000-0000-4000-8000-000000000030';

const HOLD = 'select public.api_create_hold($1, $2, $3, $4, $5) as r';
const CHECKOUT = 'select public.api_checkout($1, $2, $3, $4, $5, 1, $6, $7) as r';

// A slot well clear of the fixture appointments and inside the booking window.
const SLOT = new Date(Math.ceil((Date.now() + 10 * 86_400_000) / 3_600_000) * 3_600_000).toISOString();
const key = () => `test-${randomBytes(12).toString('hex')}`;
const token = () => randomBytes(32);

let db: pg.Client;
beforeAll(async () => {
  db = newClient();
  await db.connect();
});
afterAll(async () => {
  await db.end();
});

async function service<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  return inTx(db, async (c) => {
    await c.query('set local role service_role');
    return fn(c);
  });
}

describe('holds', () => {
  it('reserve a slot with a server-computed price and deposit', async () => {
    await service(async (c) => {
      const r = (await c.query(HOLD, [KEY_A, SERVICE_A, STAFF_A1, SLOT, key()])).rows[0]!.r;
      expect(r).toMatchObject({ status: 'held', staff_id: STAFF_A1, price_cents: 15000, amount_due_now_cents: 5000, currency: 'USD' });
      expect(Date.parse(r.ends_at) - Date.parse(r.starts_at)).toBe(120 * 60_000);
      expect(Date.parse(r.hold_expires_at)).toBeGreaterThan(Date.now());
    });
  });

  it('refuse a second hold on the same time with a clear error', async () => {
    await service(async (c) => {
      await c.query(HOLD, [KEY_A, SERVICE_A, STAFF_A1, SLOT, key()]);
      await expectQueryError(c, HOLD, [KEY_A, SERVICE_A, STAFF_A1, SLOT, key()], /slot unavailable: just taken/);
      // Another staff member at the same time is fine.
      await c.query(HOLD, [KEY_A, SERVICE_A, STAFF_A2, SLOT, key()]);
    });
  });

  it('are idempotent per key, and a reused key cannot book something else', async () => {
    await service(async (c) => {
      const k = key();
      const first = (await c.query(HOLD, [KEY_A, SERVICE_A, STAFF_A1, SLOT, k])).rows[0]!.r;
      const again = (await c.query(HOLD, [KEY_A, SERVICE_A, STAFF_A1, SLOT, k])).rows[0]!.r;
      expect(again.appointment_id).toBe(first.appointment_id);
      const later = new Date(Date.parse(SLOT) + 86_400_000).toISOString();
      await expectQueryError(c, HOLD, [KEY_A, SERVICE_A, STAFF_A1, later, k], /reused/);
    });
  });

  it('free the slot once the hold lapses', async () => {
    await service(async (c) => {
      const r = (await c.query(HOLD, [KEY_A, SERVICE_A, STAFF_A1, SLOT, key()])).rows[0]!.r;
      await c.query('reset role');
      await c.query(`update public.appointments set hold_expires_at = now() - interval '1 second' where id = $1`, [r.appointment_id]);
      await c.query('set local role service_role');
      const second = (await c.query(HOLD, [KEY_A, SERVICE_A, STAFF_A1, SLOT, key()])).rows[0]!.r;
      expect(second.status).toBe('held');
      await c.query('reset role');
      const old = await c.query('select status from public.appointments where id = $1', [r.appointment_id]);
      expect(old.rows[0]!.status).toBe('expired');
    });
  });

  it('refuse times outside the booking window, wrong staff and other tenants’ staff', async () => {
    await service(async (c) => {
      const soon = new Date(Date.now() + 30 * 60_000).toISOString();
      await expectQueryError(c, HOLD, [KEY_A, SERVICE_A, STAFF_A1, soon, key()], /outside the booking window/);
      const far = new Date(Date.now() + 200 * 86_400_000).toISOString();
      await expectQueryError(c, HOLD, [KEY_A, SERVICE_A, STAFF_A1, far, key()], /outside the booking window/);
      await expectQueryError(c, HOLD, [KEY_A, SERVICE_A, STAFF_B1, SLOT, key()], /does not perform/);
      await expectQueryError(c, HOLD, [KEY_B, SERVICE_A, STAFF_A1, SLOT, key()], /service not found/);
    });
  });

  it('let exactly one of 30 simultaneous requests win the same slot', async () => {
    const slot = new Date(Date.parse(SLOT) + 2 * 86_400_000).toISOString();
    const clients = Array.from({ length: 30 }, () => newClient());
    await Promise.all(clients.map((x) => x.connect()));
    const created: string[] = [];
    try {
      const results = await Promise.allSettled(
        clients.map(async (x) => {
          await x.query('set role service_role');
          const res = await x.query(HOLD, [KEY_A, SERVICE_A, STAFF_A1, slot, key()]);
          created.push(res.rows[0]!.r.appointment_id);
        }),
      );
      const failures = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      expect(results.length - failures.length).toBe(1);
      for (const f of failures) expect(String(f.reason.message)).toMatch(/just taken/);
    } finally {
      await Promise.all(clients.map((x) => x.end()));
      // Committed rows: remove the winner directly (events cascade).
      const cleanup = newClient();
      await cleanup.connect();
      await cleanup.query('delete from public.appointments where id = any($1)', [created]);
      await cleanup.end();
    }
  });
});

describe('checkout and self-service', () => {
  async function holdAndCheckout(c: pg.Client, staff = STAFF_A1, email = 'new.customer@example.test') {
    const hold = (await c.query(HOLD, [KEY_A, SERVICE_A, staff, SLOT, key()])).rows[0]!.r;
    const manage = token();
    const r = (await c.query(CHECKOUT, [KEY_A, hold.appointment_id, 'New Customer', email, null, 'first visit', manage])).rows[0]!.r;
    return { hold, manage, r };
  }

  it('a deposit service waits for payment; it is never confirmed by the form alone', async () => {
    await service(async (c) => {
      const { r } = await holdAndCheckout(c);
      expect(r.status).toBe('pending_payment');
      expect(r.amount_paid_cents).toBe(0);
    });
  });

  it('a no-deposit service is confirmed and queues a confirmation email', async () => {
    await service(async (c) => {
      await c.query('reset role');
      await c.query(`update public.services set deposit_type = 'none', deposit_value = 0 where id = $1`, [SERVICE_A]);
      await c.query('set local role service_role');
      const { hold, r } = await holdAndCheckout(c);
      expect(r.status).toBe('confirmed');
      await c.query('reset role');
      const n = await c.query('select template, recipient from public.notification_outbox where appointment_id = $1', [hold.appointment_id]);
      expect(n.rows).toEqual([{ template: 'booking_confirmed', recipient: 'new.customer@example.test' }]);
    });
  });

  it('does not overwrite an existing customer’s details from a public form', async () => {
    await service(async (c) => {
      await holdAndCheckout(c, STAFF_A1, 'shared@example.test');
      await c.query('reset role');
      const cust = await c.query(`select full_name from public.customers where business_id = $1 and email = 'shared@example.test'`, [A]);
      expect(cust.rows[0]!.full_name).toBe('Customer of A');
    });
  });

  it('refuses an outdated policy version and a lapsed hold', async () => {
    await service(async (c) => {
      const hold = (await c.query(HOLD, [KEY_A, SERVICE_A, STAFF_A1, SLOT, key()])).rows[0]!.r;
      await expectQueryError(
        c,
        'select public.api_checkout($1, $2, $3, $4, null, 99, null, $5)',
        [KEY_A, hold.appointment_id, 'X', 'x@example.test', token()],
        /policy changed/,
      );
      await c.query('reset role');
      await c.query(`update public.appointments set hold_expires_at = now() - interval '1 second' where id = $1`, [hold.appointment_id]);
      await c.query('set local role service_role');
      const r = (await c.query(CHECKOUT, [KEY_A, hold.appointment_id, 'X', 'x@example.test', null, null, token()])).rows[0]!.r;
      expect(r.status).toBe('expired');
    });
  });

  it('lets the customer view, reschedule and cancel with their manage token only', async () => {
    await service(async (c) => {
      await c.query('reset role');
      await c.query(`update public.services set deposit_type = 'none', deposit_value = 0 where id = $1`, [SERVICE_A]);
      await c.query('set local role service_role');
      const { manage } = await holdAndCheckout(c);
      const view = (await c.query('select public.api_get_appointment($1, $2) as r', [KEY_A, manage])).rows[0]!.r;
      expect(view).toMatchObject({ status: 'confirmed', service_name: 'Classic lashes', can_change: true });
      await expectQueryError(c, 'select public.api_get_appointment($1, $2)', [KEY_A, token()], /not found/);
      await expectQueryError(c, 'select public.api_get_appointment($1, $2)', [KEY_B, manage], /not found/);

      const later = new Date(Date.parse(SLOT) + 86_400_000).toISOString();
      const moved = (await c.query('select public.api_reschedule_appointment($1, $2, $3, $4) as r', [KEY_A, manage, STAFF_A2, later])).rows[0]!.r;
      expect(moved).toMatchObject({ staff_id: STAFF_A2, status: 'confirmed' });
      expect(Date.parse(moved.starts_at)).toBe(Date.parse(later));

      const cancelled = (await c.query('select public.api_cancel_appointment($1, $2) as r', [KEY_A, manage])).rows[0]!.r;
      expect(cancelled.status).toBe('cancelled');
      await expectQueryError(c, 'select public.api_cancel_appointment($1, $2)', [KEY_A, manage], /no longer be changed/);
    });
  });

  it('refuses a reschedule onto a taken time and leaves the booking unchanged', async () => {
    await service(async (c) => {
      await c.query('reset role');
      await c.query(`update public.services set deposit_type = 'none', deposit_value = 0 where id = $1`, [SERVICE_A]);
      await c.query('set local role service_role');
      const first = await holdAndCheckout(c, STAFF_A1);
      const later = new Date(Date.parse(SLOT) + 86_400_000).toISOString();
      await c.query(HOLD, [KEY_A, SERVICE_A, STAFF_A2, later, key()]);
      await expectQueryError(c, 'select public.api_reschedule_appointment($1, $2, $3, $4)', [KEY_A, first.manage, STAFF_A2, later], /just taken/);
      const view = (await c.query('select public.api_get_appointment($1, $2) as r', [KEY_A, first.manage])).rows[0]!.r;
      expect(view.staff_id).toBe(STAFF_A1);
    });
  });

  it('refuses customer changes inside the cancellation window', async () => {
    await service(async (c) => {
      await c.query('reset role');
      await c.query(`update public.services set deposit_type = 'none', deposit_value = 0 where id = $1`, [SERVICE_A]);
      await c.query('set local role service_role');
      const { hold, manage } = await holdAndCheckout(c);
      await c.query('reset role');
      await c.query(`update public.booking_settings set cancellation_window_hours = 24 * 30 where business_id = $1`, [A]);
      await c.query('set local role service_role');
      await expectQueryError(c, 'select public.api_cancel_appointment($1, $2)', [KEY_A, manage], /cancellation window/);
      void hold;
    });
  });
});

describe('hold expiry job', () => {
  it('expires lapsed holds in every tenant and nothing else', async () => {
    await service(async (c) => {
      const hold = (await c.query(HOLD, [KEY_A, SERVICE_A, STAFF_A1, SLOT, key()])).rows[0]!.r;
      await c.query('reset role');
      await c.query(`update public.appointments set hold_expires_at = now() - interval '1 second' where id = $1`, [hold.appointment_id]);
      await c.query('set local role service_role');
      expect((await c.query('select public.job_expire_holds() as n')).rows[0]!.n).toBe(1);
      await c.query('reset role');
      const confirmed = await c.query(`select count(*)::int as n from public.appointments where status = 'confirmed'`);
      expect(confirmed.rows[0]!.n).toBe(3);
    });
  });

  it('matches the TypeScript deposit rules', async () => {
    const res = await db.query(`select private.amount_due_now_cents(9999, 'percent', 25) as a, private.amount_due_now_cents(333, 'percent', 50) as b`);
    expect(res.rows[0]).toEqual({ a: 2500, b: 167 });
  });
});
