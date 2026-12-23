// Optional operational rate accounting for the free public API. Only an
// authenticated owner can manage their keys. The secret is shown once.

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') || '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const admin = createClient(SUPABASE_URL, SERVICE_KEY);

const FREE_DAILY_LIMIT = 1000;
const MAX_KEYS_PER_USER = 5;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' } });
}

async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function newKey(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return 'pk_live_' + [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const token = req.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) return json({ error: 'unauthorized' }, 401);
    const authClient = createClient(SUPABASE_URL, ANON_KEY);
    const { data: { user }, error } = await authClient.auth.getUser(token);
    if (error || !user) return json({ error: 'unauthorized' }, 401);

    if (req.method === 'GET') {
      const list = admin
        .from('api_keys')
        .select('id, label, tier, requests_used, requests_limit, created_at, last_used_at, is_active')
        .eq('user_id', user.id);
      // Let the manager verify its short active list even if years of
      // revoked keys exceed the default page size. Preserve the legacy GET.
      if (new URL(req.url).searchParams.get('active') === 'true') list.eq('is_active', true);
      const { data, error: readError } = await list.order('created_at', { ascending: false });
      if (readError || !Array.isArray(data)) return json({ error: 'list_unavailable' }, 503);
      return json({ keys: data });
    }

    if (req.method === 'POST') {
      const { count, error: countError } = await admin
        .from('api_keys')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .eq('is_active', true);
      if (countError || count === null) return json({ error: 'count_unavailable' }, 503);
      if (count >= MAX_KEYS_PER_USER) return json({ error: 'key_limit_reached' }, 400);
      let label = 'API key';
      try { const b = await req.json(); if (b?.label) label = String(b.label).slice(0, 60); } catch { /* default */ }
      const key = newKey();
      const key_hash = await sha256Hex(key);
      const { data: made, error: insErr } = await admin.from('api_keys').insert({
        user_id: user.id, key_hash, label, tier: 'free', requests_limit: FREE_DAILY_LIMIT, requests_used: 0, is_active: true,
      }).select('id').single();
      if (insErr?.code === 'P0500') return json({ error: 'key_limit_reached' }, 400);
      if (insErr || !made?.id) return json({ error: 'creation_unconfirmed' }, 503);
      // Plaintext key returned once and never stored.
      return json({ id: made.id, key, label, tier: 'free', daily_limit: FREE_DAILY_LIMIT });
    }

    if (req.method === 'DELETE') {
      const id = new URL(req.url).searchParams.get('id');
      if (!id) return json({ error: 'missing_id' }, 400);
      // Scope the revoke to the caller's own key.
      const { data, error: upErr } = await admin.from('api_keys').update({ is_active: false })
        .eq('id', id).eq('user_id', user.id).eq('is_active', true).select('id').maybeSingle();
      if (upErr) return json({ error: 'revoke_unconfirmed' }, 503);
      if (data?.id !== id) return json({ error: 'no_active_key' }, 404);
      return json({ revoked: true, id });
    }

    return json({ error: 'method_not_allowed' }, 405);
  } catch {
    return json({ error: 'request_unconfirmed' }, 503);
  }
});
