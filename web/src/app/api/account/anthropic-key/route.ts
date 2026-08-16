import { z } from 'zod';
import { prisma } from '@/lib/db';
import { fail, ok, readJson, serverError } from '@/lib/http';
import { requireUserApi } from '@/lib/auth/session';
import { encryptSecret } from '@/lib/crypto';

export const runtime = 'nodejs';

const bodySchema = z.object({
  apiKey: z
    .string()
    .trim()
    .min(20, 'That does not look like an Anthropic API key.')
    .max(300)
    .refine((v) => v.startsWith('sk-ant-'), 'Anthropic keys start with "sk-ant-".'),
});

/** POST /api/account/anthropic-key — store the key, encrypted. */
export async function POST(req: Request) {
  const parsed = await readJson(req, bodySchema);
  if (!parsed.ok) return parsed.response;

  try {
    const user = await requireUserApi();
    if (!user) return fail(401, 'Please sign in.');

    await prisma.user.update({
      where: { id: user.id },
      data: { anthropicKeyEnc: encryptSecret(parsed.data.apiKey) },
    });

    // The plaintext is never echoed back, not even to the user who just sent it.
    return ok({ ok: true, configured: true });
  } catch (err) {
    return serverError('anthropic-key.save', err);
  }
}

export async function DELETE() {
  try {
    const user = await requireUserApi();
    if (!user) return fail(401, 'Please sign in.');

    await prisma.user.update({
      where: { id: user.id },
      data: { anthropicKeyEnc: null },
    });

    return ok({ ok: true, configured: false });
  } catch (err) {
    return serverError('anthropic-key.delete', err);
  }
}
