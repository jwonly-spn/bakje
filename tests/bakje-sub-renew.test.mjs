// 함수 bakje-billing v7 자동 갱신 예약 결제(과제 4) 시험: node --test tests/bakje-sub-renew.test.mjs
// renew-run(예약 작업 열쇠) · runRenew(② 켜다 만 ready 정리 · ③ 결제 25건씩 · ④ 끝난 구독 카드 등록 지우기) · renewOne(잠금 · 앞 시도 먼저 · 회원 · 앨범 · 미룸 · 금액 · 결제하는 분 · 결제)
//  · subFailed(다음 날 10시 · 3번이면 멈춤 + 운영자 알림) · grantOrder 끝 P6(계좌이체·카드 1회로 기간이 늘면 다음 결제일을 뒤로).
// 기준: 기획/정기결제-20261123/계획.md Task 4 · 설계안.md 3-3·6-5·6-6 · 사용자 결정 4 · 사전 점검 H2·M2·M3·S4·S5·S6·S8·S14·S15·S18 · 장부 "Task 4 안내" ①~⑧ · Review Focus RF4·RF5.
// 이름·키·카드·결제자는 모두 지어낸 시험 값이에요(진짜 비밀 값 아님).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  loadBilling, fakeDb, setupBilling as setup, billingKey, payment, ok, row, entOf, sha, assertNoSecrets,
  SUB_LIVE, BILLING, PAYER, MEMBERS, DAY, SUB_DATA_KEY, RENEW_KEY, STORE, BILL_TEST_CHANNEL, monthEnd } from './helpers/billing-fakes.mjs';

const K = (s) => Date.parse(s + ':00+09:00');   // 'YYYY-MM-DDTHH:mm' 한국 시각
const NOW = K('2027-01-28T10:00');               // 1/1 전에 켠 1개월 자동 갱신의 다음 결제(설계안 4장)
const END = K('2027-01-31T00:00');               // 지금 끝나는 날
const ALBUM = { id: 'amunchi', name: '먼치 추억앨범', state: 'active', paid_until: END };
const OWN = { album: 'amunchi', member: 'mDj', created: 1 };
const STOP = '⚠️ 자동 갱신 멈춤';
const ZERO = { ok: true, charged: 0, failed: 0, moved: 0, stopped: 0, cleaned: 0, skipped: 0, errors: 0 };   // renew-run 답(skipped·errors — 전체 검토 고침 6)
const MUNCHKIN_END = [{ member: 'mDj', product: 'munchkin', until: END }];
const BUNDLE_END = [{ member: 'mDj', product: 'munchkin', until: END }, { member: 'mDj', product: 'album', until: END }];

// 잠근 빌링키(setupBilling 과 같은 SUB_DATA_KEY 로 — 함수가 풀어 씀)
const sealer = loadBilling(['sealText']);
sealer.makeHandler({ db: fakeDb({}), env: (k) => ({ SUB_DATA_KEY })[k] });
// 켜진 구독 한 줄 + 그 빌링키(포트원 조회 답 — 결제하는 분 PAYER, 정기결제 LIVE 채널)
async function liveSub(id, member, more = {}, keyOver = {}) {
  const k = billingKey(keyOver);
  return {
    k, row: {
      id, member, plan: 'munchkin', months: 1, amount: 3000, album: null, state: 'active', billing_key: await sealer.sealText(k.billingKey), key_hash: sha(k.billingKey), key_gone: false,
      issue_id: 'mk-i' + id.slice(1).padEnd(11, '0').slice(0, 11), card_label: '먼치카드 ****1234', customer: null, channel: 'LIVE', test_only: false, cycle: 1, next_at: NOW, tries: 0,
      lock_at: null, notice_at: null, last_error: '', agreed_at: NOW - 40 * DAY, agreed_ver: 'sub-1', created: NOW - 40 * DAY, canceled: null, ...more
    }
  };
}
const NO_KEY = { billing_key: null, key_hash: null, key_gone: true, channel: null, card_label: '' };
// subs: [[id, member, 칸 덮기?, 빌링키 덮기?, 가짜 포트원에 넣지 않음?]]
async function prep({ subs = [], ...opts } = {}) {
  const made = await Promise.all(subs.map(([id, member, more, keyOver, hide]) => liveSub(id, member, more, keyOver).then((m) => ({ ...m, hide }))));
  const s = setup({ now: NOW, card: SUB_LIVE, subs: made.map((m) => m.row), ...opts });
  for (const m of made) if (!m.hide) s.net.keys[m.k.billingKey] = m.k;
  return { s, keys: made.map((m) => m.k) };
}
const orderSeed = (id, member, nick, more = {}) => ({ id, member, nick, plan: 'munchkin', months: 1, amount: 3000, payer: nick + '0000', created: NOW - 60000, pay: 'card', pay_id: 'mk-' + id, ...more });
const run = async (s) => ok(await s.renew());
const subOf = (s, id) => s.T.bj_subs.find((x) => x.id === id);
const subOrders = (s, id) => s.T.bj_orders.filter((o) => o.sub === id);
const posts = (s) => s.net.calls.filter((c) => c.method === 'POST' && c.url.endsWith('/billing-key'));
const deletes = (s) => s.net.calls.filter((c) => c.method === 'DELETE');
const stops = (s) => s.net.hooks.filter((t) => t.startsWith(STOP));
const price = (s, prices) => { s.T.bj_settings.find((x) => x.key === 'billing').value = { ...BILLING, prices: { ...BILLING.prices, ...prices } }; };
// 답·알림·기록 어디에도 빌링키·결제하는 분이 없음 + 답에 비밀 칸 이름·잠근 글 없음
function noSecrets(s, keys, more = []) {
  assertNoSecrets(s, [...keys.map((k) => k.billingKey), PAYER.name, PAYER.phone, PAYER.email, RENEW_KEY, ...more]);
  const text = JSON.stringify(s.bodies);
  for (const word of ['billing_key', 'key_hash', 'v1.']) assert.ok(!text.includes(word), word);
}

// ================= 열쇠 =================

test('renew-run 열쇠(시험 12): 머리말 없음·틀림·길이만 같고 틀림·빈 글·더 긺 → 401 {ok:false} · 아무것도 안 함 / junlive_secrets 값 없음·빈 값 → 401 / 맞음 → 200 + 수만', async () => {
  const { s, keys } = await prep({ subs: [['srenew000001', 'mDj']], ents: MUNCHKIN_END });
  const sameLength = RENEW_KEY.slice(0, -1) + (RENEW_KEY.endsWith('0') ? '1' : '0');
  assert.equal(sameLength.length, RENEW_KEY.length);
  for (const key of [null, 'wrong', sameLength, '', RENEW_KEY + '0', RENEW_KEY.slice(0, -1), RENEW_KEY.slice(0, 1)]) {
    const r = await s.renew(key);
    assert.equal(r.status, 401, String(key));
    assert.deepEqual(r.body, { ok: false }, String(key));
  }
  assert.equal(s.net.calls.length, 0);
  assert.equal(subOf(s, 'srenew000001').cycle, 1);
  assert.equal(subOf(s, 'srenew000001').lock_at, null);
  assert.equal(s.T.bj_orders.length, 0);
  for (const secrets of [[], [{ key: 'bj_renew_cron', value: '' }], [{ key: 'watch_cron', value: RENEW_KEY }]]) {
    const t = setup({ now: NOW, card: SUB_LIVE, secrets });
    const r = await t.renew();
    assert.equal(r.status, 401, JSON.stringify(secrets));
    assert.deepEqual(r.body, { ok: false });
  }
  // 다른 길·다른 방법은 그대로 404
  assert.equal((await s.get('renew-run')).status, 404);
  const res = await s.renew();
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ...ZERO, charged: 1 });
  noSecrets(s, keys);
});

