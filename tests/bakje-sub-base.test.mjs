// 함수 bakje-billing v7 자동 갱신 바탕(과제 2) 시험: node --test tests/bakje-sub-base.test.mjs
// 설정(card.subOn·billChannelKey) · 날짜 셈(끝나기 3일 전 그날 오전 10시 · 실패 뒤 다음 날 10시) · 끝날 셈(grantOrder 와 같음) · 잠금 글(AES-GCM, SUB_DATA_KEY)
//  · 읽기 답(info.card.sub · info.subs · munchkin-pass renew · orderOut.sub) · 구독 신청은 서버만 다룸 · health v 7.
// 기준: 기획/정기결제-20261123/계획.md Task 2 · 설계안.md 4·6·7장 + "사용자 결정 (11/23)" · 사전 점검 H1·S10.
// 이름·키·카드·결제자는 모두 지어낸 시험 값이에요(진짜 비밀 값 아님).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  loadBilling, fakeDb, setupBilling as setup, ok, row, assertNoSecrets, COLUMNS, MEMBERS, STORE, CHANNEL, BILL_CHANNEL, CARD, LIVE, SUB_CARD, SUB_LIVE,
  SUB_DATA_KEY, BILLING, DAY, BEFORE_DEC, AFTER_JAN, PAID_FROM, monthEnd } from './helpers/billing-fakes.mjs';

const BROKEN = '잠시 문제가 생겼어요. 조금 뒤에 다시 해 주세요.';
const K = (s) => Date.parse(s + ':00+09:00');   // 'YYYY-MM-DDTHH:mm' 한국 시각
const HIDDEN_SUB = { show: false, canPay: false, channelKey: '', agreeVer: 'sub-3', months: [1] };
const SECRET_COLS = ['billing_key', 'customer', 'key_hash'];
const m = loadBilling(['nextAtOf', 'retryAtOf', 'kstDayStart', 'subEndOf', 'quoteEnd', 'sealText', 'openText', 'subCharge', 'subOut', 'SUB_COLS',
  'SUB_PLANS', 'SUB_AGREE_VER', 'RENEW_BEFORE', 'RENEW_HOUR', 'RENEW_TRIES', 'NOTICE_BEFORE', 'LOCK_STALE', 'READY_TTL', 'RENEW_BATCH']);
m.makeHandler({ db: fakeDb({}), env: (k) => ({ SUB_DATA_KEY })[k] });

// 구독 줄(bj_subs) — 비밀 칸(billing_key·customer·key_hash)에는 지어낸 값
const SEALED_KEY = 'v1.made-up-sealed-billing-key-0001', SEALED_CUSTOMER = 'v1.made-up-sealed-customer-0001', KEY_HASH = 'made-up-key-hash-0001';
const subRow = (id, member, state, more = {}) => ({ id, member, plan: 'bundle', months: 1, amount: 5000, album: null, state, billing_key: SEALED_KEY, key_hash: KEY_HASH,
  key_gone: false, issue_id: 'mk-i' + id.slice(1).padEnd(11, '0').slice(0, 11), card_label: '먼치카드 ****1234', customer: SEALED_CUSTOMER, channel: 'LIVE', test_only: false,
  cycle: 1, next_at: K('2027-01-28T10:00'), tries: 0, lock_at: null, notice_at: null, last_error: '', agreed_at: BEFORE_DEC - DAY, agreed_ver: 'sub-1', created: BEFORE_DEC - DAY, canceled: null, ...more });

// ================= 값 =================

test('값: 자동 갱신 이용권 셋 · 동의 글 판 · 3일 전 · 10시 · 3번 · 7일 · 15분 · 하루 · 25건', () => {
  assert.deepEqual([...m.SUB_PLANS], ['munchkin', 'album', 'bundle']);
  assert.equal(m.SUB_AGREE_VER, 'sub-3');
  assert.equal(m.RENEW_BEFORE, 3 * DAY);
  assert.equal(m.RENEW_HOUR, 10);
  assert.equal(m.RENEW_TRIES, 3);
  assert.equal(m.NOTICE_BEFORE, 7 * DAY);
  assert.equal(m.LOCK_STALE, 15 * 60000);
  assert.equal(m.READY_TTL, DAY);
  assert.equal(m.RENEW_BATCH, 25);
});

