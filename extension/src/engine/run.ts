import { matchRule } from '../shared/matcher';
import { currentValue, fillBlock } from './filler';
import type { FillOutcome, ProfileRule, QuestionBlock } from '../shared/types';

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

export function summarise(outcomes: FillOutcome[]) {
  const filled = outcomes.filter((o) => o.status === 'filled');
  const needsYou = outcomes.filter((o) => o.status !== 'filled');
  return {
    total: outcomes.length,
    filledCount: filled.length,
    reviewCount: needsYou.length,
    usedRuleIds: Array.from(
      new Set(filled.map((o) => o.ruleId).filter((id): id is string => Boolean(id))),
    ),
  };
}
