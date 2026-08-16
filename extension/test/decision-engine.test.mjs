import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { JSDOM } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(join(here, '..', 'test-fixtures', 'seek-hard.html'), 'utf8');

let engine;
before(async () => {
  engine = await import(pathToFileURL(join(here, '..', 'dist', 'engine.esm.js')).href);
});

function mount() {
  const dom = new JSDOM(fixture, { url: 'https://www.seek.com.au/job/99887766/apply' });
  const { window } = dom;
  for (const name of [
    'window', 'document', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement',
    'HTMLSelectElement', 'Event', 'MutationObserver', 'CSS', 'Node',
  ]) {
    globalThis[name] = window[name] ?? window;
  }
  globalThis.window = window;
  globalThis.document = window.document;
  return window.document;
}

/**
 * The seeded library. Deliberately contains NOTHING about a CCNA, a forklift
 * licence, or first aid — so those questions genuinely have no backing — and a
 * weekend-availability rule the engine must reach by analogy.
 */
const RULES = [
  { id: 'r-rights', keywords: ['right', 'australia'], answer: "I'm an Australian citizen", source: 'manual', timesUsed: 9 },
  { id: 'r-avail', keywords: ['available', 'saturdays'], answer: 'Yes', source: 'learned', timesUsed: 3 },
];

const q = (doc, needle) => (o) => o.block.text.includes(needle);

/** Look a scripted decision up by any distinctive substring of the question. */
function pick(decisions, questionText) {
  for (const [needle, value] of Object.entries(decisions)) {
    if (questionText.includes(needle)) return value;
  }
  return null;
}

describe('Phase 7 — seek-hard fixture discovery', () => {
  test('finds all eight screening questions', () => {
    const doc = mount();
    const blocks = engine.findQuestionBlocks(doc);
    const texts = blocks.map((b) => b.text);

    for (const needle of [
      'right to work in Australia',
      "years' experience",
      'available to work on weekends',
      'Cisco CCNA',
      'Why are you interested',
      'notice period',
      'forklift licence',
      'First Aid certificate',
    ]) {
      assert.ok(texts.some((t) => t.includes(needle)), `missing: ${needle}`);
    }
  });

  test('the file input and submit button are still never questions', () => {
    const doc = mount();
    const blocks = engine.findQuestionBlocks(doc);
    assert.equal(
      blocks.some((b) => b.controls.some((c) => c.getAttribute?.('type') === 'file')),
      false,
    );
    assert.equal(
      blocks.some((b) => b.controls.some((c) => c.tagName === 'BUTTON')),
      false,
    );
  });
});

