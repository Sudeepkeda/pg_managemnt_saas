import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import type { Db } from './db/client';
import { env } from './env';
import { authenticate, type AppEnv } from './lib/context';
import { AppError } from './lib/http';
import admin from './routes/admin';
import auth from './routes/auth';
import billing from './routes/billing';
import files from './routes/files';
import operations from './routes/operations';
import portal from './routes/portal';
import propertyRoutes from './routes/properties';
import studentRoutes from './routes/students';

export function createApp(db: Db) {
  const app = new Hono<AppEnv>();
  app.use('*', secureHeaders());
  app.use('/api/*', cors({ origin: (origin) => (!env.isProd || env.corsOrigins.includes(origin) ? origin : null), allowHeaders: ['Authorization', 'Content-Type'], allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'] }));
  app.use('/api/*', bodyLimit({ maxSize: 8 * 1024 * 1024, onError: () => { throw new AppError(413, 'That upload is too large'); } }));
  app.use('*', async (c, next) => {
    c.set('db', db);
    await next();
  });

  app.onError((error, c) => {
    if (error instanceof AppError) {
      return c.json({ error: error.message, code: error.code, fields: error.fields }, error.status as 400);
    }
    console.error(error);
    return c.json({ error: 'Something went wrong. Please try again.' }, 500);
  });
  app.notFound((c) => c.json({ error: 'Not found' }, 404));

  app.get('/api/health', (c) => c.json({ ok: true }));
  app.route('/api/auth', auth);
  // Everything registered after this line requires a valid session and a usable subscription.
  app.use('/api/*', authenticate);
  app.route('/api/admin', admin);
  app.route('/api/portal', portal);
  app.route('/api/files', files);
  app.route('/api', propertyRoutes);
  app.route('/api', studentRoutes);
  app.route('/api', billing);
  app.route('/api', operations);
  return app;
}
