# JobFill Phase 6 — Normative Implementation Plan

## Resolution ledger

> This document is the normative plan that resolves `PHASE-6-ATTACKS.md`, an
> adversarial security review of this codebase. It is published with the status
> of every step, so it reads as a record of work done rather than as a list of
> intentions or of live weaknesses. Status verified against the code at commit
> `e9fd035` (2026-08-18), the head of `master` at publication.

Two things to read first:

- **This file carries no severity-marked findings of its own.** The findings
  live in `PHASE-6-ATTACKS.md` and are tabulated at the top of that file. What
  follows is a status per step, and then the places where this plan states a
  control the code does not actually have — those are listed rather than buried,
  because a plan that describes a mitigation nobody implemented is exactly the
  failure this ledger exists to prevent.
- **The "Environment facts" block immediately below is a snapshot from
  2026-08-17, before implementation.** Four of its bullets were closed by this
  plan: `migration_lock.toml` is now committed, `.pg-local/` is ignored,
  `next.config.mjs` uses `fileURLToPath`, and `web/shared/` exists. Read it as
  history, not as current state. `docker` is still not installed here, which is
  the one fact that still holds and still matters — see Step 13.

**Legend** — ✅ Shipped. ◻️ Shipped in a different shape (the plan's mechanism was
replaced by a simpler one that meets the same requirement). ⚠️ Partly shipped or
not shipped. Rows cite the file that carries the work.

| Step | What it covers | Status | Where |
|---|---|---|---|
| 0 | Decouple the audit seal key from the session key | ✅ Shipped | `web/shared/seal-core.mjs`; `web/src/lib/env.ts:45-59`; `web/src/lib/admin/seal.ts` |
| 0.0 | Pre-work: migration lock, `.gitignore`, `.gitattributes`, tracing root, `web/shared/` | ✅ Shipped | `web/prisma/migrations/migration_lock.toml`; `.gitignore`; `.gitattributes`; `web/next.config.mjs:11` |
| 1 | Schema plus migrations 2 and 3 | ✅ Shipped | `web/prisma/migrations/2_audit_seal_key/`, `3_audit_log_seal_rewrite/` |
| 1.5 | Layer-4 repo scan extension | ⚠️ Not shipped | no such scan in `web/test/`; the risk is structurally contained by a single writer, `web/src/lib/admin/audit.ts:136-160` |
| 2 | Rewrite `db-invariants.mjs`: no splitter, self-created probe, asserted errors | ✅ Shipped | `web/scripts/db-invariants.mjs:46-47`, `:59-99`, `:152-188` |
| 2.6 | `postdb:push` hook so a SQLite rebuild cannot leave layer 3 absent | ⚠️ Not shipped | `web/package.json` has no such hook — development machines only |
| 3 | `audit-reseal.mjs`: dry run by default, CAS writes, attestation row | ✅ Shipped | `web/scripts/audit-reseal.mjs:118-127`, `:271-297` |
| 4 | Read path and admin UI: four statuses, whole-table census | ✅ Shipped | `web/src/lib/admin/seal.ts:78-98`; `web/src/lib/admin/audit.ts:210-278`, `:364-366` |
| 5.1 | `inspectEnv` / `formatEnvReport` | ⚠️ Not shipped | `web/src/lib/env.ts` still exposes `env()` only |
| 5.2 | Eager boot check in `instrumentation.ts` that exits | ⚠️ Not shipped | no `src/instrumentation.ts`, no `src/lib/boot.ts`; a failing configuration surfaces as `config: fail` → 503 at `web/src/app/api/health/route.ts:99-114` |
| 5.3 | The production ruleset | ⚠️ Partly shipped | shipped: published-placeholder refusal, proxy-token requirement, SMTP host requirement, seal-key rules — `web/src/lib/env.ts:145-204`. Not shipped: the `APP_URL` scheme rule, the absolute-`STORAGE_DIR` rule, the secret-weakness rules, and `requireTLS` in `smtp-driver.ts` |
| 5.4 | Preflight — Layer 0 | ⚠️ Not shipped | no `scripts/emit-preflight.mjs` and no `preflight.mjs` in the image |
| 5.5 | `web/scripts/_env.mjs` shared loader | ⚠️ Not shipped | each script still carries its own `.env` reader |
| 6 | `/api/health` — closed vocabulary, coalesced probes, config check | ✅ Shipped | `web/src/app/api/health/route.ts` |
| 7 | Client IP, cookies, CSP, security headers | ✅ Shipped | `web/src/lib/net/client-ip.ts`; `web/src/lib/auth/session.ts:50`; `web/src/middleware.ts:48`, `:74-79`; `web/next.config.mjs:24-41` |
| 8 | Dockerfile and compose | ◻️ Shipped in a different shape | one app container with a migrate-then-verify entrypoint, no `migrator` service — `Dockerfile`; `docker-compose.yml`; `deploy/entrypoint.sh` |
| 9 | nginx | ⚠️ Partly shipped | shipped: `Host`, `X-Real-IP`, the proxy token, HSTS, the health location, a body-size cap — `docs/DEPLOY.md` §7. Not shipped: `limit_req` and the dedicated AI zone (item 3), the shared header snippet (4), the CORS fallback map (6), the per-location upload limit (7), the AI timeout budget (8), the runner exemption (10), the ACME location (12) |
| 10 | Postgres parity — the acceptance backbone | ⚠️ Not shipped as code | no `scripts/parity.sh` and no `web/scripts/db-parity.mjs`; what did land is the per-connection UTC pin (`web/scripts/db-invariants.mjs:50-56`) and the Docker-free engine (`web/scripts/pg-local.mjs`). 10.4's transaction hardening was not applied — `web/test/admin.test.mjs:39-50` |
| 11 | `docs/DEPLOY.md` rewrite | ✅ Shipped | `docs/DEPLOY.md` §1–§12, hard constraints last. One specified sentence is missing — see the list below |
| 12 | Acceptance runbook | ⚠️ Partly runnable | steps 36–44 need Linux and Docker (Step 13). Several of steps 1–35 name artefacts that were not built — see the list below |
| 13 | What cannot be verified on this machine | ✅ Still accurate | `docker` is still absent here; every Docker and nginx status in both Phase 6 documents is a file-level reading, not an observation of a running system |
| 14.3 | Seal material does not cover `targetLabel`, `ip`, `actorRole` | ⚠️ Open — deferred to `sealVersion: 2` | confirmed live: `web/shared/seal-core.mjs:82-91` seals six fields; `web/src/app/(admin)/admin/audit/page.tsx:52` renders `targetLabel`. Insider access is a precondition. Tracked privately |
| 14.1, 14.2, 14.4, 14.5, 14.6 | Findings declined, with reasoning | ◻️ Declined, reasoning stands | Step 14 below. 14.2's compensating control is the one that did not ship — see 1.5 above |

### Stated here, not present in the code

Listed plainly rather than left for a reader to discover. None of these is a
remote hole; all are places where this document promises more than the
repository delivers, which is its own kind of defect.

1. **Step 5.3's `requireTLS` line and most of the production ruleset.**
   `web/src/lib/mailer/smtp-driver.ts` sets `secure` and nothing else, and the
   `SMTP_REQUIRE_TLS` variable the rules refer to does not exist.
2. **Step 5.3's closing paragraph** requires the compose example to match
   `web/.env.example` on the mail settings. It does not:
   `deploy/env.compose.example:37-38` still ships `SMTP_PORT=587` with
   `SMTP_SECURE=true`, the exact contradiction that paragraph exists to prevent.
3. **Step 1.5's repo scan** — the compensating control cited when Step 14.2
   declines a required `sealKeyId` — was never written.
4. **Step 10.1's DEPLOY.md sentence** about never editing an applied migration
   is not in `docs/DEPLOY.md` §3.
5. **Step 12 names four artefacts that do not exist**: `npm run audit:status`,
   `web/scripts/db-parity.mjs`, `preflight.mjs`, and the
   `--accept-unverifiable` flag. The runbook cannot be executed verbatim; the
   equivalent checks today are the `audit-reseal` dry run and
   `node scripts/db-invariants.mjs`.
6. **Application-layer rate limiting arrived after this plan** and is not
   described in it: `web/src/lib/net/rate-limit.ts`, wired into
   `/api/auth/{login,resend,verify}`. It covers part of what Step 9 item 3
   assigns to nginx; the nginx half, and `/api/ext/*`, remain open.

---

**Status of this document:** this supersedes the five area designs. Where an attack pass proved a design claim false, the corrected fact is used below and the original claim is not repeated. Steps are ordered by dependency; do them in order. Every step ends in an observable check.

**Environment facts verified on this machine (2026-08-17):**

- `docker` is **not installed** (`docker: command not found`). Nothing Docker-shaped can be executed here. See §13.
- `web/prisma/migrations/migration_lock.toml` now exists with `provider = "postgresql"` but is **untracked** (`?? web/prisma/migrations/migration_lock.toml`). One `git clean -fd` deletes it.
- `web/scripts/pg-local.mjs` exists (embedded PostgreSQL 17.10, port 55432, no Docker). This is the fallback proof engine for everything in §10.
- `web/test/admin.test.mjs:36-68` **already has a Postgres branch** in `withoutAuditTriggers` using `ALTER TABLE "AuditLog" DISABLE TRIGGER USER`. The parity design's §4.1 blocker is already fixed; only the crash-window hardening remains (Step 10.4).
- `web/.pg-local/` (a live Postgres cluster with real dev data) is untracked and **not in `.gitignore`**.
- `web/prisma/schema.prisma` is modified in the working tree (provider flipped). `web/package.json` and `web/test/admin.test.mjs` are also modified.
- `next.config.mjs:6` — `outputFileTracingRoot: new URL('..', import.meta.url).pathname` → `/D:/OneDrive/Desktop/AUTO%20JOB%20APPLY/` on this box.

---

## Step 0 — Decouple the audit seal key

Prerequisite for everything below. Nothing else in this plan may be started until Step 0's gate passes.

### 0.0 Pre-work (do these first; they are two commits and ten minutes)

1. `git add web/prisma/migrations/migration_lock.toml && git commit`. It is load-bearing for `migrate diff --from-migrations` and for `migrate deploy` refusing a SQLite URL.
2. Append to `/.gitignore`: `.pg-local/`.
3. New `/.gitattributes`:
   ```
   *.sh        text eol=lf
   *.mjs       text eol=lf
   *.mts       text eol=lf
   Dockerfile  text eol=lf
   *.sql       text eol=lf
   ```
4. `web/next.config.mjs`: `import { fileURLToPath } from 'node:url';` and `outputFileTracingRoot: fileURLToPath(new URL('..', import.meta.url))`.
5. Create the directory `web/shared/`. This is the home for dependency-free ESM shared by the Next app, the `.mjs` scripts, and the preflight bundle. It is **outside `web/src/`** because `output: 'standalone'` does not carry the `src/` tree into the image (reseal attack, high). `web/scripts/*.mjs` run outside Next entirely and must import the same bytes.

### 0.1 `web/shared/seal-core.mjs` — the single definition (NEW)

Only `node:crypto`. No `server-only`, no `env()`, no `zod`.

```js
export const SEAL_SEPARATOR   = '\u001f';
export const SEAL_VERSION_V1  = 1;
export const LEGACY_KEY_ID    = 'legacy:jwt';
export const KEY_ID_DOMAIN    = 'jobfill/audit-seal-key-id/v1';

/** @typedef {{actorEmail:string,action:string,targetType:string,targetId:string|null,metadata:string|null,createdAtIso:string}} SealMaterialV1 */

export function keyIdFor(secret) {
  return createHash('sha256').update(KEY_ID_DOMAIN + SEAL_SEPARATOR + secret, 'utf8')
    .digest('hex').slice(0, 16);
}

export function sealMaterialV1(m) {
  return [m.actorEmail, m.action, m.targetType, m.targetId ?? '', m.metadata ?? '', m.createdAtIso]
    .join(SEAL_SEPARATOR);
}

export function computeSealV1(secret, m) {
  return createHmac('sha256', secret).update(sealMaterialV1(m), 'utf8').digest('hex');
}

/** Constant-time. A stored seal that is not 64 hex chars is simply not a match. */
export function sealMatchesV1(secret, m, stored) {
  if (typeof stored !== 'string' || !/^[0-9a-f]{64}$/.test(stored)) return false;
  return timingSafeEqual(
    Buffer.from(computeSealV1(secret, m), 'hex'),
    Buffer.from(stored, 'hex'),
  );
}
```

