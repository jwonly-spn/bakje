// 함수 bakje-letter(추억앨범 편지함 — 2026-12-09) 시험: node --test tests/bakje-letter.test.mjs
// index.ts 의 "시험이 따로 읽는 곳"만 잘라(타입은 stripTypeScriptTypes 로 지움) 가짜 DB·가짜 저장소로 돌린다(bakje-beta.test.mjs 꼴).
// 기준: 기획/추억앨범편지함-20261209/설계.md · 계획.md Task 3·4. 이름은 모두 지어낸 것(DJ 먼치 · 청취자 별사탕·구름빵).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'supabase', 'functions', 'bakje-letter', 'index.ts');
const raw = fs.existsSync(SRC) ? fs.readFileSync(SRC, 'utf8') : '';
const START = '// ==== 시험이 따로 읽는 곳 시작 ====', END = '// ==== 시험이 따로 읽는 곳 끝 ====';
const part = raw.indexOf(START) >= 0 ? raw.slice(raw.indexOf(START), raw.indexOf(END)) : '';
const code = part ? stripTypeScriptTypes(part) + '\nreturn { makeHandler };' : '';

// ---- 시험 값(지어낸 것) ----
const MIN = 60000, HOUR = 3600000, DAY = 86400000;
const NOW = Date.parse('2026-12-10T21:00:00+09:00');
const CLOSED = '지금은 편지함이 닫혀 있어요.', LOGIN = '로그인하고 보내 주세요.', BLOCKED = '지금은 이 편지함에 보낼 수 없어요.';
const SLOW = '잠깐 쉬었다가 보내 주세요.', FULL = '편지함이 가득 찼어요.', NO_PHOTO_NOW = '지금은 사진을 받을 수 없어요. 글만 보내 주세요.';
const NOT_SENT = '보내지 못했어요. 다시 보내 주세요.', EMPTY = '사진이나 글을 넣어 주세요.';
const NAME_LONG = '이름은 20자까지예요.', TEXT_LONG = '글은 300자까지예요.';
const OWNER_ONLY = '이 앨범의 주인만 볼 수 있어요.', GONE = '이미 지워진 편지예요.';
const OFF_AIR = '지금은 DJ가 방송 중이 아니라 편지를 받지 않아요. 방송할 때 보내 주세요.';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const TOK = { dj: 'D'.repeat(43), star: 'S'.repeat(43), cloud: 'C'.repeat(43), other: 'O'.repeat(43) };
const VID = 'guestdevice-abcdef123456';

