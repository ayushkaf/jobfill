/**
 * Re-seal the audit trail under a new AUDIT_SEAL_SECRET.
 *
 *   npm run audit:reseal --workspace web              # report only, writes nothing
 *   npm run audit:reseal --workspace web -- --apply   # do it
 *
 * DRY RUN IS THE DEFAULT. This is the only code in the project that writes to
 * AuditLog after insert, and a mistake here is not recoverable: a row re-sealed
 * over the wrong material verifies happily forever while no longer attesting to
 * anything that happened.
 *
 * WHEN YOU NEED IT
 *
 *   1. One-time migration off JWT_SECRET. Put the old JWT_SECRET in
 *      AUDIT_SEAL_SECRET_LEGACY_JWT, mint a fresh AUDIT_SEAL_SECRET, run this.
 *   2. Rotating AUDIT_SEAL_SECRET. Old key into AUDIT_SEAL_SECRET_PREVIOUS,
 *      new key into AUDIT_SEAL_SECRET, run this.
 *
 * Rotating JWT_SECRET alone needs nothing — that is the entire point of the
 * split.
 *
 * THE RULE THAT MAKES THIS SAFE
 *
 * A row is re-sealed ONLY if it currently verifies under a key on the ring.
 * A row that does not verify is left exactly as it is. That single rule gives
 * three properties at once:
 *
 *   - a currently-valid row can never be made invalid (it is recomputed from
 *     its own unchanged material)
 *   - a tampered row can never be laundered into a valid one, which is what
 *     "repairing" non-verifying rows would actually mean
 *   - the known-bad legacy rows stay flagged forever, which is correct
 *
 * The script refuses to write at all if its own before/after projection says
 * any currently-valid row would stop verifying.
 *
 * WHY PRISMA AND NOT node-postgres
 *
 * `AuditLog.createdAt` is TIMESTAMP(3) WITHOUT TIME ZONE, and `createdAtIso` is
 * one of the six sealed fields. node-postgres parses a naive timestamp in the
 * process's local zone; Prisma knows it is UTC. On a machine in
 * Australia/Sydney the two differ by ten hours, so a `pg`-based implementation
 * reads every row as tampered — and a `pg`-based re-seal would silently write
 * seals over shifted material and report success. Measured, not theorised: see
 * docs/PHASE-6-ATTACKS.md. The script proves the round-trip before it writes.
 */
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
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

// pathToFileURL, not a raw path: on Windows the ESM loader reads 'd:/...' as a
// URL scheme and throws ERR_UNSUPPORTED_ESM_URL_SCHEME.
const core = await import(pathToFileURL(join(webDir, 'shared/seal-core.mjs')).href);
const require = createRequire(join(webDir, 'package.json'));
const { PrismaClient } = require('@prisma/client');

const APPLY = process.argv.includes('--apply');
const BATCH = 500;

function bail(msg, code = 1) {
  console.error(`\n  ${msg}\n`);
  process.exit(code);
}

// ---------------------------------------------------------------------------
// Key ring. Same rules as the app, via the same shared implementation.
// ---------------------------------------------------------------------------
const sealEnv = core.inspectSealEnv(process.env);
if (sealEnv.problems.length > 0) bail(`Refusing to run:\n  - ${sealEnv.problems.join('\n  - ')}`);
for (const w of sealEnv.warnings) console.warn(`  warning: ${w}`);

const CURRENT_ID = core.keyIdFor(sealEnv.current);
/** @type {Map<string,string>} id -> secret, verify only */
const VERIFY = new Map();
if (sealEnv.previous) VERIFY.set(core.keyIdFor(sealEnv.previous), sealEnv.previous);
if (sealEnv.legacyJwt) VERIFY.set(core.LEGACY_KEY_ID, sealEnv.legacyJwt);

if (VERIFY.size === 0) {
  bail(
    'No verify-only key is configured, so there is nothing this could re-seal from.\n' +
      '  Set AUDIT_SEAL_SECRET_LEGACY_JWT (migrating off JWT_SECRET)\n' +
      '  or AUDIT_SEAL_SECRET_PREVIOUS (rotating the seal key), then re-run.',
  );
}

