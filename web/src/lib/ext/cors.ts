import { NextResponse } from 'next/server';

/**
 * CORS for the `/api/ext/*` surface only.
 *
 * A browser extension's origin is `chrome-extension://<id>`, and the id is not
 * known until the extension is packed, so the origin is reflected rather than
 * listed. That is safe here because:
 *   - only `chrome-extension://` (and the moz equivalent) origins are echoed,
 *     never arbitrary web pages;
 *   - these routes authenticate with a Bearer token, not cookies, and
 *     Allow-Credentials is never set — so a malicious page gains nothing by
 *     being allowed to read a response it cannot authenticate.
 */
const EXTENSION_ORIGIN = /^(chrome-extension|moz-extension):\/\/[a-z0-9-]+$/i;

export function corsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };

  if (origin && EXTENSION_ORIGIN.test(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }

  return headers;
}

export function withCors<T extends NextResponse>(res: T, req: Request): T {
  const headers = corsHeaders(req.headers.get('origin'));
  for (const [key, value] of Object.entries(headers)) res.headers.set(key, value);
  return res;
}

/** Shared OPTIONS handler for every /api/ext route. */
export function preflight(req: Request): NextResponse {
  return new NextResponse(null, {
    status: 204,
    headers: corsHeaders(req.headers.get('origin')),
  });
}

export const extOk = (req: Request, data: object, init?: ResponseInit) =>
  withCors(NextResponse.json(data, init), req);

/**
 * `code` is a stable machine-readable reason the extension can branch on.
 * The human-readable `error` is for logs and UI; a client must never have to
 * string-match prose to decide how to behave.
 */
export const extFail = (req: Request, status: number, error: string, code?: string) =>
  withCors(NextResponse.json(code ? { error, code } : { error }, { status }), req);
