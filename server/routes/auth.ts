import crypto from 'crypto';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import { zValidator } from '@hono/zod-validator';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { eq, and, gt, gte, isNull, desc, sql } from 'drizzle-orm';
import { db, checkDatabaseConnection } from '../db';
import { users, userHobbies, userUnlockedTypes, authOtps, bubbles, bubbleHobbies, burstLogs, moderationWarnings, NEUTRAL_AVATAR } from '../db/schema';
import { hashPassword, verifyPassword } from '../services/authService';
import { sendOtpEmail } from '../services/emailService';
import { issueSession, resolveSession, revokeSession, getRequestToken, clearSessionCookie } from '../services/sessionService';
import { UserProfile, BubbleType } from '../../shared/types';
import { BREATH_PAUSE_COOLDOWN_MS } from '../../shared/constants';
import { analyzeTitle, analyzeContent } from '../../shared/moderation';
import { AvatarSchema, HobbySchema, LanguagesSchema, BubbleColorSchema } from '../services/validation';

export const authRoutes = new Hono();

type OtpPurpose = 'login' | 'signup';

const OTP_TTL_MS = 15 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const OTP_MAX_PER_HOUR = 5;

const randomId = (prefix: string) => `${prefix}_${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
const todayStr = () => new Date().toISOString().split('T')[0];

export async function getUserIdFromRequest(c: Context): Promise<string | null> {
  const token = getRequestToken(c);
  if (!token) return null;
  try {
    return await resolveSession(token);
  } catch (error) {
    console.error('Session lookup failed:', error);
    return null;
  }
}

export async function buildUserProfile(u: typeof users.$inferSelect): Promise<UserProfile> {
  const [hobbiesRecords, typesRecords, burstsToday, warningRecords] = await Promise.all([
    db.select().from(userHobbies).where(eq(userHobbies.userId, u.id)),
    db.select().from(userUnlockedTypes).where(eq(userUnlockedTypes.userId, u.id)),
    db
      .select({ bubbleId: burstLogs.bubbleId })
      .from(burstLogs)
      .where(and(eq(burstLogs.userId, u.id), eq(burstLogs.burstDate, todayStr()))),
    db
      .select()
      .from(moderationWarnings)
      .where(eq(moderationWarnings.userId, u.id))
      .orderBy(desc(moderationWarnings.createdAt))
  ]);
  const unlocked = typesRecords.map((t) => t.bubbleType) as BubbleType[];
  const nextBreathPauseAt = u.lastBreathPauseAt ? u.lastBreathPauseAt + BREATH_PAUSE_COOLDOWN_MS : null;
  return {
    id: u.id,
    email: u.email || undefined,
    nickname: u.nickname,
    dob: u.dob || undefined,
    age: u.age,
    pronouns: u.pronouns,
    location: u.location,
    latitude: u.latitude || undefined,
    longitude: u.longitude || undefined,
    bio: u.bio,
    languages: (u.languages as string[]) || ['English'],
    exchangeInterest: u.exchangeInterest,
    avatar: u.avatar,
    hobbies: hobbiesRecords.map((h) => h.hobby),
    unlockedBubbleTypes: unlocked.length > 0 ? unlocked : ['thought', 'echo'],
    lastBubblePublishedAt: u.lastBubblePublishedAt,
    dailyBurstsRemaining: u.dailyBurstsRemaining,
    dailyBurstsResetDate: u.dailyBurstsResetDate,
    burstBubbleIdsToday: burstsToday.map((b) => b.bubbleId),
    breathLevel: u.breathLevel,
    breathExp: u.breathExp,
    dailyBreathEnergy: u.dailyBreathEnergy,
    mixtureVialMl: u.mixtureVialMl,
    lastDewRefillDate: u.lastDewRefillDate || undefined,
    nextBreathPauseAt: nextBreathPauseAt && nextBreathPauseAt > Date.now() ? nextBreathPauseAt : null,
    moderationWarningsCount: u.moderationWarningsCount,
    suspendedUntil: u.suspendedUntil,
    moderationWarningsHistory: warningRecords.map((w) => ({
      id: w.id,
      bubbleId: w.bubbleId || '',
      bubbleTitle: w.bubbleTitle,
      flaggedWords: w.flaggedWords,
      reason: w.reason,
      issuedAt: w.createdAt.getTime(),
      warningNumber: w.warningNumber,
      resultedInSuspension: w.resultedInSuspension
    }))
  };
}

/** Issues a session for the user and returns the standard auth success payload. */
async function respondWithSession(c: Context, userId: string, extra: Record<string, unknown> = {}) {
  const token = await issueSession(c, userId);
  const userRecords = await db.select().from(users).where(eq(users.id, userId));
  const user = await buildUserProfile(userRecords[0]);
  return c.json({ success: true, data: { token, user, ...extra } });
}

/** Clean starter state shared by every signup path. */
function starterUserValues() {
  const today = todayStr();
  return {
    age: 24,
    pronouns: 'they/them',
    location: 'Local Airspace',
    bio: '',
    languages: ['English'],
    exchangeInterest: 'Quiet Conversations',
    avatar: NEUTRAL_AVATAR,
    breathLevel: 1,
    breathExp: 0,
    dailyBreathEnergy: 100,
    mixtureVialMl: 100,
    lastDewRefillDate: today,
    dailyBurstsRemaining: 3,
    dailyBurstsResetDate: today,
    moderationWarningsCount: 0,
    suspendedUntil: null
  };
}

async function insertStarterBubbleTypes(userId: string) {
  await db.insert(userUnlockedTypes).values([
    { id: `ut_${userId}_thought`, userId, bubbleType: 'thought' },
    { id: `ut_${userId}_echo`, userId, bubbleType: 'echo' }
  ]);
}

async function isNicknameTaken(nickname: string): Promise<boolean> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.nickname}) = ${nickname.toLowerCase()}`);
  return rows.length > 0;
}

