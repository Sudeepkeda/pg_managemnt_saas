import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { files } from '../db/schema';
import { env } from '../env';
import { router } from '../lib/context';
import { forbidden, invalid, notFound } from '../lib/http';

const MAX_SIZE = 5 * 1024 * 1024;

/** Detects the real type from the file's bytes. The client's content type and extension are not trusted. */
function sniff(bytes: Uint8Array): { mime: string; ext: string } | null {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (starts(0xff, 0xd8, 0xff)) return { mime: 'image/jpeg', ext: 'jpg' };
  if (starts(0x89, 0x50, 0x4e, 0x47)) return { mime: 'image/png', ext: 'png' };
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return { mime: 'image/webp', ext: 'webp' };
  if (starts(0x25, 0x50, 0x44, 0x46)) return { mime: 'application/pdf', ext: 'pdf' };
  return null;
}

const r = router();

r.post('/', async (c) => {
  const user = c.get('user');
  if (!user.tenantId) throw forbidden();
  const form = await c.req.parseBody().catch(() => null);
  const file = form?.file;
  if (!(file instanceof File)) throw invalid('Choose a file to upload');
  if (file.size > MAX_SIZE) throw invalid('Files must be 5 MB or smaller');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniff(bytes);
  if (!type) throw invalid('Upload a JPG, PNG, WebP or PDF file');

  // Only staff can publish to the whole tenant, for example the UPI QR code and property photos.
  const visibility = form?.visibility === 'tenant' && user.role !== 'student' ? 'tenant' : 'private';
  const id = randomUUID();
  const storageKey = join(user.tenantId, `${id}.${type.ext}`);
  const path = join(env.dataDir, 'uploads', storageKey);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes);
  const [row] = await c.get('db')
    .insert(files)
    .values({ id, tenantId: user.tenantId, uploadedByUserId: user.id, visibility, mime: type.mime, size: file.size, storageKey, originalName: file.name.slice(0, 200) })
    .returning();
  return c.json({ file: { id: row.id, mime: row.mime, size: row.size, originalName: row.originalName } }, 201);
});

r.get('/:id', async (c) => {
  const user = c.get('user');
  if (!user.tenantId) throw forbidden();
  const [row] = await c.get('db').select().from(files).where(and(eq(files.id, c.req.param('id')), eq(files.tenantId, user.tenantId))).limit(1);
  if (!row) throw notFound('File');
  if (user.role === 'student' && row.visibility !== 'tenant' && row.uploadedByUserId !== user.id) throw notFound('File');
  const data = await readFile(join(env.dataDir, 'uploads', row.storageKey));
  return new Response(new Uint8Array(data), {
    headers: { 'Content-Type': row.mime, 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline', 'Cache-Control': 'private, max-age=3600' },
  });
});

export default r;
