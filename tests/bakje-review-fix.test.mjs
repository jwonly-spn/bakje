// 전체 검토(과제 12) 고침 시험: node --test tests/bakje-review-fix.test.mjs
// 기준: 기획/정기결제-20261123/검토/4-고칠-목록.md 1~8(서버·화면 글) — 원문 1-보안.md I-1·I-2·I-3·M-2 · 2-DB.md I1·I2 · 3-코드-화면.md I1·I3.
//  보안 검토 재현 시험 둘(sec-channel-mismatch · sec-foreign-key)은 이 파일로 옮겨 "고친 뒤 모양"을 본다(1 · 2).
// 이름·키·카드·결제자는 모두 지어낸 시험 값이에요(진짜 비밀 값 아님).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadBilling, fakeDb, setupBilling as setup, billingKey, payment, ok, row, entOf, sha, assertNoSecrets, SOURCE,
  SUB_LIVE, SUB_CARD, LIVE, SUB_DATA_KEY, PAYER, DAY, BILL_LIVE_CHANNEL, BILL_TEST_CHANNEL, RENEW_KEY, WEBHOOK_SECRET, SECRET, AFTER_DEC, PAID_FROM, monthEnd, monthAfter } from './helpers/billing-fakes.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const K = (s) => Date.parse(s + ':00+09:00');   // 'YYYY-MM-DDTHH:mm' 한국 시각
const END = K('2027-01-31T00:00');
const MUNCHKIN_END = (member = 'mDj') => [{ member, product: 'munchkin', until: END }];
const AGREE = { agree: true, agreeVer: 'sub-3' };
const MODE_ON = '결제 설정이 바뀌는 중이에요. 잠시 뒤 다시 켜 주세요.';
const MODE_SWAP = '결제 설정이 바뀌는 중이에요. 잠시 뒤 카드를 다시 바꿔 주세요.';
const KEY_BAD = '카드 등록을 확인하지 못했어요. 다시 등록해 주세요.';
const HOOK_401 = '⚠️ 포트원 웹훅 서명이 맞지 않아요 — 비밀 값을 확인해 주세요';
const RENEW_401 = '⚠️ 자동 결제 예약 작업 열쇠가 맞지 않아요';
const REGRANT = '⚠️ 기간 늘리기를 다시 했어요 — 확인해 주세요';
const GRANT_FAIL = '⚠️ 이용 기간을 늘리지 못했어요 — 15분 뒤 저절로 다시 늘려요. 직접 늘리지 말고, 다시 실패 알림이 오면 그때 확인해 주세요.';
const REGRANT_FAIL = '⚠️ 기간 늘리기를 다시 해도 안 됐어요 — 확인해 주세요';
const ZERO = { ok: true, charged: 0, failed: 0, moved: 0, stopped: 0, cleaned: 0, skipped: 0, errors: 0 };
const who = (id) => ({ id, name: PAYER.name, phoneNumber: PAYER.phone, email: PAYER.email });
const subOf = (s, id) => s.T.bj_subs.find((x) => x.id === id);
const subOrders = (s, id) => s.T.bj_orders.filter((o) => o.sub === id);
const posts = (s) => s.net.calls.filter((c) => c.method === 'POST' && c.url.endsWith('/billing-key'));
const deletes = (s) => s.net.calls.filter((c) => c.method === 'DELETE');
const livePaid = (s) => Object.values(s.net.payments).filter((p) => p.status === 'PAID' && p.channel?.type === 'LIVE');
const noSecrets = (s, keys) => assertNoSecrets(s, [...keys.map((k) => k.billingKey), PAYER.name, PAYER.phone, PAYER.email]);

// 잠근 빌링키(setupBilling 과 같은 SUB_DATA_KEY)
const box = loadBilling(['sealText']);
box.makeHandler({ db: fakeDb({}), env: (k) => ({ SUB_DATA_KEY })[k] });
// 켜진 구독 한 줄 + 그 빌링키의 포트원 조회 답 — channel 은 저장된 칸(기본은 test_only 에 맞음), keyChannel 은 포트원 답의 채널 종류(기본 = channel)
async function liveRow(id, member, now, { test_only = false, channel, keyChannel, keyOver = {}, ...more } = {}) {
  const ch = channel || (test_only ? 'TEST' : 'LIVE');
  const kc = keyChannel || ch;
  const k = billingKey({ channels: [kc === 'TEST' ? { ...BILL_TEST_CHANNEL } : { ...BILL_LIVE_CHANNEL }], ...keyOver });
  return {
    k, row: {
      id, member, plan: 'munchkin', months: 1, amount: 3000, album: null, state: 'active', billing_key: await box.sealText(k.billingKey), key_hash: sha(k.billingKey), key_gone: false,
      issue_id: 'mk-i' + id.slice(1).padEnd(11, '0').slice(0, 11), card_label: '먼치카드 ****1234', customer: null, channel: ch, test_only, cycle: 1, next_at: K('2027-01-28T10:00'), tries: 0,
      lock_at: null, notice_at: null, last_error: '', agreed_at: now - 40 * DAY, agreed_ver: 'sub-1', created: now - 40 * DAY, canceled: null, ...more
    }
  };
}
// 카드 등록 창이 만든 것처럼 가짜 포트원에 빌링키를 둔다(그 구독의 issueId · 회원 번호 · 결제하는 분 PAYER)
function keyFor(s, issueId, member, over = {}) {
  const k = billingKey({ issueId, customer: who(member), ...over });
  s.net.keys[k.billingKey] = k;
  return k;
}

