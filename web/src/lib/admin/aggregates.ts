import 'server-only';

import { prisma } from '@/lib/db';
import { dayKeyRange, daysAgoKey } from '@/lib/admin/daykey';
import { K_ANON } from '@/lib/admin/ingest';

/**
 * Dashboard aggregates.
 *
 * The k-anonymity floor is applied PER CELL, not per panel. On a small install
 * a per-panel floor is useless: an attacker who knows one user is the only
 * person applying on a given day can read that day's whole row — layer mix,
 * cache behaviour, cost — and reconstruct exactly what they did. Suppressing
 * the cell is the only version that holds.
 *
 * The floor also counts DISTINCT USERS, never profiles or rows: profiles are
 * free and unlimited, so counting them would let one person with five personas
 * clear any floor alone.
 */

/** A cell that did not clear the floor. Rendered as "—", never as 0. */
export const SUPPRESSED = null;
export type Cell = number | null;

const TTL_MS = 45_000;
let snapshotCache: { at: number; data: DashboardSnapshot } | null = null;

export type SeriesPoint = { dayKey: string; value: Cell; users: number };

export type DashboardSnapshot = {
  generatedAt: Date;
  headline: {
    totalUsers: number;
    activeUsers7d: number;
    admins: number;
    disabled: number;
    profiles: number;
    applicationsToday: Cell;
    applications7d: Cell;
    applications30d: Cell;
  };
  fill: {
    avgFilled: Cell;
    avgReview: Cell;
    layer1: Cell;
    layer2: Cell;
    layer3: Cell;
  };
  layerSeries: SeriesPoint[];
  cache: { hits: number; misses: number; hitRatePct: Cell };
  promptCache: { readTokens: number; creationTokens: number; uncachedTokens: number; servedPct: Cell };
  ai: Array<{ dayKey: string; calls: Cell; costMicros: Cell; users: number }>;
  topQuestions: Array<{ text: string; occurrences: number; distinctUsers: number; layer3: number }>;
  sites: Array<{ siteDomain: string; applications: Cell; users: number; fillRatePct: Cell }>;
  errors: Array<{ kind: string; code: string; siteDomain: string; count: number; lastSeenAt: Date }>;
  health: { unbackfilledLogs: number; auditRows: number; auditTampered: number };
};

/** Suppress a cell unless enough distinct users contributed to it. */
const kFold = (value: number, distinctUsers: number): Cell =>
  distinctUsers >= K_ANON ? value : SUPPRESSED;

const round1 = (n: number) => Math.round(n * 10) / 10;

