import pg from 'pg';

export const DB_URL =
  process.env.PEACH_DB_URL ?? 'postgres://postgres:postgres@localhost:5432/peach_test';

export function newClient(): pg.Client {
  return new pg.Client({ connectionString: DB_URL });
}

export interface Claims {
  sub: string;
  aal?: 'aal1' | 'aal2';
  amr?: Array<{ method: string; timestamp: number }>;
}

/** Run `fn` inside a transaction as a Supabase `authenticated` user, then roll back. */
export async function asUser<T>(db: pg.Client, claims: Claims, fn: (db: pg.Client) => Promise<T>): Promise<T> {
  await db.query('begin');
  try {
    await db.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ role: 'authenticated', aal: 'aal1', ...claims }),
    ]);
    await db.query('set local role authenticated');
    return await fn(db);
  } finally {
    await db.query('rollback');
  }
}

/** Run `fn` as the public booking API role scoped to one tenant, then roll back. */
export async function asBookingApi<T>(
  db: pg.Client,
  businessId: string | null,
  fn: (db: pg.Client) => Promise<T>,
): Promise<T> {
  await db.query('begin');
  try {
    if (businessId) await db.query("select set_config('app.business_id', $1, true)", [businessId]);
    await db.query('set local role booking_api');
    return await fn(db);
  } finally {
    await db.query('rollback');
  }
}

export async function asRole<T>(db: pg.Client, role: 'anon', fn: (db: pg.Client) => Promise<T>): Promise<T> {
  await db.query('begin');
  try {
    await db.query(`set local role ${role}`);
    return await fn(db);
  } finally {
    await db.query('rollback');
  }
}

/** Run `fn` inside a transaction as the migration owner, then roll back. */
export async function inTx<T>(db: pg.Client, fn: (db: pg.Client) => Promise<T>): Promise<T> {
  await db.query('begin');
  try {
    return await fn(db);
  } finally {
    await db.query('rollback');
  }
}

/**
 * Expect a statement to fail with a Postgres error whose message or SQLSTATE
 * matches. Uses a savepoint so the surrounding transaction stays usable.
 */
export async function expectQueryError(
  db: pg.Client,
  sql: string,
  params: unknown[],
  match: RegExp,
): Promise<void> {
  await db.query('savepoint expect_error');
  try {
    await db.query(sql, params);
  } catch (err) {
    await db.query('rollback to savepoint expect_error');
    const e = err as { message: string; code?: string };
    if (!match.test(e.message) && !match.test(e.code ?? '')) {
      throw new Error(`Expected error matching ${match}, got: ${e.code} ${e.message}`);
    }
    return;
  }
  await db.query('release savepoint expect_error');
  throw new Error(`Expected query to fail with ${match}, but it succeeded: ${sql}`);
}
