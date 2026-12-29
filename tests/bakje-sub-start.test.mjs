// 함수 bakje-billing v7 자동 갱신 켜기(과제 3) 시험: node --test tests/bakje-sub-start.test.mjs
// sub-quote(값 보기) · sub-start(동의·구독 ready 먼저·첫 회차 신청·카드 등록 창 값) · sub-key(빌링키 확인·잠가 저장·첫 결제·P3·답 끊김·늦게 온 키)
//  · finishCard 자동 결제 알림·같은 회차 두 번째 성공(twiceSub) · subPaid · RETURN_DROP · 비밀 안 샘.
// 기준: 기획/정기결제-20261123/계획.md Task 3 · 설계안.md 3·6장 + "사용자 결정 (11/23)" · 사전 점검 H2·M2·M4·S1·S2 · Review Focus RF1·RF2.
// 이름·키·카드·결제자는 모두 지어낸 시험 값이에요(진짜 비밀 값 아님).
import test from 'node:test';
import assert from 'node:assert/strict';
import nodeCrypto from 'node:crypto';
import {
  loadBilling, setupBilling as setup, billingKey, payment, ok, row, entOf, sha, assertNoSecrets, STORE, SECRET, BILL_CHANNEL, BILL_LIVE_CHANNEL, BILL_TEST_CHANNEL,
  SUB_CARD, SUB_LIVE, BILLING, PAYER, DAY, AFTER_JAN
} from './helpers/billing-fakes.mjs';

const K = (s) => Date.parse(s + ':00+09:00');   // 'YYYY-MM-DDTHH:mm' 한국 시각
const NOW = K('2026-11-30T12:00');               // 1/1 전(설계안 4장 보기의 날)
const ALBUM = { id: 'amunchi', name: '먼치 추억앨범', state: 'active', paid_until: null };
const OWN = { album: 'amunchi', member: 'mDj', created: 1 };
const AGREE = { agree: true, agreeVer: 'sub-3' };
const P3 = '카드 결제가 되지 않았어요. 다른 카드로 다시 켜 주세요.';
const KEY_BAD = '카드 등록을 확인하지 못했어요. 다시 등록해 주세요.';
const ENDED = '이미 끝난 정기결제예요. 새로 켜 주세요.';
const CHECKING = '앞에서 시작한 정기결제의 결제를 확인하고 있어요. 잠시 뒤 다시 해 주세요.';
const PAY_WAIT = '결제를 확인하고 있어요. 잠시 뒤 내 정보 › 이용권에서 확인해 주세요.';
const SUB_ON = '정기결제가 이미 켜져 있어요. 내 정보 › 이용권에서 바꿀 수 있어요.';
const NO_PERIOD = '지금 쓰는 이용권이 없어요. 결제하면서 켜 주세요.';
const NOT_READY = '이 이용권은 아직 준비 중이에요.';
const LOCKED = '처리하고 있어요. 잠시 뒤 다시 해 주세요.';
const USED = '이미 다른 정기결제에 쓰인 카드 등록이에요.';

const start = (s, who, body) => s.call(who, 'sub-start', { ...AGREE, start: 'pay', ...body });
const subOf = (s, id) => s.T.bj_subs.find((x) => x.id === id);
const subOrders = (s, id) => s.T.bj_orders.filter((o) => o.sub === id);
const posts = (s) => s.net.calls.filter((c) => c.method === 'POST' && c.url.endsWith('/billing-key'));
const deletes = (s) => s.net.calls.filter((c) => c.method === 'DELETE');
const keyGets = (s) => s.net.calls.filter((c) => c.method === 'GET' && c.url.includes('/billing-keys/'));
// 카드 등록 창이 만든 것처럼 가짜 포트원에 빌링키를 둔다 — 기본은 이 구독의 issueId · 회원 번호 · 결제하는 분 PAYER(닉네임과 다른 지어낸 이름 — S2)
function keyFor(s, issue, member, over = {}) {
  const k = billingKey({ issueId: issue.issueId, customer: { id: member, name: PAYER.name, phoneNumber: PAYER.phone, email: PAYER.email }, ...over });
  s.net.keys[k.billingKey] = k;
  return k;
}
// 켜기 한 번: sub-start → (카드 등록 창) → sub-key
async function turnOn(s, who, body, { key = {}, customer } = {}) {
  const r = ok(await start(s, who, body));
  const k = keyFor(s, r.issue, who, key);
  const res = await s.call(who, 'sub-key', { id: r.sub.id, billingKey: k.billingKey, ...(customer ? { customer } : {}) });
  return { r, k, res };
}
const openerOf = (s) => { const m = loadBilling(['openText']); m.makeHandler({ db: s.db, env: (k) => s.env[k] }); return m.openText; };
const quietConsole = { log() {}, info() {}, warn() {}, error() {}, debug() {} };
// 운영자 가격 설정(bj_settings billing)을 그 자리에서 바꿈
const price = (s, prices) => { s.T.bj_settings.find((x) => x.key === 'billing').value = { ...BILLING, prices: { ...BILLING.prices, ...prices } }; };
// 운영자 앱 푸시 제목 엿보기: 운영자(mOp) 기기 하나를 넣고, 푸시 본문을 잠그기(AES-GCM) 직전의 글({title, …})을 모은다
//  (푸시 주소는 가짜 인터넷이 모르는 곳이라 보내기는 실패 — 함수는 기록만 남기고 넘어감)
async function pushTitles(s, fn) {
  const ecdh = nodeCrypto.createECDH('prime256v1');
  ecdh.generateKeys();
  s.T.bj_push_subs.push({ id: 'ptest0000001', member: 'mOp', endpoint: 'https://web.push.apple.com/test-endpoint', p256dh: ecdh.getPublicKey().toString('base64url'),
    auth: nodeCrypto.randomBytes(16).toString('base64url'), label: '시험 폰', created: 1 });
  const subtle = globalThis.crypto.subtle, orig = subtle.encrypt, seen = [];
  subtle.encrypt = function (alg, key, data) {
    try { const t = new TextDecoder().decode(data); if (t.startsWith('{"title"')) seen.push(JSON.parse(t.slice(0, -1)).title); } catch { /* 다른 글 */ }
    return orig.call(subtle, alg, key, data);
  };
  try { await fn(); } finally { subtle.encrypt = orig; }
  return seen;
}
// 미리 있는 구독 줄(지어낸 잠근 값)
const subSeed = (id, member, state, more = {}) => ({ id, member, plan: 'munchkin', months: 1, amount: 3000, album: null, state, billing_key: null, key_hash: null, key_gone: true,
  issue_id: 'mk-i' + id.slice(1, 12).padEnd(11, '0'), card_label: '', channel: null, test_only: false, cycle: 0, next_at: null, tries: 0, lock_at: null,
  agreed_at: NOW - 60000, agreed_ver: 'sub-1', created: NOW - 60000, ...more });
const orderSeed = (id, member, nick, more = {}) => ({ id, member, nick, plan: 'munchkin', months: 1, amount: 3000, payer: nick + '0000', created: NOW - 60000,
  pay: 'card', pay_id: 'mk-' + id, ...more });

// ================= sub-quote =================

test('sub-quote: 결제와 함께(pay) = 지금 값 · 결제 뒤 끝(quoteEnd) · 그 3일 전 10시 / 1년 / 자동 갱신만(key) = 지금 끝 · 3일 안이면 지금(soon) · 아무것도 안 바꿈', async () => {
  const s = setup({ now: NOW, card: SUB_LIVE });
  assert.deepEqual(ok(await s.call('mDj', 'sub-quote', { plan: 'bundle', months: 1, start: 'pay' })), { ok: true, amount: 5000, nextAt: K('2027-01-29T10:00'), from: K('2027-01-01T00:00'), end: K('2027-02-01T00:00'), soon: false });
  // 1년은 자동 갱신 없음(2026-12-09 KG이니시스 검수 "정기결제는 월 단위만") — 400 · 아무것도 안 바꿈
  const year = await s.call('mDj', 'sub-quote', { plan: 'bundle', months: 12, start: 'pay' });
  assert.equal(year.status, 400);
  assert.equal(year.body.error, '정기결제는 1개월 이용권에서만 할 수 있어요. 1년 이용권은 한 번만 결제해요.');
  assert.equal(s.T.bj_subs.length, 0);
  assert.equal(s.T.bj_orders.length, 0);
  assert.equal(s.net.calls.length, 0);
  assert.equal(s.db.hits.get('bjsq:mDj'), 2, '1시간 300번 열쇠 bjsq:');
  // 자동 갱신만: 먼치킨 기간이 지금 + 2일에 끝남 → 3일 전 10시가 이미 지남 → 지금(soon)
  const soon = setup({ now: AFTER_JAN, card: SUB_LIVE, ents: [{ member: 'mDj', product: 'munchkin', until: AFTER_JAN + 2 * DAY }] });
  assert.deepEqual(ok(await soon.call('mDj', 'sub-quote', { plan: 'munchkin', months: 1, start: 'key' })), { ok: true, amount: 3000, nextAt: AFTER_JAN, end: AFTER_JAN + 2 * DAY, soon: true });
  const later = setup({ now: AFTER_JAN, card: SUB_LIVE, ents: [{ member: 'mDj', product: 'munchkin', until: K('2027-02-15T00:00') }] });
  assert.deepEqual(ok(await later.call('mDj', 'sub-quote', { plan: 'munchkin', months: 1, start: 'key' })), { ok: true, amount: 3000, nextAt: K('2027-02-12T10:00'), end: K('2027-02-15T00:00'), soon: false });
});

test('sub-quote 거절: 더하기·모르는 이용권·기간 3·start 모름 400 · 준비 중 400 · key 인데 기간 없음 400(앨범은 가진 앨범이 있어야) · 로그인 안 함 401 · 300번 넘으면 429', async () => {
  const s = setup({ now: NOW, card: SUB_LIVE, ents: [{ member: 'mDj', product: 'album', until: K('2027-03-02T00:00') }] });
  for (const body of [{ plan: 'add-album', months: 1 }, { plan: 'add-munchkin', months: 0 }, { plan: 'gold', months: 1 }, { plan: 'bundle', months: 3 }, { plan: 'bundle', months: 1, start: 'later' }, { plan: 'bundle', months: 1, start: '' }]) {
    const r = await s.call('mDj', 'sub-quote', { start: 'pay', ...body });
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.body.ok, false);
  }
  const keyNone = await s.call('mDj', 'sub-quote', { plan: 'munchkin', months: 1, start: 'key' });
  assert.equal(keyNone.status, 400);
  assert.equal(keyNone.body.error, NO_PERIOD);
  // 앨범 이용권 줄은 있어도 가진 앨범이 없으면 자동 갱신만 켤 수 없음
  const albumNone = await s.call('mDj', 'sub-quote', { plan: 'album', months: 1, start: 'key' });
  assert.equal(albumNone.status, 400);
  assert.equal(albumNone.body.error, NO_PERIOD);
  const zero = setup({ now: NOW, card: SUB_LIVE, billing: { ...BILLING, prices: { ...BILLING.prices, bundle: 0 } } });
  const z = await zero.call('mDj', 'sub-quote', { plan: 'bundle', months: 1, start: 'pay' });
  assert.equal(z.status, 400);
  assert.equal(z.body.error, NOT_READY);
  assert.equal((await s.call(null, 'sub-quote', { plan: 'bundle', months: 1, start: 'pay' })).status, 401);
  s.db.hits.set('bjsq:mDj', 300);
  assert.equal((await s.call('mDj', 'sub-quote', { plan: 'bundle', months: 1, start: 'pay' })).status, 429);
});

