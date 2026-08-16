import { readFile, writeFile, mkdir, unlink, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { env } from '@/lib/env';
import { StorageNotFound, type Storage, type StoredObject } from './types';

function root(): string {
  return resolve(process.cwd(), env().STORAGE_DIR);
}

/**
 * Resolve a key to an absolute path, refusing anything that escapes the root.
 *
 * Keys are generated server-side today, but this is the last line of defence
 * if a user-influenced value ever reaches it — `../../etc/passwd` and absolute
 * paths both land outside the root and are rejected here.
 */
function safePath(key: string): string {
  if (!key || key.includes('\0')) throw new Error('Invalid storage key.');

  const base = root();
  const target = resolve(base, key);

  if (target !== base && !target.startsWith(base + sep)) {
    throw new Error('Invalid storage key: path traversal blocked.');
  }
  return target;
}

export const localStorageDriver: Storage = {
  name: 'local',

  async put(key: string, body: Buffer, _contentType: string): Promise<void> {
    const target = safePath(key);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, body);
  },

  async get(key: string): Promise<StoredObject> {
    const target = safePath(key);
    try {
      const [body, info] = await Promise.all([readFile(target), stat(target)]);
      return {
        body,
        // The authoritative MIME type lives on the Document row; disk has none.
        contentType: 'application/octet-stream',
        sizeBytes: info.size,
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new StorageNotFound(key);
      throw err;
    }
  },

  async delete(key: string): Promise<void> {
    try {
      await unlink(safePath(key));
    } catch (err) {
      // Already gone is a success for our purposes.
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
  },

  async deletePrefix(prefix: string): Promise<void> {
    await rm(safePath(prefix), { recursive: true, force: true });
  },
};

/** Exposed for the storage smoke test and for `join`-based key building. */
export const storageKey = (...parts: string[]) => parts.join('/');
export { join as joinPath };