// ================= 다음 결제 =================

test('다음 결제: active·1회차·next_at 1/28 10:00·끝 1/31 → 그 차례 POST 한 번(서버 금액·이름·번호·결제하는 분) · 2회차 신청 paid · 끝 3/2 0:00 · next_at 2/27 10:00 · cycle 2 · 🔁 알림 · 10분 뒤 차례는 0', async () => {
  const { s, keys } = await prep({ subs: [['srenew000001', 'mDj']], ents: MUNCHKIN_END });
  assert.deepEqual(await run(s), { ...ZERO, charged: 1 });
  const p = posts(s);
  assert.equal(p.length, 1);
  const os = subOrders(s, 'srenew000001');
  assert.equal(os.length, 1);
  const o = os[0];
  assert.match(o.id, /^o[a-z0-9]{11}$/);
  assert.equal(o.pay_id, 'mk-' + o.id);
  assert.equal(o.state, 'paid');
  assert.equal(o.sub_cycle, 2);
  assert.equal(o.pay, 'card');
  assert.equal(o.pay_channel, 'LIVE');
  assert.equal(o.amount, 3000);
  assert.equal(o.member, 'mDj');
  assert.equal(o.nick, '밤톨');
  assert.match(o.payer, /^밤톨[0-9]{4}$/, 'buildOrder 와 같은 입금자명 꼴(S6)');
  assert.equal(o.plan, 'munchkin');
  assert.equal(o.months, 1);
  assert.equal(o.test_only, false);
  assert.equal(o.album, null);
  assert.equal(o.until_to, null);
  assert.equal(o.want_host, null);
  assert.equal(p[0].url, `https://api.portone.io/payments/${encodeURIComponent(o.pay_id)}/billing-key`);
  assert.deepEqual(p[0].body, { storeId: STORE, billingKey: keys[0].billingKey, orderName: '먼치킨 PLUS (봇) 이용권 1개월 정기결제',
    customer: { id: 'mDj', name: { full: PAYER.name }, phoneNumber: PAYER.phone, email: PAYER.email }, amount: { total: 3000 }, currency: 'KRW' });
  assert.equal(entOf(s, 'mDj', 'munchkin'), K('2027-03-01T00:00'));
  const sub = subOf(s, 'srenew000001');
  assert.equal(sub.cycle, 2);
  assert.equal(sub.state, 'active');
  assert.equal(sub.next_at, K('2027-02-26T10:00'));
  assert.equal(sub.tries, 0);
  assert.equal(sub.lock_at, null, '잠금 풂');
  assert.equal(s.net.hooks.filter((t) => t.startsWith('🔁 자동 결제 3,000원')).length, 1);
  s.setNow(NOW + 10 * 60000);
  assert.deepEqual(await run(s), ZERO);
  assert.equal(posts(s).length, 1);
  noSecrets(s, keys);
});

test('동시 두 번(시험 4): 포트원 늦춤 + renew-run 두 번 동시 → POST 한 번 · 신청 한 줄 · 회차 +1 한 번', async () => {
  const { s, keys } = await prep({ subs: [['srenew000001', 'mDj']], ents: MUNCHKIN_END });
  s.net.setDelay(20);
  const two = await Promise.all([s.renew(), s.renew()]);
  s.net.setDelay(0);
  for (const r of two) assert.equal(r.status, 200);
  assert.equal(two[0].body.charged + two[1].body.charged, 1);
  assert.equal(posts(s).length, 1);
  assert.equal(subOrders(s, 'srenew000001').length, 1);
  assert.equal(subOf(s, 'srenew000001').cycle, 2);
  assert.equal(subOf(s, 'srenew000001').lock_at, null);
  assert.equal(entOf(s, 'mDj', 'munchkin'), K('2027-03-01T00:00'));
  noSecrets(s, keys);
});

test('답 끊김(시험 5): 첫 차례 POST·GET 모두 끊김(결제는 PAID) → 신청 pending·tries 0 · 다음 차례 → GET PAID 로 마침 · POST 늘지 않음 · cycle 2 · next_at 2/27 10:00(H2 — 3/29 아님)', async () => {
  const { s, keys } = await prep({ subs: [['srenew000001', 'mDj']], ents: MUNCHKIN_END });
  s.net.chargeWith(() => { s.net.setDown(true); return 'LOST_PAID'; });
  assert.deepEqual(await run(s), { ...ZERO, skipped: 1 }, '결과를 아직 모름(전체 검토 고침 6 — 답에 셈)');
  s.net.setDown(false);
  s.net.chargeWith(null);
  const os = subOrders(s, 'srenew000001');
  assert.equal(os.length, 1);
  assert.equal(os[0].state, 'pending');
  assert.equal(os[0].sub_cycle, 2);
  let sub = subOf(s, 'srenew000001');
  assert.equal(sub.tries, 0, '끊김은 시도로 안 셈');
  assert.equal(sub.cycle, 1);
  assert.equal(sub.state, 'active');
  assert.equal(sub.next_at, NOW);
  assert.equal(sub.lock_at, null);
  assert.equal(entOf(s, 'mDj', 'munchkin'), END);
  s.setNow(NOW + 10 * 60000);
  assert.deepEqual(await run(s), { ...ZERO, charged: 1 });
  assert.equal(posts(s).length, 1, '새로 결제하지 않음');
  assert.equal(row(s, os[0].id).state, 'paid');
  assert.equal(subOrders(s, 'srenew000001').length, 1);
  assert.equal(entOf(s, 'mDj', 'munchkin'), K('2027-03-01T00:00'));
  sub = subOf(s, 'srenew000001');
  assert.equal(sub.cycle, 2);
  assert.equal(sub.next_at, K('2027-02-26T10:00'));
  noSecrets(s, keys);
});

