import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

const ADMIN_URL = process.env.PEACH_TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres';
const TEST_DB = 'peach_test';

export default async function setup(): Promise<() => Promise<void>> {
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`drop database if exists ${TEST_DB} with (force)`);
  await admin.query(`create database ${TEST_DB}`);
  await admin.end();

  const url = new URL(ADMIN_URL);
  url.pathname = `/${TEST_DB}`;
  const db = new pg.Client({ connectionString: url.toString() });
  await db.connect();

  const here = new URL('.', import.meta.url).pathname;
  await db.query(readFileSync(join(here, 'supabase-shim.sql'), 'utf8'));
  const migrationsDir = join(here, '..', 'supabase', 'migrations');
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
    try {
      await db.query(readFileSync(join(migrationsDir, file), 'utf8'));
    } catch (err) {
      throw new Error(`Migration ${file} failed: ${(err as Error).message}`);
    }
  }
  await db.query(readFileSync(join(here, 'fixtures.sql'), 'utf8'));
  await db.end();

  process.env.PEACH_DB_URL = url.toString();
  return async () => {};
}