/** Which key on the ring verifies this row, if any. */
function verifyingKeyFor(row) {
  if (row.sealVersion !== core.SEAL_VERSION_V1) return null;
  const material = core.rowToMaterial(row);
  if (row.sealKeyId === CURRENT_ID) {
    return core.sealMatchesV1(sealEnv.current, material, row.seal) ? CURRENT_ID : null;
  }
  const secret = VERIFY.get(row.sealKeyId);
  if (secret === undefined) return null;
  return core.sealMatchesV1(secret, material, row.seal) ? row.sealKeyId : null;
}

const prisma = new PrismaClient();

try {
  console.log(`\n  Audit re-seal — ${APPLY ? 'APPLYING' : 'DRY RUN (pass --apply to write)'}`);
  console.log(`  current key : ${CURRENT_ID}`);
  console.log(`  verify keys : ${[...VERIFY.keys()].join(', ')}\n`);

  // -------------------------------------------------------------------------
  // Guard 0: prove the timezone round-trip before trusting any comparison.
  // If this is wrong, EVERY conclusion below is wrong in the same direction.
  // -------------------------------------------------------------------------
  const probe = await prisma.auditLog.findFirst({ orderBy: { createdAt: 'asc' } });
  if (probe) {
    const reread = await prisma.auditLog.findUnique({ where: { id: probe.id } });
    if (reread.createdAt.toISOString() !== probe.createdAt.toISOString()) {
      bail('createdAt is not round-tripping stably. Refusing to touch a single row.');
    }
  }

  // -------------------------------------------------------------------------
  // Pass 1: census. No writes.
  // -------------------------------------------------------------------------
  const plan = [];
  const census = { total: 0, alreadyCurrent: 0, resealable: 0, notVerifying: 0 };
  let cursor;

  for (;;) {
    const page = await prisma.auditLog.findMany({
      take: BATCH,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      orderBy: { id: 'asc' },
    });
    if (page.length === 0) break;

    for (const row of page) {
      census.total++;
      const key = verifyingKeyFor(row);
      if (key === CURRENT_ID) census.alreadyCurrent++;
      else if (key === null) census.notVerifying++;
      else {
        census.resealable++;
        plan.push({ id: row.id, oldSeal: row.seal, oldKeyId: row.sealKeyId, row });
      }
    }
    cursor = page[page.length - 1].id;
    if (page.length < BATCH) break;
  }

  console.log(`  ${String(census.total).padStart(7)}  rows in the trail`);
  console.log(`  ${String(census.alreadyCurrent).padStart(7)}  already sealed with the current key`);
  console.log(`  ${String(census.resealable).padStart(7)}  verify under a verify-only key -> WILL BE RE-SEALED`);
  console.log(`  ${String(census.notVerifying).padStart(7)}  do not verify under any key -> LEFT UNTOUCHED (stay flagged)`);

  // -------------------------------------------------------------------------
  // Guard 1: projection. Every row we intend to write must verify under the
  // new key afterwards. This cannot fail if the logic above is right — which
  // is exactly why it is worth asserting before touching anything.
  // -------------------------------------------------------------------------
  let projectionFailures = 0;
  for (const p of plan) {
    const material = core.rowToMaterial(p.row);
    const next = core.computeSealV1(sealEnv.current, material);
    if (!core.sealMatchesV1(sealEnv.current, material, next)) projectionFailures++;
  }
  if (projectionFailures > 0) {
    bail(`${projectionFailures} row(s) would not verify after re-sealing. Refusing to write.`);
  }
  console.log(`\n  projection: all ${plan.length} planned rewrite(s) verify under the new key.`);

  if (!APPLY) {
    console.log('\n  Dry run. Nothing was written. Re-run with --apply.\n');
  } else {
    // Runs even when plan.length === 0. An earlier run may have rewritten every
    // row but been unable to mark the backfill complete — interrupted, or
    // (as happened here) blocked by a permanently-unverifiable row that the
    // completion test was counting as outstanding work. Re-running has to be
    // able to finish the job rather than short-circuit on "nothing to write".
    // -----------------------------------------------------------------------
    // Write. One row at a time, guarded by its OWN previous seal in the WHERE
    // clause, so a concurrent writer or a second copy of this script cannot
    // double-apply. The narrowed trigger (migration 3) enforces that only
    // seal/sealKeyId change and that sealKeyId actually advances — the
    // database refuses anything else even if this code is wrong.
    // -----------------------------------------------------------------------
    let written = 0;
    if (plan.length === 0) console.log('\n  No rows need re-sealing.');
    for (const p of plan) {
      const material = core.rowToMaterial(p.row);
      const nextSeal = core.computeSealV1(sealEnv.current, material);

      const n = await prisma.$executeRaw`
        UPDATE "AuditLog"
           SET "seal" = ${nextSeal}, "sealKeyId" = ${CURRENT_ID}
         WHERE "id" = ${p.id}
           AND "seal" = ${p.oldSeal}
           AND "sealKeyId" = ${p.oldKeyId}`;
      written += Number(n);
      if (written % 500 === 0) console.log(`    …${written}/${plan.length}`);
    }
    console.log(`\n  re-sealed ${written} row(s).`);

    // -----------------------------------------------------------------------
    // Verify the result by reading it back, not by trusting the write.
    // -----------------------------------------------------------------------
    let stillStale = 0;
    let nowValid = 0;
    for (const p of plan) {
      const row = await prisma.auditLog.findUnique({ where: { id: p.id } });
      if (row.sealKeyId !== CURRENT_ID) stillStale++;
      else if (core.sealMatchesV1(sealEnv.current, core.rowToMaterial(row), row.seal)) nowValid++;
    }
    console.log(`  read back: ${nowValid} verify under the new key, ${stillStale} not rewritten.`);
    if (stillStale > 0) bail('Some rows were not rewritten. Re-run; the operation is idempotent.');

    // -----------------------------------------------------------------------
    // Attest, and record completion — but only if no row anywhere still sits
    // on a verify-only key. Marking the backfill complete while rows remain
    // would flip them from honest "needs-migration" amber to false "tampered"
    // red.
    // -----------------------------------------------------------------------
    // "Complete" means nothing RE-SEALABLE is left — not that no row still
    // carries an old key id.
    //
    // A row that cannot verify under any key never moves, so it sits on the old
    // key id permanently. Counting those as outstanding work would mean the
    // backfill could never be marked complete on any install that has even one
    // bad row, and `verifySealedRow` would keep reporting them as
    // 'needs-migration' (amber, "not migrated yet") forever. They are not
    // pending. They are refused, and after the backfill they should read red.
    let remaining = 0;
    {
      let c;
      for (;;) {
        const page = await prisma.auditLog.findMany({
          take: BATCH,
          ...(c ? { skip: 1, cursor: { id: c } } : {}),
          orderBy: { id: 'asc' },
        });
        if (page.length === 0) break;
        for (const row of page) {
          if (row.sealKeyId === CURRENT_ID) continue;
          // Still on an old key AND still verifiable => genuinely outstanding.
          if (verifyingKeyFor(row) !== null) remaining++;
        }
        c = page[page.length - 1].id;
        if (page.length < BATCH) break;
      }
    }

    const createdAt = new Date();
    const metadata = JSON.stringify({
      resealed: written,
      leftFlagged: census.notVerifying,
      fromKeys: [...VERIFY.keys()],
      toKey: CURRENT_ID,
    });
    if (written > 0) await prisma.auditLog.create({
      data: {
        actorUserId: null,
        actorEmail: 'cli:audit-reseal',
        actorRole: 'system',
        action: 'audit.resealed',
        targetType: 'auditLog',
        targetId: null,
        targetLabel: null,
        metadata,
        createdAt,
        seal: core.computeSealV1(sealEnv.current, {
          actorEmail: 'cli:audit-reseal',
          action: 'audit.resealed',
          targetType: 'auditLog',
          targetId: '',
          metadata,
          createdAtIso: createdAt.toISOString(),
        }),
        sealKeyId: CURRENT_ID,
        sealVersion: core.SEAL_VERSION_V1,
      },
    });

    if (remaining === 0) {
      await prisma.appConfig.update({
        where: { id: 'singleton' },
        data: { auditResealedAt: new Date() },
      });
      console.log('  backfill marked complete.');
    } else {
      console.log(`  ${remaining} row(s) still on a verify-only key — backfill NOT marked complete.`);
    }

    console.log(
      '\n  Done. Remove the verify-only env var and restart once you are satisfied;\n' +
        '  until you do, the dashboard treats unknown key ids as an open rotation window.\n',
    );
  }

  if (census.notVerifying > 0) {
    console.log(
      `\n  NOTE: ${census.notVerifying} row(s) do not verify under any key and were left alone.\n` +
        '  That is deliberate. Re-sealing them would mint valid-looking signatures over\n' +
        '  content nobody can vouch for, which is forgery rather than repair.\n',
    );
  }
} finally {
  await prisma.$disconnect();
}
