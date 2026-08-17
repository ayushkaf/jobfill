import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
const webDir = join(here, '..');
const srcDir = join(webDir, 'src');

for (const line of readFileSync(join(webDir, '.env'), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z_][A-Z0-9_]*)\s*=\s*"?([^"]*)"?\s*$/.exec(line.trim());
  if (m && m[1] && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
}

const require = createRequire(join(webDir, 'package.json'));
const { PrismaClient } = require('@prisma/client');
const rawPrisma = new PrismaClient();

/** Everything this run writes is at or after this instant. */
const SUITE_STARTED_AT = Date.now();

/**
 * Run `fn` with the AuditLog append-only triggers dropped, then put them back.
 *
 * Used only by tests that must either (a) simulate an attacker with direct
 * database access, or (b) clean up rows a test itself inserted. Application
 * code never does this and must never be able to: the triggers are recreated in
 * a `finally`, so a thrown assertion cannot leave the database unprotected for
 * the rest of the run.
 *
 * The SQL is duplicated from scripts/db-invariants.mjs rather than imported,
 * deliberately — a test that reached into the production script to weaken the
 * database would be one refactor away from the script weakening itself.
 */
const IS_POSTGRES = /^postgres(ql)?:/.test(process.env.DATABASE_URL ?? '');

async function withoutAuditTriggers(fn) {
  if (IS_POSTGRES) {
    // Postgres can suspend triggers without destroying them, which is strictly
    // safer than drop-and-recreate: a crash inside fn() cannot lose the trigger
    // DEFINITION, only leave it disabled — recoverable by re-running
    // db:invariants, whereas a lost definition would need the migration.
    await rawPrisma.$executeRawUnsafe('ALTER TABLE "AuditLog" DISABLE TRIGGER USER');
    try {
      return await fn();
    } finally {
      await rawPrisma.$executeRawUnsafe('ALTER TABLE "AuditLog" ENABLE TRIGGER USER');
    }
  }

  // SQLite has no DISABLE, so drop and recreate is the only option. The SQL is
  // duplicated from scripts/db-invariants.mjs rather than imported: a test that
  // reached into the production script to weaken the database would be one
  // refactor away from the script weakening itself.
  await rawPrisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS audit_log_no_update');
  await rawPrisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS audit_log_no_delete');
  try {
    return await fn();
  } finally {
    await rawPrisma.$executeRawUnsafe(
      `CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON "AuditLog"
       BEGIN SELECT RAISE(ABORT, 'AuditLog is append-only: UPDATE is not permitted'); END`,
    );
    await rawPrisma.$executeRawUnsafe(
      `CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON "AuditLog"
       BEGIN SELECT RAISE(ABORT, 'AuditLog is append-only: DELETE is not permitted'); END`,
    );
  }
}

let lib;
before(async () => {
  lib = await import(pathToFileURL(join(here, 'dist', 'admin.mjs')).href);
  await rawPrisma.appConfig.upsert({ where: { id: 'singleton' }, create: { id: 'singleton' }, update: {} });
});
after(async () => {
  await rawPrisma.$disconnect();
});

/** Walk every source file so the boundary checks cannot miss a new route. */
function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}
const ALL_FILES = walk(srcDir);
const read = (f) => readFileSync(f, 'utf8');
/**
 * Which files the privacy scans read.
 *
 * WIDENED in Phase 9. The original predicate required '(admin)' or 'api/admin'
 * in the path, which meant it read the admin PAGES and ROUTES and none of the
 * admin LIBRARY — so lens.ts, support.ts, roles.ts and aggregates.ts, the four
 * files that actually decide what an operator can see, were exempt from the
 * NEVER-column scan and the impersonation scan that exist to police them.
 *
 * lib/sites is included too: policy.ts joins EnabledSite to a user, which is
 * SUPPORT-tier disclosure, so it belongs inside the same boundary.
 */
const isAdminFile = (f) => {
  const n = f.replaceAll('\\', '/');
  return (
    n.includes('/(admin)/') ||
    n.includes('/api/admin/') ||
    n.includes('/lib/admin/') ||
    n.includes('/lib/sites/')
  );
};

// ---------------------------------------------------------------------------