The length/charset guard is what handles the two literal `'seeded'` rows — no special case. There is **no `try/catch` around `Buffer.from(stored,'hex')`**: Node truncates rather than throwing, so that branch would be dead (reseal attack, low).

**Do not add a `join('')` "legacy separator" compatibility branch.** Put this comment immediately above `sealMatchesV1`, where someone would add it:

```js
// Two rows in the dev database verify under `[...].join('')`. That is NOT a
// second scheme to support: join('') has no domain separation, so it cannot
// distinguish {actorEmail:'ab',action:'c'} from {actorEmail:'a',action:'bc'}.
// Minting fresh seals under a scheme with a known collision class is forging
// the trail, not repairing it. Those rows stay flagged forever.
```

Also in `web/shared/seal-core.mjs`, the env contract shared by `env.ts` and the scripts (resolves parity/env-ops "the script cannot call `env()`"):

```js
/**
 * @param {NodeJS.ProcessEnv} src
 * @returns {{ current:string, previous:string|null, legacyJwt:string|null, problems:string[] }}
 */
export function inspectSealEnv(src) { /* … */ }
```

Rules (all three environments):
- `AUDIT_SEAL_SECRET` required, `length >= 32`.
- `AUDIT_SEAL_SECRET === JWT_SECRET` → **problem** in production, **warning** otherwise. It is not fatal: it is exactly the state of a fresh install that has not yet minted a distinct key.
- `AUDIT_SEAL_SECRET_PREVIOUS` optional, `>= 32`, must not equal current.
- `AUDIT_SEAL_SECRET_LEGACY_JWT` optional, `>= 32`, must not equal current.

Ship `web/shared/seal-core.d.mts` with the same signatures. Add `"shared/**/*.mts"` and `"shared/**/*.d.mts"` to `web/tsconfig.json` `include`; keep `allowJs: false` and keep `"scripts"` excluded. Verify with `npm run typecheck` before building anything on it. If bundler resolution does not pick up the `.d.mts`, the fallback is a `declare module` shim — **never** `allowJs: true`.

### 0.2 Two verify-only slots, not one

`AUDIT_SEAL_SECRET_PREVIOUS` maps **only** to `keyIdFor(prev)`. A separate `AUDIT_SEAL_SECRET_LEGACY_JWT` maps **only** to `LEGACY_KEY_ID`. The design's single-slot double-mapping breaks on the second rotation: `PREVIOUS` then holds key A, `legacy:jwt` resolves to A, and any row the first backfill missed becomes permanently invalid while the operator still holds the original `JWT_SECRET` with nowhere to put it (reseal attack, medium — adopted because the cost is one env var).

### 0.3 `web/src/lib/env.ts` — additions

```ts
AUDIT_SEAL_SECRET: z.string().min(32,
  'AUDIT_SEAL_SECRET must be at least 32 characters. UPGRADING AN EXISTING INSTALL: '
  + 'set AUDIT_SEAL_SECRET_LEGACY_JWT to your current JWT_SECRET verbatim and mint a '
  + 'fresh value here. See docs/DEPLOY.md §9.'),
AUDIT_SEAL_SECRET_PREVIOUS:  z.string().min(32).optional(),
AUDIT_SEAL_SECRET_LEGACY_JWT: z.string().min(32).optional(),
```

`env()` stays **lazy** — do not move the parse to module scope; `next build` executes server modules while prerendering and would fail on a CI box with no `.env`. Cross-field rules go in a `.superRefine` that calls `inspectSealEnv(process.env)` so there is exactly one implementation.

`AUDIT_SEAL_SECRET === JWT_SECRET` is a **warning, never an error** — it is the legal state of a fresh install and of the first minute of a migration.

### 0.4 `web/src/lib/admin/seal.ts` (NEW)

```ts
import 'server-only';

export type SealStatus = 'valid' | 'invalid' | 'unknown-key' | 'needs-migration';

export type SealKeyRing = {
  current: { id: string; secret: string };
  verify: ReadonlyMap<string, string>;   // id -> secret, verify only
  /** True while any verify-only slot is configured: a declared rollout window. */
  rolloutOpen: boolean;
};

export function sealKeyRing(): SealKeyRing;
export function sealRow(m: SealMaterialV1): { seal: string; sealKeyId: string; sealVersion: number };

/** Pure. Keys are a PARAMETER, never read from env() inside. */
export function verifySealedRow(
  ring: SealKeyRing,
  backfillComplete: boolean,
  row: SealMaterialV1 & { seal: string; sealKeyId: string; sealVersion: number },
): SealStatus;
```

`verifySealedRow` takes the ring explicitly because `env()` caches in a module-level `let cached` with no reset export, which makes the design's own rotation test (`valid` → `retired` → `invalid` in one process) unwritable, and because `web/scripts/audit-reseal.mjs` cannot call `env()` at all (env-ops attack, high; reseal attack, medium).

Resolution order:

```
sealVersion !== 1                              -> 'unknown-key'
sealKeyId === ring.current.id                  -> match ? 'valid' : 'invalid'
ring.verify.has(sealKeyId)                     -> match ? 'valid' : 'invalid'
sealKeyId === LEGACY_KEY_ID && !backfillComplete-> 'needs-migration'
sealKeyId === LEGACY_KEY_ID && backfillComplete -> 'invalid'
otherwise                                       -> 'unknown-key'
```

`'needs-migration'` is the fourth status and it is not optional. Without it, an operator who sets `AUDIT_SEAL_SECRET` and forgets `AUDIT_SEAL_SECRET_LEGACY_JWT` boots successfully and every pre-migration row — 118/118 on the dev box, the entire history in production — renders under *"Someone has modified the audit table outside the application."* That trains the operator to dismiss red on day one of the rollout, which by the design's own argument destroys the control (reseal attack, high).

`backfillComplete` comes from `AppConfig.auditResealedAt !== null` (Step 1), not from scanning for an attestation row — a crash between the last batch and the attestation leaves correct data with no attestation, so attestation presence is not a reliable completion check.

### 0.5 `web/src/lib/admin/audit.ts` — edits

- Delete the local `seal()` and the `import { env }`. `SEAL_SEPARATOR` is re-exported from `../../../shared/seal-core.mjs`; replace the "seed-admin.mjs duplicates this value" comment with "both import it from `web/shared/seal-core.mjs`; there is one definition."
- `auditAppend` spreads `sealRow({...})` into the create, so every row carries `seal`, `sealKeyId`, `sealVersion`.
- `AuditRow` gains `sealStatus: SealStatus`; keep `sealValid = sealStatus === 'valid'` so `users/[id]/page.tsx:139` compiles unchanged.
- `AUDIT_ACTIONS.AUDIT_RESEALED = 'audit.resealed'`.
- **`auditTamperCount()` counts `invalid` + `unknown-key`, minus the `unknown-key` contribution while `ring.rolloutOpen`.** `'needs-migration'` never counts.

  This is the fix for the critical hole. The narrowed trigger (Step 1.3) permits `UPDATE "AuditLog" SET seal='x', sealKeyId=<any new value>`; it constrains only that `sealKeyId` *changes*, not what it changes to. Under the original design that UPDATE across the whole table turns every red row amber and takes the dashboard alarm to zero, using precisely the UPDATE the design newly opened. A regex on `sealKeyId` does not help — the attacker picks 16 random hex. Counting `unknown-key` as red is the actual control; suppressing it during a **declared** rollout window (a verify-only slot is set) is what keeps the alarm from firing on routine operations.

- New, and it must be a **full-table** aggregate:
  ```ts
  export type AuditSealSummary = {
    total: number; valid: number; invalid: number; unknownKey: number; needsMigration: number;
    byKeyId: Array<{ sealKeyId: string; count: number }>;
    currentKeyId: string; rolloutOpen: boolean; backfillComplete: boolean;
  };
  export async function auditSealSummary(): Promise<AuditSealSummary>;
  ```
  `byKeyId` is `prisma.auditLog.groupBy({ by: ['sealKeyId'], _count: true })`, served by the new index, **zero HMACs**. The status counts come from a keyset-paginated full scan (pages of 1000) memoised for 60 s in module scope. HMAC over ~200 bytes is ~1 µs, so 100k rows is ~0.1 s once a minute on a low-traffic admin dashboard.

  This must not be derived from `auditList`. `auditList` caps at `take: Math.min(limit ?? 100, 500)`, the audit page passes 200, and the four known-bad rows are the **oldest** in the table — at 201 rows the page reads 0 tampered, at 501 the dashboard reads 0. The acceptance gate would be a permanently green light measuring nothing (reseal attack, high).

### 0.6 `web/scripts/seed-admin.mjs` — edits

```js
import { computeSealV1, keyIdFor, inspectSealEnv } from '../shared/seal-core.mjs';

const sealEnv = inspectSealEnv(process.env);
if (sealEnv.problems.length) {
  bail('Refusing to seed: ' + sealEnv.problems.join('; ')
     + '\n  The audit row this script writes would be sealed with the wrong key and would '
     + 'show as tampered forever. AuditLog is append-only; there is no way to correct it.');
  process.exit(1);
}
```

Delete the duplicated `SEAL_SEPARATOR` and `sealRow`, and delete `process.env.JWT_SECRET ?? ''`. That `?? ''` produces a well-formed 64-hex HMAC keyed with the empty string — the exact bug that put two unverifiable rows in the dev database, and the exact bug that a compose `migrator` service with no `env_file` would reproduce on the very first audited event of a new production install (docker attack, critical).

The `create` must set `sealKeyId: keyIdFor(sealEnv.current)` and `sealVersion: 1` explicitly.

### 0.7 Env files

`web/.env` must gain `AUDIT_SEAL_SECRET` **in the same commit**, or all 75 web unit tests fail at the first `env()` call with an error that looks nothing like the change (`test/admin.test.mjs:12-15` loads `.env` verbatim). Same for `web/.env.example`, with the upgrade recipe adjacent:

```bash
# HMAC key for AuditLog row seals. SEPARATE FROM JWT_SECRET ON PURPOSE: an
# incident is when you most want to rotate sessions and most need the audit
# trail to still verify.
AUDIT_SEAL_SECRET="dev-only-insecure-audit-seal-key-change-me-before-you-deploy"

# UPGRADING AN EXISTING INSTALL: paste the CURRENT JWT_SECRET here, boot, run
# `npm run audit:reseal -- --apply`, then delete this line and restart.
# AUDIT_SEAL_SECRET_LEGACY_JWT=""

# Rotation only (key A -> key B). Verify-only; never used to write a seal.
# AUDIT_SEAL_SECRET_PREVIOUS=""
```

### 0.8 Gate for Step 0

```
npm run typecheck --workspace web            -> exit 0
npm test --workspace web                     -> 75/75
grep -n JWT_SECRET web/src/lib/admin/audit.ts -> no matches
```

---

## Step 1 — Schema and migrations 2 and 3

### 1.1 `web/prisma/schema.prisma`

```prisma
model AuditLog {
  // …existing…
  /// Which key sealed this row. Derived from the key material itself
  /// (shared/seal-core.keyIdFor), never operator-chosen, so it cannot be
  /// mislabelled. Rows written before migration 2 carry "legacy:jwt".
  sealKeyId   String @default("legacy:jwt")
  /// Layout version of the sealed material. A re-key NEVER changes this.
  sealVersion Int    @default(1)

  @@index([sealKeyId])
}

model AppConfig {
  // …existing…
  /// Set once, by `audit:reseal --apply`, when zero rows remain under a
  /// verify-only key. After this, a row still carrying "legacy:jwt" is a row
  /// the backfill declined to re-seal, and reads red forever.
  auditResealedAt DateTime?
}
```

