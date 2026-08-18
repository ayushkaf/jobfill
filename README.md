# JobFill

A job-application assistant in two halves that share one codebase:

- **`/web`** — Next.js app where you manage *career profiles* (e.g. "Support Worker", "IT Worker").
  Each profile owns its own resumes, cover letter, personal details, and a library of saved
  screening-question answers. It also serves the REST API the extension talks to.
- **`/extension`** — Chrome Manifest V3 extension that reads your **active profile** and fills SEEK
  screening questions in place, flagging anything it could not answer.

## The one rule

**JobFill never submits an application.**

No auto-clicking Submit, no headless browsers, no server-side login to job sites. The extension
fills the form; a human reads it and presses the button. This is not a default to be toggled — it is
the design. Automated submission gets accounts banned and puts your name on applications you never
read.

File uploads are likewise never automated — browsers forbid scripted writes to file inputs, and
that is a feature. The extension instead names which resume to pick and lets SEEK's own saved-resume
picker do the rest.

## Screenshots & demo

<!-- Add a GIF of the extension detecting and filling a real application form. -->
_TODO: demo GIF — detection and fill on a live job application_

<!-- Add a still of the review panel listing filled vs needs-you answers. -->
_TODO: screenshot — review panel_

<!-- Add a still of the admin console: audit trail and privacy lens. -->
_TODO: screenshot — admin console and sealed audit trail_

## Status

| Phase | Scope | State |
|---|---|---|
| 1 | Scaffold, Prisma schema, email+password+OTP auth, sessions, password change | **done** |
| 2 | Profiles & document upload | **done** |
| 3 | Answer rules + `/api/ext/*` | **done** |
| 4 | Chrome extension + SEEK fill engine | **done** |
| 5 | AI drafting | **done** |
| 6 | Docker, SMTP, production hardening | **done** |
| 7 | AI decision engine (three-layer pipeline) | **done** |
| 8 | Admin console, audit trail, privacy lens, support view | **done** |
| 9 | Universal site engine (per-site, user-verified) | **partial** — see below |

### Phase 9 is not finished, and the status table used to say otherwise

The planning and engine modules for the universal site engine are built and
unit-tested, but the **service-worker message router was never wired to them**.
`content.ts` opens every pass with a `siteGate` request; `background.ts` has no
case for it, so the call fails, the site mode resolves to `off`, and the pass
stops before discovery. The popup's `listSites`, `finishEnable` and
`disableSite` messages are not in the `BgRequest` union at all.

**Net effect: the extension performs no fill on any site in its current state.**
The test suite passes because it exercises the pure planning modules directly
rather than going through the router.

This is recorded here rather than quietly left in the backlog because the
status table above previously read **done**, and a reader would reasonably have
believed it. The per-finding status of everything else is in the resolution
ledgers at the top of each `docs/PHASE-*` document.

Before deploying, read [docs/EPISTEMICS.md](docs/EPISTEMICS.md) — what is proved, what needs a
human, and what is unverifiable by design.

Deploying: see [docs/DEPLOY.md](docs/DEPLOY.md) — `docker compose up -d --build` on a clean
machine, plus nginx + Let's Encrypt, backups, and secret rotation. `JWT_SECRET` is now rotatable
at any time; the audit trail is keyed separately by `AUDIT_SEAL_SECRET`, whose rotation is handled
by `npm run audit:reseal`.

### The admin console, in one paragraph

`/admin` is an operator console, not a window into accounts. It shows counts, bands, ordinals and
timestamps; it never renders a user's resume, saved answers, writing sample, or profile free text.
Reading any of that requires a 15-minute support grant that emails the subject, appears on a
register every other admin can see, and writes an audit row **before** the read happens. Uploaded
file contents, `writingSample`, password hashes and encrypted API keys are unreachable under any
grant — there is no download route, and no admin path can mint a session or password for another
user. The audit trail is append-only in three independent layers and HMAC-sealed with a key held
outside the database.

## Running it locally

```bash
npm install
cp web/.env.example web/.env     # then edit — see below
npm run db:push                  # creates web/dev.db
npm run dev                      # http://localhost:3000
```

Register at `/register`. With `MAIL_DRIVER=console` (the default) **your 6-digit code is printed in
the terminal running `npm run dev`**, framed in a box — nothing is actually emailed.

### Environment

Everything is read from `web/.env`; `web/.env.example` documents each key. Two must be generated
before you deploy anywhere real:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"  # JWT_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"     # ENCRYPTION_KEY
```

`DATABASE_URL` decides the database engine. The schema is authored Postgres-first, and
`web/scripts/set-db-provider.mjs` flips `prisma/schema.prisma` to `sqlite` automatically when the URL
is not a `postgres://` one — so local dev needs no database server, while production is real
Postgres. Because the same schema must satisfy both engines, it avoids native enums, `@db.*` column
attributes and array columns.

## How authentication works

Every sign-in needs two factors: the password, then a 6-digit code emailed to you.

```
register ──> user created (unverified) ──> code emailed ──> /verify ──> verified + session
login    ──> password checked           ──> code emailed ──> /verify ──> session (rotated)
```

