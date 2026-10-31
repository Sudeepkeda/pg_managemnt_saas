import {
  bedCreateSchema,
  bedUpdateSchema,
  buildingSchema,
  floorSchema,
  propertySchema,
  propertySettingsSchema,
  roomSchema,
  roomUpdateSchema,
} from '@pg/shared';
import { and, asc, count, eq } from 'drizzle-orm';
import { beds, buildings, floors, properties, rooms, students } from '../db/schema';
import { allowedPropertyIds, inProperties, loadProperty, requirePerm, requireRole, router, scopedPropertyIds, tenantId, type Ctx } from '../lib/context';
import { conflict, invalid, isUniqueViolation, notFound, parseBody } from '../lib/http';
import { logActivity } from '../lib/notify';

const r = router();
const staffOnly = requireRole('owner', 'staff');
// These routers share the /api prefix with routes students may use, so the guard is per path rather than '*'.
for (const path of ['/properties', '/properties/*', '/structure', '/beds/*', '/buildings', '/floors', '/rooms', '/rooms/*']) r.use(path, staffOnly);

// --- Property profile -----------------------------------------------------------------------------

r.get('/properties', async (c) => {
  const ids = await allowedPropertyIds(c);
  const rows = await c.get('db').select().from(properties).where(inProperties(properties.id, ids)).orderBy(asc(properties.createdAt));
  return c.json({ properties: rows });
});

r.post('/properties', requireRole('owner'), async (c) => {
  const input = await parseBody(c, propertySchema);
  const db = c.get('db');
  const [row] = await db.insert(properties).values({ ...input, tenantId: tenantId(c) }).returning();
  await logActivity(db, c.get('user'), { action: 'property.created', propertyId: row.id, entityType: 'property', entityId: row.id, summary: `Added ${row.name}` });
  return c.json({ property: row }, 201);
});

r.get('/properties/:id', async (c) => c.json({ property: await loadProperty(c, c.req.param('id')) }));

r.patch('/properties/:id', requirePerm('property'), async (c) => {
  const property = await loadProperty(c, c.req.param('id'));
  const input = await parseBody(c, propertySchema);
  const [row] = await c.get('db').update(properties).set(input).where(eq(properties.id, property.id)).returning();
  return c.json({ property: row });
});

r.patch('/properties/:id/settings', requirePerm('property'), async (c) => {
  const property = await loadProperty(c, c.req.param('id'));
  const input = await parseBody(c, propertySettingsSchema);
  const db = c.get('db');
  const [row] = await db.update(properties).set({ ...input, upiId: input.upiId === '' ? null : input.upiId }).where(eq(properties.id, property.id)).returning();
  await logActivity(db, c.get('user'), { action: 'property.settings_updated', propertyId: property.id, entityType: 'property', entityId: property.id, summary: `Updated payment and rent settings for ${property.name}` });
  return c.json({ property: row });
});

// --- Buildings, floors, rooms and beds ------------------------------------------------------------

r.get('/structure', async (c) => {
  const ids = await scopedPropertyIds(c);
  const db = c.get('db');
  const [buildingRows, floorRows, roomRows, bedRows, studentRows] = await Promise.all([
    db.select().from(buildings).where(inProperties(buildings.propertyId, ids)).orderBy(asc(buildings.createdAt)),
    db.select().from(floors).where(inProperties(floors.propertyId, ids)).orderBy(asc(floors.createdAt)),
    db.select().from(rooms).where(inProperties(rooms.propertyId, ids)).orderBy(asc(rooms.number)),
    db.select().from(beds).where(inProperties(beds.propertyId, ids)).orderBy(asc(beds.number)),
    db.select({ id: students.id, name: students.name, phone: students.phone, bedId: students.bedId, status: students.status, monthlyRent: students.monthlyRent })
      .from(students).where(inProperties(students.propertyId, ids)),
  ]);
  const occupant = new Map(studentRows.filter((s) => s.bedId).map((s) => [s.bedId!, s]));
  const tree = buildingRows.map((b) => ({
    ...b,
    floors: floorRows.filter((f) => f.buildingId === b.id).map((f) => ({
      ...f,
      rooms: roomRows.filter((room) => room.floorId === f.id).map((room) => ({
        ...room,
        beds: bedRows.filter((bed) => bed.roomId === room.id).map((bed) => ({ ...bed, student: occupant.get(bed.id) ?? null })),
      })),
    })),
  }));
  const summary = {
    rooms: roomRows.length,
    beds: bedRows.length,
    vacant: bedRows.filter((b) => b.status === 'vacant').length,
    occupied: bedRows.filter((b) => b.status === 'occupied').length,
    maintenance: bedRows.filter((b) => b.status === 'maintenance').length,
  };
  return c.json({ buildings: tree, summary });
});

r.get('/beds/vacant', async (c) => {
  const ids = await scopedPropertyIds(c);
  const rows = await c.get('db')
    .select({ id: beds.id, number: beds.number, rent: beds.rent, roomId: rooms.id, roomNumber: rooms.number, propertyId: beds.propertyId, floorName: floors.name, buildingName: buildings.name })
    .from(beds)
    .innerJoin(rooms, eq(rooms.id, beds.roomId))
    .innerJoin(floors, eq(floors.id, rooms.floorId))
    .innerJoin(buildings, eq(buildings.id, floors.buildingId))
    .where(and(inProperties(beds.propertyId, ids), eq(beds.status, 'vacant')))
    .orderBy(asc(rooms.number), asc(beds.number));
  return c.json({ beds: rows });
});

