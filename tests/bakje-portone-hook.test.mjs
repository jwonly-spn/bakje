// 함수 bakje-billing v7 포트원 웹훅(과제 6) 시험: node --test tests/bakje-portone-hook.test.mjs
// POST /bakje-billing/portone-hook — Standard Webhooks 서명(webhook-id·webhook-timestamp 초·webhook-signature 의 v1,<base64> 여럿) · 5분 · 본문 4096 · 비밀 값 PORTONE_WEBHOOK_SECRET
//  · Transaction.Paid(포트원에 다시 물어 finishCard — 구독 회차면 subPaid) · Transaction.Cancelled·PartialCancelled(paid 신청이면 운영자 알림 한 번)
//  · BillingKey.Deleted(다시 물어 DELETED 면 그 키를 쥔 구독 정리 — 켜진 구독은 멈춤 + 알림) · 모르는 type 은 아무것도 안 함.
// 기준: 기획/정기결제-20261123/계획.md Task 6 · 설계안 6-4 · 사전 점검 H2·H3·M2 · 장부 Task 6 판정(404 하루 · expectedEnd · 우리가 지우는 키 · 서명 전엔 DB·포트원 없음).
// 이름·키·카드·결제자·웹훅 비밀은 모두 지어낸 시험 값이에요(진짜 비밀 값 아님).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  loadBilling, fakeDb, setupBilling as setup, webhookRequest, billingKey, payment, ok, row, entOf, sha, assertNoSecrets,
  LIVE, SUB_LIVE, PAYER, MEMBERS, DAY, AFTER_DEC, PAID_FROM, SUB_DATA_KEY, WEBHOOK_SECRET, RENEW_KEY, SECRET, STORE, BILL_LIVE_CHANNEL, URL_FN
} from './helpers/billing-fakes.mjs';

const K = (s) => Date.parse(s + ':00+09:00');   // 'YYYY-MM-DDTHH:mm' 한국 시각
const NOW = K('2027-01-28T10:00');               // 1/1 전에 켠 1개월 자동 갱신의 다음 결제(설계안 4장)
const END = K('2027-01-31T00:00');
const MUNCHKIN_END = [{ member: 'mDj', product: 'munchkin', until: END }];
const PAID = 'Transaction.Paid';
const ZERO = { ok: true, charged: 0, failed: 0, moved: 0, stopped: 0, cleaned: 0, skipped: 0, errors: 0 };   // renew-run 답(skipped·errors — 전체 검토 고침 6)
const CANCEL_HEAD = '↩️ 카드 결제가 취소됐어요 — 이용 기간은 그대로예요';
const KEY_GONE_HEAD = '⚠️ 등록 카드가 지워져 자동 갱신 멈춤';
const LATE = '⚠️ 취소한 신청에 결제가 들어왔어요 — 환불 필요';
const OTHER_SECRET = 'whsec_' + Buffer.from('another-webhook-secret-for-test-only').toString('base64');
const SECRET_WORDS = [WEBHOOK_SECRET, WEBHOOK_SECRET.slice('whsec_'.length), 'portone-webhook-secret-for-test-only', OTHER_SECRET, SECRET];

// 잠근 빌링키(setupBilling 과 같은 SUB_DATA_KEY — 함수가 풀어 씀)
const sealer = loadBilling(['sealText']);
sealer.makeHandler({ db: fakeDb({}), env: (k) => ({ SUB_DATA_KEY })[k] });
// 켜진 구독 한 줄 + 그 빌링키(포트원 조회 답 — 결제하는 분 PAYER, 정기결제 LIVE 채널)
async function liveSub(id, member, now, more = {}, keyOver = {}) {
  const k = billingKey(keyOver);
  return {
    k, row: {
      id, member, plan: 'munchkin', months: 1, amount: 3000, album: null, state: 'active', billing_key: await sealer.sealText(k.billingKey), key_hash: sha(k.billingKey), key_gone: false,
      issue_id: 'mk-i' + id.slice(1).padEnd(11, '0').slice(0, 11), card_label: '먼치카드 ****1234', customer: null, channel: 'LIVE', test_only: false, cycle: 1, next_at: now, tries: 0,
      lock_at: null, notice_at: null, last_error: '', agreed_at: now - 40 * DAY, agreed_ver: 'sub-1', created: now - 40 * DAY, canceled: null, ...more
    }
  };
}
// subs: [[id, member, 칸 덮기?, 빌링키 덮기?]] — 빌링키는 가짜 포트원에 넣는다
async function prep(now, { subs = [], ...opts } = {}) {
  const made = await Promise.all(subs.map(([id, member, more, keyOver]) => liveSub(id, member, now, more, keyOver)));
  const s = setup({ now, card: SUB_LIVE, subs: made.map((x) => x.row), ...opts });
  for (const x of made) s.net.keys[x.k.billingKey] = x.k;
  return { s, keys: made.map((x) => x.k) };
}
const orderSeed = (id, member, nick, more = {}) => ({ id, member, nick, plan: 'munchkin', months: 1, amount: 3000, payer: nick + '0000', created: NOW - 60000, pay: 'card', pay_id: 'mk-' + id, ...more });
// 카드 1회 신청 하나(실제 결제 채널 — mode live)
async function cardOrder(opts = {}) {
  const s = setup({ card: LIVE, now: AFTER_DEC, ...opts });
  const o = ok(await s.call('mDj', 'card-start', { plan: 'munchkin', months: 1 })).order;
  return { s, o, pid: 'mk-' + o.id };
}
// 자동 갱신 회차 결제(정기결제 LIVE 채널)의 포트원 조회 답
const subPayment = (o, over = {}) => payment(o, { channel: { ...BILL_LIVE_CHANNEL }, ...over });
const subOf = (s, id) => s.T.bj_subs.find((x) => x.id === id);
const subOrders = (s, id) => s.T.bj_orders.filter((o) => o.sub === id);
const posts = (s) => s.net.calls.filter((c) => c.method === 'POST' && c.url.endsWith('/billing-key'));
const deletes = (s) => s.net.calls.filter((c) => c.method === 'DELETE');
const keyGets = (s) => s.net.calls.filter((c) => c.method === 'GET' && c.url.includes('/billing-keys/'));
const payGets = (s) => s.net.calls.filter((c) => c.method === 'GET' && c.url.includes('/payments/'));
const said = (s, head) => s.net.hooks.filter((t) => t.startsWith(head));
const run = async (s) => ok(await s.renew());
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const snap = (s) => JSON.stringify([s.T.bj_subs, s.T.bj_orders, s.T.bj_entitlements, s.T.bj_albums]);
// 서명이 맞기 전엔 DB 를 한 번도 부르지 않는지 — 함수가 쓰는 db 의 from·rpc 를 센다(같은 물건을 함수가 쥐고 있음)
//  tables·rpcs = 부른 표 이름·fp_hit 열쇠(401 이면 하루 한 번 알림용 fp_hit 와 알림 보내기만 — 전체 검토 고침 3)
function spy(s) {
  const n = { db: 0, tables: [], rpcs: [] };
  const from = s.db.from, rpc = s.db.rpc;
  s.db.from = (...a) => { n.db++; n.tables.push(a[0]); return from(...a); };
  s.db.rpc = (...a) => { n.db++; n.rpcs.push(a[1]?.p_key); return rpc(...a); };
  return n;
}
// 웹훅 요청의 머리말을 바꿔 다시 만듦(over 의 값이 null 이면 그 머리말 뺌)
async function reHead(req, over) {
  const h = new Headers(req.headers);
  for (const [k, v] of Object.entries(over)) { if (v == null) h.delete(k); else h.set(k, v); }
  return new Request(req.url, { method: 'POST', headers: h, body: await req.text() });
}
async function send(s, req) {
  const res = await s.handler(req);
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  s.bodies.push(body);
  return { status: res.status, body };
}
// 답·알림·기록 어디에도 웹훅 비밀·포트원 열쇠·빌링키·결제하는 분이 없음 + 답에 비밀 칸 이름·잠근 글 없음
function noSecrets(s, keys = [], more = []) {
  assertNoSecrets(s, [...SECRET_WORDS, ...keys.map((k) => k.billingKey), PAYER.name, PAYER.phone, PAYER.email, RENEW_KEY, ...more]);
  const text = JSON.stringify(s.bodies);
  for (const word of ['billing_key', 'key_hash', '"customer"', 'v1.', 'v1,']) assert.ok(!text.includes(word), word);
}

// ================= 서명 =================