test('SUB_COLS = bj_subs 칸 중 billing_key·customer·key_hash 뺀 것(다른 칸은 모두)', () => {
  const cols = m.SUB_COLS.split(',');
  assert.deepEqual([...cols].sort(), COLUMNS.bj_subs.filter((c) => !SECRET_COLS.includes(c)).sort());
  for (const c of SECRET_COLS) assert.ok(!cols.includes(c), c);
  assert.ok(!m.SUB_COLS.includes('*'));
});

// ================= 날짜 셈 =================

test('nextAtOf(끝) = 끝나기 3일 전 그 한국 날짜 오전 10시', () => {
  assert.equal(m.nextAtOf(K('2027-01-31T00:00')), K('2027-01-28T10:00'));
  assert.equal(m.nextAtOf(K('2027-12-27T00:00')), K('2027-12-24T10:00'));
  assert.equal(m.nextAtOf(K('2027-03-02T00:00')), K('2027-02-27T10:00'));
  assert.equal(m.nextAtOf(K('2027-02-09T15:23')), K('2027-02-06T10:00'));
});

test('retryAtOf(지금) = 다음 한국 날짜 오전 10시 · kstDayStart = 그 한국 날짜 0시', () => {
  assert.equal(m.retryAtOf(K('2027-01-28T10:04')), K('2027-01-29T10:00'));
  assert.equal(m.retryAtOf(K('2027-01-28T23:59')), K('2027-01-29T10:00'));
  assert.equal(m.retryAtOf(K('2027-01-28T00:00')), K('2027-01-29T10:00'), '0시도 다음 날');
  assert.equal(m.kstDayStart(K('2027-01-28T23:59')), K('2027-01-28T00:00'));
  assert.equal(m.kstDayStart(K('2027-01-28T00:00')), K('2027-01-28T00:00'));
  assert.equal(m.kstDayStart(Date.parse('2027-01-27T15:30:00Z')), K('2027-01-28T00:00'), 'UTC 로는 전날이어도 한국 날짜로');
});

test('subEndOf(plan, ents, albumPaid) = 그 이용권 제품들의 끝(없으면 0)과 앨범 결제 끝 중 가장 이른 날', () => {
  // 앨범 결제 끝(2/10)이 앨범 이용권 줄(3/2)보다 이르면 그날 — 먼치킨이 그보다 늦을 때
  assert.equal(m.subEndOf('bundle', { munchkin: K('2027-03-31T00:00'), album: K('2027-03-02T00:00') }, K('2027-02-10T00:00')), K('2027-02-10T00:00'));
  // 계획 글의 보기(먼치킨 1/31 · 앨범 3/2 · 앨범 결제 2/10)는 정의("가장 이른 값")대로 1/31 — 먼치킨이 먼저 끝나니 그 전에 결제해야 끊기지 않음(사전 점검 S8 과 같은 뜻)
  const ents = { munchkin: K('2027-01-31T00:00'), album: K('2027-03-02T00:00') };
  assert.equal(m.subEndOf('bundle', ents, K('2027-02-10T00:00')), K('2027-01-31T00:00'));
  assert.equal(m.subEndOf('bundle', ents, null), K('2027-01-31T00:00'), 'albumPaid null 이면 ents 만');
  assert.equal(m.subEndOf('munchkin', ents, K('2027-01-01T00:00')), K('2027-01-31T00:00'), '먼치킨만은 앨범을 안 봄');
  assert.equal(m.subEndOf('album', ents, K('2027-04-01T00:00')), K('2027-03-02T00:00'));
  assert.equal(m.subEndOf('album', { munchkin: 1 }, null), 0, '없으면 0');
  assert.equal(m.subEndOf('bundle', { munchkin: K('2027-01-31T00:00') }, K('2027-03-02T00:00')), 0, '앨범 이용권 줄이 없으면 0');
});

