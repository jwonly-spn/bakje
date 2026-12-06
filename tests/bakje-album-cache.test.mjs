// bakje 앨범 1분 기억과 먼치킨 엠베서더(v10 — 합침 고침 라운드 1 · 1월 1일 미리 해 보기 ③-8) 시험: node --test tests/bakje-album-cache.test.mjs
// bakje/index.ts 의 "시험이 따로 읽는 곳(앨범 기억)"(albumRow · ambOwned)만 잘라 가짜 DB 로 돌린다. 그 구역이 쓰는 바깥 이름(db · q · fail · ALBUM_RE)은 시험이 넣는다.
//  끝나기 직전에 기억한 엠베서더 앨범도 0시 뒤 같은 1분 안에 paid_until 을 비운 것처럼(글 올리기 됨) · 엠베서더 아니면 끝난 그대로 · 기억한 줄은 안 바뀜.
// 앨범·회원 번호는 지어낸 것.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'supabase', 'functions', 'bakje', 'index.ts');
const raw = fs.readFileSync(SRC, 'utf8');
const START = '// ==== 시험이 따로 읽는 곳(앨범 기억) 시작 ====', END_MARK = '// ==== 시험이 따로 읽는 곳(앨범 기억) 끝 ====';
assert.equal(raw.split(START).length, 2, '시작 표시가 하나');
assert.equal(raw.split(END_MARK).length, 2, '끝 표시가 하나');
const part = raw.slice(raw.indexOf(START), raw.indexOf(END_MARK));
const ALBUM_RE = /^[a-z][a-z0-9-]{1,30}$/;
class Fail extends Error { constructor(status, message) { super(message); this.status = status; } }

function load({ albums = {}, owners = [], ambs = [] } = {}) {
  const calls = [];
  const tables = { bj_albums: Object.values(albums), bj_album_owners: owners, bj_ambassadors: ambs };
  const db = {
    from(table) {
      calls.push(table);
      const where = [];
      const run = () => tables[table].filter((r) => where.every(([c, v, op]) => (op === 'in' ? v.includes(r[c]) : r[c] === v)));
      const b = {
        select() { return b; }, eq(c, v) { where.push([c, v]); return b; }, in(c, v) { where.push([c, v, 'in']); return b; },
        limit(n) { return Promise.resolve({ data: run().slice(0, n), error: null }); },
        maybeSingle() { return Promise.resolve({ data: run()[0] ? { ...run()[0] } : null, error: null }); },
        then(ok, no) { return Promise.resolve({ data: run(), error: null }).then(ok, no); }
      };
      return b;
    }
  };
  const q = async (p) => { const { data, error } = await p; if (error) throw error; return data; };
  const fail = (s, m) => new Fail(s, m);
  const m = new Function('db', 'q', 'fail', 'ALBUM_RE', stripTypeScriptTypes(part) + '\nreturn { albumRow, ambOwned, albumCache };')(db, q, fail, ALBUM_RE);
  return { ...m, calls, tables };
}
const END = Date.parse('2027-01-01T00:00:00+09:00');
const row = () => ({ id: 'dodam', name: '도담 추억앨범', state: 'active', paid_until: END - 1000 });   // 12/31 23:59:59 끝(엠베서더 앨범)
const OWN = [{ album: 'dodam', member: 'mAmb' }];

test('v10: 끝나기 직전에 기억한 엠베서더 앨범 → 0시 뒤 같은 1분 안에도 paid_until 없음(글 올리기 됨) · 엠베서더 묻기는 한 번 · 앨범 줄 다시 안 읽음', async () => {
  const yes = load({ albums: { dodam: row() }, owners: OWN, ambs: [{ member: 'mAmb' }] });
  const before = await yes.albumRow('dodam', END - 30000);
  assert.equal(before.paid_until, END - 1000, '끝나기 전에는 그대로');
  assert.deepEqual(yes.calls, ['bj_albums'], '끝나기 전엔 엠베서더를 묻지 않음');
  const after = await yes.albumRow('dodam', END + 20000);
  assert.equal(after.paid_until, null);
  assert.deepEqual(yes.calls, ['bj_albums', 'bj_album_owners', 'bj_ambassadors'], '기억한 줄 + 엠베서더 한 번');
  assert.equal((await yes.albumRow('dodam', END + 25000)).paid_until, null);
  assert.equal(yes.calls.length, 3, '같은 1분 안엔 다시 안 물음');
  // 기억한 줄은 그대로(사본만 비움)
  assert.equal(yes.albumCache.get('dodam').row.paid_until, END - 1000);
  // 1분 지나면 다시 읽고 다시 물음 — 엠베서더를 풀었으면 그때부터 끝난 그대로
  yes.tables.bj_ambassadors.length = 0;
  const later = await yes.albumRow('dodam', END + 70000);
  assert.equal(later.paid_until, END - 1000);
  assert.deepEqual(yes.calls.slice(3), ['bj_albums', 'bj_album_owners', 'bj_ambassadors']);
});

test('v10: 엠베서더 아닌 주인 → 끝난 그대로 · 주인 없음 → 끝난 그대로 · 시범(paid_until 없음)·아직 안 끝남 → 묻지 않음 · fresh 면 다시 읽음 · 없는 앨범 404 · 이름 틀림 400', async () => {
  const no = load({ albums: { dodam: row() }, owners: OWN, ambs: [{ member: 'mOther' }] });
  await no.albumRow('dodam', END - 30000);
  assert.equal((await no.albumRow('dodam', END + 20000)).paid_until, END - 1000);
  const none = load({ albums: { dodam: row() } });
  assert.equal((await none.albumRow('dodam', END + 20000)).paid_until, END - 1000);
  assert.deepEqual(none.calls, ['bj_albums', 'bj_album_owners'], '주인이 없으면 엠베서더 표는 안 봄');
  const trial = load({ albums: { dodam: { ...row(), paid_until: null } }, owners: OWN, ambs: [{ member: 'mAmb' }] });
  assert.equal((await trial.albumRow('dodam', END + 20000)).paid_until, null);
  assert.deepEqual(trial.calls, ['bj_albums']);
  const fresh = load({ albums: { dodam: row() } });
  await fresh.albumRow('dodam', END - 30000);
  await fresh.albumRow('dodam', END - 29000, true);
  assert.deepEqual(fresh.calls, ['bj_albums', 'bj_albums']);
  await assert.rejects(fresh.albumRow('nope', END), (e) => e.status === 404);
  await assert.rejects(fresh.albumRow('Bad!', END), (e) => e.status === 400);
});

test('bakje health 판 = 10', () => {
  assert.match(raw, /const VERSION = 10, BUCKET = 'bakje'/);
});