test('실패 세 번(시험 6): FAILED → failing·tries 1·next 1/29 10:00·신청 canceled NONE · 다음 → tries 2·next 1/30 10:00 · 다음 → stopped·next null·끝 1/31 그대로·알림 ⚠️ 자동 갱신 멈춤(닉네임·이용권·까닭 한 줄씩) · 같은 차례 ④ 에서 DELETE 한 번', async () => {
  const { s, keys } = await prep({ subs: [['srenew000001', 'mDj']], ents: MUNCHKIN_END });
  s.net.chargeWith(() => 'FAILED');
  assert.deepEqual(await run(s), { ...ZERO, failed: 1 });
  let sub = subOf(s, 'srenew000001');
  assert.equal(sub.state, 'failing');
  assert.equal(sub.tries, 1);
  assert.equal(sub.next_at, K('2027-01-29T10:00'));
  assert.equal(sub.last_error, 'card');
  assert.equal(sub.cycle, 1);
  assert.equal(sub.lock_at, null);
  const o1 = subOrders(s, 'srenew000001')[0];
  assert.equal(o1.state, 'canceled');
  assert.equal(o1.pay_channel, 'NONE');
  assert.equal(o1.note, '자동 결제 실패');
  assert.equal(o1.done, NOW);
  // 아직 다시 할 때가 아님
  s.setNow(K('2027-01-29T09:50'));
  assert.deepEqual(await run(s), ZERO);
  s.setNow(K('2027-01-29T10:00'));
  assert.deepEqual(await run(s), { ...ZERO, failed: 1 });
  sub = subOf(s, 'srenew000001');
  assert.equal(sub.tries, 2);
  assert.equal(sub.next_at, K('2027-01-30T10:00'));
  assert.equal(stops(s).length, 0);
  s.setNow(K('2027-01-30T10:00'));
  assert.deepEqual(await run(s), { ...ZERO, stopped: 1, cleaned: 1 });
  sub = subOf(s, 'srenew000001');
  assert.equal(sub.state, 'stopped');
  assert.equal(sub.next_at, null);
  assert.equal(sub.tries, 3);
  assert.equal(sub.last_error, 'card', 'S4 — 마지막 실패도 까닭을 씀');
  assert.equal(sub.cycle, 1);
  assert.equal(entOf(s, 'mDj', 'munchkin'), END, '기간은 원래 끝나는 날 그대로');
  assert.equal(posts(s).length, 3);
  assert.equal(subOrders(s, 'srenew000001').length, 3);
  assert.ok(subOrders(s, 'srenew000001').every((o) => o.state === 'canceled' && o.pay_channel === 'NONE'));
  const stopped = stops(s);
  assert.equal(stopped.length, 1);
  assert.deepEqual(stopped[0].split('\n'), [STOP, '밤톨', '먼치킨 PLUS (봇) 이용권 1개월 정기결제', '까닭: 카드 결제가 3번 되지 않았어요']);
  assert.ok(!stopped[0].includes(PAYER.name) && !stopped[0].includes('billing'), '알림에 결제하는 분·빌링키 없음');
  const d = deletes(s);
  assert.equal(d.length, 1);
  assert.equal(d[0].url, `https://api.portone.io/billing-keys/${encodeURIComponent(keys[0].billingKey)}`);
  assert.equal(sub.key_gone, true);
  assert.equal(sub.billing_key, null);
  assert.equal(sub.customer, null);
  // 멈춘 뒤 차례: 아무것도 안 함
  s.setNow(K('2027-01-31T10:00'));
  assert.deepEqual(await run(s), ZERO);
  assert.equal(posts(s).length, 3);
  assert.equal(deletes(s).length, 1);
  noSecrets(s, keys);
});

test('그새 더 삼(시험 7·P6): 1/20 계좌이체 먼치킨 1개월 ops-confirm → 구독 next_at 2/27 10:00 · 1/28 10:00 차례 POST 0 / 기간을 직접 늘려 두면 → moved 1·POST 0 · failing 이 미뤄지면 active·tries 0·까닭 비움(S4)', async () => {
  const bank = { id: 'obank0000001', member: 'mDj', nick: '밤톨', plan: 'munchkin', months: 1, amount: 3000, payer: '밤톨1234', created: K('2027-01-20T09:00'), sent: K('2027-01-20T09:30') };
  const { s, keys } = await prep({ subs: [['srenew000001', 'mDj']], ents: MUNCHKIN_END, orders: [bank] });
  s.setNow(K('2027-01-20T12:00'));
  ok(await s.call('mOp', 'ops-confirm', { id: 'obank0000001' }));
  assert.equal(entOf(s, 'mDj', 'munchkin'), K('2027-03-01T00:00'));
  assert.equal(subOf(s, 'srenew000001').next_at, K('2027-02-26T10:00'));
  s.setNow(NOW);
  assert.deepEqual(await run(s), ZERO);
  assert.equal(posts(s).length, 0);
  // 직접 늘림(P6 를 거치지 않음): 차례가 미룸
  for (const [st, tries, err] of [['active', 0, ''], ['failing', 2, 'card']]) {
    const t = (await prep({ subs: [['srenew000001', 'mDj', { state: st, tries, last_error: err }]], ents: [{ member: 'mDj', product: 'munchkin', until: K('2027-03-02T00:00') }] })).s;
    assert.deepEqual(await run(t), { ...ZERO, moved: 1 }, st);
    assert.equal(posts(t).length, 0, st);
    const sub = subOf(t, 'srenew000001');
    assert.equal(sub.next_at, K('2027-02-27T10:00'), st);
    assert.equal(sub.state, 'active', st);
    assert.equal(sub.tries, 0, st);
    assert.equal(sub.last_error, '', st);
    assert.equal(sub.cycle, 1, st);
    assert.equal(sub.lock_at, null, st);
    assert.equal(t.T.bj_orders.length, 0, st);
  }
  noSecrets(s, keys);
});

test('P6: 계좌이체·카드 1회로 기간이 늘면 그 회원의 active·test_only 아님·잠금 없음 구독만 next_at 을 뒤로(앞당기지 않음) · 구독 신청 자체는 subPaid 가 맡음', async () => {
  const extra = { id: 'mStar', login_id: 'byeolbit', nickname: '별빛', verified: false, state: 'active', is_admin: false, role: 'dj' };
  const bank = (id, member, nick) => ({ id, member, nick, plan: 'munchkin', months: 1, amount: 3000, payer: nick + '1234', created: K('2027-01-20T09:00'), sent: K('2027-01-20T09:30') });
  const until = (member) => ({ member, product: 'munchkin', until: END });
  const { s, keys } = await prep({
    members: [...MEMBERS, extra],
    subs: [
      ['stest0000001', 'mDj', { test_only: true, channel: 'TEST' }],
      ['slock0000001', 'mKg', { lock_at: K('2027-01-20T11:55') }],
      ['sfail0000001', 'mEtc', { state: 'failing', tries: 1, next_at: K('2027-01-29T10:00') }],
      ['slate0000001', 'mStar', { next_at: K('2027-04-01T10:00') }]
    ],
    ents: [until('mDj'), until('mKg'), until('mEtc'), until('mStar')],
    orders: [bank('obank0000001', 'mDj', '밤톨'), bank('obank0000002', 'mKg', '심사'), bank('obank0000003', 'mEtc', '달무리'), bank('obank0000004', 'mStar', '별빛')]
  });
  s.setNow(K('2027-01-20T12:00'));
  for (const id of ['obank0000001', 'obank0000002', 'obank0000003', 'obank0000004']) ok(await s.call('mOp', 'ops-confirm', { id }));
  assert.equal(subOf(s, 'stest0000001').next_at, NOW, 'test_only 는 그대로');
  assert.equal(subOf(s, 'slock0000001').next_at, NOW, '잠긴 구독은 그대로');
  assert.equal(subOf(s, 'sfail0000001').next_at, K('2027-01-29T10:00'), 'failing 은 그대로(차례가 미룸)');
  assert.equal(subOf(s, 'slate0000001').next_at, K('2027-04-01T10:00'), '앞당기지 않음');
  // 카드 1회 결제(finishCard → grantOrder)도 같음
  const t = (await prep({ subs: [['srenew000001', 'mDj']], ents: MUNCHKIN_END })).s;
  t.setNow(K('2027-01-20T12:00'));
  const st = ok(await t.call('mDj', 'card-start', { plan: 'munchkin', months: 1 }));
  t.net.payments['mk-' + st.order.id] = payment({ id: st.order.id, amount: st.order.amount });
  assert.equal(ok(await t.call('mDj', 'card-done', { id: st.order.id })).state, 'paid');
  assert.equal(subOf(t, 'srenew000001').next_at, K('2027-02-26T10:00'));
  noSecrets(s, keys);
});

