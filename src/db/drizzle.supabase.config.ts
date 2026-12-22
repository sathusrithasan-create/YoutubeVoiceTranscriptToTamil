import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

const host = process.env['SUPABASE_PG_HOST']?.trim();
const portRaw = process.env['SUPABASE_PG_PORT']?.trim();
const port = portRaw ? Number(portRaw) : 5432;
const user = process.env['SUPABASE_PG_USER']?.trim();
const password = process.env['SUPABASE_PG_PASSWORD'];
const database = process.env['SUPABASE_PG_DATABASE']?.trim() || 'postgres';

if (!host) throw new Error('SUPABASE_PG_HOST must be set in environment variables.');
if (!user) throw new Error('SUPABASE_PG_USER must be set in environment variables.');
if (!password) throw new Error('SUPABASE_PG_PASSWORD must be set in environment variables.');

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './supabase/migrations',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: {
    host,
    port: Number.isInteger(port) && port > 0 ? port : 5432,
    user,
    password,
    database,
    ssl: { rejectUnauthorized: false },
  },
  verbose: true,
});