// ================= 1. 채널(TEST·LIVE) ⇔ test_only (보안 I-1 · 코드 I2) =================

test('고침 1 ①(보안 I-1 재현 1): 테스트 구독 + 카드 바꾸기로 LIVE 키 → 409 · 새 키는 아무도 안 쥐어 지움 · 구독은 옛 키·TEST 그대로 · 다음 결제에도 실제 돈(LIVE) 없음', async () => {
  const now = K('2027-01-20T12:00');
  const { k, row: sub0 } = await liveRow('smix00000001', 'mDj', now, { test_only: true });
  // live 로 바꾼 뒤: card.mode live · billChannelKey = 실연동 정기결제 채널(키 글자 같음 — 가짜 포트원 채널 type 만 LIVE)
  const s = setup({ now, card: SUB_LIVE, subs: [sub0], ents: MUNCHKIN_END() });
  s.net.keys[k.billingKey] = k;
  const a = ok(await s.call('mDj', 'sub-card', { id: 'smix00000001' }));
  const nk = keyFor(s, a.issue.issueId, 'mDj');   // LIVE 채널
  const r = await s.call('mDj', 'sub-key', { id: 'smix00000001', billingKey: nk.billingKey });
  assert.equal(r.status, 409);
  assert.equal(r.body.error, MODE_SWAP);
  assert.equal(s.net.keys[nk.billingKey].status, 'DELETED', '아무 구독도 안 쥔 새 키는 지움(dropLateKey)');
  assert.equal(s.net.keys[k.billingKey].status, 'ISSUED', '옛 키는 그대로');
  const sub = subOf(s, 'smix00000001');
  assert.equal(sub.key_hash, sha(k.billingKey));
  assert.equal(sub.channel, 'TEST');
  assert.equal(sub.state, 'active');
  assert.equal(sub.lock_at, null);
  assert.ok(s.logs.some((l) => l.includes('채널') && l.includes('맞지 않아요')), '값 없이 한 줄 기록');
  // 운영자 "다음 결제를 지금으로"(테스트 구독만) → 예약 작업: 옛 TEST 키로 테스트 결제 — 실제 돈·환불 알림 없음
  s.setNow(K('2027-01-28T10:05'));
  ok(await s.call('mOp', 'ops-sub-now', { id: 'smix00000001' }));
  const rr = ok(await s.renew());
  assert.equal(rr.charged, 1);
  assert.equal(livePaid(s).length, 0, '실제 돈 결제 없음');
  assert.equal(subOrders(s, 'smix00000001')[0].state, 'test');
  assert.equal(s.net.hooks.filter((h) => h.includes('환불')).length, 0);
  noSecrets(s, [k, nk]);
});

test('고침 1 ②(보안 I-1 재현 2): 진짜 구독 + 카드 바꾸기로 TEST 키(billChannelKey 를 안 바꾼 채 live) → 409 · 옛 LIVE 키 그대로 · 다음 결제는 실제 결제·기간 늘어남', async () => {
  const now = K('2027-01-20T12:00');
  const { k, row: sub0 } = await liveRow('smix00000002', 'mDj', now);
  const s = setup({ now, card: SUB_LIVE, subs: [sub0], ents: MUNCHKIN_END() });
  s.net.keys[k.billingKey] = k;
  const a = ok(await s.call('mDj', 'sub-card', { id: 'smix00000002' }));
  const nk = keyFor(s, a.issue.issueId, 'mDj', { channels: [{ ...BILL_TEST_CHANNEL }] });
  const r = await s.call('mDj', 'sub-key', { id: 'smix00000002', billingKey: nk.billingKey });
  assert.equal(r.status, 409);
  assert.equal(r.body.error, MODE_SWAP);
  assert.equal(s.net.keys[nk.billingKey].status, 'DELETED');
  assert.equal(subOf(s, 'smix00000002').key_hash, sha(k.billingKey));
  assert.equal(subOf(s, 'smix00000002').channel, 'LIVE');
  s.setNow(K('2027-01-28T10:05'));
  const rr = ok(await s.renew());
  assert.equal(rr.charged, 1);
  const sub = subOf(s, 'smix00000002');
  assert.equal(sub.cycle, 2);
  assert.equal(entOf(s, 'mDj', 'munchkin'), monthAfter(END), '이용 기간이 늘어남(1/31 에 끊기지 않음)');
  noSecrets(s, [k, nk]);
});

