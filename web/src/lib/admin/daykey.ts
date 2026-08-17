/**
 * Calendar-day bucketing for every time-series stat.
 *
 * Aggregates group on a stored `dayKey` string rather than filtering on
 * `createdAt`, because a string range is indexable and portable across both
 * engines, and because "today" has to mean the same thing to the writer and the
 * reader even when they run in different processes.
 */

/** "YYYY-MM-DD" in the report timezone. */
export function dayKeyOf(when: Date, timeZone = 'UTC'): string {
  // en-CA formats as YYYY-MM-DD, which sorts lexicographically as a date.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(when);
}

export function daysAgoKey(days: number, timeZone = 'UTC', from = new Date()): string {
  return dayKeyOf(new Date(from.getTime() - days * 86_400_000), timeZone);
}

/** Inclusive list of day keys, oldest first — for zero-filling a sparse series. */
export function dayKeyRange(days: number, timeZone = 'UTC', from = new Date()): string[] {
  const keys: string[] = [];
  for (let i = days - 1; i >= 0; i -= 1) keys.push(daysAgoKey(i, timeZone, from));
  return keys;
}

/**
 * Lowercased registrable host of a job URL, or null.
 *
 * The `site` the extension sends is unvalidated free text and stays
 * SUPPORT-tier; this derived host is the only site identifier an aggregate is
 * allowed to group by.
 */
export function siteDomainOf(jobUrl: string | null | undefined, fallbackSite?: string | null): string | null {
  if (jobUrl) {
    try {
      const host = new URL(jobUrl).hostname.toLowerCase().replace(/^www\./, '');
      if (host) return host;
    } catch {
      /* fall through to the mapped fallback */
    }
  }

  const site = fallbackSite?.trim().toLowerCase();
  if (!site) return null;
  // Only map values we ship ourselves; anything else is 'other' rather than
  // letting client-supplied text become a grouping key.
  return KNOWN_SITE_DOMAINS.has(site) ? site : 'other';
}

/**
 * Closed set. Nothing outside it may reach a column an admin can see, so a
 * client cannot choose the bytes that get rendered in the console.
 */
export const KNOWN_SITE_DOMAINS: ReadonlySet<string> = new Set([
  'seek.com.au',
  'www.seek.com.au',
]);

export const narrowSiteDomain = (raw: string | null | undefined): string =>
  raw && KNOWN_SITE_DOMAINS.has(raw.toLowerCase()) ? raw.toLowerCase().replace(/^www\./, '') : 'other';
