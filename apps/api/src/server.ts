import { serve } from '@hono/node-server';
import { createApp } from './app';
import { ensureSuperAdmin } from './db/bootstrap';
import { createDb } from './db/client';
import { env } from './env';
import { startScheduler } from './services/jobs';

const db = await createDb();
await ensureSuperAdmin(db);
const app = createApp(db);
if (env.jobsEnabled) startScheduler(db);

serve({ fetch: app.fetch, port: env.port }, (info) => {
  console.log(`PG Manager API listening on http://localhost:${info.port}`);
});
