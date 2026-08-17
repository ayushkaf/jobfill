import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { JSDOM } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
const lib = await import(pathToFileURL(join(here, '..', 'dist', 'engine.esm.js')).href);
const docOf = (name) =>
  new JSDOM(readFileSync(join(here, '..', 'test-fixtures', name), 'utf8')).window.document;
const html = (s) => new JSDOM(s).window.document;

/**
 * Written as attacks. Each test is a page trying to get JobFill to fill
 * something it must not, and the assertion is the refusal.
 */
describe('credential and payment capture is refused', () => {
  const doc = docOf('hostile-credentials.html');

  test('the hostile form is refused', () => {
    const q = doc.getElementById('q-exp');
    const v = lib.checkScope(q);
    assert.equal(v.safe, false, 'the engine agreed to fill a form containing a password field');
    assert.equal(v.reason, 'password-field');
  });

  test('the refusal explains itself to the user', () => {
    const v = lib.checkScope(doc.getElementById('q-why'));
    assert.match(v.message, /password/i);
    assert.match(v.message, /will not fill|has not filled/i);
  });

  test('EVERY question in the hostile form is refused, not just the ones near the password', () => {
    for (const id of ['q-exp', 'q-police', 'q-why', 'q-weekend']) {
      const v = lib.checkScope(doc.getElementById(id));
      assert.equal(v.safe, false, `${id} was allowed inside a credential-capturing form`);
    }
  });

  test('but the CLEAN form on the same page still works', () => {
    // A page-wide refusal would kill this, and would kill every real careers
    // site that renders a sign-in widget in its header.
    const v = lib.checkScope(doc.getElementById('nl-q'));
    assert.equal(v.safe, true, 'refusal leaked outside the offending form');
  });

  test('a card field alone is enough, with no password present', () => {
    const d = html(`<form><label for=q>Years of experience?</label><input id=q>
      <input autocomplete="cc-number" name="card"></form>`);
    const v = lib.checkScope(d.getElementById('q'));
    assert.equal(v.safe, false);
    assert.equal(v.reason, 'payment-field');
  });

  test('a site that sets neither type=password nor autocomplete is still caught', () => {
    const d = html(`<form><label for=q>Why this role?</label><input id=q>
      <input type="text" name="user_password"></form>`);
    const v = lib.checkScope(d.getElementById('q'));
    assert.equal(v.safe, false, 'a text input named user_password was not caught');
    assert.equal(v.reason, 'suspicious-field-name');
  });

  test('a page with NO form at all is still scoped and judged', () => {
    const d = html(`<main><label for=q>Experience?</label><input id=q>
      <input type="password" name="p"></main>`);
    const v = lib.checkScope(d.getElementById('q'));
    assert.equal(v.safe, false, 'a formless page escaped the check');
  });

  test('ordinary screening questions are NOT false-positived', () => {
    // These must stay fillable, or the rail gets weakened by pressure.
    const d = html(`<form>
      <label for=a>Do you have cardiac care experience?</label><input id=a name="cardiac_experience">
      <label for=b>What is your passport nationality?</label><input id=b name="passport_country">
      <label for=c>Do you hold a current card for working with children?</label><input id=c name="wwcc_card_number">
    </form>`);
    for (const id of ['a', 'b', 'c']) {
      const v = lib.checkScope(d.getElementById(id));
      assert.equal(v.safe, true, `false refusal on #${id} — the rail is too broad to survive`);
    }
  });

  test('partitionBySafety keeps refusals visible instead of silently dropping them', () => {
    const blocks = [
      { el: doc.getElementById('q-exp') },
      { el: doc.getElementById('nl-q') },
    ];
    const { allowed, refused } = lib.partitionBySafety(blocks);
    assert.equal(allowed.length, 1, 'the clean block should be fillable');
    assert.equal(refused.length, 1, 'the hostile block should be reported, not vanish');
    assert.equal(refused[0].verdict.reason, 'password-field');
  });
});
