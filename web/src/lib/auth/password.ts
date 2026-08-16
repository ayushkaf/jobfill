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
