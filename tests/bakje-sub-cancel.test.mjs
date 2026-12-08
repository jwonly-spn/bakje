// 함수 bakje-billing v7 자동 갱신 끄기·카드 바꾸기·운영자(과제 5) 시험: node --test tests/bakje-sub-cancel.test.mjs
// sub-cancel(끄기 — 잠금 중이면 기다리게 · 카드 등록 지움 · 남은 기간 그대로) · sub-card(카드 바꾸기 시작 — 새 issueId) · sub-key 교체 길(새 키 저장 · 옛 키 지움 · 실패 중이면 바로 한 번 결제)
//  · 운영자 ops-subs(켜진 수·실패 중·오늘·내일 — 한국 날짜) · ops-sub-cancel · ops-sub-now(테스트 구독만 다음 결제를 지금으로).
// 기준: 기획/정기결제-20261123/계획.md Task 5 · 설계안.md 3-4·3-5·6-1·8-4 · 시험 8 · Review Focus RF3 · 컨트롤러 판정(M1 잠금 먼저 풀고 renewOne · 옛 키는 아무도 안 쥘 때만 지움 · ops-subs 셈).
// 이름·키·카드·결제자는 모두 지어낸 시험 값이에요(진짜 비밀 값 아님).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  loadBilling, fakeDb, setupBilling as setup, billingKey, ok, row, entOf, sha, assertNoSecrets,
  SUB_LIVE, BILLING, PAYER, DAY, SUB_DATA_KEY, RENEW_KEY, STORE, BILL_CHANNEL, BILL_TEST_CHANNEL
} from './helpers/billing-fakes.mjs';

const K = (s) => Date.parse(s + ':00+09:00');   // 'YYYY-MM-DDTHH:mm' 한국 시각
const BUSY = '지금 자동 결제 중이에요. 1분 뒤 다시 해 주세요.';
const NOT_FOUND = '자동 갱신을 찾을 수 없어요.';
const KEY_BAD = '카드 등록을 확인하지 못했어요. 다시 등록해 주세요.';
const ENDED = '이미 끝난 자동 갱신이에요. 새로 켜 주세요.';
const CHECKING = '앞에서 켠 자동 갱신의 결제를 확인하고 있어요. 잠시 뒤 다시 해 주세요.';
const USED = '이미 다른 자동 갱신에 쓰인 카드 등록이에요.';
const LOCKED = '처리하고 있어요. 잠시 뒤 다시 해 주세요.';
const PAY_WAIT = '결제를 확인하고 있어요. 잠시 뒤 내 정보 › 이용권에서 확인해 주세요.';
const ONLY_TEST = '테스트 구독만 할 수 있어요.';
const OPS_ONLY = '운영자만 할 수 있어요.';
const ZERO = { ok: true, charged: 0, failed: 0, moved: 0, stopped: 0, cleaned: 0, skipped: 0, errors: 0 };   // renew-run 답(skipped·errors — 전체 검토 고침 6)
const END = K('2027-01-31T00:00');
const ALBUM = { id: 'amunchi', name: '먼치 추억앨범', state: 'active', paid_until: END };
const OWN = { album: 'amunchi', member: 'mDj', created: 1 };
const MUNCHKIN_END = [{ member: 'mDj', product: 'munchkin', until: END }];
const BUNDLE_END = [{ member: 'mDj', product: 'munchkin', until: END }, { member: 'mDj', product: 'album', until: END }];
// 새 카드(카드 바꾸기로 등록한 것 — 지어낸 이름·가린 번호)
const NEW_CARD = [{ type: 'BillingKeyPaymentMethodCard', card: { publisher: 'MUNCHI', issuer: 'MUNCHI', brand: 'LOCAL', type: 'CREDIT', ownerType: 'PERSONAL', bin: '00000000', name: '달빛카드', number: '00000000****5678' } }];
const NEW_LABEL = '달빛카드 ****5678';

// 잠근 빌링키(setupBilling 과 같은 SUB_DATA_KEY — 함수가 풀어 씀) · 시험이 DB 의 잠근 글을 풀어 보기
const box = loadBilling(['sealText', 'openText']);
box.makeHandler({ db: fakeDb({}), env: (k) => ({ SUB_DATA_KEY })[k] });
// 켜진 구독 한 줄 + 그 빌링키(포트원 조회 답 — 결제하는 분 PAYER, 정기결제 LIVE 채널)
async function liveSub(id, member, now, more = {}, keyOver = {}) {
  const k = billingKey(keyOver);
  return {
    k, row: {
      id, member, plan: 'munchkin', months: 1, amount: 3000, album: null, state: 'active', billing_key: await box.sealText(k.billingKey), key_hash: sha(k.billingKey), key_gone: false,
      issue_id: 'mk-i' + id.slice(1).padEnd(11, '0').slice(0, 11), card_label: '먼치카드 ****1234', customer: null, channel: 'LIVE', test_only: false, cycle: 1, next_at: now, tries: 0,
      lock_at: null, notice_at: null, last_error: '', agreed_at: now - 40 * DAY, agreed_ver: 'sub-1', created: now - 40 * DAY, canceled: null, ...more
    }
  };
}
const NO_KEY = { billing_key: null, key_hash: null, key_gone: true, channel: null, card_label: '' };
// subs: [[id, member, 칸 덮기?, 빌링키 덮기?]] — 빌링키는 가짜 포트원에 넣는다
async function prep(now, { subs = [], ...opts } = {}) {
  const made = await Promise.all(subs.map(([id, member, more, keyOver]) => liveSub(id, member, now, more, keyOver)));
  const s = setup({ now, card: SUB_LIVE, subs: made.map((x) => x.row), ...opts });
  for (const x of made) if (x.row.key_gone === false) s.net.keys[x.k.billingKey] = x.k;
  return { s, keys: made.map((x) => x.k) };
}
// 카드 등록 창이 만든 것처럼 가짜 포트원에 새 빌링키를 둔다 — 기본은 그 issueId · 회원 번호 · 결제하는 분 PAYER · 새 카드
function keyFor(s, issueId, member, over = {}) {
  const k = billingKey({ issueId, customer: { id: member, name: PAYER.name, phoneNumber: PAYER.phone, email: PAYER.email }, methods: NEW_CARD, ...over });
  s.net.keys[k.billingKey] = k;
  return k;
}
const subOf = (s, id) => s.T.bj_subs.find((x) => x.id === id);
const subOrders = (s, id) => s.T.bj_orders.filter((o) => o.sub === id);
const posts = (s) => s.net.calls.filter((c) => c.method === 'POST' && c.url.endsWith('/billing-key'));
const deletes = (s) => s.net.calls.filter((c) => c.method === 'DELETE');
const keyUrl = (k) => `https://api.portone.io/billing-keys/${encodeURIComponent(k.billingKey)}`;
const run = async (s) => ok(await s.renew());
const price = (s, prices) => { s.T.bj_settings.find((x) => x.key === 'billing').value = { ...BILLING, prices: { ...BILLING.prices, ...prices } }; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// 답·알림·기록 어디에도 빌링키·결제하는 분이 없음 + 답에 비밀 칸 이름·잠근 글 없음
function noSecrets(s, keys, more = []) {
  assertNoSecrets(s, [...keys.map((k) => k.billingKey), PAYER.name, PAYER.phone, PAYER.email, RENEW_KEY, ...more]);
  const text = JSON.stringify(s.bodies);
  for (const word of ['billing_key', 'key_hash', '"customer"', 'v1.']) assert.ok(!text.includes(word), word);
}
const fail = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.body)); assert.equal(r.body.ok, false); if (error) assert.equal(r.body.error, error); };

