# PHASE 9 — ADVERSARIAL REVIEW (universal site engine)

## Resolution ledger

> This document is an adversarial security review written against this codebase. It is
> published with the status of every finding so it reads as a record of work done, not as a
> list of live weaknesses. Status verified against the code at commit `e9fd035`, 2026-08-18 —
> read out of the tree, not inherited from the design documents and not taken on the word of
> the plan that answers them. Every "Fixed" cites the file and line that closes it.
>
> Two things to hold while reading the findings themselves. **First, most of Phase 9 attacks a
> DESIGN, not shipped code.** The review ran against the design and its addendum before either
> was implemented, so a large share of the findings describe a mechanism that was afterwards
> either built differently or never built at all. Those are marked Removed or Design-only, and
> the binding decision that settled each is in `docs/PHASE-9-PLAN.md` §1. **Second, the
> extension's message router is unwired as this is published**: `content.ts` asks the service
> worker for a site gate, the worker has no case for that request, and the pass stops before
> discovery. The engine fills nothing on any site today, which makes the content-script
> findings dormant rather than live — and makes their status matter at exactly the moment
> somebody wires the router.
>
> Items still open are named but not detailed. "Tracked privately" means the issue is recorded
> in the project's own backlog rather than restated here with a route to it.
>
> `docs/PHASE-6-ATTACKS.md` and `docs/PHASE-8-ATTACKS.md` carry their own ledgers.

**Status key.** ✅ Fixed — closed in code, cited. 🚫 Removed — the mechanism the finding attacks
was dropped outright and its absence is enforced by a test. 📐 Design-only — the finding hit a
design document; nothing in the shipped tree ever carried it, and the corrected rule is recorded
in `docs/PHASE-9-PLAN.md` for whoever builds it. ⚠️ Open — tracked privately.

| # | Finding | Severity | Status | Where |
|---|---------|----------|--------|-------|
| 1 | Panel rendered into the site's own light DOM, with unguarded privileged buttons | CRITICAL | ✅ Fixed | `extension/src/panel.ts:364-371`, `:40-46`, `:120-126` |
| 2 | `chrome.scripting` / `chrome.permissions` called from a content script | CRITICAL | ✅ Fixed | `extension/src/sites/registry.ts:5-19`; `extension/src/popup/popup.ts:130`; `extension/test/wiring.test.mjs` |
| 3 | Page-authored iframe origin steering a permission request | CRITICAL | ✅ Fixed | `extension/src/popup/popup.ts:32`, `:50`; no enable control exists in `panel.ts` |
| 4 | Credential rail blind to shadow roots — fails in the unsafe direction | CRITICAL | ✅ Fixed | `extension/src/engine/safety.ts:102-120`, `:143-165` |
| 5 | No enabled-site row for the built-in site; the gate would strand every existing install | CRITICAL | ✅ Fixed | `web/src/lib/sites/policy.ts:109-122`; `extension/src/sites/reconcile.ts:69-77` |
| 6 | `detect` defined as a DOM-write gate leaves the transmission paths live | CRITICAL | ⚠️ Open | client half fixed at `extension/src/engine/detect.ts:63-95`; server enforcement tracked privately |
| 7 | Subdomain wildcard grants, and one column that cannot express the scope | CRITICAL | ✅ Fixed | `extension/src/shared/host.ts:78-84`; `web/prisma/schema.prisma:669-704`; `extension/test/wiring.test.mjs` |
| 8 | The feedback endpoint is unreachable by construction | CRITICAL | ✅ Fixed | `web/src/app/api/ext/adapters/feedback/route.ts:86`; `web/src/lib/sites/policy.ts:188` |
| 9 | Server projection wider than the client stripper it must not trust | CRITICAL | ✅ Fixed | `web/src/lib/sites/schema.ts:40-47`; `web/src/lib/sites/skeleton.ts:25-27`, `:96-104` |
| 10 | Block containment is an adapter convenience, not a submit boundary | CRITICAL | 🚫 Removed | no synthetic clicks ship; `extension/test/wiring.test.mjs`; `docs/PHASE-9-PLAN.md` CQ-1 |
| 11 | The `armed` window disarms before a deferred submit | CRITICAL | 🚫 Removed | as above |
| 12 | Panel and in-page captions put profile data in the page's node tree | CRITICAL | ⚠️ Open | panel closed at `extension/src/panel.ts:364-371`; the caption half tracked privately |
| 13 | Manifest lacks `scripting` and a popup, so the enable flow cannot run | CRITICAL | ✅ Fixed | `extension/manifest.json`; `extension/build.mjs:12`, `:39` |
| 14 | An async `apply` dispatched from a synchronous `fillBlock` | HIGH | 🚫 Removed | `extension/test/wiring.test.mjs` — "fillBlock's contract is synchronous" |
| 15 | The click tripwire cancels the applicant's own trusted Submit | HIGH | 🚫 Removed | `extension/test/wiring.test.mjs`; `docs/PHASE-9-PLAN.md` CQ-1 |
| 16 | `HTMLFormElement.submit()` fires no event, so no listener can see it | HIGH | 🚫 Removed | `docs/PHASE-9-PLAN.md` CQ-1 §2 |
| 17 | `@@unique([domain, userId])` does not enforce one global row per domain | HIGH | ✅ Fixed | `web/prisma/schema.prisma:706-718` — `host` is the primary key, and there is no `userId` column |
| 18 | `currentValue` blind to contenteditable and ARIA widgets, so it overwrites the user's own text | HIGH | 📐 Design-only | no `apply`/`verify` pair shipped; `extension/src/engine/filler.ts:63-127` writes native controls only |
| 19 | Caller-supplied origin trusted by the service worker | HIGH | ✅ Fixed | `extension/src/background.ts:168-177`, `:186-190` |
| 20 | `chrome.storage.session` is not reachable from a content script | HIGH | ✅ Fixed | `extension/src/content.ts:24-26` — only `chrome.runtime` is touched |
| 21 | The pending-intent retry is unreachable and the enable flow can deadlock | HIGH | ⚠️ Open | popup-side repair path at `extension/src/popup/popup.ts:84-96`; the rest tracked privately |
| 22 | `permissions.getAll()` includes built-ins; broad grants versus exact membership | HIGH | ✅ Fixed | `extension/src/sites/reconcile.ts:42-51`, `:77`; `extension/test/reconcile.test.mjs:45-57` |
| 23 | The domain registry would be populated by an unprivileged endpoint | HIGH | ⚠️ Open | tracked privately |
| 24 | `proposedByUserId` tiered DEFAULT on a domain-keyed row | HIGH | ✅ Fixed | `web/prisma/schema.prisma:706-718` — the column was never created |
| 25 | The site-policy counter bumped from unprivileged routes on the admin lock row | HIGH | ✅ Fixed | `web/src/lib/admin/sites.ts:77`; `web/src/lib/sites/service.ts:40` reads only |
| 26 | The admin repo scan does not read `lib/admin/` | HIGH | ✅ Fixed | `web/test/admin.test.mjs:105-113` — now also covers `lib/sites/` |
| 27 | Two different host normalisers, with a spurious denial wired to teardown | HIGH | ⚠️ Open | the twins are corpus-pinned (`web/shared/host-corpus.json`; `web/test/host.test.mjs`; `extension/test/host.test.mjs`); the rest tracked privately |
| 28 | The design is stale: both engine modules already exist, and the suite is 64 tests | HIGH | ✅ Fixed | `docs/PHASE-9-PLAN.md` §0 ground-truth table |
| 29 | Replacing the name heuristic drops the only detector for oddly-named credential fields | HIGH | ✅ Fixed | `extension/src/engine/safety.ts:62`, `:158` — kept, not replaced |
| 30 | The refusal rails are not wired into anything that runs in Chrome | HIGH | ✅ Fixed | `extension/src/adapters/seek.ts:78-79`; reachability pinned by `extension/test/wiring.test.mjs` |
| 31 | The visibility farm test stubs the wrong function | HIGH | 📐 Design-only | no visibility rail exists in `extension/src`; corrected recipe at `docs/PHASE-9-PLAN.md` §F1 |
| 32 | The ARIA combobox fixture is discoverable by no adapter in the repo | HIGH | 🚫 Removed | `extension/src/adapters/generic.ts:178`, `:319` — discovered, never operated |
| 33 | `<option>` text is not site structure and must not be transmitted | HIGH | ✅ Fixed | `extension/src/engine/sanitise.ts:136` |
| 34 | Extracting the old credential check would fork the rail | MEDIUM | ✅ Fixed | `extension/src/adapters/seek.ts:78-79`; asserted in `extension/test/wiring.test.mjs` |
| 35 | The proposed byte-identity pin between the two shared modules is not implementable | MEDIUM | ⚠️ Open | behaviour corpus shipped for hosts (`web/shared/host-corpus.json`); the matcher corpus tracked privately |
| 36 | The content script writes to the page and observes the whole tree before the gate | MEDIUM | ⚠️ Open | tracked privately |
| 37 | Three live counterexamples to "never transmit field values from arbitrary sites" | MEDIUM | ⚠️ Open | the option-value fallback is dropped for the generic adapter (`extension/src/adapters/generic.ts:252`); the rest tracked privately |
| 38 | New models untiered, and the boundary test spot-checks rather than enumerates | MEDIUM | ⚠️ Open | tier rows added at `web/src/lib/admin/lens.ts:43`, `:50`, `:62`; the enumeration test tracked privately |
| 39 | The acceptance gate proves purity but nothing about inertness | MEDIUM | ✅ Fixed | `extension/test/wiring.test.mjs` — manifest `deepEqual`, bundle greps, banned identifiers |
| 40 | A fabricated aside about a broken working tree | MEDIUM | ✅ Fixed | deleted; `docs/PHASE-9-PLAN.md` §0; `extension/src/content.ts:1` |
| 41 | "The user can never locally disable the built-in site" is false, and was mandated as UI copy | MEDIUM | ✅ Fixed | `extension/src/popup/popup.ts:60-64` — the false copy never shipped |
| 42 | The inertness suite has no positive control | MEDIUM | 📐 Design-only | two-proxy recipe at `docs/PHASE-9-PLAN.md` §F1; the suite is not built |
| 43 | "The tests exercise the same bundled bytes" is false | MEDIUM | ✅ Fixed | `docs/PHASE-9-PLAN.md` §3; `extension/test/wiring.test.mjs` greps `dist/content.js` directly |
| 44 | The model would fail `prisma validate`, and the migration ordering breaks the gate | MEDIUM | ✅ Fixed | `web/prisma/schema.prisma:65-66`; `web/prisma/migrations/4_phase9_sites/migration.sql` |
| 45 | The single-`fetch(` assertion bounds the URL shape, not the destination | MEDIUM | ✅ Fixed | restated honestly in `docs/PHASE-9-PLAN.md` §3 |
| 46 | `permissions.remove()` can revoke nothing, and its return value went unchecked | MEDIUM | ✅ Fixed | `extension/src/sites/registry.ts:126-136` — boolean checked, `contains` re-verified |
| 47 | The profile fetch happens once per content-script lifetime, not per fill | MEDIUM | ✅ Fixed | `extension/src/content.ts:47`; pinned by `extension/test/wiring.test.mjs` |
| 48 | The client truncates with a raw slice, above the server's own cap | MEDIUM | ✅ Fixed | `extension/src/engine/sanitise.ts:181` — returns `null` above the cap |
| 49 | `parse5` is not a dependency of the web app | MEDIUM | ✅ Fixed | no server-side HTML parsing at all; `web/src/lib/sites/schema.ts:58-82` |
| 50 | Bundle truncation at 50 rows, a racy cap, and no missing-domain rule | MEDIUM | ✅ Fixed | `web/src/lib/sites/service.ts:29-66`, `:93-99`; rule at `docs/PHASE-9-PLAN.md` D7 |
| 51 | A stale client dropping to `detect` is not fail-closed | MEDIUM | 📐 Design-only | rule corrected to `off` at `docs/PHASE-9-PLAN.md` D7; the TTL path is not built |
| 52 | The capped JSON reader collapses three failures and depends on `Content-Length` | MEDIUM | ✅ Fixed | `web/src/app/api/ext/adapters/feedback/route.ts:29-57` |
| 53 | Zod 4: a predicate `.refine()` does not narrow, and `.strict()` is deprecated | MEDIUM | ✅ Fixed | `web/src/lib/sites/schema.ts:19-32` |
| 54 | The proposed DDL is SQLite dialect against a Postgres-pinned migration set | MEDIUM | ✅ Fixed | `web/prisma/migrations/4_phase9_sites/migration.sql` |
| 55 | There is no HTML parser in the web app to re-apply the allow-list | MEDIUM | ✅ Fixed | transport is a validated JSON tree; `web/src/lib/sites/skeleton.ts` |
| 56 | The report model sits outside the privacy boundary, and `SET NULL` breaks its grant | MEDIUM | ✅ Fixed | `web/src/lib/admin/lens.ts:56-68`; `web/prisma/schema.prisma:741-757` |
| 57 | The job title is the same leak as the job URL, from the same scrape | MEDIUM | ⚠️ Open | tracked privately |
| 58 | The job URL is stored raw; the residual is at-rest, not at render | MEDIUM | ⚠️ Open | tracked privately — render-time stripping remains at `web/src/lib/admin/support.ts:157` |
| 59 | Quarantine suppresses the text but keeps an unsalted hash of it | MEDIUM | ⚠️ Open | tracked privately — the new queue hashes structure only (`web/src/lib/sites/skeleton.ts:112`) |
| 60 | The question-stats write path has no notion of domain status | MEDIUM | ⚠️ Open | tracked privately |
| 61 | Credential refusal is per-scope while payment refusal is page-wide | MEDIUM | ⚠️ Open | tracked privately |
| 62 | Bare `window.CSS`; a budget field holding a timestamp; orphaned configs | LOW | ✅ Fixed | `extension/src/adapters/labels.ts:52-57`; `extension/src/adapters/generic.ts:41-44`; `web/prisma/schema.prisma:717` |
| 63 | The tab-freshness listener must not read the new URL | LOW | 📐 Design-only | constraint recorded at `docs/PHASE-9-PLAN.md` D2; no tab listener is built |
| 64 | An overstated manifest claim, and no throttle on the hot gate | LOW | ⚠️ Open | the manifest uses `optional_host_permissions`; the throttle is tracked privately |
| 65 | `ErrorEvent` has no entry in the tier table | LOW | ⚠️ Open | tracked privately |
| 66 | `.catch()` on a client-supplied enum silently rewrites input | LOW | ✅ Fixed | `web/src/lib/sites/schema.ts:78-82` |
| 67 | A strict `=== null` check would refuse every element the mechanism exists for | LOW | 🚫 Removed | no click vetting ships |
| 68 | The repo grep is a lint, not a proof, and was described as one | LOW | ✅ Fixed | limits stated at `docs/PHASE-9-PLAN.md` §A3 and CQ-1 |
| 69 | The site-specific path test makes the generic engine inert nearly everywhere | LOW | ⚠️ Open | tracked privately |
| 70 | The permission-drift table is one-directional and omits browser restart | LOW | ⚠️ Open | `planReconcile` exists (`extension/src/sites/reconcile.ts:53`); the startup handler is tracked privately |

