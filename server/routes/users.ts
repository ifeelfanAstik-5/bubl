import { Hono } from 'hono';
import { z } from 'zod';
import { zValidator } from '@hono/zod-validator';
import { db } from '../db';
import { users, userHobbies, userUnlockedTypes } from '../db/schema';
import { and, eq, inArray } from 'drizzle-orm';
import { getUserIdFromRequest, buildUserProfile, isNicknameTaken } from './auth';
import {
  BREATH_PAUSE_COOLDOWN_MS,
  BREATH_PAUSE_ML,
  BREATH_PAUSE_XP,
  VIAL_MAX_ML,
  breathLevelFor
} from '../../shared/constants';
import { loadUser, type DbExecutor } from '../services/userState';
import { markAnnounced, syncProgress } from '../services/unlockService';
import {
  AvatarSchema,
  HobbySchema,
  LanguagesSchema,
  NicknameSchema,
  DobSchema,
  CoordinatesSchema,
  StarterTypesSchema,
  STARTER_BUBBLE_TYPES,
  ageFromDob,
  profileTextProblem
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

// POST /api/me/bubble-types/seen (The app has shown the "a new bubl found you" moment for these types)
const SeenTypesSchema = z.object({ types: z.array(z.string().max(40)).min(1).max(20) });
userRoutes.post('/me/bubble-types/seen', zValidator('json', SeenTypesSchema), async (c) => {
  const userId = await getUserIdFromRequest(c);
  if (!userId) {
    return c.json({ success: false, error: 'Unauthorized' }, 401);
  }
  try {
    await markAnnounced(userId, c.req.valid('json').types);
    return c.json({ success: true });
  } catch (error) {
    console.error(error);
    return c.json({ success: false, error: 'Could not save that.' }, 500);
  }
});

// POST /api/users/breathe (Mindful breathing pause: +15ml Soap Mixture, at most once every 6 hours)
userRoutes.post('/breathe', async (c) => {
  const userId = await getUserIdFromRequest(c);
  if (!userId) {
    return c.json({ success: false, error: 'Unauthorized' }, 401);
  }

  try {
    return await db.transaction(async (tx) => {
      const u = await loadUser(userId, tx, { lock: true });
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

      await tx
        .update(users)
        .set({
          mixtureVialMl: newVial,
          breathExp: newExp,
          breathLevel: newLevel,
          lastBreathPauseAt: now,
          updatedAt: new Date()
        })
        .where(eq(users.id, userId));
      const newBubbleTypes = await syncProgress({ ...u, breathExp: newExp, breathLevel: newLevel }, tx);

      return c.json({
        success: true,
        mixtureVialMl: newVial,
        breathExp: newExp,
        breathLevel: newLevel,
        newBubbleTypes,
        nextBreathPauseAt: now + BREATH_PAUSE_COOLDOWN_MS,
        message: `Mindful breath completed: +${BREATH_PAUSE_ML}ml Soap Mixture infused into your vial.`
      });
    });
  } catch (e) {
    console.error(e);
    return c.json({ success: false, error: 'Failed to record breath pause' }, 500);
  }
});

/** Replaces the person's starter bubble-type picks, keeping any non-starter types they have earned. */
async function setStarterTypes(ex: DbExecutor, userId: string, starters: string[]) {
  const existing = await ex.select().from(userUnlockedTypes).where(eq(userUnlockedTypes.userId, userId));
  const dropped = existing
    .map((t) => t.bubbleType)
    .filter((t) => STARTER_BUBBLE_TYPES.includes(t) && !starters.includes(t));
  if (dropped.length > 0) {
    await ex
      .delete(userUnlockedTypes)
      .where(and(eq(userUnlockedTypes.userId, userId), inArray(userUnlockedTypes.bubbleType, dropped)));
  }
  await ex
    .insert(userUnlockedTypes)
    .values([...new Set(starters)].map((t) => ({ id: `ut_${userId}_${t}`, userId, bubbleType: t })))
    .onConflictDoNothing();
}

async function setHobbies(ex: DbExecutor, userId: string, hobbies: string[]) {
  const unique = [...new Set(hobbies)];
  await ex.delete(userHobbies).where(eq(userHobbies.userId, userId));
  if (unique.length > 0) {
    await ex.insert(userHobbies).values(
      unique.map((h) => ({
        id: `uh_${userId}_${h.replace(/\s+/g, '_')}`,
        userId,
        hobby: h
      }))
    );
  }
}

// Profile setup: every new account chooses its own identity before entering the airspace
const SetupSchema = z.object({
  nickname: NicknameSchema,
  dob: DobSchema,
  pronouns: z.string().trim().min(1).max(30),
  location: z.string().trim().min(2).max(80),
  ...CoordinatesSchema,
  bio: z.string().trim().min(1, 'Please write a short about section').max(500),
  languages: LanguagesSchema,
  exchangeInterest: z.string().trim().max(120).default(''),
  hobbies: z.array(HobbySchema).min(3, 'Choose at least 3 hobbies').max(8),
  avatar: AvatarSchema,
  unlockedBubbleTypes: StarterTypesSchema
});

// POST /api/me/setup
userRoutes.post('/me/setup', zValidator('json', SetupSchema), async (c) => {
  const userId = await getUserIdFromRequest(c);
  if (!userId) {
    return c.json({ success: false, error: 'Unauthorized' }, 401);
  }
  const data = c.req.valid('json');

  const textProblem = profileTextProblem({
    name: data.nickname,
    'about section': data.bio,
    'exchange interests': data.exchangeInterest
  });
  if (textProblem) {
    return c.json({ success: false, error: textProblem }, 400);
  }

  try {
    if (await isNicknameTaken(data.nickname, userId)) {
      return c.json(
        {
          success: false,
          error: 'This name is already taken. Please choose another.'
        },
        409
      );
    }

    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          nickname: data.nickname,
          dob: data.dob,
          age: ageFromDob(data.dob)!,
          pronouns: data.pronouns,
          location: data.location,
          latitude: data.latitude,
          longitude: data.longitude,
          bio: data.bio,
          languages: data.languages,
          exchangeInterest: data.exchangeInterest,
          avatar: data.avatar,
          profileCompletedAt: new Date(),
          updatedAt: new Date()
        })
        .where(eq(users.id, userId));
      await setHobbies(tx, userId, data.hobbies);
      await setStarterTypes(tx, userId, data.unlockedBubbleTypes);
    });

    const u = await loadUser(userId);
    return c.json({ success: true, data: await buildUserProfile(u!) });
  } catch (error) {
    if ((error as { code?: string })?.code === '23505') {
      return c.json(
        {
          success: false,
          error: 'This name was just taken. Please choose another.'
        },
        409
      );
    }
    console.error(error);
    return c.json({ success: false, error: 'Failed to save your profile.' }, 500);
  }
});