`sealKeyId` keeps its Prisma-level `@default`. Declaring it required would force TypeScript to catch a writer that forgets it, but it would also make `prisma migrate diff` permanently non-empty against a column that has a database default — and drift-free `migrate diff` is the acceptance backbone (§10). **Decision: keep `@default`, and enforce "every writer sets `sealKeyId`" with a repo scan instead** (Step 1.5). This is a deliberate trade, not an oversight.

### 1.2 `web/prisma/migrations/2_audit_seal_key/migration.sql` (additive)

```sql
ALTER TABLE "AuditLog"  ADD COLUMN "sealKeyId"   TEXT    NOT NULL DEFAULT 'legacy:jwt';
ALTER TABLE "AuditLog"  ADD COLUMN "sealVersion" INTEGER NOT NULL DEFAULT 1;
CREATE INDEX "AuditLog_sealKeyId_idx" ON "AuditLog"("sealKeyId");
ALTER TABLE "AppConfig" ADD COLUMN "auditResealedAt" TIMESTAMP(3);
```

Both `ADD COLUMN … DEFAULT` are metadata-only on PG 11+. `CREATE INDEX` takes a brief `SHARE` lock that blocks concurrent `auditAppend` inserts — i.e. blocks logins and admin actions — for well under a second at 100k rows. It cannot be `CONCURRENTLY`; Prisma wraps migrations in a transaction. Know this before running it on a live box.

### 1.3 `web/prisma/migrations/3_audit_log_seal_rewrite/migration.sql`

Separate from 2 deliberately: 2 is additive, 3 narrows a security control and deserves to be reviewed on its own.

```sql
-- AuditLog immutability, narrowed by exactly two columns.
--
-- Before: no UPDATE at all. After: no UPDATE that changes any field carrying
-- meaning. Only "seal" and "sealKeyId" may be rewritten, and only together
-- with an advance of "sealKeyId". Every other column, INCLUDING sealVersion,
-- is as immutable as it was.
--
-- Why narrow instead of dropping the trigger for the backfill: a dropped
-- trigger has a window. This has none -- not during the backfill, not on a
-- crashed batch, not on SIGKILL, not on power loss.
--
-- What this concedes: someone who can already UPDATE the table can blank a
-- seal, or set sealKeyId to a value nobody holds. Both are LOUD -- see
-- auditTamperCount(), which counts unknown-key as red outside a declared
-- rollout window. Minting a seal that VERIFIES still requires
-- AUDIT_SEAL_SECRET, which is not in the database.

CREATE OR REPLACE FUNCTION audit_log_seal_rewrite_only() RETURNS trigger AS $$
BEGIN
  -- Whole-row comparison, so a column added tomorrow is protected
  -- automatically. An enumerated list would fail OPEN on schema drift.
  IF (to_jsonb(OLD) - 'seal' - 'sealKeyId')
     IS DISTINCT FROM
     (to_jsonb(NEW) - 'seal' - 'sealKeyId') THEN
    RAISE EXCEPTION
      'AuditLog is append-only: only seal and sealKeyId may be rewritten (row material changed)'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF NEW."sealKeyId" IS NOT DISTINCT FROM OLD."sealKeyId" THEN
    RAISE EXCEPTION
      'AuditLog is append-only: a seal rewrite must advance sealKeyId'
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_log_no_update ON "AuditLog";
CREATE TRIGGER audit_log_no_update
  BEFORE UPDATE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION audit_log_seal_rewrite_only();

-- audit_log_no_delete and audit_log_no_truncate are unchanged and still point
-- at audit_log_append_only(). Nothing about DELETE or TRUNCATE is relaxed.
```

Both messages contain the literal `append-only`, which the probe matcher in Step 2 requires.

SQLite equivalent lives in `db-invariants.mjs` (no `to_jsonb`, so enumerated). Every comparison uses the null-safe `IS` / `IS NOT` — `<>` against NULL yields NULL, which a `WHEN` clause treats as false, and 5 of `AuditLog`'s 16 columns are nullable:

```sql
CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON "AuditLog"
WHEN OLD."id"          IS NOT NEW."id"          OR OLD."actorUserId"    IS NOT NEW."actorUserId"
  OR OLD."actorEmail"  IS NOT NEW."actorEmail"  OR OLD."actorRole"      IS NOT NEW."actorRole"
  OR OLD."action"      IS NOT NEW."action"      OR OLD."targetType"     IS NOT NEW."targetType"
  OR OLD."targetId"    IS NOT NEW."targetId"    OR OLD."targetLabel"    IS NOT NEW."targetLabel"
  OR OLD."supportGrantId" IS NOT NEW."supportGrantId"
  OR OLD."metadata"    IS NOT NEW."metadata"    OR OLD."ip"             IS NOT NEW."ip"
  OR OLD."userAgent"   IS NOT NEW."userAgent"   OR OLD."createdAt"      IS NOT NEW."createdAt"
  OR OLD."sealVersion" IS NOT NEW."sealVersion" OR OLD."sealKeyId"      IS     NEW."sealKeyId"
BEGIN SELECT RAISE(ABORT, 'AuditLog is append-only: only seal and sealKeyId may be rewritten'); END
```

### 1.4 Migration directory ordering

`0_init`, `1_audit_log_immutable`, `2_audit_seal_key`, `3_audit_log_seal_rewrite`. Prisma sorts lexicographically, so `10_` would sort before `2_`. Add a unit test that reads `prisma/migrations/`, extracts the numeric prefix of each directory, and asserts lexicographic order equals numeric order. Note the zero-padding rule in `DEPLOY.md §2`.

### 1.5 Repo-scan extension (layer 4)

`web/test/admin.test.mjs`'s `walk()` currently filters `/\.(ts|tsx)$/` and is called only as `walk(srcDir)`. Extend to `/\.(ts|tsx|mjs)$/` and build the file list from `src/`, `scripts/` and `shared/`. Otherwise every new `.mjs` — `seal-core.mjs`, `audit-reseal.mjs` — is invisible to the scan meant to police it (reseal attack, medium).

Three assertions:
1. `auditLog.<mutator>(` forbidden everywhere, no exceptions.
2. Raw `UPDATE "AuditLog"` allowed only in `scripts/audit-reseal.mjs`, and that script's single UPDATE must match a pinned regex covering `SET "seal" = …, "sealKeyId" = … WHERE "id" = … AND "seal" = … AND "sealKeyId" = …`. The match count must be **≥ 1**, so an allowlist that matches nothing fails rather than passes.
3. Every `auditLog.create(` call site in `src/` and `scripts/` mentions `sealKeyId` (this is what replaces the required Prisma field).
4. `createHmac(` with `sha256` is allowed only in `shared/seal-core.mjs`, `auth/otp.ts`, `auth/mail-throttle.ts`, `admin/ingest.ts`.

### 1.6 Gate

`npm run typecheck` clean; `npm test` green (SQLite, after `npm run db:push` picks up the new columns and `postdb:push` reinstalls the triggers — see Step 2.6).

---

## Step 2 — Rewrite `web/scripts/db-invariants.mjs`

This script is currently three false greens and one destructive act. It is the gate every later step depends on.

### 2.1 Delete the statement splitter

`.split(/;\s*(?=(?:[^$]|\$[^$])*$)/)` splits at a `;` only when no `$$` appears after it. Concatenating migrations 1 and 3 — as the reseal design proposed — collapses 7 statements into 3, statement 0 being a 2686-char blob containing both plpgsql bodies and three `CREATE TRIGGER`s, which `$executeRawUnsafe` rejects with `42601 cannot insert multiple commands into a prepared statement`. On a Postgres box the `no_delete` and `no_truncate` triggers would never be installed by this path.

Replace the whole mechanism. Apply each migration file **whole**, via Prisma's own executor:

```js
const require = createRequire(join(webDir, 'package.json'));
const PRISMA_CLI = require.resolve('prisma/build/index.js');

function applyFile(rel) {
  execFileSync(process.execPath, [
    PRISMA_CLI, 'db', 'execute',
    '--file', join(webDir, 'prisma/migrations', rel, 'migration.sql'),
    '--url', process.env.DATABASE_URL,
  ], { stdio: 'inherit', cwd: webDir });
}
```

`process.execPath` + `require.resolve`, **not** `execFileSync('npx', …)`: `npx` is `npx.cmd` on Windows and `execFileSync` does no PATHEXT resolution — it throws `ENOENT` (verified in the parity attack). `npx` would also attempt a network fetch on resolution miss, turning a 3-second boot step into a timeout on a firewalled VPS.

`prisma db execute --file` sends the whole script as one command, so PostgreSQL wraps it in an implicit transaction. That gives the DDL atomicity the env-ops attack required — `DROP TRIGGER` and `CREATE TRIGGER` commit together or not at all, and there is no rolling-redeploy window where `AuditLog` sits unprotected — **without** the splitter (env-ops attack, high; reseal attack, critical).

SQLite keeps its literal statement array, wrapped in `prisma.$transaction([...])`.

### 2.2 Apply is opt-in on Postgres

```js
const APPLY = process.argv.includes('--apply') || !isPostgres;
```

In production `migrate deploy` has already applied migrations 1 and 3, so the Postgres default is **verify-only**. `--apply` exists for the baselined-database path (`migrate resolve --applied` executes nothing). Update `docs/DEPLOY.md` in the same commit: the baselining instruction becomes `npm run db:invariants --workspace web -- --apply`.

Before applying migration 3, assert the `sealKeyId` column exists (`information_schema.columns`). SQLite defers column resolution in `CREATE TRIGGER`, so a trigger referencing a missing column installs fine and then errors at UPDATE time with "no such column" — which a bare `catch` reads as "blocked" (parity attack, medium).

### 2.3 The probe: rolled back, self-created, two try blocks

```js
class Rollback extends Error {}

/**
 * Insert a probe row inside a transaction, attack it, roll back unconditionally.
 * Nothing is ever committed, so the proof cannot damage the trail even when the
 * invariant is absent -- and the row always exists, so BEFORE..FOR EACH ROW is
 * guaranteed to fire (a zero-row UPDATE returns rowCount=0 with no error).
 */
async function probe(attackSql) { /* … */ }
```

Four defects being fixed, all of them live today:

1. **The existing-row path is deleted entirely.** `db-invariants.mjs:71-85` selects a real audit row and runs `UPDATE "AuditLog" SET action='tampered'` then `DELETE FROM "AuditLog"` against it, through a bare `new PrismaClient()` that layer 2 never touches. In exactly the failure case the probe exists to detect, it corrupts one real audit record and destroys another before reporting the failure — the only code in the repo that breaks the invariant three layers enforce, scheduled to run on every deploy (docker attack, critical; env-ops attack, high).
2. **The empty-table skip is deleted.** `(no rows yet — nothing to verify against)` + exit 0 is the state of every freshly-migrated database, so on the deploy that matters most the proof never runs.
3. **`catch {}` no longer counts as proof.** A probe counts as blocked only when `/append-only/i.test(err.message)` **and**, on Postgres, `err.meta?.code === '23001'`. Anything else prints `INVARIANT NOT PROVEN — unexpected error: <msg>` and exits 1. This also fixes today's SQLite false green, where `$1` placeholders raise a syntax error the bare catch reads as "blocked".
4. **Two separate try blocks.** The INSERT is wrapped on its own; if it fails (say, a future `NOT NULL` column) the script reports *"probe row could not be created (`23502`) — the invariant was NOT tested"* and exits 1, rather than reporting a security failure.

### 2.4 Assertions

