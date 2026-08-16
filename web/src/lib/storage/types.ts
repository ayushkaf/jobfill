export interface StoredObject {
  body: Buffer;
  contentType: string;
  sizeBytes: number;
}

/**
 * Object storage seam. The local-disk driver is the only implementation today;
 * an S3-compatible one slots in behind this without touching call sites.
 *
 * `key` is an opaque, driver-owned path like `profiles/<profileId>/<id>.pdf`.
 */
export interface Storage {
  readonly name: string;
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<StoredObject>;
  delete(key: string): Promise<void>;
  /** Best-effort recursive removal, used when a profile is deleted. */
  deletePrefix(prefix: string): Promise<void>;
}

export class StorageNotFound extends Error {
  constructor(key: string) {
    super(`No stored object for key: ${key}`);
    this.name = 'StorageNotFound';
  }
}
