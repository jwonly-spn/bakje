// 무무 주요공지 쓰기 — Supabase Edge Function "bakje-notices" (verify_jwt false, 2026-12-21).
//  로그인은 먼치킨.com 회원 세션(x-bj-session), 운영자 판정은 SQL jl_mumu_notice_admin(bj_members.is_admin).
//  표·버킷: supabase/migrations/20261221_mumu_notices.sql. 동작은 handler.mjs(시험: tests/bakje-notices.test.mjs).
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { handler, BUCKET } from './handler.mjs';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const COLS = 'id,date,title,body,important,pinned,program,until,created_at,updated_at,deleted_at';
const must = <T>(r: { data: T; error: unknown }) => { if (r.error) throw r.error; return r.data; };
const T = () => db.from('jl_mumu_notices');

Deno.serve(handler({
  async adminOf(hash: string) { return must(await db.rpc('jl_mumu_notice_admin', { p_session: hash })) || null; },
  async list() {
    return must(await T().select(COLS).is('deleted_at', null)
      .order('pinned', { ascending: false }).order('important', { ascending: false })
      .order('date', { ascending: false }).order('id', { ascending: false }).limit(200)) || [];
  },
  async get(id: string) { return must(await T().select(COLS).eq('id', id).maybeSingle()); },
  async insert(row: Record<string, unknown>) { return must(await T().insert(row).select(COLS).single()); },
  async update(id: string, fields: Record<string, unknown>) { return must(await T().update(fields).eq('id', id).select(COLS).single()); },
  async signUpload(path: string) { return must(await db.storage.from(BUCKET).createSignedUploadUrl(path)); }
}));
