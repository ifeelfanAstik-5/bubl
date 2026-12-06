import { and, eq, or, isNull, sql } from 'drizzle-orm';
import { db } from '../db';
import { connections } from '../db/schema';
import type { Friend } from '../../shared/types';
import type { DbExecutor } from './userState';

export type ConnectionRow = typeof connections.$inferSelect;

/** A pair of users always maps to one row: userAId is the smaller id. */
export function orderPair(x: string, y: string): { userAId: string; userBId: string } {
  return x < y ? { userAId: x, userBId: y } : { userAId: y, userBId: x };
}

export async function findConnection(me: string, other: string, ex: DbExecutor = db): Promise<ConnectionRow | null> {
  const { userAId, userBId } = orderPair(me, other);
  const rows = await ex
    .select()
    .from(connections)
    .where(and(eq(connections.userAId, userAId), eq(connections.userBId, userBId)));
  return rows[0] ?? null;
}

export const isSideA = (conn: ConnectionRow, me: string) => conn.userAId === me;

export const otherUserId = (conn: ConnectionRow, me: string) => (isSideA(conn, me) ? conn.userBId : conn.userAId);

/** When this user silently removed the connection (null while active for them). */
export const removedAtFor = (conn: ConnectionRow, userId: string) =>
  isSideA(conn, userId) ? conn.removedByAAt : conn.removedByBAt;

/** The connection as the viewer sees it: their own status and a viewer-relative handshake. */
export function viewOf(conn: ConnectionRow, me: string) {
  const h = conn.mediaHandshake;
  const mine = isSideA(conn, me);
  const status: Friend['status'] = removedAtFor(conn, me) ? 'removed' : 'active';
  return {
    status,
    mediaHandshake: {
      requestedByMe: mine ? h.aRequested : h.bRequested,
      approvedByMe: mine ? h.aApproved : h.bApproved,
      requestedByThem: mine ? h.bRequested : h.aRequested,
      approvedByThem: mine ? h.bApproved : h.aApproved
    }
  };
}

export const isMediaUnlocked = (conn: ConnectionRow) => conn.mediaHandshake.aApproved && conn.mediaHandshake.bApproved;

/** Number of connections this user has not removed on their side. */
export async function activeCount(userId: string): Promise<number> {
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(connections)
    .where(
      or(
        and(eq(connections.userAId, userId), isNull(connections.removedByAAt)),
        and(eq(connections.userBId, userId), isNull(connections.removedByBAt))
      )
    );
  return rows[0]?.count ?? 0;
}

/** Sets or clears this user's own removal timestamp. The other side is never touched. */
export async function setRemoved(conn: ConnectionRow, userId: string, removed: boolean) {
  const value = removed ? Date.now() : null;
  await db
    .update(connections)
    .set(isSideA(conn, userId) ? { removedByAAt: value } : { removedByBAt: value })
    .where(eq(connections.id, conn.id));
}
