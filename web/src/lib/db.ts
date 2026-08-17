import { PrismaClient } from '@prisma/client';

/**
 * Single PrismaClient across hot reloads — Next's dev server re-evaluates
 * modules on every change and would otherwise exhaust the connection pool.
 *
 * The client is extended to make the AuditLog append-only at runtime. This is
 * layer 2 of four (the module boundary, this guard, a DB trigger, and a
 * repo-wide test); it is the one that catches an honest mistake in application
 * code, including a call that never went through lib/admin/audit.ts.
 */
const globalForPrisma = globalThis as unknown as { prisma?: ExtendedClient };

const FORBIDDEN_ON_AUDIT = new Set([
  'update',
  'updateMany',
  'upsert',
  'delete',
  'deleteMany',
]);

function createClient() {
  const base = new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

  return base.$extends({
    query: {
      auditLog: {
        async $allOperations({ operation, args, query }) {
          if (FORBIDDEN_ON_AUDIT.has(operation)) {
            throw new Error(
              `AuditLog is append-only: ${operation} is not permitted. ` +
                'If a record is wrong, append a correcting entry — never edit history.',
            );
          }
          return query(args);
        },
      },
    },
  });
}

type ExtendedClient = ReturnType<typeof createClient>;

export const prisma: ExtendedClient = globalForPrisma.prisma ?? createClient();

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;
