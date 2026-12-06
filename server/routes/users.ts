import { Hono } from 'hono';
import { z } from 'zod';
import { zValidator } from '@hono/zod-validator';
import { db } from '../db';
import { users, userHobbies, userUnlockedTypes } from '../db/schema';
import { eq } from 'drizzle-orm';
import { getUserIdFromRequest, buildUserProfile } from './auth';
import {
  BREATH_PAUSE_COOLDOWN_MS,
  BREATH_PAUSE_ML,
  BREATH_PAUSE_XP,
  VIAL_MAX_ML,
  breathLevelFor
} from '../../shared/constants';
import { loadUser } from '../services/userState';
import {
  AvatarSchema,
  HobbySchema,
  LanguagesSchema,
  STARTER_BUBBLE_TYPES
} from '../services/validation';

export const userRoutes = new Hono();

// GET /api/me
userRoutes.get('/me', async (c) => {
  const userId = await getUserIdFromRequest(c);
  if (!userId) {
    return c.json({ success: false, error: 'Unauthorized' }, 401);
  }

  try {
    const u = await loadUser(userId);
    if (!u) {
      return c.json({ success: false, error: 'User not found' }, 404);
    }
    return c.json({ success: true, data: await buildUserProfile(u) });
  } catch (error) {
    console.error(error);
    return c.json({ success: false, error: 'Failed to fetch user profile' }, 500);
  }
});

// POST /api/users/breathe (Mindful breathing pause: +15ml Soap Mixture, at most once every 6 hours)
userRoutes.post('/breathe', async (c) => {
  const userId = await getUserIdFromRequest(c);
  if (!userId) {
    return c.json({ success: false, error: 'Unauthorized' }, 401);
  }

  try {
    const u = await loadUser(userId);
    if (!u) {
      return c.json({ success: false, error: 'User not found' }, 404);
    }

    const now = Date.now();
    if (u.lastBreathPauseAt && now - u.lastBreathPauseAt < BREATH_PAUSE_COOLDOWN_MS) {
      const nextBreathPauseAt = u.lastBreathPauseAt + BREATH_PAUSE_COOLDOWN_MS;
      return c.json(
        {
          success: false,
          error: 'Your vial is still settling from the last breath pause. Return a little later.',
          nextBreathPauseAt
        },
        429
      );
    }

    const newVial = Math.min(VIAL_MAX_ML, u.mixtureVialMl + BREATH_PAUSE_ML);
    const newExp = u.breathExp + BREATH_PAUSE_XP;
    const newLevel = breathLevelFor(newExp);

    await db
      .update(users)
      .set({
        mixtureVialMl: newVial,
        breathExp: newExp,
        breathLevel: newLevel,
        lastBreathPauseAt: now,
        updatedAt: new Date()
      })
      .where(eq(users.id, userId));

    return c.json({
      success: true,
      mixtureVialMl: newVial,
      breathExp: newExp,
      breathLevel: newLevel,
      nextBreathPauseAt: now + BREATH_PAUSE_COOLDOWN_MS,
      message: `Mindful breath completed: +${BREATH_PAUSE_ML}ml Soap Mixture infused into your vial.`
    });
  } catch (e) {
    console.error(e);
    return c.json({ success: false, error: 'Failed to record breath pause' }, 500);
  }
});

// Update Profile Schema
const UpdateProfileSchema = z.object({
  nickname: z.string().trim().min(1).max(40).optional(),
  dob: z.string().trim().max(20).optional(),
  age: z.number().int().min(1).max(120).optional(),
  pronouns: z.string().trim().max(30).optional(),
  location: z.string().trim().max(60).optional(),
  bio: z.string().max(500).optional(),
  languages: LanguagesSchema.optional(),
  exchangeInterest: z.string().trim().max(120).optional(),
  hobbies: z.array(HobbySchema).max(8).optional(),
  // Only the starter choices can be picked in the profile; other types are earned
  unlockedBubbleTypes: z
    .array(z.string().refine((t) => STARTER_BUBBLE_TYPES.includes(t), 'Only starter bubble types can be chosen'))
    .min(1)
    .max(2)
    .optional()
});

// PATCH /api/me
userRoutes.patch('/me', zValidator('json', UpdateProfileSchema), async (c) => {
  const userId = await getUserIdFromRequest(c);
  if (!userId) {
    return c.json({ success: false, error: 'Unauthorized' }, 401);
  }
  const data = c.req.valid('json');

  try {
    const updatePayload: Record<string, unknown> = { updatedAt: new Date() };
    if (data.nickname) updatePayload.nickname = data.nickname;
    if (data.dob) updatePayload.dob = data.dob;
    if (data.age) updatePayload.age = data.age;
    if (data.pronouns) updatePayload.pronouns = data.pronouns;
    if (data.location) updatePayload.location = data.location;
    if (data.bio !== undefined) updatePayload.bio = data.bio.trim();
    if (data.languages) updatePayload.languages = data.languages;
    if (data.exchangeInterest) updatePayload.exchangeInterest = data.exchangeInterest;

    await db.update(users).set(updatePayload).where(eq(users.id, userId));

    if (data.hobbies) {
      const uniqueHobbies = [...new Set(data.hobbies)];
      await db.delete(userHobbies).where(eq(userHobbies.userId, userId));
      if (uniqueHobbies.length > 0) {
        await db.insert(userHobbies).values(
          uniqueHobbies.map((h) => ({ id: `uh_${userId}_${h.replace(/\s+/g, '_')}`, userId, hobby: h }))
        );
      }
    }

    if (data.unlockedBubbleTypes) {
      // Replace only the starter picks; earned (non-starter) types are kept
      const existing = await db.select().from(userUnlockedTypes).where(eq(userUnlockedTypes.userId, userId));
      const earned = existing.map((t) => t.bubbleType).filter((t) => !STARTER_BUBBLE_TYPES.includes(t));
      const next = [...new Set([...data.unlockedBubbleTypes, ...earned])];
      await db.delete(userUnlockedTypes).where(eq(userUnlockedTypes.userId, userId));
      await db.insert(userUnlockedTypes).values(next.map((t) => ({ id: `ut_${userId}_${t}`, userId, bubbleType: t })));
    }

    return c.json({ success: true, message: 'Soul profile updated successfully.' });
  } catch (error) {
    console.error(error);
    return c.json({ success: false, error: 'Failed to update profile.' }, 500);
  }
});

// PATCH /api/me/avatar
userRoutes.patch('/me/avatar', zValidator('json', AvatarSchema), async (c) => {
  const userId = await getUserIdFromRequest(c);
  if (!userId) {
    return c.json({ success: false, error: 'Unauthorized' }, 401);
  }
  const avatar = c.req.valid('json');

  try {
    await db.update(users).set({ avatar, updatedAt: new Date() }).where(eq(users.id, userId));
    return c.json({ success: true, message: '2D avatar customized successfully.' });
  } catch (e) {
    console.error(e);
    return c.json({ success: false, error: 'Failed to update avatar.' }, 500);
  }
});