test('quoteEnd = 제품마다 max(지금, 끝, 1/1) + 개월(1년 = 달력 1년 · 1개월 = 30일) 중 가장 이른 날(grantOrder 와 같은 셈)', () => {
  assert.equal(m.quoteEnd('bundle', 1, {}, 0, K('2026-11-30T12:00')), K('2027-02-01T00:00'));
  assert.equal(m.quoteEnd('bundle', 12, {}, 0, K('2026-11-30T12:00')), K('2028-01-01T00:00'));   // 1년 = 달력 1년(2026-12-12 고침)
  assert.equal(m.quoteEnd('munchkin', 1, { munchkin: K('2027-01-20T00:00') }, null, K('2027-01-10T12:00')), K('2027-02-20T00:00'));
  // 묶음: 앨범 쪽이 더 이르면 그쪽 + 30일
  assert.equal(m.quoteEnd('bundle', 1, { munchkin: K('2027-03-02T00:00'), album: K('2027-03-02T00:00') }, K('2027-02-10T00:00'), K('2027-01-10T12:00')), K('2027-03-10T00:00'));
  // 유료화 뒤 끝난 이용권: 지금부터
  assert.equal(m.quoteEnd('album', 1, { album: K('2027-01-05T00:00') }, null, K('2027-01-10T12:00')), monthEnd(K('2027-01-10T12:00')));
  // grantOrder 가 실제로 늘리는 날과 같다(먼치킨 + 추억앨범 1개월, 1/1 전)
  const g = loadBilling(['grantOrder']);
  const now = K('2026-11-30T12:00');
  const db = fakeDb({ bj_members: MEMBERS, bj_entitlements: [], bj_albums: [{ id: 'amunchi', name: '먼치 추억앨범', state: 'active', paid_until: null }] });
  g.makeHandler({ db, env: () => undefined });
  return g.grantOrder({ id: 'oaaaaaaaaaaa', member: 'mDj', plan: 'bundle', months: 1, album: 'amunchi' }, now, true).then(({ until }) => {
    const want = m.quoteEnd('bundle', 1, {}, 0, now);
    assert.equal(until.munchkin, want);
    assert.equal(until.album, want);
    assert.equal(until.albumPaid, want);
  });
});

// ================= 금액 · 답 모양 =================

test('subCharge = min(동의한 금액, 지금 가격) · 가격을 내리면 새 값 · 올리면 옛 값 · 준비 중(0)이면 0', () => {
  const c = (prices, year = {}) => ({ prices: { munchkin: 0, album: 0, bundle: 0, ...prices }, year: { munchkin: 0, album: 0, bundle: 0, ...year } });
  const sub = { plan: 'bundle', months: 1, amount: 5000 };
  assert.equal(m.subCharge(sub, c({ bundle: 5000 })), 5000);
  assert.equal(m.subCharge(sub, c({ bundle: 4000 })), 4000, '내리면 새 값');
  assert.equal(m.subCharge(sub, c({ bundle: 6000 })), 5000, '올리면 옛 값');
  assert.equal(m.subCharge(sub, c({ bundle: 0 })), 0, '준비 중');
  const year = { plan: 'munchkin', months: 12, amount: 30000 };
  assert.equal(m.subCharge(year, c({ munchkin: 3000 }, { munchkin: 28000 })), 28000);
  assert.equal(m.subCharge(year, c({ munchkin: 3000 })), 30000, '1년 값이 없으면 월 값 × 12');
  assert.equal(m.subCharge(year, c({ munchkin: 0 }, { munchkin: 28000 })), 0, '월 값이 0 이면 준비 중(buildOrder 와 같은 뜻)');
});

test('subOut: 답 모양(비밀 칸 없음) · triesLeft = 3 − tries · lastError 는 정한 글만', () => {
  const s = subRow('sabcdefghijk', 'mDj', 'failing', { album: 'amunchi', cycle: 2, tries: 1, notice_at: K('2027-01-21T10:00'), last_error: 'card' });
  const out = m.subOut(s, BILLING);
  assert.deepEqual(out, { id: 'sabcdefghijk', plan: 'bundle', months: 1, amount: 5000, charge: 5000, state: 'failing', nextAt: K('2027-01-28T10:00'), noticeAt: K('2027-01-21T10:00'),
    cardLabel: '먼치카드 ****1234', tries: 1, triesLeft: 2, cycle: 2, album: 'amunchi', testOnly: false, created: BEFORE_DEC - DAY, canceled: null, lastError: 'card' });
  for (const w of [SEALED_KEY, SEALED_CUSTOMER, KEY_HASH, 'mk-i', ...SECRET_COLS]) assert.ok(!JSON.stringify(out).includes(w), w);
  for (const e of ['', 'card', 'customer', 'price', 'album', 'key', 'account']) assert.equal(m.subOut({ ...s, last_error: e }, BILLING).lastError, e);
  assert.equal(m.subOut({ ...s, last_error: '포트원 답: 카드 한도 초과 1234' }, BILLING).lastError, '', '정한 글 밖은 빈 글');
  const bare = m.subOut({ id: 's1', plan: 'munchkin', months: 12, amount: 30000, state: 'ready', tries: 0, cycle: 0, test_only: true, created: 5, card_label: '' }, BILLING);
  assert.equal(bare.nextAt, null);
  assert.equal(bare.noticeAt, null);
  assert.equal(bare.album, null);
  assert.equal(bare.canceled, null);
  assert.equal(bare.testOnly, true);
  assert.equal(bare.triesLeft, 3);
  assert.equal(bare.charge, 30000);
});

