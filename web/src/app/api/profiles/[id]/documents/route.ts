import { fail, ok, serverError } from '@/lib/http';
import { requireUserApi } from '@/lib/auth/session';
import { uploadDocument } from '@/lib/documents/service';
import { MAX_UPLOAD_BYTES } from '@/lib/documents/file-rules';
import { documentKindSchema, documentLabelSchema } from '@/lib/validation/profile';

export const runtime = 'nodejs';

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/profiles/:id/documents — multipart upload of a resume or cover letter. */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const user = await requireUserApi();
    if (!user) return fail(401, 'Please sign in.');

    const { id: profileId } = await params;

    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return fail(400, 'Expected a multipart form upload.');
    }

    const file = form.get('file');
    if (!(file instanceof File)) return fail(400, 'Choose a file to upload.');

    // Cheap pre-check before buffering the whole body.
    if (file.size > MAX_UPLOAD_BYTES) {
      return fail(413, `That file is ${(file.size / 1048576).toFixed(1)} MB. The limit is 5 MB.`);
    }

    const kind = documentKindSchema.safeParse(form.get('kind'));
    if (!kind.success) return fail(400, 'Choose whether this is a resume or a cover letter.');

    const rawLabel = form.get('label');
    const label = documentLabelSchema.safeParse(
      typeof rawLabel === 'string' && rawLabel.trim() ? rawLabel : file.name,
    );
    if (!label.success) return fail(400, label.error.issues[0]?.message ?? 'Invalid label.');

    const result = await uploadDocument({
      userId: user.id,
      profileId,
      kind: kind.data,
      label: label.data,
      file,
    });

    if (!result.ok) return fail(result.status, result.error);
    return ok({ document: result.document }, { status: 201 });
  } catch (err) {
    return serverError('documents.upload', err);
  }
}
