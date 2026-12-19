import { Global, Inject, Injectable, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { resolve } from 'node:path';
import { env } from '../config/env.js';
import * as schema from './schema/index.js';

export const PG_POOL = Symbol('PG_POOL');
export const DB = Symbol('DB');
export type Database = NodePgDatabase<typeof schema>;

@Injectable()
class PoolLifecycle implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}
  async onApplicationShutdown() { await this.pool.end(); }
}

/** Applies pending SQL migrations from backend/drizzle (the Flyway equivalent). */
export async function runMigrations(db: Database) {
  const logger = new Logger('Migrations');
  await migrate(db, { migrationsFolder: resolve(process.cwd(), 'drizzle'), migrationsSchema: 'public', migrationsTable: 'schema_migrations' });
  logger.log('Database schema is up to date');
}

@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      useFactory: () =>
        new Pool({
          host: env.DB_HOST, port: env.DB_PORT, database: env.DB_NAME,
          user: env.DB_USER, password: env.DB_PASSWORD,
          max: 10, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 3_000,
        }),
    },
    { provide: DB, inject: [PG_POOL], useFactory: (pool: Pool) => drizzle(pool, { schema }) },
    PoolLifecycle,
  ],
  exports: [PG_POOL, DB],
})
export class DatabaseModule {}
