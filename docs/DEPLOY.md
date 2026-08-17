# Deploying JobFill

Written for the first production deploy and every one after it. The ordering
matters in two places and both are called out.

---

## 1. Environment

Required. The app refuses to boot without them (`src/lib/env.ts` validates at
startup rather than failing at first use).

| Variable | Notes |
|---|---|
| `DATABASE_URL` | `postgresql://…` in production. The provider is switched automatically — see below. |
| `JWT_SECRET` | ≥32 bytes of randomness. **Also the audit seal key.** See the warning in §5. |
| `ENCRYPTION_KEY` | Exactly 32 bytes, base64. Encrypts the per-user Anthropic key (AES-256-GCM). |
| `APP_URL` | Public origin, no trailing slash. Used in emails and CORS. |
| `ADMIN_EMAIL` | The account `npm run seed:admin` promotes. Must already exist and be verified. |
| `SMTP_*` | Omit in development to use the console driver. |
| `ANTHROPIC_MODEL` | Optional. Defaults to the pinned model. |

Generate the two secrets:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"   # JWT_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"      # ENCRYPTION_KEY
```

---

## 2. Database

The schema is Postgres-first but kept SQLite-compatible (no native enums, no
`@db.*` attributes, no scalar lists) so development runs on a file. The provider
is rewritten from `DATABASE_URL` by `scripts/set-db-provider.mjs`, which runs
automatically in `predev` and `prebuild` — you do not set it by hand.

**Production uses migrations. Never `db push`, never `migrate reset`.**

```bash
npm run db:deploy    --workspace web    # prisma migrate deploy
npm run db:invariants --workspace web   # triggers that Prisma cannot express
```

`prisma/migrations/` currently holds:

- `0_init` — all 16 tables.
- `1_audit_log_immutable` — the AuditLog append-only triggers.

### Baselining an existing database

If Postgres already has the tables (e.g. it was created with `db push` before
migrations existed), mark the baseline as applied instead of running it:

```bash
npx prisma migrate resolve --applied 0_init  --schema web/prisma/schema.prisma
npx prisma migrate resolve --applied 1_audit_log_immutable --schema web/prisma/schema.prisma
```

Then run `db:invariants` to install the triggers, which `resolve` skips.

---

## 3. First admin

There is no bootstrap password and no way to create an admin from the UI.

```bash
# 1. Register ADMIN_EMAIL through the normal signup flow and verify the code.
# 2. Then:
npm run seed:admin --workspace web
```

The script refuses to promote an account that does not exist, has not verified
its email, or is disabled — otherwise whoever registered an address first would
inherit the role when the real owner later verified it. It is idempotent and
writes a sealed audit row. Every admin after the first is promoted through the
console, where the action is logged.

---

## 4. Scheduled jobs

```bash
# Daily. DRY RUN BY DEFAULT — it prints what it would delete and exits.
npm run db:sweep --workspace web -- --apply
```

Run it once without `--apply` first and read the output. It deliberately does
not touch `AuditLog` (append-only) or `QuestionSeen` (deleting those would
inflate the distinct-user counts past the k-anonymity floor and start publishing
cells that are meant to be suppressed).

---

## 5. The audit seal — read before rotating secrets

`AuditLog.seal` is an HMAC over the row's material fields keyed with
`JWT_SECRET`. It is the last line of defence: a row altered by someone with
direct database access still fails verification on `/admin/audit`.

**Rotating `JWT_SECRET` invalidates every existing seal.** The rows are not
damaged and nothing is lost, but the audit page will show `seal invalid` against
all history from before the rotation, and `auditTamperCount()` will jump. That
is indistinguishable, on the page, from someone having tampered with them.

If you must rotate:

1. Record the tamper count and the newest row id beforehand.
2. Rotate.
3. Note in your own records that everything before that id is sealed under the
   previous key.

A future improvement is a `sealKeyId` column so both keys can verify. It is not
built, and until it is, treat rotation as a decision with a permanent cost.

Rotating `ENCRYPTION_KEY` is different and worse: stored Anthropic keys become
undecryptable and every user must re-enter theirs. There is no recovery path.

---

## 6. Three layers protect the audit trail

Listed so that nobody removes one thinking it is redundant:

1. `src/lib/admin/audit.ts` exposes no update or delete function.
2. `src/lib/db.ts` — a Prisma `$extends` hook throws on
   `update|updateMany|upsert|delete|deleteMany` for `auditLog`, so even a raw
   client call fails.
3. `1_audit_log_immutable` — Postgres triggers refuse `UPDATE`, `DELETE` and
   `TRUNCATE` regardless of the caller.

Layer 3 is the only one that still holds at a `psql` prompt. A superuser can
`ALTER TABLE … DISABLE TRIGGER`; nothing inside the database can prevent that,
which is precisely why the seal is keyed outside it.

`npm run db:invariants` verifies all three by attempting a raw update and delete
and reporting a non-zero exit if either succeeds. Run it after every deploy.

---

## 7. Pre-flight

```bash
npm run typecheck --workspace web
npm run lint      --workspace web
npm test          --workspace web        # 75
npm test          --workspace extension  # 45
npm run build     --workspace web
```

Then, against the running instance, the end-to-end suites in the scratchpad
(`phase2/3/5/7/8`, `authfix`, `regfix`, `bf`, `support`) — 179 checks.

---

## 8. What this system will never do

Stated here because a deploy is when someone is most tempted to add "just one"
convenience:

- It never auto-submits an application. No auto-clicking Submit, no headless
  browsers, no server-side login to job sites.
- It never stores a plaintext password, OTP, or Anthropic key.
- No admin path mints a token, session, or password for another user. There is
  no impersonation and no "log in as".
- No admin path renders a user's document bytes, writing sample, answer texts or
  profile free text outside the audit-logged, time-boxed, subject-notified
  support view.
- Credential, licence, visa and compliance questions that are not explicit in
  the profile return low confidence with a null answer. The system never invents
  a qualification.