// ================= 회원·앨범·가격 =================

test('탈퇴·막힘·운영자(시험 9·P4): member null → POST 0·canceled·DELETE 한 번 · banned → stopped account·DELETE · 운영자 + 진짜 구독 → stopped·DELETE · 운영자 + test_only → 결제(test)·이용권 없음', async () => {
  const gone = await prep({ subs: [['sgone0000001', null]] });
  assert.deepEqual(await run(gone.s), { ...ZERO, stopped: 1, cleaned: 1 });
  let sub = subOf(gone.s, 'sgone0000001');
  assert.equal(sub.state, 'canceled');
  assert.equal(sub.canceled, NOW);
  assert.equal(sub.next_at, null);
  assert.equal(sub.key_gone, true);
  assert.equal(posts(gone.s).length, 0);
  assert.equal(deletes(gone.s).length, 1);
  assert.equal(stops(gone.s).length, 0);
  noSecrets(gone.s, gone.keys);

  const banned = await prep({ subs: [['sban00000001', 'mDj']], ents: MUNCHKIN_END, members: MEMBERS.map((m) => (m.id === 'mDj' ? { ...m, state: 'banned' } : m)) });
  assert.deepEqual(await run(banned.s), { ...ZERO, stopped: 1, cleaned: 1 });
  sub = subOf(banned.s, 'sban00000001');
  assert.equal(sub.state, 'stopped');
  assert.equal(sub.last_error, 'account');
  assert.equal(sub.next_at, null);
  assert.equal(sub.key_gone, true);
  assert.equal(posts(banned.s).length, 0);
  assert.equal(deletes(banned.s).length, 1);
  noSecrets(banned.s, banned.keys);

  const op = await prep({ subs: [['sop000000001', 'mOp']] });
  assert.deepEqual(await run(op.s), { ...ZERO, stopped: 1, cleaned: 1 });
  sub = subOf(op.s, 'sop000000001');
  assert.equal(sub.state, 'stopped');
  assert.equal(sub.last_error, 'account');
  assert.equal(posts(op.s).length, 0);
  assert.equal(deletes(op.s).length, 1);
  noSecrets(op.s, op.keys);

  const opTest = await prep({ subs: [['sop000000002', 'mOp', { test_only: true, channel: 'TEST' }, { channels: [{ ...BILL_TEST_CHANNEL }] }]] });
  assert.deepEqual(await run(opTest.s), { ...ZERO, charged: 1 });
  sub = subOf(opTest.s, 'sop000000002');
  assert.equal(sub.state, 'active');
  assert.equal(sub.cycle, 2);
  assert.ok(sub.next_at > NOW);
  assert.equal(posts(opTest.s).length, 1);
  assert.equal(subOrders(opTest.s, 'sop000000002')[0].state, 'test');
  assert.equal(subOrders(opTest.s, 'sop000000002')[0].test_only, true);
  assert.equal(opTest.s.T.bj_entitlements.length, 0, '테스트라 이용권 없음');
  assert.equal(deletes(opTest.s).length, 0);
  noSecrets(opTest.s, opTest.keys);

  // P5: test_only 구독은 미룸을 보지 않음(운영자 "다음 결제를 지금으로"가 먹게) — 기간이 3/2 까지 있어도 결제(test)
  const far = await prep({ subs: [['stest0000001', 'mDj', { test_only: true, channel: 'TEST' }, { channels: [{ ...BILL_TEST_CHANNEL }] }]], ents: [{ member: 'mDj', product: 'munchkin', until: K('2027-03-02T00:00') }] });
  assert.deepEqual(await run(far.s), { ...ZERO, charged: 1 });
  assert.equal(subOrders(far.s, 'stest0000001')[0].state, 'test');
  assert.equal(entOf(far.s, 'mDj', 'munchkin'), K('2027-03-02T00:00'), '테스트라 기간 그대로');
  assert.equal(subOf(far.s, 'stest0000001').next_at, K('2027-03-30T10:00'), '테스트 회차는 결제 전 셈(quoteEnd — 3/2 + 30일 = 4/1) 3일 전 10시(과제 3 판정 ③)');
  noSecrets(far.s, far.keys);
});

test('가격(시험 10): 동의 5,000원 묶음 — 6,000원으로 올림 → 5,000원 결제 · 4,000원으로 내림 → 4,000원 결제', async () => {
  for (const [now, want] of [[6000, 5000], [4000, 4000]]) {
    const { s, keys } = await prep({ subs: [['sbundle00001', 'mDj', { plan: 'bundle', amount: 5000, album: 'amunchi' }]], ents: BUNDLE_END, albums: [ALBUM], owners: [OWN] });
    price(s, { bundle: now });
    assert.deepEqual(await run(s), { ...ZERO, charged: 1 }, String(now));
    assert.equal(posts(s).length, 1);
    assert.equal(posts(s)[0].body.amount.total, want, String(now));
    assert.equal(posts(s)[0].body.orderName, '먼치킨 PRO 이용권 1개월 정기결제');
    const o = subOrders(s, 'sbundle00001')[0];
    assert.equal(o.amount, want);
    assert.equal(o.state, 'paid');
    assert.equal(o.album, 'amunchi');
    assert.equal(s.T.bj_albums[0].paid_until, K('2027-03-01T00:00'));
    assert.equal(subOf(s, 'sbundle00001').amount, 5000, '동의한 금액은 그대로');
    assert.equal(subOf(s, 'sbundle00001').next_at, K('2027-02-26T10:00'));
    noSecrets(s, keys);
  }
});

test('가격 0(RF5·P8): 묶음 가격을 0(준비 중)으로 → POST 0 · stopped price · next null · 알림 한 번(다음 차례에도 더 없음) · info.subs[0].lastError price · 카드 등록 지움', async () => {
  const { s, keys } = await prep({ subs: [['sbundle00001', 'mDj', { plan: 'bundle', amount: 5000, album: 'amunchi' }]], ents: BUNDLE_END, albums: [ALBUM], owners: [OWN] });
  price(s, { bundle: 0 });
  assert.deepEqual(await run(s), { ...ZERO, stopped: 1, cleaned: 1 });
  assert.equal(posts(s).length, 0);
  assert.equal(s.T.bj_orders.length, 0, '0원 신청도 만들지 않음');
  const sub = subOf(s, 'sbundle00001');
  assert.equal(sub.state, 'stopped');
  assert.equal(sub.last_error, 'price');
  assert.equal(sub.next_at, null);
  assert.equal(sub.key_gone, true);
  assert.deepEqual(stops(s).map((t) => t.split('\n')), [[STOP, '밤톨', '먼치킨 PRO 이용권 1개월 정기결제', '까닭: 이용권이 준비 중(가격 0)이라 결제하지 않았어요']]);
  s.setNow(NOW + 10 * 60000);
  assert.deepEqual(await run(s), ZERO);
  assert.equal(stops(s).length, 1);
  const info = ok(await s.call('mDj', 'info'));
  assert.equal(info.subs[0].lastError, 'price');
  assert.equal(info.subs[0].state, 'stopped');
  assert.equal(info.subs[0].charge, 0);
  noSecrets(s, keys);
});