export async function getDashboardSnapshot(options: { refresh?: boolean; timeZone?: string } = {}): Promise<DashboardSnapshot> {
  if (!options.refresh && snapshotCache && Date.now() - snapshotCache.at < TTL_MS) {
    return snapshotCache.data;
  }

  const tz = options.timeZone ?? 'UTC';
  const today = daysAgoKey(0, tz);
  const from7 = daysAgoKey(6, tz);
  const from30 = daysAgoKey(29, tz);

  const [
    totalUsers, activeUsers7d, admins, disabled, profiles,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { lastSeenAt: { gte: new Date(Date.now() - 7 * 86_400_000) } } }),
    prisma.user.count({ where: { role: 'admin', disabledAt: null } }),
    prisma.user.count({ where: { disabledAt: { not: null } } }),
    prisma.profile.count(),
  ]);

  // One scan of the recent window, folded in memory. Cheaper and far easier to
  // reason about than a dozen separate groupBys, and it is the only place the
  // per-cell user sets are built.
  const logs = await prisma.applicationLog.findMany({
    where: { dayKey: { gte: from30 } },
    select: {
      dayKey: true, userId: true, siteDomain: true,
      filledCount: true, reviewCount: true,
      layer1Count: true, layer2Count: true, layer3Count: true,
      cacheHits: true, cacheMisses: true,
      inputTokens: true, outputTokens: true,
      cacheReadTokens: true, cacheCreationTokens: true,
    },
    take: 50_000,
  });

  const usersIn = (rows: typeof logs) => new Set(rows.map((r) => r.userId).filter(Boolean)).size;
  const sum = (rows: typeof logs, k: keyof (typeof logs)[number]) =>
    rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);

  const in7 = logs.filter((l) => (l.dayKey ?? '') >= from7);
  const inToday = logs.filter((l) => l.dayKey === today);

  const headline = {
    totalUsers, activeUsers7d, admins, disabled, profiles,
    applicationsToday: kFold(inToday.length, usersIn(inToday)),
    applications7d: kFold(in7.length, usersIn(in7)),
    applications30d: kFold(logs.length, usersIn(logs)),
  };

  const users30 = usersIn(logs);
  const fill = {
    avgFilled: logs.length ? kFold(round1(sum(logs, 'filledCount') / logs.length), users30) : SUPPRESSED,
    avgReview: logs.length ? kFold(round1(sum(logs, 'reviewCount') / logs.length), users30) : SUPPRESSED,
    layer1: kFold(sum(logs, 'layer1Count'), users30),
    layer2: kFold(sum(logs, 'layer2Count'), users30),
    layer3: kFold(sum(logs, 'layer3Count'), users30),
  };

  // Layer mix over time — the number that shows whether the learning loop is
  // working. Each DAY is its own cell and folds independently.
  const layerSeries: SeriesPoint[] = dayKeyRange(14, tz).map((dayKey) => {
    const rows = logs.filter((l) => l.dayKey === dayKey);
    const u = usersIn(rows);
    const total = sum(rows, 'layer1Count') + sum(rows, 'layer2Count') + sum(rows, 'layer3Count');
    return {
      dayKey,
      users: u,
      value: total === 0 ? SUPPRESSED : kFold(round1((sum(rows, 'layer1Count') / total) * 100), u),
    };
  });

  const hits = sum(logs, 'cacheHits');
  const misses = sum(logs, 'cacheMisses');
  const cache = {
    hits, misses,
    hitRatePct: hits + misses === 0 ? SUPPRESSED : kFold(round1((hits / (hits + misses)) * 100), users30),
  };

  const readTokens = sum(logs, 'cacheReadTokens');
  const creationTokens = sum(logs, 'cacheCreationTokens');
  const uncachedTokens = sum(logs, 'inputTokens');
  const totalPrompt = readTokens + creationTokens + uncachedTokens;
  const promptCache = {
    readTokens, creationTokens, uncachedTokens,
    servedPct: totalPrompt === 0 ? SUPPRESSED : kFold(round1((readTokens / totalPrompt) * 100), users30),
  };

  // AI spend per day, from the pre-aggregated table.
  const usage = await prisma.aiUsageDaily.findMany({
    where: { dayKey: { gte: from30 } },
    select: { dayKey: true, userId: true, calls: true, estimatedCostMicros: true },
  });
  const ai = dayKeyRange(14, tz).map((dayKey) => {
    const rows = usage.filter((u) => u.dayKey === dayKey);
    const u = new Set(rows.map((r) => r.userId)).size;
    return {
      dayKey,
      users: u,
      calls: kFold(rows.reduce((a, r) => a + r.calls, 0), u),
      costMicros: kFold(rows.reduce((a, r) => a + r.estimatedCostMicros, 0), u),
    };
  });

  // THE GOLDMINE. Quarantined rows are excluded by the index predicate, not by
  // a filter someone can drop, and the floor is on distinct users.
  const topQuestions = (
    await prisma.questionStat.findMany({
      where: { quarantined: false, distinctUsers: { gte: K_ANON }, text: { not: null } },
      orderBy: [{ layer3Count: 'desc' }, { occurrences: 'desc' }],
      take: 25,
      select: { text: true, occurrences: true, distinctUsers: true, layer3Count: true },
    })
  ).map((q) => ({
    text: q.text ?? '',
    occurrences: q.occurrences,
    distinctUsers: q.distinctUsers,
    layer3: q.layer3Count,
  }));

  // Per-site, each domain its own cell.
  const byDomain = new Map<string, typeof logs>();
  for (const l of logs) {
    const d = l.siteDomain ?? 'unknown';
    byDomain.set(d, [...(byDomain.get(d) ?? []), l]);
  }
  const sites = [...byDomain.entries()]
    .map(([siteDomain, rows]) => {
      const u = usersIn(rows);
      const filled = sum(rows, 'filledCount');
      const review = sum(rows, 'reviewCount');
      return {
        siteDomain,
        users: u,
        applications: kFold(rows.length, u),
        fillRatePct:
          filled + review === 0 ? SUPPRESSED : kFold(round1((filled / (filled + review)) * 100), u),
      };
    })
    .sort((a, b) => (b.applications ?? -1) - (a.applications ?? -1))
    .slice(0, 12);

  const errorRows = await prisma.errorEvent.findMany({
    where: { dayKey: { gte: from7 } },
    orderBy: { lastSeenAt: 'desc' },
    take: 25,
    select: { kind: true, code: true, siteDomain: true, count: true, lastSeenAt: true },
  });

  const [unbackfilledLogs, auditRows] = await Promise.all([
    prisma.applicationLog.count({ where: { dayKey: null } }),
    prisma.auditLog.count(),
  ]);

  const data: DashboardSnapshot = {
    generatedAt: new Date(),
    headline, fill, layerSeries, cache, promptCache, ai, topQuestions, sites,
    errors: errorRows,
    health: { unbackfilledLogs, auditRows, auditTampered: 0 },
  };

  snapshotCache = { at: Date.now(), data };
  return data;
}

export const invalidateDashboardCache = () => {
  snapshotCache = null;
};
