import { Hono } from 'hono';
import { z } from 'zod';
import { zValidator } from '@hono/zod-validator';
import { db } from '../db';
import crypto from 'crypto';
import { bubbles, bubbleHobbies, burstLogs, users, userHobbies, userUnlockedTypes, moderationWarnings } from '../db/schema';
import { eq, and, desc, ne } from 'drizzle-orm';
import { getUserIdFromRequest } from './auth';
import { analyzeTitle, analyzeContent } from '../../shared/moderation';
import {
  WEEKLY_PUBLISH_INTERVAL_MS,
  DAILY_BURSTS_LIMIT,
  BUBBLE_COST_ML,
  BURST_XP,
  PUBLISH_XP,
  BUBBLE_TYPES,
  MAX_WARNINGS_BEFORE_SUSPENSION,
  SUSPENSION_DURATION_MS,
  breathLevelFor
} from '../../shared/constants';
import { BubblePost, ModerationWarningRecord } from '../../shared/types';
import {
  isSuspended,
  loadUser,
  needsProfileSetup,
  PROFILE_SETUP_REQUIRED,
  todayStr,
  type DbExecutor,
  type UserRow
} from '../services/userState';
import { BubbleTypeSchema, BubbleColorSchema, HobbySchema } from '../services/validation';
import { syncProgress } from '../services/unlockService';
import { calculateGeodesicDistanceKm } from '../services/weatherService';

export const bubbleRoutes = new Hono();

