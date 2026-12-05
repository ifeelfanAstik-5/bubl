import crypto from 'crypto';
import type { Context } from 'hono';
import { eq, and, gt } from 'drizzle-orm';
import { db } from '../db';
import { sessions } from '../db/schema';

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const SLIDE_INTERVAL_MS = 24 * 60 * 60 * 1000; // extend expiry at most once a day
const COOKIE_NAME = 'bubl_session';

const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

/**
 * Cross-site deploys (Vercel frontend + Railway API) need SameSite=None; Secure for the cookie
 * to be sent at all. Bearer tokens remain the primary mechanism; the cookie is a fallback.
 */
function cookieAttributes(maxAgeSeconds: number): string {
  const isProd = process.env.NODE_ENV === 'production';
  const sameSite = isProd ? 'SameSite=None; Secure' : 'SameSite=Lax';
  return `Path=/; HttpOnly; ${sameSite}; Max-Age=${maxAgeSeconds}`;
}

export async function createSession(userId: string): Promise<string> {
  const token = crypto.randomBytes(32).toString('base64url');
  await db.insert(sessions).values({
    id: hashToken(token),
    userId,
    expiresAt: new Date(Date.now() + SESSION_TTL_MS)
  });
  return token;
}

export async function resolveSession(token: string): Promise<string | null> {
  if (!token) return null;
  const id = hashToken(token);
  const rows = await db
    .select()
    .from(sessions)
    .where(and(eq(sessions.id, id), gt(sessions.expiresAt, new Date())));
  const session = rows[0];
  if (!session) return null;

  if (Date.now() - session.lastSeenAt.getTime() > SLIDE_INTERVAL_MS) {
    await db
      .update(sessions)
      .set({ lastSeenAt: new Date(), expiresAt: new Date(Date.now() + SESSION_TTL_MS) })
      .where(eq(sessions.id, id));
  }
  return session.userId;
}

export async function revokeSession(token: string): Promise<void> {
  if (!token) return;
  await db.delete(sessions).where(eq(sessions.id, hashToken(token)));
}

/** Extracts the raw session token from the Bearer header, falling back to the cookie. */
export function getRequestToken(c: Context): string | null {
  const authHeader = c.req.header('Authorization');
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.substring(7).trim();
    if (token) return token;
  }
  const cookieHeader = c.req.header('Cookie') || '';
  const match = cookieHeader.match(new RegExp(`${COOKIE_NAME}=([^;]+)`));
  return match ? match[1] : null;
}

/** Creates a session for the user and attaches the fallback cookie. Returns the bearer token. */
export async function issueSession(c: Context, userId: string): Promise<string> {
  const token = await createSession(userId);
  c.header('Set-Cookie', `${COOKIE_NAME}=${token}; ${cookieAttributes(SESSION_TTL_MS / 1000)}`);
  return token;
}

export function clearSessionCookie(c: Context): void {
  c.header('Set-Cookie', `${COOKIE_NAME}=; ${cookieAttributes(0)}`);
}