test('sub-quote 의 끝 = 실제 결제 뒤 가장 먼저 끝나는 날(grantOrder) — 앨범 결제 끝(2/10)이 이용권 줄(3/2)보다 이를 때 · 다음 결제일도 같음', async () => {
  const s = setup({ now: AFTER_JAN, card: SUB_LIVE, albums: [{ ...ALBUM, paid_until: K('2027-02-10T00:00') }], owners: [OWN],
    ents: [{ member: 'mDj', product: 'munchkin', until: K('2027-03-02T00:00') }, { member: 'mDj', product: 'album', until: K('2027-03-02T00:00') }] });
  const quote = ok(await s.call('mDj', 'sub-quote', { plan: 'bundle', months: 1, start: 'pay', album: 'amunchi' }));
  assert.equal(quote.end, K('2027-03-10T00:00'));
  assert.equal(quote.from, K('2027-02-10T00:00'), '화면에 보일 첫날');
  assert.equal(quote.nextAt, K('2027-03-07T10:00'));
  const { r, res } = await turnOn(s, 'mDj', { plan: 'bundle', months: 1, album: 'amunchi' });
  assert.equal(ok(res).state, 'active');
  // grantOrder 가 실제로 늘린 날: 먼치킨·앨범 줄 4/2 · 앨범 결제 끝 3/10 → 가장 이른 날 = sub-quote 의 끝
  assert.equal(entOf(s, 'mDj', 'munchkin'), K('2027-04-02T00:00'));
  assert.equal(entOf(s, 'mDj', 'album'), K('2027-04-02T00:00'));
  assert.equal(s.T.bj_albums[0].paid_until, K('2027-03-10T00:00'));
  assert.equal(Math.min(entOf(s, 'mDj', 'munchkin'), entOf(s, 'mDj', 'album'), s.T.bj_albums[0].paid_until), quote.end);
  assert.equal(subOf(s, r.sub.id).next_at, quote.nextAt);
});

// ================= sub-start =================

test('sub-start pay 값: 카드 등록 창 값(issue)은 서버가 정함 · bj_subs ready 한 줄 · 첫 회차 신청(pending·card·sub·sub_cycle 1·pay_id mk-<번호>) · 포트원 부름 0번', async () => {
  const s = setup({ now: NOW, card: SUB_LIVE, albums: [ALBUM], owners: [OWN] });
  const r = ok(await start(s, 'mDj', { plan: 'bundle', months: 1, amount: 1, orderName: '화면이 보낸 값' }));
  assert.match(r.issue.issueId, /^mk-i[a-z0-9]{11}$/);
  assert.match(r.sub.id, /^s[a-z0-9]{11}$/);
  assert.deepEqual(r.issue, { storeId: STORE, channelKey: BILL_CHANNEL, billingKeyMethod: 'CARD', issueId: r.issue.issueId, issueName: '먼치킨 PRO 이용권 1개월 정기결제',
    displayAmount: 5000, currency: 'KRW', redirectUrl: `https://xn--s22bu18a0ub.com/album/?sub=${r.sub.id}`, offerPeriod: { interval: '1m' }, customerId: 'mDj' });
  assert.equal(r.sub.state, 'ready');
  assert.equal(r.sub.plan, 'bundle');
  assert.equal(r.sub.amount, 5000);
  assert.equal(r.sub.album, 'amunchi');
  assert.equal(r.sub.testOnly, false);
  assert.equal(r.sub.cycle, 0);
  assert.equal(s.T.bj_subs.length, 1);
  const sub = s.T.bj_subs[0];
  assert.equal(sub.id, r.sub.id);
  assert.equal(sub.member, 'mDj');
  assert.equal(sub.state, 'ready');
  assert.equal(sub.issue_id, r.issue.issueId);
  assert.equal(sub.agreed_at, NOW);
  assert.equal(sub.agreed_ver, 'sub-3');
  assert.equal(sub.amount, 5000);
  assert.equal(sub.key_gone, true);
  assert.equal(sub.billing_key, null);
  assert.equal(sub.test_only, false);
  assert.equal(sub.created, NOW);
  assert.equal(s.T.bj_orders.length, 1);
  const o = s.T.bj_orders[0];
  assert.equal(o.state, 'pending');
  assert.equal(o.pay, 'card');
  assert.equal(o.sub, r.sub.id);
  assert.equal(o.sub_cycle, 1);
  assert.equal(o.pay_id, 'mk-' + o.id);
  assert.equal(o.amount, 5000);
  assert.equal(o.album, 'amunchi');
  assert.equal(r.order.id, o.id);
  assert.equal(r.order.sub, r.sub.id);
  assert.equal(r.order.subCycle, 1);
  assert.equal(s.net.calls.length, 0);
  assert.equal(s.db.hits.get('bjsb:mDj'), 1, '1시간 10번 열쇠 bjsb:');
  assert.equal(r.issue.offerPeriod.interval, '1m');
  // 1년은 자동 갱신 없음(2026-12-09 KG이니시스 검수 "정기결제는 월 단위만") — 400 · 구독 줄·신청·포트원 부름 0
  const y = setup({ now: NOW, card: SUB_LIVE });
  const ry = await start(y, 'mDj', { plan: 'munchkin', months: 12 });
  assert.equal(ry.status, 400);
  assert.equal(ry.body.error, '정기결제는 1개월 이용권에서만 할 수 있어요. 1년 이용권은 한 번만 결제해요.');
  assert.equal(y.T.bj_subs.length, 0);
  assert.equal(y.T.bj_orders.length, 0);
  assert.equal(y.net.calls.length, 0);
});

test('sub-start 돌아올 주소: 추억앨범 주소면 그 주소 + ?sub= · 섞여 온 sub·billingKey·pay 등은 뺌(RETURN_DROP) · 모르는 주소는 먼치킨.com/album · card-start 도 billingKey·sub 를 뺌', async () => {
  const s = setup({ now: NOW, card: SUB_LIVE, albums: [ALBUM], owners: [OWN] });
  const r = ok(await start(s, 'mDj', { plan: 'munchkin', months: 1, returnUrl: 'https://amunchi.xn--s22bu18a0ub.com/?sub=sold00000000&billingKey=billing-key-leak&pay=oold&code=FAIL&keep=1#me' }));
  assert.equal(r.issue.redirectUrl, `https://amunchi.xn--s22bu18a0ub.com/?keep=1&sub=${r.sub.id}`);
  const t = setup({ now: NOW, card: SUB_LIVE });
  for (const bad of ['http://xn--s22bu18a0ub.com/album/', 'https://evil.example.com/', 'https://xn--s22bu18a0ub.com:444/', 12]) {
    const x = ok(await start(t, 'mDj', { plan: 'munchkin', months: 1, returnUrl: bad }));
    assert.equal(x.issue.redirectUrl, `https://xn--s22bu18a0ub.com/album/?sub=${x.sub.id}`, String(bad));
  }
  const c = ok(await t.call('mEtc', 'card-start', { plan: 'munchkin', months: 1, returnUrl: 'https://xn--s22bu18a0ub.com/album/?billingKey=billing-key-leak&sub=sold00000000' }));
  assert.equal(c.pay.redirectUrl, `https://xn--s22bu18a0ub.com/album/?pay=${c.order.id}`);
});

test('sub-start: 같은 내용의 카드 1회 신청(결제창을 닫음)이 있어도 다시 쓰지 않고 구독 신청을 새로 만듦 — 그 1회 신청은 결제 없음이면 정리 · 켜기는 결제를 거침', async () => {
  const s = setup({ now: NOW, card: SUB_LIVE });
  const once = ok(await s.call('mDj', 'card-start', { plan: 'munchkin', months: 1 })).order;
  const r = ok(await start(s, 'mDj', { plan: 'munchkin', months: 1 }));
  assert.notEqual(r.order.id, once.id);
  assert.equal(r.order.sub, r.sub.id);
  assert.equal(row(s, once.id).sub, null, '1회 신청은 구독 신청이 되지 않음');
  assert.equal(row(s, once.id).state, 'canceled', '결제 없음(포트원 404) → 정리');
  const k = keyFor(s, r.issue, 'mDj');
  const out = ok(await s.call('mDj', 'sub-key', { id: r.sub.id, billingKey: k.billingKey }));
  assert.equal(out.state, 'active');
  assert.equal(posts(s).length, 1, '첫 회차 결제를 거침');
  assert.equal(entOf(s, 'mDj', 'munchkin'), K('2027-02-01T00:00'));
});

test('sub-start key(자동 갱신만 켜기): 신청 없음 · 구독 ready · 카드 등록 창 값은 같음 · 포트원 부름 0번', async () => {
  const s = setup({ now: AFTER_JAN, card: SUB_LIVE, ents: [{ member: 'mDj', product: 'munchkin', until: K('2027-02-15T00:00') }] });
  const r = ok(await start(s, 'mDj', { plan: 'munchkin', months: 1, start: 'key' }));
  assert.equal(r.order, null);
  assert.equal(r.sub.state, 'ready');
  assert.equal(r.issue.displayAmount, 3000);
  assert.equal(r.issue.issueName, '먼치킨 PLUS (봇) 이용권 1개월 정기결제');
  assert.equal(s.T.bj_orders.length, 0);
  assert.equal(s.T.bj_subs.length, 1);
  assert.equal(s.net.calls.length, 0);
});

