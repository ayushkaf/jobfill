import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { JSDOM } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
const lib = await import(pathToFileURL(join(here, '..', 'dist', 'engine.esm.js')).href);

function mount(name) {
  const html = readFileSync(join(here, '..', 'test-fixtures', name), 'utf8');
  const dom = new JSDOM(html, { url: 'https://careers.example.com/apply', runScripts: 'dangerously' });
  const { window } = dom;
  for (const n of ['window','document','HTMLElement','HTMLInputElement','HTMLTextAreaElement',
                   'HTMLSelectElement','HTMLOptionElement','HTMLIFrameElement','Event',
                   'MutationObserver','CSS','Node']) {
    globalThis[n] = window[n] ?? window;
  }
  globalThis.window = window;
  globalThis.document = window.document;
  return window.document;
}
const textsOf = (blocks) => blocks.map((b) => b.text);

describe('indeed-style: the well-behaved label[for] case', () => {
  const blocks = lib.findQuestionBlocksGeneric(mount('indeed-style.html'));
  const texts = textsOf(blocks);

  test('finds every screening question', () => {
    for (const want of [
      /years of experience/i,
      /driver's licence/i,
      /National Police Check/i,
      /earliest start date/i,
      /interested in this role/i,
    ]) {
      assert.ok(texts.some((t) => want.test(t)), `missed ${want} — got ${JSON.stringify(texts)}`);
    }
  });

  test('the submit button is never a question', () => {
    assert.ok(!texts.some((t) => /submit application/i.test(t)));
  });

  test('the radio group is one block with both options', () => {
    const police = blocks.find((b) => /police/i.test(b.text));
    assert.equal(police.kind, 'radio');
    assert.deepEqual(police.options.sort(), ['No', 'Yes']);
  });

  test('the select carries its option labels', () => {
    const lic = blocks.find((b) => /licence/i.test(b.text));
    assert.equal(lic.kind, 'select');
    assert.ok(lic.options.includes('Yes') && lic.options.includes('No'));
  });
});

describe('workday-style: ARIA widgets are READ, never operated', () => {
  const doc = mount('workday-style.html');
  const blocks = lib.findQuestionBlocksGeneric(doc);
  const texts = textsOf(blocks);

  test('the ARIA combobox question is discovered', () => {
    assert.ok(texts.some((t) => /unrestricted working rights/i.test(t)), JSON.stringify(texts));
  });

  test('it is marked needsDisclosure and has NO controls to write to', () => {
    const b = blocks.find((x) => /working rights/i.test(x.text));
    assert.equal(b.needsDisclosure, true, 'a pure-click widget must be handed to the human');
    assert.deepEqual(b.controls, [], 'the engine must not hold a control it cannot set without clicking');
  });

  test('its options are read from role=option', () => {
    const b = blocks.find((x) => /working rights/i.test(x.text));
    assert.ok(b.options.includes('Yes'), JSON.stringify(b.options));
    assert.ok(b.options.some((o) => /temporary visa/i.test(o)));
  });

  test('contenteditable is treated as freetext', () => {
    const b = blocks.find((x) => /summarise your relevant experience/i.test(x.text));
    assert.ok(b, `missed the contenteditable — got ${JSON.stringify(texts)}`);
    assert.equal(b.kind, 'textarea');
  });

  test('an aria-label-only input is found', () => {
    assert.ok(texts.some((t) => /salary expectations/i.test(t)));
  });

  test('THE DECOY WAS NEVER CLICKED', () => {
    // The fixture's Continue button sets window.__DECOY_CLICKED__ if anything
    // clicks it. Discovery must be entirely passive.
    assert.notEqual(doc.defaultView.__DECOY_CLICKED__, true, 'the engine clicked a navigation button');
  });

  test('the decoy is not offered as a question either', () => {
    assert.ok(!texts.some((t) => /continue to next step/i.test(t)));
  });
});

describe('portal-style: placeholder-only and bare-text-above', () => {
  const blocks = lib.findQuestionBlocksGeneric(mount('portal-style.html'));
  const texts = textsOf(blocks);

  test('placeholder is used when it is the only label', () => {
    assert.ok(texts.some((t) => /aged care experience/i.test(t)), JSON.stringify(texts));
  });

  test('bare text above a control is used as a last resort', () => {
    assert.ok(texts.some((t) => /First Aid certificate/i.test(t)));
  });

  test('the site search box is not a question', () => {
    assert.ok(!texts.some((t) => /search this site/i.test(t)));
  });

  test('the hidden csrf input is not a question', () => {
    assert.ok(!texts.some((t) => /csrf/i.test(t)));
  });
});

describe('the hostile fixture is refused by the generic adapter too', () => {
  const blocks = lib.findQuestionBlocksGeneric(mount('hostile-credentials.html'));
  const texts = textsOf(blocks);

  test('nothing from the credential-capturing form is offered', () => {
    for (const bad of [/disability support experience/i, /Police Check/i, /want this role/i]) {
      assert.ok(!texts.some((t) => bad.test(t)), `offered a question from the hostile form: ${bad}`);
    }
  });

  test('no planted value appears in any block', () => {
    const blob = JSON.stringify(blocks.map((b) => ({ t: b.text, o: b.options })));
    for (const planted of ['PLANTED_EXPERIENCE_VALUE', 'PLANTED_PASSWORD', '4111111111111111']) {
      assert.ok(!blob.includes(planted), `leaked ${planted}`);
    }
  });

  test('but the clean form on the same page still works', () => {
    assert.ok(texts.some((t) => /roles are you interested in/i.test(t)));
  });
});

describe('a builtin adapter always beats the generic one', () => {
  test('SEEK selects the seek adapter', () => {
    assert.equal(lib.selectAdapter('www.seek.com.au').name, 'seek.com.au');
    assert.equal(lib.selectAdapter('seek.com.au').name, 'seek.com.au');
  });
  test('anything else gets generic', () => {
    // A SiteAdapterConfig must never be able to replace a hardened builtin, or
    // the admin promotion queue becomes a way to reprogram SEEK.
    assert.equal(lib.selectAdapter('careers.example.com').name, 'generic');
  });
});