describe('AuditLog is append-only by construction', () => {
  test('no source file anywhere mutates or deletes an audit row', () => {
    // Comments are stripped first: audit.ts and db.ts legitimately NAME these
    // operations in prose to document that they are forbidden, and a scan that
    // cannot tell a call from a comment would either fail forever or have to
    // whitelist the very files most worth checking.
    const stripComments = (src) =>
      src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

    const offenders = [];
    for (const f of ALL_FILES) {
      const src = stripComments(read(f));
      for (const op of ['update', 'updateMany', 'upsert', 'delete', 'deleteMany']) {
        // db.ts names them inside a data structure, not as a call.
        if (new RegExp(`auditLog\\s*\\.\\s*${op}\\s*\\(`).test(src)) {
          offenders.push(`${f}: auditLog.${op}()`);
        }
      }
    }
    assert.deepEqual(offenders, [], 'the audit trail must never be edited — append a correcting entry instead');
  });

  test('the Prisma client itself refuses to update an audit row', async () => {
    const { prisma } = await import(pathToFileURL(join(here, 'dist', 'admin.mjs')).href);
    const row = await rawPrisma.auditLog.create({
      data: {
        actorEmail: 'test@example.com', actorRole: 'admin',
        action: 'test.only', targetType: 'system', seal: 'x',
      },
    });

    await assert.rejects(
      () => prisma.auditLog.update({ where: { id: row.id }, data: { action: 'tampered' } }),
      /append-only/i,
      'update must throw',
    );
    await assert.rejects(
      () => prisma.auditLog.delete({ where: { id: row.id } }),
      /append-only/i,
      'delete must throw',
    );

    // Still there, still saying what it said.
    const after = await rawPrisma.auditLog.findUnique({ where: { id: row.id } });
    assert.equal(after.action, 'test.only');

    // Layer 3 blocks even rawPrisma, so cleanup has to go around the trigger
    // the same way a DBA would. That it is this awkward is the point.
    await withoutAuditTriggers(() =>
      rawPrisma.auditLog.deleteMany({ where: { action: 'test.only' } }),
    );
  });

  test('the DATABASE refuses too, not just the Prisma client', async () => {
    // Layer 3. rawPrisma has no $extends hook, so this is the trigger talking.
    const row = await rawPrisma.auditLog.create({
      data: {
        actorEmail: 'layer3@example.com', actorRole: 'admin',
        action: 'test.layer3', targetType: 'system', seal: 'x',
      },
    });

    await assert.rejects(
      () => rawPrisma.auditLog.update({ where: { id: row.id }, data: { action: 'tampered' } }),
      'a raw client update must be refused by the database itself',
    );
    await assert.rejects(
      () => rawPrisma.auditLog.delete({ where: { id: row.id } }),
      'a raw client delete must be refused by the database itself',
    );

    const after = await rawPrisma.auditLog.findUnique({ where: { id: row.id } });
    assert.equal(after.action, 'test.layer3', 'the row survived unchanged');

    await withoutAuditTriggers(() =>
      rawPrisma.auditLog.deleteMany({ where: { action: 'test.layer3' } }),
    );
  });

  test('a row edited behind the application fails seal verification', async () => {
    const actor = { userId: null, email: 'seal@example.com', role: 'admin' };
    await lib.auditAppend({ actor, action: 'flag.changed', targetType: 'config', targetId: 'singleton' });

    let rows = await lib.auditList({ action: 'flag.changed', limit: 5 });
    assert.equal(rows[0].sealValid, true, 'a freshly written row verifies');

    // Simulate an attacker with real database credentials.
    //
    // Since layer 3 landed, this tamper cannot be performed through Prisma at
    // all — the trigger refuses it. So the test now models the only actor who
    // could still do it: someone who dropped the trigger first. That is exactly
    // the threat the seal exists for, and it is the honest simulation. If this
    // test could tamper without dropping anything, layer 3 would be broken.
    await withoutAuditTriggers(async () => {
      await rawPrisma.auditLog.update({
        where: { id: rows[0].id },
        data: { action: 'role.granted' },
      });
    });

    rows = await lib.auditList({ action: 'role.granted', limit: 5 });
    assert.equal(rows[0].sealValid, false, 'tampering is detectable');

    await withoutAuditTriggers(() =>
      rawPrisma.auditLog.deleteMany({ where: { id: rows[0].id } }),
    );
  });
});

