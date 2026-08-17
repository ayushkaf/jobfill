import 'server-only';

import { prisma } from '@/lib/db';
import { auditAppend, AUDIT_ACTIONS, type AuditActor } from '@/lib/admin/audit';

/**
 * THE PRIVACY BOUNDARY.
 *
 * An admin is an OPERATOR, not a reader. They act on accounts and read
 * aggregates; they do not read anyone's resume, saved answers, or profile free
 * text. This module is the only way admin code may read a user-owned row, and
 * the tier assignment below is the whole rule — expressed as frozen Prisma
 * `select` objects rather than as a comment someone has to remember.
 *
 * Three tiers:
 *   DEFAULT — visible in the ordinary console, no ceremony.
 *   SUPPORT — only inside an open, reasoned, time-boxed, audit-logged grant.
 *   NEVER   — no admin path selects it, in any view, ever.
 *
 * NEVER-tier columns are not merely hidden from output: they are absent from
 * every `select` here, so they never enter admin-request memory at all. The
 * derived facts an operator legitimately needs ("is a key configured?", "is
 * there a writing sample?") are materialised at write time on the owning table
 * instead.
 *
 * There is deliberately NO admin path that mints a token, a session, or a
 * password for another user. Impersonation would hand over the entire profile
 * with no grant and no trace, defeating everything in this file.
 */

// ---------------------------------------------------------------------------
// Tier table — the single source of truth. The boundary test iterates this.
// ---------------------------------------------------------------------------

export type Tier = 'DEFAULT' | 'SUPPORT' | 'NEVER';