| Assertion | How |
|---|---|
| triggers present **and enabled** | PG: `SELECT tgname, tgenabled FROM pg_trigger WHERE tgrelid='"AuditLog"'::regclass AND NOT tgisinternal` → all three, every `tgenabled = 'O'`. SQLite: `sqlite_master`. |
| material UPDATE blocked | `UPDATE "AuditLog" SET action='tampered' WHERE id=<probe>` |
| nullable-column forgery blocked | `UPDATE "AuditLog" SET "targetLabel"='FORGED' WHERE id=<probe>` (probe row has it NULL) |
| DELETE blocked | `DELETE FROM "AuditLog" WHERE id=<probe>` |
| TRUNCATE blocked | PG only: `TRUNCATE "AuditLog"` |
| bare seal rewrite blocked | `SET "seal"='x'` with no `sealKeyId` advance |
| **re-key path OPEN** | `SET "seal"='probe', "sealKeyId"='probe:rollback'` must **succeed** |
| INSERT allowed | the probe insert itself — positive control |
| session timezone | PG: `SHOW timezone` = `UTC` — hard gate |
| collation deterministic | PG: `SELECT datlocprovider, datcollate FROM pg_database WHERE datname=current_database()` — **warning only** |

The `tgenabled` check is not decoration: `pg_trigger` rows survive `ALTER TABLE … DISABLE TRIGGER USER`, which is exactly the state the unit suite's `withoutAuditTriggers` can leave behind on a crash.

Collation is a warning because `POSTGRES_INITDB_ARGS` is honoured only on first `initdb` — a hard gate on a pre-existing volume has "delete the volume" as its only remedy.

The re-key probe must pass. If it fails, the backfill would discover at write time that the trigger is too strict.

### 2.5 Timezone is forced at the URL, not asserted against the server

`options=-c%20timezone%3DUTC` appended to every `DATABASE_URL` used by the app, the scripts and the parity harness. Then `SHOW timezone` = UTC is satisfiable on the embedded `pg-local` server (which reports `Australia/Sydney` today) and on any VPS, and the assertion is about **the sessions that matter** rather than the server default (parity attack, high).

Also update `web/scripts/pg-local.mjs`: pass `initdbFlags: ['--locale=C','--encoding=UTF8']` and `postgresFlags: ['-c','timezone=UTC']` to the `EmbeddedPostgres` constructor, and note that `initdbFlags` require `node scripts/pg-local.mjs nuke` once.

### 2.6 `postdb:push`

Add `"postdb:push": "node scripts/db-invariants.mjs"` to `web/package.json`. SQLite's Prisma path rebuilds tables (create-new / copy / drop / rename) for many schema changes, and triggers are attached to the dropped table. Without the hook a dev machine ends up with `sealKeyId` present and **no append-only trigger at all**, at which point `audit-reseal.mjs` runs against a table where layer 3 is absent (reseal attack, medium).

### 2.7 Gate

```
node scripts/db-invariants.mjs                 # SQLite dev  -> every line "blocked", re-key "open", exit 0
node scripts/db-invariants.mjs --apply         # pg-local    -> same, exit 0
```

---

## Step 3 — `web/scripts/audit-reseal.mjs`

`web/package.json`:
```json
"audit:status": "node scripts/audit-reseal.mjs --status",
"audit:reseal": "node scripts/audit-reseal.mjs"
```
Bare on purpose. `--apply` and `--accept-unverifiable=<n>` must be typed at a terminal, never baked into a script, Dockerfile or cron entry — an exact-count acknowledgement is a tripwire, and putting it in a file turns it back into a mute button.

**The one safety property:** the write set is always a subset of the rows that verified in Phase A. There is no `--repair` and there must never be one.

**Phase 0 — refuse before anything.** Exit 2 on: `inspectSealEnv` problems; `NODE_ENV=production` with a non-postgres `DATABASE_URL`; the append-only invariant not in force (run the Step 2 rolled-back material-UPDATE probe and refuse if it is not rejected).

The engine check exists because the seal material contains `createdAt.toISOString()`. A dump restored into SQLite, re-sealed there and restored back produces 100k rows that verify nowhere. **The backfill runs against the live production database with the production `DATABASE_URL`, never a copy.**

**Phase A — read-only.** Keyset-paginate by `("createdAt","id")` in pages of 1000. Bucket each row: `current` / `rekeyable` (valid under a verify-only key) / `unverifiable`. Exit 3 if `unverifiable > 0` and `--accept-unverifiable=<n>` is absent or `n !== unverifiable`. **Never hardcode 4** — the dev database has four unverifiable rows (two literal `'seeded'`, two `join('')` HMACs), not three, and any acceptance criterion written as a constant is wrong on day one.

**Phase B — batched writes**, 500 rows per `$transaction`, per-row compare-and-swap:

```sql
UPDATE "AuditLog" SET "seal" = $1, "sealKeyId" = $2
 WHERE "id" = $3 AND "seal" = $4 AND "sealKeyId" = $5
```

`$4`/`$5` are the values observed in Phase A. Affected count must be exactly 1. On 0, **re-SELECT the row inside the same transaction and print what it actually holds now** (id, current `sealKeyId`, seal prefix) before exiting 4, naming both hypotheses — a concurrent run, or the row changed underneath you. "Another re-seal may be running" alone leads an operator to wait-and-retry when the cause was tampering.

Not one whole-table transaction: Prisma's default interactive `timeout: 5000` kills it at row ~N with a P2028 about transaction timeouts, and a long-lived xid on production is its own problem.

**Phase B′ — verify after write.** Re-SELECT the batch on a fresh read; every row must return `'valid'` under the current key. Exit 4 immediately on failure. This is what catches a read/write encoding asymmetry after 500 rows instead of after 100,000.

**Completion.** When Phase A finds `rekeyable === 0` on a run that re-sealed ≥1 row, set `AppConfig.auditResealedAt = now()` and append one `audit.resealed` row sealed under the current key, `metadata` capped at 100 unverifiable ids with `unverifiableTruncated`.

**`--status` output must contain one dedicated line:**

```
rows still verifying under a previous key: 0 — safe to remove the verify-only slot
```

That is the gate for the one irreversible step, and it is the quantity the script already computes. The design's stated gate — `audit:status` shows 0 rows under `legacy:jwt` — is **unsatisfiable by construction**, because the unverifiable rows keep `legacy:jwt` forever; the operator would block permanently or learn the check is wrong and remove the key anyway (reseal attack, high).

**Exit codes:** 0 success · 1 unexpected · 2 configuration refusal, nothing written · 3 verification refusal, nothing written · 4 mid-run integrity failure, clean prefix committed and cursor printed. `--status` returns only 0 or 1.

**Interruption is safe and invisible to the alarm.** Half the table under the new key id, half under `legacy:jwt`; both verify; the tamper count does not move. Re-run; Phase A reclassifies and the CAS predicate skips what is done. No state file, no `--from-id`.

---

## Step 4 — Read path and admin UI

`src/app/(admin)/admin/audit/page.tsx`:
- **Red** when `invalid > 0`: existing copy.
- **Red** when `unknownKey > 0` and no verify-only slot is configured: *"N rows are sealed under a key nobody holds. This is what a seal-blanking attack looks like."*
- **Amber** when `unknownKey > 0` **and** a verify-only slot is configured: rollout window.
- **Amber** when `needsMigration > 0`: *"N pre-Phase-6 rows. Set `AUDIT_SEAL_SECRET_LEGACY_JWT` and run `npm run audit:reseal`."*
- Per-row chips: `seal invalid` (red) / `key not held` (red or amber per above) / `pre-migration` (amber).
- Counts on the page come from `auditSealSummary()` (full table), not from the 200-row window.

**Correct the four overclaiming prose sites in the same commit** — `audit.ts:8-21`, `db.ts` header, migration 1 header, `DEPLOY.md §6`, and the user-facing paragraph in `admin/audit/page.tsx`. All five currently say "no update or delete" flatly. The page one matters most: it is shown to the operator deciding whether to believe the red banner, and a control described more strongly than it behaves is worse than one described less. New wording: *no code path edits row content; one operator script rewrites `seal` and `sealKeyId` under a trigger that permits nothing else.*

`src/app/api/admin/actions/route.ts`: delete the `void ip; void userAgent;` lines and the `requestContext()` call at that site. The seal does not cover `ip`, `userAgent`, `targetLabel`, `actorRole`, `supportGrantId` or `id`; writing an IP into a column that looks like forensic evidence and is freely rewritable with a still-valid seal is worse than not writing it. Widening the material is `sealVersion: 2`, for **new rows only**, in a later change — never in a backfill, where re-attesting `targetLabel` as it stands would launder any pre-existing forgery and destroy the only evidence (the v1 seal being overwritten).

---

## Step 5 — Env contract completion and eager boot validation

### 5.1 `inspectEnv` / `formatEnvReport`

Refactor `env.ts` to expose:

```ts
export type EnvProblem = { name: string; message: string; severity: 'error' | 'warning' };
export function inspectEnv(src?: NodeJS.ProcessEnv, opts?: { mode?: 'auto'|'production'|'development' }): EnvReport;
export function formatEnvReport(r: EnvReport): string;
export function env(): Env;              // unchanged contract: lazy, cached, throws
export const isBuildPhase = () => process.env.NEXT_PHASE === 'phase-production-build';
```

`env()` calls `inspectEnv()` and **skips the production ruleset when `isBuildPhase()`** — `next build` runs with `NODE_ENV=production`, so a prerender reaching `env()` would otherwise fail the build on production rules.

`formatEnvReport` reads only `issue.message` and `issue.path[0]`; it must never serialise a Zod issue object (the `email` issue carries a `pattern` field). Regression test: for each schema key, feed a unique sentinel value and assert the sentinel is absent from the output — so a rule added in a later phase is covered without anyone remembering.

### 5.2 Eager boot check — and it must actually exit

New `web/src/instrumentation.ts`:

```ts
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.NEXT_PHASE === 'phase-production-build') return;
  const { bootCheck } = await import('@/lib/boot');
  await bootCheck({ exitOnFailure: process.env.NODE_ENV === 'production' });
}
```

`process.exit(1)`, not `throw`. A throw from `register()` in production is caught by `next-server.js:570` (`this.prepare().catch(err => console.error('Failed to prepare server', err))`), the process stays alive on an open port, and every request 500s from the cached rejected promise. A TCP health check calls that healthy and `restart: unless-stopped` never fires.

Note in `DEPLOY.md`: `server.listen()` happens **before** `register()` runs, so Layer 1 exits after the socket is bound. The preflight (§5.4) is load-bearing, not belt-and-braces.

`env()` stays lazy and the guards below are **warnings inside `env()`, errors inside `bootCheck`**. Putting a `throw` in `env()` for a production rule means a container that starts, binds, passes a connect check, and throws on every request — strictly worse than refusing to boot (proxy attack, critical).

### 5.3 The production ruleset

Errors in production (`bootCheck`, and `preflight --prod`):

| Rule | Rationale |
|---|---|
| `DATABASE_URL` matches `^postgres(ql)?://` | a `file:` URL means `migrate deploy` never ran and migrations 1–3 were never applied; the layer-3 claim becomes silently false |
| `APP_URL` is `https://` **unless** the host is `localhost` / `127.0.0.1` / `[::1]` | cookies are `secure` in production. The loopback exemption is mandatory: `next start` forces `NODE_ENV=production` and the documented 179-check pre-flight runs against `http://localhost:3000`. Without it the entire acceptance procedure is unrunnable (proxy attack, critical) |
| `APP_URL` host is not localhost/`0.0.0.0`/`*.local` **when `TRUST_PROXY=nginx`** | forgetting `APP_URL` emails every user a sign-in link to their own machine |
| `MAIL_DRIVER === 'smtp'` | `console-driver.ts` prints `mail.text` verbatim, which for `sendOtpEmail` is the six-digit code — plaintext one-time secrets in `docker logs`, violating "never log secrets" |
| `MAIL_FROM` domain contains a dot and is not `localhost` | relays reject at RCPT; surfaces as a 500 on registration |
| `isAbsolute(STORAGE_DIR)` | standalone `server.js` does `process.chdir(__dirname)` and `local-driver.ts:7` resolves against `process.cwd()`; `./storage` writes into the image layer and every upload vanishes on the next deploy |
| `SMTP_USER && !SMTP_PASS` (truthiness, not presence) | `.env.example` ships both as `""` and `smtp-driver.ts:15` already treats empty as no-auth; a presence rule would fail on every copied example file |
| `TRUST_PROXY === 'nginx'` requires `PROXY_TOKEN` (≥32) | see Step 7 |
| placeholder scan: any value containing `dev-only-insecure-` | uniform over all string values **and array entries**, so a variable added later inherits it |
| `ENCRYPTION_KEY` base64-**decoded** contains `dev-only-insecure-` | the shipped placeholder decodes to `dev-only-insecure-key-change-me!`, exactly 32 bytes, so it passes the schema and a raw substring scan misses it |
| secret weakness: `new Set(v).size < 12` or `/^(.{1,8})\1+$/` | applies to `JWT_SECRET`, `AUDIT_SEAL_SECRET`, each verify-only key, and decoded `ENCRYPTION_KEY`. A 32-char base64url secret has ~25.6 distinct chars; a passphrase 15–20. `'a'*32`, `'ab'*16`, `'changeme-'*4` all fail. **No entropy scoring, no dictionaries, no format requirements** |

