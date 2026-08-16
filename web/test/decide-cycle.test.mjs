import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
const webDir = join(here, '..');

// Load the dev env the same way Next does, before importing anything that
// reads it at module-evaluation time.
for (const line of readFileSync(join(webDir, '.env'), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z_]+)="?([^"]*)"?$/.exec(line.trim());
  if (m) process.env[m[1]] ??= m[2];
}

const require = createRequire(join(webDir, 'package.json'));
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

let lib;
let profileId;
let userId;

before(async () => {
  lib = await import(pathToFileURL(join(here, 'dist', 'decide.mjs')).href);

  const user = await prisma.user.create({
    data: {
      email: `decide-cycle-${Date.now()}@example.com`,
      passwordHash: 'x',
      emailVerifiedAt: new Date(),
    },
  });
  userId = user.id;

  const profile = await prisma.profile.create({
    data: {
      userId,
      name: 'Support Worker',
      isActive: true,
      workRights: 'Australian citizen',
      currentRole: 'Support Worker since March 2025',
    },
  });
  profileId = profile.id;
});

after(async () => {
  await prisma.user.delete({ where: { id: userId } }).catch(() => {});
  await prisma.$disconnect();
});

/**
 * A stand-in for the Anthropic client that records every request and replays a
 * canned reply. Lets the whole decide() cycle — cache read, model call,
 * reconcile, cache write — be exercised without a live API key.
 */
function stubClient(decisions, usage = {}) {
  const requests = [];
  return {
    requests,
    client: {
      messages: {
        create: async (req) => {
          requests.push(req);
          return {
            stop_reason: 'end_turn',
            content: [{ type: 'text', text: JSON.stringify({ decisions }) }],
            usage: {
              input_tokens: 120,
              output_tokens: 60,
              cache_read_input_tokens: 0,
              cache_creation_input_tokens: 10_400,
              ...usage,
            },
          };
        },
      },
    },
  };
}

const PROFILE = {
  name: 'Support Worker', title: null, firstName: null, lastName: null,
  suburb: null, postcode: null, workRights: 'Australian citizen',
  noticePeriod: null, expectedSalary: null,
  currentRole: 'Support Worker since March 2025', skills: null,
  aiNotes: null, writingSample: null,
};

const RULES = [{ keywords: ['police', 'check'], answer: 'Yes' }];

const QUESTIONS = [
  { id: 'q1', text: 'Do you hold a current Cisco CCNA certification?', kind: 'choice', options: ['Yes', 'No'] },
  { id: 'q2', text: 'What is your right to work in Australia?', kind: 'choice', options: ["I'm an Australian citizen", 'I have a visa'] },
  { id: 'q3', text: 'Why are you interested in this position?', kind: 'freetext', options: [] },
];

const call = (client, questions = QUESTIONS, contextVersion = 1) =>
  lib.decide({
    client,
    profileId,
    contextVersion,
    profile: PROFILE,
    rules: RULES,
    questions,
    jobTitle: 'Community Support Worker',
  });

