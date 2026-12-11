// 입금 확인 전 임시 이용권(합침 고침 라운드 1 D — 사용자 12/6 밤 "나 추천대로") 시험: node --test tests/bakje-temp-pass.test.mjs
//  1/1 뒤 · 먼치킨이 든 계좌이체 신청을 "입금했어요"(sent) 하고 기다리는 중이면 가장 이른 sent + 48시간까지 munchkin-pass active(temp·tempUntil)
//  · 한 사람당 한 번(sent 찍힌 거절·취소 신청이 있으면 없음) · paid 이력은 상관없음 · 운영자·엠베서더·추억앨범은 그대로 · info.tempUntil(화면 한 줄)
// 이름은 모두 지어낸 시험 값이에요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupBilling as setup, ok, DAY, AFTER_DEC, AFTER_JAN } from './helpers/billing-fakes.mjs';

const H = 3600000, NOW = AFTER_JAN;
const FAR = Date.parse('2100-12-31T23:59:59+09:00');
let n = 0;
const order = (more = {}) => ({ id: 'otemp' + String(++n).padStart(6, '0'), member: 'mDj', nick: '밤톨', plan: 'munchkin', months: 1, amount: 3000, payer: '밤톨1234',
  created: NOW - 3 * DAY, state: 'pending', pay: 'bank', ...more });
const pass = async (s, who = 'mDj') => ok(await s.call(who, 'munchkin-pass'));
const pick = (p) => ({ active: p.active, until: p.until, temp: p.temp, tempUntil: p.tempUntil });

test('1/1 뒤 "입금했어요" 1시간 전 → active · temp · tempUntil = sent + 48시간 · info.tempUntil 같은 값(ents 는 그대로) · 49시간 전 → 없음', async () => {
  const sent = NOW - H;
  const s = setup({ now: NOW, orders: [order({ sent })] });
  assert.deepEqual(pick(await pass(s)), { active: true, until: sent + 48 * H, temp: true, tempUntil: sent + 48 * H });
  const info = ok(await s.call('mDj', 'info'));
  assert.equal(info.tempUntil, sent + 48 * H);
  assert.equal(info.ents.munchkin ?? null, null, '산 기간은 그대로(없음)');
  // 47시간 59분 뒤까지 · 48시간 되는 순간 끝
  s.setNow(sent + 48 * H - 1);
  assert.equal((await pass(s)).active, true);
  s.setNow(sent + 48 * H);
  assert.deepEqual(pick(await pass(s)), { active: false, until: null, temp: undefined, tempUntil: undefined });
  const old = setup({ now: NOW, orders: [order({ sent: NOW - 49 * H })] });
  assert.deepEqual(pick(await pass(old)), { active: false, until: null, temp: undefined, tempUntil: undefined });
  assert.equal(ok(await old.call('mDj', 'info')).tempUntil, null);
});

test('실제 흐름: 신청 → "입금했어요" → temp · 운영자가 거절하면 다음 물음부터 없음 · 그 뒤 새 신청에 입금했어요를 눌러도 다시 못 받음(한 사람당 한 번)', async () => {
  const s = setup({ now: NOW });
  const o = ok(await s.call('mDj', 'order', { plan: 'munchkin', months: 1 })).order;
  assert.equal((await pass(s)).temp, undefined, '입금했어요 전에는 없음');
  ok(await s.call('mDj', 'sent', { id: o.id }));
  assert.deepEqual(pick(await pass(s)), { active: true, until: NOW + 48 * H, temp: true, tempUntil: NOW + 48 * H });
  ok(await s.call('mOp', 'ops-reject', { id: o.id, note: '입금 없음' }));
  assert.deepEqual(pick(await pass(s)), { active: false, until: null, temp: undefined, tempUntil: undefined });
  const o2 = ok(await s.call('mDj', 'order', { plan: 'munchkin', months: 1 })).order;
  ok(await s.call('mDj', 'sent', { id: o2.id }));
  assert.equal((await pass(s)).active, false);
  assert.equal(ok(await s.call('mDj', 'info')).tempUntil, null);
  // 확인하면 진짜 이용권(temp 칸 없음)
  ok(await s.call('mOp', 'ops-confirm', { id: o2.id }));
  const p = await pass(s);
  assert.equal(p.active, true);
  assert.equal(p.temp, undefined);
});

