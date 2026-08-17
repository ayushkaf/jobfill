import 'server-only';

import { z } from 'zod';
import { normaliseHost } from '../../../shared/host.mjs';

/**
 * Request schemas for the site endpoints.
 *
 * Zod 4 notes, both load-bearing:
 *   - a type-predicate `.refine()` does NOT narrow the inferred output, so the
 *     transform reports the issue and returns z.NEVER instead. A predicate
 *     refine leaves `host` as `string | null` and fails typecheck at every
 *     Prisma call site.
 *   - `z.strictObject`, not `.strict()` (deprecated in v4). Unknown keys are a
 *     400, never silently dropped: silent stripping is how a field like
 *     `values: [...]` gets sent for six months while being ignored.
 */

export const hostField = z
  .string()
  .trim()
  .max(269)
  .transform((raw, ctx) => {
    const h = normaliseHost(raw);
    if (!h) {
      ctx.addIssue({ code: 'custom', message: 'Not a usable https site.' });
      return z.NEVER;
    }
    return h;
  });

export const enableSiteSchema = z.strictObject({ host: hostField });
export const disableSiteSchema = z.strictObject({ host: hostField });
export const verifySiteSchema = z.strictObject({
  host: hostField,
  confirmedBlocks: z.number().int().min(0).max(500),
});

/** Attributes the client stripper is allowed to keep. Mirrored server-side. */
export const KEEP_ATTRS = [
  'id', 'class', 'name', 'type', 'role', 'for',
  'aria-label', 'aria-labelledby', 'aria-describedby', 'aria-controls',
  'aria-expanded', 'aria-required', 'aria-invalid',
  'tabindex', 'hidden', 'disabled', 'required', 'multiple',
  'rows', 'cols', 'colspan', 'rowspan',
] as const;

export const FEEDBACK_KINDS = ['missed', 'wrong_label', 'not_a_question'] as const;

/**
 * A structure tree, not HTML.
 *
 * The extension sends a parsed tree so the server never runs an HTML parser on
 * attacker-influenced bytes, and so `parse5` is not needed as a dependency.
 * Bounded on depth and node count because a recursive schema with neither is a
 * stack overflow waiting for a hostile page.
 */
export type SkeletonNode = {
  tag: string;
  attrs?: Record<string, string>;
  text?: string;
  children?: SkeletonNode[];
};

export const MAX_SKELETON_DEPTH = 25;
export const MAX_SKELETON_NODES = 400;
export const MAX_FEEDBACK_BYTES = 64 * 1024;

const nodeSchema: z.ZodType<SkeletonNode> = z.lazy(() =>
  z.strictObject({
    tag: z.string().max(40),
    attrs: z.record(z.string().max(40), z.string().max(200)).optional(),
    text: z.string().max(300).optional(),
    children: z.array(nodeSchema).max(200).optional(),
  }),
);

export const feedbackSchema = z.strictObject({
  host: hostField,
  // No .catch() on a client-supplied enum: a mismatched extension build must
  // 400 visibly, not be silently rewritten to a default.
  kind: z.enum(FEEDBACK_KINDS),
  blocks: z.array(nodeSchema).min(1).max(3),
  configMiss: z.array(z.string().max(40)).max(10).optional(),
});