// ---- 가짜 Supabase(이 함수가 쓰는 만큼) ----
function fakeDb(seed = {}) {
  const T = {
    bj_albums: [{ id: 'mnchi', name: '먼치 추억앨범', state: 'active', paid_until: null }],
    bj_album_owners: [{ album: 'mnchi', member: 'mdjdjdjdjdjd' }],
    bj_ambassadors: [],
    bj_meta: [],
    bj_members: [
      { id: 'mdjdjdjdjdjd', nickname: '먼치', state: 'active' },
      { id: 'mstarstarsta', nickname: '별사탕', state: 'active' },
      { id: 'mcloudcloudc', nickname: '구름빵', state: 'active' },
      { id: 'motherother2', nickname: '', state: 'active' },
    ],
    bj_sessions: [
      { token: sha(TOK.dj), member: 'mdjdjdjdjdjd', expires: NOW + DAY },
      { token: sha(TOK.star), member: 'mstarstarsta', expires: NOW + DAY },
      { token: sha(TOK.cloud), member: 'mcloudcloudc', expires: NOW + DAY },
      { token: sha(TOK.other), member: 'motherother2', expires: NOW + DAY },
    ],
    bj_letters: [], bj_letter_blocks: [], jl_watch_alerts: [],
    junlive_secrets: [{ key: 'ip_salt', value: 'salt-test' }, { key: 'bj_letters_sweep', value: 'sweep-key-test-0123456789abcdef' }],
  };
  for (const [k, rows] of Object.entries(seed)) T[k] = structuredClone(rows);
  const tbl = (n) => (T[n] ||= []);
  const state = { bytes: 0, hits: new Map(), now: NOW, rpcCalls: [], live: true, liveArgs: [], due: [] };
  function from(name) {
    const st = { op: 'select', f: [], order: null, limit: null, single: false, vals: null };
    const keep = (r) => st.f.every((fn) => fn(r));
    function run() {
      const rows = tbl(name);
      if (st.op === 'insert') { for (const v of [].concat(st.vals)) rows.push(structuredClone(v)); return { data: null, error: null }; }
      if (st.op === 'upsert') {
        for (const v of [].concat(st.vals)) {
          const cols = (st.onConflict || 'id').split(',');
          const old = rows.find((r) => cols.every((c) => r[c] === v[c]));
          if (old) Object.assign(old, structuredClone(v)); else rows.push(structuredClone(v));
        }
        return { data: null, error: null };
      }
      if (st.op === 'update') { const hit = rows.filter(keep); for (const r of hit) Object.assign(r, structuredClone(st.vals)); return { data: st.ret ? structuredClone(hit) : null, error: null }; }
      if (st.op === 'delete') { const gone = rows.filter(keep); T[name] = rows.filter((r) => !keep(r)); return { data: st.ret ? structuredClone(gone) : null, error: null }; }
      let out = rows.filter(keep);
      if (st.order) { const [c, asc] = st.order; out = [...out].sort((a, b) => (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0) * (asc ? 1 : -1)); }
      if (st.limit != null) out = out.slice(0, st.limit);
      if (st.single) return { data: out[0] ? structuredClone(out[0]) : null, error: null };
      return { data: structuredClone(out), error: null };
    }
    const b = {
      select() { if (st.op !== 'select') st.ret = true; return b; },
      insert(v) { st.op = 'insert'; st.vals = v; return b; },
      upsert(v, o = {}) { st.op = 'upsert'; st.vals = v; st.onConflict = o.onConflict; return b; },
      update(v) { st.op = 'update'; st.vals = v; return b; },
      delete() { st.op = 'delete'; return b; },
      eq(c, v) { st.f.push((r) => r[c] === v); return b; },
      neq(c, v) { st.f.push((r) => r[c] !== v); return b; },
      in(c, vs) { st.f.push((r) => vs.includes(r[c])); return b; },
      lt(c, v) { st.f.push((r) => r[c] != null && r[c] < v); return b; },
      gt(c, v) { st.f.push((r) => r[c] != null && r[c] > v); return b; },
      order(c, o = {}) { st.order = [c, o.ascending !== false]; return b; },
      limit(n) { st.limit = n; return b; },
      maybeSingle() { st.single = true; return Promise.resolve().then(run); },
      then(res, rej) { return Promise.resolve().then(run).then(res, rej); },
    };
    return b;
  }
  const files = new Map(), removed = [], uploads = [];
  const storage = {
    from(bucket) {
      return {
        createSignedUploadUrl: async (p) => { uploads.push(`${bucket}/${p}`); return { data: { signedUrl: `https://example.supabase.co/storage/v1/object/upload/sign/${bucket}/${p}?token=tk${uploads.length}`, token: 'tk' + uploads.length, path: p }, error: null }; },
        list: async (folder, o = {}) => {
          const pre = `${bucket}/${folder}/`;
          const rows = [...files.entries()].filter(([k]) => k.startsWith(pre)).map(([k, v]) => ({ id: k, name: k.slice(pre.length), metadata: { size: v.size, mimetype: v.mimetype } }));
          return { data: o.search ? rows.filter((r) => r.name.includes(o.search)) : rows, error: null };
        },
        remove: async (paths) => { for (const p of paths) { files.delete(`${bucket}/${p}`); removed.push(`${bucket}/${p}`); } return { data: paths.map((name) => ({ name })), error: null }; },
        createSignedUrls: async (paths, sec) => ({ data: paths.filter((p) => files.has(`${bucket}/${p}`)).map((p) => ({ path: p, signedUrl: `https://example.supabase.co/storage/v1/object/sign/${bucket}/${p}?token=v&s=${sec}`, error: null })), error: null }),
      };
    },
  };
  const db = {
    from,
    storage,
    rpc: async (fn, args) => {
      state.rpcCalls.push(fn);
      if (fn === 'fp_hit') {
        const list = (state.hits.get(args.p_key) || []).filter((t) => t > state.now - args.p_seconds * 1000);
        list.push(state.now); state.hits.set(args.p_key, list);
        return { data: list.length <= args.p_max, error: null };
      }
      if (fn === 'bj_storage_bytes') return { data: state.bytes, error: null };
      if (fn === 'bj_album_live') { state.liveArgs.push(args.p_album); return { data: state.live, error: null }; }
      if (fn === 'bj_letters_due') return { data: state.due.slice(), error: null };
      return { data: null, error: { message: 'rpc 없음 ' + fn } };
    },
  };
  return { db, T: () => T, tbl, state, files, removed, uploads, put: (p, size = 200000, mimetype = 'image/jpeg') => files.set('bakje-letters/' + p, { size, mimetype }) };
}

