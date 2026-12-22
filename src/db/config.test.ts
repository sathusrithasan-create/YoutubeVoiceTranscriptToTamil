import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePostgresConfig } from './config.ts';

test('resolvePostgresConfig prefers discrete Supabase PostgreSQL parameters when configured', () => {
  const resolved = resolvePostgresConfig({
    SUPABASE_PG_HOST: 'aws-0-ap-southeast-1.pooler.supabase.com',
    SUPABASE_PG_PORT: '6543',
    SUPABASE_PG_USER: 'postgres.abcdefghijklmnop',
    SUPABASE_PG_PASSWORD: 'test-password',
    SUPABASE_PG_DATABASE: 'postgres',
    SQL_HOST: '/app/cloudsql/example:asia-southeast1:instance',
    SQL_USER: 'cloudsql-user',
    SQL_PASSWORD: 'cloudsql-password',
    SQL_DB_NAME: 'cloud_sql_development_database',
  });

  assert.equal(resolved.provider, 'supabase');
  assert.equal(resolved.poolConfig.host, 'aws-0-ap-southeast-1.pooler.supabase.com');
  assert.equal(resolved.poolConfig.port, 6543);
  assert.equal(resolved.poolConfig.user, 'postgres.abcdefghijklmnop');
  assert.equal(resolved.poolConfig.database, 'postgres');
  assert.deepEqual(resolved.poolConfig.ssl, { rejectUnauthorized: false });
  assert.equal(resolved.poolConfig.max, 10);
});

test('resolvePostgresConfig lowers pool size on Vercel serverless for Supabase pooler', () => {
  const resolved = resolvePostgresConfig({
    VERCEL: '1',
    SUPABASE_PG_HOST: 'aws-0-ap-southeast-1.pooler.supabase.com',
    SUPABASE_PG_USER: 'postgres.demo',
    SUPABASE_PG_PASSWORD: 'secret',
  });

  assert.equal(resolved.provider, 'supabase');
  assert.equal(resolved.poolConfig.port, 6543);
  assert.equal(resolved.poolConfig.database, 'postgres');
  assert.equal(resolved.poolConfig.max, 5);
});

test('resolvePostgresConfig falls back to Cloud SQL SQL_* parameters when Supabase is unset', () => {
  const resolved = resolvePostgresConfig({
    SQL_HOST: '/app/cloudsql/project:asia-southeast1:instance',
    SQL_USER: 'app_user',
    SQL_PASSWORD: 'app_password',
    SQL_DB_NAME: 'cloud_sql_development_database',
    SQL_SSL: 'false',
  });

  assert.equal(resolved.provider, 'cloudsql');
  assert.equal(resolved.poolConfig.host, '/app/cloudsql/project:asia-southeast1:instance');
  assert.equal(resolved.poolConfig.user, 'app_user');
  assert.equal(resolved.poolConfig.database, 'cloud_sql_development_database');
  assert.equal(resolved.poolConfig.ssl, undefined);
});
