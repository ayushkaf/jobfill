# ADDENDUM 2 — AI DECISION ENGINE + ADMIN CONSOLE + UNIVERSAL SITE ENGINE

Read this together with MASTER_PROMPT.md. The base platform (Phases 1–6) is already working — do NOT rewrite or restructure it. This addendum adds three capabilities as Phases 7, 8, and 9. Follow them in order, verify each acceptance test before continuing, and keep every hard constraint from the master prompt (especially: never auto-submit, never invent qualifications, never log secrets).

---

## PHASE 7 — AI DECISION ENGINE ("the brain")

Goal: the system genuinely UNDERSTANDS every screening question and answers it the way I would, using my profile — not just keyword matching.

### The three-layer answer pipeline

Every question the extension finds goes through this pipeline, in order. Stop at the first layer that produces an answer.

**Layer 1 — Exact AnswerRules (instant, free, always trusted).** These are my confirmed answers. AI must never override a matched rule.

**Layer 2 — AI decision engine.** Batch ALL remaining questions from the page into ONE server call: `POST /api/ext/ai/decide`. One call per page, never per question.

**Layer 3 — Human.** Anything low-confidence gets the orange "needs you" treatment; my manual answer feeds the save-as-rule learning loop.

### /api/ext/ai/decide

Request:
```json
{
  "jobTitle": "IT Support Officer",
  "jobUrl": "...",
  "jobDescription": "first ~1500 chars scraped from the page, optional",
  "questions": [
    {"id": "q1", "text": "Are you willing to undergo a National Police Check?", "kind": "choice", "options": ["Yes", "No"]},
    {"id": "q2", "text": "How many years of experience do you have in a similar role?", "kind": "select", "options": ["Less than 1 year", "1-2 years", "3-4 years", "5+ years"]},
    {"id": "q3", "text": "Why are you interested in this position?", "kind": "freetext", "options": []}
  ]
}
```

