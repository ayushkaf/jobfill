import { z } from 'zod';

/**
 * Server-side environment contract. Parsed once, lazily, on first access so
 * that importing this module during `next build` (where a real .env may be
 * absent) does not explode at module-evaluation time.
 *
 * Never import this from a Client Component.
 */
const envSchema = z.object({
  APP_URL: z.url().default('http://localhost:3000'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

  JWT_SECRET: z
    .string()
    .min(32, 'JWT_SECRET must be at least 32 characters — generate one with crypto.randomBytes(48)'),

  ENCRYPTION_KEY: z
    .string()
    .min(1)
    .refine((v) => {
      try {
        return Buffer.from(v, 'base64').length === 32;
      } catch {
        return false;
      }
    }, 'ENCRYPTION_KEY must be 32 bytes encoded as base64'),

  STORAGE_DIR: z.string().min(1).default('./storage'),

  // Model IDs live here and nowhere else. Swapping a model is a config change,
  // not a code change — and it means an ID can never drift between call sites.
  AI_DECIDE_MODEL: z.string().min(1).default('claude-sonnet-5'),
  AI_DRAFT_MODEL: z.string().min(1).default('claude-haiku-4-5'),

  MAIL_DRIVER: z.enum(['console', 'smtp']).default('console'),
  MAIL_FROM: z.string().min(1).default('JobFill <no-reply@localhost>'),

  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true' || v === '1'),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),

  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | null = null;

export function env(): Env {
  if (cached) return cached;

  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}\n\nSee web/.env.example.`);
  }

  if (parsed.data.MAIL_DRIVER === 'smtp' && !parsed.data.SMTP_HOST) {
    throw new Error('MAIL_DRIVER=smtp requires SMTP_HOST to be set. See web/.env.example.');
  }

  cached = parsed.data;
  return cached;
}

export const isProd = () => env().NODE_ENV === 'production';
