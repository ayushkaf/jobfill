/**
 * Retention sweeper. Run daily.
 *
 *   npm run db:sweep --workspace web            # dry run — reports, changes nothing
 *   npm run db:sweep --workspace web -- --apply # actually deletes
 *
 * DRY RUN IS THE DEFAULT, deliberately. This is the only script in the codebase
 * whose job is to destroy rows, it will be wired to a scheduler and then not
 * looked at for months, and a mistake in it is unrecoverable. It has to be typed
 * at least once, on purpose, before it can delete anything.
 *
 * Two tables are deliberately NOT swept:
 *
 *   AuditLog     — append-only by construction. Three layers stop a delete, and
 *                  a sweeper that trimmed "old" audit rows would hand an
 *                  attacker a legitimate-looking way to age evidence out.
 *                  If it ever needs a retention policy, that is a schema
 *                  decision with an explicit exemption, not a line here.
 *
 *   QuestionSeen — these are the per-(user,question) tokens that make
 *                  QuestionStat.distinctUsers a count of DISTINCT users. Delete
 *                  one and the same user re-encountering the same question
 *                  increments the counter a second time. That inflates the
 *                  count past the k-anonymity floor while the true number of
 *                  contributors is still below it — i.e. sweeping this table to
 *                  save space would quietly start publishing cells that k-anon
 *                  exists to suppress. They are small; they stay.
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

const APPLY = process.argv.includes('--apply');
const now = new Date();
const daysAgo = (n) => new Date(now.getTime() - n * 24 * 60 * 60 * 1000);

/** Each entry: what, why, and the `where` that selects the doomed rows. */
const RULES = [
  {
    model: 'otpCode',
    label: 'OTP codes, expired',
    why: 'single-use secrets; nothing reads them after expiry',
    where: { expiresAt: { lt: daysAgo(1) } },
  },
  {
    model: 'mailThrottle',
    label: 'mail throttle windows, elapsed',
    why: 'rate-limit counters only matter inside their window',
    where: { createdAt: { lt: daysAgo(2) } },
  },
  {
    model: 'decisionCache',
    label: 'AI decisions, expired',
    why: 'past TTL these are already treated as misses',
    where: { expiresAt: { lt: now } },
  },
  {
    model: 'supportGrant',
    label: 'support grants, expired over 30 days',
    why: 'the grant is spent; the AuditLog keeps the permanent record of it',
    where: { expiresAt: { lt: daysAgo(30) } },
  },
  {
    model: 'errorEvent',
    label: 'error reports, older than 90 days',
    why: 'operational telemetry; useless once the release is long gone',
    where: { lastSeenAt: { lt: daysAgo(90) } },
  },
  {
    model: 'apiToken',
    label: 'extension tokens, revoked over 90 days ago',
    why: 'already unusable; the row is only a tombstone',
    where: { revokedAt: { lt: daysAgo(90) } },
  },
  {
    model: 'user',
    label: 'abandoned signups: unverified, older than 30 days',
    why: 'data minimisation — an OTP lives minutes, so this will never verify',
    where: { emailVerifiedAt: null, createdAt: { lt: daysAgo(30) } },
    // Deleting a User cascades. Say so loudly rather than discovering it later.
    cascades: true,
  },
];

try {
  console.log(`\n  Retention sweep — ${APPLY ? 'APPLYING' : 'DRY RUN (pass --apply to delete)'}\n`);

  let total = 0;
  for (const rule of RULES) {
    const n = await prisma[rule.model].count({ where: rule.where });
    total += n;

    const flag = rule.cascades && n > 0 ? '  [CASCADES to profiles, documents, rules]' : '';
    console.log(`  ${String(n).padStart(6)}  ${rule.label}${flag}`);
    console.log(`          ${rule.why}`);

    if (APPLY && n > 0) {
      const { count } = await prisma[rule.model].deleteMany({ where: rule.where });
      console.log(`          -> deleted ${count}`);
    }
  }

  console.log(`\n  ${total} row(s) ${APPLY ? 'swept' : 'would be swept'}.`);

  // Not swept, and the reason is load-bearing — print it every run so nobody
  // "helpfully" adds them later.
  const audit = await prisma.auditLog.count();
  const seen = await prisma.questionSeen.count();
  console.log(`\n  Deliberately retained:`);
  console.log(`  ${String(audit).padStart(6)}  AuditLog rows      (append-only; never swept)`);
  console.log(`  ${String(seen).padStart(6)}  QuestionSeen rows  (sweeping these would break k-anonymity)\n`);
} finally {
  await prisma.$disconnect();
}
