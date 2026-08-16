import { z } from 'zod';
import { DOCUMENT_KINDS } from '@/lib/documents/file-rules';

/**
 * Optional free-text field: trims, and turns "" into undefined so clearing a
 * box in the UI writes NULL rather than an empty string.
 */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Keep this under ${max} characters.`)
    .transform((v) => (v.length === 0 ? null : v))
    .nullable()
    .optional();

export const createProfileSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Give this profile a name.')
    .max(80, 'Keep the name under 80 characters.'),
  title: optionalText(120),
});

export const updateProfileSchema = z.object({
  name: z.string().trim().min(1, 'Give this profile a name.').max(80).optional(),
  title: optionalText(120),

  firstName: optionalText(80),
  lastName: optionalText(80),
  phone: optionalText(40),
  suburb: optionalText(80),
  postcode: optionalText(16),
  workRights: optionalText(120),
  noticePeriod: optionalText(80),
  expectedSalary: optionalText(80),

  currentRole: optionalText(160),
  skills: optionalText(4000),
  aiNotes: optionalText(4000),
  writingSample: optionalText(4000),
});

export const documentKindSchema = z.enum(DOCUMENT_KINDS);

export const documentLabelSchema = z
  .string()
  .trim()
  .min(1, 'Give this document a label.')
  .max(80, 'Keep the label under 80 characters.');

export type CreateProfileInput = z.infer<typeof createProfileSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