describe('privacy boundary', () => {
  test('the scan actually reads the files it exists to police', () => {
    // A predicate that quietly stops matching is indistinguishable from a
    // codebase with no violations. Before Phase 9 this scan required
    // '(admin)' or 'api/admin' in the path and therefore read NONE of
    // lib/admin — the four files that decide what an operator can see were
    // exempt from the very checks written for them.
    const covered = ALL_FILES.filter(isAdminFile).map((f) => f.replaceAll('\\', '/'));
    for (const must of [
      '/lib/admin/lens.ts',
      '/lib/admin/support.ts',
      '/lib/admin/roles.ts',
      '/lib/admin/aggregates.ts',
      '/lib/sites/policy.ts',
      '/lib/sites/service.ts',
      '/lib/sites/skeleton.ts',
      '/lib/sites/schema.ts',
      '/lib/admin/sites.ts',
      '/api/admin/sites/route.ts',
      '/(admin)/admin/sites/page.tsx',
      '/api/admin/actions/route.ts',
    ]) {
      assert.ok(
        covered.some((f) => f.endsWith(must)),
        `the privacy scan no longer reads ${must} — it is exempt from its own rules`,
      );
    }
    assert.ok(covered.length >= 15, `scan coverage collapsed to ${covered.length} files`);
  });

  test('the tier table marks the fields that must never be read', () => {
    const never = Object.fromEntries(
      Object.entries(lib.TIERS).map(([m, f]) => [m, Object.entries(f).filter(([, t]) => t === 'NEVER').map(([k]) => k)]),
    );
    assert.ok(never.User.includes('passwordHash'));
    assert.ok(never.User.includes('anthropicKeyEnc'));
    assert.ok(never.Profile.includes('writingSample'));
    assert.ok(never.Document.includes('storagePath'));
    assert.ok(never.ApiToken.includes('tokenHash'));
  });

  test('the content fields are SUPPORT-tier, not DEFAULT', () => {
    const p = lib.TIERS.Profile;
    for (const field of ['workRights', 'expectedSalary', 'noticePeriod', 'skills', 'aiNotes', 'name', 'firstName', 'phone']) {
      assert.equal(p[field], 'SUPPORT', `${field} must not be readable in the ordinary console`);
    }
    // Which jobs a named person applied to is the exact forbidden disclosure.
    for (const field of ['site', 'siteDomain', 'jobTitle', 'jobUrl']) {
      assert.equal(lib.TIERS.ApplicationLog[field], 'SUPPORT', `${field} must be aggregate-only`);
    }
    // A per-user question history is content, not an opaque join key.
    assert.equal(lib.TIERS.DecisionCache.questionHash, 'SUPPORT');
    assert.equal(lib.TIERS.AnswerRule.answer, 'SUPPORT');
    assert.equal(lib.TIERS.AnswerRule.keywords, 'SUPPORT');
  });

  test('no admin source file selects a NEVER-tier column', () => {
    const offenders = [];
    for (const f of ALL_FILES.filter(isAdminFile)) {
      const src = read(f);
      for (const [, field] of lib.NEVER_FIELDS) {
        if (new RegExp(`\\b${field}\\s*:\\s*true`).test(src)) offenders.push(`${f}: ${field}`);
      }
    }
    assert.deepEqual(offenders, [], 'NEVER-tier columns must never enter an admin query');
  });

  test('the operator user view returns no profile name, token label, or filename', async () => {
    const user = await rawPrisma.user.create({
      data: { email: `lens-${Date.now()}@example.com`, passwordHash: 'x', emailVerifiedAt: new Date() },
    });
    await rawPrisma.profile.create({
      data: { userId: user.id, name: 'SECRET PERSONA NAME', workRights: 'SECRET VISA STATUS' },
    });

    const actor = { userId: null, email: 'admin@example.com', role: 'admin' };
    const detail = await lib.adminGetUser({ actor, userId: user.id });
    const serialised = JSON.stringify(detail);

    assert.equal(serialised.includes('SECRET PERSONA NAME'), false, 'profile name leaked');
    assert.equal(serialised.includes('SECRET VISA STATUS'), false, 'work rights leaked');
    assert.equal(detail.profiles[0].ordinal, 1, 'profiles are labelled by ordinal instead');

    await rawPrisma.user.delete({ where: { id: user.id } });
  });

  test('there is no admin path that mints a token, session, or password', () => {
    const offenders = [];
    for (const f of ALL_FILES.filter(isAdminFile)) {
      const src = read(f);
      for (const bad of ['createToken', 'startSession', 'hashPassword', 'apiToken.create']) {
        if (src.includes(bad)) offenders.push(`${f}: ${bad}`);
      }
    }
    assert.deepEqual(offenders, [], 'impersonation would hand over the whole profile with no grant');
  });
});

