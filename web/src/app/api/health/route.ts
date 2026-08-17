import { NextResponse } from 'next/server';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * Liveness/readiness for the reverse proxy and the container healthcheck.
 *
 * UNAUTHENTICATED BY NECESSITY, so the body is a CLOSED VOCABULARY. There is
 * nowhere for a message to go: no Prisma error text (P1001 embeds the database
 * host and port), no STORAGE_DIR, no version, no commit, no row counts, no
 * latency. Anything that varies with configuration is a free reconnaissance
 * signal on an endpoint that by definition cannot require a credential.
 *
 * This route reads no session and appends no audit row. Do not add "log who
 * called health": resolving a session bumps User.lastSeenAt, which would fill
 * the active-user aggregate with monitoring traffic and make the admin
 * dashboard's headline number a measure of the uptime checker.
 */

type Probe = 'ok' | 'fail' | 'timeout';

const DB_TIMEOUT_MS = 2000;
const STORAGE_TIMEOUT_MS = 1000;

/** Log only on a transition, so a wedged dependency does not fill the log. */
let lastStatus: string | null = null;

function withTimeout<T>(p: Promise<T>, ms: number, onTimeout: T): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((resolve) => setTimeout(() => resolve(onTimeout), ms)),
  ]);
}

/**
 * In-flight probes are SHARED, not re-run and not rejected.
 *
 * Promise.race does not cancel the loser, so a timed-out Prisma query still
 * holds its pool connection. At a 30s healthcheck interval against a wedged
 * database that exhausts the pool and the health endpoint becomes the outage it
 * is meant to report. Returning 'timeout' to a second concurrent caller would
 * avoid that but makes a Docker healthcheck and an uptime monitor firing in the
 * same millisecond produce a spurious 503. Sharing the promise gives both.
 */
let dbProbe: Promise<Probe> | null = null;
let storageProbe: Promise<Probe> | null = null;

async function checkDb(): Promise<Probe> {
  if (!dbProbe) {
    dbProbe = (async (): Promise<Probe> => {
      try {
        const { prisma } = await import('@/lib/db');
        // Existence only — never read or return migration names. This also
        // means "serving traffic before migrations ran" is not a green light.
        await prisma.$queryRaw`SELECT 1 FROM "_prisma_migrations" LIMIT 1`;
        return 'ok';
      } catch (err) {
        console.error('[health] db probe failed:', (err as { code?: string })?.code ?? 'unknown');
        return 'fail';
      } finally {
        dbProbe = null;
      }
    })();
  }
  return withTimeout(dbProbe, DB_TIMEOUT_MS, 'timeout');
}

async function checkStorage(): Promise<Probe> {
  if (!storageProbe) {
    storageProbe = (async (): Promise<Probe> => {
      try {
        const { env } = await import('@/lib/env');
        // A REAL write. Statting the directory proves nothing about a full
        // disk, a read-only remount, or a container whose uid cannot write the
        // volume — which are the actual failures. Fixed key, overwritten in
        // place, never deleted, and outside profiles/ so the retention sweeper
        // never walks it.
        const probePath = join(env().STORAGE_DIR, '.health', 'probe');
        await mkdir(dirname(probePath), { recursive: true });
        await writeFile(probePath, String(Date.now()), 'utf8');
        return 'ok';
      } catch (err) {
        // errno only. EACCES vs ENOSPC vs EROFS is the entire diagnosis and
        // none of them is a secret.
        console.error('[health] storage probe failed:', (err as { code?: string })?.code ?? 'unknown');
        return 'fail';
      } finally {
        storageProbe = null;
      }
    })();
  }
  return withTimeout(storageProbe, STORAGE_TIMEOUT_MS, 'timeout');
}

export async function GET() {
  // `config` is its own check because env() throwing is a real production
  // failure mode: the database can be perfectly healthy while every page 500s
  // on a missing AUDIT_SEAL_SECRET.
  let config: 'ok' | 'fail' = 'ok';
  try {
    const { env } = await import('@/lib/env');
    env();
  } catch {
    config = 'fail';
  }

  const [db, storage] = await Promise.all([
    config === 'ok' ? checkDb() : Promise.resolve<Probe>('fail'),
    config === 'ok' ? checkStorage() : Promise.resolve<Probe>('fail'),
  ]);

  // Storage alone does not warrant 503. With the database up, login, profiles,
  // answer rules and the whole /api/ext/* pipeline still work; there is one
  // container so a 503 buys no failover, and a restart fixes neither a full
  // disk nor a read-only mount nor a wrong uid. Say "degraded" and stay up.
  const bad = (p: Probe) => p !== 'ok';
  const status = config === 'fail' || bad(db) ? 'error' : bad(storage) ? 'degraded' : 'ok';

  if (status !== lastStatus) {
    console.log(`[health] ${lastStatus ?? 'startup'} -> ${status}`);
    lastStatus = status;
  }

  return NextResponse.json(
    { status, checks: { config, db, storage }, time: new Date().toISOString() },
    {
      status: status === 'error' ? 503 : 200,
      headers: { 'cache-control': 'no-store, no-cache, must-revalidate' },
    },
  );
}
