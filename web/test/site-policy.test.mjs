import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
const webDir = join(here, '..');
for (const line of readFileSync(join(webDir, '.env'), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z_][A-Z0-9_]*)\s*=\s*"?([^"]*)"?\s*$/.exec(line.trim());
  if (m && m[1] && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
}
const require = createRequire(join(webDir, 'package.json'));
const { PrismaClient } = require('@prisma/client');
const db = new PrismaClient();

let lib;
let userId;
before(async () => {
  lib = await import(pathToFileURL(join(here, 'dist', 'admin.mjs')).href);
  await db.appConfig.upsert({ where: { id: 'singleton' }, create: { id: 'singleton' }, update: {} });
  const u = await db.user.create({
    data: {
      email: `policy-${Date.now()}@x.com`,
      passwordHash: 'x',
      emailVerifiedAt: new Date(),
    },
    select: { id: true },
  });
  userId = u.id;
});
after(async () => {
  await db.enabledSite.deleteMany({ where: { userId } });
  await db.user.delete({ where: { id: userId } }).catch(() => {});
  await db.siteAdapterConfig.deleteMany({ where: { host: { contains: 'policytest' } } });
  await db.$disconnect();
});

describe('site policy resolves closed', () => {
  test('an unknown host is off/site_unknown', async () => {
    const p = await lib.resolveSitePolicy(userId, 'not a host');
    assert.equal(p.mode, 'off');
    assert.equal(p.reason, 'site_unknown');
  });

  test('a wildcard can never resolve to a usable policy', async () => {
    for (const bad of ['*.myworkdayjobs.com', 'https://*/*', '*']) {
      const p = await lib.resolveSitePolicy(userId, bad);
      assert.equal(p.mode, 'off', `${bad} resolved to ${p.mode}`);
    }
  });

  test('a host with no EnabledSite row is off/site_not_enabled', async () => {
    const p = await lib.resolveSitePolicy(userId, 'careers.policytest.example');
    assert.equal(p.mode, 'off');
    assert.equal(p.reason, 'site_not_enabled');
  });

  test('an enabled but UNVERIFIED site is detect, not fill', async () => {
    await db.enabledSite.create({
      data: { userId, host: 'careers.policytest.example', status: 'enabled' },
    });
    const p = await lib.resolveSitePolicy(userId, 'careers.policytest.example');
    assert.equal(p.mode, 'detect');
    assert.equal(p.reason, 'site_not_verified');
  });

  test('verifying it promotes to fill', async () => {
    await db.enabledSite.updateMany({
      where: { userId, host: 'careers.policytest.example' },
      data: { verifiedAt: new Date() },
    });
    const p = await lib.resolveSitePolicy(userId, 'careers.policytest.example');
    assert.equal(p.mode, 'fill');
    assert.equal(p.reason, null);
  });

  test('a user disable stops the NEXT call, with no cache wait', async () => {
    await db.enabledSite.updateMany({
      where: { userId, host: 'careers.policytest.example' },
      data: { status: 'disabled' },
    });
    const p = await lib.resolveSitePolicy(userId, 'careers.policytest.example');
    assert.equal(p.mode, 'off', 'EnabledSite must not be cached');
    assert.equal(p.reason, 'site_not_enabled');
  });

  test('a platform ban beats a verified user row', async () => {
    await db.enabledSite.updateMany({
      where: { userId, host: 'careers.policytest.example' },
      data: { status: 'enabled', verifiedAt: new Date() },
    });
    await db.siteAdapterConfig.upsert({
      where: { host: 'careers.policytest.example' },
      create: { host: 'careers.policytest.example', status: 'disabled' },
      update: { status: 'disabled' },
    });
    lib.invalidateSitePolicyCache();
    const p = await lib.resolveSitePolicy(userId, 'careers.policytest.example');
    assert.equal(p.mode, 'off');
    assert.equal(p.reason, 'site_banned');
  });
});

describe('the builtin host cannot be switched off by migration 4', () => {
  // Without this rule, adding EnabledSite turns SEEK off for the entire
  // existing install base with no user-reachable recovery: permissions.request
  // on an already-granted REQUIRED permission resolves true without acquiring
  // anything, so permissions.onAdded never fires and the popup's Enable button
  // cannot create the missing row.
  test('SEEK with NO row still resolves to fill', async () => {
    for (const host of ['www.seek.com.au', 'seek.com.au']) {
      const p = await lib.resolveSitePolicy(userId, host);
      assert.equal(p.mode, 'fill', `${host} regressed to ${p.mode}/${p.reason}`);
    }
  });

  test('but an explicit disable on SEEK is still honoured', async () => {
    await db.enabledSite.create({
      data: { userId, host: 'www.seek.com.au', status: 'disabled' },
    });
    const p = await lib.resolveSitePolicy(userId, 'www.seek.com.au');
    assert.equal(p.mode, 'off', 'a builtin must still be disableable');
  });

  test('and an admin ban on SEEK is still honoured', async () => {
    await db.siteAdapterConfig.upsert({
      where: { host: 'seek.com.au' },
      create: { host: 'seek.com.au', status: 'disabled' },
      update: { status: 'disabled' },
    });
    lib.invalidateSitePolicyCache();
    const p = await lib.resolveSitePolicy(userId, 'seek.com.au');
    assert.equal(p.reason, 'site_banned');
    await db.siteAdapterConfig.delete({ where: { host: 'seek.com.au' } });
    lib.invalidateSitePolicyCache();
  });
});