`TRUST_PROXY=none` in production is a **warning**, not an error: null IPs are a documented, safe, degraded state.

Warnings: `SMTP_REQUIRE_TLS=false`; `SMTP_PORT` not in {465,587,2525}; `JWT_SECRET === AUDIT_SEAL_SECRET`.

`SMTP_PORT === 25` is an **error only when `SMTP_HOST` is not loopback / RFC1918 / a bare compose service name** — otherwise it contradicts the `SMTP_REQUIRE_TLS` warning one row above, which grades the same deployment as acceptable.

One line outside the env contract, `web/src/lib/mailer/smtp-driver.ts`: add `requireTLS: cfg.SMTP_REQUIRE_TLS` to `createTransport`. Without it the SMTP rules are advisory.

`web/.env.example` ships `SMTP_PORT=587` with `SMTP_SECURE=false` and the comment *"secure=true is implicit TLS on 465; for STARTTLS on 587 leave this false."* The compose `.env.example` must match — the docker design flipped `SMTP_SECURE` to `true` while keeping port 587, which hangs the TLS handshake, which means no OTP, which means no verified account, which means `seed-admin.mjs` refuses forever.

### 5.4 Preflight — Layer 0

`web/src/lib/boot.ts` (`import 'server-only'`) holds `bootCheck`, the storage probe **exported** as `storageProbe(dir)`, `databaseWarning`, and `bootBanner`. Pure pieces that the preflight needs — `inspectEnv`, `formatEnvReport`, `storageProbe` — live in `web/src/lib/env.ts` and a new `web/src/lib/env-probe.ts`, **neither of which imports `server-only` or `@/lib/db`**.

`web/scripts/emit-preflight.mjs` (wired as `postbuild`) esbuild-bundles `web/src/lib/preflight-cli.ts` → `.next/standalone/web/preflight.mjs`, using the **`server-only` stub plugin copied verbatim from `web/test/build-test-bundle.mjs:17-25`** (resolve `^server-only$` to `export {}`). Without it the bundle throws on line 1: esbuild with `platform:'node'` does not apply the `react-server` export condition, and `server-only/index.js` is a bare module-scope `throw` (env-ops attack, high).

The script must **locate the output by globbing `.next/standalone/**/server.js`** and hard-fail on zero or more than one match, rather than trusting a literal path — esbuild happily creates its outdir, so a wrong path yields a `preflight.mjs` next to no server and `npm run build` exits 0. It must also assert the bundle contains no `require('@prisma/client')`.

`--prod` is **explicit, never inferred**. Standalone `server.js` assigns `process.env.NODE_ENV = 'production'` on its own first line, so at preflight time `NODE_ENV` is whatever the image happens to carry; inferring it means an image missing `ENV NODE_ENV=production` silently runs the development ruleset.

`"env:check": "node scripts/emit-preflight.mjs --out .next/preflight.mjs --run"`.

### 5.5 `web/scripts/_env.mjs`

Extract the `.env` loader duplicated verbatim in `seed-admin.mjs`, `db-invariants.mjs`, `sweep.mjs`, `test/admin.test.mjs`, `test/decide-cycle.test.mjs`. Export `loadDotEnv(webDir)`, `dbProvider(url)`, `assertDbTarget()` (no-op unless `JOBFILL_DB_EXPECT` is set), `assertEngine(prisma)` (`SELECT version()`).

---

## Step 6 — `/api/health`

`web/src/app/api/health/route.ts`, `runtime = 'nodejs'`, `dynamic = 'force-dynamic'`, `revalidate = 0`, `Cache-Control: no-store`.

Body is a **closed vocabulary** — there is nowhere an error string could go:

```json
{ "status":"ok"|"degraded"|"error",
  "checks": { "config":"ok"|"fail", "db":"ok"|"fail"|"timeout", "storage":"ok"|"fail"|"timeout" },
  "time": "…" }
```

No Prisma text (`P1001` embeds the database host and port), no `STORAGE_DIR`, no version, no commit, no counts, no latency.

**Status mapping:** `config: fail` or `db: fail|timeout` → **503 / `error`**. `storage: fail|timeout` alone → **200 / `degraded`** — with the DB up, login, profiles, answer rules and the whole `/api/ext/*` pipeline still work; there is one container so a 503 buys no failover, and a restart fixes neither a full disk nor a read-only mount nor a wrong uid.

`config` exists because `env()` throwing is now a real production failure mode and `lib/db.ts` reads `process.env.NODE_ENV` directly, so the DB probe would still say `ok` while every page 500s. Fold an existence-only `SELECT 1 FROM _prisma_migrations LIMIT 1` into the db probe (never read or return migration names) so "serving before migrations ran" is not a green light.

**Coalescing, both probes.** Share the in-flight promise; do **not** return `'timeout'` to the second caller:

```ts
if (dbProbe) return withTimeout(dbProbe, DB_TIMEOUT_MS, 'timeout');
```

`Promise.race` does not cancel the loser, so a timed-out Prisma query keeps a pool connection; at a 30 s interval against a wedged DB that exhausts the pool and the health check becomes the outage it is reporting. But rejecting the second concurrent caller makes a Docker healthcheck and an uptime monitor firing in the same millisecond produce a spurious 503. Sharing the promise gives both properties. Apply the identical treatment to the storage probe with `STORAGE_TIMEOUT_MS = 1000` — the design declared that constant and never used it, and a wedged NFS write is exactly the case the real-write probe exists to catch.

Storage probe is a real write to a fixed key `.health/probe`, overwritten, never deleted, outside `profiles/`. Confirm `web/scripts/sweep.mjs` only walks `profiles/`.

Log the **errno only** on failure — `EACCES` vs `ENOSPC` vs `EROFS` is the entire diagnosis and none is a secret. Log status **transitions** only, not every probe.

The route reads no session and appends no audit row. Add the comment: *do not "log who called health" — reading the session bumps `User.lastSeenAt` and poisons the active-user aggregate with monitoring traffic.*

---

## Step 7 — Client IP, cookies, CSP, security headers

### 7.1 Client IP — `X-Real-IP` plus a shared secret, not `X-Forwarded-For`

The chain-length check on XFF **does not work**. `next/dist/server/base-server.js:565-568` does `req.headers['x-forwarded-for'] ??= originalRequest?.socket?.remoteAddress` — `??=`, so a client-supplied XFF is never overwritten, and an absent one is synthesized from the socket. A direct connection to Node with `X-Forwarded-For: 8.8.8.8` yields exactly one well-formed entry and passes with `trusted:true`. The check cannot distinguish "came through nginx" from "bypassed nginx", which is the only thing it claimed to prove (proxy attack, critical).

nginx:
```nginx
proxy_set_header X-Real-IP     $remote_addr;
proxy_set_header Host          $host;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_set_header X-Proxy-Token "${PROXY_TOKEN}";
```

`web/src/lib/net/client-ip.ts`:

```ts
export type IpVerdict =
  | { trusted: true; ip: string }
  | { trusted: false; reason: 'proxy_not_trusted' | 'no_proxy_token' | 'header_absent' | 'malformed' };

export function clientIp(h: Headers): IpVerdict;
export function auditIp(h: Headers): string | null;
export function ipLimitKey(h: Headers): string | null;
```

Algorithm: `TRUST_PROXY !== 'nginx'` → untrusted. `h.get('x-proxy-token')` must `timingSafeEqual` `env().PROXY_TOKEN` → otherwise untrusted. Then read `x-real-ip` only (Next never synthesizes it). Normalise: unwrap `::ffff:` to the dotted quad **before** validating, and strip a port only when the value matches `/^(\d{1,3}(\.\d{1,3}){3}):\d+$/` or is bracketed `[v6]:port`. A naive "strip after the last colon" turns `::ffff:127.0.0.1` — the default value on a dual-stack listener — into `::ffff:127.0.0` and reports `malformed`.

`TRUST_PROXY` is an **enum `['none','nginx']`**, not a hop count. `ipLimitKey()` returning `null` means *skip the IP dimension*, never "use a shared bucket".

Publish the app port as `127.0.0.1:3000:3000`. The token check survives an accidental `"3000:3000"`, which the chain-length check did not.

### 7.2 Cookies

`web/src/lib/auth/session.ts:30` — replace `secure: env().NODE_ENV === 'production'` with a scheme predicate:

```ts
function servedOverHttps(): boolean {
  try { return new URL(env().APP_URL).protocol === 'https:'; } catch { return false; }
}
```

`sameSite: 'strict'` stays — auth is code-based, not link-based. Add the comment recording that dependency: *introducing a magic link means introducing a Lax-scoped landing route, not relaxing this to Lax.*

`__Host-` prefix: **declined**, unchanged from the design. `middleware.ts:10` hardcodes the name, Edge `process.env` is inlined at build time, and the image would bake in whichever name the build machine implied.

### 7.3 Security headers

`next.config.mjs` `headers()` owns the static set (`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options: DENY`, `Permissions-Policy`, `COOP`, `X-DNS-Prefetch-Control`) on `source: '/:path*'`, plus `poweredByHeader: false`. Middleware emits CSP only. nginx emits HSTS only.

Verify empirically before signing off, because middleware short-circuits the pipeline on the unauthenticated `/dashboard` redirect:
```
curl -sI http://localhost:3000/dashboard | grep -iE 'x-frame|x-content-type|location'
```
If `X-Frame-Options` is absent on the 307, middleware must set the static set too.

### 7.4 CSP

```
default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none';
form-action 'self';
script-src 'self' 'nonce-{N}' 'strict-dynamic' [+ 'unsafe-eval' in dev];
style-src 'self' 'unsafe-inline';
img-src 'self' data: blob:; font-src 'self'; connect-src 'self';
worker-src 'self' blob:; manifest-src 'self'; frame-src 'none';
[upgrade-insecure-requests when https]
```

`'unsafe-eval'` **must** be present outside production — React Refresh and the dev overlay evaluate via `eval`, and without the branch the first `next dev` page load breaks and the policy gets deleted, which is the exact failure the app-owned-CSP argument exists to prevent (proxy attack, high). This is one of the few places reading `process.env.NODE_ENV` in middleware is correct, because Next inlines it per build.

`style-src 'unsafe-inline'` is unavoidable: `admin/page.tsx:99,104` use `style={{ height: computed }}`, which is a style *attribute* — nonces cannot cover attributes and hashes cannot cover per-request values.

Nonce: `crypto.getRandomValues` + `btoa` — **`Buffer` does not exist on Edge**. Set it on the **request** header `Content-Security-Policy`; that is the header Next parses (`app-render.js:108-109` → `getScriptNonceFromHeader`), by regex `/^'nonce-([A-Za-z0-9+/_-]+={0,2})'$/` against `script-src`. `x-nonce` is a convenience for the app's own components and Next ignores it. Put the comment on the CSP line, not the `x-nonce` line.

Matcher widens to `['/((?!api|_next/static|_next/image|favicon.ico).*)']`. The `api` exclusion is load-bearing — a maintenance gate or IP limiter added to middleware later would otherwise take `/api/health` down with it and make planned maintenance indistinguishable from a crash.

`CSP_MODE` ships as `report-only`, flipped to `enforce` in a follow-up deploy. It is inlined into the Edge bundle at build time, so **DEPLOY.md must say flipping it requires a rebuild** — the "two-minute reversible" framing is false otherwise. No `report-uri`.

