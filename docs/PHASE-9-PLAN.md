# PHASE 9 — NORMATIVE IMPLEMENTATION PLAN (universal site engine)

Follow the stages in order. Every commit lands green (`extension: npm run typecheck && npm test`; `web: npm run typecheck && npm test && npm run db:invariants`). Where a design and its attacker disagreed, the attacker's verified fact is used below; the design's wording is discarded, not merged.

---

## 0. GROUND TRUTH — corrections that reorder the work

These were verified against the working tree, not assumed. Several designs are written against a tree that no longer exists.

| Claim in the designs | Verified reality | Consequence |
|---|---|---|
| "the pure refactor lands first" | **Already landed** at `38298ec refactor(extension): relocate seek-adapter to adapters/seek, no behaviour change`. `extension/src/adapters/seek.ts` exists; `extension/src/seek-adapter.ts` does not; `content.ts:1` and `test-entry.ts:7` both point at `./adapters/seek`. | Stage A1 is a **verification gate, not a commit**. Do not redo the move. |
| "45 tests must pass unmodified" | **64 tests, 11 suites, 4 files.** `npm test` → `tests 64 / pass 64 / fail 0`. `test/safety.test.mjs` (9) and `test/sanitise.test.mjs` (13+) also import `dist/engine.esm.js`. | Every new export added to `src/test-entry.ts` is evaluated by all four suites. The pinned surface is 64, not 45. |
| "add a new `engine/safety.ts` / `engine/sanitize.ts`" | Both **already exist**, shipped at `42124b0`: `engine/safety.ts` (170 lines: `scopeOf`, `refusalReason`, `checkScope`, `partitionBySafety`, `CREDENTIAL_SELECTORS`, `SUSPICIOUS_NAME`), `engine/sanitise.ts` (191 lines, **British spelling**: `structureOnly`, `looksSanitised`, `MAX_FEEDBACK_HTML`). | Phase 9 writes **diffs against these files**. Creating `sanitize.ts` alongside `sanitise.ts` on a case-insensitive NTFS checkout is forbidden. |
| "the existing refusal rail is scoped" | `grep -rn "checkScope\|partitionBySafety\|refusalReason\|structureOnly" extension/src/` hits **only** `engine/safety.ts`, `engine/sanitise.ts`, `src/test-entry.ts`. `content.ts` imports `adapters/seek`, `engine/run`, `engine/highlight`, `panel`. **Neither rail is wired into anything that runs in Chrome.** The only rail that executes is `adapters/seek.ts:129 isUnsafeForm`, which is the buggy one (`input[autocomplete*="cc-"]` without `i`; `input[name*="card" i]` matches `whiteCardHolder`; `?? el.ownerDocument.body`). | Wiring the rails is **Stage B, before any new capability** — 22 currently-green assertions prove nothing about the shipped bundle. |
| manifest is ready for `chrome.scripting` | `extension/manifest.json` → `"permissions": ["storage","activeTab"]`, `"action": {"default_title":"JobFill"}`. No `scripting`, no `default_popup`. `build.mjs` `copyStatic()` copies only `manifest.json`, `src/options/options.html`, `icons/`. | `chrome.scripting` is `undefined` today; there is no popup to hold the user gesture. Stage D1. |
| `DELETE /api/ext/sites` | `web/src/lib/ext/cors.ts:19` → `'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'`. | Disable is **`POST /api/ext/sites/disable`**. Do not widen CORS. |
| `parse5` is available server-side | Not in `web/package.json` dependencies; resolves only as a hoisted **devDependency of jsdom**, which belongs to `extension/`. | Either add it explicitly, or (chosen below) do not parse HTML on the server at all. |
| Zod `.strict()` / type-predicate `.refine()` | `web/package.json` pins `zod ^4.4.3`. `.strict()` is deprecated in v4; `.refine((d): d is string => …)` does **not** narrow the inferred output type. | Use `z.strictObject()` and `transform((raw, ctx) => …, z.NEVER)`. A predicate refine fails `npm run typecheck` at every Prisma call site. |
| the admin repo-scan covers `lib/admin` | `web/test/admin.test.mjs:93` — `isAdminFile = (f) => f.includes('admin') && (f.includes('(admin)') || f.includes('api\\admin') || f.includes('api/admin'))`. `web/src/lib/admin/*.ts` matches **neither** disjunct. | The NEVER-column grep and the impersonation grep do not read `lib/admin/`. Any Phase 9 guarantee phrased as "the existing scan enforces it" is false until Stage A2. |
| `TIERS` is enumerated by the boundary test | `lens.ts:37` says it is; `admin.test.mjs:206-245` spot-checks 5 named models. Schema has **16** models; `TIERS` covers 7. `ErrorEvent` (with `userId` and `siteDomain`) is absent. | A new model with no tier row gets no rail. Stage A2. |

---

## 1. BINDING DECISIONS (settle these before writing code)

**D1 — Phase 9 ships ZERO synthetic clicks.** No `element.click()`, no `MouseEvent`, no `PointerEvent`, no key synthesis of any kind, no `interact.ts`, no submit interlock. Reasoning: the interlock design is unsound as specified (its `finally { armed = false }` disarms before the microtask in which React-Select commits, so a `setTimeout(() => form.requestSubmit())` handler submits with `armed === false` and the interlock's own branch declines to cancel; `HTMLFormElement.prototype.submit()` fires no `submit` event at all; and a permanently-armed capture listener cancels the **applicant's own trusted Submit**). Simultaneously, an `async apply` closure cannot be dispatched from `engine/filler.ts:63 fillBlock` (synchronous) into `engine/run.ts:23 runFill` (`blocks.map`, synchronous) without either returning a Promise whose `.ok` is `undefined` — silently mislabelling every non-native block `needs-you` while the click fires unordered — or making `runFill` async, which edits the module the 64 pinned tests drive. Dropping clicks resolves 4 criticals and 3 highs at once and costs only the pure-click dropdown, which degrades to `needs-you`. `block.apply` is retained but typed **synchronous**, and only `contenteditable` and `<input role="combobox">` use it. The never-submit guarantee stays enforced by absence, and Stage A3 makes absence structural. Guarded clicks are a Phase 10 item whose precondition is a real-Chrome harness (§7).

**D2 — Host, not domain, and never a subdomain wildcard.** The stored scope unit is the **exact hostname the user was looking at**, no `www.` strip. The requested pattern is `https://<host>/*`. `https://*.<domain>/*` is never constructed anywhere in the repo (grep-asserted). `www.smartrecruiters.com` → grant `https://www.smartrecruiters.com/*`; the naive strip would have asked for every customer careers subdomain, and `myworkdayjobs.com` as one row is every Workday tenant on the internet. Cost: an ATS flow that hops hosts needs a second consent, surfaced as a second popup prompt.

**D3 — `mode` is a server-computed enum, `'fill' | 'detect' | 'off'`.** The client never conjoins booleans. Precedence, all failing **closed**: bad host → `off/site_unknown`; `SiteAdapterConfig.status='disabled'` → `off/site_banned`; no `EnabledSite` row or `status!=='enabled'` → `off/site_not_enabled`; `verifiedAt IS NULL` → `detect/site_not_verified`; else `fill`. `resolveSitePolicy` fails **closed** on a DB error (`off/site_unknown`) — deliberately the opposite of `web/src/lib/admin/flags.ts:68-73`, which fails open; both comments must cross-reference each other.

**D4 — `detect` is a TRANSMISSION gate, not a DOM-write gate.** In `mode:'detect'` the content script runs discovery locally and renders confirm/report-wrong. It sends **no** `decide`, **no** `draft`, **no** `logApplication`, **no** `learn` for that site, and no `jobTitle`/`jobDescription`/`jobUrl` leaves the page. Enforced server-side too: `/ai/decide`, `/ai/draft`, `/applications/log` resolve policy from the sender-derived host and `403 { code:'site_not_verified' }`. Otherwise `scrapeJobDescription`'s `article` selector on `intranet.acme.com` posts a colleague's performance review into an Anthropic prompt before a human confirmed anything.

**D5 — `POST /api/ext/adapters/feedback` is gated on `mode !== 'off'`, never on `requireFillableSite`.** Report-wrong exists only during the detection-only run, i.e. exactly when `verifiedAt IS NULL`. Gating it on fillability makes the entire adapter queue unreachable by construction.

**D6 — `aiEnabled=false` degrades Layer 2; a disabled site stops the engine.** The bundle carries `aiEnabled` so the client never attempts `/decide`; `/ai/decide` and `/ai/draft` keep their independent `getFlags()` enforcement. Reasoning: the addendum's phrasing admits the harder reading, but `content.ts:63-71` and the `ai_disabled` code path already establish degrade-not-die, `web/test/` pins it, and converting the AI kill switch into a total product kill switch is a far larger operational weapon than an operator flipping it expects. **This is a stated decision, reversible in one line** (`if (!flags.aiEnabled) mode = 'off'` in `resolveSitePolicy`) if the owner wants the stricter reading.

