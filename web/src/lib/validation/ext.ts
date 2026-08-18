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

/**
 * The host the extension is acting on.
 *
 * REQUIRED on every endpoint that receives page content, because the server
 * resolves the per-site policy from it. The extension's service worker derives
 * this from `sender.origin` and refuses a page-supplied value outright, so a
 * content script cannot widen its own reach by claiming to run somewhere else —
 * see extension/src/background.ts. 253 is the maximum length of a DNS name.
 */
export const extHostSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, 'host is required.')
  .max(253);

export const learnSchema = z.object({
  host: extHostSchema,
  question: z.string().trim().min(3, 'Question text is too short.').max(2000),
  answer: answerSchema,
  /** Optional: defaults to the active profile. */
  profileId: z.string().min(1).optional(),
});

export const applicationLogSchema = z.object({
  host: extHostSchema,
  site: z.string().trim().min(1).max(120),
  jobTitle: z.string().trim().max(300).optional().nullable(),
  jobUrl: z.string().trim().max(2000).optional().nullable(),
  filledCount: z.number().int().min(0).max(1000).default(0),
  reviewCount: z.number().int().min(0).max(1000).default(0),
  /** Rules the extension actually applied, so timesUsed reflects reality. */
  usedRuleIds: z.array(z.string()).max(200).optional(),
  profileId: z.string().min(1).optional(),

  // Layer breakdown + AI spend. All optional so a Phase 4/5-era extension keeps
  // logging successfully against a Phase 7 server.
  layer1Count: z.number().int().min(0).max(1000).default(0),
  layer2Count: z.number().int().min(0).max(1000).default(0),
  layer3Count: z.number().int().min(0).max(1000).default(0),
  cacheHits: z.number().int().min(0).max(1000).default(0),
  cacheMisses: z.number().int().min(0).max(1000).default(0),
  decideCalls: z.number().int().min(0).max(100).default(0),
  inputTokens: z.number().int().min(0).max(10_000_000).default(0),
  outputTokens: z.number().int().min(0).max(10_000_000).default(0),
  cacheReadTokens: z.number().int().min(0).max(10_000_000).default(0),
  cacheCreationTokens: z.number().int().min(0).max(10_000_000).default(0),
  estimatedCostMicros: z.number().int().min(0).max(1_000_000_000).default(0),
});

export const draftSchema = z.object({
  host: extHostSchema,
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
