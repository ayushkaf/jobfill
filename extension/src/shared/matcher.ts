/**
 * Keyword matching — a faithful port of `web/src/lib/keywords.ts`.
 *
 * These two files MUST agree. A rule learned server-side from a question is
 * only useful if the extension's matcher fires on that same question, so any
 * change to normalisation or the "longest keyword set wins" rule has to land in
 * both places. Both are pure and dependency-free to keep that easy.
 */

export function normaliseQuestion(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    // Fold dash variants to a plain hyphen BEFORE the strip below. Without
    // this, an en-dash becomes a space while a hyphen survives, so a page
    // offering "1–2 years" never matches an answer written "1-2 years" and the
    // question falls to the human for no reason.
    .replace(/[‐-―−]/g, '-')
    .replace(/[^a-z0-9'+\- ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface MatchableRule {
  id: string;
  keywords: string[];
  answer: string;
}

/**
 * Every keyword must appear. Among the rules that match, the one with the most
 * keywords wins — a 4-keyword rule is more specific than a 2-keyword rule that
 * also matched, so it is the better answer.
 */
export function matchRule<T extends MatchableRule>(question: string, rules: T[]): T | null {
  const haystack = ` ${normaliseQuestion(question)} `;
  let best: T | null = null;
  let bestCount = 0;

  for (const rule of rules) {
    const keywords = rule.keywords.map((k) => k.trim().toLowerCase()).filter(Boolean);
    if (keywords.length === 0) continue;

    const allPresent = keywords.every(
      (k) => haystack.includes(` ${k} `) || haystack.includes(k),
    );
    if (!allPresent) continue;

    if (keywords.length > bestCount) {
      best = rule;
      bestCount = keywords.length;
    }
  }

  return best;
}

/**
 * Pick the option whose text best represents `answer`.
 *
 * Radio and select answers must be an option that actually exists, so this
 * never invents a value — it returns null and the question falls to the human.
 */
export function matchOption(answer: string, options: string[]): string | null {
  const want = normaliseQuestion(answer);
  if (!want) return null;

  const normalised = options.map((o) => ({ raw: o, norm: normaliseQuestion(o) }));

  const exact = normalised.find((o) => o.norm === want);
  if (exact) return exact.raw;

  // "yes" should select "Yes, I do" but must never select "No".
  const startsWith = normalised.find((o) => o.norm.startsWith(want) || want.startsWith(o.norm));
  if (startsWith) return startsWith.raw;

  const contains = normalised.filter((o) => o.norm.includes(want) || want.includes(o.norm));
  if (contains.length === 1 && contains[0]) return contains[0].raw;

  return null;
}