test('앨범(시험 14 뒤쪽): 구독 앨범이 지워짐(album null · cycle ≥ 1) → stopped album + 알림 · 앨범 주인이 다른 회원 → stopped · test_only 는 앨범을 안 봄(S15)', async () => {
  const lost = await prep({ subs: [['salbum000001', 'mDj', { plan: 'album', album: null }]], ents: [{ member: 'mDj', product: 'album', until: END }] });
  assert.deepEqual(await run(lost.s), { ...ZERO, stopped: 1, cleaned: 1 });
  let sub = subOf(lost.s, 'salbum000001');
  assert.equal(sub.state, 'stopped');
  assert.equal(sub.last_error, 'album');
  assert.equal(sub.next_at, null);
  assert.equal(posts(lost.s).length, 0);
  assert.deepEqual(stops(lost.s).map((t) => t.split('\n')), [[STOP, '밤톨', '먼치킨 PLUS (추억앨범) 이용권 1개월 정기결제', '까닭: 추억앨범이 지워졌거나 주인이 바뀌었어요']]);
  noSecrets(lost.s, lost.keys);

  const other = await prep({ subs: [['sbundle00001', 'mDj', { plan: 'bundle', amount: 5000, album: 'amunchi' }]], ents: BUNDLE_END, albums: [ALBUM], owners: [{ album: 'amunchi', member: 'mEtc', created: 1 }] });
  assert.deepEqual(await run(other.s), { ...ZERO, stopped: 1, cleaned: 1 });
  sub = subOf(other.s, 'sbundle00001');
  assert.equal(sub.state, 'stopped');
  assert.equal(sub.last_error, 'album');
  assert.equal(posts(other.s).length, 0);
  assert.equal(stops(other.s).length, 1);
  noSecrets(other.s, other.keys);

  const test0 = await prep({ subs: [['salbum000002', 'mDj', { plan: 'album', album: null, test_only: true, channel: 'TEST' }, { channels: [{ ...BILL_TEST_CHANNEL }] }]] });
  assert.deepEqual(await run(test0.s), { ...ZERO, charged: 1 });
  assert.equal(subOrders(test0.s, 'salbum000002')[0].state, 'test');
  assert.equal(stops(test0.s).length, 0);
  noSecrets(test0.s, test0.keys);
});

// ================= 다섯 겹 ②·④ =================

test('두 번째 성공(시험 13·M3): (sub, 2) paid 신청이 이미 있고(기간도 이미 늘림) (sub, 2) pending 신청의 결제도 PAID → 기간은 한 번만 · 그 신청 canceled·note 같은 회차 두 번째 결제·알림 환불 필요 · 회차 맞춤 · 새 결제 없음', async () => {
  const sid = 'stwice000001';
  const paid = orderSeed('otwice000001', 'mDj', '밤톨', { sub: sid, sub_cycle: 2, state: 'paid', done: NOW - 30 * 60000, pay_at: NOW - 30 * 60000, pay_channel: 'LIVE', granted: NOW - 30 * 60000 });
  const pend = orderSeed('otwice000002', 'mDj', '밤톨', { sub: sid, sub_cycle: 2, created: NOW - 20 * 60000 });
  const { s, keys } = await prep({ subs: [[sid, 'mDj']], ents: [{ member: 'mDj', product: 'munchkin', until: K('2027-03-02T00:00') }], orders: [paid, pend] });
  s.net.payments['mk-otwice000002'] = payment(pend, { paidAt: '2027-01-28T00:40:00Z' });
  assert.deepEqual(await run(s), { ...ZERO, charged: 1 });
  assert.equal(posts(s).length, 0, '새로 결제하지 않음');
  const second = row(s, 'otwice000002');
  assert.equal(second.state, 'canceled');
  assert.equal(second.note, '같은 회차 두 번째 결제');
  assert.equal(second.pay_channel, 'LIVE');
  assert.equal(row(s, 'otwice000001').state, 'paid');
  assert.equal(entOf(s, 'mDj', 'munchkin'), K('2027-03-02T00:00'), '기간은 한 번만');
  assert.equal(s.net.hooks.filter((t) => t.startsWith('⚠️ 같은 회차에 결제가 두 번 — 환불 필요')).length, 1);
  const sub = subOf(s, sid);
  assert.equal(sub.cycle, 2);
  assert.equal(sub.state, 'active');
  assert.equal(sub.next_at, K('2027-02-27T10:00'), 'H2 — 끝난 신청 기준(endAfter), 한 달 밀리지 않음');
  assert.equal(sub.lock_at, null);
  noSecrets(s, keys);
});

