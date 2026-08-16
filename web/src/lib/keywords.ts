/**
 * Question-text normalisation and keyword extraction.
 *
 * This module is deliberately dependency-free and pure so the extension can
 * ship a byte-identical copy of the matching logic (Phase 4). If matching ever
 * diverges between client and server, rules stop firing on the exact questions
 * they were learned from — so keep this file portable.
 */

/** Words too common to distinguish one screening question from another. */
const STOPWORDS = new Set([
  'a', 'about', 'above', 'after', 'again', 'all', 'am', 'an', 'and', 'any', 'are', 'as', 'at',
  'be', 'because', 'been', 'before', 'being', 'below', 'between', 'both', 'but', 'by',
  'can', 'did', 'do', 'does', 'doing', 'down', 'during',
  'each', 'few', 'for', 'from', 'further',
  'had', 'has', 'have', 'having', 'he', 'her', 'here', 'hers', 'herself', 'him', 'himself', 'his',
  'how', 'however',
  'i', 'if', 'in', 'into', 'is', 'it', 'its', 'itself',
  'just', 'me', 'more', 'most', 'my', 'myself',
  'no', 'nor', 'not', 'now',
  'of', 'off', 'on', 'once', 'only', 'or', 'other', 'ought', 'our', 'ours', 'ourselves', 'out',
  'over', 'own',
  'please', 'same', 'she', 'should', 'so', 'some', 'such',
  'than', 'that', 'the', 'their', 'theirs', 'them', 'themselves', 'then', 'there', 'these', 'they',
  'this', 'those', 'through', 'to', 'too',
  'under', 'until', 'up', 'us',
  'very', 'was', 'we', 'were', 'what', 'when', 'where', 'which', 'while', 'who', 'whom', 'why',
  'will', 'with', 'would',
  'you', 'your', 'yours', 'yourself', 'yourselves',
  // Screening-question boilerplate that appears in almost every question.
  'question', 'questions', 'answer', 'application', 'applying', 'applicant', 'role', 'position',
  'job', 'work', 'working', 'company', 'organisation', 'organization', 'employer', 'candidate',
  'select', 'choose', 'provide', 'describe', 'tell', 'us',
]);

/** Lowercase, strip punctuation, collapse whitespace. */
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

function tokenise(text: string): string[] {
  return normaliseQuestion(text)
    .split(' ')
    .map((w) => w.replace(/^['-]+|['-]+$/g, ''))
    .filter(Boolean);
}

/**
 * Pick 2–4 distinctive words to key a learned rule on.
 *
 * Rarer words carry more signal, so we rank by length as a cheap proxy for
 * specificity ("licence" beats "have") while keeping the words in their
 * original order, which makes the stored rule readable to a human.
 */
export function extractKeywords(question: string, max = 4, min = 2): string[] {
  const tokens = tokenise(question);
  if (tokens.length === 0) return [];

  const meaningful = tokens.filter((w) => w.length > 2 && !STOPWORDS.has(w));
  const pool = meaningful.length >= min ? meaningful : tokens.filter((w) => w.length > 1);

  // De-duplicate, preserving first appearance.
  const seen = new Set<string>();
  const unique = pool.filter((w) => (seen.has(w) ? false : (seen.add(w), true)));

  if (unique.length <= max) return unique;

  const ranked = [...unique]
    .sort((a, b) => b.length - a.length || unique.indexOf(a) - unique.indexOf(b))
    .slice(0, max);

  return unique.filter((w) => ranked.includes(w));
}

export const serialiseKeywords = (keywords: string[]): string => keywords.join(',');

export const parseKeywords = (stored: string): string[] =>
  stored
    .split(',')
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);

export type MatchableRule = { id: string; keywords: string; answer: string };

/**
 * Find the best rule for a question: every keyword must appear, and the rule
 * with the most keywords wins — a 4-word rule is more specific than the 2-word
 * one that also matched, so it is the better answer.
 */
export function matchRule<T extends MatchableRule>(question: string, rules: T[]): T | null {
  const haystack = ` ${normaliseQuestion(question)} `;
  let best: T | null = null;
  let bestCount = 0;

  for (const rule of rules) {
    const keywords = parseKeywords(rule.keywords);
    if (keywords.length === 0) continue;

    const allPresent = keywords.every((k) => haystack.includes(` ${k} `) || haystack.includes(k));
    if (!allPresent) continue;

    if (keywords.length > bestCount) {
      best = rule;
      bestCount = keywords.length;
    }
  }

  return best;
}
