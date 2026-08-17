import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { JSDOM } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
const lib = await import(pathToFileURL(join(here, '..', 'dist', 'engine.esm.js')).href);

function mount(name) {
  const dom = new JSDOM(readFileSync(join(here, '..', 'test-fixtures', name), 'utf8'), {
    url: 'https://careers.example.com/apply',
  });
  const { window } = dom;
  for (const n of ['window','document','HTMLElement','HTMLInputElement','HTMLTextAreaElement',
                   'HTMLSelectElement','HTMLOptionElement','HTMLIFrameElement','Event',
                   'MutationObserver','CSS','Node']) globalThis[n] = window[n] ?? window;
  globalThis.window = window;
  globalThis.document = window.document;
  return window.document;
}

describe('detection-only gates TRANSMISSION, not DOM writes', () => {
  test('an unverified site may discover but may not fill or transmit', () => {
    const p = lib.planPass('detect');
    assert.deepEqual(p, { discover: true, fill: false, transmit: false, confirmUi: true });
  });

  test('a verified site may do everything', () => {
    assert.deepEqual(lib.planPass('fill'), {
      discover: true, fill: true, transmit: true, confirmUi: false,
    });
  });

  test('off means genuinely nothing — not even discovery', () => {
    assert.deepEqual(lib.planPass('off'), {
      discover: false, fill: false, transmit: false, confirmUi: false,
    });
  });

  test('an UNCLASSIFIED message type is treated as transmitting', () => {
    // The safe default for something nobody has classified is "this leaves the
    // browser". A new message type must be added deliberately to the
    // non-transmitting set.
    assert.equal(lib.carriesPageContent('somethingBrandNew'), true);
    assert.equal(lib.carriesPageContent('decide'), true);
    assert.equal(lib.carriesPageContent('draft'), true);
    assert.equal(lib.carriesPageContent('logApplication'), true);
  });

  test('report-wrong DOES transmit in detect mode — it is what the mode feeds', () => {
    assert.equal(lib.carriesPageContent('adapterFeedback'), false);
  });
});

describe('THE PIN: zero network calls carrying page content before confirm', () => {
  const attempt = async (mode) => {
    const doc = mount('indeed-style.html');
    const blocks = lib.findQuestionBlocksGeneric(doc);
    assert.ok(blocks.length > 0, 'fixture must produce blocks, or this proves nothing');

    const sent = [];
    const raw = async (msg) => {
      sent.push(msg);
      return { ok: true, data: {} };
    };
    const plan = lib.planPass(mode);
    const gated = lib.gateSend(plan, raw);

    // Exactly what a real pass would attempt, page content and all.
    await gated.send({
      type: 'decide',
      jobTitle: doc.title,
      jobUrl: 'https://careers.example.com/apply',
      jobDescription: doc.body.textContent,
      questions: blocks.map((b) => ({ id: b.id, text: b.text, options: b.options })),
    });
    await gated.send({ type: 'draft', question: blocks[0].text });
    await gated.send({ type: 'logApplication', site: 'careers.example.com' });
    await gated.send({ type: 'getProfile' });

    return { sent, blocked: gated.blocked };
  };

  test('DETECT: nothing describing the page is sent', async () => {
    const { sent, blocked } = await attempt('detect');
    const payload = JSON.stringify(sent);

    assert.deepEqual(
      sent.map((m) => m.type),
      ['getProfile'],
      'a message carrying page content escaped detection-only mode',
    );
    // Belt and braces: no question text, no job description, anywhere.
    for (const leak of ['years of experience', 'Police Check', 'Apply to Community']) {
      assert.ok(!payload.toLowerCase().includes(leak.toLowerCase()), `leaked: ${leak}`);
    }
    assert.deepEqual(blocked.sort(), ['decide', 'draft', 'logApplication']);
  });

  test('FILL: the same pass transmits normally once confirmed', async () => {
    const { sent, blocked } = await attempt('fill');
    assert.deepEqual(sent.map((m) => m.type), ['decide', 'draft', 'logApplication', 'getProfile']);
    assert.deepEqual(blocked, []);
  });

  test('OFF: transmission is refused there too', async () => {
    const { sent } = await attempt('off');
    assert.deepEqual(sent.map((m) => m.type), ['getProfile']);
  });
});

describe('report-wrong carries structure, never values', () => {
  test('the planted-value fixture yields a payload with no input values', () => {
    const doc = mount('hostile-credentials.html');
    const form = doc.getElementById('totally-a-job-form');
    const html = lib.structureOnly(form);

    for (const planted of [
      'PLANTED_EXPERIENCE_VALUE', 'PLANTED_TEXTAREA_VALUE', 'PLANTED_PASSWORD',
      'A PLANTED NAME', '4111111111111111', 'planted.victim@example.com',
    ]) {
      assert.ok(!html.includes(planted), `report-wrong payload leaked ${planted}`);
    }
    assert.ok(lib.looksSanitised(html));
    // Still useful for fixing an adapter.
    assert.match(html, /<input/i);
    assert.match(html, /disability support experience/i);
  });
});