test('앞 시도 먼저(다섯 겹 ②): 이번 회차 pending 신청 — 결제 없음(404)·FAILED 면 그 신청 canceled NONE 하고 새로 결제 · 조회 실패·PENDING 이면 잠금만 풀고 결제 안 함 · 미룸·가격 0 보다 먼저 봄', async () => {
  for (const [what, setPay] of [['404', () => {}], ['FAILED', (s, o) => { s.net.payments[o.pay_id] = payment(o, { status: 'FAILED' }); }]]) {
    const pend = orderSeed('oprior000001', 'mDj', '밤톨', { sub: 'srenew000001', sub_cycle: 2 });
    const { s, keys } = await prep({ subs: [['srenew000001', 'mDj']], ents: MUNCHKIN_END, orders: [pend] });
    setPay(s, pend);
    assert.deepEqual(await run(s), { ...ZERO, charged: 1 }, what);
    assert.equal(row(s, 'oprior000001').state, 'canceled', what);
    assert.equal(row(s, 'oprior000001').pay_channel, 'NONE', what);
    assert.equal(posts(s).length, 1, what);
    assert.equal(subOrders(s, 'srenew000001').filter((o) => o.state === 'paid').length, 1, what);
    assert.equal(subOf(s, 'srenew000001').tries, 0, what + ' — 앞 시도는 시도로 안 셈');
    noSecrets(s, keys);
  }
  for (const what of ['down', 'PENDING']) {
    const pend = orderSeed('oprior000001', 'mDj', '밤톨', { sub: 'srenew000001', sub_cycle: 2 });
    const { s, keys } = await prep({ subs: [['srenew000001', 'mDj']], ents: MUNCHKIN_END, orders: [pend] });
    if (what === 'down') s.net.setDown(true);
    else s.net.payments[pend.pay_id] = payment(pend, { status: 'PENDING' });
    assert.deepEqual(await run(s), { ...ZERO, skipped: 1 }, what);
    s.net.setDown(false);
    assert.equal(posts(s).length, 0, what);
    assert.equal(row(s, 'oprior000001').state, 'pending', what);
    const sub = subOf(s, 'srenew000001');
    assert.equal(sub.lock_at, null, what);
    assert.equal(sub.tries, 0, what);
    assert.equal(sub.next_at, NOW, what);
    noSecrets(s, keys);
  }
  // 앞 시도에 돈은 들어왔는데 금액이 달라 이용권을 못 줌(운영자 알림 한 번) → 같은 회차를 또 결제하지 않고 실패로 셈 · 다음 날도 같으면 알림 더 없이 tries 2
  {
    const pend = orderSeed('oprior000001', 'mDj', '밤톨', { sub: 'srenew000001', sub_cycle: 2 });
    const { s, keys } = await prep({ subs: [['srenew000001', 'mDj']], ents: MUNCHKIN_END, orders: [pend] });
    s.net.payments[pend.pay_id] = payment(pend, { amount: { total: 2000 } });
    assert.deepEqual(await run(s), { ...ZERO, failed: 1 });
    assert.equal(posts(s).length, 0);
    assert.equal(row(s, 'oprior000001').state, 'pending', '돈이 들어온 신청은 그대로(운영자 확인용)');
    assert.equal(row(s, 'oprior000001').pay_channel, 'LIVE');
    let sub = subOf(s, 'srenew000001');
    assert.equal(sub.state, 'failing');
    assert.equal(sub.tries, 1);
    assert.equal(entOf(s, 'mDj', 'munchkin'), END);
    assert.equal(s.net.hooks.filter((t) => t.includes('카드 결제가 신청과 달라요')).length, 1);
    s.setNow(K('2027-01-29T10:00'));
    assert.deepEqual(await run(s), { ...ZERO, failed: 1 });
    sub = subOf(s, 'srenew000001');
    assert.equal(sub.tries, 2);
    assert.equal(posts(s).length, 0);
    assert.equal(s.net.hooks.filter((t) => t.includes('카드 결제가 신청과 달라요')).length, 1);
    noSecrets(s, keys);
  }
  // 앞 시도의 결제가 PAID 인데 그새 기간을 더 샀거나(미룸)·가격이 0 이 됨 → 그래도 먼저 마침(결제됐는데 이용권 없음 막기)
  for (const what of ['more', 'price0']) {
    const pend = orderSeed('oprior000001', 'mDj', '밤톨', { sub: 'srenew000001', sub_cycle: 2 });
    const { s, keys } = await prep({ subs: [['srenew000001', 'mDj']], ents: what === 'more' ? [{ member: 'mDj', product: 'munchkin', until: K('2027-03-02T00:00') }] : MUNCHKIN_END, orders: [pend] });
    if (what === 'price0') price(s, { munchkin: 0 });
    s.net.payments[pend.pay_id] = payment(pend);
    assert.deepEqual(await run(s), { ...ZERO, charged: 1 }, what);
    assert.equal(row(s, 'oprior000001').state, 'paid', what);
    assert.equal(posts(s).length, 0, what);
    assert.equal(subOf(s, 'srenew000001').cycle, 2, what);
    assert.equal(subOf(s, 'srenew000001').state, 'active', what);
    noSecrets(s, keys);
  }
});

test('결제하는 분·카드 등록(S18): 조회 답에 결제하는 분이 없으면 customer 실패(신청 안 만듦·POST 0) · 포트원에 카드 등록이 없거나 지워졌으면 key 실패 · 세 번째면 멈춤', async () => {
  const none = await prep({ subs: [['srenew000001', 'mDj']], ents: MUNCHKIN_END });
  none.s.net.keys[none.keys[0].billingKey].customer = { name: PAYER.name };
  assert.deepEqual(await run(none.s), { ...ZERO, failed: 1 });
  let sub = subOf(none.s, 'srenew000001');
  assert.equal(sub.state, 'failing');
  assert.equal(sub.last_error, 'customer');
  assert.equal(sub.tries, 1);
  assert.equal(sub.next_at, K('2027-01-29T10:00'));
  assert.equal(none.s.T.bj_orders.length, 0);
  assert.equal(posts(none.s).length, 0);
  noSecrets(none.s, none.keys);

  for (const what of ['404', 'DELETED']) {
    const { s, keys } = await prep({ subs: [['srenew000001', 'mDj', { tries: 2, state: 'failing' }, {}, what === '404']], ents: MUNCHKIN_END });
    if (what === 'DELETED') s.net.keys[keys[0].billingKey].status = 'DELETED';
    assert.deepEqual(await run(s), { ...ZERO, stopped: 1, cleaned: 1 }, what);
    sub = subOf(s, 'srenew000001');
    assert.equal(sub.state, 'stopped', what);
    assert.equal(sub.last_error, 'key', what);
    assert.equal(s.T.bj_orders.length, 0, what);
    assert.equal(posts(s).length, 0, what);
    assert.equal(stops(s).length, 1, what);
    assert.equal(stops(s)[0].split('\n')[3], '까닭: 카드 등록을 찾지 못했어요', what);
    noSecrets(s, keys);
  }
});

test('결제 거절(POST 가 답했는데 결제 없음) → 실패로 셈(끊김과 다름 — 10분마다 새 신청이 쌓이지 않게) / POST 끊김 + 결제 없음 → 시도 안 셈 · 다음 차례 그 신청 정리 후 다시', async () => {
  const { s, keys } = await prep({ subs: [['srenew000001', 'mDj']], ents: MUNCHKIN_END });
  s.net.chargeWith(() => new Response(JSON.stringify({ type: 'INVALID_REQUEST', message: '시험: 잘못된 요청' }), { status: 400 }));
  assert.deepEqual(await run(s), { ...ZERO, failed: 1 });
  let sub = subOf(s, 'srenew000001');
  assert.equal(sub.state, 'failing');
  assert.equal(sub.tries, 1);
  assert.equal(sub.last_error, 'card');
  const o = subOrders(s, 'srenew000001')[0];
  assert.equal(o.state, 'canceled');
  assert.equal(o.pay_channel, 'NONE');
  s.setNow(NOW + 10 * 60000);
  assert.deepEqual(await run(s), ZERO, '다음 날 10시까지 기다림');
  assert.equal(posts(s).length, 1);

  const lost = await prep({ subs: [['srenew000001', 'mDj']], ents: MUNCHKIN_END });
  lost.s.net.chargeWith(() => 'LOST_NONE');
  assert.deepEqual(await run(lost.s), { ...ZERO, skipped: 1 });
  sub = subOf(lost.s, 'srenew000001');
  assert.equal(sub.tries, 0);
  assert.equal(sub.state, 'active');
  assert.equal(subOrders(lost.s, 'srenew000001')[0].state, 'pending');
  lost.s.net.chargeWith(null);
  lost.s.setNow(NOW + 10 * 60000);
  assert.deepEqual(await run(lost.s), { ...ZERO, charged: 1 });
  const os = subOrders(lost.s, 'srenew000001');
  assert.equal(os.length, 2);
  assert.equal(os.filter((x) => x.state === 'canceled' && x.pay_channel === 'NONE').length, 1);
  assert.equal(os.filter((x) => x.state === 'paid').length, 1);
  assert.equal(subOf(lost.s, 'srenew000001').cycle, 2);
  noSecrets(s, keys);
  noSecrets(lost.s, lost.keys);
});

// ================= ② 켜다 만 ready 정리 =================

