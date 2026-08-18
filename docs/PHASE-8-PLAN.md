Read all seven files plus `db.ts`, `middleware.ts`, `.eslintrc.json`, `package.json`, the auth routes, `validation/ext.ts`, and the live `dev.db` DDL. Three facts from the code change the plan and are reflected throughout:

- **`schema.prisma` has already drifted ahead of the database.** Lines 29/34/39 declare `role`, `disabledAt`, `sessionEpoch`; the live `User` table is `(id, email, passwordHash, emailVerifiedAt, anthropicKeyEnc, createdAt, updatedAt)`. Any baseline taken `--from-schema-datamodel` bakes in columns that were never created.
- **`/api/auth/register` Branch 1 is a password-free path to a session** (`startPending({userId: existing.id})` on a verified account, then `/resend` → `/verify` → `startSession`). Phase 8 turns that into console takeover.
- **`.eslintrc.json` has `"ignorePatterns": [..., "scripts/"]`**, and `prisma/migrations/` does not exist, and `package.json` has no `test` script.

---

# PHASE 8 — FINAL IMPLEMENTATION PLAN

## Resolution ledger

> This document is the plan Phase 8 was built from, published alongside the adversarial reviews it
> answers (`PHASE-8-ATTACKS.md`, which carries its own ledger with the status of all 48 findings).
> A plan states intent, and intent and code drift. The table below records which of this plan's
> load-bearing commitments are actually present in the shipped code, verified by reading it at
> commit `e9fd035` (18 August 2026). Where the prose below says something the code does not do, the
> correction is listed here **and** the sentence itself has been rewritten in place rather than left
> standing — a plan that asserts a control it does not have is the same failure as a security
> finding published with no status.
>
> Anything still open is named without restating how to reach it.

| # | Commitment | Status | Where |
|---|------------|--------|-------|
| 1 | Register Branch 1 hands out no usable pending cookie (§ROLES_AND_REVOCATION 0) | ✅ Shipped | `web/src/app/api/auth/register/route.ts:45-62` — a decoy cookie bound to a subject that does not exist, so the enumeration property is kept and the takeover is not |
| 2 | `roleMutex` taken first in every role/enable mutation, in one module (§3) | ✅ Shipped | `web/src/lib/admin/roles.ts:36-41` |
| 3 | The ≥1-admin count requires verified **and** enabled (§3) | ✅ Shipped | `web/src/lib/admin/roles.ts:22-26` |
| 4 | `setRole` refuses to promote an unverified account (§3) | ✅ Shipped | `web/src/lib/admin/roles.ts:70-71`; `web/scripts/seed-admin.mjs` refuses the same case |
| 5 | The guard is asserted per leaf, never per layout (§PRIVACY_PROJECTIONS 4) | ✅ Shipped | `web/src/lib/admin/guard.ts:42-63`; no `route.ts` under `(admin)`, no `'use server'` in `web/src` |
| 6 | `SessionClaims` carries `epoch`; a pre-epoch cookie fails closed (§1) | ✅ Shipped | `web/src/lib/auth/session.ts:60,106-111,150` |
| 7 | One normative tier table, iterated by the boundary test (§PRIVACY_PROJECTIONS 1, 8) | ✅ Shipped | `web/src/lib/admin/lens.ts:60-140`; `web/test/admin.test.mjs:256-292` |
| 8 | The support lens is parameterised by field group; no omnibus reader (§6) | ✅ Shipped | `web/src/lib/admin/support.ts:83-91,263-320`; `web/test/admin.test.mjs:566` |
| 9 | k folded per cell, inside the query layer (§7) | ✅ Shipped | `web/src/lib/admin/aggregates.ts:60-61` |
| 10 | No admin projection selects a NEVER column; the derived values are materialised at write time (§3) | ✅ Shipped | `web/src/lib/admin/lens.ts:79,153,272-297`; `web/test/admin.test.mjs:282` |
| 11 | The audit row is committed before the capability exists (§AUDIT_LOG 2) | ✅ Shipped | `web/src/lib/admin/support.ts:184-242` |
| 12 | AuditLog append-only in four layers (§AUDIT_LOG 3) | ⚠️ Three of the four | `web/src/lib/db.ts:14-41`, `web/prisma/migrations/1_audit_log_immutable/`, `web/test/admin.test.mjs:117-195`. The module boundary is still not enforced over `web/scripts/` — see correction (c) |
| 13 | The hash chain is the cuttable piece (§AUDIT_LOG 3) | ✅ Cut, as planned | Replaced by a per-row HMAC keyed outside the database: `web/src/lib/admin/seal.ts`, `web/shared/seal-core.mjs` |
| 14 | `disabledAt` enforced on `/login`, `/resend` and `/verify` (§4) | ✅ Shipped, with one deliberate placement change | see correction (a) |
| 15 | `db-invariants` wired into `predev`, `db:push`, `db:migrate`, `db:deploy` and `seed:admin`, plus a boot probe in `db.ts` (§AUDIT_LOG 3) | ⚠️ Not as written | see correction (b) |
| 16 | The invariants script creates the `AppConfig` singleton (§AUDIT_LOG 3) | ⚠️ Not as written | see correction (d) |
| 17 | A 14-day `QuestionSeen` sweep, adopted in place of salt rotation (§Medium/low findings) | ⚠️ Not shipped | see correction (e) |
| 18 | `REPORT_TZ` compared against the stored `dayKeyTz` at boot (§SCHEMA, §AUDIT_LOG 3) | ⚠️ Not shipped | the zone lives in `AppConfig.dayKeyTz` and is read through `web/src/lib/admin/flags.ts:23,37`; nothing compares it to prior keys or warns on a change |
| 19 | `scripts/backfill-phase8.mjs` | ➖ Not shipped | the permanent health tile did ship (`web/src/lib/admin/aggregates.ts:215`), so an un-backfilled table is visible rather than silent |
| 20 | `stats.export` / `audit.export` | ➖ Not built | no export surface exists in `web/src` |
| 21 | Bind the OTP row to the pending cookie (a `challengeId` on `OtpCode`) | ⚠️ Open | tracked privately |
| 22 | An audit row on admin session issuance | ⚠️ Open | the vocabulary entry exists at `web/src/lib/admin/audit.ts:28`; nothing writes it |

### Where this document and the code disagree

Five statements in the text below described a control that did not ship in the form written. Each
is corrected in place; they are collected here so the delta is legible without re-reading the plan.

**(a) `disabledAt` on the auth flow (§ROLES_AND_REVOCATION 4).** The plan said login returns its
403 *before* `checkSendRate`/`issueOtp`, which implied *before the password is checked*. The code
places it after password verification and before the mailer, on purpose: a 403 handed to an
unauthenticated caller is a disabled-account enumeration oracle. The substance the plan wanted — a
banned account can no longer make the server send it mail, and never reaches `startSession` — holds
either way. The sentence has been rewritten to describe the real order and the reason for it.

**(b) Wiring of `db-invariants` (§AUDIT_LOG 3).** The script exists and does what the plan asked of
it — provider-branched, idempotent, and it proves the rule by attempting the forbidden writes rather
than by reading DDL (`web/scripts/db-invariants.mjs`, exercised at `web/test/admin.test.mjs:170`).
It is **not** wired into `predev`, `db:push` or `db:migrate`, and `web/src/lib/db.ts` runs no
boot-time trigger probe and prints no startup banner. In deployment it runs from the migrate
entrypoint (`docs/DEPLOY.md`), so production is covered; a developer's `db:push` is not.

**(c) The `scripts/` exemption (§AUDIT_LOG 3).** `web/.eslintrc.json` still carries
`"ignorePatterns": [..., "scripts/"]`, and the standalone scripts construct their own Prisma client
rather than importing the extended one. Layers 2 and 3 remain in force; layer 1 does not extend to
that tree. This is an insider control — it needs shell access to the host — and it is the same
finding as ledger row 3 in `PHASE-8-ATTACKS.md`. Tracked privately.

**(d) Creation of the `AppConfig` singleton (§AUDIT_LOG 3).** The invariants script does not create
it. `ensureAppConfig()` exists at `web/src/lib/admin/flags.ts:41-47` but has no caller, so in
practice the row is created by `web/scripts/seed-admin.mjs:63-66` alone. A database that never ran
`seed:admin` still fails closed on every role mutation, which is the correct direction, but it fails
as a generic 500 rather than the named error this plan specified.

**(e) The `QuestionSeen` sweep (§Medium/low findings not fixed).** The plan records a 14-day sweep
as adopted in exchange for declining salt rotation. Neither shipped: `web/scripts/sweep.mjs:124-127`
deliberately leaves the table alone. What did ship is a *per-question* salt rather than a global one
(`QuestionSeen` in `web/prisma/schema.prisma`), which narrows the residual risk without closing it.

---

**Normative artifact.** This document supersedes the three proposals. Where they disagreed (tier of `Profile.name` / `ApiToken.label` / document filenames, goldmine source table, value of k, `SessionClaims` shape, `AuditLog` model, support-view expiry), the resolution here is the only one. `docs/PHASE-8-PRIVACY.md` is this text; the boundary test iterates the tier table in §PRIVACY_PROJECTIONS rather than a hand-written constant, so "the documents disagreed" cannot become a shipping decision.

**The rule, in one paragraph.** An admin is an operator: they act on accounts and read aggregates. Every column is assigned to exactly one of `DEFAULT` / `SUPPORT` / `NEVER`, and that assignment lives as a frozen Prisma `select` in one module. Admin pages and routes are structurally incapable of importing `@/lib/db`. Reading a `SUPPORT` field requires a capability value that cannot be constructed without an `AuditLog` row already committed, and the capability is parameterised by field group so the log cannot attest to a narrower read than occurred. No admin path selects a `NEVER` column at all — the derived values that used to require it are materialised at write time.

---

## SCHEMA

**Every change below is additive.** No table is dropped, no column is dropped, no column is made `NOT NULL` after the fact, no type is narrowed. Every added column is either nullable or carries a constant default — the two forms SQLite's `ALTER TABLE ADD COLUMN` accepts against a populated table without a rebuild. New models are `CREATE TABLE`. No native enums, no `@db.*`, no scalar lists. The database is never reset.

### Changed: `User`

```prisma
model User {
  id              String    @id @default(cuid())
  email           String    @unique
  passwordHash    String
  emailVerifiedAt DateTime?

  /// "user" | "admin". Admins are OPERATORS, not readers. NEVER placed in the
  /// session JWT: a role claim is a 7-day-stale copy of an authorisation
  /// decision. requireAdmin() re-reads this column on every request.
  role String @default("user")

  /// Set when an admin disables the account. Checked in getCurrentUser(),
  /// authenticateExt(), /api/auth/login, /resend and /verify — so access stops
  /// on the next request, not at the next token or cookie expiry.
  disabledAt       DateTime?
  disabledReason   String?
  /// Plain String, deliberately not a relation: a self-referential FK with a
  /// referential action would let removing one admin mutate other users' rows.
  disabledByUserId String?

  /// Session revocation nonce, copied into the JWT as `ep` and compared on
  /// every read. Incrementing invalidates every outstanding cookie for this
  /// user without paying for a session table. Default 1 in exactly one place.
  sessionEpoch Int @default(1)

  /// Watermark for the dismissible announcement banner. Read for free — it is
  /// in the select getCurrentUser() already performs.
  announcementSeenVersion Int @default(0)

  /// Throttled activity stamp (written only when the stored value is >15 min
  /// old) from getCurrentUser() and authenticateExt(). Powers "active users".
  lastSeenAt DateTime?

  /// Presence-of-key derived at WRITE time so no admin query ever selects
  /// anthropicKeyEnc. Backfilled from `anthropicKeyEnc IS NOT NULL`.
  anthropicKeySetAt DateTime?

  /// Counts toward the k-anonymity floor. Recomputed nightly by scripts/sweep.mjs:
  /// role='user' AND disabledAt IS NULL AND emailVerifiedAt IS NOT NULL
  /// AND createdAt < now-30d AND applicationLog count >= 5.
  /// An account the observer can create must never raise the anonymity floor.
  statsEligible Boolean @default(false)

  // Anthropic key for AI drafting (Phase 5). Encrypted at rest.
  anthropicKeyEnc String?

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  otpCodes    OtpCode[]
  profiles    Profile[]
  apiTokens   ApiToken[]
  aiUsage     AiUsageDaily[]
  errorEvents ErrorEvent[]

  @@index([createdAt])
  @@index([role, disabledAt])
  @@index([lastSeenAt])
  @@index([statsEligible])
}
```

### Changed: `Profile`

```prisma
  /// Derived at write time in the same transaction that bumps aiContextVersion,
  /// so no admin query ever selects writingSample. Reported to the console
  /// BANDED ('empty' | 'short' | 'ok'), never as an exact count — an exact
  /// character count confirms a candidate text and detects edits.
  writingSampleChars  Int       @default(0)
  writingSampleSetAt  DateTime?
```

### Changed: `Document`

```prisma
  /// Stamped by the nightly integrity sweep when storagePath does not resolve.
  /// Answers "is the file actually there?" without any admin path holding a
  /// filesystem capability.
  fileMissingAt DateTime?
```

### Changed: `ApplicationLog`

```prisma
  /// Denormalised from Profile.userId. Required for the per-cell k-fold and for
  /// statsEligible. May be COMPUTED inside aggregates.ts; may never be RETURNED
  /// alongside siteDomain/site/jobTitle/jobUrl — see the AggRow rule.
  userId String?

  /// Lowercased host derived server-side from jobUrl, falling back to a mapped
  /// `site`. The ONLY site identifier an aggregate may group by. `site` as sent
  /// by the extension is unvalidated 120-char free text and stays SUPPORT-tier.
  siteDomain String?

  /// Report-timezone calendar day, "YYYY-MM-DD". Every time-window filter uses
  /// this, not createdAt — it is indexed, portable, and honours REPORT_TZ.
  dayKey String?

  @@index([userId, dayKey])
  @@index([dayKey])
  @@index([siteDomain, dayKey])
```

### Changed: `DecisionCache`

```prisma
  @@index([createdAt])   // for count/aggregate windows and the expiry sweep
```

### Changed: `OtpCode`

```prisma
  /// Binds this code to the browser that requested it: the pending JWT carries
  /// the same value and consumeOtp() requires the match. Without it, a code
  /// issued for one challenge is redeemable by any holder of a pending cookie.
  challengeId String?

  @@index([challengeId])
```

### New: `AppConfig`

```prisma
/// Global configuration AND the lock target for every role/enablement change.
/// Exactly one row, id "singleton" — the fixed primary key IS the constraint.
///
/// Typed columns rather than a key/value table: defaults live in the schema,
/// reading every flag is one primary-key lookup, and adding a flag is a
/// reviewed migration instead of an untracked row insert.
model AppConfig {
  id String @id @default("singleton")

  /// Global AI kill switch. Gates /api/ext/ai/decide AND /api/ext/ai/draft.
  aiEnabled         Boolean @default(true)
  registrationOpen  Boolean @default(true)
  /// Operational notice. Non-dismissible: an outage banner you can dismiss is
  /// one nobody reads.
  maintenanceBanner String?

  /// Dismissible announcement. Editing the body increments the version, which
  /// re-shows it to everyone who dismissed the previous one.
  announcementBody    String?
  announcementVersion Int     @default(0)

  /// Bumped by flag/announcement writes only. The flag cache keys off this.
  flagsVersion Int @default(0)

  /// NOT configuration: a lock target. Every role change, enable/disable, and
  /// support-grant open bumps this as the FIRST statement of its transaction,
  /// serialising those transactions on one row's write lock. Correct on
  /// Postgres at READ COMMITTED and on SQLite (write txns are exclusive),
  /// with no retry loop and no Serializable isolation.
  roleMutex Int @default(0)

  /// Timezone the dayKey column was written under. Compared to REPORT_TZ at
  /// boot; a mismatch is a loud warning plus a --rekey backfill, not silent
  /// mixed day boundaries.
  dayKeyTz String @default("UTC")

  /// Opportunistic sweep throttle. See scripts/sweep.mjs.
  lastSweepAt DateTime?

  updatedAt DateTime @updatedAt
}
```

### New: `AuditLog`