test('고침 1 ③: 첫 등록 채널이 어긋남 — 테스트 구독 + LIVE 키 · 진짜 구독 + TEST 키(결제와 함께 · 자동 갱신만) → P3 꼴(구독 canceled·last_error key · 첫 신청 NONE · 결제 0 · 키 지움 · 글) / 맞으면 그대로', async () => {
  // 테스트 모드(mode test — test_only)인데 정기결제 채널은 LIVE(billChannelKey 만 실연동으로 바꿈)
  const s = setup({ now: AFTER_DEC, card: SUB_CARD });
  const a = ok(await s.call('mKg', 'sub-start', { plan: 'munchkin', months: 1, start: 'pay', ...AGREE }));
  assert.equal(a.sub.testOnly, true);
  const k1 = keyFor(s, a.issue.issueId, 'mKg');   // LIVE
  const r1 = ok(await s.call('mKg', 'sub-key', { id: a.sub.id, billingKey: k1.billingKey }));
  assert.equal(r1.state, 'failed');
  assert.equal(r1.message, MODE_ON);
  assert.equal(r1.sub.state, 'canceled');
  assert.equal(r1.order.state, 'canceled');
  const sub1 = subOf(s, a.sub.id);
  assert.equal(sub1.state, 'canceled');
  assert.equal(sub1.last_error, 'key');
  assert.equal(sub1.key_gone, true);
  assert.equal(sub1.billing_key, null);
  assert.equal(sub1.lock_at, null);
  assert.equal(row(s, a.order.id).pay_channel, 'NONE');
  assert.equal(posts(s).length, 0, '결제 없음');
  assert.equal(s.net.keys[k1.billingKey].status, 'DELETED');
  assert.equal(s.T.bj_entitlements.length, 0);
  // 진짜 구독(mode live) + TEST 키 — 결제와 함께
  const t = setup({ now: AFTER_DEC, card: SUB_LIVE });
  const b = ok(await t.call('mDj', 'sub-start', { plan: 'munchkin', months: 1, start: 'pay', ...AGREE }));
  const k2 = keyFor(t, b.issue.issueId, 'mDj', { channels: [{ ...BILL_TEST_CHANNEL }] });
  const r2 = ok(await t.call('mDj', 'sub-key', { id: b.sub.id, billingKey: k2.billingKey }));
  assert.equal(r2.state, 'failed');
  assert.equal(r2.message, MODE_ON);
  assert.equal(subOf(t, b.sub.id).state, 'canceled');
  assert.equal(subOf(t, b.sub.id).last_error, 'key');
  assert.equal(posts(t).length, 0);
  assert.equal(t.net.keys[k2.billingKey].status, 'DELETED');
  // 진짜 구독 + TEST 키 — 자동 갱신만(첫 신청 없음)
  const u = setup({ now: AFTER_DEC, card: SUB_LIVE, ents: MUNCHKIN_END() });
  const c = ok(await u.call('mDj', 'sub-start', { plan: 'munchkin', months: 1, start: 'key', ...AGREE }));
  const k3 = keyFor(u, c.issue.issueId, 'mDj', { channels: [{ ...BILL_TEST_CHANNEL }] });
  const r3 = ok(await u.call('mDj', 'sub-key', { id: c.sub.id, billingKey: k3.billingKey }));
  assert.equal(r3.state, 'failed');
  assert.equal(r3.message, MODE_ON);
  assert.equal(r3.order, undefined);
  assert.equal(subOf(u, c.sub.id).state, 'canceled');
  assert.equal(u.T.bj_orders.length, 0);
  // 맞으면 그대로: 테스트 구독 + TEST 키 → test(이용권 없음) · 구독 active
  const v = setup({ now: AFTER_DEC, card: SUB_CARD });
  const d = ok(await v.call('mKg', 'sub-start', { plan: 'munchkin', months: 1, start: 'pay', ...AGREE }));
  const k4 = keyFor(v, d.issue.issueId, 'mKg', { channels: [{ ...BILL_TEST_CHANNEL }] });
  const r4 = ok(await v.call('mKg', 'sub-key', { id: d.sub.id, billingKey: k4.billingKey }));
  assert.equal(r4.state, 'test');
  assert.equal(subOf(v, d.sub.id).state, 'active');
  assert.equal(subOf(v, d.sub.id).channel, 'TEST');
  assert.equal(livePaid(v).length, 0);
  for (const x of [s, t, u, v]) noSecrets(x, [k1, k2, k3, k4]);
});

test('고침 1 ④: 이미 저장된 채널이 test_only 와 어긋난 켜진 구독 → 결제하지 않고 stopped·last_error key + 운영자 알림 한 번(다음 차례엔 없음) · 맞는 구독은 그대로 결제', async () => {
  const now = K('2027-01-28T10:00');
  const a = await liveRow('sbadlive0001', 'mDj', now, { channel: 'TEST' });              // 진짜 구독인데 TEST 로 저장됨
  const b = await liveRow('sbadtest0001', 'mEtc', now, { test_only: true, channel: 'LIVE' }); // 테스트 구독인데 LIVE 로 저장됨
  const c = await liveRow('sgood0000001', 'mKg', now);                                      // 맞음
  const s = setup({ now, card: SUB_LIVE, subs: [a.row, b.row, c.row], ents: [...MUNCHKIN_END('mDj'), ...MUNCHKIN_END('mEtc'), ...MUNCHKIN_END('mKg')] });
  for (const x of [a, b, c]) s.net.keys[x.k.billingKey] = x.k;
  assert.deepEqual(ok(await s.renew()), { ...ZERO, charged: 1, stopped: 2, cleaned: 2 });
  for (const id of ['sbadlive0001', 'sbadtest0001']) {
    const sub = subOf(s, id);
    assert.equal(sub.state, 'stopped', id);
    assert.equal(sub.last_error, 'key', id);
    assert.equal(sub.next_at, null, id);
    assert.equal(subOrders(s, id).length, 0, id + ' 회차 신청도 없음');
  }
  assert.equal(posts(s).length, 1, '맞는 구독만 결제');
  assert.equal(subOf(s, 'sgood0000001').cycle, 2);
  const stops = s.net.hooks.filter((h) => h.startsWith('⚠️ 자동 갱신 멈춤'));
  assert.equal(stops.length, 2);
  for (const h of stops) assert.equal(h.split('\n')[3], '까닭: 카드 등록 채널(테스트·실결제)이 구독과 맞지 않아요');
  s.setNow(now + 10 * 60000);
  ok(await s.renew());
  assert.equal(s.net.hooks.filter((h) => h.startsWith('⚠️ 자동 갱신 멈춤')).length, 2, '알림은 한 번');
  noSecrets(s, [a.k, b.k, c.k]);
});

