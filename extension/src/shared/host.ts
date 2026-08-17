/**
 * THE host normaliser (extension copy).
 *
 * The server twin is `web/shared/host.mjs`. Different language, different
 * module system, so they cannot be byte-pinned the way `matcher.ts` was —
 * instead they are pinned by BEHAVIOUR against `test-fixtures/host-corpus.json`,
 * asserted character for character on both sides.
 *
 * WHY ONE NORMALISER MATTERS
 *
 * The output is a database key. If the extension computes `au.indeed.com.`
 * (trailing dot kept) and the server stored `au.indeed.com`, the lookup misses,
 * policy resolves to `site_not_enabled`, and a site the user legitimately
 * enabled silently stops working. Exactly such a divergence existed before
 * Phase 9: `daykey.ts` used its own regex that stripped `www.` and nothing else.
 *
 * WHAT IT DELIBERATELY DOES NOT DO
 *
 * It does NOT strip `www.`. The output builds a Chrome permission pattern, and
 * `www.smartrecruiters.com` -> `smartrecruiters.com` would widen one consent
 * into every customer careers portal hosted on that ATS.
 */

const MAX_HOST_LENGTH = 253;

/**
 * Single-label hosts (e.g. `localhost`) are rejected unless `allowSingleLabel`,
 * which exists only for the fixture harness.
 */
export function normaliseHost(
  raw: string,
  opts: { allowSingleLabel?: boolean } = {},
): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 2048) return null;

  let url: URL;
  try {
    // A bare hostname has no scheme; give it one so URL can parse it. Anything
    // that already carries a scheme keeps it, so `http://` is caught below.
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }

  // https ONLY. A permission granted for http is permission to read traffic an
  // on-path attacker can already rewrite, and the extension would be filling a
  // form whose destination is not authenticated.
  if (url.protocol !== 'https:') return null;

  // URL lowercases and punycodes for us. It does not strip a trailing dot,
  // which is a distinct DNS name that resolves identically.
  let host = url.hostname.toLowerCase();
  if (host.endsWith('.')) host = host.slice(0, -1);

  if (host.length === 0 || host.length > MAX_HOST_LENGTH) return null;

  // Reject IP literals: not a site a user can meaningfully consent to, cannot
  // hold a certificate they would recognise, and `[::1]` breaks the pattern.
  if (host.startsWith('[') || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return null;

  if (!/^[a-z0-9.-]+$/.test(host)) return null;

  const labels = host.split('.');
  if (labels.some((l) => l.length === 0 || l.length > 63)) return null;
  if (labels.some((l) => l.startsWith('-') || l.endsWith('-'))) return null;

  if (labels.length < 2 && !opts.allowSingleLabel) return null;

  return host;
}

/**
 * The Chrome permission pattern for a host.
 *
 * Exactly one host. No code path in this project produces
 * `https://*.<domain>/*`, and a test greps for its absence — one consent must
 * never become every tenant of a shared ATS.
 */
export function permissionPatternFor(host: string): string | null {
  const h = normaliseHost(host, { allowSingleLabel: true });
  if (h === null) return null;
  return `https://${h}/*`;
}

/** Hosts the extension ships a static content script for. */
export const BUILTIN_HOSTS: readonly string[] = Object.freeze([
  'www.seek.com.au',
  'seek.com.au',
]);

export function isBuiltinHost(host: string): boolean {
  return BUILTIN_HOSTS.includes(host);
}
