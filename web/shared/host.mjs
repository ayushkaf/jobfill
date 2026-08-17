/**
 * THE host normaliser. One key, no exceptions.
 *
 * Lives in `web/shared/` (not `web/src/`) for the same reason `seal-core.mjs`
 * does: `output: 'standalone'` does not carry `src/` into the container, and
 * this is imported by plain-node scripts as well as by Next. The extension
 * ships its own copy at `extension/src/shared/host.ts`, and the two are pinned
 * by a shared behavioural corpus rather than by byte equality — they are
 * different languages and different module systems, so bytes could never match
 * and pretending otherwise produces a pin nobody trusts.
 *
 * WHY ONE NORMALISER MATTERS
 *
 * The output of this function is a database key. If the extension computes
 * `au.indeed.com.` (trailing dot preserved) and the server stored
 * `au.indeed.com`, the lookup misses, the policy resolves to
 * `site_not_enabled`, and the user's legitimately-enabled site silently stops
 * working. There was exactly such a divergence in the pre-Phase-9 code:
 * `daykey.ts` used its own regex that stripped `www.` and nothing else.
 *
 * WHAT IT DELIBERATELY DOES NOT DO
 *
 * It does NOT strip `www.`. The value is used to build a Chrome permission
 * pattern, and `www.smartrecruiters.com` -> `smartrecruiters.com` would widen
 * one consent into every customer careers portal on that ATS.
 */

/** Hostnames a single consent may never cover. */
const MAX_HOST_LENGTH = 253;

/**
 * @param {string} raw a URL, an origin, or a bare hostname
 * @param {{ allowSingleLabel?: boolean }} [opts] single-label hosts (e.g.
 *   `localhost`) are rejected in production and allowed only for the fixture
 *   harness, which serves from one.
 * @returns {string|null} lowercase punycode hostname, or null if unusable
 */
export function normaliseHost(raw, opts = {}) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 2048) return null;

  let url;
  try {
    // A bare hostname has no scheme; give it one so URL can parse it. Anything
    // that already carries a scheme keeps it, so `http://` is caught below.
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }

  // https ONLY. A permission granted for http is a permission to read traffic
  // an attacker on the path can already rewrite, and the extension would be
  // filling a form whose destination is not authenticated.
  if (url.protocol !== 'https:') return null;

  // URL lowercases and punycodes the hostname for us. It does not strip a
  // trailing dot, which is a distinct DNS name that resolves identically.
  let host = url.hostname.toLowerCase();
  if (host.endsWith('.')) host = host.slice(0, -1);

  if (host.length === 0 || host.length > MAX_HOST_LENGTH) return null;

  // Reject IP literals. An IP is not a site a user can meaningfully consent to,
  // it cannot hold a certificate a user recognises, and `[::1]` style hosts
  // break the permission-pattern construction.
  if (host.startsWith('[') || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return null;

  // Charset: letters, digits, hyphen, dot. URL has already punycoded unicode,
  // so anything left outside this set is malformed.
  if (!/^[a-z0-9.-]+$/.test(host)) return null;

  // No empty labels (`a..b`), no leading/trailing hyphen per label.
  const labels = host.split('.');
  if (labels.some((l) => l.length === 0 || l.length > 63)) return null;
  if (labels.some((l) => l.startsWith('-') || l.endsWith('-'))) return null;

  if (labels.length < 2 && !opts.allowSingleLabel) return null;

  return host;
}

/**
 * The Chrome permission pattern for a host.
 *
 * Exactly one host. There is no code path anywhere in this project that
 * produces `https://*.<domain>/*`, and a test greps for its absence.
 */
export function permissionPatternFor(host) {
  const h = normaliseHost(host, { allowSingleLabel: true });
  if (h === null) return null;
  return `https://${h}/*`;
}

/** Hosts the extension ships with a static content script for. */
export const BUILTIN_HOSTS = Object.freeze(['www.seek.com.au', 'seek.com.au']);

export function isBuiltinHost(host) {
  return BUILTIN_HOSTS.includes(host);
}
