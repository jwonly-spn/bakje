// 옛 로그인의 늦은 답이 새 로그인을 풀지 않는다(2026-12-25): docs/app.js 의 로그인 표 부분만 잘라 가짜 서버로 돌린다.
//  화면으로 하는 확인(크롬 + 가짜 서버)은 고친 날 따로 했다. 여기서는 다시 고장 나지 않게 셈만 본다. 진짜 서버에는 아무것도 보내지 않는다.
// node --test tests/album-login-keep.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = fs.readFileSync(path.join(ROOT, 'docs', 'app.js'), 'utf8');
const ops = fs.readFileSync(path.join(ROOT, 'docs', 'ops', 'ops.js'), 'utf8');
const cut = (from, to) => {
  const a = app.indexOf(from), b = app.indexOf(to, a);
  assert.ok(a >= 0 && b > a, `app.js 에서 "${from}" 를 찾지 못했어요`);
  return app.slice(a, b);
};
const CODE = [
  cut("async function call(path", '// 주인 요청에는 늘'),
  cut('const NO_SESSION =', 'const LOGIN_ID_RE'),
  cut('// 이 브라우저에 적힌 로그인이', '// ---- 앨범 사이 로그인'),
  cut('async function memberCall(', '// 맨 위 줄:')
].join('\n');
const OLD = 'A'.repeat(43), NEW = 'N'.repeat(43);
const ME = { a: { id: 'member-a', nickname: '먼치' }, b: { id: 'member-b', nickname: '밤톨' } };

// 답을 시험이 원하는 때에 준다: asked[i].answer(상태, 몸)
function tab(store = new Map()) {
  const asked = [];
  const box = vm.createContext({
    AbortController, setTimeout, clearTimeout, URLSearchParams, JSON, Error, Object, RegExp,
    API: 'https://album.invalid/', KEY: 'k', ALBUM: 'munchi',
    S: { session: '', me: null, owns: [], banned: false },
    ls: { get: (k) => store.get(k) ?? null, set: (k, v) => store.set(k, v), del: (k) => store.delete(k) },
    ss: { get: () => null, set: (k, v) => store.set('ss:' + k, v) },
    syncOwner() {}, memberChanged() {},
    fetch: (url, init) => new Promise((ok) => asked.push({ token: init.headers['x-bj-session'], action: JSON.parse(init.body || '{}').action,
      answer: (status, body) => ok({ ok: status === 200, status, json: async () => body }) }))
  });
  vm.runInContext(CODE, box);
  return { box, asked, store };
}
const GONE = { ok: false, error: '다시 로그인해 주세요.' };
const quiet = (p) => p.catch((e) => e);

test('옛 로그인으로 보낸 요청의 401 이 새 로그인 뒤에 와도 새 로그인은 그대로', async () => {
  const { box, asked, store } = tab();
  box.setSession(OLD, ME.a);
  const late = quiet(box.memberCall('me'));
  box.dropSession();
  box.setSession(NEW, ME.a);
  asked[0].answer(401, GONE);
  assert.equal((await late).status, 401);
  assert.equal(box.S.session, NEW);
  assert.equal(store.get('bj_session'), NEW);
});

test('로그인 없이 보낸 요청의 401 은 그 사이 한 로그인을 풀지 않는다', async () => {
  const { box, asked, store } = tab();
  const late = quiet(box.commentCall('add'));
  box.setSession(NEW, ME.a);
  asked[0].answer(401, GONE);
  await late;
  assert.equal(store.get('bj_session'), NEW);
});

test('지금 로그인이 정말 끝났으면 푼다', async () => {
  const { box, asked, store } = tab();
  box.setSession(OLD, ME.a);
  const p = quiet(box.memberCall('me'));
  asked[0].answer(401, GONE);
  await p;
  assert.equal(box.S.session, '');
  assert.equal(box.S.me, null);
  assert.equal(store.size, 0);
});

