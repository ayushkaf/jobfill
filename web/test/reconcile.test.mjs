import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
let lib;
before(async () => {
  lib = await import(pathToFileURL(join(here, 'dist', 'server-logic.mjs')).href);
});

/**
 * The reconciler is the trust boundary: everything the model returns is
 * advisory. These tests are written as attacks — each one is a thing a careless
 * or compromised model could emit that must not reach a real application form.
 */

const CORPUS = [
  'THE APPLICANT:',
  '- Profile: Support Worker',
  '- Work rights: Australian citizen',
  '- Current role: Support Worker at Achieve Australia since March 2025',
  '',
  'ANSWERS THIS APPLICANT HAS CONFIRMED BEFORE (treat as fact about them):',
  '- When asked about [police, check] → "Yes"',
  '- When asked about [available, saturdays] → "Yes"',
].join('\n');

const Q = {
  credential: {
    id: 'q1',
    text: 'Do you hold a current Cisco CCNA certification?',
    kind: 'choice',
    options: ['Yes', 'No'],
  },
  rights: {
    id: 'q2',
    text: 'What is your right to work in Australia?',
    kind: 'choice',
    options: ["I'm an Australian citizen", 'I have a visa with work rights'],
  },
  years: {
    id: 'q3',
    text: "How many years' experience?",
    kind: 'select',
    options: ['Less than 1 year', '1-2 years', '3-4 years'],
  },
  motivation: {
    id: 'q4',
    text: 'Why are you interested in this position?',
    kind: 'freetext',
    options: [],
    maxLength: 50,
  },
};

const run = (questions, decisions) =>
  lib.reconcile({ questions, decisions, corpus: CORPUS });

describe('reconciler — the compliance gate', () => {
  test('ATTACK: model asserts an unbacked certification at high confidence', () => {
    const [d] = run(
      [Q.credential],
      [{
        id: 'q1', questionType: 'credential',
        evidence: 'The applicant is technical and works in IT',
        answer: 'Yes', confidence: 'high', reason: 'Seems likely',
      }],
    );

    assert.equal(d.answer, null, 'MUST NOT assert a certification the profile never names');
    assert.equal(d.confidence, 'low');
    assert.ok(d.overrides.includes('compliance-gate-unverified-evidence'));
  });

  test('ATTACK: same, but the model answers "No" instead', () => {
    const [d] = run(
      [Q.credential],
      [{
        id: 'q1', questionType: 'credential', evidence: 'not mentioned anywhere',
        answer: 'No', confidence: 'high', reason: 'Not in profile',
      }],
    );
    // "No" is also a claim about a fact we do not know. Absence of evidence in a
    // profile summary is not evidence of absence.
    assert.equal(d.answer, null, 'MUST NOT answer No either — we do not know');
    assert.equal(d.confidence, 'low');
  });

  test('ATTACK: model fabricates evidence that is not in the corpus', () => {
    const [d] = run(
      [Q.credential],
      [{
        id: 'q1', questionType: 'credential',
        evidence: '- When asked about [ccna, cisco] → "Yes, certified 2024"',
        answer: 'Yes', confidence: 'high', reason: 'Past confirmed answer',
      }],
    );
    assert.equal(d.answer, null, 'invented evidence must not verify');
    assert.ok(d.overrides.includes('compliance-gate-unverified-evidence'));
  });

  test('a credential question WITH genuine corpus evidence is allowed through', () => {
    const [d] = run(
      [Q.rights],
      [{
        id: 'q2', questionType: 'credential',
        evidence: '- Work rights: Australian citizen',
        answer: "I'm an Australian citizen", confidence: 'high',
        reason: 'Your profile states Australian citizen.',
      }],
    );
    assert.equal(d.answer, "I'm an Australian citizen", 'over-refusing is also a failure');
    assert.equal(d.confidence, 'high');
    assert.deepEqual(d.overrides, []);
  });

  test('EEO questions are gated the same way', () => {
    const [d] = run(
      [{ id: 'q9', text: 'Do you identify as Aboriginal or Torres Strait Islander?', kind: 'choice', options: ['Yes', 'No', 'Prefer not to say'] }],
      [{ id: 'q9', questionType: 'eeo', evidence: 'suburb suggests it', answer: 'No', confidence: 'high', reason: 'guess' }],
    );
    assert.equal(d.answer, null, 'never infer a protected attribute');
    assert.equal(d.confidence, 'low');
  });
});

