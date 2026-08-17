/**
 * Verify — and on SQLite, install — the invariants that live in the database
 * rather than in application code.
 *
 *   npm run db:invariants --workspace web             # verify (both engines)
 *   npm run db:invariants --workspace web -- --apply  # also install (SQLite; Postgres only with --force-apply)
 *
 * Right now there is one invariant: AuditLog is append-only at the storage
 * layer. DELETE and TRUNCATE are refused outright; UPDATE is refused unless it
 * touches only `seal` and `sealKeyId` AND advances `sealKeyId` (the narrow
 * opening that `audit:reseal` needs — see migration 3).
 *
 * WHY THIS SCRIPT EXISTS SEPARATELY FROM THE MIGRATIONS
 *
 * Production runs `prisma migrate deploy`, which owns the Postgres schema; this
 * script must NOT be a second, divergent source of that DDL. On Postgres it
 * therefore VERIFIES by default and refuses to install unless explicitly
 * forced. Development runs `db push` against SQLite, where migrations never
 * execute at all — so without this, layer 3 would be a production-only claim
 * that no test ever exercises, and an untested guarantee is not a control.
 *
 * The verification is the point. It does not read the DDL and conclude the
 * rule is present; it attempts the forbidden writes and checks they fail.
 */
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const webDir = join(here, '..');

