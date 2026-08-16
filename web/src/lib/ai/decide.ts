import 'server-only';

import Anthropic from '@anthropic-ai/sdk';
import { createHash } from 'node:crypto';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import {
  DECIDE_RETRY_NUDGE,
  DECIDE_SYSTEM_PROMPT,
  buildApplicantBlock,
  buildDecideUserMessage,
  type DecideQuestion,
  type ProfileContext,
  type RuleContext,
} from '@/lib/ai/prompts';
import {
  CACHE_KEY_ALGO_VERSION,
  expiryFor,
  isCacheableQuestion,
  optionsHash,
  projectAnswer,
  questionHash,
} from '@/lib/ai/cache-key';
import { extractJson, reconcile, type ReconciledDecision } from '@/lib/ai/reconcile';
import { DECIDE_JSON_SCHEMA, modelResponseSchema } from '@/lib/validation/decide';

/**
 * Layer 2 of the three-layer pipeline.
 *
 * Layer 1 (exact AnswerRules) has already run in the extension and claimed
 * everything it matched, so nothing here can override a confirmed rule.
 * Anything this layer returns at low confidence falls through to Layer 3.
 */

/**
 * Retires every cached row when the prompt, the model, or the key algorithm
 * changes. Computed, not hand-maintained: the likeliest reason to touch the
 * prompt at all is that it produced a bad answer, and it would be perverse to
 * keep serving that answer from cache afterwards.
 */
export const DECIDE_PROMPT_VERSION = createHash('sha256')
  .update(`${DECIDE_SYSTEM_PROMPT}|${env().AI_DECIDE_MODEL}|${CACHE_KEY_ALGO_VERSION}`, 'utf8')
  .digest('hex')
  .slice(0, 12);

/**
 * Sonnet 5 list pricing, in micro-dollars per token.
 *
 * Cache reads bill at ~0.1x input and cache writes at ~1.25x, which is the
 * whole reason the big prompt sits behind a breakpoint: at one call per page,
 * a cached prefix is the difference between roughly $0.03 and $0.003 per
 * application.
 */
const COST_PER_INPUT_TOKEN_MICROS = 3;
const COST_PER_OUTPUT_TOKEN_MICROS = 15;
const COST_PER_CACHE_READ_TOKEN_MICROS = 0.3;
const COST_PER_CACHE_WRITE_TOKEN_MICROS = 3.75;

/** Adaptive thinking is on by default on Sonnet 5 and shares this budget. */
const DECIDE_MAX_TOKENS = 8000;

export type DecideOutcome = ReconciledDecision & { source: 'cache' | 'ai' };

export type DecideStats = {
  cacheHits: number;
  cacheMisses: number;
  decideCalls: number;
  inputTokens: number;
  outputTokens: number;
  /**
   * Anthropic prompt-cache counters. These are the numbers that prove the
   * ~10k-token system prompt is actually billing at cache-read rates rather
   * than being re-charged in full on every page.
   */
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
  estimatedCostMicros: number;
  parseRetried: boolean;
  degraded: number;
};

export type DecideResult =
  | { ok: true; decisions: DecideOutcome[]; stats: DecideStats }
  | { ok: false; error: string; status: number };

// ---------------------------------------------------------------------------

type CacheLookup = { question: DecideQuestion; hit: DecideOutcome | null };

async function readCache(
  profileId: string,
  contextVersion: number,
  questions: DecideQuestion[],
): Promise<CacheLookup[]> {
  const now = new Date();

  return Promise.all(
    questions.map(async (question) => {
      // Free text is never cached: the job title and description are
      // deliberately absent from the key, so a cached motivation paragraph
      // would be one written for a different employer.
      if (question.kind === 'freetext' || !isCacheableQuestion(question.text)) {
        return { question, hit: null };
      }

      const row = await prisma.decisionCache.findUnique({
        where: {
          profileId_questionHash_optionsHash: {
            profileId,
            questionHash: questionHash(question.text),
            optionsHash: optionsHash(question.options),
          },
        },
      });

      const fresh =
        row &&
        row.contextVersion === contextVersion &&
        row.promptVersion === DECIDE_PROMPT_VERSION &&
        row.expiresAt > now;

      if (!row || !fresh) return { question, hit: null };

      // A cached low/null is served exactly like a fresh one: orange, unfilled,
      // with its reason. Nothing is silently suppressed.
      if (row.answer === null) {
        return {
          question,
          hit: {
            id: question.id,
            answer: null,
            confidence: 'low',
            reason: row.reason,
            questionType: 'other',
            sensitivity: row.sensitivity === 'credential' ? 'credential' : 'standard',
            overrides: [],
            source: 'cache',
          },
        };
      }

      // Re-project onto THIS page's options so the extension always receives
      // its own bytes. A failure here means the option set drifted — fail
      // closed, delete the row, and treat it as a miss.
      const verbatim = projectAnswer(row.answer, question.options);
      if (verbatim === null) {
        await prisma.decisionCache.delete({ where: { id: row.id } }).catch(() => {});
        return { question, hit: null };
      }

      void prisma.decisionCache
        .update({
          where: { id: row.id },
          data: { hits: { increment: 1 }, lastUsedAt: now },
        })
        .catch(() => {});

      return {
        question,
        hit: {
          id: question.id,
          answer: verbatim,
          confidence: row.confidence === 'high' ? 'high' : row.confidence === 'medium' ? 'medium' : 'low',
          reason: row.reason,
          questionType: 'other',
          sensitivity: row.sensitivity === 'credential' ? 'credential' : 'standard',
          overrides: [],
          source: 'cache',
        },
      };
    }),
  );
}