// ================= 2. issueId·customer.id 없거나 다르면 거절 (보안 I-2) =================

test('고침 2(보안 I-2 재현): 조회 답에 issueId·customer.id 가 없는 남의 빌링키 → 400 · 붙지 않음 · 결제 0 · 남의 키를 지우지도 않음 / 한 칸만 있거나 빈 글이어도 400 / 둘 다 맞으면 붙음', async () => {
  const s = setup({ now: AFTER_DEC, card: SUB_LIVE });
  const victim = billingKey();   // 밤톨이 휴대폰에서 등록한 키(주소에서 새어 나감) — issueId·customer.id 없음(도우미 기본 모양)
  s.net.keys[victim.billingKey] = victim;
  const a = ok(await s.call('mEtc', 'sub-start', { plan: 'munchkin', months: 1, start: 'pay', ...AGREE }));
  const r = await s.call('mEtc', 'sub-key', { id: a.sub.id, billingKey: victim.billingKey, customer: { fullName: '가짜결제자', phoneNumber: '01000000001', email: 'fake@example.com' } });
  assert.equal(r.status, 400);
  assert.equal(r.body.error, KEY_BAD);
  assert.equal(posts(s).length, 0, '피해자 카드 결제 없음');
  assert.equal(deletes(s).length, 0, '남의 키를 우리가 지우지 않음');
  assert.equal(s.net.keys[victim.billingKey].status, 'ISSUED');
  const variants = [
    ['issueId 만 맞음', { issueId: a.issue.issueId, customer: { name: PAYER.name, phoneNumber: PAYER.phone, email: PAYER.email } }],
    ['회원 번호만 맞음', { customer: who('mEtc') }],
    ['issueId 빈 글', { issueId: '', customer: who('mEtc') }],
    ['회원 번호 빈 글', { issueId: a.issue.issueId, customer: who('') }],
    ['issueId null', { issueId: null, customer: who('mEtc') }]
  ];
  for (const [what, over] of variants) {
    const k = billingKey(over);
    s.net.keys[k.billingKey] = k;
    const x = await s.call('mEtc', 'sub-key', { id: a.sub.id, billingKey: k.billingKey });
    assert.equal(x.status, 400, what);
    assert.equal(x.body.error, KEY_BAD, what);
  }
  const sub = subOf(s, a.sub.id);
  assert.equal(sub.state, 'ready');
  assert.equal(sub.key_gone, true);
  assert.equal(sub.lock_at, null);
  assert.equal(posts(s).length, 0);
  assert.equal(deletes(s).length, 0);
  // 둘 다 있고 맞음 → 붙고 결제
  const mine = keyFor(s, a.issue.issueId, 'mEtc');
  assert.equal(ok(await s.call('mEtc', 'sub-key', { id: a.sub.id, billingKey: mine.billingKey })).state, 'active');
  assert.equal(posts(s).length, 1);
  assert.equal(posts(s)[0].body.billingKey, mine.billingKey);
  assert.equal(s.net.keys[victim.billingKey].status, 'ISSUED');
  assertNoSecrets(s, [victim.billingKey, mine.billingKey, PAYER.name, PAYER.phone, PAYER.email, '가짜결제자', 'fake@example.com']);
});

// ================= 3. 401 을 조용히 두지 않기 (보안 I-3 · DB I2) =================

test('고침 3: 웹훅 401(서명·시각·머리말) → 값 없이 종류만 한 줄 · 하루 한 번(bj401:hook · 86400초 · 1번) 운영자 알림 · 답 {ok:false} 그대로 · 표·포트원 안 건드림', async () => {
  const s = setup({ now: AFTER_DEC, card: LIVE });
  const o = ok(await s.call('mDj', 'card-start', { plan: 'munchkin', months: 1 })).order;
  s.net.payments['mk-' + o.id] = payment(o);
  const rpcs = [];
  const rpc = s.db.rpc;
  s.db.rpc = (name, a) => { rpcs.push(a); return rpc(name, a); };
  const before = JSON.stringify([s.T.bj_orders, s.T.bj_entitlements]);
  const other = 'whsec_' + Buffer.from('another-webhook-secret-for-test-only').toString('base64');
  const now = s.now();
  const data = { paymentId: 'mk-' + o.id };
  for (const opts of [{ secret: other }, { at: now - 301000 }, { bare: true }]) {
    const r = await s.hook('Transaction.Paid', data, opts);
    assert.equal(r.status, 401);
    assert.deepEqual(r.body, { ok: false });
  }
  const lines = s.logs.filter((l) => l.startsWith('portone 웹훅 401'));
  assert.deepEqual(lines, ['portone 웹훅 401 서명', 'portone 웹훅 401 시각', 'portone 웹훅 401 머리말']);
  assert.deepEqual(rpcs.map((x) => [x.p_key, x.p_seconds, x.p_max]), [['bj401:hook', 86400, 1], ['bj401:hook', 86400, 1], ['bj401:hook', 86400, 1]]);
  const alerts = s.net.hooks.filter((h) => h.startsWith(HOOK_401));
  assert.equal(alerts.length, 1, '하루 한 번');
  assert.equal(s.net.calls.length, 0, '포트원 안 부름');
  assert.equal(JSON.stringify([s.T.bj_orders, s.T.bj_entitlements]), before, '신청·기간 그대로');
  assertNoSecrets(s, [WEBHOOK_SECRET, WEBHOOK_SECRET.slice('whsec_'.length), 'portone-webhook-secret-for-test-only', other, 'another-webhook-secret-for-test-only', SECRET]);
  // 서명이 맞으면 그대로 200(알림 없음)
  assert.deepEqual(ok(await s.hook('Transaction.Paid', data)), { ok: true });
  assert.equal(s.net.hooks.filter((h) => h.startsWith(HOOK_401)).length, 1);
});