test('ready 정리(②): 빌링키 없는 ready 가 25시간 → canceled·첫 신청 canceled NONE · 23시간은 그대로 · 15분 안 잠금은 건너뜀(S5) · 빌링키 있는 ready + 첫 신청 결제 PAID → active(H2) · 하루 넘은 첫 신청이 결제 없음(404) → P3 canceled + 같은 차례 DELETE', async () => {
  const star = { id: 'mStar', login_id: 'byeolbit', nickname: '별빛', verified: false, state: 'active', is_admin: false, role: 'dj' };
  const ready = (more) => ({ state: 'ready', cycle: 0, next_at: null, ...more });
  const { s, keys } = await prep({
    members: [...MEMBERS, star],
    subs: [
      ['sold00000001', 'mDj', ready({ ...NO_KEY, created: NOW - 25 * 3600000 })],
      ['syoung000001', 'mKg', ready({ ...NO_KEY, created: NOW - 23 * 3600000 })],
      ['spaid0000001', 'mEtc', ready({ created: NOW - 600000 })],
      ['snone0000001', 'mOp', ready({ created: NOW - 25 * 3600000 })],
      ['slock0000001', 'mStar', ready({ ...NO_KEY, created: NOW - 25 * 3600000, lock_at: NOW - 60000 })]
    ],
    orders: [
      orderSeed('oold00000001', 'mDj', '밤톨', { sub: 'sold00000001', sub_cycle: 1 }),
      orderSeed('oyoung000001', 'mKg', '심사', { sub: 'syoung000001', sub_cycle: 1 }),
      orderSeed('opaid0000001', 'mEtc', '달무리', { sub: 'spaid0000001', sub_cycle: 1 }),
      orderSeed('onone0000001', 'mOp', '운영', { sub: 'snone0000001', sub_cycle: 1, created: NOW - 25 * 3600000 }),   // 404 → P3 는 첫 신청이 하루 넘었을 때만(과제 6 판정 ①)
      orderSeed('olock0000001', 'mStar', '별빛', { sub: 'slock0000001', sub_cycle: 1 })
    ]
  });
  s.net.payments['mk-opaid0000001'] = payment(row(s, 'opaid0000001'));
  assert.deepEqual(await run(s), { ...ZERO, charged: 1, failed: 1, cleaned: 2 });
  // 빌링키 없음 25시간
  assert.equal(subOf(s, 'sold00000001').state, 'canceled');
  assert.equal(subOf(s, 'sold00000001').canceled, NOW);
  assert.equal(row(s, 'oold00000001').state, 'canceled');
  assert.equal(row(s, 'oold00000001').pay_channel, 'NONE');
  // 23시간·잠금은 그대로
  assert.equal(subOf(s, 'syoung000001').state, 'ready');
  assert.equal(row(s, 'oyoung000001').state, 'pending');
  assert.equal(subOf(s, 'slock0000001').state, 'ready');
  assert.equal(subOf(s, 'slock0000001').lock_at, NOW - 60000, '남의 잠금은 안 풂');
  assert.equal(row(s, 'olock0000001').state, 'pending');
  // 빌링키 있음 + PAID → active · 끝 2/27 10:00(1/1 지나 지금부터 30일) · 다음 결제 2/24 10:00
  const paid = subOf(s, 'spaid0000001');
  assert.equal(paid.state, 'active');
  assert.equal(paid.cycle, 1);
  assert.equal(row(s, 'opaid0000001').state, 'paid');
  assert.equal(entOf(s, 'mEtc', 'munchkin'), monthEnd(NOW));
  assert.equal(paid.next_at, K('2027-02-25T10:00'));
  assert.equal(paid.lock_at, null);
  assert.equal(paid.key_gone, false);
  // 빌링키 있음 + 결제 없음 → P3 · 같은 차례 ④ 가 키를 지움
  const none = subOf(s, 'snone0000001');
  assert.equal(none.state, 'canceled');
  assert.equal(none.last_error, 'card');
  assert.equal(none.key_gone, true);
  assert.equal(none.billing_key, null);
  assert.equal(row(s, 'onone0000001').state, 'canceled');
  assert.equal(row(s, 'onone0000001').note, '자동 결제 실패');
  assert.equal(deletes(s).length, 1);
  assert.equal(deletes(s)[0].url, `https://api.portone.io/billing-keys/${encodeURIComponent(keys[3].billingKey)}`);
  assert.equal(posts(s).length, 0, 'ready 정리는 새로 결제하지 않음');
  assert.ok(!s.logs.some((l) => l.includes('결제 확인 열쇠가 없어요')), 'P3 의 지우기는 ④ 에 맡김(빈 키로 포트원을 부르지 않음)');
  noSecrets(s, keys);
});

test('ready 정리 404(과제 6 판정 ①): 첫 신청이 하루 안이면 결제 없음(404)이어도 그대로(잠금 풂·키 그대로·DELETE 0 — 늦게 기록된 결제는 웹훅·다음 차례가 마침) · 하루가 넘으면 P3 · 거절(FAILED)은 하루 안이어도 바로 P3', async () => {
  const ready = (more) => ({ state: 'ready', cycle: 0, next_at: null, ...more });
  const { s, keys } = await prep({
    // 구독 줄은 하루 넘었어도 첫 신청(결제 번호)이 하루 안이면 기다림 — 기준은 첫 신청을 만든 때
    subs: [['swait0000001', 'mDj', ready({ created: NOW - 30 * 3600000 })], ['sfail0000001', 'mKg', ready({ created: NOW - 600000 })]],
    orders: [orderSeed('owait0000001', 'mDj', '밤톨', { sub: 'swait0000001', sub_cycle: 1, created: NOW - 23 * 3600000 }),
      orderSeed('ofail0000001', 'mKg', '심사', { sub: 'sfail0000001', sub_cycle: 1, created: NOW - 600000 })]
  });
  s.net.payments['mk-ofail0000001'] = payment(row(s, 'ofail0000001'), { status: 'FAILED' });
  assert.deepEqual(await run(s), { ...ZERO, failed: 1, cleaned: 1 });
  // 하루 안 + 결제 없음 → 그대로
  const w = subOf(s, 'swait0000001');
  assert.equal(w.state, 'ready');
  assert.equal(w.lock_at, null, '잠금 풂');
  assert.equal(w.key_gone, false);
  assert.ok(w.billing_key);
  assert.equal(w.last_error, '');
  assert.equal(row(s, 'owait0000001').state, 'pending');
  assert.equal(row(s, 'owait0000001').pay_channel, null);
  // 거절 → 하루 안이어도 바로 P3 + 같은 차례 ④ 가 키를 지움
  assert.equal(subOf(s, 'sfail0000001').state, 'canceled');
  assert.equal(subOf(s, 'sfail0000001').last_error, 'card');
  assert.equal(subOf(s, 'sfail0000001').key_gone, true);
  assert.equal(row(s, 'ofail0000001').state, 'canceled');
  assert.equal(row(s, 'ofail0000001').pay_channel, 'NONE');
  assert.deepEqual(deletes(s).map((c) => c.url), [`https://api.portone.io/billing-keys/${encodeURIComponent(keys[1].billingKey)}`]);
  // 10분 뒤에도(아직 하루 안) 그대로 — 한 번 더 물어봄
  s.setNow(NOW + 10 * 60000);
  assert.deepEqual(await run(s), ZERO);
  assert.equal(subOf(s, 'swait0000001').state, 'ready');
  assert.equal(s.net.calls.filter((c) => c.url.endsWith('/payments/mk-owait0000001')).length, 2);
  // 하루가 넘음(첫 신청을 만든 지 25시간) → P3 + DELETE
  s.setNow(NOW + 2 * 3600000);
  assert.deepEqual(await run(s), { ...ZERO, failed: 1, cleaned: 1 });
  assert.equal(subOf(s, 'swait0000001').state, 'canceled');
  assert.equal(subOf(s, 'swait0000001').key_gone, true);
  assert.equal(row(s, 'owait0000001').state, 'canceled');
  assert.equal(row(s, 'owait0000001').pay_channel, 'NONE');
  assert.equal(deletes(s).length, 2);
  assert.equal(posts(s).length, 0, 'ready 정리는 새로 결제하지 않음');
  noSecrets(s, keys);
});