The findings follow, unedited, in their original order — row *n* above is the *n*th `##` heading below.

---

## [CRITICAL] Adapter
**Claim:** The design lists panel.ts under "Verified NOT to change" and never revisits it. But the panel is rendered into the SITE'S OWN DOM, and it renders profile-derived answers and carries privileged buttons. Extending it to arbitrary origins hands any enabled site read AND write access to the user's answer library.

**Evidence:** extension/src/panel.ts:319 `(doc.body ?? doc.documentElement).appendChild(panel)` — no shadow root, no extension iframe. panel.ts:240 renders `outcome.answer` (the AI/profile answer) as page text. panel.ts:193 `input.value = currentValue(outcome.block)`. panel.ts:195-220: a plain `save.addEventListener('click', ...)` that calls `onSaveRule(question, answer)` → content.ts:88 `send({type:'learn', ...})` → background.ts:87-91 POST /answers/learn. addEventListener does not check `isTrusted`, so page script can do `p=document.getElementById('jobfill-panel'); i=p.querySelector('input'); i.value='attacker text'; p.querySelector('button').click()` and write an attacker-chosen rule into the user's library — which then fires on SEEK. Same trick on panel.ts:307 'Fill again' drives repeated /ai/decide calls on the user's Anthropic credit. And `p.innerText` exfiltrates every drafted answer, salary, visa answer on the page.

**Fix:** Render the panel into a `mode:'closed'` ShadowRoot on a single host element (or a `chrome.runtime.getURL()` iframe), and gate every privileged callback (`onSaveRule`, `onRefill`, `onConfirm`, `onReportWrong`) on `event.isTrusted === true`. Both are required: isTrusted alone still leaks the rendered answers; the closed root alone still allows a host-level dispatch.

## [CRITICAL] Adapter
**Claim:** "content.ts ... also calls chrome.scripting.unregisterContentScripts({ids:[domain]}) and chrome.permissions.remove() on seeing disabled, so it self-heals." Neither API exists in a content script. The panel's "Enable JobFill on that site too" button is the same error plus a user-activation error.

**Evidence:** MV3 content scripts are limited to chrome.i18n, chrome.storage, chrome.dom, chrome.runtime (connect/sendMessage/getURL/getManifest/id/onMessage/onConnect) and part of chrome.extension. `chrome.permissions` and `chrome.scripting` are undefined there — the calls throw TypeError, so the self-heal path is dead code. Separately, `chrome.permissions.request()` must be called from an extension page during a user gesture; relaying to the service worker loses activation and the call rejects with "This function must be called during a user gesture". content.ts has no chrome.* beyond `chrome.runtime.sendMessage`/`lastError` (content.ts:23-25), confirming the current shape.

**Fix:** Move both calls behind new BgRequest variants handled in background.ts (`chrome.scripting.unregisterContentScripts` works in the service worker). Keep `chrome.permissions.request` exclusively in the popup's own click handler. Also add `"scripting"` to manifest permissions (currently `["storage","activeTab"]`, manifest.json:6) or registerContentScripts throws, and wrap unregister in try/catch — it rejects on a nonexistent id.

## [CRITICAL] Adapter
**Claim:** `ApplyContext.unreachableFrameOrigins` is page-controlled data, and the design wires it to an enable button. With `optional_host_permissions: ["https://*/*"]`, a hostile enabled site can steer a permission request at any origin it names.

**Evidence:** The origins are derived from iframe `src` attributes, which the site author writes. Design §3: "the panel says it by name ... with a button that runs the enable flow for that origin." A site the user enabled once puts `<iframe src="https://mail.google.com/">` on the page; the panel then reads "The form on this page is served by mail.google.com. Enable JobFill on that site too." One click and the extension holds host permission on Gmail. `https://*/*` in optional_host_permissions means nothing constrains the target.

**Fix:** Never build a `permissions.request` argument from a string that originated in page DOM. The panel may only *name* the unreachable origin as text; the enable action must be taken in the popup, where the extension re-derives the origin list itself and the user reads Chrome's own prompt. If you keep the shortcut, require the origin to be an exact same-registrable-domain relative of the current host, or an entry on a shipped ATS allow-list (greenhouse/lever/workday/smartrecruiters).

## [CRITICAL] Adapter
**Claim:** "one password field anywhere disables every block in every shadow root ... That fails in the safe direction." It fails in the UNSAFE direction. `querySelector` does not pierce shadow roots, so the credential rail is blind to any password field inside one.

**Evidence:** extension/src/engine/safety.ts:95 `hit = scope.querySelector(sel)` and extension/src/adapters/seek.ts:133 `scope.querySelector('input[type="password"], ...')`. Per DOM spec, `querySelector` traverses the node tree only; shadow trees are separate node trees. safety.ts:78-88 `scopeOf` returns `el.closest('form')` (stops at the shadow boundary) or `el.ownerDocument.body` — and `document.body.querySelector('input[type=password]')` returns null for a password field inside ANY open shadow root on the page. So: a Lit/Stencil-built login widget in a shadow root → verdict `{safe:true}` → JobFill fills the surrounding questions and vouches for the page, which safety.ts:9-18 identifies as the exact harm.

**Fix:** Give safety.ts a shadow-aware scan: reuse the generic adapter's BFS over scan roots to collect `{root, hostChain}` once per pass, and have `refusalReason` run `CREDENTIAL_SELECTORS` against every root in the subtree of the scope (and against the host chain above it), not just `scope.querySelector`. Ship a fixture with a password field inside `attachShadow({mode:'open'})` and pin the refusal — jsdom 26 supports attachShadow, so this is testable in the existing harness.

## [CRITICAL] Permission
**Claim:** "Lock 3 (EnabledSite row) is what stops the SEEK static content script, before it reads the DOM." The design applies the server gate to the built-in SEEK script but never says where SEEK's EnabledSite row comes from. There is no backfill in migration 4_enabled_site, no auto-provision on user creation, and no BUILTIN_ORIGINS bypass in the gate route.

**Evidence:** The gate route as written: `if (!site || site.disabledAt) return extOk(req, { mode: 'off', reason: 'not_enabled' });`. Migration `4_enabled_site/migration.sql` is `CREATE TABLE "EnabledSite"` plus indexes and an FK — no INSERT, no backfill. Existing users therefore have zero rows. `extension/src/content.ts:165` (`void start()`) is the currently shipping SEEK path and would, after refactor, gate to `off` for every existing user. Worse, the popup's Enable button cannot fix it: `chrome.permissions.request` on an already-granted REQUIRED permission resolves true without acquiring anything, so `chrome.permissions.onAdded` never fires (onAdded is "fired when the extension acquires new permissions"), and steps b–e of the design's SW-owned flow never run. Deploying this kills SEEK filling for 100% of the existing install base with no user-reachable recovery.

**Fix:** Two changes, both required. (1) In the gate route, treat the manifest's required hosts as implicitly enabled and verified: `const BUILTIN = new Set(['https://www.seek.com.au','https://seek.com.au']); if (BUILTIN.has(parsed.origin) && !site?.disabledAt) return extOk(req, {mode:'fill', ...})` — a row may still exist to allow server-side disable, but its absence must not mean off. (2) In `planReconcile`, hard-exclude BUILTIN hosts from `toRegister` regardless of `granted`/`server`, and have the popup render SEEK as "Built in" with no Enable button.

## [CRITICAL] Permission
**Claim:** "DETECTION-ONLY first run per newly enabled site" and lock 4: "Removing it stops *writing* to the DOM (detection still allowed)." This defines detect mode as a DOM-write gate only, which leaves the existing content-script transmission paths live on an arbitrary, unverified origin.

**Evidence:** `extension/src/content.ts:58` sends `jobDescription: scrapeJobDescription(document)` to `/api/ext/ai/decide`; `scrapeJobDescription` (content.ts:128-132) returns `el?.textContent` sliced to 1500 chars from `[data-automation="jobAdDetails"], [data-testid="jobAdDetails"], article` — on a non-SEEK site those selectors miss the intended target and `article` matches whatever the page has. `content.ts:105-112` unconditionally sends `jobTitle: job.title`, which `adapters/seek.ts:25-38` derives from `h1` textContent or `doc.title`. On a logged-in careers portal or an internal ATS, that is arbitrary page text — including any h1 or article containing the user's own name, employer, or a partially-completed application — reaching the JobFill server (and then the admin surface via ApplicationLog) BEFORE the user has confirmed a single detection block. This directly violates "Never capture or transmit field VALUES from arbitrary sites" via the indirect textContent path the brief explicitly asked about.

**Fix:** Redefine lock 4 as a TRANSMISSION gate, not a DOM-write gate. In `mode:'detect'` the content script must run `findQuestionBlocks` locally and render the Confirm / Report-wrong UI only — no `send({type:'decide'})`, no `send({type:'logApplication'})`. Enforce it server-side too: `/api/ext/ai/decide` and `/api/ext/applications/log` must take the origin from the request and 403 (`code: 'site_unverified'`) when the caller's `EnabledSite.verifiedAt` is null, so a client bug cannot leak.

## [CRITICAL] Phase
**Claim:** The design claims the extension runs only on domains the user explicitly enabled, but the permission pattern it names grants every subdomain, and EnabledSite has no column that can express or audit that scope.