// ================= 끄기 =================

test('끄기(시험 8): active → {ok, sub} canceled·canceled 지금·next_at 없음 · DELETE 한 번(그 키)·key_gone true·잠근 빌링키·결제하는 분 비움·잠금 풂 · 기간(ents·앨범 paid_until) 그대로 · 결제할 때가 와도 POST 0번 · 두 번 눌러도 그대로', async () => {
  const NOW = K('2027-01-20T12:00');
  const { s, keys } = await prep(NOW, {
    subs: [['scancel00001', 'mDj', { plan: 'bundle', amount: 5000, album: 'amunchi', next_at: K('2027-01-28T10:00'), customer: 'v1.made-up-sealed-payer-0001' }]],
    ents: BUNDLE_END, albums: [ALBUM], owners: [OWN]
  });
  const r = ok(await s.call('mDj', 'sub-cancel', { id: 'scancel00001' }));
  assert.deepEqual(Object.keys(r).sort(), ['ok', 'sub']);
  assert.equal(r.sub.id, 'scancel00001');
  assert.equal(r.sub.state, 'canceled');
  assert.equal(r.sub.nextAt, null);
  assert.equal(r.sub.canceled, NOW);
  const sub = subOf(s, 'scancel00001');
  assert.equal(sub.state, 'canceled');
  assert.equal(sub.canceled, NOW);
  assert.equal(sub.next_at, null);
  assert.equal(sub.key_gone, true);
  assert.equal(sub.billing_key, null);
  assert.equal(sub.customer, null);
  assert.equal(sub.lock_at, null, '잠금 풂');
  assert.equal(sub.cycle, 1);
  assert.equal(deletes(s).length, 1);
  assert.equal(deletes(s)[0].url, keyUrl(keys[0]));
  assert.equal(s.net.keys[keys[0].billingKey].status, 'DELETED');
  assert.equal(posts(s).length, 0);
  // 남은 기간 그대로
  assert.equal(entOf(s, 'mDj', 'munchkin'), END);
  assert.equal(entOf(s, 'mDj', 'album'), END);
  assert.equal(s.T.bj_albums[0].paid_until, END);
  // 두 번 눌러도(이미 끈 구독) 그대로 답 — 포트원 다시 안 부름
  const again = ok(await s.call('mDj', 'sub-cancel', { id: 'scancel00001' }));
  assert.equal(again.sub.state, 'canceled');
  assert.equal(again.sub.canceled, NOW);
  assert.equal(deletes(s).length, 1);
  // 결제할 때가 와도 결제 없음 · ④ 도 지울 것 없음
  s.setNow(K('2027-01-28T10:00'));
  assert.deepEqual(await run(s), ZERO);
  assert.equal(posts(s).length, 0);
  assert.equal(deletes(s).length, 1);
  assert.equal(s.T.bj_orders.length, 0);
  assert.equal(entOf(s, 'mDj', 'munchkin'), END);
  noSecrets(s, keys);
});

