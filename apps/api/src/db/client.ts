import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator';
import { drizzle as drizzlePg, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator';
import { existsSync } from 'node:fs';
import pg from 'pg';
import { env } from '../env';
import * as schema from './schema';

/** Same Postgres dialect either way; PGlite only saves installing a server for local development and tests. */
export type Db = NodePgDatabase<typeof schema>;
/** A database handle or an open transaction. Helpers take this so they can join the caller's transaction. */
export type Tx = Parameters<Parameters<Db['transaction']>[0]> [0] | Db;

function migrationsFolder() {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [join(here, 'drizzle'), resolve(here, '../../drizzle')];
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error('Migrations folder not found');
  return found;
}

export async function createDb(options: { memory?: boolean } = {}): Promise<Db> {
  if (env.databaseUrl && !options.memory) {
    const pool = new pg.Pool({ connectionString: env.databaseUrl });
    const db = drizzlePg(pool, { schema });
    await migratePg(db, { migrationsFolder: migrationsFolder() });
    return db;
  }
  if (env.isProd) throw new Error('DATABASE_URL must be set in production');
  let dataDir: string | undefined;
  if (!options.memory) {
    dataDir = join(env.dataDir, 'pg');
    mkdirSync(dataDir, { recursive: true });
  }
  const client = new PGlite(dataDir);
  const db = drizzlePglite(client, { schema });
  await migratePglite(db, { migrationsFolder: migrationsFolder() });
  return db as unknown as Db;
}