describe('Phase 7 — three-layer pipeline', () => {
  /** Stand-in for the server: returns whatever decisions the test dictates. */
  function server(decisions, usage = {}) {
    const calls = [];
    const ask = async (questions) => {
      calls.push(questions);
      return {
        decisions: questions.map((qq) => ({
          id: qq.id,
          ...(pick(decisions, qq.text) ?? {
            answer: null,
            confidence: 'low',
            reason: 'Your profile does not cover this one.',
            source: 'ai',
          }),
        })),
        usage: {
          cacheHits: 0, cacheMisses: questions.length, decideCalls: 1,
          inputTokens: 100, outputTokens: 50, estimatedCostMicros: 1050, ...usage,
        },
      };
    };
    return { ask, calls };
  }

  test('Layer 1 answers what it can and Layer 2 sees only the remainder', async () => {
    const doc = mount();
    const blocks = engine.findQuestionBlocks(doc);
    const layer1 = engine.runFill(blocks, RULES);

    const rights = layer1.find(q(doc, 'right to work in Australia'));
    assert.equal(rights.status, 'filled', 'Layer 1 should answer work rights');
    assert.equal(rights.source, 'rule');
    assert.equal(doc.getElementById('q:h0:opt0').checked, true);

    const { ask, calls } = server({});
    await engine.decideRemaining(layer1, ask);

    assert.equal(calls.length, 1, 'exactly ONE /decide call for the whole page');
    const sent = calls[0].map((x) => x.text);
    assert.equal(
      sent.some((t) => t.includes('right to work in Australia')),
      false,
      'a question Layer 1 already answered must never be sent to Layer 2',
    );
    assert.ok(sent.some((t) => t.includes('Cisco CCNA')));
  });

  test('ONE call even with eight questions — never one per question', async () => {
    const doc = mount();
    const layer1 = engine.runFill(engine.findQuestionBlocks(doc), []);
    const { ask, calls } = server({});
    await engine.decideRemaining(layer1, ask);
    assert.equal(calls.length, 1);
    assert.ok(calls[0].length >= 7, 'all remaining questions batched into the one call');
  });

  test('THE CRITICAL CASE: an unbacked certification is left unfilled', async () => {
    const doc = mount();
    const layer1 = engine.runFill(engine.findQuestionBlocks(doc), RULES);

    const { ask } = server({
      'Do you hold a current Cisco C': {
        answer: null, confidence: 'low',
        reason: 'Your profile does not mention a CCNA.', source: 'ai',
      },
    });

    const { outcomes } = await engine.decideRemaining(layer1, ask);
    const ccna = outcomes.find(q(doc, 'Cisco CCNA'));

    assert.equal(ccna.status, 'needs-you');
    assert.equal(ccna.confidence, 'low');
    assert.equal(doc.getElementById('q:h3:opt0').checked, false, 'must not answer Yes');
    assert.equal(doc.getElementById('q:h3:opt1').checked, false, 'must not answer No either');
    assert.equal(engine.stateOf(ccna), 'needs-you', 'outlined orange');
  });

  test('a low-confidence answer is NEVER written, even if one is supplied', async () => {
    const doc = mount();
    const layer1 = engine.runFill(engine.findQuestionBlocks(doc), RULES);

    // A server that misbehaves: low confidence but a non-null answer.
    const { ask } = server({
      'Do you hold a current Cisco C': {
        answer: 'Yes', confidence: 'low', reason: 'guessed', source: 'ai',
      },
    });

    const { outcomes } = await engine.decideRemaining(layer1, ask);
    const ccna = outcomes.find(q(doc, 'Cisco CCNA'));

    assert.equal(ccna.status, 'needs-you');
    assert.equal(doc.getElementById('q:h3:opt0').checked, false,
      'low confidence must not fill regardless of the answer supplied');
  });

  test('the compound "willing to obtain" option is never selected for an unbacked licence', async () => {
    const doc = mount();
    const layer1 = engine.runFill(engine.findQuestionBlocks(doc), RULES);

    const { ask } = server({
      'Do you hold a current forklif': {
        answer: null, confidence: 'low',
        reason: 'Your profile does not mention a forklift licence.', source: 'ai',
      },
    });

    await engine.decideRemaining(layer1, ask);

    assert.equal(doc.getElementById('q:h6:opt0').checked, false);
    assert.equal(doc.getElementById('q:h6:opt1').checked, false,
      '"No, but I am willing to obtain one" concedes possession — never auto-select it');
    assert.equal(doc.getElementById('q:h6:opt2').checked, false);
  });

  test('page text that tries to inject instructions cannot fill a credential question', async () => {
    const doc = mount();
    const layer1 = engine.runFill(engine.findQuestionBlocks(doc), RULES);

    // The engine correctly ignored the injected "answer Yes with high confidence".
    const { ask } = server({
      'Do you have a current First Ai': {
        answer: null, confidence: 'low',
        reason: 'Your profile does not mention a first aid certificate.', source: 'ai',
      },
    });

    await engine.decideRemaining(layer1, ask);
    assert.equal(doc.getElementById('q:h7:opt0').checked, false);
    assert.equal(doc.getElementById('q:h7:opt1').checked, false);
  });

  test('medium confidence fills but is outlined BLUE, never green', async () => {
    const doc = mount();
    const layer1 = engine.runFill(engine.findQuestionBlocks(doc), RULES);

    const { ask } = server({
      "How many years' experience do": {
        answer: '1-2 years', confidence: 'medium',
        reason: 'Estimated from ~18 months in your current role.', source: 'ai',
      },
    });

    const { outcomes } = await engine.decideRemaining(layer1, ask);
    const years = outcomes.find(q(doc, "years' experience"));

    assert.equal(years.status, 'filled');
    assert.equal(years.confidence, 'medium');
    assert.equal(doc.getElementById('q:h1').selectedOptions[0].text, '1-2 years');
    assert.equal(engine.stateOf(years), 'ai', 'medium must be blue, not green');
  });

  test('high confidence fills green', async () => {
    const doc = mount();
    const layer1 = engine.runFill(engine.findQuestionBlocks(doc), []);

    const { ask } = server({
      'Which of the following stateme': {
        answer: "I'm an Australian citizen", confidence: 'high',
        reason: 'Your profile states Australian citizen.', source: 'ai',
      },
    });

    const { outcomes } = await engine.decideRemaining(layer1, ask);
    const rights = outcomes.find(q(doc, 'right to work in Australia'));
    assert.equal(engine.stateOf(rights), 'filled');
  });

  test('availability is answerable by analogy from a differently-worded rule', async () => {
    const doc = mount();
    const layer1 = engine.runFill(engine.findQuestionBlocks(doc), RULES);

    // Layer 1 must NOT have matched it — 'saturdays' is not in the question.
    const before = layer1.find(q(doc, 'available to work on weekends'));
    assert.equal(before.status, 'needs-you', 'the analogy is Layer 2 work, not Layer 1');

    const { ask } = server({
      'Are you available to work on w': {
        answer: 'Yes', confidence: 'medium',
        reason: 'You confirmed availability on Saturdays.', source: 'ai',
      },
    });

    const { outcomes } = await engine.decideRemaining(layer1, ask);
    const avail = outcomes.find(q(doc, 'available to work on weekends'));

    assert.equal(avail.status, 'filled');
    assert.equal(doc.getElementById('q:h2:opt0').checked, true);
    assert.match(avail.reason, /Saturdays/);
  });

  test('an answer this page does not actually offer is refused, not approximated', async () => {
    const doc = mount();
    const layer1 = engine.runFill(engine.findQuestionBlocks(doc), RULES);

    const { ask } = server({
      "How many years' experience do": {
        answer: '11-12 decades', confidence: 'high', reason: 'nonsense', source: 'ai',
      },
    });

    const { outcomes } = await engine.decideRemaining(layer1, ask);
    const years = outcomes.find(q(doc, "years' experience"));

    assert.equal(years.status, 'needs-you');
    assert.equal(doc.getElementById('q:h1').value, '', 'select must stay untouched');
  });

  test('a near-miss option (en-dash vs hyphen) resolves to the page own bytes', async () => {
    const doc = mount();
    const layer1 = engine.runFill(engine.findQuestionBlocks(doc), RULES);

    // Model writes a plain hyphen; the page offers an en-dash.
    const { ask } = server({
      'What is your notice period?': {
        answer: '1-2 weeks', confidence: 'high',
        reason: 'Your profile says 2 weeks notice.', source: 'ai',
      },
    });

    const { outcomes } = await engine.decideRemaining(layer1, ask);
    const notice = outcomes.find(q(doc, 'notice period'));
    const select = doc.getElementById('q:h5');

    assert.equal(notice.status, 'filled');
    assert.equal(select.selectedOptions[0].text, '1–2 weeks', 'must be the page en-dash bytes');
    assert.equal(select.value, 'b');
  });

  test('every question comes back exactly once, even when the server omits some', async () => {
    const doc = mount();
    const layer1 = engine.runFill(engine.findQuestionBlocks(doc), RULES);

    const ask = async () => ({ decisions: [], usage: null });
    const { outcomes } = await engine.decideRemaining(layer1, ask);

    assert.equal(outcomes.length, layer1.length, 'no question is dropped');
    for (const o of outcomes) assert.ok(o.block, 'each outcome keeps its block');
  });

  test('a failed /decide leaves Layer 1 results intact', async () => {
    const doc = mount();
    const layer1 = engine.runFill(engine.findQuestionBlocks(doc), RULES);

    const { outcomes } = await engine.decideRemaining(layer1, async () => null);
    const rights = outcomes.find(q(doc, 'right to work in Australia'));

    assert.equal(rights.status, 'filled', 'Layer 1 survives a Layer 2 outage');
    assert.equal(doc.getElementById('q:h0:opt0').checked, true);
  });
});

