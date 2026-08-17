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

/**
 * Regression pins for the two live bugs found by probing the SHIPPED bundle
 * during the Phase 9 attack review. Both were in `isUnsafeForm`, the only rail
 * that actually executed in Chrome, and it failed in BOTH directions at once.
 */
describe('the live rail fails in neither direction (pinned)', () => {
  const mount = (html) => {
    const dom = new JSDOM(html, { url: 'https://www.seek.com.au/job/1/apply' });
    const { window } = dom;
    for (const n of ['window','document','HTMLElement','HTMLInputElement','HTMLTextAreaElement',
                     'HTMLSelectElement','Event','MutationObserver','CSS','Node']) {
      globalThis[n] = window[n] ?? window;
    }
    globalThis.window = window;
    globalThis.document = window.document;
    return window.document;
  };

  test('FALSE NEGATIVE pin: uppercase autocomplete is still a payment field', () => {
    // Was: `input[autocomplete*="cc-"]` with no `i` flag, so CC-NUMBER slipped
    // through and the engine offered blocks on a form capturing a card.
    const doc = mount(`<form>
      <fieldset><legend>Police check?</legend>
        <input type=radio name=p value=Yes><label>Yes</label></fieldset>
      <input autocomplete="CC-NUMBER" name="x"></form>`);
    assert.equal(lib.findQuestionBlocks(doc).length, 0, 'filled alongside a payment field');
  });

  test('FALSE POSITIVE pin: a White Card question stays fillable', () => {
    // Was: `input[name*="card" i]` matched `whiteCardHolderName`, refusing a
    // legitimate Australian construction screening question.
    const doc = mount(`<form>
      <fieldset><legend>Do you hold a White Card?</legend>
        <input type=radio name=w value=Yes><label>Yes</label></fieldset>
      <input type=text name="whiteCardHolderName"></form>`);
    assert.ok(lib.findQuestionBlocks(doc).length > 0, 'refused a legitimate question');
  });
});

describe('shadow roots cannot hide a credential field', () => {
  test('an OPEN shadow root is traversed', () => {
    // querySelector does not pierce shadow boundaries, so the flat check
    // returned safe:true for a form capturing a password — it failed UNSAFE.
    const dom = new JSDOM(`<form id=f>
      <label for=q>Years of experience?</label><input id=q>
      <div id=host></div></form>`);
    const doc = dom.window.document;
    doc.getElementById('host')
      .attachShadow({ mode: 'open' })
      .innerHTML = '<input type="password" name="pw">';

    const v = lib.checkScope(doc.getElementById('q'));
    assert.equal(v.safe, false, 'a password in an open shadow root was invisible');
    assert.equal(v.reason, 'password-field');
  });

  test('a payment field nested two shadow roots deep is still found', () => {
    const dom = new JSDOM(`<form id=f><label for=q>Experience?</label><input id=q>
      <div id=outer></div></form>`);
    const doc = dom.window.document;
    const outer = doc.getElementById('outer').attachShadow({ mode: 'open' });
    outer.innerHTML = '<div id=inner></div>';
    outer.getElementById('inner')
      .attachShadow({ mode: 'open' })
      .innerHTML = '<input autocomplete="cc-number">';

    const v = lib.checkScope(doc.getElementById('q'));
    assert.equal(v.safe, false, 'nested shadow root hid a payment field');
  });

  test('a CLOSED shadow root makes the scope unverifiable, not safe', () => {
    // Closed roots are invisible by design. "I looked and saw nothing" is not
    // a statement we are entitled to make, so the scope is skipped and the
    // panel says why.
    const dom = new JSDOM(`<form id=f><label for=q>Experience?</label><input id=q>
      <x-widget></x-widget></form>`);
    const doc = dom.window.document;
    doc.querySelector('x-widget').attachShadow({ mode: 'closed' });

    const v = lib.checkScope(doc.getElementById('q'));
    assert.equal(v.safe, false, 'an unreadable scope was reported as safe');
    assert.equal(v.reason, 'closed-shadow-root');
    assert.match(v.message, /cannot inspect/i);
  });

  test('an ordinary form with no shadow DOM is still allowed', () => {
    const dom = new JSDOM('<form><label for=q>Experience?</label><input id=q></form>');
    const v = lib.checkScope(dom.window.document.getElementById('q'));
    assert.equal(v.safe, true, 'false refusal on a plain form');
  });
});