async function writeCache(
  profileId: string,
  contextVersion: number,
  questions: DecideQuestion[],
  decisions: ReconciledDecision[],
): Promise<void> {
  const byId = new Map(questions.map((q) => [q.id, q]));

  await Promise.all(
    decisions.map(async (decision) => {
      const question = byId.get(decision.id);
      if (!question) return;
      if (question.kind === 'freetext') return;
      if (!isCacheableQuestion(question.text)) return;

      // A decision the server had to override is a bug to surface, never a row
      // to persist.
      if (decision.overrides.some((o) => o !== 'answer-recanonicalised')) return;

      const data = {
        questionText: question.text.slice(0, 400),
        answer: decision.answer,
        confidence: decision.confidence,
        reason: decision.reason,
        sensitivity: decision.sensitivity,
        contextVersion,
        promptVersion: DECIDE_PROMPT_VERSION,
        expiresAt: expiryFor(decision.confidence, decision.sensitivity),
      };

      await prisma.decisionCache
        .upsert({
          where: {
            profileId_questionHash_optionsHash: {
              profileId,
              questionHash: questionHash(question.text),
              optionsHash: optionsHash(question.options),
            },
          },
          create: {
            profileId,
            questionHash: questionHash(question.text),
            optionsHash: optionsHash(question.options),
            ...data,
          },
          update: data,
        })
        .catch(() => {
          // Caching is an optimisation; never fail a fill because it did not write.
        });
    }),
  );
}

// ---------------------------------------------------------------------------