test('끄기: failing·ready(카드 등록 전)도 끔 · 멈춘(stopped) 구독은 그대로 답 · 남은 결제 안 끝난 회차 신청은 건드리지 않고 포트원에 묻지도 않음', async () => {
  const NOW = K('2027-01-29T12:00');
  const { s, keys } = await prep(NOW, {
    subs: [['sfail0000001', 'mDj', { state: 'failing', tries: 1, next_at: K('2027-01-30T10:00'), last_error: 'card' }],
      ['sready000001', 'mKg', { state: 'ready', cycle: 0, next_at: null, ...NO_KEY }],
      ['sstop0000001', 'mEtc', { state: 'stopped', tries: 3, next_at: null, last_error: 'card', ...NO_KEY }]],
    orders: [{ id: 'opend0000001', member: 'mDj', nick: '밤톨', plan: 'munchkin', months: 1, amount: 3000, payer: '밤톨0000', created: NOW - 60000, pay: 'card', pay_id: 'mk-opend0000001', sub: 'sfail0000001', sub_cycle: 2 }],
    ents: MUNCHKIN_END
  });
  const f = ok(await s.call('mDj', 'sub-cancel', { id: 'sfail0000001' }));
  assert.equal(f.sub.state, 'canceled');
  assert.equal(subOf(s, 'sfail0000001').key_gone, true);
  assert.equal(deletes(s).length, 1);
  assert.equal(row(s, 'opend0000001').state, 'pending', '남은 회차 신청은 그대로(늦게 끝난 결제는 웹훅 — 과제 6)');
  assert.equal(s.net.calls.filter((c) => c.url.includes('/payments/')).length, 0, '포트원 결제 조회 없음');
  const rd = ok(await s.call('mKg', 'sub-cancel', { id: 'sready000001' }));
  assert.equal(rd.sub.state, 'canceled');
  assert.equal(subOf(s, 'sready000001').canceled, NOW);
  assert.equal(deletes(s).length, 1, '카드 등록이 없으면 지울 것 없음');
  const st = ok(await s.call('mEtc', 'sub-cancel', { id: 'sstop0000001' }));
  assert.equal(st.sub.state, 'stopped');
  assert.equal(subOf(s, 'sstop0000001').state, 'stopped');
  assert.equal(subOf(s, 'sstop0000001').canceled, null);
  assert.equal(deletes(s).length, 1);
  noSecrets(s, keys);
});

test('잠금 중 끄기(시험 8·RF3): lock_at 지금 − 1분 → 409 · 아무것도 안 바뀜 / 지금 − 16분 → 끔 / 예약 결제가 도는 동안 → 409 · 그 결제가 끝난 뒤 끄면 끔(그 회차 기간은 그대로)', async () => {
  const NOW = K('2027-01-28T10:00');
  const { s, keys } = await prep(NOW, { subs: [['slock0000001', 'mDj', { lock_at: NOW - 60000, next_at: K('2027-02-20T10:00') }]], ents: MUNCHKIN_END });
  fail(await s.call('mDj', 'sub-cancel', { id: 'slock0000001' }), 409, BUSY);
  let sub = subOf(s, 'slock0000001');
  assert.equal(sub.state, 'active');
  assert.equal(sub.lock_at, NOW - 60000, '남의 잠금은 그대로');
  assert.equal(sub.key_gone, false);
  assert.equal(deletes(s).length, 0);
  sub.lock_at = NOW - 16 * 60000;
  assert.equal(ok(await s.call('mDj', 'sub-cancel', { id: 'slock0000001' })).sub.state, 'canceled');
  sub = subOf(s, 'slock0000001');
  assert.equal(sub.lock_at, null);
  assert.equal(sub.key_gone, true);
  assert.equal(deletes(s).length, 1);
  noSecrets(s, keys);

  // 예약 결제가 도는 동안(잠금을 쥐고 포트원을 기다림)
  const t = await prep(NOW, { subs: [['sbusy0000001', 'mDj']], ents: MUNCHKIN_END });
  t.s.net.setDelay(20);
  const going = t.s.renew();
  await wait(5);
  assert.equal(subOf(t.s, 'sbusy0000001').lock_at, NOW, '예약 결제가 잠금을 쥠');
  fail(await t.s.call('mDj', 'sub-cancel', { id: 'sbusy0000001' }), 409, BUSY);
  const done = await going;
  t.s.net.setDelay(0);
  assert.deepEqual(done.body, { ...ZERO, charged: 1 });
  assert.equal(subOf(t.s, 'sbusy0000001').state, 'active');
  const after = ok(await t.s.call('mDj', 'sub-cancel', { id: 'sbusy0000001' }));
  assert.equal(after.sub.state, 'canceled');
  assert.equal(after.sub.cycle, 2);
  assert.equal(entOf(t.s, 'mDj', 'munchkin'), K('2027-03-02T00:00'), '낸 회차 기간은 그대로');
  assert.equal(posts(t.s).length, 1);
  assert.equal(deletes(t.s).length, 1);
  noSecrets(t.s, t.keys);
});

test('지우기 실패(RF3): DELETE 500 → 끄기는 됨(canceled)·key_gone false·잠근 빌링키 남음 · 다음 renew-run ④ → DELETE 다시·key_gone true·비움', async () => {
  const NOW = K('2027-01-20T12:00');
  const { s, keys } = await prep(NOW, { subs: [['sdrop0000001', 'mDj', { next_at: K('2027-01-28T10:00') }]], ents: MUNCHKIN_END });
  s.net.deleteWith(() => 500);
  const r = ok(await s.call('mDj', 'sub-cancel', { id: 'sdrop0000001' }));
  assert.equal(r.sub.state, 'canceled');
  let sub = subOf(s, 'sdrop0000001');
  assert.equal(sub.state, 'canceled');
  assert.equal(sub.key_gone, false);
  assert.ok(sub.billing_key, '지우지 못한 키는 ④ 가 다시 지우게 남김');
  assert.equal(sub.lock_at, null);
  assert.equal(deletes(s).length, 1);
  s.net.deleteWith(null);
  s.setNow(NOW + 10 * 60000);
  assert.deepEqual(await run(s), { ...ZERO, cleaned: 1 });
  assert.equal(deletes(s).length, 2);
  assert.equal(deletes(s)[1].url, keyUrl(keys[0]));
  sub = subOf(s, 'sdrop0000001');
  assert.equal(sub.key_gone, true);
  assert.equal(sub.billing_key, null);
  assert.equal(sub.customer, null);
  assert.equal(posts(s).length, 0);
  noSecrets(s, keys);
});