/** Nicknames double as login IDs, so they must be unique (case-insensitive). */
async function uniqueNickname(base: string): Promise<string> {
  const clean = base.trim().slice(0, 24) || 'Traveler';
  if (!(await isNicknameTaken(clean))) return clean;
  for (let i = 0; i < 10; i++) {
    const candidate = `${clean} ${crypto.randomInt(1000, 10000)}`;
    if (!(await isNicknameTaken(candidate))) return candidate;
  }
  return `${clean} ${crypto.randomBytes(3).toString('hex')}`;
}

const isUniqueViolation = (error: unknown) => (error as { code?: string })?.code === '23505';

/**
 * Validates and consumes a one-time code. Codes are single-use, purpose-bound, expire after
 * 15 minutes and lock after 5 wrong guesses.
 */
async function consumeOtp(email: string, code: string, purpose: OtpPurpose): Promise<boolean> {
  const [live] = await db
    .select()
    .from(authOtps)
    .where(
      and(
        eq(authOtps.email, email),
        eq(authOtps.purpose, purpose),
        isNull(authOtps.usedAt),
        gt(authOtps.expiresAt, new Date())
      )
    )
    .orderBy(desc(authOtps.createdAt))
    .limit(1);

  if (!live || live.attempts >= OTP_MAX_ATTEMPTS) return false;

  const submitted = Buffer.from(code.trim());
  const expected = Buffer.from(live.code);
  const matches = submitted.length === expected.length && crypto.timingSafeEqual(submitted, expected);

  if (!matches) {
    await db
      .update(authOtps)
      .set({ attempts: sql`${authOtps.attempts} + 1` })
      .where(eq(authOtps.id, live.id));
    return false;
  }

  // Conditional update guards against two concurrent requests using the same code.
  const consumed = await db
    .update(authOtps)
    .set({ usedAt: new Date() })
    .where(and(eq(authOtps.id, live.id), isNull(authOtps.usedAt)))
    .returning({ id: authOtps.id });
  return consumed.length > 0;
}

const dbUnavailable = (c: Context) =>
  c.json({ success: false, error: 'Database service is currently unreachable.' }, 503);

