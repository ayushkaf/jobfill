import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const ext = await import(pathToFileURL(join(here, '..', 'dist', 'engine.esm.js')).href);
const corpus = JSON.parse(
  readFileSync(join(here, '..', 'test-fixtures', 'host-corpus.json'), 'utf8'),
);

/**
 * The host normaliser's output is a DATABASE KEY. The extension computes it to
 * ask, the server computes it to store and to look up. A divergence of one
 * character means a site the user legitimately enabled silently stops working
 * — and the divergence is invisible until someone enables a host with a
 * trailing dot.
 *
 * So both implementations are asserted against the same corpus, character for
 * character. The server side runs the identical assertions in
 * web/test/host.test.mjs against web/shared/host.mjs.
 */
describe('host normalisation is identical on both sides', () => {
  for (const { input, expected } of corpus.cases) {
    test(`${JSON.stringify(input)} -> ${JSON.stringify(expected)}`, () => {
      assert.strictEqual(ext.normaliseHost(input), expected);
    });
  }
});

describe('a consent covers ONE host, never a wildcard', () => {
  test('every wildcard-shaped input is rejected outright', () => {
    for (const bad of [
      '*.myworkdayjobs.com',
      'https://*.smartrecruiters.com/*',
      '*',
      'https://*/*',
      '*.com',
    ]) {
      assert.strictEqual(ext.normaliseHost(bad), null, `${bad} normalised to something`);
      assert.strictEqual(ext.permissionPatternFor(bad), null, `${bad} produced a pattern`);
    }
  });

  test('the pattern for a real host names exactly that host', () => {
    assert.strictEqual(
      ext.permissionPatternFor('https://careers.acme.com/jobs/1'),
      'https://careers.acme.com/*',
    );
    // www is NOT stripped: stripping it would widen the grant to every sibling.
    assert.strictEqual(
      ext.permissionPatternFor('www.smartrecruiters.com'),
      'https://www.smartrecruiters.com/*',
    );
  });

  test('no pattern this module can emit contains a wildcard label', () => {
    for (const { input, expected } of corpus.cases) {
      if (expected === null) continue;
      const p = ext.permissionPatternFor(input);
      assert.ok(p !== null);
      assert.ok(!/\/\*\./.test(p) && !p.includes('*.'), `wildcard pattern produced: ${p}`);
      assert.match(p, /^https:\/\/[a-z0-9.-]+\/\*$/);
    }
  });
});