const randomId = (prefix: string) => `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

const DEFAULT_AVATAR = {
  skinColor: '#F5D0C5',
  hairStyle: 'wavy' as const,
  hairColor: '#3A2E2B',
  eyeStyle: 'calm' as const,
  mouthStyle: 'subtle_smile' as const,
  glassesStyle: 'round' as const,
  clothingStyle: 'sweater' as const,
  clothingColor: '#7A8B7B',
  bgTint: '#E8EFE9'
};

// GET /api/bubbles/atmosphere (Authentic real bubbles drifting in the sky)
bubbleRoutes.get('/atmosphere', async (c) => {
  const userId = await getUserIdFromRequest(c);
  try {
    // Get viewer coordinates if logged in
    let viewerLat = 35.0116;
    let viewerLon = 135.7681;
    if (userId) {
      const viewerRecs = await db.select().from(users).where(eq(users.id, userId));
      if (viewerRecs.length > 0 && viewerRecs[0].latitude && viewerRecs[0].longitude) {
        viewerLat = viewerRecs[0].latitude;
        viewerLon = viewerRecs[0].longitude;
      }
    }

    // Query bubbles published by other users that are clean
    const query = userId
      ? and(ne(bubbles.authorId, userId), eq(bubbles.moderationStatus, 'clean'))
      : eq(bubbles.moderationStatus, 'clean');

    const records = await db.select().from(bubbles).where(query).orderBy(desc(bubbles.createdAt)).limit(5);

    if (records.length === 0) {
      return c.json({ success: true, data: [] });
    }

    const items: BubblePost[] = [];
    for (const b of records) {
      const hRecords = await db.select().from(bubbleHobbies).where(eq(bubbleHobbies.bubbleId, b.id));

      const authorRecords = await db.select().from(users).where(eq(users.id, b.authorId));
      const author = authorRecords[0];

      // Calculate actual physical distance between user coordinates
      let distanceKm = b.distanceKm || 3200;
      if (b.latitude && b.longitude) {
        distanceKm = calculateGeodesicDistanceKm(viewerLat, viewerLon, b.latitude, b.longitude);
      }

      items.push({
        id: b.id,
        authorId: b.authorId,
        authorName: author?.nickname || 'Penpal',
        authorAge: author?.age || 25,
        authorLocation: author?.location || 'Atmosphere',
        authorAvatar: author?.avatar || {
          skinColor: '#F7D9C4',
          hairStyle: 'curly',
          hairColor: '#5C3826',
          eyeStyle: 'gentle',
          mouthStyle: 'warm_grin',
          glassesStyle: 'wire',
          clothingStyle: 'cardigan',
          clothingColor: '#C48B71',
          bgTint: '#FBECE3'
        },
        latitude: b.latitude || undefined,
        longitude: b.longitude || undefined,
        mixtureEssence: b.mixtureEssence || 'Pure Soap Solution',
        title: b.title,
        content: b.content,
        promptQuestion: b.promptQuestion || undefined,
        bubbleType: b.bubbleType as any,
        bubbleColor: b.bubbleColor,
        distanceKm,
        publishedAt: b.createdAt.getTime(),
        hobbies: hRecords.map((h) => h.hobby),
        isUserBubble: false,
        moderationStatus: b.moderationStatus as any
      });
    }

    return c.json({ success: true, data: items });
  } catch (error) {
    console.error(error);
    return c.json({ success: false, error: 'Could not load bubbles right now.' }, 500);
  }
});

const BurstSchema = z.object({ bubbleId: z.string().min(1).max(200) });

/** Passions the reader and a bubble have in common. */
async function sharedHobbiesFor(ex: DbExecutor, userId: string, bubbleId: string): Promise<string[]> {
  const [mine, its] = await Promise.all([
    ex.select({ hobby: userHobbies.hobby }).from(userHobbies).where(eq(userHobbies.userId, userId)),
    ex.select({ hobby: bubbleHobbies.hobby }).from(bubbleHobbies).where(eq(bubbleHobbies.bubbleId, bubbleId))
  ]);
  const mineSet = new Set(mine.map((h) => h.hobby));
  return [...new Set(its.map((h) => h.hobby))].filter((h) => mineSet.has(h));
}

const MESSAGE_ONLY_TYPES = new Set<string>(BUBBLE_TYPES.filter((t) => t.messageOnly).map((t) => t.id));

// POST /api/bubbles/burst (Open a drifting bubble: 3 per day, re-reading today's bubbles is free)
bubbleRoutes.post('/burst', zValidator('json', BurstSchema), async (c) => {
  const userId = await getUserIdFromRequest(c);
  if (!userId) {
    return c.json({ success: false, error: 'Unauthorized' }, 401);
  }
  const { bubbleId } = c.req.valid('json');

  try {
    return await db.transaction(async (tx) => {
      const u = await loadUser(userId, tx, { lock: true });
      if (!u) {
        return c.json({ success: false, error: 'User not found.' }, 404);
      }
      if (isSuspended(u)) {
        return c.json(
          {
            success: false,
            error: 'Account suspended: you cannot burst community bubbles during your suspension.'
          },
          403
        );
      }
      if (needsProfileSetup(u)) {
        return c.json({ success: false, error: PROFILE_SETUP_REQUIRED }, 403);
      }

      const [bubble] = await tx.select().from(bubbles).where(eq(bubbles.id, bubbleId));
      if (!bubble || bubble.moderationStatus !== 'clean' || bubble.authorId === userId) {
        return c.json({ success: false, error: 'Bubble not found.' }, 404);
      }

      // A resonance bubble opens only for readers who share at least one of its passions.
      let sharedHobbies: string[] | undefined;
      if (bubble.bubbleType === 'resonance') {
        sharedHobbies = await sharedHobbiesFor(tx, userId, bubbleId);
        if (sharedHobbies.length === 0) {
          return c.json(
            {
              success: false,
              reason: 'out_of_tune',
              error: 'This bubble hums with passions you do not share yet, so it stays out of tune for you.'
            },
            403
          );
        }
      }

      const today = todayStr();
      const [already] = await tx
        .select({ id: burstLogs.id })
        .from(burstLogs)
        .where(and(eq(burstLogs.userId, userId), eq(burstLogs.bubbleId, bubbleId), eq(burstLogs.burstDate, today)));

      if (already) {
        return c.json({
          success: true,
          data: {
            alreadyBurst: true,
            dailyBurstsRemaining: u.dailyBurstsRemaining,
            breathExp: u.breathExp,
            breathLevel: u.breathLevel,
            sharedHobbies,
            newBubbleTypes: []
          }
        });
      }

      if (u.dailyBurstsRemaining <= 0) {
        return c.json(
          {
            success: false,
            error: `Daily burst limit reached: ${DAILY_BURSTS_LIMIT} bubbles opened today.`
          },
          429
        );
      }

      const inserted = await tx
        .insert(burstLogs)
        .values({
          id: randomId('bl'),
          userId,
          bubbleId,
          authorId: bubble.authorId,
          burstDate: today
        })
        .onConflictDoNothing()
        .returning({ id: burstLogs.id });
      if (inserted.length === 0) {
        // A concurrent request already recorded this burst
        return c.json({
          success: true,
          data: {
            alreadyBurst: true,
            dailyBurstsRemaining: u.dailyBurstsRemaining,
            breathExp: u.breathExp,
            breathLevel: u.breathLevel,
            sharedHobbies,
            newBubbleTypes: []
          }
        });
      }

      const newRemaining = u.dailyBurstsRemaining - 1;
      const newExp = u.breathExp + BURST_XP;
      const newLevel = breathLevelFor(newExp);
      await tx
        .update(users)
        .set({
          dailyBurstsRemaining: newRemaining,
          breathExp: newExp,
          breathLevel: newLevel,
          updatedAt: new Date()
        })
        .where(eq(users.id, userId));
      const newBubbleTypes = await syncProgress({ ...u, breathExp: newExp, breathLevel: newLevel }, tx);

      return c.json({
        success: true,
        data: {
          alreadyBurst: false,
          dailyBurstsRemaining: newRemaining,
          breathExp: newExp,
          breathLevel: newLevel,
          sharedHobbies,
          newBubbleTypes
        }
      });
    });
  } catch (error) {
    console.error(error);
    return c.json({ success: false, error: 'Failed to burst bubble.' }, 500);
  }
});

// Create Bubble Schema
const CreateBubbleSchema = z.object({
  title: z.string().trim().min(4).max(120),
  content: z.string().trim().min(40).max(5000),
  bubbleType: BubbleTypeSchema.default('thought'),
  bubbleColor: BubbleColorSchema.default('#8D7B68'),
  breathEffort: z.enum(['gentle', 'balanced', 'deep']).default('balanced'),
  hobbies: z.array(HobbySchema).min(1).max(4),
  promptQuestion: z.string().trim().max(300).optional()
});

/** Records a moderation warning and suspends the account on the third strike. */
async function issueWarning(
  ex: DbExecutor,
  u: UserRow,
  bubbleId: string,
  bubbleTitle: string,
  flaggedWords: string[],
  reason: string
): Promise<ModerationWarningRecord> {
  const warningNumber = u.moderationWarningsCount + 1;
  const resultedInSuspension = warningNumber >= MAX_WARNINGS_BEFORE_SUSPENSION;
  const id = randomId('warn');
  const issuedAt = Date.now();

  await ex.insert(moderationWarnings).values({
    id,
    userId: u.id,
    bubbleId,
    bubbleTitle,
    flaggedWords,
    reason,
    warningNumber,
    resultedInSuspension
  });
  await ex
    .update(users)
    .set({
      moderationWarningsCount: warningNumber,
      ...(resultedInSuspension ? { suspendedUntil: issuedAt + SUSPENSION_DURATION_MS } : {}),
      updatedAt: new Date()
    })
    .where(eq(users.id, u.id));

  return {
    id,
    bubbleId,
    bubbleTitle,
    flaggedWords,
    reason,
    issuedAt,
    warningNumber,
    resultedInSuspension
  };
}

// POST /api/bubbles (Publish a weekly bubble; content is reviewed before it can drift)
bubbleRoutes.post('/', zValidator('json', CreateBubbleSchema), async (c) => {
  const userId = await getUserIdFromRequest(c);
  if (!userId) {
    return c.json({ success: false, error: 'Unauthorized' }, 401);
  }
  const data = c.req.valid('json');

  // 1. Title must be short and clean before release (the user is asked to rephrase, no strike)
  const titleCheck = analyzeTitle(data.title);
  if (!titleCheck.isValid) {
    return c.json(
      {
        success: false,
        error: titleCheck.rephraseMessage || 'Title does not meet mindful guidelines.'
      },
      400
    );
  }

  try {
    return await db.transaction(async (tx) => {
      const u = await loadUser(userId, tx, { lock: true });
      if (!u) {
        return c.json({ success: false, error: 'User not found.' }, 404);
      }
      if (isSuspended(u)) {
        return c.json({ success: false, error: 'Account suspended.' }, 403);
      }
      if (needsProfileSetup(u)) {
        return c.json({ success: false, error: PROFILE_SETUP_REQUIRED }, 403);
      }

      if (data.bubbleType === 'echo' && (data.promptQuestion?.length ?? 0) < 8) {
        return c.json({ success: false, error: 'An echo bubble carries a question: please write one (8 characters or more).' }, 400);
      }
      if (MESSAGE_ONLY_TYPES.has(data.bubbleType)) {
        return c.json({ success: false, error: 'This kind of bubl is sent to one pen pal, not released into the sky.' }, 400);
      }

      const unlocked = await tx
        .select({ bubbleType: userUnlockedTypes.bubbleType })
        .from(userUnlockedTypes)
        .where(eq(userUnlockedTypes.userId, userId));
      if (!unlocked.some((t) => t.bubbleType === data.bubbleType)) {
        return c.json({ success: false, error: 'This bubble type is not unlocked yet.' }, 403);
      }

      if (u.mixtureVialMl < BUBBLE_COST_ML) {
        return c.json(
          {
            success: false,
            error: `Your Soap Mixture Vial is low (${BUBBLE_COST_ML}ml required to blow a bubble). Take a mindful breath pause or await morning dew.`
          },
          400
        );
      }

      if (u.lastBubblePublishedAt && Date.now() - u.lastBubblePublishedAt < WEEKLY_PUBLISH_INTERVAL_MS) {
        const daysLeft = Math.ceil(
          (WEEKLY_PUBLISH_INTERVAL_MS - (Date.now() - u.lastBubblePublishedAt)) / (24 * 60 * 60 * 1000)
        );
        return c.json(
          {
            success: false,
            error: `Weekly quota: You may blow a new bubble in ${daysLeft} days.`
          },
          429
        );
      }

      // 2. Content review: flagged words or links bring the bubble down and issue a warning
      const contentCheck = analyzeContent(`${data.content} ${data.promptQuestion || ''}`);
      const approved = contentCheck.isClean;

      const bubbleId = randomId('bubble');
      await tx.insert(bubbles).values({
        id: bubbleId,
        authorId: userId,
        title: data.title,
        content: data.content,
        promptQuestion: data.promptQuestion,
        bubbleType: data.bubbleType,
        bubbleColor: data.bubbleColor,
        breathEffort: data.breathEffort,
        mixtureEssence: 'Mindful Solution',
        latitude: u.latitude,
        longitude: u.longitude,
        isUserBubble: true,
        moderationStatus: approved ? 'clean' : 'flagged_taken_down',
        distanceKm: 0
      });

      const uniqueHobbies = [...new Set(data.hobbies)];
      await tx.insert(bubbleHobbies).values(
        uniqueHobbies.map((h) => ({
          id: `bh_${bubbleId}_${h.replace(/\s+/g, '_')}`,
          bubbleId,
          hobby: h
        }))
      );

      // The mixture and the weekly slot are spent either way; XP is earned only by a clean bubble.
      const mixtureVialMl = Math.max(0, u.mixtureVialMl - BUBBLE_COST_ML);
      const breathExp = approved ? u.breathExp + PUBLISH_XP : u.breathExp;
      const breathLevel = breathLevelFor(breathExp);
      await tx
        .update(users)
        .set({
          mixtureVialMl,
          lastBubblePublishedAt: Date.now(),
          breathExp,
          breathLevel,
          updatedAt: new Date()
        })
        .where(eq(users.id, userId));
      const newBubbleTypes = await syncProgress({ ...u, breathExp, breathLevel }, tx);

      let warning: ModerationWarningRecord | undefined;
      if (!approved) {
        const flaggedWords = contentCheck.detectedSensitiveKeywords.length
          ? contentCheck.detectedSensitiveKeywords
          : contentCheck.containsLinks
            ? ['unauthorized_link']
            : ['unauthorized_media'];
        warning = await issueWarning(
          tx,
          u,
          bubbleId,
          data.title,
          flaggedWords,
          contentCheck.rephraseGuidance || 'Content review flagged this bubble.'
        );
      }

      return c.json({
        success: true,
        message: approved
          ? `Bubble blown into the atmosphere! ${BUBBLE_COST_ML}ml Soap Mixture spent, ${PUBLISH_XP} Breath XP awarded.`
          : 'Your bubble was brought down by content review.',
        bubbleId,
        mixtureVialMl,
        breathExp,
        breathLevel,
        newBubbleTypes,
        moderation: { approved, warning }
      });
    });
  } catch (error) {
    console.error(error);
    return c.json({ success: false, error: 'Failed to release bubble.' }, 500);
  }
});

// GET /api/bubbles/mine (User's published bubbles archive)
bubbleRoutes.get('/mine', async (c) => {
  const userId = await getUserIdFromRequest(c);
  if (!userId) {
    return c.json({ success: false, error: 'Unauthorized' }, 401);
  }
  try {
    const records = await db
      .select()
      .from(bubbles)
      .where(and(eq(bubbles.authorId, userId), eq(bubbles.isUserBubble, true)))
      .orderBy(desc(bubbles.createdAt));

    if (records.length === 0) {
      return c.json({ success: true, data: [] });
    }

    const list: BubblePost[] = [];
    const authorRecords = await db.select().from(users).where(eq(users.id, userId));
    const author = authorRecords[0];

    for (const b of records) {
      const hRecords = await db.select().from(bubbleHobbies).where(eq(bubbleHobbies.bubbleId, b.id));

      list.push({
        id: b.id,
        authorId: b.authorId,
        authorName: author?.nickname || 'Me',
        authorAge: author?.age || 26,
        authorLocation: author?.location || 'Kyoto, Japan',
        authorAvatar: author?.avatar || DEFAULT_AVATAR,
        title: b.title,
        content: b.content,
        promptQuestion: b.promptQuestion || undefined,
        bubbleType: b.bubbleType as any,
        bubbleColor: b.bubbleColor,
        distanceKm: 0,
        publishedAt: b.createdAt.getTime(),
        hobbies: hRecords.map((h) => h.hobby),
        isUserBubble: true,
        moderationStatus: b.moderationStatus as any
      });
    }

    return c.json({ success: true, data: list });
  } catch (error) {
    console.error(error);
    return c.json({ success: false, error: 'Could not load bubbles right now.' }, 500);
  }
});

// DELETE /api/bubbles/:id (Only the author can unpublish their own bubble)
bubbleRoutes.delete('/:id', async (c) => {
  const userId = await getUserIdFromRequest(c);
  if (!userId) {
    return c.json({ success: false, error: 'Unauthorized' }, 401);
  }
  const deleted = await db
    .delete(bubbles)
    .where(and(eq(bubbles.id, c.req.param('id')), eq(bubbles.authorId, userId)))
    .returning({ id: bubbles.id });
  if (deleted.length === 0) {
    return c.json({ success: false, error: 'Bubble not found.' }, 404);
  }

  return c.json({
    success: true,
    message: 'Bubble gently popped from airspace.'
  });
});