test('고침 3: renew-run 열쇠 틀림·없음 → 401 {ok:false} · 값 없이 한 줄 · 하루 한 번(bj401:renew) 운영자 알림 · 보낸 열쇠·진짜 열쇠는 기록·알림에 없음', async () => {
  const s = setup({ now: K('2027-01-28T10:00'), card: SUB_LIVE });
  const sent = 'wrong-renew-key-sent-by-someone-0000';
  for (const key of [sent, null, RENEW_KEY.slice(0, -1)]) {
    const r = await s.renew(key);
    assert.equal(r.status, 401);
    assert.deepEqual(r.body, { ok: false });
  }
  assert.equal(s.logs.filter((l) => l.startsWith('renew-run 401')).length, 3);
  assert.equal(s.db.hits.get('bj401:renew'), 3);
  assert.deepEqual(s.net.hooks.filter((h) => h.startsWith(RENEW_401)).length, 1);
  assertNoSecrets(s, [sent, RENEW_KEY]);
  assert.deepEqual(ok(await s.renew()), ZERO);
});

// ================= 4. 카드 바꾸기 옛 키 지우기 실패 기록에 구독 번호 (보안 M-2) =================

test('고침 4: 카드 바꾸기에서 옛 카드 등록 지우기가 실패하면 기록 한 줄에 구독 번호(비밀 아님) — 빌링키는 없음 · 바꾸기는 그대로', async () => {
  const now = K('2027-01-20T12:00');
  const { k, row: sub0 } = await liveRow('sswapfail001', 'mDj', now);
  const s = setup({ now, card: SUB_LIVE, subs: [sub0], ents: MUNCHKIN_END() });
  s.net.keys[k.billingKey] = k;
  s.net.deleteWith(() => 500);
  const a = ok(await s.call('mDj', 'sub-card', { id: 'sswapfail001' }));
  const nk = keyFor(s, a.issue.issueId, 'mDj');
  assert.equal(ok(await s.call('mDj', 'sub-key', { id: 'sswapfail001', billingKey: nk.billingKey })).state, 'active');
  assert.equal(subOf(s, 'sswapfail001').key_hash, sha(nk.billingKey));
  const line = s.logs.find((l) => l.includes('옛 카드 등록을 지우지 못했어요'));
  assert.ok(line, '기록 한 줄');
  assert.ok(line.includes('sswapfail001'), '구독 번호');
  noSecrets(s, [k, nk]);
});

// ================= 5. paid 와 기간 늘리기 사이 끊김 — granted (DB I1 작은 안) =================

// bj_entitlements upsert 를 n 번 실패시킴(끊김 흉내 — 그 뒤에는 정상)
function breakGrant(s, n = 1) {
  const from = s.db.from;
  s.db.from = (name) => {
    const b = from(name);
    if (name === 'bj_entitlements' && n > 0) {
      b.upsert = () => { n--; return { then: (res, rej) => Promise.resolve({ data: null, error: { code: '57P01', message: '시험: 끊김' } }).then(res, rej) }; };
    }
    return b;
  };
}

test('고침 5: 카드 결제가 paid 가 되고 기간을 늘리면 granted = 그때 · 계좌이체 확인(ops-confirm)은 granted 를 쓰지 않음', async () => {
  const s = setup({ now: AFTER_DEC, card: LIVE, orders: [{ id: 'obank0000001', member: 'mEtc', nick: '달무리', plan: 'munchkin', months: 1, amount: 3000, payer: '달무리1234', created: AFTER_DEC - 60000, sent: AFTER_DEC - 30000 }] });
  const o = ok(await s.call('mDj', 'card-start', { plan: 'munchkin', months: 1 })).order;
  s.net.payments['mk-' + o.id] = payment(o);
  assert.equal(ok(await s.call('mDj', 'card-done', { id: o.id })).state, 'paid');
  assert.equal(row(s, o.id).granted, AFTER_DEC);
  ok(await s.call('mOp', 'ops-confirm', { id: 'obank0000001' }));
  assert.equal(row(s, 'obank0000001').granted, null, '계좌이체 길은 그대로');
  // 자동 갱신 첫 결제도 같음
  const t = setup({ now: AFTER_DEC, card: SUB_LIVE });
  const a = ok(await t.call('mDj', 'sub-start', { plan: 'munchkin', months: 1, start: 'pay', ...AGREE }));
  const k = keyFor(t, a.issue.issueId, 'mDj');
  assert.equal(ok(await t.call('mDj', 'sub-key', { id: a.sub.id, billingKey: k.billingKey })).state, 'active');
  assert.equal(row(t, a.order.id).granted, AFTER_DEC);
});

