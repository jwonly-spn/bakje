// 이용권 선물 취소(ops-gift-list · ops-gift-cancel — 2026-12-30) 시험: node --test tests/bakje-gift-cancel.test.mjs
//  선물로 남은 날만 뺀다 · 산 이용권과 다른 선물의 날은 그대로 · 두 번 눌러도 한 번 · 끝난 선물과 날짜가 안 맞는 것은 멈춤. 이름은 모두 지어낸 것이에요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupBilling as setup, ok, DAY, BEFORE_DEC, AFTER_JAN, PAID_FROM, monthEnd, monthAfter } from './helpers/billing-fakes.mjs';

let seq = 0;
const key = () => 'c' + String(++seq).padStart(10, '0');
const give = async (s, body = {}, m = 'mDj') => ok(await s.call('mOp', 'ops-gift', { member: m, months: 1, tier: 'plus', key: key(), ...body })).order;
const buy = async (s, plan = 'munchkin', months = 1, extra = {}) => {
  const o = ok(await s.call('mDj', 'order', { plan, months, payer: '밤톨', ...extra })).order;
  ok(await s.call('mDj', 'sent', { id: o.id }));
  ok(await s.call('mOp', 'ops-confirm', { id: o.id }));
  return o;
};
const cancel = (s, o, who = 'mOp', m = 'mDj') => s.call(who, 'ops-gift-cancel', { member: m, id: o.id });
const list = async (s) => ok(await s.call('mOp', 'ops-gift-list', { member: 'mDj' }));
const ent = (s, p = 'munchkin', m = 'mDj') => s.T.bj_entitlements.find((e) => e.member === m && e.product === p)?.until ?? null;
const row = (s, o) => s.T.bj_orders.find((x) => x.id === o.id);
const M = (n) => monthEnd(PAID_FROM, n);   // 1월 1일부터 n 개월 뒤 0시

test('선물 취소: 운영자만 · 시작 전 PRO 선물은 통째로 없어짐 · 회원 신청 줄은 취소로 남음 · 다시 눌러도 그대로', async () => {
  const s = setup({ now: BEFORE_DEC });
  const g = await give(s, { tier: 'pro' });
  assert.deepEqual([ent(s), ent(s, 'album')], [M(1), M(1)]);
  for (const who of ['mDj', 'mEtc']) for (const a of ['ops-gift-cancel', 'ops-gift-list']) assert.equal((await s.call(who, a, { member: 'mDj', id: g.id })).status, 403);
  assert.deepEqual([ent(s), row(s, g).state], [M(1), 'paid']);
  const l = await list(s);
  assert.deepEqual([l.gifts.length, l.gifts[0].after], [1, { munchkin: null, album: null }]);
  assert.equal(ok(await s.call('mOp', 'ops-members')).members.find((m) => m.id === 'mDj').gifts, 1);
  const r = ok(await cancel(s, g));
  assert.equal(r.again, undefined);
  assert.equal(r.member.gifts, undefined);
  assert.deepEqual([ent(s), ent(s, 'album'), row(s, g).state, row(s, g).done], [null, null, 'canceled', BEFORE_DEC]);
  assert.equal(ok(await cancel(s, g)).again, true);
  s.setNow(BEFORE_DEC + DAY);
  assert.equal(ok(await cancel(s, g)).again, true, '나중에 다시 눌러도 더 안 빠짐');
  assert.equal(ent(s), null);
  const l2 = await list(s);
  assert.deepEqual([l2.gifts, l2.why], [[], '취소할 선물이 없어요.']);
  assert.equal(ok(await s.call('mDj', 'info')).orders.find((o) => o.id === g.id).state, 'canceled');
});

test('선물 취소: 동시에 두 번 눌러도 한 번만 빠짐(다른 선물은 그대로)', async () => {
  const s = setup({ now: BEFORE_DEC });
  await give(s, { months: 2 });
  const g = await give(s);
  assert.equal(ent(s), M(3));
  const rs = await Promise.all([cancel(s, g), cancel(s, g), cancel(s, g)]);
  assert.ok(rs.every((r) => r.status === 200), JSON.stringify(rs.map((r) => r.body)));
  assert.equal(ent(s), M(2));
  assert.equal(row(s, g).state, 'canceled');
});