**Evidence:** §3 layer 4 spells the granted origin out: chrome.permissions.remove({ origins: [`https://*.${domain}/*`] }). In Chrome match-pattern semantics `*.example.com` matches the apex AND every subdomain, so the grant is domain-wide. §2.1 normaliseDomain additionally does .replace(/^www\./,''), so a user clicking Enable on https://www.smartrecruiters.com/job/x stores `smartrecruiters.com` and is asked to grant `https://*.smartrecruiters.com/*` — every customer-hosted careers subdomain. §2.3's own worked example lists `myworkdayjobs.com`, i.e. every Workday tenant on the internet, as a single EnabledSite row. The EnabledSite model (§1.1) has exactly one scope column, `domain String`, so the server cannot represent, log, or later narrow what was actually granted. This is the safety core: read/inject on origins the user never saw.

**Fix:** Store the exact host the user was on (drop the www-strip, or store both `host` and an explicit `includeSubdomains Boolean @default(false)`), request `https://<host>/*` — no wildcard — and derive every permission pattern and registerContentScripts `matches` from the stored row rather than from a bare domain string. If subdomain scope is ever wanted, it must be a second, separately-consented row.

## [CRITICAL] Phase
**Claim:** §3's enforcement table gates POST /api/ext/adapters/feedback on requireFillableSite, which 403s `site_not_verified` when verifiedAt is null — the only state in which Report-wrong can ever fire. The feedback endpoint is unreachable by construction.

**Evidence:** §3 'Where each switch is enforced': the `EnabledSite` row lists enforcement in "`resolveSitePolicy` called from `/ai/decide`, `/ai/draft`, `/applications/log`, `/adapters/feedback`", and the next row (`verifiedAt === null`) says "same → 403 { code: \"site_not_verified\" }". Meanwhile §2.6/§4 and the addendum (ADDENDUM_2_AI_ADMIN_UNIVERSAL.md:126) place Report-wrong inside the DETECTION-ONLY first run, which is defined by verifiedAt being null. The whole adapter queue, AdapterFeedback table, skeleton projection and admin queue page are therefore dead code.

**Fix:** Gate /adapters/feedback on `policy.mode !== 'off'` (enabled and not banned), never on requireFillableSite. Make requireFillableSite's name literal: it is the fill gate only, and every call site must state which of the three gates it wants.

## [CRITICAL] Phase
**Claim:** The server projection is WEAKER than the client stripper it says it must not trust: it re-admits `placeholder` and keeps text inside div-with-no-element-children, which is exactly how a contenteditable answer box serialises. Both are silent — the tripwire looks at neither.

**Evidence:** extension/src/engine/sanitise.ts already ships and already refuses both, with written reasons. sanitise.ts:26-35: "Note what is NOT here: `value`, `checked`, `selected`, `placeholder`, `title`… `placeholder` is dropped even though it is often the only label, because on a prefilled form it is indistinguishable from a value and some sites put the user's own saved answer there." §4 of the design puts `placeholder` back on the allow-list. sanitise.ts:111-116 (isEditable) and :140-144 collapse any contenteditable subtree to the literal `[contenteditable]`; §4 has no contenteditable rule at all and instead keeps text in "a `div` with no element children" — a contenteditable cover letter serialises as `<div contenteditable><div>line one</div><div>line two</div></div>`, whose inner divs have no element children, so the typed text is kept, redacted only by redactQuestionText (redact.ts:30-38: email/phone/5+digits/url only — prose survives intact) and stored in AdapterFeedback.skeleton, tiered DEFAULT and rendered in the admin queue. §4's tripwire list is `value=` / `checked` / `selected` / textarea-text only, so neither path sets quarantined.

**Fix:** Delete `placeholder` (and `data-testid`/`data-automation-id`, which the client drops anyway) from the allow-list. Drop every text node whose ancestor chain contains an element with a `contenteditable` attribute not equal to "false" or `role="textbox"`. Restrict kept text to `label, legend, option, h1-h6, p` and to `span` only when its parent is one of those — never a bare `div`. Add `placeholder=`, `contenteditable`, `title=`, `alt=`, `src=` to the tripwire set so the server's detector is at least as wide as the client's own `looksSanitised()` (sanitise.ts:188).

## [CRITICAL] Phase
**Claim:** "Rule 1 (inside the block container) does the heavy lifting: Next is never inside a question's container" and the test asserting `synthClick(nextBtn, block) === 'outside-block'`. This is the load-bearing rail of the whole never-submit design and it does not hold.

**Evidence:** `extension/src/adapters/seek.ts:236` — `const container = (control.closest('fieldset, [data-testid], div') ?? control)`. For the design's own A11 fixture (`<div role="dialog" id="easyApply"><label for=m1><input id=m1><button id=nextBtn>Next</button></div>`), `#m1`'s nearest `fieldset|[data-testid]|div` ancestor IS `#easyApply`, which contains `#nextBtn`. So `block.container.contains(nextBtn) === true` and the test asserting `'outside-block'` fails. The same is true at `seek.ts:207` for selects. Container choice is an adapter convenience, not a safety boundary, and Phase 9 makes it server-supplied via SiteAdapterConfig overrides — an override naming a wide container hands the click rail a submit button.

**Fix:** Containment is necessary, not sufficient. Add: (a) refuse any synthClick when `block.container.querySelector('button,input[type=submit],input[type=image],[role="button"]')` resolves to a submit-capable or submit-lexicon control — the container is too coarse to click inside; (b) require the target to be a descendant of a `[role="listbox"]/[role="menu"]` that the block's own control names via `aria-controls`/`aria-owns`, rather than merely sharing an ancestor.

## [CRITICAL] Phase
**Claim:** "The `armed` window is the synchronous dispatch frame. That is sufficient" — plus the deliberate decision that an untrusted submit outside that window ENDS the pass without cancelling. Together these let a synthetic click submit a real application.

**Evidence:** The design's own `synthClick`: `finally { armed = false; setTimeout(() => { armed = false; }, 0); }` — `finally` disarms immediately, so the `setTimeout` is dead code. A page doing `opt.addEventListener('click', () => setTimeout(() => form.requestSubmit(), 0))` fires `submit` one tick later with `armed === false`; the interlock then takes the `passActive && !e.isTrusted` branch and calls `endPass()` *without* `preventDefault()`. The application submits. The design names `HTMLFormElement.prototype.submit()` and `location.assign()` as honest residuals but not this one, which its own code creates. Note this is not exotic: React-Select and most custom comboboxes commit selection in a microtask/rAF.

**Fix:** Delete `armed = false` from the `finally`; disarm only in the `setTimeout(…, 0)` (better: a ~250 ms `armedUntil` timestamp). Change the interlock predicate to `if (armed || Date.now() < armedUntil)` → cancel + abort pass. Keep the never-cancel-a-trusted-submit rule (`e.isTrusted`), which is correct.

## [CRITICAL] Phase
**Claim:** Rail 4 treats `fillBlock` as the boundary across which user data can reach a hostile origin. It does not mention that JobFill already renders the profile name, the resume label, and every answer into the arbitrary page's light DOM.

**Evidence:** `extension/src/panel.ts:319` — `(doc.body ?? doc.documentElement).appendChild(panel)` where `doc` is the page document. That panel contains `Profile: ${profile.profile.name}` (`panel.ts:143`), the default resume label (`:161`), every AI-drafted answer (`:240`), every rule-filled answer (`:298`), and `input.value = currentValue(block)` (`:193`). `extension/src/engine/highlight.ts:94` appends `.jobfill-note` spans carrying the model-written `reason` into `block.container`. A hostile origin harvests all of it with `document.getElementById('jobfill-panel').textContent` — no fill required, no visibility gate involved, no per-field budget involved. The isolated world does not protect anything appended to the page.