A correct password alone gets you a short-lived, signed `jobfill_pending` cookie — never a session.
Only `POST /api/auth/verify` issues `jobfill_session`. The pending cookie carries the user id, so
the verify endpoint cannot be aimed at an account the caller has not already unlocked.

Specifics worth knowing:

- **Passwords** — bcrypt cost 12, via `bcryptjs` (pure JS, so no C toolchain on Windows and no
  node-gyp in the Docker build).
- **OTPs at rest** — stored as `HMAC-SHA256(code, JWT_SECRET)`, compared with `timingSafeEqual`.
  A plain digest would be pointless here: six digits is a 10⁶ search space, reversible from a
  database dump in seconds. Keying the digest with a secret that lives only in the environment means
  a dump alone reveals nothing.
- **Attempts** — 5 wrong guesses kill the code permanently.
- **Send throttle** — 1 code per minute and 5 per hour, per user, counted from the `OtpCode` table
  rather than an in-memory bucket so it survives restarts and works across multiple instances.
  *Consequence:* registering, signing out, and signing straight back in inside 60 seconds is
  rate-limited. That is the specified behaviour, not a bug.
- **No account enumeration** — `/register` returns an identical response whether or not the address
  is taken (the real owner gets a "you already have an account" email instead), and `/login` answers
  "Invalid email or password." for both a wrong password and an unknown address, burning equivalent
  bcrypt time on the unknown-address path so latency does not leak either.
- **CSRF** — session cookies are `httpOnly`, `sameSite=strict`, `secure` in production. No
  cross-site request ever carries the session, so state-changing POSTs need no separate token.
- **Authorisation boundary** — `src/middleware.ts` only checks whether a session cookie *exists*, as
  a cheap redirect. Real verification is `requireUser()` in `src/app/(app)/layout.tsx`, which
  validates the JWT signature and re-reads the user, so a deleted account cannot ride a valid token.

## Layout

```
web/
  prisma/schema.prisma        full data model (all six phases)
  scripts/set-db-provider.mjs postgres/sqlite provider switch
  src/app/(auth)/             /register, /login, /verify
  src/app/(app)/              signed-in shell: /dashboard, /settings
  src/app/api/auth/*          register, login, verify, resend, logout
  src/app/api/account/*       password change
  src/lib/auth/               password, otp, session
  src/lib/mailer/             Mailer interface + console and smtp drivers
  src/lib/env.ts              Zod-validated environment contract
extension/                    Phase 4
```

## Running the extension

```bash
npm run build --workspace extension   # outputs extension/dist
npm test  --workspace extension       # 27 engine tests, no browser needed
```

Load `extension/dist` as an unpacked extension in Chrome, then open its options page and
paste the API base URL and token from JobFill → Settings → Extension pairing.

The fill engine is exercised headlessly against `extension/test-fixtures/seek-apply.html`,
which reproduces SEEK's awkward markup: colon-bearing generated ids, aria-labelledby
textareas, and an input labelled only by a preceding div.

## How answers get decided

Three layers, in order, stopping at the first that produces an answer:

1. **Saved answers** — exact `AnswerRule` matches, in the extension. Instant, free, always trusted.
2. **The decision engine** — everything left goes to `POST /api/ext/ai/decide` in ONE call per page.
3. **You** — anything the engine returns at low confidence.

Confidence drives the colour: **green** = an answer you confirmed, **blue** = the engine inferred
this and you should read it, **orange** = this one is yours. A low-confidence decision is never
written to the page at all.

The model's reply is treated as *advisory*. A server-side reconciler re-derives every answer:
choice answers are re-selected by identity from the server's own option list (a paraphrase is
discarded, never approximated), free text is capped at medium confidence, and a
credential/licence/visa question collapses to low/null unless the model quoted evidence that
genuinely appears in the profile we sent. That last rule is the most important one in the product —
it is stated four times in the system prompt and enforced a fifth time in code.

Deployment (Docker, nginx, Let's Encrypt) is Phase 6.

## Security

This repository publishes its own adversarial security reviews under
[`docs/`](docs/) — `PHASE-6`, `PHASE-8` and `PHASE-9`, each with a per-finding
resolution ledger recording what is fixed, what is open, and where. They are
included deliberately: a security review is only meaningful if its resolutions
are visible alongside it.

Notable properties, each enforced rather than asserted:

- **The audit trail is append-only by construction**, in four independent
  layers: a single-writer module, a Prisma client that rejects `update`/`delete`
  on `AuditLog` at runtime, a database trigger that blocks them at the engine,
  and a test that greps the repository and fails the build.
- **Audit rows are HMAC-sealed** with a key held separately from the session
  signing key, so an incident can rotate sessions without invalidating the trail.
- **The review panel lives in a closed shadow root** and accepts only
  `isTrusted` events, so a host page can neither read the applicant's answers
  nor drive the panel's controls.
- **Site policy is enforced server-side**, not only in the extension.
- **The app refuses to boot in production** on the example secrets shipped in
  `.env.example`.

## License

Released under the [MIT License](LICENSE). © 2026 Aayush Kafle.
