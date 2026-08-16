import { NextResponse } from 'next/server';
import type { ZodType, infer as ZodInfer } from 'zod';

export type ApiError = { error: string; fields?: Record<string, string> };

export function ok<T extends object>(data: T, init?: ResponseInit) {
  return NextResponse.json(data, init);
}

export function fail(status: number, error: string, fields?: Record<string, string>) {
  const body: ApiError = fields ? { error, fields } : { error };
  return NextResponse.json(body, { status });
}

/**
 * Parse + Zod-validate a JSON request body.
 *
 * Returns a discriminated union rather than throwing so route handlers stay
 * linear and every field error reaches the client in one shape.
 */
export async function readJson<S extends ZodType>(
  req: Request,
  schema: S,
): Promise<{ ok: true; data: ZodInfer<S> } | { ok: false; response: NextResponse }> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return { ok: false, response: fail(400, 'Request body must be valid JSON.') };
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path.join('.') || '_';
      if (!(key in fields)) fields[key] = issue.message;
    }
    return { ok: false, response: fail(400, 'Please check the highlighted fields.', fields) };
  }

  return { ok: true, data: parsed.data };
}

/** Uniform "something went wrong" without leaking internals to the client. */
export function serverError(context: string, err: unknown) {
  console.error(`[jobfill] ${context}:`, err);
  return fail(500, 'Something went wrong. Please try again.');
}