test('sub-start 거절: subOn off·테스트 모드 보통 회원 403 · agree 없음 400 · agreeVer old 409 · 더하기·기간 3·start 모름 400 · 준비 중 400(key 도) · 켜진 구독 409 · key 인데 기간 없음 400 · 로그인 안 함 401', async () => {
  const s = setup({ now: NOW, card: SUB_LIVE });
  const bad = async (status, error, body, who = 'mDj', t = s) => {
    const r = await t.call(who, 'sub-start', body);
    assert.equal(r.status, status, JSON.stringify(body) + ' ' + JSON.stringify(r.body));
    assert.equal(r.body.ok, false);
    if (error) assert.equal(r.body.error, error);
  };
  const base = { plan: 'munchkin', months: 1, start: 'pay' };
  await bad(400, '정기결제 안내를 읽고 동의해 주세요.', { ...base, agreeVer: 'sub-3' });
  await bad(400, '정기결제 안내를 읽고 동의해 주세요.', { ...base, agree: 'true', agreeVer: 'sub-3' });
  await bad(409, '안내 글이 바뀌었어요. 다시 읽고 켜 주세요.', { ...base, agree: true, agreeVer: 'old' });
  await bad(409, '화면을 새로 고친 뒤 다시 해 주세요.', { ...base, agree: true });   // 판이 없음(옛 화면 — 전체 검토 고침 8)
  await bad(409, '화면을 새로 고친 뒤 다시 해 주세요.', { ...base, agree: true, agreeVer: '' });
  await bad(400, null, { ...AGREE, ...base, plan: 'add-album' });
  await bad(400, null, { ...AGREE, ...base, months: 3 });
  // 1년은 자동 갱신 없음(12/9 KG 검수) — 결제와 함께(pay)도 자동 갱신만(key)도 400 · 구독 줄·신청을 만들지 않음
  await bad(400, '정기결제는 1개월 이용권에서만 할 수 있어요. 1년 이용권은 한 번만 결제해요.', { ...AGREE, ...base, months: 12 });
  await bad(400, '정기결제는 1개월 이용권에서만 할 수 있어요. 1년 이용권은 한 번만 결제해요.', { ...AGREE, ...base, months: 12, start: 'key' });
  await bad(400, null, { ...AGREE, ...base, start: 'later' });
  await bad(400, NO_PERIOD, { ...AGREE, ...base, start: 'key' });
  await bad(401, null, { ...AGREE, ...base }, null);
  const off = setup({ now: NOW, card: { ...SUB_LIVE, subOn: 'off' } });
  await bad(403, '카드 결제는 KG이니시스 심사가 끝나면 열려요. 지금은 계좌이체로 결제할 수 있어요.', { ...AGREE, ...base }, 'mDj', off);
  const testMode = setup({ now: NOW, card: SUB_CARD });
  await bad(403, null, { ...AGREE, ...base }, 'mDj', testMode);
  const zero = setup({ now: AFTER_JAN, card: SUB_LIVE, billing: { ...BILLING, prices: { ...BILLING.prices, munchkin: 0 } }, ents: [{ member: 'mDj', product: 'munchkin', until: K('2027-02-15T00:00') }] });
  await bad(400, NOT_READY, { ...AGREE, ...base }, 'mDj', zero);
  await bad(400, NOT_READY, { ...AGREE, ...base, start: 'key' }, 'mDj', zero);
  for (const st of ['active', 'failing']) {
    const on = setup({ now: NOW, card: SUB_LIVE, subs: [subSeed('son000000001', 'mDj', st, { billing_key: 'v1.made-up-sealed-0001', key_hash: 'made-up-hash-0001', key_gone: false })] });
    await bad(409, SUB_ON, { ...AGREE, ...base }, 'mDj', on);
    assert.equal(on.T.bj_subs.length, 1);
    assert.equal(on.T.bj_orders.length, 0);
  }
  for (const t of [s, off, testMode, zero]) assert.equal(t.T.bj_subs.length, 0);
  assert.equal(s.T.bj_orders.length, 0);
});

test('sub-start 1시간 10번: 같은 회원 11번째 429(앞 ready 는 새로 켤 때마다 정리) · 다른 회원은 그대로', async () => {
  const s = setup({ now: NOW, card: SUB_LIVE });
  for (let i = 0; i < 10; i++) ok(await start(s, 'mDj', { plan: 'munchkin', months: 1 }));
  const r = await start(s, 'mDj', { plan: 'munchkin', months: 1 });
  assert.equal(r.status, 429);
  assert.equal(s.T.bj_subs.filter((x) => x.member === 'mDj' && x.state === 'ready').length, 1);
  assert.equal(s.T.bj_subs.filter((x) => x.member === 'mDj' && x.state === 'canceled').length, 9);
  assert.equal(s.T.bj_orders.filter((o) => o.state === 'pending').length, 1);
  ok(await start(s, 'mEtc', { plan: 'munchkin', months: 1 }));
});

test('sub-start: 구독(ready)을 먼저 넣고 buildOrder 가 거절하면 그 구독은 canceled(M4) — 새 앨범 주소 없음 · 그 뒤 다시 켜기 됨', async () => {
  const s = setup({ now: NOW, card: SUB_LIVE });
  const r = await start(s, 'mDj', { plan: 'album', months: 1 });
  assert.equal(r.status, 400);
  assert.equal(s.T.bj_subs.length, 1);
  assert.equal(s.T.bj_subs[0].state, 'canceled');
  assert.equal(s.T.bj_orders.length, 0);
  // 그 뒤 다시 켜도 됨(켜진 것 없음)
  ok(await start(s, 'mDj', { plan: 'album', months: 1, newAlbum: { label: '먼치', name: '먼치 추억앨범' } }));
  assert.equal(s.T.bj_subs.filter((x) => x.state === 'ready').length, 1);
});

// ================= sub-key: 처음 켜기 =================

test('처음 켜기 성공(시험 1·2): 빌링키 조회 → 잠가 저장 → POST /payments/<신청>/billing-key 한 번(서버 값) → paid · 기간 1/31 · 구독 active·cycle 1·next_at 1/28 10시 · 🔁 알림', async () => {
  const s = setup({ now: NOW, card: SUB_LIVE, albums: [ALBUM], owners: [OWN] });
  const { r, k, res } = await turnOn(s, 'mDj', { plan: 'bundle', months: 1 });
  const out = ok(res);
  assert.equal(out.state, 'active');
  assert.equal(out.message, undefined);
  assert.equal(out.order.state, 'paid');
  assert.equal(out.sub.state, 'active');
  assert.equal(out.sub.cycle, 1);
  assert.equal(out.sub.tries, 0);
  assert.equal(out.sub.nextAt, K('2027-01-29T10:00'));
  assert.equal(out.sub.cardLabel, '먼치카드 ****1234');
  // 포트원: 빌링키 조회 한 번 · 결제 한 번(본문은 서버 값 · 결제하는 분은 조회 답 값)
  assert.equal(keyGets(s).length, 1);
  const p = posts(s);
  assert.equal(p.length, 1);
  const o = s.T.bj_orders[0];
  assert.equal(p[0].url, `https://api.portone.io/payments/${encodeURIComponent('mk-' + o.id)}/billing-key`);
  assert.equal(p[0].auth, `PortOne ${SECRET}`);
  assert.deepEqual(p[0].body, { storeId: STORE, billingKey: k.billingKey, orderName: '먼치킨 PRO 이용권 1개월 정기결제',
    customer: { id: 'mDj', name: { full: PAYER.name }, phoneNumber: PAYER.phone, email: PAYER.email }, amount: { total: 5000 }, currency: 'KRW' });
  assert.equal(deletes(s).length, 0);
  // 신청·기간
  assert.equal(row(s, o.id).state, 'paid');
  assert.equal(row(s, o.id).pay_channel, 'LIVE');
  assert.equal(entOf(s, 'mDj', 'munchkin'), K('2027-02-01T00:00'));
  assert.equal(entOf(s, 'mDj', 'album'), K('2027-02-01T00:00'));
  assert.equal(s.T.bj_albums[0].paid_until, K('2027-02-01T00:00'));
  // 구독 줄: 빌링키는 잠근 글로만 · 해시 · 카드 이름 · 잠금 풂
  const sub = subOf(s, r.sub.id);
  assert.equal(sub.state, 'active');
  assert.equal(sub.cycle, 1);
  assert.equal(sub.tries, 0);
  assert.equal(sub.last_error, '');
  assert.equal(sub.next_at, K('2027-01-29T10:00'));
  assert.equal(sub.card_label, '먼치카드 ****1234');
  assert.equal(sub.channel, 'LIVE');
  assert.equal(sub.key_gone, false);
  assert.equal(sub.key_hash, sha(k.billingKey));
  assert.equal(sub.lock_at, null);
  assert.equal(sub.customer, null, '결제하는 분은 저장하지 않음(P7)');
  assert.match(sub.billing_key, /^v1\./);
  assert.ok(!sub.billing_key.includes(k.billingKey));
  assert.equal(await openerOf(s)(sub.billing_key), k.billingKey);
  // 알림: 첫 줄이 🔁 자동 결제 5,000원(카드 1회 💳 아님)
  const hooks = s.net.hooks.filter((t) => t.includes('🔁'));
  assert.equal(hooks.length, 1);
  assert.equal(hooks[0].split('\n')[0], '🔁 자동 결제 5,000원');
  assert.ok(!s.net.hooks.some((t) => t.includes('💳')));
  // 1년 자동 갱신은 없음(12/9 KG 검수) — 켜기 시작에서 400(위 sub-start pay 값 시험)
});

test('TEST 채널·test_only(시험 3): 테스트 모드에서 켠 구독(test_only) + TEST 키 → 신청 test·이용권 없음·구독 active·next_at 1/28 · 🧪 알림 / 채널이 구독과 어긋난 키(테스트 구독 + LIVE · 진짜 구독 + TEST)는 붙이지 않음(전체 검토 고침 1 — P3 꼴)', async () => {
  const s = setup({ now: NOW, card: SUB_CARD, albums: [{ ...ALBUM }], owners: [{ ...OWN, member: 'mKg' }] });
  const { r, res } = await turnOn(s, 'mKg', { plan: 'bundle', months: 1 }, { key: { channels: [{ ...BILL_TEST_CHANNEL }] } });
  assert.equal(r.sub.testOnly, true);
  const out = ok(res);
  assert.equal(out.state, 'test');
  assert.equal(out.order.state, 'test');
  assert.equal(s.T.bj_entitlements.length, 0);
  assert.equal(s.T.bj_albums[0].paid_until, null);
  const sub = subOf(s, r.sub.id);
  assert.equal(sub.state, 'active');
  assert.equal(sub.cycle, 1);
  assert.equal(sub.channel, 'TEST');
  assert.equal(sub.next_at, K('2027-01-29T10:00'));
  const h = s.net.hooks.filter((t) => t.startsWith('🔁 자동 결제 5,000원'));
  assert.equal(h.length, 1);
  assert.ok(h[0].includes('🧪'));
  // 어긋남 ①: 테스트 모드에서 켠 구독(test_only) + LIVE 키 → 결제 없이 정리(실제 돈이 나갈 길을 처음부터 막음)
  const t = setup({ now: NOW, card: SUB_CARD });
  const tr = await turnOn(t, 'mKg', { plan: 'munchkin', months: 1 });
  assert.equal(tr.r.sub.testOnly, true);
  const tout = ok(tr.res);
  assert.equal(tout.state, 'failed');
  assert.equal(tout.message, '결제 설정이 바뀌는 중이에요. 잠시 뒤 다시 켜 주세요.');
  assert.equal(posts(t).length, 0);
  assert.equal(subOf(t, tr.r.sub.id).state, 'canceled');
  assert.equal(t.T.bj_entitlements.length, 0);
  assert.equal(t.net.hooks.filter((x) => x.includes('환불 필요')).length, 0);
  // 어긋남 ②: 진짜 구독 + TEST 키 → 결제 없이 정리(기간이 안 늘고 회차만 넘어가는 일을 막음)
  const u = setup({ now: NOW, card: SUB_LIVE });
  const ur = await turnOn(u, 'mDj', { plan: 'munchkin', months: 1 }, { key: { channels: [{ ...BILL_TEST_CHANNEL }] } });
  assert.equal(ok(ur.res).state, 'failed');
  assert.equal(posts(u).length, 0);
  assert.equal(subOf(u, ur.r.sub.id).state, 'canceled');
});

