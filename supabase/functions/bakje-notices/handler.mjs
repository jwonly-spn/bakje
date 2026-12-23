// 무무 주요공지 쓰기(2026-12-21 지원 님 "공지사항 내가 직접 쓰고 고치고 사진도 넣고 삭제할 수 있고 고정도 할 수 있게 해줘").
//  운영자(bj_members.is_admin)만. 로그인은 운영자 앱(/ops/)의 회원 세션(x-bj-session) 그대로.
//  api(시험에서 가짜로 바꿔요): adminOf(세션해시) · list() · get(id) · insert(row) · update(id, fields) · signUpload(path)
//  공지 칸은 무무·봇 앱(major-notices.cjs)이 읽는 모양과 같아요: id · date · title · body · important · pinned · program · until
//  program(올릴 곳, 12/23): studio = 무무스튜디오만 · bot = 먼치킨 봇만 · all = 둘 다. 안 보내면 새 글은 studio, 고칠 때는 있던 값 그대로.
export const BUCKET = 'mumu-notices';
export const PUBLIC_BASE = 'https://aksegkhhugqvvaidgvro.supabase.co/storage/v1/object/public/' + BUCKET + '/';
// 쓰는 곳 = 운영자 앱 한이준.com/ops/ 하나(12/21 지원 님 "아니 공지 https://xn--hu5bi2af5y.com/ops/여기서 되게하라고") · 이 PC 미리 보기(tools/serve.mjs 5320)
const ORIGINS = new Set(['https://xn--hu5bi2af5y.com', 'https://www.xn--hu5bi2af5y.com', 'http://127.0.0.1:5320']);
const ID_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TOKEN_RE = /^[-_A-Za-z0-9]{43}$/;
const PHOTO_LINE = /^\[사진\s*:\s*(\S+?)\s*\]$/;
const PHOTO_PATH = /^(?!.*\.\.)(?!\/)[A-Za-z0-9][A-Za-z0-9._\/-]{0,199}\.(?:png|jpe?g|webp|gif)$/i;
const TYPES = {'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif'};
const PROGRAMS = ['studio', 'all', 'bot'];
const MAX_BODY = 4000, MAX_TITLE = 80, MAX_PHOTOS = 20, MAX_REQUEST = 24000;
const errors = {
  400: '글을 다시 확인해 주세요.', 401: '다시 로그인해 주세요.', 403: '운영자만 쓸 수 있어요.',
  404: '없는 공지예요.', 413: '글이 너무 길어요.', 503: '잠깐 문제가 생겼어요. 조금 뒤에 다시 해 주세요.'
};
const fail = (status, message) => Object.assign(new Error(message || errors[status]), {status});

export function corsHeaders(origin) {
  const h = {'Cache-Control': 'no-store', Vary: 'Origin'};
  if (ORIGINS.has(origin)) Object.assign(h, {
    'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'apikey, authorization, content-type, x-client-info, x-bj-session', 'Access-Control-Max-Age': '86400'
  });
  return h;
}
async function sha256hex(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}
const validDate = (s) => {
  const m = DATE_RE.exec(String(s || ''));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
};
export const koreaDay = (ms) => new Date(ms + 9 * 3600000).toISOString().slice(0, 10);
const clean = (v) => String(v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
// 사진 줄 하나가 쓸 수 있는 주소인지: 이 버킷 공개 주소 · 먼치킨.com/mumu/ 아래 그림 · mumu/ 아래 상대 경로
export function photoOk(raw) {
  let p = String(raw || '').trim();
  for (const base of [PUBLIC_BASE, 'https://xn--s22bu18a0ub.com/mumu/', 'https://먼치킨.com/mumu/']) if (p.startsWith(base)) { p = p.slice(base.length); break; }
  if (/^[a-z]+:/i.test(p) || p.startsWith('//')) return false;
  return PHOTO_PATH.test(p);
}
// 받은 글 → 저장할 칸(틀리면 던져요)
export function shapeInput(b, now) {
  const title = clean(typeof b.title === 'string' ? b.title : '');
  const body = clean(typeof b.body === 'string' ? b.body : '');
  if (!title) throw fail(400, '제목을 적어 주세요.');
  if (title.length > MAX_TITLE) throw fail(413, `제목은 ${MAX_TITLE}자까지예요.`);
  if (body.length > MAX_BODY) throw fail(413, `글은 ${MAX_BODY}자까지예요.`);
  let photos = 0;
  for (const line of body.split('\n')) {
    const m = PHOTO_LINE.exec(line.trim());
    if (!m) continue;
    if (!photoOk(m[1])) throw fail(400, '사진 줄의 주소가 이상해요. 사진 넣기 단추로 다시 넣어 주세요.');
    if (++photos > MAX_PHOTOS) throw fail(400, `사진은 한 글에 ${MAX_PHOTOS}장까지예요.`);
  }
  if (b.until !== undefined && b.until !== null && b.until !== '' && !validDate(b.until)) throw fail(400, '끝나는 날을 다시 골라 주세요.');
  if (b.date !== undefined && b.date !== null && b.date !== '' && !validDate(b.date)) throw fail(400, '날짜를 다시 골라 주세요.');
  if (b.program !== undefined && !PROGRAMS.includes(b.program)) throw fail(400);
  const date = b.date ? b.date : koreaDay(now);
  const until = b.until ? b.until : null;
  if (until && until < date) throw fail(400, '끝나는 날이 글 날짜보다 앞이에요.');
  return {title, body, date, until, important: b.important === true, pinned: b.pinned === true, program: b.program || 'studio'};
}
const rand = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) => 'abcdefghijkmnpqrstuvwxyz23456789'[x % 32]).join('');
const out = (r) => r && ({id: r.id, date: r.date, title: r.title, body: r.body, important: r.important === true, pinned: r.pinned === true,
  program: r.program || 'studio', until: r.until || null, created_at: r.created_at || null, updated_at: r.updated_at || null});