test('선물 취소: 쓰는 중이면 쓴 날은 두고 남은 날만 · 뒤에 산 한 달은 한 달 그대로', async () => {
  const s = setup({ now: AFTER_JAN });
  const g = await give(s);
  assert.equal(ent(s), monthEnd(AFTER_JAN));
  s.setNow(AFTER_JAN + 1000);
  await buy(s);
  assert.equal(ent(s), monthEnd(AFTER_JAN, 2));
  s.setNow(AFTER_JAN + 10 * DAY);
  ok(await cancel(s, g));
  assert.equal(ent(s), monthAfter(AFTER_JAN + 10 * DAY), '내일부터 산 한 달');
});

test('선물 취소: 산 이용권 위에 붙은 선물 · 추억앨범 결제 끝나는 날도 같이 돌아감 · 산 기간은 그대로', async () => {
  const s = setup({ now: BEFORE_DEC });
  await buy(s, 'bundle', 1, { newAlbum: { label: '밤톨이', name: '밤톨 앨범' } });
  const a = s.T.bj_albums[0];
  assert.deepEqual([ent(s), ent(s, 'album'), a.paid_until], [M(1), M(1), M(1)]);
  const g = await give(s, { tier: 'pro', months: 12 });
  assert.ok(a.paid_until > M(12) && ent(s) === a.paid_until);
  ok(await cancel(s, g));
  assert.deepEqual([ent(s), ent(s, 'album'), s.T.bj_albums[0].paid_until], [M(1), M(1), M(1)]);
});

test('선물 취소: 이미 다 쓴 선물은 못 함(뒤에 산 이용권 그대로) · 7일 선물 · 없는 번호 · 남의 번호 · 산 신청 번호', async () => {
  const s = setup({ now: AFTER_JAN });
  const g = await give(s, { months: undefined, days: 7 });
  s.setNow(AFTER_JAN + 1000);
  const o = await buy(s);
  s.setNow(AFTER_JAN + 7 * DAY);
  const before = ent(s);
  const r = await cancel(s, g);
  assert.deepEqual([r.status, r.body.error], [409, '이미 다 쓴 선물이라 취소할 수 없어요.']);
  assert.equal((await list(s)).why, '이미 다 쓴 선물이라 취소할 수 없어요.');
  assert.equal((await cancel(s, o)).status, 404, '산 신청은 취소 못 함');
  assert.equal((await cancel(s, g, 'mOp', 'mEtc')).status, 404);
  for (const id of ['', null, 5, 'oxxxxxxxxxxx']) assert.equal((await s.call('mOp', 'ops-gift-cancel', { member: 'mDj', id })).status, 404);
  assert.deepEqual([ent(s), row(s, g).state, row(s, o).state], [before, 'paid', 'paid']);
});

test('선물 취소: PRO 선물로 만든 앨범도 선물 끝에 맞춰 닫힘(지우지 않음)', async () => {
  for (const [at, days, want] of [[AFTER_JAN, 5, AFTER_JAN + 5 * DAY], [BEFORE_DEC, 5, PAID_FROM - 1]]) {
    const s = setup({ now: at });
    const g = await give(s, { tier: 'pro' });
    ok(await s.call('mDj', 'amb-album', { label: '밤톨이', name: '밤톨 앨범' }));
    s.setNow(at + days * DAY);
    ok(await cancel(s, g));
    assert.equal(s.T.bj_albums.length, 1);
    assert.equal(s.T.bj_albums[0].paid_until, want);
  }
});

const subRow = (o = {}) => ({ id: 's000000000001', member: 'mDj', plan: 'munchkin', months: 1, album: null, state: 'active', test_only: false, created: 1, cycle: 1, ...o });

test('선물 취소: 저장된 날이 받은 기록과 다르면 아무것도 안 바꾸고 멈춤 · 자동 갱신을 켠 분도 멈춤', async () => {
  const s = setup({ now: BEFORE_DEC });
  const g = await give(s, { tier: 'pro' });
  s.T.bj_entitlements.find((e) => e.product === 'album').until += 3 * DAY;
  const snap = JSON.stringify([s.T.bj_entitlements, s.T.bj_orders]);
  assert.equal((await cancel(s, g)).status, 409);
  assert.match((await list(s)).why, /받은 기록과 달라서/);
  assert.equal(JSON.stringify([s.T.bj_entitlements, s.T.bj_orders]), snap);
  const u = setup({ now: BEFORE_DEC });
  const h = await give(u);
  u.T.bj_subs.push(subRow());
  const no = await cancel(u, h);
  assert.deepEqual([no.status, ent(u), row(u, h).state], [409, M(1), 'paid']);
  assert.match(no.body.error, /자동 갱신/);
});

