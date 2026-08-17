/**
 * Types for `seal-core.mjs`.
 *
 * Hand-written rather than generated. The module is deliberately plain ESM so
 * that standalone node scripts and the Next bundle share one implementation;
 * adding a build step to produce these would reintroduce exactly the coupling
 * the plain-JS choice exists to avoid.
 */

export type SealMaterialV1 = {
  actorEmail: string;
  action: string;
  targetType: string;
  targetId?: string | null;
  metadata?: string | null;
  createdAtIso: string;
};

export type SealRowLike = {
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string | null;
  metadata: string | null;
  createdAt: Date;
};

export type SealEnvReport = {
  current: string;
  previous: string | null;
  legacyJwt: string | null;
  problems: string[];
  warnings: string[];
};

export declare const SEAL_SEPARATOR: string;
export declare const SEAL_VERSION_V1: number;
export declare const LEGACY_KEY_ID: string;
export declare const KEY_ID_DOMAIN: string;

export declare function keyIdFor(secret: string): string;
export declare function sealMaterialV1(m: SealMaterialV1): string;
export declare function computeSealV1(secret: string, m: SealMaterialV1): string;
export declare function sealMatchesV1(
  secret: string,
  m: SealMaterialV1,
  stored: string | null | undefined,
): boolean;
export declare function rowToMaterial(row: SealRowLike): SealMaterialV1;
export declare function inspectSealEnv(
  src: Record<string, string | undefined>,
  opts?: { production?: boolean },
): SealEnvReport;