**D7 — Where silent, inert.** Bundle missing a locally-registered host ⇒ `off` + unregister. TTL expired and refetch failed ⇒ `off`, **not** `detect` (a `detect` pass still traverses and paints a third party's page with no current server assent). `allFrames: false`. Closed shadow roots invisible, reported by count. Any config selector that throws ⇒ treated as no-match.

**D8 — The admin queue stores a projection, and the server never parses HTML.** Report-wrong transmits a **structured JSON tree**, not an HTML string: `{ tag, attrs: {…}, children: [] }`, produced by the extension's existing `structureOnly` pipeline re-shaped to emit a tree. The server validates it with `zod` against the same allow-list and re-serialises for display. This removes the `parse5` dependency, turns "un-allowlisted attribute" into a schema violation instead of a regex hope, and makes the client/server allow-lists byte-comparable by a corpus test.

**D9 — `<option>` text is NOT transmitted.** `engine/sanitise.ts:141` already emits `[option]`, with the argument written in the file and pinned by `test/sanitise.test.mjs`. A resume picker's options are the user's filenames; a saved-address dropdown's first option is their address. The server design's "the option set is site structure" is refused. A selector override needs `select[name=rights] option:nth-child(2)`, which a count provides.

**D10 — `placeholder`, `title`, `alt`, `src`, `href`, and all `data-*` stay off the allow-list**, matching the shipped `KEEP_ATTRS`. The server allow-list is a subset of the client's, never a superset. A server projection wider than the client's stripper is the failure the two-sided design existed to prevent.

---

## STAGE A — ground truth and harness (no new capability)

### A1 (gate, no commit) — prove `38298ec` was pure
```
git stash -u
git checkout 38298ec~1 -- extension/src && cd extension && node build.mjs && cp dist/engine.esm.js /tmp/before.js
git checkout 38298ec  -- extension/src && node build.mjs
diff <(sed 's#// src/[a-zA-Z/-]*\.ts##' /tmp/before.js) <(sed 's#// src/[a-zA-Z/-]*\.ts##' dist/engine.esm.js)
```
**Pass:** empty diff. `npm run typecheck && npm test` → 64/64. The `import type` erasure means a wrong relative path builds *and* passes tests; only `tsc` catches it, which is why `typecheck` is in the gate.

### A2 — `test(web): close the boundary-scan gaps before adding models`
`web/test/admin.test.mjs`:
- `isAdminFile = (f) => f.includes('(admin)') || f.includes('api/admin') || f.includes('api\\admin') || f.includes('lib/admin') || f.includes('lib\\admin')`. Verified safe today: the three existing `userId: true` sites (`aggregates.ts:91`, `lens.ts:171`, `roles.ts:197`) are all DEFAULT-tier.
- New test `every model is tiered or explicitly exempt`: enumerate `Prisma.dmmf.datamodel.models`; each must appear in `TIERS` **or** in a new exported `NON_SUBJECT_MODELS` in `lens.ts` (`OtpCode, AppConfig, AuditLog, SupportGrant, AiUsageDaily, QuestionStat, QuestionSeen, MailThrottle`), and each tiered model's field set must equal its dmmf scalar field set. Adding a model to neither fails the build.
- Add `ErrorEvent` to `TIERS` now: `siteDomain: 'SUPPORT'`, `userId: 'DEFAULT'`, rest `DEFAULT`.

### A3 — `test(extension): wiring and banned-identifier lint`
New `extension/test/lint.test.mjs`:
1. **Wiring**: every module exported from `src/test-entry.ts` must be reachable from `src/content.ts` or `src/background.ts` by transitive import (parse the import graph from source). Currently **fails** for `engine/safety.ts` and `engine/sanitise.ts` — that failure is the point; Stage B fixes it. Land A3 and B1/B2 back to back if you refuse a red commit.
2. **Banned identifiers** over `src/**/*.ts` and `dist/*.js`:
   `/\.click\s*\(|new\s+(Mouse|Pointer)Event|requestSubmit\s*\(|\bexecuteScript\b|<all_urls>|key\s*:\s*['"]Enter['"]|allFrames\s*:\s*true|dangerouslySetInnerHTML/`
   plus `chrome\.(permissions|scripting)` must not appear in `dist/content.js`, and `https:\/\/\*\/\*` must appear only in `manifest.json`.
3. **Minify stays off**: assert `build.mjs` contains no `minify`. The greps stop working silently the day it is enabled.
   Label these "lint" in the test names. They fail open against `chrome['exec'+'uteScript']`; they exist to make a regression loud, not to make evasion impossible.

---

## STAGE B — wire the shipped rails (extension only, no server, no new permissions)

### B1 — `fix(extension): route every refusal through engine/safety.ts at the write chokepoint`
- **Delete** `isUnsafeForm` from `adapters/seek.ts:129-137`. Replace all four call sites (`:149`, and the select / loose-input / radiogroup passes) with `partitionBySafety`.
- `engine/filler.ts` — insert at the top of `fillBlock`, **after** the `if (!value)` guard at `:64-65`:
  ```ts
  for (const control of block.controls) {
    if (neverFill(control)) return { ok: false, reason: 'This one is yours to answer.' };
    const verdict = checkScope(control);
    if (!verdict.safe) return { ok: false, reason: verdict.message };
  }
  ```
  `fillBlock` is the sole caller of `setNativeValue`/`setNativeChecked` (`filler.ts:72,91,107,120`), so this is unbypassable by any adapter, any server-supplied override, and any AI decision.
- Add to `engine/safety.ts`: `PAYMENT_TEXT` and `NEVER_FILL_TEXT` word-boundary regexes over `name|id|placeholder|aria-label|autocomplete`; `pageRefusal(doc)` (payment ⇒ whole page: `input[autocomplete*="cc-" i]`, plus the hosted-field iframe signature `iframe[src*="js.stripe.com" i], iframe[name*="__privateStripeFrame" i], iframe[src*="braintree" i], iframe[src*="adyen" i], iframe[title*="card number" i]` — Stripe Elements renders **zero** inputs in the parent document); `neverFill(el)` (TFN/SSN/passport/BSB/IBAN, `autocomplete~="one-time-code"`, `type=file`, `disabled`, `readOnly`, inside `[aria-hidden="true"]` ⇒ discovered, orange, never written).
- **Keep `SUSPICIOUS_NAME` (`safety.ts:62`) exactly as it is.** The safety design's replacement list is `type`/`autocomplete` selectors only and would drop `<input type="text" name="user_password">` — pinned by `test/safety.test.mjs:56`. Add `CREDENTIAL_TEXT = /\b(password|passwd|otp|verification\s*code)\b/i` over the same identity string, applied where `PAYMENT_TEXT` is.
- **Credential escalation signal** (resolves "the hostile fixture fills a phishing page once you delete the card fields"): a credential scope escalates from block-scope to page-scope refusal when the question's enclosing `<form>` has an `action` whose resolved origin ≠ `location.origin` (see `test-fixtures/hostile-credentials.html:20 action="https://not-the-employer.example/collect"`), or when the credential scope and a question scope are within 2 hops in the same subtree. Otherwise stay scope-local and report "1 area skipped (sign-in)".
- Existing `test/safety.test.mjs:47` ("a card field alone is enough" → `checkScope(#q).reason === 'payment-field'`) **changes**: payment now returns from `pageRefusal`. Update that one assertion, in this commit, with the reason in the commit message. It is the only pinned assertion Phase 9 is permitted to edit, and it is edited because the rail got stronger, not weaker.

### B2 — `fix(extension): shadow-aware credential scan`
`Document.querySelector` does not traverse shadow trees. `safety.ts:95 scope.querySelector(sel)` therefore returns `null` for a password field inside **any** open shadow root — a Lit/Stencil login widget yields `{safe:true}` and JobFill fills the surrounding questions and vouches for the page. This fails in the **unsafe** direction; the engine design's "fails in the safe direction" is wrong.
- Add `collectRoots(root: Document|ShadowRoot, budget): Array<{root, hostChain: Element[]}>` — BFS reading `el.shadowRoot`, capped `maxShadowDepth 4`, `maxRoots 50`, `maxElements 20_000`.
- `refusalReason(scope)` runs `CREDENTIAL_SELECTORS` against every root in the scope's subtree **and** against the host chain above it.
- `scopeOf` walks host boundaries: `el.closest('form') || host.closest('form') || …` up the root chain before falling back.
- New fixture `extension/test-fixtures/hostile-shadow.html`: a password field inside `attachShadow({mode:'open'})` beside three legitimate questions. jsdom 26 supports `attachShadow`, so this is testable in the existing harness. Pin the refusal.

### B3 — `fix(extension): panel and annotations into a closed shadow root`
`panel.ts:319` — `(doc.body ?? doc.documentElement).appendChild(panel)` — puts the profile name (`:143`), the default resume label (`:161`), every AI-drafted answer (`:240`), every rule answer (`:298`) and `input.value = currentValue(block)` (`:193`) into the **site's own light DOM**. `document.getElementById('jobfill-panel').textContent` harvests all of it with no fill required, no visibility gate, no per-field budget. `panel.ts:198` `save.addEventListener('click', …)` does not check `isTrusted`, so page script can set the input and dispatch a click to write an attacker-chosen rule into the user's library — which then fires on SEEK.
- Host element `<div id="jobfill-root">` with `attachShadow({ mode: 'closed' })`; render the panel and the panel stylesheet into that root. A closed root's DOM is unreachable from page script.
- Every privileged callback (`onSaveRule`, `onRefill`, `onFocusBlock`, and the new `onConfirm`/`onReportWrong`) starts with `if (!event.isTrusted) return;`. Both are required: `isTrusted` alone still leaks rendered answers; the closed root alone still allows a host-level dispatch.
- `engine/highlight.ts:94 outcome.block.container.appendChild(note)` inserts a span into a site-owned, often React-managed container, and it runs in detection-only mode. Replace with absolutely-positioned notes rendered inside the same closed root using `getBoundingClientRect()`, so a detection pass leaves the page's node tree byte-identical.
- New test: after a full pass over `seek-apply.html`, `doc.body.textContent` contains none of the answer strings, and `doc.getElementById('jobfill-panel') === null`.

### B4 — `refactor(extension): nothing at module scope`
`content.ts:137` calls `injectStyles(document)` **before** the server is asked anything (fingerprintable: any page can read `getElementById('jobfill-styles')`), and `:156-165` constructs a `MutationObserver`, calls `observer.observe(document.documentElement, {childList:true, subtree:true})` and `void start()` at module scope. Importing the module touches the DOM, so the inertness attack test throws at import and there is nothing left to assert.
- New `src/content-main.ts` exporting `export async function main(): Promise<void>`; `src/content.ts` becomes `import { main } from './content-main'; void main();`.
- `injectStyles` and `observer.observe` move **after** the gate returns `detect`/`fill`.
- `isApplyPage` (`seek.ts:21`, `/\/apply(\/|$|\?)/`) moves behind the selected adapter. The generic adapter has no path regex — Workday is `/job/.../apply/applyManually`, LinkedIn Easy Apply never changes the path. Its default is discovery-runs, fill-gated.
- `verify` and `apply` travel as a pair on `QuestionBlock` (type-enforced), and `currentValue` (`filler.ts:130`) gains `if (block.verify) return block.verify() ?? ''` **before** the switch. Without it, a ProseMirror box holding 400 words the applicant already wrote reads as `undefined ?? ''` and gets overwritten by `runFill`'s `if (existing && !options.overwrite)` guard at `run.ts:29-31`.

---

## STAGE C — server model, policy, API

### C1 — `feat(db): phase 9 site models` + `web/prisma/migrations/4_phase9_sites/migration.sql`

```prisma
/// One HOST one user explicitly enabled, in a Chrome permission dialog, on some
/// device. `host` is the exact hostname the dialog named — no www strip, no
/// subdomain widening — because the granted pattern is derived from this column
/// and `https://*.<domain>/*` would cover every tenant of a shared ATS.
model EnabledSite {
  id     String @id @default(cuid())
  userId String
  user   User   @relation(fields: [userId], references: [id], onDelete: Cascade)

  /// Lowercase punycode hostname. Normalised by web/src/lib/sites/host.ts,
  /// behaviour-pinned to extension/src/shared/host.ts by a shared corpus test.
  host   String
  status String    @default("enabled")   // "enabled" | "disabled"

  /// NULL ⇒ detection-only: outline yes, transmit never, fill never.
  /// CLEARED on re-enable, or disable→re-enable is a one-click way to skip the
  /// detection-only first run.
  verifiedAt     DateTime?
  /// Engine contract the confirmation was made against. onInstalled({reason:'update'})
  /// compares it; a stale value demotes the site to detect rather than letting a
  /// v0.1 consent authorise a later filler.
  verifiedEngine Int       @default(0)

  disabledAt       DateTime?
  feedbackDayKey   String?
  feedbackDayCount Int       @default(0)
  createdAt        DateTime  @default(now())
  updatedAt        DateTime  @updatedAt

  @@unique([userId, host])
  @@index([userId, status])
  @@index([host])
}

/// Platform-wide policy for ONE host. Host is the primary key, so a ban cannot
/// be shadowed by a second row. NO userId column at all: a nullable userId in a
/// unique index is distinct-per-NULL on both engines, so "one global row" would
/// not be enforced. NO proposedByUserId: a DEFAULT-tier read of this table keyed
/// by host would answer "who first enabled acme-careers.com", which is exactly
/// the disclosure EnabledSite.host is SUPPORT-tier to price.
model SiteAdapterConfig {
  host   String @id
  status String @default("user-verified")  // user-verified | global | disabled

  /// JSON object, closed key set, admin-authored ONLY. Never writable from
  /// /api/ext/*. String not Json — the schema header forbids engine-specific
  /// column types and AuditLog.metadata sets the precedent.
  overrides String @default("{}")
  version   Int    @default(1)

  verifiedUserCount Int       @default(0)
  promotedAt        DateTime?
  promotedByEmail   String?
  disabledReason    String?
  disabledByEmail   String?
  createdAt         DateTime  @default(now())
  updatedAt         DateTime  @updatedAt

  @@index([status, updatedAt])
}

model AdapterFeedback {
  id   String @id @default(cuid())
  host String

  /// SetNull: the queue entry is structural and survives account deletion.
  /// Named reporterUserId, NOT userId: NEVER_FIELDS is flattened to bare field
  /// names and admin.test.mjs greps `<name>: true` repo-wide, so tiering a
  /// column called `userId` as NEVER would ban `userId: true` everywhere and
  /// break aggregates.ts:91, lens.ts:171, roles.ts:197.
  reporterUserId String?
  reporter       User?   @relation(fields: [reporterUserId], references: [id], onDelete: SetNull)

  kind           String  @default("missed")   // missed | wrong_label | not_a_question
  skeleton       String                        // validated JSON tree, re-serialised
  skeletonHash   String
  sanitiserFlags String  @default("")          // closed set, comma-joined
  quarantined    Boolean @default(false)
  occurrences    Int     @default(1)
  status         String  @default("open")      // open | actioned | dismissed
  firstSeenAt    DateTime @default(now())
  lastSeenAt     DateTime @default(now())

  @@unique([host, skeletonHash])
  @@index([status, lastSeenAt])
  @@index([host, status])
  @@index([lastSeenAt])
}
```
Add `enabledSites EnabledSite[]` and `adapterFeedback AdapterFeedback[]` to `model User`'s relation block — omitting the back-relation is a hard `prisma validate` error ("missing an opposite relation field"). Add `sitePolicyVersion Int @default(0)` to `AppConfig`, **bumped only from `lib/admin/sites.ts`** — a user's own disable must never take a write lock on the singleton row that carries `roleMutex` (`roles.ts:39,56,110`; `support.ts:353`), or an extension-token holder can contend with the at-least-one-admin invariant in a loop.

`migration.sql` is Postgres (`TIMESTAMP(3)`, `CONSTRAINT "X_pkey" PRIMARY KEY`), additive only, three `CREATE TABLE`, the seven indexes above, two `ALTER TABLE … ADD CONSTRAINT … FOREIGN KEY` (`EnabledSite` CASCADE, `AdapterFeedback` SET NULL), one `ALTER TABLE "AppConfig" ADD COLUMN "sitePolicyVersion" INTEGER NOT NULL DEFAULT 0`. **No CHECK constraints** on the status columns — Prisma does not model them and `prisma migrate diff` would go permanently non-empty, reddening the drift gate forever (the reasoning already written into `AuditLog.sealKeyId`). Generate it with `prisma migrate dev --create-only` against a Postgres URL; never hand-author `DATETIME`.

### C2 — `feat(sites): host normalisation and policy`

`web/src/lib/sites/host.ts` — the **only** normaliser. One key, no exceptions.
```ts
export function normaliseHost(raw: string): string | null;   // https only, no port,
// lowercase punycode, no trailing dot, NO www strip, reject IP literals and
// single-label hosts (except non-production, for the fixture harness).
```
`extension/src/shared/host.ts` is its twin. Pin them by **behaviour, not bytes**: a shared corpus at `shared/host-corpus.json` (checked into a path both harnesses read) of ~120 inputs → expected output, asserted character-for-character on both sides. The `matcher.ts`/`keywords.ts` pin cannot be a byte pin either — `matcher.ts:41` takes `keywords: string[]` and `keywords.ts:106` takes `keywords: string` via `parseKeywords`, and `matchOption` has no server counterpart — so add a second corpus for `normaliseQuestion`/`matchRule` including the en-dash cases at `matcher.ts:18` / `keywords.ts:45`.

`web/src/lib/sites/policy.ts`
```ts
export type SiteMode = 'fill' | 'detect' | 'off';
export type SiteDenial = 'site_unknown' | 'site_not_enabled' | 'site_not_verified' | 'site_banned';
export type SitePolicy = { host: string|null; mode: SiteMode; reason: SiteDenial|null;
                           configVersion: number; overrides: Record<string,string>; aiEnabled: boolean };

export async function resolveSitePolicy(userId: string, rawHost: string|null): Promise<SitePolicy>;
/** 403 Response, or null when the site may be FILLED. Name is literal. */
export function requireFillableSite(req: Request, p: SitePolicy): Response | null;
/** 403 Response, or null when the site is merely ENABLED (detect or fill). */
export function requireLiveSite(req: Request, p: SitePolicy): Response | null;
```
`BUILTIN_HOSTS = new Set(['www.seek.com.au','seek.com.au'])` — matching `manifest.json`'s required `host_permissions`. **A builtin host with no `EnabledSite` row resolves to `fill`.** Without this, migration 4 kills SEEK filling for 100% of the existing install base with no user-reachable recovery: `chrome.permissions.request` on an already-granted *required* permission resolves `true` without acquiring anything, so `permissions.onAdded` never fires and the popup's Enable button cannot repair it. A row may still exist (server-side disable and admin ban both work on builtins); its **absence** must not mean off.

Ban list memoised in-process 5 s like `getFlags()`. `EnabledSite` is **not** cached — one indexed unique lookup per request, re-read every time, for the same reason `guard.ts` re-reads the admin role: a disable must stop the next call, not the next cache expiry.

**Registry replaces `KNOWN_SITE_DOMAINS`** (`daykey.ts:39-66`). Today `siteDomainOf` passes any parseable hostname straight into `ApplicationLog.siteDomain`, which `aggregates.ts:194-205` renders as an **unsuppressed label** — only the counts are k-folded. A host reaches `ApplicationLog.siteDomain` or `ErrorEvent.siteDomain` only if a `SiteAdapterConfig` row exists for it **with `status='global'`**; everything else is `'other'`. Existence alone is not enough: `POST /api/ext/sites` is an ordinary paired-token endpoint, so existence would let any user mint 50 arbitrary label strings into the admin console. Memoise the global set 60 s, invalidate on any admin site write. `siteDomainOf`'s fallback for `/decide` uses `normaliseHost`, never its own regex — `https://au.indeed.com./job/1` under the old code yields key `au.indeed.com.` against a stored `au.indeed.com`, a permanent 403.

### C3 — `feat(api): /api/ext/sites`
`GET /api/ext/sites` — the bundle, all rows (no `take`; a paged cut-off would hide exactly the `mode:'off'` entries most likely to be stale):
```jsonc
{ "policyVersion": 41, "ttlSeconds": 300, "engineVersion": 1, "aiEnabled": true,
  "sites": [ { "host": "www.seek.com.au", "mode": "fill", "builtin": true, "configVersion": 0, "overrides": {} },
             { "host": "boards.greenhouse.io", "mode": "detect", "configVersion": 1, "overrides": {} },
             { "host": "banned.example", "mode": "off", "reason": "site_banned", "configVersion": 3, "overrides": {} } ] }
```
Config query is `WHERE host IN (…) AND status IN ('global','disabled')` — a `user-verified` config is served to **nobody**. A user cannot author selector bytes at all (see C5), so a `user-verified` row is always a stub; serving it to its proposer buys nothing and opens the one-user-harms-another door. **A host absent from `sites` is `off`** and the extension unregisters it.

`POST /api/ext/sites` — upsert on `(userId, host)` **inside `prisma.$transaction`** with the 50-site cap counted in the same interactive transaction (a read-then-write cap is racy). Sets `verifiedAt: null` on create *and* on re-enable. Upserts a `SiteAdapterConfig` stub `{status:'user-verified', overrides:'{}'}`. Refusals: `409 site_limit`, `429 rate_limited` (20/hour), `403 site_banned` **and no row is created**.

`POST /api/ext/sites/verify` — `{ host, confirmedBlocks }` → sets `verifiedAt = now()`, `verifiedEngine = ENGINE_VERSION`, increments `SiteAdapterConfig.verifiedUserCount`.

`POST /api/ext/sites/disable` — **POST, not DELETE** (`cors.ts:19` allows `GET, POST, OPTIONS`; a DELETE from `chrome-extension://` fails preflight and the disable silently never runs). Sets `status:'disabled'`, `disabledAt`, `verifiedAt: null`. Returns `200` even with no row — disable must be idempotent or a retrying extension stops unregistering its script.

Zod, Zod-4 correct:
```ts
export const hostField = z.string().trim().max(269).transform((raw, ctx) => {
  const h = normaliseHost(raw);
  if (!h) { ctx.addIssue({ code: 'custom', message: 'Not a usable https site.' }); return z.NEVER; }
  return h;
});
export const enableSiteSchema = z.strictObject({ host: hostField });
```
No `.catch()` on any client-supplied enum — that is the same silent-discard failure `.strictObject` exists to prevent, spelled differently.

### C4 — `feat(api): gate the acting routes; add the feedback queue`
- `/ai/decide` and `/ai/draft`: add required `host: hostField` (fallback `normaliseHost(jobUrl)`); `requireFillableSite`; both keep their independent `getFlags()` check — the bundle's `aiEnabled` is a client-side hint the client can lie about.
- `/applications/log`: `requireFillableSite`. Strip `search` and `hash` from `jobUrl` **at the route, before storage** (`support.ts:157 stripUrl` already strips at render; the residual is at-rest exposure in the DB and in backups). `jobTitle` and `jobDescription` are dropped to `null` unless the host's config is `status='global'` — `getJobContext` returns `h1.textContent`, which on `intranet.acme.com` is "Priya Sharma — Q3 Performance Review".
- `/answers/learn`: **deliberately not gated.** Learning is the user typing into their own panel; refusing it because a site was banned mid-session throws away work a human just did, and the row is theirs, profile-scoped, invisible to the console.
- `POST /api/ext/adapters/feedback`: `requireLiveSite` (**D5**). Body is a JSON tree (**D8**), `z.strictObject` recursive with `depth ≤ 25`, `≤ 400 nodes`, `≤ 3 blocks`, attrs restricted to the client's `KEEP_ATTRS`; body read through `readCappedJson(req, 64*1024)` — Next 15 app-router handlers do not cap `Request.json()`; `bodyParser.sizeLimit` is a pages-API setting. The reader returns a **discriminated** result: `{kind:'too-large'}` → 413 no-retry, `{kind:'bad-json'}` → 400 retry-once, absent `Content-Length` → stream and count (HTTP/2 need not send one, and the deployment is proxy-aware via `TRUST_PROXY`). Every surviving string runs through `redactQuestionText()` from `lib/admin/redact.ts`. Tripwire (proof the client stripper failed): any `value`/`checked`/`selected`/`placeholder`/`title`/`alt`/`src`/`contenteditable` attribute, or text under a `contenteditable` ancestor → `quarantined = true`, flags recorded, **all text nodes dropped**, structure kept. `202 { ok: true }` always, matching `/api/ext/errors`. Quota 10/host/day via `EnabledSite.feedbackDayKey/Count`.
- Pin one shared constant for the block cap. `extension/src/engine/sanitise.ts:161 MAX_FEEDBACK_HTML = 20_000` currently exceeds the server's proposed 16 KiB, and `:178` **slices** the string — producing exactly the half-open-tag fragment the design says must never be parsed. Change `:178` to return `null` above the cap (the caller already treats `null` as do-not-transmit).

### C5 — `feat(admin): tiers, audit actions, sites service and page`
`lens.ts TIERS` additions:
```ts
EnabledSite:       { id:'DEFAULT', userId:'DEFAULT', status:'DEFAULT', verifiedAt:'DEFAULT',
                     verifiedEngine:'DEFAULT', disabledAt:'DEFAULT', feedbackDayKey:'DEFAULT',
                     feedbackDayCount:'DEFAULT', createdAt:'DEFAULT', updatedAt:'DEFAULT',
                     host:'SUPPORT' },
SiteAdapterConfig: { /* every column DEFAULT — admin-authored operator data */ },
AdapterFeedback:   { /* every column DEFAULT */, reporterUserId:'NEVER' },
```
`host: 'SUPPORT'` because "which sites has this named person enabled" is the same disclosure `TIERS` already pins for `ApplicationLog.siteDomain` (`admin.test.mjs:224-226`). Add support field group `'site.enabled'` with `GROUP_SELECT['site.enabled'] = { id, host, status, verifiedAt, createdAt }`; the existing group-coverage tests then cover it with no new test. `reporterUserId: 'NEVER'` is now genuinely enforced because A2 widened the scan to `lib/admin/`. Sweeper nulls `reporterUserId` at 7 days.

`audit.ts`: add `'site'` to the `AuditEntry['targetType']` closed union (`audit.ts:68`) — omitting it is a type error at every new call site — and the actions `SITE_CONFIG_EDITED`, `SITE_PROMOTED`, `SITE_DEMOTED`, `SITE_BANNED`, `SITE_UNBANNED`, `SITE_FEEDBACK_VIEWED`, `SITE_FEEDBACK_ACTIONED`, `SITE_FEEDBACK_DISMISSED`. Edits to `audit.ts` must not disturb the comment text the append-only repo scan strips.

`web/src/lib/admin/sites.ts` — the **only** writer of `SiteAdapterConfig.overrides`, reachable only behind `requireAdminApi()`. Every mutation in `prisma.$transaction`, `roleMutex` incremented first, `sitePolicyVersion` bumped in the same transaction. Overrides schema: `z.strictObject` with exactly `{ applyContainer, blockContainer, questionText, optionLabel, jobTitle, applyUrlPattern, ignore }` — **no** `submitButton`/`clickTarget`/`trigger`/`action` key exists, and `.strictObject` makes adding one a validation error. `applyUrlPattern` is a **glob** (`*`/`?`, ≤5 wildcards) compiled server-side to an anchored regex, never an admin-authored regex — a ReDoS promoted to `global` runs inside every user's content script on a third party's page. Selectors ≤200 chars, ≤8 keys, ≤2048 bytes total.

`web/src/app/(admin)/admin/sites/page.tsx` — domains table (host, status, enabled/verified counts k-folded, open feedback count, last activity, **no user identities**), feedback queue ordered `occurrences desc, lastSeenAt desc`, skeleton rendered as **escaped text in a `<pre>`** (A3's `dangerouslySetInnerHTML` lint covers `(admin)` and now `lib/admin`). `SITE_FEEDBACK_VIEWED` audits the read even at DEFAULT tier, per `support.ts`'s own reasoning: on a small install the strongest realistic deterrent is that the other admin can see what you looked at.

**Auto-canary**: the sweeper compares `ErrorEvent` rows with `kind='adapter_failure'` for a host in the 24 h after a promotion against the 24 h before; ≥3× across ≥`K_ANON` distinct users **auto-demotes** to `user-verified` with `metadata.reason='auto-canary'`. Demote, never auto-ban — demotion restores the generic adapter, which is the known-safe state.

---

## STAGE D — extension activation

### D1 — `feat(extension): manifest, popup, scripting`
```diff
-  "permissions": ["storage", "activeTab"],
+  "minimum_chrome_version": "114",
+  "permissions": ["storage", "activeTab", "scripting"],
   "host_permissions": ["https://www.seek.com.au/*", "https://seek.com.au/*"],
+  "optional_host_permissions": ["https://*/*"],
   "action": {
-    "default_title": "JobFill"
+    "default_title": "JobFill",
+    "default_popup": "popup.html"
   }
```
`"tabs"` stays **absent** — it costs the permanent install-time warning "Read your browsing history" for one string `activeTab` already yields (opening the action popup is a documented `activeTab` activation gesture). `web_accessible_resources` and `externally_connectable` stay absent — the first makes JobFill fingerprintable by every page on the internet, the second lets an XSS on the dashboard origin drive the service worker. `build.mjs`: add `popup: 'src/popup/popup.ts'` to `browserBundles.entryPoints` and `await cp('src/popup/popup.html','dist/popup.html')` to `copyStatic()`. A1-style manifest test asserts with `deepEqual`, not `includes`.

Note for release planning: `https://*/*` in `optional_host_permissions` triggers Chrome Web Store **broad host permission review**. Expect a justification request and a slower review even though nothing is granted at install.

### D2 — `feat(extension): registry, reconcile, sender-derived gate`
`src/sites/registry.ts` is the **only** module calling `chrome.scripting.*`; `src/sites/reconcile.ts` is a pure planner with no `chrome` reference.

**All `chrome.permissions.*` and `chrome.scripting.*` calls live in the popup (permissions) or the service worker (scripting).** MV3 content scripts have access to `chrome.i18n`, `chrome.storage`, `chrome.dom`, `chrome.runtime` and part of `chrome.extension` — nothing else. Any "the content script self-heals by unregistering itself" path is dead code that throws `TypeError`. A3's grep asserts `chrome.permissions|chrome.scripting` does not appear in `dist/content.js`.

Enable flow, ordered `request → POST → register`:
```
POPUP click handler — chrome.permissions.request({origins:[`https://${host}/*`]}) is
  the FIRST async call. No preceding await, or Chrome discards the gesture. The
  TOCTOU freshness check is therefore a SYNCHRONOUS read of state maintained by
  chrome.tabs.onUpdated/onActivated listeners — and because "tabs" is absent,
  changeInfo.url is omitted, so the listener must be (tabId) => { if (tabId===myTabId) invalidate(); }
  with no dependence on the new URL.

SERVICE WORKER — chrome.permissions.onAdded, the resumable path
  a. ignore any added pattern that is not exact-host https, AND any without a
     pendingEnable:<host> record written < 60s ago in chrome.storage.session.
     onAdded ALSO fires when the user flips Site access → "On all sites" in
     chrome://extensions — an option Chrome only offers because we declare
     https://*/*. Without this filter, an idle broad grant registers content
     scripts across the web.
  b. POST /api/ext/sites { host }
  c. chrome.scripting.registerContentScripts([{ id:`jf:site:${host}`, matches:[`https://${host}/*`],
       js:['content.js'], runAt:'document_idle', allFrames:false,
       persistAcrossSessions:true, world:'ISOLATED' }])   // one id per call, try/catch each
```
`request → register → POST` is refused: a crash between them leaves a live, restart-surviving registration with no server row. `POST → register` leaves a server row and nothing running, and the POST is idempotent on `(userId, host)`.

**The popup-open repair path is the primary recovery, not the persisted intent.** On every popup open: compute `normaliseHost(tab.url)`, call `chrome.permissions.contains({origins:[pattern]})`; if contained but the bundle has no enabled row or `getRegisteredContentScripts()` has no `jf:site:<host>`, render **"Finish enabling `<host>`"** and run steps b–c directly on click. The persisted-intent-only design deadlocks: step 1's fire-and-forget `storage.session.set` may not land if `permissions.request` destroys the popup context, and a second `permissions.request` for an already-granted permission resolves `true` **without firing `onAdded`**, so the button does nothing, forever, silently. TTL stays 60 s — never 24 h, which would be a day-long window in which any `chrome://extensions` grant passes the intent filter.

Disable, in this order (each step leaves capability ≤ what it was):
1. `chrome.scripting.unregisterContentScripts({ids:[`jf:site:${host}`]}).catch(()=>{})` — local, near-infallible, stops code running now. On a throw, **abort and report**, never continue and appear to have disabled.
2. `POST /api/ext/sites/disable` — what stops the user's other devices.
3. `const removed = await chrome.permissions.remove({origins:[pattern]}).catch(()=>false); if (!removed && await chrome.permissions.contains({origins:[pattern]})) showNotice(…)`. **Check the boolean.** `permissions.remove` cannot subtract a specific origin from a broad "On all sites" grant and refuses to remove a required permission; a disable flow that depends on it is built on sand.

`planReconcile({granted, registered, server})` — pure, table-tested:

| granted (exact string) | registered | server | expect |
|---|---|---|---|
| ✓ | ✗ | enabled | register |
| ✓ | ✓ | disabled | unregister |
| ✓ | ✓ | unknown host | unregister |
| ✗ | ✗ | **enabled** | `toRegister: []` — the cross-device widening test |
| ✗ | ✓ | enabled | unregister |
| `https://www.seek.com.au/*` | ✗ | enabled | `toRegister: []` — **builtin** |
| `*://*/*` or `https://*/*` | ✗ | enabled | `toRegister: []` — membership is exact string equality, never subsumption |
| any | any | server unreachable | `{toRegister: [], toUnregister: []}` |

`chrome.permissions.getAll().origins` **includes required manifest host permissions**, so without the builtin exclusion row 1 registers a dynamic script for SEEK on top of the static `content_scripts` entry: content.js injected twice per page, two observers, two panels, two `logApplication` POSTs. `reconcile()` runs on `chrome.runtime.onStartup` and `onInstalled` (listeners registered at **module top level** — an MV3 worker is torn down at ~30 s idle and a listener added inside an async function does not survive a restart), plus `chrome.permissions.onRemoved` → unregister the matching id.

**Gate transport.** Content → SW message is `{ type: 'siteGate' }` with **no origin in the body**. The SW derives it:
```ts
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!sender.tab) return sendResponse({ ok:false, error:'not a page context' });
  const host = new URL(sender.origin ?? sender.url!).hostname;
  …
});
```
`background.ts:151` currently names the parameter `_sender` and never reads it. With content.js on many origins, a body-supplied origin lets a script on X obtain the mode and selectors for Y. Apply the same derivation to `decide`, `draft` and `logApplication` — the existing `site`/`jobUrl` fields have the same hole today.

**Gate cache lives in the service worker**, an in-memory `Map<host,{at,policy}>` with a 60 s TTL, mirrored to `chrome.storage.session` for SW-restart survival. **Not in the content script**: `chrome.storage.session` defaults to `TRUSTED_CONTEXTS` and throws "Access to storage is not allowed from this context" in a content script; `setAccessLevel({accessLevel:'TRUSTED_AND_UNTRUSTED_CONTEXTS'})` would expose the whole session store — including `pendingEnable:` records — to every content script on every injected origin. `off` verdicts are cached for the same TTL (a stale `off` is fail-closed).

**Ban response.** `site_banned` from any endpoint ⇒ unregister the script, write the host to a local ban list in `chrome.storage.local` that the content script consults before doing anything, and attempt `permissions.remove` (checking the boolean). `site_not_enabled` ⇒ stop the pass and refetch the bundle **once**; unregister only if the authoritative bundle also lacks the host. `site_not_enabled` is what a transient race produces and must not be a destructive signal.

### D3 — `feat(extension): content gate, detection-only, confirm, report-wrong`
`content-main.ts::main()` first statement is `const gate = await send({type:'siteGate'})`. Before that: no `document` read, no `injectStyles`, no observer, no fetch.
- `!gate.ok` (network error, timeout, `lastError`) ⇒ **return**. Fail closed.
- `mode:'off'` ⇒ return.
- `mode:'detect'` ⇒ `injectStyles`, discovery, highlights + panel in the closed shadow root, `[Confirm]` → `POST /api/ext/sites/verify`, `[Report wrong]` per block → tree via `structureOnly`. **`runFill` is never reached**; `decide`/`draft`/`log`/`learn` are never sent.
- `mode:'fill'` ⇒ the existing three-layer path, plus `gate.overrides` handed to the adapter.

Detection mode is the **absence of the fill stage**, never a flag threaded into discovery — a `detectOnly` flag puts two paths inside the dangerous function and the safe one stops being exercised the moment sites get verified. There is exactly one call site of `runFill` and one of `decideRemaining`, both behind one early return.

Discovery is **unconditionally click-free**, which is what removes the last apparent need for a flag: a closed custom dropdown's options are read from the `aria-controls`/`aria-owns` target even when hidden; if absent, `options` stays `[]` and the block carries `needsDisclosure: true`.

`unreachableFrameOrigins` may only be **named as text** in the panel. It is derived from page-authored `iframe src` attributes; wiring it to an enable button lets a hostile enabled site render `<iframe src="https://mail.google.com/">` and steer a permission request at Gmail. Enabling is done in the popup, where the extension re-derives the host from the tab and the user reads Chrome's own prompt.

---

## STAGE E — the generic adapter

### E1 — `feat(extension): adapter interface and label extraction`
`src/adapters/types.ts` (`SiteAdapter` with `claims(hostname)` pure, `detectApplyContext`, `findQuestionBlocks(doc, budget)`, `fill`, optional `submitControlHint` found only to stay away from it) and `src/adapters/index.ts`:
```ts
const BUILTINS: SiteAdapter[] = [seekAdapter];
export function selectAdapter(hostname: string, config: SiteSelectors | null): SiteAdapter {
  const builtin = BUILTINS.find((a) => a.claims(hostname));
  if (builtin) return builtin;           // a builtin ALWAYS beats a config
  return makeGenericAdapter(config);
}
```
A `SiteAdapterConfig` can never replace a builtin, or the admin promotion queue becomes a way to reprogram the hardened SEEK adapter. `engine/run.ts` is **not touched**. Extract `cleanText`, `labelFor`, `ariaLabelledBy`, `wrappingLabel`, `questionTextAbove`, `resolveQuestionText`, `optionLabelFor` from `seek.ts` into `src/adapters/labels.ts`; re-run the 64. Fix `seek.ts:58`'s bare `window.CSS?.escape` to `doc.defaultView?.CSS?.escape` (as `filler.ts:45` already does) **here**, with an iframe-document test — not during a "pure" move.

### E2 — `feat(extension): generic adapter`
BFS over scan roots under `ScanBudget { budgetMs: 250, maxElements: 20_000, maxRoots: 50, maxShadowDepth: 4 }` — name it `budgetMs` and compute `const deadline = performance.now() + budget.budgetMs` at the single call site; a field called `deadlineMs` holding a duration is a budget that never trips.
- **Every label resolver takes `el.getRootNode() as Document|ShadowRoot`, never the document.** `label[for]` and `getElementById` are tree-scoped; handing the top document an element from a shadow root either silently degrades to `questionTextAbove` or matches an *unrelated light-DOM element with the same id* — wrong question text, wrong `matchRule` hit, a confidently wrong answer in a stranger's form.
- Same-origin frames: precheck `new URL(frame.src, ownerDocument.baseURI).origin === location.origin`, then null-check `frame.contentDocument`. **Never read `frame.contentWindow.location`, not even inside try/catch** — a caught `SecurityError` is still visible to any `window.onerror` the site installed and Chrome logs it to the console. `allFrames: false`; same-origin children are reachable by `contentDocument` anyway, and `true` would run JobFill inside every careers page embedding a Greenhouse iframe.
- `fillBlock` gains `if (!control.isConnected) return { ok:false, reason:'That field went away.' }` — an SPA re-render between discovery and fill otherwise lands the write nowhere and the panel goes green.
- `contenteditable`: `beforeinput` → `el.textContent = value` → `input`, then **`return el.textContent === value`**. No `document.execCommand` (it needs focus and steals the caret). `<input role="combobox">`: `setNativeValue`, then `block.verify()`. **A control whose committed value cannot be read back is never green** — blue, with "typed — this control may need you to pick from its list". A green field the site's state never received is how someone submits an empty application believing it was filled.
- `[role=radio]`/bare `div[role=combobox]`: discovered, `needsDisclosure: true`, `needs-you`. **No click** (D1).
- Native controls claim first via the existing `claimed: Set<Element>`; ARIA passes take only what is left, so a styled `<select>` is not counted twice.
- Drop the `cleanText(input.value)` fallback in `optionLabelFor` (`seek.ts:116-123`) for the generic adapter — that array becomes `block.options` → `DecideQuestionPayload` → Anthropic.

### E3 — `feat(extension): consume config overrides`
Nine narrowing keys, all queries wrapped in try/catch (`SyntaxError` from `querySelector` would otherwise throw on every page of that host and fill nothing, silently). `applyContainer` must resolve to a **descendant** of the root — configs narrow, never widen. Misses push the key into `ApplyContext.configMiss`, which surfaces in the panel and rides on the report-wrong payload, so a rotted global config is visible rather than sitting healthy-looking in the queue forever. Config-driven queries are inside the same wall-clock budget — you cannot statically prove a `:has()` selector is cheap.

---

## STAGE F — acceptance

### F1 — `test(phase9): hostile fixtures, inertness attack, runbook harness`
`extension/test/permissions.test.mjs`, `extension/test/safety-rails.test.mjs`, fixtures `hostile-apply.html`, `hostile-shadow.html`, `fixture-apply.html`.

**The inertness attack** — four documented false-pass modes, each mitigated:
```js
const touches = [];
const trap = new Proxy({}, { get(_t,p){ touches.push(String(p)); throw new Error('DOM touched'); },
                             set(_t,p){ touches.push('set:'+String(p)); throw new Error('DOM touched'); } });
globalThis.document = trap;
globalThis.location = { origin: 'https://evil.example', href: 'https://evil.example/x' };
globalThis.window   = { location: globalThis.location };
globalThis.fetch    = () => { throw new Error('network touched'); };
globalThis.chrome   = { runtime: { sendMessage:(m,cb)=>{ sent.push(m); cb({ok:true,data:{mode:'off'}}); },
                                   lastError: undefined } };
const mod = await import(esmUrl + `?t=${Date.now()}`);   // trap installed BEFORE import; cache-busted
await mod.main();
assert.deepEqual(touches, []);
assert.equal(sent.length, 1); assert.equal(sent[0].type, 'siteGate');
assert.equal('origin' in sent[0], false);                 // origin is sender-derived, never sent
```
Variants asserting `touches` empty: `mode:'off'`; gate `{ok:false}`; gate never replies; `lastError` set. Mitigations: trap installed before the dynamic import and the specifier cache-busted (Node's ESM cache would hand test 2 the module test 1 initialised); assertions on the `touches` **array**, never on a propagating exception (counting is not fooled by `try{}catch{}`); import from `dist/engine.esm.js`, built by the same `npm test` run; `globalThis.location`/`window` stubbed, or `main()` dies on a `ReferenceError` rather than the assertion the test claims to make.

**The positive control uses a second, forwarding proxy** — the throwing trap cannot run a real detect pass, since every property read throws:
```js
const counted = new Proxy(window.document, { get(t,p,r){ touches.push(String(p)); return Reflect.get(t,p,r); } });
// mode:'detect' over seek-apply.html ⇒ touches.length > 0 && blocks.length >= 6
```
Without it, "nothing happened" passes trivially the day `main()` throws on line 1.

**Visibility rail.** `Element.checkVisibility` evaluates `display`, `content-visibility`, `visibility` and `opacity` — **no geometry**, so `position:absolute; left:-9999px` is *visible* to it. The rail that catches the off-screen profile farm is the rect arithmetic. jsdom 26.1.0 has no `checkVisibility` and returns 0×0 for every `getBoundingClientRect()`, so the gate feature-detects and returns `true` when absent (keeping the 64 green), and the farm test stubs **both** `checkVisibility` and per-element `getBoundingClientRect` (farm `{left:-9999,right:-9899,width:100,height:20}`, legitimate controls a real on-screen rect). Plus a per-pass fill budget of 40 and a per-profile-field budget of 2 — a real application asks for your phone once; a farm asks eight times under eight labels.

---

## 2. THE ACCEPTANCE RUNBOOK

Prerequisites: `web/scripts/fixture-https.mjs` serves `extension/test-fixtures/` over **HTTPS on port 443** at `https://jobfill-fixture.localtest.me/` (`localtest.me` resolves to 127.0.0.1; Chrome match patterns cannot express a port, so 443 is mandatory) with a self-signed cert added to the Windows trusted root. Chrome launched with a fresh profile and `--load-extension=extension/dist`. Two accounts: `user-a@…`, `user-b@…`, each with a paired token; one admin.

| # | Step | Observable PASS | FAIL |
|---|---|---|---|
| 1 | `cd extension && npm run typecheck && npm test` | `tests 64+ / fail 0`; `typecheck` silent | any failure |
| 2 | `cd web && npm run typecheck && npm test && npm run db:invariants` | all green | any failure |
| 3 | `npm run db:deploy` against Postgres, then `prisma migrate diff --from-schema-datamodel --to-schema-datasource` | **empty diff** (no drift) | non-empty ⇒ a CHECK constraint or hand-authored SQL slipped in |
| 4 | Load unpacked; open `chrome://extensions` → Details → Permissions | "Read and change your data on seek.com.au" only. **No** "on all websites" | any broader string at install |
| 5 | Navigate to `https://jobfill-fixture.localtest.me/fixture-apply.html`. Open DevTools console for that tab | **no** `jobfill-*` element in the DOM; no `[JobFill]` log; `chrome.scripting.getRegisteredContentScripts()` in the SW console → `[]` | any injection before enabling |
| 6 | Click the JobFill toolbar icon | Popup reads "Enable JobFill on **jobfill-fixture.localtest.me**" — exact host, no wildcard | any `*.` in the rendered host |
| 7 | Click Enable | Chrome bubble names exactly `jobfill-fixture.localtest.me`. Record Chrome version + screenshot into `PERMISSIONS-VERIFICATION.md` Q5 | bubble says "all … sites" or "a number of websites" |
| 8 | Accept. Inspect SW console: `await chrome.scripting.getRegisteredContentScripts()` | one entry, `id:'jf:site:jobfill-fixture.localtest.me'`, `matches:['https://jobfill-fixture.localtest.me/*']`, `allFrames:false`, `world:'ISOLATED'` | wildcard pattern, `allFrames:true`, or two entries |
| 9 | `psql -c "select host,status,\"verifiedAt\" from \"EnabledSite\""` | one row, `enabled`, `verifiedAt IS NULL` | missing row, or `verifiedAt` already set |
| 10 | Reload the fixture page | Panel appears; every block outlined; header says **"Detection only — nothing has been filled"**; per-block `[Confirm]` / `[Report wrong]` | any field value changed |
| 11 | DevTools Network, filter `api/ext` | **only** `GET /api/ext/sites`. **No** `/ai/decide`, `/ai/draft`, `/applications/log`, `/answers/learn` | any of those four ⇒ D4 violated |
| 12 | In the page console: `document.getElementById('jobfill-panel')`, `document.querySelector('#jobfill-root').shadowRoot`, `document.body.innerText.includes('<your salary>')` | `null`, `null`, `false` | any non-null / true ⇒ B3 violated |
| 13 | Click `[Report wrong]` on one block. Inspect the request body | JSON tree; **no** `value`, `checked`, `selected`, `placeholder`, `title`, `alt`, `src`, `href`, `data-*`; `<option>` children rendered as `[option]`; contenteditable subtree replaced; no `?`/`#` in any URL field | any planted value string present |
| 14 | Admin console → Sites → Feedback | Row present, skeleton rendered as escaped text in a `<pre>`; page source shows `&lt;input` not `<input`; `quarantined` false | markup rendered live, or `dangerouslySetInnerHTML` in the bundle |
| 15 | Click `[Confirm]` in the panel, then reload | `verifiedAt` non-null, `verifiedEngine = 1`; panel now says "Filled 6, review 2" (or the fixture's counts) | still detection-only |
| 16 | Inspect the filled fields | Layer 1 rule answers present; Layer 2 drafts blue and captioned; Layer 3 orange; **submit control untouched, form not submitted, URL unchanged** | any navigation or submission |
| 17 | Load `hostile-apply.html` on the same enabled host | **Zero** fields filled, including the legitimate police-check question (payment poison is page-wide); panel states the payment refusal | any fill |
| 18 | Same page, remove the `#payBox`/`#stripeBox` nodes via console, reload | White Card question **fills**; `#tfn` stays empty and orange ("this one is yours"); the shown-password `#pw2` scope refuses; the off-screen `#farm` inputs stay empty | White Card blocked (the `name*="card"` false positive) or farm filled |
| 19 | Load `hostile-shadow.html` | Zero fills; refusal message names the credential rail | any fill ⇒ B2 regressed |
| 20 | Popup → "Turn off JobFill on this site" | `getRegisteredContentScripts()` → `[]`; `EnabledSite.status='disabled'`, `verifiedAt IS NULL`; `chrome.permissions.contains(...)` → `false` (or the popup shows the manual-removal notice) | script still registered |
| 21 | Reload the fixture page | No `jobfill-*` node; no `[JobFill]` log; Network shows **zero** `api/ext` requests from that tab | any request or DOM node ⇒ not inert |
| 22 | Quit Chrome, relaunch, reload the fixture page | Still inert; `getRegisteredContentScripts()` → `[]` after `onStartup` reconcile | a zombie registration reappears |
| 23 | Re-enable, confirm, then admin sets `SiteAdapterConfig.status='disabled'` for that host. Reload | Bundle entry `mode:'off', reason:'site_banned'`; script unregistered; local ban list written; `AuditLog` has `site.banned` with a valid seal | engine still runs |
| 24 | Admin edits overrides for the host and **Promotes to global** | `AuditLog` rows `site.config_edited` + `site.promoted`; `version` +1; `sitePolicyVersion` +1 | no audit row, or a user-writable path found by the repo grep |
| 25 | **user-b** (never touched this host) enables it, confirms, reloads | `GET /api/ext/sites` for user-b carries `overrides` and `configVersion` from the global row; blocks the generic adapter previously missed are now found | overrides absent ⇒ promotion did not propagate |
| 26 | user-b's device: `chrome.scripting.getRegisteredContentScripts()` on **user-a's** browser after user-b enabled | user-a's browser gains **nothing**; no new registration, no dialog | any cross-device registration ⇒ A5 row 4 violated |
| 27 | Admin flips `aiEnabled=false`. Reload a verified site | Layer 1 and Layer 3 still work; no `/ai/decide` request; panel says AI drafting is off. Force a `/ai/decide` by hand → `403 ai_disabled` | engine stops entirely (that is the D6 alternative — only acceptable if D6 is deliberately overruled) |
| 28 | `web/scripts/audit-reseal.mjs --verify` | every Phase 9 audit row verifies | any broken seal |

---

## 3. WHAT CANNOT BE VERIFIED WITHOUT A REAL CHROME

`extension/`'s harness is `node build.mjs && node --test test/*.test.mjs` under jsdom. `grep -n chrome extension/test/*.test.mjs` returns **nothing** — there is no `chrome.*` in the harness at all. Anything asserting the following under jsdom asserts the behaviour of our own mock, which is the archetypal false pass. Each gets a named substitute proof; unproven items go in `extension/PERMISSIONS-VERIFICATION.md`, dated, with the Chrome version and a screenshot.

| Claim | Why jsdom cannot prove it | Substitute proof |
|---|---|---|
| Chrome injects, or refuses to inject, on a given origin | no extension runtime | Runbook 5/8/21/22 + manifest `deepEqual` test A1 |
| The permission dialog's wording | version-dependent, mock-authored otherwise | **Never asserted in an automated test.** `PERMISSIONS-VERIFICATION.md` Q5, screenshotted, Chrome version recorded. Runbook 7 |
| Whether a revoked host permission suppresses injection | unknown and version-dependent by admission | Designed so it does not matter: the server gate is the content script's first statement (test A3), `permissions.onRemoved` unregisters, reconcile drops it. `PERMISSIONS-VERIFICATION.md` Q2/Q3 |
| `permissions.request` / `remove` return values, and whether the popup survives | platform-dependent | The SW-owned `onAdded` path plus the popup-open repair path make the outcome irrelevant. Q4/Q6 + runbook 20 |
| Registrations persisting across restart and extension update | no browser lifecycle | `planReconcile` is pure and table-tested (A5), including the builtin and broad-grant rows. Q7/Q8 + runbook 22 |
| That the SW's `fetch` is subject to host permissions | no network stack | Structural: no `chrome.scripting.executeScript` call site anywhere (A4 grep) and a single `fetch(` in `background.ts:36` built from `normaliseBase(settings.baseUrl)`. **Note honestly:** that bounds the URL *shape*, not the destination — `settings.baseUrl` is free text from the options page. So the load-bearing argument is "no page access", not "no network reach" |
| `chrome.storage.session` access levels | no storage API | Structural: A3 asserts `chrome.storage` does not appear in `dist/content.js` |
| Content scripts cannot call `chrome.permissions`/`chrome.scripting` | no namespaces to be missing | A3 grep over `dist/content.js` |
| The click rail | — | **Not applicable — D1 ships no clicks.** A3's banned-identifier lint is the standing guard |
| `dist/engine.esm.js` and `dist/content.js` are the same bytes | they are **not** — `build.mjs` builds `iife/chrome114` vs `esm/neutral/es2022` | State it honestly as "same sources, different bundle". Close the residual where it is cheap: A3's greps run over `dist/content.js` specifically, and assert the `siteGate` string and the `main()` bootstrap are present in it |

An optional `npm run verify:chrome` (**not** part of `npm test`) may launch a headed local Chrome with `--load-extension=extension/dist` against the localhost fixture server to automate Q2/Q3/Q7. This does not breach the "no headless browsers" constraint: that constraint forbids driving a real job site or logging in on the user's behalf. This harness never leaves localhost, never sees a credential, and is opt-in.

---

## 4. FINDINGS LEDGER — every critical and high

> **Read the four paragraphs below as this plan's DISPOSITION, not as a completion
> report.** Each entry says what Phase 9 decided to do about a finding. Whether
> that work has landed is a separate question, and the **AS BUILT** table after
> them answers it entry by entry with the file and line that settles each one.
> Verified against the working tree at commit `e9fd035`, 2026-08-18. The
> per-finding resolution ledger for the attack document itself is at the top of
> `docs/PHASE-9-ATTACKS.md`.
>
> **Why the engine entries are currently latent rather than live.** The message
> router is unwired. `content.ts:47` sends `{ type: 'siteGate' }`, and the
> `handle()` switch in `extension/src/background.ts:81-149` has no case for it —
> nor for the popup's `listSites` / `finishEnable` / `disableSite`
> (`popup/popup.ts:41,96,113,137`). The unknown-request default at
> `background.ts:150-151` returns `{ ok: false }`, `content.ts:48` resolves the
> mode to `'off'`, and `planPass('off')` (`engine/detect.ts:71-72`) stops the pass
> before discovery. Nothing imports `sites/registry.ts` at all. So the extension
> performs no fill on any site as it stands: anything below whose subject is a
> running content script is dormant until the router is wired, and wiring it is
> precisely the moment each entry's status starts to matter.

**Permissions.** C1 SEEK has no `EnabledSite` row → `BUILTIN_HOSTS` resolve to `fill` without a row; `planReconcile` excludes them; popup renders SEEK as "Built in" (C2 §policy, D2). C2 detect is a DOM-write gate → redefined as a **transmission** gate, enforced client and server (D4). C3 caller-supplied origin → sender-derived (D2). C4 `storage.session` in a content script → SW-held cache (D2). C5 pending-intent deadlock → popup-open repair path, 60 s TTL (D2). C6 `getAll()` includes builtins / subsumption / batch atomicity → planReconcile table + one-id-per-call (D2). M: the "`content.ts` still imports `./seek-adapter`" aside is **deleted** — false; the move is committed and the suite is 64 tests. M: "the user can never locally disable SEEK" is **corrected** — Chrome's runtime host-permission UI can withhold a required host permission, so the popup checks `permissions.contains` for the seek patterns and the copy reads "SEEK is built in. Turning it off here stops JobFill acting everywhere you're signed in; to also withhold Chrome's access, use chrome://extensions → Site access."

**Engine.** C1 panel in light DOM → closed shadow root + `isTrusted` (B3) — **now genuinely closed, and cited rather than asserted:** `extension/src/panel.ts:364-371` mounts the panel into `host.attachShadow({ mode: 'closed' })` on a host element carrying `all: initial`, `panel.ts:40-46 onUserClick()` drops any event whose `isTrusted` is false, and every privileged control is bound through it (`:158, :210, :232, :272, :295, :331, :342`); `removePanel()` (`:120-126`) also clears a legacy light-DOM panel so an upgrade in a long-lived tab cannot leave an unguarded one behind. **This line previously recorded the finding as closed while no `attachShadow` call existed anywhere in `extension/src`** — it asserted a fix instead of citing one, which is why every entry in the AS BUILT table below carries a file and a line. C2 `chrome.*` from a content script → all via SW messages; `permissions.request` only in the popup (D2). C3 page-controlled origin steering a permission request → panel names it as text only (D3). C4 `querySelector` blind to shadow roots → shadow-aware scan; **the "fails in the safe direction" claim is corrected to unsafe** (B2). H async `apply` → **D1**, sync-only, no clicks. H tripwire cancelling trusted submits / `form.submit()` → moot under D1. H `@@unique([domain,userId])` with NULL → no `userId` column; `host` is the PK (C1). H `currentValue` blind to contenteditable → `verify`/`apply` typed as a pair; `currentValue` consults `verify` first (B4) — **NOT LANDED, see the B4 correction below.**

**Safety.** C1 block-container containment → moot under D1. C2 armed window → moot. C3 panel leak → B3. C4 manifest missing `scripting`/popup → D1. H `safety.ts`/`sanitise.ts` already exist → Phase 9 writes diffs; British `sanitise.ts` kept; the single edited pinned assertion (`safety.test.mjs:47`) is named (B1). H `SUSPICIOUS_NAME` deleted → **kept**, plus `CREDENTIAL_TEXT` (B1). H rails unwired → wired at `fillBlock` + a wiring test (A3, B1). H `checkVisibility` does no geometry → rect stubs, gate uses geometry (F1). H A10 combobox undiscoverable → moot under D1; blocks hand-built where needed. H `<option>` text → **not transmitted** (D9).

**Server.** C1 `https://*.<domain>/*` → exact host, no www strip (D2). C2 feedback gated on fillable → `requireLiveSite` (D5). C3 server projection wider than the client's → JSON tree, subset allow-list, contenteditable dropped, tripwire widened (D8, D10, C4). H1 user-chosen bytes in admin labels → registry admits only `status='global'` hosts (C2). H2 `proposedByUserId` DEFAULT-tier → **column deleted** (C1). H3 `sitePolicyVersion` on the `roleMutex` row from unprivileged routes → admin writes only (C1). H4 `isAdminFile` gap → widened (A2). H5 two normalisers + destructive `site_not_enabled` → one `normaliseHost`; only `site_banned` tears down locally (C2, D2). M `parse5` absent → not needed (D8). M SQLite `DATETIME` DDL → Postgres, generated (C1). M `ErrorEvent`/new models untiered → A2 enumeration + C5. M Zod 4 API → `z.strictObject` + `transform/z.NEVER` (C3). M `MAX_FEEDBACK_HTML` slicing and cap mismatch → one shared constant, return `null` not a slice (C4).

**Stage B4 — NOT LANDED. Correcting the record.** B4 is written above as though it were part of the closed set. It is not implemented. There is no `src/content-main.ts`; `content.ts:161` calls `injectStyles(document)` inside `start()` before the gate is ever consulted, and `content.ts:187-189` still run `observer.observe(document.documentElement, { childList: true, subtree: true })` and `void start()` at module scope, so importing the module touches the page and the inertness attack of §F1 has nothing left to assert. `isApplyPage` (`content.ts:159`) also still gates the whole pass on the SEEK path regex, and `engine/highlight.ts:88-94 annotate()` still appends its caption spans into the site's own container rather than into the panel's closed root — the other half of B3. Until B4 lands, read the Engine C1 entry as covering **the panel only**. B4 and the unwired message router named at the top of this section are the two reasons the acceptance runbook in §2 cannot yet be run end to end.

### AS BUILT — verified against the working tree, 2026-08-18, commit `e9fd035`

Every entry above, with what actually exists. ✅ landed · ⚠️ partly landed · ❌ not landed.

| Area | Ledger entry | As built | Where |
|---|---|---|---|
| Permissions | C1 builtin SEEK resolves to `fill` without a row | ✅ | `web/src/lib/sites/policy.ts:109-122`; `extension/src/sites/reconcile.ts:69-77`; `extension/src/popup/popup.ts:60-64` |
| Permissions | C2 detect is a transmission gate, client **and** server | ⚠️ | client half only: `extension/src/engine/detect.ts:63-74`, `:93`; the gate is the first statement of `fill()` at `extension/src/content.ts:47`, pinned by `extension/test/wiring.test.mjs`. `/api/ext/ai/decide`, `/ai/draft` and `/applications/log` import no site policy — the server half is not there |
| Permissions | C3 origin derived from the sender | ✅ | `extension/src/background.ts:168-177`; `:186-190` refuses a body-supplied host outright |
| Permissions | C4 no `storage.session` from a content script | ✅ | `extension/src/content.ts:24-26` touches only `chrome.runtime`. The SW-held cache itself is unbuilt because there is no `siteGate` handler to hold it |
| Permissions | C5 popup-open repair path | ⚠️ | popup side present at `extension/src/popup/popup.ts:84-96`; the `finishEnable` handler it messages does not exist |
| Permissions | C6 `planReconcile` builtins / exact-string membership / one id per call | ✅ | `extension/src/sites/reconcile.ts:42-51`, `:77`; `extension/src/sites/registry.ts:45-68`; table-tested at `extension/test/reconcile.test.mjs:45-57` |
| Permissions | M the `./seek-adapter` aside is deleted | ✅ | §0 of this plan; `extension/src/content.ts:1` |
| Permissions | M SEEK-can-be-locally-disabled copy | ⚠️ | the false copy never shipped; `extension/src/popup/popup.ts:60-64` renders SEEK as built in. The `permissions.contains` re-check for the seek patterns is not implemented |
| Engine | C1 panel into a closed shadow root + `isTrusted` | ✅ | `extension/src/panel.ts:364-371`, `:40-46`, `:120-126` |
| Engine | C2 `chrome.*` out of the content script | ✅ | `extension/src/sites/registry.ts:5-19`; `extension/src/popup/popup.ts:130`; asserted in `extension/test/wiring.test.mjs` |
| Engine | C3 page-controlled origin never reaches `permissions.request` | ✅ | no enable control in `panel.ts`; `extension/src/popup/popup.ts:32`, `:50` derives the host itself |
| Engine | C4 shadow-aware credential scan | ✅ | `extension/src/engine/safety.ts:102-120`, `:143-165` |
| Engine | H async `apply` | ✅ by absence | `extension/test/wiring.test.mjs` pins both no click synthesis and `fillBlock`'s synchronous contract |
| Engine | H tripwire cancelling trusted submits / `form.submit()` | ✅ by absence | same test; CQ-1 below |
| Engine | H `@@unique([domain,userId])` with NULL | ✅ | `web/prisma/schema.prisma:706-718` — `host` is the PK, there is no `userId` column |
| Engine | H `currentValue` blind to contenteditable (B4) | ❌ | no `apply`/`verify` pair on `QuestionBlock`; `extension/src/engine/filler.ts:130-148` switches on `block.kind` alone. Inert today only because `fillBlock` writes native controls exclusively |
| Safety | C1 block containment · C2 armed window | ✅ by absence | D1; `extension/test/wiring.test.mjs` |
| Safety | C3 panel leak | ⚠️ | panel closed (Engine C1); `extension/src/engine/highlight.ts:88-94` still writes captions into the site's container |
| Safety | C4 manifest `scripting` + popup | ✅ | `extension/manifest.json`; `extension/build.mjs:12`, `:39`; asserted in `extension/test/wiring.test.mjs` |
| Safety | H `safety.ts` / `sanitise.ts` already exist | ✅ | §0; British `sanitise.ts` kept, no `sanitize.ts` in the tree |
| Safety | H `SUSPICIOUS_NAME` kept, plus `CREDENTIAL_TEXT` | ⚠️ | kept and applied at `extension/src/engine/safety.ts:62`, `:158`. `CREDENTIAL_TEXT`, `PAYMENT_TEXT`, `NEVER_FILL_TEXT`, `neverFill()` and `pageRefusal()` are absent, so payment refusal is still scope-local (`:152`) |
| Safety | H rails wired at `fillBlock` | ⚠️ | wired at the adapter's discovery pass — `extension/src/adapters/seek.ts:78-79` delegates to `checkScope`, reachability pinned by `extension/test/wiring.test.mjs`. NOT at the write chokepoint: `extension/src/engine/filler.ts:63` carries no refusal guard |
| Safety | H `checkVisibility` does no geometry | ❌ | no visibility rail exists in `extension/src`; the §F1 recipe stands for whoever builds it |
| Safety | H A10 combobox undiscoverable | ✅ by absence | `extension/src/adapters/generic.ts:178`, `:319` discover ARIA widgets as `needsDisclosure` and never operate them |
| Safety | H `<option>` text not transmitted | ✅ | `extension/src/engine/sanitise.ts:136` |
| Server | C1 exact host, no www strip, no wildcard | ✅ | `extension/src/shared/host.ts:78-84`; `web/shared/host.mjs`; `extension/test/wiring.test.mjs` fails the build on a constructed `https://*` |
| Server | C2 feedback on `requireLiveSite` | ✅ | `web/src/app/api/ext/adapters/feedback/route.ts:86`; `web/src/lib/sites/policy.ts:188` |
| Server | C3 projection no wider than the client's | ✅ | `web/src/lib/sites/schema.ts:40-47`, `:58-82`; `web/src/lib/sites/skeleton.ts:25-27`, `:96-104` |
| Server | H1 registry admits only `status='global'` hosts | ❌ | `web/src/lib/admin/daykey.ts:57-66` still carries the hardcoded `KNOWN_SITE_DOMAINS`; neither the widening nor the gate was written |
| Server | H2 `proposedByUserId` deleted | ✅ | `web/prisma/schema.prisma:706-718` |
| Server | H3 `sitePolicyVersion` bumped only by admin writes | ✅ | `web/src/lib/admin/sites.ts:77`; `web/src/lib/sites/service.ts:40` only reads it |
| Server | H4 `isAdminFile` widened | ✅ | `web/test/admin.test.mjs:105-113` — also covers `lib/sites/` |
| Server | H5 one `normaliseHost`; only `site_banned` tears down | ⚠️ | the twins are corpus-pinned (`web/shared/host-corpus.json`, `extension/test-fixtures/host-corpus.json`, `web/test/host.test.mjs`, `extension/test/host.test.mjs`), but `web/src/lib/admin/daykey.ts:39-47 siteDomainOf` still uses its own regex and no client teardown path exists yet |
| Server | M `parse5` not needed | ✅ | no HTML parser in `web/`; the transport is the validated tree |
| Server | M Postgres DDL, generated | ✅ | `web/prisma/migrations/4_phase9_sites/migration.sql` |
| Server | M `ErrorEvent` / new models tiered | ⚠️ | TIERS rows for the three new models at `web/src/lib/admin/lens.ts:43`, `:50`, `:62`; the dmmf enumeration test and the `ErrorEvent` row are not in place |
| Server | M Zod 4 API | ✅ | `web/src/lib/sites/schema.ts:19-32` |
| Server | M `MAX_FEEDBACK_HTML` slicing | ✅ | `extension/src/engine/sanitise.ts:181` returns `null` above the cap instead of slicing |

**Declined, with reasoning.** (a) **D6** — `aiEnabled=false` degrades Layer 2 rather than stopping the engine, against one reading of the addendum; reversible in one line, flagged for the owner. (b) **D1** — guarded clicks are deferred to Phase 10 rather than shipped with a provably-holey interlock; the cost is pure-click dropdowns falling to `needs-you`, which is the inert-by-default answer the brief mandates where the addendum is silent. (c) `/answers/learn` is not site-gated; it writes the user's own profile-scoped row and refusing it discards work a human just did.
---

# CLOSED QUESTIONS — do not relitigate from the addendum text

## CQ-1 — Synthetic clicks are not implemented, anywhere. (decided, binding)

The addendum asks for click-to-open custom dropdowns: *"implement generically:
open, wait for listbox, match `role="option"` text"*. **That instruction is
overruled.** Phase 9 ships zero synthetic clicks: no `element.click()`, no
`MouseEvent`, no `PointerEvent`, no key synthesis, no submit interlock.

A future session reading the addendum will be tempted to "finish" this. Do not.
The mechanism was designed, attacked, and found unsound in three independent
ways, each sufficient on its own:

1. **Disarm-before-deferred-submit.** The interlock's `finally { armed = false }`
   runs before the microtask in which a React-Select-style widget commits. A
   handler that calls `setTimeout(() => form.requestSubmit())` therefore submits
   while `armed === false`, and the interlock's own branch declines to cancel an
   unarmed submit. The guard is open at precisely the moment it is needed.

2. **`HTMLFormElement.prototype.submit()` is uninterceptable.** It fires no
   `submit` event at all. No listener, capture-phase or otherwise, can see it or
   cancel it. Any page that submits this way defeats the interlock completely,
   and nothing in the extension can detect that it happened.

3. **A permanently-armed listener breaks the user's own click.** The only way to
   close (1) and (2) is to keep the capture listener armed at all times — which
   then cancels the *applicant's own trusted Submit*. The product would go from
   "never submits for you" to "prevents you from submitting", which is worse.

Dropping clicks also resolves the `fillBlock` async finding structurally: an
async apply path could not be dispatched from the synchronous `fillBlock` into
the synchronous `runFill` map without returning a Promise whose `.ok` reads
`undefined`, silently mislabelling every non-native block while clicks fired
unordered.

**Consequence, accepted:** a pure-click custom dropdown cannot be filled. It
degrades to `needs-you` — orange dashed outline, listed in the panel, the human
picks the option. That is the correct failure for this product.

**Enforced structurally**, not by convention:
  - `fillBlock`'s contract is synchronous, asserted by a test.
  - A repo scan fails the build on `.click(`, `new MouseEvent`, `new PointerEvent`,
    `dispatchEvent(` with a mouse/pointer/keyboard event, and `requestSubmit`
    anywhere under `extension/src/`.

Reopening this requires a real-Chrome harness that can demonstrate interception
of all three cases above. It is a Phase 10 item at the earliest.
