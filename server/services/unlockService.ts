import { and, eq, gt, inArray, or, sql } from 'drizzle-orm';
import { db } from '../db';
import { connections, messages, userUnlockedTypes, users } from '../db/schema';
import { BUBBLE_TYPES, UNLOCK_RULES, breathLevelFor } from '../../shared/constants';
import type { BubbleType } from '../../shared/types';
import type { DbExecutor, UserRow } from './userState';

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

/** The most days on which one pair of pen pals exchanged bubls (either side counts). */
async function mostBublDaysWithOnePenPal(userId: string, ex: DbExecutor): Promise<number> {
  const rows = await ex
    .select({ days: sql<number>`count(distinct ${messages.sentAt} / ${DAY_MS})::int` })
    .from(messages)
    .innerJoin(connections, eq(messages.connectionId, connections.id))
    .where(or(eq(connections.userAId, userId), eq(connections.userBId, userId)))
    .groupBy(messages.connectionId);
  return rows.reduce((max, r) => Math.max(max, Number(r.days)), 0);
}

/** Bubble types this person has earned by the rules in UNLOCK_RULES (starter picks are not included). */
async function earnedTypes(u: UserRow, ex: DbExecutor): Promise<BubbleType[]> {
  const level = breathLevelFor(u.breathExp);
  let bublDays: number | null = null;
  const earned: BubbleType[] = [];
  for (const def of BUBBLE_TYPES) {
    const rule = UNLOCK_RULES[def.id];
    if (rule.kind === 'level' && level >= rule.level) earned.push(def.id);
    if (rule.kind === 'everyone') earned.push(def.id);
    if (rule.kind === 'bublDays') {
      bublDays ??= await mostBublDaysWithOnePenPal(u.id, ex);
      if (bublDays >= rule.days) earned.push(def.id);
    }
  }
  return earned;
}

/**
 * Brings a person's progress up to date: keeps the stored Breath Level in step with the
 * current thresholds and records any bubble types they have earned. Earned types start
 * unannounced, so the app can show the "a new bubl found you" moment once.
 * Returns the types unlocked by this call.
 */
export async function syncProgress(u: UserRow, ex: DbExecutor = db): Promise<BubbleType[]> {
  const level = breathLevelFor(u.breathExp);
  if (level !== u.breathLevel) {
    await ex.update(users).set({ breathLevel: level, updatedAt: new Date() }).where(eq(users.id, u.id));
    u.breathLevel = level;
  }

  const earned = await earnedTypes(u, ex);
  if (earned.length === 0) return [];
  const inserted = await ex
    .insert(userUnlockedTypes)
    .values(earned.map((t) => ({ id: `ut_${u.id}_${t}`, userId: u.id, bubbleType: t, announced: false })))
    .onConflictDoNothing()
    .returning({ bubbleType: userUnlockedTypes.bubbleType });
  return inserted.map((r) => r.bubbleType as BubbleType);
}

/** Earned types the person has not been shown yet. */
export async function unannouncedTypes(userId: string, ex: DbExecutor = db): Promise<BubbleType[]> {
  const rows = await ex
    .select({ bubbleType: userUnlockedTypes.bubbleType })
    .from(userUnlockedTypes)
    .where(and(eq(userUnlockedTypes.userId, userId), eq(userUnlockedTypes.announced, false)));
  return rows.map((r) => r.bubbleType as BubbleType);
}

/** Marks earned types as shown. */
export async function markAnnounced(userId: string, types: string[], ex: DbExecutor = db): Promise<void> {
  if (types.length === 0) return;
  await ex
    .update(userUnlockedTypes)
    .set({ announced: true })
    .where(and(eq(userUnlockedTypes.userId, userId), inArray(userUnlockedTypes.bubbleType, types)));
}

export async function hasUnlocked(userId: string, type: string, ex: DbExecutor = db): Promise<boolean> {
  const [row] = await ex
    .select({ id: userUnlockedTypes.id })
    .from(userUnlockedTypes)
    .where(and(eq(userUnlockedTypes.userId, userId), eq(userUnlockedTypes.bubbleType, type)));
  return Boolean(row);
}

/** Spirit bubls sent in the last 7 days. */
export async function spiritsSentThisWeek(userId: string, now: number, ex: DbExecutor = db): Promise<number> {
  const [row] = await ex
    .select({ n: sql<number>`count(*)::int` })
    .from(messages)
    .where(and(eq(messages.senderId, userId), eq(messages.bubbleType, 'spirit'), gt(messages.sentAt, now - WEEK_MS)));
  return Number(row?.n ?? 0);
}