test('빌링키 거절(시험 11): 조회 404·DELETED·다른 상점·다른 채널·채널 없음·다른 issueId·다른 회원 번호·모양 틀림 → 400 · 구독 ready 그대로(잠금 풂) · DELETE·결제 0번', async () => {
  const variants = [
    ['조회 404', null],
    ['DELETED', { status: 'DELETED' }],
    ['다른 상점', { storeId: 'store-00000000-0000-other' }],
    ['다른 채널', { channels: [{ ...BILL_LIVE_CHANNEL, key: 'channel-key-00000000-0000-othr' }] }],
    ['채널 없음', { channels: [] }],
    ['다른 issueId', { issueId: 'mk-iother000000' }],
    ['다른 회원 번호', { customer: { id: 'mEtc', name: PAYER.name, phoneNumber: PAYER.phone, email: PAYER.email } }]
  ];
  for (const [what, over] of variants) {
    const s = setup({ now: NOW, card: SUB_LIVE });
    const r = ok(await start(s, 'mDj', { plan: 'munchkin', months: 1 }));
    let key;
    if (over) key = keyFor(s, r.issue, 'mDj', over).billingKey;
    else key = billingKey().billingKey;   // 가짜 포트원에 없음
    const res = await s.call('mDj', 'sub-key', { id: r.sub.id, billingKey: key });
    assert.equal(res.status, 400, what);
    assert.equal(res.body.error, KEY_BAD, what);
    const sub = subOf(s, r.sub.id);
    assert.equal(sub.state, 'ready', what);
    assert.equal(sub.key_gone, true, what);
    assert.equal(sub.billing_key, null, what);
    assert.equal(sub.key_hash, null, what);
    assert.equal(sub.card_label, '', what);
    assert.equal(sub.lock_at, null, what + ' 잠금 풂');
    assert.equal(deletes(s).length, 0, what);
    assert.equal(posts(s).length, 0, what);
    assert.equal(row(s, r.order.id).state, 'pending', what);
  }
  // 모양 틀림(ASCII 아님·빈 것) — 포트원에 묻지도 않음
  const s = setup({ now: NOW, card: SUB_LIVE });
  const r = ok(await start(s, 'mDj', { plan: 'munchkin', months: 1 }));
  for (const key of ['빌링키', '', '   ', 'billing key with space', null, 12]) {
    const res = await s.call('mDj', 'sub-key', { id: r.sub.id, billingKey: key });
    assert.equal(res.status, 400, String(key));
    assert.equal(res.body.error, KEY_BAD);
  }
  assert.equal(s.net.calls.length, 0);
  // 남의 구독 번호 → 404 · 포트원 조회가 고장 → 503(잠금 풂)
  const k = keyFor(s, r.issue, 'mDj');
  assert.equal((await s.call('mEtc', 'sub-key', { id: r.sub.id, billingKey: k.billingKey })).status, 404);
  s.net.setDown(true);
  assert.equal((await s.call('mDj', 'sub-key', { id: r.sub.id, billingKey: k.billingKey })).status, 503);
  s.net.setDown(false);
  assert.equal(subOf(s, r.sub.id).lock_at, null);
  assert.equal(subOf(s, r.sub.id).key_gone, true);
});

test('같은 빌링키가 다른 회원의 켜진 구독에(S1): issueId·회원 번호 없는 키 → 400(전체 검토 고침 2 — 전에는 409) · 있는 키(남의 것) → 400 · 포트원 답이 내 것이라 해도 DB 가 쥔 키면 409(bj_subs_key) — 모두 지우지 않음', async () => {
  const k = billingKey();   // issueId·customer.id 없음(도우미 기본)
  const k2 = billingKey({ issueId: 'mk-iother000000', customer: { id: 'mEtc', name: PAYER.name, phoneNumber: PAYER.phone, email: PAYER.email } });
  const s = setup({ now: NOW, card: SUB_LIVE, subs: [
    subSeed('sother000001', 'mEtc', 'active', { billing_key: 'v1.made-up-sealed-0001', key_hash: sha(k.billingKey), key_gone: false, cycle: 1, next_at: K('2027-01-28T10:00') })] });
  s.net.keys[k.billingKey] = k;
  s.net.keys[k2.billingKey] = k2;
  const r = ok(await start(s, 'mDj', { plan: 'munchkin', months: 1 }));
  const res = await s.call('mDj', 'sub-key', { id: r.sub.id, billingKey: k.billingKey });
  assert.equal(res.status, 400);
  assert.equal(res.body.error, KEY_BAD);
  const two = await s.call('mDj', 'sub-key', { id: r.sub.id, billingKey: k2.billingKey });
  assert.equal(two.status, 400);
  assert.equal(two.body.error, KEY_BAD);
  // 포트원 답은 이 구독·이 회원 것인데 그 키를 다른 구독이 쥐고 있음(겹 하나 더 — 유일 색인 bj_subs_key) → 409
  const k3 = keyFor(s, r.issue, 'mDj');
  subOf(s, 'sother000001').key_hash = sha(k3.billingKey);
  const three = await s.call('mDj', 'sub-key', { id: r.sub.id, billingKey: k3.billingKey });
  assert.equal(three.status, 409);
  assert.equal(three.body.error, USED);
  assert.equal(deletes(s).length, 0);
  assert.equal(posts(s).length, 0);
  const mine = subOf(s, r.sub.id);
  assert.equal(mine.state, 'ready');
  assert.equal(mine.key_gone, true);
  assert.equal(mine.billing_key, null);
  assert.equal(mine.lock_at, null);
  assert.equal(subOf(s, 'sother000001').state, 'active');
  assert.equal(subOf(s, 'sother000001').key_gone, false);
  // 그 키를 내 끝난 구독에 보내도 남의 켜진 구독이 쓰는 키는 지우지 않음(409 만) — 포트원 답은 내 끝난 구독 것
  const t = setup({ now: NOW, card: SUB_LIVE, subs: [
    subSeed('sother000001', 'mEtc', 'active', { billing_key: 'v1.made-up-sealed-0001', key_hash: 'made-up-hash-later', key_gone: false, cycle: 1, next_at: K('2027-01-28T10:00') }),
    subSeed('sended000001', 'mDj', 'canceled', { canceled: NOW - 1000 })] });
  const k4 = keyFor(t, { issueId: subOf(t, 'sended000001').issue_id }, 'mDj');
  subOf(t, 'sother000001').key_hash = sha(k4.billingKey);
  const late = await t.call('mDj', 'sub-key', { id: 'sended000001', billingKey: k4.billingKey });
  assert.equal(late.status, 409);
  assert.equal(late.body.error, ENDED);
  assert.equal(deletes(t).length, 0);
  assert.equal(t.net.keys[k4.billingKey].status, 'ISSUED');
  // 없는 두 칸의 키를 끝난 구독에 보내면 400(지우지 않음)
  t.net.keys[k.billingKey] = k;
  assert.equal((await t.call('mDj', 'sub-key', { id: 'sended000001', billingKey: k.billingKey })).status, 400);
  assert.equal(deletes(t).length, 0);
});

test('첫 결제 거절(P3): 결제 FAILED → 구독 canceled·last_error card · DELETE /billing-keys 한 번 · 신청 canceled NONE·note · 이용권 없음 / 지우기가 실패하면 key_gone false(정리 ④ 가 다시)', async () => {
  const s = setup({ now: NOW, card: SUB_LIVE });
  s.net.chargeWith(() => 'FAILED');
  const { r, k, res } = await turnOn(s, 'mDj', { plan: 'munchkin', months: 1 });
  const out = ok(res);
  assert.equal(out.state, 'failed');
  assert.equal(out.message, P3);
  assert.equal(out.sub.state, 'canceled');
  const sub = subOf(s, r.sub.id);
  assert.equal(sub.state, 'canceled');
  assert.equal(sub.canceled, NOW);
  assert.equal(sub.next_at, null);
  assert.equal(sub.last_error, 'card');
  assert.equal(sub.key_gone, true);
  assert.equal(sub.billing_key, null);
  assert.equal(sub.lock_at, null);
  assert.equal(posts(s).length, 1);
  const d = deletes(s);
  assert.equal(d.length, 1);
  assert.equal(d[0].url, `https://api.portone.io/billing-keys/${encodeURIComponent(k.billingKey)}`);
  const o = row(s, r.order.id);
  assert.equal(o.state, 'canceled');
  assert.equal(o.pay_channel, 'NONE');
  assert.equal(o.note, '자동 결제 실패');
  assert.equal(s.T.bj_entitlements.length, 0);
  // 다시 켤 수 있음(켜진 것 없음)
  ok(await start(s, 'mDj', { plan: 'munchkin', months: 1 }));
  // 포트원 지우기가 실패하면 key_gone false 로 남김(빌링키 잠근 글도) — 예약 작업 ④ 가 다시 지움
  const t = setup({ now: NOW, card: SUB_LIVE });
  t.net.chargeWith(() => 'FAILED');
  t.net.deleteWith(() => 500);
  const tr = await turnOn(t, 'mDj', { plan: 'munchkin', months: 1 });
  assert.equal(ok(tr.res).state, 'failed');
  assert.equal(subOf(t, tr.r.sub.id).state, 'canceled');
  assert.equal(subOf(t, tr.r.sub.id).key_gone, false);
  assert.equal(deletes(t).length, 1);
});

test('첫 결제 답 끊김: POST 끊김 + GET PAID → 성공과 같음 · POST·GET 모두 끊김 → pending(구독 ready·키 있음) → 같은 키로 다시 sub-key 하면 앞 시도를 먼저 조회(다섯 겹 ②)', async () => {
  const s = setup({ now: NOW, card: SUB_LIVE });
  s.net.chargeWith(() => 'LOST_PAID');
  const a = await turnOn(s, 'mDj', { plan: 'munchkin', months: 1 });
  assert.equal(ok(a.res).state, 'active');
  assert.equal(row(s, a.r.order.id).state, 'paid');
  assert.equal(entOf(s, 'mDj', 'munchkin'), K('2027-02-01T00:00'));
  assert.equal(subOf(s, a.r.sub.id).next_at, K('2027-01-29T10:00'));
  // 답·조회 모두 끊김(결제는 안 됨) → pending
  const t = setup({ now: NOW, card: SUB_LIVE });
  t.net.chargeWith(() => { t.net.setDown(true); return 'LOST_NONE'; });
  const b = await turnOn(t, 'mDj', { plan: 'munchkin', months: 1 });
  const bo = ok(b.res);
  assert.equal(bo.state, 'pending');
  assert.equal(bo.message, PAY_WAIT);
  let sub = subOf(t, b.r.sub.id);
  assert.equal(sub.state, 'ready');
  assert.equal(sub.key_gone, false);
  assert.equal(sub.lock_at, null);
  assert.equal(row(t, b.r.order.id).state, 'pending');
  assert.equal(deletes(t).length, 0);
  // 다시(같은 키): 조회 404(결제 없음) → 새로 결제 → paid
  t.net.setDown(false);
  t.net.chargeWith(null);
  const again = ok(await t.call('mDj', 'sub-key', { id: b.r.sub.id, billingKey: b.k.billingKey }));
  assert.equal(again.state, 'active');
  assert.equal(posts(t).length, 2);
  sub = subOf(t, b.r.sub.id);
  assert.equal(sub.state, 'active');
  assert.equal(sub.cycle, 1);
  // 결제는 됐는데 답·조회가 끊김 → pending → 다시 sub-key 는 조회로 PAID 를 보고 새로 결제하지 않음
  const u = setup({ now: NOW, card: SUB_LIVE });
  u.net.chargeWith(() => { u.net.setDown(true); return 'LOST_PAID'; });
  const c = await turnOn(u, 'mDj', { plan: 'munchkin', months: 1 });
  assert.equal(ok(c.res).state, 'pending');
  u.net.setDown(false);
  const cAgain = ok(await u.call('mDj', 'sub-key', { id: c.r.sub.id, billingKey: c.k.billingKey }));
  assert.equal(cAgain.state, 'active');
  assert.equal(posts(u).length, 1, '새로 결제하지 않음');
  assert.equal(entOf(u, 'mDj', 'munchkin'), K('2027-02-01T00:00'), '기간은 한 번');
  assert.equal(subOf(u, c.r.sub.id).next_at, K('2027-01-29T10:00'));
  // pending 인 구독에 다른 빌링키 → 409(앞 결제 확인 중) · 그 새 키는 아무 구독도 안 쓰니 지움(고침 라운드 1 Minor 2) · 앞 키는 그대로
  const v = setup({ now: NOW, card: SUB_LIVE });
  v.net.chargeWith(() => { v.net.setDown(true); return 'LOST_NONE'; });
  const d = await turnOn(v, 'mDj', { plan: 'munchkin', months: 1 });
  assert.equal(ok(d.res).state, 'pending');
  v.net.setDown(false);
  const other = keyFor(v, d.r.issue, 'mDj');
  const dOther = await v.call('mDj', 'sub-key', { id: d.r.sub.id, billingKey: other.billingKey });
  assert.equal(dOther.status, 409);
  assert.equal(dOther.body.error, CHECKING);
  const dd = deletes(v);
  assert.equal(dd.length, 1);
  assert.equal(dd[0].url, `https://api.portone.io/billing-keys/${encodeURIComponent(other.billingKey)}`);
  assert.equal(v.net.keys[d.k.billingKey].status, 'ISSUED', '앞 키는 안 지움');
  assert.equal(subOf(v, d.r.sub.id).key_hash, sha(d.k.billingKey), '앞 키 그대로');
  assert.equal(subOf(v, d.r.sub.id).key_gone, false);
  assert.equal(subOf(v, d.r.sub.id).state, 'ready');
});

