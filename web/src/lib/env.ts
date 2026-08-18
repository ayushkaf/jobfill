import { z } from 'zod';

import { inspectSealEnv } from '../../shared/seal-core.mjs';

/**
 * Server-side environment contract. Parsed once, lazily, on first access so
 * that importing this module during `next build` (where a real .env may be
 * absent) does not explode at module-evaluation time.
 *
 * Never import this from a Client Component.
 */
/**
 * "Present but empty" means NOT SET, for optional values only.
 *
 * Docker Compose has no way to conditionally omit a variable: `${FOO:-}`
 * always passes FOO, as an empty string, when the operator left it blank. Zod's
 * `.optional()` means "may be absent" — an empty string is present and simply
 * too short, so `PROXY_TOKEN=""` failed `.min(16)` and took the whole boot
 * down with it. Health reported config:fail and the container served nothing.
 *
 * This applies ONLY to genuinely optional fields. A blank JWT_SECRET must still
 * refuse to start: "the operator left it out" and "the operator set it to
 * nothing" are the same mistake for a required secret, and both should be loud.
 */
const optional = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema);

const envSchema = z.object({
  APP_URL: z.url().default('http://localhost:3000'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

  JWT_SECRET: z
    .string()
    .min(32, 'JWT_SECRET must be at least 32 characters — generate one with crypto.randomBytes(48)'),

  /**
   * HMAC key for AuditLog row seals. Separate from JWT_SECRET on purpose.
   *
   * The two have opposite rotation profiles. A session secret should be
   * rotatable at any moment, and most urgently during an incident — which is
   * exactly the moment the audit trail has to keep verifying. While they were
   * one key, "force every user to log in again" and "make the entire audit
   * history read as tampered" were the same command.
   */
  AUDIT_SEAL_SECRET: z
    .string()
    .min(
      32,
      'AUDIT_SEAL_SECRET must be at least 32 characters. UPGRADING AN EXISTING INSTALL: ' +
        'set AUDIT_SEAL_SECRET_LEGACY_JWT to your current JWT_SECRET verbatim, mint a fresh ' +
        'value here, then run `npm run audit:reseal -- --apply`. See docs/DEPLOY.md.',
    ),

  /** Verify-only, for a key A -> key B rotation. Never used to write a seal. */
  AUDIT_SEAL_SECRET_PREVIOUS: optional(z.string().min(32).optional()),

  /** Verify-only, for the one-time migration off JWT_SECRET. Its own slot so a
   *  second rotation cannot evict it and strand the pre-migration rows. */
  AUDIT_SEAL_SECRET_LEGACY_JWT: optional(z.string().min(32).optional()),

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

  SMTP_HOST: optional(z.string().optional()),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true' || v === '1'),
  SMTP_USER: optional(z.string().optional()),
  SMTP_PASS: optional(z.string().optional()),

  /**
   * Whether a reverse proxy sits in front, and may be believed about client IP.
   *
   * An ENUM, not a hop count. Counting hops cannot distinguish "arrived through
   * nginx" from "connected straight to the app port with a forged header" —
   * see lib/net/client-ip.ts for why.
   */
  TRUST_PROXY: z.enum(['none', 'nginx']).default('none'),

  /** Shared secret nginx sends so the app can tell its traffic apart. */
  PROXY_TOKEN: optional(z.string().min(16).optional()),

  /**
   * report-only first, enforce once the reports are clean.
   *
   * Inlined into the Edge bundle at build time, so changing this needs a
   * REBUILD, not just a restart. DEPLOY.md says so; do not describe it as a
   * two-minute reversible toggle.
   */
  CSP_MODE: z.enum(['report-only', 'enforce']).default('report-only'),

  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
});

export type Env = z.infer<typeof envSchema>;

/**
 * Prefixes of the secret values shipped in `.env.example`.
 *
 * Matched by PREFIX, not equality, so a half-edited value like
 * "dev-only-insecure-secret-change-me-...-v2" is still caught.
 */
const PLACEHOLDER_SECRET_PREFIXES = [
  'dev-only-insecure',
  // base64 of "dev-only-insecure-key-change-me!" — the example ENCRYPTION_KEY.
  'ZGV2LW9ubHktaW5zZWN1cmU',
] as const;

const isPlaceholderSecret = (value: string): boolean =>
  PLACEHOLDER_SECRET_PREFIXES.some((prefix) => value.startsWith(prefix));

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

  if (parsed.data.TRUST_PROXY === 'nginx' && !parsed.data.PROXY_TOKEN) {
    throw new Error(
      'TRUST_PROXY=nginx requires PROXY_TOKEN. Without it the app cannot tell proxied ' +
        'traffic from a direct connection, and every client IP it records or rate-limits ' +
        'on would be attacker-controlled.',
    );
  }

  /**
   * Refuse to boot in production on the example secrets.
   *
   * Every schema check above passes them happily — they are a valid 61-character
   * string and a correctly-encoded 32-byte key. That is precisely the hazard:
   * `.env.example` is a PUBLIC file, so anyone who copies it, edits DATABASE_URL
   * and deploys is running on published keys. JWT_SECRET is simultaneously the
   * session signing key, the OTP pepper and the mail-throttle HMAC key, so a
   * reader of this repository could mint a session for any account on such a
   * deployment. Length validation cannot catch this; only an explicit refusal can.
   */
  if (parsed.data.NODE_ENV === 'production') {
    const stillExample = (
      [
        ['JWT_SECRET', parsed.data.JWT_SECRET],
        ['AUDIT_SEAL_SECRET', parsed.data.AUDIT_SEAL_SECRET],
        ['ENCRYPTION_KEY', parsed.data.ENCRYPTION_KEY],
      ] as ReadonlyArray<readonly [string, string]>
    )
      .filter(([, value]) => isPlaceholderSecret(value))
      .map(([name]) => name);

    if (stillExample.length > 0) {
      throw new Error(
        [
          `Refusing to start in production: ${stillExample.join(', ')} still hold the`,
          `value from .env.example, which is published in this repository and is`,
          `therefore public knowledge. Generate real values:`,
          ``,
          `  JWT_SECRET / AUDIT_SEAL_SECRET:`,
          `    node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`,
          ``,
          `  ENCRYPTION_KEY:`,
          `    node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`,
        ].join('\n'),
      );
    }
  }

  if (parsed.data.MAIL_DRIVER === 'smtp' && !parsed.data.SMTP_HOST) {
    throw new Error('MAIL_DRIVER=smtp requires SMTP_HOST to be set. See web/.env.example.');
  }

  // One implementation of the seal-key rules, shared with the standalone
  // scripts that cannot call env() at all.
  const sealEnv = inspectSealEnv(process.env, {
    production: parsed.data.NODE_ENV === 'production',
  });
  if (sealEnv.problems.length > 0) {
    const details = sealEnv.problems.map((p) => `  - ${p}`).join('\n');
    throw new Error(`Invalid audit seal configuration:\n${details}`);
  }
  for (const warning of sealEnv.warnings) {
    console.warn(`[jobfill] ${warning}`);
  }

  cached = parsed.data;
  return cached;
}

export const isProd = () => env().NODE_ENV === 'production';