Expect preload violations under `strict-dynamic` (parser-inserted `<link rel="preload" as="script">` is not nonced). Record that in the middleware comment so nobody reads the console, concludes the CSP is broken, and deletes it.

---

## Step 8 — Dockerfile and compose

**None of this can be executed on this machine.** See §13.

### 8.1 `.dockerignore` (repo root)

```
**/node_modules
**/.next
**/dist **/out **/build
.git .github
.env .env.*
web/.env web/.env.example
**/.pg-local          # a LIVE Postgres cluster with real dev users and hashes
**/*.db **/*.db-journal **/*.sqlite*
web/storage/** data/
**/*.tsbuildinfo **/coverage **/*.log
web/test/ extension/test/ extension/test-fixtures/ extension/src/ extension/dist/
docs/ *.md .vscode/ .idea/
```

`web/.pg-local` is the addition that matters: `COPY web ./web` would otherwise bake an initdb'd cluster containing real users and password hashes into a layer that ships to the VPS. `**/*.db` does not cover a Postgres data directory. `extension/package.json` is deliberately **not** excluded — `npm ci` validates the lockfile against every workspace and fails with `Missing: jobfill-extension@0.1.0 from lock file` without it.

### 8.2 `/Dockerfile`

Six stages: `base`, `deps`, `prod-deps`, `builder`, `migrate`, `runner`. `node:22.20.0-bookworm-slim` throughout, pinned by digest before first deploy. Debian, not Alpine: Prisma's musl engines need `apk add openssl libc6-compat` and the platform sniffer misdetects on slim images.