export async function decide(params: {
  client: Anthropic;
  profileId: string;
  contextVersion: number;
  profile: ProfileContext;
  rules: RuleContext[];
  questions: DecideQuestion[];
  jobTitle?: string | null;
  jobUrl?: string | null;
  jobDescription?: string | null;
}): Promise<DecideResult> {
  const stats: DecideStats = {
    cacheHits: 0,
    cacheMisses: 0,
    decideCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
    estimatedCostMicros: 0,
    parseRetried: false,
    degraded: 0,
  };

  const looked = await readCache(params.profileId, params.contextVersion, params.questions);

  const hits = looked.filter((l) => l.hit).map((l) => l.hit as DecideOutcome);
  const misses = looked.filter((l) => !l.hit).map((l) => l.question);

  stats.cacheHits = hits.length;
  stats.cacheMisses = misses.length;

  if (misses.length === 0) {
    return { ok: true, decisions: orderLike(params.questions, hits), stats };
  }

  // Built once and reused: this exact string is both what the model sees and
  // what the reconciler verifies quoted evidence against.
  const applicantBlock = buildApplicantBlock(params.profile, params.rules);
  const userMessage = buildDecideUserMessage({
    jobTitle: params.jobTitle,
    jobUrl: params.jobUrl,
    jobDescription: params.jobDescription,
    questions: misses,
  });

  const request = {
    model: env().AI_DECIDE_MODEL,
    max_tokens: DECIDE_MAX_TOKENS,
    // Two breakpoints. Block 1 is identical for every user and every page — the
    // highest-value cache prefix in the product. Block 2 is stable per profile
    // and reads hot across a burst of pages in one session. Nothing volatile
    // may appear above either.
    system: [
      { type: 'text' as const, text: DECIDE_SYSTEM_PROMPT, cache_control: { type: 'ephemeral' as const } },
      { type: 'text' as const, text: applicantBlock, cache_control: { type: 'ephemeral' as const } },
    ],
    output_config: { format: DECIDE_JSON_SCHEMA },
    messages: [{ role: 'user' as const, content: userMessage }],
  };

  let rawText = '';
  let parsed: ReturnType<typeof modelResponseSchema.safeParse> | null = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let message: Anthropic.Message;
    try {
      message =
        attempt === 0
          ? await params.client.messages.create(request)
          : await params.client.messages.create({
              ...request,
              messages: [
                { role: 'user' as const, content: userMessage },
                { role: 'assistant' as const, content: rawText.slice(0, 4000) },
                { role: 'user' as const, content: DECIDE_RETRY_NUDGE },
              ],
            });
    } catch (err) {
      return mapSdkError(err);
    }

    stats.decideCalls += 1;
    stats.inputTokens += message.usage.input_tokens;
    stats.outputTokens += message.usage.output_tokens;
    stats.cacheReadInputTokens += message.usage.cache_read_input_tokens ?? 0;
    stats.cacheCreationInputTokens += message.usage.cache_creation_input_tokens ?? 0;

    if (message.stop_reason === 'refusal') {
      return {
        ok: false,
        error: 'The model declined to answer these questions.',
        status: 502,
      };
    }

    rawText = message.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('');

    let candidate: unknown;
    try {
      candidate = JSON.parse(extractJson(rawText));
    } catch {
      candidate = null;
    }

    parsed = modelResponseSchema.safeParse(candidate);
    if (parsed.success) break;

    // Truncation is not a parse problem — retrying the same oversized page
    // would just truncate again. Degrade to Layer 3 instead.
    if (message.stop_reason === 'max_tokens') break;

    stats.parseRetried = true;
  }

  // usage.input_tokens is the UNCACHED remainder only, so the three input
  // figures are added, not double-counted.
  stats.estimatedCostMicros = Math.round(
    stats.inputTokens * COST_PER_INPUT_TOKEN_MICROS +
      stats.outputTokens * COST_PER_OUTPUT_TOKEN_MICROS +
      stats.cacheReadInputTokens * COST_PER_CACHE_READ_TOKEN_MICROS +
      stats.cacheCreationInputTokens * COST_PER_CACHE_WRITE_TOKEN_MICROS,
  );

  // Even a total parse failure returns every id — reconcile() fills the gaps
  // with low/null, so the extension never needs a partial-response branch.
  const modelDecisions = parsed?.success ? parsed.data.decisions : [];

  const reconciled = reconcile({
    questions: misses,
    decisions: modelDecisions,
    corpus: applicantBlock,
  });

  stats.degraded = reconciled.filter((d) => d.overrides.length > 0).length;

  await writeCache(params.profileId, params.contextVersion, misses, reconciled);

  const fresh: DecideOutcome[] = reconciled.map((d) => ({ ...d, source: 'ai' }));

  return { ok: true, decisions: orderLike(params.questions, [...hits, ...fresh]), stats };
}

/** Return decisions in the order the extension asked, one per question. */
function orderLike(questions: DecideQuestion[], decisions: DecideOutcome[]): DecideOutcome[] {
  const byId = new Map(decisions.map((d) => [d.id, d]));
  return questions.map(
    (q) =>
      byId.get(q.id) ?? {
        id: q.id,
        answer: null,
        confidence: 'low' as const,
        reason: 'No decision available for this question.',
        questionType: 'other' as const,
        sensitivity: 'standard' as const,
        overrides: ['absent'],
        source: 'ai' as const,
      },
  );
}

function mapSdkError(err: unknown): { ok: false; error: string; status: number } {
  if (err instanceof Anthropic.AuthenticationError) {
    return { ok: false, error: 'Your Anthropic API key was rejected. Update it in settings.', status: 400 };
  }
  if (err instanceof Anthropic.RateLimitError) {
    return { ok: false, error: 'Anthropic rate limit hit. Try again shortly.', status: 429 };
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return { ok: false, error: 'Could not reach the Anthropic API.', status: 502 };
  }
  if (err instanceof Anthropic.APIError) {
    // Never log the error object: its request body carries the profile.
    console.error('[jobfill] decide error', err.status, err.name);
    return { ok: false, error: 'The AI service returned an error.', status: 502 };
  }
  console.error('[jobfill] decide unexpected error');
  return { ok: false, error: 'Something went wrong deciding these answers.', status: 500 };
}
