import 'server-only';

import { canonOption } from '@/lib/ai/cache-key';
import type { DecideQuestion } from '@/lib/ai/prompts';
import {
  GATED_TYPES,
  type Confidence,
  type ModelDecision,
  type QuestionType,
} from '@/lib/validation/decide';

/**
 * The trust boundary.
 *
 * Everything the model returns is ADVISORY. Nothing it says can raise its own
 * confidence, select a string the server did not send, or unlock a compliance
 * answer. Every rule the JSON schema cannot express — and the supported schema
 * subset has no cross-field or cross-item constraints — is enforced here.
 *
 * The output contract is absolute: every id the extension sent comes back
 * exactly once. Anything degraded comes back as {answer: null, confidence:
 * 'low'}, so the extension never needs a partial-response branch.
 */

export type ReconciledDecision = {
  id: string;
  answer: string | null;
  confidence: Confidence;
  reason: string;
  questionType: QuestionType;
  sensitivity: 'standard' | 'credential';
  /** Why the server overrode the model, if it did. Never sent to the extension. */
  overrides: string[];
};

const MAX_REASON = 200;

const tidyReason = (raw: string): string =>
  raw.replace(/\s+/g, ' ').trim().slice(0, MAX_REASON);

/**
 * Loose normalisation for verifying a quoted evidence span against the corpus.
 * Deliberately forgiving about whitespace and quote style — the model retyping
 * a rule line with a straight apostrophe should still verify.
 */
const forCorpus = (s: string): string =>
  s
    .normalize('NFKC')
    .replace(/[‘’‛′`]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/** Evidence counts as verified when it actually appears in what we sent. */
function evidenceVerifies(evidence: string, corpus: string): boolean {
  const needle = forCorpus(evidence);
  // Very short spans ("Yes") are not evidence of anything.
  if (needle.length < 8) return false;
  return corpus.includes(needle);
}

/**
 * Re-select the model's answer BY IDENTITY from the server's own option array.
 *
 * Exact match first, then canonical match — the latter recovers an en-dash
 * "1–2 years" against the page's hyphen "1-2 years" without ever letting a
 * paraphrase through, because the value returned is always the page's own
 * bytes. No match means the model invented a string, which is a hard fail.
 */
function reselect(answer: string, options: string[]): string | null {
  for (const option of options) if (option === answer) return option;
  const want = canonOption(answer);
  for (const option of options) if (canonOption(option) === want) return option;
  return null;
}

export function reconcile(params: {
  questions: DecideQuestion[];
  decisions: ModelDecision[];
  /** The exact applicant block sent to the model, for evidence verification. */
  corpus: string;
}): ReconciledDecision[] {
  const corpus = forCorpus(params.corpus);

  // First occurrence of each id wins; later duplicates are discarded.
  const byId = new Map<string, ModelDecision>();
  for (const decision of params.decisions) {
    if (!byId.has(decision.id)) byId.set(decision.id, decision);
  }

  return params.questions.map((question) => {
    const raw = byId.get(question.id);
    const overrides: string[] = [];

    // The model dropped this question entirely — hand it to the human.
    if (!raw) {
      return {
        id: question.id,
        answer: null,
        confidence: 'low',
        reason: 'No decision returned for this question.',
        questionType: 'other',
        sensitivity: 'standard',
        overrides: ['missing-from-response'],
      } satisfies ReconciledDecision;
    }

    let answer = raw.answer;
    let confidence: Confidence = raw.confidence;
    const questionType = raw.questionType;

    // --- 1. Verbatim option selection -------------------------------------
    // For anything with a fixed option set the answer must BE one of the
    // options. A paraphrase is discarded, not approximated.
    if (question.kind !== 'freetext' && answer !== null) {
      const exact = reselect(answer, question.options);
      if (exact === null) {
        overrides.push('answer-not-in-options');
        answer = null;
        confidence = 'low';
      } else {
        if (exact !== answer) overrides.push('answer-recanonicalised');
        answer = exact;
      }
    }

    // --- 2. Free text is capped at medium, always -------------------------
    // Prose always gets the applicant's eyes; there is no such thing as a
    // high-confidence machine-written paragraph here.
    if (question.kind === 'freetext') {
      if (confidence === 'high') {
        overrides.push('freetext-capped-to-medium');
        confidence = 'medium';
      }
      if (answer !== null && question.maxLength && answer.length > question.maxLength) {
        overrides.push('freetext-clamped-to-maxlength');
        answer = answer.slice(0, question.maxLength);
      }
    }

    // --- 3. The compliance gate -------------------------------------------
    // A credential / EEO question may only be answered when the model quoted
    // evidence that genuinely appears in the material we sent. This is the
    // server-side backstop for the single most important rule in the product:
    // never assert a licence, certificate, visa or clearance the profile does
    // not name. The model's classification can only TIGHTEN the gate — it is
    // never consulted to open one.
    const gated = GATED_TYPES.has(questionType);
    const verified = evidenceVerifies(raw.evidence, corpus);

    if (gated && answer !== null && !verified) {
      overrides.push('compliance-gate-unverified-evidence');
      answer = null;
      confidence = 'low';
    }

    // --- 4. Unverifiable evidence cannot support high confidence ----------
    if (confidence === 'high' && !verified) {
      overrides.push('high-demoted-unverified-evidence');
      confidence = 'medium';
    }

    // --- 5. low <-> null are the same statement ---------------------------
    if (confidence === 'low' && answer !== null) {
      overrides.push('low-forces-null');
      answer = null;
    }
    if (answer === null && confidence !== 'low') {
      overrides.push('null-forces-low');
      confidence = 'low';
    }

    // Empty string is not an answer.
    if (answer !== null && answer.trim() === '') {
      overrides.push('empty-answer-discarded');
      answer = null;
      confidence = 'low';
    }

    return {
      id: question.id,
      answer,
      confidence,
      reason:
        tidyReason(raw.reason) ||
        (answer === null ? 'Your profile does not cover this one.' : 'Answered from your profile.'),
      questionType,
      sensitivity: questionType === 'credential' ? 'credential' : 'standard',
      overrides,
    } satisfies ReconciledDecision;
  });
}

/**
 * Strip markdown fences and surrounding prose from a model reply.
 *
 * Structured outputs make this near-dead, but it costs nothing and covers the
 * case where the feature is unavailable on a swapped-in model.
 */
export function extractJson(raw: string): string {
  let s = raw.trim();

  const fence = /^```(?:json)?\s*\n([\s\S]*?)\n?```$/;
  const fenced = fence.exec(s);
  if (fenced?.[1]) s = fenced[1].trim();

  // Take the outermost brace pair. Checked unconditionally rather than only
  // when the string fails to start with "{": a reply that opens with the JSON
  // and then adds "Hope that helps!" starts with "{" but still needs trimming.
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start !== -1 && end > start) s = s.slice(start, end + 1);

  return s;
}
