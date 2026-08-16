export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

export const DOCUMENT_KINDS = ['resume', 'coverLetter'] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

type AcceptedType = {
  ext: string;
  mimes: string[];
  /** Leading bytes every file of this type must start with. */
  magic: number[][];
};

/**
 * PDF and Word only. Note that both the filename and the Content-Type come from
 * the client and are trivially forged, so the magic-byte check below is what
 * actually decides — the MIME/extension checks just produce nicer errors.
 */
const ACCEPTED: AcceptedType[] = [
  {
    ext: '.pdf',
    mimes: ['application/pdf'],
    magic: [[0x25, 0x50, 0x44, 0x46]], // %PDF
  },
  {
    ext: '.docx',
    mimes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    magic: [[0x50, 0x4b, 0x03, 0x04], [0x50, 0x4b, 0x05, 0x06]], // ZIP container
  },
  {
    ext: '.doc',
    mimes: ['application/msword'],
    magic: [[0xd0, 0xcf, 0x11, 0xe0]], // OLE compound file
  },
];

export const ACCEPTED_EXTENSIONS = ACCEPTED.map((a) => a.ext);
export const ACCEPT_ATTRIBUTE = ACCEPTED.flatMap((a) => [a.ext, ...a.mimes]).join(',');

export type FileCheck =
  | { ok: true; ext: string; mimeType: string }
  | { ok: false; error: string };

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot === -1 ? '' : filename.slice(dot).toLowerCase();
}

function startsWith(buf: Buffer, magic: number[]): boolean {
  if (buf.length < magic.length) return false;
  return magic.every((byte, i) => buf[i] === byte);
}

export function checkUpload(filename: string, declaredMime: string, body: Buffer): FileCheck {
  if (body.length === 0) return { ok: false, error: 'That file is empty.' };

  if (body.length > MAX_UPLOAD_BYTES) {
    const mb = (body.length / (1024 * 1024)).toFixed(1);
    return { ok: false, error: `That file is ${mb} MB. The limit is 5 MB.` };
  }

  const ext = extensionOf(filename);
  const byExt = ACCEPTED.find((a) => a.ext === ext);
  if (!byExt) {
    return {
      ok: false,
      error: `Only ${ACCEPTED_EXTENSIONS.join(', ')} files are accepted.`,
    };
  }

  const mime = declaredMime.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!byExt.mimes.includes(mime)) {
    return { ok: false, error: `That file's type (${mime || 'unknown'}) does not match its ${ext} extension.` };
  }

  if (!byExt.magic.some((m) => startsWith(body, m))) {
    return { ok: false, error: `That file is not a valid ${ext.slice(1).toUpperCase()} document.` };
  }

  return { ok: true, ext: byExt.ext, mimeType: mime };
}

/** Strip anything that could confuse a Content-Disposition header or a filesystem. */
export function sanitiseFilename(filename: string): string {
  const cleaned = filename
    .replace(/[\r\n"\\]/g, '')
    .replace(/[/\\]/g, '_')
    .trim();
  return (cleaned || 'document').slice(0, 120);
}
