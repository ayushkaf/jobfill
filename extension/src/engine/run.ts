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
      return { block, status: 'filled', answer: existing, ruleId: null } satisfies FillOutcome;
    }

    const rule = matchRule(block.text, rules);
    if (!rule) {
      return { block, status: 'needs-you', answer: null, ruleId: null } satisfies FillOutcome;
    }

    const result = fillBlock(block, rule.answer);
    if (!result.ok) {
      // A rule matched but its answer is not a valid option here — that is a
      // question for the human, not something to approximate.
      return { block, status: 'needs-you', answer: null, ruleId: rule.id } satisfies FillOutcome;
    }

    return {
      block,
      status: 'filled',
      answer: result.applied,
      ruleId: rule.id,
    } satisfies FillOutcome;
  });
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
