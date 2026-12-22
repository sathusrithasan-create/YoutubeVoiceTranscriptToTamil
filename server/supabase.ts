import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let cachedServerClient: SupabaseClient | null = null;

function isValidSupabaseHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

/**
 * Returns a lazy server-side Supabase client initialized with SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY (kept strictly on the server). Returns null when
 * Supabase credentials are not configured.
 */
export function getSupabaseAdminClient(): SupabaseClient | null {
  if (cachedServerClient) return cachedServerClient;

  const url = process.env['SUPABASE_URL']?.trim();
  const serviceRoleKey = process.env['SUPABASE_SERVICE_ROLE_KEY']?.trim();

  if (!url || !serviceRoleKey || !isValidSupabaseHttpsUrl(url)) {
    return null;
  }

  cachedServerClient = createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  return cachedServerClient;
}

export function isSupabaseClientConfigured(): boolean {
  const url = process.env['SUPABASE_URL']?.trim();
  const serviceRoleKey = process.env['SUPABASE_SERVICE_ROLE_KEY']?.trim();
  return Boolean(url && serviceRoleKey && isValidSupabaseHttpsUrl(url));
}

export function sanitizeStorageObjectKey(rawKey: string): string {
  const normalized = rawKey
    .replace(/\\/g, '/')
    .split('/')
    .filter((segment) => segment && segment !== '.' && segment !== '..')
    .map((segment) => segment.replace(/[^a-zA-Z0-9._-]/g, '_'))
    .join('/');
  return normalized;
}

export async function uploadAudioToSupabaseStorage(
  objectKey: string,
  buffer: Buffer,
  contentType = 'audio/wav',
): Promise<string | null> {
  const client = getSupabaseAdminClient();
  const bucket = process.env['SUPABASE_STORAGE_BUCKET']?.trim();
  if (!client || !bucket) return null;

  const safeKey = sanitizeStorageObjectKey(objectKey);
  if (!safeKey) return null;

  const { error } = await client.storage.from(bucket).upload(safeKey, buffer, {
    contentType,
    upsert: true,
  });

  if (error) {
    console.error('Supabase Storage upload error:', error.message);
    return null;
  }

  return safeKey;
}

export async function createSignedSupabaseAudioUrl(
  objectKey: string,
  expiresInSeconds = 3600,
): Promise<string | null> {
  const client = getSupabaseAdminClient();
  const bucket = process.env['SUPABASE_STORAGE_BUCKET']?.trim();
  if (!client || !bucket) return null;

  const safeKey = sanitizeStorageObjectKey(objectKey);
  if (!safeKey) return null;

  const { data, error } = await client.storage
    .from(bucket)
    .createSignedUrl(safeKey, Math.max(60, Math.min(expiresInSeconds, 86400)));

  if (error || !data?.signedUrl) {
    console.error('Supabase Storage signed URL error:', error?.message);
    return null;
  }

  return data.signedUrl;
}