describe('prompt caching is actually wired', () => {
  test('the request carries TWO cache_control breakpoints', async () => {
    const { client, requests } = stubClient([]);
    await call(client);

    assert.equal(requests.length, 1, 'one call for the whole page');
    const req = requests[0];

    assert.ok(Array.isArray(req.system), 'system must be a block array, not a string');
    assert.equal(req.system.length, 2, 'two blocks: prompt, then applicant material');

    assert.deepEqual(req.system[0].cache_control, { type: 'ephemeral' },
      'block 1 (the ~10k-token system prompt) must be cached');
    assert.deepEqual(req.system[1].cache_control, { type: 'ephemeral' },
      'block 2 (profile + rule library) must be cached');
  });

  test('block 1 is the system prompt and is identical across users and pages', async () => {
    const a = stubClient([]);
    const b = stubClient([]);
    await call(a.client);
    await call(b.client, [QUESTIONS[0]]);

    assert.equal(a.requests[0].system[0].text, lib.DECIDE_SYSTEM_PROMPT);
    assert.equal(
      a.requests[0].system[0].text,
      b.requests[0].system[0].text,
      'a byte difference here would cost every user the cache',
    );
    assert.ok(a.requests[0].system[0].text.length > 20_000, 'the prompt really is large');
  });

  test('nothing volatile sits above a breakpoint', async () => {
    // The invariant that matters is not "this string is absent" — the prompt's
    // own worked examples legitimately contain ids like q1 and the CCNA case.
    // It is that the cached prefix is BYTE-IDENTICAL across two different
    // pages for the same profile. One volatile token would yield zero cache
    // reads for the whole prefix.
    const a = stubClient([]);
    const b = stubClient([]);

    await call(a.client, QUESTIONS);
    await lib.decide({
      client: b.client, profileId, contextVersion: 1,
      profile: PROFILE, rules: RULES,
      questions: [{ id: 'zz9', text: 'A completely different question?', kind: 'choice', options: ['A', 'B'] }],
      jobTitle: 'Totally Different Role', jobUrl: 'https://example.com/x',
    });

    assert.equal(a.requests[0].system[0].text, b.requests[0].system[0].text, 'block 1 drifted');
    assert.equal(a.requests[0].system[1].text, b.requests[0].system[1].text, 'block 2 drifted');

    // And the per-page material really is below, in the user turn.
    const userTurn = a.requests[0].messages.map((m) => m.content).join('\n');
    assert.ok(userTurn.includes('Community Support Worker'), 'job context belongs in the user turn');
    assert.ok(userTurn.includes('Cisco CCNA'), 'questions belong in the user turn');

    const above = a.requests[0].system.map((s) => s.text).join('\n');
    assert.equal(above.includes('Community Support Worker'), false,
      'this page job title must not be in the cached prefix');
    assert.equal(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(above), false, 'no timestamp above the breakpoint');
  });

  test('the applicant block is the same string used to verify evidence', async () => {
    const { client, requests } = stubClient([]);
    await call(client);
    assert.equal(requests[0].system[1].text, lib.buildApplicantBlock(PROFILE, RULES));
  });

  test('cache token counters are captured and priced', async () => {
    const { client } = stubClient([], {
      input_tokens: 200,
      output_tokens: 60,
      cache_read_input_tokens: 10_400,
      cache_creation_input_tokens: 0,
    });
    const res = await call(client);

    assert.ok(res.ok);
    assert.equal(res.stats.cacheReadInputTokens, 10_400);
    assert.equal(res.stats.cacheCreationInputTokens, 0);

    // 200*3 + 60*15 + 10400*0.3 = 600 + 900 + 3120 = 4620 micro-dollars
    assert.equal(res.stats.estimatedCostMicros, 4620);
  });

  test('a cache-read page is roughly 10x cheaper than a cache-write page', async () => {
    const cold = await call(stubClient([], {
      input_tokens: 200, output_tokens: 60,
      cache_read_input_tokens: 0, cache_creation_input_tokens: 10_400,
    }).client);

    const warm = await call(stubClient([], {
      input_tokens: 200, output_tokens: 60,
      cache_read_input_tokens: 10_400, cache_creation_input_tokens: 0,
    }).client);

    assert.ok(cold.ok && warm.ok);
    const ratio = cold.stats.estimatedCostMicros / warm.stats.estimatedCostMicros;
    assert.ok(ratio > 8, `expected a big saving, got ${ratio.toFixed(1)}x`);
  });
});