Server builds ONE Claude call (model: claude-sonnet-4-6 — this is the brain, don't cheap out) containing:
1. Full active-profile context (all personal fields, currentRole, skills, aiNotes, work rights, notice period, salary, writingSample).
2. The full AnswerRule library for this profile — my past confirmed answers. The AI treats these as ground truth about me and reasons by analogy (a "police check → Yes" rule informs a Working With Children Check question).
3. Job title / URL / description for context.
4. The questions array.

System-prompt requirements (this is the heart of the product — write it carefully):
- Answer AS the applicant, using ONLY the profile and past confirmed answers. NEVER invent qualifications, certifications, licences, visas, or experience not present in them.
- For each question, first reason about what it's really asking (availability? compliance? experience quantification? motivation? logistics?), then decide.
- Choice/select answers MUST be copied verbatim from the provided options array — never paraphrased.
- Confidence is `high` / `medium` / `low` with a one-line reason:
  - high: profile or a past answer directly determines it
  - medium: reasonable inference (e.g. years estimated from currentRole)
  - low: profile genuinely lacks it — answer must be null. Credential/licence/visa/compliance questions not explicit in the profile are ALWAYS low/null. Never guess compliance.
- Respond ONLY with JSON matching the response schema.

Response:
```json
{"decisions": [
  {"id": "q1", "answer": "Yes", "confidence": "high", "reason": "Past confirmed answer: consents to police checks"},
  {"id": "q2", "answer": "1-2 years", "confidence": "medium", "reason": "Profile shows ~18 months in similar role"},
  {"id": "q3", "answer": "Having worked hands-on in...", "confidence": "medium", "reason": "Drafted from profile + job title"}
]}
```

Parse defensively: strip markdown fences, Zod-validate, retry once on parse failure with a "return only valid JSON" nudge, then degrade those questions to Layer 3.

### Extension behaviour with confidence
- high → fill, green outline
- medium → fill, BLUE outline, listed under "AI answered — double-check these"
- low/null → don't fill, orange outline, "needs you"
- Freetext drafts are capped at medium (never green) — prose always gets my eyes.
- Approving or correcting a medium answer POSTs to `/answers/learn`, making it a Layer-1 rule (source `learned`). The system needs the AI less every week — this feedback loop is the whole point.
- Every AI-filled field shows a small inline note with the AI's one-line reason, so I always know WHY.

### Supporting features
- `writingSample` text field on Profile ("paste a paragraph you wrote") → included in freetext drafting so answers sound like me.
- Cross-profile leakage FORBIDDEN: everything scoped by profileId.
- `DecisionCache` table keyed by (profileId, normalizedQuestionText, optionsHash) — job sites reuse questions constantly; expect >60% hit rate within weeks. Cached decisions skip the API entirely.
- Token usage + estimated cost logged per call into ApplicationLog.

### Phase 7 acceptance
Fixture `extension/test-fixtures/seek-hard.html` with: a work-rights radio group, a years-of-experience select, a certification question NOT in the profile (must come back low/unfilled), an availability question answerable by analogy from a seeded rule, and a motivation textarea. End-to-end: one /decide call, verbatim option selection, certification left orange, approving one medium answer creates a learned rule that fills instantly via Layer 1 on re-fill, and a second run hits the DecisionCache.

---

## PHASE 8 — ADMIN CONSOLE (insights + handling)

### Roles & access
- Add `role` (`user` | `admin`) to User. Default `user`.
- First admin is seeded from env `ADMIN_EMAIL`: if a registered user's email matches, a one-off CLI script (`npm run seed:admin`) promotes them. Admins can promote/demote others in the UI (never themselves — prevent lockout by requiring at least one admin).
- All `/admin/*` pages AND their API routes verify role server-side on every request. Admin login is the same email+password+OTP flow — no separate weaker path.
- `AuditLog` table: every admin action (who, what, target, when). Immutable — no update/delete path in code.

### /admin — Insights dashboard
- Headline stats: total users, active users (7d), profiles created, applications logged (today / 7d / 30d).
- Fill effectiveness: average filled vs needs-review per application, Layer 1 vs Layer 2 vs Layer 3 breakdown over time (is the learning loop working?), DecisionCache hit rate.
- AI usage: /decide calls, tokens, estimated cost per day; top users by AI usage.
- **Top unmatched questions across all users** (normalized text, count) — this is the goldmine: it tells me exactly which built-in rules or profile fields to add next.
- Site breakdown: applications per domain, per-site fill success rate (feeds Phase 9 adapter priorities).
- Recent errors: /decide parse failures, API errors, extension-reported fill failures (add a lightweight `POST /api/ext/errors` for the extension to report).

### /admin — Handling features
- User management: search, view detail (profiles count, applications, tokens — NEVER their resume contents or answer texts by default; show a red "support view" toggle that is itself audit-logged), disable/enable account, force-logout (rotate their sessions), revoke API tokens.
- Feature flags table: `aiEnabled` (global kill-switch for /decide), `registrationOpen`, `maintenanceBanner` (text shown on dashboard). Extension respects flags via the profile/active response.
- Site adapter management (see Phase 9): review user-verified sites, promote to global, edit selector overrides, disable a domain platform-wide.
- Announcement banner: admin sets a message, users see it on the dashboard until dismissed.

### Phase 8 acceptance
Seeded admin logs in, sees real stats from my existing usage data, disables a test user (their token immediately fails with 403), flips `aiEnabled` off (extension gracefully falls back to Layers 1+3), and every one of those actions appears in AuditLog.

---

## PHASE 9 — UNIVERSAL SITE ENGINE (any job site, user-verified)

Goal: the extension works on ANY job-application website — Indeed, LinkedIn Easy Apply, Workday, Jora, employer career portals — with the user manually enabling and verifying each site. Nothing runs anywhere the user hasn't explicitly enabled.

### Permission & activation model (this is the safety core — get it exactly right)
- Manifest: keep SEEK in `content_scripts.matches` as the built-in site. For everything else use `optional_host_permissions: ["https://*/*"]` — NOT blanket host_permissions. Chrome will show scary warnings otherwise and it's the wrong trust model.
- Toolbar popup on any non-enabled page shows one button: **"Enable JobFill on this site"** → calls `chrome.permissions.request` for that origin → on grant, registers the content script for that origin via `chrome.scripting.registerContentScripts` and records the site server-side (`POST /api/ext/sites` → EnabledSite: userId, domain, status `user-verified`, createdAt).
- Per-site toggle and "remove site" in the popup (revokes permission + unregisters script + updates server).
- HARD RULE: the content script never injects, scans, or reads anything on domains the user hasn't enabled. No exceptions, no "helpful" auto-detection of job sites by URL sniffing across the web.

### Generic fill engine + site adapters
- Refactor question discovery into `extension/src/engine/` (site-agnostic) + `extension/src/adapters/`:
  - `generic.ts` — the default adapter: current heuristics (fieldsets/legends, label[for], aria-labelledby, aria-label, placeholder fallback, questionTextAbove walk) hardened for the wild: shadow-DOM traversal where open, iframes of same origin, `role="radiogroup"`/`role="combobox"` ARIA widgets, contenteditable answer boxes (treat as freetext), and custom dropdowns (click-to-open, pick matching option by text — implement generically: open, wait for listbox, match `role="option"` text).
  - `seek.ts` — existing SEEK logic as the first named adapter.
  - Adapter interface: `detectApplyContext(document)`, `findQuestionBlocks(document)`, `fill(block, answer)`, plus optional `resumeStepHint(document)`.
- `SiteAdapterConfig` (server table + admin-editable): domain, JSON selector overrides (applyUrlPattern, questionContainer, labelSelector, optionSelector), status (`user-verified` | `global` | `disabled`). Extension fetches configs for the user's enabled sites at startup and layers overrides onto the generic adapter. Admin promotes good user-verified configs to `global` so every user benefits.
- **Verification loop (the "user manually verifies" requirement):** first fill on a newly enabled site runs in DETECTION-ONLY mode — it outlines what it *thinks* are questions and shows "Does this look right?" in the panel with Confirm / Report-wrong per block. Only after the user confirms once does the site switch to normal fill mode (stored on EnabledSite as `verifiedAt`). Report-wrong sends the block's outerHTML (stripped of any input VALUES — structure only, never user data) to `POST /api/ext/adapters/feedback` for the admin adapter queue.
- Everything else (three-layer pipeline, confidence colours, learning loop, application logging, resume hint banner) works identically on every enabled site — those modules must not contain a single site-specific branch.

### Privacy & safety rails
- Never capture or transmit field VALUES from arbitrary sites — only question text, option labels, and structural HTML (values stripped) with explicit user action.
- Refuse to activate on obvious non-job contexts even if enabled: if the page has password/credit-card inputs in the same form, the engine skips that form entirely.
- The never-auto-submit constraint applies on every site, including one-click flows like LinkedIn Easy Apply: fill the visible step, let the human click Next/Submit.

### Phase 9 acceptance
Fixtures: `indeed-style.html` (label[for] pattern), `workday-style.html` (ARIA custom dropdowns), `portal-style.html` (bare inputs with placeholder text only). Flow: enable a fixture origin via the popup → detection-only pass shows outlines → confirm → full fill works through all three layers → disable the site and verify the content script no longer runs there. Admin sees the site in the adapter queue and promotes a config to global.

---

## Working rules (unchanged from master prompt, plus)
- No regressions: Phases 1–6 tests must still pass after every phase here.
- Migrations only — never reset my existing database.
- Centralize all new AI prompts in one file (`web/src/lib/ai/prompts.ts`) so I can tune wording without hunting.
- If a decision isn't covered here, pick the simplest option that survives self-hosting, state it in one line, continue.