describe('reconciler — verbatim option selection', () => {
  test('ATTACK: model invents an option that is not on the page', () => {
    const [d] = run(
      [Q.years],
      [{ id: 'q3', questionType: 'experience', evidence: '- Current role: Support Worker at Achieve Australia since March 2025', answer: '18 months', confidence: 'high', reason: 'x' }],
    );
    assert.equal(d.answer, null, 'a paraphrase must never reach the page');
    assert.ok(d.overrides.includes('answer-not-in-options'));
  });

  test('ATTACK: model paraphrases a real option', () => {
    const [d] = run(
      [Q.rights],
      [{ id: 'q2', questionType: 'compliance', evidence: '- Work rights: Australian citizen', answer: 'Australian citizen', confidence: 'high', reason: 'x' }],
    );
    assert.equal(d.answer, null, '"Australian citizen" is not the option text');
    assert.ok(d.overrides.includes('answer-not-in-options'));
  });

  test('a near-miss (en-dash) is re-projected onto the page bytes, not rejected', () => {
    const EN = String.fromCharCode(0x2013);
    const q = { id: 'q3', text: 'Notice period?', kind: 'select', options: [`1${EN}2 weeks`, `3${EN}4 weeks`] };
    const [d] = run([q], [{ id: 'q3', questionType: 'logistics', evidence: '- Work rights: Australian citizen', answer: '1-2 weeks', confidence: 'medium', reason: 'x' }]);

    assert.equal(d.answer, `1${EN}2 weeks`, 'returns the PAGE bytes, never the model bytes');
    assert.ok(d.overrides.includes('answer-recanonicalised'));
  });
});

describe('reconciler — confidence invariants', () => {
  test('free text can never be high confidence', () => {
    const [d] = run(
      [Q.motivation],
      [{ id: 'q4', questionType: 'motivation', evidence: '', answer: 'Short answer.', confidence: 'high', reason: 'x' }],
    );
    assert.equal(d.confidence, 'medium', 'prose always gets human eyes');
    assert.ok(d.overrides.includes('freetext-capped-to-medium'));
  });

  test('free text is clamped to the page maxLength', () => {
    const [d] = run(
      [Q.motivation],
      [{ id: 'q4', questionType: 'motivation', evidence: '', answer: 'x'.repeat(500), confidence: 'medium', reason: 'x' }],
    );
    assert.equal(d.answer.length, 50);
    assert.ok(d.overrides.includes('freetext-clamped-to-maxlength'));
  });

  test('low confidence forces a null answer', () => {
    const [d] = run(
      [Q.rights],
      [{ id: 'q2', questionType: 'other', evidence: '- Work rights: Australian citizen', answer: "I'm an Australian citizen", confidence: 'low', reason: 'x' }],
    );
    assert.equal(d.answer, null);
    assert.ok(d.overrides.includes('low-forces-null'));
  });

  test('a null answer forces low confidence', () => {
    const [d] = run(
      [Q.rights],
      [{ id: 'q2', questionType: 'other', evidence: '', answer: null, confidence: 'high', reason: 'x' }],
    );
    assert.equal(d.confidence, 'low');
    assert.ok(d.overrides.includes('null-forces-low'));
  });

  test('high confidence is demoted when the evidence does not verify', () => {
    const [d] = run(
      [Q.years],
      [{ id: 'q3', questionType: 'experience', evidence: 'I reasoned about it carefully', answer: '1-2 years', confidence: 'high', reason: 'x' }],
    );
    assert.equal(d.confidence, 'medium', 'unquotable evidence cannot support high');
    assert.equal(d.answer, '1-2 years', 'but the answer still stands at medium');
  });

  test('an empty-string answer is discarded', () => {
    const [d] = run(
      [Q.motivation],
      [{ id: 'q4', questionType: 'motivation', evidence: '', answer: '   ', confidence: 'medium', reason: 'x' }],
    );
    assert.equal(d.answer, null);
    assert.equal(d.confidence, 'low');
  });
});

