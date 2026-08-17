import 'server-only';

import { env } from '@/lib/env';
import {
  LEGACY_KEY_ID,
  SEAL_VERSION_V1,
  computeSealV1,
  keyIdFor,
  sealMatchesV1,
} from '../../../shared/seal-core.mjs';
import type { SealMaterialV1 } from '../../../shared/seal-core.mjs';

/**
 * Server-side seal policy: which keys exist, and what a row's seal means.
 *
 * The cryptography is in `shared/seal-core.mjs`, which is deliberately
 * dependency-free so the standalone scripts share it byte for byte. This file
 * is the part that needs `env()` and therefore cannot be shared.
 */

export type SealStatus = 'valid' | 'invalid' | 'unknown-key' | 'needs-migration';

export type SealKeyRing = {
  current: { id: string; secret: string };
  /** id -> secret. Verify only; never used to write. */
  verify: ReadonlyMap<string, string>;
  /** True while any verify-only slot is set: a declared rotation window. */
  rolloutOpen: boolean;
};

export function sealKeyRing(): SealKeyRing {
  const cfg = env();
  const current = { id: keyIdFor(cfg.AUDIT_SEAL_SECRET), secret: cfg.AUDIT_SEAL_SECRET };

  const verify = new Map<string, string>();
  if (cfg.AUDIT_SEAL_SECRET_PREVIOUS) {
    verify.set(keyIdFor(cfg.AUDIT_SEAL_SECRET_PREVIOUS), cfg.AUDIT_SEAL_SECRET_PREVIOUS);
  }
  // The legacy slot maps to the FIXED legacy id, not to keyIdFor(...): rows
  // written before the split predate key ids entirely and all carry
  // 'legacy:jwt'. Giving it its own slot (rather than reusing PREVIOUS) is what
  // stops a later A->B rotation from evicting it and stranding that history.
  if (cfg.AUDIT_SEAL_SECRET_LEGACY_JWT) {
    verify.set(LEGACY_KEY_ID, cfg.AUDIT_SEAL_SECRET_LEGACY_JWT);
  }

  return { current, verify, rolloutOpen: verify.size > 0 };
}

/** Seal a row for writing. Always with the CURRENT key. */
export function sealRow(material: SealMaterialV1): {
  seal: string;
  sealKeyId: string;
  sealVersion: number;
} {
  const ring = sealKeyRing();
  return {
    seal: computeSealV1(ring.current.secret, material),
    sealKeyId: ring.current.id,
    sealVersion: SEAL_VERSION_V1,
  };
}

/**
 * Classify one row.
 *
 * Pure: the key ring is a parameter and is never read from `env()` inside.
 * `env()` memoises into a module-level binding with no reset, so a function
 * that reached for it directly could not be tested across a rotation in a
 * single process — and `scripts/audit-reseal.mjs` cannot call it at all.
 *
 * The fourth status, 'needs-migration', is not decoration. Without it, an
 * operator who sets AUDIT_SEAL_SECRET and forgets AUDIT_SEAL_SECRET_LEGACY_JWT
 * boots fine and then sees their ENTIRE audit history rendered as
 * "modified outside the application". That teaches them to dismiss red on day
 * one, which destroys the only control the seal provides.
 */
export function verifySealedRow(
  ring: SealKeyRing,
  backfillComplete: boolean,
  row: SealMaterialV1 & { seal: string; sealKeyId: string; sealVersion: number },
): SealStatus {
  if (row.sealVersion !== SEAL_VERSION_V1) return 'unknown-key';

  if (row.sealKeyId === ring.current.id) {
    return sealMatchesV1(ring.current.secret, row, row.seal) ? 'valid' : 'invalid';
  }

  const secret = ring.verify.get(row.sealKeyId);
  if (secret !== undefined) {
    return sealMatchesV1(secret, row, row.seal) ? 'valid' : 'invalid';
  }

  if (row.sealKeyId === LEGACY_KEY_ID) {
    // Before the backfill, an unmigrated row is expected, not suspicious.
    // After it, a row still on the legacy key is one the backfill DECLINED to
    // re-seal — i.e. one that did not verify — and it reads red forever.
    return backfillComplete ? 'invalid' : 'needs-migration';
  }

  return 'unknown-key';
}