test('다른 탭의 새 로그인: 같은 계정이면 이어서 쓰고, 다른 계정이면 이 탭만 로그인 전으로', async () => {
  for (const [who, now] of [['a', NEW], ['b', '']]) {
    const { box, asked, store } = tab();
    box.setSession(OLD, ME.a);
    const p = quiet(box.memberCall('me'));
    store.set('bj_session', NEW); store.set('bj_me', JSON.stringify(ME[who])); store.set('bj_owns', '["munchi"]');
    asked[0].answer(401, GONE);
    await p;
    assert.equal(box.S.session, now);
    assert.equal(store.get('bj_session'), NEW);
    assert.equal(JSON.parse(store.get('bj_me')).id, ME[who].id);
    assert.equal(store.get('bj_owns'), '["munchi"]');
  }
});

test('비밀번호를 틀린 401 은 로그인을 풀지 않는다', async () => {
  for (const [action, error] of [['password', '지금 비밀번호가 맞지 않아요.'], ['withdraw', '비밀번호가 맞지 않아요.']]) {
    const { box, asked, store } = tab();
    box.setSession(OLD, ME.a);
    const p = quiet(box.memberCall(action, {}));
    asked[0].answer(401, { ok: false, error });
    assert.equal((await p).message, error);
    assert.equal(store.get('bj_session'), OLD);
  }
});

test('옛 계정의 늦은 내 정보 답이 새 계정을 덮지 않는다', async () => {
  const { box, asked } = tab();
  box.setSession(OLD, ME.a);
  const late = box.loadMe();
  box.setSession(NEW, ME.b);
  asked[0].answer(200, { ok: true, member: ME.a, owns: ['munchi'] });
  await late;
  assert.equal(box.S.me.id, ME.b.id);
  assert.equal(box.S.owns.length, 0);
});

test('로그아웃은 표가 이미 끝났어도 이 브라우저에서 푼다 · 기다리는 사이 한 새 로그인은 그대로', async () => {
  const one = tab();
  one.box.setSession(OLD, ME.a);
  const p = one.box.logoutAll();
  one.store.set('bj_session', NEW);
  one.asked[0].answer(401, GONE);
  await p;
  assert.equal(one.store.get('bj_session'), undefined);
  const two = tab();
  two.box.setSession(OLD, ME.a);
  const q = two.box.logoutAll();
  two.box.setSession(NEW, ME.a);
  two.asked[0].answer(200, { ok: true });
  await q;
  assert.equal(two.store.get('bj_session'), NEW);
});

test('로그아웃 답보다 다른 요청의 401 이 먼저 와도 로그아웃 뒷정리를 한다', async () => {
  const { box, asked, store } = tab();
  box.setSession(OLD, ME.a);
  store.set('bj_sso_at', '1');
  const other = quiet(box.commentCall('add')), out = box.logoutAll();
  asked[0].answer(401, GONE);
  await other;
  asked[1].answer(200, { ok: true });
  await out;
  assert.equal(store.get('bj_sso_at'), undefined);
  assert.equal(store.get('ss:bj_sso_tried'), '1');
});

test('로그아웃하는 중에는 다른 탭의 로그인을 이어받지 않는다', async () => {
  const { box, asked, store } = tab();
  box.setSession(OLD, ME.a);
  const other = quiet(box.commentCall('add')), out = box.logoutAll();
  store.set('bj_session', NEW);
  asked[0].answer(401, GONE);
  await other;
  asked[1].answer(401, GONE);
  await out;
  assert.equal(box.S.session, '');
  assert.equal(store.get('bj_session'), undefined);
  assert.equal(store.get('bj_me'), undefined);
});

test('401 에서 바로 dropSession 을 부르는 곳이 없다 · 운영자 앱도 보낸 표를 견준다', () => {
  assert.ok(!/401[^\n]*dropSession\(/.test(app));
  assert.ok(ops.includes('if (S.session === sent) signOut();'));
});
