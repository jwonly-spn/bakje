// 1년 이용권 = 달력 1년(2026-12-12 지원 님 "응 고쳐") 시험: node --test tests/bakje-year-calendar.test.mjs
//  전에는 1년 = 30일 × 12 = 360일이라 1/1 전에 산 1년치가 2027-12-27 0시(화면 "2027. 12. 26.까지")에 끝났어요.
//  이제 12개월마다 한국 시각 달력으로 1년 · 1개월은 그대로 30일(정기결제·추가 값 ÷30 그대로).
// 이름·값은 모두 지어낸 시험 값이에요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadBilling, setupBilling as setup, ok, DAY, BEFORE_DEC, AFTER_JAN, PAID_FROM } from './helpers/billing-fakes.mjs';

const K = (s) => Date.parse(s + ':00+09:00');   // 'YYYY-MM-DDTHH:mm' 한국 시각
const m = loadBilling(['plusMonths', 'quoteEnd']);
const endDay = (ms) => { const d = new Date(Number(ms) - 1 + 9 * 3600000); return `${d.getUTCFullYear()}. ${d.getUTCMonth() + 1}. ${d.getUTCDate()}.`; };   // 운영자 앱·추억앨범 화면과 같은 셈

test('plusMonths: 12개월 = 한국 시각 달력 1년 · 1개월 = 30일 · 0개월 = 그대로', () => {
  assert.equal(m.plusMonths(PAID_FROM, 12), K('2028-01-01T00:00'));
  assert.equal(endDay(m.plusMonths(PAID_FROM, 12)), '2027. 12. 31.');
  assert.equal(m.plusMonths(PAID_FROM, 1), PAID_FROM + 30 * DAY);
  assert.equal(m.plusMonths(PAID_FROM, 0), PAID_FROM);
  // 한국 시각 날짜가 바뀌는 언저리(한국 0시 = 전날 15시 UTC)도 한국 날짜·시각 그대로
  assert.equal(m.plusMonths(K('2027-03-05T00:30'), 12), K('2028-03-05T00:30'));
  assert.equal(m.plusMonths(K('2027-03-05T23:59'), 12), K('2028-03-05T23:59'));
  // 윤년: 2028-02-29 에서 1년 = 2029-03-01(날짜가 없으니 다음 날) · 2027-03-01 → 2028-03-01 = 366일
  assert.equal(m.plusMonths(K('2028-02-29T10:00'), 12), K('2029-03-01T10:00'));
  assert.equal(m.plusMonths(K('2027-03-01T00:00'), 12) - K('2027-03-01T00:00'), 366 * DAY);
  // 24개월 = 2년 · 13개월 = 1년 + 30일(지금 고를 수는 없지만 셈은 맞게)
  assert.equal(m.plusMonths(PAID_FROM, 24), K('2029-01-01T00:00'));
  assert.equal(m.plusMonths(PAID_FROM, 13), K('2028-01-01T00:00') + 30 * DAY);
});

test('1/1 전 1년치(먼치킨) 계좌이체 확인 → 2028-01-01 0시(화면 "2027. 12. 31.까지") · 봇 munchkin-pass 도 같은 날', async () => {
  const s = setup({ now: BEFORE_DEC });
  const o = ok(await s.call('mDj', 'order', { plan: 'munchkin', months: 12 })).order;
  const conf = ok(await s.call('mOp', 'ops-confirm', { id: o.id }));
  assert.equal(conf.until.munchkin, K('2028-01-01T00:00'));
  assert.equal(endDay(conf.until.munchkin), '2027. 12. 31.');
  const pass = ok(await s.call('mDj', 'munchkin-pass'));
  assert.equal(pass.until, K('2028-01-01T00:00'));
});

test('1/1 뒤 1년치는 남은 끝(또는 지금)부터 달력 1년 · 1개월은 30일 그대로', async () => {
  const s = setup({ now: AFTER_JAN, ents: [{ member: 'mDj', product: 'munchkin', until: K('2027-02-01T00:00') }] });
  const y = ok(await s.call('mDj', 'order', { plan: 'munchkin', months: 12 })).order;
  assert.equal(ok(await s.call('mOp', 'ops-confirm', { id: y.id })).until.munchkin, K('2028-02-01T00:00'));
  const mo = ok(await s.call('mDj', 'order', { plan: 'munchkin', months: 1 })).order;
  assert.equal(ok(await s.call('mOp', 'ops-confirm', { id: mo.id })).until.munchkin, K('2028-02-01T00:00') + 30 * DAY);
  const t = setup({ now: AFTER_JAN });
  const y2 = ok(await t.call('mDj', 'order', { plan: 'munchkin', months: 12 })).order;
  assert.equal(ok(await t.call('mOp', 'ops-confirm', { id: y2.id })).until.munchkin, K('2028-01-10T12:00'));
});

test('quoteEnd 12개월도 grantOrder 와 같은 셈(달력 1년)', () => {
  assert.equal(m.quoteEnd('munchkin', 12, {}, null, BEFORE_DEC), K('2028-01-01T00:00'));
  assert.equal(m.quoteEnd('munchkin', 12, { munchkin: K('2027-05-20T00:00') }, null, AFTER_JAN), K('2028-05-20T00:00'));
});

test('1년치를 산 뒤 추억앨범 더하기 값은 1년 값을 넘지 않음(365일 30,000원 · 윤년 366일도 30,000원 · 반년쯤은 날 비율)', () => {
  const b = loadBilling(['addonQuote']);
  const c = { prices: { munchkin: 3000, album: 3000, bundle: 5000 }, year: { munchkin: 30000, album: 30000, bundle: 50000 } };
  assert.equal(b.addonQuote(c, 'add-album', { munchkin: K('2028-01-01T00:00') }, PAID_FROM, true).amount, 30000);
  assert.equal(b.addonQuote(c, 'add-album', { munchkin: K('2028-03-01T00:00') }, K('2027-03-01T00:00'), true).amount, 30000);   // 366일
  assert.equal(b.addonQuote(c, 'add-album', { munchkin: K('2027-07-01T00:00') }, PAID_FROM, true).amount, Math.ceil(30000 * 181 / 365 / 100) * 100);
  // 달마다 산 사람은 그대로 한 달 값 × 남은 날 ÷ 30
  assert.equal(b.addonQuote(c, 'add-album', { munchkin: PAID_FROM + 30 * DAY }, PAID_FROM, false).amount, 3000);
});