function setup(seed) {
  assert.ok(code, '함수 파일이 없어요(supabase/functions/bakje-letter/index.ts)');
  const f = fakeDb(seed);
  const handler = new Function(code)().makeHandler({ db: f.db, clock: () => f.state.now });
  async function call(route, body, { session, ip = '203.0.113.7', method = 'POST', headers = {} } = {}) {
    const h = { 'content-type': 'application/json', 'x-forwarded-for': ip, ...headers };
    if (session) h['x-bj-session'] = TOK[session];
    const res = await handler(new Request('https://example.supabase.co/functions/v1/bakje-letter/' + route, { method, headers: h, body: method === 'GET' ? undefined : JSON.stringify(body || {}) }));
    return { status: res.status, body: await res.json() };
  }
  return { ...f, call };
}
const letterOf = (f, id) => f.tbl('bj_letters').find((r) => r.id === id);

// ── 보내기(start·finish) ──
test('health 는 v 를 알려 준다', async () => {
  const f = setup();
  const r = await f.call('health', null, { method: 'GET' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true, v: 2 });
});

test('방송 중이 아니면 편지를 받지 않는다(12/9 사용자 "방송 중일 때만 받는거") · 방송 중이면 받는다', async () => {
  const f = setup();
  f.state.live = false;
  let r = await f.call('start', { album: 'mnchi', kind: 'nick', text: '안녕하세요', photo: true, w: 900, h: 1200 }, { session: 'star' });
  assert.equal(r.status, 409); assert.equal(r.body.ok, false); assert.equal(r.body.error, OFF_AIR);
  assert.equal(f.tbl('bj_letters').length, 0); assert.equal(f.uploads.length, 0);
  assert.deepEqual(f.state.liveArgs, ['mnchi'], '그 앨범의 방송 여부를 묻는다');
  f.state.live = true;
  r = await f.call('start', { album: 'mnchi', kind: 'nick', text: '안녕하세요' }, { session: 'star' });
  assert.equal(r.body.ok, true);
  // 사진을 올리는 사이 방송이 끝나도 finish 는 된다(이미 받은 편지)
  r = await f.call('start', { album: 'mnchi', kind: 'nick', text: '사진', photo: true, w: 900, h: 1200 }, { session: 'cloud' });
  f.state.live = false;
  f.put(`mnchi/${r.body.id}.jpg`, 300000);
  assert.equal((await f.call('finish', { album: 'mnchi', id: r.body.id })).body.ok, true);
});

test('live: 송출이 알리는 "방송 중" — 앨범 주인만 · letters-live 에 때를 적고 설정은 건드리지 않는다', async () => {
  const f = setup({ bj_meta: [{ album: 'mnchi', key: 'letters', value: { off: false, mode: 'anyone', at: 1 } }] });
  let r = await f.call('live', { album: 'mnchi' }, { session: 'star' });
  assert.equal(r.status, 403); assert.equal(r.body.error, OWNER_ONLY);
  r = await f.call('live', { album: 'mnchi' });
  assert.equal(r.status, 401);
  r = await f.call('live', { album: 'mnchi' }, { session: 'dj' });
  assert.equal(r.body.ok, true);
  const meta = f.tbl('bj_meta');
  assert.deepEqual(meta.find((m) => m.key === 'letters-live').value, { liveAt: NOW });
  assert.deepEqual(meta.find((m) => m.key === 'letters').value, { off: false, mode: 'anyone', at: 1 });
  f.state.now = NOW + 5 * MIN;
  await f.call('live', { album: 'mnchi' }, { session: 'dj' });
  assert.equal(f.tbl('bj_meta').filter((m) => m.key === 'letters-live').length, 1);
  assert.equal(f.tbl('bj_meta').find((m) => m.key === 'letters-live').value.liveAt, NOW + 5 * MIN);
});

test('앨범이 보기만이거나 편지함을 껐으면 닫혀 있다', async () => {
  let f = setup({ bj_albums: [{ id: 'mnchi', name: '먼치', state: 'readonly', paid_until: null }] });
  let r = await f.call('start', { album: 'mnchi', kind: 'nick', text: '안녕하세요', paper: 'cream' }, { session: 'star' });
  assert.equal(r.body.ok, false); assert.equal(r.body.error, CLOSED);
  f = setup({ bj_meta: [{ album: 'mnchi', key: 'letters', value: { off: true, mode: 'member' } }] });
  r = await f.call('start', { album: 'mnchi', kind: 'nick', text: '안녕하세요' }, { session: 'star' });
  assert.equal(r.body.error, CLOSED);
  assert.equal(f.tbl('bj_letters').length, 0);
});