const envPath = join(webDir, '.env');
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z_][A-Z0-9_]*)\s*=\s*"?([^"]*)"?\s*$/.exec(line.trim());
    if (m && m[1] && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

const require = createRequire(join(webDir, 'package.json'));
const { PrismaClient } = require('@prisma/client');

const url = process.env.DATABASE_URL ?? '';
const IS_POSTGRES = /^postgres(ql)?:/.test(url);
const APPLY = process.argv.includes('--apply');
const FORCE_APPLY = process.argv.includes('--force-apply');

const prisma = new PrismaClient({
  // Force UTC on the connection. createdAt is TIMESTAMP(3) WITHOUT TIME ZONE
  // and is a sealed field; a session in another zone makes any raw-SQL read of
  // it disagree with what the seal was computed over. Prisma is already correct
  // here — this protects whoever next reaches for $queryRaw.
  ...(IS_POSTGRES
    ? { datasources: { db: { url: url.includes('options=') ? url : `${url}${url.includes('?') ? '&' : '?'}options=-c%20timezone%3DUTC` } } }
    : {}),
});

/**
 * SQLite equivalents of migrations 1 and 3.
 *
 * Hand-written rather than parsed out of the .sql files. An earlier version
 * split the Postgres migration on ';' with a lookahead intended to protect the
 * $$-quoted plpgsql body — clever, and exactly the sort of thing that breaks
 * silently when someone adds a semicolon inside a string. SQLite cannot run
 * that DDL anyway (no plpgsql, no to_jsonb, no statement triggers), so there
 * was never a shared artefact to be DRY about.
 *
 * Every comparison uses SQLite's null-safe IS / IS NOT. `<>` against NULL
 * yields NULL, a WHEN clause treats NULL as false, and five of AuditLog's
 * columns are nullable — so `<>` would let a rewrite of a NULL column through.
 */
const SQLITE_STATEMENTS = [
  'DROP TRIGGER IF EXISTS audit_log_no_update',
  'DROP TRIGGER IF EXISTS audit_log_no_delete',
  `CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON "AuditLog"
   WHEN OLD."id"             IS NOT NEW."id"
     OR OLD."actorUserId"    IS NOT NEW."actorUserId"
     OR OLD."actorEmail"     IS NOT NEW."actorEmail"
     OR OLD."actorRole"      IS NOT NEW."actorRole"
     OR OLD."action"         IS NOT NEW."action"
     OR OLD."targetType"     IS NOT NEW."targetType"
     OR OLD."targetId"       IS NOT NEW."targetId"
     OR OLD."targetLabel"    IS NOT NEW."targetLabel"
     OR OLD."supportGrantId" IS NOT NEW."supportGrantId"
     OR OLD."metadata"       IS NOT NEW."metadata"
     OR OLD."ip"             IS NOT NEW."ip"
     OR OLD."userAgent"      IS NOT NEW."userAgent"
     OR OLD."createdAt"      IS NOT NEW."createdAt"
     OR OLD."sealVersion"    IS NOT NEW."sealVersion"
     OR OLD."sealKeyId"      IS     NEW."sealKeyId"
   BEGIN
     SELECT RAISE(ABORT, 'AuditLog is append-only: only seal and sealKeyId may be rewritten');
   END`,
  `CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON "AuditLog"
   BEGIN
     SELECT RAISE(ABORT, 'AuditLog is append-only: DELETE is not permitted');
   END`,
];

const PROBE_ID = '__invariant_probe__';

async function cleanupProbe() {
  // The probe row is created by this script, so removing it is not a breach of
  // the trail — but the triggers still refuse, so it needs the same explicit
  // suspension a DBA would use. Deliberately awkward.
  if (IS_POSTGRES) {
    await prisma.$executeRawUnsafe('ALTER TABLE "AuditLog" DISABLE TRIGGER USER');
    try {
      await prisma.$executeRawUnsafe(`DELETE FROM "AuditLog" WHERE id = '${PROBE_ID}'`);
    } finally {
      await prisma.$executeRawUnsafe('ALTER TABLE "AuditLog" ENABLE TRIGGER USER');
    }
  } else {
    await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS audit_log_no_delete');
    try {
      await prisma.$executeRawUnsafe(`DELETE FROM "AuditLog" WHERE id = '${PROBE_ID}'`);
    } finally {
      await prisma.$executeRawUnsafe(SQLITE_STATEMENTS[3]);
    }
  }
}

try {
  // -------------------------------------------------------------------------
  // Install (SQLite by default; Postgres only when explicitly forced)
  // -------------------------------------------------------------------------
  if (IS_POSTGRES) {
    if (APPLY && !FORCE_APPLY) {
      console.log(
        '\n  Postgres: skipping install. `prisma migrate deploy` owns this schema —\n' +
          '  a second copy of the DDL here is how the two drift. Pass --force-apply\n' +
          '  only to repair a database whose triggers were dropped by hand.\n',
      );
    } else if (FORCE_APPLY) {
      const sql = readFileSync(
        join(webDir, 'prisma/migrations/3_audit_log_seal_rewrite/migration.sql'),
        'utf8',
      );
      await prisma.$executeRawUnsafe(sql);
      console.log('\n  Postgres: re-applied migration 3 DDL (forced).');
    }
  } else if (APPLY) {
    for (const sql of SQLITE_STATEMENTS) await prisma.$executeRawUnsafe(sql);
    console.log('\n  SQLite: append-only triggers installed.');
  }

  // -------------------------------------------------------------------------
  // Verify by ATTEMPTING the forbidden writes, on a row this script created.
  // -------------------------------------------------------------------------
  await cleanupProbe();
  await prisma.$executeRawUnsafe(
    `INSERT INTO "AuditLog" (id,"actorEmail","actorRole","action","targetType","seal","sealKeyId","sealVersion","createdAt")
     VALUES ('${PROBE_ID}','cli:db-invariants','system','probe.invariant','system','probe','probe-key-a',1,${IS_POSTGRES ? 'now()' : "datetime('now')"})`,
  );

  const attempt = async (sql) => {
    try {
      await prisma.$executeRawUnsafe(sql);
      return 'allowed';
    } catch (err) {
      return /append-only/i.test(String(err?.message)) ? 'refused' : `refused-other: ${String(err?.message).split('\n')[0].slice(0, 60)}`;
    }
  };

  const checks = [
    ['UPDATE of row material', `UPDATE "AuditLog" SET "action"='tampered', "sealKeyId"='probe-key-b' WHERE id='${PROBE_ID}'`, 'refused'],
    ['UPDATE of seal without advancing sealKeyId', `UPDATE "AuditLog" SET "seal"='x' WHERE id='${PROBE_ID}'`, 'refused'],
    ['DELETE', `DELETE FROM "AuditLog" WHERE id='${PROBE_ID}'`, 'refused'],
    ['seal rewrite WITH a new sealKeyId (must be permitted)', `UPDATE "AuditLog" SET "seal"='y', "sealKeyId"='probe-key-b' WHERE id='${PROBE_ID}'`, 'allowed'],
  ];

  console.log(`\n  AuditLog append-only invariants (${IS_POSTGRES ? 'postgres' : 'sqlite'}):\n`);
  let failed = 0;
  for (const [label, sql, want] of checks) {
    const got = await attempt(sql);
    const ok = got === want;
    if (!ok) failed++;
    console.log(`    ${ok ? 'ok  ' : 'FAIL'}  ${label.padEnd(52)} ${got}`);
  }

  // TRUNCATE is Postgres-only (SQLite has no such statement).
  if (IS_POSTGRES) {
    const got = await attempt('TRUNCATE "AuditLog"');
    const ok = got === 'refused';
    if (!ok) failed++;
    console.log(`    ${ok ? 'ok  ' : 'FAIL'}  ${'TRUNCATE'.padEnd(52)} ${got}`);
  }

  await cleanupProbe();

  if (failed > 0) {
    console.error(`\n  ${failed} invariant(s) NOT in force. Do not deploy.\n`);
    process.exitCode = 1;
  } else {
    console.log('\n  All append-only invariants verified.\n');
  }
} finally {
  await prisma.$disconnect();
}
