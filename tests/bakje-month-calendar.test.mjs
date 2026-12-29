// 이용권 한 달 = 달력(2026-12-30 지원 님 "1월 10일에 결제하면 2월 9일까지 이런식으로") 시험: node --test tests/bakje-month-calendar.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupBilling as setup, ok, DAY, PAID_FROM, monthEnd, monthAfter } from './helpers/billing-fakes.mjs';

const K = (s) => Date.parse(s + ':00+09:00');
const shown = (ms) => new Date(ms - 1 + 9 * 3600000).toISOString().slice(0, 10);   // 화면의 "○월 ○일까지"(endDay)
const ent = (s, p = 'munchkin') => s.T.bj_entitlements.find((e) => e.member === 'mDj' && e.product === p)?.until ?? null;
const buy = async (s, plan = 'munchkin', months = 1) => {
  for (const x of s.T.bj_sessions) x.expires = s.now() + 400 * DAY;   // 몇 달을 건너뛰어도 로그인은 그대로
  s.db.hits.clear();   // 신청 횟수 제한(1시간 10번)은 이 시험의 일이 아님
  const o = ok(await s.call('mDj', 'order', { plan, months, payer: '밤톨' })).order;
  ok(await s.call('mDj', 'sent', { id: o.id }));
  return ok(await s.call('mOp', 'ops-confirm', { id: o.id }));
};
const give = (s, body) => s.call('mOp', 'ops-gift', { member: 'mDj', tier: 'plus', key: 'm' + String(Math.random()).slice(2, 12).padEnd(10, '0'), ...body });

test('산 날부터 다음 달 같은 날 전날까지 — 산 것과 선물이 같음(하루 중 언제든)', async () => {
  for (const [on, last] of [['2026-12-30T05:20', '2027-01-31'], ['2027-01-01T00:00', '2027-01-31'], ['2027-01-10T00:00', '2027-02-09'], ['2027-01-10T23:59', '2027-02-09'], ['2027-02-10T15:00', '2027-03-09'],
    ['2027-02-01T09:00', '2027-02-28'], ['2027-04-30T09:00', '2027-05-29'], ['2027-12-15T09:00', '2028-01-14'],
    ['2027-01-29T09:00', '2027-02-28'], ['2027-01-30T09:00', '2027-02-28'], ['2027-01-31T09:00', '2027-02-28'], ['2028-01-31T09:00', '2028-02-29'], ['2028-01-29T09:00', '2028-02-28'], ['2027-03-31T09:00', '2027-04-30']]) {
    const s = setup({ now: K(on) });
    await buy(s);
    assert.equal(shown(ent(s)), last, on + ' 산 것');
    const g = setup({ now: K(on) });
    ok(await give(g, { months: 1 }));
    assert.equal(ent(g), ent(s), on + ' 선물');
  }
});

test('이어서 늘리면 끝나는 날에 이어짐 · 다달이 24번 이어도 줄지 않음 · 끝난 뒤면 산 날부터', async () => {
  for (const day of ['2027-01-10', '2027-01-29', '2027-01-30', '2027-01-31', '2027-02-28']) {
    const s = setup({ now: K(day + 'T12:00') });
    await buy(s);
    let prev = ent(s);
    for (let i = 0; i < 24; i++) {
      s.setNow(prev - 3 * DAY + 10 * 3600000);
      await buy(s);
      const days = (ent(s) - prev) / DAY;
      assert.ok(Number.isInteger(days) && days >= 28 && days <= 31, day + ' ' + i + ' ' + days);
      assert.equal(ent(s), monthAfter(prev));
      prev = ent(s);
    }
    assert.ok(ent(s) >= monthEnd(K(day + 'T12:00'), 25), day + ' 처음 산 날로 25개월을 센 것보다 짧지 않음');
  }
  const s = setup({ now: K('2027-01-10T12:00') });
  await buy(s);
  s.setNow(K('2027-02-20T12:00'));
  await buy(s);
  assert.equal(shown(ent(s)), '2027-03-19');
});

test('7일 선물(하루 중간에 끝남) 뒤에 사면 다음 날부터 한 달 · 2개월·1년 선물', async () => {
  const s = setup({ now: K('2027-01-10T15:00') });
  ok(await give(s, { days: 7 }));
  assert.equal(ent(s), K('2027-01-17T15:00'));
  await buy(s);
  assert.equal(shown(ent(s)), '2027-02-17');
  for (const [months, last] of [[2, '2027-03-09'], [12, '2028-01-09']]) {
    const g = setup({ now: K('2027-01-10T15:00') });
    ok(await give(g, { months }));
    assert.equal(shown(ent(g)), last);
  }
});

test('쓰는 중에 더하기 값: 꽉 찬 한 달은 28~31일 어느 달이든 한 달 값까지 · 전(날 ÷ 30)보다 비싸지지 않음', async () => {
  for (const on of ['2026-12-20', '2027-01-10', '2027-02-10', '2027-03-31', '2027-07-01', '2027-07-31']) for (const wait of [0, 3, 13, 20]) for (const more of [0, 1, 2]) {
    const s = setup({ now: K(on + 'T12:00') });
    await buy(s);
    for (let i = 0; i < more; i++) await buy(s);
    s.setNow(K(on + 'T12:00') + wait * DAY);
    const q = ok(await s.call('mDj', 'info')).addons?.['add-album'];
    if (!q) continue;
    const price = 3000;
    assert.ok(q.amount <= price * (more + 1), on + ' ' + wait + ' ' + more + ' ' + q.amount);
    assert.ok(q.amount <= Math.ceil(price * q.days / 30 / 100) * 100, on + ' 전보다 비쌈 ' + q.amount);
    assert.ok(q.amount > 0);
  }
});
