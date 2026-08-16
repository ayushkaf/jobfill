import { NextResponse } from 'next/server';
import { fail, ok, serverError } from '@/lib/http';
import { requireUserApi } from '@/lib/auth/session';
import { deleteDocument, getOwnedDocument } from '@/lib/documents/service';
import { storage, StorageNotFound } from '@/lib/storage';

export const runtime = 'nodejs';

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/documents/:id — stream the file back.
 *
 * Always `attachment`: these are user-supplied files, and rendering them
 * inline would let a crafted document run script in the app's own origin.
 */
export async function GET(_req: Request, { params }: Ctx) {
  try {
    const user = await requireUserApi();
    if (!user) return fail(401, 'Please sign in.');

    const { id } = await params;
    const doc = await getOwnedDocument(user.id, id);
    if (!doc) return fail(404, 'Document not found.');

    let object;
    try {
      object = await storage().get(doc.storagePath);
    } catch (err) {
      if (err instanceof StorageNotFound) return fail(404, 'That file is no longer on disk.');
      throw err;
    }

    // ASCII fallback plus RFC 5987 UTF-8 form, so accented filenames survive.
    const ascii = doc.filename.replace(/[^\x20-\x7e]/g, '_');
    const encoded = encodeURIComponent(doc.filename);

    return new NextResponse(new Uint8Array(object.body), {
      headers: {
        'content-type': doc.mimeType,
        'content-length': String(object.sizeBytes),
        'content-disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`,
        'x-content-type-options': 'nosniff',
        'cache-control': 'private, no-store',
      },
    });
  } catch (err) {
    return serverError('documents.download', err);
  }
}

export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    const user = await requireUserApi();
    if (!user) return fail(401, 'Please sign in.');

    const { id } = await params;
    if (!(await deleteDocument(user.id, id))) return fail(404, 'Document not found.');

    return ok({ ok: true });
  } catch (err) {
    return serverError('documents.delete', err);
  }
}