// 1. Password Login (Accepts Identifier = Username or Email)
const LoginSchema = z.object({
  identifier: z.string().optional(),
  email: z.string().optional(),
  password: z.string().min(1, 'Password is required')
});

authRoutes.post('/login', zValidator('json', LoginSchema), async (c) => {
  const { identifier, email, password } = c.req.valid('json');
  const targetId = (identifier || email || '').trim().toLowerCase();

  if (!(await checkDatabaseConnection())) return dbUnavailable(c);
  if (!targetId) {
    return c.json({ success: false, error: 'Please enter your username or email address.' }, 400);
  }

  try {
    const userRecords = await db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${targetId} OR lower(${users.nickname}) = ${targetId}`);

    if (userRecords.length === 0) {
      return c.json({ success: false, error: 'No account found with this ID (Username or Email). Please create an account.' }, 404);
    }

    const u = userRecords[0];
    if (!u.passwordHash) {
      return c.json({ success: false, error: 'This account has no password yet. Please sign in with Google or an email code.' }, 400);
    }

    if (!verifyPassword(password, u.passwordHash)) {
      return c.json({ success: false, error: 'Incorrect password. Please try again or sign in with email code.' }, 401);
    }

    return respondWithSession(c, u.id);
  } catch (error) {
    console.error('Login error:', error);
    return c.json({ success: false, error: 'An unexpected error occurred during login.' }, 500);
  }
});

// Google Sign-In / Register (Google Identity Services ID token, verified server-side)
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
let googleJwks: ReturnType<typeof createRemoteJWKSet> | null = null;

async function verifyGoogleCredential(credential: string) {
  const audience = process.env.GOOGLE_CLIENT_ID;
  if (!audience) throw new Error('GOOGLE_CLIENT_ID is not configured');
  if (!googleJwks) {
    googleJwks = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
  }
  const { payload } = await jwtVerify(credential, googleJwks, { issuer: GOOGLE_ISSUERS, audience });
  return payload as typeof payload & { email?: string; email_verified?: boolean; name?: string };
}

const GoogleAuthSchema = z.object({
  credential: z.string().min(1)
});

authRoutes.post('/google', zValidator('json', GoogleAuthSchema), async (c) => {
  const { credential } = c.req.valid('json');

  if (!process.env.GOOGLE_CLIENT_ID) {
    return c.json({ success: false, error: 'Google sign-in is not configured on this server.' }, 503);
  }
  if (!(await checkDatabaseConnection())) return dbUnavailable(c);

  let payload: Awaited<ReturnType<typeof verifyGoogleCredential>>;
  try {
    payload = await verifyGoogleCredential(credential);
  } catch {
    return c.json({ success: false, error: 'Google sign-in could not be verified. Please try again.' }, 401);
  }

  const googleSub = payload.sub;
  const email = payload.email?.toLowerCase().trim();
  if (!googleSub || !email || payload.email_verified !== true) {
    return c.json({ success: false, error: 'Your Google account email is not verified.' }, 401);
  }

  try {
    // 1. Returning Google user
    const [bySub] = await db.select().from(users).where(eq(users.googleSub, googleSub));
    if (bySub) return respondWithSession(c, bySub.id);

    // 2. Existing account with the same verified email: link it
    const [byEmail] = await db.select().from(users).where(eq(users.email, email));
    if (byEmail) {
      if (byEmail.googleSub && byEmail.googleSub !== googleSub) {
        return c.json({ success: false, error: 'This email is linked to a different Google account.' }, 409);
      }
      await db.update(users).set({ googleSub, updatedAt: new Date() }).where(eq(users.id, byEmail.id));
      return respondWithSession(c, byEmail.id);
    }

    // 3. New traveler
    const userId = randomId('user');
    const nickname = await uniqueNickname(payload.name || email.split('@')[0]);
    await db.insert(users).values({ id: userId, email, googleSub, nickname, ...starterUserValues() });
    await insertStarterBubbleTypes(userId);
    return respondWithSession(c, userId);
  } catch (error) {
    if (isUniqueViolation(error)) {
      return c.json({ success: false, error: 'This account was just created. Please try signing in again.' }, 409);
    }
    console.error('Google auth error:', error);
    return c.json({ success: false, error: 'Google authentication failed.' }, 500);
  }
});

// Simple Direct Registration (Username + Email + Password + OTP code)
const SimpleRegisterSchema = z.object({
  nickname: z.string().min(2, 'Username must be at least 2 characters').max(30),
  email: z.string().email('Please provide a valid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  code: z.string().min(4).max(8),
  dob: z.string().optional()
});

authRoutes.post('/register-simple', zValidator('json', SimpleRegisterSchema), async (c) => {
  const { nickname, email, password, code, dob } = c.req.valid('json');
  const normalizedEmail = email.toLowerCase().trim();
  const trimmedNickname = nickname.trim();

  if (!(await checkDatabaseConnection())) return dbUnavailable(c);

  try {
    // Conflicts are checked before consuming the code so a taken username doesn't burn it.
    const existingEmail = await db.select({ id: users.id }).from(users).where(eq(users.email, normalizedEmail));
    if (existingEmail.length > 0) {
      return c.json({ success: false, error: 'An account with this email already exists. Please sign in.' }, 409);
    }
    if (await isNicknameTaken(trimmedNickname)) {
      return c.json({ success: false, error: 'This username is already taken. Please choose another.' }, 409);
    }

    if (!(await consumeOtp(normalizedEmail, code, 'signup'))) {
      return c.json({ success: false, error: 'Invalid or expired verification code. Please check your email.' }, 400);
    }

    const userId = randomId('user');
    await db.insert(users).values({
      id: userId,
      email: normalizedEmail,
      passwordHash: hashPassword(password),
      nickname: trimmedNickname,
      dob: dob || null,
      ...starterUserValues()
    });
    await insertStarterBubbleTypes(userId);

    return respondWithSession(c, userId);
  } catch (error) {
    if (isUniqueViolation(error)) {
      return c.json({ success: false, error: 'This email or username was just taken. Please choose another.' }, 409);
    }
    console.error('Simple registration error:', error);
    return c.json({ success: false, error: 'Registration failed. Please try again.' }, 500);
  }
});

// 2. Request OTP Code (for Login or Signup)
const RequestOtpSchema = z.object({
  email: z.string().email(),
  purpose: z.enum(['login', 'signup']).default('signup')
});

authRoutes.post('/otp/request', zValidator('json', RequestOtpSchema), async (c) => {
  const { email, purpose } = c.req.valid('json');
  const normalizedEmail = email.toLowerCase().trim();

  if (!(await checkDatabaseConnection())) return dbUnavailable(c);

  try {
    const existingUsers = await db.select({ id: users.id }).from(users).where(eq(users.email, normalizedEmail));

    if (purpose === 'login' && existingUsers.length === 0) {
      return c.json({ success: false, error: 'No account found with this email. Please begin your journey to create one.' }, 404);
    }
    if (purpose === 'signup' && existingUsers.length > 0) {
      return c.json({ success: false, error: 'An account with this email already exists. Please sign in.' }, 409);
    }

    // Throttle: one code per minute, five per hour, per email and purpose.
    const recent = await db
      .select({ createdAt: authOtps.createdAt })
      .from(authOtps)
      .where(
        and(
          eq(authOtps.email, normalizedEmail),
          eq(authOtps.purpose, purpose),
          gte(authOtps.createdAt, new Date(Date.now() - 60 * 60 * 1000))
        )
      )
      .orderBy(desc(authOtps.createdAt));

    if (recent[0] && Date.now() - recent[0].createdAt.getTime() < OTP_RESEND_COOLDOWN_MS) {
      return c.json({ success: false, error: 'A code was just sent. Please wait a minute before requesting another.' }, 429);
    }
    if (recent.length >= OTP_MAX_PER_HOUR) {
      return c.json({ success: false, error: 'Too many codes requested. Please rest a while and try again later.' }, 429);
    }

    // Only the newest code stays valid.
    await db
      .update(authOtps)
      .set({ usedAt: new Date() })
      .where(and(eq(authOtps.email, normalizedEmail), eq(authOtps.purpose, purpose), isNull(authOtps.usedAt)));

    const code = crypto.randomInt(100000, 1000000).toString();
    const otpId = randomId('otp');
    await db.insert(authOtps).values({
      id: otpId,
      email: normalizedEmail,
      code,
      purpose,
      expiresAt: new Date(Date.now() + OTP_TTL_MS)
    });

    const sendResult = await sendOtpEmail(normalizedEmail, code, purpose);
    if (!sendResult.success) {
      await db.delete(authOtps).where(eq(authOtps.id, otpId));
      return c.json({ success: false, error: 'We could not send the verification email right now. Please try again shortly.' }, 502);
    }

    return c.json({
      success: true,
      message: `A 6-digit verification code has been dispatched to ${normalizedEmail}.`,
      // Exposed only to the automated test runner, never in development or production.
      ...(process.env.NODE_ENV === 'test' ? { testCode: code } : {})
    });
  } catch (error) {
    console.error('OTP request error:', error);
    return c.json({ success: false, error: 'Failed to dispatch verification code.' }, 500);
  }
});

// 3. Verify OTP for Returning User Login (Passwordless)
const VerifyLoginOtpSchema = z.object({
  email: z.string().email(),
  code: z.string().min(4).max(8)
});

authRoutes.post('/otp/verify-login', zValidator('json', VerifyLoginOtpSchema), async (c) => {
  const { email, code } = c.req.valid('json');
  const normalizedEmail = email.toLowerCase().trim();

  if (!(await checkDatabaseConnection())) return dbUnavailable(c);

  try {
    const [u] = await db.select({ id: users.id }).from(users).where(eq(users.email, normalizedEmail));
    if (!u) {
      return c.json({ success: false, error: 'User profile not found. Please complete registration.' }, 404);
    }

    if (!(await consumeOtp(normalizedEmail, code, 'login'))) {
      return c.json({ success: false, error: 'Invalid or expired verification code.' }, 400);
    }

    return respondWithSession(c, u.id);
  } catch (error) {
    console.error('Verify login error:', error);
    return c.json({ success: false, error: 'Verification failed.' }, 500);
  }
});

// 4. Complete Mindful Onboarding Registration
const OnboardSchema = z.object({
  email: z.string().email(),
  code: z.string().min(4).max(8),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  nickname: z.string().min(2, 'Name must be at least 2 characters').max(40),
  dob: z.string().min(1, 'Date of birth is required'),
  age: z.number().min(1).max(120),
  pronouns: z.string().default('they/them'),
  location: z.string().min(2, 'Location is required'),
  latitude: z.number().optional(),
  longitude: z.number().optional(),
  bio: z.string().max(500).default(''),
  languages: LanguagesSchema.default(['English']),
  exchangeInterest: z.string().max(200).default(''),
  hobbies: z.array(HobbySchema).min(3, 'Select at least 3 hobbies').max(8),
  avatar: AvatarSchema.optional(),
  firstBubble: z.object({
    title: z.string().min(1).max(120),
    content: z.string().min(1).max(2000),
    bubbleType: z.enum(['thought', 'echo']).default('thought'),
    bubbleColor: BubbleColorSchema.default('#8D7B68')
  }).optional()
});

authRoutes.post('/onboard', zValidator('json', OnboardSchema), async (c) => {
  const data = c.req.valid('json');
  const normalizedEmail = data.email.toLowerCase().trim();
  const nickname = data.nickname.trim();

  if (data.firstBubble) {
    // The debut bubble follows the same public-airspace rules as any other bubble
    const titleCheck = analyzeTitle(data.firstBubble.title);
    const contentCheck = analyzeContent(data.firstBubble.content);
    if (!titleCheck.isValid || !contentCheck.isClean) {
      return c.json(
        {
          success: false,
          error: titleCheck.rephraseMessage || contentCheck.rephraseGuidance || 'Bubble does not meet mindful guidelines.'
        },
        400
      );
    }
  }

  if (!(await checkDatabaseConnection())) return dbUnavailable(c);

  try {
    const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, normalizedEmail));
    if (existing.length > 0) {
      return c.json({ success: false, error: 'An account with this email is already registered.' }, 409);
    }
    if (await isNicknameTaken(nickname)) {
      return c.json({ success: false, error: 'This name is already taken. Please choose another.' }, 409);
    }

    if (!(await consumeOtp(normalizedEmail, data.code, 'signup'))) {
      return c.json({ success: false, error: 'Invalid or expired verification code.' }, 400);
    }

    const userId = randomId('user');
    const today = todayStr();

    // User begins at Level 1, 0 XP, 100ml vial - 25ml for first bubble = 75ml
    const initialVial = data.firstBubble ? 75 : 100;
    const initialExp = data.firstBubble ? 25 : 0; // Award 25 XP for blowing debut bubble

    await db.insert(users).values({
      id: userId,
      email: normalizedEmail,
      passwordHash: hashPassword(data.password),
      nickname,
      dob: data.dob,
      age: data.age,
      pronouns: data.pronouns.trim() || 'they/them',
      location: data.location.trim(),
      latitude: data.latitude,
      longitude: data.longitude,
      bio: data.bio.trim(),
      languages: data.languages,
      exchangeInterest: data.exchangeInterest.trim(),
      avatar: data.avatar ?? NEUTRAL_AVATAR,
      breathLevel: 1,
      breathExp: initialExp,
      dailyBreathEnergy: 100,
      mixtureVialMl: initialVial,
      lastDewRefillDate: today,
      dailyBurstsRemaining: 3,
      dailyBurstsResetDate: today,
      lastBubblePublishedAt: data.firstBubble ? Date.now() : null,
      moderationWarningsCount: 0,
      suspendedUntil: null
    });

    const uniqueHobbies = [...new Set(data.hobbies)];
    await db.insert(userHobbies).values(
      uniqueHobbies.map((h) => ({ id: `uh_${userId}_${h.replace(/\s+/g, '_')}`, userId, hobby: h }))
    );
    await insertStarterBubbleTypes(userId);

    // If first debut bubble was blown during ritual, publish it to airspace
    let debutBubbleId: string | null = null;
    if (data.firstBubble) {
      debutBubbleId = randomId('bubble');
      await db.insert(bubbles).values({
        id: debutBubbleId,
        authorId: userId,
        title: data.firstBubble.title,
        content: data.firstBubble.content,
        bubbleType: data.firstBubble.bubbleType,
        bubbleColor: data.firstBubble.bubbleColor,
        breathEffort: 'balanced',
        mixtureEssence: 'Starter Solution',
        latitude: data.latitude,
        longitude: data.longitude,
        isUserBubble: true,
        moderationStatus: 'clean',
        distanceKm: 0
      });

      await db.insert(bubbleHobbies).values(
        uniqueHobbies.slice(0, 3).map((h) => ({
          id: `bh_${debutBubbleId}_${h.replace(/\s+/g, '_')}`,
          bubbleId: debutBubbleId!,
          hobby: h
        }))
      );
    }

    return respondWithSession(c, userId, { debutBubbleId });
  } catch (error) {
    if (isUniqueViolation(error)) {
      return c.json({ success: false, error: 'This email or name was just taken. Please choose another.' }, 409);
    }
    console.error('Onboard registration error:', error);
    return c.json({ success: false, error: 'Registration failed. Please try again.' }, 500);
  }
});

// 5. Logout
authRoutes.post('/logout', async (c) => {
  const token = getRequestToken(c);
  if (token) {
    try {
      await revokeSession(token);
    } catch (error) {
      console.error('Logout revoke failed:', error);
    }
  }
  clearSessionCookie(c);
  return c.json({ success: true, message: 'Logged out peacefully.' });
});
