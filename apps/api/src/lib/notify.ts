import type { Permission } from '@pg/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { activityLog, notifications, users } from '../db/schema';

interface NotificationInput {
  tenantId: string | null;
  type: string;
  title: string;
  body?: string;
  link?: string;
  dedupeKey?: string;
}

export async function notify(db: Tx, userId: string, input: NotificationInput) {
  await db.insert(notifications).values({ ...input, userId }).onConflictDoNothing();
}

/** Tells the owner and any staff member who both has the permission and is assigned to the property. */
export async function notifyManagers(db: Tx, tenantId: string, propertyId: string, permission: Permission, input: Omit<NotificationInput, 'tenantId'>) {
  const people = await db
    .select()
    .from(users)
    .where(and(eq(users.tenantId, tenantId), inArray(users.role, ['owner', 'staff']), eq(users.active, true)));
  for (const person of people) {
    const allowed = person.role === 'owner' || (person.permissions.includes(permission) && person.propertyIds.includes(propertyId));
    if (allowed) await notify(db, person.id, { ...input, tenantId });
  }
}

interface Actor {
  id: string;
  name: string;
  tenantId: string | null;
}

export async function logActivity(
  db: Tx,
  actor: Actor,
  entry: { action: string; propertyId?: string | null; entityType?: string; entityId?: string; summary?: string; tenantId?: string | null },
) {
  await db.insert(activityLog).values({
    tenantId: entry.tenantId ?? actor.tenantId,
    propertyId: entry.propertyId ?? null,
    actorUserId: actor.id,
    actorName: actor.name,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    summary: entry.summary,
  });
}