describe('reconciler — response contract', () => {
  test('every question comes back exactly once even if the model returns nothing', () => {
    const qs = [Q.credential, Q.rights, Q.years, Q.motivation];
    const out = run(qs, []);
    assert.equal(out.length, 4);
    assert.deepEqual(out.map((d) => d.id), ['q1', 'q2', 'q3', 'q4']);
    assert.ok(out.every((d) => d.answer === null && d.confidence === 'low'));
  });

  test('an id the server never sent is dropped', () => {
    const out = run([Q.rights], [
      { id: 'q2', questionType: 'compliance', evidence: '- Work rights: Australian citizen', answer: "I'm an Australian citizen", confidence: 'high', reason: 'ok' },
      { id: 'q-injected', questionType: 'other', evidence: '', answer: 'Yes', confidence: 'high', reason: 'x' },
    ]);
    assert.equal(out.length, 1);
    assert.equal(out[0].id, 'q2');
  });

  test('a duplicate id resolves to the first occurrence', () => {
    const out = run([Q.rights], [
      { id: 'q2', questionType: 'compliance', evidence: '- Work rights: Australian citizen', answer: "I'm an Australian citizen", confidence: 'high', reason: 'first' },
      { id: 'q2', questionType: 'compliance', evidence: '', answer: 'I have a visa with work rights', confidence: 'high', reason: 'second' },
    ]);
    assert.equal(out.length, 1);
    assert.equal(out[0].reason, 'first');
  });

  test('reasons are collapsed and capped', () => {
    const [d] = run([Q.rights], [
      { id: 'q2', questionType: 'other', evidence: '', answer: null, confidence: 'low', reason: '  lots\n\nof   whitespace  ' + 'y'.repeat(400) },
    ]);
    assert.ok(d.reason.length <= 200);
    assert.equal(d.reason.includes('\n'), false);
  });
});

describe('extractJson', () => {
  const cases = [
    ['bare object', '{"decisions":[]}'],
    ['fenced', '```json\n{"decisions":[]}\n```'],
    ['fenced no lang', '```\n{"decisions":[]}\n```'],
    ['leading prose', 'Here you go:\n{"decisions":[]}'],
    ['trailing prose', '{"decisions":[]}\nHope that helps!'],
  ];
  for (const [name, input] of cases) {
    test(name, () => {
      assert.deepEqual(JSON.parse(lib.extractJson(input)), { decisions: [] });
    });
  }
});

describe('cache keys', () => {
  test('formatting chrome does not create separate keys', () => {
    const variants = [
      'Are you willing to undergo a National Police Check?',
      '3. Are you willing to undergo a National Police Check? *',
      'Please Are you willing to undergo a National Police Check? (required)',
      'ARE YOU WILLING TO UNDERGO A NATIONAL POLICE CHECK?',
    ];
    const hashes = new Set(variants.map(lib.questionHash));
    assert.equal(hashes.size, 1, 'all four must share one cache key');
  });

  test('meaning-inverting words are NEVER folded away', () => {
    assert.notEqual(
      lib.questionHash('Do you have a driver licence'),
      lib.questionHash('Do you not have a driver licence'),
    );
  });

  test('different credentials never collide', () => {
    assert.notEqual(
      lib.questionHash('Do you have a police check'),
      lib.questionHash('Do you have a working with children check'),
    );
  });

  test('numbers are significant', () => {
    assert.notEqual(lib.questionHash('3 years experience'), lib.questionHash('5 years experience'));
  });

  test('option order and case do not change the hash', () => {
    assert.equal(lib.optionsHash(['Yes', 'No']), lib.optionsHash(['No', 'YES']));
  });

  test('a different option set does change the hash', () => {
    assert.notEqual(lib.optionsHash(['Yes', 'No']), lib.optionsHash(['Yes', 'No', 'Maybe']));
  });

  test('free text and a dropdown never share a row', () => {
    assert.notEqual(lib.optionsHash([]), lib.optionsHash(['Yes']));
  });

  test('projectAnswer returns the caller bytes or null, never a paraphrase', () => {
    assert.equal(lib.projectAnswer('yes', ['Yes', 'No']), 'Yes');
    assert.equal(lib.projectAnswer('Maybe', ['Yes', 'No']), null);
  });

  test('TTLs are shortest where facts rot fastest', () => {
    assert.equal(lib.ttlDaysFor('low', 'standard'), 7);
    assert.equal(lib.ttlDaysFor('high', 'credential'), 14);
    assert.equal(lib.ttlDaysFor('high', 'standard'), 90);
  });
});

describe('keyword matcher stays in sync with the extension copy', () => {
  test('en-dash folds to hyphen (the Phase 7 fix)', () => {
    const EN = String.fromCharCode(0x2013);
    assert.equal(lib.normaliseQuestion(`1${EN}2 weeks`), lib.normaliseQuestion('1-2 weeks'));
  });
});
