# Permission model — human verification checklist

The extension harness is `node build.mjs && node --test test/*.test.mjs`, under
jsdom. **There is no `chrome.*` namespace in it at all** — `grep -n chrome
test/*.test.mjs` returns nothing. Anything asserting Chrome's runtime behaviour
here would be asserting the behaviour of our own mock, which is the archetypal
false pass.

So the claims below are **not** automated. Each one needs a person, a real
Chrome, and thirty seconds. Record the Chrome version and the date; attach a
screenshot for Q5.

Load `extension/dist` as an unpacked extension. Serve the fixtures from a real
https origin, or use the SEEK built-in for the builtin rows.

| # | Question | Expected | Result | Chrome ver | Date |
|---|---|---|---|---|---|
| Q1 | On a site you have NOT enabled, is `content.js` injected at all? | No. `chrome://extensions` → service worker → no injection; page console shows no JobFill log; no outline appears. | | | |
| Q2 | Revoke a host permission in `chrome://extensions` while a tab is open. Does the already-injected script keep running until reload? | Version-dependent, and **designed not to matter**: the server gate is the content script's first statement, and `permissions.onRemoved` unregisters. Record what you observe. | | | |
| Q3 | After Q2, does a reload inject again? | No. | | | |
| Q4 | Does the popup survive `chrome.permissions.request`, or is it destroyed? | Either is fine — the SW `onAdded` path and the popup-open repair path both cover it. Record which happens. | | | |
| Q5 | **Screenshot** the permission dialog for one host. | Names exactly one host, not a wildcard. | | | |
| Q6 | Call disable on a site whose permission came from "On all sites". Does `permissions.remove` return false? | Expected false, and the popup must say so rather than claiming success. | | | |
| Q7 | Restart Chrome. Are per-site registrations still present? | Yes (`persistAcrossSessions: true`), and reconcile must not double-register SEEK. | | | |
| Q8 | Update the extension (bump version, reload). Does reconcile run and converge? | Yes, via `onInstalled`. No duplicate injection on SEEK. | | | |
| Q9 | Enable a site, then disable it. Confirm no `jf:site:<host>` remains in `chrome.scripting.getRegisteredContentScripts()`. | Empty. | | | |
| Q10 | With a site enabled but NOT confirmed, does any network request carry page content? | No. DevTools → Network, filter on the JobFill API origin: no `/decide`, `/draft`, or `/applications/log`. | | | |

## What IS proved mechanically, and where

Do not re-verify these by hand; they run on every `npm test`.

- Content bundle contains no `chrome.permissions` / `chrome.scripting`
  (`test/wiring.test.mjs`). In MV3 those are unavailable to content scripts, so
  their presence would mean a self-heal path that silently throws.
- No source constructs a wildcard host pattern.
- The manifest is pinned by `deepEqual`, including the ABSENCE of `tabs`,
  `web_accessible_resources` and `externally_connectable`.
- `planReconcile` never registers without an exact-host grant — 12 rows,
  including the cross-device row, the "On all sites" row, and the SEEK builtin
  row (`test/reconcile.test.mjs`).
- Host normalisation is identical on both sides, 39 cases, wildcards → null
  (`test/host.test.mjs` and `web/test/host.test.mjs`).
- No synthetic clicks anywhere (CQ-1 banned-identifier scan).

## One honest caveat about the bundles

`dist/engine.esm.js` (what the tests import) and `dist/content.js` (what Chrome
loads) are built from the **same sources** but are **not the same bytes** —
`build.mjs` emits `iife/chrome114` for the content script and
`esm/neutral/es2022` for the test entry. The inertness greps therefore run over
`dist/content.js` specifically, not over the test bundle, so they describe what
Chrome actually loads.