test('서명 맞음: 결제가 끝난 카드 1회 신청(결제창을 닫아 버림)에 Transaction.Paid → 200 {ok:true} · 서버가 포트원에 다시 물어 paid · 이용 기간 1/1 부터 30일 · 💳 알림 한 번 · 그 뒤 card-done 은 끝난 신청 그대로', async () => {
  const { s, o, pid } = await cardOrder();
  s.net.payments[pid] = payment(o);
  const r = await s.hook(PAID, { paymentId: pid, transactionId: 'tx-test-1' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  const saved = row(s, o.id);
  assert.equal(saved.state, 'paid');
  assert.equal(saved.pay_channel, 'LIVE');
  assert.equal(saved.done, AFTER_DEC);
  assert.equal(entOf(s, 'mDj', 'munchkin'), PAID_FROM + 30 * DAY);
  assert.deepEqual(s.net.calls.map((c) => `${c.method} ${c.url}`), [`GET https://api.portone.io/payments/${pid}`]);
  assert.equal(s.net.calls[0].auth, 'PortOne ' + SECRET);
  assert.equal(said(s, '💳 카드 결제 3,000원').length, 1);
  const done = ok(await s.call('mDj', 'card-done', { id: o.id }));
  assert.equal(done.state, 'paid');
  assert.equal(entOf(s, 'mDj', 'munchkin'), PAID_FROM + 30 * DAY, '두 번 늘지 않음');
  assert.equal(said(s, '💳').length, 1);
  // 길: 끝의 / 는 같은 길 · GET 은 없는 길(404) · OPTIONS 는 204
  const t = await cardOrder();
  t.s.net.payments[t.pid] = payment(t.o);
  const slash = webhookRequest(PAID, { paymentId: t.pid }, { now: t.s.now() });
  assert.deepEqual(ok(await send(t.s, new Request(URL_FN + '/portone-hook/', { method: 'POST', headers: slash.headers, body: await slash.text() }))), { ok: true });
  assert.equal(row(t.s, t.o.id).state, 'paid');
  assert.equal((await t.s.get('portone-hook')).status, 404);
  assert.equal((await t.s.handler(new Request(URL_FN + '/portone-hook', { method: 'OPTIONS' }))).status, 204);
  noSecrets(s);
  noSecrets(t.s);
});

test('비밀 값 모양: whsec_ 없이 base64 만이어도 같은 열쇠 · 서명이 여럿(열쇠 바꾸는 중)이면 하나라도 맞으면 됨 · 시각은 5분 딱(앞·뒤)까지 받음', async () => {
  const a = await cardOrder({ env: { PORTONE_WEBHOOK_SECRET: WEBHOOK_SECRET.slice('whsec_'.length) } });
  a.s.net.payments[a.pid] = payment(a.o);
  assert.deepEqual(ok(await a.s.hook(PAID, { paymentId: a.pid })), { ok: true });
  assert.equal(row(a.s, a.o.id).state, 'paid');
  // 서명 여럿: 틀린 v1 · 다른 판 v2 · 맞는 v1(맨 뒤)
  const b = await cardOrder();
  b.s.net.payments[b.pid] = payment(b.o);
  const req = webhookRequest(PAID, { paymentId: b.pid }, { now: b.s.now() });
  const right = req.headers.get('webhook-signature');
  const wrong = 'v1,' + crypto.randomBytes(32).toString('base64');
  assert.deepEqual(ok(await send(b.s, await reHead(req, { 'webhook-signature': `${wrong} v2,${right.slice(3)} ${right}` }))), { ok: true });
  assert.equal(row(b.s, b.o.id).state, 'paid');
  // 5분 딱 앞 · 딱 뒤
  for (const shift of [-5 * 60000, 5 * 60000]) {
    const c = await cardOrder();
    c.s.net.payments[c.pid] = payment(c.o);
    assert.deepEqual(ok(await c.s.hook(PAID, { paymentId: c.pid }, { at: c.s.now() + shift })), { ok: true }, String(shift));
    assert.equal(row(c.s, c.o.id).state, 'paid', String(shift));
  }
  noSecrets(a.s);
  noSecrets(b.s, [], [right.slice(3)]);
});

test('서명 틀림·5분 넘음·머리말 없음 → 401 {ok:false} · 비밀 값 없음 → 503 · 4097자 → 413 — 모두 표·포트원을 건드리지 않고 아무것도 안 바뀜(401 은 하루 한 번 알림만 — 전체 검토 고침 3)', async () => {
  const { s, o, pid } = await cardOrder();
  s.net.payments[pid] = payment(o);
  const before = snap(s);
  const n = spy(s);
  const now = s.now();
  const data = { paymentId: pid };
  const good = () => webhookRequest(PAID, data, { now, id: 'msg_test_fixed_0001' });
  const sig = good().headers.get('webhook-signature');
  const flip = (t) => t.slice(0, -2) + (t.at(-2) === 'A' ? 'B' : 'A') + t.at(-1);   // 길이는 같고 한 글자만 다름
  const cases = [
    ['다른 비밀로 서명', webhookRequest(PAID, data, { now, secret: OTHER_SECRET })],
    ['서명한 뒤 본문 바꿈', webhookRequest(PAID, data, { now, tamper: true })],
    ['서명한 뒤 본문 끝에 빈칸', webhookRequest(PAID, data, { now, tamper: (t) => t + ' ' })],
    ['5분 1초 전', webhookRequest(PAID, data, { now, at: now - 301000 })],
    ['5분 1초 뒤', webhookRequest(PAID, data, { now, at: now + 301000 })],
    ['머리말 없음', webhookRequest(PAID, data, { now, bare: true })],
    ['webhook-id 없음', await reHead(good(), { 'webhook-id': null })],
    ['webhook-timestamp 없음', await reHead(good(), { 'webhook-timestamp': null })],
    ['webhook-signature 없음', await reHead(good(), { 'webhook-signature': null })],
    ['다른 webhook-id(서명은 그대로)', await reHead(good(), { 'webhook-id': 'msg_test_other_0001' })],
    ['다른 시각(서명은 그대로)', await reHead(good(), { 'webhook-timestamp': String(Math.floor(now / 1000) - 1) })],
    ['시각이 숫자가 아님', await reHead(good(), { 'webhook-timestamp': 'abc' })],
    ['시각이 소수', await reHead(good(), { 'webhook-timestamp': String(Math.floor(now / 1000)) + '.0' })],
    ['v1 아닌 판만', await reHead(good(), { 'webhook-signature': 'v2,' + sig.slice(3) })],
    ['쉼표 없음', await reHead(good(), { 'webhook-signature': 'v1' + sig.slice(3) })],
    ['길이만 같고 한 글자 틀림', await reHead(good(), { 'webhook-signature': 'v1,' + flip(sig.slice(3)) })],
    ['서명 앞부분만', await reHead(good(), { 'webhook-signature': sig.slice(0, 20) })],
    ['빈 서명', await reHead(good(), { 'webhook-signature': 'v1,' })],
    ['틀린 서명 여럿', await reHead(good(), { 'webhook-signature': `v1,${flip(sig.slice(3))} v1,${crypto.randomBytes(32).toString('base64')}` })],
    // 본문 type 이 무엇이든(모르는 type·이상한 본문도) 서명이 먼저
    ['모르는 type · 머리말 없음', webhookRequest('Something.Else', {}, { now, bare: true })],
    ['이상한 본문 · 다른 비밀', webhookRequest('', {}, { now, raw: 'not json', secret: OTHER_SECRET })],
    ['빈 본문 · 머리말 없음', webhookRequest('', {}, { now, raw: '', bare: true })]
  ];
  for (const [what, req] of cases) {
    const r = await send(s, req);
    assert.equal(r.status, 401, what);
    assert.deepEqual(r.body, { ok: false }, what);
  }
  // 401 마다 fp_hit(bj401:hook) 한 번 · 알림은 하루 한 번(그때만 운영자 알림이 읽는 표) — 신청·구독·기간 표는 부르지 않음
  assert.deepEqual(n.rpcs, cases.map(() => 'bj401:hook'), '401 마다 하루 한 번 세기만');
  assert.ok(n.tables.every((x) => ['bj_members', 'bj_push_subs', 'bj_orders'].includes(x)), '알림 보내기가 읽는 표만: ' + n.tables.join(','));
  assert.equal(s.net.calls.length, 0, '서명이 맞기 전엔 포트원을 부르지 않음');
  assert.equal(snap(s), before);
  assert.equal(s.net.hooks.length, 1, '운영자 알림은 하루 한 번');
  assert.equal(s.net.hooks[0].split('\n')[0], '⚠️ 포트원 웹훅 서명이 맞지 않아요 — 비밀 값을 확인해 주세요');
  assert.equal(s.logs.filter((l) => l.startsWith('portone 웹훅 401 ')).length, cases.length, '401 마다 값 없이 한 줄');
  const seen = n.db;
  // 본문 4097자 → 413(서명이 맞아도 · 머리말이 없어도 — 크기를 먼저 봄) · 4096자는 받음
  const sized = (len) => {
    const base = JSON.stringify({ type: 'Transaction.Ready', data: { storeId: STORE, paymentId: pid, pad: '' } });
    const text = JSON.stringify({ type: 'Transaction.Ready', data: { storeId: STORE, paymentId: pid, pad: 'x'.repeat(len - base.length) } });
    assert.equal(text.length, len);
    return text;
  };
  for (const req of [webhookRequest('', {}, { now, raw: sized(4097) }), webhookRequest('', {}, { now, raw: sized(4097), bare: true }), webhookRequest('', {}, { now, raw: sized(9000) })]) {
    const r = await send(s, req);
    assert.equal(r.status, 413);
    assert.deepEqual(r.body, { ok: false });
  }
  assert.equal(n.db, seen, '413 은 DB 를 부르지 않음');
  assert.deepEqual(ok(await send(s, webhookRequest('', {}, { now, raw: sized(4096) }))), { ok: true });
  assert.equal(s.net.calls.length, 0);
  assert.equal(snap(s), before);
  // 비밀 값 없음·빈 값·모양이 다름 → 503(서명이 맞아도) · DB·포트원 없음 · 기록에 비밀 글자 없음
  for (const value of ['', '   ', 'whsec_!!!!', 'whsec_']) {
    const t = await cardOrder({ env: { PORTONE_WEBHOOK_SECRET: value } });
    t.s.net.payments[t.pid] = payment(t.o);
    const m = spy(t.s);
    const r = await t.s.hook(PAID, { paymentId: t.pid });
    assert.equal(r.status, 503, JSON.stringify(value));
    assert.deepEqual(r.body, { ok: false });
    assert.equal(m.db, 0);
    assert.equal(t.s.net.calls.length, 0);
    assert.equal(row(t.s, t.o.id).state, 'pending');
    assert.ok(t.s.logs.some((l) => l.includes('PORTONE_WEBHOOK_SECRET')), '기록: 비밀 값 이름만');
    noSecrets(t.s);
  }
  // 그 뒤 맞는 요청은 그대로 됨
  assert.deepEqual(ok(await send(s, good())), { ok: true });
  assert.equal(row(s, o.id).state, 'paid');
  noSecrets(s, [], [sig.slice(3)]);
});

test('처리하다 포트원·DB 를 못 부르면 503 {ok:false}(포트원이 다시 보냄 — 늦은 결제를 잃지 않게) · 다시 오면 그때 한 번만 마침 · 취소는 한 번만 세기를 쓰기 전이라 다시 올 때 알림 · 빌링키도 같음 · 기록엔 type·상태 숫자만', async () => {
  const { s, o, pid } = await cardOrder();
  s.net.payments[pid] = payment(o);
  s.net.setDown(true);
  const r = await s.hook(PAID, { paymentId: pid }, { id: 'msg_down_0001' });
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { ok: false });
  assert.equal(row(s, o.id).state, 'pending');
  s.net.setDown(false);
  assert.deepEqual(ok(await s.hook(PAID, { paymentId: pid }, { id: 'msg_down_0001' })), { ok: true });
  assert.equal(row(s, o.id).state, 'paid');
  assert.equal(entOf(s, 'mDj', 'munchkin'), PAID_FROM + 30 * DAY);
  assert.equal(said(s, '💳').length, 1);
  // DB 고장(신청 표 읽기 오류) → 503
  const from = s.db.from;
  const broken = () => { const b = new Proxy({}, { get: (_, k) => (k === 'then' ? (res) => res({ data: null, error: { code: 'XX000', message: '시험: DB 고장' } }) : () => b) }); return b; };
  s.db.from = (name) => (name === 'bj_orders' ? broken() : from(name));
  assert.equal((await s.hook(PAID, { paymentId: pid })).status, 503);
  s.db.from = from;
  // 취소: 조회 고장 → 503 · 한 번만 세기 안 씀 → 다시 오면 알림 한 번
  s.net.payments[pid] = payment(o, { status: 'CANCELLED', amount: { total: 3000, taxFree: 0, vat: 0, supply: 3000, discount: 0, paid: 0, cancelled: 3000, cancelledTaxFree: 0 } });
  s.net.setDown(true);
  assert.equal((await s.hook('Transaction.Cancelled', { paymentId: pid }, { id: 'msg_down_0002' })).status, 503);
  assert.ok(!s.db.hits.has('bjwh:msg_down_0002'));
  s.net.setDown(false);
  for (let i = 0; i < 2; i++) ok(await s.hook('Transaction.Cancelled', { paymentId: pid }, { id: 'msg_down_0002' }));
  assert.equal(said(s, '↩️').length, 1);
  assert.equal(row(s, o.id).state, 'paid');
  assert.ok(s.logs.some((l) => l.includes('portone 웹훅') && l.includes('Transaction.Paid') && l.includes('503')));
  noSecrets(s);
  // 빌링키: 조회 고장 → 503 · 그대로 → 다시 → 멈춤 한 번
  const { s: t, keys } = await prep(K('2027-01-20T12:00'), { subs: [['sactive00001', 'mDj', { next_at: NOW }]] });
  t.net.keys[keys[0].billingKey].status = 'DELETED';
  t.net.setDown(true);
  assert.equal((await t.hook('BillingKey.Deleted', { billingKey: keys[0].billingKey })).status, 503);
  assert.equal(subOf(t, 'sactive00001').state, 'active');
  assert.equal(subOf(t, 'sactive00001').key_gone, false);
  t.net.setDown(false);
  ok(await t.hook('BillingKey.Deleted', { billingKey: keys[0].billingKey }));
  assert.equal(subOf(t, 'sactive00001').state, 'stopped');
  assert.equal(said(t, KEY_GONE_HEAD).length, 1);
  noSecrets(t, keys);
});

// ================= Transaction.Paid =================

test('재시도 다섯 번: 같은 webhook-id 의 Paid 다섯 번(차례로 · 한꺼번에) → 모두 200 · 이용 기간 한 번 · 💳 알림 한 번', async () => {
  for (const together of [false, true]) {
    const { s, o, pid } = await cardOrder();
    s.net.payments[pid] = payment(o);
    const once = () => s.hook(PAID, { paymentId: pid }, { id: 'msg_retry_0001' });
    const rs = [];
    if (together) rs.push(...(await Promise.all([1, 2, 3, 4, 5].map(once))));
    else for (let i = 0; i < 5; i++) rs.push(await once());
    for (const r of rs) { assert.equal(r.status, 200, String(together)); assert.deepEqual(r.body, { ok: true }); }
    assert.equal(row(s, o.id).state, 'paid');
    assert.equal(entOf(s, 'mDj', 'munchkin'), PAID_FROM + 30 * DAY, String(together));
    assert.equal(s.T.bj_entitlements.length, 1);
    assert.equal(said(s, '💳').length, 1, String(together));
    assert.equal(s.net.hooks.length, 1);
    noSecrets(s);
  }
});

test('본문 값 안 믿음: 본문의 금액 1·다른 storeId·상태 글은 무시하고 포트원 조회 답대로 · 조회 답이 다르면(금액 1) 이용권 없음 + ⚠️ 알림 · 아직 결제 전(READY·404·FAILED)이면 그대로 · 우리 것이 아닌 결제 번호는 포트원도 안 부름', async () => {
  const { s, o, pid } = await cardOrder();
  s.net.payments[pid] = payment(o);
  ok(await s.hook(PAID, { paymentId: pid, storeId: 'store-someone-else', amount: 1, totalAmount: 1, status: 'CANCELLED', currency: 'USD', billingKey: 'billing-key-test-x' }));
  assert.equal(row(s, o.id).state, 'paid');
  assert.equal(row(s, o.id).amount, 3000);
  assert.equal(entOf(s, 'mDj', 'munchkin'), PAID_FROM + 30 * DAY);
  assert.equal(said(s, '💳 카드 결제 3,000원').length, 1);
  // 조회 답의 금액이 1원 → 이용권 없음 · 신청은 기다림 그대로 · 운영자 알림
  const m = await cardOrder();
  m.s.net.payments[m.pid] = payment(m.o, { amount: { total: 1, taxFree: 0, vat: 0, supply: 1, discount: 0, paid: 1, cancelled: 0, cancelledTaxFree: 0 } });
  ok(await m.s.hook(PAID, { paymentId: m.pid }));
  assert.equal(row(m.s, m.o.id).state, 'pending');
  assert.equal(row(m.s, m.o.id).pay_channel, 'LIVE');
  assert.equal(entOf(m.s, 'mDj', 'munchkin'), undefined);
  assert.equal(said(m.s, '⚠️ 카드 결제가 신청과 달라요').length, 1);
  // 조회 답의 상점이 다름 → 이용권 없음
  const st = await cardOrder();
  st.s.net.payments[st.pid] = payment(st.o, { storeId: 'store-someone-else' });
  ok(await st.s.hook(PAID, { paymentId: st.pid, storeId: STORE }));
  assert.equal(row(st.s, st.o.id).state, 'pending');
  assert.equal(entOf(st.s, 'mDj', 'munchkin'), undefined);
  // 포트원은 아직 결제 전·결제 없음·실패 → 신청 그대로 · 알림 없음
  for (const what of ['READY', '404', 'FAILED']) {
    const t = await cardOrder();
    if (what !== '404') t.s.net.payments[t.pid] = payment(t.o, { status: what });
    ok(await t.s.hook(PAID, { paymentId: t.pid }));
    assert.equal(row(t.s, t.o.id).state, 'pending', what);
    assert.equal(row(t.s, t.o.id).pay_channel, null, what);
    assert.equal(entOf(t.s, 'mDj', 'munchkin'), undefined, what);
    assert.equal(t.s.net.hooks.length, 0, what);
    assert.equal(payGets(t.s).length, 1, what);
  }
  // 우리 것이 아닌 결제 번호(모양 다름 · 없는 신청 · 글이 아님 · 없음) → 200 · 포트원 안 부름 · 변화 없음
  const calls = s.net.calls.length, before = snap(s);
  for (const paymentId of ['payment-of-someone-else', 'mk-ozzzzzzzzzzz', 'mk-o' + 'a'.repeat(12), 12345, undefined])
    assert.deepEqual(ok(await s.hook(PAID, paymentId === undefined ? {} : { paymentId })), { ok: true }, String(paymentId));
  assert.equal(s.net.calls.length, calls);
  assert.equal(snap(s), before);
  noSecrets(s);
  noSecrets(m.s);
});

test('모르는 type · 이상한 본문 → 200 {ok:true} · DB·포트원 한 번도 안 부르고 아무것도 안 바뀜', async () => {
  const { s, o, pid } = await cardOrder();
  s.net.payments[pid] = payment(o);
  const { s: t, keys } = await prep(NOW, { subs: [['sactive00001', 'mDj']] });
  t.net.keys[keys[0].billingKey].status = 'DELETED';
  for (const box of [s, t]) {
    const before = snap(box);
    const n = spy(box);
    for (const type of ['Transaction.Ready', 'Transaction.Failed', 'Transaction.PayPending', 'Transaction.VirtualAccountIssued', 'Transaction.CancelPending',
      'BillingKey.Ready', 'BillingKey.Issued', 'BillingKey.Failed', 'BillingKey.Updated', 'transaction.paid', 'billingkey.deleted', 'Something', ''])
      assert.deepEqual(ok(await box.hook(type, { paymentId: pid, billingKey: keys[0].billingKey })), { ok: true }, type);
    for (const raw of ['not json', '[]', 'null', '"Transaction.Paid"', '{"type":1}', '{"type":"Transaction.Paid"}', '{"type":"Transaction.Paid","data":"x"}',
      '{"type":"Transaction.Paid","data":[]}', '{"type":"BillingKey.Deleted","data":{}}', '{"type":"BillingKey.Deleted","data":{"billingKey":""}}', ''])
      assert.deepEqual(ok(await box.hook('', {}, { raw })), { ok: true }, raw);
    assert.equal(n.db, 0, '아무것도 안 함');
    assert.equal(box.net.calls.length, 0);
    assert.equal(snap(box), before);
    assert.equal(box.net.hooks.length, 0);
  }
  assert.equal(row(s, o.id).state, 'pending');
  assert.equal(subOf(t, 'sactive00001').state, 'active');
  noSecrets(s);
  noSecrets(t, keys);
});

// ================= 취소 =================

test('취소: paid 신청에 Transaction.Cancelled 다섯 번(같은 webhook-id) → 포트원에 다시 물어 취소됐으면 운영자 알림 ↩️ 한 번(신청·금액 한 줄씩) · 이용 기간·신청 그대로 · 부분 취소(다른 id) → 한 번 더 · 아직 PAID·기다림 신청은 알림 없음', async () => {
  const { s, o, pid } = await cardOrder();
  s.net.payments[pid] = payment(o);
  ok(await s.hook(PAID, { paymentId: pid }));
  const until = entOf(s, 'mDj', 'munchkin');
  assert.equal(until, PAID_FROM + 30 * DAY);
  // 포트원 답이 아직 PAID(본문만 취소라 함) → 알림 없음 · 한 번만 세기도 안 씀(다음 진짜 취소 때 알리게)
  ok(await s.hook('Transaction.Cancelled', { paymentId: pid, cancellationId: 'cancel-test-1' }, { id: 'msg_cancel_0001' }));
  assert.equal(said(s, '↩️').length, 0);
  assert.ok(!s.db.hits.has('bjwh:msg_cancel_0001'));
  // 포트원에서 취소됨 → 다섯 번 와도 알림 한 번
  s.net.payments[pid] = payment(o, { status: 'CANCELLED', cancelledAt: '2026-12-06T03:00:00Z', amount: { total: 3000, taxFree: 0, vat: 0, supply: 3000, discount: 0, paid: 0, cancelled: 3000, cancelledTaxFree: 0 } });
  for (let i = 0; i < 5; i++) assert.deepEqual(ok(await s.hook('Transaction.Cancelled', { paymentId: pid, cancellationId: 'cancel-test-1' }, { id: 'msg_cancel_0001' })), { ok: true });
  assert.deepEqual(said(s, '↩️'), [`${CANCEL_HEAD}\n신청 밤톨 · 먼치킨 PLUS (봇) 1개월\n금액 3,000원 · 취소 3,000원`]);
  assert.equal(row(s, o.id).state, 'paid');
  assert.equal(entOf(s, 'mDj', 'munchkin'), until, '이용 기간 그대로');
  assert.equal(s.db.hits.get('bjwh:msg_cancel_0001'), 5, '한 번만 세기 열쇠 bjwh:<webhook-id>');
  // 부분 취소(다른 webhook-id) → 한 번 더(세 번 와도)
  s.net.payments[pid] = payment(o, { status: 'PARTIAL_CANCELLED', amount: { total: 3000, taxFree: 0, vat: 0, supply: 3000, discount: 0, paid: 2000, cancelled: 1000, cancelledTaxFree: 0 } });
  for (let i = 0; i < 3; i++) ok(await s.hook('Transaction.PartialCancelled', { paymentId: pid }, { id: 'msg_cancel_0002' }));
  assert.equal(said(s, '↩️').length, 2);
  assert.equal(said(s, '↩️')[1], `${CANCEL_HEAD}\n신청 밤톨 · 먼치킨 PLUS (봇) 1개월\n금액 3,000원 · 취소 1,000원`);
  assert.equal(entOf(s, 'mDj', 'munchkin'), until);
  // 아직 결제가 안 끝난(기다림) 신청 · 테스트 결제 신청 → 알림 없음 · 상태 그대로
  const t = await cardOrder();
  t.s.net.payments[t.pid] = payment(t.o, { status: 'CANCELLED' });
  ok(await t.s.hook('Transaction.Cancelled', { paymentId: t.pid }));
  assert.equal(said(t.s, '↩️').length, 0);
  assert.equal(row(t.s, t.o.id).state, 'pending');
  noSecrets(s);
  noSecrets(t.s);
});

// ================= BillingKey.Deleted =================

test('빌링키 지워짐: 포트원에 다시 물어 DELETED 면 active·failing 구독 stopped·까닭 key·next_at 없음·key_gone true·잠근 빌링키·결제하는 분 비움 + 알림 한 번(재시도·다른 id 여러 번이어도) · 결제할 때가 와도 그 구독은 POST 0번 · 조회가 아직 ISSUED·없음(404) → 변화 없음 · 이미 지운 키 → 포트원도 안 부름', async () => {
  const NOW2 = K('2027-01-20T12:00');
  const { s, keys } = await prep(NOW2, {
    subs: [['sactive00001', 'mDj', { next_at: NOW, customer: 'v1.made-up-sealed-payer-0001' }], ['sfailing0001', 'mKg', { state: 'failing', tries: 1, last_error: 'card', next_at: K('2027-01-21T10:00') }],
      ['sissued00001', 'mEtc', { next_at: NOW }]],
    ents: ['mDj', 'mKg', 'mEtc'].map((member) => ({ member, product: 'munchkin', until: END }))
  });
  const untouched = JSON.stringify(subOf(s, 'sissued00001'));
  // 아직 ISSUED → 변화 없음
  ok(await s.hook('BillingKey.Deleted', { billingKey: keys[2].billingKey }));
  assert.equal(JSON.stringify(subOf(s, 'sissued00001')), untouched);
  assert.equal(keyGets(s).length, 1);
  // 포트원에 없음(404 — 다른 상점 키 등) → 변화 없음
  const kept = s.net.keys[keys[2].billingKey];
  delete s.net.keys[keys[2].billingKey];
  ok(await s.hook('BillingKey.Deleted', { billingKey: keys[2].billingKey }));
  assert.equal(JSON.stringify(subOf(s, 'sissued00001')), untouched);
  s.net.keys[keys[2].billingKey] = kept;
  assert.equal(s.net.hooks.length, 0);
  // 콘솔에서 지움(DELETED) → 멈춤 · 알림 한 번
  s.net.keys[keys[0].billingKey].status = 'DELETED';
  for (let i = 0; i < 5; i++) assert.deepEqual(ok(await s.hook('BillingKey.Deleted', { billingKey: keys[0].billingKey }, { id: 'msg_key_0001' })), { ok: true });
  for (let i = 0; i < 2; i++) ok(await s.hook('BillingKey.Deleted', { billingKey: keys[0].billingKey }));
  const a = subOf(s, 'sactive00001');
  assert.equal(a.state, 'stopped');
  assert.equal(a.last_error, 'key');
  assert.equal(a.next_at, null);
  assert.equal(a.key_gone, true);
  assert.equal(a.billing_key, null);
  assert.equal(a.customer, null);
  assert.equal(a.cycle, 1);
  assert.equal(a.key_hash, sha(keys[0].billingKey), '해시는 남김(같은 키로 다시 켜기 막음은 key_gone 으로 풀림)');
  assert.deepEqual(said(s, KEY_GONE_HEAD), [`${KEY_GONE_HEAD}\n밤톨\n먼치킨 PLUS (봇) 이용권 1개월 자동 갱신`]);
  assert.equal(keyGets(s).filter((c) => c.url.endsWith(encodeURIComponent(keys[0].billingKey))).length, 1, '이미 정리한 키는 포트원에 다시 묻지 않음');
  assert.equal(deletes(s).length, 0, '이미 지워진 키 — 우리가 지우지 않음');
  assert.equal(entOf(s, 'mDj', 'munchkin'), END, '이용 기간 그대로');
  // failing 도 같음
  s.net.keys[keys[1].billingKey].status = 'DELETED';
  ok(await s.hook('BillingKey.Deleted', { billingKey: keys[1].billingKey }));
  assert.equal(subOf(s, 'sfailing0001').state, 'stopped');
  assert.equal(subOf(s, 'sfailing0001').last_error, 'key');
  assert.equal(subOf(s, 'sfailing0001').key_gone, true);
  assert.deepEqual(said(s, KEY_GONE_HEAD)[1], `${KEY_GONE_HEAD}\n심사\n먼치킨 PLUS (봇) 이용권 1개월 자동 갱신`);
  // 결제할 때(1/28 10:00) → 멈춘 둘은 결제 없음 · 남은 하나만 · ④ 는 지울 것 없음
  s.setNow(NOW);
  assert.deepEqual(await run(s), { ...ZERO, charged: 1 });
  assert.equal(posts(s).length, 1);
  assert.equal(posts(s)[0].body.billingKey, keys[2].billingKey);
  assert.equal(deletes(s).length, 0);
  assert.equal(subOf(s, 'sactive00001').state, 'stopped');
  assert.equal(said(s, KEY_GONE_HEAD).length, 2);
  assert.equal(said(s, '⚠️ 자동 갱신 멈춤').length, 0);
  noSecrets(s, keys);
});

test('빌링키 지워짐 — 우리가 지우는 중(판정 4): 끈·멈춘·ready 구독이 아직 쥔 키 → key_gone·잠근 빌링키·결제하는 분만 비우고 상태·알림 없음 · 막힘·탈퇴 회원의 켜진 구독(예약 작업 ④ 가 지우는 키) → 알림·멈춤 없음 · 실제 차례(sub-cancel·예약 작업 ④ 가 지운 뒤 웹훅) → 변화·알림 없음', async () => {
  const NOW2 = K('2027-01-20T12:00');
  const banned = MEMBERS.map((m) => (m.id === 'mEtc' ? { ...m, state: 'banned' } : m));
  const { s, keys } = await prep(NOW2, {
    members: banned,
    subs: [['scancel00001', 'mDj', { state: 'canceled', canceled: NOW2 - 60000, next_at: null, customer: 'v1.made-up-sealed-payer-0002' }],
      ['sstop0000001', 'mKg', { state: 'stopped', next_at: null, tries: 3, last_error: 'card' }],
      ['sready000001', 'mOp', { state: 'ready', cycle: 0, next_at: null, test_only: true }],
      ['sbanned00001', 'mEtc', { next_at: NOW }],
      ['sgone0000001', null, { next_at: NOW }]]
  });
  for (const k of keys) s.net.keys[k.billingKey].status = 'DELETED';
  const want = { scancel00001: 'canceled', sstop0000001: 'stopped', sready000001: 'ready', sbanned00001: 'active', sgone0000001: 'active' };
  const before = Object.fromEntries(Object.keys(want).map((id) => [id, { ...subOf(s, id) }]));
  for (const k of keys) for (let i = 0; i < 2; i++) ok(await s.hook('BillingKey.Deleted', { billingKey: k.billingKey }));
  for (const [id, state] of Object.entries(want)) {
    const x = subOf(s, id);
    assert.equal(x.state, state, id);
    assert.equal(x.key_gone, true, id);
    assert.equal(x.billing_key, null, id);
    assert.equal(x.customer, null, id);
    assert.deepEqual({ ...x, key_gone: before[id].key_gone, billing_key: before[id].billing_key, customer: before[id].customer }, before[id], id + ' 다른 칸은 그대로');
  }
  assert.equal(s.net.hooks.length, 0, '알림 없음');
  assert.equal(deletes(s).length, 0);
  noSecrets(s, keys);

  // 실제 차례 ①: sub-cancel(상태를 먼저 canceled 로 → 포트원에서 지움 → key_gone) 뒤 웹훅
  const c = await prep(NOW2, { subs: [['scancel00002', 'mDj', { next_at: NOW }]] });
  ok(await c.s.call('mDj', 'sub-cancel', { id: 'scancel00002' }));
  assert.equal(deletes(c.s).length, 1);
  assert.equal(c.s.net.keys[c.keys[0].billingKey].status, 'DELETED');
  const after = snap(c.s);
  ok(await c.s.hook('BillingKey.Deleted', { billingKey: c.keys[0].billingKey }));
  assert.equal(snap(c.s), after);
  assert.equal(keyGets(c.s).length, 0, '쥔 구독이 없으면 포트원에도 안 물음');
  assert.equal(c.s.net.hooks.length, 0);
  noSecrets(c.s, c.keys);

  // 실제 차례 ②: 막힌 회원의 켜진 구독 — 예약 작업 ④ 가 지움(상태는 그대로 active) 뒤 웹훅
  const b = await prep(NOW2, { members: banned, subs: [['sbanned00002', 'mEtc', { next_at: NOW }], ['sgone0000002', null, { next_at: NOW }]] });
  assert.deepEqual(await run(b.s), { ...ZERO, cleaned: 2 });
  assert.equal(deletes(b.s).length, 2);
  const kept = snap(b.s);
  for (const k of b.keys) ok(await b.s.hook('BillingKey.Deleted', { billingKey: k.billingKey }));
  assert.equal(snap(b.s), kept);
  assert.equal(subOf(b.s, 'sbanned00002').state, 'active');
  assert.equal(b.s.net.hooks.length, 0);
  noSecrets(b.s, b.keys);
});

// ================= 예약 결제와 겹침 =================

test('예약 결제와 겹침: renew-run 이 잠근 채 포트원 답을 기다리는 동안 같은 결제의 Paid 웹훅 → 503(잠금 — 아무것도 안 함) → 예약 결제가 마침 → 다시 온 웹훅 200·변화 없음 · 신청 paid 한 번 · cycle +1 한 번 · POST 한 번 · next_at 2/27 10:00(H2) · 🔁 알림 한 번 / 예약 결제가 먼저 마친 뒤 웹훅 → 변화 없음 / 결제 순간에 웹훅이 와서 섞여도 같음', async () => {
  const check = (s, what) => {
    const os = subOrders(s, 'srenew000001');
    assert.equal(os.length, 1, what);
    assert.equal(os[0].state, 'paid', what);
    assert.equal(os[0].sub_cycle, 2, what);
    assert.equal(posts(s).length, 1, what + ' POST 한 번');
    const sub = subOf(s, 'srenew000001');
    assert.equal(sub.cycle, 2, what);
    assert.equal(sub.state, 'active', what);
    assert.equal(sub.next_at, K('2027-02-27T10:00'), what + ' 다음 결제 2/27 10:00(3/29 아님)');
    assert.equal(sub.lock_at, null, what + ' 잠금 풂');
    assert.equal(entOf(s, 'mDj', 'munchkin'), K('2027-03-02T00:00'), what + ' 기간은 한 번만');
    assert.equal(said(s, '🔁 자동 결제 3,000원').length, 1, what);
    assert.equal(s.net.hooks.length, 1, what + ' 환불 알림 없음');
  };
  // ① 예약 작업이 POST 답을 기다리는 사이 포트원은 결제를 마치고 웹훅을 보냄 → 웹훅은 잠금을 못 잡아 503(아무것도 안 함) → 예약 결제가 마침 → 포트원이 다시 보냄 → 200·변화 없음
  {
    const { s, keys } = await prep(NOW, { subs: [['srenew000001', 'mDj']], ents: MUNCHKIN_END });
    s.net.setDelay(30);
    const running = s.renew();
    while (!posts(s).length) await wait(1);
    s.net.setDelay(0);
    const o = subOrders(s, 'srenew000001')[0];
    assert.equal(o.state, 'pending');
    assert.equal(subOf(s, 'srenew000001').lock_at, NOW, '예약 작업이 잠근 채');
    s.net.payments[o.pay_id] = subPayment(o);
    const h = await s.hook(PAID, { paymentId: o.pay_id }, { id: 'msg_overlap_0001' });
    assert.equal(h.status, 503);
    assert.deepEqual(h.body, { ok: false });
    assert.equal(row(s, o.id).state, 'pending', '잠긴 동안 웹훅은 아무것도 안 바꿈');
    assert.equal(subOf(s, 'srenew000001').cycle, 1);
    assert.equal(subOf(s, 'srenew000001').lock_at, NOW, '남의 잠금 그대로');
    assert.equal(payGets(s).length, 0, '웹훅은 포트원에도 안 물음');
    assert.deepEqual(ok(await running), { ...ZERO, charged: 1 });
    check(s, '웹훅 503 → 예약 결제가 마침');
    const done = snap(s);
    for (let i = 0; i < 3; i++) assert.deepEqual(ok(await s.hook(PAID, { paymentId: o.pay_id }, { id: 'msg_overlap_0001' })), { ok: true });
    assert.equal(snap(s), done, '다시 온 웹훅은 변화 없음');
    s.setNow(NOW + 10 * 60000);
    assert.deepEqual(await run(s), ZERO);
    check(s, '+ 10분 뒤');
    noSecrets(s, keys);
  }
  // ② 예약 결제가 먼저 마침 → 뒤늦은 웹훅(재시도 포함)은 변화 없음
  {
    const { s, keys } = await prep(NOW, { subs: [['srenew000001', 'mDj']], ents: MUNCHKIN_END });
    assert.deepEqual(await run(s), { ...ZERO, charged: 1 });
    const o = subOrders(s, 'srenew000001')[0];
    const before = snap(s);
    for (let i = 0; i < 3; i++) ok(await s.hook(PAID, { paymentId: o.pay_id }, { id: 'msg_late_0001' }));
    assert.equal(snap(s), before);
    check(s, '예약 결제 먼저');
    noSecrets(s, keys);
  }
  // ③ 결제 순간에 웹훅(포트원 늦춤 0·5·20ms — 둘이 섞임): 잠긴 동안이면 503 → 다시 보내면 200 · 결과는 한 번
  for (const d of [0, 5, 20]) {
    const { s, keys } = await prep(NOW, { subs: [['srenew000001', 'mDj']], ents: MUNCHKIN_END });
    let h = null, pid = '';
    s.net.setDelay(d);
    s.net.chargeWith(({ paymentId }) => { pid = paymentId; h = s.hook(PAID, { paymentId }, { id: 'msg_mixed_0001' }); return 'PAID'; });
    assert.deepEqual(await run(s), { ...ZERO, charged: 1 }, String(d));
    const first = await h;
    assert.ok([200, 503].includes(first.status), String(first.status));
    s.net.setDelay(0);
    if (first.status === 503) assert.deepEqual(ok(await s.hook(PAID, { paymentId: pid }, { id: 'msg_mixed_0001' })), { ok: true });
    check(s, '섞임 ' + d);
    noSecrets(s, keys);
  }
});

// 기간 쓰기(bj_entitlements upsert)를 ms 만큼 늦추고, 신청을 paid 로 바꾸는 update 가 끝난 바로 그때 fire() 를 한 번 부름(고침 라운드 1 — 검토자 재현 그대로)
function afterSettle(s, grantMs, fire) {
  const from = s.db.from;
  let fired = null;
  s.db.from = (name) => {
    const b = from(name);
    if (name === 'bj_entitlements') {
      const up = b.upsert.bind(b);
      b.upsert = (...a) => { const t = b.then.bind(b); b.then = (res, rej) => wait(grantMs).then(() => t(res, rej)); return up(...a); };
    }
    if (name === 'bj_orders') {
      const up = b.update.bind(b);
      b.update = (v) => {
        if (v && v.state === 'paid' && !fired) {
          const t = b.then.bind(b);
          b.then = (res, rej) => t((x) => { if (x?.data?.length && !fired) fired = fire(x.data[0]); return res(x); }, rej);
        }
        return up(v);
      };
    }
    return b;
  };
  return () => fired;
}

test('고침 라운드 1 — 정방향 겹침: 예약 결제가 신청을 paid 로 바꾼 직후·기간을 늘리기 전(기간 쓰기 0·15·100ms 늦춤)에 같은 결제의 Paid 웹훅 → 잠금 때문에 503 · 예약 결제가 마침 → next_at 2/27 10:00(2/24 아님) · 다시 온 웹훅 200·변화 없음', async () => {
  for (const grantMs of [0, 15, 100]) {
    const { s, keys } = await prep(NOW, { subs: [['srenew000001', 'mDj']], ents: MUNCHKIN_END });
    const hookOf = afterSettle(s, grantMs, (o) => s.hook(PAID, { paymentId: o.pay_id }, { id: 'msg_race_0001' }));
    assert.deepEqual(await run(s), { ...ZERO, charged: 1 }, String(grantMs));
    assert.ok(hookOf(), '웹훅을 보냄');
    const h = await hookOf();
    const sub = subOf(s, 'srenew000001');
    assert.equal(sub.cycle, 2, String(grantMs));
    assert.equal(sub.next_at, K('2027-02-27T10:00'), `${grantMs}ms: 다음 결제 2/27 10:00`);
    assert.equal(h.status, 503, String(grantMs));
    assert.deepEqual(h.body, { ok: false });
    assert.equal(sub.lock_at, null);
    assert.equal(entOf(s, 'mDj', 'munchkin'), K('2027-03-02T00:00'));
    const o = subOrders(s, 'srenew000001')[0];
    const done = snap(s);
    assert.deepEqual(ok(await s.hook(PAID, { paymentId: o.pay_id }, { id: 'msg_race_0001' })), { ok: true });
    assert.equal(snap(s), done);
    assert.equal(posts(s).length, 1);
    assert.equal(said(s, '🔁 자동 결제 3,000원').length, 1);
    noSecrets(s, keys);
  }
});

test('고침 라운드 1 — 역방향 겹침: 답이 끊겨 pending 인 회차를 웹훅이 paid 로 바꾼 직후·기간을 늘리기 전(50ms 늦춤)에 예약 작업이 돎 → 잠긴 구독은 건드리지 않음(ZERO) · 웹훅이 마침 → next_at 2/27 10:00(2/24 아님) · POST 한 번', async () => {
  const { s, keys } = await prep(NOW, { subs: [['srenew000001', 'mDj']], ents: MUNCHKIN_END });
  s.net.chargeWith(() => { s.net.setDown(true); return 'LOST_PAID'; });
  assert.deepEqual(await run(s), { ...ZERO, skipped: 1 });
  s.net.setDown(false);
  s.net.chargeWith(null);
  const o = subOrders(s, 'srenew000001')[0];
  assert.equal(o.state, 'pending');
  s.setNow(NOW + 3 * 60000);
  const runOf = afterSettle(s, 50, () => s.renew());
  assert.deepEqual(ok(await s.hook(PAID, { paymentId: o.pay_id })), { ok: true });
  assert.ok(runOf(), '예약 작업을 돌림');
  const ran = ok(await runOf());
  const sub = subOf(s, 'srenew000001');
  assert.equal(row(s, o.id).state, 'paid');
  assert.equal(sub.cycle, 2);
  assert.equal(sub.next_at, K('2027-02-27T10:00'), '다음 결제 2/27 10:00');
  assert.deepEqual(ran, ZERO, '웹훅이 잠근 구독은 예약 작업이 건드리지 않음');
  assert.equal(sub.lock_at, null, '웹훅이 잠금을 풂');
  assert.equal(entOf(s, 'mDj', 'munchkin'), K('2027-03-02T00:00'));
  assert.equal(posts(s).length, 1);
  assert.equal(said(s, '🔁 자동 결제 3,000원').length, 1);
  noSecrets(s, keys);
});

test('고침 라운드 1 — 잠긴 구독(예약 결제·카드 등록·끄기 처리 중)의 회차 웹훅 → 503 {ok:false} · 표·포트원·남의 잠금 모두 그대로 — 다섯 번 와도 같음 · 풀린 뒤 다시 → 200·한 번만 마침 · 15분 넘은 잠금은 넘겨받음 · 한꺼번에 다섯 번도 결과 한 번 · 카드 1회 신청은 잠금과 상관없음', async () => {
  const lost = async () => {
    const { s, keys } = await prep(NOW, { subs: [['srenew000001', 'mDj']], ents: MUNCHKIN_END });
    s.net.chargeWith(() => { s.net.setDown(true); return 'LOST_PAID'; });
    assert.deepEqual(await run(s), { ...ZERO, skipped: 1 });
    s.net.setDown(false);
    s.net.chargeWith(null);
    s.setNow(NOW + 3 * 60000);
    return { s, keys, o: subOrders(s, 'srenew000001')[0] };
  };
  const finished = (s, what) => {
    const sub = subOf(s, 'srenew000001');
    assert.equal(subOrders(s, 'srenew000001')[0].state, 'paid', what);
    assert.equal(sub.cycle, 2, what);
    assert.equal(sub.next_at, K('2027-02-27T10:00'), what);
    assert.equal(sub.lock_at, null, what);
    assert.equal(entOf(s, 'mDj', 'munchkin'), K('2027-03-02T00:00'), what);
    assert.equal(said(s, '🔁 자동 결제 3,000원').length, 1, what);
    assert.equal(posts(s).length, 1, what);
  };
  // 1분 전에 잡힌 잠금 → 다섯 번 503 · 아무것도 안 바뀜
  {
    const { s, keys, o } = await lost();
    const held = s.now() - 60000;
    subOf(s, 'srenew000001').lock_at = held;
    const before = snap(s), calls = s.net.calls.length;
    for (let i = 0; i < 5; i++) {
      const r = await s.hook(PAID, { paymentId: o.pay_id }, { id: 'msg_locked_0001' });
      assert.equal(r.status, 503);
      assert.deepEqual(r.body, { ok: false });
    }
    assert.equal(snap(s), before, '표 그대로(남의 잠금도 그대로)');
    assert.equal(subOf(s, 'srenew000001').lock_at, held);
    assert.equal(s.net.calls.length, calls, '포트원 안 부름');
    assert.equal(s.net.hooks.length, 0);
    assert.ok(s.logs.some((l) => l.includes('다른 일이 처리하는 중')));
    // 잠금이 풀린 뒤 포트원이 다시 보냄 → 200 · 한 번만 · 그 뒤 몇 번 와도 그대로
    subOf(s, 'srenew000001').lock_at = null;
    assert.deepEqual(ok(await s.hook(PAID, { paymentId: o.pay_id }, { id: 'msg_locked_0001' })), { ok: true });
    finished(s, '풀린 뒤');
    const done = snap(s);
    for (let i = 0; i < 3; i++) ok(await s.hook(PAID, { paymentId: o.pay_id }, { id: 'msg_locked_0001' }));
    assert.equal(snap(s), done);
    noSecrets(s, keys);
  }
  // 15분 넘은 잠금(죽은 일) → 넘겨받아 마침
  {
    const { s, keys, o } = await lost();
    subOf(s, 'srenew000001').lock_at = s.now() - 16 * 60000;
    assert.deepEqual(ok(await s.hook(PAID, { paymentId: o.pay_id })), { ok: true });
    finished(s, '15분 넘은 잠금');
    noSecrets(s, keys);
  }
  // 한꺼번에 다섯 번(같은 시각) → 잡은 것만 마치고 나머지는 503 → 다시 보내면 200 · 결과 한 번
  {
    const { s, keys, o } = await lost();
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => s.hook(PAID, { paymentId: o.pay_id }, { id: 'msg_together_0001' })));
    assert.ok(rs.every((r) => r.status === 200 || r.status === 503), rs.map((r) => r.status).join(','));
    assert.ok(rs.some((r) => r.status === 200));
    for (const r of rs) if (r.status === 503) ok(await s.hook(PAID, { paymentId: o.pay_id }, { id: 'msg_together_0001' }));
    finished(s, '한꺼번에');
    noSecrets(s, keys);
  }
  // 카드 1회 신청: 그 회원의 구독이 잠겨 있어도 바로 마침
  {
    const { s, o, pid } = await cardOrder();
    s.net.payments[pid] = payment(o);
    const k = await liveSub('sother000001', 'mDj', AFTER_DEC, { lock_at: AFTER_DEC - 60000, next_at: AFTER_DEC + DAY });
    s.T.bj_subs.push(k.row);
    assert.deepEqual(ok(await s.hook(PAID, { paymentId: pid })), { ok: true });
    assert.equal(row(s, o.id).state, 'paid');
    assert.equal(subOf(s, 'sother000001').lock_at, AFTER_DEC - 60000);
    noSecrets(s, [k.k]);
  }
});