test('남의 구독: sub-cancel·sub-card 404 · 없는 번호 404 · 로그인 안 함 401 · 아무것도 안 바뀜', async () => {
  const NOW = K('2027-01-20T12:00');
  const { s, keys } = await prep(NOW, { subs: [['smine0000001', 'mDj', { next_at: K('2027-01-28T10:00') }]], ents: MUNCHKIN_END });
  const before = structuredClone(subOf(s, 'smine0000001'));
  fail(await s.call('mEtc', 'sub-cancel', { id: 'smine0000001' }), 404, NOT_FOUND);
  fail(await s.call('mEtc', 'sub-card', { id: 'smine0000001' }), 404, NOT_FOUND);
  fail(await s.call('mDj', 'sub-cancel', { id: 'snone0000001' }), 404, NOT_FOUND);
  fail(await s.call('mDj', 'sub-card', { id: '' }), 404, NOT_FOUND);
  assert.equal((await s.call(null, 'sub-cancel', { id: 'smine0000001' })).status, 401);
  assert.equal((await s.call(null, 'sub-card', { id: 'smine0000001' })).status, 401);
  assert.deepEqual(subOf(s, 'smine0000001'), before);
  assert.equal(s.net.calls.length, 0);
  noSecrets(s, keys);
});

// ================= 카드 바꾸기 =================

test('카드 바꾸기(3-5): sub-card → {ok, sub, issue}(sub-start 와 같은 모양 · displayAmount = 회차 금액 · 새 issueId 앞과 다름) → 새 키 sub-key → key_hash·card_label·잠근 빌링키 새 값 · 옛 키 DELETE 한 번 · 결제 0번 · 다음 결제일 그대로', async () => {
  const NOW = K('2027-02-10T12:00');
  const { s, keys } = await prep(NOW, { subs: [['sswap0000001', 'mDj', { cycle: 2, next_at: K('2027-02-27T10:00') }]], ents: [{ member: 'mDj', product: 'munchkin', until: K('2027-03-02T00:00') }] });
  const old = keys[0];
  const oldIssue = subOf(s, 'sswap0000001').issue_id;
  const a = ok(await s.call('mDj', 'sub-card', { id: 'sswap0000001' }));
  assert.deepEqual(Object.keys(a).sort(), ['issue', 'ok', 'sub']);
  assert.match(a.issue.issueId, /^mk-i[a-z0-9]{11}$/);
  assert.notEqual(a.issue.issueId, oldIssue);
  assert.deepEqual(a.issue, { storeId: STORE, channelKey: BILL_CHANNEL, billingKeyMethod: 'CARD', issueId: a.issue.issueId, issueName: '먼치킨 PLUS (봇) 이용권 1개월 자동 갱신', displayAmount: 3000,
    currency: 'KRW', redirectUrl: 'https://xn--s22bu18a0ub.com/album/?sub=sswap0000001', offerPeriod: { interval: '1m' }, customerId: 'mDj' });
  assert.equal(a.sub.id, 'sswap0000001');
  assert.equal(a.sub.state, 'active');
  assert.equal(subOf(s, 'sswap0000001').issue_id, a.issue.issueId);
  // 다시 누르면 또 새 번호(앞과 다름) · 돌아올 주소는 허용 목록만(떼는 칸 제거) · displayAmount = min(동의한 금액, 지금 가격)
  price(s, { munchkin: 2500 });
  const b = ok(await s.call('mDj', 'sub-card', { id: 'sswap0000001', returnUrl: 'https://www.xn--s22bu18a0ub.com/album/?pay=oold&billingKey=x' }));
  assert.notEqual(b.issue.issueId, a.issue.issueId);
  assert.equal(b.issue.displayAmount, 2500);
  assert.equal(b.issue.redirectUrl, 'https://www.xn--s22bu18a0ub.com/album/?sub=sswap0000001');
  price(s, { munchkin: 4000 });
  const c = ok(await s.call('mDj', 'sub-card', { id: 'sswap0000001', returnUrl: 'https://evil.example.com/' }));
  assert.equal(c.issue.displayAmount, 3000, '가격을 올려도 동의한 금액');
  assert.equal(c.issue.redirectUrl, 'https://xn--s22bu18a0ub.com/album/?sub=sswap0000001');
  price(s, { munchkin: 3000 });
  assert.equal(s.net.calls.length, 0, 'sub-card 는 포트원을 안 부름');
  assert.equal(subOf(s, 'sswap0000001').key_hash, sha(old.billingKey), 'sub-card 만으로는 키가 안 바뀜');
  // 앞 번호(a)로 만든 카드 등록은 거절 — 이 구독의 지금 번호(c)가 아님
  const stale = keyFor(s, a.issue.issueId, 'mDj');
  fail(await s.call('mDj', 'sub-key', { id: 'sswap0000001', billingKey: stale.billingKey }), 400, KEY_BAD);
  assert.equal(deletes(s).length, 0);
  // 지금 번호로 만든 새 카드
  const k = keyFor(s, c.issue.issueId, 'mDj');
  const r = ok(await s.call('mDj', 'sub-key', { id: 'sswap0000001', billingKey: k.billingKey }));
  assert.equal(r.state, 'active');
  assert.equal(r.sub.cardLabel, NEW_LABEL);
  assert.equal(r.sub.state, 'active');
  assert.equal(r.sub.nextAt, K('2027-02-27T10:00'));
  assert.equal(r.order, undefined, '결제 없음');
  const sub = subOf(s, 'sswap0000001');
  assert.equal(sub.key_hash, sha(k.billingKey));
  assert.equal(sub.card_label, NEW_LABEL);
  assert.equal(await box.openText(sub.billing_key), k.billingKey);
  assert.equal(sub.key_gone, false);
  assert.equal(sub.channel, 'LIVE');
  assert.equal(sub.state, 'active');
  assert.equal(sub.next_at, K('2027-02-27T10:00'));
  assert.equal(sub.cycle, 2);
  assert.equal(sub.lock_at, null);
  assert.equal(deletes(s).length, 1);
  assert.equal(deletes(s)[0].url, keyUrl(old));
  assert.equal(s.net.keys[old.billingKey].status, 'DELETED');
  assert.equal(s.net.keys[k.billingKey].status, 'ISSUED');
  assert.equal(posts(s).length, 0);
  assert.equal(s.T.bj_orders.length, 0);
  // 다음 결제 때는 새 키로
  s.setNow(K('2027-02-27T10:00'));
  assert.deepEqual(await run(s), { ...ZERO, charged: 1 });
  assert.equal(posts(s).length, 1);
  assert.equal(posts(s)[0].body.billingKey, k.billingKey);
  assert.equal(deletes(s).length, 1);
  noSecrets(s, [old, k, stale]);
});

