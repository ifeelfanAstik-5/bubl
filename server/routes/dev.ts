import { Hono } from 'hono';
import { db } from '../db';
import { messages, users } from '../db/schema';
import { eq, or } from 'drizzle-orm';
import { getUserIdFromRequest } from './auth';

type DevEnv = { Variables: { userId: string } };

export const devRoutes = new Hono<DevEnv>();

// Developer tools never exist in production, and always act only on the caller's own data.
devRoutes.use('*', async (c, next) => {
  if (process.env.NODE_ENV === 'production') {
    return c.json({ success: false, error: 'Not found' }, 404);
  }
  const userId = await getUserIdFromRequest(c);
  if (!userId) {
    return c.json({ success: false, error: 'Unauthorized' }, 401);
  }
  c.set('userId', userId);
  await next();
});

// POST /api/dev/accelerate-winds (Fast-forward delivery of the caller's in-transit dispatches)
devRoutes.post('/accelerate-winds', async (c) => {
  const userId = c.get('userId');
  await db
    .update(messages)
    .set({ arrivalAt: Date.now() - 1000 })
    .where(or(eq(messages.senderId, userId), eq(messages.recipientId, userId)));

  return c.json({
    success: true,
    message: 'Air currents accelerated! All dispatches have arrived.'
  });
});

// POST /api/dev/reset-suspension (Clear moderation strikes and lift suspension)
devRoutes.post('/reset-suspension', async (c) => {
  const userId = c.get('userId');
  await db
    .update(users)
    .set({ moderationWarningsCount: 0, suspendedUntil: null, updatedAt: new Date() })
    .where(eq(users.id, userId));

  return c.json({
    success: true,
    message: 'Dev reset: Moderation strikes cleared and suspension lifted.'
  });
});