test('선물 취소: 빼다가 끊겨 취소로만 남은 것은 다시 누르면 마저 빠짐 · 취소한 선물 번호로 다시 선물해도 안 늘어남', async () => {
  const s = setup({ now: BEFORE_DEC });
  const k = key();
  const g = await give(s, { tier: 'pro', key: k });
  Object.assign(row(s, g), { state: 'canceled', done: BEFORE_DEC });
  s.T.bj_entitlements.splice(s.T.bj_entitlements.findIndex((e) => e.product === 'album'), 1);
  s.setNow(BEFORE_DEC + 60000);
  assert.equal(ok(await cancel(s, g)).again, undefined);
  assert.deepEqual([ent(s), ent(s, 'album')], [null, null]);
  const r = await s.call('mOp', 'ops-gift', { member: 'mDj', months: 1, tier: 'pro', key: k });
  assert.equal(r.status, 409);
  assert.equal(ent(s), null);
});

// 아무 차례로나 사고 · 선물하고 · 취소해도: 취소한 선물을 쓴 날까지만 세고 처음부터 다시 센 날과 같다(달력은 시험 쪽 monthEnd 로 따로 셈).
test('선물 취소: 마구 섞은 200판 — 처음부터 다시 센 날과 같고, 산 개월은 늘 꽉 찬 개월', async () => {
  let r = 20261230;
  const rnd = (n) => { r = (r * 48271) % 2147483647; return Math.floor(r / 2147483647 * n); };
  const count = (items) => {
    let cur = 0;
    for (const x of items) {
      const on = Math.max(cur, PAID_FROM) > Math.max(x.t, PAID_FROM);
      const base = x.months ? (on ? monthAfter(cur, 0) : monthEnd(Math.max(x.t, PAID_FROM), 0)) : Math.max(x.t, cur, PAID_FROM);
      const end = x.months ? monthEnd(base, x.months) : base + 7 * DAY;
      cur = x.stop == null || x.stop >= end ? end : x.stop <= base ? cur : x.stop;
      x.end = end; x.base = base;
    }
    return cur;
  };
  let done = 0;
  for (let run = 0; run < 200; run++) {
    const s = setup({ now: PAID_FROM + rnd(60) * DAY - (rnd(3) ? 0 : 65 * DAY) });
    const items = [];
    let t = s.now();
    for (let i = 0; i < 9; i++) {
      s.setNow(t += 1000 + rnd(DAY / 4));
      const act = rnd(4);
      if (act === 0) items.push({ id: (await buy(s)).id, t, months: 1 });
      else if (act === 1) { const n = [1, 2, 12, 0][rnd(4)]; items.push({ gift: await give(s, n ? { months: n } : { months: undefined, days: 7 }), t, months: n }); }
      else if (act === 2) {
        const gs = items.filter((x) => x.gift && x.stop == null && x.end > t + DAY);
        if (gs.length) { const x = gs[rnd(gs.length)], was = ent(s); ok(await cancel(s, x.gift)); x.stop = t; done++; assert.ok((ent(s) || 0) < was); }
      } else s.setNow(t += rnd(25) * DAY);
      const want = count(items);
      assert.ok(Math.abs((ent(s) || 0) - want) < 1000, `판 ${run} 걸음 ${i}: ${new Date(ent(s) || 0).toISOString()} ≠ ${new Date(want).toISOString()}`);
    }
  }
  assert.ok(done > 100, '취소한 횟수 ' + done);
});

test("선물 취소: 빼는 도중 서버가 끊기면 뺀 것까지 되돌리고, 다시 누르면 됨", async () => {
  const s = setup({ now: BEFORE_DEC });
  await buy(s, "bundle", 1, { newAlbum: { label: "밤톨이", name: "밤톨 앨범" } });
  s.setNow(BEFORE_DEC + 1000);
  const g = await give(s, { tier: "pro" });
  const orig = s.db.from.bind(s.db);
  let broke = 0;
  s.db.from = (n) => {
    const b = orig(n);
    if (n !== "bj_albums") return b;
    const up = b.update.bind(b);
    b.update = (v) => { if (!broke++) return { eq() { return this; }, select: async () => ({ data: null, error: { code: "XX", message: "시험: 끊김" } }) }; return up(v); };
    return b;
  };
  assert.equal((await cancel(s, g)).status, 503);
  assert.equal(broke, 1);
  assert.deepEqual([ent(s), ent(s, "album"), s.T.bj_albums[0].paid_until, row(s, g).state], [M(2), M(2), M(2), "paid"]);
  ok(await cancel(s, g));
  assert.deepEqual([ent(s), ent(s, "album"), s.T.bj_albums[0].paid_until, row(s, g).state], [M(1), M(1), M(1), "canceled"]);
});
