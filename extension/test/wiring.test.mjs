import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const ext = join(here, '..');
const src = join(ext, 'src');
const src_ = src;

/**
 * WIRING TESTS — the antidote to test theatre.
 *
 * Phase 9 shipped a credential rail and a value stripper with 19 passing tests,
 * and neither module was imported by anything that runs in Chrome. Every
 * assertion was true and the shipped extension had no rail at all.
 *
 * These tests assert reachability from the REAL entry points, and presence in
 * the BUILT bundle. A future refactor that unhooks a rail fails here rather
 * than passing quietly.
 */

/** Follow relative imports from an entry, returning every reachable src file. */
function importGraph(entryRel) {
  const seen = new Set();
  const stack = [resolve(src, entryRel)];
  while (stack.length) {
    const file = stack.pop();
    const candidates = [file, `${file}.ts`, join(file, 'index.ts')];
    const real = candidates.find((c) => existsSync(c) && statSync(c).isFile());
    if (!real || seen.has(real)) continue;
    seen.add(real);
    const code = readFileSync(real, 'utf8');
    for (const m of code.matchAll(/from\s+'(\.[^']+)'/g)) {
      stack.push(resolve(dirname(real), m[1]));
    }
  }
  return seen;
}

const stripComments = (src_) =>
  src_.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const contentGraph = importGraph('content.ts');
const rel = (f) => f.replace(src, '').split('\\').join('/');

describe('the shipped content script actually reaches the safety rails', () => {
  test('content.ts transitively imports engine/safety.ts', () => {
    const hit = [...contentGraph].some((f) => f.endsWith(join('engine', 'safety.ts')));
    assert.ok(
      hit,
      'engine/safety.ts is NOT reachable from content.ts — the credential rail is dead code.\n' +
        `reachable: ${[...contentGraph].map(rel).join(', ')}`,
    );
  });

  test('the built content bundle contains the refusal logic, not just the source tree', () => {
    const bundle = join(ext, 'dist', 'content.js');
    assert.ok(existsSync(bundle), 'dist/content.js missing — run npm run build');
    const code = readFileSync(bundle, 'utf8');
    // A distinctive string from safety.ts. If the rail is tree-shaken away or
    // stubbed, this disappears.
    assert.match(
      code,
      /a real job application never needs one/,
      'the shipped bundle does not contain the credential-refusal message',
    );
  });

  test('the adapter delegates to the shared rail rather than keeping its own copy', () => {
    const raw = readFileSync(join(src, 'adapters', 'seek.ts'), 'utf8');
    assert.match(raw, /checkScope/, 'seek adapter no longer uses the shared rail');
    // Strip comments first: the file documents the old broken selector by
    // quoting it, and a raw grep matches that prose and reports the bug it is
    // explaining. Same false positive that has bitten every scan in this repo.
    const seek = stripComments(raw);
    assert.ok(
      !/input\[autocomplete\*="cc-"\]/.test(seek),
      'the old case-sensitive selector is back in the adapter',
    );
  });
});

/** Every .ts under src/, for the repo scans below. */
function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const f = join(dir, e);
    if (statSync(f).isDirectory()) walk(f, out);
    else if (f.endsWith('.ts')) out.push(f);
  }
  return out;
}
const ALL = walk(src);