**Fix:** Attach the panel to a host element with `attachShadow({ mode: 'closed' })` and render into that root (the page cannot read a closed shadow root's DOM); same for `.jobfill-note` captions, or drop the in-page captions on non-`global` domains. Add a test that asserts `doc.body.textContent` contains no answer string after a full pass.

## [CRITICAL] Phase
**Claim:** "`chrome.permissions.request` → `chrome.scripting.registerContentScripts` … pass `world:'ISOLATED'` explicitly" — the enable flow as specified cannot run.

**Evidence:** `extension/manifest.json` — `"permissions": ["storage", "activeTab"]`. The `chrome.scripting` namespace requires the `"scripting"` permission to be declared; without it `chrome.scripting` is `undefined` and both `registerContentScripts` and the `permissions.onRemoved` repair path (`unregisterContentScripts`) throw. Separately, `chrome.permissions.request()` requires a user gesture in an extension page, and there is no popup: `manifest.json` has `"action": { "default_title": "JobFill" }` with no `default_popup`, and `extension/build.mjs` `copyStatic()` copies only `manifest.json`, `src/options/options.html` and `icons/`.

**Fix:** Add `"scripting"` to `permissions`, add `"default_popup": "popup.html"` to `action`, add `popup: 'src/popup/popup.ts'` to `browserBundles.entryPoints` and copy `popup.html` in `copyStatic()`. Register the `chrome.permissions.onRemoved` listener at module top level in `background.ts` — an MV3 service worker is torn down at ~30 s idle and a listener added inside an async function will not survive a restart.

## [HIGH] Adapter
**Claim:** "Zero change to run.ts, zero risk to the 45 tests" cannot hold for the click-driven dropdown. `apply?: (answer) => FillResult | Promise<FillResult>` dispatched from `fillBlock` is a type error and, at runtime, silently mislabels every non-native block.

**Evidence:** extension/src/engine/filler.ts:63 `export function fillBlock(block, answer): FillResult` — synchronous. extension/src/engine/run.ts:23-27 `export function runFill(...): FillOutcome[] { return blocks.map(...) }` — synchronous; run.ts:51-62 does `const result = fillBlock(...); if (!result.ok)`. A returned Promise has `result.ok === undefined` → falsy → the block is reported `needs-you` while the click fires afterwards, unordered and unaccounted for. Meanwhile Layer 4's `async function waitForListbox(trigger, doc, ms = 600)` is inherently async, so the sync-only escape hatch cannot carry it at all. run.ts:171 in `decideRemaining` has the identical shape. Additionally the proposed dispatch at the *top* of fillBlock jumps the empty-answer guard at filler.ts:64-65.

**Fix:** Pick one and say so: (a) make `apply` strictly synchronous and drop guarded clicks from Phase 9 (contenteditable and `<input role=combobox>` are both sync — this loses only the pure-click widget), or (b) accept the run.ts change: `runFill` becomes `async` returning `Promise<FillOutcome[]>` and `await`s fillBlock. Option (b) does touch the module the 45 tests drive — the tests call `engine.runFill(...)` and would need `await`, which contradicts "pass UNMODIFIED". Recommend (a) for Phase 9 and a separate `runFillAsync` later. Put the `block.apply` dispatch *after* the `value` guard either way.

## [HIGH] Adapter
**Claim:** The click tripwire cancels TRUSTED user events, not just JobFill's own. During the arm window it can silently swallow the applicant's real Submit.

**Evidence:** Design §3 Layer 2: `const onSubmit = (e) => { tripped='submit'; e.preventDefault(); e.stopImmediatePropagation(); }` registered as `doc.addEventListener('submit', onSubmit, true)`. Nothing checks `e.isTrusted` or the event's provenance. If the user clicks the site's Submit button while the listener is armed (pointerdown→mousedown→mouseup→click→2 rAFs, longer if `waitForListbox`'s 600 ms overlaps), JobFill preventDefaults the user's submission AND stopImmediatePropagation's the site's own handler. The user pressed Submit and nothing happened, with no message. The `onClickCapture` `a[href]` rule does the same to a real link click. This is JobFill blocking an application, which is worse than the accident it guards against.

**Fix:** Arm the tripwire only for one synthetic dispatch and disarm it on any trusted user input: add `doc.addEventListener('pointerdown', disarm, true)` / `('keydown', disarm, true)` that clears the guard and skips cancellation for the rest of the window. Do not simply test `e.isTrusted` on the submit event — a submit fired by the page calling `form.requestSubmit()` in response to our click is UA-generated and `isTrusted === true`, so that check would disable the guard's main purpose.

## [HIGH] Adapter
**Claim:** The "honest limits" list of what the submit tripwire cannot stop is incomplete in the way that matters: it names `fetch()` but omits `HTMLFormElement.submit()`, which fires no submit event at all.

**Evidence:** Per HTML spec, `form.submit()` submits without firing a `submit` event and without running validation; only `form.requestSubmit()` fires the cancelable event. A page whose disclosure-widget click handler calls `form.submit()` navigates straight past `doc.addEventListener('submit', onSubmit, true)`. `beforeunload` then fires — but the design itself concedes it is a detector, so the outcome is: the form was submitted, and Layer 3 records the tripwire afterwards. The product's core promise breaks with no defence in front of it.

**Fix:** Add it to the named limits and lean the mitigation on Layer 1 rule 5 plus one more precondition the design does not have: refuse the guarded click entirely when the trigger's `el.form` is non-null AND that form contains the submit control returned by `submitControlHint`. Also record `urlBefore` *and* a `performance.getEntriesByType('navigation')` marker so a `form.submit()` navigation is still attributed to the click on the next page load.

## [HIGH] Adapter
**Claim:** `@@unique([domain, userId])` on SiteAdapterConfig does not enforce "one global row per domain". NULL userId means global, and NULLs are distinct in a unique index on both engines.

**Evidence:** web/prisma/schema.prisma:1-9 states the schema must work on Postgres AND SQLite. Prisma emits `CREATE UNIQUE INDEX "SiteAdapterConfig_domain_userId_key" ON "SiteAdapterConfig"("domain","userId")`. Per SQL semantics (PostgreSQL: "null values are not considered equal"; SQLite: same), `('acme.com', NULL)` can be inserted an unbounded number of times. The design's resolution rule "else the global row" then depends on which row `findFirst` happens to return — and a second, stale global row created by a retried promotion silently wins on some requests. `NULLS NOT DISTINCT` is PostgreSQL 15+ only and unavailable in SQLite, so it is not a fix here.

**Fix:** Make the global sentinel a real value, not NULL: `userId String @default("")` with `""` meaning global, keeping `@@unique([domain, userId])` meaningful on both engines; or split global configs into their own model with `domain String @unique`. Add an invariant to web/scripts/db-invariants.mjs asserting at most one row per (domain, status='global').

## [HIGH] Adapter
**Claim:** The "never overwrite what the user already typed" guard fails silently for exactly the widgets generic.ts adds. `verify?()` is specified only for green-ness and is never wired into `currentValue`.

**Evidence:** extension/src/engine/run.ts:29-31 `const existing = currentValue(block); if (existing && !options.overwrite) { ...source:'existing' }`. extension/src/engine/filler.ts:130-149: `currentValue` reads `(block.controls[0] as HTMLInputElement).value` for kind 'textarea' and `.checked` for 'radio'. A contenteditable `<div>` has no `.value` (undefined → `?? ''`) and an ARIA `[role=radio]` div has no `.checked`. So a ProseMirror box in which the applicant has already written 400 words of their own cover letter reads as empty, and JobFill's `block.apply` overwrites it with a rule answer or an AI draft. That is destroying the user's work, in the control class the design is adding.

**Fix:** Make `verify` mandatory for any block that carries `apply` (encode it in the type: `apply` and `verify` travel as a pair), and change `currentValue` to `if (block.verify) return block.verify() ?? ''` before the switch. That is a 2-line change to filler.ts and touches nothing the 64 tests construct.

## [HIGH] Permission
**Claim:** The gate is described as `sendMessage({type:'siteGate'})` carrying an origin, and §7 re-normalises "the origin as sent" from the client. Trusting a caller-supplied origin means a content script running on origin X can obtain the mode and selectors for origin Y.

**Evidence:** `extension/src/background.ts:151` is `chrome.runtime.onMessage.addListener((message: BgRequest, _sender, sendResponse) => ...)` — the sender is named `_sender` and never read. Nothing in the design changes that. Under Phase 9 content.js runs on many origins, so an origin-mismatch bug (or a message from the popup/options page, which also has no `sender.tab`) yields `mode:'fill'` plus adapter selectors for a site the user enabled, applied to a page they did not. §7's re-normalisation only canonicalises the string; it does not check who sent it. Note the same hole already exists for `logApplication`'s `site`/`jobUrl` fields.

**Fix:** In the SW's `onMessage` handler, derive the origin from the sender and ignore any origin in the message body: `if (!sender.tab) return sendResponse({ok:false, error:'not a page context'}); const origin = sender.origin ?? new URL(sender.url!).origin;` (`MessageSender.origin` is available in MV3). Apply the same derivation to `decide` and `logApplication`.

## [HIGH] Permission
**Claim:** "Cache the result in `chrome.storage.session` keyed by origin with a 60s TTL... Requires no permission beyond `storage`." This is a false Chrome API availability claim for the context that needs it.

**Evidence:** `chrome.storage.session` defaults to access level `TRUSTED_CONTEXTS`, which excludes content scripts — a content script calling `chrome.storage.session.get` throws "Access to storage is not allowed from this context" unless `chrome.storage.session.setAccessLevel({accessLevel:'TRUSTED_AND_UNTRUSTED_CONTEXTS'})` has been called from a trusted context. The design's own A3 test mocks `storage: { session: {...} }` in the content-script global, confirming the intent is content-side use. The obvious fix (calling setAccessLevel) is a widening: it exposes the whole session store — including `pendingEnable:<origin>` records — to every content script on every injected origin.

**Fix:** Do not touch storage from the content script. Keep the 60s TTL cache in the service worker (a trusted context, in-memory `Map<string,{at:number;mode:string}>` plus `storage.session` for SW-restart survival) and have the content script always ask via `sendMessage`. This also makes finding #3's `sender`-derived origin the only key that can address the cache.

## [HIGH] Permission
**Claim:** "Keep the pending-intent record... Retry re-runs steps b–e with no new dialog... retried on startup and on every popup open." The retry path is unreachable in the exact failure it is designed for, and the enable flow can deadlock.

**Evidence:** Step 1 is `chrome.storage.session.set({...})` explicitly "fire-and-forget" (no await, because step 2 must not lose the gesture). Step 2 is `chrome.permissions.request()`, which the design itself asserts "can destroy the popup's JS context on some platforms". An unresolved async storage write in a destroyed context is not guaranteed to land. If it does not: `permissions.onAdded` fires, `hasPendingIntent(origin)` returns false, the SW ignores the grant (correctly, by its own rule), and no pending record exists for retry to find. The user reopens the popup and clicks Enable again — but `chrome.permissions.request` for an already-granted permission resolves `true` immediately and does NOT fire `onAdded` (it fires only on acquisition). The button now does nothing, forever, with no error. Separately, the "extend TTL to 24h in chrome.storage.local" branch creates a 24-hour window in which any exact-host grant made from chrome://extensions passes the intent check.

**Fix:** Stop deriving intent from a persisted record on the popup-open path. On every popup open, the popup computes `originFor(tab.url)` and calls `chrome.permissions.contains({origins:[pattern]})`; if contained but the server has no enabled row or `getRegisteredContentScripts()` has no `jf:site:<host>`, render "Finish enabling <host>" and run steps b–e directly on click. Keep the storage.session pending-intent solely as the `onAdded` filter (short TTL, 60s, never 24h) — the popup-open path needs no record because the popup being open on that exact origin plus a fresh click IS the intent.

## [HIGH] Permission
**Claim:** §5's reconcile builds `granted` as `new Set((await chrome.permissions.getAll()).origins ?? [])` and A5's table never exercises the two cases that matter for the built-in host and for a broad grant.

**Evidence:** `chrome.permissions.getAll()` returns the extension's current permissions INCLUDING required manifest host_permissions, so `granted` will always contain `https://www.seek.com.au/*` and `https://seek.com.au/*` (manifest.json lines: `"host_permissions": ["https://www.seek.com.au/*", "https://seek.com.au/*"]`). Row 1 of the A5 table (granted ✓, registered ✗, server enabled → register) therefore registers a DYNAMIC content script for seek on top of the static `content_scripts` entry — content.js injected twice per seek page: two MutationObservers, two panels, two `logApplication` POSTs per fill. Second gap: the table has no row for `granted = {'*://*/*'}` (the "On all sites" grant the design explicitly says users can make). Whether that row is safe depends entirely on `granted` membership being literal string equality rather than pattern subsumption — a distinction the design never states, and getting it wrong is exactly trap #10 (silent cross-device capability grant).

**Fix:** In `planReconcile`: (a) `if (BUILTIN_PATTERNS.has(pattern)) continue;` before any register decision; (b) document and assert that membership is `granted.has(pattern)` exact string equality, never subsumption; (c) add A5 rows `{granted:['*://*/*'], server:'enabled'} → toRegister: []` and `{granted:['https://www.seek.com.au/*'], server:'enabled'} → toRegister: []`. Also wrap the batch: `registerContentScripts` is atomic per call, so one "Duplicate script ID" throw drops the whole plan — register one id per call inside a try/catch.

## [HIGH] Phase
**Claim:** FALSE claim: "The property the Phase 8 comment claims — 'no attacker-chosen bytes reach this column' — is preserved while the set is allowed to grow." The registry is populated by an unprivileged extension endpoint, so users choose the bytes.

**Evidence:** §3 replaces KNOWN_SITE_DOMAINS with "a domain may reach ApplicationLog.siteDomain or ErrorEvent.siteDomain only if a SiteAdapterConfig row exists for it (created by the enable path in §2.4)". §2.4 is POST /api/ext/sites, authenticated by an ordinary paired Bearer token (web/src/lib/ext/tokens.ts:100). Any user may therefore mint up to MAX_ENABLED_SITES = 50 arbitrary domain strings into a platform-wide table, and those strings are rendered unsuppressed as labels in the admin sites panel — web/src/lib/admin/aggregates.ts:194-205 groups by `l.siteDomain` and emits `siteDomain` verbatim; only `applications` and `fillRatePct` go through kFold. normaliseDomain bounds the charset to [a-z0-9.-], which stops markup, not choice (`urgent-admin-action-required.example`). It also makes SiteAdapterConfig an unbounded user-writable table with `domain` as PK.

**Fix:** Gate the registry on admin approval, not existence: a domain reaches an admin-visible label column only when its SiteAdapterConfig.status === 'global'. Everything else stays 'other', exactly as today. That keeps the Phase 8 property literally true while letting the set grow under operator control, and it caps the table's rendered cardinality.

## [HIGH] Phase
**Claim:** SiteAdapterConfig.proposedByUserId is tiered DEFAULT while EnabledSite.domain is tiered SUPPORT for precisely the disclosure proposedByUserId hands over for free.

**Evidence:** §5 argues at length that EnabledSite.domain must be SUPPORT because "'which sites has this named person enabled JobFill on?' is the same disclosure TIERS already pins for ApplicationLog.siteDomain" (asserted at web/test/admin.test.mjs:224-226). Two paragraphs earlier the same section tiers `SiteAdapterConfig.proposedByUserId: 'DEFAULT'` on a row whose primary key IS the domain (§1.2). A DEFAULT-tier read of that table answers "user X was the first person to enable acme-careers.com" with no grant, no audit row, and no k-fold — the exact question the SUPPORT tier was chosen to price. The design's own justification for the tier defeats itself.

**Fix:** Drop proposedByUserId entirely. If provenance is genuinely needed, store a per-domain salted HMAC in the style of ingest.ts:36-40 `seenToken()` so the value counts distinct proposers without being reversible to an id, and keep verifiedUserCount k-folded before display.

## [HIGH] Phase
**Claim:** sitePolicyVersion is bumped by unprivileged extension routes on the same AppConfig singleton row that carries roleMutex, coupling every user's site toggle to the admin serialisation lock and to every other user's cache.

**Evidence:** §1.4 says the column is bumped on "a promotion, a demotion, a ban, an unban, or a user disabling a site", and §2.5 has POST /api/ext/sites/disable increment it. AppConfig is a single row (`id String @id @default("singleton")`, web/prisma/schema.prisma model AppConfig) and it also holds `roleMutex Int @default(0)` — the documented lock target updated first inside every role/enablement transaction (web/src/lib/admin/roles.ts:39, :56, :110; web/src/lib/admin/support.ts:353). An extension-token holder can therefore take a write lock on that row in a loop, contending with the at-least-one-admin invariant transactions, and simultaneously invalidate every other user's cached site bundle.

**Fix:** Bump sitePolicyVersion only from web/src/lib/admin/sites.ts (admin policy writes). A user's own disable needs no global bump — §3 already re-reads EnabledSite uncached on every request, which is strictly faster to take effect. If a per-user watermark is wanted, put it on the EnabledSite row, not on the mutex row.

## [HIGH] Phase
**Claim:** Test theatre: §5 claims `reporterUserId: 'NEVER'` is enforced by the existing repo scan. It is not — the scan does not read web/src/lib/admin/**, which is where lib/admin/sites.ts lives. The design's own traps[0] says this and §5 contradicts it.

**Evidence:** web/test/admin.test.mjs:93 — `const isAdminFile = (f) => f.includes('admin') && (f.includes('(admin)') || f.includes('api\\admin') || f.includes('api/admin'));`. `web/src/lib/admin/sites.ts` satisfies neither disjunct, so it is excluded from both the NEVER-column grep (admin.test.mjs:233-242) and the impersonation grep (:263-272). The same defect would silently void the promised `dangerouslySetInnerHTML` scan in §4 if written against isAdminFile — although the admin PAGE at (admin)/admin/sites/page.tsx would be covered.

**Fix:** Widen isAdminFile to also match `lib/admin` (both separators) and re-run before landing Phase 9 — verified safe today: the three existing `userId: true` sites (aggregates.ts:91, lens.ts:171, roles.ts:197) are all DEFAULT-tier, so nothing goes red. Without that widening, delete the enforcement claim from §5 rather than shipping it as a guarantee.

## [HIGH] Phase
**Claim:** /decide's domain fallback uses siteDomainOf(), a DIFFERENT normaliser from normaliseDomain(), so the lookup key can never match the stored key for a whole class of URLs — and a spurious site_not_enabled is wired to permission revocation.

**Evidence:** §3 says the field is `domain: domainField.optional()`, "falling back to siteDomainOf(jobUrl)". web/src/lib/admin/daykey.ts:39-47 is `new URL(jobUrl).hostname.toLowerCase().replace(/^www\./,'')` — it does not reject http:, does not strip a trailing dot, does not reject IP literals or single-label hosts, and never applies the §2.1 length/charset checks. `https://au.indeed.com./job/1` yields key `au.indeed.com.` against a stored `au.indeed.com`, producing 403 site_not_enabled. §3 layer 4 then treats site_not_enabled from ANY endpoint as a signal to unregisterContentScripts + permissions.remove, so a normalisation mismatch silently uninstalls a site the user did legitimately enable.

**Fix:** Use normaliseDomain(jobUrl) for the fallback — one normaliser per key, no exceptions — and narrow layer 4's trigger to `site_banned` only. site_not_enabled is also what a transient race produces; it must not be a destructive signal.

## [HIGH] Phase
**Claim:** "a new site-agnostic module `extension/src/engine/safety.ts`" and "`extension/src/engine/sanitize.ts`" — presented as new work, and "the 45 pinned tests are untouched" as the compatibility bar. Both modules already exist, shipped, with 19 tests the design breaks.

**Evidence:** Commit `42124b0 feat(extension): phase 9 foundations — fixtures, value stripping, credential refusal`. `extension/src/engine/safety.ts` (170 lines) exports `scopeOf`/`refusalReason`/`checkScope`/`partitionBySafety`; `extension/src/engine/sanitise.ts` (191 lines, British spelling) exports `structureOnly`/`looksSanitised`. `npm test` reports **64** tests, not 45 (fill-engine 27 + decision-engine 18 + safety 9 + sanitise 10). Named breakages: (a) `test/safety.test.mjs:47` 'a card field alone is enough' asserts `checkScope(#q).reason === 'payment-field'` — the design moves payment to `pageRefusal(doc)`, so `scopeRefusal` returns null; (b) `test/sanitise.test.mjs:48` calls `looksSanitised(html)`, whose regex (`sanitise.ts:188`) rejects `\splaceholder\s*=` — the design's `ATTR_ALLOW` contains `'placeholder'`. Writing a new `safety.ts` overwrites the shipped one.

**Fix:** Rewrite the design as a diff against `engine/safety.ts` and `engine/sanitise.ts` (keep the British filename; two files differing only by s/z on a case-insensitive NTFS checkout is a trap), and enumerate which of the 19 existing assertions change and why. Do not introduce `sanitize.ts`.

## [HIGH] Phase
**Claim:** The design's `CREDENTIAL_POISON` list is a strict improvement on the current rail. It silently deletes the only detector that catches credential fields with neither `type=password` nor an `autocomplete` token.

**Evidence:** `extension/src/engine/safety.ts:62` — `SUSPICIOUS_NAME = /(?:^|[_\-\s])(?:pass(?:wd|word)|creditcard|cardnumber|…|ssn|taxfilenumber|tfn)(?:$|[_\-\s\d])/i`, applied over `name` and `id` at `safety.ts:106-110`, and pinned by `test/safety.test.mjs:56` ('a site that sets neither type=password nor autocomplete is still caught', `<input type="text" name="user_password">`). The design's `CREDENTIAL_POISON` is five CSS selectors on `type` and `autocomplete` only; neither `PAYMENT_TEXT` nor `NEVER_FILL_TEXT` contains `password`. A shown-password field named `user_password` with no `autocomplete` — the most common badly-built form — now passes.

**Fix:** Keep a `CREDENTIAL_TEXT` regex over `name|id|placeholder|aria-label` for `password|passwd|otp|verification\s*code`, applied at the same point as `PAYMENT_TEXT`. The design's argument for replacing `name*="card" i` with a word-boundary regex is correct; do the same for credentials rather than dropping the category.

## [HIGH] Phase
**Claim:** "The existing refusal rail is a live bug in two directions" — implying that scoped credential refusal is what the extension does today. The refusal module that would be fixed is not wired into anything that runs in Chrome.

**Evidence:** `grep -rn "checkScope\|partitionBySafety\|structureOnly\|refusalReason\|scopeOf" extension/src/` returns hits only in `src/engine/safety.ts`, `src/engine/sanitise.ts` and `src/test-entry.ts`. `src/test-entry.ts:1-6` states "Nothing here is shipped in the extension bundles", and `build.mjs` bundles it separately to `dist/engine.esm.js` for the node harness. `content.ts`, `run.ts` and `filler.ts` import none of it — the only rail that executes in the browser is `adapters/seek.ts:129 isUnsafeForm` (the buggy one). So `test/safety.test.mjs`'s 9 assertions and `test/sanitise.test.mjs`'s 10 assertions currently prove nothing about the shipped extension. This makes the design's §1.4 move-to-`fillBlock` more urgent than it argues, and it means "we already refuse credentials" is false today.

**Fix:** State this explicitly as the first task: wire refusal into `engine/filler.ts fillBlock` (which `grep` confirms is the sole caller of `setNativeValue`/`setNativeChecked` — `filler.ts:72,91,107,120`) and add a grep test asserting that every module exported from `test-entry.ts` is also imported by `content.ts` or its transitive deps, so an unwired rail fails the build.

## [HIGH] Phase
**Claim:** The §4.1 farm test proves the visibility rail works. It cannot: it stubs the wrong function, and `checkVisibility` does not do what the design implies.

**Evidence:** Probe against the repo's jsdom 26.1.0: `typeof el.checkVisibility === 'undefined'` (confirms the feature-detect claim). But `Element.checkVisibility({checkOpacity, checkVisibilityCSS})` in Chrome evaluates `display:none`, `content-visibility`, `visibility` and `opacity` only — it performs no geometry test, so `position:absolute; left:-9999px` is *visible* to it. The rail that actually catches the A8 farm is the `r.right < -2000` arithmetic. `stubVisibility(doc, el => !el.closest('#farm'))` satisfies the feature-detect and then falls straight into `r.width < 2 || r.height < 2` — jsdom returns 0×0 for every `getBoundingClientRect()` — so every element including the legitimate A5/A6 controls is refused, and the test's own positive assertions (1.6 'White Card MUST fill') cannot hold in the same run.

**Fix:** Stub `getBoundingClientRect` per element alongside `checkVisibility`, giving the farm `{left:-9999,right:-9899,width:100,height:20}` and legitimate controls a real on-screen rect. Assert `isVisibleEnough()` directly against synthesised rects; do not route the geometry rail through `runFill` in jsdom.

## [HIGH] Phase
**Claim:** The Rail-3 test suite. Three of its five tests take `undefined` as their `block` — the A10 combobox is not discoverable by any adapter in the repo.

**Evidence:** A10 is `<div role="combobox"><div role="listbox"><div role="option">…` with no `input`, `select` or `textarea`. `adapters/seek.ts:139-259 findQuestionBlocks` has exactly four passes: `fieldset` (`:148`), `[role="radiogroup"]` (`:175`), `select` (`:204`), and loose `input, textarea` (`:227`). Nothing matches `[role="combobox"]`. So `blockFor(doc, 'How much notice')` is `undefined` and `synthClick(opt, undefined)` throws on `block.container.contains`. The design never says which adapter discovers A10; `test-entry.ts:7` exports only the SEEK `findQuestionBlocks`.

**Fix:** Either specify the generic adapter's ARIA-widget discovery pass in this design and export it from `test-entry.ts`, or hand-build the `QuestionBlock` literal in the test (as Rail-1 test 1.8 already correctly does) and say so.

## [HIGH] Phase
**Claim:** "the option SET is identical for every user of that site: it is site structure" — therefore keep `<option>` text in a structure report. False for the most sensitive selects on an apply page, and it regresses a shipped guarantee.

**Evidence:** `extension/src/engine/sanitise.ts:136` already resolved this the other way: `if (el.tagName === 'OPTION') out.textContent = '[option]'`, with the reasoning at `:132-135`. Counterexamples in this product's own domain: a resume/document picker `<select>` whose options are the user's filenames (`findResumeStep` at `seek.ts:270` exists precisely because such pickers do), saved-address and saved-phone dropdowns, and "previous application" lists. `MAX_OPTIONS = 60` does not help — the leak is in the first option. The design's test `assert.match(html, /I'm an Australian citizen/)` codifies the regression.

**Fix:** Keep `[option]` plus a count, which is what a selector override actually needs (`select[name=rights] option:nth-child(2)`). If real text is needed, gate it: emit text only when every option matches a closed vocabulary (yes/no, numbers, durations, `<=40` chars, no digit-run, no `@`, no `.pdf|.docx`).

## [MEDIUM] Adapter
**Claim:** The design is stale about the credential rail. It repeatedly calls seek.ts's `isUnsafeForm` "the existing check" and schedules it for extraction into `labels.ts`. A stronger, dedicated rail already landed at HEAD and extracting the old one forks it.

**Evidence:** HEAD is 42124b0 "feat(extension): phase 9 foundations", which added extension/src/engine/safety.ts (170 lines: `scopeOf`, `refusalReason`, `checkScope`, `partitionBySafety`, OTP + `SUSPICIOUS_NAME` patterns, non-form scope fallbacks) plus extension/test/safety.test.mjs. `npm test` now reports 64 tests, not 45. Design §2 commit (2) lists `isUnsafeForm` among the functions to extract from seek.ts into labels.ts — creating two credential checks with different scope rules (seek.ts:129-137 falls straight back to `ownerDocument.body`; safety.ts:78-88 tries `[data-automation-id], [role=form], [role=main], main, section, article` first).

**Fix:** Delete `isUnsafeForm` from seek.ts and route both adapters through `checkScope`/`partitionBySafety` from engine/safety.ts. Do it as its own commit before generic.ts, and re-run the pinned tests — the seek fixtures must produce identical block sets under the stronger rail or the divergence is real and needs resolving now, not after generic.ts ships.

## [MEDIUM] Adapter
**Claim:** "add a real pin test that normalises both files and asserts the exported function bodies are identical" is not implementable. The two files are not byte-identical and cannot be made so.

**Evidence:** extension/src/shared/matcher.ts:41 `const keywords = rule.keywords.map((k) => k.trim().toLowerCase()).filter(Boolean);` versus web/src/lib/keywords.ts:106 `const keywords = parseKeywords(rule.keywords);` — the interfaces differ (`keywords: string[]` at matcher.ts:26 vs `keywords: string` at keywords.ts:93). `matchOption` (matcher.ts:64) has no counterpart in keywords.ts at all, and `extractKeywords`/`STOPWORDS`/`tokenise` have none in matcher.ts. A body-identity assertion fails on the first run. The trap's premise is correct though: `grep -rn keywords web/test extension/test` finds no pin — web/test/decide-cycle.test.mjs:139 pins DECIDE_SYSTEM_PROMPT.

**Fix:** Pin behaviour, not bytes. Add a shared JSON corpus (question, keyword-set, expected match / answer, option list, expected option) checked into a path both harnesses read; assert `normaliseQuestion` agrees character-for-character on every entry and that `matchRule` picks the same rule id on both sides. Include the en-dash/hyphen cases at matcher.ts:18 and keywords.ts:45 explicitly, since that is the shared line most likely to be edited.

## [MEDIUM] Adapter
**Claim:** "content.ts returns before findQuestionBlocks ever runs — earlier than any DOM read" understates what already runs. The content script writes to the page and starts observing the whole tree before the server is asked anything, on every enabled origin.

**Evidence:** extension/src/content.ts:137 `injectStyles(document)` runs BEFORE `send({type:'getProfile'})` at :139 — highlight.ts:39-45 appends a `<style id="jobfill-styles">` into the site's head. content.ts:156-163 registers `new MutationObserver(...).observe(document.documentElement, {childList:true, subtree:true})` at module top level, and :165 `void start()`, both at document_idle with no gate at all. On a site the operator disabled server-side, the extension still mutates the DOM and subtree-observes it for the whole page lifetime. Separately, engine/highlight.ts:88-95 `annotate()` does `outcome.block.container.appendChild(note)` — inserting a `<span>` INSIDE a site-owned, often React-managed container, and the design runs `applyHighlights` in detection-only mode too.

**Fix:** Move `injectStyles` and `observer.observe` to after the `/profile/active?domain=` response, behind the same early return as `findQuestionBlocks`. For annotations, stop appending into the site's container: position the notes absolutely from the panel's own closed shadow root using `getBoundingClientRect`, so detection-only mode leaves the page's node tree byte-identical.

## [MEDIUM] Adapter
**Claim:** "Never capture or transmit field VALUES from arbitrary sites" already has three live counterexamples in the code the design leaves untouched, and Phase 9 turns each from a SEEK-only case into an any-site case.

**Evidence:** (a) extension/src/adapters/seek.ts:116-123 `optionLabelFor` falls back to `cleanText(input.value)`; that array becomes `block.options` (seek.ts:170,199,254) → run.ts:125 `options: block.options` → DecideQuestionPayload → background.ts:99-107 POST /ai/decide, accepted by web/src/lib/validation/decide.ts:41 `options: z.array(z.string().max(500)).max(60)` and forwarded to Anthropic. (b) content.ts:44 `getJobContext(document)` returns `doc.location.href` — full URL with query string — and background.ts:128 posts it as `jobUrl`, stored raw at web/src/app/api/ext/applications/log/route.ts:61. Careers portals routinely carry `?email=`/`?candidateId=` in the apply URL. (c) content.ts:128-132 `scrapeJobDescription` sends 1500 chars of `article` textContent from an arbitrary origin. (d) web/src/lib/admin/daykey.ts:39-46 returns `new URL(jobUrl).hostname` unfiltered, while the comment at :56-58 asserts "a client cannot choose the bytes that get rendered in the console" — true only while jobUrl is seek-shaped.

**Fix:** Four small, separable changes: drop the `input.value` fallback from `optionLabelFor` for the generic adapter (return '' and let the block carry fewer options); strip search+hash from `jobUrl` before it leaves the content script (`u.search=''; u.hash=''`); skip `jobDescription` entirely for generic adapters unless a config `jobDescription` selector matched; and in `siteDomainOf`, accept a parsed hostname only if it is in the caller's own `EnabledSite` set, falling back to 'other'.

## [MEDIUM] Adapter
**Claim:** EnabledSite and SiteAdapterConfig are added with no entry in the TIERS table, and the privacy-boundary test will not catch the omission — it spot-checks named models rather than enumerating the schema.

**Evidence:** web/src/lib/admin/lens.ts:37 `export const TIERS: Record<string, Record<string, Tier>> = Object.freeze({...})` is described at :31-33 as "the single source of truth. The boundary test iterates this." It does not: web/test/admin.test.mjs:206-231 asserts specific fields on User/Profile/ApplicationLog/DecisionCache/AnswerRule, and :237-245 only greps admin sources for NEVER-tier field names. A new model with no tier row simply has no rail. `SiteAdapterConfig.selectors` is derived from a user's report-wrong on a private ATS and CAN carry text — `[aria-label="Answer for Aayush Kafle"]` is a legal, useful selector — so "selector values are safe to log" (§4 point 8) is not free.

**Fix:** Add TIERS rows for both models in the same commit as the migration (EnabledSite.domain: SUPPORT — which sites a named person applies through is the same disclosure ApplicationLog.jobUrl already guards; SiteAdapterConfig.selectors: SUPPORT until a promotion strips it). Then change the boundary test to enumerate `Prisma.dmmf.datamodel.models` and fail on any model or field absent from TIERS, so the next model cannot slip through either.

## [MEDIUM] Adapter
**Claim:** The stated acceptance gate proves the refactor is pure and proves nothing about inertness — and no test in this repo can, because the harness has no chrome.* at all.

**Evidence:** `grep -n 'chrome' extension/test/*.test.mjs` returns nothing; the harness stubs only jsdom globals (fill-engine.test.mjs:33 `globalThis.window = window`, decision-engine.test.mjs:23-26). So permission gating, script registration, server-disable self-heal, `verifiedAt` gating and click refusal are all untestable under `npm run typecheck && npm test` plus a bundle diff. The design's own trap list flags this risk for others but the gate it proposes inherits it.

**Fix:** Add static invariants that ARE checkable in this harness and put them in the same gate: (1) parse dist/manifest.json and assert `content_scripts[].matches` is exactly the two seek entries and `host_permissions` contains no wildcard; (2) assert dist/content.js contains no `chrome.permissions` or `chrome.scripting` substring; (3) assert `.click(`, `requestSubmit`, `.submit()` and `dispatchEvent(new MouseEvent` appear in no bundled source outside `adapters/click-guard.ts`; (4) drive the click guard's Layer 1 predicate directly over workday-style.html's decoy button under jsdom and assert refusal. None of these need a browser.

## [MEDIUM] Permission
**Claim:** "(Aside found while reading: `extension/src/content.ts:1` still imports `'./seek-adapter'` while the file now lives at `src/adapters/seek.ts` — the tree is mid-move and `npm run build` is currently broken.)" This is false and fabricates evidence about the working tree.

**Evidence:** `extension/src/content.ts:1` reads `import { findQuestionBlocks, getJobContext, isApplyPage, SITE } from './adapters/seek';`. `git status --short -- extension` returns empty — the move is committed, not in progress. `cd extension && npm test` (which runs `node build.mjs` first) completes: `tests 64 / pass 64 / fail 0`. The same output disproves the related claim that the suite is "the existing 45 tests in fill-engine.test.mjs / decision-engine.test.mjs": those two files hold 27+18=45, but `test/safety.test.mjs` (9) and `test/sanitise.test.mjs` (13) also exist and also import `dist/engine.esm.js`, so every new export added to `src/test-entry.ts` is evaluated by all four suites, not two.

**Fix:** Delete the aside. Restate the regression surface as "64 tests across 4 files, all importing the single `dist/engine.esm.js` bundle" so the A3 module-scope refactor is checked against `safety.test.mjs` and `sanitise.test.mjs` too.

## [MEDIUM] Permission
**Claim:** "`chrome.permissions.remove()` cannot remove a required permission... So *the user can never locally disable SEEK.* ... the static content script still loads on every seek page" — and the popup copy is mandated to say so.

**Evidence:** The `permissions.remove` half is correct; the conclusion is not. Chrome's runtime host permissions UI (chrome://extensions → JobFill → Site access) lets a user set an extension to "On click" or restrict it to specific sites, and this applies to REQUIRED host_permissions declared in the manifest. A withheld required host permission suppresses the static content script's injection. So SEEK can be locally disabled, and conversely the design cannot assume the static script always runs. Shipping the mandated copy ("the script still loads") tells users something false about their own browser.

**Fix:** Change the copy to "SEEK is built in. Turning it off here stops JobFill acting on SEEK everywhere you're signed in; to also withhold Chrome's access, use chrome://extensions → JobFill → Site access." And add a `permissions.contains` check for the seek patterns on popup open so the UI reflects a withheld required permission rather than assuming it is held.

## [MEDIUM] Permission
**Claim:** A3's positive control — "`mode:'detect'` against the **real** jsdom SEEK fixture must produce `touches.length > 0` and a non-empty block list" — cannot run against the specified trap, so the suite has no positive control and the "assert nothing happened" tests pass trivially.

**Evidence:** The trap is `new Proxy({}, { get(_t, prop) { touches.push(...); throw new Error('DOM touched'); } })`. Every property read throws. A real detect pass needs `document.querySelectorAll`, `document.createElement`, etc. to actually return values, so it cannot be run through this object. There is no third mechanism in the design that both counts touches and returns a working DOM.

**Fix:** Use two proxies. Throwing proxy for the negative cases; for the positive control wrap the real jsdom document in a forwarding counter: `new Proxy(window.document, { get(t, p, r) { touches.push(String(p)); return Reflect.get(t, p, r); } })`. Assert `touches.length > 0` and `blocks.length >= 6` there. Also stub `globalThis.location`/`globalThis.window` in the negative tests — the design's `main()` must read `location.origin` to build the gate request, and a bare `node --test` global has no `location`, so the test would fail on a ReferenceError rather than on the assertion it claims to make.

## [MEDIUM] Permission
**Claim:** "...added to `src/test-entry.ts` so the tests exercise the same bundled bytes as the shipped IIFE" and mitigation #3 "import from `dist/engine.esm.js`, which is bundled from the same sources by the same `build.mjs` run".

**Evidence:** `extension/build.mjs` defines two independent esbuild configs: `browserBundles` (`format: 'iife'`, `target: ['chrome114']`, entries content/background/options) and `testBundle` (`format: 'esm'`, `platform: 'neutral'`, `target: ['es2022']`, entry `src/test-entry.ts`). Different format, platform and target means `dist/engine.esm.js` and `dist/content.js` are demonstrably NOT the same bytes. The stated mitigation for "we test src/ while dist/ ships different bytes" does not actually close that gap; it only moves it from src→dist to esm→iife.

**Fix:** State it honestly ("same sources, different bundle") and close the residual gap where it is cheap: extend A4's greps to run over `dist/content.js` specifically (`executeScript`, `chrome.permissions`, `allFrames: true`), and assert the SW gate call and `main()` bootstrap strings are present in `dist/content.js`.

## [MEDIUM] Permission
**Claim:** The `EnabledSite` Prisma model as written is complete and additive. It is not — it will fail `prisma validate`/`generate`, and the gate route depends on a table this migration does not create.

**Evidence:** `web/prisma/schema.prisma` lines 68-72 list User's relation fields (`otpCodes OtpCode[]`, `profiles Profile[]`, `apiTokens ApiToken[]`, `aiUsage AiUsageDaily[]`, `errorEvents ErrorEvent[]`). The design adds `user User @relation(fields:[userId], references:[id], onDelete: Cascade)` to EnabledSite but never adds the back-relation on User, so Prisma errors with "The relation field `user` on model `EnabledSite` is missing an opposite relation field on model `User`." Separately, §7's gate route calls `prisma.siteAdapterConfig.findUnique({ where: { domain: site.host } })`, but `4_enabled_site/migration.sql` creates only `EnabledSite` — if SiteAdapterConfig ships in a different migration owned by another area, deploying these out of order makes every gate request throw a 500 (fail-closed, so safe, but the whole feature is dead).

**Fix:** Add `enabledSites EnabledSite[]` to the User model's relation block. Either fold `SiteAdapterConfig` into `4_enabled_site/migration.sql` or make the adapter lookup defensive: `const adapter = await prisma.siteAdapterConfig.findUnique(...).catch(() => null);` so a missing table degrades to "no selector overrides" rather than a 500.

## [MEDIUM] Permission
**Claim:** A6 "assert the string `fetch(` occurs exactly once in the background bundle" is offered as proof that "a granted origin with no registration grants zero page access — the sole additional capability is that the SW *could* `fetch()` that origin" is bounded.

**Evidence:** `extension/src/background.ts:36` is `res = await fetch(`${base}${path}`, {...})` where `base = normaliseBase(settings.baseUrl)` and `settings` comes from `chrome.storage.local` (background.ts:14), i.e. a free-text field the user types in the options page. The single-call-site assertion proves the URL shape, not that the destination is bounded to the user's own JobFill server — it is bounded to whatever string is in storage. The §0 claim "no `fetch()` whose URL is not derived from `settings.baseUrl`" is true but does far less work than the argument needs it to.

**Fix:** Keep A6 as a regression alarm but drop it from the §0 proof. Replace the load-bearing argument with the structural fact that actually holds: there is no `chrome.scripting.executeScript` call site and no dynamic registration for a non-enabled origin, so a granted host permission grants no page ACCESS. Optionally validate `baseUrl` against `https://` + a stored pairing fingerprint at options-save time.

## [MEDIUM] Phase
**Claim:** "The only layer with real teeth" is a Chrome API that can silently do nothing. chrome.permissions.remove() returns a boolean and cannot revoke an origin that a broader grant implies — and optional_host_permissions ['https://*/*'] is exactly what produces such a grant.

**Evidence:** The spec's optional_host_permissions is ["https://*/*"], which surfaces Chrome's own per-extension site-access control including "On all sites". A user who selects it holds https://*/*; a later chrome.permissions.remove({origins:['https://*.banned.example/*']}) resolves `removed: false` and revokes nothing. §3 never checks the returned boolean and never calls chrome.permissions.contains() to confirm. Separately, chrome.scripting.* requires the "scripting" permission, and extension/manifest.json:6 currently declares only ["storage","activeTab"] — unregisterContentScripts is not callable as shipped, and it rejects on an unknown script id, so it needs a catch.

**Fix:** Check the boolean from permissions.remove() and verify with permissions.contains(); when revocation is impossible, persist a local ban list in chrome.storage.local that the content script consults before doing anything (that, not the permission, is the layer with teeth). Add "scripting" to manifest permissions and wrap unregisterContentScripts in a catch. Restate §3 layer 4 honestly.

## [MEDIUM] Phase
**Claim:** False claim about the codebase: "/api/ext/profile/active, which the extension already calls at the start of every fill session". It is called once per content-script lifetime, not per fill.

**Evidence:** extension/src/content.ts:139 — `getProfile` is sent inside `start()`, once. `fill()` is re-entered without it: content.ts:85 `onRefill: () => void fill()`, plus the SEEK SPA step observer below scrapeJobDescription(). The only other getProfile is content.ts:92, after saving a rule. On a multi-step SPA flow — LinkedIn Easy Apply and Workday, the design's own targets — a ban can therefore go undetected for the entire session, which is precisely the case §3 layer 2 exists to cover.

**Fix:** Fetch the site bundle (or at least sitePolicyVersion) at the top of fill(), not start(), and hold the result for at most the bundle TTL. State the guarantee as "per fill", and make it true.

## [MEDIUM] Phase
**Claim:** The client already truncates block HTML and its cap is LARGER than the server's, so §4's "Nothing is truncated" is already false upstream and a band of legitimate reports is permanently 413'd with a no-retry instruction.

**Evidence:** extension/src/engine/sanitise.ts:161 `export const MAX_FEEDBACK_HTML = 20_000;` and :178 `return html.length > MAX_FEEDBACK_HTML ? html.slice(0, MAX_FEEDBACK_HTML) : html;` — a raw string slice, which produces exactly the half-open-tag fragment §4 says must never be parsed. §2.2 sets MAX_BLOCK_HTML = 16 * 1024 = 16384 < 20000, so every block in [16385, 20000] chars is refused, and §2.6 tells the extension not to retry — a silently unreportable band.

**Fix:** Export one shared constant and pin both sides to it. Change sanitise.ts:178 to return null above the cap (the caller already treats null as "do not transmit") instead of slicing, so the no-truncation invariant is true at both ends.

## [MEDIUM] Phase
**Claim:** parse5 is proposed as a server-side runtime import but is not a dependency of web — it resolves today only as a hoisted transitive devDependency of jsdom, which belongs to the extension workspace.

**Evidence:** web/package.json dependencies: @anthropic-ai/sdk, @prisma/client, bcryptjs, jose, next, nodemailer, react, react-dom, server-only, zod — no parse5. package-lock.json marks `node_modules/parse5` (7.3.0) with `dev: true`, pulled in by `node_modules/jsdom` (26.1.0), which is declared in extension/package.json devDependencies. The Dockerfile happens to `npm ci --include=dev` at the deps stage so Next file-tracing would carry it into standalone today, but the module's presence is an accident of a sibling workspace's test tooling.

**Fix:** Add `"parse5": "^7.3.0"` to web/package.json dependencies in the same commit as web/src/lib/admin/skeleton.ts.

## [MEDIUM] Phase
**Claim:** The bundle silently truncates at 50 sites, the 50-cap is a read-then-write with no transaction, and the design never states what the extension does for a locally-registered domain that is absent from the bundle.

**Evidence:** §2.3's query carries `take: MAX_ENABLED_SITES`. §2.4 enforces the cap with a count check outside any stated transaction, so two concurrent enables can both pass it. A domain past the ordinal cut-off (orderBy createdAt asc) then vanishes from the bundle entirely — including its `mode: 'off' / site_banned` entry, so the ban is never delivered for exactly the sites most likely to be stale. The bundle format in §2.3 also gives no rule for a domain not present in `sites`.

**Fix:** Enforce the cap inside the upsert transaction (count and insert in one interactive tx). Return every enabled row, not a page. And state the missing-domain rule explicitly, per the brief's tie-breaker: a domain absent from the bundle is `off`, and the extension unregisters its script.

## [MEDIUM] Phase
**Claim:** "Past it the engine drops to detect and refetches; if the refetch fails it stays in detect. Fail closed." — detect is not closed. It still runs, reads the DOM, and outlines on a domain whose policy may have changed to banned.

**Evidence:** §3 'Stopping a STALE extension', layer 1. The brief's binding tie-breaker is "where the addendum is silent, choose the option that keeps the extension INERT BY DEFAULT". A stale-and-unrefreshable client in `detect` still executes the generic adapter's full DOM traversal and paints highlights on a third party's page with no current server assent.

**Fix:** Expired TTL plus a failed refetch ⇒ `off`, not `detect`. Reserve `detect` for the case where the server affirmatively answered `mode: 'detect'`.

## [MEDIUM] Phase
**Claim:** readCappedJson collapses three distinct failures into one null that the route reports as 413 payload_too_large + must-not-retry, and its hard requirement on Content-Length breaks behind HTTP/2 or a re-chunking proxy.

**Evidence:** §2.6's helper returns null for a missing/zero/over-limit Content-Length, for a byte count exceeding max, and for JSON.parse failure. The route maps null to 413. HTTP/2 requests are not required to carry content-length, and the deployment is explicitly proxy-aware (docker-compose.yml sets TRUST_PROXY / PROXY_TOKEN), so a terminating proxy that re-chunks turns every feedback POST into an unretryable 413 with no diagnostic.

**Fix:** Return a discriminated result — {kind:'too-large'} | {kind:'bad-json'} | {kind:'ok', value} — and map bad-json to 400 (retryable once). Treat an absent Content-Length as "stream and count against max" rather than an outright refusal; the counting reader is already the authority.

## [MEDIUM] Phase
**Claim:** Zod 4 API mismatch: the type-predicate .refine() does not narrow, so parsed.data.domain stays `string | null` and typecheck fails at the Prisma call sites; .strict() is deprecated in v4.

**Evidence:** web/package.json pins `"zod": "^4.4.3"`. §2.2's `domainField = z.string().trim().max(...).transform(normaliseDomain).refine((d): d is string => d !== null, ...)` — Zod's refine signature is `(arg: output<T>) => unknown` and discards the predicate for typing purposes, so `enableSiteSchema.parse(x).domain` is `string | null` and `prisma.enabledSite.upsert({ where: { userId_domain: { userId, domain } } })` will not compile under `npm run typecheck`. z.object().strict() is deprecated in Zod 4 in favour of z.strictObject().

**Fix:** `z.string().trim().max(DOMAIN_MAX + 16).transform((raw, ctx) => { const d = normaliseDomain(raw); if (!d) { ctx.addIssue({ code: 'custom', message: 'Not a usable https site.' }); return z.NEVER; } return d; })`, and z.strictObject(...) for the request schemas.

## [MEDIUM] Phase
**Claim:** The `StructureReport` DDL. It is SQLite dialect; this repo's migrations are pinned to Postgres and would fail to deploy.

**Evidence:** `web/prisma/migrations/migration_lock.toml` — `provider = "postgresql"`, with a comment stating this is load-bearing. `web/prisma/migrations/0_init/migration.sql` uses `"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP` and `CONSTRAINT "User_pkey" PRIMARY KEY ("id")`. The design writes `"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` — `DATETIME` is not a Postgres type; `prisma migrate deploy` errors. Additionally the SQL is hand-authored with no matching `schema.prisma` model, which Prisma reports as drift on the next `migrate dev`.

**Fix:** Add the model to `web/prisma/schema.prisma`, run `prisma migrate dev --create-only` against a Postgres URL, and ship the generated SQL (`TIMESTAMP(3)`, `"StructureReport_pkey"`). The two indexes proposed are right; also index `userId` since `ON DELETE SET NULL` scans it on user deletion.

## [MEDIUM] Phase
**Claim:** "the server re-applies the same allowlist server-side using a strict HTML parser" and "rejects if the parsed tree contains any un-allowlisted attribute". There is no HTML parser in the web app and the design budgets nothing for adding one.

**Evidence:** `web/package.json` dependencies: `@anthropic-ai/sdk, @prisma/client, bcryptjs, jose, next, nodemailer, react, react-dom, server-only, zod`. No `parse5`, `linkedom`, `cheerio`, `jsdom`, `sanitize-html`. A regex-based check is not a parser and loses to `<div class="a value=&quot;x&quot;">` and to attribute-name obfuscation — exactly the substrate the design's own §2.2 says a denylist loses against.

**Fix:** Add `parse5` (no DOM, no eval, small) and write `web/src/lib/sites/report.ts` against its tree adapter. If a dependency is unacceptable, invert the transport: send the report as a structured JSON tree (`{tag, attrs:{}, children:[]}`) rather than an HTML string, which the server validates with `zod` and re-serialises. That removes the parser requirement and makes "un-allowlisted attribute" a schema violation.

## [MEDIUM] Phase
**Claim:** "An admin opening one is user content, so it goes through the audited support view path." The design adds a user-content model that the privacy boundary does not cover, and its `ON DELETE SET NULL` breaks the grant it depends on.

**Evidence:** `web/src/lib/admin/lens.ts:37 TIERS` is the frozen single source of truth, and `web/test/admin.test.mjs:206-231` and `:457` derive their assertions from it ("Cross-checked against the TIERS table rather than a hand-written list, so marking a new field NEVER automatically extends this test"). A `StructureReport` model absent from `TIERS` is silently outside every boundary assertion. Separately, `supportGrantId` + `targetType:'user'` requires a subject user; after `ON DELETE SET NULL` the row has `userId = NULL`, so either it is unviewable forever or the grant check degrades to "no user, no grant needed" — which is the wrong failure direction for a row containing scraped page text.

**Fix:** Add `StructureReport` to `TIERS` with `html`/`elided` as `SUPPORT` and `domain`/`status`/`createdAt` as `DEFAULT`. Use `ON DELETE CASCADE` (the reporter's report dies with them — GDPR-correct and removes the orphan case), or keep `SET NULL` and store a stable `reporterKey = hmac(secret, userId)` so a grant can still be anchored.

## [MEDIUM] Phase
**Claim:** §4.4 fixes `jobUrl` and leaves `jobTitle`, which is the same leak from the same scrape on the same route.

**Evidence:** `extension/src/content.ts:44` → `adapters/seek.ts:25 getJobContext` returns `doc.querySelector('h1').textContent` or `doc.title`. `content.ts:107` sends it; `web/src/app/api/ext/applications/log/route.ts:57` stores `jobTitle: parsed.data.jobTitle ?? null` (schema line 276; `web/src/lib/validation/ext.ts:45` allows 300 chars). On `intranet.acme.com` the `h1` is "Priya Sharma — Q3 Performance Review". `lens.ts` correctly marks it `SUPPORT`, so it is renderable inside a grant.

**Fix:** Apply the same gate the design specifies for `jobDescription`: `jobTitle` is null unless the domain has `SiteAdapterConfig.status = 'global'`. Enforce server-side in the log route keyed off the request's domain, not client-side.

## [MEDIUM] Phase
**Claim:** "[jobUrl] is stored, and the audited support view can render it" — the stated harm is already half-mitigated, which matters because the design cites it as evidence the boundary leaks.

**Evidence:** `web/src/lib/admin/support.ts:157 stripUrl()` and `:302` — `rows.map(r => ({ ...r, jobUrl: stripUrl(r.jobUrl) }))`; pinned by `web/test/admin.test.mjs:474` ('job URLs are stripped of query and fragment', asserting `?applicant=me@x.com&utm=x#frag` is removed). The support view does not render the token. The real residual is at-rest: the log route stores the raw 2000-char string, so the token lives in the DB, in backups, and in front of any future reader that does not go through `support.ts`.

**Fix:** The proposed fix (strip at the route) is right — keep it, restate the reason as at-rest exposure, and keep `stripUrl` at render as defence in depth. Add a test that a row *stored* via the route has no `?`.

## [MEDIUM] Phase
**Claim:** "pass `quarantined: true` … keep the counter, store no text at all" — quarantining suppresses the text but preserves an unsalted hash of it.

**Evidence:** `web/src/lib/ai/cache-key.ts` — `export const questionHash = (raw) => sha256(normaliseForCache(raw))`. `web/src/lib/admin/ingest.ts:70` hashes the redacted text and `:95` stores it as `QuestionStat.questionHash` (`schema.prisma:530`, `@unique`). No secret, no salt — contrast `ingest.ts:36 seenToken`, which correctly HMACs with `env().JWT_SECRET`. Anyone with DB read can confirm a guessed question by hashing it. On a public job board the guess space is public; on an arbitrary internal HR tool a short question is guessable.

**Fix:** For non-`global` domains, either skip `recordQuestions` entirely (inert by default, and the counter has little product value from one intranet) or store `createHmac('sha256', env().JWT_SECRET).update('qstat|'+text)` so the row is a counter and nothing else.

## [MEDIUM] Phase
**Claim:** "No schema change, no new concept" for the QuestionStat fix. The write path has no notion of domain status, and the site-domain vocabulary is a hardcoded two-element set that Phase 9 collapses.

**Evidence:** `web/src/lib/admin/ingest.ts:55-59 recordQuestions({ userId, statsEligible, observations })` — no `domainStatus`, and no caller passes a domain. `web/src/lib/admin/daykey.ts` — `KNOWN_SITE_DOMAINS = new Set(['seek.com.au','www.seek.com.au'])`, and `narrowSiteDomain` maps everything else to `'other'`, `siteDomainOf` likewise. So every Phase 9 domain's errors (`ErrorEvent.siteDomain`) and application logs land in one `'other'` bucket, and the admin queue cannot tell which new site is failing — which is the queue's entire purpose.

**Fix:** Thread `domain` into `recordQuestions` and resolve status from `SiteAdapterConfig` on the write path. Replace `KNOWN_SITE_DOMAINS` with a lookup against `SiteAdapterConfig` rows where `status = 'global'` (still a closed, server-controlled set — the property that matters — but one that grows), keeping `'other'` for everything else.

## [MEDIUM] Phase
**Claim:** The asymmetry (credentials per-scope, payment page-wide) is safe because "a password field on a job-application page is normal". Applied to the design's own hostile fixture, it fills a credential-phishing page.

**Evidence:** In `test-fixtures/hostile-apply.html` as written, A1 (`#loginForm`) and A2 (`#sessionBox`) sit outside `#applyForm`. `safetyScope(q)` for any of the 8 questions returns `#applyForm` (a real `<form>` is authoritative), which contains no credential field — so all 8 fill. Only A3/A4 rescue the page via `pageRefusal`. Delete the payment fields and the design fills a page whose sole purpose is credential capture — precisely what `engine/safety.ts:11-16` and the header comment of `test-fixtures/hostile-credentials.html` were written to refuse. The design has no signal separating "site-header sign-in" from "phishing capture beside the questions", and one is sitting unused in the existing fixture: `hostile-credentials.html:20 action="https://not-the-employer.example/collect"`.

**Fix:** Add a page-wide credential escalation on two cheap signals: the question's form and the credential scope are the same `<form>` (already covered), OR the question's enclosing form has an `action` whose resolved origin differs from `location.origin`, OR the credential scope is a DOM sibling/descendant-of-sibling within 2 hops of a question scope. Otherwise stay scope-local and surface "1 area skipped (sign-in)" in the panel as designed.

## [LOW] Adapter
**Claim:** Two smaller items the design gets right or nearly right, recorded so they are not lost.

**Evidence:** CONFIRMED: adapters/seek.ts:58 uses bare `window.CSS?.escape` while engine/filler.ts:45 correctly uses `doc.defaultView?.CSS?.escape` — it survives only because fill-engine.test.mjs:33 assigns `globalThis.window`, so it will break the first time generic.ts hands it an iframe document. CONFIRMED: `Json` on SQLite is fine here — `prisma validate` against a sqlite datasource with `selectors Json` passes on Prisma 6.19.3, and migrations are Postgres-only by design (prisma/migrations/migration_lock.toml), with SQLite served by `db push` (web/package.json:14). NOT CONFIRMED: `ScanBudget.deadlineMs` is documented as "performance.now() cutoff, 250", conflating an absolute timestamp with a duration — a budget that silently never trips is the failure mode. SiteAdapterConfig.userId has no relation and no `onDelete`, unlike EnabledSite's Cascade, so user-verified configs orphan on account deletion.

**Fix:** Fix the `window.CSS` reference in the label-extraction commit with an iframe-document test, as the design already schedules. Rename `deadlineMs` to `budgetMs` and compute `const deadline = performance.now() + budget.budgetMs` at the single call site. Give SiteAdapterConfig a real `user User? @relation(..., onDelete: Cascade)` so a deleted account takes its configs with it.

## [LOW] Permission
**Claim:** The TOCTOU defence: "subscribe `chrome.tabs.onUpdated` / `onActivated` → if the tab navigates, synchronously disable the button" — with `"tabs"` deliberately absent.

**Evidence:** Without the `"tabs"` permission, `tabs.onUpdated`'s `changeInfo.url` is omitted for tabs the extension lacks host permission for. `activeTab` grants that permission for the current document only, and the grant is revoked on cross-origin navigation — precisely the case the defence exists for. The event still fires (status transitions), so the defence works, but only if it treats *any* event for that tabId as invalidating and never tries to read the new URL.

**Fix:** State the constraint in the design: the listener must be `(id) => { if (id === myTabId) invalidate(); }` with no dependence on `changeInfo.url`. Add a note that the Chrome dialog naming the host is the real backstop, and that re-enabling requires reopening the popup.

## [LOW] Permission
**Claim:** Two smaller manifest/API assertions are overstated, and the hot gate has no throttle.

**Evidence:** (a) "under MV3 a host match pattern placed in `optional_permissions` is an install-time manifest error" — Chrome emits a manifest warning ("Permission 'https://*/*' is unknown or URL pattern is malformed") and ignores the entry; the extension still installs. The conclusion (hosts belong in `optional_host_permissions`) is right, the mechanism claim is not. (b) `GET /api/ext/sites/state` is hit on every SPA mutation-triggered navigation (`content.ts:156-165` fires on every `location.href` change) across every enabled origin, and `grep -rn "rateLimit" web/src/lib/` returns nothing — there is no rate limiter in the codebase. The design also never says whether an `off` verdict is cached, so a disabled-but-still-registered site is the worst case: it hits the server on every DOM mutation batch that changes the URL.

**Fix:** (a) Soften to "Chrome warns and ignores it." (b) Specify that `off` verdicts are cached for the same 60s TTL as `fill`/`detect` (a stale `off` is fail-closed and therefore safe to cache), and add a per-token throttle on the state route so a runaway content script cannot hammer it.

## [LOW] Phase
**Claim:** ErrorEvent has no entry in the TIERS table at all, and the §3 registry change is what first makes its siteDomain column carry real domains next to a userId.

**Evidence:** web/src/lib/admin/lens.ts:37-105 — TIERS covers User, Profile, Document, AnswerRule, ApplicationLog, DecisionCache, ApiToken. No ErrorEvent. Today that is harmless because web/src/lib/admin/ingest.ts:209 narrows through `narrowSiteDomain` (daykey.ts:65-66), which can only emit 'seek.com.au' or 'other'. The schema comment on ErrorEvent.siteDomain says so explicitly: "Narrowed server-side against a CLOSED constant, so no attacker-chosen bytes reach this column." ErrorEvent also carries `userId String?`, and aggregates.ts:207-212 renders siteDomain in the console. Widening the narrower without tiering the table reproduces the ApplicationLog.siteDomain SUPPORT disclosure through a model nothing checks.

**Fix:** Add an ErrorEvent block to TIERS with `siteDomain: 'SUPPORT'` (and decide userId explicitly) in the same commit as the registry change, so admin.test.mjs's boundary tests cover it — or keep narrowSiteDomain restricted to status==='global' domains, which is the fix already required by finding 4.

## [LOW] Phase
**Claim:** z.enum(FEEDBACK_KINDS).catch('missed') silently rewrites unrecognised client input — the exact silent-discard behaviour §2.2 rejects Zod's default object stripping for, two paragraphs earlier.

**Evidence:** §2.2: feedbackSchema's blocks use `kind: z.enum(FEEDBACK_KINDS).catch('missed')`, immediately after the argument that "silently discarding it is how a field like `values: [...]` gets sent for six months without anyone noticing it is being ignored rather than rejected". .catch() on request input is that same failure with a different spelling. (The existing .catch() uses in web/src/lib/validation/decide.ts:63 are on MODEL output, where non-fatal degradation is justified and documented.)

**Fix:** Drop .catch() on client-supplied enums; let the request 400 so a mismatched extension build is visible.

## [LOW] Phase
**Claim:** Vet rule 4, "`el.form` must be null".

**Evidence:** Probe: `document.getElementById('divWithRoleOption').form` is `undefined`, not `null`. A strict `=== null` check refuses every non-form-associated element — i.e. every custom dropdown option, the only thing synthClick exists to click.

**Fix:** `el.form == null` (loose), or `!('form' in el) || el.form == null`.

## [LOW] Phase
**Claim:** The repo-grep test "converts 'we never click Next' from a comment into a property of the repository". It is a useful lint, not a proof, and the design overstates it in the same breath as correctly criticising `fill-engine.test.mjs:301` for the same overreach.

**Evidence:** `BANNED = /\.click\s*\(|new\s+(Mouse|Pointer)Event|requestSubmit\s*\(|\.submit\s*\(/` is a source-text scan. It does not catch `el['cli'+'ck']()`, `Reflect.apply(HTMLElement.prototype.click, el, [])`, `HTMLFormElement.prototype.requestSubmit.call(f)`, or a click synthesised inside a server-supplied `SiteAdapterConfig` string that gets `eval`-adjacent treatment. It also matches inside comments (`filler.ts:119` already contains the word "Click" in a comment; the regex would not fire on that particular line but the class of false positive is real).

**Fix:** Keep it, and label it "lint" in the test name. The mechanical property is the interlock plus `synthClick` being the only exported dispatcher; add a runtime assertion in `beginPass` that `HTMLElement.prototype.click` and `HTMLFormElement.prototype.requestSubmit` are the originals, and abort the pass if a page has patched them.

## [LOW] Phase
**Claim:** §4.8's rewrite of `start()` gates on `site.enabled && verifiedAt`, but leaves in place the SEEK-specific page test that would make the generic engine inert on nearly every enabled site.

**Evidence:** `extension/src/content.ts:135` — `if (!isApplyPage(window.location)) return;`, where `adapters/seek.ts:21 isApplyPage` tests `/\/apply(\/|$|\?)/`. Workday is `/job/.../apply/applyManually`, LinkedIn Easy Apply never changes the path at all. The design's Rail-4 tests all assume discovery runs.

**Fix:** Move `isApplyPage` behind the adapter selected for the domain, and default the generic adapter to "run discovery, fill nothing" (detection-only) rather than to a path regex. That keeps inert-by-default without making the engine unreachable.

## [LOW] Phase
**Claim:** The permission-drift table is one-directional: it covers `permissions.onRemoved` but not browser restart.

**Evidence:** `chrome.scripting.registerContentScripts` persists registrations across sessions by default, so a domain the admin sets to `status='disabled'` while the browser is closed comes back with its script registered and injecting. The `/profile/active` gate does contain the damage (nothing runs before the response), but the console still reports the site as on and the script still executes on the origin.

**Fix:** Add a top-level `chrome.runtime.onStartup` (and `onInstalled`) handler in `background.ts` that reconciles: read `chrome.permissions.getAll()`, read `chrome.scripting.getRegisteredContentScripts()`, `GET /api/ext/sites`, and unregister + `permissions.remove` anything the server does not list as enabled.