test('끝난 회차인데 구독 회차가 아직(앞 길이 기간만 늘리고 멈춤 — 함수가 끊김 등) → 웹훅 Paid 가 회차를 맞춤 · 다음 결제일은 끝난 신청 기준(endAfter — 늘린 기간 위에 또 얹지 않음 · H2) · 기간·결제는 그대로', async () => {
  const { s, keys } = await prep(NOW, {
    subs: [['srenew000001', 'mDj']],
    ents: [{ member: 'mDj', product: 'munchkin', until: K('2027-03-02T00:00') }],
    orders: [orderSeed('osecond00001', 'mDj', '밤톨', { sub: 'srenew000001', sub_cycle: 2, state: 'paid', done: NOW, pay_at: NOW, pay_channel: 'LIVE' })]
  });
  s.net.payments['mk-osecond00001'] = subPayment(row(s, 'osecond00001'));
  ok(await s.hook(PAID, { paymentId: 'mk-osecond00001' }));
  const sub = subOf(s, 'srenew000001');
  assert.equal(sub.cycle, 2);
  assert.equal(sub.state, 'active');
  assert.equal(sub.next_at, K('2027-02-27T10:00'), '3/29 아님');
  assert.equal(entOf(s, 'mDj', 'munchkin'), K('2027-03-02T00:00'), '기간은 다시 안 늘림');
  assert.equal(payGets(s).length, 0, '끝난 신청은 포트원에 다시 묻지 않음');
  assert.equal(s.net.hooks.length, 0);
  // 그 뒤 예약 작업은 결제하지 않음
  assert.deepEqual(await run(s), ZERO);
  assert.equal(posts(s).length, 0);
  noSecrets(s, keys);
});

