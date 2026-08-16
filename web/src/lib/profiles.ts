import 'server-only';

import { prisma } from '@/lib/db';
import { storage, profilePrefix } from '@/lib/storage';
import type { UpdateProfileInput } from '@/lib/validation/profile';

/**
 * Every read and write goes through a userId filter. There is no code path that
 * loads a Profile by id alone — that is what keeps one account's answer rules,
 * resumes and decisions out of another's.
 */

export async function listProfiles(userId: string) {
  return prisma.profile.findMany({
    where: { userId },
    orderBy: [{ isActive: 'desc' }, { createdAt: 'asc' }],
    include: {
      _count: { select: { documents: true, answerRules: true, applicationLogs: true } },
    },
  });
}

export async function getProfile(userId: string, profileId: string) {
  return prisma.profile.findFirst({
    where: { id: profileId, userId },
    include: {
      documents: { orderBy: [{ kind: 'asc' }, { isDefault: 'desc' }, { createdAt: 'asc' }] },
      answerRules: { orderBy: { updatedAt: 'desc' } },
    },
  });
}

/** Ownership assertion for routes that only need to know "is this mine?". */
export async function ownsProfile(userId: string, profileId: string): Promise<boolean> {
  const hit = await prisma.profile.findFirst({
    where: { id: profileId, userId },
    select: { id: true },
  });
  return hit !== null;
}

export async function getActiveProfile(userId: string) {
  return prisma.profile.findFirst({
    where: { userId, isActive: true },
    include: {
      documents: { orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] },
      answerRules: { orderBy: { updatedAt: 'desc' } },
    },
  });
}

export async function createProfile(
  userId: string,
  data: { name: string; title?: string | null },
) {
  // The very first profile becomes active automatically, so a fresh account is
  // never in the useless "profiles exist but none is active" state.
  const existing = await prisma.profile.count({ where: { userId } });

  return prisma.profile.create({
    data: {
      userId,
      name: data.name,
      title: data.title ?? null,
      isActive: existing === 0,
    },
  });
}

export async function updateProfile(
  userId: string,
  profileId: string,
  patch: UpdateProfileInput,
) {
  const owned = await ownsProfile(userId, profileId);
  if (!owned) return null;

  // Only send keys the caller actually supplied, so a partial form post cannot
  // blank out fields it never rendered.
  const data: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) data[key] = value;
  }

  if (Object.keys(data).length === 0) {
    return prisma.profile.findUnique({ where: { id: profileId } });
  }

  // Any profile edit retires every cached AI decision for this profile. No
  // field-level diffing: deciding which fields "matter" is exactly the
  // cleverness that produces a stale answer about an expired licence.
  data.aiContextVersion = { increment: 1 };

  return prisma.profile.update({ where: { id: profileId }, data });
}

/**
 * Make one profile active and every sibling inactive, atomically.
 *
 * A partial unique index (`WHERE isActive`) would enforce this in Postgres but
 * is not expressible for SQLite too, so the invariant is held here instead —
 * which is why nothing else in the codebase writes `isActive` directly.
 */
export async function activateProfile(userId: string, profileId: string): Promise<boolean> {
  const owned = await ownsProfile(userId, profileId);
  if (!owned) return false;

  await prisma.$transaction([
    prisma.profile.updateMany({
      where: { userId, isActive: true },
      data: { isActive: false },
    }),
    prisma.profile.update({
      where: { id: profileId },
      data: { isActive: true },
    }),
  ]);

  return true;
}

export async function deleteProfile(userId: string, profileId: string): Promise<boolean> {
  const profile = await prisma.profile.findFirst({
    where: { id: profileId, userId },
    select: { id: true, isActive: true },
  });
  if (!profile) return false;

  // Cascades clear the DB rows; the files on disk are ours to clean up.
  await prisma.profile.delete({ where: { id: profileId } });
  await storage().deletePrefix(profilePrefix(profileId));

  // Never leave the account with profiles but no active one.
  if (profile.isActive) {
    const next = await prisma.profile.findFirst({
      where: { userId },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    if (next) {
      await prisma.profile.update({ where: { id: next.id }, data: { isActive: true } });
    }
  }

  return true;
}
