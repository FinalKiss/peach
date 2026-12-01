import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DB_URL, asBookingApi, expectQueryError, inTx, newClient } from './helpers';

const A = 'aa000000-0000-4000-8000-000000000001';
const LOC_A = 'aa000000-0000-4000-8000-000000000010';
const SVC_A = 'aa000000-0000-4000-8000-000000000020';
const STAFF_A1 = 'aa000000-0000-4000-8000-000000000030';
const STAFF_A2 = 'aa000000-0000-4000-8000-000000000031';
const CUST_A = 'aa000000-0000-4000-8000-000000000040';
const PAYMENT_A = 'aa000000-0000-4000-8000-000000000070';

let db: pg.Client;

beforeAll(async () => {
  db = newClient();
  await db.connect();
});

afterAll(async () => {
  await db.end();
});

interface HoldInput {
  staff?: string;
  start: string;
  end: string;
  bufferBefore?: number;
  bufferAfter?: number;
  status?: string;
}

const insertHoldSql = `
  insert into public.appointments (business_id, location_id, service_id, staff_id, status, source,
    starts_at, ends_at, buffer_before_minutes, buffer_after_minutes, price_cents, currency, hold_expires_at)
  values ($1, $2, $3, $4, $5, 'online', $6, $7, $8, $9, 15000, 'USD', now() + interval '10 minutes')
  returning id`;

function holdParams(h: HoldInput): unknown[] {
  return [A, LOC_A, SVC_A, h.staff ?? STAFF_A1, h.status ?? 'held', h.start, h.end, h.bufferBefore ?? 0, h.bufferAfter ?? 0];
}

async function hold(c: pg.Client, h: HoldInput): Promise<string> {
  const res = await c.query<{ id: string }>(insertHoldSql, holdParams(h));
  return res.rows[0]!.id;
}