```prisma
/// APPEND-ONLY. FINAL SHAPE — the immutability trigger blocks any future
/// migration that touches existing rows, so this model is frozen on the day it
/// ships. The one sanctioned escape is documented in prisma/migrations/README.md:
/// a migration may DROP TRIGGER, alter, and recreate, in a single transaction,
/// and doing so is recorded out of band.
///
/// Deliberately has NO relation to User. onDelete: Cascade would let removing
/// an account erase the record of what was done to it; onDelete: Restrict would
/// invert the dependency and push someone toward writing a delete path; and a
/// cascade would fire the immutability trigger and abort the parent delete.
/// Actor and target identity are denormalised snapshots so the log stays
/// legible after its subjects are gone.
///
/// No updatedAt and no deletedAt: an @updatedAt field is a declaration that
/// rows mutate, and its absence is documentation.
model AuditLog {
  id String @id @default(cuid())

  /// null for CLI/system actors; actorEmail is then "cli:<script>".
  actorUserId String?
  actorEmail  String
  actorRole   String

  /// Closed set — one key of AUDIT_ACTIONS. Namespaced "noun.verb".
  action String

  /// "user" | "profile" | "apiToken" | "config" | "supportGrant"
  /// | "siteAdapter" | "auditLog" | "system"
  targetType String
  targetId   String?
  /// The ONE human label allowed, and only ever an email or an admin-authored
  /// key (flag name, domain). Never user content.
  targetLabel String?

  /// Set on every row produced inside a support grant.
  supportGrantId String?

  /// JSON-encoded payload, shape-validated per action by a Zod schema BEFORE
  /// write. String, not Json: Prisma's Json type is unavailable on SQLite.
  /// Ids, counts, booleans and closed-set strings only — never user content,
  /// and never admin prose describing user content.
  metadata String?

  /// Request forensics. `ip` is truncated to /24 (v4) or /64 (v6).
  ip        String?
  userAgent String?

  /// HMAC-SHA256(AUDIT_SEAL_KEY, canonicalJson(row minus seal)).
  ///
  /// NOT a hash chain. A chain's prevHash read is a read-modify-write on a
  /// global tail: concurrent appends fork it and verification reports tampering
  /// that never happened, which trains the operator to ignore the one alarm
  /// that matters. A per-row seal detects edits with no ordering dependency and
  /// cannot produce a false positive. It defends the DB-access-without-env-access
  /// case (a dump, a restore, a compromised database host); it does not defend
  /// against root on the app server, and the README says so.
  seal String

  createdAt DateTime @default(now())

  @@index([createdAt, id])
  @@index([actorUserId, createdAt])
  @@index([targetType, targetId, createdAt])
  @@index([action, createdAt])
  @@index([supportGrantId])
}
```

### New: `SupportGrant`

```prisma
/// A time-boxed, step-up-authenticated authorisation for ONE admin to read ONE
/// user's SUPPORT-tier fields, narrowed to declared field groups. Creating a
/// row is itself audited; every read performed under it writes another row.
///
/// No relation to User, for the same reason as AuditLog.
model SupportGrant {
  id            String @id @default(cuid())
  adminUserId   String
  adminEmail    String
  subjectUserId String
  subjectEmail  String

  /// "fill-bug" | "cost-dispute" | "abuse-report" | "data-correction"
  /// | "account-recovery"
  category String
  /// External ticket reference. Charset-restricted, no prose.
  reference String?
  /// Optional 200-char note. Visible ONLY to its author, never on the shared
  /// grant list, never in an export, never in AuditLog.metadata. Admin-authored
  /// text is NOT automatically safe: what matters is what the text is about,
  /// and an admin who has just read a user's answers will write about them.
  privateNote String?

  expiresAt DateTime
  revokedAt DateTime?
  /// "manual" | "expired" | "superseded"
  closedBy  String?
  readCount Int       @default(0)

  /// Subject notification is a tracked obligation, not a side effect. A grant
  /// whose subject was never told renders red at the top of /admin/support.
  notifiedAt     DateTime?
  notifyFailedAt DateTime?

  createdAt DateTime @default(now())

  @@index([subjectUserId, createdAt])
  @@index([adminUserId, createdAt])
  @@index([expiresAt])
  @@index([notifiedAt])
}
```

### New: `AiUsageDaily`

```prisma
/// Server-observed AI spend, pre-aggregated at (user, day) and NOWHERE FINER.
/// There is deliberately no per-call row: the finest thing an admin could
/// browse is "user X spent $0.14 on 2026-08-14". No row ties a cost to a job,
/// a site, or a question, because that row is never created.
///
/// Authoritative over ApplicationLog's cost columns: a user who closes the tab
/// after a decide call never POSTs /applications/log, so extension-reported
/// figures systematically under-count.
model AiUsageDaily {
  id String @id @default(cuid())

  dayKey String
  userId String
  user   User   @relation(fields: [userId], references: [id], onDelete: Cascade)

  calls              Int @default(0)
  cacheHitQuestions  Int @default(0)
  cacheMissQuestions Int @default(0)

  inputTokens         Int @default(0)
  outputTokens        Int @default(0)
  cacheReadTokens     Int @default(0)
  cacheCreationTokens Int @default(0)
  estimatedCostMicros Int @default(0)

  parseRetries      Int @default(0)
  parseFailures     Int @default(0)
  degradedDecisions Int @default(0)

  updatedAt DateTime @updatedAt

  @@unique([dayKey, userId])
  @@index([dayKey])
  @@index([userId, dayKey])
}
```

### New: `QuestionStat` + `QuestionSeen`

```prisma
/// THE GOLDMINE. Global, cross-user, content-free by construction: no userId,
/// no profileId, no jobUrl, no site, no answer. A row is a question EMPLOYERS
/// ask — never anything a user wrote. Nothing here can be filtered down to one
/// person because nothing here records a person.
///
/// NOT built from DecisionCache: that table holds only choice/select questions
/// the AI successfully decided (excluding every freetext question and everything
/// that fell straight to Layer 3 — precisely the "unmatched" set), every row
/// carries profileId, and rows expire on a 90/14/7-day ladder so counts would
/// silently decay.
model QuestionStat {
  id String @id @default(cuid())

  /// sha256(normaliseForCache(redacted text)). Reuses lib/ai/cache-key.ts.
  questionHash String @unique

  /// Normalised, redacted text, capped at 300 chars. NULL when quarantined —
  /// the rows most likely to contain a name, employer or suburb do not store
  /// their text at all, so exclusion is a property rather than a WHERE clause.
  /// Written once on create, never updated: first writer wins.
  text String?

  /// "choice" | "select" | "freetext" | "other"
  kind String @default("other")

  occurrences Int @default(0)
  layer2Count Int @default(0)
  /// Reached Layer 3 — the human typed it. The strongest signal of all.
  layer3Count Int @default(0)

  /// Distinct STATS-ELIGIBLE USERS (not profiles). Profiles are free and
  /// unlimited by design, so counting them would let one sockpuppet with five
  /// personas clear any floor alone.
  distinctUsers Int @default(0)

  /// Redactor tripped or a heuristic fired. Never displayed at any k.
  quarantined Boolean @default(false)

  firstSeenAt DateTime @default(now())
  lastSeenAt  DateTime @default(now())

  @@index([quarantined, distinctUsers, occurrences])
  @@index([lastSeenAt])
}

/// Transient linkage used ONLY to count distinct users for QuestionStat.
/// No admin route, no service method beyond record + burn.
model QuestionSeen {
  questionHash String
  /// HMAC-SHA256(QUESTION_STAT_SALT, `${userId}|${questionHash}`), 32 hex.
  /// Salted PER QUESTION, so two rows for one user cannot be joined into a
  /// per-user question list even with full DB access.
  userToken String

  firstSeenAt DateTime @default(now())

  @@id([questionHash, userToken])
  @@index([firstSeenAt])
}
```

**Retention is 14 days, not 180.** The linkage is burned the moment a question crosses k, so the only rows that persist are for *below-k* questions — the rare, identifying ones. A 180-day retention would hold linkage longest for exactly the most sensitive question set. A question that has not gathered k distinct users in a fortnight is not a product signal; its counter simply stops advancing, which is the correct fail-closed behaviour.

### New: `ErrorEvent`

```prisma
/// Coalesced error counters. One row per (day, user, kind, code, siteDomain):
/// a page failing 500 times is ONE row with count=500.
///
/// EVERY column is an enum-validated string, an integer, or a timestamp.
/// There is no free-text column, and a CI test asserts that as an invariant.
model ErrorEvent {
  id String @id @default(cuid())

  /// "server" | "extension"
  source String
  /// "decide_parse" | "decide_api" | "fill_failure" | "adapter_failure"
  ///  | "client_network"
  kind String
  /// Allow-listed machine code. Zod enum with .catch('unknown') — an extension
  /// sending the user's answer text as a code records "unknown".
  code String

  /// Server-narrowed against a CLOSED constant (KNOWN_SITE_DOMAINS + "other").
  /// No table lookup, no Phase-9 EnabledSite dependency, no attacker-chosen
  /// bytes reaching the column.
  siteDomain String @default("other")

  userId String?
  user   User?   @relation(fields: [userId], references: [id], onDelete: SetNull)

  /// userId ?? "server". NULLs are distinct in unique indexes on both engines,
  /// so a nullable userId in the composite would stop server rows coalescing.
  userKey String

  /// Monotonic build number from the manifest, not a version string.
  extBuild Int?

  count Int @default(1)

  dayKey      String
  firstSeenAt DateTime @default(now())
  lastSeenAt  DateTime @default(now())

  @@unique([dayKey, userKey, kind, code, siteDomain])
  @@index([dayKey, kind])
  @@index([lastSeenAt])
  @@index([siteDomain, dayKey])
}
```

### Migration procedure — the one that does not corrupt the live database

The live `User` table has **none** of `role`, `disabledAt`, `sessionEpoch`, but `schema.prisma` already declares them. A baseline taken `--from-empty --to-schema-datamodel` would record those columns as applied without creating them; the Phase 8 `ALTER TABLE` would then either duplicate the recorded baseline or fail with `column "role" already exists` on a restore, leaving a half-applied migration and `no such column: role` on the first request — with "never reset" forbidding the obvious fix.

```bash
cd web
node scripts/set-db-provider.mjs        # provider line must match DATABASE_URL first

# 1. Baseline from the DATABASE, never from the schema file.
mkdir -p prisma/migrations/0000_baseline
npx prisma migrate diff \
  --from-empty --to-url "$DATABASE_URL" --script \
  > prisma/migrations/0000_baseline/migration.sql
npx prisma migrate resolve --applied 0000_baseline

# 2. Confirm the recorded drift is exactly the Phase 8 delta and nothing else.
npx prisma migrate diff \
  --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma \
  --exit-code                            # non-empty here is expected, ONCE

# 3. Let Prisma generate the delta. Do not hand-write it.
npx prisma migrate dev --name phase8_admin

# 4. Same command must now be empty. Wire it into CI as a preflight.
npx prisma migrate diff \
  --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --exit-code
```

**The migration lineage is per-provider, stated once.** `prisma/migrations/` is the SQLite lineage, because that is where the live data is. When Phase 6 brings up Postgres, its lineage is created `--from-empty --to-schema-datamodel` against a fresh, empty database — legal precisely because no user data exists there yet. `prisma/migrations/README.md` records this and the AuditLog trigger escape procedure.

**Immutability DDL does not live in the migration.** See `AUDIT_LOG` §3 — it ships in `scripts/ensure-db-invariants.mjs`, which runs on both providers and on `db:push`, so the trigger exists in dev (where all development happens) and not only in production.

### New env

```
REPORT_TZ=Australia/Brisbane     # default 'UTC'. Day boundaries for dayKey.
ADMIN_EMAIL=...                  # seeds the first admin
AUDIT_SEAL_KEY=<48+ random>      # z.string().min(32). MUST live outside the DB.
QUESTION_STAT_SALT=<48+ random>  # z.string().min(32). Rotating resets counting.
QUESTION_STAT_K=5                # k-anonymity floor
```

---

## PRIVACY_PROJECTIONS

### 1. The verdict table — normative

`DEFAULT` = ordinary console, no ceremony. `SUPPORT` = inside an open, step-up-authenticated, time-boxed, group-narrowed, audit-logged grant. `NEVER` = no admin code path selects it, in any view, ever.

| Model | Column | Tier | Why |
|---|---|---|---|
| **User** | id, email | DEFAULT | Email is the account's operational identity, not content. Accepting it is what lets everything else be locked down. |
| | role, emailVerifiedAt, createdAt, updatedAt, lastSeenAt, sessionEpoch | DEFAULT | Timestamps, integers, closed sets. |
| | disabledAt, disabledReason, disabledByUserId | DEFAULT | Admin-authored, about an admin action. |
| | anthropicKeySetAt, statsEligible, writingSample-derived bands | DEFAULT | Materialised at write time — see §3. |
| | **passwordHash** | **NEVER** | Offline-crackable; answers no support question. |
| | **anthropicKeyEnc** | **NEVER** | Ciphertext of a live credential. Presence is `anthropicKeySetAt`. |
| **OtpCode** | userId, purpose, expiresAt, consumedAt, attempts, createdAt, challengeId | DEFAULT | The entire diagnosis of "I never got my code". |
| | **codeHash** | **NEVER** | Live second-factor verifier; 6 digits behind an HMAC is brute-forceable if the key leaks. |
| **Profile** | id, userId, isActive, aiContextVersion*, createdAt, updatedAt | DEFAULT | *Reported as `editedRecently: boolean`, not an exact edit counter. |
| | writingSampleState (`empty`\|`short`\|`ok`), writingSampleSetAt | DEFAULT | Bands answer "is it populated / too short" exactly as well as an exact count, without handing the operator a confirmation oracle over a NEVER field. |
| | **name** | **SUPPORT** | User-authored. `"applying away from current employer"` is a realistic persona name. The default view labels profiles by ordinal + id. **This overrides the earlier proposal that put `name` in the operator view.** |
| | title | SUPPORT per user; aggregate-only in DEFAULT | |
| | firstName, lastName | SUPPORT | An email is a handle; a rendered legal name is a dossier. |
| | phone, suburb, postcode | SUPPORT | Contact and geolocation PII. |
| | workRights | SUPPORT | Visa/immigration status — the single most damaging column here. |
| | noticePeriod, expectedSalary | SUPPORT | These *are* screening answers. Salary in particular is what a platform operator has a commercial incentive to look at. |
| | currentRole, skills, aiNotes | SUPPORT | Named by the constraint; also identifies the current employer. |
| | **writingSample** | **NEVER** | Stricter than required, deliberately. Name the support question a paragraph of someone's prose answers — there isn't one. |
| **Document** | id, profileId, kind, mimeType, isDefault, createdAt | DEFAULT | Upload diagnostics. |
| | sizeBand (`tiny`\|`normal`\|`oversize`), fileMissingAt | DEFAULT | Bands, not exact bytes: `sizeBytes + mimeType + createdAt` fingerprints a specific PDF. |
| | label, filename | SUPPORT | `Aayush_Kafle_Resume_Disability_Support_2026.pdf` discloses name, sector and year without opening anything. |
| | **storagePath** | **NEVER** | A capability, not data. Presence is `fileMissingAt`. |
| | **file bytes** | **NEVER** | No download route. Ever. In or out of support view. |
| **AnswerRule** | id, profileId, source, timesUsed, createdAt, updatedAt | DEFAULT | Closed set + counters. `source` drives the learning-loop metric. |
| | keywords | SUPPORT per user; aggregate-only in DEFAULT | The *existence* of a rule is the disclosure: `keywords="criminal,conviction"` says this person has a standing answer about criminal history. |
| | answer | SUPPORT | Named by the constraint. Stays SUPPORT not NEVER because *"the extension keeps filling the wrong thing"* is only answerable by seeing keywords and answer together. |
| **ApplicationLog** | id, profileId, filled/review/layer1-3/cacheHits/cacheMisses | DEFAULT | These counters *are* the dashboard. No content. |
| | decideCalls, all token columns, estimatedCostMicros | DEFAULT, incl. per user | Cost control and abuse detection are core operator functions. |
| | dayKey, createdAt | DEFAULT | |
| | userId | **DEFAULT for computation, never for emission** | May be read inside `aggregates.ts` for the k-fold; may never appear in a returned row. `AggRow` has no subject field, so a drilldown is untypeable. |
| | **siteDomain** | SUPPORT per user; aggregate-only in DEFAULT | **Overrides the earlier "a bare domain discloses approximately nothing".** Post-Phase-9 the host is an employer career portal: `careers.stjohnambulance.com.au` names the employer. |
| | **site** | SUPPORT | Unvalidated 120-char client free text — a modified extension can write anything into it. Never rendered in the default console. |
| | jobTitle | SUPPORT per user; aggregate-only in DEFAULT | "User X applied for *Night Shift Support Worker*" is a career-move disclosure with zero operational value. |
| | jobUrl | SUPPORT, query + fragment stripped by the projection | Listing URLs carry tracking, referrer and session identifiers. |
| **DecisionCache** | — | **count()/aggregate() only. No per-row admin projection exists.** | |
| | **questionHash, optionsHash** | **NEVER** | Unsalted sha256 over a small enumerable domain, with `normaliseForCache` shipped in the repo. Thirty lines build a rainbow table; joined to `profileId` it reconstructs each named user's complete screening-question history. These are pseudonymous identifiers of content, not opaque join keys. |
| | **expiresAt, sensitivity** (per-row, beside a subject key) | **NEVER** | The documented 90d/14d/7d TTL ladder makes `expiresAt − createdAt` an oracle for whether the person had a usable answer. Permitted only inside aggregates that emit no subject key. |
| | questionText, answer, reason | SUPPORT | `reason` is model prose *summarising the profile* (`"Profile shows ~18 months in similar role"`) — a natural-language extract of exactly the fields above. **Excluded from every aggregate, sample and feed**: it is near-unique per row, so a "top reasons" rollup is a per-user leak wearing an aggregate's clothes. |
| | confidence, contextVersion, promptVersion, hits | DEFAULT via aggregate only | |
| **ApiToken** | id, userId, lastUsedAt, revokedAt, createdAt | DEFAULT | Revocation is by id; `createdAt`/`lastUsedAt` distinguish tokens better than a label anyway. |
| | **label** | **SUPPORT** | User-authored (`"Aayush's work laptop"`). **Overrides the earlier operator-view inclusion.** |
| | **tokenHash** | **NEVER** | The verifier — the unique index over live credentials. Rendering it lands it in devtools, HAR files and ticket attachments. |
| **QuestionStat** | everything except `text` when quarantined | DEFAULT via `topQuestions()` only | |
| **ErrorEvent** | kind, code, siteDomain, dayKey, count, timestamps, extBuild | DEFAULT via aggregate only | |
| | userId, userKey | computation only | `Set.size` inside `aggregates.ts`; never rendered. |
| **AuditLog, SupportGrant, AppConfig, AiUsageDaily** | all | DEFAULT | Except `SupportGrant.privateNote`, visible only to its author. |

