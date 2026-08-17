/**
 * Boot a REAL PostgreSQL server locally, with no Docker and no system install.
 *
 *   node scripts/pg-local.mjs start    # initdb (first run) + start, prints DATABASE_URL
 *   node scripts/pg-local.mjs stop
 *   node scripts/pg-local.mjs status
 *   node scripts/pg-local.mjs nuke     # stop and delete the data directory
 *
 * WHY THIS EXISTS
 *
 * The schema is authored Postgres-first and kept SQLite-compatible so local dev
 * needs no database server. That convenience has a cost: until something runs
 * the migrations against a real Postgres, "Postgres-compatible" is a claim, not
 * a fact. Three things in this codebase cannot be exercised by SQLite at all:
 *
 *   - prisma/migrations/0_init            — never executed anywhere before
 *   - 1_audit_log_immutable               — plpgsql; SQLite uses a hand-written
 *                                           equivalent in db-invariants.mjs, so
 *                                           the Postgres SQL is untested
 *   - every case-sensitivity, collation and isolation difference between the
 *     two engines
 *
 * Docker compose is the production path and proves the same thing, but it needs
 * a Docker daemon. This needs nothing, so the parity check can run in CI and on
 * a developer laptop that has never installed Postgres.
 *
 * DEV AND TEST ONLY. `embedded-postgres` is a devDependency and nothing in
 * src/ imports it. Production runs the real server from docker-compose.yml.
 */
import { createRequire } from 'node:module';
import { existsSync, rmSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const webDir = join(here, '..');
const require = createRequire(join(webDir, 'package.json'));

const DATA_DIR = join(webDir, '.pg-local');
const PORT = Number(process.env.PG_LOCAL_PORT ?? 55432);
const USER = 'jobfill';
const PASSWORD = 'jobfill-local-only';
const DATABASE = 'jobfill';

export const LOCAL_DATABASE_URL = `postgresql://${USER}:${PASSWORD}@localhost:${PORT}/${DATABASE}?schema=public`;

function client() {
  const EmbeddedPostgres = require('embedded-postgres').default ?? require('embedded-postgres');
  return new EmbeddedPostgres({
    databaseDir: DATA_DIR,
    user: USER,
    password: PASSWORD,
    port: PORT,
    persistent: true,
    // Quiet unless something goes wrong; a failed start must still be visible.
    onLog: (msg) => {
      if (/FATAL|PANIC|could not/i.test(String(msg))) console.error(`  [pg] ${msg}`);
    },
    onError: (err) => console.error('  [pg]', err),
  });
}

const cmd = process.argv[2] ?? 'start';

try {
  if (cmd === 'nuke') {
    const pg = client();
    try {
      await pg.stop();
    } catch {
      /* not running */
    }
    if (existsSync(DATA_DIR)) rmSync(DATA_DIR, { recursive: true, force: true });
    console.log('\n  Local Postgres data directory removed.\n');
  } else if (cmd === 'stop') {
    await client().stop();
    console.log('\n  Local Postgres stopped.\n');
  } else if (cmd === 'status') {
    const { Client } = require('pg');
    const c = new Client({ connectionString: LOCAL_DATABASE_URL });
    try {
      await c.connect();
      const r = await c.query('SELECT version()');
      console.log(`\n  UP — ${r.rows[0].version.split(',')[0]}`);
      console.log(`  ${LOCAL_DATABASE_URL}\n`);
      await c.end();
    } catch (err) {
      console.log(`\n  DOWN — ${err.message.split('\n')[0]}\n`);
      process.exitCode = 1;
    }
  } else {
    const first = !existsSync(DATA_DIR);
    if (first) mkdirSync(DATA_DIR, { recursive: true });

    const pg = client();
    if (first) {
      console.log('\n  Initialising a new cluster (first run, takes a moment)…');
      await pg.initialise();
    }
    await pg.start();

    // createDatabase is not idempotent across restarts; ignore "already exists".
    try {
      await pg.createDatabase(DATABASE);
    } catch (err) {
      if (!/already exists/i.test(String(err?.message))) throw err;
    }

    console.log(`\n  PostgreSQL up on port ${PORT}.`);
    console.log(`\n  DATABASE_URL="${LOCAL_DATABASE_URL}"\n`);
  }
} catch (err) {
  console.error(`\n  pg-local ${cmd} failed: ${err?.message ?? err}\n`);
  process.exitCode = 1;
}