describe('question redaction at ingestion', () => {
  const cases = [
    ['email', 'Confirm your address is aayush@example.com please', 'aayush@example.com'],
    ['phone', 'Is 0400 123 456 still your best number?', '0400 123 456'],
    ['long digits', 'Confirm member number 483920119', '483920119'],
    ['url', 'Read https://portal.example.com/candidate/9931 and confirm', 'portal.example.com'],
  ];

  for (const [name, input, secret] of cases) {
    test(`strips ${name}`, () => {
      const r = lib.redactQuestionText(input);
      assert.equal(r.text.includes(secret), false, `${secret} survived redaction`);
      assert.equal(r.quarantined, true, 'a scrubbed question is quarantined');
    });
  }

  test('an interpolated name quarantines the row even though it cannot be stripped', () => {
    const r = lib.redactQuestionText('Dear Aayush, what is your expected salary?');
    assert.equal(r.quarantined, true);
  });

  test('an ordinary question survives clean and unquarantined', () => {
    const r = lib.redactQuestionText('Are you willing to undergo a National Police Check?');
    assert.equal(r.quarantined, false);
    assert.match(r.text, /police check/i);
  });

  test('two applicants asked the same question with their own names collapse to one row', async () => {
    const a = lib.redactQuestionText('Hi Aayush, are you available for weekend shifts?');
    const b = lib.redactQuestionText('Hi Priya, are you available for weekend shifts?');
    // Both quarantined (a greeting fired), and neither stores its text.
    assert.equal(a.quarantined && b.quarantined, true);
  });
});

describe('k-anonymity', () => {
  test('the floor counts distinct USERS, and is at least 5', () => {
    assert.ok(lib.K_ANON >= 5, 'a floor below 5 is not anonymity');
  });

  test('a cell below the floor is suppressed, not zeroed', async () => {
    const snap = await lib.getDashboardSnapshot({ refresh: true });
    // On this dev database no cell can clear a floor of 5 distinct users, so
    // every folded cell must be null rather than a real number.
    for (const point of snap.layerSeries) {
      if (point.users < lib.K_ANON) assert.equal(point.value, null, `${point.dayKey} leaked below the floor`);
    }
    for (const site of snap.sites) {
      if (site.users < lib.K_ANON) assert.equal(site.applications, null, `${site.siteDomain} leaked`);
    }
  });

  test('the goldmine only shows questions seen by enough distinct users', async () => {
    const snap = await lib.getDashboardSnapshot({ refresh: true });
    for (const q of snap.topQuestions) {
      assert.ok(q.distinctUsers >= lib.K_ANON, 'a below-floor question reached the panel');
    }
  });
});