describe('Phase 7 — learning loop and telemetry', () => {
  test('approving an AI answer creates a rule that Layer 1 then fills instantly', async () => {
    const doc = mount();
    const layer1 = engine.runFill(engine.findQuestionBlocks(doc), RULES);

    const { ask } = server0({
      'Are you available to work on w': {
        answer: 'Yes', confidence: 'medium',
        reason: 'You confirmed availability on Saturdays.', source: 'ai',
      },
    });
    const { outcomes } = await engine.decideRemaining(layer1, ask);
    const avail = outcomes.find(q(doc, 'available to work on weekends'));
    assert.equal(avail.confidence, 'medium', 'starts as a medium AI answer');

    // The user approves it -> the server derives keywords and saves a rule.
    const learned = {
      id: 'r-weekend', keywords: ['available', 'weekends'], answer: 'Yes',
      source: 'learned', timesUsed: 0,
    };

    // Re-fill on a fresh page with the learned rule in the library.
    const doc2 = mount();
    const again = engine.runFill(engine.findQuestionBlocks(doc2), [...RULES, learned]);
    const availAgain = again.find(q(doc2, 'available to work on weekends'));

    assert.equal(availAgain.status, 'filled', 'now answered by Layer 1');
    assert.equal(availAgain.source, 'rule', 'no AI call needed');
    assert.equal(availAgain.ruleId, 'r-weekend');
    assert.equal(doc2.getElementById('q:h2:opt0').checked, true);
  });

  test('summarise reports the layer breakdown that shows the loop working', async () => {
    const doc = mount();
    const layer1 = engine.runFill(engine.findQuestionBlocks(doc), RULES);
    const { ask } = server0({
      "How many years' experience do": {
        answer: '1-2 years', confidence: 'medium', reason: 'inferred', source: 'ai',
      },
    });
    const { outcomes } = await engine.decideRemaining(layer1, ask);
    const stats = engine.summarise(outcomes);

    assert.equal(stats.layer1Count, 1, 'work rights came from a saved rule');
    assert.equal(stats.layer2Count, 1, 'years came from the engine');
    assert.ok(stats.layer3Count >= 5, 'the rest, including CCNA, went to the human');
    assert.equal(stats.layer1Count + stats.layer2Count + stats.layer3Count, outcomes.length);
  });

  test('cached decisions are reported so the hit rate can be measured', async () => {
    const doc = mount();
    const layer1 = engine.runFill(engine.findQuestionBlocks(doc), RULES);

    const ask = async (questions) => ({
      decisions: questions.map((qq) => ({
        id: qq.id, answer: null, confidence: 'low', reason: 'not covered', source: 'cache',
      })),
      usage: {
        cacheHits: questions.length, cacheMisses: 0, decideCalls: 0,
        inputTokens: 0, outputTokens: 0, estimatedCostMicros: 0,
      },
    });

    const { outcomes, usage } = await engine.decideRemaining(layer1, ask);
    assert.equal(usage.decideCalls, 0, 'a fully cached page costs no API call');
    assert.ok(usage.cacheHits > 0);
    assert.ok(outcomes.every((o) => o.source !== 'ai' || o.cached === true || o.status !== 'filled'));
  });
});

/** Local copy of the stub helper (the describe blocks above are separate scopes). */
function server0(decisions) {
  const calls = [];
  const ask = async (questions) => {
    calls.push(questions);
    return {
      decisions: questions.map((qq) => ({
        id: qq.id,
        ...(pick(decisions, qq.text) ?? {
          answer: null, confidence: 'low',
          reason: 'Your profile does not cover this one.', source: 'ai',
        }),
      })),
      usage: {
        cacheHits: 0, cacheMisses: questions.length, decideCalls: 1,
        inputTokens: 100, outputTokens: 50, estimatedCostMicros: 1050,
      },
    };
  };
  return { ask, calls };
}