// ================= 잠금 글 =================

test('sealText/openText: 되풀면 같은 글 · 두 번 잠그면 다른 글 · 잠근 글에 원래 글이 없음 · 모양 v1.<iv>.<암호글>(AES-256-GCM, 열쇠 SHA-256(SUB_DATA_KEY))', async () => {
  const plain = 'billing-key-made-up-0001 먼치결제자 01000000000';
  const a = await m.sealText(plain), b = await m.sealText(plain);
  assert.equal(await m.openText(a), plain);
  assert.equal(await m.openText(b), plain);
  assert.notEqual(a, b);
  for (const t of [a, b]) {
    assert.match(t, /^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$/);
    for (const w of ['billing-key-made-up-0001', '먼치결제자', '01000000000', Buffer.from(plain).toString('base64url').slice(0, 12)]) assert.ok(!t.includes(w), w);
  }
  // 다른 곳(node:crypto)에서도 같은 열쇠로 풀린다 — 모양이 정해져 있어야 다음 판도 읽음
  const [, iv, body] = a.split('.');
  const buf = Buffer.from(body, 'base64url');
  const d = crypto.createDecipheriv('aes-256-gcm', crypto.createHash('sha256').update(SUB_DATA_KEY).digest(), Buffer.from(iv, 'base64url'));
  d.setAuthTag(buf.subarray(buf.length - 16));
  assert.equal(Buffer.concat([d.update(buf.subarray(0, buf.length - 16)), d.final()]).toString('utf8'), plain);
});

test('sealText/openText: SUB_DATA_KEY 없으면 503 · 다른 열쇠·바뀐 글·모양이 다르면 503(원래 글·열쇠를 기록에 안 남김)', async () => {
  const is503 = (e) => e?.status === 503 && e.message === BROKEN;
  const sealed = await m.sealText('먼치결제자');
  const logs = [];
  const con = { error: (...a) => logs.push(a.map(String).join(' ')), log: (...a) => logs.push(a.map(String).join(' ')) };
  const none = loadBilling(['sealText', 'openText'], { console: con });
  none.makeHandler({ db: fakeDb({}), env: () => undefined });
  await assert.rejects(none.sealText('x'), is503);
  await assert.rejects(none.openText(sealed), is503);
  const empty = loadBilling(['openText'], { console: con });
  empty.makeHandler({ db: fakeDb({}), env: (k) => ({ SUB_DATA_KEY: '   ' })[k] });
  await assert.rejects(empty.openText(sealed), is503, '빈칸뿐인 값도 없음');
  const other = loadBilling(['openText'], { console: con });
  other.makeHandler({ db: fakeDb({}), env: (k) => ({ SUB_DATA_KEY: 'another-made-up-key' })[k] });
  await assert.rejects(other.openText(sealed), is503);
  const same = loadBilling(['openText'], { console: con });
  same.makeHandler({ db: fakeDb({}), env: (k) => ({ SUB_DATA_KEY })[k] });
  assert.equal(await same.openText(sealed), '먼치결제자');
  const [v, iv, body] = sealed.split('.');
  const flip = body.slice(0, -2) + (body.at(-2) === 'A' ? 'B' : 'A') + body.at(-1);
  await assert.rejects(same.openText([v, iv, flip].join('.')), is503);
  for (const bad of ['', 'v2.' + iv + '.' + body, 'v1.' + iv, 'v1.short.' + body, null, 12]) await assert.rejects(same.openText(bad), is503, String(bad));
  assert.ok(logs.length > 0, '까닭은 기록에 남김(글 없이)');
  const text = logs.join('\n');
  for (const w of ['먼치결제자', SUB_DATA_KEY, 'another-made-up-key']) assert.ok(!text.includes(w), w);
});

