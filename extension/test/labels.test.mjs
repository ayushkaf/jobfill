import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { JSDOM } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
const lib = await import(pathToFileURL(join(here, '..', 'dist', 'engine.esm.js')).href);

/**
 * Label resolution is TREE-SCOPED. These pin the correction that only matters
 * once an adapter runs somewhere other than SEEK.
 */
describe('ids resolve in the element own tree, not the top document', () => {
  test('a label inside a shadow root is found', () => {
    const dom = new JSDOM('<div id=host></div>');
    const root = dom.window.document.getElementById('host').attachShadow({ mode: 'open' });
    root.innerHTML = '<label for="q">Years of experience?</label><input id="q">';
    const input = root.getElementById('q');
    assert.equal(lib.labelFor(input), 'Years of experience?');
  });

  test('THE DANGEROUS CASE: a same-id element in the light DOM is NOT borrowed', () => {
    // Before the fix, a shadow-root control whose id collides with a light-DOM
    // label picked up the WRONG question text — and a wrong question means a
    // wrong matchRule hit and a confidently wrong answer in a stranger's form.
    const dom = new JSDOM('<label for="q">Do you consent to a credit check?</label><div id=host></div>');
    const root = dom.window.document.getElementById('host').attachShadow({ mode: 'open' });
    root.innerHTML = '<label for="q">How many years of experience?</label><input id="q">';
    const input = root.getElementById('q');
    assert.equal(
      lib.labelFor(input),
      'How many years of experience?',
      'borrowed a label from a different tree',
    );
  });

  test('aria-labelledby resolves within the shadow root', () => {
    const dom = new JSDOM('<span id=lbl>WRONG — light DOM</span><div id=host></div>');
    const root = dom.window.document.getElementById('host').attachShadow({ mode: 'open' });
    root.innerHTML = '<span id="lbl">Right — shadow</span><input aria-labelledby="lbl">';
    const input = root.querySelector('input');
    assert.equal(lib.ariaLabelledBy(input), 'Right — shadow');
  });

  test('rootOf works across realms without instanceof', () => {
    // An element in a same-origin iframe belongs to a DIFFERENT realm, so
    // `instanceof Document` is false there and the old check took the wrong
    // branch. Duck-typing is realm-independent.
    const dom = new JSDOM('<iframe id=f></iframe>', { url: 'https://x.example/' });
    const idoc = dom.window.document.getElementById('f').contentDocument;
    idoc.body.innerHTML = '<label for="q">Inner question?</label><input id="q">';
    const input = idoc.getElementById('q');
    assert.equal(lib.rootOf(input), idoc);
    assert.equal(lib.labelFor(input), 'Inner question?');
  });

  test('light DOM is unchanged — this is the SEEK path', () => {
    const dom = new JSDOM('<label for="q">Plain question?</label><input id="q">');
    const input = dom.window.document.getElementById('q');
    assert.equal(lib.labelFor(input), 'Plain question?');
  });

  test('an id with a colon (SEEK generates these) still escapes', () => {
    const dom = new JSDOM('<label for=":r1:">Colon id?</label><input id=":r1:">');
    const input = dom.window.document.getElementById(':r1:');
    assert.equal(lib.labelFor(input), 'Colon id?');
  });
});

describe('option labels never leak a raw value on an arbitrary site', () => {
  test('SEEK keeps the value fallback — its values ARE the labels', () => {
    const dom = new JSDOM('<input type=radio value="Yes, I do">');
    const input = dom.window.document.querySelector('input');
    assert.equal(lib.optionLabelFor(input, { includeValueFallback: true }), 'Yes, I do');
  });

  test('the generic adapter does NOT — block.options flows to Anthropic', () => {
    // On an arbitrary site input.value is as likely to be `opt_47a9`, or a
    // prefilled user answer, as it is to be a label.
    const dom = new JSDOM('<input type=radio value="PREFILLED USER ANSWER">');
    const input = dom.window.document.querySelector('input');
    assert.equal(lib.optionLabelFor(input, { includeValueFallback: false }), '');
  });
});