// ================= 늦은 결제 =================

test('늦은 결제 (가): 첫 결제 P3(하루 넘게 결제 없음 → canceled NONE·키 지움) 뒤 뒤늦게 Transaction.Paid(LIVE) 다섯 번 → 이용권 없이 🔁·⚠️ 환불 알림 한 번 · 구독 canceled 그대로 · 그 뒤 BillingKey.Deleted 는 변화 없음', async () => {
  const old = NOW - 25 * 3600000;
  const { s, keys } = await prep(NOW, {
    subs: [['sready000001', 'mDj', { state: 'ready', cycle: 0, next_at: null, created: old }]],
    orders: [orderSeed('ofirst000001', 'mDj', '밤톨', { sub: 'sready000001', sub_cycle: 1, created: old })]
  });
  assert.deepEqual(await run(s), { ...ZERO, failed: 1, cleaned: 1 });
  assert.equal(subOf(s, 'sready000001').state, 'canceled');
  assert.equal(subOf(s, 'sready000001').key_gone, true);
  assert.equal(row(s, 'ofirst000001').state, 'canceled');
  assert.equal(row(s, 'ofirst000001').pay_channel, 'NONE');
  // 포트원은 결제를 늦게 기록함
  s.net.payments['mk-ofirst000001'] = subPayment(row(s, 'ofirst000001'));
  for (let i = 0; i < 5; i++) ok(await s.hook(PAID, { paymentId: 'mk-ofirst000001' }, { id: 'msg_late_0002' }));
  assert.equal(s.net.hooks.length, 1);
  assert.ok(s.net.hooks[0].startsWith('🔁 자동 결제 3,000원\n' + LATE), s.net.hooks[0]);
  const o = row(s, 'ofirst000001');
  assert.equal(o.state, 'canceled');
  assert.equal(o.pay_channel, 'LIVE');
  assert.equal(typeof o.pay_at, 'number');
  assert.equal(entOf(s, 'mDj', 'munchkin'), undefined, '이용권 없음');
  const sub = subOf(s, 'sready000001');
  assert.equal(sub.state, 'canceled');
  assert.equal(sub.cycle, 0);
  assert.equal(sub.next_at, null);
  // 우리가 지운 키의 웹훅은 늦게 와도 변화 없음
  const after = snap(s);
  ok(await s.hook('BillingKey.Deleted', { billingKey: keys[0].billingKey }));
  assert.equal(snap(s), after);
  assert.equal(s.net.hooks.length, 1);
  assert.equal(posts(s).length, 0);
  noSecrets(s, keys);
});