`schema.prisma` gains `binaryTargets = ["native", "debian-openssl-3.0.x"]` in the `generator` block (safe — `set-db-provider.mjs`'s regex is anchored on `datasource\s+db\s*\{`).

**builder** sets constant fake secrets, none of them real, all in a discarded stage:

```dockerfile
ENV DATABASE_URL="postgresql://build:build@127.0.0.1:5432/build?schema=public" \
    JWT_SECRET="build-time-placeholder-not-a-secret-0000000000" \
    AUDIT_SEAL_SECRET="build-time-placeholder-not-a-seal-key-000000" \
    ENCRYPTION_KEY="AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=" \
    APP_URL="http://localhost:3000" \
    NODE_ENV=production
```

`DATABASE_URL` alone is not enough: `env.ts` throws on any of the four, and the build survives today only because the three prerendered routes happen to be client components. **Never pass a real secret as `ARG`** — build args survive in image history.

After the build:
```dockerfile
RUN node web/scripts/assert-db-provider.mjs --expect postgresql
RUN ls -l node_modules/.prisma/client/libquery_engine-*.so.node \
 && node -e "new (require('@prisma/client').PrismaClient)(); console.log('prisma client loads')"
```

`web/scripts/assert-db-provider.mjs` reads `node_modules/.prisma/client/schema.prisma` — the **embedded** copy the runtime obeys, which currently says `sqlite` on this machine while the source schema says `postgresql`. Without the fake `DATABASE_URL`, `set-db-provider.mjs` falls through `process.env` → `web/.env` → `web/.env.example` → `''` → sqlite, and the image builds, boots, renders `/login`, and dies on the first query with *"the URL must start with the protocol `file:`"*.

**prod-deps** runs `npm ci --omit=dev --ignore-scripts`.

**migrate** stage — the critical fix:

```dockerfile
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=builder   --chown=node:node /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder   --chown=node:node /app/node_modules/@prisma/engines ./node_modules/@prisma/engines
COPY --from=builder   --chown=node:node /app/web/prisma ./web/prisma
COPY --chown=node:node web/scripts ./web/scripts
COPY --chown=node:node web/shared  ./web/shared
COPY --chown=node:node package.json web/package.json ./…
RUN ls -l node_modules/@prisma/engines/schema-engine-* \
          node_modules/.prisma/client/libquery_engine-*.so.node
```

`--ignore-scripts` skips `@prisma/engines`' postinstall, which is what **downloads the binaries** — `"files"` in that package is `["dist","download","scripts"]`, no binaries. `.prisma/client/` holds only the query engine. Without the `@prisma/engines` COPY the migrate image has **no schema-engine**, `prisma migrate deploy` cannot run, and the entire boot gate never executes on any clean machine (docker attack, critical). The `RUN ls` turns that into a build failure.

`web/shared` is copied into both `migrate` and `runner` — the standalone bundle does not carry `src/`, and `web/scripts/*.mjs` import `../shared/seal-core.mjs`.

**runner**:

```dockerfile
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 STORAGE_DIR=/data/storage
RUN mkdir -p /data/storage && chown -R node:node /data
COPY --from=builder --chown=node:node /app/web/.next/standalone ./
COPY --from=builder --chown=node:node /app/web/.next/static ./web/.next/static
COPY --from=builder --chown=node:node /app/node_modules/.prisma ./node_modules/.prisma
COPY --chown=node:node web/shared ./web/shared
USER node
WORKDIR /app/web
```

`ENV HOSTNAME=0.0.0.0` is mandatory. Next's standalone `server.js` binds `process.env.HOSTNAME || '0.0.0.0'`, and Docker sets `HOSTNAME` to the container id — the server binds eth0, the loopback healthcheck gets ECONNREFUSED, and you get a container serving production traffic while permanently `unhealthy` (docker attack, high).

`USER node` is uid 1000, which already exists in the image; the `chown -R node:node /data` is what makes a **newly created** named volume writable. It repairs nothing on a pre-existing root-owned volume.

No `COPY web/public` — there is no `web/public/` in this repo and `COPY` fails hard on a missing source.

`WORKDIR /app/web` so `node preflight.mjs && node server.js` resolves. With `outputFileTracingRoot` at the monorepo root, the standalone tree is `/app/web/server.js` + hoisted `/app/node_modules`.

### 8.3 `deploy/migrate-entrypoint.sh`

```sh
#!/bin/sh
set -eu
# Ad-hoc commands (`docker compose run --rm migrator node …/seed-admin.mjs`)
# bypass migration entirely. Without this line Docker passes them as CMD, the
# script discards them, and the operator watches the invariants prober exit 0
# while believing the admin was promoted.
if [ "$#" -gt 0 ]; then exec "$@"; fi

: "${DATABASE_URL:?DATABASE_URL is not set}"
case "$DATABASE_URL" in postgres://*|postgresql://*) ;; *)
  echo "FATAL: this image embeds a postgresql Prisma client." >&2; exit 1 ;; esac

node /app/node_modules/prisma/build/index.js migrate deploy --schema /app/web/prisma/schema.prisma
node /app/web/scripts/db-invariants.mjs
```

`node …/prisma/build/index.js`, never `npx`.

`deploy/app-entrypoint.sh` refuses a relative `STORAGE_DIR`, `mkdir -p`s it, writes and removes a probe file printing `id -u:id -g` and `ls -ld` on failure, then `exec node /app/web/server.js` after `node /app/web/preflight.mjs --prod`.

### 8.4 `docker-compose.yml`

Keys that are load-bearing:

- `db: image: postgres:17.6-bookworm` — pin the **major**. PG 18 moved `PGDATA`; a floating tag mounts the existing volume at the wrong path, runs `initdb` into an empty dir, and presents a pristine database indistinguishable from total data loss.
- `db.environment`: `POSTGRES_USER`, `POSTGRES_PASSWORD` (`:?required`), `POSTGRES_DB`, `TZ: UTC`, `PGTZ: UTC`, `POSTGRES_INITDB_ARGS: "--locale=C --encoding=UTF8"`. `command: ["postgres","-c","timezone=UTC"]`.
- `db.healthcheck`: `pg_isready -h 127.0.0.1 …` — **force TCP**; a socket-only check reports healthy during `initdb`'s bootstrap phase when `listen_addresses=''`.
- No `ports:` on `db`.
- `x-db-url` anchor composes `DATABASE_URL` from `POSTGRES_*` **including `&options=-c%20timezone%3DUTC`**. It is deliberately absent from `.env` — `environment:` beats `env_file:`, so an operator editing it there would edit a value that does nothing.
- `migrator`: `restart: "no"` (a restart policy is incompatible with `service_completed_successfully`), **and `env_file: [{path: ./.env, required: true}]`**. Without it `seed-admin.mjs` has no `AUDIT_SEAL_SECRET` and — before Step 0.6's bail — would write a permanently unverifiable first audit row into an append-only table.
- `app`: `depends_on: {db: service_healthy, migrator: service_completed_successfully}`, `env_file` + `environment` override, `volumes: [storage:/data/storage]`, `ports: ["127.0.0.1:3000:3000"]`, `tmpfs: [/tmp]`, `stop_grace_period: 20s`, `KEEP_ALIVE_TIMEOUT=65000` (Next's default 5 s against nginx's 60 s upstream keep-alive produces intermittent 502s under no load).
- Root `.env.example`: **unquoted** (`env_file` can take quotes literally, and `z.url()` rejects `"http://…"` with the quotes). Password generator recipe is base64url, and the forbidden-character list is `@ : / ? #` **and `$`** — Compose expands `$` during interpolation before the URL is ever built.

### 8.5 Documented manual commands (correct forms)

```bash
docker compose run --rm -e ADMIN_EMAIL=you@example.com migrator node /app/web/scripts/seed-admin.mjs
docker compose run --rm migrator node /app/web/scripts/sweep.mjs --apply      # NOT db-sweep.mjs
docker compose run --rm migrator node /app/web/scripts/audit-reseal.mjs --status
```

`db-sweep.mjs` does not exist; the file is `sweep.mjs` and `db:sweep` is the npm script name. In a cron entry the MODULE_NOT_FOUND is a silent no-op and retention quietly never runs.

`seed:admin` is **never** in the boot chain: it exits 1 when `ADMIN_EMAIL` has no verified account — the state of every clean machine — and deadlocks the first `docker compose up` permanently.

---

## Step 9 — nginx

`docker-compose.prod.yml` adds `caddy` **or** an `nginx` service; if nginx, these are the non-obvious requirements:

1. **Define `upstream app { server app:3000; }` and `depends_on: [app]`.** nginx resolves upstream hostnames at config-load time and exits with `host not found in upstream "app"` rather than retrying. Alternative: `resolver 127.0.0.11 valid=10s; set $up http://app:3000; proxy_pass $up;`.
2. **Ship a self-signed placeholder certificate in the image** plus a documented certbot step. A `listen 443 ssl` block with no cert makes the first `docker compose up` fail with `cannot load certificate`.
3. **Hoist `limit_req` to the `server` block.** `location /api/ext/`, `/api/ext/ai/` and `/api/profiles/` are siblings of `/api/`, and longest-prefix match sends `/api/ext/ai/decide` to a location declaring no limit — leaving the token-authenticated, Anthropic-cost-bearing surface and the 8 MB upload endpoint entirely unlimited. Add a tighter dedicated zone for `/api/ext/ai/`.
4. **Put every response header in `include snippets/security-headers.conf;`** and include it in each location that declares any `add_header`. `add_header` is inherited only if the current level declares none of its own — three CORS `add_header`s in `location /api/ext/` silently cancel server-level HSTS for the whole extension surface.
5. **Never add a CSP in nginx.** `add_header` appends, and browsers **intersect** two CSP headers, so a second copy that does not know the nonce blocks every inline script while both config files look correct.
6. **CORS fallback keyed on `$upstream_addr` being empty**, not on the app's header being absent:
   ```nginx
   map $upstream_addr $no_upstream        { ''  1; default 0; }
   map $http_origin   $ext_origin_ok      { '~^(chrome|moz)-extension://[a-z0-9-]+$' $http_origin; default ''; }
   ```
   emit the fallback only when `$no_upstream`. Keying on the header's absence reflects `https://evil.com` on real 200/401 responses, silently undoing `cors.ts:15`'s allowlist — the app **omits** the header for a disallowed origin, which is indistinguishable from "the app did not set it".
7. `client_max_body_size 1m` globally, **`8m` on the upload location** (`MAX_UPLOAD_BYTES` is 5 MB plus multipart overhead; a request at the real limit must be rejected by the app with the real message).
8. `proxy_read_timeout 180s` on `/api/ext/ai/`, **and** cap the client side so the app owns the failure: `new Anthropic({ apiKey, timeout: 45_000, maxRetries: 1 })` in `web/src/lib/ai/client.ts:39` plus an `AbortSignal.timeout(150_000)` from the route. `decide.ts:293` loops up to two `messages.create` calls and the SDK default `maxRetries: 2` means three attempts each — a bare `timeout: 120_000` permits ~720 s against a 180 s proxy read timeout.
9. `proxy_set_header Host $host;` — nginx's default is `$proxy_host`, and the app would see `Host: app:3000`.
10. **Exempt the e2e runner from `limit_req`** via `geo`/`map` on source address, or document that the 179 checks run against the app port and not through nginx. `rate=10r/m` on `/api/auth/` 429s the suite within seconds.
11. `location = /api/health`: own generous zone, `access_log off`, optionally `allow 127.0.0.1; allow <monitor>; deny all;`.
12. `location /.well-known/acme-challenge/ { root /var/www/certbot; }` and port 80 stays open forever, or renewal fails silently in 60 days.

Record explicitly in `DEPLOY.md`: a Compose override **cannot** drop a published port (`ports` merges by concatenation). Use `app: { ports: !reset [] }` (Compose ≥ 2.24) or keep the published port out of the base file.

---

## Step 10 — Postgres parity (the acceptance backbone)

Runner: `scripts/parity.sh` at the repo root, `cd`ing into `web/` once at the top so every `prisma` invocation resolves `prisma/schema.prisma`. Three databases on one server:

```
UNIT_URL   = …/jobfill_test?schema=public&options=-c%20timezone%3DUTC
E2E_URL    = …/jobfill_e2e?…
SHADOW_URL = …/jobfill_shadow?…       # disposable — migrate diff RESETS whatever this points at
export JOBFILL_DB_EXPECT=postgres
```

The unit suite needs its own database: `admin.test.mjs:345-364` demotes every admin and restores them several statements later, so an interrupted run on a shared database leaves the install with zero admins. `migrate deploy` creates the target database itself; no `CREATE DATABASE` step is needed.

**10.1 `web/scripts/db-parity.mjs`**

```js
export function assertProviderCommitted();          // reads prisma/schema.prisma CONTENT, requires "postgresql"
export async function assertNoDrift(opts);          // Check A when opts.shadowUrl, else Check B
export async function assertMigrationsApplied(prisma);
```

- `assertProviderCommitted()` reads the file's **current content**, not `git diff`. The committed value is `sqlite`, and `predev`/`prebuild` rewrite the tracked file on every dev boot, so a `git diff --exit-code` gate is unsatisfiable in both directions.
- Check A: `migrate diff --from-migrations ./prisma/migrations --to-schema-datamodel ./prisma/schema.prisma --shadow-database-url $SHADOW_URL --exit-code`, gated on **exit 0** (empty=0, error=1, non-empty diff=2 — never `-ne 1`).
- Check B: byte-diff `0_init/migration.sql` against `migrate diff --from-empty --to-schema-datamodel --script`. Only valid while there is one table-creating migration.
- **The failure message must say what to do**: *"schema.prisma has drifted. Add a NEW migration with `prisma migrate dev --create-only`. NEVER edit 0_init — its checksum is recorded in `_prisma_migrations` and editing it makes `migrate deploy` fail on every existing database."* Put the same line in `DEPLOY.md §2`.
- `assertMigrationsApplied` guards on `dbProvider() === 'postgres'` and skips loudly on SQLite (`_prisma_migrations` does not exist under `db push`). Predicate: `finished_at IS NOT NULL AND rolled_back_at IS NULL AND applied_steps_count > 0` for every directory. **This is the only check that notices migration 1 or 3 was skipped** — `migrate diff` cannot see triggers or functions, so "No difference detected" is fully compatible with layer 3 never having been installed.

**10.2 `lens.ts:157` case sensitivity.** Postgres `LIKE` is case-sensitive; SQLite's is not. Keep `contains: q` with the lowercase invariant, add the comment explaining that `mode: 'insensitive'` is deliberately unused (it does not exist in the SQLite-generated client and breaks `npm run typecheck` on every dev machine — verified: `QueryMode` appears 6× in the postgres client and 0× in the sqlite one).

The parity test splits in two:
- **Engine-agnostic:** `emailSchema.parse('Mixed.Case@X.com') === 'mixed.case@x.com'`, and `SELECT count(*) FROM "User" WHERE email <> lower(email)` is 0. That is the invariant `lens.ts` actually depends on.
- **Engine-specific:** assert `contains('MIXED')` returns 0 rows **only when `isPostgres()`**, documented as the divergence being pinned rather than as parity. The design's version — identical results on both engines — is guaranteed red on SQLite and would be deleted within a day.

**10.3 Correct the collation claim.** There *are* DB-side text orderings: `profiles.ts:27` `orderBy: [{ kind: 'asc' }, …]` and `aggregates.ts:89,155` `dayKey: { gte }`. All values are ASCII so the conclusion survives, but pin it: insert `Document` rows covering every `kind` value and assert identical ordering on both engines.

**10.4 `withoutAuditTriggers` crash window.** The Postgres branch already exists. Harden it: `ALTER TABLE … DISABLE TRIGGER USER` outside a transaction autocommits a catalog change, and a Ctrl-C before `finally` leaves `jobfill_test`'s AuditLog mutable indefinitely with `node --test` running files in parallel subprocesses. Wrap it:

```js
return rawPrisma.$transaction(async (tx) => {
  await tx.$executeRawUnsafe('ALTER TABLE "AuditLog" DISABLE TRIGGER USER');
  return fn(tx);
});
```
PG DDL is transactional, so a killed process rolls the catalog back for free and no `ENABLE` is needed on the failure path. Also recreate the **narrowed** SQLite trigger in the SQLite branch, or every test after the first tamper test runs against the old strict trigger.

**10.5 e2e harness.** Every script sources a new `scratchpad/lib.sh` and calls `same_db_or_die` first:

```bash
probe="dbcheck-$(date +%s%N)-$$@example.com"   # NOT $RANDOM (0..32767, collides with leftovers)
```
Extend `p8count.mjs`'s `userid` mode to print `id,createdAtIso`; assert the row was created in the last 60 s; delete the probe user afterwards. Add a `provider` mode. Add a `sealfail` mode printing **two** numbers (`matched failed`) and gate on `matched >= 1 && failed == 0` — the current form prints 0 both when everything verifies and when it looked at nothing.

**Delete the lenient assertion in `phase8.sh`** (`grep -q … && {pass++} || {note; pass++}`) — both branches increment `pass`, so it cannot fail, and it is precisely the check that would reveal the harness counting a different database. Audit the other eight scripts for the same shape.

**10.6 Typecheck under both clients.** `npm run typecheck` after generating the postgresql client and again after regenerating the sqlite one. This is the only mechanism enforcing the `mode: 'insensitive'` decision.

---

## Step 11 — `docs/DEPLOY.md`

Full post-edit outline, fixing the renumbering collision (the existing §6 "Three layers", §7 "Pre-flight" and §8 "What this system will never do" must survive, and the hard-constraints section stays **last**):

1 Environment · 2 Database & migrations · 3 First admin · 4 The image · 5 nginx and TLS · 6 Releasing · 7 Secrets and rotation · 8 Backups and restore · 9 Scheduled jobs · 10 Three layers protect the audit trail · 11 Pre-flight · 12 What this system will never do.

Content requirements that are not optional:

- **`JWT_SECRET` rotation is still not free after the split.** It is a pepper in four other places: `session.ts:21` (intended — everyone logs in again), `otp.ts:25` (outstanding OTPs stop matching; self-clearing), `mail-throttle.ts:30` (rate-limit counters reset; self-clearing), and `ingest.ts:37` `QuestionSeen.userToken` — **permanent and one-way**. Every user re-inserts a row, `QuestionStat.distinctUsers` double-counts, and counts inflate past the k-anonymity floor while the true contributor count is still below it. That is exactly the failure `sweep.mjs:20-27` refuses to sweep the table to avoid. Say *"rotate freely in an incident — the audit trail is untouched"* **and** name this cost. `STATS_LINK_SECRET` is the named follow-up and is not built.
- **`pg_restore --clean` correction.** `--clean` emits `DROP TABLE`, not `TRUNCATE`; a DROP fires no trigger and removes the table with its triggers, silently and successfully. The advice (restore into a fresh database and swap) is unchanged; the reason given must be the true one, or a reader concludes `--clean` is self-policing.
- **Backups are three pieces:** database, storage volume, and secrets (`AUDIT_SEAL_SECRET` + every verify-only key). A DB-only restore gives every user a résumé list where every download 404s. A restore with the wrong seal key reads as 100% tampered. Dump the database **first**, archive storage second — the inconsistency then lands on the harmless side (an orphan file, not a broken download).
- **Restore verification is the step people skip:** `db-invariants.mjs`, then `audit-reseal.mjs --status`, then `storage-audit.mjs`, all **before** serving traffic.
- **`Document.fileMissingAt` is documented in `schema.prisma` and written by nothing** (`lens.ts:66` is its only reference). Ship `web/scripts/storage-audit.mjs` (`npm run storage:audit`, report-only, `--stamp` to write) as the missing integrity sweep, and schedule it weekly.
- **`sweep.mjs --apply` deletes rows, never files.** Every abandoned signup leaks its uploads forever. Monitor free space until the orphan list is acted on.
- **First-deploy ordering** (the invariant proof is vacuous on an empty table only under the *old* script; under the rewritten one it is not — but the seed still gates on SMTP): `migrate deploy` → `db:invariants` → start app → register and verify `ADMIN_EMAIL` through the UI → `seed:admin` → re-run `db:invariants`.
- **`migrator exited with code 0`** mid-log is a one-shot completing, not a crash. The bad line is `dependency failed to start: … exited (1)`.
- **Docker does not restart on `unhealthy`.** It gates `depends_on` and shows in `ps`. Anyone adding `autoheal` or `depends_on: condition: service_healthy` changes that; the latter can deadlock bring-up on a DB blip.
- **`CSP_MODE` is inlined at build time**; flipping it requires a rebuild.
- Migration directories must stay ordered; pad from the tenth.

---

## Step 12 — Acceptance runbook

Every step has an observable pass/fail. The first failure stops the run.

| # | Command | PASS |
|---|---|---|
| 1 | `npm test -w web && npm test -w extension` (SQLite baseline, before any change) | 75/75 and 45/45. A red baseline would be misattributed to Postgres later. |
| 2 | `git ls-files web/prisma/migrations/migration_lock.toml` | prints the path (it is tracked) |
| 3 | `npm run typecheck -w web` | exit 0 |
| 4 | `grep -c JWT_SECRET web/src/lib/admin/audit.ts` | `0` |
| 5 | `npm test -w web` after Step 1 | 75/75, including the four new layer-4 scans and the migration-ordering test |
| 6 | `node web/scripts/db-invariants.mjs` (SQLite) | six probe lines, all as expected; re-key line reads `open`; exit 0 |
| 7 | `node web/scripts/pg-local.mjs nuke && node web/scripts/pg-local.mjs start` | prints `DATABASE_URL`; `status` reports UP |
| 8 | `psql "$UNIT_URL" -c "SHOW timezone"` | `UTC` (via the URL `options` parameter, not the server default) |
| 9 | `DATABASE_URL=$UNIT_URL npm run db:provider -w web && node scripts/db-parity.mjs --assert-provider` | provider in the file is `postgresql` |
| 10 | `node scripts/db-parity.mjs` (Check B, offline byte-diff of `0_init`) | identical |
| 11 | `DATABASE_URL=$UNIT_URL npx prisma migrate deploy --schema prisma/schema.prisma` (and again for `$E2E_URL`) | 4 migrations applied |
| 12 | `assertMigrationsApplied` | all four rows `finished_at NOT NULL`, `rolled_back_at NULL` |
| 13 | `node scripts/db-parity.mjs --shadow-database-url "$SHADOW_URL"` | `No difference detected.` exit 0. **Never interpolate `$DATABASE_URL` here — `migrate diff` resets what it points at.** |
| 14 | `DATABASE_URL=$UNIT_URL node scripts/db-invariants.mjs --apply` | triggers present **and `tgenabled='O'`**; material UPDATE, nullable-column forgery, DELETE, TRUNCATE, bare-seal-rewrite all blocked with SQLSTATE `23001` and `/append-only/`; re-key path **open**; INSERT allowed; `SHOW timezone` UTC; exit 0. **This is the step that returns a false green today.** |
| 15 | `DATABASE_URL=$UNIT_URL npm test -w web` | 75/75 |
| 16 | re-run 14 against `$UNIT_URL` | all triggers still `tgenabled='O'` (proves the unit suite left nothing disabled) |
| 17 | `npm run typecheck -w web` with the postgres client, then regenerate sqlite and repeat | exit 0 both times |
| 18 | `DATABASE_URL=$E2E_URL npm run dev -w web` | boot banner prints `env=… db=postgres@…` with **no secret and no password** |
| 19 | register + verify `ADMIN_EMAIL` via API, then `DATABASE_URL=$E2E_URL ADMIN_EMAIL=… node scripts/seed-admin.mjs` | "Promoted"; re-run is idempotent; `p8count.mjs sealfail cli:seed-admin` prints `1 0` (matched ≥1, failed 0) |
| 20 | `npm run audit:status -w web` | histogram sums to the table total; `rows still verifying under a previous key: 0`; `needs-migration: 0` |
| 21 | Migration rehearsal on a copy of the dev SQLite DB: set `AUDIT_SEAL_SECRET_LEGACY_JWT` = current `JWT_SECRET`, mint a new `AUDIT_SEAL_SECRET`, run `npm run audit:reseal` | refuses with exit **3**, naming the exact number of unverifiable rows (do not assume 3 or 4 — read it) |
| 22 | `npm run audit:reseal -- --apply --accept-unverifiable=<n from step 21>` | exit 0; every batch line reports `cas N verified N`; attestation row appended; `AppConfig.auditResealedAt` set |
| 23 | `npm run audit:status` | `rows still verifying under a previous key: 0` |
| 24 | remove `AUDIT_SEAL_SECRET_LEGACY_JWT`, restart, open `/admin/audit` | the unverifiable rows read **red** (`invalid`, via the retired-sentinel branch), the dashboard count equals `n`, nothing reads amber |
| 25 | Attack rehearsal: `UPDATE "AuditLog" SET seal='x', sealKeyId=md5(random()::text)` over 10 rows, then reload `/admin/audit` | the trigger **permits** the UPDATE and the dashboard count **rises by 10** (red, `unknown-key`). If the count does not move, `auditTamperCount()` was not fixed. Do this on `jobfill_test`, never on a real trail. |
| 26 | `phase2 phase3 phase5 phase7 phase8 support authfix regfix bf` against `$E2E_URL` | 179/179, and every script printed `provider: postgres` from `same_db_or_die` |
| 27 | `DATABASE_URL=$E2E_URL node scripts/db-invariants.mjs` (populated trail) | exit 0 |
| 28 | `node scripts/sweep.mjs` (dry run) | reports a non-zero `AuditLog rows … (append-only; never swept)` |
| 29 | `GET /admin` as the seeded admin | 200; tamper count matches step 20. A non-zero count here means the seal broke across engines — the highest-value signal in the run |
| 30 | `npm run build -w web && ls -l web/.next/standalone/web/server.js` | the file exists. **Nobody has ever produced a standalone bundle for this app** — `.next/diagnostics/build-diagnostics.json` read `{"buildStage":"static-generation"}` and there is no `standalone/`. Every Dockerfile `COPY` line is an inference until this passes. |
| 31 | `ls -l web/.next/standalone/web/preflight.mjs && node web/.next/standalone/web/preflight.mjs --prod` | file exists (the glob found exactly one `server.js`); exits non-zero listing every production problem in the dev environment, and prints **no secret values** |
| 32 | `curl -sI http://localhost:3000/dashboard \| grep -iE 'x-frame\|x-content-type'` | both present on the 307, or middleware is amended to set them |
| 33 | `curl -s http://localhost:3000/login \| grep -o 'nonce="[^"]*"' \| head` | ≥1 match. Zero matches with CSP enforcing is a blank page. |
| 34 | `npm run dev -w web` with CSP in the build | no `unsafe-eval` violation in the console; HMR works |
| 35 | restore the dev box: `pg-local stop`, `unset JOBFILL_DB_EXPECT`, `DATABASE_URL=file:./dev.db npm run db:provider -w web`, `npx prisma generate`, `npm test -w web` | 75/75 on SQLite. `web/prisma/schema.prisma` **will be dirty** — that is expected, it is a machine-written line. |

Steps 36–43 run **on the Linux VPS or a Linux CI runner**, not here (§13):

| # | Command | PASS |
|---|---|---|
| 36 | `docker compose build` | image builds; the two `RUN ls -l` assertions (query engine in runner, schema-engine **and** query engine in migrate) both succeed; `assert-db-provider.mjs` reports `postgresql` |
| 37 | `docker compose config` | resolves; no `version:` warning; `DATABASE_URL` contains `options=-c timezone=UTC` |
| 38 | `docker compose run --rm app node preflight.mjs --prod` | exit 0 against the real `.env` |
| 39 | `docker compose up -d` on a machine with **no** volumes and **no** certificates | `db` healthy → `migrator` exits 0 → `app` starts. nginx starts (upstream resolves, placeholder cert loads). If any of these fail, the "clean machine" criterion is not met. |
| 40 | `docker compose exec app node -e "console.log(process.env.HOSTNAME)"` | `0.0.0.0` |
| 41 | `docker compose ps` | `app` reports **healthy** (proves the loopback healthcheck reaches the bound socket) |
| 42 | upload a 3 MB PDF through the UI | succeeds (nginx `client_max_body_size`); a 6 MB file is rejected **by the app** with the readable JSON message |
| 43 | `curl -s --max-time 3 http://<vps-public-ip>:3000/api/health` | connection refused — nothing reaches Node except through nginx |
| 44 | log in over `https://<domain>` | session persists (Secure cookie + real TLS); over `http://<vps-ip>:3000` the login loop is expected and is why 43 exists |

Sign-off requires 1–35 green here and 36–44 green on Linux.

---

## Step 13 — What cannot be verified on this machine

| Cannot verify | Why | Fallback proof |
|---|---|---|
| Any `docker` / `docker compose` command, image build, layer contents, `.dockerignore` behaviour, volume ownership, `HEALTHCHECK`, `depends_on` gating | `docker: command not found`; no daemon | Steps 36–43 gated in Linux CI **before the first deploy**. Until CI exists, the Dockerfile is unproven — say so in the PR. Nothing in Steps 0–7 depends on it. |
| Prisma Linux engine (`libquery_engine-debian-openssl-3.0.x.so.node`, `schema-engine-debian-*`) | Windows box generates Windows engines | The two `RUN ls -l` lines in the builder/migrate stages are the proof, executed at image build. |
| `.next/standalone` layout on Linux | Never built anywhere yet | Step 30 proves the layout on Windows; the Linux layout is identical because `outputFileTracingRoot` is the same monorepo root. Re-verify at step 36. |
| nginx config validity, `add_header` inheritance, `limit_req` inheritance, CORS maps, HSTS, certbot, ACME renewal | No nginx, no domain, no TLS | `nginx -t` in a Linux CI job with a stub upstream and the placeholder cert. Behavioural checks are steps 42–44 on the VPS. |
| Browser CSP enforcement, `Secure`-cookie rejection over plain HTTP, HSTS caching | No browser harness | Steps 32–34 are curl-level. The `http://<vps-ip>` login loop (step 44) is the behavioural check and is expected to fail — that is the point of binding to loopback. |
| systemd timers, cron, `certbot renew` | Windows | Documented in `DEPLOY.md §9`; `systemctl list-timers certbot.timer` is a VPS step. |
| Real SMTP delivery, `requireTLS` negotiation | No relay | `MAIL_DRIVER=console` for local runs; SMTP is proven by the first successful `ADMIN_EMAIL` verification on the VPS (step 19's production equivalent), which is deliberately the step that blocks the deploy if SMTP is wrong. |
| Postgres 17 **in Docker** with `POSTGRES_INITDB_ARGS` | No Docker | `web/scripts/pg-local.mjs` (embedded PostgreSQL 17.10, no Docker, no system install) proves everything that matters about the engine: `0_init`, migrations 1/2/3, the plpgsql triggers, SQLSTATE `23001`, `to_jsonb` row comparison, `TRUNCATE` blocking, `ON CONFLICT` atomicity, `roleMutex` isolation under real concurrency, 32-bit `INTEGER` overflow, `LIKE` case sensitivity, and `TIMESTAMP(3)` round-tripping. **This is the acceptance backbone and it runs here.** Only the container packaging around it does not. |

Known 32-bit `INTEGER` limit to record in `DEPLOY.md` rather than fix now: `QuestionStat.occurrences` (global, cross-user, never swept — reaches 2.1e9 first), `AppConfig.roleMutex`/`flagsVersion`, and the `*Micros`/`*Tokens` accumulators. It fails hard on Postgres (`22003`) and silently succeeds on SQLite. Widen to `BigInt` next time the schema is touched for another reason.

---

## Step 14 — Findings declined, with reasoning

1. **"Make `/api/health` liveness-only because the healthcheck gates nothing"** (docker attack, medium). Declined. The DB probe is retained because Step 6 gives it a config check that catches `env()` throwing and a migrations-applied check — both of which are real production states where a liveness-only endpoint is a green light on a dead app. The DoS concern is answered by coalescing, the 10 s memo, the dedicated nginx zone, and the optional `allow`/`deny` block, not by removing the check.

2. **"Declare `sealKeyId` required in the Prisma model"** (reseal attack, medium). Declined as stated. A required field with a database-level default makes `migrate diff` permanently non-empty, and drift-free `migrate diff` is the acceptance backbone. The protection is preserved by the repo-scan assertion in Step 1.5 (every `auditLog.create(` mentions `sealKeyId`), which catches the same mistake at the same point in the build.

3. **Widening the seal material to cover `targetLabel`, `ip`, `actorRole`** — deferred to `sealVersion: 2`, new rows only. This is a live gap: `admin/audit/page.tsx:52` renders `r.targetLabel ?? r.targetType` and that field is unsealed. It is not closed in the backfill because re-attesting those fields as they stand would mint a valid v2 seal over any pre-existing forgery and destroy the only evidence — the v1 seal being overwritten. The trigger enforces the deferral by treating `sealVersion` as row material.

4. **`AUDIT_SEAL_SECRET` falling back to `JWT_SECRET`** — declined, unchanged from the design. A fallback is silent at the moment of harm and gives every future real tamper event a standing innocent explanation. The migration affordance is the verify-only slot.

5. **`audit:reseal` as a literal reseal alias / `--force` / `--repair`** — declined. `--accept-unverifiable=<exact count>` is the only acknowledgement, typed at a terminal, and it must refuse when the count changes.

6. **`isolationLevel: 'Serializable'` on the `roleMutex` transactions** and **adding a unique-key column to any of the five `update:` payloads** — declined as regressions. READ COMMITTED plus the `AppConfig` row lock already serialises correctly (proved under real concurrency: mutual demotion → one refused, one admin remaining), and all five upserts currently compile to native `INSERT … ON CONFLICT DO UPDATE` (12 concurrent upserts, 0 rejected, count exactly 12). Touching either drops them to racy find-then-write or introduces unretried `40001`s.

7. **`STATS_LINK_SECRET`** (splitting the `QuestionSeen` pepper out of `JWT_SECRET`) — named, documented in `DEPLOY.md §7`, **not built** in Phase 6. It is a fifth key and a second backfill; the cost of `JWT_SECRET` rotation is documented instead.