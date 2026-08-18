import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { JSDOM } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(join(here, '..', 'test-fixtures', 'seek-apply.html'), 'utf8');

let engine;

before(async () => {
  // pathToFileURL: on Windows a bare absolute path is rejected by the ESM
  // loader, which reads "d:" as a URL scheme.
  engine = await import(pathToFileURL(join(here, '..', 'dist', 'engine.esm.js')).href);
});

/**
 * The engine reaches for browser globals (HTMLInputElement, Event, CSS.escape)
 * on the prototype chain, so a jsdom window has to stand in for the real one.
 */
function mount() {
  const dom = new JSDOM(fixture, { url: 'https://www.seek.com.au/job/12345678/apply' });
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

/** The saved answers a real user would have built up over a few applications. */
const RULES = [
  { id: 'r-police', keywords: ['police', 'check'], answer: 'Yes', source: 'manual', timesUsed: 3 },
  { id: 'r-rights', keywords: ['right', 'australia'], answer: "I'm an Australian citizen", source: 'manual', timesUsed: 5 },
  { id: 'r-years', keywords: ['years', 'experience'], answer: '1-2 years', source: 'learned', timesUsed: 2 },
  { id: 'r-why', keywords: ['interested'], answer: 'I enjoy hands-on troubleshooting and want to keep building my systems experience.', source: 'learned', timesUsed: 1 },
  { id: 'r-salary', keywords: ['expected', 'salary'], answer: '$75,000', source: 'manual', timesUsed: 4 },
  { id: 'r-notice', keywords: ['notice'], answer: '2 weeks', source: 'manual', timesUsed: 6 },
  { id: 'r-confirm', keywords: ['confirm', 'information'], answer: 'Yes', source: 'manual', timesUsed: 2 },
];

describe('SEEK adapter — question discovery', () => {
  test('recognises the apply page', () => {
    mount();
    assert.equal(engine.isApplyPage({ href: 'https://www.seek.com.au/job/1/apply', pathname: '/job/1/apply' }), true);
    assert.equal(engine.isApplyPage({ href: 'https://www.seek.com.au/job/1', pathname: '/job/1' }), false);
  });

  test('finds every screening question across all label patterns', () => {
    const doc = mount();
    const blocks = engine.findQuestionBlocks(doc);
    const texts = blocks.map((b) => b.text);

    assert.ok(texts.some((t) => t.includes('National Police Check')), 'fieldset + legend');
    assert.ok(texts.some((t) => t.includes('right to work in Australia')), 'second radio group');
    assert.ok(texts.some((t) => t.includes("years' experience")), 'select via label[for]');
    assert.ok(texts.some((t) => t.includes('Why are you interested')), 'textarea via aria-labelledby');
    assert.ok(texts.some((t) => t.includes('expected annual salary')), 'bare input via text above');
    assert.ok(texts.some((t) => t.includes('notice')), 'text input via label[for]');
    assert.ok(texts.some((t) => t.includes('Cisco CCNA')), 'unanswerable question still discovered');
  });

  test('never treats the file input or submit button as a question', () => {
    const doc = mount();
    const blocks = engine.findQuestionBlocks(doc);

    const touchesFile = blocks.some((b) =>
      b.controls.some((c) => c.getAttribute?.('type') === 'file'),
    );
    assert.equal(touchesFile, false, 'file inputs must never be treated as fillable');

    const touchesSubmit = blocks.some((b) =>
      b.controls.some((c) => c.tagName === 'BUTTON' || c.getAttribute?.('type') === 'submit'),
    );
    assert.equal(touchesSubmit, false, 'submit must never be a question');
  });

  test('classifies each control correctly', () => {
    const doc = mount();
    const byText = Object.fromEntries(engine.findQuestionBlocks(doc).map((b) => [b.text, b]));

    assert.equal(byText['Are you willing to undergo a National Police Check?'].kind, 'radio');
    assert.equal(byText["How many years' experience do you have as an IT Support Officer?"].kind, 'select');
    assert.equal(byText['Why are you interested in this position?'].kind, 'textarea');
    assert.equal(byText['What is your expected annual salary?'].kind, 'text');
  });

  test('reads the real option labels, not the values', () => {
    const doc = mount();
    const block = engine
      .findQuestionBlocks(doc)
      .find((b) => b.text.includes('right to work in Australia'));

    assert.deepEqual(block.options, [
      "I'm an Australian citizen",
      "I'm a permanent resident and/or NZ citizen",
      'I have a visa with work rights',
    ]);
  });
});

describe('fill engine', () => {
  test('fills what it knows and leaves the rest alone', () => {
    const doc = mount();
    const blocks = engine.findQuestionBlocks(doc);
    const outcomes = engine.runFill(blocks, RULES);
    const stats = engine.summarise(outcomes);

    assert.ok(stats.filledCount >= 7, `expected >= 7 filled, got ${stats.filledCount}`);
    assert.equal(stats.reviewCount, 1, 'only the CCNA question should need the human');

    const unanswered = outcomes.filter((o) => o.status !== 'filled');
    assert.match(unanswered[0].block.text, /Cisco CCNA/);
  });

  test('selects radio options verbatim', () => {
    const doc = mount();
    engine.runFill(engine.findQuestionBlocks(doc), RULES);

    assert.equal(doc.getElementById('q:r0:opt0').checked, true, 'police check -> Yes');
    assert.equal(doc.getElementById('q:r0:opt1').checked, false);
    assert.equal(doc.getElementById('q:r1:opt0').checked, true, 'work rights -> Australian citizen');
    assert.equal(doc.getElementById('q:r1:opt1').checked, false);
  });

  test('selects the matching <option> and sets its value', () => {
    const doc = mount();
    engine.runFill(engine.findQuestionBlocks(doc), RULES);

    const select = doc.getElementById('q:r2');
    assert.equal(select.selectedOptions[0].text, '1-2 years');
    assert.equal(select.value, '1');
  });

  test('fills free text and textareas', () => {
    const doc = mount();
    engine.runFill(engine.findQuestionBlocks(doc), RULES);

    assert.equal(doc.getElementById('q:r4').value, '$75,000');
    assert.equal(doc.getElementById('q:r5').value, '2 weeks');
    assert.match(doc.getElementById('q:r3').value, /hands-on troubleshooting/);
  });

  test('ticks a standalone consent checkbox', () => {
    const doc = mount();
    engine.runFill(engine.findQuestionBlocks(doc), RULES);
    assert.equal(doc.getElementById('q:r6').checked, true);
  });

  test('leaves the CCNA question completely untouched', () => {
    const doc = mount();
    engine.runFill(engine.findQuestionBlocks(doc), RULES);

    assert.equal(doc.getElementById('q:r7:opt0').checked, false);
    assert.equal(doc.getElementById('q:r7:opt1').checked, false);
  });

  test('refuses to guess when the answer is not one of the options', () => {
    const doc = mount();
    const blocks = engine.findQuestionBlocks(doc);
    const outcomes = engine.runFill(blocks, [
      { id: 'bad', keywords: ['years', 'experience'], answer: '11-12 decades', source: 'manual', timesUsed: 0 },
    ]);

    const years = outcomes.find((o) => o.block.text.includes("years' experience"));
    assert.equal(years.status, 'needs-you');
    assert.equal(doc.getElementById('q:r2').value, '', 'select must stay untouched');
  });

  test('longest matching keyword set wins', () => {
    const doc = mount();
    const outcomes = engine.runFill(engine.findQuestionBlocks(doc), [
      { id: 'broad', keywords: ['check'], answer: 'No', source: 'manual', timesUsed: 0 },
      { id: 'specific', keywords: ['police', 'check'], answer: 'Yes', source: 'manual', timesUsed: 0 },
    ]);

    const police = outcomes.find((o) => o.block.text.includes('Police Check'));
    assert.equal(police.ruleId, 'specific');
    assert.equal(doc.getElementById('q:r0:opt0').checked, true);
  });

  test('does not overwrite an answer the applicant already typed', () => {
    const doc = mount();
    doc.getElementById('q:r5').value = '4 weeks';

    const outcomes = engine.runFill(engine.findQuestionBlocks(doc), RULES);
    assert.equal(doc.getElementById('q:r5').value, '4 weeks');

    const notice = outcomes.find((o) => o.block.text.includes('notice'));
    assert.equal(notice.ruleId, null, 'pre-filled answers are not attributed to a rule');
  });

  test('dispatches input and change events so React state updates', () => {
    const doc = mount();
    const input = doc.getElementById('q:r4');
    const seen = [];
    input.addEventListener('input', () => seen.push('input'));
    input.addEventListener('change', () => seen.push('change'));

    engine.runFill(engine.findQuestionBlocks(doc), RULES);
    assert.deepEqual(seen, ['input', 'change']);
  });

  test('reports which rules were applied, for timesUsed', () => {
    const doc = mount();
    const stats = engine.summarise(engine.runFill(engine.findQuestionBlocks(doc), RULES));

    assert.ok(stats.usedRuleIds.includes('r-police'));
    assert.ok(stats.usedRuleIds.includes('r-years'));
    assert.equal(stats.usedRuleIds.includes('r-ccna'), false);
  });
});

describe('AI drafting (Layer 2)', () => {
  test('drafts only the free-text question no rule answered', async () => {
    const doc = mount();
    const outcomes = engine.runFill(engine.findQuestionBlocks(doc), RULES.filter((r) => r.id !== 'r-why'));

    const asked = [];
    const after = await engine.draftOpenTextAnswers(outcomes, async (q) => {
      asked.push(q);
      return 'I have spent two years on a service desk and want to keep going deeper.';
    });

    assert.equal(asked.length, 1, 'exactly one draft call');
    assert.match(asked[0], /Why are you interested/);
    assert.match(doc.getElementById('q:r3').value, /service desk/);

    const why = after.find((o) => o.block.text.includes('Why are you interested'));
    assert.equal(why.source, 'ai');
    assert.equal(why.ruleId, null, 'a draft is never attributed to a confirmed rule');
  });

  test('never drafts for choice questions — only prose', async () => {
    const doc = mount();
    const outcomes = engine.runFill(engine.findQuestionBlocks(doc), RULES);

    const asked = [];
    await engine.draftOpenTextAnswers(outcomes, async (q) => {
      asked.push(q);
      return 'Yes';
    });

    assert.equal(asked.length, 0, 'the unanswered CCNA radio must not be AI-filled');
    assert.equal(doc.getElementById('q:r7:opt0').checked, false);
    assert.equal(doc.getElementById('q:r7:opt1').checked, false);
  });

  test('a failed draft leaves the question for the human', async () => {
    const doc = mount();
    const outcomes = engine.runFill(engine.findQuestionBlocks(doc), RULES.filter((r) => r.id !== 'r-why'));

    const after = await engine.draftOpenTextAnswers(outcomes, async () => null);

    const why = after.find((o) => o.block.text.includes('Why are you interested'));
    assert.equal(why.status, 'needs-you');
    assert.equal(doc.getElementById('q:r3').value, '');
  });

  test('AI drafts are outlined blue, never green', async () => {
    const doc = mount();
    const outcomes = engine.runFill(engine.findQuestionBlocks(doc), RULES.filter((r) => r.id !== 'r-why'));
    const after = await engine.draftOpenTextAnswers(outcomes, async () => 'Drafted prose.');

    engine.applyHighlights(after);
    assert.equal(doc.querySelectorAll('[data-jobfill-state="ai"]').length, 1);

    const why = after.find((o) => o.block.text.includes('Why are you interested'));
    assert.notEqual(why.block.container.getAttribute('data-jobfill-state'), 'filled');
  });

  test('the panel lists drafts separately and says to review them', async () => {
    const doc = mount();
    const outcomes = engine.runFill(engine.findQuestionBlocks(doc), RULES.filter((r) => r.id !== 'r-why'));
    const after = await engine.draftOpenTextAnswers(outcomes, async () => 'Drafted prose here.');

    engine.renderPanel(doc, after, {
      profile: { id: 'p1', name: 'IT Worker' }, documents: [], rules: RULES,
      capabilities: { aiDrafting: true },
    }, null, { onRefill() {}, async onSaveRule() { return { ok: true }; }, onFocusBlock() {} });

    // The panel lives in a CLOSED shadow root, so a light-DOM lookup finds
    // nothing — that unreachability is the security property under test.
    assert.equal(doc.getElementById('jobfill-panel'), null, 'panel is not reachable from the page');
    const panel = engine.panelRoot();
    // Phase 7 renamed this section to the addendum's wording.
    assert.match(panel.textContent, /AI answered — double-check these \(1\)/);
    assert.match(panel.textContent, /review before you submit|Drafted prose/);

    const approve = [...panel.querySelectorAll('button')].filter((b) => b.textContent === 'Approve & save');
    assert.equal(approve.length, 1, 'approving a draft promotes it to a saved rule');
  });
});

describe('safety rails', () => {
  test('the submit control is found only so it can be avoided', () => {
    const doc = mount();
    const submit = engine.findSubmitControl(doc);
    assert.ok(submit, 'fixture has a submit button');

    let clicked = false;
    submit.addEventListener('click', () => { clicked = true; });

    engine.runFill(engine.findQuestionBlocks(doc), RULES);
    assert.equal(clicked, false, 'the engine must never click submit');
  });

  test('the resume step is detected but its file input is left alone', () => {
    const doc = mount();
    assert.ok(engine.findResumeStep(doc), 'resume step detected for the reminder banner');

    const file = doc.getElementById('resumeFile');
    engine.runFill(engine.findQuestionBlocks(doc), RULES);
    assert.equal(file.value, '', 'file inputs are never written to');
  });

  test('skips any form that also collects a password', () => {
    const doc = mount();
    const password = doc.createElement('input');
    password.type = 'password';
    doc.getElementById('applyForm').appendChild(password);

    assert.equal(engine.findQuestionBlocks(doc).length, 0, 'credential forms are skipped entirely');
  });
});

describe('panel', () => {
  test('renders counts and a save-as-rule control per unanswered question', () => {
    const doc = mount();
    const outcomes = engine.runFill(engine.findQuestionBlocks(doc), RULES);

    engine.renderPanel(doc, outcomes, {
      profile: { id: 'p1', name: 'IT Worker' },
      documents: [{ id: 'd1', kind: 'resume', label: 'IT_Resume_2026.pdf', filename: 'r.pdf', isDefault: true }],
      rules: RULES,
      capabilities: { aiDrafting: false },
    }, null, {
      onRefill() {},
      async onSaveRule() { return { ok: true }; },
      onFocusBlock() {},
    });

    // The panel lives in a CLOSED shadow root, so a light-DOM lookup finds
    // nothing — that unreachability is the security property under test.
    assert.equal(doc.getElementById('jobfill-panel'), null, 'panel is not reachable from the page');
    const panel = engine.panelRoot();
    assert.ok(panel, 'panel rendered');
    assert.match(panel.textContent, /IT_Resume_2026\.pdf/, 'names the resume to pick');
    assert.match(panel.textContent, /never clicks Submit/i, 'states the constraint');
    assert.match(panel.textContent, /Cisco CCNA/, 'lists the unanswered question');

    const saveButtons = [...panel.querySelectorAll('button')].filter((b) => b.textContent === 'Save as rule');
    assert.equal(saveButtons.length, 1, 'one save-as-rule control for the one open question');
  });

  test('question text is inserted as text, never parsed as HTML', () => {
    const doc = mount();
    const legend = doc.querySelector('fieldset legend');
    legend.textContent = 'Do you have <img src=x onerror=alert(1)> experience?';

    const outcomes = engine.runFill(engine.findQuestionBlocks(doc), []);
    engine.renderPanel(doc, outcomes, {
      profile: { id: 'p1', name: 'IT Worker' }, documents: [], rules: [],
      capabilities: { aiDrafting: false },
    }, null, { onRefill() {}, async onSaveRule() { return { ok: true }; }, onFocusBlock() {} });

    // The panel lives in a CLOSED shadow root, so a light-DOM lookup finds
    // nothing — that unreachability is the security property under test.
    assert.equal(doc.getElementById('jobfill-panel'), null, 'panel is not reachable from the page');
    const panel = engine.panelRoot();
    assert.equal(panel.querySelector('img'), null, 'no element was created from question text');
    assert.match(panel.textContent, /<img src=x onerror=alert\(1\)>/);
  });
});

describe('highlighting', () => {
  test('marks filled green and unanswered orange', () => {
    const doc = mount();
    const outcomes = engine.runFill(engine.findQuestionBlocks(doc), RULES);
    engine.applyHighlights(outcomes);

    const filled = doc.querySelectorAll('[data-jobfill-state="filled"]');
    const needsYou = doc.querySelectorAll('[data-jobfill-state="needs-you"]');

    assert.ok(filled.length >= 7);
    assert.equal(needsYou.length, 1);

    engine.clearHighlights(doc);
    assert.equal(doc.querySelectorAll('[data-jobfill-state]').length, 0);
  });
});