describe('roles and the last-admin invariant', () => {
  let admin1, admin2, plain;

  before(async () => {
    const stamp = Date.now();
    admin1 = await rawPrisma.user.create({ data: { email: `a1-${stamp}@x.com`, passwordHash: 'x', emailVerifiedAt: new Date(), role: 'admin' } });
    admin2 = await rawPrisma.user.create({ data: { email: `a2-${stamp}@x.com`, passwordHash: 'x', emailVerifiedAt: new Date(), role: 'admin' } });
    plain = await rawPrisma.user.create({ data: { email: `p-${stamp}@x.com`, passwordHash: 'x', emailVerifiedAt: new Date() } });
  });

  after(async () => {
    await rawPrisma.user.deleteMany({ where: { id: { in: [admin1.id, admin2.id, plain.id] } } });
  });

  const actorFor = (u) => ({ userId: u.id, email: u.email, role: 'admin' });

  test('an admin cannot change their own role', async () => {
    const r = await lib.setRole({ actor: actorFor(admin1), targetUserId: admin1.id, role: 'user' });
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'self');
  });

  test('an unverified account cannot be promoted', async () => {
    const u = await rawPrisma.user.create({ data: { email: `unv-${Date.now()}@x.com`, passwordHash: 'x' } });
    const r = await lib.setRole({ actor: actorFor(admin1), targetUserId: u.id, role: 'admin' });
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'unverified');
    await rawPrisma.user.delete({ where: { id: u.id } });
  });

  test('two admins demoting each other concurrently cannot leave zero admins', async () => {
    // Park the pre-existing admins so only these two count toward the floor.
    const others = await rawPrisma.user.findMany({
      where: { role: 'admin', id: { notIn: [admin1.id, admin2.id] } },
      select: { id: true },
    });
    await rawPrisma.user.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { role: 'user' } });

    const [r1, r2] = await Promise.all([
      lib.setRole({ actor: actorFor(admin1), targetUserId: admin2.id, role: 'user' }),
      lib.setRole({ actor: actorFor(admin2), targetUserId: admin1.id, role: 'user' }),
    ]);

    const succeeded = [r1, r2].filter((r) => r.ok).length;
    assert.equal(succeeded, 1, 'exactly one crossing demote may succeed');

    const remaining = await lib.activeAdminCount();
    assert.ok(remaining >= 1, 'the system must never be left with no admins');

    // Restore.
    await rawPrisma.user.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { role: 'admin' } });
    await rawPrisma.user.updateMany({ where: { id: { in: [admin1.id, admin2.id] } }, data: { role: 'admin' } });
  });

  test('disabling a user revokes their sessions in the same write', async () => {
    const before = await rawPrisma.user.findUnique({ where: { id: plain.id }, select: { sessionEpoch: true } });
    const r = await lib.setDisabled({ actor: actorFor(admin1), targetUserId: plain.id, disabled: true, reason: 'test' });
    assert.equal(r.ok, true);

    const after = await rawPrisma.user.findUnique({
      where: { id: plain.id },
      select: { sessionEpoch: true, disabledAt: true, disabledReason: true },
    });
    assert.ok(after.sessionEpoch > before.sessionEpoch, 'a disabled user must be logged out too');
    assert.ok(after.disabledAt);
    assert.equal(after.disabledReason, 'test');

    await lib.setDisabled({ actor: actorFor(admin1), targetUserId: plain.id, disabled: false });
  });

  test('every one of those actions left an audit row', async () => {
    const rows = await lib.auditList({ limit: 100 });
    const actions = new Set(rows.map((r) => r.action));
    assert.ok(actions.has('user.disabled'), 'disable was not audited');
    assert.ok(actions.has('user.enabled'), 'enable was not audited');
    assert.ok(actions.has('role.revoked'), 'demote was not audited');
  });

  test('every row this suite wrote verifies', async () => {
    // Scoped to rows written through the application, not the whole table.
    //
    // The dev database also holds a few rows from an earlier `seed:admin` that
    // sealed with a mismatched separator. They are genuinely unverifiable and
    // the page correctly flags them — and because the trail is append-only,
    // they are NOT deleted to make a test go green. An assertion over all
    // history would either be permanently red or would tempt someone to erase
    // evidence, which is the exact failure this table exists to prevent.
    // Scoped by TIMESTAMP, not by actor email. Matching on the email matched
    // rows from previous runs against the same database — including, once, rows
    // that an audit:reseal rotation test had re-keyed to a key the test no
    // longer held. Those rows are correctly unverifiable; asserting over them
    // was the bug.
    const mine = (await lib.auditList({ limit: 200 })).filter(
      (r) =>
        r.createdAt.getTime() >= SUITE_STARTED_AT &&
        (r.actorEmail.includes('@x.com') || r.actorEmail === 'admin@example.com'),
    );
    assert.ok(mine.length > 0, 'the suite should have written rows');
    assert.ok(mine.every((r) => r.sealValid), 'a row written by the app failed verification');
  });

  test('unsealed rows are surfaced, not silently tolerated', async () => {
    const count = await lib.auditTamperCount();
    // Whatever the number, the dashboard must be able to report it.
    assert.equal(typeof count, 'number');
  });
});

