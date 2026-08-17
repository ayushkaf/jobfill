# JobFill — build roadmap

Source of truth for what gets built, in what order. Phases 1–6 come from the master prompt;
7–9 from Addendum 2 (`docs/ADDENDUM-2.md`). Work strictly in order; verify each phase's acceptance
criteria and demo it before starting the next.

## Hard constraints — never violated, in any phase

1. **Never auto-submit an application.** No auto-clicking Submit, no headless browsers, no
   server-side login to job sites. The extension fills; the human reviews and submits. If asked to
   add auto-submit later, restate this constraint and the account-ban risk before doing anything.
2. **Never invent qualifications.** No AI-generated certification, licence, visa, or experience that
   is not explicit in the profile or a confirmed answer. Compliance questions with no profile
   backing are always low-confidence and left to the human.
3. **Never automate file inputs.** Browsers forbid it and that is correct. Name the resume to pick;
   let the site's own saved-resume picker handle the file.
4. **Never store plaintext** passwords, OTPs, API tokens, or the Anthropic key. Never log secrets.
5. **No cross-profile leakage.** Every rule, document, decision and log is scoped by `profileId`.
6. **Migrations only** once real data exists — never reset the user's database.

## Status

| Phase | Scope | State |
|---|---|---|
| 1 | Scaffold, Prisma schema, email+password+OTP auth, sessions, password change | **done** |
| 2 | Profiles & documents | **done** |
| 3 | Answer rules + extension API | **done** |
| 4 | Chrome extension + SEEK fill engine | **done** |
| 5 | AI drafting + polish | **done** |
| 6 | Production readiness | deferred until after 7 |
| 7 | AI decision engine ("the brain") | **done** |
| 8 | Admin console | designed + reviewed; build next |
| 9 | Universal site engine | |

---

## Phase 1 — Scaffold + auth ✅

Next.js app, Prisma schema, register/login/OTP with console mailer, sessions, settings page with
password change.

**Accept:** register → code in terminal → verify → log in with password+code → log out. *(verified)*

## Phase 2 — Profiles & documents

Profile CRUD, one-active-per-user enforcement, file upload/download/delete with validation
(PDF/DOCX, max 5 MB, MIME **and** extension checked), default resume + default cover letter.
Storage behind an interface, local-disk driver at `STORAGE_DIR`, swappable for S3 later.

**Accept:** create "Support Worker" and "IT Worker" profiles, upload a resume to each, switch which
is active.

## Phase 3 — Answer rules + extension API

AnswerRule CRUD in the UI. ApiToken generation (shown **once** on creation, only the hash stored).
REST under `/api/ext/*`, Bearer ApiToken auth, CORS limited to `chrome-extension://` origins:

- `GET  /api/ext/profile/active` → active profile + AnswerRules + document labels
- `POST /api/ext/answers/learn` → `{question, answer}` → keyword extraction (strip stopwords, keep
  2–4 distinctive words) → creates a `learned` rule
- `POST /api/ext/applications/log` → log a fill session
- `POST /api/ext/ai/draft` → server-side Anthropic call; 400 with a clear message if no key

**Accept:** `curl` with a token returns the active profile JSON.

## Phase 4 — Extension

`/extension`, Manifest V3. Options page pairing (API base URL + token, test connection, choose
active profile, toggle AI). SEEK fill engine, review panel, save-as-rule learning loop, application
logging.

Matching: all keywords must appear in the question text; longest keyword set wins. Fill with
React-safe value setting (native setter + `input`/`change` events). Green outline = filled, orange
dashed = needs you. Resume step shows a banner naming the default resume label. Never touch Submit.

SEEK selector logic is centralised in `extension/src/seek-adapter.ts` so adding Indeed later is a
new adapter, not a rewrite.

**Accept:** loaded unpacked, paired, fills `extension/test-fixtures/` SEEK-like page.

## Phase 5 — AI drafting + polish

Server-side Anthropic integration, encrypted key storage, draft endpoint, extension textarea flow.
Dashboard application history.

**Accept:** end-to-end on the fixture page including an AI-drafted textarea.

## Phase 6 — Production readiness

`Dockerfile` + `docker-compose.yml` (app + postgres), SMTP mailer driver, security headers, rate
limiting on auth routes, README with VPS deploy instructions (nginx reverse proxy + Let's Encrypt).

**Accept:** `docker compose up` gives a working app on localhost with postgres.

## Phases 7–9

See `docs/ADDENDUM-2.md` for full detail. Summary:

- **7 — AI decision engine.** ✅ Done. Three-layer answer pipeline (exact rules → batched AI
  decision → human), one `/api/ext/ai/decide` call per page, confidence-driven UI colours,
  `DecisionCache`, learning loop that shrinks AI dependence over time.
- **8 — Admin console.** ✅ Done. Roles, `AuditLog`, insights dashboard (fill effectiveness, layer
  breakdown, cache hit rate, top unmatched questions), user handling, feature flags.
- **9 — Universal site engine.** Any job site via `optional_host_permissions` + explicit per-site
  user opt-in, generic engine + per-site adapters, detection-only verification pass before first
  real fill.

### Phase 8, as built

Plan: `docs/PHASE-8-PLAN.md` (normative). Adversarial review: `docs/PHASE-8-ATTACKS.md`.
Deploy: `docs/DEPLOY.md`.

| Area | Where |
|---|---|
| Append-only audit trail, three layers | `web/src/lib/admin/audit.ts`, `web/src/lib/db.ts`, `prisma/migrations/1_audit_log_immutable` |
| Privacy lens (DEFAULT / SUPPORT / NEVER) | `web/src/lib/admin/lens.ts` — `TIERS` is the single source of truth |
| Support view — the one path to user content | `web/src/lib/admin/support.ts` |
| Roles, disable, force-logout, last-admin rule | `web/src/lib/admin/roles.ts` |
| k-anonymous aggregates (k = 5, distinct users) | `web/src/lib/admin/aggregates.ts` |
| Question-text sanitisation at ingestion | `web/src/lib/admin/redact.ts`, `ingest.ts` |
| Feature flags, server-enforced kill switch | `web/src/lib/admin/flags.ts` |
| Retention sweeper (dry run by default) | `web/scripts/sweep.mjs` |
| DB invariants, verified after apply | `web/scripts/db-invariants.mjs` |

Three properties are worth restating because they constrain future work:

1. **The admin is an operator, not a reader.** Every admin surface shows counts, bands, ordinals
   and timestamps. Reading what a user wrote requires a 15-minute `SupportGrant` that emails the
   subject, is visible to every other admin, and logs each read. `writingSample`, document bytes,
   `storagePath`, `passwordHash` and `anthropicKeyEnc` are NEVER-tier — unreachable under any grant.
2. **No impersonation.** No admin path mints a token, session, or password for another user. A
   boundary test greps for it.
3. **The kill switch is server-side.** `aiEnabled=off` is enforced inside `/api/ext/ai/decide`, so
   a stale extension holding `aiDrafting=true` from a cached profile response is still refused on
   its next attempt.

## Engineering conventions

- TypeScript strict. Zod-validate every API input.
- Small commits per feature, clear messages.
- Schema stays Postgres-first but SQLite-compatible: no native enums, no `@db.*` attributes, no
  scalar lists. `web/scripts/set-db-provider.mjs` flips the provider from `DATABASE_URL`.
- All AI prompt text lives in `web/src/lib/ai/prompts.ts` (from Phase 5 on) so wording is tunable in
  one place.
- Undecided details: pick the simplest option that survives self-hosting on a VPS, state the choice
  in one line, keep going.
