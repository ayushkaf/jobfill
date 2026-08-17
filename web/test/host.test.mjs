import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const webDir = join(here, '..');
const srv = await import(pathToFileURL(join(webDir, 'shared', 'host.mjs')).href);
const corpus = JSON.parse(readFileSync(join(webDir, 'shared', 'host-corpus.json'), 'utf8'));

/**
 * The SERVER half of the behavioural pin. extension/test/host.test.mjs runs the
 * identical assertions against extension/src/shared/host.ts.
 *
 * These two implementations cannot be byte-pinned — different language,
 * different module system — so the corpus is the contract. If they diverge by
 * one character, a host the user enabled stops resolving and the failure is
 * invisible until someone hits the diverging case.
 */
describe('host normalisation is identical on both sides', () => {
  for (const { input, expected } of corpus.cases) {
    test(`${JSON.stringify(input)} -> ${JSON.stringify(expected)}`, () => {
      assert.strictEqual(srv.normaliseHost(input), expected);
    });
  }
});

describe('the corpus itself covers what it must', () => {
  const inputs = corpus.cases.map((c) => c.input);
  test('it contains wildcard attempts, and they all resolve to null', () => {
    const wild = corpus.cases.filter((c) => c.input.includes('*'));
    assert.ok(wild.length >= 3, 'corpus lost its wildcard cases');
    for (const c of wild) assert.strictEqual(c.expected, null, `${c.input} is not null`);
  });
  test('it contains IP literals, and they all resolve to null', () => {
    const ips = corpus.cases.filter((c) => /^\d|\[::/.test(c.input) || c.input.includes('127.0.0.1'));
    assert.ok(ips.length >= 3, 'corpus lost its IP cases');
    for (const c of ips) assert.strictEqual(c.expected, null, `${c.input} is not null`);
  });
  test('it contains an http:// case, and it resolves to null', () => {
    const http = corpus.cases.find((c) => c.input.startsWith('http://'));
    assert.ok(http, 'corpus lost its http case');
    assert.strictEqual(http.expected, null);
  });
  test('it pins that www is NOT stripped', () => {
    const c = corpus.cases.find((x) => x.input === 'www.seek.com.au');
    assert.strictEqual(c.expected, 'www.seek.com.au', 'www stripping would widen every consent');
  });
  test('it pins the trailing-dot case that broke the old daykey normaliser', () => {
    assert.ok(inputs.includes('au.indeed.com.'));
    const c = corpus.cases.find((x) => x.input === 'au.indeed.com.');
    assert.strictEqual(c.expected, 'au.indeed.com');
  });
});