test('앞 시도 먼저 조회가 가격 검사보다 먼저(고침 라운드 1 Important 1): 결제는 됐는데 답·조회가 끊김 → 그새 가격이 0·2500 이 돼도 같은 키로 다시 오면 그 결제로 마침', async () => {
  for (const newPrice of [0, 2500]) {
    const s = setup({ now: NOW, card: SUB_LIVE });
    s.net.chargeWith(() => { s.net.setDown(true); return 'LOST_PAID'; });
    const a = await turnOn(s, 'mDj', { plan: 'munchkin', months: 1 });
    assert.equal(ok(a.res).state, 'pending', String(newPrice));
    s.net.setDown(false);
    price(s, { munchkin: newPrice });
    const again = ok(await s.call('mDj', 'sub-key', { id: a.r.sub.id, billingKey: a.k.billingKey }));
    assert.equal(again.state, 'active', String(newPrice));
    assert.equal(again.message, undefined, String(newPrice));
    assert.equal(posts(s).length, 1, newPrice + ' 새로 결제하지 않음');
    assert.equal(deletes(s).length, 0, newPrice + ' 키를 지우지 않음');
    const o = row(s, a.r.order.id);
    assert.equal(o.state, 'paid', String(newPrice));
    assert.equal(o.amount, 3000, newPrice + ' 이미 낸 금액 그대로');
    assert.equal(o.pay_channel, 'LIVE', String(newPrice));
    assert.equal(entOf(s, 'mDj', 'munchkin'), K('2027-02-01T00:00'), String(newPrice));
    const sub = subOf(s, a.r.sub.id);
    assert.equal(sub.state, 'active', String(newPrice));
    assert.equal(sub.cycle, 1, String(newPrice));
    assert.equal(sub.next_at, K('2027-01-29T10:00'), String(newPrice));
    assert.equal(sub.key_gone, false, String(newPrice));
    assert.equal(s.net.hooks.filter((t) => t.startsWith('🔁 자동 결제 3,000원')).length, 1, String(newPrice));
  }
});

test('이미 paid 로 끝난 첫 신청에 같은 키가 다시 옴(고침 라운드 1 Minor 4): 다음 결제일 = nextAtOf(max(지금 끝, 그 결제의 결제 전 끝)) — 기간 늘리기가 실패했어도 곧바로 2회차가 되지 않음 · 늘렸으면 한 달 밀리지 않음', async () => {
  for (const granted of [false, true]) {
    const s = setup({ now: NOW, card: SUB_LIVE });
    s.net.chargeWith(() => { s.net.setDown(true); return 'LOST_PAID'; });
    const a = await turnOn(s, 'mDj', { plan: 'munchkin', months: 1 });
    assert.equal(ok(a.res).state, 'pending');
    s.net.setDown(false);
    // 다른 길(예약 작업 정리·웹훅)이 먼저 paid 로 마침 — granted false 면 기간 늘리기가 실패한 것
    Object.assign(row(s, a.r.order.id), { state: 'paid', done: NOW + 60000, pay_at: NOW, pay_channel: 'LIVE' });
    if (granted) s.T.bj_entitlements.push({ member: 'mDj', product: 'munchkin', until: K('2027-01-31T00:00') });
    s.setNow(NOW + 2 * DAY);
    const again = ok(await s.call('mDj', 'sub-key', { id: a.r.sub.id, billingKey: a.k.billingKey }));
    assert.equal(again.state, 'active', String(granted));
    assert.equal(posts(s).length, 1, String(granted));
    const sub = subOf(s, a.r.sub.id);
    assert.equal(sub.state, 'active', String(granted));
    assert.equal(sub.cycle, 1, String(granted));
    assert.equal(sub.next_at, K('2027-01-29T10:00'), String(granted));
  }
});

test('결제 없이 켜기(key)의 마지막 update 가 빗나가면(그새 끝남) 409(고침 라운드 1 Minor 3)', async () => {
  const s = setup({ now: AFTER_JAN, card: SUB_LIVE, ents: [{ member: 'mDj', product: 'munchkin', until: K('2027-02-15T00:00') }] });
  const r = ok(await start(s, 'mDj', { plan: 'munchkin', months: 1, start: 'key' }));
  const k = keyFor(s, r.issue, 'mDj');
  // 켜는 update 바로 앞에 다른 길이 이 구독을 끝냄
  const from = s.db.from;
  s.db.from = (name) => {
    const b = from(name);
    if (name === 'bj_subs') { const up = b.update; b.update = (v) => { if (v.state === 'active') subOf(s, r.sub.id).state = 'canceled'; return up(v); }; }
    return b;
  };
  const res = await s.call('mDj', 'sub-key', { id: r.sub.id, billingKey: k.billingKey });
  assert.equal(res.status, 409);
  assert.equal(res.body.error, ENDED);
  assert.equal(subOf(s, r.sub.id).state, 'canceled');
  assert.equal(subOf(s, r.sub.id).next_at, null);
  assert.equal(subOf(s, r.sub.id).lock_at, null);
});

test('자동 결제 푸시 제목(고침 라운드 1 Minor 5): 환불이 필요할 때(테스트 신청에 실제 돈·금액 다름)만 제목 뒤 " ⚠️ 환불 필요" · 그 밖은 "🔁 자동 결제 ○○원" · 카드 1회 제목은 그대로', async () => {
  const sub = subSeed('spush0000001', 'mDj', 'ready', { key_gone: false, billing_key: 'v1.made-up-sealed-0001', key_hash: 'made-up-hash-0001' });
  const subOrder = (id, more = {}) => orderSeed(id, 'mDj', '밤톨', { sub: 'spush0000001', sub_cycle: 1, ...more });
  const cases = [
    ['테스트 신청 + 실제 돈', subOrder('opush0000001', { test_only: true }), {}, '🔁 자동 결제 3,000원 ⚠️ 환불 필요'],
    ['금액 다름', subOrder('opush0000002'), { amount: { total: 9900 } }, '🔁 자동 결제 3,000원 ⚠️ 환불 필요'],
    ['TEST 채널', subOrder('opush0000003'), { channel: { ...BILL_TEST_CHANNEL } }, '🔁 자동 결제 3,000원'],
    ['결제됨', subOrder('opush0000004'), {}, '🔁 자동 결제 3,000원'],
    ['카드 1회 테스트 신청 + 실제 돈', orderSeed('opush0000005', 'mDj', '밤톨', { test_only: true }), {}, '⚠️ 테스트 결제 신청에 실제 결제 3,000원'],
    ['카드 1회 금액 다름', orderSeed('opush0000006', 'mDj', '밤톨'), { amount: { total: 9900 } }, '⚠️ 카드 결제가 신청과 달라요']
  ];
  for (const [what, order, over, want] of cases) {
    const s = setup({ now: NOW, card: SUB_LIVE, subs: [sub], orders: [order] });
    const titles = await pushTitles(s, async () => {
      const m = loadBilling(['finishCard'], { console: quietConsole });
      m.makeHandler({ db: s.db, env: (k) => s.env[k], fetch: s.net.fetch, clock: () => NOW });
      const o = row(s, order.id);
      await m.finishCard(structuredClone(o), NOW, payment(o, over));
    });
    assert.deepEqual(titles, [want], what);
  }
});

test('켜는 사이 가격이 바뀜: 준비 중(0)이 되면 결제하지 않음(P8 — 구독 canceled·last_error price·카드 등록 지움) · 내리면 첫 회차도 내린 값(min(동의한 금액, 지금 가격))', async () => {
  const s = setup({ now: NOW, card: SUB_LIVE });
  const r = ok(await start(s, 'mDj', { plan: 'munchkin', months: 1 }));
  price(s, { munchkin: 0 });
  const k = keyFor(s, r.issue, 'mDj');
  const out = ok(await s.call('mDj', 'sub-key', { id: r.sub.id, billingKey: k.billingKey }));
  assert.equal(out.state, 'failed');
  assert.equal(out.message, NOT_READY);
  assert.equal(posts(s).length, 0, '0원 결제를 하지 않음');
  assert.equal(deletes(s).length, 1);
  const sub = subOf(s, r.sub.id);
  assert.equal(sub.state, 'canceled');
  assert.equal(sub.last_error, 'price');
  assert.equal(sub.key_gone, true);
  assert.equal(row(s, r.order.id).state, 'canceled');
  // 가격을 내림 → 첫 회차 신청 금액·결제 금액도 내린 값 · 동의한 금액(구독 amount)은 그대로
  const t = setup({ now: NOW, card: SUB_LIVE });
  const tr = ok(await start(t, 'mDj', { plan: 'munchkin', months: 1 }));
  price(t, { munchkin: 2500 });
  const tk = keyFor(t, tr.issue, 'mDj');
  assert.equal(ok(await t.call('mDj', 'sub-key', { id: tr.sub.id, billingKey: tk.billingKey })).state, 'active');
  assert.equal(posts(t)[0].body.amount.total, 2500);
  assert.equal(row(t, tr.order.id).amount, 2500);
  assert.equal(row(t, tr.order.id).state, 'paid');
  assert.equal(subOf(t, tr.sub.id).amount, 3000);
  // 가격을 올림 → 동의한 금액 그대로
  const u = setup({ now: NOW, card: SUB_LIVE });
  const ur = ok(await start(u, 'mDj', { plan: 'munchkin', months: 1 }));
  price(u, { munchkin: 4000 });
  const uk = keyFor(u, ur.issue, 'mDj');
  assert.equal(ok(await u.call('mDj', 'sub-key', { id: ur.sub.id, billingKey: uk.billingKey })).state, 'active');
  assert.equal(posts(u)[0].body.amount.total, 3000);
});