test('늦은 결제 (나): ready 구독의 첫 결제 답·조회가 끊겨 pending 인 채 DJ 가 끔 → Transaction.Paid → 신청 paid · 기간 늘어남 · 구독은 canceled 그대로(회차만 1 — M2) · 결제 0번 더', async () => {
  const ON = K('2026-11-30T12:00');
  const s = setup({ now: ON, card: SUB_LIVE });
  const r = ok(await s.call('mDj', 'sub-start', { agree: true, agreeVer: 'sub-1', start: 'pay', plan: 'munchkin', months: 1 }));
  const k = billingKey({ issueId: r.issue.issueId, customer: { id: 'mDj', name: PAYER.name, phoneNumber: PAYER.phone, email: PAYER.email } });
  s.net.keys[k.billingKey] = k;
  s.net.chargeWith(() => { s.net.setDown(true); return 'LOST_PAID'; });
  assert.equal(ok(await s.call('mDj', 'sub-key', { id: r.sub.id, billingKey: k.billingKey })).state, 'pending');
  s.net.setDown(false);
  s.net.chargeWith(null);
  assert.equal(row(s, r.order.id).state, 'pending');
  assert.equal(subOf(s, r.sub.id).state, 'ready');
  // DJ 가 끔 — 남은 pending 첫 신청은 건드리지 않음
  assert.equal(ok(await s.call('mDj', 'sub-cancel', { id: r.sub.id })).sub.state, 'canceled');
  assert.equal(deletes(s).length, 1);
  assert.equal(row(s, r.order.id).state, 'pending');
  assert.equal(posts(s).length, 1);
  // 포트원 웹훅(재시도 다섯 번)
  for (let i = 0; i < 5; i++) assert.deepEqual(ok(await s.hook(PAID, { paymentId: 'mk-' + r.order.id }, { id: 'msg_late_0003' })), { ok: true });
  const o = row(s, r.order.id);
  assert.equal(o.state, 'paid');
  assert.equal(o.pay_channel, 'LIVE');
  assert.equal(entOf(s, 'mDj', 'munchkin'), PAID_FROM + 30 * DAY, 'DJ 가 낸 만큼 기간');
  const sub = subOf(s, r.sub.id);
  assert.equal(sub.state, 'canceled', '끈 구독은 다시 켜지지 않음');
  assert.equal(sub.cycle, 1, '회차만 맞춤');
  assert.equal(sub.next_at, null);
  assert.equal(sub.key_gone, true);
  assert.equal(said(s, '🔁 자동 결제 3,000원').length, 1);
  assert.equal(s.net.hooks.length, 1);
  // 그 뒤 예약 작업도 결제 없음
  s.setNow(K('2027-01-28T10:00'));
  assert.deepEqual(await run(s), ZERO);
  assert.equal(posts(s).length, 1, '결제 0번 더');
  noSecrets(s, [k]);
});