// ================= info.card.sub =================

test('info card.sub: subOn off(설정에 없음) → 아무도 못 봄 · testers → 심사 계정·운영자만(보통 회원 show false) · 정기결제 채널 키', async () => {
  for (const card of [CARD, { ...CARD, subOn: 'off', billChannelKey: BILL_CHANNEL }, { ...CARD, subOn: 'everyone', billChannelKey: BILL_CHANNEL }, LIVE]) {
    const s = setup({ card });
    for (const who of ['mDj', 'mKg', 'mOp']) assert.deepEqual(ok(await s.call(who, 'info')).card.sub, HIDDEN_SUB, JSON.stringify(card) + who);
  }
  const none = setup({ card: null });
  assert.deepEqual(ok(await none.call('mOp', 'info')).card.sub, HIDDEN_SUB);
  const s = setup({ card: { ...CARD, subOn: 'testers', billChannelKey: BILL_CHANNEL } });
  assert.deepEqual(ok(await s.call('mDj', 'info')).card.sub, HIDDEN_SUB);
  assert.deepEqual(ok(await s.call('mEtc', 'info')).card.sub, HIDDEN_SUB);
  for (const who of ['mKg', 'mOp']) assert.deepEqual(ok(await s.call(who, 'info')).card.sub, { show: true, canPay: true, channelKey: BILL_CHANNEL, agreeVer: 'sub-3', months: [1] }, who);
  // testers + live: 보이는 사람은 같고 결제도 그 사람만
  const tl = setup({ card: { ...LIVE, subOn: 'testers', billChannelKey: BILL_CHANNEL } });
  assert.deepEqual(ok(await tl.call('mDj', 'info')).card.sub, HIDDEN_SUB);
  assert.deepEqual(ok(await tl.call('mKg', 'info')).card.sub, { show: true, canPay: true, channelKey: BILL_CHANNEL, agreeVer: 'sub-3', months: [1] });
  // card 의 다른 칸(카드 1회)은 그대로
  const c = ok(await s.call('mKg', 'info')).card;
  assert.deepEqual({ ...c, sub: undefined }, { show: true, canPay: true, mode: 'test', storeId: STORE, channelKey: CHANNEL, sub: undefined });
});

