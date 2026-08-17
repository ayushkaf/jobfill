/**
 * Promote the ADMIN_EMAIL account to admin.
 *
 *   npm run seed:admin --workspace web
 *
 * Idempotent: safe to run on every deploy. Refuses to promote an account that
 * has not verified its email — otherwise whoever registers an address first
 * inherits the role when the real owner later verifies it.
 *
 * This is the only way the FIRST admin is created. After that, admins promote
 * each other through the console, where the action is audit-logged.
 */
import { createRequire } from 'node:module';
import { createHmac } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const webDir = join(here, '..');

// Load .env the way Next does, without depending on it being pre-loaded.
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

const email = (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();

function bail(message, code = 1) {
  console.error(`\n  ${message}\n`);
  process.exitCode = code;
}

try {
  if (!email) {
    bail('ADMIN_EMAIL is not set. Add it to web/.env, then re-run.');
  } else {
    // The singleton has to exist before anything takes the role lock.
    await prisma.appConfig.upsert({
      where: { id: 'singleton' },
      create: { id: 'singleton' },
      update: {},
    });

    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, role: true, emailVerifiedAt: true, disabledAt: true },
    });

    if (!user) {
      bail(
        `No account for ${email}.\n` +
          '  Register and verify it in the app first, then re-run this script.\n' +
          '  (Seeding cannot create the account: an admin must have proven control of the inbox.)',
      );
    } else if (!user.emailVerifiedAt) {
      bail(
        `${email} exists but has not verified its email address.\n` +
          '  Verify it, then re-run. Promoting an unverified account would let whoever\n' +
          '  registered the address first inherit the role.',
      );
    } else if (user.disabledAt) {
      bail(`${email} is disabled. Re-enable it before promoting.`);
    } else if (user.role === 'admin') {
      console.log(`\n  ${email} is already an admin. Nothing to do.\n`);
    } else {
      // Must match seal() in src/lib/admin/audit.ts byte for byte. This script
      // runs standalone at deploy time and cannot import the TypeScript module,
      // so the six fields and their order are duplicated here deliberately —
      // an unsealed row would show as tampered on the audit page forever.
      // Must equal SEAL_SEPARATOR in src/lib/admin/audit.ts. U+001F is
      // invisible, so both sides spell it as an escape rather than a literal.
      const SEAL_SEPARATOR = '\u001f';
      const sealRow = (actorEmail, action, targetType, targetId, metadata, createdAtIso) =>
        createHmac('sha256', process.env.JWT_SECRET ?? '')
          .update([actorEmail, action, targetType, targetId ?? '', metadata ?? '', createdAtIso].join(SEAL_SEPARATOR), 'utf8')
          .digest('hex');

      await prisma.$transaction(async (tx) => {
        await tx.appConfig.update({
          where: { id: 'singleton' },
          data: { roleMutex: { increment: 1 } },
          select: { id: true },
        });
        await tx.user.update({ where: { id: user.id }, data: { role: 'admin' } });

        // Seeded from the CLI, so the actor is the operator running deploy —
        // recorded as such rather than attributed to a user account.
        const createdAt = new Date();
        const metadata = JSON.stringify({ from: user.role, to: 'admin', via: 'seed:admin' });
        await tx.auditLog.create({
          data: {
            actorUserId: null,
            actorEmail: 'cli:seed-admin',
            actorRole: 'system',
            action: 'role.granted',
            targetType: 'user',
            targetId: user.id,
            targetLabel: user.email,
            metadata,
            createdAt,
            seal: sealRow(
              'cli:seed-admin', 'role.granted', 'user',
              user.id, metadata, createdAt.toISOString(),
            ),
          },
        });
      });

      console.log(`\n  Promoted ${email} to admin.\n`);
    }

    const admins = await prisma.user.count({
      where: { role: 'admin', disabledAt: null, emailVerifiedAt: { not: null } },
    });
    console.log(`  Active admins: ${admins}\n`);
  }
} finally {
  await prisma.$disconnect();
}