**The NEVER list — nine, short enough to hold in your head:**

```
User.passwordHash          User.anthropicKeyEnc      OtpCode.codeHash
ApiToken.tokenHash         Document.storagePath      Document file bytes
Profile.writingSample      DecisionCache.questionHash  DecisionCache.optionsHash
```

### 2. Two prohibitions that carry the same weight as the tier table

**No impersonation.** No admin path may create an `ApiToken`, mint or sign a session, or set a password for another user. `createToken(targetUserId, 'debug')` is a two-line function that defeats the lens, the grant, the audit log and the NEVER tier at once — and `/api/ext/profile/active` would hand back every personal field, `skills`, `aiNotes`, and every rule keyword and answer verbatim. The `fill-bug` grant category makes this the single most likely feature request against this design. `createToken`, `startSession`, `signSession`, `hashPassword` and `@/lib/storage` are on the `no-restricted-imports` list for `src/app/(admin)/**`, `src/app/api/admin/**` and `src/lib/admin/**`, and the boundary test greps those identifiers under those trees.

**Support view is read-only, in the type system.** No support reader returns a Prisma client or a writable handle. `data-correction` as a grant category means "look at it so I can tell them what's wrong", not "fix it for them".

### 3. No admin query ever selects a NEVER column

The earlier design's own reference implementation did `select: { ...USER_DEFAULT, anthropicKeyEnc: true }` and commented "read HERE and discarded HERE" — while the CI test, which inspects only the exported constants, stayed green. One `console.log(rows)`, one Prisma error whose `meta` echoes arguments, one refactor that forwards the spread instead of destructuring, and a live key ciphertext or a private paragraph leaves the boundary silently.

Every derived value is therefore materialised at write time on the owning table: `User.anthropicKeySetAt` (key-save route), `Profile.writingSampleChars`/`writingSampleSetAt` (same transaction that bumps `aiContextVersion`), `Document.fileMissingAt` (nightly integrity sweep). The NEVER list becomes literally unreachable, and the test is a grep for the identifiers rather than an inspection of constants.

### 4. The guard — per leaf, never per layout

```ts
// src/lib/admin/guard.ts
import 'server-only';
import { notFound, redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth/session';

export type AdminUser = { id: string; email: string; role: 'admin' };

/** getCurrentUser() already re-reads the DB and now returns role + rejects
 *  disabled accounts and stale session epochs, so this is free. Role is NEVER
 *  a JWT claim: a demotion must take effect on the next click, not in 7 days. */
async function resolveAdmin(): Promise<AdminUser | null> {
  const user = await getCurrentUser();
  if (!user || user.role !== 'admin') return null;
  return { id: user.id, email: user.email, role: 'admin' };
}

/** Pages. MUST be the first await in every page.tsx under (admin) — a layout is
 *  not an authorisation barrier: it does not run for route handlers or Server
 *  Actions at all, and its children's async work can begin before its own
 *  notFound() resolves. The layout call is defence in depth, nothing more. */
export async function requireAdmin(): Promise<AdminUser> {
  const user = await getCurrentUser();
  if (!user) redirect('/login?next=/admin');
  if (user.role !== 'admin') notFound();   // 404: /admin does not acknowledge itself
  return { id: user.id, email: user.email, role: 'admin' };
}

export async function getCurrentAdmin() { return resolveAdmin(); }
```

```ts
// src/lib/admin/route.ts — the ONLY permitted shape under src/app/api/admin/**
export function adminRoute(
  handler: (req: Request, ctx: AdminCtx) => Promise<Response> | Response,
) {
  return async (req: Request, seg?: { params?: Promise<Record<string, string>> }) => {
    const admin = await getCurrentAdmin();
    // One policy, in the wrapper, so no call site interprets a return value:
    // anonymous 401, signed-in non-admin 403, both with a fixed generic body.
    if (!admin) {
      const anon = !(await getCurrentUser());
      return NextResponse.json({ error: 'Forbidden.' }, { status: anon ? 401 : 403 });
    }
    return handler(req, {
      admin,
      audit: auditContext(req),
      params: seg?.params ? await seg.params : {},
    });
  };
}
```

**The admin console has no Server Actions.** Every mutation is a `fetch` to `/api/admin/*`. An action defined in a client component under the admin layout is its own POST entry point, dispatched by opaque id, with no layout in its call path — the single most common way an admin console springs a hole. Losing progressive enhancement on an operator-only console is a fair price for exactly one guarded entry-point shape.

### 5. The lens — frozen selects + a branded capability

`src/lib/admin/lens.ts` is the only module that queries user-owned tables for an admin. It exports functions, never a client.

```ts
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { requireAdmin, type AdminUser } from '@/lib/admin/guard';

declare const LENS: unique symbol;
export type AdminLens = { readonly [LENS]: 'admin'; readonly adminId: string };

/** The only constructor. Verifying the role is a precondition of the type. */
export async function openLens(): Promise<AdminLens> {
  const admin: AdminUser = await requireAdmin();
  return { [LENS]: 'admin', adminId: admin.id } as AdminLens;
}

export const USER_DEFAULT = {
  id: true, email: true, role: true, emailVerifiedAt: true,
  disabledAt: true, disabledReason: true, disabledByUserId: true,
  sessionEpoch: true, lastSeenAt: true, anthropicKeySetAt: true,
  statsEligible: true, createdAt: true, updatedAt: true,
} as const satisfies Prisma.UserSelect;

export const PROFILE_DEFAULT = {
  id: true, userId: true, isActive: true, createdAt: true, updatedAt: true,
  writingSampleSetAt: true, writingSampleChars: true,  // banded before emission
} as const satisfies Prisma.ProfileSelect;

export const DOCUMENT_DEFAULT = {
  id: true, profileId: true, kind: true, mimeType: true, sizeBytes: true,
  isDefault: true, fileMissingAt: true, createdAt: true,   // sizeBytes banded
} as const satisfies Prisma.DocumentSelect;

export const ANSWER_RULE_DEFAULT = {
  id: true, profileId: true, source: true, timesUsed: true,
  createdAt: true, updatedAt: true,
} as const satisfies Prisma.AnswerRuleSelect;

export const API_TOKEN_DEFAULT = {
  id: true, userId: true, lastUsedAt: true, revokedAt: true, createdAt: true,
} as const satisfies Prisma.ApiTokenSelect;

// NOTE: there is NO DECISION_CACHE_DEFAULT and no APPLICATION_LOG_DEFAULT.
// DecisionCache is count/aggregate only. ApplicationLog is aggregate only —
// its per-row columns are either counters (available via aggregate) or
// subject-linkable site/job fields (SUPPORT).

/** Data-driven so the boundary test iterates it. */
export const NEVER_READABLE = {
  user:          ['passwordHash', 'anthropicKeyEnc'],
  otpCode:       ['codeHash'],
  apiToken:      ['tokenHash'],
  document:      ['storagePath'],
  profile:       ['writingSample'],
  decisionCache: ['questionHash', 'optionsHash'],
} as const;

export const SUPPORT_ONLY = {
  profile: ['name','title','firstName','lastName','phone','suburb','postcode',
            'workRights','noticePeriod','expectedSalary','currentRole','skills','aiNotes'],
  document: ['label','filename'],
  answerRule: ['keywords','answer'],
  applicationLog: ['site','siteDomain','jobTitle','jobUrl'],
  decisionCache: ['questionText','answer','reason','expiresAt','sensitivity'],
  apiToken: ['label'],
} as const;
```

Two properties do the work. **Prisma's `select` is exact** — a column absent from the object is absent from the row at runtime *and* from `Prisma.XGetPayload<{select: typeof X}>` at compile time, so forgetting to strip a field is impossible; you have to actively add it. **A brand defeats structural typing** — without it a raw `User` is a supertype and assignable, so `prisma.user.findMany()` would flow straight into an admin component:

```ts
export type AdminUserRow =
  Prisma.UserGetPayload<{ select: typeof USER_DEFAULT }> & {
    counts: { profiles: number; documents: number; answerRules: number;
              applications: number; tokens: number };
    readonly __lens: 'admin';       // only the lens can produce this
  };

export async function listUsers(_lens: AdminLens, q: UserQuery): Promise<AdminUserRow[]> {
  const take = Math.min(Math.max(q.take ?? 50, 1), 100);   // clamped server-side
  const rows = await prisma.user.findMany({
    where: q.search ? { email: { contains: q.search } } : undefined,
    select: { ...USER_DEFAULT, _count: { select: { profiles: true, apiTokens: true } } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    cursor: q.cursor ? { id: q.cursor } : undefined,   // keyset, not skip
    skip: q.cursor ? 1 : 0,
    take,
  });
  return rows.map(({ _count, ...u }) => ({ ...u, counts: /* … */, __lens: 'admin' as const }));
}
```

`<UserTable rows={await prisma.user.findMany()} />` is a **type error** — the brand is missing. It fails in the editor, before review.

### 6. The support lens is parameterised by field group

The earlier design let `openSupportLens(grantId, fields)` record a scope that the returned lens did not carry, so a page could declare `['apiToken.label']`, receive `workRights`, `expectedSalary`, every answer and every `reason`, and the audit trail would permanently attest to token labels. The capability now carries its scope in the type, and each reader demands its own group.

```ts
// src/lib/admin/support.ts
export type SupportFieldGroup =
  | 'profile.identity' | 'profile.contact' | 'profile.screening' | 'profile.freetext'
  | 'document.naming'  | 'answerRule.content' | 'decision.content'
  | 'application.job'  | 'apiToken.label';

declare const LENS: unique symbol;
export type SupportLens<G extends SupportFieldGroup> = {
  readonly [LENS]: 'support';
  readonly groups: readonly G[];
  readonly adminId: string;
  readonly grantId: string;
  readonly subjectUserId: string;    // the subject travels WITH the capability
  readonly expiresAt: Date;
};

/** GROUP_SELECT is total and injective over SupportFieldGroup — asserted by
 *  the boundary test. The returned projection is the union of ONLY the granted
 *  groups' selects, so a row physically cannot contain an unaudited field. */
const GROUP_SELECT = { /* group -> Prisma select fragment */ } as const;

export class SupportDenied extends Error {}

export async function openSupportLens<G extends SupportFieldGroup>(
  grantId: string,
  groups: readonly G[],
): Promise<SupportLens<G>> {
  const admin = await requireAdmin();
  const grant = await prisma.supportGrant.findUnique({ where: { id: grantId } });

  if (!grant)                        throw new SupportDenied('unknown-grant');
  if (grant.adminUserId !== admin.id) throw new SupportDenied('wrong-admin');
  if (grant.revokedAt)               throw new SupportDenied('revoked');
  if (grant.expiresAt <= new Date()) throw new SupportDenied('expired');

  // The log row is COMMITTED BEFORE the capability exists. That is the whole
  // point: there is no ordering in which a read happens and the row does not.
  await prisma.$transaction(async (tx) => {
    await auditAppendTx(tx, {
      actor: admin, action: 'support.read',
      targetType: 'user', targetId: grant.subjectUserId, targetLabel: grant.subjectEmail,
      supportGrantId: grant.id,
      metadata: { grantId: grant.id, groups: [...groups] },   // WHICH groups, never values
    });
    await tx.supportGrant.update({
      where: { id: grant.id }, data: { readCount: { increment: 1 } },
    });
  });

  return { [LENS]: 'support', groups, adminId: admin.id, grantId: grant.id,
           subjectUserId: grant.subjectUserId, expiresAt: grant.expiresAt } as SupportLens<G>;
}

// Group-narrowed readers. There is NO omnibus getUserSupport().
export function readProfileFreetext(lens: SupportLens<'profile.freetext'>): Promise<…>;
export function readAnswerRules(lens: SupportLens<'answerRule.content'>): Promise<…>;
export function readDecisions(lens: SupportLens<'decision.content'>): Promise<…>;
export function readDocumentNaming(lens: SupportLens<'document.naming'>): Promise<…>;
// … one per group. NO readDocumentBytes. Deliberately.
```

Note the asymmetry that makes this safe: `listUsers` takes an `AdminLens` and a query; every support reader takes a `SupportLens` and **no user id** — the subject comes out of the capability, so you cannot open a grant for A and read B. No list or search function accepts a `SupportLens` at all, so support view can never go bulk.

**What support view reveals, exactly:** the SUPPORT column of the table above and nothing beyond it. `writingSample` is still not shown; the NEVER tier is absolute. No downloads, no `storagePath`, no CSV, no "copy all". `jobUrl` renders with query and fragment stripped by the projection. `Cache-Control: no-store`, `noindex`, server-rendered so the payload is not a client-side JSON blob.

**Opening a grant:** `POST /api/admin/support/grants`, Zod-validated, with (1) `requireAdminApi()`, (2) **step-up password re-verification** against the existing verifier — not a fresh OTP, because the constraint is that admin login must not be a *weaker* path and password re-entry is strictly additional; it defends the realistic threat of a walked-away laptop, (3) rate limits taken **inside the `roleMutex` transaction** — at most 3 grants/admin/hour and 1 open grant at a time, so two tabs cannot both pass a read-then-write check, plus a per-subject limit that replaces the "different reason string" rule (which pushed toward more content-laden text), (4) grant + `support.grant.open` audit row in one transaction, `expiresAt = now + 15 min`, (5) **subject notification attempted synchronously**; the grant opens either way (blocking support on a mail outage is worse) but stamps `notifiedAt` or `notifyFailedAt` + a `support.notify.failed` audit row, and `/admin/support` renders every un-notified grant red at the top. A monthly rollup email goes to every subject regardless of per-grant delivery.

**UI contract:** while a grant is live the entire admin chrome turns red — a persistent bar reading `SUPPORT VIEW — <subject email> — 11:42 remaining — [End now]`. Navigating away does not close it; grants close explicitly or expire, so the audit window is honest rather than ending whenever the browser unloaded. Expiry is closed **lazily on next touch plus by `scripts/sweep.mjs`** — never by a sweep on the admin render path, which would put an unbounded write loop on a GET. `/admin/support` lists every grant ever opened, visible to all admins; the strongest realistic deterrent on a small install is that the other admin will see it.

### 7. Aggregates — k folded per cell, inside the query layer

The fatal defect in the earlier design was applying k per *panel* (goldmine k=5, sites k=2) and never to the time series. On a 4-user install the daily distinct-user count — surfaced as a free feature — names the day's only active user, and every other panel's column for that day becomes theirs: sites, layer breakdown, cache rate, errors. That answers "which jobs a named person applied to" from pure DEFAULT-tier aggregates with no grant and no audit row.

```ts
// src/lib/admin/aggregates.ts
export const K_ANON = env().QUESTION_STAT_K;   // 5

/** The ONLY row shape any aggregate may return. No userId, no profileId, no
 *  email — a drilldown link is untypeable, not merely discouraged. */
export type AggRow = { value: string; users: number; occurrences: number };

/** The whole rule, in one reusable function. Every panel passes through it;
 *  the boundary test asserts no exported aggregate returns a row type lacking
 *  the `users` witness. Buckets below the floor are DROPPED, not rolled into
 *  "Other" with a count of 1 — which would leak that a unique value exists. */
export function kFold<T>(
  pairs: readonly T[],
  keyOf: (r: T) => string,
  userOf: (r: T) => string,
  countOf: (r: T) => number,
  floor: number,
): AggRow[] {
  const m = new Map<string, { users: Set<string>; n: number }>();
  for (const r of pairs) {
    const e = m.get(keyOf(r)) ?? { users: new Set<string>(), n: 0 };
    e.users.add(userOf(r));
    e.n += countOf(r);
    m.set(keyOf(r), e);
  }
  return [...m]
    .map(([value, e]) => ({ value, users: e.users.size, occurrences: e.n }))
    .filter((r) => r.users >= floor)
    .sort((a, b) => b.occurrences - a.occurrences);
}
```