test('info card.sub: subOn all + mode test → 모두 show · 결제는 심사 계정·운영자만 · live 면 모두 · 채널 키·상점 아이디 없으면 결제 못 함', async () => {
  const s = setup({ card: SUB_CARD });
  assert.deepEqual(ok(await s.call('mDj', 'info')).card.sub, { show: true, canPay: false, channelKey: BILL_CHANNEL, agreeVer: 'sub-3', months: [1] });
  for (const who of ['mKg', 'mOp']) assert.deepEqual(ok(await s.call(who, 'info')).card.sub, { show: true, canPay: true, channelKey: BILL_CHANNEL, agreeVer: 'sub-3', months: [1] }, who);
  const live = setup({ card: SUB_LIVE });
  for (const who of ['mDj', 'mEtc', 'mKg']) assert.deepEqual(ok(await live.call(who, 'info')).card.sub, { show: true, canPay: true, channelKey: BILL_CHANNEL, agreeVer: 'sub-3', months: [1] }, who);
  const noKey = setup({ card: { ...SUB_LIVE, billChannelKey: '' } });
  assert.deepEqual(ok(await noKey.call('mOp', 'info')).card.sub, { show: true, canPay: false, channelKey: '', agreeVer: 'sub-3', months: [1] });
  const noStore = setup({ card: SUB_LIVE, env: { PORTONE_STORE_ID: '' } });
  assert.equal(ok(await noStore.call('mOp', 'info')).card.sub.canPay, false);
  // v23(2026-12-11 KG 2단계 검토 막음 2): 비밀 값 SUB_DATA_KEY 가 없으면(빈 글·빈칸만이어도) 결제 못 함 — 카드 등록 뒤 빌링키를 잠그지 못하는 503 을 미리 막음
  for (const key of ['', '   ']) {
    const noData = setup({ card: SUB_LIVE, env: { SUB_DATA_KEY: key } });
    for (const who of ['mDj', 'mKg', 'mOp']) assert.deepEqual(ok(await noData.call(who, 'info')).card.sub, { show: true, canPay: false, channelKey: BILL_CHANNEL, agreeVer: 'sub-3', months: [1] }, JSON.stringify(key) + who);
  }
  // 정기결제 채널 키 = 카드 1회 채널 키(일반결제 MID 로 정기결제가 나갈 뻔한 설정)면 결제 못 함 · 카드 1회는 그대로
  const same = setup({ card: { ...SUB_LIVE, billChannelKey: CHANNEL } });
  for (const who of ['mDj', 'mOp']) {
    const c = ok(await same.call(who, 'info')).card;
    assert.deepEqual(c.sub, { show: true, canPay: false, channelKey: CHANNEL, agreeVer: 'sub-3', months: [1] }, who);
    assert.equal(c.canPay, true, who);
  }
  // sub-start 도 같은 판정(403 · 구독 줄·신청 없음)
  for (const s2 of [setup({ card: SUB_LIVE, env: { SUB_DATA_KEY: '' } }), same]) {
    const r = await s2.call('mDj', 'sub-start', { plan: 'munchkin', months: 1, start: 'pay', agree: true, agreeVer: 'sub-3' });
    assert.equal(r.status, 403);
    assert.equal(s2.T.bj_subs.length, 0);
    assert.equal(s2.T.bj_orders.length, 0);
  }
  // 로그인 안 한 방문자의 가격 화면(prices)은 카드 1회 칸만(그대로)
  const p = ok(await live.call(null, 'prices'));
  assert.equal(p.card.sub, undefined);
});

// ================= info.subs =================

test('info subs: 내 구독만 created 내림차순 20개 · 비밀 칸(billing_key·customer·key_hash)의 값도 칸 이름도 답에 없음 · charge 는 가격을 내리면 새 값', async () => {
  const subs = [
    subRow('sold0000001', 'mDj', 'canceled', { created: BEFORE_DEC - 5 * DAY, canceled: BEFORE_DEC - 4 * DAY, key_gone: true, next_at: null }),
    subRow('snew0000001', 'mDj', 'active', { album: 'amunchi', created: BEFORE_DEC - DAY }),
    subRow('setc0000001', 'mEtc', 'active', { billing_key: 'v1.other-member-sealed', key_hash: 'other-hash' })
  ];
  const albums = [{ id: 'amunchi', name: '먼치 추억앨범', state: 'active', paid_until: null }];
  const s = setup({ subs, albums, owners: [{ album: 'amunchi', member: 'mDj', created: 1 }] });
  const info = ok(await s.call('mDj', 'info'));
  assert.deepEqual(info.subs.map((x) => x.id), ['snew0000001', 'sold0000001']);
  assert.deepEqual(info.subs[0], { id: 'snew0000001', plan: 'bundle', months: 1, amount: 5000, charge: 5000, state: 'active', nextAt: K('2027-01-28T10:00'), noticeAt: null,
    cardLabel: '먼치카드 ****1234', tries: 0, triesLeft: 3, cycle: 1, album: 'amunchi', testOnly: false, created: BEFORE_DEC - DAY, canceled: null, lastError: '' });
  assert.equal(info.subs[1].canceled, BEFORE_DEC - 4 * DAY);
  const text = JSON.stringify(info);
  for (const c of SECRET_COLS) assert.ok(!text.includes(c), '칸 이름 ' + c + ' 이 답에 나왔어요');
  assertNoSecrets(s, [SEALED_KEY, SEALED_CUSTOMER, KEY_HASH, 'v1.other-member-sealed', 'other-hash']);
  // 가격을 내리면 회차 금액(charge)도 내린 값 — 동의한 금액(amount)은 그대로
  const cheap = setup({ subs, albums, billing: { ...BILLING, prices: { ...BILLING.prices, bundle: 4000 } } });
  const c = ok(await cheap.call('mDj', 'info')).subs[0];
  assert.equal(c.amount, 5000);
  assert.equal(c.charge, 4000);
  const dear = setup({ subs, albums, billing: { ...BILLING, prices: { ...BILLING.prices, bundle: 6000 } } });
  assert.equal(ok(await dear.call('mDj', 'info')).subs[0].charge, 5000);
  // 구독이 없으면 빈 목록 · 20개까지
  assert.deepEqual(ok(await s.call('mKg', 'info')).subs, []);
  const lots = setup({ subs: Array.from({ length: 21 }, (_, i) => subRow('s' + String(i).padStart(10, '0'), 'mDj', 'canceled', { created: BEFORE_DEC - (30 - i) * DAY })) });
  const list = ok(await lots.call('mDj', 'info')).subs;
  assert.equal(list.length, 20);
  assert.equal(list[0].id, 's0000000020');
});