test('카드 바꾸기 — 실패 중(failing) + 새 카드(3-5 "바로 한 번 결제"): 잠금을 먼저 풀고 그 자리에서 POST 한 번(새 키) → 성공이면 active·tries 0·까닭 비움·회차 +1·다음 결제 2/27 · 옛 키 DELETE 한 번 · 바로 뒤 예약 작업은 결제 0', async () => {
  const NOW = K('2027-01-28T15:00');
  const { s, keys } = await prep(NOW, { subs: [['sfailswap001', 'mDj', { state: 'failing', tries: 1, next_at: K('2027-01-29T10:00'), last_error: 'card' }]], ents: MUNCHKIN_END });
  const old = keys[0];
  s.net.chargeWith(({ key }) => (key.billingKey === old.billingKey ? 'FAILED' : 'PAID'));
  const a = ok(await s.call('mDj', 'sub-card', { id: 'sfailswap001' }));
  assert.equal(a.sub.state, 'failing');
  const k = keyFor(s, a.issue.issueId, 'mDj');
  const r = ok(await s.call('mDj', 'sub-key', { id: 'sfailswap001', billingKey: k.billingKey }));
  assert.equal(r.state, 'active');
  assert.equal(r.sub.state, 'active');
  assert.equal(r.sub.tries, 0);
  assert.equal(r.sub.lastError, '');
  assert.equal(r.sub.cycle, 2);
  assert.equal(r.sub.nextAt, K('2027-02-27T10:00'));
  assert.equal(r.order.state, 'paid');
  assert.equal(r.order.subCycle, 2);
  assert.equal(r.order.amount, 3000);
  assert.equal(posts(s).length, 1);
  assert.equal(posts(s)[0].body.billingKey, k.billingKey, '새 키로 결제');
  assert.deepEqual(posts(s)[0].body.customer, { id: 'mDj', name: { full: PAYER.name }, phoneNumber: PAYER.phone, email: PAYER.email });
  assert.equal(deletes(s).length, 1);
  assert.equal(deletes(s)[0].url, keyUrl(old));
  assert.ok(s.net.calls.indexOf(deletes(s)[0]) < s.net.calls.indexOf(posts(s)[0]), '옛 키를 지운 뒤 결제');
  const sub = subOf(s, 'sfailswap001');
  assert.equal(sub.state, 'active');
  assert.equal(sub.tries, 0);
  assert.equal(sub.last_error, '');
  assert.equal(sub.cycle, 2);
  assert.equal(sub.next_at, K('2027-02-27T10:00'));
  assert.equal(sub.lock_at, null);
  assert.equal(sub.key_hash, sha(k.billingKey));
  assert.equal(entOf(s, 'mDj', 'munchkin'), K('2027-03-02T00:00'));
  assert.equal(subOrders(s, 'sfailswap001').length, 1);
  assert.equal(s.net.hooks.filter((t) => t.startsWith('🔁 자동 결제 3,000원')).length, 1);
  // 원래 다시 할 때(1/29 10:00)·바로 뒤 차례 모두 결제 없음
  assert.deepEqual(await run(s), ZERO);
  s.setNow(K('2027-01-29T10:00'));
  assert.deepEqual(await run(s), ZERO);
  assert.equal(posts(s).length, 1);
  noSecrets(s, [old, k]);
});

test('카드 바꾸기 — 실패 중 + 새 카드도 거절 → state failed · failing·tries 2·다음 날 10시 · 옛 키는 지움 · 결제하는 분은 화면 값(조회 답에 없을 때 그 한 번만 — 저장 안 함)', async () => {
  const NOW = K('2027-01-28T15:00');
  const { s, keys } = await prep(NOW, { subs: [['sfailtwo0001', 'mDj', { state: 'failing', tries: 1, next_at: K('2027-01-29T10:00'), last_error: 'card' }]], ents: MUNCHKIN_END });
  s.net.chargeWith(() => 'FAILED');
  const a = ok(await s.call('mDj', 'sub-card', { id: 'sfailtwo0001' }));
  const given = { fullName: '화면결제자', phoneNumber: '01099990000', email: 'screen-payer@example.com' };
  const k = keyFor(s, a.issue.issueId, 'mDj', { customer: { id: 'mDj' } });
  const r = ok(await s.call('mDj', 'sub-key', { id: 'sfailtwo0001', billingKey: k.billingKey, customer: given }));
  assert.equal(r.state, 'failed');
  assert.equal(typeof r.message, 'string');
  assert.ok(r.message.length > 0);
  assert.equal(r.sub.state, 'failing');
  assert.equal(r.sub.tries, 2);
  assert.equal(r.sub.nextAt, K('2027-01-29T10:00'));
  assert.equal(posts(s).length, 1);
  assert.equal(posts(s)[0].body.billingKey, k.billingKey);
  assert.deepEqual(posts(s)[0].body.customer, { id: 'mDj', name: { full: given.fullName }, phoneNumber: given.phoneNumber, email: given.email });
  assert.equal(deletes(s).length, 1);
  const sub = subOf(s, 'sfailtwo0001');
  assert.equal(sub.state, 'failing');
  assert.equal(sub.tries, 2);
  assert.equal(sub.last_error, 'card');
  assert.equal(sub.cycle, 1);
  assert.equal(sub.key_hash, sha(k.billingKey), '새 키는 그대로 저장(내일 다시 이 카드로)');
  assert.equal(sub.customer, null, '화면 값은 저장 안 함');
  assert.equal(sub.lock_at, null);
  assert.equal(entOf(s, 'mDj', 'munchkin'), END);
  noSecrets(s, [...keys, k], [given.fullName, given.phoneNumber, given.email]);
});