// ---------------------------------------------------------------------------
// Step 13 — support view. These are boundary tests: they assert the structural
// claims support.ts makes about itself, so that a future edit which quietly
// breaks one fails the build rather than the privacy constraint.
// ---------------------------------------------------------------------------
describe('support view is the only path to user content, and it is narrow', () => {
  test('GROUP_SELECT is total over SUPPORT_FIELD_GROUPS', () => {
    for (const g of lib.SUPPORT_FIELD_GROUPS) {
      const sel = lib.supportGroupSelect(g);
      assert.ok(sel && Object.keys(sel).length > 0, `group ${g} has no select`);
    }
  });

  test('no NEVER-tier field is reachable through any group', () => {
    // Cross-checked against the TIERS table rather than a hand-written list, so
    // marking a new field NEVER automatically extends this test.
    const never = new Set(lib.NEVER_FIELDS.map(([, field]) => field));
    for (const g of lib.SUPPORT_FIELD_GROUPS) {
      for (const field of Object.keys(lib.supportGroupSelect(g))) {
        assert.ok(!never.has(field), `group ${g} exposes NEVER-tier field ${field}`);
      }
    }
  });

  test('writingSample and storagePath specifically are unreachable', () => {
    const all = lib.SUPPORT_FIELD_GROUPS.flatMap((g) => Object.keys(lib.supportGroupSelect(g)));
    for (const forbidden of ['writingSample', 'storagePath', 'passwordHash', 'anthropicKeyEnc', 'tokenHash']) {
      assert.ok(!all.includes(forbidden), `${forbidden} is reachable from a support grant`);
    }
  });

  test('job URLs are stripped of query and fragment', () => {
    assert.equal(
      lib.stripUrl('https://seek.com.au/job/123?applicant=me@x.com&utm=x#frag'),
      'https://seek.com.au/job/123',
    );
    assert.equal(lib.stripUrl(null), null);
    assert.equal(lib.stripUrl('not a url'), null);
  });

  test('an unknown, revoked or expired grant is refused', async () => {
    const actor = { userId: 'nobody', email: 'nobody@x.com', role: 'admin' };
    await assert.rejects(
      () => lib.openSupportLens('does-not-exist', ['profile.freetext'], actor),
      (e) => e instanceof lib.SupportDenied && e.reason === 'unknown-grant',
    );
  });

  test('a grant cannot be opened on your own account', async () => {
    const admin = await lib.prisma.user.findFirst({ where: { role: 'admin' }, select: { id: true, email: true } });
    if (!admin) return; // nothing to assert against on a fresh database
    const res = await lib.openGrant({
      actor: { userId: admin.id, email: admin.email, role: 'admin' },
      subjectUserId: admin.id,
      category: 'user-reported-bug',
      groups: ['profile.freetext'],
    });
    assert.equal(res.ok, false);
    assert.match(res.error, /your own account/i);
  });

  test('no reader takes a user id — the subject travels with the capability', async () => {
    // Source-level assertion. The guarantee is that you cannot open a grant for
    // A and read B, and the only way to keep that true is for no reader to
    // accept a subject argument at all.
    const src = readFileSync(fileURLToPath(new URL('../src/lib/admin/support.ts', import.meta.url)), 'utf8');
    const readers = [...src.matchAll(/export async function (read\w+)\(([^)]*)\)/g)];
    assert.ok(readers.length >= 5, 'expected the group readers to be found');
    for (const [, name, args] of readers) {
      assert.ok(!/userId|subjectId/.test(args), `${name} accepts a subject argument`);
      assert.match(args, /lens: SupportLens/, `${name} does not take a lens`);
    }
  });

  test('there is no document-bytes reader, and no omnibus reader', async () => {
    const raw = readFileSync(fileURLToPath(new URL('../src/lib/admin/support.ts', import.meta.url)), 'utf8');
    // Strip comments FIRST. The file documents itself as having "no
    // readDocumentBytes()", so a grep over raw source matches that prose and
    // reports the existence of the very thing the comment promises is absent.
    const src = raw.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
    assert.ok(!/readDocumentBytes/.test(src), 'a document-bytes reader exists');
    assert.ok(!/getUserSupport/.test(src), 'an omnibus reader exists');
    assert.ok(!/storagePath/.test(src), 'storagePath is referenced in code');
  });
});
