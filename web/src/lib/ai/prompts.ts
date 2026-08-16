/**
 * Every prompt the product sends to a model lives in this file, so wording can
 * be tuned in one place instead of hunted for across route handlers.
 *
 * The rule these prompts exist to enforce: JobFill answers AS the applicant,
 * using ONLY what the applicant actually told us. Inventing a certification,
 * licence, visa or year of experience is the single worst thing this product
 * could do — it would put a false claim on a real job application under the
 * user's name. Every prompt here must make that boundary explicit.
 */

export type ProfileContext = {
  name: string;
  title: string | null;
  firstName: string | null;
  lastName: string | null;
  suburb: string | null;
  postcode: string | null;
  workRights: string | null;
  noticePeriod: string | null;
  expectedSalary: string | null;
  currentRole: string | null;
  skills: string | null;
  aiNotes: string | null;
  writingSample: string | null;
};

export type RuleContext = { keywords: string[]; answer: string };

const field = (label: string, value: string | null | undefined): string =>
  value && value.trim() ? `- ${label}: ${value.trim()}` : '';

/** The applicant's facts, as a compact block the model can quote from. */
export function renderProfile(profile: ProfileContext): string {
  const lines = [
    field('Profile', profile.name),
    field('Target role', profile.title),
    field('Name', [profile.firstName, profile.lastName].filter(Boolean).join(' ') || null),
    field('Location', [profile.suburb, profile.postcode].filter(Boolean).join(' ') || null),
    field('Work rights', profile.workRights),
    field('Notice period', profile.noticePeriod),
    field('Expected salary', profile.expectedSalary),
    field('Current role', profile.currentRole),
    field('Skills', profile.skills),
    field('Other notes', profile.aiNotes),
  ].filter(Boolean);

  return lines.length > 0 ? lines.join('\n') : '(No profile details recorded.)';
}

/** Past confirmed answers are ground truth about this person. */
export function renderRules(rules: RuleContext[]): string {
  if (rules.length === 0) return '(No previously confirmed answers yet.)';
  return rules
    .slice(0, 60)
    .map((r) => `- When asked about [${r.keywords.join(', ')}] → "${r.answer}"`)
    .join('\n');
}

// ---------------------------------------------------------------------------
// Phase 5 — free-text drafting
// ---------------------------------------------------------------------------

export const DRAFT_SYSTEM_PROMPT = `You draft answers to job-application questions on behalf of an applicant, in their voice, using ONLY the facts they have given you.

ABSOLUTE RULES — these override everything else:
- NEVER invent or imply a qualification, certification, licence, visa, clearance, degree, or years of experience that is not explicitly present in the applicant's profile or their past confirmed answers.
- NEVER state a fact about the applicant that you cannot point to in the material provided.
- If the profile genuinely does not contain what the question asks for, do not guess and do not fill the gap with plausible-sounding filler. Write only what is supported, and leave the gap for the human.
- Do not claim enthusiasm for specifics you were not told (a named product, team, or value the applicant never mentioned).

STYLE:
- Write in first person, as the applicant.
- Plain, direct language. No corporate filler, no "I am writing to express my strong interest".
- Match the length the question implies: 2-4 sentences for a typical free-text box.
- If a writing sample is provided, match its register and rhythm — this should read like the applicant wrote it, not like a chatbot.
- Output ONLY the answer text. No preamble, no quotation marks, no commentary about what you did.`;

export function buildDraftPrompt(input: {
  question: string;
  profile: ProfileContext;
  rules: RuleContext[];
  jobTitle?: string | null;
}): string {
  const sections = [
    'THE APPLICANT:',
    renderProfile(input.profile),
    '',
    'ANSWERS THIS APPLICANT HAS CONFIRMED BEFORE (treat as fact about them):',
    renderRules(input.rules),
  ];

  if (input.profile.writingSample?.trim()) {
    sections.push(
      '',
      'A PARAGRAPH THE APPLICANT ACTUALLY WROTE (match this voice):',
      input.profile.writingSample.trim(),
    );
  }

  if (input.jobTitle?.trim()) {
    sections.push('', `ROLE APPLIED FOR: ${input.jobTitle.trim()}`);
  }

  sections.push(
    '',
    'QUESTION TO ANSWER:',
    input.question.trim(),
    '',
    'Write the applicant\'s answer now. Only what the material above supports.',
  );

  return sections.join('\n');
}

/** Shown next to every AI-produced answer so the user always knows the source. */
export const AI_DRAFT_NOTICE = 'AI draft — review before you submit';
