import { eq } from 'drizzle-orm';
import { db } from '../db';
import { users } from '../db/schema';
import { DAILY_BURSTS_LIMIT, DAILY_DEW_ML, VIAL_MAX_ML } from '../../shared/constants';

export type UserRow = typeof users.$inferSelect;

export const todayStr = () => new Date().toISOString().split('T')[0];

export const isSuspended = (u: Pick<UserRow, 'suspendedUntil'>) =>
  Boolean(u.suspendedUntil && u.suspendedUntil > Date.now());

/** True until the person has finished choosing their profile after signing up. */
export const needsProfileSetup = (u: Pick<UserRow, 'profileCompletedAt'>) => !u.profileCompletedAt;

export const PROFILE_SETUP_REQUIRED = 'Finish setting up your profile first.';

/**
 * Applies the once-a-day refresh (burst quota reset + morning dew) if the user's last
 * refresh was on an earlier day. Persists the change and returns the up-to-date row.
 */
export async function applyDailyRefresh(u: UserRow): Promise<UserRow> {
  const today = todayStr();
  if (u.dailyBurstsResetDate === today) return u;

  const patch = {
    dailyBurstsRemaining: DAILY_BURSTS_LIMIT,
    dailyBurstsResetDate: today,
    mixtureVialMl:
      u.lastDewRefillDate === today ? u.mixtureVialMl : Math.min(VIAL_MAX_ML, u.mixtureVialMl + DAILY_DEW_ML),
    lastDewRefillDate: today,
    updatedAt: new Date()
  };
  await db.update(users).set(patch).where(eq(users.id, u.id));
  return { ...u, ...patch };
}

/** Loads a user and applies the daily refresh. Returns null if the user does not exist. */
export async function loadUser(userId: string): Promise<UserRow | null> {
  const rows = await db.select().from(users).where(eq(users.id, userId));
  if (rows.length === 0) return null;
  return applyDailyRefresh(rows[0]);
}
