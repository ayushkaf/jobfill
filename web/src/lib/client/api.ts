'use client';

export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; fields?: Record<string, string> };

/**
 * Thin fetch wrapper that funnels every failure mode — network, non-JSON,
 * validation, 500 — into one shape, so forms never have to try/catch.
 */
export async function sendJson<T = Record<string, unknown>>(
  method: 'POST' | 'PATCH' | 'DELETE',
  url: string,
  body?: unknown,
): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body ?? {}),
      credentials: 'same-origin',
    });
  } catch {
    return { ok: false, error: 'Could not reach the server. Check your connection.' };
  }

  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    /* falls through to the status-based message below */
  }

  const obj = (payload ?? {}) as Record<string, unknown>;

  if (!res.ok) {
    return {
      ok: false,
      error: typeof obj.error === 'string' ? obj.error : `Request failed (${res.status}).`,
      fields: (obj.fields as Record<string, string> | undefined) ?? undefined,
    };
  }

  return { ok: true, data: obj as T };
}

export const postJson = <T = Record<string, unknown>>(url: string, body?: unknown) =>
  sendJson<T>('POST', url, body);

export const patchJson = <T = Record<string, unknown>>(url: string, body?: unknown) =>
  sendJson<T>('PATCH', url, body);

export const deleteJson = <T = Record<string, unknown>>(url: string) =>
  sendJson<T>('DELETE', url);

/**
 * Multipart upload. Deliberately does NOT set content-type — the browser must
 * add its own boundary parameter.
 */
export async function uploadFile<T = Record<string, unknown>>(
  url: string,
  form: FormData,
): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', body: form, credentials: 'same-origin' });
  } catch {
    return { ok: false, error: 'Could not reach the server. Check your connection.' };
  }

  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    /* status-based message below */
  }

  const obj = (payload ?? {}) as Record<string, unknown>;
  if (!res.ok) {
    return {
      ok: false,
      error: typeof obj.error === 'string' ? obj.error : `Upload failed (${res.status}).`,
    };
  }
  return { ok: true, data: obj as T };
}