test('한 사람당 한 번: sent 찍힌 취소 신청도 막음 · sent 없이 취소한 신청은 상관없음 · paid 이력 + 새 신청은 받음 · 겹친 두 신청은 가장 이른 sent 기준', async () => {
  const sent = NOW - 2 * H;
  const canceledSent = setup({ now: NOW, orders: [order({ state: 'canceled', sent: NOW - 5 * DAY, done: NOW - 5 * DAY }), order({ sent })] });
  assert.equal((await pass(canceledSent)).active, false);
  const canceledBare = setup({ now: NOW, orders: [order({ state: 'canceled', done: NOW - 5 * DAY }), order({ sent })] });
  assert.equal((await pass(canceledBare)).tempUntil, sent + 48 * H);
  const paidBefore = setup({ now: NOW, orders: [order({ state: 'paid', sent: NOW - 40 * DAY, done: NOW - 39 * DAY }), order({ sent })] });
  assert.equal((await pass(paidBefore)).tempUntil, sent + 48 * H);
  const two = setup({ now: NOW, orders: [order({ sent: NOW - 30 * H, plan: 'bundle', amount: 5000 }), order({ sent: NOW - H })] });
  assert.deepEqual(pick(await pass(two)), { active: true, until: NOW + 18 * H, temp: true, tempUntil: NOW + 18 * H });
});

test('없음: 1/1 전(temp 칸 없음) · 추억앨범만 신청 · 입금했어요 안 누름 · 카드 신청 · 산 기간이 임시 끝보다 김(그대로) / 짧으면 임시 끝까지', async () => {
  const before = setup({ now: AFTER_DEC, orders: [order({ sent: AFTER_DEC - H, created: AFTER_DEC - DAY })] });
  const b = await pass(before);
  assert.equal('temp' in b, false);
  assert.equal('tempUntil' in b, false);
  assert.equal(b.free, true);
  assert.equal(ok(await before.call('mDj', 'info')).tempUntil, null);
  const album = setup({ now: NOW, orders: [order({ plan: 'album', sent: NOW - H })] });
  assert.equal((await pass(album)).active, false);
  const bare = setup({ now: NOW, orders: [order()] });
  assert.equal((await pass(bare)).active, false);
  const card = setup({ now: NOW, orders: [order({ pay: 'card', pay_id: 'mk-otempcard001', sent: NOW - H })] });
  assert.equal((await pass(card)).active, false);
  const longer = setup({ now: NOW, ents: [{ member: 'mDj', product: 'munchkin', until: NOW + 10 * DAY }], orders: [order({ sent: NOW - H })] });
  assert.deepEqual(pick(await pass(longer)), { active: true, until: NOW + 10 * DAY, temp: undefined, tempUntil: undefined });
  assert.equal(ok(await longer.call('mDj', 'info')).tempUntil, null);
  const shorter = setup({ now: NOW, ents: [{ member: 'mDj', product: 'munchkin', until: NOW + H }], orders: [order({ sent: NOW - H })] });
  assert.deepEqual(pick(await pass(shorter)), { active: true, until: NOW + 47 * H, temp: true, tempUntil: NOW + 47 * H });
});

