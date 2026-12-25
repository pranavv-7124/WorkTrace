import { drizzle } from 'drizzle-orm/node-postgres';
import { Client } from 'pg';
import { connectionConfig, runMigrations } from './database/database.module.js';
import { deriveSecret, env } from './config/env.js';
import { copyLegacy } from './copy-legacy.js';

/**
 * Build-time database setup for hosted deployments (npm run db:migrate):
 * makes sure the AI service's restricted role exists, then applies migrations (which grant it only what it needs).
 */
const client = new Client(connectionConfig(true));
await client.connect();
try {
  const aiUser = 'worktrace_ai'; // the migrations grant this exact role its column-level rights
  const aiPassword = process.env.AI_DB_PASSWORD || (env.DATABASE_URL ? deriveSecret(env.DATABASE_URL, 'ai-db') : '');
  if (aiPassword) {
    const quoted = (await client.query('select quote_literal($1) as q', [aiPassword])).rows[0].q as string;
    const { rowCount } = await client.query('select 1 from pg_roles where rolname = $1', [aiUser]);
    try {
      await client.query(`${rowCount ? 'ALTER' : 'CREATE'} ROLE ${aiUser} LOGIN PASSWORD ${quoted}`);
      console.log(`Database role ${aiUser} is ready`);
    } catch (e) {
      // e.g. the role was made by another administrator: leave it as it is.
      console.warn(`Could not set up role ${aiUser} (${(e as Error).message}); keeping the existing one`);
    }
  } else {
    console.log('AI_DB_PASSWORD not set: skipping the AI service role');
  }
  await runMigrations(drizzle(client) as never);
  const moved = await copyLegacy(client);
  console.log(moved.copied ? `Copied from the previous database: ${JSON.stringify(moved.rows)}` : `No data copied (${moved.reason})`);
} finally {
  await client.end();
}
