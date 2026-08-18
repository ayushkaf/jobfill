import 'server-only';

/**
 * Per-key sliding-window rate limiting.
 *
 * WHY IN-MEMORY
 *
 * The obvious alternative is a table, which survives restarts and works across
 * instances. It also puts a database write on the unauthenticated path of every
 * login attempt, which is exactly the path an attacker floods — so the mitigation
 * becomes its own amplifier. This deployment runs a single Node process behind
 * one nginx, so a process-local map is the correct trade: no write amplification,
 * no migration, and no new failure mode on the hot path.
 *
 * THE LIMITATION, STATED PLAINLY: counters reset when the process restarts, and
 * two instances would each keep their own. If this is ever scaled horizontally,
 * this module is the thing to replace — not the call sites, which stay the same.
 *
 * WHY IT DOES NOT FALL BACK TO A SHARED BUCKET
 *
 * `ipLimitKey()` returns null when the client IP cannot be trusted. Callers must
 * SKIP the IP dimension in that case rather than lumping every untrusted request
 * into one bucket: a shared bucket lets a single attacker exhaust the limit for
 * everyone at once, converting spoof-resistance into a denial of service.
 */

export interface LimitRule {
  /** Maximum hits allowed inside the window. */
  readonly limit: number;
  /** Window length in milliseconds. */
  readonly windowMs: number;
}

export interface LimitVerdict {
  readonly allowed: boolean;
  /** Seconds until the oldest hit falls out of the window. 0 when allowed. */
  readonly retryAfterSeconds: number;
}

const ALLOWED: LimitVerdict = { allowed: true, retryAfterSeconds: 0 };

/**
 * Bounded so a flood of distinct keys cannot grow the map without limit — that
 * would turn the rate limiter into a memory-exhaustion vector, which is a worse
 * bug than the one it prevents. On overflow the oldest-inserted key is dropped;
 * Map preserves insertion order, so the first key is the least recently created.
 */
const MAX_KEYS = 20_000;

const hits = new Map<string, number[]>();

function prune(times: number[], cutoff: number): number[] {
  // Windows are small and hit counts are single digits, so a filter is cheaper
  // in practice than maintaining a ring buffer.
  return times.filter((t) => t > cutoff);
}

function evictIfNeeded(): void {
  if (hits.size <= MAX_KEYS) return;
  const oldest = hits.keys().next();
  if (!oldest.done) hits.delete(oldest.value);
}

/** Check without recording. Use when a later step decides whether it counts. */
export function peekLimit(key: string, rule: LimitRule): LimitVerdict {
  const now = Date.now();
  const times = prune(hits.get(key) ?? [], now - rule.windowMs);
  if (times.length < rule.limit) return ALLOWED;
  const oldest = times[0] ?? now;
  return {
    allowed: false,
    retryAfterSeconds: Math.max(1, Math.ceil((oldest + rule.windowMs - now) / 1000)),
  };
}

/**
 * Record a hit and report whether it was within the limit.
 *
 * A blocked hit is NOT recorded, so hammering a locked-out key does not keep
 * extending its own lockout — the window drains on schedule regardless.
 */
export function consumeLimit(key: string, rule: LimitRule): LimitVerdict {
  const now = Date.now();
  const times = prune(hits.get(key) ?? [], now - rule.windowMs);

  if (times.length >= rule.limit) {
    hits.set(key, times);
    const oldest = times[0] ?? now;
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((oldest + rule.windowMs - now) / 1000)),
    };
  }

  times.push(now);
  hits.set(key, times);
  evictIfNeeded();
  return ALLOWED;
}

/** Drop a key's history — called when a credential attempt finally succeeds. */
export function clearLimit(key: string): void {
  hits.delete(key);
}

/** Test-only: drop all state between cases. */
export function resetAllLimits(): void {
  hits.clear();
}

/** Unauthenticated auth endpoints, per trusted client IP. */
export const AUTH_IP_RULE: LimitRule = { limit: 20, windowMs: 10 * 60 * 1000 };

/**
 * Failed password attempts per account.
 *
 * Keyed on the account rather than the IP because the IP dimension is
 * unavailable unless the app runs behind the trusted proxy, and a credential
 * oracle is worth closing either way. Only FAILURES are counted, so a person
 * logging in normally never approaches it.
 */
export const LOGIN_FAIL_RULE: LimitRule = { limit: 8, windowMs: 15 * 60 * 1000 };