r.post('/buildings', requirePerm('rooms'), async (c) => {
  const input = await parseBody(c, buildingSchema);
  await loadProperty(c, input.propertyId);
  const [row] = await c.get('db').insert(buildings).values({ ...input, tenantId: tenantId(c) }).returning();
  return c.json({ building: row }, 201);
});

async function loadInTenant<T extends { id: any; tenantId: any; propertyId: any }>(c: Ctx, table: T, id: string, label: string) {
  const [row] = await c.get('db').select().from(table as any).where(and(eq(table.id, id), eq(table.tenantId, tenantId(c)))).limit(1);
  const found = row as any;
  if (!found || !(await allowedPropertyIds(c)).includes(found.propertyId)) throw notFound(label);
  return found;
}

r.post('/floors', requirePerm('rooms'), async (c) => {
  const input = await parseBody(c, floorSchema);
  const building = await loadInTenant(c, buildings, input.buildingId, 'Building');
  const [row] = await c.get('db').insert(floors).values({ ...input, tenantId: tenantId(c), propertyId: building.propertyId }).returning();
  return c.json({ floor: row }, 201);
});

r.post('/rooms', requirePerm('rooms'), async (c) => {
  const input = await parseBody(c, roomSchema);
  const floor = await loadInTenant(c, floors, input.floorId, 'Floor');
  try {
    const room = await c.get('db').transaction(async (tx) => {
      const [created] = await tx.insert(rooms).values({ ...input, tenantId: tenantId(c), propertyId: floor.propertyId }).returning();
      const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      await tx.insert(beds).values(
        Array.from({ length: input.capacity }, (_, i) => ({
          tenantId: tenantId(c),
          propertyId: floor.propertyId,
          roomId: created.id,
          number: letters[i] ?? String(i + 1),
          rent: input.defaultRent,
        })),
      );
      return created;
    });
    return c.json({ room }, 201);
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict(`Room ${input.number} already exists in this PG`);
    throw error;
  }
});

r.patch('/rooms/:id', requirePerm('rooms'), async (c) => {
  const room = await loadInTenant(c, rooms, c.req.param('id'), 'Room');
  const input = await parseBody(c, roomUpdateSchema);
  try {
    const [row] = await c.get('db').update(rooms).set(input).where(eq(rooms.id, room.id)).returning();
    return c.json({ room: row });
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict(`Room ${input.number} already exists in this PG`);
    throw error;
  }
});

r.delete('/rooms/:id', requirePerm('rooms'), async (c) => {
  const room = await loadInTenant(c, rooms, c.req.param('id'), 'Room');
  const db = c.get('db');
  const [{ n }] = await db.select({ n: count() }).from(beds).where(and(eq(beds.roomId, room.id), eq(beds.status, 'occupied')));
  if (n > 0) throw invalid('Move the students out of this room before deleting it');
  try {
    await db.transaction(async (tx) => {
      await tx.delete(beds).where(eq(beds.roomId, room.id));
      await tx.delete(rooms).where(eq(rooms.id, room.id));
    });
  } catch {
    // Allocation history references these beds and must survive.
    throw invalid('This room has student history and cannot be deleted. Mark its beds as under maintenance instead.');
  }
  return c.json({ ok: true });
});

r.post('/rooms/:id/beds', requirePerm('rooms'), async (c) => {
  const room = await loadInTenant(c, rooms, c.req.param('id'), 'Room');
  const input = await parseBody(c, bedCreateSchema);
  const db = c.get('db');
  try {
    const bed = await db.transaction(async (tx) => {
      const [row] = await tx.insert(beds).values({ ...input, tenantId: tenantId(c), propertyId: room.propertyId, roomId: room.id }).returning();
      const [{ n }] = await tx.select({ n: count() }).from(beds).where(eq(beds.roomId, room.id));
      await tx.update(rooms).set({ capacity: n }).where(eq(rooms.id, room.id));
      return row;
    });
    return c.json({ bed }, 201);
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict(`Bed ${input.number} already exists in this room`);
    throw error;
  }
});

r.patch('/beds/:id', requirePerm('rooms'), async (c) => {
  const bed = await loadInTenant(c, beds, c.req.param('id'), 'Bed');
  const input = await parseBody(c, bedUpdateSchema);
  const db = c.get('db');
  if (input.status && input.status !== bed.status) {
    const [occupant] = await db.select({ name: students.name }).from(students).where(eq(students.bedId, bed.id)).limit(1);
    if (occupant) throw invalid(`${occupant.name} is in this bed. Transfer or check them out first.`);
    if (input.status === 'occupied') throw invalid('Allocate a student to mark this bed as occupied');
  }
  const [row] = await db.update(beds).set(input).where(eq(beds.id, bed.id)).returning();
  return c.json({ bed: row });
});

r.delete('/beds/:id', requirePerm('rooms'), async (c) => {
  const bed = await loadInTenant(c, beds, c.req.param('id'), 'Bed');
  if (bed.status === 'occupied') throw invalid('Move the student out of this bed first');
  const db = c.get('db');
  try {
    await db.transaction(async (tx) => {
      await tx.delete(beds).where(eq(beds.id, bed.id));
      const [{ n }] = await tx.select({ n: count() }).from(beds).where(eq(beds.roomId, bed.roomId));
      await tx.update(rooms).set({ capacity: n }).where(eq(rooms.id, bed.roomId));
    });
  } catch {
    throw invalid('This bed has student history and cannot be deleted. Mark it as under maintenance instead.');
  }
  return c.json({ ok: true });
});

export default r;