describe('double-booking protection', () => {
  it('rejects an overlapping hold for the same staff member', async () => {
    await inTx(db, async (c) => {
      await hold(c, { start: '2026-12-14 15:00Z', end: '2026-12-14 16:00Z' });
      await expectQueryError(
        c,
        insertHoldSql,
        holdParams({ start: '2026-12-14 15:30Z', end: '2026-12-14 16:30Z' }),
        /no_overlapping_staff_bookings|23P01/,
      );
    });
  });

  it('allows back-to-back bookings with no buffer', async () => {
    await inTx(db, async (c) => {
      await hold(c, { start: '2026-12-14 15:00Z', end: '2026-12-14 16:00Z' });
      await hold(c, { start: '2026-12-14 16:00Z', end: '2026-12-14 17:00Z' });
    });
  });

  it('counts buffers as blocked time', async () => {
    await inTx(db, async (c) => {
      await hold(c, { start: '2026-12-14 15:00Z', end: '2026-12-14 16:00Z', bufferAfter: 15 });
      await expectQueryError(
        c,
        insertHoldSql,
        holdParams({ start: '2026-12-14 16:00Z', end: '2026-12-14 17:00Z' }),
        /23P01/,
      );
      await hold(c, { start: '2026-12-14 16:15Z', end: '2026-12-14 17:00Z' });
    });
  });

  it('lets different staff members take the same time', async () => {
    await inTx(db, async (c) => {
      await hold(c, { staff: STAFF_A1, start: '2026-12-14 15:00Z', end: '2026-12-14 16:00Z' });
      await hold(c, { staff: STAFF_A2, start: '2026-12-14 15:00Z', end: '2026-12-14 16:00Z' });
    });
  });

  it('frees the slot when a hold expires or a booking is cancelled', async () => {
    await inTx(db, async (c) => {
      const first = await hold(c, { start: '2026-12-14 15:00Z', end: '2026-12-14 16:00Z' });
      await c.query(`update public.appointments set status = 'expired' where id = $1`, [first]);
      const second = await hold(c, { start: '2026-12-14 15:00Z', end: '2026-12-14 16:00Z' });
      await c.query(`update public.appointments set customer_id = $2, status = 'confirmed' where id = $1`, [second, CUST_A]);
      await c.query(`update public.appointments set status = 'cancelled' where id = $1`, [second]);
      await hold(c, { start: '2026-12-14 15:00Z', end: '2026-12-14 16:00Z' });
    });
  });

  it('re-checks the slot when a late payment revives an expired hold', async () => {
    await inTx(db, async (c) => {
      const late = await hold(c, { start: '2026-12-14 15:00Z', end: '2026-12-14 16:00Z' });
      await c.query(`update public.appointments set customer_id = $2, status = 'expired' where id = $1`, [late, CUST_A]);
      await hold(c, { start: '2026-12-14 15:00Z', end: '2026-12-14 16:00Z' });
      await expectQueryError(
        c,
        `update public.appointments set status = 'confirmed' where id = $1`,
        [late],
        /23P01/,
      );
      await c.query(`update public.appointments set status = 'payment_conflict' where id = $1`, [late]);
    });
  });

  it('allows exactly one of many concurrent holds on the same slot', async () => {
    const attempts = 40;
    const clients = await Promise.all(
      Array.from({ length: attempts }, async () => {
        const c = new pg.Client({ connectionString: DB_URL });
        await c.connect();
        return c;
      }),
    );
    const start = '2027-01-11 15:00Z';
    const end = '2027-01-11 17:00Z';
    try {
      const startedAt = Date.now();
      const results = await Promise.allSettled(
        clients.map((c) =>
          c
            .query('begin')
            .then(() => c.query("select set_config('app.business_id', $1, true)", [A]))
            .then(() => c.query('set local role booking_api'))
            .then(() => c.query(insertHoldSql, holdParams({ start, end })))
            .then(() => c.query('commit'))
            .catch(async (err) => {
              await c.query('rollback');
              throw err;
            }),
        ),
      );
      const ok = results.filter((r) => r.status === 'fulfilled').length;
      const conflicts = results.filter(
        (r) => r.status === 'rejected' && (r.reason as { code?: string }).code === '23P01',
      ).length;
      expect(ok).toBe(1);
      // Every loser gets a clean "slot taken" (exclusion violation), never a deadlock.
      expect(conflicts).toBe(attempts - 1);
      // Losers fail fast instead of waiting on deadlock detection.
      expect(Date.now() - startedAt).toBeLessThan(5_000);
    } finally {
      await db.query(`delete from public.appointments where starts_at = $1 and business_id = $2`, [start, A]);
      await Promise.all(clients.map((c) => c.end()));
    }
  });
});

describe('appointment state machine', () => {
  it('rejects transitions that are not allowed and logs the ones that are', async () => {
    await inTx(db, async (c) => {
      const id = await hold(c, { start: '2026-12-21 15:00Z', end: '2026-12-21 16:00Z' });
      await c.query(`update public.appointments set customer_id = $2, status = 'pending_payment' where id = $1`, [id, CUST_A]);
      await expectQueryError(c, `update public.appointments set status = 'completed' where id = $1`, [id], /invalid appointment transition/);
      await c.query(`update public.appointments set status = 'confirmed' where id = $1`, [id]);
      await expectQueryError(c, `update public.appointments set status = 'held' where id = $1`, [id], /invalid appointment transition/);
      const events = await c.query<{ from_status: string | null; to_status: string }>(
        'select from_status, to_status from public.appointment_events where appointment_id = $1 order by id',
        [id],
      );
      expect(events.rows).toEqual([
        { from_status: null, to_status: 'held' },
        { from_status: 'held', to_status: 'pending_payment' },
        { from_status: 'pending_payment', to_status: 'confirmed' },
      ]);
    });
  });

  it('requires a customer before confirmation', async () => {
    await inTx(db, async (c) => {
      const id = await hold(c, { start: '2026-12-21 15:00Z', end: '2026-12-21 16:00Z' });
      await expectQueryError(c, `update public.appointments set status = 'confirmed' where id = $1`, [id], /customer_required_after_hold/);
      await expectQueryError(c, `update public.appointments set status = 'pending_payment' where id = $1`, [id], /customer_required_after_hold/);
    });
  });

  it('cannot be created directly in a paid or finished state', async () => {
    await inTx(db, async (c) => {
      for (const status of ['completed', 'pending_payment', 'no_show', 'payment_conflict']) {
        await expectQueryError(
          c,
          `insert into public.appointments (business_id, location_id, service_id, staff_id, customer_id, status, source,
             starts_at, ends_at, price_cents, currency, hold_expires_at)
           values ($1, $2, $3, $4, $5, $6, 'manual', '2026-12-21 15:00Z', '2026-12-21 16:00Z', 15000, 'USD', now() + interval '10 minutes')`,
          [A, LOC_A, SVC_A, STAFF_A1, CUST_A, status],
          /must be created as/,
        );
      }
    });
  });

  it('cannot move an appointment to another business', async () => {
    await inTx(db, async (c) => {
      await expectQueryError(
        c,
        `update public.appointments set business_id = 'bb000000-0000-4000-8000-000000000001' where id = 'aa000000-0000-4000-8000-000000000050'`,
        [],
        /foreign key|immutable/,
      );
    });
  });
});

