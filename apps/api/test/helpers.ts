import { addDays, todayIST } from '@pg/shared';
import { createApp } from '../src/app';
import { createDb, type Db } from '../src/db/client';
import { users } from '../src/db/schema';
import { hashPassword } from '../src/lib/crypto';
import { resetRateLimits } from '../src/lib/http';

export interface Harness {
  db: Db;
  call: (method: string, path: string, token?: string | null, body?: unknown) => Promise<{ status: number; data: any; res: Response }>;
  superToken: string;
}

let counter = 0;
/** A unique valid Indian mobile number per call, so tests never collide. */
export const nextPhone = () => `9${String(100000000 + ++counter).slice(0, 9)}`;

export async function createHarness(): Promise<Harness> {
  const db = await createDb({ memory: true });
  const app = createApp(db);
  const call: Harness['call'] = async (method, path, token, body) => {
    resetRateLimits();
    const isForm = body instanceof FormData;
    const res = await app.request(`/api${path}`, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}) },
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    });
    const type = res.headers.get('content-type') ?? '';
    const data = type.includes('json') ? await res.clone().json() : null;
    return { status: res.status, data, res };
  };
  await db.insert(users).values({ role: 'super_admin', name: 'Root', email: 'root@test.dev', passwordHash: await hashPassword('rootpassword') });
  const login = await call('POST', '/auth/login', null, { identifier: 'root@test.dev', password: 'rootpassword' });
  return { db, call, superToken: login.data.token };
}

export async function ok(promise: ReturnType<Harness['call']>, status?: number) {
  const result = await promise;
  if (status ? result.status !== status : result.status >= 300) {
    throw new Error(`Expected success, got ${result.status}: ${JSON.stringify(result.data)}`);
  }
  return result.data;
}

/** Registers an owner with one property, a building, a floor and a room with `beds` beds. */
export async function setupOwner(h: Harness, name = 'Owner', beds = 4) {
  const phone = nextPhone();
  const reg = await ok(h.call('POST', '/auth/register-owner', null, { businessName: `${name} PGs`, ownerName: name, phone, email: `${phone}@test.dev`, password: 'password123' }), 201);
  const token: string = reg.token;
  const { property } = await ok(h.call('POST', '/properties', token, { name: `${name} PG`, address: '1 Test Road', phone: nextPhone(), type: 'coliving' }), 201);
  const { building } = await ok(h.call('POST', '/buildings', token, { propertyId: property.id, name: 'Main' }), 201);
  const { floor } = await ok(h.call('POST', '/floors', token, { buildingId: building.id, name: 'Ground' }), 201);
  const { room } = await ok(h.call('POST', '/rooms', token, { floorId: floor.id, number: '101', capacity: beds, defaultRent: 900000 }), 201);
  const structure = await ok(h.call('GET', `/structure?propertyId=${property.id}`, token));
  const bedIds: string[] = structure.buildings[0].floors[0].rooms[0].beds.map((b: any) => b.id);
  return { token, phone, property, building, floor, room, bedIds, tenantId: reg.tenant.id as string };
}

/** Adds a student and walks them through invitation and OTP. Returns the student's own session. */
export async function addStudent(h: Harness, owner: Awaited<ReturnType<typeof setupOwner>>, bedIndex = 0, overrides: Record<string, unknown> = {}) {
  const phone = nextPhone();
  const { student, inviteUrl } = await ok(h.call('POST', '/students', owner.token, {
    propertyId: owner.property.id, name: `Student ${phone.slice(-3)}`, phone, joiningDate: addDays(todayIST(), -60), bedId: owner.bedIds[bedIndex], monthlyRent: 900000, ...overrides,
  }), 201);
  const inviteToken = inviteUrl.split('/').pop();
  const { devCode } = await ok(h.call('POST', `/auth/invite/${inviteToken}/otp`));
  const session = await ok(h.call('POST', `/auth/invite/${inviteToken}/verify`, null, { code: devCode }));
  return { student, phone, token: session.token as string, inviteToken };
}

export function pngForm() {
  const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const form = new FormData();
  form.append('file', new File([bytes], 'proof.png', { type: 'image/png' }));
  return form;
}

export const utr = () => `UTR${Date.now()}${++counter}`;
