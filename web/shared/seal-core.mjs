import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * THE audit seal. One definition, imported by everything that seals or verifies.
 *
 * WHY THIS FILE LIVES IN `web/shared/` AND NOT `web/src/`
 *
 * Three very different consumers need byte-identical output:
 *
 *   - `src/lib/admin/audit.ts`, bundled by Next
 *   - `scripts/seed-admin.mjs` and `scripts/audit-reseal.mjs`, plain node with
 *     no TypeScript toolchain, run at deploy time and inside the container
 *   - the preflight check, which runs before the app is up
 *
 * `output: 'standalone'` does not carry the `src/` tree into the image, and a
 * standalone script cannot import a `.ts` module at all. Anything under `src/`
 * would therefore have to be duplicated — and duplication here has already
 * failed once in this codebase, in the worst possible way: `seed-admin.mjs`
 * hand-copied the algorithm, the two copies disagreed about an invisible
 * separator character, and every seeded audit row silently failed verification.
 * Those rows are still in the dev database and still read red, because the
 * trail is append-only and repairing them would be forgery.
 *
 * So: no TypeScript, no `server-only`, no `env()`, no zod, no Prisma. Only
 * `node:crypto`. Types live in `seal-core.d.mts`.
 *
 * WHAT THE SEAL IS FOR
 *
 * It does not prevent tampering — three other layers do that. It makes
 * tampering DETECTABLE by someone who holds the key, which the database does
 * not. An attacker with database credentials can disable the triggers and edit
 * a row; they cannot mint a seal that verifies.
 */

/**
 * Field separator for the sealed payload: U+001F, UNIT SEPARATOR.
 *
 * Built with String.fromCharCode rather than written as a literal or an escape,
 * deliberately. Written literally it is invisible and indistinguishable from
 * the empty string; written as '\\u001f' it survives most tools but not all of
 * them, and this project has now had the character silently mangled three
 * separate times in transit between an editor, a shell heredoc, and a file. A
 * charCode is the one form that cannot be corrupted by anything in the path and
 * still says exactly what it is.
 *
 * It must be a character that cannot occur in any sealed field, or two
 * different rows could produce identical payloads.
 */
export const SEAL_SEPARATOR = String.fromCharCode(0x1f);

/** Layout version of the sealed material. A re-KEY never changes this. */
export const SEAL_VERSION_V1 = 1;

/** Key id stamped on rows written before the seal key was decoupled. */
export const LEGACY_KEY_ID = 'legacy:jwt';

/** Domain-separation prefix so a key id cannot be confused with a seal. */
export const KEY_ID_DOMAIN = 'jobfill/audit-seal-key-id/v1';

/**
 * A short, non-secret fingerprint of the key that sealed a row.
 *
 * Derived from the key material rather than chosen by the operator, so it
 * cannot be mislabelled: two installs with the same key agree, and a row cannot
 * claim to be sealed by a key it was not. 64 bits is ample — this is a lookup
 * label, not a security boundary, and the key itself never appears.
 */
export function keyIdFor(secret) {
  if (!secret) throw new Error('keyIdFor: no secret supplied');
  return createHash('sha256')
    .update(KEY_ID_DOMAIN + SEAL_SEPARATOR + secret, 'utf8')
    .digest('hex')
    .slice(0, 16);
}

/**
 * The material fields, in order.
 *
 * Changing this list or its order invalidates every existing seal. Treat it
 * exactly like a key rotation: bump SEAL_VERSION and provide a migration.
 */
export function sealMaterialV1(m) {
  return [
    m.actorEmail,
    m.action,
    m.targetType,
    m.targetId ?? '',
    m.metadata ?? '',
    m.createdAtIso,
  ].join(SEAL_SEPARATOR);
}

export function computeSealV1(secret, m) {
  if (!secret) throw new Error('computeSealV1: no secret supplied');
  return createHmac('sha256', secret).update(sealMaterialV1(m), 'utf8').digest('hex');
}