const KEYS = {
  me: [], list: [], save: ['id', 'title', 'body', 'important', 'pinned', 'until', 'date', 'program'],
  delete: ['id'], pin: ['id', 'pinned'], photo: ['type']
};

export function handler(api, {now = Date.now} = {}) {
  return async (req) => {
    const headers = corsHeaders(req.headers.get('origin') || '');
    const reply = (status, body) => Response.json(status === 200 ? {ok: true, ...body} : {ok: false, error: body?.error || errors[status] || errors[503]}, {status, headers});
    if (req.method === 'OPTIONS') return new Response(null, {status: 204, headers});
    if (req.method !== 'POST') return reply(400);
    try {
      const token = req.headers.get('x-bj-session') || '';
      if (!TOKEN_RE.test(token)) throw fail(401);
      let b;
      try {
        const text = await req.text();
        if (text.length > MAX_REQUEST) throw fail(413);
        b = JSON.parse(text);
      } catch (e) { if (e.status) throw e; throw fail(400); }
      if (!b || typeof b !== 'object' || Array.isArray(b) || !Object.hasOwn(KEYS, b.action)) throw fail(400);
      if (Object.keys(b).some((k) => k !== 'action' && !KEYS[b.action].includes(k))) throw fail(400);
      const member = await api.adminOf(await sha256hex(token));
      if (!member) throw fail(403);
      const t = now();
      switch (b.action) {
        case 'me': return reply(200, {admin: true});
        case 'list': return reply(200, {notices: (await api.list()).map(out)});
        case 'save': {
          const row = shapeInput(b, t);
          if (b.id !== undefined) {
            if (typeof b.id !== 'string' || !ID_RE.test(b.id)) throw fail(400);
            const cur = await api.get(b.id);
            if (!cur || cur.deleted_at) throw fail(404);
            if (b.program === undefined) row.program = cur.program || 'studio';   // 올릴 곳을 안 보낸 옛 화면이 고쳐도 다른 앱으로 옮겨 가지 않게
            return reply(200, {notice: out(await api.update(b.id, {...row, updated_by: member}))});
          }
          const id = row.date.replace(/-/g, '') + '-' + rand(6);
          return reply(200, {notice: out(await api.insert({id, ...row, updated_by: member}))});
        }
        case 'delete': case 'pin': {
          if (typeof b.id !== 'string' || !ID_RE.test(b.id)) throw fail(400);
          if (b.action === 'pin' && typeof b.pinned !== 'boolean') throw fail(400);
          const cur = await api.get(b.id);
          if (!cur || cur.deleted_at) throw fail(404);
          const fields = b.action === 'delete' ? {deleted_at: new Date(t).toISOString(), updated_by: member} : {pinned: b.pinned, updated_by: member};
          const r = await api.update(b.id, fields);
          return reply(200, b.action === 'delete' ? {id: b.id} : {notice: out(r)});
        }
        case 'photo': {
          const ext = TYPES[b.type];
          if (!ext) throw fail(400, '사진은 jpg·png·webp·gif 만 넣을 수 있어요.');
          const path = `n/${koreaDay(t).slice(0, 7)}/${rand(16)}.${ext}`;
          const up = await api.signUpload(path);
          if (!up || typeof up.signedUrl !== 'string' || !up.signedUrl.startsWith('https://')) throw fail(503);
          return reply(200, {upload: {path, token: String(up.token || ''), url: up.signedUrl, publicUrl: PUBLIC_BASE + path}});
        }
      }
      throw fail(400);
    } catch (e) {
      const status = errors[e?.status] ? e.status : 503;
      if (status === 503) console.error('bakje-notices', e?.message || e);
      return reply(status, {error: status === 503 ? errors[503] : e.message});
    }
  };
}