test('info 의 bj_subs 읽기는 SUB_COLS 칸만(* 나 비밀 칸을 고르지 않음)', async () => {
  const s = setup({ subs: [subRow('snew0000001', 'mDj', 'active')] });
  const seen = [];
  const from = s.db.from;
  s.db.from = (name) => {
    const b = from(name);
    if (name === 'bj_subs') { const sel = b.select; b.select = (cols) => { seen.push(cols); return sel(cols); }; }
    return b;
  };
  ok(await s.call('mDj', 'info'));
  ok(await s.call('mDj', 'munchkin-pass'));
  assert.ok(seen.length >= 2, '구독을 읽음');
  const { SUB_COLS } = m;
  for (const cols of seen) assert.equal(cols, SUB_COLS);
});

// ================= munchkin-pass renew =================

test('munchkin-pass renew: 구독 없음 → null · active → {on, nextAt, amount: 회차 금액, failing:false} · failing → failing:true · canceled·stopped·ready → null', async () => {
  const pass = async (subs, more = {}) => ok(await setup({ now: AFTER_JAN, subs, ...more }).call('mDj', 'munchkin-pass'));
  const none = await pass([]);
  assert.equal(none.renew, null);
  assert.equal(none.active, false, '그 밖의 답은 그대로');
  const at = K('2027-01-28T10:00');
  assert.deepEqual((await pass([subRow('sa', 'mDj', 'active', { next_at: at })])).renew, { on: true, nextAt: at, amount: 5000, failing: false });
  assert.deepEqual((await pass([subRow('sf', 'mDj', 'failing', { next_at: K('2027-01-29T10:00'), tries: 1 })])).renew, { on: true, nextAt: K('2027-01-29T10:00'), amount: 5000, failing: true });
  for (const st of ['canceled', 'stopped', 'ready']) assert.equal((await pass([subRow('sx', 'mDj', st)])).renew, null, st);
  // 다른 회원 구독은 안 봄 · 금액은 회차 금액(가격을 내리면 내린 값)
  assert.equal((await pass([subRow('so', 'mEtc', 'active')])).renew, null);
  const cheap = await pass([subRow('sa', 'mDj', 'active', { next_at: at })], { billing: { ...BILLING, prices: { ...BILLING.prices, bundle: 4000 } } });
  assert.equal(cheap.renew.amount, 4000);
  // 끝난 구독 + 켜진 구독 → 켜진 것
  const both = await pass([subRow('sc', 'mDj', 'canceled', { created: 1, next_at: null, amount: 3000, plan: 'munchkin' }), subRow('sa', 'mDj', 'active', { next_at: at })]);
  assert.deepEqual(both.renew, { on: true, nextAt: at, amount: 5000, failing: false });
  const s = setup({ now: AFTER_JAN, subs: [subRow('sa', 'mDj', 'active')] });
  ok(await s.call('mDj', 'munchkin-pass'));
  assertNoSecrets(s, [SEALED_KEY, SEALED_CUSTOMER, KEY_HASH]);
});

// ================= 구독 신청은 서버만 =================