test('고침 5: paid 인데 기간 늘리기가 끊긴 카드 신청(granted 없음) → 15분 지난 뒤 renew-run 이 다시 늘리고 granted 채움 + 운영자 알림 한 번 · 15분 안·계좌이체·test 는 건드리지 않음', async () => {
  const s = setup({ now: AFTER_DEC, card: LIVE, orders: [
    // 계좌이체 확인(granted 를 안 씀) — 오래됨
    { id: 'obank0000001', member: 'mEtc', nick: '달무리', plan: 'munchkin', months: 1, amount: 3000, payer: '달무리1234', created: 1, state: 'paid', done: AFTER_DEC - 10 * DAY },
    // 테스트 결제(이용권 없음)
    { id: 'otest0000001', member: 'mKg', nick: '심사', plan: 'munchkin', months: 1, amount: 3000, payer: '심사1234', created: 1, state: 'test', done: AFTER_DEC - 10 * DAY, pay: 'card', pay_id: 'mk-otest0000001' }] });
  const o = ok(await s.call('mDj', 'card-start', { plan: 'munchkin', months: 1 })).order;
  s.net.payments['mk-' + o.id] = payment(o);
  breakGrant(s, 1);
  const done = ok(await s.call('mDj', 'card-done', { id: o.id }));
  assert.equal(done.state, 'paid');
  assert.equal(done.message, '결제는 끝났어요. 이용 기간은 잠시 뒤 저절로 늘어나요.');   // DJ 글도 사실대로(고침 2)
  // 운영자 알림: 직접 늘리지 말라고(15분 뒤 저절로 다시 — 직접 늘리면 두 번이 됨 · 고침 2)
  const first = s.net.hooks.filter((h) => h.startsWith('💳 카드 결제'));
  assert.equal(first.length, 1);
  assert.equal(first[0].split('\n').pop(), GRANT_FAIL);
  assert.ok(!s.net.hooks.some((h) => h.includes('직접 늘리거나 환불')), '옛 글 없음');
  assert.equal(row(s, o.id).granted, null);
  assert.equal(entOf(s, 'mDj', 'munchkin'), undefined, '끊겨서 기간이 안 늘어남');
  // 15분 안: 그대로
  s.setNow(AFTER_DEC + 14 * 60000);
  assert.deepEqual(ok(await s.renew()), ZERO);
  assert.equal(entOf(s, 'mDj', 'munchkin'), undefined);
  // 15분 지남: 다시 늘림 + granted + 알림 한 번
  const later = AFTER_DEC + 16 * 60000;
  s.setNow(later);
  assert.deepEqual(ok(await s.renew()), ZERO);
  assert.equal(entOf(s, 'mDj', 'munchkin'), monthEnd(PAID_FROM));
  assert.equal(row(s, o.id).granted, later);
  const al = s.net.hooks.filter((h) => h.startsWith(REGRANT));
  assert.equal(al.length, 1);
  assert.deepEqual(al[0].split('\n').slice(0, 2), [REGRANT, '밤톨 · 먼치킨 PLUS (봇) 1개월']);
  // 다음 차례엔 없음 · 계좌이체·test 그대로
  s.setNow(later + 10 * 60000);
  ok(await s.renew());
  assert.equal(entOf(s, 'mDj', 'munchkin'), monthEnd(PAID_FROM), '두 번 늘지 않음');
  assert.equal(s.net.hooks.filter((h) => h.startsWith(REGRANT)).length, 1);
  assert.equal(entOf(s, 'mEtc', 'munchkin'), undefined);
  assert.equal(entOf(s, 'mKg', 'munchkin'), undefined);
  assert.equal(row(s, 'obank0000001').granted, null);
});

test('고침 5: 자동 갱신 회차 신청도 같음 — 다시 늘리기가 또 실패하면 granted 는 비운 채(다음 차례 다시) · renew-run 답 errors 에 셈 · 다시 늘리기 실패 운영자 알림은 하루 한 번(고침 2)', async () => {
  const now = K('2027-01-28T10:00');
  const { k, row: sub0 } = await liveRow('sregrant0001', 'mDj', now, { cycle: 2, next_at: K('2027-02-27T10:00') });
  const paid = { id: 'oregrant0001', member: 'mDj', nick: '밤톨', plan: 'munchkin', months: 1, amount: 3000, payer: '밤톨0000', created: now - 3600000, pay: 'card', pay_id: 'mk-oregrant0001',
    state: 'paid', done: now - 3000000, pay_at: now - 3000000, pay_channel: 'LIVE', sub: 'sregrant0001', sub_cycle: 2 };
  const s = setup({ now, card: SUB_LIVE, subs: [sub0], orders: [paid], ents: MUNCHKIN_END() });
  s.net.keys[k.billingKey] = k;
  breakGrant(s, 2);
  assert.deepEqual(ok(await s.renew()), { ...ZERO, errors: 1 });
  assert.equal(row(s, 'oregrant0001').granted, null);
  assert.equal(s.net.hooks.filter((h) => h.startsWith(REGRANT)).length, 0);
  const fails = () => s.net.hooks.filter((h) => h.startsWith(REGRANT_FAIL));
  assert.equal(fails().length, 1, '다시 늘리기 실패 알림 한 번');
  assert.deepEqual(fails()[0].split('\n').slice(1, 2), ['밤톨 · 먼치킨 PLUS (봇) 1개월 · 2회차']);
  assert.equal(s.db.hits.get('bjrg:oregrant0001'), 1);
  s.setNow(now + 10 * 60000);
  assert.deepEqual(ok(await s.renew()), { ...ZERO, errors: 1 });
  assert.equal(fails().length, 1, '또 실패해도 그날은 알림 다시 없음');
  s.setNow(now + 20 * 60000);
  assert.deepEqual(ok(await s.renew()), ZERO);
  assert.equal(entOf(s, 'mDj', 'munchkin'), monthAfter(END));
  assert.equal(row(s, 'oregrant0001').granted, now + 20 * 60000);
  const al = s.net.hooks.filter((h) => h.startsWith(REGRANT));
  assert.equal(al.length, 1);
  assert.equal(al[0].split('\n')[1], '밤톨 · 먼치킨 PLUS (봇) 1개월 · 2회차');
  assert.equal(posts(s).length, 0, '새 결제 없음');
  noSecrets(s, [k]);
});

