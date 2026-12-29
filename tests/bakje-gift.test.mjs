// 운영자 이용권 선물(ops-gift — 합침 고침 라운드 1 · 1월 1일 미리 해 보기 ③-3) 시험: node --test tests/bakje-gift.test.mjs
//  운영자만 · 산 요금제 그대로(v28 — PRO 면 봇 + 추억앨범 · PLUS 추억앨범만이면 추억앨범 · PLUS 봇·산 적 없음은 봇) · 돈 없이(amount 0 · pay 'gift') · grantOrder 로 늘림(1/1 전이면 1/1 부터 셈) · 같은 key 두 번 = 선물 한 번
//  · 막힌 계정·없는 회원 400 · 확인할 것·현금영수증·예약 작업 다시 늘리기에 안 섞임 · 마이그레이션 bakje_gift = schema.sql 끝 구역
// 이름·키는 모두 지어낸 시험 값이에요(진짜 비밀 값 아님).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupBilling as setup, ok, DAY, BEFORE_DEC, AFTER_JAN, PAID_FROM, monthEnd, monthAfter } from './helpers/billing-fakes.mjs';

const K = (s) => Date.parse(s + ':00+09:00');   // 'YYYY-MM-DDTHH:mm' 한국 시각
const FEB1 = K('2027-02-01T00:00');              // 1/1 전 1개월 선물이 끝나는 때(1월 31일까지)
const KEY = 'giftkey0001', KEY2 = 'giftkey0002';
const gift = (s, who, body) => s.call(who, 'ops-gift', { member: 'mDj', months: 1, key: KEY, ...body });
const gifts = (s) => s.T.bj_orders.filter((o) => o.pay === 'gift');
const until = (s, m = 'mDj') => s.T.bj_entitlements.find((e) => e.member === m && e.product === 'munchkin')?.until ?? null;

test('ops-gift: 운영자 아니면 403(아무것도 안 바뀜) · 1/1 전 1개월 선물 = 1월 31일까지 · 신청 줄 paid·금액 0·pay gift·granted · munchkin-pass 가 그 기간을 답함', async () => {
  const s = setup({ now: BEFORE_DEC });
  for (const who of ['mDj', 'mEtc', 'mKg']) {
    const r = await gift(s, who, {});
    assert.equal(r.status, 403, who);
    assert.deepEqual(r.body, { ok: false, error: '운영자만 할 수 있어요.' });
  }
  assert.equal(s.T.bj_orders.length, 0);
  assert.equal(until(s), null);
  const r = ok(await gift(s, 'mOp', { note: '시즌 2 1등' }));
  assert.equal(r.until, FEB1);
  assert.equal(until(s), FEB1);
  assert.equal(r.again, undefined);
  assert.equal(r.order.pay, 'gift');
  assert.equal(r.order.amount, 0);
  assert.equal(r.order.state, 'paid');
  assert.equal(r.order.note, '시즌 2 1등', '메모는 운영자 답에만');
  assert.equal(r.member.id, 'mDj');
  const o = gifts(s)[0];
  assert.equal(o.id, 'o' + KEY);
  assert.equal(o.plan, 'munchkin');
  assert.equal(o.months, 1);
  assert.equal(o.granted, BEFORE_DEC);
  assert.equal(o.receipt_kind ?? null, null);
  // 봇이 묻는 이용권: 1월 31일까지 · 아직 무료 기간 · 기다리는 신청 없음
  const p = ok(await s.call('mDj', 'munchkin-pass'));
  assert.deepEqual({ active: p.active, until: p.until, kind: p.kind, waiting: p.waiting, free: p.free }, { active: true, until: FEB1, kind: 'munchkin', waiting: 0, free: true });
  // 회원의 내 신청: 🎁 선물(pay gift) · 메모는 안 감
  const info = ok(await s.call('mDj', 'info'));
  const mine = info.orders.find((x) => x.id === o.id);
  assert.equal(mine.pay, 'gift');
  assert.equal('note' in mine, false);
  assert.equal(info.ents.munchkin, FEB1);
});