test('이용 기간이 지난 앨범은 닫힘 — 주인이 엠베서더면 열림', async () => {
  const albums = [{ id: 'mnchi', name: '먼치', state: 'active', paid_until: NOW - DAY }];
  let f = setup({ bj_albums: albums });
  assert.equal((await f.call('start', { album: 'mnchi', kind: 'anon', text: '안녕' }, { session: 'star' })).body.error, CLOSED);
  f = setup({ bj_albums: albums, bj_ambassadors: [{ member: 'mdjdjdjdjdjd', since: 1 }] });
  assert.equal((await f.call('start', { album: 'mnchi', kind: 'anon', text: '안녕' }, { session: 'star' })).body.ok, true);
});

test('로그인한 사람만(처음 값): 세션 없으면 401 · 누구나 모드면 익명·직접 쓰기만', async () => {
  let f = setup();
  let r = await f.call('start', { album: 'mnchi', kind: 'anon', text: '안녕', vid: VID });
  assert.equal(r.status, 401); assert.equal(r.body.error, LOGIN);
  f = setup({ bj_meta: [{ album: 'mnchi', key: 'letters', value: { mode: 'anyone' } }] });
  r = await f.call('start', { album: 'mnchi', kind: 'anon', text: '안녕', vid: VID });
  assert.equal(r.body.ok, true);
  r = await f.call('start', { album: 'mnchi', kind: 'custom', name: '별빛', text: '안녕', vid: VID });
  assert.equal(r.body.ok, true);
  r = await f.call('start', { album: 'mnchi', kind: 'nick', text: '안녕', vid: VID });
  assert.equal(r.body.ok, false);
  const rows = f.tbl('bj_letters');
  assert.equal(rows.length, 2);
  assert.ok(rows.every((x) => x.member === null && typeof x.voter === 'string' && x.voter.length >= 32 && !x.voter.includes(VID)));
});

test('이름: 닉네임은 계정 닉네임(보낸 name 무시) · 직접 쓰기 20자 · 익명은 빈 이름', async () => {
  const f = setup();
  let r = await f.call('start', { album: 'mnchi', kind: 'nick', name: '가짜이름', text: '안녕' }, { session: 'star' });
  assert.equal(letterOf(f, r.body.id).name, '별사탕');
  assert.equal(letterOf(f, r.body.id).member, 'mstarstarsta');
  r = await f.call('start', { album: 'mnchi', kind: 'custom', name: '가'.repeat(21), text: '안녕' }, { session: 'cloud' });
  assert.equal(r.body.error, NAME_LONG);
  r = await f.call('start', { album: 'mnchi', kind: 'custom', name: '  달빛 <b>고양이</b>  ', text: '안녕' }, { session: 'cloud' });
  assert.equal(letterOf(f, r.body.id).name, '달빛 <b>고양이</b>');
  r = await f.call('start', { album: 'mnchi', kind: 'anon', name: '숨은이름', text: '안녕' }, { session: 'cloud' });
  assert.equal(letterOf(f, r.body.id).name, '');
  assert.equal(letterOf(f, r.body.id).kind, 'anon');
});

test('닉네임이 없는 회원은 닉네임으로 못 보낸다', async () => {
  const f = setup();
  const r = await f.call('start', { album: 'mnchi', kind: 'nick', text: '안녕' }, { session: 'other' });
  assert.equal(r.body.ok, false);
  assert.match(r.body.error, /닉네임/);
});

test('글 300자 · 사진도 글도 없으면 거절 · 편지지 색은 목록 밖이면 크림', async () => {
  const f = setup();
  assert.equal((await f.call('start', { album: 'mnchi', kind: 'anon', text: '가'.repeat(301) }, { session: 'star' })).body.error, TEXT_LONG);
  assert.equal((await f.call('start', { album: 'mnchi', kind: 'anon', text: '   ' }, { session: 'star' })).body.error, EMPTY);
  const ok = await f.call('start', { album: 'mnchi', kind: 'anon', text: '가'.repeat(300), paper: 'gold' }, { session: 'star' });
  assert.equal(ok.body.ok, true);
  const row = letterOf(f, ok.body.id);
  assert.equal(row.paper, 'cream');
  assert.equal([...row.text].length, 300);
  const rose = await f.call('start', { album: 'mnchi', kind: 'anon', text: '줄바꿈\r\n둘째 줄', paper: 'rose' }, { session: 'cloud' });
  assert.equal(letterOf(f, rose.body.id).text, '줄바꿈\n둘째 줄');
  assert.equal(letterOf(f, rose.body.id).paper, 'rose');
});