/**
 * Constant-time seal comparison.
 *
 * A stored value that is not exactly 64 lowercase hex characters is simply not
 * a match. That single guard is also what handles the legacy rows whose seal
 * column literally reads 'seeded' — no special case, no allowlist.
 *
 * Note there is deliberately no try/catch around Buffer.from(stored, 'hex'):
 * Node truncates invalid hex rather than throwing, so the catch would be dead
 * code, and the regex above has already rejected anything malformed.
 */
export function sealMatchesV1(secret, m, stored) {
  if (typeof stored !== 'string' || !/^[0-9a-f]{64}$/.test(stored)) return false;
  return timingSafeEqual(
    Buffer.from(computeSealV1(secret, m), 'hex'),
    Buffer.from(stored, 'hex'),
  );
}

// Two rows in the dev database verify under `[...].join('')` — the empty-string
// separator produced by the old duplicated implementation. That is NOT a second
// scheme to support. join('') has no domain separation, so it cannot
// distinguish {actorEmail:'ab', action:'c'} from {actorEmail:'a', action:'bc'}.
// Minting fresh seals under a scheme with a known collision class would be
// forging the trail, not repairing it. Those rows stay flagged forever, and
// that is the correct outcome.

/** Normalise a Prisma AuditLog row into the shape the seal is computed over. */
export function rowToMaterial(row) {
  return {
    actorEmail: row.actorEmail,
    action: row.action,
    targetType: row.targetType,
    targetId: row.targetId ?? '',
    metadata: row.metadata ?? '',
    createdAtIso: row.createdAt.toISOString(),
  };
}

/**
 * Validate the seal-key environment.
 *
 * Lives here, not in env.ts, because the standalone scripts cannot call `env()`
 * and must apply exactly the same rules. `env.ts` calls this from a superRefine
 * so there is one implementation rather than two that drift.
 *
 * Returns problems (fatal) and warnings (loud but legal) separately: a fresh
 * install legitimately has AUDIT_SEAL_SECRET === JWT_SECRET for the first
 * minute of a migration, and refusing to boot on that would strand the operator
 * mid-upgrade with no way forward.
 */
export function inspectSealEnv(src, { production = false } = {}) {
  const problems = [];
  const warnings = [];

  const current = (src.AUDIT_SEAL_SECRET ?? '').trim();
  const previous = (src.AUDIT_SEAL_SECRET_PREVIOUS ?? '').trim() || null;
  const legacyJwt = (src.AUDIT_SEAL_SECRET_LEGACY_JWT ?? '').trim() || null;
  const jwt = (src.JWT_SECRET ?? '').trim();

  if (!current) {
    problems.push(
      'AUDIT_SEAL_SECRET is not set. UPGRADING AN EXISTING INSTALL: put your current ' +
        'JWT_SECRET in AUDIT_SEAL_SECRET_LEGACY_JWT, mint a fresh value for ' +
        'AUDIT_SEAL_SECRET, then run `npm run audit:reseal -- --apply`. See docs/DEPLOY.md.',
    );
  } else if (current.length < 32) {
    problems.push(`AUDIT_SEAL_SECRET must be at least 32 characters (got ${current.length}).`);
  }

  if (current && jwt && current === jwt) {
    const msg =
      'AUDIT_SEAL_SECRET is identical to JWT_SECRET. They exist as separate keys precisely ' +
      'so that rotating sessions during an incident does not invalidate the audit trail.';
    if (production) problems.push(msg);
    else warnings.push(msg);
  }

  for (const [name, value] of [
    ['AUDIT_SEAL_SECRET_PREVIOUS', previous],
    ['AUDIT_SEAL_SECRET_LEGACY_JWT', legacyJwt],
  ]) {
    if (value === null) continue;
    if (value.length < 32) problems.push(`${name} must be at least 32 characters.`);
    if (value === current) {
      problems.push(
        `${name} is identical to AUDIT_SEAL_SECRET. A verify-only slot holding the current ` +
          'key does nothing except suppress the rollout alarm.',
      );
    }
  }

  return { current, previous, legacyJwt, problems, warnings };
}