test('카드 바꾸기 — 예약 작업과 겹침(M1): 실패 중·결제할 때인 구독에 sub-key 교체와 renew-run 이 동시에 → 결제 POST 한 번 · 회차 +1 한 번', async () => {
  for (const delay of [0, 5, 20]) {
    const NOW = K('2027-01-29T10:00');
    const { s, keys } = await prep(NOW, { subs: [['sracesw00001', 'mDj', { state: 'failing', tries: 1, next_at: NOW, last_error: 'card' }]], ents: MUNCHKIN_END });
    const a = ok(await s.call('mDj', 'sub-card', { id: 'sracesw00001' }));
    const k = keyFor(s, a.issue.issueId, 'mDj');
    s.net.setDelay(delay);
    const swap = s.call('mDj', 'sub-key', { id: 'sracesw00001', billingKey: k.billingKey });
    s.setNow(NOW + 1000);   // 예약 작업은 다른 시각(다른 잠금 값)
    const [sw, rn] = await Promise.all([swap, s.renew()]);
    s.net.setDelay(0);
    assert.equal(rn.status, 200, String(delay));
    assert.ok([200, 409].includes(sw.status), `${delay}: ${JSON.stringify(sw.body)}`);
    if (sw.status === 409) assert.equal(sw.body.error, LOCKED);
    else {
      assert.ok(['active', 'pending'].includes(sw.body.state), JSON.stringify(sw.body));
      if (sw.body.state === 'pending') assert.equal(sw.body.message, PAY_WAIT, '예약 작업이 먼저 잡음 — 그쪽이 결제');
    }
    assert.equal(posts(s).length, 1, `${delay}: 결제는 한 번`);
    const sub = subOf(s, 'sracesw00001');
    assert.equal(sub.cycle, 2, String(delay));
    assert.equal(sub.state, 'active');
    assert.equal(sub.lock_at, null);
    assert.equal(subOrders(s, 'sracesw00001').filter((o) => o.state === 'paid').length, 1);
    assert.equal(entOf(s, 'mDj', 'munchkin'), K('2027-03-02T00:00'));
    // 한 번 더 돌려도 그대로
    s.setNow(NOW + 10 * 60000);
    assert.deepEqual(await run(s), ZERO);
    assert.equal(posts(s).length, 1);
    noSecrets(s, [...keys, k]);
  }
});

test('카드 바꾸기 — 같은 키를 다시 보냄(옛 키 = 새 키) → 지우지 않음 · 다른 구독이 쥔 키 → 409 · 옛 키 지우기 실패(500)여도 바꾸기는 됨', async () => {
  const NOW = K('2027-02-10T12:00');
  const { s, keys } = await prep(NOW, {
    // 조회 답에 이 구독의 issueId·회원 번호(없으면 400 — 전체 검토 고침 2) · 다른 구독이 쥔 키도 포트원 답은 내 것이라 해도 DB 유일 색인이 막음(409)
    subs: [['ssame0000001', 'mDj', { next_at: K('2027-02-27T10:00') }, { issueId: 'mk-isame0000001', customer: { id: 'mDj', name: PAYER.name, phoneNumber: PAYER.phone, email: PAYER.email } }],
      ['sother000001', 'mKg', { next_at: K('2027-02-27T10:00') }, { issueId: 'mk-isame0000001', customer: { id: 'mDj', name: PAYER.name, phoneNumber: PAYER.phone, email: PAYER.email } }]],
    ents: [{ member: 'mDj', product: 'munchkin', until: K('2027-03-02T00:00') }]
  });
  const [mine, other] = keys;
  // 지금 쥔 키 그대로(조회 답의 issueId 가 이 구독 것)
  const same = ok(await s.call('mDj', 'sub-key', { id: 'ssame0000001', billingKey: mine.billingKey }));
  assert.equal(same.state, 'active');
  assert.equal(deletes(s).length, 0, '자기 줄이 쥔 키는 안 지움');
  assert.equal(s.net.keys[mine.billingKey].status, 'ISSUED');
  assert.equal(subOf(s, 'ssame0000001').key_hash, sha(mine.billingKey));
  assert.equal(subOf(s, 'ssame0000001').key_gone, false);
  // 다른 구독(sother000001)이 쥔 키
  const used = await s.call('mDj', 'sub-key', { id: 'ssame0000001', billingKey: other.billingKey });
  fail(used, 409, USED);
  assert.equal(deletes(s).length, 0);
  assert.equal(subOf(s, 'ssame0000001').key_hash, sha(mine.billingKey));
  assert.equal(subOf(s, 'sother000001').key_hash, sha(other.billingKey));
  assert.equal(subOf(s, 'ssame0000001').lock_at, null);
  // 옛 키 지우기 실패
  const a = ok(await s.call('mDj', 'sub-card', { id: 'ssame0000001' }));
  const k = keyFor(s, a.issue.issueId, 'mDj');
  s.net.deleteWith(() => 500);
  const r = ok(await s.call('mDj', 'sub-key', { id: 'ssame0000001', billingKey: k.billingKey }));
  s.net.deleteWith(null);
  assert.equal(r.state, 'active');
  assert.equal(subOf(s, 'ssame0000001').key_hash, sha(k.billingKey));
  assert.equal(deletes(s).length, 1);
  assert.equal(deletes(s)[0].url, keyUrl(mine));
  assert.ok(s.logs.some((l) => l.includes('portone delete-key 500')));
  noSecrets(s, [mine, other, k]);
});