test('ops-gift: 같은 key 로 두 번(답이 끊겨 다시 보냄) → 선물 한 번(again · 기간 그대로 · 줄 하나) · 동시에 두 번도 한 번 · 다른 key 면 한 번 더 늘림', async () => {
  const s = setup({ now: BEFORE_DEC });
  ok(await gift(s, 'mOp', {}));
  const again = ok(await gift(s, 'mOp', { months: 12 }));
  assert.equal(again.again, true);
  assert.equal(again.until, FEB1);
  assert.equal(again.order.months, 1, '처음 선물 그대로');
  assert.equal(gifts(s).length, 1);
  assert.equal(until(s), FEB1);
  // 동시에 두 번(같은 key)
  const t = setup({ now: BEFORE_DEC });
  const [a, b] = await Promise.all([gift(t, 'mOp', {}), gift(t, 'mOp', {})]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal(gifts(t).length, 1);
  assert.equal(until(t), FEB1);
  // 다른 key = 운영자가 한 번 더 선물함 → 30일 더
  ok(await gift(s, 'mOp', { key: KEY2 }));
  assert.equal(gifts(s).length, 2);
  assert.equal(until(s), monthEnd(PAID_FROM, 2));
  // 같은 key 를 다른 회원에게 → 409(겹침) · 아무것도 안 바뀜
  const x = await gift(s, 'mOp', { member: 'mEtc', key: KEY });
  assert.equal(x.status, 409);
  assert.equal(until(s, 'mEtc'), null);
});

test('ops-gift: 막힌 계정·없는 회원·기간·key 가 틀리면 400 — 아무것도 안 바뀜 · 1/1 뒤 1년 선물은 남은 기간 끝부터 달력 1년(남은 기간 뒤에 이어 붙음)', async () => {
  const s = setup({ now: BEFORE_DEC });
  s.T.bj_members.find((m) => m.id === 'mEtc').state = 'banned';
  const bad = [
    [{ member: 'mEtc' }, '이용이 막힌 계정에는 선물할 수 없어요.'],
    [{ member: 'mNobody' }, '회원을 찾을 수 없어요(탈퇴했을 수 있어요).'],
    [{ member: '' }, '회원을 찾을 수 없어요(탈퇴했을 수 있어요).'],
    [{ months: 3 }, '기간을 골라 주세요.'],
    [{ days: 3 }, '기간을 골라 주세요.'],
    [{ days: '7x' }, '기간을 골라 주세요.'],
    [{ days: '7' }, '기간을 골라 주세요.'],
    [{ days: 7, months: 3 }, '기간을 골라 주세요.'],
    [{ months: 0 }, '기간을 골라 주세요.'],
    [{ months: '1x' }, '기간을 골라 주세요.'],
    [{ key: 'short' }, '선물 번호가 올바르지 않아요. 창을 닫고 다시 해 주세요.'],
    [{ key: 'GIFTKEY0001' }, '선물 번호가 올바르지 않아요. 창을 닫고 다시 해 주세요.'],
    [{ key: undefined }, '선물 번호가 올바르지 않아요. 창을 닫고 다시 해 주세요.']];
  for (const [body, error] of bad) {
    const r = await gift(s, 'mOp', body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.deepEqual(r.body, { ok: false, error }, JSON.stringify(body));
  }
  assert.equal(s.T.bj_orders.length, 0);
  assert.equal(s.T.bj_entitlements.length, 0);
  // 1/1 뒤: 남은 기간이 있으면 그 끝부터, 1년 = 달력 1년(2027-01-15 12시 → 2028-01-15 12시)
  const t = setup({ now: AFTER_JAN, ents: [{ member: 'mDj', product: 'munchkin', until: AFTER_JAN + 5 * DAY }] });
  const r = ok(await gift(t, 'mOp', { months: 12 }));
  assert.equal(r.until, K('2028-01-16T00:00'));
  assert.equal(until(t), K('2028-01-16T00:00'));
  // 앨범 기간은 건드리지 않음(산 적 없음 → 봇만)
  assert.equal(t.T.bj_entitlements.filter((e) => e.product === 'album').length, 0);
});

test('ops-gift: 확인할 것(waiting)·확인 알림 수에 안 섞임 · 처리한 것(recent)에 pay gift·메모 · 예약 작업이 다시 늘리지 않음(pay card 만) · 확인·거절 단추 길로 못 바꿈', async () => {
  const s = setup({ now: AFTER_JAN });
  ok(await gift(s, 'mOp', { note: '이벤트' }));
  const list = ok(await s.call('mOp', 'ops-orders'));
  assert.equal(list.waiting.length, 0);
  const g = list.recent.find((x) => x.pay === 'gift');
  assert.equal(g.note, '이벤트');
  assert.equal(g.receipt, null);
  const end = until(s);
  // 예약 작업: granted 가 비어 있어도 선물은 다시 늘리지 않음
  gifts(s)[0].granted = null;
  s.setNow(AFTER_JAN + 60 * 60000);
  ok(await s.renew());
  assert.equal(until(s), end);
  // 계좌이체 확인·거절 길(pay bank 만)로는 못 건드림
  assert.equal((await s.call('mOp', 'ops-confirm', { id: 'o' + KEY })).status, 404);
  assert.equal((await s.call('mOp', 'ops-reject', { id: 'o' + KEY })).status, 404);
  assert.equal(gifts(s)[0].state, 'paid');
});

test('ops-gift: 늘리기 표시(granted)를 채운 요청만 늘림 — 앞서 늘리다 끊겨 granted 가 비어 있으면 같은 key 로 다시 눌러 그때 늘림', async () => {
  const s = setup({ now: BEFORE_DEC });
  // 줄만 들어가고 늘리지 못한 선물(granted 없음)
  s.T.bj_orders.push({ id: 'o' + KEY, member: 'mDj', nick: '밤톨', plan: 'munchkin', months: 1, amount: 0, payer: '', album: null, state: 'paid', created: BEFORE_DEC, done: BEFORE_DEC, note: '', pay: 'gift', granted: null, test_only: false });
  const r = ok(await gift(s, 'mOp', {}));
  assert.equal(r.until, FEB1);
  assert.equal(r.again, undefined, '이번에 늘렸으니 again 아님');
  assert.equal(gifts(s).length, 1);
  assert.equal(gifts(s)[0].granted, BEFORE_DEC);
  const r2 = ok(await gift(s, 'mOp', {}));
  assert.equal(r2.again, true);
  assert.equal(until(s), FEB1);
});

// ---- SQL: 마이그레이션 bakje_gift = schema.sql 끝 구역(주석 뺀 문장) · pay check 에 gift ----
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const stmts = (sql) => sql.split('\n').map((l) => l.replace(/--.*$/, '')).join('\n').split(';').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
test('마이그레이션 20261207_bakje_gift: 첫 줄 머리말 · schema.sql 끝 구역과 같은 문장 · pay check 가 bank·card·gift', () => {
  const mig = read(path.join(ROOT, 'supabase', 'migrations', '20261207_bakje_gift.sql'));
  const schema = read(path.join(ROOT, 'supabase', 'schema.sql'));
  assert.match(mig.split('\n')[0], /^-- 2026-12-07 bakje_gift: .*올린 날: \(비어 있음/);
  const at = schema.indexOf('\n-- 2026-12-07 bakje_gift:');
  assert.ok(at > 0, 'schema.sql 에 bakje_gift 구역이 없어요');
  // 그 구역 = bakje_gift 머리말부터 다음 마이그레이션 구역("-- 2026-…" 줄) 앞까지(12/9 bakje_subs_monthly 가 뒤에 붙음)
  const next = schema.indexOf('\n-- 2026-', at + 1);
  assert.deepEqual(stmts(schema.slice(at, next > 0 ? next : undefined)), stmts(mig));
  assert.deepEqual(stmts(mig), ['alter table bj_orders drop constraint if exists bj_orders_pay_check',
    "alter table bj_orders add constraint bj_orders_pay_check check (pay in ('bank', 'card', 'gift'))"]);
  // 1/1 0시 + 한 달 = 한국 2/1 0시(이 시험의 기준 값)
  assert.equal(FEB1, monthEnd(PAID_FROM));
});

// 고침 라운드 2(검토 8 Minor 2): 1년 할인 셈(boughtYearly)은 선물을 빼고 "돈 내고 산 마지막 이용권" 기준
test('고침 라운드 2: 1년치를 산 DJ 에게 1개월 선물 → 추억앨범 추가 값은 여전히 1년 기준(한 달 2,500원) · 선물만 받은 분은 달마다 기준', async () => {
  const s = setup({ now: AFTER_JAN, ents: [{ member: 'mDj', product: 'munchkin', until: AFTER_JAN + 300 * DAY }],
    orders: [{ id: 'oyear0000001', member: 'mDj', nick: '밤톨', plan: 'munchkin', months: 12, amount: 30000, payer: '밤톨1234', created: AFTER_JAN - 60 * DAY, state: 'paid', done: AFTER_JAN - 60 * DAY, pay: 'bank' }] });
  const a1 = ok(await s.call('mDj', 'info')).addons['add-album'];
  assert.equal(a1.yearly, true);
  ok(await s.call('mOp', 'ops-gift', { member: 'mDj', months: 1, key: KEY }));
  const a2 = ok(await s.call('mDj', 'info')).addons['add-album'];
  assert.equal(a2.yearly, true, '선물을 받아도 1년 기준 그대로');
  assert.equal(a2.perMonth, a1.perMonth);
  assert.equal(a2.until, monthAfter(a1.until), '날은 선물만큼 늘어남');
  // 1년 선물만 받은 분(돈 낸 신청 없음)은 달마다 기준 — 회사가 덜 받지 않는 쪽
  const g = setup({ now: AFTER_JAN });
  ok(await g.call('mOp', 'ops-gift', { member: 'mDj', months: 12, key: KEY2 }));
  const a3 = ok(await g.call('mDj', 'info')).addons['add-album'];
  assert.equal(a3.yearly, false);
});

test('ops-gift v27(친구 초대 이벤트): 7일·2개월 — 1/1 전이면 1/1 부터 · 1/1 뒤엔 남은 끝에 이어 붙음 · 7일 줄은 months 0 + until_to · 같은 key 두 번 = 한 번', async () => {
  const s = setup({ now: BEFORE_DEC });
  const r = ok(await gift(s, 'mOp', { months: undefined, days: 7 }));
  assert.equal(r.until, PAID_FROM + 7 * DAY);
  const o = gifts(s)[0];
  assert.equal(o.months, 0);
  assert.equal(o.until_to, PAID_FROM + 7 * DAY);
  assert.equal(o.pay, 'gift');
  assert.equal(o.amount, 0);
  const again = ok(await gift(s, 'mOp', { months: undefined, days: 7 }));
  assert.equal(again.again, true);
  assert.equal(until(s), PAID_FROM + 7 * DAY, '두 번 눌러도 7일 한 번');
  const two = ok(await gift(s, 'mOp', { months: 2, key: KEY2 }));
  assert.equal(two.until, monthAfter(PAID_FROM + 7 * DAY, 2), '7일 끝에 2개월(60일) 이어 붙음');
  const t = setup({ now: AFTER_JAN, ents: [{ member: 'mDj', product: 'munchkin', until: AFTER_JAN + 5 * DAY }] });
  const w = ok(await gift(t, 'mOp', { months: undefined, days: 7 }));
  assert.equal(w.until, AFTER_JAN + 12 * DAY, '남은 5일 + 7일');
  const u = setup({ now: AFTER_JAN, ents: [{ member: 'mDj', product: 'munchkin', until: AFTER_JAN - 3 * DAY }] });
  assert.equal(ok(await gift(u, 'mOp', { months: 2 })).until, monthEnd(AFTER_JAN, 2), '끝난 이용권이면 지금부터 2개월');
  const info = ok(await s.call('mDj', 'info'));
  assert.equal(info.orders.find((x) => x.id === o.id).until_to, PAID_FROM + 7 * DAY, '내 신청에 끝나는 때가 보임');
});

// ---- v28(12/13 지원 님 "응 산 요금제에 맞춰서 고쳐"): 산 요금제 그대로 늘림 ----
const ALB = [{ id: 'abamtol', name: '밤톨 추억앨범', state: 'active', paid_until: AFTER_JAN + 10 * DAY }];
const OWN = [{ album: 'abamtol', member: 'mDj', created: 1 }];
const bought = (plan, extra = {}) => ({ id: 'obuy' + plan.replace(/[^a-z]/g, '').slice(0, 8).padEnd(8, 'x'), member: 'mDj', nick: '밤톨', plan, months: 1, amount: 5000, payer: '밤톨1234',
  album: plan === 'munchkin' ? null : 'abamtol', created: AFTER_JAN - 20 * DAY, state: 'paid', done: AFTER_JAN - 20 * DAY, pay: 'bank', ...extra });
const ent = (s, p, m = 'mDj') => s.T.bj_entitlements.find((e) => e.member === m && e.product === p)?.until ?? null;
const paidUntil = (s) => s.T.bj_albums.find((a) => a.id === 'abamtol').paid_until;
const proSetup = (plan, more = {}) => setup({ now: AFTER_JAN, albums: ALB.map((a) => ({ ...a })), owners: OWN, orders: [bought(plan)],
  ents: [{ member: 'mDj', product: 'munchkin', until: AFTER_JAN + 5 * DAY }, { member: 'mDj', product: 'album', until: AFTER_JAN + 10 * DAY }], ...more });

test('ops-gift v28: PRO(bundle)를 산 사람 → 봇·추억앨범·앨범 결제 끝나는 날이 같이 늘어남 · 줄 plan bundle · 답 plan·albumUntil · munchkin-pass kind bundle', async () => {
  const s = proSetup('bundle');
  const r = ok(await gift(s, 'mOp', { months: 1, note: '친구 초대' }));
  assert.equal(r.plan, 'bundle');
  assert.equal(r.until, monthAfter(AFTER_JAN + 5 * DAY), '봇: 남은 5일 + 30일');
  assert.equal(r.albumUntil, monthAfter(AFTER_JAN + 10 * DAY), '추억앨범: 남은 10일 + 30일');
  assert.equal(ent(s, 'munchkin'), monthAfter(AFTER_JAN + 5 * DAY));
  assert.equal(ent(s, 'album'), monthAfter(AFTER_JAN + 10 * DAY));
  assert.equal(paidUntil(s), monthAfter(AFTER_JAN + 10 * DAY), '앨범이 막히지 않게 결제 끝나는 날도');
  const o = gifts(s)[0];
  assert.equal(o.plan, 'bundle');
  assert.equal(o.album, 'abamtol');
  assert.equal(o.amount, 0);
  assert.equal(o.note, '친구 초대');
  assert.equal(ok(await s.call('mDj', 'munchkin-pass')).kind, 'bundle');
  // 휴대폰 먼치킨(PRO = 두 이용권 중 이른 끝)도 선물만큼 이어짐
  assert.equal(Math.min(ent(s, 'munchkin'), ent(s, 'album')), monthAfter(AFTER_JAN + 5 * DAY));
});

test('ops-gift v28: PRO로 올리기(add-album·add-munchkin)를 산 사람도 PRO 로 늘림 · 7일은 이용권마다 자기 끝에서 7일', async () => {
  for (const plan of ['add-album', 'add-munchkin']) {
    const s = proSetup(plan);
    const r = ok(await gift(s, 'mOp', { months: undefined, days: 7 }));
    assert.equal(r.plan, 'bundle', plan);
    assert.equal(ent(s, 'munchkin'), AFTER_JAN + 12 * DAY, plan + ' 봇 5일 + 7일');
    assert.equal(ent(s, 'album'), AFTER_JAN + 17 * DAY, plan + ' 추억앨범 10일 + 7일(봇 끝으로 뛰지 않음)');
    assert.equal(paidUntil(s), AFTER_JAN + 17 * DAY, plan);
    assert.equal(gifts(s)[0].until_to, AFTER_JAN + 12 * DAY, '줄에 보이는 날 = 봇 끝');
    assert.equal(r.albumUntil, AFTER_JAN + 17 * DAY);
  }
});

test('ops-gift v28: PLUS 봇(munchkin)을 산 사람·안 산 사람 → 봇만(지금과 같음) · 추억앨범 그대로', async () => {
  const s = proSetup('munchkin');
  const r = ok(await gift(s, 'mOp', { months: 2 }));
  assert.equal(r.plan, 'munchkin');
  assert.equal(r.albumUntil, undefined);
  assert.equal(ent(s, 'munchkin'), monthAfter(AFTER_JAN + 5 * DAY, 2));
  assert.equal(ent(s, 'album'), AFTER_JAN + 10 * DAY, '추억앨범 안 늘어남');
  assert.equal(paidUntil(s), AFTER_JAN + 10 * DAY);
  assert.equal(gifts(s)[0].plan, 'munchkin');
  assert.equal(gifts(s)[0].album, null);
  const n = proSetup('bundle', { orders: [] });   // 앨범은 있어도 산 적 없음 → 봇만
  assert.equal(ok(await gift(n, 'mOp', {})).plan, 'munchkin');
  assert.equal(ent(n, 'album'), AFTER_JAN + 10 * DAY);
  // 선물만 받은 적 있는 분(돈 낸 신청 없음)도 봇만 — 앞선 선물 줄(plan bundle 이어도)은 셈에서 빠짐
  const g = proSetup('bundle', { orders: [bought('bundle', { pay: 'gift', amount: 0 })] });
  assert.equal(ok(await gift(g, 'mOp', {})).plan, 'munchkin');
  // 테스트 결제(state test)는 산 것이 아님
  const t = proSetup('bundle', { orders: [bought('bundle', { state: 'test' })] });
  assert.equal(ok(await gift(t, 'mOp', {})).plan, 'munchkin');
});

test('ops-gift v28: PLUS 추억앨범만(album) 산 사람 → 추억앨범만 늘림(봇 그대로) · 답 until = 추억앨범 끝', async () => {
  const s = proSetup('album');
  const r = ok(await gift(s, 'mOp', { months: 1 }));
  assert.equal(r.plan, 'album');
  assert.equal(r.until, monthAfter(AFTER_JAN + 10 * DAY));
  assert.equal(r.albumUntil, undefined);
  assert.equal(ent(s, 'album'), monthAfter(AFTER_JAN + 10 * DAY));
  assert.equal(ent(s, 'munchkin'), AFTER_JAN + 5 * DAY, '봇 안 늘어남');
  assert.equal(paidUntil(s), monthAfter(AFTER_JAN + 10 * DAY));
  const d = proSetup('album');
  const w = ok(await gift(d, 'mOp', { months: undefined, days: 7 }));
  assert.equal(w.until, AFTER_JAN + 17 * DAY);
  assert.equal(gifts(d)[0].until_to, AFTER_JAN + 17 * DAY, '7일 줄의 날 = 추억앨범 끝');
});

test('ops-gift v28: 마지막으로 산 것 기준(PLUS 봇 → 뒤에 PRO = PRO) · 엠베서더는 PRO · 시범 앨범(paid_until 없음)은 끝나는 날을 새로 만들지 않음', async () => {
  const s = proSetup('munchkin', { orders: [bought('munchkin', { id: 'obuyold00001', done: AFTER_JAN - 40 * DAY }), bought('bundle')] });
  assert.equal(ok(await gift(s, 'mOp', {})).plan, 'bundle');
  const a = proSetup('munchkin', { orders: [], ambs: [{ member: 'mDj', created: 1 }] });
  assert.equal(ok(await gift(a, 'mOp', {})).plan, 'bundle');
  const f = proSetup('bundle', { albums: [{ ...ALB[0], paid_until: null }] });
  const r = ok(await gift(f, 'mOp', {}));
  assert.equal(r.plan, 'bundle');
  assert.equal(paidUntil(f), null, '시범 앨범은 그대로(검사 안 함)');
  assert.equal(gifts(f)[0].album, null);
  assert.equal(ent(f, 'album'), monthAfter(AFTER_JAN + 10 * DAY), '추억앨범 이용권 기간은 늘어남');
});

test('ops-gift v28: PRO 선물을 같은 key 로 두 번 → 한 번(봇·추억앨범·앨범 모두 한 번만) · 그 사이 산 요금제가 바뀌어도 again 답은 처음 요금제 · 1/1 전이면 1/1 부터', async () => {
  const s = proSetup('bundle');
  ok(await gift(s, 'mOp', {}));
  s.T.bj_orders.push(bought('munchkin', { id: 'obuynew00001', done: AFTER_JAN + 1 }));
  const again = ok(await gift(s, 'mOp', {}));
  assert.equal(again.again, true);
  assert.equal(again.plan, 'bundle');
  assert.equal(again.until, monthAfter(AFTER_JAN + 5 * DAY));
  assert.equal(again.albumUntil, monthAfter(AFTER_JAN + 10 * DAY));
  assert.equal(ent(s, 'munchkin'), monthAfter(AFTER_JAN + 5 * DAY));
  assert.equal(ent(s, 'album'), monthAfter(AFTER_JAN + 10 * DAY));
  assert.equal(paidUntil(s), monthAfter(AFTER_JAN + 10 * DAY));
  assert.equal(gifts(s).length, 1);
  // 동시에 두 번도 한 번
  const t = proSetup('bundle');
  await Promise.all([gift(t, 'mOp', {}), gift(t, 'mOp', {})]);
  assert.equal(gifts(t).length, 1);
  assert.equal(ent(t, 'album'), monthAfter(AFTER_JAN + 10 * DAY));
  // 1/1 전(무료 기간)에 PRO 선물 → 둘 다 1/1 부터 30일
  const b = setup({ now: BEFORE_DEC, albums: [{ ...ALB[0], paid_until: PAID_FROM }], owners: OWN, orders: [bought('bundle', { done: BEFORE_DEC - DAY })] });
  const r = ok(await gift(b, 'mOp', {}));
  assert.equal(r.until, FEB1);
  assert.equal(r.albumUntil, FEB1);
  assert.equal(paidUntil(b), FEB1);
});

// 검토 중간 1(v28): PRO 선물을 늘리다 앨범 쓰기에서 끊김 → 봇·추억앨범을 늘리기 전으로 되돌리고 granted 를 비움 → 같은 key 로 다시 누르면 한 번만 늘어남
const failAlbumWrites = (s, times) => {
  const orig = s.db.from.bind(s.db);
  let left = times;
  s.db.from = (n) => {
    const b = orig(n);
    if (n !== 'bj_albums') return b;
    const up = b.update.bind(b);
    b.update = (v) => {
      if (left-- > 0) { const bad = { eq: () => bad, then: (ok) => ok({ data: null, error: { code: '57014', message: '시험 끊김' } }) }; return bad; }
      return up(v);
    };
    return b;
  };
};
test('ops-gift v28: PRO 선물이 앨범 쓰기에서 끊기면 되돌림 → 같은 key 로 다시 누르면 봇·추억앨범 모두 7일 한 번 · 되돌리기도 끊기면 granted 그대로(더 안 늚)', async () => {
  const s = proSetup('bundle');
  failAlbumWrites(s, 1);
  const bad = await gift(s, 'mOp', { months: undefined, days: 7 });
  assert.equal(bad.status, 503);
  assert.equal(ent(s, 'munchkin'), AFTER_JAN + 5 * DAY, '봇 되돌림');
  assert.equal(ent(s, 'album'), AFTER_JAN + 10 * DAY, '추억앨범 되돌림');
  assert.equal(paidUntil(s), AFTER_JAN + 10 * DAY);
  assert.equal(gifts(s)[0].granted ?? null, null);
  const r = ok(await gift(s, 'mOp', { months: undefined, days: 7 }));
  assert.equal(r.again, undefined);
  assert.equal(ent(s, 'munchkin'), AFTER_JAN + 12 * DAY, '봇 7일 한 번(14일 아님)');
  assert.equal(ent(s, 'album'), AFTER_JAN + 17 * DAY);
  assert.equal(paidUntil(s), AFTER_JAN + 17 * DAY);
  // 되돌리기(앨범 되돌리기)까지 끊김 → granted 를 남겨 다시 눌러도 더 늘지 않음
  const t = proSetup('bundle');
  failAlbumWrites(t, 2);
  assert.equal((await gift(t, 'mOp', {})).status, 503);
  assert.ok(gifts(t)[0].granted, 'granted 그대로');
  const end = ent(t, 'munchkin');
  const again = ok(await gift(t, 'mOp', {}));
  assert.equal(again.again, true);
  assert.equal(ent(t, 'munchkin'), end, '더 늘지 않음');
});

test('ops-gift v28: 답 albumUntil 은 앨범 결제 끝나는 날이 더 늦으면 그 날(회원 화면과 같은 날)', async () => {
  const s = proSetup('bundle', { albums: [{ ...ALB[0], paid_until: AFTER_JAN + 50 * DAY }] });
  const r = ok(await gift(s, 'mOp', {}));
  assert.equal(r.albumUntil, K('2027-04-02T00:00'));
  assert.equal(ent(s, 'album'), monthAfter(AFTER_JAN + 10 * DAY));
  assert.equal(ok(await s.call('mDj', 'info')).ents.album, K('2027-04-02T00:00'));
  const again = ok(await gift(s, 'mOp', {}));
  assert.equal(again.albumUntil, K('2027-04-02T00:00'));
});

// 다시 검토 중간 1: 늘리기 전 값을 읽다 끊기면(아직 아무것도 안 씀) granted 를 비움 → 같은 key 로 다시 누르면 그때 늘어남("이미 선물했어요"로 사라지지 않음)
test('ops-gift v28: 늘리기 전 값 읽기가 끊기면 granted 비움 → 다시 누르면 한 번 늘어남', async () => {
  const s = proSetup('bundle');
  const orig = s.db.from.bind(s.db);
  let left = 1;
  s.db.from = (n) => {
    const b = orig(n);
    if (n !== 'bj_entitlements') return b;
    const sel = b.select.bind(b);
    b.select = (...a) => {
      if (left-- > 0) { const bad = { eq: () => bad, then: (ok) => ok({ data: null, error: { code: '57014', message: '시험 끊김' } }) }; return bad; }
      return sel(...a);
    };
    return b;
  };
  assert.equal((await gift(s, 'mOp', {})).status, 503);
  assert.equal(gifts(s)[0].granted ?? null, null);
  assert.equal(ent(s, 'munchkin'), AFTER_JAN + 5 * DAY);
  const r = ok(await gift(s, 'mOp', {}));
  assert.equal(r.again, undefined);
  assert.equal(ent(s, 'munchkin'), monthAfter(AFTER_JAN + 5 * DAY));
  assert.equal(ent(s, 'album'), monthAfter(AFTER_JAN + 10 * DAY));
});

// ── 등급 고르기(tier — 12/28 지원 님 선물 창에 PLUS·PRO 칸) ──
test('선물 등급: PLUS 산 분·안 산 분께 PRO → 먼치킨과 추억앨범이 각각 자기 끝에서 늘어남 · 앨범 결제 끝나는 날도', async () => {
  const s = proSetup('munchkin');   // 봇 5일 · 추억앨범 10일 남음
  const r = ok(await gift(s, 'mOp', { tier: 'pro' }));
  assert.equal(r.plan, 'bundle');
  assert.equal(r.until, monthAfter(AFTER_JAN + 5 * DAY));
  assert.equal(r.albumUntil, monthAfter(AFTER_JAN + 10 * DAY));
  assert.equal(ent(s, 'munchkin'), monthAfter(AFTER_JAN + 5 * DAY));
  assert.equal(ent(s, 'album'), monthAfter(AFTER_JAN + 10 * DAY));
  assert.equal(paidUntil(s), monthAfter(AFTER_JAN + 10 * DAY));
  assert.equal(gifts(s)[0].plan, 'bundle');
  // 안 산 분(이용권·앨범 없음): 둘 다 지금부터 1개월
  const n = setup({ now: AFTER_JAN });
  const w = ok(await gift(n, 'mOp', { tier: 'pro' }));
  assert.deepEqual([w.plan, w.until, w.albumUntil], ['bundle', monthEnd(AFTER_JAN), monthEnd(AFTER_JAN)]);
  assert.equal(gifts(n)[0].album, null);
  // 추억앨범만 산 분도 PRO 면 둘 다
  const a = proSetup('album');
  assert.equal(ok(await gift(a, 'mOp', { tier: 'pro' })).plan, 'bundle');
  assert.equal(ent(a, 'munchkin'), monthAfter(AFTER_JAN + 5 * DAY));
});

test('선물 등급: 먼치킨이 오래 남은 PLUS 분께 PRO 1개월 → 추억앨범은 1개월만(먼치킨 끝으로 뛰지 않음) · 1월 1일 전이면 1월 1일부터', async () => {
  const s = setup({ now: BEFORE_DEC });
  const far = K('2028-02-29T00:00');
  s.T.bj_entitlements.push({ member: 'mDj', product: 'munchkin', until: far });
  const r = ok(await gift(s, 'mOp', { tier: 'pro' }));
  assert.equal(r.until, K('2028-03-29T00:00'));
  assert.equal(r.albumUntil, FEB1);
  // 7일도 각각
  const d = setup({ now: BEFORE_DEC });
  d.T.bj_entitlements.push({ member: 'mDj', product: 'munchkin', until: far });
  const w = ok(await gift(d, 'mOp', { tier: 'pro', months: undefined, days: 7 }));
  assert.deepEqual([w.until, w.albumUntil], [far + 7 * DAY, PAID_FROM + 7 * DAY]);
  const y = setup({ now: BEFORE_DEC });
  const z = ok(await gift(y, 'mOp', { tier: 'plus' }));
  assert.deepEqual([z.plan, z.until, z.albumUntil], ['munchkin', FEB1, undefined]);
});

test('선물 등급: PRO 산 분께 PLUS → 먼치킨만 늘고 추억앨범은 줄거나 사라지지 않음 · 추억앨범만 산 분의 PLUS 는 지금처럼 추억앨범', async () => {
  for (const plan of ['bundle', 'add-album', 'add-munchkin']) {
    const s = proSetup(plan);
    const kind = ok(await s.call('mDj', 'munchkin-pass')).kind;
    const r = ok(await gift(s, 'mOp', { tier: 'plus' }));
    assert.equal(r.plan, 'munchkin', plan);
    assert.equal(r.albumUntil, undefined);
    assert.equal(ent(s, 'munchkin'), monthAfter(AFTER_JAN + 5 * DAY));
    assert.equal(ent(s, 'album'), AFTER_JAN + 10 * DAY, '추억앨범 그대로');
    assert.equal(paidUntil(s), AFTER_JAN + 10 * DAY, '앨범 끝 그대로');
    assert.equal(ok(await s.call('mDj', 'munchkin-pass')).kind, kind, '산 등급 그대로');
    assert.equal(ok(await gift(s, 'mOp', { tier: 'pro', key: KEY2 })).plan, 'bundle');
  }
  const a = proSetup('album');
  assert.equal(ok(await gift(a, 'mOp', { tier: 'plus' })).plan, 'album');
  assert.equal(ent(a, 'munchkin'), AFTER_JAN + 5 * DAY);
});

test('선물 등급: 이상한 값은 400 · 운영자 아니면 403 — 아무것도 안 바뀜 · 두 번 눌러도, 등급을 바꿔 다시 눌러도 한 번', async () => {
  const s = proSetup('munchkin');
  const same = () => assert.deepEqual([gifts(s).length, ent(s, 'munchkin'), ent(s, 'album'), paidUntil(s)], [0, AFTER_JAN + 5 * DAY, AFTER_JAN + 10 * DAY, AFTER_JAN + 10 * DAY]);
  for (const tier of ['', 'PRO', 'bundle', 'munchkin', 'album', 'add-album', null, 0, 1, true, ['pro'], { pro: 1 }, '__proto__']) {
    assert.equal((await gift(s, 'mOp', { tier })).status, 400, JSON.stringify(tier));
    same();
  }
  for (const who of ['mDj', 'mEtc', 'mKg']) {
    assert.equal((await gift(s, who, { tier: 'pro' })).status, 403);
    assert.equal((await s.call(who, 'ops-gift-plan', { member: 'mDj' })).status, 403);
  }
  same();
  const [x, y] = await Promise.all([gift(s, 'mOp', { tier: 'pro' }), gift(s, 'mOp', { tier: 'pro' })]);
  assert.deepEqual([x.status, y.status], [200, 200]);
  const again = ok(await gift(s, 'mOp', { tier: 'plus', months: 12 }));
  assert.deepEqual([again.again, again.plan], [true, 'bundle'], '처음 준 등급을 그대로 알려 줌');
  assert.deepEqual([gifts(s).length, ent(s, 'munchkin'), ent(s, 'album')], [1, monthAfter(AFTER_JAN + 5 * DAY), monthAfter(AFTER_JAN + 10 * DAY)]);
});

test('선물 창이 처음 골라 둘 등급(ops-gift-plan): 등급 없이 보냈을 때와 같은 결과 · 아무것도 안 바꿈 · 없는 회원 400', async () => {
  for (const plan of ['munchkin', 'album', 'bundle', 'add-album', 'add-munchkin']) {
    const s = proSetup(plan), before = JSON.stringify(s.T);
    const p = ok(await s.call('mOp', 'ops-gift-plan', { member: 'mDj' })).plan;
    assert.equal(JSON.stringify(s.T.bj_orders) + JSON.stringify(s.T.bj_entitlements), JSON.stringify(JSON.parse(before).bj_orders) + JSON.stringify(JSON.parse(before).bj_entitlements));
    const old = ok(await gift(s, 'mOp', {}));
    const n = proSetup(plan);
    const now = ok(await gift(n, 'mOp', { tier: p === 'bundle' ? 'pro' : 'plus' }));
    assert.deepEqual([now.plan, now.until, now.albumUntil], [old.plan, old.until, old.albumUntil], plan);
  }
  const s = setup({ now: BEFORE_DEC });
  assert.equal(ok(await s.call('mOp', 'ops-gift-plan', { member: 'mDj' })).plan, 'munchkin');
  for (const member of ['없는회원', '', null, 5]) assert.equal((await s.call('mOp', 'ops-gift-plan', { member })).status, 400);
});

// ── PRO 를 선물받은 분은 1/1 뒤에도 앨범을 새로 만들 수 있어요(12/29 지원 님 "ㅇㅇ 고쳐") ──
const FREE_END = PAID_FROM - 1;
const make = (s, who = 'mDj', label = '밤톨이') => s.call(who, 'amb-album', { label, name: '밤톨 앨범' });
const infoOf = async (s, who = 'mDj') => ok(await s.call(who, 'info'));

test('PRO 선물 앨범: 1/1 뒤 앨범 없는 분 → 하나 만들기 · 끝 = 선물 끝 · 두 번·동시에 눌러도 하나 · 다음 PRO 선물은 앨범도 늘림', async () => {
  const s = setup({ now: AFTER_JAN });
  assert.equal((await infoOf(s)).giftAlbum, false);
  assert.equal((await make(s)).status, 403, '선물 전에는 못 만듦');
  ok(await gift(s, 'mOp', { tier: 'pro' }));
  const i = await infoOf(s);
  assert.deepEqual([i.giftAlbum, i.freeAlbum], [true, false]);
  const both = await Promise.all([make(s), make(s)]);
  assert.deepEqual(both.map((r) => r.status === 200).filter(Boolean).length, 1);
  assert.equal(s.T.bj_albums.length, 1);
  const a = s.T.bj_albums[0];
  assert.deepEqual([a.paid_until, a.note, a.paid_until === ent(s, 'album')], [monthEnd(AFTER_JAN), 'PRO 선물', true]);
  assert.deepEqual(s.T.bj_album_owners.map((o) => [o.album, o.member]), [[a.id, 'mDj']]);
  assert.equal(gifts(s).length, 1, '신청 줄은 선물 하나 그대로');
  assert.equal((await infoOf(s)).giftAlbum, false, '만든 뒤엔 칸이 닫힘');
  assert.equal((await make(s, 'mDj', '둘째')).status, 400);
  ok(await gift(s, 'mOp', { tier: 'pro', key: KEY2 }));
  assert.equal(s.T.bj_albums[0].paid_until, monthEnd(AFTER_JAN, 2));
});

test('PRO 선물 앨범: 못 만드는 분 — PLUS 선물 · 다른 회원 · 선물 기간 끝 · 새 앨범 신청 닫힘 · 이상한 주소 이름', async () => {
  const p = setup({ now: AFTER_JAN });
  ok(await gift(p, 'mOp', { tier: 'plus' }));
  assert.equal((await infoOf(p)).giftAlbum, false);
  assert.equal((await make(p)).status, 403);
  const s = setup({ now: AFTER_JAN });
  ok(await gift(s, 'mOp', { tier: 'pro' }));
  assert.equal((await make(s, 'mEtc', '달무리')).status, 403, '선물받지 않은 분');
  for (const label of ['', 'Bad Name!', 'admin', null]) assert.equal((await make(s, 'mDj', label)).status, 400);
  s.T.bj_settings.find((r) => r.key === 'billing').value.albumOpen = false;
  assert.equal((await make(s)).status, 403);
  s.T.bj_settings.find((r) => r.key === 'billing').value.albumOpen = true;
  s.T.bj_entitlements.find((e) => e.product === 'album').until = AFTER_JAN;   // 막 끝남
  assert.equal((await infoOf(s)).giftAlbum, false);
  assert.equal((await make(s)).status, 403);
  assert.equal(s.T.bj_albums.length, 0, '아무것도 안 생김');
  // 산 이용권만 남고 앨범이 없는 분은 전과 같음(선물 아님)
  const b = setup({ now: AFTER_JAN });
  b.T.bj_entitlements.push({ member: 'mDj', product: 'album', until: AFTER_JAN + DAY });
  assert.equal((await make(b)).status, 403);
});

test('PRO 선물 앨범: 12월에 선물받고 12월에 만들면 끝 = 선물 끝(12/31 에 끊기지 않음) · 선물 없는 12월 무료는 그대로 12/31', async () => {
  const s = setup({ now: BEFORE_DEC });
  ok(await gift(s, 'mOp', { tier: 'pro' }));
  ok(await make(s));
  assert.equal(s.T.bj_albums[0].paid_until, FEB1);
  const f = setup({ now: BEFORE_DEC });
  ok(await make(f, 'mEtc', '달무리'));
  assert.deepEqual([f.T.bj_albums[0].paid_until, f.T.bj_albums[0].note], [FREE_END, '12월 무료']);
});
