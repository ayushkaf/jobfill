import { matchRule } from '../shared/matcher';
import { currentValue, fillBlock } from './filler';
import type {
  DecideQuestionPayload,
  DecideResponse,
  FillOutcome,
  ProfileRule,
  QuestionBlock,
} from '../shared/types';

export interface RunOptions {
  /** Overwrite fields that already contain something. Off by default. */
  overwrite?: boolean;
}

/**
 * The fill pass: for each discovered question, find the best rule and apply it.
 *
 * Deliberately free of any DOM-discovery or site-specific logic — it receives
 * blocks from an adapter. That is what lets Indeed be a new adapter rather than
 * a rewrite, and lets the node test harness drive it over fixtures.
 */
export function runFill(
  blocks: QuestionBlock[],
  rules: ProfileRule[],
  options: RunOptions = {},
): FillOutcome[] {
  return blocks.map((block) => {
    const existing = currentValue(block);
    if (existing && !options.overwrite) {
      return {
        block,
        status: 'filled',
        answer: existing,
        ruleId: null,
        source: 'existing',
      } satisfies FillOutcome;
    }

    const rule = matchRule(block.text, rules);
    if (!rule) {
      return {
        block,
        status: 'needs-you',
        answer: null,
        ruleId: null,
        source: null,
      } satisfies FillOutcome;
    }

    const result = fillBlock(block, rule.answer);
    if (!result.ok) {
      // A rule matched but its answer is not a valid option here — that is a
      // question for the human, not something to approximate.
      return {
        block,
        status: 'needs-you',
        answer: null,
        ruleId: rule.id,
        source: null,
      } satisfies FillOutcome;
    }

    return {
      block,
      status: 'filled',
      answer: result.applied,
      ruleId: rule.id,
      source: 'rule',
    } satisfies FillOutcome;
  });
}

/**
 * Second pass: for free-text questions no rule answered, ask the server to
 * draft one. Drafts are marked `source: 'ai'` and never counted as confirmed —
 * prose always gets the applicant's eyes before it goes anywhere.
 */
export async function draftOpenTextAnswers(
  outcomes: FillOutcome[],
  draft: (question: string) => Promise<string | null>,
): Promise<FillOutcome[]> {
  const updated: FillOutcome[] = [];

  for (const outcome of outcomes) {
    const isOpenText = outcome.block.kind === 'textarea';
    if (outcome.status === 'filled' || !isOpenText) {
      updated.push(outcome);
      continue;
    }

    const text = await draft(outcome.block.text);
    if (!text) {
      updated.push(outcome);
      continue;
    }

    const result = fillBlock(outcome.block, text);
    updated.push(
      result.ok
        ? { ...outcome, status: 'filled', answer: result.applied, source: 'ai' }
        : outcome,
    );
  }

  return updated;
}

/** Map a discovered block to the shape /decide expects. */
function toPayload(block: QuestionBlock): DecideQuestionPayload {
  const kind: DecideQuestionPayload['kind'] =
    block.kind === 'textarea' || block.kind === 'text'
      ? 'freetext'
      : block.kind === 'select'
        ? 'select'
        : 'choice';

  const maxLength =
    (block.controls[0] as HTMLInputElement | HTMLTextAreaElement | undefined)?.maxLength ?? -1;

  return {
    id: block.id,
    text: block.text,
    kind,
    options: block.options,
    ...(maxLength > 0 ? { maxLength } : {}),
  };
}

/**
 * Layer 2: every question Layer 1 could not answer goes to the server in ONE
 * call, and the decisions come back with a confidence and a reason.
 *
 * Confidence drives what happens next, and the mapping is deliberate:
 *   high   -> fill, green   (a confirmed answer or the profile settles it)
 *   medium -> fill, BLUE    (a reasonable inference — read it before you submit)
 *   low    -> DO NOT FILL   (the profile genuinely lacks it; this is Layer 3)
 *
 * A low decision is never written to the page. That is what keeps a
 * certification the applicant does not hold from ever being asserted.
 */
export async function decideRemaining(
  outcomes: FillOutcome[],
  ask: (questions: DecideQuestionPayload[]) => Promise<DecideResponse | null>,
): Promise<{ outcomes: FillOutcome[]; usage: DecideResponse['usage'] | null }> {
  const open = outcomes.filter((o) => o.status !== 'filled');
  if (open.length === 0) return { outcomes, usage: null };

  const response = await ask(open.map((o) => toPayload(o.block)));
  if (!response) return { outcomes, usage: null };

  const byId = new Map(response.decisions.map((d) => [d.id, d]));

  const updated = outcomes.map((outcome) => {
    const decision = byId.get(outcome.block.id);
    if (!decision || outcome.status === 'filled') return outcome;

    // Low confidence means the profile does not support an answer. Leave the
    // field untouched and hand it to the human, carrying the reason across so
    // the panel can say why.
    if (decision.confidence === 'low' || decision.answer === null) {
      return {
        ...outcome,
        status: 'needs-you' as const,
        confidence: 'low' as const,
        reason: decision.reason,
        cached: decision.source === 'cache',
      };
    }

    const result = fillBlock(outcome.block, decision.answer);
    if (!result.ok) {
      // The engine picked something this page does not actually offer. Never
      // approximate — hand it over.
      return {
        ...outcome,
        status: 'needs-you' as const,
        confidence: 'low' as const,
        reason: result.reason,
        cached: false,
      };
    }

    return {
      ...outcome,
      status: 'filled' as const,
      answer: result.applied,
      source: 'ai' as const,
      confidence: decision.confidence,
      reason: decision.reason,
      cached: decision.source === 'cache',
    };
  });

  return { outcomes: updated, usage: response.usage };
}

export function summarise(outcomes: FillOutcome[]) {
  const filled = outcomes.filter((o) => o.status === 'filled');
  const needsYou = outcomes.filter((o) => o.status !== 'filled');
  return {
    total: outcomes.length,
    filledCount: filled.length,
    reviewCount: needsYou.length,
    // Which layer answered how much — the number that shows whether the
    // learning loop is working. Layer 1 should grow and layer 2 shrink.
    layer1Count: filled.filter((o) => o.source === 'rule' || o.source === 'existing').length,
    layer2Count: filled.filter((o) => o.source === 'ai').length,
    layer3Count: needsYou.length,
    usedRuleIds: Array.from(
      new Set(filled.map((o) => o.ruleId).filter((id): id is string => Boolean(id))),
    ),
  };
}
