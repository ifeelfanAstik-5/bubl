import { eq } from 'drizzle-orm';
import { db } from '../db';
import { users } from '../db/schema';
import { DAILY_BURSTS_LIMIT, DAILY_DEW_ML, VIAL_MAX_ML } from '../../shared/constants';

export type UserRow = typeof users.$inferSelect;

/** Either the shared database handle or an open transaction. */
export type DbExecutor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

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
export async function applyDailyRefresh(u: UserRow, ex: DbExecutor = db): Promise<UserRow> {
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
  await ex.update(users).set(patch).where(eq(users.id, u.id));
  return { ...u, ...patch };
}

/**
 * Loads a user and applies the daily refresh. Returns null if the user does not exist.
 * Inside a transaction, pass `lock: true` to hold the row until commit, so concurrent
 * requests from the same person (double clicks, two tabs) cannot spend or earn twice.
 */
export async function loadUser(
  userId: string,
  ex: DbExecutor = db,
  opts: { lock?: boolean } = {}
): Promise<UserRow | null> {
  const query = ex.select().from(users).where(eq(users.id, userId));
  const rows = opts.lock ? await query.for('update') : await query;
  if (rows.length === 0) return null;
  return applyDailyRefresh(rows[0], ex);
}