test('자동 갱신만 켜기(key): 결제 부름 0번 · 구독 active·cycle 0 · next_at = 끝 3일 전 10시 / 3일 안이면 지금', async () => {
  const s = setup({ now: AFTER_JAN, card: SUB_LIVE, ents: [{ member: 'mDj', product: 'munchkin', until: K('2027-02-15T00:00') }] });
  const r = ok(await start(s, 'mDj', { plan: 'munchkin', months: 1, start: 'key' }));
  const k = keyFor(s, r.issue, 'mDj');
  const out = ok(await s.call('mDj', 'sub-key', { id: r.sub.id, billingKey: k.billingKey }));
  assert.equal(out.state, 'active');
  assert.equal(out.order, undefined);
  assert.equal(posts(s).length, 0);
  const sub = subOf(s, r.sub.id);
  assert.equal(sub.state, 'active');
  assert.equal(sub.cycle, 0);
  assert.equal(sub.next_at, K('2027-02-12T10:00'));
  assert.equal(sub.key_gone, false);
  assert.equal(sub.lock_at, null);
  assert.equal(entOf(s, 'mDj', 'munchkin'), K('2027-02-15T00:00'), '기간 그대로');
  const t = setup({ now: AFTER_JAN, card: SUB_LIVE, ents: [{ member: 'mDj', product: 'munchkin', until: AFTER_JAN + 2 * DAY }] });
  const tr = ok(await start(t, 'mDj', { plan: 'munchkin', months: 1, start: 'key' }));
  const tk = keyFor(t, tr.issue, 'mDj');
  ok(await t.call('mDj', 'sub-key', { id: tr.sub.id, billingKey: tk.billingKey }));
  assert.equal(subOf(t, tr.sub.id).next_at, AFTER_JAN);
});

test('휴대폰 돌아옴(RF1): customer 없이 와도 조회 답 customer 로 첫 결제 · 조회 답에 없으면 화면이 보낸 customer(그 한 번만 — 저장 안 함) · 둘 다 없으면 failed(P3 · last_error customer)', async () => {
  // 조회 답에 있음 + 화면 값도 옴 → 조회 답이 먼저
  const s = setup({ now: NOW, card: SUB_LIVE });
  const given = { fullName: '  다른결제자 \n', phoneNumber: '01099998888', email: 'other-payer@example.com' };
  const a = await turnOn(s, 'mDj', { plan: 'munchkin', months: 1 }, { customer: given });
  assert.equal(ok(a.res).state, 'active');
  assert.deepEqual(posts(s)[0].body.customer, { id: 'mDj', name: { full: PAYER.name }, phoneNumber: PAYER.phone, email: PAYER.email });
  // 조회 답의 customer 에 회원 번호만 있거나(이름·휴대폰·이메일 없음) 모자람 → 화면 값(한 줄로 다듬음)
  //  (issueId·customer.id 는 늘 있어야 붙음 — 전체 검토 고침 2)
  for (const cust of [{ id: 'mDj' }, { id: 'mDj', name: PAYER.name, phoneNumber: PAYER.phone }]) {
    const t = setup({ now: NOW, card: SUB_LIVE });
    const b = await turnOn(t, 'mDj', { plan: 'munchkin', months: 1 }, { key: { customer: cust }, customer: given });
    assert.equal(ok(b.res).state, 'active', JSON.stringify(cust));
    assert.deepEqual(posts(t)[0].body.customer, { id: 'mDj', name: { full: '다른결제자' }, phoneNumber: '01099998888', email: 'other-payer@example.com' });
    assert.equal(subOf(t, b.r.sub.id).customer, null, '저장 안 함');
  }
  // 둘 다 없음(조회 답에는 회원 번호뿐 · 화면 값 없음) → 결제하지 않고 P3 와 같이(last_error customer)
  const u = setup({ now: NOW, card: SUB_LIVE });
  const c = await turnOn(u, 'mDj', { plan: 'munchkin', months: 1 }, { key: { customer: { id: 'mDj' } } });
  const co = ok(c.res);
  assert.equal(co.state, 'failed');
  assert.equal(co.message, P3);
  assert.equal(posts(u).length, 0);
  assert.equal(deletes(u).length, 1);
  const sub = subOf(u, c.r.sub.id);
  assert.equal(sub.state, 'canceled');
  assert.equal(sub.last_error, 'customer');
  assert.equal(sub.key_gone, true);
  assert.equal(row(u, c.r.order.id).state, 'canceled');
  assert.equal(row(u, c.r.order.id).pay_channel, 'NONE');
});

test('새 추억앨범과 함께(시험 14 앞쪽): album·1·newAlbum → 첫 결제 뒤 앨범이 생기고 구독 album = 그 앨범 번호 · next_at 1/28', async () => {
  const s = setup({ now: NOW, card: SUB_LIVE });
  const { r, res } = await turnOn(s, 'mDj', { plan: 'album', months: 1, newAlbum: { label: '먼치', name: '먼치 추억앨범' } });
  assert.equal(r.sub.album, null);
  assert.equal(r.order.newAlbum.label, '먼치');
  const out = ok(res);
  assert.equal(out.state, 'active');
  assert.equal(s.T.bj_albums.length, 1);
  const made = s.T.bj_albums[0].id;
  assert.equal(row(s, r.order.id).album, made);
  assert.equal(subOf(s, r.sub.id).album, made);
  assert.equal(out.sub.album, made);
  assert.equal(s.T.bj_albums[0].paid_until, K('2027-02-01T00:00'));
  assert.equal(subOf(s, r.sub.id).next_at, K('2027-01-29T10:00'));
  assert.ok(s.T.bj_album_owners.some((x) => x.album === made && x.member === 'mDj'));
});

// ================= 두 번 누름·두 탭(RF2) =================

// 가짜 DB 는 답을 바로(마이크로태스크로) 주어 동시에 보낸 두 요청도 하나씩 끝까지 돈다 — 진짜 DB 처럼 문장마다 한 번 기다리게 해서 두 요청이 섞이게 한다
function slowDb(s) {
  const from = s.db.from;
  s.db.from = (name) => {
    const b = from(name);
    const then = b.then;
    b.then = (res, rej) => new Promise((r) => setImmediate(r)).then(() => then(res, rej));
    return b;
  };
}

test('두 번 누름·두 탭(RF2): sub-start 두 번 동시 → 하나 200·하나 409 · 구독 ready 한 줄·기다리는 신청 한 줄', async () => {
  const s = setup({ now: NOW, card: SUB_LIVE });
  slowDb(s);
  const both = await Promise.all([start(s, 'mDj', { plan: 'munchkin', months: 1 }), start(s, 'mDj', { plan: 'munchkin', months: 1 })]);
  assert.deepEqual(both.map((x) => x.status).sort(), [200, 409]);
  assert.equal(both.find((x) => x.status === 409).body.error, CHECKING);
  assert.equal(s.T.bj_subs.filter((x) => x.state === 'ready').length, 1);
  assert.equal(s.T.bj_orders.filter((o) => o.state === 'pending' && o.sub).length, 1);
  const winner = both.find((x) => x.status === 200).body;
  assert.equal(s.T.bj_orders.find((o) => o.state === 'pending').sub, winner.sub.id);
});

test('두 번 누름·두 탭(RF2): A 가 만드는 중(구독은 넣었고 첫 신청 전)에 온 B → 409 · A 의 구독은 그동안 잠겨 있다가(lock_at = 지금) 끝나면 풀림', async () => {
  const s = setup({ now: NOW, card: SUB_LIVE });
  // A 의 첫 신청 넣기를 B 가 끝날 때까지 붙잡아 둔다(B 의 신청은 붙잡지 않음)
  let release, held = false;
  const gate = new Promise((r) => { release = r; });
  const from = s.db.from;
  s.db.from = (name) => {
    const b = from(name);
    if (name === 'bj_orders' && !held) {
      const insert = b.insert;
      b.insert = (v) => { held = true; const x = insert(v); const then = x.then; x.then = (res, rej) => gate.then(() => then(res, rej)); return x; };
    }
    return b;
  };
  const a = start(s, 'mDj', { plan: 'munchkin', months: 1 });
  while (!held) await new Promise((r) => setImmediate(r));
  assert.equal(s.T.bj_subs.length, 1);
  assert.equal(s.T.bj_subs[0].lock_at, NOW, '만드는 동안 잠김');
  const b = await start(s, 'mDj', { plan: 'munchkin', months: 1 });
  assert.equal(b.status, 409);
  assert.equal(b.body.error, CHECKING);
  assert.equal(s.T.bj_subs[0].state, 'ready', 'A 의 구독은 정리되지 않음');
  release();
  const ar = ok(await a);
  assert.equal(ar.sub.state, 'ready');
  assert.equal(s.T.bj_subs.length, 1);
  assert.equal(s.T.bj_subs[0].lock_at, null, '끝나면 풀림');
  assert.equal(s.T.bj_orders.filter((o) => o.state === 'pending').length, 1);
});

test('두 번 누름·두 탭(RF2): 빌링키 없는 앞 ready 는 새 sub-start 가 canceled + 첫 신청 canceled · 그 구독에 늦게 온 sub-key → 그 키 DELETE 한 번·409', async () => {
  const s = setup({ now: NOW, card: SUB_LIVE });
  const a = ok(await start(s, 'mDj', { plan: 'munchkin', months: 1 }));
  const b = ok(await start(s, 'mDj', { plan: 'bundle', months: 1, newAlbum: { label: '먼치', name: '먼치 추억앨범' } }));
  const old = subOf(s, a.sub.id);
  assert.equal(old.state, 'canceled');
  assert.equal(old.canceled, NOW);
  assert.equal(row(s, a.order.id).state, 'canceled');
  assert.equal(row(s, a.order.id).pay_channel, 'NONE');
  assert.equal(subOf(s, b.sub.id).state, 'ready');
  assert.equal(s.T.bj_subs.filter((x) => x.state === 'ready').length, 1);
  assert.equal(s.T.bj_orders.filter((o) => o.state === 'pending').length, 1);
  // 앞(끝난) 구독의 카드 등록 창이 늦게 돌아옴 → 키를 지우고 409 · 결제 없음
  const late = keyFor(s, a.issue, 'mDj');
  const res = await s.call('mDj', 'sub-key', { id: a.sub.id, billingKey: late.billingKey });
  assert.equal(res.status, 409);
  assert.equal(res.body.error, ENDED);
  const d = deletes(s);
  assert.equal(d.length, 1);
  assert.equal(d[0].url, `https://api.portone.io/billing-keys/${encodeURIComponent(late.billingKey)}`);
  assert.equal(posts(s).length, 0);
  assert.equal(subOf(s, a.sub.id).state, 'canceled');
  assert.equal(subOf(s, a.sub.id).lock_at, null);
  assert.equal(subOf(s, a.sub.id).key_gone, true);
  // 멈춘(stopped) 구독도 같음
  const t = setup({ now: NOW, card: SUB_LIVE, subs: [subSeed('sstop0000001', 'mDj', 'stopped', { cycle: 2 })] });
  const tk = keyFor(t, { issueId: subOf(t, 'sstop0000001').issue_id }, 'mDj');
  const tr = await t.call('mDj', 'sub-key', { id: 'sstop0000001', billingKey: tk.billingKey });
  assert.equal(tr.status, 409);
  assert.equal(tr.body.error, ENDED);
  assert.equal(deletes(t).length, 1);
});

