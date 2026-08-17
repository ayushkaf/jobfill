import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { JSDOM } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
// Same bundle and same loader dance as the other suites: on Windows a bare
// absolute path is read as a URL scheme by the ESM loader.
const lib = await import(pathToFileURL(join(here, '..', 'dist', 'engine.esm.js')).href);

const fixture = (name) =>
  new JSDOM(readFileSync(join(here, '..', 'test-fixtures', name), 'utf8')).window.document;

/**
 * These are written as ATTACKS: the fixture plants values in every channel a
 * value can hide in, and each test asserts a specific one did not escape.
 * A "the output looks fine" test would pass while leaking through the one
 * attribute nobody thought about.
 */
describe('report-wrong transmits structure, never values', () => {
  const doc = fixture('hostile-credentials.html');
  const form = doc.getElementById('totally-a-job-form');
  const html = lib.structureOnly(form);

  test('produces something', () => {
    assert.ok(html && html.length > 0, 'sanitiser returned nothing for a real form');
  });

  test('no planted value survives, by name', () => {
    for (const planted of [
      'PLANTED_EXPERIENCE_VALUE',
      'PLANTED_TEXTAREA_VALUE',
      'PLANTED_PASSWORD',
      'A PLANTED NAME',
      '4111111111111111',
      '12/29',
      'planted.victim@example.com',
    ]) {
      assert.ok(!html.includes(planted), `LEAKED: ${planted}`);
    }
  });

  test('no value-bearing attribute survives at all', () => {
    assert.ok(lib.looksSanitised(html), `an attribute survived: ${html.slice(0, 400)}`);
  });

  test('checked and selected are gone, not merely emptied', () => {
    assert.ok(!/\bchecked\b/i.test(html), 'checked survived');
    assert.ok(!/\bselected\b/i.test(html), 'selected survived');
  });

  test('structure IS preserved — otherwise the report is useless', () => {
    assert.match(html, /<form/i, 'lost the form element');
    assert.match(html, /<input/i, 'lost the inputs');
    assert.match(html, /<label/i, 'lost the labels');
    assert.match(html, /disability support experience/i, 'lost the question text');
  });

  test('an email in visible label text is redacted too', () => {
    const d = new JSDOM(
      '<div><label for="x">Confirm aayush@example.com to continue</label><input id="x" value="SECRET"></div>',
    ).window.document;
    const out = lib.structureOnly(d.querySelector('div'));
    assert.ok(!out.includes('aayush@example.com'), 'email leaked via label text');
    assert.ok(!out.includes('SECRET'), 'value leaked');
    assert.match(out, /\[email\]/);
  });

  test('an avatar data: URI cannot ride along in src', () => {
    const d = new JSDOM(
      '<div><img src="data:image/png;base64,AAAASECRETIMAGE"><input value="v"></div>',
    ).window.document;
    const out = lib.structureOnly(d.querySelector('div'));
    assert.ok(!out.includes('SECRETIMAGE'), 'image payload leaked');
    assert.ok(!/<img/i.test(out), 'img element should be dropped entirely');
  });

  test('data-* attributes are dropped even when they hold the answer', () => {
    const d = new JSDOM(
      '<div data-initial-value="PLANTED_DATA"><input name="q" data-value="PLANTED_TOO"></div>',
    ).window.document;
    const out = lib.structureOnly(d.querySelector('div'));
    assert.ok(!out.includes('PLANTED_DATA'), 'data-initial-value leaked');
    assert.ok(!out.includes('PLANTED_TOO'), 'data-value leaked');
  });

  test('contenteditable content is replaced, not transmitted', () => {
    const d = new JSDOM(
      '<div><div contenteditable="true">MY PRIVATE COVER LETTER</div></div>',
    ).window.document;
    const el = d.querySelector('div');
    // jsdom does not implement isContentEditable; assert on the attribute path.
    const out = lib.structureOnly(el);
    assert.ok(!out.includes('MY PRIVATE COVER LETTER'), 'contenteditable text leaked');
  });

  test('output is capped', () => {
    const d = new JSDOM(`<div>${'<span>x</span>'.repeat(20000)}</div>`).window.document;
    const out = lib.structureOnly(d.querySelector('div'));
    // Over the cap is null — do not transmit — never a truncated fragment.
    assert.equal(out, null, 'an oversized block must not be sent as a slice');
  });
});