export const TIERS: Record<string, Record<string, Tier>> = Object.freeze({
  /**
   * host is SUPPORT, not DEFAULT. "Which sites has this named person enabled
   * JobFill on?" is the same disclosure TIERS already prices for
   * ApplicationLog.siteDomain — a list of employers someone is applying to.
   */
  EnabledSite: {
    id: 'DEFAULT', userId: 'DEFAULT', status: 'DEFAULT', verifiedAt: 'DEFAULT',
    verifiedEngine: 'DEFAULT', disabledAt: 'DEFAULT', feedbackDayKey: 'DEFAULT',
    feedbackDayCount: 'DEFAULT', createdAt: 'DEFAULT', updatedAt: 'DEFAULT',
    host: 'SUPPORT',
  },
  /** Admin-authored operator data. No user content, no user identity. */
  SiteAdapterConfig: {
    host: 'DEFAULT', status: 'DEFAULT', overrides: 'DEFAULT', version: 'DEFAULT',
    verifiedUserCount: 'DEFAULT', promotedAt: 'DEFAULT', promotedByEmail: 'DEFAULT',
    disabledReason: 'DEFAULT', disabledByEmail: 'DEFAULT',
    createdAt: 'DEFAULT', updatedAt: 'DEFAULT',
  },
  /**
   * reporterUserId is NEVER. The queue is structural and must stay useful, but
   * "who reported this page" links a named person to a specific employer's
   * application form, which is the EnabledSite.host disclosure by another
   * route. Genuinely enforced now that A2 widened the scan to lib/admin/.
   */
  AdapterFeedback: {
    id: 'DEFAULT', host: 'DEFAULT', kind: 'DEFAULT', skeleton: 'DEFAULT',
    skeletonHash: 'DEFAULT', sanitiserFlags: 'DEFAULT', quarantined: 'DEFAULT',
    occurrences: 'DEFAULT', status: 'DEFAULT', firstSeenAt: 'DEFAULT',
    lastSeenAt: 'DEFAULT',
    reporterUserId: 'NEVER',
  },
  User: {
    id: 'DEFAULT', email: 'DEFAULT', role: 'DEFAULT', emailVerifiedAt: 'DEFAULT',
    disabledAt: 'DEFAULT', disabledReason: 'DEFAULT', disabledByUserId: 'DEFAULT',
    sessionEpoch: 'DEFAULT', lastSeenAt: 'DEFAULT', anthropicKeySetAt: 'DEFAULT',
    statsEligible: 'DEFAULT', announcementSeenVersion: 'DEFAULT',
    createdAt: 'DEFAULT', updatedAt: 'DEFAULT',
    passwordHash: 'NEVER', anthropicKeyEnc: 'NEVER',
  },
  Profile: {
    id: 'DEFAULT', userId: 'DEFAULT', isActive: 'DEFAULT', aiContextVersion: 'DEFAULT',
    writingSampleChars: 'DEFAULT', writingSampleSetAt: 'DEFAULT',
    createdAt: 'DEFAULT', updatedAt: 'DEFAULT',
    // A persona name is user-authored free text: "applying away from current
    // employer" is a realistic string. The console labels profiles by ordinal.
    name: 'SUPPORT', title: 'SUPPORT', firstName: 'SUPPORT', lastName: 'SUPPORT',
    phone: 'SUPPORT', suburb: 'SUPPORT', postcode: 'SUPPORT',
    // Visa status. Arguably the single most damaging field here to have
    // casually browsed by an operator.
    workRights: 'SUPPORT',
    // These ARE screening answers — precisely the "answer texts" the
    // constraint names. Salary especially: an operator has a commercial
    // incentive to look, which is exactly why it must cost an audit row.
    noticePeriod: 'SUPPORT', expectedSalary: 'SUPPORT',
    currentRole: 'SUPPORT', skills: 'SUPPORT', aiNotes: 'SUPPORT',
    writingSample: 'NEVER',
  },
  Document: {
    id: 'DEFAULT', profileId: 'DEFAULT', kind: 'DEFAULT', mimeType: 'DEFAULT',
    sizeBytes: 'DEFAULT', isDefault: 'DEFAULT', fileMissingAt: 'DEFAULT', createdAt: 'DEFAULT',
    label: 'SUPPORT', filename: 'SUPPORT',
    storagePath: 'NEVER',
  },
  AnswerRule: {
    id: 'DEFAULT', profileId: 'DEFAULT', source: 'DEFAULT', timesUsed: 'DEFAULT',
    createdAt: 'DEFAULT', updatedAt: 'DEFAULT',
    // Keywords leak the shape of an answer even without the answer.
    keywords: 'SUPPORT', answer: 'SUPPORT',
  },
  ApplicationLog: {
    id: 'DEFAULT', profileId: 'DEFAULT', userId: 'DEFAULT', dayKey: 'DEFAULT',
    filledCount: 'DEFAULT', reviewCount: 'DEFAULT',
    layer1Count: 'DEFAULT', layer2Count: 'DEFAULT', layer3Count: 'DEFAULT',
    cacheHits: 'DEFAULT', cacheMisses: 'DEFAULT', decideCalls: 'DEFAULT',
    inputTokens: 'DEFAULT', outputTokens: 'DEFAULT',
    cacheReadTokens: 'DEFAULT', cacheCreationTokens: 'DEFAULT',
    estimatedCostMicros: 'DEFAULT', createdAt: 'DEFAULT',
    // "Which jobs did this named person apply to" is the exact disclosure the
    // constraint forbids, so these are aggregate-only — no per-user exception
    // even for `site`.
    site: 'SUPPORT', siteDomain: 'SUPPORT', jobTitle: 'SUPPORT', jobUrl: 'SUPPORT',
  },
  DecisionCache: {
    id: 'DEFAULT', profileId: 'DEFAULT', confidence: 'DEFAULT', sensitivity: 'DEFAULT',
    contextVersion: 'DEFAULT', promptVersion: 'DEFAULT', hits: 'DEFAULT',
    lastUsedAt: 'DEFAULT', expiresAt: 'DEFAULT', createdAt: 'DEFAULT', updatedAt: 'DEFAULT',
    // questionHash is a pseudonymous identifier OF CONTENT, not an opaque join
    // key: a per-user question history (criminal record, disability, visa) is
    // exactly what must not be browsable. Admin code never joins on it.
    questionHash: 'SUPPORT', optionsHash: 'SUPPORT',
    questionText: 'SUPPORT', answer: 'SUPPORT', reason: 'SUPPORT',
  },
  ApiToken: {
    id: 'DEFAULT', userId: 'DEFAULT', lastUsedAt: 'DEFAULT', revokedAt: 'DEFAULT',
    createdAt: 'DEFAULT',
    label: 'SUPPORT',
    tokenHash: 'NEVER',
  },
});

/** Every column an admin path may never select, flattened for the test. */
export const NEVER_FIELDS: ReadonlyArray<[string, string]> = Object.entries(TIERS).flatMap(
  ([model, fields]) =>
    Object.entries(fields)
      .filter(([, tier]) => tier === 'NEVER')
      .map(([field]) => [model, field] as [string, string]),
);

// ---------------------------------------------------------------------------
// Frozen selects — the only shapes admin code can read
// ---------------------------------------------------------------------------

const USER_DEFAULT_SELECT = Object.freeze({
  id: true, email: true, role: true, emailVerifiedAt: true,
  disabledAt: true, disabledReason: true, disabledByUserId: true,
  lastSeenAt: true, anthropicKeySetAt: true, statsEligible: true,
  createdAt: true, updatedAt: true,
} as const);

export type AdminUserRow = {
  id: string;
  email: string;
  role: string;
  emailVerifiedAt: Date | null;
  disabledAt: Date | null;
  disabledReason: string | null;
  lastSeenAt: Date | null;
  hasAnthropicKey: boolean;
  createdAt: Date;
  counts: { profiles: number; documents: number; answerRules: number; applications: number; tokens: number };
};

/** Band a length rather than reporting it: an exact count confirms a guess at
 *  the text and reveals every edit. */
