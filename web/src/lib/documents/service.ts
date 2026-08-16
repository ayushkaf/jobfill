import 'server-only';

import { randomUUID } from 'node:crypto';
import { prisma } from '@/lib/db';
import { storage, documentKey } from '@/lib/storage';
import { ownsProfile } from '@/lib/profiles';
import { checkUpload, sanitiseFilename, type DocumentKind } from './file-rules';

export type UploadResult =
  | { ok: true; document: { id: string; label: string; filename: string; kind: string } }
  | { ok: false; status: number; error: string };

export async function uploadDocument(params: {
  userId: string;
  profileId: string;
  kind: DocumentKind;
  label: string;
  file: File;
}): Promise<UploadResult> {
  const { userId, profileId, kind, label, file } = params;

  if (!(await ownsProfile(userId, profileId))) {
    return { ok: false, status: 404, error: 'Profile not found.' };
  }

  const body = Buffer.from(await file.arrayBuffer());
  const filename = sanitiseFilename(file.name);

  const check = checkUpload(filename, file.type, body);
  if (!check.ok) return { ok: false, status: 400, error: check.error };

  const id = randomUUID();
  const key = documentKey(profileId, id, check.ext);

  // Disk first: a stored blob with no DB row is inert, whereas a DB row with no
  // blob would 404 on download.
  await storage().put(key, body, check.mimeType);

  const isFirstOfKind =
    (await prisma.document.count({ where: { profileId, kind } })) === 0;

  const document = await prisma.document.create({
    data: {
      id,
      profileId,
      kind,
      label,
      filename,
      storagePath: key,
      mimeType: check.mimeType,
      sizeBytes: body.length,
      isDefault: isFirstOfKind,
    },
    select: { id: true, label: true, filename: true, kind: true },
  });

  return { ok: true, document };
}

/** Load a document only if it belongs to one of this user's profiles. */
export async function getOwnedDocument(userId: string, documentId: string) {
  return prisma.document.findFirst({
    where: { id: documentId, profile: { userId } },
  });
}

export async function deleteDocument(userId: string, documentId: string): Promise<boolean> {
  const doc = await getOwnedDocument(userId, documentId);
  if (!doc) return false;

  await prisma.document.delete({ where: { id: doc.id } });
  await storage().delete(doc.storagePath);

  // If the default was removed, promote the next document of the same kind.
  if (doc.isDefault) {
    const next = await prisma.document.findFirst({
      where: { profileId: doc.profileId, kind: doc.kind },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    if (next) {
      await prisma.document.update({ where: { id: next.id }, data: { isDefault: true } });
    }
  }

  return true;
}

/** One default per (profile, kind). */
export async function setDefaultDocument(
  userId: string,
  documentId: string,
): Promise<boolean> {
  const doc = await getOwnedDocument(userId, documentId);
  if (!doc) return false;

  await prisma.$transaction([
    prisma.document.updateMany({
      where: { profileId: doc.profileId, kind: doc.kind, isDefault: true },
      data: { isDefault: false },
    }),
    prisma.document.update({ where: { id: doc.id }, data: { isDefault: true } }),
  ]);

  return true;
}