test('막힌 회원·막힌 손님 기기는 못 보낸다', async () => {
  let f = setup({ bj_letter_blocks: [{ album: 'mnchi', who: 'mstarstarsta', at: 1 }] });
  let r = await f.call('start', { album: 'mnchi', kind: 'anon', text: '안녕' }, { session: 'star' });
  assert.equal(r.status, 403); assert.equal(r.body.error, BLOCKED);
  assert.equal((await f.call('start', { album: 'mnchi', kind: 'anon', text: '안녕' }, { session: 'cloud' })).body.ok, true);
  // 손님: 처음 보낸 편지의 voter 로 막으면 같은 기기는 못 보냄
  f = setup({ bj_meta: [{ album: 'mnchi', key: 'letters', value: { mode: 'anyone' } }] });
  r = await f.call('start', { album: 'mnchi', kind: 'anon', text: '안녕', vid: VID });
  f.tbl('bj_letter_blocks').push({ album: 'mnchi', who: 'v:' + letterOf(f, r.body.id).voter, at: 1 });
  f.state.now += 2 * MIN;
  r = await f.call('start', { album: 'mnchi', kind: 'anon', text: '또 안녕', vid: VID });
  assert.equal(r.body.error, BLOCKED);
});

test('같은 회원 1분에 3통까지 — 4통째는 쉬었다가', async () => {
  const f = setup();
  for (let i = 0; i < 3; i++) assert.equal((await f.call('start', { album: 'mnchi', kind: 'anon', text: '안녕 ' + i }, { session: 'star' })).body.ok, true);
  const r = await f.call('start', { album: 'mnchi', kind: 'anon', text: '넷째' }, { session: 'star' });
  assert.equal(r.status, 429); assert.equal(r.body.error, SLOW);
  assert.equal((await f.call('start', { album: 'mnchi', kind: 'anon', text: '다른 사람' }, { session: 'cloud' })).body.ok, true);
  f.state.now += 61000;
  assert.equal((await f.call('start', { album: 'mnchi', kind: 'anon', text: '1분 뒤' }, { session: 'star' })).body.ok, true);
});

test('앨범에 남은 편지가 500통이면 가득 참', async () => {
  const many = Array.from({ length: 500 }, (_, i) => ({ id: 'x' + String(i).padStart(11, '0'), album: 'mnchi', kind: 'anon', name: '', text: 't', state: 'new', created: NOW - HOUR, expires: NOW + DAY }));
  const f = setup({ bj_letters: many });
  const r = await f.call('start', { album: 'mnchi', kind: 'anon', text: '안녕' }, { session: 'star' });
  assert.equal(r.body.error, FULL);
});

test('저장 공간 800MB 넘으면 사진만 거절 + 운영자 알림 하루 한 번 · 글만은 받음', async () => {
  const f = setup();
  f.state.bytes = 800 * 1024 * 1024 + 1;
  let r = await f.call('start', { album: 'mnchi', kind: 'anon', text: '사진도', photo: true, w: 900, h: 1200 }, { session: 'star' });
  assert.equal(r.body.ok, false); assert.equal(r.body.error, NO_PHOTO_NOW);
  r = await f.call('start', { album: 'mnchi', kind: 'anon', text: '또 사진', photo: true, w: 900, h: 1200 }, { session: 'cloud' });
  assert.equal(r.body.error, NO_PHOTO_NOW);
  const alerts = f.tbl('jl_watch_alerts');
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].key, 'letters-storage'); assert.equal(alerts[0].level, 'warn');
  assert.match(alerts[0].body, /방송이 끝나면/); assert.doesNotMatch(alerts[0].body, /7일/);
  assert.ok(alerts[0].title.length > 0 && alerts[0].body.length <= 1500);
  r = await f.call('start', { album: 'mnchi', kind: 'anon', text: '글만은 돼요' }, { session: 'star' });
  assert.equal(r.body.ok, true);
  assert.equal(f.uploads.length, 0);
});