test('늦은 결제 (다): 예약 결제(active) 답·조회가 끊겨 pending 인 회차에 Transaction.Paid → paid · cycle +1 · next_at 2/27 10:00 · 기간 3/2 · 다음 차례 결제 없음 / 그 결제가 취소되면 ↩️ 알림(회차 표시)', async () => {
  const { s, keys } = await prep(NOW, { subs: [['srenew000001', 'mDj']], ents: MUNCHKIN_END });
  s.net.chargeWith(() => { s.net.setDown(true); return 'LOST_PAID'; });
  assert.deepEqual(await run(s), { ...ZERO, skipped: 1 });
  s.net.setDown(false);
  s.net.chargeWith(null);
  const o = subOrders(s, 'srenew000001')[0];
  assert.equal(o.state, 'pending');
  assert.equal(subOf(s, 'srenew000001').cycle, 1);
  s.setNow(NOW + 3 * 60000);
  assert.deepEqual(ok(await s.hook(PAID, { paymentId: o.pay_id })), { ok: true });
  assert.equal(row(s, o.id).state, 'paid');
  const sub = subOf(s, 'srenew000001');
  assert.equal(sub.cycle, 2);
  assert.equal(sub.state, 'active');
  assert.equal(sub.tries, 0);
  assert.equal(sub.next_at, K('2027-02-27T10:00'));
  assert.equal(entOf(s, 'mDj', 'munchkin'), K('2027-03-02T00:00'));
  assert.equal(said(s, '🔁 자동 결제 3,000원').length, 1);
  s.setNow(NOW + 10 * 60000);
  assert.deepEqual(await run(s), ZERO);
  assert.equal(posts(s).length, 1);
  // 취소 알림: 회차 신청이면 회차도
  s.net.payments[o.pay_id] = { ...s.net.payments[o.pay_id], status: 'CANCELLED', amount: { ...s.net.payments[o.pay_id].amount, cancelled: 3000 } };
  ok(await s.hook('Transaction.Cancelled', { paymentId: o.pay_id }));
  assert.deepEqual(said(s, '↩️'), [`${CANCEL_HEAD}\n신청 밤톨 · 먼치킨 PLUS (봇) 1개월 · 2회차\n금액 3,000원 · 취소 3,000원`]);
  assert.equal(subOf(s, 'srenew000001').cycle, 2);
  assert.equal(entOf(s, 'mDj', 'munchkin'), K('2027-03-02T00:00'));
  noSecrets(s, keys);
});

