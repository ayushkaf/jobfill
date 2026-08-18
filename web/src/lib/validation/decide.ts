import { z } from 'zod';

/** Question kinds the engine can decide. */
export const QUESTION_KINDS = ['choice', 'select', 'freetext'] as const;

export const CONFIDENCES = ['high', 'medium', 'low'] as const;
export type Confidence = (typeof CONFIDENCES)[number];

/**
 * The model's own classification of what a question is really asking.
 *
 * `credential` and `eeo` are the gated types: the server forces low/null on
 * them unless quoted evidence verifies. The enum here must match the taxonomy
 * in DECIDE_SYSTEM_PROMPT exactly — with constrained decoding the model can
 * only emit values present in the wire schema, so a missing member would force
 * it to file a gated question under `other` and the gate would never see it.
 */
export const QUESTION_TYPES = [
  'credential',
  'compliance',
  'experience',
  'availability',
  'logistics',
  'motivation',
  'eeo',
  'other',
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

/** Types where an unverifiable claim must collapse to low/null. */
export const GATED_TYPES: ReadonlySet<string> = new Set(['credential', 'eeo']);

// ---------------------------------------------------------------------------
// Request (from the extension)
// ---------------------------------------------------------------------------

export const decideQuestionSchema = z.object({
  id: z.string().trim().min(1).max(120),
  text: z.string().trim().min(1).max(2000),
  kind: z.enum(QUESTION_KINDS),
  options: z.array(z.string().max(500)).max(60).default([]),
  maxLength: z.number().int().positive().max(100000).optional(),
});

export const decideRequestSchema = z.object({
  /** Resolved to a site policy server-side. See extHostSchema in ext.ts. */
  host: z.string().trim().toLowerCase().min(1, 'host is required.').max(253),
  jobTitle: z.string().trim().max(300).optional().nullable(),
  jobUrl: z.string().trim().max(2000).optional().nullable(),
  jobDescription: z.string().max(20000).optional().nullable(),
  questions: z.array(decideQuestionSchema).min(1).max(60),
  profileId: z.string().min(1).optional(),
});

export type DecideRequest = z.infer<typeof decideRequestSchema>;

// ---------------------------------------------------------------------------
// Response (from the model) — advisory input to the reconciler, not trusted
// ---------------------------------------------------------------------------

export const modelDecisionSchema = z.object({
  id: z.string(),
  // .catch keeps a junk classification non-fatal; 'other' is ungated, and the
  // gate can only ever be tightened by the server, never relaxed.
  questionType: z.enum(QUESTION_TYPES).catch('other'),
  evidence: z.string().max(4000).catch(''),
  answer: z.string().max(20000).nullable(),
  confidence: z.enum(CONFIDENCES),
  reason: z.string().max(2000).catch(''),
});

export const modelResponseSchema = z.object({
  decisions: z.array(modelDecisionSchema).max(120),
});

export type ModelDecision = z.infer<typeof modelDecisionSchema>;

// ---------------------------------------------------------------------------
// Wire schema for Anthropic structured outputs
// ---------------------------------------------------------------------------

/**
 * Static on purpose. Baking each page's option list in as a per-question enum
 * would make the schema unique per page, missing the API's ~24h schema cache
 * and paying compile latency on every call — and it still could not express
 * "free text caps at medium" or "low implies null". Verbatim enforcement lives
 * in the reconciler instead, which additionally recovers near-misses (an en-dash
 * "1–2 years" against a hyphen "1-2 years") rather than failing the generation.
 */
export const DECIDE_JSON_SCHEMA = {
  type: 'json_schema' as const,
  schema: {
    type: 'object',
    properties: {
      decisions: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            questionType: { type: 'string', enum: [...QUESTION_TYPES] },
            evidence: { type: 'string' },
            answer: { type: ['string', 'null'] },
            confidence: { type: 'string', enum: [...CONFIDENCES] },
            reason: { type: 'string' },
          },
          required: ['id', 'questionType', 'evidence', 'answer', 'confidence', 'reason'],
          additionalProperties: false,
        },
      },
    },
    required: ['decisions'],
    additionalProperties: false,
  },
};