export type Band = 'empty' | 'short' | 'ok';
export const bandOf = (chars: number): Band => (chars === 0 ? 'empty' : chars < 120 ? 'short' : 'ok');

// ---------------------------------------------------------------------------
// DEFAULT-tier reads
// ---------------------------------------------------------------------------

export async function adminListUsers(params: {
  actor: AuditActor;
  query?: string;
  limit?: number;
}): Promise<AdminUserRow[]> {
  const limit = Math.min(params.limit ?? 50, 200);
  const q = params.query?.trim().toLowerCase();

  const rows = await prisma.user.findMany({
    where: q ? { email: { contains: q } } : undefined,
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: {
      ...USER_DEFAULT_SELECT,
      _count: { select: { profiles: true, apiTokens: true } },
    },
  });

  // Counts that live a level down. Grouped rather than N+1.
  const userIds = rows.map((r) => r.id);
  const profiles = await prisma.profile.findMany({
    where: { userId: { in: userIds } },
    select: {
      userId: true,
      _count: { select: { documents: true, answerRules: true, applicationLogs: true } },
    },
  });

  const rolled = new Map<string, { documents: number; answerRules: number; applications: number }>();
  for (const p of profiles) {
    const acc = rolled.get(p.userId) ?? { documents: 0, answerRules: 0, applications: 0 };
    acc.documents += p._count.documents;
    acc.answerRules += p._count.answerRules;
    acc.applications += p._count.applicationLogs;
    rolled.set(p.userId, acc);
  }

  if (q) {
    await auditAppend({
      actor: params.actor,
      action: AUDIT_ACTIONS.USER_SEARCHED,
      targetType: 'search',
      metadata: { queryLength: q.length, results: rows.length },
    });
  }

  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    role: r.role,
    emailVerifiedAt: r.emailVerifiedAt,
    disabledAt: r.disabledAt,
    disabledReason: r.disabledReason,
    lastSeenAt: r.lastSeenAt,
    // Derived from the write-time stamp; anthropicKeyEnc is never selected.
    hasAnthropicKey: r.anthropicKeySetAt !== null,
    createdAt: r.createdAt,
    counts: {
      profiles: r._count.profiles,
      tokens: r._count.apiTokens,
      ...(rolled.get(r.id) ?? { documents: 0, answerRules: 0, applications: 0 }),
    },
  }));
}

export type AdminUserDetail = AdminUserRow & {
  profiles: Array<{
    id: string;
    ordinal: number;
    isActive: boolean;
    writingSample: Band;
    createdAt: Date;
    counts: { documents: number; answerRules: number; applications: number };
  }>;
  tokens: Array<{ id: string; createdAt: Date; lastUsedAt: Date | null; revokedAt: Date | null }>;
};

/**
 * One user's operator view. Deliberately returns NO profile name, NO token
 * label, NO document filename — profiles are labelled by ordinal, tokens by
 * timestamps. Viewing is itself audited.
 */
export async function adminGetUser(params: {
  actor: AuditActor;
  userId: string;
}): Promise<AdminUserDetail | null> {
  const [row] = await adminListUsersById([params.userId]);
  if (!row) return null;

  const profiles = await prisma.profile.findMany({
    where: { userId: params.userId },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true, isActive: true, createdAt: true, writingSampleChars: true,
      _count: { select: { documents: true, answerRules: true, applicationLogs: true } },
    },
  });

  const tokens = await prisma.apiToken.findMany({
    where: { userId: params.userId },
    orderBy: { createdAt: 'desc' },
    select: { id: true, createdAt: true, lastUsedAt: true, revokedAt: true },
  });

  await auditAppend({
    actor: params.actor,
    action: AUDIT_ACTIONS.USER_VIEWED,
    targetType: 'user',
    targetId: params.userId,
    targetLabel: row.email,
  });

  return {
    ...row,
    profiles: profiles.map((p, i) => ({
      id: p.id,
      ordinal: i + 1,
      isActive: p.isActive,
      writingSample: bandOf(p.writingSampleChars),
      createdAt: p.createdAt,
      counts: {
        documents: p._count.documents,
        answerRules: p._count.answerRules,
        applications: p._count.applicationLogs,
      },
    })),
    tokens,
  };
}

async function adminListUsersById(ids: string[]): Promise<AdminUserRow[]> {
  const rows = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: { ...USER_DEFAULT_SELECT, _count: { select: { profiles: true, apiTokens: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    role: r.role,
    emailVerifiedAt: r.emailVerifiedAt,
    disabledAt: r.disabledAt,
    disabledReason: r.disabledReason,
    lastSeenAt: r.lastSeenAt,
    hasAnthropicKey: r.anthropicKeySetAt !== null,
    createdAt: r.createdAt,
    counts: { profiles: r._count.profiles, tokens: r._count.apiTokens, documents: 0, answerRules: 0, applications: 0 },
  }));
}
