import bcrypt from 'bcryptjs';

/**
 * bcrypt cost 12, per the spec. We use `bcryptjs` (pure JS) rather than the
 * native `bcrypt` binding so the project installs without a C toolchain on
 * Windows and builds on Alpine in Docker without node-gyp.
 */
const COST = 12;

/** A real bcrypt hash of a random string, used to burn constant time on
 *  "user not found" so login timing does not reveal which emails exist. */
const DUMMY_HASH = '$2b$12$C6UzMDM.H6dfI/f/IKcEeO6h.LKp4nZmYQ0.7kzGqfCK7pGvzDqSm';

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, COST);
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

/** Call when the account does not exist, so both branches cost the same. */
export async function burnPasswordTime(plain: string): Promise<void> {
  await bcrypt.compare(plain, DUMMY_HASH);
}

/**
 * Re-verify a signed-in user's own password by id.
 *
 * Exists so that step-up re-authentication (support grants) never has to SELECT
 * `passwordHash` in a calling module. The hash is NEVER-tier: the privacy
 * boundary test scans admin source for exactly that column name, and it is a
 * genuinely useful signal — a hash that has been loaded into a variable is a
 * hash that can be logged, serialised into an error, or returned by accident.
 * Keeping the read inside the auth layer means the caller receives a boolean
 * and nothing else.
 */
export async function verifyUserPassword(userId: string, plain: string): Promise<boolean> {
  const { prisma } = await import('@/lib/db');
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { passwordHash: true },
  });
  if (!user) {
    await burnPasswordTime(plain);
    return false;
  }
  return bcrypt.compare(plain, user.passwordHash);
}
