/**
 * Apply the invariants that live in the database rather than in code.
 *
 *   npm run db:invariants --workspace web
 *
 * Right now that means one thing: AuditLog is append-only at the storage layer,
 * not merely by convention (see prisma/migrations/1_audit_log_immutable).
 *
 * Why this script exists at all, when the Postgres version already ships as a
 * migration: development runs on SQLite, where `prisma db push` is used instead
 * of `migrate deploy`, so the migration never executes locally. Without this,
 * layer 3 would be a production-only guarantee that no test ever exercises —
 * and an untested guarantee is a claim, not a control.
 *
 * Idempotent. Safe on every deploy and every dev boot.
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
const prisma = new PrismaClient();

const url = process.env.DATABASE_URL ?? '';
const isPostgres = /^postgres(ql)?:/.test(url);

// SQLite has no stored procedures, so each trigger raises directly. RAISE(ABORT)
// aborts the statement and rolls back the enclosing transaction, which is the
// same observable behaviour as the Postgres EXCEPTION.
const SQLITE = [
  `DROP TRIGGER IF EXISTS audit_log_no_update`,
  `DROP TRIGGER IF EXISTS audit_log_no_delete`,
  `CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON "AuditLog"
   BEGIN SELECT RAISE(ABORT, 'AuditLog is append-only: UPDATE is not permitted'); END`,
  `CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON "AuditLog"
   BEGIN SELECT RAISE(ABORT, 'AuditLog is append-only: DELETE is not permitted'); END`,
];

const POSTGRES = readFileSync(
  join(webDir, 'prisma/migrations/1_audit_log_immutable/migration.sql'),
  'utf8',
)
  // Split on statement boundaries, keeping the $$-quoted function body intact.
  .split(/;\s*(?=(?:[^$]|\$[^$])*$)/)
  .map((s) => s.trim())
  .filter(Boolean);

try {
  const statements = isPostgres ? POSTGRES : SQLITE;
  for (const sql of statements) await prisma.$executeRawUnsafe(sql);

  console.log(`\n  AuditLog append-only triggers applied (${isPostgres ? 'postgres' : 'sqlite'}).`);

  // Prove it, rather than trusting that the DDL did what it says. A trigger
  // that silently failed to install looks exactly like one that works.
  let updateBlocked = false;
  let deleteBlocked = false;
  const row = await prisma.auditLog.findFirst({ select: { id: true } });

  if (!row) {
    console.log('  (no rows yet — nothing to verify against)\n');
  } else {
    try {
      await prisma.$executeRawUnsafe(`UPDATE "AuditLog" SET action = 'tampered' WHERE id = $1`, row.id);
    } catch {
      updateBlocked = true;
    }
    try {
      await prisma.$executeRawUnsafe(`DELETE FROM "AuditLog" WHERE id = $1`, row.id);
    } catch {
      deleteBlocked = true;
    }

    console.log(`  raw UPDATE blocked: ${updateBlocked ? 'yes' : 'NO — INVARIANT NOT HELD'}`);
    console.log(`  raw DELETE blocked: ${deleteBlocked ? 'yes' : 'NO — INVARIANT NOT HELD'}\n`);

    if (!updateBlocked || !deleteBlocked) {
      console.error('  The append-only guarantee is NOT in force. Do not deploy.\n');
      process.exitCode = 1;
    }
  }
} finally {
  await prisma.$disconnect();
}
