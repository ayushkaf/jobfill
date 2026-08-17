/**
 * Redaction for question text before it is stored for CROSS-USER aggregation.
 *
 * Question labels are scraped from arbitrary job sites, and some career portals
 * interpolate the applicant's own details into them — "Aayush, what is your
 * expected salary?", "Confirm the number ending 4821 is yours". Any of that
 * reaching an admin-visible aggregate would defeat the entire privacy boundary,
 * so the text is scrubbed at INGESTION and the scrubbed form is what gets
 * hashed and stored.
 *
 * Raw per-user question text is unaffected: it stays where it already lives, in
 * DecisionCache, scoped to one profile and never aggregated.
 *
 * The redactor is deliberately eager. A false positive costs one question a row
 * in a product-insight panel; a false negative puts someone's phone number on a
 * dashboard.
 */

export type RedactionResult = {
  /** The scrubbed text, safe to hash and (subject to k) display. */
  text: string;
  /** True when anything was removed, or when the text still looks risky. */
  quarantined: boolean;
  /** Which detectors fired — for debugging, never displayed. */
  reasons: string[];
};

/** Order matters: email before the generic digit-run rule, so the digits in an
 *  address are not partially masked first. */
const PATTERNS: Array<[string, RegExp, string]> = [
  ['email', /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, ' [email] '],
  // +61 4xx xxx xxx, (02) 9999 9999, 0400-000-000, 555.123.4567 …
  ['phone', /(?:\+?\d[\d\s().-]{7,}\d)/g, ' [phone] '],
  // Any remaining run of 5+ digits: member numbers, licence numbers, TFNs,
  // postcodes-with-extra, "the number ending 48213".
  ['digits', /\d{5,}/g, ' [number] '],
  ['url', /https?:\/\/\S+/gi, ' [url] '],
];

/**
 * Heuristics that do not remove anything but mark the row unusable. These catch
 * personalisation the patterns cannot: a question that greets someone by name
 * has no stable shape, so the only safe response is to keep the counter and
 * drop the text.
 */
const RISKY: Array<[string, RegExp]> = [
  // "Dear Aayush," / "Hi Priya," — a greeting inside a question label.
  // The salutation is matched case-insensitively but the NAME must still be
  // capitalised, so the alternation is spelled out rather than using the `i`
  // flag, which would also let "hi there" trip it.
  ['greeting', /\b(?:[Dd]ear|[Hh]i|[Hh]ello|[Hh]ey)\s+[A-Z][a-z]{2,}/],
  // A possessive proper noun: "Aayush's availability".
  ['possessive-name', /\b[A-Z][a-z]{2,}'s\b/],
];

const MAX_TEXT = 300;

export function redactQuestionText(raw: string): RedactionResult {
  const reasons: string[] = [];
  let text = raw;

  for (const [name, pattern, replacement] of PATTERNS) {
    if (pattern.test(text)) {
      reasons.push(name);
      text = text.replace(pattern, replacement);
    }
    pattern.lastIndex = 0;
  }

  for (const [name, pattern] of RISKY) {
    if (pattern.test(raw)) reasons.push(name);
  }

  text = text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);

  // An empty or near-empty result after scrubbing means the question was mostly
  // personal data. Nothing useful survives; do not keep it.
  if (text.length < 8) reasons.push('too-short-after-redaction');

  return {
    text,
    // Quarantined rows still COUNT — the product signal is preserved — but
    // their text is never stored and never displayed at any k.
    quarantined: reasons.length > 0,
    reasons,
  };
}
