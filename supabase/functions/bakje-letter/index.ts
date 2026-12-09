// 추억앨범 편지함 — Supabase Edge Function "bakje-letter" (verify_jwt false, v2 2026-12-09)
// 청취자가 DJ 추억앨범에 편지(사진 1장 + 글 300자)를 보내고, DJ 는 송출·추억앨범 사이트에서 읽고 방송 배경으로 쓴다.
// v2(12/9 사용자 "방송 중일 때만 받는거고 방송 종료되면 사라지는걸로 하자"): DJ 가 방송 중일 때만 받고(rpc bj_album_live), 방송이 끝나면
//  예약 작업이 그 앨범 편지를 모두 지운다(rpc bj_letters_due — 방송 중 표시가 10분 동안 없을 때). 안전망: 받은 뒤 하루.
// 설계: 기획\추억앨범편지함-20261209\설계.md · 계획: 같은 폴더 계획.md · 표: 마이그레이션 20261209_bakje_letters(→ 이 함수 → 20261209_bakje_letters_cron).
// 길(모두 POST, 몸통 JSON · 답 {ok:true,…} 또는 {ok:false,error}):
//  GET  health                         → {ok, v}
//  보내기(청취자 — 로그인은 편지함 설정 mode 에 따라: member 면 x-bj-session 필요, anyone 이면 손님도)
//   start  {album, kind:'nick'|'anon'|'custom', name?, text, paper, photo:boolean, w?, h?, vid?}
//          → 사진 있으면 {ok, id, upload:{path, url, token}}(state up — 화면이 서명 올리기 주소로 PUT 한 뒤 finish) · 없으면 {ok, id, done:true}(state new)
//   finish {album, id}                → 칸에 사진이 실제로 있는지(jpeg · 6MB 이하) 다시 보고 state new
//  DJ 편지함(x-bj-session + 그 앨범 주인) — list · mark · remove · block · unblock-all · settings
//   live {album} → 송출이 방송 중 5분마다 "방송 중" 을 알림(bj_meta 앨범·'letters-live' {liveAt}) — 봇 없이 송출만 켠 DJ 도 받게
//  sweep(예약 bj-letters-sweep 만 — 머리말 x-sweep-key = junlive_secrets bj_letters_sweep, 지울 것이 있을 때만 부름)
//   → 방송이 끝난 앨범의 편지 · 하루 지난 편지 · 1시간 넘게 올리다 만 편지 지우기(사진 파일까지)
// 도배 안전장치(12/9 사용자 "(나) 안전장치 둬"): 같은 회원·기기 1분 3통 · 앨범마다 남은 편지 500통 · 저장소 전체 800MB 넘으면 사진만 거절(+ 운영자 알림 하루 한 번).
// 손님 기기 표시 voter = sha256(ip_salt + ':letter:' + 화면이 만든 vid) 앞 40자(원래 값은 저장하지 않음) — 막기·1분 3통에만 쓴다.
// 사진은 비공개 칸 bakje-letters('<앨범>/<id>.jpg')에만. DJ 는 1시간짜리 서명 보기 주소로만 본다.
// 주의: MCP 로 올릴 때 백슬래시-u 글자 표기가 풀려 버리므로 이 파일에는 그런 표기를 쓰지 않는다.
import { createClient } from 'jsr:@supabase/supabase-js@2';