describe('payments and refunds', () => {
  it('never lets refunds exceed the captured amount', async () => {
    // Payment A is 5000 with a 1000 refund already recorded.
    await inTx(db, async (c) => {
      await c.query(
        `insert into public.refunds (business_id, payment_id, amount_cents, idempotency_key) values ($1, $2, 4000, 'r2')`,
        [A, PAYMENT_A],
      );
      await expectQueryError(
        c,
        `insert into public.refunds (business_id, payment_id, amount_cents, idempotency_key) values ($1, $2, 1, 'r3')`,
        [A, PAYMENT_A],
        /exceeds payment amount/,
      );
    });
  });

  it('does not count failed refunds toward the limit', async () => {
    await inTx(db, async (c) => {
      await c.query(
        `insert into public.refunds (business_id, payment_id, amount_cents, status, idempotency_key) values ($1, $2, 4000, 'failed', 'r2')`,
        [A, PAYMENT_A],
      );
      await c.query(
        `insert into public.refunds (business_id, payment_id, amount_cents, idempotency_key) values ($1, $2, 4000, 'r3')`,
        [A, PAYMENT_A],
      );
    });
  });

  it('rejects a duplicate charge with the same idempotency key', async () => {
    await inTx(db, async (c) => {
      await expectQueryError(
        c,
        `insert into public.payments (business_id, appointment_id, integration_id, provider, kind, amount_cents, currency, idempotency_key)
         values ($1, 'aa000000-0000-4000-8000-000000000050', 'aa000000-0000-4000-8000-000000000060', 'square', 'deposit', 5000, 'USD', 'appt_A50:deposit:1')`,
        [A],
        /duplicate key/,
      );
    });
  });

  it('stores each provider webhook event only once', async () => {
    await inTx(db, async (c) => {
      await expectQueryError(
        c,
        `insert into public.webhook_events (provider, event_id, event_type, payload) values ('square', 'evt_1', 'payment.updated', '{}')`,
        [],
        /duplicate key/,
      );
      await c.query(
        `insert into public.webhook_events (provider, event_id, event_type, payload) values ('stripe', 'evt_1', 'payment_intent.succeeded', '{}')`,
      );
    });
  });
});

describe('data validation', () => {
  it('rejects invalid time zones, deposit rules and hostnames', async () => {
    await inTx(db, async (c) => {
      await expectQueryError(c, `insert into public.locations (business_id, name, timezone) values ($1, 'x', 'Mars/Olympus')`, [A], /check constraint/);
      await expectQueryError(
        c,
        `insert into public.services (business_id, name, duration_minutes, price_cents, deposit_type, deposit_value) values ($1, 'x', 30, 1000, 'fixed', 2000)`,
        [A],
        /deposit_rule_valid/,
      );
      await expectQueryError(
        c,
        `insert into public.domains (business_id, website_id, hostname) values ($1, 'aa000000-0000-4000-8000-000000000080', 'Not A Host')`,
        [A],
        /check constraint/,
      );
    });
  });

  it('booking API can hold a slot for its own tenant', async () => {
    await asBookingApi(db, A, async (c) => {
      const id = await hold(c, { start: '2026-12-28 15:00Z', end: '2026-12-28 17:00Z' });
      expect(id).toMatch(/^[0-9a-f-]{36}$/);
    });
  });
});