test('운영자·엠베서더 답은 그대로(temp 칸 없음) · 추억앨범 이용권·앨범은 건드리지 않음', async () => {
  const s = setup({ now: NOW, ambs: [{ member: 'mDj', since: 1, note: '시험', by_member: null }], orders: [order({ sent: NOW - H }), order({ member: 'mOp', nick: '운영자', sent: NOW - H })] });
  const amb = await pass(s);
  assert.deepEqual({ until: amb.until, temp: amb.temp, ambassador: amb.ambassador }, { until: FAR, temp: undefined, ambassador: true });
  const op = await pass(s, 'mOp');
  assert.deepEqual({ until: op.until, temp: op.temp }, { until: FAR, temp: undefined });
  assert.equal(ok(await s.call('mDj', 'info')).tempUntil, null);
  const t = setup({ now: NOW, orders: [order({ plan: 'bundle', amount: 5000, sent: NOW - H })] });
  ok(await t.call('mDj', 'munchkin-pass'));
  const info = ok(await t.call('mDj', 'info'));
  assert.equal(info.ents.album ?? null, null);
  assert.equal(t.T.bj_entitlements.length, 0, '이용권 줄을 만들지 않음');
});

test('12월에 "입금했어요" 하고 1/1 까지 확인 못 받은 신청 → 1/1 0시 + 48시간까지(12월 sent + 48시간이 아님) · 48시간 되는 순간 끝', async () => {
  const JAN = Date.parse('2027-01-01T00:00:00+09:00');
  const sent = JAN - 11 * DAY;
  const s = setup({ now: JAN + H, orders: [order({ sent, created: sent - H })] });
  assert.deepEqual(pick(await pass(s)), { active: true, until: JAN + 48 * H, temp: true, tempUntil: JAN + 48 * H });
  assert.equal(ok(await s.call('mDj', 'info')).tempUntil, JAN + 48 * H);
  s.setNow(JAN + 48 * H - 1);
  assert.equal((await pass(s)).active, true);
  s.setNow(JAN + 48 * H);
  assert.deepEqual(pick(await pass(s)), { active: false, until: null, temp: undefined, tempUntil: undefined });
  // 12/31 23시에 누른 분도 1/1 0시 + 48시간(23시 + 48시간 아님)
  const late = setup({ now: JAN + H, orders: [order({ sent: JAN - H, created: JAN - 2 * H })] });
  assert.equal((await pass(late)).tempUntil, JAN + 48 * H);
});

test('고침 라운드 2(검토 8 Important 1): "입금했어요"를 47시간마다 다시 보내도 sent 는 처음 한 번 — 첫 sent + 48시간에서 끝 · 운영자 알림 한 번 · 현금영수증은 처음 것', async () => {
  const s = setup({ now: NOW });
  const o = ok(await s.call('mDj', 'order', { plan: 'munchkin', months: 1 })).order;
  const first = ok(await s.call('mDj', 'sent', { id: o.id }));
  assert.equal(first.order.sent, NOW);
  for (let i = 1; i <= 3; i++) {
    s.setNow(NOW + i * 47 * H);
    const again = ok(await s.call('mDj', 'sent', { id: o.id, receipt: { kind: 'personal', number: '010-1234-5678' } }));
    assert.equal(again.order.sent, NOW, '다시 보내도 sent 그대로');
    const p = await pass(s);
    if (i === 1) assert.deepEqual(pick(p), { active: true, until: NOW + 48 * H, temp: true, tempUntil: NOW + 48 * H }, '47시간 뒤에도 끝은 첫 sent + 48시간');
    else assert.deepEqual(pick(p), { active: false, until: null, temp: undefined, tempUntil: undefined }, `${i * 47}시간 뒤엔 끝남`);
  }
  const row = s.T.bj_orders.find((x) => x.id === o.id);
  assert.equal(row.sent, NOW);
  assert.equal(row.receipt_kind ?? null, null, '다시 보낸 현금영수증은 저장 안 함(처음 것 그대로)');
  assert.equal(s.net.hooks.filter((t) => t.includes('입금했어요')).length, 1, '운영자 알림은 처음 한 번만');
  // 남의 신청·카드 신청·끝난 신청은 전처럼 404
  assert.equal((await s.call('mEtc', 'sent', { id: o.id })).status, 404);
  ok(await s.call('mOp', 'ops-reject', { id: o.id, note: '입금 없음' }));
  assert.equal((await s.call('mDj', 'sent', { id: o.id })).status, 404);
});