test('두 번 누름·두 탭(RF2): 빌링키 있는 앞 ready(첫 결제 확인 중)·처리 중(잠금)인 앞 ready → 새 sub-start 409 · 15분 지난 잠금은 정리', async () => {
  const keyed = subSeed('sprior000001', 'mDj', 'ready', { billing_key: 'v1.made-up-sealed-0001', key_hash: 'made-up-hash-0001', key_gone: false, channel: 'LIVE' });
  const s = setup({ now: NOW, card: SUB_LIVE, subs: [keyed], orders: [orderSeed('oprior000001', 'mDj', '밤톨', { sub: 'sprior000001', sub_cycle: 1 })] });
  const r = await start(s, 'mDj', { plan: 'munchkin', months: 1 });
  assert.equal(r.status, 409);
  assert.equal(r.body.error, CHECKING);
  assert.equal(s.T.bj_subs.length, 1);
  assert.equal(subOf(s, 'sprior000001').state, 'ready');
  assert.equal(row(s, 'oprior000001').state, 'pending');
  const locked = setup({ now: NOW, card: SUB_LIVE, subs: [subSeed('sprior000001', 'mDj', 'ready', { lock_at: NOW - 60000 })] });
  const l = await start(locked, 'mDj', { plan: 'munchkin', months: 1 });
  assert.equal(l.status, 409);
  assert.equal(l.body.error, CHECKING);
  assert.equal(subOf(locked, 'sprior000001').state, 'ready');
  const stale = setup({ now: NOW, card: SUB_LIVE, subs: [subSeed('sprior000001', 'mDj', 'ready', { lock_at: NOW - 16 * 60000 })] });
  ok(await start(stale, 'mDj', { plan: 'munchkin', months: 1 }));
  assert.equal(subOf(stale, 'sprior000001').state, 'canceled');
});

test('sub-key 잠금: 처리 중(15분 안 잠금)이면 409 · 동시에 두 번 → 결제 한 번 · 15분 지난 잠금은 잡음 · 켜진(active·failing) 구독에 → 카드 바꾸기 길(과제 5 — 자세히는 bakje-sub-cancel.test.mjs)', async () => {
  const s = setup({ now: NOW, card: SUB_LIVE });
  const r = ok(await start(s, 'mDj', { plan: 'munchkin', months: 1 }));
  const k = keyFor(s, r.issue, 'mDj');
  subOf(s, r.sub.id).lock_at = NOW - 60000;
  const busy = await s.call('mDj', 'sub-key', { id: r.sub.id, billingKey: k.billingKey });
  assert.equal(busy.status, 409);
  assert.equal(busy.body.error, LOCKED);
  assert.equal(s.net.calls.length, 0);
  assert.equal(subOf(s, r.sub.id).lock_at, NOW - 60000, '남의 잠금은 풀지 않음');
  subOf(s, r.sub.id).lock_at = NOW - 16 * 60000;
  s.net.setDelay(5);
  const two = await Promise.all([s.call('mDj', 'sub-key', { id: r.sub.id, billingKey: k.billingKey }), s.call('mDj', 'sub-key', { id: r.sub.id, billingKey: k.billingKey })]);
  s.net.setDelay(0);
  assert.deepEqual(two.map((x) => x.status).sort(), [200, 409]);
  assert.equal(posts(s).length, 1);
  assert.equal(subOf(s, r.sub.id).state, 'active');
  assert.equal(subOf(s, r.sub.id).lock_at, null);
  // 켜진 구독(과제 5 전에는 409 SUB_ON) → 이제 카드 바꾸기: 새 키 저장 · 실패 중이면 그 자리에서 한 번 결제.
  //  옛 키가 풀 수 없는 잠근 글이면 포트원에서 지우지 못하고 기록만 — 바꾸기는 그대로
  for (const st of ['active', 'failing']) {
    const t = setup({ now: NOW, card: SUB_LIVE, subs: [subSeed('son000000001', 'mDj', st, { billing_key: 'v1.made-up-sealed-0001', key_hash: 'made-up-hash-0001', key_gone: false, cycle: 1, next_at: NOW + DAY })] });
    const tk = keyFor(t, { issueId: subOf(t, 'son000000001').issue_id }, 'mDj');
    const tr = await t.call('mDj', 'sub-key', { id: 'son000000001', billingKey: tk.billingKey });
    assert.equal(tr.status, 200, st);
    assert.equal(tr.body.state, 'active', st);
    assert.equal(deletes(t).length, 0);
    assert.equal(posts(t).length, st === 'failing' ? 1 : 0, st);
    assert.equal(subOf(t, 'son000000001').key_hash, sha(tk.billingKey));
    assert.equal(subOf(t, 'son000000001').lock_at, null);
    assert.ok(t.logs.some((l) => l.includes('자동 갱신: 옛 카드 등록 지우기 son000000001 503')), st + ' — 구독 번호와 함께(전체 검토 고침 4)');
  }
  // 1시간 10번(bjsk:)
  s.db.hits.set('bjsk:mDj', 10);
  assert.equal((await s.call('mDj', 'sub-key', { id: r.sub.id, billingKey: k.billingKey })).status, 429);
});

// ================= finishCard · subPaid =================

test('자기 구독의 키는 절대 안 지움(고침 라운드 2): 같은 키로 again 중 update 가 빗나감(잠금이 다른 요청에 넘어감 · 그 사이 active) → 409 · DELETE 0 · key_gone false · billing_key 그대로', async () => {
  for (const what of ['잠금이 넘어감', 'active 로 바뀜']) {
    const s = setup({ now: NOW, card: SUB_LIVE });
    s.net.chargeWith(() => { s.net.setDown(true); return 'LOST_NONE'; });
    const a = await turnOn(s, 'mDj', { plan: 'munchkin', months: 1 });
    assert.equal(ok(a.res).state, 'pending', what);
    s.net.setDown(false);
    s.net.chargeWith(null);
    const before = structuredClone(subOf(s, a.r.sub.id));
    // again 길의 저장 update(channel·card_label) 바로 앞에 다른 요청이 끼어듦
    const from = s.db.from;
    s.db.from = (name) => {
      const b = from(name);
      if (name === 'bj_subs') {
        const up = b.update;
        b.update = (v) => {
          if ('card_label' in v && !('billing_key' in v)) Object.assign(subOf(s, a.r.sub.id), what === '잠금이 넘어감' ? { lock_at: NOW + 1 } : { state: 'active', cycle: 1 });
          return up(v);
        };
      }
      return b;
    };
    const res = await s.call('mDj', 'sub-key', { id: a.r.sub.id, billingKey: a.k.billingKey });
    assert.equal(res.status, 409, what);
    assert.equal(res.body.error, CHECKING, what);
    assert.equal(deletes(s).length, 0, what + ' 자기 키를 지우지 않음');
    assert.equal(s.net.keys[a.k.billingKey].status, 'ISSUED', what);
    const after = subOf(s, a.r.sub.id);
    assert.equal(after.key_gone, false, what);
    assert.equal(after.billing_key, before.billing_key, what);
    assert.equal(after.key_hash, sha(a.k.billingKey), what);
    assert.equal(posts(s).length, 1, what);
  }
  // 키를 처음 받는 길(again 아님)도 같음: 그 사이 다른 요청이 같은 키를 이 구독에 저장했으면 빗나감 → 409 · 지우지 않음
  const t = setup({ now: NOW, card: SUB_LIVE });
  const r = ok(await start(t, 'mDj', { plan: 'munchkin', months: 1 }));
  const k = keyFor(t, r.issue, 'mDj');
  const from = t.db.from;
  t.db.from = (name) => {
    const b = from(name);
    if (name === 'bj_subs') {
      const up = b.update;
      b.update = (v) => { if ('billing_key' in v && v.billing_key) Object.assign(subOf(t, r.sub.id), { key_gone: false, key_hash: sha(k.billingKey), billing_key: 'v1.stored-by-other-request-0001' }); return up(v); };
    }
    return b;
  };
  const res = await t.call('mDj', 'sub-key', { id: r.sub.id, billingKey: k.billingKey });
  assert.equal(res.status, 409);
  assert.equal(res.body.error, ENDED);
  assert.equal(deletes(t).length, 0);
  assert.equal(subOf(t, r.sub.id).billing_key, 'v1.stored-by-other-request-0001');
  assert.equal(subOf(t, r.sub.id).key_gone, false);
});

test('늦은 결제(lateCard)·같은 회차 두 번째(twiceSub) 푸시 제목(고침 라운드 2): 구독 신청이고 환불이 필요하면 "🔁 자동 결제 ○○원 ⚠️ 환불 필요" · 테스트 돈이면 "🔁 자동 결제 ○○원" · 카드 1회 제목은 그대로', async () => {
  const sub = subSeed('slate0000001', 'mDj', 'canceled', { canceled: NOW - 1000 });
  const cases = [
    ['구독 늦은 결제 LIVE', orderSeed('olate0000001', 'mDj', '밤톨', { sub: 'slate0000001', sub_cycle: 1, state: 'canceled', done: NOW - 1000, pay_channel: 'NONE' }), {}, '🔁 자동 결제 3,000원 ⚠️ 환불 필요'],
    ['구독 늦은 결제 TEST', orderSeed('olate0000002', 'mDj', '밤톨', { sub: 'slate0000001', sub_cycle: 1, state: 'canceled', done: NOW - 1000, pay_channel: 'NONE' }), { channel: { ...BILL_TEST_CHANNEL } }, '🔁 자동 결제 3,000원'],
    ['카드 1회 늦은 결제 LIVE', orderSeed('olate0000003', 'mDj', '밤톨', { state: 'canceled', done: NOW - 1000 }), {}, '⚠️ 취소한 신청에 결제 3,000원']
  ];
  for (const [what, order, over, want] of cases) {
    const s = setup({ now: NOW, card: SUB_LIVE, subs: [sub], orders: [order] });
    const titles = await pushTitles(s, async () => {
      const m = loadBilling(['finishCard'], { console: quietConsole });
      m.makeHandler({ db: s.db, env: (k) => s.env[k], fetch: s.net.fetch, clock: () => NOW });
      const o = row(s, order.id);
      const r = await m.finishCard(structuredClone(o), NOW, payment(o, over));
      assert.equal(r.state, 'failed', what);
    });
    assert.deepEqual(titles, [want], what);
    if (order.sub) assert.equal(s.net.hooks[0].split('\n')[0], '🔁 자동 결제 3,000원', what + ' 알림 첫 줄');
  }
  // twiceSub(LIVE) — 같은 회차가 이미 paid
  const twiceSubRow = subSeed('stwice000009', 'mDj', 'active', { billing_key: 'v1.made-up-sealed-0001', key_hash: 'made-up-hash-0001', key_gone: false, cycle: 1 });
  const s = setup({ now: NOW, card: SUB_LIVE, subs: [twiceSubRow], orders: [
    orderSeed('otwice000091', 'mDj', '밤톨', { sub: 'stwice000009', sub_cycle: 1, state: 'paid', done: NOW - 1000, pay_channel: 'LIVE' }),
    orderSeed('otwice000092', 'mDj', '밤톨', { sub: 'stwice000009', sub_cycle: 1 })] });
  const titles = await pushTitles(s, async () => {
    const m = loadBilling(['finishCard'], { console: quietConsole });
    m.makeHandler({ db: s.db, env: (k) => s.env[k], fetch: s.net.fetch, clock: () => NOW });
    const o = row(s, 'otwice000092');
    assert.equal((await m.finishCard(structuredClone(o), NOW, payment(o))).state, 'twice');
  });
  assert.deepEqual(titles, ['🔁 자동 결제 3,000원 ⚠️ 환불 필요']);
  assert.equal(s.net.hooks[0].split('\n')[0], '⚠️ 같은 회차에 결제가 두 번 — 환불 필요', '디스코드 첫 줄은 과제 글 그대로');
});