test('카드 바꾸기 거절: 카드 등록 전(ready) 409 · 끈·멈춘 구독 409 · 11번째 429(bjsc: 1시간 10번) · 끈 구독에 늦게 온 새 키는 지우고 409', async () => {
  const NOW = K('2027-02-10T12:00');
  const { s, keys } = await prep(NOW, {
    subs: [['sready000001', 'mDj', { state: 'ready', cycle: 0, next_at: null, ...NO_KEY }], ['sended000001', 'mKg', { state: 'canceled', canceled: NOW - DAY, next_at: null, ...NO_KEY }],
      ['sstopc000001', 'mEtc', { state: 'stopped', next_at: null, ...NO_KEY }], ['slive0000001', 'mOp', { test_only: true, next_at: K('2027-02-27T10:00') }]]
  });
  fail(await s.call('mDj', 'sub-card', { id: 'sready000001' }), 409, CHECKING);
  fail(await s.call('mKg', 'sub-card', { id: 'sended000001' }), 409, ENDED);
  fail(await s.call('mEtc', 'sub-card', { id: 'sstopc000001' }), 409, ENDED);
  assert.equal(subOf(s, 'sready000001').issue_id, 'mk-iready000001');
  // 카드 창을 연 채 끔 → 늦게 온 새 키는 지움(과제 3 길 그대로)
  const a = ok(await s.call('mOp', 'sub-card', { id: 'slive0000001' }));
  ok(await s.call('mOp', 'sub-cancel', { id: 'slive0000001' }));
  assert.equal(deletes(s).length, 1);
  const late = keyFor(s, a.issue.issueId, 'mOp');
  fail(await s.call('mOp', 'sub-key', { id: 'slive0000001', billingKey: late.billingKey }), 409, ENDED);
  assert.equal(deletes(s).length, 2);
  assert.equal(deletes(s)[1].url, keyUrl(late));
  // 1시간 10번
  const t = await prep(NOW, { subs: [['srate0000001', 'mDj', { next_at: K('2027-02-27T10:00') }]] });
  for (let i = 0; i < 10; i++) ok(await t.s.call('mDj', 'sub-card', { id: 'srate0000001' }));
  fail(await t.s.call('mDj', 'sub-card', { id: 'srate0000001' }), 429);
  assert.equal(t.s.db.hits.get('bjsc:mDj'), 11);
  noSecrets(s, [...keys, late]);
  noSecrets(t.s, t.keys);
});

// ================= 운영자 =================