test('구독 신청(sub 칸 있음)은 서버만: card-done·cancel 404 · info 때 포트원 부름 0번 · 그런 신청 3개가 있어도 order·card-start 됨 · 같은 내용 card-start 가 다시 쓰지 않음(새 번호) · orderOut sub·subCycle', async () => {
  const sub = subRow('sserver00001', 'mKg', 'ready', { plan: 'munchkin', amount: 3000, test_only: true, cycle: 0, next_at: null });
  const subOrder = (id, more = {}) => ({ id, member: 'mKg', nick: '심사', plan: 'munchkin', months: 1, amount: 3000, payer: '심사0000', created: BEFORE_DEC - 10 * 60000,
    pay: 'card', pay_id: 'mk-' + id, test_only: true, sub: 'sserver00001', sub_cycle: 1, ...more });
  const orders = [subOrder('osuba0000001'), subOrder('osuba0000002'), subOrder('osuba0000003'),
    subOrder('osubc0000001', { state: 'canceled', done: BEFORE_DEC - 5 * 60000 })];
  const s = setup({ subs: [sub], orders });
  const before = structuredClone(s.T.bj_orders);
  // card-done·cancel: 구독 신청은 찾을 수 없음(회원이 마치거나 취소하지 못함)
  for (const id of ['osuba0000001', 'osubc0000001']) assert.equal((await s.call('mKg', 'card-done', { id })).status, 404, id);
  assert.equal((await s.call('mKg', 'cancel', { id: 'osuba0000001' })).status, 404);
  // info: 구독 신청은 다시 묻지 않음(포트원 0번) · 지난 신청에 sub·subCycle
  const info = ok(await s.call('mKg', 'info'));
  assert.equal(s.net.calls.length, 0, JSON.stringify(s.net.calls));
  assert.deepEqual(s.T.bj_orders, before, '구독 신청은 그대로');
  const o = info.orders.find((x) => x.id === 'osuba0000001');
  assert.equal(o.sub, 'sserver00001');
  assert.equal(o.subCycle, 1);
  // 기다리는 구독 신청 3개가 있어도 계좌이체 신청이 됨(기다리는 신청 3개 셈에서 빠짐)
  const bank = ok(await s.call('mKg', 'order', { plan: 'album', months: 1, newAlbum: { label: '먼치', name: '먼치 추억앨범' } })).order;
  assert.equal(bank.sub, null);
  assert.equal(bank.subCycle, null);
  // 같은 내용(먼치킨 1개월 · 테스트 모드) card-start: 구독 신청을 다시 쓰지 않고 새 번호 · 구독 신청은 정리하지 않음(포트원 0번)
  const card = ok(await s.call('mKg', 'card-start', { plan: 'munchkin', months: 1 }));
  assert.ok(!card.order.id.startsWith('osub'), card.order.id);
  assert.equal(card.order.sub, null);
  assert.equal(s.net.calls.length, 0, JSON.stringify(s.net.calls));
  for (const id of ['osuba0000001', 'osuba0000002', 'osuba0000003']) {
    assert.equal(row(s, id).state, 'pending', id);
    assert.equal(row(s, id).pay_channel, null, id);
  }
  // 그 뒤 다시 card-start(같은 내용) → 방금 만든 카드 신청을 다시 줌(보통 카드 신청은 그대로)
  assert.equal(ok(await s.call('mKg', 'card-start', { plan: 'munchkin', months: 1 })).order.id, card.order.id);
  // 보통 카드 신청은 기다림이 3개면 막힘(셈은 그대로) — 구독 신청만 빠짐
  const t = setup({ card: LIVE, orders: ['oaaaaaaaaaa1', 'oaaaaaaaaaa2', 'oaaaaaaaaaa3'].map((id) => ({ ...subOrder(id), member: 'mDj', nick: '밤톨', payer: '밤톨0000', sub: null, sub_cycle: null, pay: 'bank', pay_id: null, test_only: false })) });
  assert.equal((await t.call('mDj', 'order', { plan: 'munchkin', months: 1 })).status, 409);
});

// ================= health =================

test('health: v 8 · sub true(그 밖의 표시는 그대로 — 2026-12-07 main 합침으로 7 → 8)', async () => {
  const s = setup();
  const h = await s.get('health');
  assert.equal(h.status, 200);
  assert.equal(h.body.v, 12);   // v28(2026-12-13 선물 산 요금제 그대로) 11 → 12
  assert.equal(h.body.sub, true);
  for (const k of ['year', 'addon', 'push', 'newAlbum', 'albumGate', 'munchkinPass', 'card', 'receipt', 'amb', 'opMsg', 'opMsgAll']) assert.equal(h.body[k], true, k);
  assert.equal(PAID_FROM, K('2027-01-01T00:00'));
});
