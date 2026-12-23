import pg from 'pg';
import { readFileSync } from 'node:fs';
const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
await c.connect();
const { rows } = await c.query("SELECT to_regclass('public.users') t");
if (!rows[0].t) {
  await c.query(readFileSync('src/db/schema.sql', 'utf8'));
  console.log('schema applied');
}
await c.end();