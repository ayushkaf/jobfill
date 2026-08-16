import { z } from 'zod';

/** Keywords accepted either as a list or as the comma-separated form we store. */
export const keywordsSchema = z
  .union([z.array(z.string()), z.string()])
  .transform((v) => (Array.isArray(v) ? v : v.split(',')))
  .transform((list) =>
    list
      .map((k) => k.trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 8),
  )
  .refine((list) => list.length > 0, 'Add at least one keyword.');

export const answerSchema = z
  .string()
  .trim()
  .min(1, 'An answer cannot be empty.')
  .max(5000, 'That answer is too long.');

export const createRuleSchema = z.object({
  profileId: z.string().min(1),
  keywords: keywordsSchema,
  answer: answerSchema,
});

export const updateRuleSchema = z.object({
  keywords: keywordsSchema.optional(),
  answer: answerSchema.optional(),
});

// ---------------------------------------------------------------------------
// /api/ext/*
// ---------------------------------------------------------------------------

export const learnSchema = z.object({
  question: z.string().trim().min(3, 'Question text is too short.').max(2000),
  answer: answerSchema,
  /** Optional: defaults to the active profile. */
  profileId: z.string().min(1).optional(),
});

export const applicationLogSchema = z.object({
  site: z.string().trim().min(1).max(120),
  jobTitle: z.string().trim().max(300).optional().nullable(),
  jobUrl: z.string().trim().max(2000).optional().nullable(),
  filledCount: z.number().int().min(0).max(1000).default(0),
  reviewCount: z.number().int().min(0).max(1000).default(0),
  /** Rules the extension actually applied, so timesUsed reflects reality. */
  usedRuleIds: z.array(z.string()).max(200).optional(),
  profileId: z.string().min(1).optional(),
});

export const draftSchema = z.object({
  question: z.string().trim().min(3).max(2000),
  profileId: z.string().min(1).optional(),
});

export const createTokenSchema = z.object({
  label: z
    .string()
    .trim()
    .min(1, 'Give this token a label.')
    .max(60, 'Keep the label under 60 characters.'),
});
