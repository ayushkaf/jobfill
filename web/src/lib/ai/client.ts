import 'server-only';

import Anthropic from '@anthropic-ai/sdk';
import { prisma } from '@/lib/db';
import { decryptSecret } from '@/lib/crypto';
import { env } from '@/lib/env';

/**
 * The Anthropic key belongs to the user and lives encrypted in their row. It is
 * decrypted here, used, and dropped — it is never sent to the browser, never
 * given to the extension, and never logged.
 */

/** Model IDs come from env only — see AI_DRAFT_MODEL / AI_DECIDE_MODEL. */
export const draftModel = () => env().AI_DRAFT_MODEL;
export const decideModel = () => env().AI_DECIDE_MODEL;

/** Generous ceiling for a few sentences — non-streaming, so well under timeout. */
const DRAFT_MAX_TOKENS = 1024;

export type AiKeyState =
  | { ok: true; client: Anthropic }
  | { ok: false; reason: 'missing' | 'unreadable' };

export async function anthropicFor(userId: string): Promise<AiKeyState> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { anthropicKeyEnc: true },
  });

  if (!user?.anthropicKeyEnc) return { ok: false, reason: 'missing' };

  const apiKey = decryptSecret(user.anthropicKeyEnc);
  // Null means the stored ciphertext no longer decrypts — almost always a
  // rotated ENCRYPTION_KEY. Report it distinctly so the user is told to
  // re-enter the key rather than shown a generic failure.
  if (!apiKey) return { ok: false, reason: 'unreadable' };

  return { ok: true, client: new Anthropic({ apiKey }) };
}

export type DraftResult =
  | { ok: true; text: string; inputTokens: number; outputTokens: number }
  | { ok: false; error: string; status: number };

/** One-shot completion returning plain text. */
export async function completeText(params: {
  client: Anthropic;
  system: string;
  prompt: string;
}): Promise<DraftResult> {
  try {
    const message = await params.client.messages.create({
      model: draftModel(),
      max_tokens: DRAFT_MAX_TOKENS,
      system: params.system,
      messages: [{ role: 'user', content: params.prompt }],
    });

    const text = message.content
      .filter((block): block is Anthropic.TextBlock => block.type === 'text')
      .map((block) => block.text)
      .join('')
      .trim();

    if (!text) {
      return { ok: false, error: 'The model returned an empty answer.', status: 502 };
    }

    return {
      ok: true,
      text,
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
    };
  } catch (err) {
    // Map the SDK's typed errors to something the extension can show a human.
    if (err instanceof Anthropic.AuthenticationError) {
      return { ok: false, error: 'Your Anthropic API key was rejected. Update it in settings.', status: 400 };
    }
    if (err instanceof Anthropic.RateLimitError) {
      return { ok: false, error: 'Anthropic rate limit hit. Try again shortly.', status: 429 };
    }
    if (err instanceof Anthropic.APIConnectionError) {
      return { ok: false, error: 'Could not reach the Anthropic API.', status: 502 };
    }
    if (err instanceof Anthropic.APIError) {
      // Deliberately not logging `err` wholesale — request bodies carry profile text.
      console.error('[jobfill] anthropic error', err.status, err.name);
      return { ok: false, error: 'The AI service returned an error.', status: 502 };
    }

    console.error('[jobfill] anthropic unexpected error');
    return { ok: false, error: 'Something went wrong drafting that answer.', status: 500 };
  }
}