test('사진 편지: start → 올리기 주소(state up) → 파일 없이 finish 는 실패 → 올린 뒤 finish 로 new · 안전망은 하루', async () => {
  const f = setup();
  const r = await f.call('start', { album: 'mnchi', kind: 'nick', text: '하늘 사진이에요', photo: true, w: 900, h: 1200, paper: 'sky' }, { session: 'star' });
  assert.equal(r.body.ok, true);
  const id = r.body.id;
  assert.match(id, /^[a-z0-9]{12}$/);
  assert.equal(r.body.upload.path, `mnchi/${id}.jpg`);
  assert.match(r.body.upload.url, /^https:\/\/.*\/storage\/v1\/object\/upload\/sign\/bakje-letters\/mnchi\//);
  assert.equal(typeof r.body.upload.token, 'string');
  let row = letterOf(f, id);
  assert.equal(row.state, 'up'); assert.equal(row.photo, `mnchi/${id}.jpg`);
  assert.equal(row.photo_w, 900); assert.equal(row.photo_h, 1200);
  let fin = await f.call('finish', { album: 'mnchi', id });
  assert.equal(fin.body.ok, false); assert.equal(fin.body.error, NOT_SENT);
  f.put(`mnchi/${id}.jpg`, 7 * 1024 * 1024);           // 너무 큼
  fin = await f.call('finish', { album: 'mnchi', id });
  assert.equal(fin.body.error, NOT_SENT);
  f.put(`mnchi/${id}.jpg`, 300000);
  fin = await f.call('finish', { album: 'mnchi', id });
  assert.equal(fin.body.ok, true);
  row = letterOf(f, id);
  assert.equal(row.state, 'new');
  assert.equal(row.created, NOW);
  assert.equal(row.expires, NOW + DAY, '방송 중 표시가 끊기지 않아도 하루 뒤에는 지운다(안전망)');
  assert.equal((await f.call('finish', { album: 'mnchi', id })).body.ok, true, '두 번 불러도 괜찮다');
});

test('글만 편지는 바로 new(올리기 주소 없음)', async () => {
  const f = setup();
  const r = await f.call('start', { album: 'mnchi', kind: 'anon', text: '안녕하세요' }, { session: 'star' });
  assert.equal(r.body.done, true);
  assert.equal(r.body.upload, undefined);
  assert.equal(letterOf(f, r.body.id).state, 'new');
  assert.equal(letterOf(f, r.body.id).photo, null);
});

test('올리다 만 지 1시간 넘은 편지는 finish 해도 실패', async () => {
  const f = setup();
  const r = await f.call('start', { album: 'mnchi', kind: 'anon', text: '사진', photo: true, w: 10, h: 10 }, { session: 'star' });
  f.put(`mnchi/${r.body.id}.jpg`);
  f.state.now += HOUR + 1;
  assert.equal((await f.call('finish', { album: 'mnchi', id: r.body.id })).body.error, NOT_SENT);
});

test('함수 파일에 백슬래시-u 글자 표기가 없다(MCP 올리기가 풀어 버림)', () => {
  assert.ok(raw.length > 0);
  assert.doesNotMatch(raw, /\\u[0-9a-fA-F{]/);
});


// ── DJ 편지함(list·mark·remove·block·unblock-all·settings) · 7일 지우기(sweep) ──
const L = (id, o = {}) => ({ id, album: 'mnchi', member: null, voter: null, kind: 'anon', name: '', text: '편지 ' + id, photo: null, photo_w: null, photo_h: null, paper: 'cream', state: 'new', created: NOW - HOUR, expires: NOW - HOUR + 7 * DAY, ...o });

test('주인이 아니면 편지함을 못 본다 · 로그인 안 하면 401', async () => {
  const f = setup({ bj_letters: [L('aaaaaaaaaaaa')] });
  let r = await f.call('list', { album: 'mnchi' }, { session: 'star' });
  assert.equal(r.status, 403); assert.equal(r.body.error, OWNER_ONLY);
  r = await f.call('list', { album: 'mnchi' });
  assert.equal(r.status, 401);
  for (const route of ['mark', 'remove', 'block', 'unblock-all', 'settings']) {
    r = await f.call(route, { album: 'mnchi', id: 'aaaaaaaaaaaa', state: 'read', on: false }, { session: 'star' });
    assert.equal(r.status, 403, route);
  }
  assert.equal(f.tbl('bj_letters')[0].state, 'new');
});

test('list: 올리다 만 편지·7일 지난 편지는 빼고 새것 먼저 · 사진은 서명 보기 주소 · 회원 번호·기기 표시는 안 내보냄', async () => {
  const f = setup({
    bj_letters: [
      L('old000000000', { created: NOW - 3 * DAY, expires: NOW + 4 * DAY, member: 'mstarstarsta', kind: 'nick', name: '별사탕', voter: 'v'.repeat(40) }),
      L('new000000000', { created: NOW - MIN, kind: 'custom', name: '구름', photo: 'mnchi/new000000000.jpg', photo_w: 900, photo_h: 1200, paper: 'sky' }),
      L('up0000000000', { state: 'up', created: NOW - MIN, photo: 'mnchi/up0000000000.jpg' }),
      L('gone00000000', { created: NOW - 8 * DAY, expires: NOW - DAY }),
      L('other0000000', { album: 'other' }),
    ],
    bj_albums: [{ id: 'mnchi', name: '먼치', state: 'active', paid_until: null }, { id: 'other', name: '다른', state: 'active', paid_until: null }],
    bj_letter_blocks: [{ album: 'mnchi', who: 'mcloudcloudc', at: 1 }, { album: 'other', who: 'mstarstarsta', at: 1 }],
  });
  f.put('mnchi/new000000000.jpg');
  const r = await f.call('list', { album: 'mnchi' }, { session: 'dj' });
  assert.equal(r.body.ok, true);
  assert.deepEqual(r.body.letters.map((x) => x.id), ['new000000000', 'old000000000']);
  const [n, o] = r.body.letters;
  assert.match(n.photo.url, /^https:\/\/.*\/storage\/v1\/object\/sign\/bakje-letters\/mnchi\/new000000000\.jpg/);
  assert.equal(n.photo.w, 900); assert.equal(n.photo.h, 1200);
  assert.equal(n.paper, 'sky'); assert.equal(n.kind, 'custom'); assert.equal(n.name, '구름');
  assert.equal(o.photo, null); assert.equal(o.kind, 'nick'); assert.equal(o.at, NOW - 3 * DAY);
  assert.equal(o.expires, NOW - 3 * DAY + 7 * DAY);
  for (const x of r.body.letters) { assert.equal('member' in x, false); assert.equal('voter' in x, false); }
  assert.deepEqual(r.body.settings, { on: true, mode: 'member' });
  assert.equal(r.body.blocked, 1);
  assert.equal(r.body.full, false);
});

test('mark: 읽음 → 씀, 씀은 읽음으로 안 내려감 · 없는 편지는 이미 지워짐', async () => {
  const f = setup({ bj_letters: [L('aaaaaaaaaaaa')] });
  assert.equal((await f.call('mark', { album: 'mnchi', id: 'aaaaaaaaaaaa', state: 'read' }, { session: 'dj' })).body.ok, true);
  assert.equal(letterOf(f, 'aaaaaaaaaaaa').state, 'read');
  await f.call('mark', { album: 'mnchi', id: 'aaaaaaaaaaaa', state: 'used' }, { session: 'dj' });
  assert.equal(letterOf(f, 'aaaaaaaaaaaa').state, 'used');
  await f.call('mark', { album: 'mnchi', id: 'aaaaaaaaaaaa', state: 'read' }, { session: 'dj' });
  assert.equal(letterOf(f, 'aaaaaaaaaaaa').state, 'used');
  const r = await f.call('mark', { album: 'mnchi', id: 'zzzzzzzzzzzz', state: 'read' }, { session: 'dj' });
  assert.equal(r.status, 404); assert.equal(r.body.error, GONE);
  assert.equal((await f.call('mark', { album: 'mnchi', id: 'aaaaaaaaaaaa', state: 'up' }, { session: 'dj' })).status, 400);
});

test('remove: 사진 파일까지 지우고 줄도 지움 · 다시 지우면 이미 지워짐', async () => {
  const f = setup({ bj_letters: [L('aaaaaaaaaaaa', { photo: 'mnchi/aaaaaaaaaaaa.jpg' })] });
  f.put('mnchi/aaaaaaaaaaaa.jpg');
  assert.equal((await f.call('remove', { album: 'mnchi', id: 'aaaaaaaaaaaa' }, { session: 'dj' })).body.ok, true);
  assert.deepEqual(f.removed, ['bakje-letters/mnchi/aaaaaaaaaaaa.jpg']);
  assert.equal(f.tbl('bj_letters').length, 0);
  assert.equal((await f.call('remove', { album: 'mnchi', id: 'aaaaaaaaaaaa' }, { session: 'dj' })).body.error, GONE);
});

test('block: 그 회원은 못 보냄 · unblock-all 뒤 다시 됨', async () => {
  const f = setup();
  const sent = await f.call('start', { album: 'mnchi', kind: 'nick', text: '안녕', vid: VID }, { session: 'star' });
  assert.equal((await f.call('block', { album: 'mnchi', id: sent.body.id }, { session: 'dj' })).body.ok, true);
  const whos = f.tbl('bj_letter_blocks').map((x) => x.who).sort();
  assert.deepEqual(whos, ['mstarstarsta', 'v:' + letterOf(f, sent.body.id).voter].sort());
  f.state.now += 2 * MIN;
  assert.equal((await f.call('start', { album: 'mnchi', kind: 'anon', text: '또' }, { session: 'star' })).body.error, BLOCKED);
  assert.equal((await f.call('list', { album: 'mnchi' }, { session: 'dj' })).body.blocked, 2);
  assert.equal((await f.call('unblock-all', { album: 'mnchi' }, { session: 'dj' })).body.ok, true);
  assert.equal(f.tbl('bj_letter_blocks').length, 0);
  assert.equal((await f.call('start', { album: 'mnchi', kind: 'anon', text: '다시' }, { session: 'star' })).body.ok, true);
});

test('settings: 끄면 닫힘 · 누구나로 바꾸면 손님도 · 값을 돌려줌', async () => {
  const f = setup();
  let r = await f.call('settings', { album: 'mnchi', on: false }, { session: 'dj' });
  assert.deepEqual(r.body.settings, { on: false, mode: 'member' });
  assert.equal((await f.call('start', { album: 'mnchi', kind: 'anon', text: '안녕' }, { session: 'star' })).body.error, CLOSED);
  r = await f.call('settings', { album: 'mnchi', on: true, mode: 'anyone' }, { session: 'dj' });
  assert.deepEqual(r.body.settings, { on: true, mode: 'anyone' });
  const meta = f.tbl('bj_meta').filter((m) => m.album === 'mnchi' && m.key === 'letters');
  assert.equal(meta.length, 1);
  assert.equal(meta[0].value.off, false); assert.equal(meta[0].value.mode, 'anyone'); assert.equal(meta[0].value.at, NOW);
  assert.equal((await f.call('start', { album: 'mnchi', kind: 'anon', text: '손님이에요', vid: VID })).body.ok, true);
  r = await f.call('settings', { album: 'mnchi', mode: 'everyone' }, { session: 'dj' });
  assert.deepEqual(r.body.settings, { on: true, mode: 'anyone' }, '모르는 값은 그대로');
});

test('sweep: 열쇠가 틀리면 403 · 하루 지난 편지와 1시간 넘게 올리다 만 편지만 지움(사진 파일까지)', async () => {
  const f = setup({
    bj_letters: [
      L('expired00000', { created: NOW - 8 * DAY, expires: NOW - DAY, photo: 'mnchi/expired00000.jpg' }),
      L('stuckup00000', { state: 'up', created: NOW - 2 * HOUR, photo: 'mnchi/stuckup00000.jpg' }),
      L('freshup00000', { state: 'up', created: NOW - 10 * MIN, photo: 'mnchi/freshup00000.jpg' }),
      L('sixdays00000', { created: NOW - 6 * HOUR, expires: NOW + DAY }),
    ],
  });
  for (const id of ['expired00000', 'stuckup00000', 'freshup00000']) f.put(`mnchi/${id}.jpg`);
  let r = await f.call('sweep', {}, { headers: { 'x-sweep-key': 'wrong-key' } });
  assert.equal(r.status, 403);
  r = await f.call('sweep', {});
  assert.equal(r.status, 403);
  assert.equal(f.tbl('bj_letters').length, 4);
  r = await f.call('sweep', {}, { headers: { 'x-sweep-key': 'sweep-key-test-0123456789abcdef' } });
  assert.equal(r.body.ok, true); assert.equal(r.body.removed, 2);
  assert.deepEqual(f.tbl('bj_letters').map((x) => x.id).sort(), ['freshup00000', 'sixdays00000']);
  assert.deepEqual(f.removed.sort(), ['bakje-letters/mnchi/expired00000.jpg', 'bakje-letters/mnchi/stuckup00000.jpg']);
});

test('sweep: 방송이 끝난 앨범(bj_letters_due)의 편지는 모두 지운다(사진까지) · 방송 중인 앨범은 그대로', async () => {
  const f = setup({
    bj_albums: [{ id: 'mnchi', name: '먼치', state: 'active', paid_until: null }, { id: 'byeol', name: '별빛', state: 'active', paid_until: null }],
    bj_letters: [
      L('endedphoto01', { created: NOW - 30 * MIN, expires: NOW + DAY, photo: 'mnchi/endedphoto01.jpg' }),
      L('endedtext002', { created: NOW - 20 * MIN, expires: NOW + DAY, state: 'used' }),
      L('onairletter1', { album: 'byeol', created: NOW - 20 * MIN, expires: NOW + DAY, photo: 'byeol/onairletter1.jpg' }),
    ],
  });
  f.put('mnchi/endedphoto01.jpg'); f.put('byeol/onairletter1.jpg');
  f.state.due = ['mnchi'];
  const r = await f.call('sweep', {}, { headers: { 'x-sweep-key': 'sweep-key-test-0123456789abcdef' } });
  assert.equal(r.body.removed, 2);
  assert.deepEqual(f.tbl('bj_letters').map((x) => x.id), ['onairletter1']);
  assert.deepEqual(f.removed, ['bakje-letters/mnchi/endedphoto01.jpg']);
});

test('sweep: 많아도 100개씩 나눠 지운다', async () => {
  const rows = Array.from({ length: 250 }, (_, i) => L('e' + String(i).padStart(11, '0'), { created: NOW - 8 * DAY, expires: NOW - DAY, photo: `mnchi/e${String(i).padStart(11, '0')}.jpg` }));
  const f = setup({ bj_letters: rows });
  const r = await f.call('sweep', {}, { headers: { 'x-sweep-key': 'sweep-key-test-0123456789abcdef' } });
  assert.equal(r.body.removed, 250);
  assert.equal(f.tbl('bj_letters').length, 0);
});
