import argon2 from 'argon2';
import { pool } from '../../db/pool.js';
import { env } from '../../lib/env.js';

export async function seedAdmin() {
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD) return;
  await pool.query(
    "INSERT INTO users(role,email,password_hash) VALUES('admin',$1,$2) ON CONFLICT (email) DO NOTHING",
    [env.ADMIN_EMAIL.toLowerCase(), await argon2.hash(env.ADMIN_PASSWORD)]);
}