test('ready 의 첫 결제가 하루 안 404(포트원이 늦게 기록)면 예약 작업은 그대로 둠 → 결제가 기록된 뒤 Transaction.Paid → 첫 신청 paid · 구독 active · 다음 결제 2/24 10:00 · 환불 소동 없음', async () => {
  const { s, keys } = await prep(NOW, {
    subs: [['sready000001', 'mDj', { state: 'ready', cycle: 0, next_at: null, created: NOW - 600000 }]],
    orders: [orderSeed('ofirst000001', 'mDj', '밤톨', { sub: 'sready000001', sub_cycle: 1, created: NOW - 600000 })]
  });
  assert.deepEqual(await run(s), ZERO);
  assert.equal(subOf(s, 'sready000001').state, 'ready');
  assert.equal(subOf(s, 'sready000001').lock_at, null);
  assert.equal(subOf(s, 'sready000001').key_gone, false);
  assert.equal(row(s, 'ofirst000001').state, 'pending');
  assert.equal(deletes(s).length, 0);
  s.net.payments['mk-ofirst000001'] = subPayment(row(s, 'ofirst000001'));
  ok(await s.hook(PAID, { paymentId: 'mk-ofirst000001' }));
  assert.equal(row(s, 'ofirst000001').state, 'paid');
  const sub = subOf(s, 'sready000001');
  assert.equal(sub.state, 'active');
  assert.equal(sub.cycle, 1);
  assert.equal(sub.next_at, K('2027-02-24T10:00'));
  assert.equal(entOf(s, 'mDj', 'munchkin'), NOW + 30 * DAY);
  assert.equal(said(s, '🔁 자동 결제 3,000원').length, 1);
  assert.equal(s.net.hooks.length, 1);
  s.setNow(NOW + 10 * 60000);
  assert.deepEqual(await run(s), ZERO);
  assert.equal(posts(s).length, 0);
  noSecrets(s, keys);
});

