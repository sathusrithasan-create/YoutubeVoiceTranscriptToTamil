import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let browserSupabaseClient: SupabaseClient | null = null;

/**
 * Optional browser-side Supabase client using public VITE_SUPABASE_URL and
 * VITE_SUPABASE_ANON_KEY. Returns null when not configured.
 */
export function getSupabaseBrowserClient(): SupabaseClient | null {
  if (browserSupabaseClient) return browserSupabaseClient;

  const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
  const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim();

  if (!url || !anonKey) {
    return null;
  }

  browserSupabaseClient = createClient(url, anonKey);
  return browserSupabaseClient;
}
