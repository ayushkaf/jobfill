/** Types for `host.mjs`. Hand-written, like seal-core.d.mts, so the module
 *  stays plain ESM and importable by standalone node scripts. */
export declare function normaliseHost(
  raw: string,
  opts?: { allowSingleLabel?: boolean },
): string | null;
export declare function permissionPatternFor(host: string): string | null;
export declare const BUILTIN_HOSTS: readonly string[];
export declare function isBuiltinHost(host: string): boolean;