// ================= 6. 예약 작업이 멈춘 것 보이기 (DB I2) =================

test('고침 6: renew-run 답에 skipped(결과를 아직 모름)·errors(한 차례 실패) 수 · ops-subs counts.late(켜짐·실패 중인데 next_at 이 15분 넘게 지남)', async () => {
  const now = K('2027-01-28T10:00');
  const a = await liveRow('sskip0000001', 'mDj', now);                                  // 앞 시도가 아직 결제 중(PENDING) → skipped
  const b = await liveRow('serror000001', 'mEtc', now, { billing_key: 'v1.not-a-real-sealed-text' });   // 잠근 글을 못 풂 → 503(errors)
  const pend = { id: 'opending0001', member: 'mDj', nick: '밤톨', plan: 'munchkin', months: 1, amount: 3000, payer: '밤톨0000', created: now - 60000, pay: 'card', pay_id: 'mk-opending0001', sub: 'sskip0000001', sub_cycle: 2 };
  const s = setup({ now, card: SUB_LIVE, subs: [a.row, b.row], orders: [pend], ents: [...MUNCHKIN_END('mDj'), ...MUNCHKIN_END('mEtc')] });
  s.net.keys[a.k.billingKey] = a.k;
  s.net.keys[b.k.billingKey] = b.k;
  s.net.payments['mk-opending0001'] = payment(pend, { status: 'PENDING' });
  assert.deepEqual(ok(await s.renew()), { ...ZERO, skipped: 1, errors: 1 });
  assert.equal(posts(s).length, 0);
  // ops-subs: late = 켜짐·실패 중 중 next_at < 지금 − 15분(끈 구독은 세지 않음)
  const c = await liveRow('slate0000001', 'mKg', now, { state: 'failing', tries: 1, next_at: now - 16 * 60000 });
  const d = await liveRow('snotlate0001', 'mOp', now, { test_only: true, next_at: now - 14 * 60000 });
  const f = await liveRow('slate0000002', 'mDj', now, { next_at: now - DAY });
  const e = await liveRow('soff00000001', 'mEtc', now, { state: 'canceled', next_at: now - DAY });
  const t = setup({ now, card: SUB_LIVE, subs: [c.row, d.row, f.row, e.row], ents: MUNCHKIN_END() });
  const m = ok(await t.call('mOp', 'ops-subs'));
  assert.deepEqual(m.counts, { on: 3, failing: 1, today: 2, tomorrow: 0, late: 2 });
});

// ================= 7. 등록 창을 닫은 새 앨범 + 자동 갱신 (코드 I3) =================

test('고침 7: 카드 등록 전(빌링키 없음) ready 구독을 끄면 그 구독의 기다리는 첫 신청도 canceled NONE — 새 앨범 주소가 풀려 바로 다시 신청됨 · 카드를 받은 ready·켜진 구독의 신청은 그대로', async () => {
  const s = setup({ now: AFTER_DEC, card: SUB_LIVE });
  const a = ok(await s.call('mDj', 'sub-start', { plan: 'album', months: 1, start: 'pay', newAlbum: { label: '먼치', name: '먼치 추억앨범' }, ...AGREE }));
  assert.ok(row(s, a.order.id).want_host, '실제 모드라 새 앨범 주소를 잡아 둠');
  // 등록 창을 닫음 → 화면이 조용히 sub-cancel
  const c = ok(await s.call('mDj', 'sub-cancel', { id: a.sub.id }));
  assert.equal(c.sub.state, 'canceled');
  assert.equal(row(s, a.order.id).state, 'canceled');
  assert.equal(row(s, a.order.id).pay_channel, 'NONE');
  assert.equal(subOf(s, a.sub.id).lock_at, null);
  assert.equal(s.net.calls.length, 0, '포트원 안 부름(키가 없으니 결제가 있을 수 없음)');
  // 체크를 끄고 계좌이체로 같은 주소 새 앨범 신청 → 409 없이 됨
  const b = ok(await s.call('mDj', 'order', { plan: 'album', months: 1, newAlbum: { label: '먼치', name: '먼치 추억앨범' } }));
  assert.equal(b.order.newAlbum.label, '먼치');
  // 카드를 받은 ready(첫 결제 확인 중)는 신청을 그대로(장부 Task 5 Ruling ①)
  const now = AFTER_DEC;
  const { k, row: keyed } = await liveRow('skeyed000001', 'mEtc', now, { state: 'ready', cycle: 0, next_at: null });
  const pend = { id: 'okeyed000001', member: 'mEtc', nick: '달무리', plan: 'munchkin', months: 1, amount: 3000, payer: '달무리0000', created: now - 60000, pay: 'card', pay_id: 'mk-okeyed000001', sub: 'skeyed000001', sub_cycle: 1 };
  const t = setup({ now, card: SUB_LIVE, subs: [keyed], orders: [pend] });
  t.net.keys[k.billingKey] = k;
  assert.equal(ok(await t.call('mEtc', 'sub-cancel', { id: 'skeyed000001' })).sub.state, 'canceled');
  assert.equal(row(t, 'okeyed000001').state, 'pending', '카드를 받은 구독의 신청은 그대로(늦은 결제는 웹훅)');
  noSecrets(t, [k]);
});

