import { Hono } from 'hono';
import { z } from 'zod';
import { zValidator } from '@hono/zod-validator';
import { db } from '../db';
import { connections, users, userHobbies, messages } from '../db/schema';
import { eq, or, and, gt, lte, desc } from 'drizzle-orm';
import { getUserIdFromRequest } from './auth';
import { MAX_ORBITS } from '../../shared/constants';
import { Friend } from '../../shared/types';
import {
  activeCount,
  findConnection,
  isSideA,
  otherUserId,
  removedAtFor,
  setRemoved,
  viewOf
} from '../services/connectionService';

export const orbitRoutes = new Hono();

// GET /api/orbits (List active and quietly released pen pal orbits, from the viewer's side)
orbitRoutes.get('/', async (c) => {
  const userId = await getUserIdFromRequest(c);
  if (!userId) {
    return c.json({ success: true, data: [] });
  }

  try {
    const connRecords = await db
      .select()
      .from(connections)
      .where(or(eq(connections.userAId, userId), eq(connections.userBId, userId)));

    const friendsList: Friend[] = [];
    const now = Date.now();

    for (const conn of connRecords) {
      const friendId = otherUserId(conn, userId);
      const [friendUser] = await db.select().from(users).where(eq(users.id, friendId));
      if (!friendUser) continue;

      const friendHobbies = await db.select().from(userHobbies).where(eq(userHobbies.userId, friendId));

      // Letters still drifting towards me. While I have removed this pen pal, their new letters stay hidden.
      const myRemovedAt = removedAtFor(conn, userId);
      const inTransit = await db
        .select({ id: messages.id, sentAt: messages.sentAt })
        .from(messages)
        .where(and(eq(messages.connectionId, conn.id), eq(messages.recipientId, userId), gt(messages.arrivalAt, now)));
      const inTransitCount = inTransit.filter((m) => !myRemovedAt || m.sentAt <= myRemovedAt).length;

      // The preview shows the newest letter I can actually read: my own, or one that has reached me.
      const [latest] = await db
        .select({
          body: messages.body,
          sentAt: messages.sentAt,
          arrivalAt: messages.arrivalAt,
          senderId: messages.senderId
        })
        .from(messages)
        .where(
          and(
            eq(messages.connectionId, conn.id),
            or(
              eq(messages.senderId, userId),
              and(lte(messages.arrivalAt, now), myRemovedAt ? lte(messages.sentAt, myRemovedAt) : undefined)
            )
          )
        )
        .orderBy(desc(messages.sentAt))
        .limit(1);

      const view = viewOf(conn, userId);
      friendsList.push({
        id: friendUser.id,
        name: friendUser.nickname,
        age: friendUser.age,
        location: friendUser.location,
        pronouns: friendUser.pronouns,
        bio: friendUser.bio,
        languages: (friendUser.languages as string[]) || ['English'],
        hobbies: friendHobbies.map((h) => h.hobby),
        exchangeInterest: friendUser.exchangeInterest,
        avatar: friendUser.avatar,
        status: view.status,
        distanceKm: conn.distanceKm,
        mediaHandshake: view.mediaHandshake,
        lastMessageSnippet: latest ? latest.body.substring(0, 80) : '',
        lastMessageTime: latest
          ? latest.senderId === userId
            ? latest.sentAt
            : latest.arrivalAt
          : conn.createdAt.getTime(),
        inTransitCount,
        unreadCount: 0
      });
    }

    return c.json({ success: true, data: friendsList });
  } catch (error) {
    console.error(error);
    return c.json({ success: false, error: 'Failed to load orbits.' }, 500);
  }
});

// POST /api/orbits/:friendId/release (Silent removal: only the caller's side changes, no notification)
orbitRoutes.post('/:friendId/release', async (c) => {
  const userId = await getUserIdFromRequest(c);
  if (!userId) {
    return c.json({ success: false, error: 'Unauthorized' }, 401);
  }
  const conn = await findConnection(userId, c.req.param('friendId'));
  if (!conn) {
    return c.json({ success: false, error: 'Connection not found.' }, 404);
  }
  if (!removedAtFor(conn, userId)) {
    await setRemoved(conn, userId, true);
  }

  return c.json({
    success: true,
    message: 'Pen pal quietly released from orbit. No notification was sent.'
  });
});

// POST /api/orbits/:friendId/restore
orbitRoutes.post('/:friendId/restore', async (c) => {
  const userId = await getUserIdFromRequest(c);
  if (!userId) {
    return c.json({ success: false, error: 'Unauthorized' }, 401);
  }
  const conn = await findConnection(userId, c.req.param('friendId'));
  if (!conn) {
    return c.json({ success: false, error: 'Connection not found.' }, 404);
  }
  if (removedAtFor(conn, userId)) {
    if ((await activeCount(userId)) >= MAX_ORBITS) {
      return c.json(
        { success: false, error: `Cannot restore: you have reached ${MAX_ORBITS} active connections.` },
        409
      );
    }
    await setRemoved(conn, userId, false);
  }

  return c.json({ success: true, message: 'Pen pal restored to active orbit.' });
});

const HandshakeSchema = z.object({ action: z.enum(['request', 'approve']) });

// POST /api/orbits/:friendId/handshake (Each side requests/approves only for itself)
orbitRoutes.post('/:friendId/handshake', zValidator('json', HandshakeSchema), async (c) => {
  const userId = await getUserIdFromRequest(c);
  if (!userId) {
    return c.json({ success: false, error: 'Unauthorized' }, 401);
  }
  const { action } = c.req.valid('json');
  const conn = await findConnection(userId, c.req.param('friendId'));
  if (!conn || removedAtFor(conn, userId)) {
    return c.json({ success: false, error: 'Connection not found.' }, 404);
  }

  const h = { ...conn.mediaHandshake };
  const mine = isSideA(conn, userId);
  const theyRequested = mine ? h.bRequested : h.aRequested;

  if (action === 'approve' && !theyRequested) {
    return c.json({ success: false, error: 'There is no media handshake request to approve.' }, 409);
  }

  // Requesting implies my own consent; approving records only my consent.
  if (mine) {
    if (action === 'request') h.aRequested = true;
    h.aApproved = true;
  } else {
    if (action === 'request') h.bRequested = true;
    h.bApproved = true;
  }

  await db.update(connections).set({ mediaHandshake: h }).where(eq(connections.id, conn.id));

  return c.json({
    success: true,
    message:
      action === 'approve'
        ? 'Mutual media handshake approved! Craft photos & soundscapes unlocked.'
        : 'Media handshake requested. Both users must approve.',
    data: viewOf({ ...conn, mediaHandshake: h }, userId).mediaHandshake
  });
});