// Update Profile Schema (every field chosen during setup stays editable)
const UpdateProfileSchema = z
  .object({
    nickname: NicknameSchema.optional(),
    dob: DobSchema.optional(),
    pronouns: z.string().trim().min(1).max(30).optional(),
    location: z.string().trim().min(2).max(80).optional(),
    latitude: CoordinatesSchema.latitude.optional(),
    longitude: CoordinatesSchema.longitude.optional(),
    bio: z.string().max(500).optional(),
    languages: LanguagesSchema.optional(),
    exchangeInterest: z.string().trim().max(120).optional(),
    hobbies: z.array(HobbySchema).min(3, 'Choose at least 3 hobbies').max(8).optional(),
    // Only the starter choices can be picked in the profile; other types are earned
    unlockedBubbleTypes: StarterTypesSchema.optional()
  })
  .refine(
    (d) =>
      (d.latitude === undefined) === (d.longitude === undefined) &&
      (d.latitude === undefined || d.location !== undefined),
    'A new city needs its coordinates'
  );

// PATCH /api/me
userRoutes.patch('/me', zValidator('json', UpdateProfileSchema), async (c) => {
  const userId = await getUserIdFromRequest(c);
  if (!userId) {
    return c.json({ success: false, error: 'Unauthorized' }, 401);
  }
  const data = c.req.valid('json');

  const textProblem = profileTextProblem({
    name: data.nickname,
    'about section': data.bio,
    'exchange interests': data.exchangeInterest
  });
  if (textProblem) {
    return c.json({ success: false, error: textProblem }, 400);
  }

  try {
    if (data.nickname && (await isNicknameTaken(data.nickname, userId))) {
      return c.json(
        {
          success: false,
          error: 'This name is already taken. Please choose another.'
        },
        409
      );
    }

    const updatePayload: Record<string, unknown> = { updatedAt: new Date() };
    if (data.nickname) updatePayload.nickname = data.nickname;
    if (data.dob) {
      updatePayload.dob = data.dob;
      updatePayload.age = ageFromDob(data.dob);
    }
    if (data.pronouns) updatePayload.pronouns = data.pronouns;
    if (data.location) {
      updatePayload.location = data.location;
      // A city typed without coordinates would make letter distances wrong, so it clears them
      updatePayload.latitude = data.latitude ?? null;
      updatePayload.longitude = data.longitude ?? null;
    }
    if (data.bio !== undefined) updatePayload.bio = data.bio.trim();
    if (data.languages) updatePayload.languages = data.languages;
    if (data.exchangeInterest !== undefined) updatePayload.exchangeInterest = data.exchangeInterest;

    await db.transaction(async (tx) => {
      await tx.update(users).set(updatePayload).where(eq(users.id, userId));
      if (data.hobbies) await setHobbies(tx, userId, data.hobbies);
      if (data.unlockedBubbleTypes) await setStarterTypes(tx, userId, data.unlockedBubbleTypes);
    });

    const u = await loadUser(userId);
    return c.json({
      success: true,
      message: 'Soul profile updated successfully.',
      data: await buildUserProfile(u!)
    });
  } catch (error) {
    if ((error as { code?: string })?.code === '23505') {
      return c.json(
        {
          success: false,
          error: 'This name was just taken. Please choose another.'
        },
        409
      );
    }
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
    return c.json({
      success: true,
      message: '2D avatar customized successfully.'
    });
  } catch (e) {
    console.error(e);
    return c.json({ success: false, error: 'Failed to update avatar.' }, 500);
  }
});