describe('CQ-1: there are no synthetic clicks anywhere, and never will be', () => {
  // See docs/PHASE-9-PLAN.md "CLOSED QUESTIONS". The addendum asks for
  // click-to-open dropdowns; that instruction is overruled and this is what
  // makes the decision structural rather than a note somebody can miss.
  const FORBIDDEN = [
    [/\.click\s*\(/, '.click()'],
    [/new\s+MouseEvent/, 'new MouseEvent'],
    [/new\s+PointerEvent/, 'new PointerEvent'],
    [/new\s+KeyboardEvent/, 'new KeyboardEvent'],
    [/requestSubmit\s*\(/, 'requestSubmit()'],
    [/\.submit\s*\(\s*\)/, 'form.submit()'],
  ];

  test('no source file synthesises a click, a key, or a submit', () => {
    const offenders = [];
    for (const f of ALL) {
      const code = stripComments(readFileSync(f, 'utf8'));
      for (const [re, label] of FORBIDDEN) {
        if (re.test(code)) offenders.push(`${rel(f)}: ${label}`);
      }
    }
    assert.deepEqual(
      offenders,
      [],
      'JobFill must never act on a page. See CQ-1 in docs/PHASE-9-PLAN.md before changing this.',
    );
  });

  test("fillBlock's contract is synchronous", () => {
    // An async fillBlock would return a Promise into runFill's synchronous
    // map, so every non-native block would report `.ok === undefined` and be
    // silently mislabelled while writes landed out of order.
    const filler = readFileSync(join(src, 'engine', 'filler.ts'), 'utf8');
    assert.ok(
      !/export\s+async\s+function\s+fillBlock/.test(filler),
      'fillBlock became async — runFill maps it synchronously; see CQ-1',
    );
    assert.ok(
      !/export\s+function\s+fillBlock[^{]*:\s*Promise</.test(filler),
      'fillBlock now returns a Promise',
    );
  });
});

/**
 * INERTNESS, tested as an attack — to the limit this harness allows.
 *
 * jsdom has no `chrome.*` namespace, so "the content script does not run on a
 * non-enabled origin" cannot be demonstrated here; that requires a real
 * browser and is on the human-verification checklist. What CAN be proved
 * mechanically is the property that makes the runtime behaviour possible:
 * the content script has no way to grant itself anything.
 */
describe('the content script cannot acquire or extend its own reach', () => {
  const contentBundle = () => readFileSync(join(ext, 'dist', 'content.js'), 'utf8');

  test('dist/content.js contains no chrome.permissions or chrome.scripting call', () => {
    // MV3 content scripts get chrome.i18n/storage/dom/runtime and part of
    // chrome.extension — nothing else. Any such call is dead code that throws
    // TypeError, so its presence means someone wrote a self-heal path that
    // silently never runs.
    const code = contentBundle();
    for (const forbidden of ['chrome.permissions', 'chrome.scripting']) {
      assert.ok(
        !code.includes(forbidden),
        `${forbidden} appears in the content bundle — a content script cannot call it`,
      );
    }
  });

  test('only the popup and the service worker touch those APIs', () => {
    const offenders = [];
    for (const f of ALL) {
      const n = rel(f);
      if (n.startsWith('/popup/') || n.startsWith('/sites/') || n === '/background.ts') continue;
      const code = stripComments(readFileSync(f, 'utf8'));
      if (/chrome\.(permissions|scripting)\b/.test(code)) offenders.push(n);
    }
    assert.deepEqual(offenders, [], 'permission/scripting APIs escaped their modules');
  });

  test('no source constructs a wildcard host pattern', () => {
    // One consent, one host. A wildcard pattern anywhere would turn a single
    // grant into every tenant of a shared ATS.
    const offenders = [];
    for (const f of ALL) {
      const code = stripComments(readFileSync(f, 'utf8'));
      // Match a literal wildcard inside an https pattern, e.g. https://*.x/ or https://*/
      if (/https:\/\/\*/.test(code)) offenders.push(rel(f));
    }
    assert.deepEqual(offenders, [], 'a wildcard host pattern is constructed in source');
  });

  test('the manifest keeps SEEK as the only built-in match', () => {
    const m = JSON.parse(readFileSync(join(ext, 'manifest.json'), 'utf8'));
    assert.deepEqual(m.host_permissions, [
      'https://www.seek.com.au/*',
      'https://seek.com.au/*',
    ]);
    assert.deepEqual(m.content_scripts[0].matches, [
      'https://www.seek.com.au/*',
      'https://seek.com.au/*',
    ]);
    // Everything else is OPTIONAL — granted per site, at request time.
    assert.deepEqual(m.optional_host_permissions, ['https://*/*']);
    assert.ok(m.permissions.includes('scripting'), 'scripting is needed to register per-site');
    // "tabs" stays absent: it costs the permanent "Read your browsing history"
    // install warning for one string that activeTab already yields.
    assert.ok(!m.permissions.includes('tabs'), 'tabs would add a scary install-time warning');
    assert.ok(!m.web_accessible_resources, 'would make JobFill fingerprintable by every page');
    assert.ok(!m.externally_connectable, 'would let an XSS on the dashboard drive the worker');
  });
});

describe('the detection-only gate is on the live path, not beside it', () => {
  test('content.ts reaches engine/detect.ts', () => {
    const hit = [...contentGraph].some((f) => f.endsWith(join('engine', 'detect.ts')));
    assert.ok(hit, 'engine/detect.ts is not reachable from content.ts — the gate is dead code');
  });

  test('the gate is the FIRST thing a pass does', () => {
    // Any document read before it could be transmitted by a later call, and
    // "we only read it, we did not send it" is not a defence once the code has
    // already scraped a page nobody consented to.
    const src = readFileSync(join(src_, 'content.ts'), 'utf8');
    const gateAt = src.indexOf("type: 'siteGate'");
    const scrapeAt = src.indexOf('scrapeJobDescription(document)');
    const jobAt = src.indexOf('getJobContext(document)');
    assert.ok(gateAt > 0, 'no siteGate call in content.ts');
    assert.ok(gateAt < jobAt, 'the page is read before the gate is consulted');
    assert.ok(gateAt < scrapeAt, 'the job description is scraped before the gate');
  });

  test('the built bundle carries the gate', () => {
    const code = readFileSync(join(ext, 'dist', 'content.js'), 'utf8');
    assert.match(code, /siteGate/, 'the shipped content script does not consult the gate');
  });
});
