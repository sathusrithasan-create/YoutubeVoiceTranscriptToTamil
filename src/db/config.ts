import type { PoolConfig } from 'pg';

export type PostgresProvider = 'supabase' | 'cloudsql';

export interface ResolvedPostgresConfig {
  provider: PostgresProvider;
  poolConfig: PoolConfig;
}

function parsePort(raw: string | undefined, fallback?: number): number | undefined {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 65535 ? parsed : fallback;
}

/**
 * Resolves discrete PostgreSQL connection parameters for pg.Pool.
 *
 * Priority:
 * 1. Supabase PostgreSQL when discrete SUPABASE_PG_HOST / SUPABASE_PG_USER / SUPABASE_PG_PASSWORD are set
 *    (supports both Supabase Transaction Pooler on port 6543 and Session Pooler on port 5432, with TLS enabled by default).
 * 2. AI Studio Cloud SQL discrete SQL_* parameters (Unix domain socket or hosted PostgreSQL host).
 */
export function resolvePostgresConfig(
  env: Record<string, string | undefined> = process.env,
): ResolvedPostgresConfig {
  const supabaseHost = env['SUPABASE_PG_HOST']?.trim();
  const supabaseUser = env['SUPABASE_PG_USER']?.trim();
  const supabasePassword = env['SUPABASE_PG_PASSWORD'];

  if (supabaseHost && supabaseUser && supabasePassword) {
    const port = parsePort(env['SUPABASE_PG_PORT'], 6543);
    const database = env['SUPABASE_PG_DATABASE']?.trim() || 'postgres';
    const disableSsl = env['SUPABASE_PG_SSL'] === 'false';
    const isServerless = env['VERCEL'] === '1';

    return {
      provider: 'supabase',
      poolConfig: {
        host: supabaseHost,
        port,
        user: supabaseUser,
        password: supabasePassword,
        database,
        ssl: disableSsl ? false : { rejectUnauthorized: false },
        max: isServerless ? 5 : 10,
        idleTimeoutMillis: isServerless ? 10000 : 30000,
        connectionTimeoutMillis: 15000,
      },
    };
  }

  const parsedPort = parsePort(env['SQL_PORT']);
  const useSsl = env['SQL_SSL'] === 'true';

  return {
    provider: 'cloudsql',
    poolConfig: {
      host: env['SQL_HOST'],
      port: parsedPort,
      user: env['SQL_USER'],
      password: env['SQL_PASSWORD'],
      database: env['SQL_DB_NAME'],
      ssl: useSsl ? { rejectUnauthorized: false } : undefined,
      max: 10,
      connectionTimeoutMillis: 15000,
    },
  };
}
