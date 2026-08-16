import 'server-only';

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { env } from '@/lib/env';

/**
 * AES-256-GCM for secrets we must be able to read back — currently only the
 * user's Anthropic API key.
 *
 * GCM rather than CBC because it authenticates as well as encrypts: a tampered
 * ciphertext fails to decrypt instead of silently yielding garbage that we
 * would then post to a third-party API.
 *
 * Stored format: v1.<iv>.<authTag>.<ciphertext>, all base64url. The version
 * prefix means a future key rotation or algorithm change can be detected rather
 * than guessed at.
 */
const VERSION = 'v1';
const IV_BYTES = 12; // 96 bits, the GCM standard

function key(): Buffer {
  const raw = Buffer.from(env().ENCRYPTION_KEY, 'base64');
  if (raw.length !== 32) {
    throw new Error('ENCRYPTION_KEY must decode to exactly 32 bytes.');
  }
  return raw;
}

export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);

  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [VERSION, iv.toString('base64url'), tag.toString('base64url'), ciphertext.toString('base64url')].join('.');
}

export function decryptSecret(stored: string): string | null {
  const parts = stored.split('.');
  if (parts.length !== 4 || parts[0] !== VERSION) return null;

  const [, ivPart, tagPart, dataPart] = parts;
  if (!ivPart || !tagPart || !dataPart) return null;

  try {
    const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(ivPart, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagPart, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(dataPart, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    // Wrong key, tampered ciphertext, or corrupt record — all equally unusable.
    return null;
  }
}

/** Safe to show in the UI: reveals the key exists without revealing the key. */
export function maskSecret(plaintext: string): string {
  if (plaintext.length <= 8) return '••••';
  return `${plaintext.slice(0, 7)}…${plaintext.slice(-4)}`;
}