**Folding happens in the query layer, never at render.** An export implemented against the underlying dataset would otherwise emit the rare-domain rows the UI deliberately hid. Exports call the same `aggregates.ts` functions the page calls and serialise `AggRow` — enforced by the same lint rule that keeps admin code away from `@/lib/db`.

**The anonymity mode gate**, evaluated per request from `count(User where statsEligible)`:

| eligible | mode | behaviour |
|---|---|---|
| ≤ 1 | `single-operator` | Everything renders unfolded. There is genuinely no second person to protect; the admin is the only subject. Persistent banner says so and says suppression turns on automatically at 5. **This is what makes the Phase 8 acceptance test pass on day one.** |
| 2 – 4 | `below-floor` | Install-level totals render (counts and volume are DEFAULT by the constraint's own terms). **Every dimensioned panel is suppressed** — time series, site breakdown, goldmine, error breakdown — with "N users, below the anonymity floor of 5". This is the range where the join attack works, so the cells the join needs simply do not exist. |
| ≥ 5 | `anonymised` | Everything renders with per-cell folding at `K_ANON`. |

Admins are excluded from `statsEligible` (`role='user'`), so an admin's own rows contribute to `occurrences` but never raise `users`. A day cell that is only the admin's activity therefore shows blank in `anonymised` mode. Conservative in the right direction; noted in the UI.

**The counts themselves are banded** wherever an exact number would be an oracle: active-user-per-day is reported as `1–4 / 5–9 / 10+`, and the goldmine publishes `occurrences` banded (`10–49 / 50–199 / 200+`) so subtracting known sockpuppet contributions yields no residual. The `_count._all as distinct-users-per-day` trick from the earlier design is deleted outright: it is a population-size oracle, and it was flagged as a feature.

### 8. Lint + boundary test

```jsonc
// web/.eslintrc.json — note: "scripts/" is REMOVED from ignorePatterns
{
  "extends": ["next/core-web-vitals", "next/typescript"],
  "ignorePatterns": ["node_modules/", ".next/"],
  "overrides": [
    {
      "files": ["src/app/(admin)/**/*.{ts,tsx}", "src/app/api/admin/**/*.ts"],
      "rules": {
        "no-restricted-imports": ["error", { "paths": [
          { "name": "@/lib/db",       "message": "Admin code may not query the database directly. Read through @/lib/admin/lens. See docs/PHASE-8-PRIVACY.md." },
          { "name": "@/lib/storage",  "message": "No admin path may read document bytes. NEVER-tier boundary." },
          { "name": "@/lib/ext/tokens", "importNames": ["createToken"], "message": "No impersonation: admins may not mint tokens for a user." },
          { "name": "@/lib/auth/session", "importNames": ["startSession"], "message": "No impersonation: admins may not mint sessions." },
          { "name": "@prisma/client", "importNames": ["PrismaClient"], "message": "Admin code may not construct a Prisma client." }
        ]}],
        "no-restricted-syntax": ["error",
          { "selector": "Literal[value='use server']", "message": "The admin console has no Server Actions — they bypass the layout guard entirely. Use /api/admin/*." },
          { "selector": "ExportNamedDeclaration > FunctionDeclaration", "message": "Admin route handlers must be wrapped: export const GET = adminRoute(...)." }
        ]
      }
    },
    {
      "files": ["src/**/*.{ts,tsx}", "scripts/**/*.mjs"],
      "excludedFiles": ["src/lib/admin/audit.ts"],
      "rules": { "no-restricted-syntax": ["error", {
        "selector": "MemberExpression[object.property.name='auditLog'][property.name=/^(update|updateMany|delete|deleteMany|upsert)$/]",
        "message": "AuditLog is append-only by construction. Use auditAppend()."
      }]}
    },
    {
      "files": ["src/**/*.{ts,tsx}", "scripts/**/*.mjs"],
      "excludedFiles": ["src/lib/admin/roles.ts"],
      "rules": { "no-restricted-syntax": ["error", {
        "selector": "CallExpression[callee.property.name=/^(update|updateMany)$/][callee.object.property.name='user'] ObjectExpression > Property[key.name=/^(role|disabledAt)$/]",
        "message": "role and disabledAt change only in src/lib/admin/roles.ts, which takes the AppConfig.roleMutex lock."
      }]}
    }
  ]
}
```

Directory layout *is* the policy — the admin libraries live outside the route groups so they are the only exempt files:

```
src/app/(admin)/**            pages;  cannot import @/lib/db
src/app/api/admin/**          routes; cannot import @/lib/db
src/lib/admin/guard.ts        role check
src/lib/admin/route.ts        adminRoute wrapper
src/lib/admin/lens.ts         ALL admin reads of user-owned tables
src/lib/admin/aggregates.ts   k-folded rollups
src/lib/admin/sql.ts          the ONLY raw SQL: COUNT(DISTINCT)
src/lib/admin/support.ts      grants + group-narrowed SupportLens
src/lib/admin/actions.ts      admin writes other than role changes
src/lib/admin/roles.ts        role/disabledAt writes, roleMutex lock
src/lib/admin/audit.ts        append + read only
```

`test/admin-boundary.test.mjs` asserts:
1. No file under `src/app/(admin)/**` or `src/app/api/admin/**` contains `@/lib/db`, `@/lib/storage`, `new PrismaClient`, `'use server'`, or an `eslint-disable` comment.
2. **The grep covers `src/lib/admin/**` too** — the one directory where a leak can actually be written. The literals `writingSample`, `storagePath`, `tokenHash`, `passwordHash`, `anthropicKeyEnc`, `codeHash`, `questionHash`, `optionsHash` appear nowhere in that tree. No allow-listed exception exists, because every derived value is materialised at write time.
3. For every exported `*_DEFAULT` / `GROUP_SELECT` fragment: `keys ∩ NEVER_READABLE[model] === ∅` and `*_DEFAULT ∩ SUPPORT_ONLY[model] === ∅`, driven by the tier table.
4. No exported function in `aggregates.ts` returns a type with a `userId` / `profileId` / `email` field; every one returns `AggRow`-shaped rows carrying `users`.
5. Every `page.tsx` under `(admin)` and every `route.ts` anywhere under `(admin)` or `api/admin` has its guard call as the first `await`. **Globs both trees** — a `route.ts` placed beside the page it serves is not under `api/admin` and would otherwise be invisible to the check and to the layout alike.
6. No admin route file path matches `/download|/file|/raw/`.
7. `GROUP_SELECT` is total and injective over `SupportFieldGroup`.
8. Every column on `ErrorEvent` is enum-validated, integer, or timestamp.

---

## AUDIT_LOG

### 1. The append-only module — the only file naming `prisma.auditLog`

```ts
// src/lib/admin/audit.ts
import 'server-only';
import { createHmac } from 'node:crypto';
import { z } from 'zod';
import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';

/** One Zod schema per action. Adding an action without a schema is a type error
 *  at the call site; the schemas are also the reviewable statement of what the
 *  log is ALLOWED to contain. Note that not one of them has a free-text field
 *  carrying user content — or admin prose describing user content. */
export const AUDIT_ACTIONS = {
  'admin.session.start':   z.object({}),
  'user.view':             z.object({}),
  'user.search':           z.object({ queryLength: z.number().int(), results: z.number().int() }),
  'role.promote':          z.object({ from: z.literal('user'),  to: z.literal('admin'),
                                      emailVerified: z.boolean(), activeAdminsAfter: z.number().int() }),
  'role.demote':           z.object({ from: z.literal('admin'), to: z.literal('user'),
                                      activeAdminsAfter: z.number().int() }),
  'user.disable':          z.object({ wasAdmin: z.boolean(), activeAdminsAfter: z.number().int() }),
  'user.enable':           z.object({}),
  'user.force_logout':     z.object({ epochFrom: z.number().int(), epochTo: z.number().int() }),
  'user.token.revoke':     z.object({ tokenId: z.string() }),
  'user.tokens.revoke_all':z.object({ revokedCount: z.number().int() }),
  'support.grant.open':    z.object({ grantId: z.string(), category: z.string(),
                                      expiresAt: z.string(), reference: z.string().optional() }),
  'support.read':          z.object({ grantId: z.string(), groups: z.array(z.string()) }),
  'support.grant.close':   z.object({ grantId: z.string(),
                                      closedBy: z.enum(['manual','expired','superseded']),
                                      readCount: z.number().int(), durationSeconds: z.number().int() }),
  'support.grant.denied':  z.object({ cause: z.enum(['bad-password','rate-limited','wrong-admin',
                                                     'expired','revoked','unknown-grant','open-grant-exists']) }),
  'support.notify.failed': z.object({ grantId: z.string() }),
  'config.flags.update':   z.object({ key: z.string(), from: z.string(), to: z.string() }),
  'config.announcement.update': z.object({ cleared: z.boolean(), version: z.number().int(),
                                           body: z.string().nullable() }),
  'audit.export':          z.object({ from: z.string(), to: z.string(), targetId: z.string().nullable(),
                                      columns: z.array(z.string()), rowCount: z.number().int(),
                                      truncated: z.boolean() }),
  'stats.export':          z.object({ report: z.string(), rowCount: z.number().int(), truncated: z.boolean() }),
  'adapter.promote':       z.object({ domain: z.string(), configId: z.string(), to: z.literal('global') }),
  'adapter.disable':       z.object({ domain: z.string() }),
  'adapter.edit':          z.object({ domain: z.string(), changedKeys: z.array(z.string()) }),
} as const;

export type AuditAction = keyof typeof AUDIT_ACTIONS;
export type AuditContext = { ip: string | null; userAgent: string | null };

export type AuditEvent<A extends AuditAction = AuditAction> = {
  actor: { id: string | null; email: string; role: string };
  ctx: AuditContext;                     // passed explicitly — see note below
  action: A;
  targetType: 'user'|'profile'|'apiToken'|'config'|'supportGrant'|'siteAdapter'|'auditLog'|'system';
  targetId?: string | null;
  targetLabel?: string | null;           // email or admin-authored key ONLY
  supportGrantId?: string | null;
  metadata: z.infer<(typeof AUDIT_ACTIONS)[A]>;
};

type Db = PrismaClient | Prisma.TransactionClient;

/** The only writer. There is no auditUpdate and no auditDelete, and adding one
 *  fails lint, then fails at the database trigger.
 *
 *  AuditContext is a PARAMETER, never read from next/headers inside this
 *  function: headers() throws outside a request scope, which would make the CLI
 *  seed script unable to use the sanctioned append path and force it to route
 *  around every guarantee here. */
export async function auditAppendTx(db: Db, evt: AuditEvent): Promise<string> {
  AUDIT_ACTIONS[evt.action].parse(evt.metadata);      // throws BEFORE any write

  const body = {
    actorUserId: evt.actor.id ?? null,
    actorEmail: evt.actor.email,
    actorRole: evt.actor.role,
    action: evt.action,
    targetType: evt.targetType,
    targetId: evt.targetId ?? null,
    targetLabel: evt.targetLabel ?? null,
    supportGrantId: evt.supportGrantId ?? null,
    metadata: JSON.stringify(evt.metadata).slice(0, 2000),
    ip: truncateIp(evt.ctx.ip),                       // /24 v4, /64 v6
    userAgent: evt.ctx.userAgent?.slice(0, 300) ?? null,
  };

  const seal = createHmac('sha256', env().AUDIT_SEAL_KEY)
    .update(canonicalJson(body)).digest('hex');

  const row = await db.auditLog.create({ data: { ...body, seal }, select: { id: true } });
  return row.id;
}

export const auditAppend = (evt: AuditEvent) =>
  prisma.$transaction((tx) => auditAppendTx(tx, evt));

export async function auditList(lens: AdminLens, q: AuditQuery): Promise<AuditRow[]>;   // keyset on (createdAt, id), take clamped 1..100
export async function auditVerifySeals(lens: AdminLens, cursor?: string):
  Promise<{ checked: number; broken: string[]; nextCursor: string | null }>;            // manual, paginated button — never a chip computed on page load

export function auditContext(req: Request): AuditContext { /* x-forwarded-for, ua */ }
```

**Payload rules**, written above `AUDIT_ACTIONS` and enforced by those schemas:
1. Never in `metadata` or `targetLabel`: any `Profile` free-text or personal field, `AnswerRule.answer`/`keywords`, `DecisionCache.questionText`/`answer`/`reason`, `Document.label`/`filename`/`storagePath`, `ApplicationLog.jobTitle`/`jobUrl`/`site`/`siteDomain`, `ApiToken.label`, or any NEVER column.
2. Reference user-owned records **by id**. The only human-readable identity permitted is an **email**, because the log must stay legible after the account is gone.
3. `support.read` records *which field groups were revealed*, never the values. Reading the audit log must not be a way to read the data it exists to protect.
4. **Admin-authored free text is not automatically safe.** The classification that matters is what the text is *about*. `SupportGrant.privateNote` never enters `metadata`, never appears on the shared grant list, and never appears in an export. `announcement.update.body` is the one exception and is logged verbatim, because it is broadcast to every user and "what were people shown" is the entire point of logging it.
5. `ip` is truncated — enough to spot an admin action from an unfamiliar network, not a location trace.

### 2. The rule that makes "no unlogged admin action" true

**Every mutating admin operation and its audit row share one transaction.** Not "log after", not "log in a finally". Every function in `actions.ts` / `roles.ts` has this shape (full `roles.ts` version in `ROLES_AND_REVOCATION`):

```ts
return prisma.$transaction(async (tx) => {
  await tx.appConfig.update({ where: { id: 'singleton' }, data: { roleMutex: { increment: 1 } } });
  /* … read, invariant-check, mutate … */
  await auditAppendTx(tx, { actor, ctx, action, targetType, targetId, targetLabel, metadata });
});
```

If the audit write fails, the mutation rolls back. There is no interleaving in which the action happened and the row does not.

The five read-side events with no mutation to pair with — `admin.session.start`, `user.view`, `user.search`, `support.read`, `audit.export`, `stats.export` — are appended **before** the response is produced, and a failure to append fails the request.

**Deliberately absent: `user.delete`.** Phase 8 ships disable only. A hard delete would cascade across Profile, Document, AnswerRule, ApplicationLog, DecisionCache and ApiToken, and would be the one admin action whose effect the audit log cannot describe. Account deletion stays user-initiated.

**`admin.console.access` is deleted.** It was specified as "deduped by JWT `iat` within 24h", which requires reading and JSON-parsing recent audit metadata on every admin page render — a read plus an occasional write on every navigation, in the table with no retention. It recorded presence, not an action. Replaced by `admin.session.start`, written once at the point where an admin session is issued.

**Per-subject view logging is new and load-bearing.** `user.view` fires per subject, deduped per (admin, subject) per hour **in process, not in the log**. Normal operator work produces a handful of rows; paging through 400 users produces hundreds. Without it, "the admin is an operator, not a reader" is unfalsifiable, because the DEFAULT tier — where the volume of information lives — leaves no trace at all. `/admin` also renders a **self-audit panel**: each admin's own last-30-days activity counts (users viewed, searches run, grants opened) beside the other admins', so anomalous browsing is visible without anyone going to read the log.

### 3. Immutability that is actually enforceable

The earlier design's four layers were all defeated in the deployment that exists. Corrected:

**(1) The repository module.** `audit.ts` is the only file naming `prisma.auditLog`. Necessary, not sufficient.

**(2) A Prisma client extension in `src/lib/db.ts`** — covers every current and future caller including inside `$transaction`:

```ts
const FORBIDDEN = new Set(['update','updateMany','upsert','delete','deleteMany']);
const base = new PrismaClient({ log: /* unchanged */ });

export const prisma = base.$extends({
  query: { auditLog: { async $allOperations({ operation, args, query }) {
    if (FORBIDDEN.has(operation)) {
      throw new Error(`AuditLog is append-only by construction: '${operation}' is not permitted. See docs/PHASE-8-PRIVACY.md.`);
    }
    return query(args);
  }}},
});
```

**`scripts/seed-admin.mjs` imports this client rather than constructing its own**, and `scripts/` is removed from `.eslintrc.json`'s `ignorePatterns`. The earlier design left `scripts/` exempt from every lint rule and every grep, then put the system's *first* audit row there via a bare `new PrismaClient()`.

**(3) `scripts/ensure-db-invariants.mjs` — the actual teeth, and the fix for dev-prod parity.** The earlier plan put the trigger in a Postgres-only migration while dev used `db push`, so the "load-bearing" layer was absent in the environment where 100% of development happens, and the CI test asserting it would fail on day one or be written to skip.

Idempotent, provider-branched (same detection as `set-db-provider.mjs`), verify-then-create so a `db push` table rebuild is repaired on the next run:

```sql
-- SQLite
CREATE TRIGGER IF NOT EXISTS "AuditLog_no_update" BEFORE UPDATE ON "AuditLog"
BEGIN SELECT RAISE(ABORT, 'AuditLog is append-only'); END;
CREATE TRIGGER IF NOT EXISTS "AuditLog_no_delete" BEFORE DELETE ON "AuditLog"
BEGIN SELECT RAISE(ABORT, 'AuditLog is append-only'); END;

-- Postgres
CREATE OR REPLACE FUNCTION jobfill_auditlog_immutable() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'AuditLog is append-only (% attempted)', TG_OP; END; $$ LANGUAGE plpgsql;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'auditlog_no_mutate') THEN
    CREATE TRIGGER auditlog_no_mutate BEFORE UPDATE OR DELETE ON "AuditLog"
      FOR EACH ROW EXECUTE FUNCTION jobfill_auditlog_immutable();
    CREATE TRIGGER auditlog_no_truncate BEFORE TRUNCATE ON "AuditLog"
      EXECUTE FUNCTION jobfill_auditlog_immutable();
  END IF;
END $$;
```

The same script creates the `AppConfig` singleton (`INSERT … SELECT … WHERE NOT EXISTS`, identical on both engines) and checks `dayKeyTz` against `REPORT_TZ`. Wired into `predev`, `db:push`, `db:migrate`, `db:deploy` and `seed:admin`, so **no path produces a database without it**. `src/lib/db.ts` probes for the trigger once at process start (a rolled-back UPDATE on a synthetic row) and prints a red startup banner if it is absent.

**(4) Honest documentation of what the DB layer does and does not buy.** `REVOKE UPDATE, DELETE, TRUNCATE ON "AuditLog" FROM jobfill_app` is a **no-op against the table owner**, and `prisma migrate deploy` runs as `DATABASE_URL`'s user, so on a single-role deployment the app can `DROP TRIGGER` at will. The deploy README therefore ships the two-role recipe as the supported hardened configuration (`jobfill_migrate` owns the schema; `jobfill_app` is granted `INSERT, SELECT` only on `AuditLog`; the app connects as `jobfill_app`) and states plainly that on a single-role deployment the trigger stops mistakes, not a determined operator. A constraint documented as conditional is worth more than one asserted as absolute and quietly false. The `seal` column is what remains meaningful in that case.

**(5) CI, and it greps.** `test/audit-immutable.test.mjs` greps `src/**` *and* `scripts/**` for `auditLog\s*\.\s*(update|delete|deleteMany|upsert)` and for raw SQL mentioning `AuditLog`; asserts `audit.ts` is the only file matching `prisma\.auditLog`; and against a scratch DB **created by `ensure-db-invariants.mjs`** asserts that `prisma.auditLog.delete(...)` rejects (extension) and `$executeRawUnsafe('DELETE FROM "AuditLog"')` rejects (trigger). A missing trigger is a hard failure, never a skip.

**No retention policy, deliberately.** Any code that deletes audit rows violates the constraint regardless of the cron's intentions, and the table is tiny by construction now that `admin.console.access` is gone and `support.read` is one row per grant-open plus one per field-group first-access rather than per tab switch: it records admin decisions, not user traffic. If a legal erasure obligation ever arrives, that is a DBA operation performed by hand with the trigger temporarily dropped and the event recorded out of band. It is deliberately not a feature. **`scripts/sweep.mjs` does not know this table exists.**

---

## QUERIES

Shared helpers, `src/lib/admin/window.ts`:

```ts
const TZ = env().REPORT_TZ;
/** Hoisted: constructing Intl.DateTimeFormat is expensive and the backfill
 *  calls this once per row. */
const FMT = new Intl.DateTimeFormat('en-CA', { timeZone: TZ });
export const dayKeyOf = (d: Date) => FMT.format(d);      // "2026-08-16"
export const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
export const sinceKey = (n: number) => dayKeyOf(daysAgo(n));
```

**Every window filter uses `dayKey`, never bare `createdAt`.** The existing `ApplicationLog` index is `[profileId, createdAt]`, which leads with `profileId` and cannot serve a bare range scan; the new indexes lead with `userId`/`dayKey`/`siteDomain`. `dayKey` string ranges sort lexicographically for `YYYY-MM-DD` and are byte-ordered on both engines' default collations for ASCII digits. `date_trunc` vs `strftime` is not portable and neither honours `REPORT_TZ`; `dayKey` costs one indexed 10-char column and makes every panel the same Prisma call on both engines.

**The whole dashboard is one cached snapshot.** `getDashboardSnapshot(lens)` runs every panel inside a single `prisma.$transaction([...])` — one round-trip batch instead of ~28 — behind a 60-second module-level TTL cache with a `?refresh=1` bypass and an "as of HH:MM" stamp on the page. `requireAdmin()` stays outside the cache; the role check is per request. Without this, two admins refreshing while `/decide` writes will meet at the SQLite write lock.

---

**S0 — anonymity mode (must run first; every other panel reads it)**
```ts
const eligible = await prisma.user.count({ where: { statsEligible: true } });
const mode = eligible <= 1 ? 'single-operator' : eligible < K_ANON ? 'below-floor' : 'anonymised';
```
*New column:* `User.statsEligible`.

**S1 — total users**
```ts
prisma.user.count(),
prisma.user.count({ where: { emailVerifiedAt: { not: null } } }),
prisma.user.count({ where: { disabledAt: { not: null } } }),
prisma.user.count({ where: { role: 'admin', disabledAt: null, emailVerifiedAt: { not: null } } }),
```
*New columns:* `role`, `disabledAt`. Scalar counts, no boundary issue. The admin count uses the same predicate as the ≥1-admin invariant, so the console never displays an admin the invariant does not count.

**S2 — active users (7d)** — two numbers, answering different questions
```ts
const seen = await prisma.user.count({ where: { lastSeenAt: { gte: daysAgo(7) }, disabledAt: null } });
const fillers = (await prisma.applicationLog.groupBy({
  by: ['userId'], where: { dayKey: { gte: sinceKey(7) }, userId: { not: null } },
})).length;
```
*New columns:* `User.lastSeenAt`, `ApplicationLog.userId`, `ApplicationLog.dayKey`. Both rendered **banded** (`1–4 / 5–9 / 10+`) in `anonymised` mode — an exact daily active count is a population-size oracle.

**S3 — profiles created**
```ts
prisma.profile.count(),
prisma.profile.count({ where: { createdAt: { gte: daysAgo(30) } } }),
prisma.profile.count({ where: { isActive: true } }),
```
No new columns. `count()` only — `findMany` on `Profile` from admin code is a lint error, because the row carries `skills`, `aiNotes`, `writingSample`.

**S4 — applications logged (today / 7d / 30d)**
```ts
prisma.applicationLog.count({ where: { dayKey: dayKeyOf(new Date()) } }),
prisma.applicationLog.count({ where: { dayKey: { gte: sinceKey(7) } } }),
prisma.applicationLog.count({ where: { dayKey: { gte: sinceKey(30) } } }),
```
*New column:* `dayKey`. "Today" is a calendar day in `REPORT_TZ`; 7d/30d are rolling windows and are labelled that way.

**S5 — fill effectiveness**
```ts
const eff = await prisma.applicationLog.aggregate({
  where: { dayKey: { gte: sinceKey(30) } },
  _count: { _all: true },
  _avg: { filledCount: true, reviewCount: true },
  _sum: { filledCount: true, reviewCount: true },
});
// Ratio of SUMS, not mean of ratios: a 1-question page must not weigh the same
// as a 30-question Workday form. `?? 0` is required — an empty window returns
// null for _avg on both engines.
const fillRate = (eff._sum.filledCount ?? 0) /
  Math.max(1, (eff._sum.filledCount ?? 0) + (eff._sum.reviewCount ?? 0));
```
No new columns beyond `dayKey`. Phase 7 got these counters right.

**S6 — Layer 1/2/3 breakdown over time** *(suppressed in `below-floor`)*
```ts
const series = await prisma.applicationLog.groupBy({
  by: ['dayKey'], where: { dayKey: { gte: sinceKey(90) } },
  _sum: { layer1Count: true, layer2Count: true, layer3Count: true },
  _count: { id: true },
  orderBy: { dayKey: 'asc' },
});
const cells = await prisma.applicationLog.groupBy({           // for the k-fold
  by: ['dayKey', 'userId'], where: { dayKey: { gte: sinceKey(90) } }, _count: { id: true },
});
// kFold(cells, r => r.dayKey, r => r.userId ?? '', r => r._count.id, K_ANON)
// -> the set of dayKeys allowed to render. Series rows outside it are dropped.
```
In JS: per-day share plus a 7-day trailing mean, rolled to weeks by slicing `dayKey`. The learning-loop signal is layer1 share trending up and layer2 down over *weeks*; a daily chart is too noisy to read it from. *New column:* `dayKey`, `userId`.

**S7 — DecisionCache hit rate** — **count/aggregate only, never `findMany`**
```ts
const cacheSeries = await prisma.applicationLog.groupBy({
  by: ['dayKey'], where: { dayKey: { gte: sinceKey(90) } },
  _sum: { cacheHits: true, cacheMisses: true }, orderBy: { dayKey: 'asc' },
});                                              // k-folded by the same cell map as S6
const observed = await prisma.aiUsageDaily.aggregate({
  where: { dayKey: { gte: sinceKey(30) } },
  _sum: { cacheHitQuestions: true, cacheMissQuestions: true },
});
const [rows, stale, hitSum] = [                  // corpus health — COUNTS ONLY
  await prisma.decisionCache.count(),
  await prisma.decisionCache.count({ where: { expiresAt: { lt: new Date() } } }),
  await prisma.decisionCache.aggregate({ _sum: { hits: true } }),
];
```
*New table:* `AiUsageDaily`. *New index:* `DecisionCache.@@index([createdAt])`.

`prisma.decisionCache.findMany|findFirst|findUnique` is banned in admin code by lint, and `questionHash`/`optionsHash` are NEVER-tier. The "top questions" panel does not touch this table at all — see S10.

**S8 — AI usage: calls, tokens, cost per day** *(suppressed in `below-floor`)*
```ts
const spend = await prisma.aiUsageDaily.groupBy({
  by: ['dayKey'], where: { dayKey: { gte: sinceKey(30) } },
  _sum: { calls: true, inputTokens: true, outputTokens: true, cacheReadTokens: true,
          cacheCreationTokens: true, estimatedCostMicros: true,
          parseFailures: true, degradedDecisions: true },
  orderBy: { dayKey: 'asc' },
});
```
*New table:* `AiUsageDaily`. **`_count._all` is NOT selected** — because the unique key is `(dayKey, userId)`, the row count per day *is* the distinct-AI-user count, which the earlier design surfaced as a free feature. It is the naming oracle that turns every other panel into per-user attribution on a small install. Deleted; S2's banded figure is the sanctioned version.

`estimatedCostMicros` is `Int`; a per-user-per-day value cannot approach 2³¹ ($2,147/day/user) and `SUM` widens to 64-bit on both engines.

**S9 — top users by AI usage**
```ts
const top = await prisma.aiUsageDaily.groupBy({
  by: ['userId'], where: { dayKey: { gte: sinceKey(30) } },
  _sum: { calls: true, inputTokens: true, outputTokens: true, estimatedCostMicros: true },
  orderBy: { _sum: { estimatedCostMicros: 'desc' } }, take: 10,
});
const users = await prisma.user.findMany({
  where: { id: { in: top.map(t => t.userId) } }, select: USER_DEFAULT,
});
```
**Identity + volume is allowed; identity + content is forbidden.** The admin may see "aayush@… — 412 calls, $1.83" because runaway spend is an operational fact they must act on. They may not see which sites, jobs, questions or answers. This panel links to `/admin/users/[id]`, whose default view renders counts, bands and dates only. Below the floor the time series are suppressed, so there is nothing to join this against.

**S10 — top unmatched questions (the goldmine)**
```ts
const solo = mode === 'single-operator';
const rows = await prisma.questionStat.findMany({
  where: {
    quarantined: false,
    text: { not: null },
    occurrences:   { gte: solo ? 1 : 10 },
    distinctUsers: { gte: solo ? 1 : K_ANON },
    lastSeenAt:    { gte: daysAgo(180) },
  },
  orderBy: [{ layer3Count: 'desc' }, { occurrences: 'desc' }],
  take: 50,
  select: { text: true, kind: true, occurrences: true, layer2Count: true,
            layer3Count: true, distinctUsers: true, firstSeenAt: true, lastSeenAt: true },
});
// occurrences / layer2Count / layer3Count are rendered BANDED (10–49 / 50–199 / 200+).
```
*New tables:* `QuestionStat`, `QuestionSeen`. Explicitly **not** `DecisionCache` (§SCHEMA comment) and explicitly **not** the earlier `topQuestions()` implementation, which was an unbounded `groupBy(['questionText','profileId'])` pulling tens of MB of 400-char strings into heap on every admin render, over a table with no `createdAt` index — in the same document that banned reading that table.

Safe by construction: the model has no user or profile column, so no filter narrows it to a person, and the `select` is exhaustive of its non-id fields. The four defences that make k mean something are in the ingest path, §Q-INGEST below.

**S11 — site breakdown** *(suppressed in `below-floor`)*
```ts
const perDomain = await prisma.applicationLog.groupBy({
  by: ['siteDomain'], where: { dayKey: { gte: sinceKey(30) } },
  _count: { id: true },                       // must select `id` to orderBy it
  _sum: { filledCount: true, reviewCount: true,
          layer1Count: true, layer2Count: true, layer3Count: true,
          cacheHits: true, cacheMisses: true },
  orderBy: { _count: { id: 'desc' } },
});
// COUNT(DISTINCT) is plain ANSI SQL, identical on both engines. One statement,
// one row per group, no O(domains x users) heap pass. src/lib/admin/sql.ts is
// the only file permitted raw SQL; Number() coerces PG's BigInt.
const distinct = await distinctUsersByDomain(sinceKey(30));
// Domains below K_ANON distinct users are DROPPED, in the query layer, before
// any array an export could reach.
```
*New column:* `siteDomain`. `site` as sent by the extension is unusable for grouping — unvalidated free text, so "SEEK"/"seek"/"seek.com.au" split three ways, and a modified extension can put anything in it. `siteDomainOf()` stores the **full lowercased host** (`careers.acme.com.au`), not eTLD+1: computing eTLD+1 for `.com.au` needs the Public Suffix List and a naive two-label truncation collapses every Australian site into `com.au`.

**S12 — recent errors** *(kind/code breakdown suppressed in `below-floor`)*
```ts
const recent = await prisma.errorEvent.groupBy({
  by: ['kind', 'code', 'siteDomain'], where: { dayKey: { gte: sinceKey(7) } },
  _sum: { count: true }, _max: { lastSeenAt: true },
  orderBy: { _sum: { count: 'desc' } }, take: 30,
});
const series = await prisma.errorEvent.groupBy({
  by: ['dayKey', 'kind'], where: { dayKey: { gte: sinceKey(30) } },
  _sum: { count: true }, orderBy: { dayKey: 'asc' },
});
const affected = await distinctUserKeysByCode(sinceKey(7));   // COUNT(DISTINCT userKey)
```
*New table:* `ErrorEvent`. `AiUsageDaily.parseFailures / parseRetries / degradedDecisions` is the better source for the parse-failure *rate* (denominator = `calls`). `userKey` never leaves `sql.ts`.

**S13 — backfill health tile (permanent)**
```ts
const unbackfilled = await prisma.applicationLog.count({ where: { dayKey: null } });
```
Renders "N rows not backfilled — run `node scripts/backfill-phase8.mjs`" whenever non-zero. Without it, a skipped backfill makes the layer-breakdown chart — the single most important one, the proof the learning loop works — an empty axis, indistinguishable from "no data". The backfill is also run automatically from `db:deploy`; it is idempotent (`where: { dayKey: null }`).

### Q-INGEST — where the numbers get written

| Write point | What | Blocking? |
|---|---|---|
| `POST /api/ext/applications/log` | additionally sets `userId`, `siteDomain = siteDomainOf(jobUrl, site)`, `dayKey` | yes — same insert |
| `POST /api/ext/ai/decide` (ok) | `recordFillStats()` — see below | **detached via `after()`** |
| `POST /api/ext/ai/decide` (!ok) | `recordError({source:'server', kind:'decide_api', code: result.code})` | same detached batch |
| `POST /api/ext/answers/learn` | **nothing** — see below | — |
| `POST /api/ext/errors` (new) | coalescing upsert | yes |
| `getCurrentUser()` / `authenticateExt()` | throttled `lastSeenAt` | fire-and-forget |

**The ingest path must not pay for the dashboard.** The earlier design put `recordQuestions()` in the awaited path with one `questionSeen.create` plus one `questionStat.upsert` *per question* — 60 individually-committed statements on a 30-question Workday page, each its own fsync, on a single-writer SQLite file, while the admin console ran full-scan aggregates. That is `SQLITE_BUSY` on the fill path and a hang after the AI has already answered.

Corrected: **one function, one batched `$transaction`, deduped within the request, detached from the response** using `after()` from `next/server` (Next 15.5), with the existing `void … .catch(() => {})` shape as the fallback:

```ts
after(() => recordFillStats(userId, { usage, questions, errors }).catch(() => {}));
```

`recordFillStats` dedupes question hashes within the request (a page listing the same question twice must not double-count), then issues exactly one `prisma.$transaction([...])` containing the `AiUsageDaily` upsert, the `QuestionSeen` creates, the `QuestionStat` upserts and any `ErrorEvent` upsert, with an explicit `timeout`. Budget: ≤150 ms of post-response DB time for a 40-question page, load-tested.

`createMany({ skipDuplicates: true })` is the obvious way to write the `QuestionSeen` inserts and is **wrong here** — `skipDuplicates` is unsupported on the SQLite connector and throws at runtime. Create-and-catch on the composite PK is the portable form.

**The goldmine's four defences.** k-anonymity is worthless if the observer can write to the population that defines it.

1. **Never fed from `/answers/learn`.** `learnSchema.question` is 3–2000 chars of caller-authored text with no accompanying batch — the cheapest possible sockpuppet lever, and under Phase 9's generic `questionTextAbove` DOM walk a "question" can easily be captured page prose containing the applicant's own details. `recordQuestions` is fed only from `/decide` misses.
2. **`distinctUsers` counts distinct `userId`, never `profileId`** — profiles are free and unlimited by design, so counting them lets one account with five personas clear any floor alone. And each user contributes to a question at most **once, ever** (that is what `QuestionSeen` is for).
3. **Only `statsEligible` users count** — not admin, not disabled, verified, account ≥30 days old, ≥5 logged applications. An admin controls `registrationOpen` and can mint accounts; a floor built from accounts the observer can create is not a floor.
4. **Counts are published banded**, so subtracting known contributions yields no residual.

Redaction, unchanged in substance and run against the **raw** text before normalisation destroys the signals: reject outright on email / URL / 6+ digit run / street-address pattern / length <8 or >300 / >40 words / <2 alpha tokens. Quarantine (stored, counted, **`text: null`**, never displayed at any k) on a ≥3 non-sentence-initial capitalised-token cluster or the deny-list (`my name`, `i live`, `referee`, `emergency contact`, `next of kin`, …). Then `normaliseForCache()` plus masking runs of **3+** digits (so `"1-2 years"` survives while a postcode or year is masked), capped at 300.

k also does the proper-noun filtering the enumerable blocklist cannot: *"Why do you want to work at Acme Health Cairns?"* will never be asked of 5 eligible users, so it never displays.

**Residual risk, stated honestly:** an operator with both the database and `QUESTION_STAT_SALT` could, before the k-crossing burn or the 14-day sweep, brute-force `userToken` against the known user list. That is an operator with root on their own VPS who could equally read `STORAGE_DIR`. The constraint is that the *console* is not a reader; the per-question salt, the 14-day lifetime, and the total absence of any route touching `QuestionSeen` are what enforce that.

### Q-ERRORS — `POST /api/ext/errors`

```ts
export const extErrorSchema = z.object({
  kind: z.enum(['fill_failure','adapter_failure','client_network']),
  code: z.enum(ERROR_CODES).catch('unknown'),   // <- the single most important line
  siteDomain: z.string().trim().max(100).regex(/^[a-z0-9.-]+$/i),
  extBuild: z.number().int().min(0).max(1_000_000).optional(),
  questionKind: z.enum(['choice','select','freetext','other']).optional(),
  fieldTag: z.enum(['input','select','textarea','div','other']).optional(),
  count: z.number().int().min(1).max(50).default(1),
}).strict();
```

**There is not one free-text field, and CI asserts it.** `code` is a Zod enum with `.catch('unknown')`, not a string — an extension sending the user's answer text as a code records `"unknown"`. That is the difference between a telemetry endpoint and a covert channel. No `message`, no `stack`, no `outerHTML`, no `selector`, no `jobUrl`. `.strict()` makes adding one an explicit decision. `extVersion` is replaced by `extBuild: Int`, closing the second numeric channel.

`siteDomain` is narrowed server-side against a **closed constant** — `KNOWN_SITE_DOMAINS = ['seek.com.au']` plus whatever ships built-in; everything else stores `'other'`, with a `TODO` referencing Phase 9's `EnabledSite`. The earlier design's rule ("must be a domain this user has in `EnabledSite`") referenced a table that does not exist in Phase 8, so it would have been implemented as either accept-anything (100 attacker-chosen bytes per row, rendered to the admin as a domain, persisting 30 days) or collapse-everything (useless, guaranteeing someone loosens it later).

Anti-spam: `authenticateExt` like every `/api/ext/*` route (no unauthenticated path); coalescing upsert on `(dayKey, userKey, kind, code, siteDomain)` so a looping content script produces one row with a rising count; `Content-Length > 2048` rejected before reading; **rate limit and daily cap held entirely in the in-memory limiter**, so a dropped request costs zero queries — the earlier design's `errorEvent.aggregate()` per POST meant a spammer bought an indexed aggregate on every request they were about to have discarded. `src/lib/rate-limit.ts` is a **bounded LRU** (max 5000 entries, evict oldest, periodic prune) — an unswept `Map` keyed by token is a slow leak in a long-lived VPS process, and the same limiter serves the support-grant limits. Over the limit returns **204, never 429**: a 429 invites a retry loop from a client already misbehaving; a 204 makes the extension believe it succeeded and stop. Client-side, at most one report per `(code, domain)` per page load, batched with `count`.

### Q-EXPORT

Exports call the same `aggregates.ts` functions the page calls and serialise `AggRow` — no separate query path, enforced by the same lint rule. `audit.export` requires an explicit bounded filter (date range ≤90d, or a single `targetId`), streams via `ReadableStream` fed by a keyset cursor with a hard row ceiling, records the exact filter, column set, row count and `truncated` flag in the audit metadata, and **never includes `SupportGrant.privateNote`**. Without the ceiling flag, a truncated export is indistinguishable from a complete one.

---

## ROLES_AND_REVOCATION

### 0. Prerequisite: close the password-free path to a session

`/api/auth/register` Branch 1 currently does, for an existing **verified** account, after zero credential checks:

```ts
if (existing?.emailVerifiedAt) {
  await sendAccountExistsEmail(email);
  await startPending({ userId: existing.id, email, purpose: 'signup' });   // <-- 
  return generic;
}
```

That hands the caller's browser a signed pending cookie bound to the victim's user id. `/api/auth/resend` trusts only that cookie and mails a live signup OTP; `/api/auth/verify` consumes it and calls `startSession(pending.userId)`. The victim's password is never involved. Phase 8 promotes this from account takeover to **admin console takeover**, because `requireAdmin()` will happily accept the genuine admin session it produces — and `ADMIN_EMAIL` is the one address an attacker is guaranteed to know. Five fixes, all in Phase 8 step 1:

1. **Delete the `startPending` call from Branch 1.** It serves no purpose — the account exists, the user should log in — and it is the only place a pending cookie is issued without a first factor.
2. `startPending` refuses `purpose: 'signup'` for a user with `emailVerifiedAt != null`.
3. Add `OtpCode.challengeId`; put it in the pending JWT; require the match in `consumeOtp`. A code can then only be redeemed by the browser that requested it.
4. `/api/auth/verify` re-reads `role` and refuses to complete an **admin** session on a challenge whose `purpose !== 'login'`.
5. Register Branch 2 refuses to reclaim any account with `role === 'admin'`. An unverified admin row must never be password-resettable by whoever holds that inbox.

Plus `admin.session.start` audited on every admin session issuance, so this class of path is at least visible.

### 1. `requireAdmin` / `getCurrentUser`

`SessionClaims` becomes `{ userId, email, epoch }`. There is **one** design and one default (`sessionEpoch @default(1)`); the earlier bundle contained a `SessionClaims stays {userId, email}` paragraph that would have made force-logout a logged no-op and the audit row a written record of an action that did not occur.

```ts
export type SessionClaims = { userId: string; email: string; epoch: number };

async function signSession(c: SessionClaims) {
  return new SignJWT({ email: c.email, ep: c.epoch }) /* … unchanged … */;
}

async function readSessionClaims(): Promise<SessionClaims | null> {
  /* … jwtVerify unchanged … */
  // A cookie minted before Phase 8 carries no `ep`. REJECTED, not defaulted:
  // a "missing epoch passes" branch is a permanent bypass of the revocation
  // mechanism, and the alternative costs everyone one re-login on this deploy.
  if (typeof payload.ep !== 'number') return null;
  return { userId: payload.sub, email: payload.email, epoch: payload.ep };
}

export type CurrentUser = {
  id: string; email: string; emailVerifiedAt: Date | null; createdAt: Date;
  role: string; disabledAt: Date | null; announcementSeenVersion: number;
};

export async function getCurrentUser(): Promise<CurrentUser | null> {
  const claims = await readSessionClaims();
  if (!claims) return null;
  const user = await prisma.user.findUnique({
    where: { id: claims.userId },
    select: { id: true, email: true, emailVerifiedAt: true, createdAt: true, role: true,
              disabledAt: true, sessionEpoch: true, announcementSeenVersion: true, lastSeenAt: true },
  });
  if (!user) return null;
  if (!user.emailVerifiedAt) return null;
  if (user.disabledAt) return null;                   // disable == immediate logout
  if (user.sessionEpoch !== claims.epoch) return null; // force-logout / password change
  touchLastSeen(user);                                // throttled, fire-and-forget
  const { sessionEpoch: _e, lastSeenAt: _l, ...rest } = user;
  return rest;
}

/** Invalidate every outstanding cookie for a user, with no session table. */
export async function revokeSessions(userId: string) {
  await prisma.user.update({ where: { id: userId }, data: { sessionEpoch: { increment: 1 } } });
}
```

Call sites: `/api/auth/verify` selects `sessionEpoch` and passes it to `startSession`; the change-password route calls `revokeSessions()` **then** `startSession()` with the incremented value, so changing your password logs out every other device and keeps the current one — a bug fix Phase 8 gets for free.

`middleware.ts` gains `'/admin/:path*'` in **both** `PROTECTED` and `config.matcher` (a `PROTECTED` entry with no matcher entry is inert), as a routing hint only. It runs on Edge with no database, so role, `disabledAt` and `sessionEpoch` are all unreadable there and no middleware outcome is ever authorisation. `requireUser()`'s redirect calls `endSession()` first, so the cookie-present-but-user-null state cannot loop against `AUTH_PAGES`.

### 2. `npm run seed:admin`

```json
"seed:admin": "node scripts/ensure-db-invariants.mjs && node --env-file-if-exists=.env scripts/seed-admin.mjs"
```

`scripts/seed-admin.mjs` imports the **extended** client from `src/lib/db.ts` and appends through `auditAppendTx` with an explicit `{ ip: null, userAgent: null }` context and a `{ id: null, email: 'cli:seed-admin', role: 'system' }` actor — same function, same Zod vocabulary, same seal. (The earlier design's `requestContext()` helper could not exist in a CLI process at all: `headers()` throws outside a request scope, which is why that script ended up routing around every guarantee and writing the system's *first* audit row with a bare `PrismaClient` and an action name — `user.role.promote` — that was not even in the vocabulary.)

It **does not create the account** if the email is unregistered. A `User` row with no password hash and no verified email is either an authentication hole or dead weight, and inventing one gives JobFill a second account-creation path that never goes through email+password+OTP. Behaviour:

| Situation | Result |
|---|---|
| `ADMIN_EMAIL` unset / malformed | exit 1, no writes |
| not registered | exit 2, **no user created**, instructions printed |
| registered but unverified | exit 2, no writes |
| registered, verified, `role='user'` | promoted + one `role.promote` audit row, exit 0 |
| already `role='admin'` | **no write, no audit row**, exit 0 (an audit log full of boot-script no-ops is one nobody reads) |
| already admin but disabled | no write, exit 0, warning |

Ordering trap, one line in the deploy README: **seed the admin before closing registration**, or the operator cannot register.

### 3. Promote / demote / disable — one module, one lock

Two invariants: never yourself (a pure comparison; unraceable), and always ≥1 **active, verified** admin (raceable).

The race is real and the earlier design's comment — "checked INSIDE the transaction so two concurrent demotions cannot both pass" — is false on Postgres at READ COMMITTED. A demotes B while B demotes A: both count 1 remaining, both UPDATE *different rows*, nothing conflicts, both commit, zero admins, `/admin` is a 404 for everyone, and the only recovery is a shell. `SELECT … FOR UPDATE` is not portable and `isolationLevel: 'Serializable'` does not survive the SQLite target.

**Every role/enablement change serialises on `AppConfig.roleMutex`.** The first statement takes that one row's write lock, so a second such transaction blocks there and reads the first's committed result. Postgres and SQLite, any isolation level, no retry loop.

```ts
// src/lib/admin/roles.ts — the ONLY module that writes User.role or User.disabledAt
const SINGLETON = 'singleton';

/** The predicate for "counts as an admin" is identical everywhere: the invariant
 *  count, the S1 display, and the promote precondition. An admin with a null
 *  emailVerifiedAt is a GHOST — getCurrentUser() returns null for them, so they
 *  can never log in — and counting one would satisfy the invariant with zero
 *  usable admins. */
const ACTIVE_ADMIN = { role: 'admin', disabledAt: null, emailVerifiedAt: { not: null } } as const;

export async function setRole(
  actor: AdminUser, targetId: string, next: 'admin' | 'user', ctx: AuditContext,
): Promise<RoleResult> {
  if (actor.id === targetId) {
    // Unconditional, not "unless another admin exists": an admin who wants out
    // asks another admin, which keeps the action in someone else's trail.
    return { ok: false, error: 'You cannot change your own role.' };
  }
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.appConfig.update({ where: { id: SINGLETON }, data: { roleMutex: { increment: 1 } } });

      const target = await tx.user.findUnique({
        where: { id: targetId },
        select: { id: true, email: true, role: true, disabledAt: true, emailVerifiedAt: true },
      });
      if (!target) throw new AdminError('That user no longer exists.');
      if (target.role === next) return { ok: true as const, changed: false };   // idempotent, no row

      if (next === 'admin' && !target.emailVerifiedAt) {
        throw new AdminError('That account has not verified its email address.');
      }
      const activeAdminsAfter = await tx.user.count({
        where: next === 'user' ? { ...ACTIVE_ADMIN, id: { not: targetId } } : ACTIVE_ADMIN,
      });
      if (next === 'user' && activeAdminsAfter < 1) {
        throw new AdminError('This is the last active admin. Promote someone else first.');
      }

      await tx.user.update({ where: { id: targetId }, data: { role: next } });
      await auditAppendTx(tx, {
        actor, ctx,
        action: next === 'admin' ? 'role.promote' : 'role.demote',
        targetType: 'user', targetId: target.id, targetLabel: target.email,
        metadata: next === 'admin'
          ? { from: 'user', to: 'admin', emailVerified: true, activeAdminsAfter }
          : { from: 'admin', to: 'user', activeAdminsAfter },
      });
      return { ok: true as const, changed: true };
    });
  } catch (err) {
    if (err instanceof AdminError) return { ok: false, error: err.message };
    if (isP2025(err)) return { ok: false, error: 'Admin configuration row is missing; run `npm run seed:admin`.' };
    throw err;
  }
}

/** Disabling an admin removes an admin — same lockout by another name, so it
 *  takes the same lock and runs the same count. Disable also force-logs-out. */
export async function setEnabled(actor, targetId, enabled, reason, ctx): Promise<RoleResult> {
  if (actor.id === targetId) return { ok: false, error: 'You cannot disable your own account.' };
  /* same shape: mutex bump -> read -> ACTIVE_ADMIN count -> update
     { disabledAt, disabledReason, disabledByUserId, sessionEpoch: { increment: 1 } }
     -> auditAppendTx('user.disable' | 'user.enable') */
}
```

`AppConfig` singleton availability: `tx.appConfig.update` throws P2025 when the row is absent, and the row is the lock the whole invariant rests on. Swapping `update` for `upsert` is **not** a fix — two concurrent upserts on a missing row both take the create path and neither blocks. It is created by `ensure-db-invariants.mjs` (which runs on every db path including `db:push`), by a once-per-process upsert at `src/lib/db.ts` init, and by `seed:admin`; P2025 is caught and named rather than falling into a generic 500 that tempts someone to delete the mutex line.

### 4. Disabled user → 403 on the extension token, immediately

The check goes **inside `authenticateExt()`, on the same query that resolves the token** — not in the routes and not in a wrapper. The lookup is already happening (adding `user` to the select is a join, not a round trip), and every current and future `/api/ext/*` route inherits it. "Immediately, not at next expiry" falls out because there is no cache in this path; that property is load-bearing and gets a comment.

The return type changes from `ExtIdentity | null` to a discriminated union, because 401 (bad token) and 403 (disabled account) are different answers.

```ts
export type ExtAuth =
  | { ok: true; identity: ExtIdentity }
  | { ok: false; status: 401 | 403; error: string };

export async function authenticateExt(req: Request): Promise<ExtAuth> {
  /* … header/prefix parse unchanged, 401 on failure … */
  const record = await prisma.apiToken.findUnique({
    where: { tokenHash: hashToken(presented) },
    select: { id: true, userId: true, revokedAt: true,
              user: { select: { disabledAt: true, emailVerifiedAt: true } } },
  });
  if (!record || record.revokedAt) return { ok: false, status: 401, error: 'Invalid or missing API token.' };

  // 403, not 401: the token is genuine and the extension must NOT respond by
  // prompting for a new one. This is not fixable by re-pairing.
  if (record.user.disabledAt) {
    return { ok: false, status: 403, error: 'This JobFill account has been disabled. Contact support.' };
  }
  if (!record.user.emailVerifiedAt) {
    return { ok: false, status: 403, error: 'This JobFill account is not verified.' };
  }
  void prisma.apiToken.update({ where: { id: record.id }, data: { lastUsedAt: new Date() } }).catch(() => {});
  return { ok: true, identity: { userId: record.userId, tokenId: record.id } };
}
```

All five `/api/ext/*` routes change by two lines each. The compiler finds every one: changing the return type makes `if (!identity)` a type error at each call site.

Extension side: `background.ts` treats 403 as **terminal** — clears the cached profile, stops retrying, shows the server's message once. No re-pair prompt, no backoff loop.

**`disabledAt` is also checked in `/api/auth/login`, `/api/auth/resend` and `/api/auth/verify`.** Without it a disabled account still completes both factors: correct password → OTP email sent (mailer cost on a channel the operator thought was closed) → `verify` sets `emailVerifiedAt` and calls `startSession`, quietly re-verifying an account that was just shut down; then `(app)/layout.tsx` bounces to `/login`, middleware bounces back to `/dashboard`, and the user is in a silent redirect loop, never learning why — which is exactly what `disabledReason` exists to prevent. In `/api/auth/resend` (`route.ts:38`) and `/api/auth/verify` (`route.ts:61`) the check is the first thing after the user row is loaded. In `/api/auth/login` (`route.ts:83`) it deliberately sits **after** the password is verified and before `checkSendRate`/`issueOtp`, not before both: answering "this account is disabled" to a caller who has proved nothing is a disabled-account enumeration oracle, reachable by anyone who can guess an address. Placed where it is, the 403 is only reachable by someone who already holds the credential, and it still lands early enough to do the work the check exists for — a banned account can no longer make the server send it mail, and it never reaches `startSession`.

### 5. The revocation matrix

| Action | Web session | Extension tokens |
|---|---|---|
| Force-logout (`sessionEpoch` bump) | dead next request | **unaffected** |
| Revoke one API token | unaffected | that token dead next request |
| Disable account | dead next request | **all** dead next request, 403 |

Force-logout deliberately does not kill extension tokens, matching the note already in `tokens.ts` — "revoking extension access never means signing the user out of the web app", and the converse. Disable is the hammer that does both.

---

## FLAGS

**Model:** the `AppConfig` singleton (§SCHEMA). Typed columns rather than a key/value table: defaults live in the schema, so a missing row needs one fallback branch instead of one per key; reading every flag is one primary-key lookup; adding a flag is a reviewed migration. The cost — a migration per flag — is exactly the gate you want on something that changes behaviour for every user at once.

### Read path

```ts
// src/lib/flags.ts
export const DEFAULT_FLAGS: Flags = {
  aiEnabled: true, registrationOpen: true, maintenanceBanner: null,
  announcementBody: null, announcementVersion: 0,
};

const TTL_MS = 5_000;
let cache: { at: number; value: Flags } | null = null;
let lastGood: Flags | null = null;

/**
 * NEVER THROWS. getFlags() now sits on /decide, /draft, /profile/active,
 * /register and every authenticated page render — paths that had no dependency
 * on this row before Phase 8. A propagating exception would turn a transient
 * pool exhaustion or SQLITE_BUSY into a 500 on all of them.
 *
 * On error: serve lastGood indefinitely; fall back to DEFAULT_FLAGS only if we
 * have never read successfully. That means the kill switch FAILS OPEN — a
 * deliberate choice, stated once: the switch exists to stop runaway spend, not
 * as a security control, and if the DB is down /decide fails at the profile
 * load anyway. Failing closed would let one blip stop all AI answering.
 */
export async function getFlags(): Promise<Flags> {
  const now = Date.now();
  if (cache && now - cache.at < TTL_MS) return cache.value;
  try {
    const row = await prisma.appConfig.findUnique({ where: { id: 'singleton' }, select: { /* … */ } });
    const value = row ? normalise(row) : (lastGood ?? DEFAULT_FLAGS);
    cache = { at: now, value };
    lastGood = value;
    return value;
  } catch {
    logOncePerWindow('flags-read-failed');
    return lastGood ?? DEFAULT_FLAGS;
  }
}

/** Write-through: the writing process sees the change on its very next read. */
export async function updateFlags(patch: Partial<Flags>) { /* upsert + flagsVersion++ */ cache = null; }
```

**Invalidation is local-on-write plus TTL for everyone else.** No pub/sub, no Redis — this is a self-hosted app running as one or a few Node processes. The TTL is the cross-process staleness bound; a kill switch that reaches every worker within five seconds is still a kill switch. The admin UI says "changes reach all workers within ~5s" next to the toggles. The cache is warmed at process start so the first requests after a restart are not the most exposed. **The read path never creates the singleton row** — a lazy upsert would turn every page load into a write and would race the role mutex on the same row.

### Enforcement points

**`/api/ext/ai/decide`** — after Zod parsing (so the question ids are known), **before `anthropicFor()`**: before the key is decrypted, before the profile is loaded, before any Anthropic code path is touched.

```ts
const flags = await getFlags();
if (!flags.aiEnabled) {
  // 200, not 503. Structurally identical to a normal response — every question
  // comes back answer:null / confidence:'low' — because that is ALREADY how the
  // pipeline says "the AI had nothing for this", and it is what routes them to
  // Layer 3. An error status would need a new branch in the extension, and new
  // branches are where graceful degradation goes to die.
  return extOk(req, {
    aiEnabled: false,
    decisions: parsed.data.questions.map(q => ({
      id: q.id, answer: null, confidence: 'low' as const,
      reason: 'AI answering is currently turned off.', source: 'disabled' as const,
    })),
    usage: { cacheHits: 0, cacheMisses: 0, decideCalls: 0, inputTokens: 0, outputTokens: 0,
             cacheReadInputTokens: 0, cacheCreationInputTokens: 0, estimatedCostMicros: 0 },
  });
}
```

**`/api/ext/ai/draft` gets the same gate.** The addendum names only `/decide`, but Phase 5 drafting is the same Anthropic spend on the same key; a kill switch that leaves `/draft` running is not a kill switch. Returns `extOk(req, { draft: null, aiEnabled: false })` and the textarea stays orange.

**Nothing is added to `src/lib/ai/decide.ts`.** `decide()` is a pure engine with one caller; policy belongs at the route boundary where it can short-circuit before any work happens. The one required edit to that file is unrelated: `mapSdkError` gains a machine `code` (`'ai_auth' | 'ai_rate_limit' | 'ai_connection' | 'ai_api' | 'ai_refusal' | 'ai_unknown'`) so `ErrorEvent.code` carries a closed-set value rather than a human message.

**`/api/auth/register`** — the flag check is the **first statement in the handler**, before `readJson`, before the user lookup, before bcrypt:

```ts
const flags = await getFlags();
if (!flags.registrationOpen) return fail(403, 'Registration is currently closed.');
```

The no-enumeration property is "the response is identical for every email address". Closing registration changes it identically for all addresses, so the property survives — and it survives *because* the check runs before the address is parsed. A closed instance answers in constant time with no per-address variation, which is strictly stronger than the open case. Three things must not happen, each reintroducing enumeration: not "closed unless this email has an unverified account"; not "closed but still send the account-exists email"; not placed after the `findUnique`. `/verify`, `/resend` and `/login` are **not** gated — someone who registered ten seconds before the flip must be able to finish, and gating them would create a per-address difference (verified unaffected, mid-signup blocked), which is enumeration by another door. The `/register` page reads the flag and renders "Registration is currently closed" instead of the form; cosmetic only, never the enforcement.

**`/api/ext/profile/active`:**

```ts
capabilities: {
  // ANDed with the global flag rather than reported separately. content.ts
  // already gates the whole Layer 2 block on `capabilities.aiDrafting`, so the
  // kill switch takes effect on extensions that are ALREADY INSTALLED, with no
  // extension update and no version negotiation.
  aiDrafting: hasAiKey && flags.aiEnabled,
  aiEnabled: flags.aiEnabled,
  aiDisabledReason: !flags.aiEnabled ? 'admin' : !hasAiKey ? 'no-key' : null,
},
flags: { maintenanceBanner: flags.maintenanceBanner },
```

### Exact graceful degradation with `aiEnabled: false`

This is the acceptance criterion, so step by step:

1. `background.ts` fetches `/profile/active` once per fill session. `capabilities.aiDrafting` arrives `false`.
2. In `content.ts` `fill()`, the existing `if (profile.capabilities.aiDrafting)` block at line 49 is skipped entirely. **No request to `/decide` is made at all** — the switch saves the round trip, not just the API call.
3. **Layer 1 runs unchanged.** `runFill(blocks, profile.rules)` matches every saved AnswerRule, fills those fields, green outline. Nothing about Layer 1 depends on the flag.
4. Everything Layer 1 did not answer keeps `status: 'needs-you'` — orange dashed outline, listed in the panel's "needs you" section. **That is Layer 3, reached by the ordinary path, not by an error handler.**
5. The panel renders one neutral **grey** line at the top: *"AI answering is off — filled from your saved answers only."* Wording distinguishes `aiDisabledReason: 'admin'` ("turned off by the administrator") from `'no-key'` ("add an Anthropic key in settings"). Not red, not a toast, not a modal.
6. **Zero errors anywhere:** no `console.error`, no thrown exception, no failed-request badge, no retry, no backoff timer, no queued request. At most one `console.info` per page.
7. **The learning loop still works.** Answering an orange field and clicking "Save as rule" still POSTs `/answers/learn`, which is not gated by `aiEnabled` — that endpoint contains no AI. Layer 1 coverage keeps growing during the outage, which is exactly what you want.
8. `/applications/log` still fires with `layer2Count: 0`, `decideCalls: 0`, zeroed cache/token counters. The dashboard's layer breakdown shows layer 2 falling to zero for the duration — **the kill switch is visible in the insights, not silent.**
9. **Flag flipped mid-session:** the profile is fetched once per page load, so one in-flight `/decide` can still arrive. The server answers it with the 200 all-low/null shape above, those fields go orange, and the panel shows its normal "needs you" list. Still no error path — which is the entire reason the server response was designed to look like a normal response rather than a 503.
10. The options page renders its own "AI drafting" toggle **disabled**, labelled "Turned off by the administrator", instead of silently ignoring the user's setting. `Settings.aiDrafting` (the local preference) is untouched, so flipping the global flag back restores whatever the user had chosen.

### Announcement banner

Two distinct objects. **`maintenanceBanner`** is operational, always visible, **not dismissible** (an outage notice you can dismiss is one nobody reads), no per-user state, rendered red above everything. **`announcementBody` + `announcementVersion`** is the dismissible one, rendered blue below it.

Visibility: `body non-empty ∧ announcementVersion > user.announcementSeenVersion`. Both operands are **already in memory** — the version comes from the flag cache, the watermark from the `select` `getCurrentUser()` already performs. **The banner costs zero additional queries, and rendering its absence costs zero too.**

A watermark beats an `AnnouncementDismissal` join table: no row per user per announcement forever, no cleanup story, and "re-announce to everyone including prior dismissers" is `announcementVersion: { increment: 1 }` rather than a bulk delete across every user's rows. One announcement at a time is a real constraint and the right one for a self-hosted single-operator product; an announcement *history* table is the upgrade path and nothing here forecloses it.

The only write is a deliberate click, guarded so a repeat is a no-op at the database:

```ts
// updateMany with an `lt` guard, not update: a double-click, two tabs, or a
// replayed request matches zero rows and performs no row write. Also monotonic —
// a stale request carrying an older version cannot move the watermark backwards
// and resurrect a dismissed banner.
await prisma.user.updateMany({
  where: { id: user.id, announcementSeenVersion: { lt: announcementVersion } },
  data: { announcementSeenVersion: announcementVersion },
});
```

Dismissal is optimistic client-side (`setOpen(false)` then `void fetch(...)`) — a failed dismissal means the banner returns on the next page load, which is the correct failure mode for something whose whole job is to be seen. Net: **0 writes per page load, exactly 1 write per user per announcement version.**

Setting the announcement bumps the version; **clearing it does not** (there is nothing to show, so burning a version would only re-show the next one to nobody's benefit).

---

## BUILD_ORDER

Each step leaves the app working, ships its own tests, and can be committed alone.

**1 — Close the auth bypass.** The five fixes in `ROLES_AND_REVOCATION` §0: delete `startPending` from register Branch 1; `startPending` refuses `signup` for a verified user; add `OtpCode.challengeId` (nullable, so this is also step 3's first additive column — land it here with its own tiny migration after step 2, or land the code change now and the column in step 3 with a null-tolerant `consumeOtp`); Branch 2 refuses admin rows. *No Phase 8 feature depends on this; it is first because Phase 8 makes it worse.* Tests: the takeover sequence returns 401 at `/resend`.

**2 — Migration baseline.** `--from-empty --to-url $DATABASE_URL` → `0000_baseline` → `migrate resolve --applied`. Add the drift-check preflight to CI. Add `prisma/migrations/README.md` (per-provider lineage, AuditLog escape procedure). **Nothing else changes.** Test: `migrate diff --from-url … --to-schema-datamodel --exit-code` reports exactly the Phase 8 delta.

**3 — Invariants + test harness + client extension.** `scripts/ensure-db-invariants.mjs` (triggers, `AppConfig` singleton, `dayKeyTz` check), wired into `predev`/`db:push`/`db:migrate`/`db:deploy`. `db.ts` gains the `$extends` guard, the boot probe and the once-per-process singleton upsert. Remove `scripts/` from `ignorePatterns`. Add the single `test` script: `node test/build-test-bundle.mjs && node --test test/*.test.mjs`. Tests: `audit-immutable.test.mjs` (against a scratch DB built by the invariants script) — but note `AuditLog` does not exist yet, so this step's test asserts the script is idempotent and the singleton exists; the trigger assertions land with step 4.

**4 — Schema migration + backfill.** All schema changes in one `migrate dev --name phase8_admin`. `scripts/backfill-phase8.mjs`: paged 500-at-a-time over `dayKey IS NULL`, **one `$transaction` per page** (not 500 commits), reusing the same `dayKeyOf`/`siteDomainOf` helpers as the write path, with an explicit legacy-`site` map enumerated first via `groupBy(['site'])` and `'unknown'` for anything unmapped. Also backfills `anthropicKeySetAt`, `writingSampleChars`, `statsEligible`. Wired into `db:deploy`. Now `audit-immutable.test.mjs` runs in full. App behaviour unchanged — every new column is nullable or defaulted and nothing reads them yet.

**5 — Session epoch + disabled everywhere.** `session.ts` (`ep` claim, `role`/`disabledAt`/epoch checks, `revokeSessions`, throttled `lastSeenAt`), `tokens.ts` (`ExtAuth` union), the five `/api/ext/*` routes (compiler-enforced), `/api/auth/{login,resend,verify}` disabled checks, change-password revoke-then-start, `endSession()` before the `requireUser` redirect. **Everyone re-logs in once on this deploy** — stated in the release note. Tests: revocation, disabled 403, no redirect loop.

**6 — AuditLog module.** `audit.ts` with `AUDIT_ACTIONS`, `auditAppendTx`, seal, `auditList`, `auditVerifySeals`. Repo-wide lint rules for `auditLog.update|delete|…`. No callers yet.

**7 — Roles + guard + seed:admin.** `roles.ts` (mutex, `ACTIVE_ADMIN`, promote/demote/enable/disable), `guard.ts`, `route.ts`, the role/`role`-write lint rule, `scripts/seed-admin.mjs`. Middleware matcher entry. Tests: the concurrency test (two crossing demotes → exactly one succeeds, ≥1 admin remains), unverified-promote refusal, seed idempotency.

**8 — Admin shell + lens + boundary tests.** `(admin)` route group, layout, `error.tsx` (static message + digest only, never `error.message`), `lens.ts`, `aggregates.ts` with `kFold`, `sql.ts`. Admin lint overrides. `admin-boundary.test.mjs` in full. The console renders a user list and nothing else. `user.view` / `user.search` audited from here on.

**9 — Ingest.** `applications/log` sets `userId`/`siteDomain`/`dayKey`. `recordFillStats()` batched + detached via `after()`. `AiUsageDaily`, `QuestionStat`/`QuestionSeen` pipeline, `ErrorEvent`, `POST /api/ext/errors`, `rate-limit.ts` (bounded LRU), `decide.ts` error `code`. Load test: ≤150 ms post-response for a 40-question page.

**10 — Dashboard.** `getDashboardSnapshot()`, the mode gate, all twelve panels, banding, the backfill health tile, the self-audit panel. `EXPLAIN`/`EXPLAIN QUERY PLAN` output for all twelve committed as a checked-in artefact.

**11 — Handling actions.** Disable/enable, force-logout, token revocation, user detail page. Bounded/streamed exports.

**12 — Flags + extension degradation.** `AppConfig` reads, `flags.ts`, the four enforcement points, announcement banner + dismiss route, extension changes (`content.ts` untouched — the gate already exists; `panel.ts` grey line; `options.ts` disabled toggle; `background.ts` terminal 403).

**13 — Support view.** `SupportGrant`, step-up auth, `SupportLens<G>`, group-narrowed readers, the red chrome, `/admin/support`, notification tracking, monthly rollup.

**14 — Operations.** `scripts/sweep.mjs` (ErrorEvent >30d, QuestionSeen >14d, expired DecisionCache, lazy SupportGrant close, `statsEligible` recompute, Document integrity → `fileMissingAt`), the crontab line in the deploy README, and the opportunistic hourly trigger guarded by `AppConfig.lastSweepAt`. **The sweeper does not know `AuditLog` exists.** Deploy README: two-role Postgres recipe, seed-before-closing-registration, `AUDIT_SEAL_KEY` outside the DB.

---

## TEST_LIST

Single harness: `"test": "node test/build-test-bundle.mjs && node --test test/*.test.mjs"`. New tests are `.mjs` under `test/`, like the existing `decide-cycle` and `reconcile` suites; any TypeScript they need is added as an esbuild entry point. (`--experimental-strip-types` does not resolve the `@/*` tsconfig alias, so `import { prisma } from '@/lib/db'` would throw `ERR_MODULE_NOT_FOUND`.)

### A. Migration & schema
1. Baseline generated `--to-url` contains **no** `role`/`disabledAt`/`sessionEpoch` — proves the baseline describes the database, not the drifted schema file.
2. After `migrate dev`, `migrate diff --from-url … --to-schema-datamodel --exit-code` is empty — proves no residual drift.
3. Every Phase 8 `ALTER TABLE ADD COLUMN` is nullable or constant-default — proves no SQLite table rebuild, i.e. additive-only.
4. `ensure-db-invariants.mjs` is idempotent across three runs and re-creates a trigger dropped between runs — proves `db push` rebuilds are repaired.
5. `AppConfig` singleton exists after `db:push`, `db:deploy` and `seed:admin` independently — proves the lock target is never missing.

### B. Auth (the bypass, as an attack)
6. **Attack:** `POST /register` with a verified victim's email, then `POST /resend` → **401**, no OTP is issued, no pending cookie exists. Proves the password-free path to a session is closed.
7. **Attack:** an OTP issued for challenge A cannot be redeemed by a browser holding challenge B's pending cookie. Proves `challengeId` binding.
8. `/verify` refuses to complete an **admin** session on a `signup`/`reset` challenge.
9. `/register` Branch 2 refuses to reclaim a `role='admin'` row.
10. `/register` responses are byte-identical for a registered, an unverified, and a never-seen address, with `registrationOpen` both **open and closed**. Proves closing registration preserves no-enumeration.

### C. Sessions & revocation
11. Sign a session, `revokeSessions(userId)`, old cookie → `getCurrentUser()` returns `null`. Proves force-logout is not a logged no-op.
12. Change password → other devices logged out, current device retained. Proves revoke-then-start ordering.
13. A pre-Phase-8 cookie (no `ep`) is rejected. Proves fail-closed on the missing claim.
14. Cookie-present-but-user-null does not loop between `/login` and `/dashboard`.

### D. Roles
15. **Concurrency:** two crossing demotes fired in parallel → exactly one succeeds; `count(ACTIVE_ADMIN) >= 1` afterwards. Proves the `roleMutex` lock, and fails against the unlocked implementation.
16. Same for demote-vs-disable and disable-vs-disable.
17. Promoting an unverified account is refused; an unverified admin is **not** counted by the invariant. Proves the ghost-admin lockout is closed.
18. Self-promote, self-demote and self-disable are refused unconditionally.
19. `seed:admin`: unset / malformed / unregistered / unverified / promotable / already-admin — six cases, and already-admin writes **no audit row**.
20. Missing `AppConfig` row yields the named error, not a generic 500.

### E. Audit immutability
21. `prisma.auditLog.delete()` rejects (client extension), and `$executeRawUnsafe('DELETE FROM "AuditLog"')` rejects (trigger), on a scratch DB built by `ensure-db-invariants.mjs`. **Hard failure, never a skip** — a missing trigger must turn the suite red.
22. Grep `src/**` **and `scripts/**`** for `auditLog.(update|delete|deleteMany|upsert)` → zero hits; `audit.ts` is the only file matching `prisma\.auditLog`.
23. Every `AUDIT_ACTIONS` key has a Zod schema, and every schema rejects an unknown key.
24. Seal verification: 50 **concurrent** appends → `auditVerifySeals` reports zero broken. Proves the seal has no ordering dependency (the property the abandoned hash chain lacked).
25. Editing a row's `metadata` out-of-band (trigger temporarily dropped) is detected by `auditVerifySeals`.

### F. Privacy boundary — written as attacks
26. **Attack:** build a rainbow table of `questionHash(t)` over 500 common screening phrasings, then attempt to obtain `{profileId, questionHash}` pairs through every exported admin function. Proves `questionHash`/`optionsHash` are unreachable and the per-user screening-question history cannot be reconstructed.
27. **Attack:** on a seeded 6-user install, attempt to attribute a day's site breakdown / layer breakdown / error rows to a named user using only DEFAULT-tier panels. Proves per-cell k-folding and the deletion of the distinct-users-per-day oracle.
28. **Attack:** register 4 sockpuppets and POST a target question through `/answers/learn` and `/decide`; assert `distinctUsers` does **not** reach `K_ANON` (accounts are not `statsEligible`) and the question does not surface.
29. **Attack:** one user with 5 profiles asks the same question; `distinctUsers` is **1**. Proves the fold to userId.
30. Grep `src/lib/admin/**`, `src/app/(admin)/**`, `src/app/api/admin/**` for `writingSample|storagePath|tokenHash|passwordHash|anthropicKeyEnc|codeHash|questionHash|optionsHash` → **zero hits, no allow-listed exceptions.** Proves NEVER columns are never *selected*, not merely never *emitted*.
31. Every `*_DEFAULT` and `GROUP_SELECT` fragment ∩ `NEVER_READABLE` = ∅ and `*_DEFAULT` ∩ `SUPPORT_ONLY` = ∅, driven by the tier table. Adding `writingSample: true` fails CI with a message naming the field.
32. No exported `aggregates.ts` function returns a type carrying `userId`/`profileId`/`email`; every one carries the `users` witness.
33. No file under `(admin)`/`api/admin` contains `@/lib/db`, `@/lib/storage`, `new PrismaClient`, `'use server'`, or an `eslint-disable`.
34. Grep those three trees for `createToken|startSession|signSession|hashPassword` → zero. Proves no impersonation path.
35. **Attack:** a modified extension POSTs answer text as `ErrorEvent.code` and as a 100-char `siteDomain`. Asserts `code === 'unknown'` and `siteDomain === 'other'`. Plus: every `ErrorEvent` column is enum/int/timestamp.
36. `QuestionStat` rows with `quarantined: true` have `text === null`. Proves exclusion is a property, not a `where` clause.
37. `GROUP_SELECT` is total and injective over `SupportFieldGroup`; every exported support reader takes a group-narrowed lens.
38. **Attack:** open a grant for `['apiToken.label']` and attempt to read `profile.freetext`. Type error at compile time, and the runtime projection contains no ungranted field. Proves the audit row cannot attest to a narrower read than occurred.
39. `openSupportLens` for user A cannot read user B (the subject is not a parameter).
40. Reading a SUPPORT field with a revoked / expired / wrong-admin grant throws, and writes `support.grant.denied`.
41. Exports call `aggregates.ts` and emit only `AggRow`; a sub-k domain present in the raw dataset is **absent** from the export. Proves folding happens in the query layer.

### G. Guard coverage
42. Every `page.tsx` under `(admin)` and every `route.ts` under `(admin)` **or** `api/admin` has its guard call as the first `await`. Globs **both trees** — proves a `route.ts` placed beside its page is not invisible.
43. Negative integration: enumerate every discovered admin path at build time, fire anonymous and ordinary-user requests → 401/403 for API, redirect/404 for pages. The static check proves the wrapper is present; this proves it works.

### H. Ingest & operations
44. A 40-question `/decide` adds ≤150 ms post-response DB time and issues **one** transaction. Proves the write amplification is gone.
45. Duplicate questions within one request are deduped; `occurrences` increments once.
46. `QuestionSeen` rows are burned at k and swept at 14 days.
47. Rate-limit LRU is bounded: 20 000 distinct tokens leave ≤5000 entries.
48. Over-limit `/api/ext/errors` returns **204** and performs **zero** database queries.
49. `getFlags()` never throws when the query fails; returns `lastGood`, then `DEFAULT_FLAGS`.
50. Backfill is idempotent and resumable; re-running changes nothing; the health tile reads 0 afterwards.
51. `dayKeyTz` mismatch produces a loud boot warning, not silently mixed day boundaries.
52. `sweep.mjs` deletes from `ErrorEvent`/`QuestionSeen`/`DecisionCache` and **never** names `AuditLog`.

### I. Query correctness & portability
53. All twelve panels run green against **both** a SQLite and a Postgres fixture, including `orderBy: { _count: { id: 'desc' } }` with `_count: { id: true }` selected (the mismatch is a runtime validation error that only appears when the page is opened).
54. `COUNT(DISTINCT)` helpers in `sql.ts` return identical results on both engines, with `Number()` coercion of Postgres BigInt.
55. `_avg` on an empty window returns null on both engines and is `?? 0`-guarded.
56. Rates are ratios of sums, not means of ratios — asserted on a fixture with one 1-question and one 30-question fill.
57. `dayKey` lexicographic range filters return the same rows as the equivalent `createdAt` range in `REPORT_TZ`.
58. Every list/export parameter is clamped server-side (`take` 1–100) and paginates by keyset, not `skip`.

### J. The four acceptance criteria
59. **Seeded admin sees real stats.** Seed a database with the existing usage shape (one user, several profiles, ~40 `ApplicationLog` rows, populated `DecisionCache`), run the migration and backfill, `seed:admin`, log in as admin: `/admin` renders **non-zero** totals, a populated layer-breakdown series, a cache hit rate, an AI cost figure, and the goldmine panel — in `single-operator` mode with its banner, backfill tile at 0. *This is why the mode gate collapses at ≤1 eligible user rather than suppressing everything.*
60. **Disabling a user 403s their token immediately.** Create a user + token, `GET /api/ext/profile/active` → 200; disable via `/api/admin/users/[id]/disable`; the **very next** request with the *same* token → **403** with the disabled message (not 401, no cache flush, no re-pair). Their web session dies on the next request too. Re-enable → 200 again.
61. **`aiEnabled=off` degrades gracefully.** Flip the flag; run the extension fill harness against `extension/test-fixtures/seek-hard.html` and assert: **zero** requests to `/decide`; Layer 1 rules still fill green; every unmatched field is orange `needs-you`; the panel shows exactly one grey line naming the admin as the reason; **zero** `console.error` calls and zero thrown exceptions; `/answers/learn` still succeeds; `/applications/log` posts `layer2Count: 0, decideCalls: 0`. Then, mid-session: a `/decide` request sent after the flip returns **200** with all-low/null decisions and no error branch is taken.
62. **Every action appears in AuditLog.** Enumerate `AUDIT_ACTIONS`; for each mutating key, drive the action function and assert exactly one row with the right `action`, `targetType`, `targetId`, `targetLabel`, and a schema-valid `metadata`. Then the negative: force `auditAppendTx` to throw and assert the mutation **rolled back** — proving there is no interleaving in which the action happened and the row does not. Then the coverage assertion: every exported function in `roles.ts` and `actions.ts` appears in the enumeration, so a new action cannot be added without a logged event.

---

### Medium/low findings not fixed, and why

Every critical and high finding is answered above **as a plan**. What actually shipped against each of them is recorded in the Resolution ledger at the top of this document and, finding by finding, in `PHASE-8-ATTACKS.md` — read those for status rather than this sentence. Two low items are deliberately declined:

- **Rotating `QUESTION_STAT_SALT` on a schedule.** Declined. Rotation resets distinct-user counting, so a scheduled rotation permanently caps the goldmine's usefulness in exchange for hardening a residual risk that already requires root on the operator's own VPS. The 14-day `QuestionSeen` sweep (adopted) delivers most of the benefit with none of the cost. Documented as a manual option for anyone who wants it.
- **A retention policy for `AuditLog`.** Declined by design, not by omission — see `AUDIT_LOG` §3.
---

## Tech debt accepted at Phase 8 sign-off

### `SupportGrant.privateNote` doubles as the field-group store

**What was built.** A grant's authorised field groups are encoded as a
`groups:profile.freetext,answerRule.content` prefix inside `privateNote`, parsed
back by `parseGroups()` in `src/lib/admin/support.ts`. The plan implies a
dedicated column.

**Why.** The set has five members and one consumer. A schema column would have
meant a second migration in the same phase for a value that is written once at
grant creation and read once per view.

**What it costs.** Three things, none of them currently biting but all of them
real:

1. `privateNote` is documented as "operator-authored note, never user content"
   and is deliberately excluded from the shared grant list and from exports.
   That exclusion now also hides the field groups, which are *not* sensitive and
   arguably belong on the register — an admin reviewing a colleague's grant
   cannot see what it authorised.
2. The encoding is positional and unvalidated at the database level. A malformed
   note degrades to zero groups, which `openSupportLens` correctly treats as
   `no-groups` (fail-closed), but the failure is silent rather than a constraint
   violation.
3. It blocks the field from being used for its documented purpose. If an
   operator note is ever added to the UI, the prefix has to be carved out of the
   same string.

**Fix when touched.** Add `SupportGrant.groups String` (comma-separated, same
encoding) in the next migration that touches the table, backfill from the
prefix, and surface it on `/admin/support`. Until then `parseGroups()` is the
single place that knows the layout, and the boundary tests pin the behaviour.

### `NEVER_FIELDS` matches bare field names, not model+field paths

**What was built.** `NEVER_FIELDS` in `src/lib/admin/lens.ts` is flattened to a
list of bare column names, and the boundary test in `admin.test.mjs` greps the
admin source for `<name>: true`. So a field is banned by its *name*, everywhere,
regardless of which model it belongs to.

**Why it survived Phase 8.** The five NEVER-tier columns
(`writingSample`, `passwordHash`, `anthropicKeyEnc`, `storagePath`, `tokenHash`)
happen to have names that are unique across the schema, so bare-token matching
and qualified matching give identical answers today.

**What it costs.** It constrains the schema from a direction nobody expects.
Phase 9 hit this immediately: the natural name for `AdapterFeedback`'s reporter
column was `userId`, and tiering that as NEVER would have banned the literal
string `userId: true` across the whole admin tree — breaking three existing,
entirely legitimate selects (`aggregates.ts`, `lens.ts`, `roles.ts`). The column
is called `reporterUserId` purely to route around the matcher. That is the
enforcement mechanism dictating schema naming, which is backwards.

It also means the scan cannot express "`Document.storagePath` is NEVER but
`SomeOtherModel.storagePath` is fine" — a distinction a future model may need.

**Fix when touched.** Make `NEVER_FIELDS` entries qualified `Model.field` pairs
and have the scan match on the select's enclosing model context rather than on a
bare token. That is a real change to the scan (it currently has no notion of
which model a `select` belongs to), which is why it was not done inside Phase 9
— the shipped behaviour is correct, only its expressiveness is limited. Until
then, a NEVER-tier column must be given a name that is unique across the schema,
and `reporterUserId` is the standing example of what that costs.

Related: the scan's file predicate was widened in Phase 9 (`isAdminFile` now
also reads `lib/admin/` and `lib/sites/`, which it previously skipped entirely)
and a test now pins its own coverage.
