import crypto from 'crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import { zValidator } from '@hono/zod-validator';
import { db } from '../db';
import { messages, connections, users, burstLogs, bubbles } from '../db/schema';
import { eq, and, asc, desc, lte } from 'drizzle-orm';
import { getUserIdFromRequest } from './auth';
import { DirectMessage } from '../../shared/types';
import {
  MAX_ORBITS,
  VIAL_MAX_ML,
  LETTER_REPLY_ML,
  LETTER_REPLY_XP,
  BUBL_TUNING,
  breathLevelFor
} from '../../shared/constants';
import {
  getAtmosphericWind,
  calculateGeodesicDistanceKm,
  calculateWindPacedTransitMs
} from '../services/weatherService';
import {
  activeCount,
  findConnection,
  isMediaUnlocked,
  orderPair,
  removedAtFor,
  type ConnectionRow
} from '../services/connectionService';
import {
  isSuspended,
  loadUser,
  needsProfileSetup,
  PROFILE_SETUP_REQUIRED,
  type DbExecutor
} from '../services/userState';
import { BubbleTypeSchema } from '../services/validation';
import { hasUnlocked, spiritsSentThisWeek, syncProgress } from '../services/unlockService';

export const messageRoutes = new Hono();

const randomId = (prefix: string) => `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

/**
 * Shapes a stored letter for one viewer. A letter still drifting towards the viewer is sealed:
 * its title, words and media stay on the server until it arrives.
 */
function toDirectMessage(
  m: typeof messages.$inferSelect,
  conversationId: string,
  now: number,
  viewerId: string
): DirectMessage {
  const isDelivered = now >= m.arrivalAt;
  const sealed = !isDelivered && m.recipientId === viewerId;
  return {
    id: m.id,
    conversationId,
    senderId: m.senderId,
    recipientId: m.recipientId,
    title: sealed ? undefined : m.title || undefined,
    body: sealed ? '' : m.body,
    sentAt: m.sentAt,
    deliveryDurationMs: m.deliveryDurationMs,
    arrivalAt: m.arrivalAt,
    isDelivered,
    breathEffort: m.breathEffort as DirectMessage['breathEffort'],
    bubbleType: m.bubbleType as DirectMessage['bubbleType'],
    replyToBubbleId: m.replyToBubbleId || undefined,
    echoQuestion: m.echoQuestion || undefined,
    mediaAttachments: sealed ? undefined : m.mediaAttachments || undefined
  };
}

/** A letter is a reply when the pen pal's newest delivered letter arrived after my own last letter. */
async function isReplyLetter(
  conn: ConnectionRow,
  me: string,
  friendId: string,
  now: number,
  ex: DbExecutor = db
): Promise<boolean> {
  const [theirs] = await ex
    .select({ arrivalAt: messages.arrivalAt })
    .from(messages)
    .where(and(eq(messages.connectionId, conn.id), eq(messages.senderId, friendId), lte(messages.arrivalAt, now)))
    .orderBy(desc(messages.arrivalAt))
    .limit(1);
  if (!theirs) return false;
  const [mine] = await ex
    .select({ sentAt: messages.sentAt })
    .from(messages)
    .where(and(eq(messages.connectionId, conn.id), eq(messages.senderId, me)))
    .orderBy(desc(messages.sentAt))
    .limit(1);
  return !mine || theirs.arrivalAt > mine.sentAt;
}

// GET /api/orbits/:friendId/messages (Fetch correspondence thread with live delivery evaluation)
messageRoutes.get('/:friendId/messages', async (c) => {
  const userId = await getUserIdFromRequest(c);
  if (!userId) {
    return c.json({ success: false, error: 'Unauthorized' }, 401);
  }
  const friendId = c.req.param('friendId');

  try {
    const conn = await findConnection(userId, friendId);
    if (!conn) {
      return c.json({ success: true, data: [] });
    }

    const rawMessages = await db
      .select()
      .from(messages)
      .where(eq(messages.connectionId, conn.id))
      .orderBy(asc(messages.sentAt));

    // While I have silently removed this pen pal, letters they send me afterwards stay hidden.
    const myRemovedAt = removedAtFor(conn, userId);
    const now = Date.now();
    const visible = rawMessages.filter((m) => !(myRemovedAt && m.recipientId === userId && m.sentAt > myRemovedAt));

    return c.json({
      success: true,
      data: visible.map((m) => toDirectMessage(m, friendId, now, userId))
    });
  } catch (error) {
    console.error(error);
    return c.json({ success: false, error: 'Failed to load correspondence.' }, 500);
  }
});

const MediaAttachmentSchema = z.object({
  id: z.string().max(100),
  type: z.enum(['photo', 'audio', 'video']),
  url: z.string().max(2_000_000),
  caption: z.string().max(300).optional(),
  durationOrSize: z.string().max(50).optional()
});

const SendMessageSchema = z.object({
  title: z.string().trim().max(120).optional(),
  body: z.string().trim().min(1).max(5000),
  bubbleType: BubbleTypeSchema.default('thought'),
  breathEffort: z.enum(['gentle', 'balanced', 'deep']).default('balanced'),
  replyToBubbleId: z.string().min(1).max(200).optional(),
  mediaAttachments: z.array(MediaAttachmentSchema).max(4).optional()
});

// POST /api/orbits/:friendId/messages (Send paced bubble dispatch)
messageRoutes.post('/:friendId/messages', zValidator('json', SendMessageSchema), async (c) => {
  const userId = await getUserIdFromRequest(c);
  if (!userId) {
    return c.json({ success: false, error: 'Unauthorized.' }, 401);
  }
  const friendId = c.req.param('friendId');
  const data = c.req.valid('json');
  if (friendId === userId) {
    return c.json({ success: false, error: 'You cannot send a letter to yourself.' }, 400);
  }

  try {
    const sender = await loadUser(userId);
    if (!sender) {
      return c.json({ success: false, error: 'User not found.' }, 404);
    }
    if (isSuspended(sender)) {
      return c.json(
        {
          success: false,
          error: 'Account suspended: you cannot send dispatches during your suspension.'
        },
        403
      );
    }
    if (needsProfileSetup(sender)) {
      return c.json({ success: false, error: PROFILE_SETUP_REQUIRED }, 403);
    }
    const [recipient] = await db.select().from(users).where(eq(users.id, friendId));
    if (!recipient) {
      return c.json({ success: false, error: 'Pen pal not found.' }, 404);
    }

    let conn = await findConnection(userId, friendId);
    if (conn && removedAtFor(conn, userId)) {
      return c.json(
        {
          success: false,
          error: 'Restore this pen pal to your orbit before writing again.'
        },
        403
      );
    }
    // A reply to a bubble must answer a bubble this person really burst from that author.
    let echoQuestion: string | null = null;
    if (data.replyToBubbleId) {
      const [answered] = await db
        .select({ bubbleType: bubbles.bubbleType, promptQuestion: bubbles.promptQuestion })
        .from(bubbles)
        .innerJoin(burstLogs, and(eq(burstLogs.bubbleId, bubbles.id), eq(burstLogs.userId, userId)))
        .where(and(eq(bubbles.id, data.replyToBubbleId), eq(bubbles.authorId, friendId)))
        .limit(1);
      if (!answered) {
        return c.json({ success: false, error: 'You can only reply to a bubble you have burst.' }, 403);
      }
      if (answered.bubbleType === 'echo' && answered.promptQuestion) {
        if (data.body.length < BUBL_TUNING.echoMinAnswerChars) {
          return c.json(
            {
              success: false,
              error: `An echo asks for a real answer: please write at least ${BUBL_TUNING.echoMinAnswerChars} characters.`
            },
            400
          );
        }
        echoQuestion = answered.promptQuestion;
      }
    }

    if (!conn) {
      // Pen pals are formed only by replying to a bubble you burst from that author.
      if (!data.replyToBubbleId) {
        return c.json(
          {
            success: false,
            error: 'You can only start a correspondence by replying to a bubble you burst.'
          },
          403
        );
      }
      if ((await activeCount(userId)) >= MAX_ORBITS) {
        return c.json(
          {
            success: false,
            error: `Connection limit reached: you have ${MAX_ORBITS} active connections. Remove an inactive connection to add new ones.`
          },
          409
        );
      }
    }

    // Plain bubls are always allowed; other kinds must be earned, and spirit bubls are rare.
    const now = Date.now();
    if (data.bubbleType !== 'thought') {
      await syncProgress(sender);
      if (!(await hasUnlocked(userId, data.bubbleType))) {
        return c.json({ success: false, error: 'This kind of bubl is not unlocked yet.' }, 403);
      }
      if (data.bubbleType === 'spirit' && (await spiritsSentThisWeek(userId, now)) >= BUBL_TUNING.spiritPerWeek) {
        return c.json(
          {
            success: false,
            error: `Spirit bubls are rare: ${BUBL_TUNING.spiritPerWeek} a week. Another will gather soon.`
          },
          429
        );
      }
    }

    if (data.mediaAttachments?.length && !(conn && isMediaUnlocked(conn))) {
      return c.json(
        {
          success: false,
          error: 'Media sharing is locked until both pen pals approve the handshake.'
        },
        403
      );
    }

    let distanceKm = 1200;
    let windSpeedKmH = 9;
    if (sender.latitude && sender.longitude && recipient.latitude && recipient.longitude) {
      distanceKm = calculateGeodesicDistanceKm(
        sender.latitude,
        sender.longitude,
        recipient.latitude,
        recipient.longitude
      );
      try {
        windSpeedKmH = (await getAtmosphericWind(sender.latitude, sender.longitude)).windSpeedKmH;
      } catch (e) {
        console.error('Wind lookup failed, using calm default:', e);
      }
    }
    const deliveryDurationMs = calculateWindPacedTransitMs(distanceKm, windSpeedKmH, data.breathEffort);
    const arrivalAt = now + deliveryDurationMs;

    // Writes happen together, with the sender's row locked so two quick sends cannot both earn the reward.
    // A deeper breath carries the bubl faster and spends soap fluid; a gentle breath is free.
    const breathCostMl = BUBL_TUNING.breathCostMl[data.breathEffort];
    const result = await db.transaction(async (tx) => {
      const me = (await loadUser(userId, tx, { lock: true })) ?? sender;
      if (me.mixtureVialMl < breathCostMl) return { vialTooLow: true as const };
      const rewarded = conn ? await isReplyLetter(conn, userId, friendId, now, tx) : false;

      if (!conn) {
        const [created] = await tx
          .insert(connections)
          .values({
            id: randomId('conn'),
            ...orderPair(userId, friendId),
            distanceKm: Math.round(distanceKm),
            lastMessageSnippet: data.body.substring(0, 80),
            lastMessageTime: now
          })
          .onConflictDoNothing()
          .returning();
        conn = created ?? (await findConnection(userId, friendId, tx));
        if (!conn) throw new Error('Connection could not be created');
      } else if (!removedAtFor(conn, friendId)) {
        // Keep the snippet unchanged when the recipient has removed the sender, so nothing leaks to them.
        await tx
          .update(connections)
          .set({
            lastMessageSnippet: data.body.substring(0, 80),
            lastMessageTime: now
          })
          .where(eq(connections.id, conn.id));
      }

      const [inserted] = await tx
        .insert(messages)
        .values({
          id: randomId('msg'),
          connectionId: conn.id,
          senderId: userId,
          recipientId: friendId,
          title: data.title,
          body: data.body,
          bubbleType: data.bubbleType,
          breathEffort: data.breathEffort,
          replyToBubbleId: data.replyToBubbleId,
          echoQuestion,
          sentAt: now,
          deliveryDurationMs,
          arrivalAt,
          mediaAttachments: data.mediaAttachments
        })
        .returning();

      // The breath is spent; rewards come only for genuine replies to a delivered letter
      let mixtureVialMl = me.mixtureVialMl - breathCostMl;
      let breathExp = me.breathExp;
      let breathLevel = me.breathLevel;
      if (rewarded) {
        mixtureVialMl = Math.min(VIAL_MAX_ML, mixtureVialMl + LETTER_REPLY_ML);
        breathExp += LETTER_REPLY_XP[data.breathEffort];
        breathLevel = breathLevelFor(breathExp);
      }
      if (rewarded || breathCostMl > 0) {
        await tx
          .update(users)
          .set({
            mixtureVialMl,
            breathExp,
            breathLevel,
            updatedAt: new Date()
          })
          .where(eq(users.id, userId));
      }

      const newBubbleTypes = await syncProgress({ ...me, breathExp, breathLevel }, tx);
      return { inserted, rewarded, mixtureVialMl, breathExp, breathLevel, newBubbleTypes };
    });

    if ('vialTooLow' in result) {
      return c.json(
        {
          success: false,
          error: `A ${data.breathEffort} breath needs ${breathCostMl}ml of soap mixture. Try a gentler breath, or rest and refill your vial.`
        },
        400
      );
    }
    const { inserted, rewarded, mixtureVialMl, breathExp, breathLevel, newBubbleTypes } = result;

    return c.json({
      success: true,
      message: `Bubble dispatched! Traveling on atmospheric currents (~${Math.round(deliveryDurationMs / 60000)}m).`,
      data: toDirectMessage(inserted, friendId, now, userId),
      reward: { rewarded, mixtureVialMl, breathExp, breathLevel, breathCostMl },
      newBubbleTypes
    });
  } catch (error) {
    console.error(error);
    return c.json({ success: false, error: 'Failed to send dispatch.' }, 500);
  }
});