test('운영자: ops-subs counts {on:3, failing:1, today:1, tomorrow:1}(1/27 12:00 — next 1/27 10:00·1/28 10:00·failing 1/30 10:00) · 목록 next_at 오름차순 · 비밀 칸 없음 · 밤톨 403 · ops-sub-cancel → canceled·DELETE · ops-sub-now 테스트 구독 → next_at 지금 / 진짜 구독 400', async () => {
  const NOW = K('2027-01-27T12:00');
  const { s, keys } = await prep(NOW, {
    subs: [['sopsnext0001', 'mKg', { plan: 'bundle', months: 12, amount: 50000, next_at: K('2027-01-28T10:00') }],
      // 테스트 구독은 TEST 채널로 저장·등록(어긋나면 결제 전에 멈춤 — 전체 검토 고침 1)
      ['sopsfail0001', 'mEtc', { state: 'failing', tries: 1, next_at: K('2027-01-30T10:00'), last_error: 'card', test_only: true, channel: 'TEST' }, { channels: [{ ...BILL_TEST_CHANNEL }] }],
      ['sopsday00001', 'mDj', { next_at: K('2027-01-27T10:00') }],
      ['sopsoff00001', 'mDj', { state: 'canceled', canceled: NOW - DAY, next_at: null, ...NO_KEY }],
      ['sopsstop0001', 'mKg', { state: 'stopped', next_at: null, ...NO_KEY }],
      ['sopsready001', 'mOp', { state: 'ready', cycle: 0, next_at: null, ...NO_KEY }]]
  });
  // 운영자만
  for (const [action, body] of [['ops-subs', {}], ['ops-sub-cancel', { id: 'sopsnext0001' }], ['ops-sub-now', { id: 'sopsfail0001' }]]) fail(await s.call('mDj', action, body), 403, OPS_ONLY);
  assert.equal(subOf(s, 'sopsnext0001').state, 'active');
  assert.equal(subOf(s, 'sopsfail0001').next_at, K('2027-01-30T10:00'));
  const r = ok(await s.call('mOp', 'ops-subs'));
  assert.deepEqual(Object.keys(r).sort(), ['counts', 'ok', 'subs']);
  assert.deepEqual(r.counts, { on: 3, failing: 1, today: 1, tomorrow: 1, late: 1 });   // late: 1/27 10:00 이 15분 넘게 지남(전체 검토 고침 6)
  assert.deepEqual(r.subs, [
    { id: 'sopsday00001', nick: '밤톨', plan: 'munchkin', months: 1, charge: 3000, state: 'active', nextAt: K('2027-01-27T10:00'), tries: 0, testOnly: false, cardLabel: '먼치카드 ****1234', cycle: 1 },
    { id: 'sopsnext0001', nick: '심사', plan: 'bundle', months: 12, charge: 50000, state: 'active', nextAt: K('2027-01-28T10:00'), tries: 0, testOnly: false, cardLabel: '먼치카드 ****1234', cycle: 1 },
    { id: 'sopsfail0001', nick: '달무리', plan: 'munchkin', months: 1, charge: 3000, state: 'failing', nextAt: K('2027-01-30T10:00'), tries: 1, testOnly: true, cardLabel: '먼치카드 ****1234', cycle: 1 }
  ]);
  assert.equal(s.net.calls.length, 0);
  // 운영자가 대신 끄기
  const c = ok(await s.call('mOp', 'ops-sub-cancel', { id: 'sopsnext0001' }));
  assert.deepEqual(Object.keys(c).sort(), ['ok', 'sub']);
  assert.equal(c.sub.state, 'canceled');
  assert.equal(c.sub.nextAt, null);
  assert.equal(subOf(s, 'sopsnext0001').state, 'canceled');
  assert.equal(subOf(s, 'sopsnext0001').key_gone, true);
  assert.equal(deletes(s).length, 1);
  assert.equal(deletes(s)[0].url, keyUrl(keys[0]));
  fail(await s.call('mOp', 'ops-sub-cancel', { id: 'snone0000001' }), 404, NOT_FOUND);
  assert.deepEqual(ok(await s.call('mOp', 'ops-subs')).counts, { on: 2, failing: 1, today: 1, tomorrow: 0, late: 1 });
  // 다음 결제를 지금으로(테스트 구독만 — failing 은 그대로 failing)
  const n = ok(await s.call('mOp', 'ops-sub-now', { id: 'sopsfail0001' }));
  assert.deepEqual(Object.keys(n).sort(), ['ok', 'sub']);
  assert.equal(n.sub.nextAt, NOW);
  assert.equal(n.sub.state, 'failing');
  assert.equal(n.sub.tries, 1);
  assert.equal(subOf(s, 'sopsfail0001').next_at, NOW);
  assert.equal(subOf(s, 'sopsfail0001').state, 'failing');
  fail(await s.call('mOp', 'ops-sub-now', { id: 'sopsday00001' }), 400, ONLY_TEST);
  assert.equal(subOf(s, 'sopsday00001').next_at, K('2027-01-27T10:00'));
  fail(await s.call('mOp', 'ops-sub-now', { id: 'snone0000001' }), 404, NOT_FOUND);
  // 끈 테스트 구독 · 결제 중(잠금)인 테스트 구독은 409
  subOf(s, 'sopsoff00001').test_only = true;
  fail(await s.call('mOp', 'ops-sub-now', { id: 'sopsoff00001' }), 409);
  assert.equal(subOf(s, 'sopsoff00001').next_at, null);
  subOf(s, 'sopsfail0001').lock_at = NOW - 60000;
  subOf(s, 'sopsfail0001').next_at = K('2027-01-30T10:00');
  fail(await s.call('mOp', 'ops-sub-now', { id: 'sopsfail0001' }), 409, BUSY);
  assert.equal(subOf(s, 'sopsfail0001').next_at, K('2027-01-30T10:00'));
  subOf(s, 'sopsfail0001').lock_at = null;
  ok(await s.call('mOp', 'ops-sub-now', { id: 'sopsfail0001' }));
  // 그 뒤 예약 작업 → 테스트 결제 한 바퀴(이용권 없음)
  const done = await run(s);
  assert.equal(done.charged, 2);
  const fs = subOf(s, 'sopsfail0001');
  assert.equal(fs.state, 'active');
  assert.equal(fs.tries, 0);
  assert.equal(fs.cycle, 2);
  assert.equal(subOrders(s, 'sopsfail0001')[0].state, 'test');
  assert.equal(entOf(s, 'mEtc', 'munchkin'), undefined, '테스트 결제는 이용권 없음');
  noSecrets(s, keys);
});

test('운영자 ops-subs 오늘·내일은 한국 날짜(1/27 23:30 — UTC 로는 1/28 0시도 같은 날) · 목록 200개', async () => {
  const NOW = K('2027-01-27T23:30');
  const { s, keys } = await prep(NOW, {
    subs: [['sday00000001', 'mDj', { next_at: K('2027-01-27T00:00') }], ['stmr00000001', 'mKg', { next_at: K('2027-01-28T00:00') }],
      ['stmr00000002', 'mEtc', { state: 'failing', tries: 1, next_at: K('2027-01-28T23:59') }], ['slater000001', 'mOp', { next_at: K('2027-01-29T00:00') }]]
  });
  assert.deepEqual(ok(await s.call('mOp', 'ops-subs')).counts, { on: 4, failing: 1, today: 1, tomorrow: 2, late: 1 });
  // 200개 넘게 켜져 있으면 목록은 200개 · 셈은 전부
  const many = Array.from({ length: 205 }, (_, i) => ({ id: 'mM' + String(i).padStart(3, '0'), login_id: 'many' + i, nickname: '밤톨' + i, verified: false, state: 'active', is_admin: false, role: 'dj' }));
  const big = setup({ now: NOW, card: SUB_LIVE, members: [{ id: 'mOp', login_id: 'opsmunchi', nickname: '운영', verified: false, state: 'active', is_admin: true, role: 'dj' }, ...many],
    subs: many.map((m, i) => ({ id: 's' + String(i).padStart(11, '0'), member: m.id, plan: 'munchkin', months: 1, amount: 3000, state: 'active', next_at: NOW + (205 - i) * 60000, created: 1, ...NO_KEY })) });
  const b = ok(await big.call('mOp', 'ops-subs'));
  assert.equal(b.subs.length, 200);
  assert.equal(b.counts.on, 205);
  assert.equal(b.subs[0].id, 's00000000204', 'next_at 이 가장 이른 것부터');
  assert.ok(b.subs.every((x, i, a) => i === 0 || a[i - 1].nextAt <= x.nextAt));
  noSecrets(s, keys);
});