// ================= 8. 동의 글 판 (코드 I1) =================

test('고침 8: 동의 글 판 — 추억앨범 화면(app.js)은 SUB_AGREE_VER 상수(서버 판과 같은 글자)를 보내고 info 의 agreeVer 를 되돌려 보내지 않음', () => {
  const app = fs.readFileSync(path.join(ROOT, 'docs', 'app.js'), 'utf8');
  const server = /const SUB_AGREE_VER = '([^']+)'/.exec(SOURCE)?.[1];
  assert.equal(server, 'sub-3');
  assert.ok(app.includes(`const SUB_AGREE_VER = '${server}'`), '화면 상수 = 서버 판');
  assert.ok(!/agreeVer: [^,}]*info[^,}]*agreeVer/.test(app), 'info 값을 그대로 보내지 않음');
  assert.equal((app.match(/agreeVer: SUB_AGREE_VER/g) || []).length, 2, '결제하고 켜기 · 자동 갱신만 켜기');
});

// ================= 7·9·10·11 화면(추억앨범 app.js · 운영자 ops.js — 글로 확인, 모양은 사진) =================

test('고침 7·9·10·11(화면 글): 등록 창을 그만두면 조용히 sub-cancel(카드 바꾸기는 아님) · 앨범 맨 위 7일 띠(로그인한 주인) · 돌아온 페이지는 ssoRemember 안 함·trySso 기다림 · 결제하는 분 안내·실패 띠 날짜·"실패 중" · 운영자 결제 늦음', () => {
  const app = fs.readFileSync(path.join(ROOT, 'docs', 'app.js'), 'utf8');
  const ops = fs.readFileSync(path.join(ROOT, 'docs', 'ops', 'ops.js'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'docs', 'index.html'), 'utf8');
  // 7: PC 등록 창 그만둠 · 휴대폰 code 로 돌아옴(카드 이름 없는 ready 만)
  assert.match(app, /if \(from !== 'card'\) await billCall\('sub-cancel', \{ id \}\)\.catch\(\(\) => \{\}\);/);
  assert.match(app, /if \(!was\.cardLabel\) await billCall\('sub-cancel', \{ id: p\.id \}\)\.catch\(\(\) => \{\}\);/);
  // 9: 앨범 맨 위(프로필 앞) · 로그인한 주인만 · 이용권 창 띠와 같은 함수(같은 글·같은 조건)
  assert.match(app, /h\('main', \{ class: 'wrap' \}, renewTopSlot\(\), profile,/);
  assert.match(app, /const band = acctOwner\(\) && RENEW_TOP\.who === S\.session && BILL\.info \? renewSoonBand\(BILL\.info\) : null;/);
  // 10: 돌아온 페이지(PAY_BACK·SUB_BACK)는 ssoRemember 를 부르지 않고, 로그인 전이면 trySso 를 기다린 뒤 이어서
  assert.match(app, /if \(!RETURN\) \{ if \(!S\.session\) sso = trySso\(\); else if \(!back\) ssoRemember\(\); \}/);
  const at = app.indexOf('if (back && sso) await sso;');
  assert.ok(at > 0 && at < app.indexOf('if (SUB_BACK) await subBack(SUB_BACK);') && at < app.indexOf('if (PAY_BACK) await payBack(PAY_BACK);'), 'trySso 를 먼저 기다림');
  // 11 ①: 정기결제 길(켜기 창·카드 바꾸기 창·결제 방법 "1개월 정기결제" 결제 칸 — 2026-12-11 체크 상자 대신 따로 된 칸) 안내 · 카드 1회 글은 그대로
  assert.ok(app.includes("const PAYER_NOTE_SUB = '카드 결제창에 넘기는 정보예요. 먼치킨 서버가 결제 회사로 넘기기만 하고 저장하지 않아요.';"));
  assert.ok(app.includes("const PAYER_NOTE = '카드 결제창에 넘기는 정보예요. 결제 회사로만 보내고 먼치킨은 저장하지 않아요.';"));
  assert.ok(app.includes("payerBox('r', st, true)") && app.includes("payerBox('c', st, true)") && app.includes('const payer = payerBox(key, st, true);'));
  assert.ok(!app.includes('payer?.hint('), '1회 결제 칸에서 정기결제로 바꾸는 체크 상자는 없앰(2026-12-11)');
  // 11 ②③: 다음 시도 날짜는 서버 nextAt · 실패 중이면 경고 글자
  assert.ok(!app.includes('내일 다시 해요'));
  assert.ok(app.includes('${monthDay(live.nextAt)}에 다시 해요(남은 ${live.triesLeft}번)'));
  assert.ok(app.includes("live.state === 'failing' ? h('b', { class: 'bad', text: '실패 중' }) : h('b', { class: 'ok', text: '켜짐' })"));
  // 6: 운영자 앱 한 줄 — 늦음이 있을 때만
  assert.ok(ops.includes("${c.late > 0 ? ` · ⚠️ 결제 늦음 ${c.late}` : ''}"));
  // 판 번호: main 합침(2026-12-07)부터 deploy.cjs 가 올릴 때 내용 해시(?v=8자리)로 바꿔 씀 — 주소 꼴만 확인(예전 기대: app.js 70 · styles.css 593)
  assert.match(html, /src="app\.js\?v=[0-9a-f]+"/);
  assert.match(html, /href="styles\.css\?v=[0-9a-f]+"/);
});