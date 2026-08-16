import { localStorageDriver } from './local-driver';
import type { Storage } from './types';

export { StorageNotFound } from './types';
export type { Storage, StoredObject } from './types';

let cached: Storage | null = null;

/** Only one driver today; selection moves behind an env var when S3 lands. */
export function storage(): Storage {
  if (cached) return cached;
  cached = localStorageDriver;
  return cached;
}

export const documentKey = (profileId: string, documentId: string, ext: string) =>
  `profiles/${profileId}/${documentId}${ext}`;

export const profilePrefix = (profileId: string) => `profiles/${profileId}`;
