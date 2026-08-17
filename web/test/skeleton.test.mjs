import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
for (const line of readFileSync(join(here, '..', '.env'), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z_][A-Z0-9_]*)\s*=\s*"?([^"]*)"?\s*$/.exec(line.trim());
  if (m && m[1] && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
}
let lib;
before(async () => {
  lib = await import(pathToFileURL(join(here, 'dist', 'admin.mjs')).href);
});

/**
 * The server does not trust the extension's stripper. These prove it.
 */
describe('adapter feedback is re-sanitised server-side', () => {
  test('a clean tree survives with its structure intact', () => {
    const r = lib.sanitiseSkeleton([
      { tag: 'div', attrs: { class: 'q' }, children: [
        { tag: 'label', text: 'Years of experience?' },
        { tag: 'input', attrs: { type: 'text', name: 'exp' } },
      ] },
    ]);
    assert.equal(r.quarantined, false);
    assert.equal(r.tree[0].children[0].text, 'Years of experience?');
    assert.equal(r.tree[0].children[1].attrs.type, 'text');
  });

  test('a value attribute the client should have stripped QUARANTINES the row', () => {
    // Its presence proves the client stripper failed or was bypassed, so the
    // structure is kept and every string is dropped.
    const r = lib.sanitiseSkeleton([
      { tag: 'input', attrs: { type: 'text', value: 'MY SECRET ANSWER' } },
    ]);
    assert.equal(r.quarantined, true, 'a leaked value must quarantine');
    assert.ok(r.flags.includes('attr:value'));
    assert.ok(!JSON.stringify(r.tree).includes('MY SECRET ANSWER'));
  });

  test('checked, selected, placeholder, title, alt, src and contenteditable all trip it', () => {
    for (const attr of ['checked','selected','placeholder','title','alt','src','contenteditable']) {
      const r = lib.sanitiseSkeleton([{ tag: 'div', attrs: { [attr]: 'LEAKED' } }]);
      assert.equal(r.quarantined, true, `${attr} did not trip the tripwire`);
      assert.ok(!JSON.stringify(r.tree).includes('LEAKED'), `${attr} value survived`);
    }
  });

  test('an unknown attribute is dropped, allow-list not deny-list', () => {
    const r = lib.sanitiseSkeleton([
      { tag: 'div', attrs: { 'data-initial-value': 'PLANTED', id: 'keep' } },
    ]);
    assert.ok(!JSON.stringify(r.tree).includes('PLANTED'));
    assert.equal(r.tree[0].attrs.id, 'keep');
  });

  test('PII in surviving text goes through the Phase 8 redactor', () => {
    const r = lib.sanitiseSkeleton([
      { tag: 'label', text: 'Confirm aayush@example.com to continue' },
    ]);
    assert.ok(!JSON.stringify(r.tree).includes('aayush@example.com'));
  });

  test('depth and node ceilings are enforced and flagged', () => {
    let deep = { tag: 'div' };
    for (let i = 0; i < 60; i += 1) deep = { tag: 'div', children: [deep] };
    const r = lib.sanitiseSkeleton([deep]);
    assert.ok(r.flags.includes('truncated'), 'an unbounded tree was accepted');
    assert.ok(r.nodeCount <= 400);
  });

  test('the same structure hashes identically, so reports coalesce', () => {
    const a = lib.sanitiseSkeleton([{ tag: 'div', children: [{ tag: 'input' }] }]);
    const b = lib.sanitiseSkeleton([{ tag: 'div', children: [{ tag: 'input' }] }]);
    assert.equal(a.hash, b.hash);
  });
});
