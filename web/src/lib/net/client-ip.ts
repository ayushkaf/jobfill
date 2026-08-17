import 'server-only';

import { timingSafeEqual } from 'node:crypto';
import { env } from '@/lib/env';

/**
 * Deriving a client IP you can actually rely on.
 *
 * WHY NOT X-Forwarded-For
 *
 * Next synthesises it. `base-server.js` does
 * `req.headers['x-forwarded-for'] ??= socket.remoteAddress` — note `??=`, which
 * means a client-supplied XFF is never overwritten, and an absent one is filled
 * in from the socket. So a request sent directly to the Node port with
 * `X-Forwarded-For: 8.8.8.8` arrives looking exactly like a request that came
 * through nginx carrying one hop. Counting hops cannot tell those apart, and
 * "did this actually come through the proxy" is the only question that matters.
 *
 * WHAT THIS DOES INSTEAD
 *
 * nginx sets `X-Real-IP` (which Next never synthesises) and a shared secret
 * header `X-Proxy-Token`. The IP is trusted only when the token matches. An
 * attacker who can reach the app port directly can forge the IP header but not
 * the token, so their request is simply marked untrusted.
 *
 * WHY IT MATTERS: this value feeds rate-limit keys and audit rows. A spoofable
 * IP lets an attacker evade a per-IP limit by rotating the header, and lets
 * them write chosen values into the permanent audit trail.
 */

export type IpVerdict =
  | { trusted: true; ip: string }
  | {
      trusted: false;
      reason: 'proxy_not_trusted' | 'no_proxy_token' | 'header_absent' | 'malformed';
    };

function tokenMatches(supplied: string | null): boolean {
  const expected = env().PROXY_TOKEN;
  if (!expected || !supplied) return false;
  const a = Buffer.from(supplied, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/**
 * Normalise an address.
 *
 * Order matters: unwrap the IPv4-mapped IPv6 form BEFORE any port handling. A
 * naive "strip everything after the last colon" turns `::ffff:127.0.0.1` — the
 * ordinary value on a dual-stack listener — into `::ffff:127.0.0`, which then
 * fails validation and reports a spurious `malformed`.
 */
export function normaliseIp(raw: string): string | null {
  let s = raw.trim();
  if (s.length === 0 || s.length > 64) return null;

  // [2001:db8::1]:443 -> 2001:db8::1
  const bracketed = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(s);
  if (bracketed?.[1]) s = bracketed[1];

  // ::ffff:127.0.0.1 -> 127.0.0.1
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(s);
  if (mapped?.[1]) s = mapped[1];

  // 203.0.113.5:41234 -> 203.0.113.5  (only when it is unambiguously v4:port)
  const v4port = /^(\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}$/.exec(s);
  if (v4port?.[1]) s = v4port[1];

  const v4 = IPV4.exec(s);
  if (v4) {
    return v4.slice(1).every((o) => Number(o) <= 255) ? s : null;
  }
  // Loose IPv6 acceptance: hex groups and colons only. This is a logging and
  // rate-limit key, not a firewall rule.
  if (/^[0-9a-f:]{2,45}$/i.test(s) && s.includes(':')) return s.toLowerCase();
  return null;
}

export function clientIp(h: Headers): IpVerdict {
  if (env().TRUST_PROXY !== 'nginx') return { trusted: false, reason: 'proxy_not_trusted' };
  if (!tokenMatches(h.get('x-proxy-token'))) return { trusted: false, reason: 'no_proxy_token' };

  const raw = h.get('x-real-ip');
  if (!raw) return { trusted: false, reason: 'header_absent' };

  const ip = normaliseIp(raw);
  return ip ? { trusted: true, ip } : { trusted: false, reason: 'malformed' };
}

/**
 * The value to store on an audit row. `null` when it cannot be trusted —
 * deliberately, because a plausible-looking wrong IP in a permanent record is
 * worse than an honest blank.
 */
export function auditIp(h: Headers): string | null {
  const v = clientIp(h);
  return v.trusted ? v.ip : null;
}

/**
 * Rate-limit key, or `null` meaning "this request has no usable IP dimension".
 *
 * `null` must cause the caller to SKIP the IP dimension, never to fall back to
 * a shared bucket: a shared bucket would let one attacker exhaust the limit for
 * every untrusted request at once, turning a spoof-resistance measure into a
 * denial-of-service lever.
 */
export function ipLimitKey(h: Headers): string | null {
  const v = clientIp(h);
  return v.trusted ? `ip:${v.ip}` : null;
}
