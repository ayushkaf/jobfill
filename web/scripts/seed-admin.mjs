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
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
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

// pathToFileURL, not a raw path: on Windows 'd:/...' is read as a URL scheme
// by the ESM loader and throws ERR_UNSUPPORTED_ESM_URL_SCHEME.
const core = await import(pathToFileURL(join(webDir, 'shared/seal-core.mjs')).href);

// The seal key must be right BEFORE anything is written. AuditLog is
// append-only: a row sealed with the wrong key shows as tampered forever and
// there is no correcting it.
const sealEnv = core.inspectSealEnv(process.env);
if (sealEnv.problems.length > 0) {
  console.error(
    '\n  Refusing to seed:\n  - ' +
      sealEnv.problems.join('\n  - ') +
      '\n\n  The audit row this script writes would be unverifiable forever.\n',
  );
  process.exit(1);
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
      // One implementation, imported — see web/shared/seal-core.mjs. The
      // previous hand-copied version disagreed with the app about an invisible
      // separator character and every row it wrote is still flagged.
      const SEAL_KEY_ID = core.keyIdFor(sealEnv.current);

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
            seal: core.computeSealV1(sealEnv.current, {
              actorEmail: 'cli:seed-admin',
              action: 'role.granted',
              targetType: 'user',
              targetId: user.id,
              metadata,
              createdAtIso: createdAt.toISOString(),
            }),
            sealKeyId: SEAL_KEY_ID,
            sealVersion: core.SEAL_VERSION_V1,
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