describe('the full decide cycle: call -> cache write -> second run hits cache', () => {
  test('first run calls the model; second run serves choice answers from cache', async () => {
    // A fresh profile so the cache starts empty for this test.
    const p = await prisma.profile.create({
      data: { userId, name: 'Cycle', workRights: 'Australian citizen' },
    });

    const answered = [
      { id: 'q1', questionType: 'credential', evidence: 'nothing in the profile',
        answer: null, confidence: 'low', reason: 'Your profile does not mention a CCNA.' },
      { id: 'q2', questionType: 'compliance', evidence: '- Work rights: Australian citizen',
        answer: "I'm an Australian citizen", confidence: 'high', reason: 'Profile states Australian citizen.' },
      { id: 'q3', questionType: 'motivation', evidence: '',
        answer: 'I enjoy the work.', confidence: 'medium', reason: 'Drafted from your profile.' },
    ];

    const first = stubClient(answered);
    const r1 = await lib.decide({
      client: first.client, profileId: p.id, contextVersion: p.aiContextVersion,
      profile: PROFILE, rules: RULES, questions: QUESTIONS, jobTitle: 'X',
    });

    assert.ok(r1.ok);
    assert.equal(first.requests.length, 1, 'RUN 1: one model call');
    assert.equal(r1.stats.cacheHits, 0, 'RUN 1: nothing cached yet');
    assert.equal(r1.stats.cacheMisses, 3);

    const rows = await prisma.decisionCache.findMany({ where: { profileId: p.id } });
    assert.equal(rows.length, 2, 'only the two choice questions are cached, never the free text');
    assert.equal(
      rows.some((r) => r.questionText.includes('interested')),
      false,
      'the motivation answer must NOT be cached — it was written for this employer',
    );

    // ---- RUN 2 -----------------------------------------------------------
    const second = stubClient([
      { id: 'q3', questionType: 'motivation', evidence: '',
        answer: 'I enjoy the work.', confidence: 'medium', reason: 'Drafted again.' },
    ]);
    const r2 = await lib.decide({
      client: second.client, profileId: p.id, contextVersion: p.aiContextVersion,
      profile: PROFILE, rules: RULES, questions: QUESTIONS, jobTitle: 'X',
    });

    assert.ok(r2.ok);
    assert.equal(r2.stats.cacheHits, 2, 'RUN 2: both choice questions served from cache');
    assert.equal(r2.stats.cacheMisses, 1, 'only the free text still needs the model');

    assert.equal(second.requests.length, 1, 'RUN 2 still makes one call, for the free text only');
    const sentIds = JSON.parse(
      second.requests[0].messages[0].content.split('THE QUESTIONS')[1].split('\n').slice(1).join('\n'),
    ).map((x) => x.id);
    assert.deepEqual(sentIds, ['q3'], 'the cached questions are not re-sent to the model');

    // The cached CCNA decision is still low/null — a stale hit here would be
    // the exact failure this product must never have.
    const ccna = r2.decisions.find((d) => d.id === 'q1');
    assert.equal(ccna.answer, null);
    assert.equal(ccna.confidence, 'low');
    assert.equal(ccna.source, 'cache');

    const rights = r2.decisions.find((d) => d.id === 'q2');
    assert.equal(rights.answer, "I'm an Australian citizen");
    assert.equal(rights.source, 'cache');

    // ---- RUN 3: after a profile edit, the cache is dead ------------------
    const bumped = await prisma.profile.update({
      where: { id: p.id },
      data: { aiContextVersion: { increment: 1 } },
    });

    const third = stubClient(answered);
    const r3 = await lib.decide({
      client: third.client, profileId: p.id, contextVersion: bumped.aiContextVersion,
      profile: PROFILE, rules: RULES, questions: QUESTIONS, jobTitle: 'X',
    });

    assert.ok(r3.ok);
    assert.equal(r3.stats.cacheHits, 0, 'RUN 3: a profile edit retires every cached decision');
    assert.equal(r3.stats.cacheMisses, 3);

    await prisma.profile.delete({ where: { id: p.id } }).catch(() => {});
  });

  test('a decision the reconciler had to override is never cached', async () => {
    const p = await prisma.profile.create({ data: { userId, name: 'NoCache' } });

    // The model asserts an unbacked credential — the reconciler nulls it.
    const { client } = stubClient([
      { id: 'q1', questionType: 'credential', evidence: 'made up',
        answer: 'Yes', confidence: 'high', reason: 'invented' },
    ]);

    const r = await lib.decide({
      client, profileId: p.id, contextVersion: p.aiContextVersion,
      profile: PROFILE, rules: RULES, questions: [QUESTIONS[0]], jobTitle: 'X',
    });

    assert.ok(r.ok);
    assert.equal(r.decisions[0].answer, null, 'the gate fired');

    const rows = await prisma.decisionCache.findMany({ where: { profileId: p.id } });
    assert.equal(rows.length, 0, 'an overridden decision is a bug to surface, not a row to persist');

    await prisma.profile.delete({ where: { id: p.id } }).catch(() => {});
  });
});