// ================= 웹훅 비밀 값 둘(합침 고침 라운드 1 B) =================
//  PORTONE_WEBHOOK_SECRET(실연동)·PORTONE_WEBHOOK_SECRET_TEST(테스트) 중 있는 것으로 확인 — 하나라도 맞으면 통과 · 둘 다 틀리면 401 · 둘 다 없으면 503
//  맞은 열쇠 종류와 결제·카드 등록 채널(LIVE·TEST)이 다르면 처리는 그대로 + 기록 한 줄(값은 안 남김)
const TEST_HOOK_SECRET = 'whsec_' + Buffer.from('portone-test-webhook-secret-for-test-only').toString('base64');
const TEST_WORDS = [TEST_HOOK_SECRET, TEST_HOOK_SECRET.slice('whsec_'.length), 'portone-test-webhook-secret-for-test-only'];
const KIND_LOG = '비밀 값으로 맞았는데 채널은';

test('비밀 값 둘: 실연동·테스트 어느 열쇠로 서명해도 통과 · 테스트 열쇠로 LIVE 결제가 오면 처리하고 기록 한 줄 · 테스트 열쇠만 있어도 됨', async () => {
  // 둘 다 있음 — 실연동 열쇠(LIVE 결제) → 기록 없음
  const a = await cardOrder({ env: { PORTONE_WEBHOOK_SECRET_TEST: TEST_HOOK_SECRET } });
  a.s.net.payments[a.pid] = payment(a.o);
  assert.deepEqual(ok(await a.s.hook(PAID, { paymentId: a.pid })), { ok: true });
  assert.equal(row(a.s, a.o.id).state, 'paid');
  assert.equal(a.s.logs.filter((l) => l.includes(KIND_LOG)).length, 0);
  // 둘 다 있음 — 테스트 열쇠 · 결제 채널은 LIVE → 그대로 처리 + 기록 한 줄
  const b = await cardOrder({ env: { PORTONE_WEBHOOK_SECRET_TEST: TEST_HOOK_SECRET } });
  b.s.net.payments[b.pid] = payment(b.o);
  assert.deepEqual(ok(await b.s.hook(PAID, { paymentId: b.pid }, { secret: TEST_HOOK_SECRET })), { ok: true });
  assert.equal(row(b.s, b.o.id).state, 'paid');
  assert.deepEqual(b.s.logs.filter((l) => l.includes(KIND_LOG)), ['portone 웹훅: 테스트 비밀 값으로 맞았는데 채널은 LIVE — 그대로 처리했어요 Transaction.Paid']);
  // 테스트 열쇠만 있음(실연동 비밀 값 없음) → 테스트 열쇠 서명은 통과 · 실연동 열쇠 서명은 401
  const c = await cardOrder({ env: { PORTONE_WEBHOOK_SECRET: undefined, PORTONE_WEBHOOK_SECRET_TEST: TEST_HOOK_SECRET } });
  c.s.net.payments[c.pid] = payment(c.o);
  const live = await c.s.hook(PAID, { paymentId: c.pid });
  assert.equal(live.status, 401);
  assert.equal(row(c.s, c.o.id).state, 'pending');
  assert.deepEqual(ok(await c.s.hook(PAID, { paymentId: c.pid }, { secret: TEST_HOOK_SECRET })), { ok: true });
  assert.equal(row(c.s, c.o.id).state, 'paid');
  // 한쪽 모양이 달라도 다른 쪽으로 됨(모양이 다른 비밀 값 이름만 기록)
  const d = await cardOrder({ env: { PORTONE_WEBHOOK_SECRET: 'whsec_!!!!', PORTONE_WEBHOOK_SECRET_TEST: TEST_HOOK_SECRET } });
  d.s.net.payments[d.pid] = payment(d.o);
  assert.deepEqual(ok(await d.s.hook(PAID, { paymentId: d.pid }, { secret: TEST_HOOK_SECRET })), { ok: true });
  assert.equal(row(d.s, d.o.id).state, 'paid');
  assert.ok(d.s.logs.some((l) => l.includes('비밀 값 PORTONE_WEBHOOK_SECRET 모양이 달라요')));
  for (const x of [a, b, c, d]) noSecrets(x.s, [], TEST_WORDS);
});

test('비밀 값 둘: 둘 다 틀린 열쇠면 401(DB 는 하루 한 번 알림만 · 포트원 없음) · 둘 다 없으면 503(DB·포트원 없음 · 기록은 이름만)', async () => {
  const a = await cardOrder({ env: { PORTONE_WEBHOOK_SECRET_TEST: TEST_HOOK_SECRET } });
  a.s.net.payments[a.pid] = payment(a.o);
  const n = spy(a.s);
  const r = await a.s.hook(PAID, { paymentId: a.pid }, { secret: OTHER_SECRET });
  assert.equal(r.status, 401);
  assert.deepEqual(r.body, { ok: false });
  assert.deepEqual(n.rpcs, ['bj401:hook'], '하루 한 번 세기만');
  assert.ok(n.tables.every((x) => ['bj_members', 'bj_push_subs', 'bj_orders'].includes(x)), '알림 보내기가 읽는 표만: ' + n.tables.join(','));
  assert.equal(a.s.net.calls.length, 0);
  assert.equal(row(a.s, a.o.id).state, 'pending');
  for (const env of [{ PORTONE_WEBHOOK_SECRET: undefined }, { PORTONE_WEBHOOK_SECRET: '', PORTONE_WEBHOOK_SECRET_TEST: '' }, { PORTONE_WEBHOOK_SECRET: 'whsec_', PORTONE_WEBHOOK_SECRET_TEST: 'whsec_!!!!' }]) {
    const t = await cardOrder({ env });
    t.s.net.payments[t.pid] = payment(t.o);
    const m = spy(t.s);
    for (const secret of [WEBHOOK_SECRET, TEST_HOOK_SECRET]) {
      const x = await t.s.hook(PAID, { paymentId: t.pid }, { secret });
      assert.equal(x.status, 503, JSON.stringify(env));
      assert.deepEqual(x.body, { ok: false });
    }
    assert.equal(m.db, 0);
    assert.equal(t.s.net.calls.length, 0);
    assert.equal(row(t.s, t.o.id).state, 'pending');
    assert.ok(t.s.logs.some((l) => l.includes('PORTONE_WEBHOOK_SECRET·PORTONE_WEBHOOK_SECRET_TEST')), '기록: 비밀 값 이름만');
    noSecrets(t.s, [], TEST_WORDS);
  }
  noSecrets(a.s, [], TEST_WORDS);
});

test('비밀 값 둘: 실연동 열쇠로 TEST 채널 구독의 카드 지움(BillingKey.Deleted)이 오면 그대로 처리(멈춤 + 알림) + 기록 한 줄', async () => {
  const { s, keys } = await prep(NOW, { subs: [['sactive00001', 'mDj', { channel: 'TEST', test_only: true }]], env: { PORTONE_WEBHOOK_SECRET_TEST: TEST_HOOK_SECRET } });
  s.net.keys[keys[0].billingKey].status = 'DELETED';
  assert.deepEqual(ok(await s.hook('BillingKey.Deleted', { billingKey: keys[0].billingKey })), { ok: true });
  assert.equal(subOf(s, 'sactive00001').state, 'stopped');
  assert.equal(said(s, KEY_GONE_HEAD).length, 1);
  assert.deepEqual(s.logs.filter((l) => l.includes(KIND_LOG)), ['portone 웹훅: 실연동 비밀 값으로 맞았는데 채널은 TEST — 그대로 처리했어요 BillingKey.Deleted']);
  noSecrets(s, keys, TEST_WORDS);
});