test('finishCard 같은 회차 두 번째 성공(bj_orders_sub_once 23505 → twiceSub): 그 신청 canceled·note·pay_channel·pay_at · 기간 안 늘림 · LIVE 면 환불 알림 / TEST 면 알림 없음', async () => {
  const sub = subSeed('stwice000001', 'mDj', 'active', { billing_key: 'v1.made-up-sealed-0001', key_hash: 'made-up-hash-0001', key_gone: false, cycle: 1, next_at: K('2027-01-28T10:00') });
  const first = orderSeed('otwice000001', 'mDj', '밤톨', { sub: 'stwice000001', sub_cycle: 1, state: 'paid', done: NOW - 30000, pay_channel: 'LIVE', pay_at: NOW - 30000 });
  for (const [what, channel] of [['LIVE', undefined], ['TEST', { ...BILL_TEST_CHANNEL }]]) {
    const s = setup({ now: NOW, card: SUB_LIVE, subs: [sub], orders: [first, orderSeed('otwice000002', 'mDj', '밤톨', { sub: 'stwice000001', sub_cycle: 1 })],
      ents: [{ member: 'mDj', product: 'munchkin', until: K('2027-01-31T00:00') }] });
    const m = loadBilling(['finishCard'], { console: quietConsole });
    m.makeHandler({ db: s.db, env: (k) => s.env[k], fetch: s.net.fetch, clock: () => NOW });
    const o = row(s, 'otwice000002');
    const p = payment(o, { paidAt: '2026-11-30T03:00:00Z', ...(channel ? { channel } : {}) });
    const r = await m.finishCard(structuredClone(o), NOW, p);
    assert.equal(r.state, 'twice', what);
    const after = row(s, 'otwice000002');
    assert.equal(after.state, 'canceled', what);
    assert.equal(after.note, '같은 회차 두 번째 결제', what);
    assert.equal(after.pay_channel, what, what);
    assert.equal(after.pay_at, Date.parse('2026-11-30T03:00:00Z'), what);
    assert.equal(row(s, 'otwice000001').state, 'paid', what);
    assert.equal(entOf(s, 'mDj', 'munchkin'), K('2027-01-31T00:00'), what + ' 기간 안 늘림');
    const twice = s.net.hooks.filter((t) => t.includes('⚠️ 같은 회차에 결제가 두 번 — 환불 필요'));
    assert.equal(twice.length, what === 'LIVE' ? 1 : 0, what);
  }
});

test('subPaid: 조건부(cycle = 회차 − 1) — 두 번 불려도 한 번 · next_at = nextAtOf(max(지금 끝, expectedEnd))(P5) · 앨범 채움 · 끈 구독은 회차만(M2)', async () => {
  const subs = [
    subSeed('spaid0000001', 'mDj', 'ready', { plan: 'album', amount: 3000, key_gone: false, tries: 2, last_error: 'card' }),
    subSeed('spaid0000002', 'mEtc', 'canceled', { canceled: NOW - 1000, next_at: null })
  ];
  const albums = [{ ...ALBUM, paid_until: K('2027-01-31T00:00') }];
  const orders = [orderSeed('opaid0000001', 'mDj', '밤톨', { plan: 'album', sub: 'spaid0000001', sub_cycle: 1, state: 'paid', album: 'amunchi' }),
    orderSeed('opaid0000002', 'mEtc', '달무리', { sub: 'spaid0000002', sub_cycle: 1, state: 'paid' })];
  const s = setup({ now: NOW, card: SUB_LIVE, subs, albums, owners: [OWN], orders, ents: [{ member: 'mDj', product: 'album', until: K('2027-01-31T00:00') }] });
  const m = loadBilling(['subPaid'], { console: quietConsole });
  m.makeHandler({ db: s.db, env: (k) => s.env[k], fetch: s.net.fetch, clock: () => NOW });
  // expectedEnd(3/2)가 지금 끝(1/31)보다 늦으면 그날 기준(기간 늘리기가 실패해도 곧바로 또 결제하지 않게)
  await m.subPaid(structuredClone(subOf(s, 'spaid0000001')), row(s, 'opaid0000001'), K('2027-03-02T00:00'), NOW);
  let x = subOf(s, 'spaid0000001');
  assert.equal(x.cycle, 1);
  assert.equal(x.state, 'active');
  assert.equal(x.tries, 0);
  assert.equal(x.last_error, '');
  assert.equal(x.album, 'amunchi', '구독 album 이 비었으면 신청 album 으로 채움');
  assert.equal(x.next_at, K('2027-02-27T10:00'));
  // 두 번째: 회차 조건이 안 맞아 그대로
  await m.subPaid(structuredClone(x), row(s, 'opaid0000001'), K('2027-06-01T00:00'), NOW);
  x = subOf(s, 'spaid0000001');
  assert.equal(x.cycle, 1);
  assert.equal(x.next_at, K('2027-02-27T10:00'));
  // 지금 끝이 더 늦으면 그날 기준
  const t = setup({ now: NOW, card: SUB_LIVE, subs: [subSeed('spaid0000003', 'mDj', 'active', { cycle: 3, key_gone: false })],
    orders: [orderSeed('opaid0000003', 'mDj', '밤톨', { sub: 'spaid0000003', sub_cycle: 4, state: 'paid' })], ents: [{ member: 'mDj', product: 'munchkin', until: K('2027-05-01T00:00') }] });
  const mt = loadBilling(['subPaid'], { console: quietConsole });
  mt.makeHandler({ db: t.db, env: (k) => t.env[k], fetch: t.net.fetch, clock: () => NOW });
  await mt.subPaid(structuredClone(subOf(t, 'spaid0000003')), row(t, 'opaid0000003'), K('2027-03-02T00:00'), NOW);
  assert.equal(subOf(t, 'spaid0000003').cycle, 4);
  assert.equal(subOf(t, 'spaid0000003').next_at, K('2027-04-28T10:00'));
  // M2: 끈 구독은 회차만 맞추고 상태·다음 결제는 그대로
  await m.subPaid(structuredClone(subOf(s, 'spaid0000002')), row(s, 'opaid0000002'), K('2027-01-31T00:00'), NOW);
  const c = subOf(s, 'spaid0000002');
  assert.equal(c.cycle, 1);
  assert.equal(c.state, 'canceled');
  assert.equal(c.next_at, null);
});

// ================= 기록 · 비밀 =================

test('기록 남김: logs 에 billing-key fields 한 줄(값 없이 true/false 만) — 조회 답에 무엇이 남는지(Task 13 이 봄)', async () => {
  const s = setup({ now: NOW, card: SUB_LIVE });
  await turnOn(s, 'mDj', { plan: 'munchkin', months: 1 });
  const lines = s.logs.filter((l) => l.startsWith('billing-key fields'));
  assert.equal(lines.length, 1);
  const f = JSON.parse(lines[0].slice('billing-key fields'.length).trim());
  assert.deepEqual(f, { issueId: true, customerId: true, name: true, phone: true, email: true, cardNumber: true });
  const t = setup({ now: NOW, card: SUB_LIVE });
  await turnOn(t, 'mDj', { plan: 'munchkin', months: 1 }, { key: { customer: { id: 'mDj' }, methods: [{ type: 'BillingKeyPaymentMethodCard', card: { name: '먼치카드' } }] },
    customer: { fullName: '다른결제자', phoneNumber: '01099998888', email: 'other-payer@example.com' } });
  const g = JSON.parse(t.logs.find((l) => l.startsWith('billing-key fields')).slice('billing-key fields'.length).trim());
  assert.deepEqual(g, { issueId: true, customerId: true, name: false, phone: false, email: false, cardNumber: false });
  assert.equal(subOf(t, t.T.bj_subs[0].id).card_label, '먼치카드', '번호가 없으면 이름만');
  // 두 칸(issueId·customer.id)이 없는 답도 기록은 남김(거절 전에) — 400(전체 검토 고침 2)
  const u = setup({ now: NOW, card: SUB_LIVE });
  const none = await turnOn(u, 'mDj', { plan: 'munchkin', months: 1 }, { key: { issueId: undefined, customer: undefined, methods: [] } });
  assert.equal(none.res.status, 400);
  const h = JSON.parse(u.logs.find((l) => l.startsWith('billing-key fields')).slice('billing-key fields'.length).trim());
  assert.deepEqual(h, { issueId: false, customerId: false, name: false, phone: false, email: false, cardNumber: false });
});

test('비밀 안 샘(시험 15): 성공·거절·끊김·늦은 키·화면이 보낸 결제하는 분 — 답·알림·기록 어디에도 빌링키·이름·휴대폰·이메일 없음 · 답에 비밀 칸 이름 없음', async () => {
  const s = setup({ now: NOW, card: SUB_LIVE, albums: [ALBUM], owners: [OWN] });
  const words = [];
  const a = await turnOn(s, 'mDj', { plan: 'bundle', months: 1 });
  ok(a.res);
  words.push(a.k.billingKey);
  s.net.chargeWith(() => 'FAILED');
  const b = await turnOn(s, 'mEtc', { plan: 'munchkin', months: 1 }, { key: { customer: { id: 'mEtc' } }, customer: { fullName: '다른결제자', phoneNumber: '01099998888', email: 'other-payer@example.com' } });
  assert.equal(ok(b.res).state, 'failed');
  words.push(b.k.billingKey);
  s.net.chargeWith(() => { s.net.setDown(true); return 'LOST_NONE'; });
  const c = await turnOn(s, 'mKg', { plan: 'munchkin', months: 1 });
  assert.equal(ok(c.res).state, 'pending');
  s.net.setDown(false);
  s.net.chargeWith(null);
  words.push(c.k.billingKey);
  // 거절 길: 남의 키·끝난 구독에 늦은 키
  const d = ok(await start(s, 'mOp', { plan: 'munchkin', months: 1 }));
  const wrong = keyFor(s, d.issue, 'mOp', { issueId: 'mk-iother000000' });
  assert.equal((await s.call('mOp', 'sub-key', { id: d.sub.id, billingKey: wrong.billingKey })).status, 400);
  words.push(wrong.billingKey);
  const late = keyFor(s, b.r.issue, 'mEtc');
  assert.equal((await s.call('mEtc', 'sub-key', { id: b.r.sub.id, billingKey: late.billingKey })).status, 409);
  words.push(late.billingKey);
  ok(await s.call('mDj', 'info'));
  assertNoSecrets(s, [...words, PAYER.name, PAYER.phone, PAYER.email, '다른결제자', '01099998888', 'other-payer@example.com']);
  const text = JSON.stringify(s.bodies);
  for (const col of ['billing_key', 'key_hash', 'v1.']) assert.ok(!text.includes(col), col);
});