// ==== 시험이 따로 읽는 곳 시작 ====
// 시험: tests/bakje-letter.test.mjs 가 이 사이만 잘라 가짜 DB·가짜 저장소로 돌린다(그 사이에는 Deno·바깥 모듈을 쓰지 않는다).
let db: any = null;
const BROKEN = '잠시 문제가 생겼어요. 조금 뒤에 다시 해 주세요.';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'apikey, authorization, content-type, x-client-info, x-bj-session',
  'Access-Control-Max-Age': '86400'
};
const ALPHA = 'abcdefghijkmnpqrstuvwxyz23456789';
const enc = new TextEncoder();
class Fail extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
const fail = (status: number, message: string) => new Fail(status, message);
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
async function q<T = any>(p: PromiseLike<{ data: T; error: any }>): Promise<T> {
  const { data, error } = await p;
  if (error) { console.error(error); throw fail(503, BROKEN); }
  return data;
}
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha256hex = async (s: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const rid = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((x) => ALPHA[x & 31]).join('');
const hit = async (key: string, seconds: number, max: number) => Boolean(await q(db.rpc('fp_hit', { p_key: key, p_seconds: seconds, p_max: max })));
const chars = (s: string) => [...s].length;
const quiet = async (p: PromiseLike<unknown>) => { try { await p; } catch (e) { console.error('조용히', e); } };

const BUCKET = 'bakje-letters';
const DAY = 86400000;
const KEEP_MS = DAY;                     // 안전망 — 방송이 끝나면 지우지만(sweep), 방송 중 표시가 끊기지 않아도 받은 뒤 하루면 지움
const UP_GRACE = 3600000;                // 사진을 올리다 만 편지(state up)는 1시간 뒤 지움
const MAX_BODY = 8192;
const TEXT_MAX = 300, NAME_MAX = 20;
const BOX_MAX = 500;                     // 앨범마다 남은 편지
const STORE_MAX = 800 * 1024 * 1024;     // 저장소 전체(모든 칸) — 넘으면 사진만 거절
const PHOTO_BYTES = 6291456;
const PAPERS = ['cream', 'rose', 'sky', 'lilac', 'mint'];
const ALBUM_RE = /^[a-z][a-z0-9-]{1,30}$/;
const ID_RE = /^[a-z0-9]{12}$/;
const VID_RE = /^[-_A-Za-z0-9]{16,64}$/;
const CLOSED = '지금은 편지함이 닫혀 있어요.';
const LOGIN = '로그인하고 보내 주세요.';
const BLOCKED = '지금은 이 편지함에 보낼 수 없어요.';
const SLOW = '잠깐 쉬었다가 보내 주세요.';
const FULL = '편지함이 가득 찼어요.';
const NO_PHOTO_NOW = '지금은 사진을 받을 수 없어요. 글만 보내 주세요.';
const NOT_SENT = '보내지 못했어요. 다시 보내 주세요.';
const EMPTY = '사진이나 글을 넣어 주세요.';
const NAME_LONG = '이름은 20자까지예요.';
const TEXT_LONG = '글은 300자까지예요.';
const OFF_AIR = '지금은 DJ가 방송 중이 아니라 편지를 받지 않아요. 방송할 때 보내 주세요.';

let saltPromise: Promise<string> | null = null;
const salt = () => (saltPromise ||= q(db.from('junlive_secrets').select('value').eq('key', 'ip_salt').maybeSingle())
  .then((r: any) => { if (!r?.value) throw fail(503, BROKEN); return String(r.value); })
  .catch((e) => { saltPromise = null; throw e; }));
const ipOf = (req: Request) => (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';

// 로그인한 회원(bakje 와 같은 세션 표). 세션 머리말이 없거나 틀리면 null(손님으로 봄).
async function memberOf(req: Request, now: number) {
  const token = req.headers.get('x-bj-session') || '';
  if (!/^[-_A-Za-z0-9]{43}$/.test(token)) return null;
  const s: any = await q(db.from('bj_sessions').select('member,expires').eq('token', await sha256hex(token)).maybeSingle());
  if (!s || Number(s.expires) < now) return null;
  const m: any = await q(db.from('bj_members').select('id,nickname,state').eq('id', s.member).maybeSingle());
  if (!m || m.state === 'banned') return null;
  return m;
}
async function needMember(req: Request, now: number) {
  const m = await memberOf(req, now);
  if (!m) throw fail(401, '다시 로그인해 주세요.');
  return m;
}

// 앨범이 열렸나: active · 결제 끝나는 날 안 지남(주인 중 엠베서더가 있으면 안 봄 — bakje-pick albumRow 와 같음)
async function albumOf(id: unknown) {
  if (typeof id !== 'string' || !ALBUM_RE.test(id)) throw fail(400, '앨범이 올바르지 않아요.');
  const a: any = await q(db.from('bj_albums').select('id,name,state,paid_until').eq('id', id).maybeSingle());
  if (!a) throw fail(404, '없는 앨범이에요.');
  return a;
}
async function writable(a: any, now: number) {
  if (a.state !== 'active') return false;
  if (!a.paid_until || Number(a.paid_until) >= now) return true;
  const own: any[] = await q(db.from('bj_album_owners').select('member').eq('album', a.id));
  if (!own.length) return false;
  const amb: any[] = await q(db.from('bj_ambassadors').select('member').in('member', own.map((o) => o.member)).limit(1));
  return amb.length > 0;
}
// 편지함 설정(bj_meta album·'letters'): 없으면 켜짐 · 로그인한 사람만
async function settingsOf(album: string) {
  const r: any = await q(db.from('bj_meta').select('value').eq('album', album).eq('key', 'letters').maybeSingle());
  const v = isObj(r?.value) ? r.value : {};
  return { on: v.off !== true, mode: v.mode === 'anyone' ? 'anyone' : 'member' };
}

async function readJson(req: Request) {
  if (Number(req.headers.get('content-length') || 0) > MAX_BODY) throw fail(413, '보낸 내용이 너무 커요.');
  const raw = await req.text();
  if (enc.encode(raw).length > MAX_BODY) throw fail(413, '보낸 내용이 너무 커요.');
  let b: any; try { b = JSON.parse(raw || '{}'); } catch { throw fail(400, '요청 모양이 올바르지 않아요.'); }
  if (!isObj(b)) throw fail(400, '요청 모양이 올바르지 않아요.');
  return b;
}
// 글: 줄바꿈은 \n 하나로, 줄바꿈 말고 제어 글자는 빼고, 앞뒤 빈칸 정리
const cleanText = (v: unknown) => typeof v === 'string'
  ? [...v.replace(/\r\n?/g, '\n')].filter((ch) => ch === '\n' || ch.charCodeAt(0) >= 32).join('').replace(/\n{3,}/g, '\n\n').trim() : '';
// 이름: 한 줄(줄바꿈·탭은 빈칸), 제어 글자 빼고 앞뒤 정리
const cleanName = (v: unknown) => typeof v === 'string'
  ? [...v.replace(/[\r\n\t]+/g, ' ')].filter((ch) => ch.charCodeAt(0) >= 32).join('').replace(/ {2,}/g, ' ').trim() : '';
const dim = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 && (v as number) <= 20000 ? v as number : null);

async function storageAlert(bytes: number) {
  if (!await hit('lt-alert', 86400, 1)) return;
  const mb = Math.round(bytes / 1048576);
  await quiet(q(db.from('jl_watch_alerts').insert({
    key: 'letters-storage', level: 'warn', title: '📮 추억앨범 편지함 사진을 잠깐 안 받고 있어요',
    body: [`저장 공간 ${mb}MB (800MB 넘음)`, '글 편지는 그대로 받아요.', '편지는 방송이 끝나면 저절로 지워져요.', '그래도 줄지 않으면 Supabase Storage 를 살펴봐 주세요.'].join('\n').slice(0, 1500)
  })));
}

async function start(req: Request, now: number) {
  const b = await readJson(req);
  const a = await albumOf(b.album);
  const cfg = await settingsOf(a.id);
  if (!cfg.on || !await writable(a, now)) throw fail(403, CLOSED);
  if (!await q(db.rpc('bj_album_live', { p_album: a.id }))) throw fail(409, OFF_AIR);
  const me = await memberOf(req, now);
  if (cfg.mode === 'member' && !me) throw fail(401, LOGIN);
  const kind = b.kind;
  if (kind !== 'nick' && kind !== 'anon' && kind !== 'custom') throw fail(400, '이름을 골라 주세요.');
  let name = '';
  if (kind === 'nick') {
    if (!me) throw fail(400, '먼치킨 닉네임은 로그인해야 쓸 수 있어요.');
    name = cleanName(me.nickname);
    if (!name) throw fail(400, '먼치킨 닉네임이 아직 없어요. 익명이나 직접 쓰기로 보내 주세요.');
    if (chars(name) > NAME_MAX) name = [...name].slice(0, NAME_MAX).join('');
  } else if (kind === 'custom') {
    name = cleanName(b.name);
    if (!name) throw fail(400, '이름을 적어 주세요.');
    if (chars(name) > NAME_MAX) throw fail(400, NAME_LONG);
  }
  const text = cleanText(b.text);
  if (chars(text) > TEXT_MAX) throw fail(400, TEXT_LONG);
  const photo = b.photo === true;
  if (!text && !photo) throw fail(400, EMPTY);
  const paper = PAPERS.includes(b.paper) ? b.paper : 'cream';
  const voter = typeof b.vid === 'string' && VID_RE.test(b.vid) ? (await sha256hex((await salt()) + ':letter:' + b.vid)).slice(0, 40) : null;
  const who = me ? me.id : voter ? 'v:' + voter : 'ip:' + (await sha256hex((await salt()) + ':ip:' + ipOf(req))).slice(0, 32);
  const blockKeys = [me?.id, voter ? 'v:' + voter : null].filter(Boolean);
  if (blockKeys.length) {
    const blocked: any[] = await q(db.from('bj_letter_blocks').select('who').eq('album', a.id).in('who', blockKeys).limit(1));
    if (blocked.length) throw fail(403, BLOCKED);
  }
  if (!await hit('lt:' + who, 60, 3)) throw fail(429, SLOW);
  const kept: any[] = await q(db.from('bj_letters').select('id').eq('album', a.id).limit(BOX_MAX));
  if (kept.length >= BOX_MAX) throw fail(409, FULL);
  if (photo) {
    const bytes = Number(await q(db.rpc('bj_storage_bytes'))) || 0;
    if (bytes > STORE_MAX) { await storageAlert(bytes); throw fail(409, NO_PHOTO_NOW); }
  }
  const id = rid(12);
  const path = photo ? `${a.id}/${id}.jpg` : null;
  await q(db.from('bj_letters').insert({
    id, album: a.id, member: me ? me.id : null, voter, kind, name, text, photo: path,
    photo_w: photo ? dim(b.w) : null, photo_h: photo ? dim(b.h) : null, paper,
    state: photo ? 'up' : 'new', created: now, expires: now + KEEP_MS
  }));
  if (!path) return { ok: true, id, done: true };
  const up: any = await q(db.storage.from(BUCKET).createSignedUploadUrl(path));
  if (!up || typeof up.signedUrl !== 'string' || !up.signedUrl.startsWith('https://')) { console.error('서명 올리기 주소가 없어요'); throw fail(503, BROKEN); }
  return { ok: true, id, upload: { path, url: up.signedUrl, token: String(up.token || '') } };
}

async function finish(req: Request, now: number) {
  const b = await readJson(req);
  if (typeof b.album !== 'string' || !ALBUM_RE.test(b.album) || typeof b.id !== 'string' || !ID_RE.test(b.id)) throw fail(400, NOT_SENT);
  const row: any = await q(db.from('bj_letters').select('id,album,state,photo,created').eq('id', b.id).eq('album', b.album).maybeSingle());
  if (!row) throw fail(404, NOT_SENT);
  if (row.state !== 'up') return { ok: true };
  if (now - Number(row.created) > UP_GRACE || !row.photo) throw fail(410, NOT_SENT);
  const fileName = `${row.id}.jpg`;
  const list: any = await q(db.storage.from(BUCKET).list(row.album, { limit: 10, search: fileName }));
  const f = (Array.isArray(list) ? list : []).find((x: any) => x && x.name === fileName);
  const size = Number(f?.metadata?.size), type = String(f?.metadata?.mimetype || '');
  if (!f || !(size > 0 && size <= PHOTO_BYTES) || type !== 'image/jpeg') {
    if (f) await quiet(q(db.storage.from(BUCKET).remove([row.photo])));
    throw fail(400, NOT_SENT);
  }
  await q(db.from('bj_letters').update({ state: 'new' }).eq('id', row.id).eq('state', 'up'));
  return { ok: true };
}

// ── DJ 편지함(앨범 주인만) ──
const OWNER_ONLY = '이 앨범의 주인만 볼 수 있어요.';
const GONE = '이미 지워진 편지예요.';
const VIEW_SECONDS = 3600;               // 사진 보기 주소 1시간
async function needOwner(req: Request, now: number, b: any) {
  const me = await needMember(req, now);
  const a = await albumOf(b.album);
  const own: any = await q(db.from('bj_album_owners').select('member').eq('album', a.id).eq('member', me.id).maybeSingle());
  if (!own) throw fail(403, OWNER_ONLY);
  return a;
}
async function viewUrls(paths: string[]) {
  const out = new Map<string, string>();
  for (let i = 0; i < paths.length; i += 100) {
    const r: any = await q(db.storage.from(BUCKET).createSignedUrls(paths.slice(i, i + 100), VIEW_SECONDS));
    for (const x of Array.isArray(r) ? r : []) if (x && typeof x.signedUrl === 'string' && x.signedUrl && !x.error) out.set(x.path, x.signedUrl);
  }
  return out;
}
async function removePhotos(paths: string[]) {
  for (let i = 0; i < paths.length; i += 100) await q(db.storage.from(BUCKET).remove(paths.slice(i, i + 100)));
}
async function letterOf(album: string, id: unknown) {
  if (typeof id !== 'string' || !ID_RE.test(id)) throw fail(404, GONE);
  const row: any = await q(db.from('bj_letters').select('id,album,member,voter,state,photo').eq('id', id).eq('album', album).maybeSingle());
  if (!row || row.state === 'up') throw fail(404, GONE);
  return row;
}
// 화면에 주는 편지 한 통(회원 번호·기기 표시는 빼고)
const letterOut = (r: any, urls: Map<string, string>) => {
  const url = r.photo ? urls.get(r.photo) : null;
  return { id: r.id, kind: r.kind, name: r.name || '', text: r.text || '', paper: r.paper || 'cream', state: r.state,
    at: Number(r.created), expires: Number(r.expires), photo: url ? { url, w: r.photo_w ?? null, h: r.photo_h ?? null } : null };
};

async function owner(route: string, req: Request, now: number) {
  const b = await readJson(req);
  const a = await needOwner(req, now, b);
  switch (route) {
    // 받은 편지(올리다 만 것·안전망 하루 지난 것 빼고 새것 먼저) + 설정 + 막은 수
    case 'list': {
      const rows: any[] = await q(db.from('bj_letters').select('id,kind,name,text,paper,state,created,expires,photo,photo_w,photo_h')
        .eq('album', a.id).neq('state', 'up').gt('expires', now).order('created', { ascending: false }).limit(BOX_MAX));
      const urls = await viewUrls(rows.map((r) => r.photo).filter(Boolean));
      const blocks: any[] = await q(db.from('bj_letter_blocks').select('who').eq('album', a.id));
      const all: any[] = await q(db.from('bj_letters').select('id').eq('album', a.id).limit(BOX_MAX));
      return { ok: true, letters: rows.map((r) => letterOut(r, urls)), settings: await settingsOf(a.id), blocked: blocks.length, full: all.length >= BOX_MAX };
    }
    // 읽음(read) · 배경으로 씀(used) — 씀은 읽음으로 내려가지 않는다
    case 'mark': {
      if (b.state !== 'read' && b.state !== 'used') throw fail(400, '요청 모양이 올바르지 않아요.');
      const row = await letterOf(a.id, b.id);
      if (row.state === 'used' && b.state === 'read') return { ok: true };
      await q(db.from('bj_letters').update({ state: b.state }).eq('id', row.id).eq('album', a.id));
      return { ok: true };
    }
    // 지우기(사진 파일까지)
    case 'remove': {
      const row = await letterOf(a.id, b.id);
      if (row.photo) await removePhotos([row.photo]);
      await q(db.from('bj_letters').delete().eq('id', row.id).eq('album', a.id));
      return { ok: true };
    }
    // 보낸 사람 막기(회원이면 회원, 손님 기기 표시가 있으면 그것도)
    case 'block': {
      const row = await letterOf(a.id, b.id);
      const whos = [row.member, row.voter ? 'v:' + row.voter : null].filter(Boolean);
      if (whos.length) await q(db.from('bj_letter_blocks').upsert(whos.map((who) => ({ album: a.id, who, at: now })), { onConflict: 'album,who' }));
      return { ok: true, n: whos.length };
    }
    case 'unblock-all': {
      await q(db.from('bj_letter_blocks').delete().eq('album', a.id));
      return { ok: true };
    }
    // 켜기·끄기(on) · 누가 쓸 수 있나(mode member|anyone) — 모르는 값은 그대로
    case 'settings': {
      const cur = await settingsOf(a.id);
      const on = typeof b.on === 'boolean' ? b.on : cur.on;
      const mode = b.mode === 'member' || b.mode === 'anyone' ? b.mode : cur.mode;
      await q(db.from('bj_meta').upsert({ album: a.id, key: 'letters', value: { off: !on, mode, at: now } }, { onConflict: 'album,key' }));
      return { ok: true, settings: { on, mode } };
    }
    // 송출이 방송 중 5분마다(설정 값과 따로 둔다 — 설정을 바꿔도 지워지지 않게)
    case 'live': {
      await q(db.from('bj_meta').upsert({ album: a.id, key: 'letters-live', value: { liveAt: now } }, { onConflict: 'album,key' }));
      return { ok: true };
    }
  }
  throw fail(404, '찾을 수 없어요.');
}

// ── 지우기(예약 bj-letters-sweep — 5분마다 살피다 지울 것이 있을 때만 부름) ──
async function sweep(req: Request, now: number) {
  const key = req.headers.get('x-sweep-key') || '';
  const r: any = await q(db.from('junlive_secrets').select('value').eq('key', 'bj_letters_sweep').maybeSingle());
  const want = String(r?.value || '');
  if (!want || key.length !== want.length || (await sha256hex(key)) !== (await sha256hex(want))) throw fail(403, '열쇠가 맞지 않아요.');
  // 방송이 끝난 앨범(방송 중 표시가 10분 동안 없음 — SQL bj_letters_due)
  const due: string[] = (await q(db.rpc('bj_letters_due')) || []).filter((x: unknown) => typeof x === 'string' && ALBUM_RE.test(x));
  let removed = 0;
  for (let round = 0; round < 50; round++) {
    const ended: any[] = due.length ? await q(db.from('bj_letters').select('id,photo').in('album', due).limit(500)) : [];
    const old: any[] = await q(db.from('bj_letters').select('id,photo').lt('expires', now).limit(500));
    const stuck: any[] = await q(db.from('bj_letters').select('id,photo').eq('state', 'up').lt('created', now - UP_GRACE).limit(500));
    const rows = [...new Map([...ended, ...old, ...stuck].map((x) => [x.id, x])).values()];
    if (!rows.length) break;
    await removePhotos(rows.map((x) => x.photo).filter(Boolean));
    for (let i = 0; i < rows.length; i += 100) await q(db.from('bj_letters').delete().in('id', rows.slice(i, i + 100).map((x) => x.id)));
    removed += rows.length;
  }
  return { ok: true, removed };
}

function makeHandler(deps: { db: any; clock?: () => number }) {
  db = deps.db;
  const clock = deps.clock || Date.now;
  return async (req: Request) => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const route = new URL(req.url).pathname.replace(/^.*?\/bakje-letter\/?/, '').replace(/\/+$/, '');
    try {
      if (req.method === 'GET' && route === 'health') return json(200, { ok: true, v: 2 });
      if (req.method === 'POST') {
        const now = clock();
        if (route === 'start') return json(200, await start(req, now));
        if (route === 'finish') return json(200, await finish(req, now));
        if (route === 'sweep') return json(200, await sweep(req, now));
        if (['list', 'mark', 'remove', 'block', 'unblock-all', 'settings', 'live'].includes(route)) return json(200, await owner(route, req, now));
      }
      return json(404, { ok: false, error: '찾을 수 없어요.' });
    } catch (e) {
      if (e instanceof Fail) return json(e.status, { ok: false, error: e.message });
      console.error(e);
      return json(500, { ok: false, error: BROKEN });
    }
  };
}
// ==== 시험이 따로 읽는 곳 끝 ====

Deno.serve(makeHandler({
  db: createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
}));