// ================= ④ 카드 등록 지우기 =================

test('지우기(④): 끝난 구독(canceled·stopped)의 남은 키 — 지우기 실패(500)면 key_gone false 그대로 · 다음 차례 다시 지움 · 지금 그 키를 쥔 다른 구독이 있으면 포트원에선 안 지우고 이 줄에서만 뗌', async () => {
  const { s, keys } = await prep({ subs: [['scancel00001', 'mDj', { state: 'canceled', canceled: NOW - DAY, next_at: null }], ['sstop0000001', 'mKg', { state: 'stopped', next_at: null, last_error: 'card' }]] });
  s.net.deleteWith(() => 500);
  assert.deepEqual(await run(s), ZERO);
  assert.equal(deletes(s).length, 2);
  assert.equal(subOf(s, 'scancel00001').key_gone, false);
  assert.equal(subOf(s, 'sstop0000001').key_gone, false);
  s.net.deleteWith(null);
  s.setNow(NOW + 10 * 60000);
  assert.deepEqual(await run(s), { ...ZERO, cleaned: 2 });
  assert.equal(deletes(s).length, 4);
  for (const id of ['scancel00001', 'sstop0000001']) {
    assert.equal(subOf(s, id).key_gone, true);
    assert.equal(subOf(s, id).billing_key, null);
    assert.equal(subOf(s, id).customer, null);
  }
  s.setNow(NOW + 20 * 60000);
  assert.deepEqual(await run(s), ZERO);
  assert.equal(deletes(s).length, 4);
  noSecrets(s, keys);

  // 같은 빌링키를 켜진 다른 구독이 쥐고 있음(진짜 DB 는 색인이 막지만 — 한 겹 더)
  const k = await liveSub('sheld0000001', 'mEtc', { state: 'canceled', canceled: NOW - DAY, next_at: null });
  const live = { ...(await liveSub('slive0000001', 'mKg')).row, billing_key: k.row.billing_key, key_hash: k.row.key_hash };
  const t = setup({ now: NOW, card: SUB_LIVE, subs: [k.row, live], ents: [{ member: 'mKg', product: 'munchkin', until: K('2027-03-02T00:00') }] });
  t.net.keys[k.k.billingKey] = k.k;
  await run(t);
  assert.equal(deletes(t).length, 0);
  assert.equal(subOf(t, 'sheld0000001').key_gone, true);
  assert.equal(subOf(t, 'sheld0000001').billing_key, null);
  assert.equal(subOf(t, 'slive0000001').key_gone, false);
  assert.equal(subOf(t, 'slive0000001').billing_key, k.row.billing_key);
  assert.equal(t.net.keys[k.k.billingKey].status, 'ISSUED');
  noSecrets(t, [k.k]);

  // 막힌 계정·탈퇴(member null)의 켜진 구독은 결제할 때가 아니어도 키를 지움 · 상태는 그대로(결제할 때 renewOne 이 멈춤)
  const b = await prep({ subs: [['sban00000001', 'mDj', { next_at: K('2027-02-20T10:00') }], ['sgone0000001', null, { next_at: K('2027-02-20T10:00') }]],
    members: MEMBERS.map((m) => (m.id === 'mDj' ? { ...m, state: 'banned' } : m)) });
  assert.deepEqual(await run(b.s), { ...ZERO, cleaned: 2 });
  assert.equal(deletes(b.s).length, 2);
  assert.equal(subOf(b.s, 'sban00000001').state, 'active');
  assert.equal(subOf(b.s, 'sban00000001').key_gone, true);
  assert.equal(subOf(b.s, 'sgone0000001').key_gone, true);
  assert.equal(posts(b.s).length, 0);
  noSecrets(b.s, b.keys);
});

// ================= 몰림 · 시간 =================

test('몰림(RF4): 30명이 1/28 10:00 → 첫 차례 charged 25 · 둘째 차례(10분 뒤) charged 5 · POST 30번 · 모두 cycle +1 한 번 · 결제 번호 모두 다름', async () => {
  const extra = Array.from({ length: 30 }, (_, i) => ({ id: 'mR' + String(i + 1).padStart(2, '0'), login_id: 'renew' + (i + 1), nickname: '밤톨' + (i + 1), verified: false, state: 'active', is_admin: false, role: 'dj' }));
  const { s, keys } = await prep({
    members: [...MEMBERS, ...extra],
    subs: extra.map((m, i) => ['srush' + String(i + 1).padStart(7, '0'), m.id]),
    ents: extra.map((m) => ({ member: m.id, product: 'munchkin', until: END }))
  });
  assert.deepEqual(await run(s), { ...ZERO, charged: 25 });
  assert.equal(posts(s).length, 25);
  s.setNow(NOW + 10 * 60000);
  assert.deepEqual(await run(s), { ...ZERO, charged: 5 });
  assert.equal(posts(s).length, 30);
  assert.equal(new Set(posts(s).map((c) => c.url)).size, 30);
  for (const sub of s.T.bj_subs) {
    assert.equal(sub.cycle, 2, sub.id);
    assert.equal(subOrders(s, sub.id).length, 1, sub.id);
    assert.equal(subOrders(s, sub.id)[0].state, 'paid', sub.id);
    assert.ok(sub.next_at > NOW, sub.id);
  }
  s.setNow(NOW + 20 * 60000);
  assert.deepEqual(await run(s), ZERO);
  assert.equal(posts(s).length, 30);
  noSecrets(s, keys);
});

test('시간(S14): 차례가 60초(예약 작업이 기다리는 값)를 넘길 것 같으면 남은 구독은 다음 차례로 — 이미 시작한 것은 끝까지', async () => {
  const { s, keys } = await prep({
    subs: [['srenew000001', 'mDj'], ['srenew000002', 'mKg'], ['srenew000003', 'mEtc']],
    ents: ['mDj', 'mKg', 'mEtc'].map((member) => ({ member, product: 'munchkin', until: END }))
  });
  s.net.chargeWith(() => { s.setNow(s.now() + 25000); return 'PAID'; });
  assert.deepEqual(await run(s), { ...ZERO, charged: 2 });
  assert.equal(posts(s).length, 2);
  assert.ok(s.T.bj_subs.every((x) => x.lock_at === null));
  assert.equal(s.T.bj_subs.filter((x) => x.cycle === 1).length, 1);
  s.net.chargeWith(null);
  assert.deepEqual(await run(s), { ...ZERO, charged: 1 });
  assert.ok(s.T.bj_subs.every((x) => x.cycle === 2));
  noSecrets(s, keys);
});
