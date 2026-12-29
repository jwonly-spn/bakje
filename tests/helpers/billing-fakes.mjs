// 함수 bakje-billing 시험 도우미 — 가짜 DB · 가짜 포트원·디스코드 · 함수 불러오기. tests/*.test.mjs 가 같이 쓴다(자동 갱신 과제 2~6·14·15 의 약속 — 이름·모양을 바꾸면 그 시험이 같이 바뀐다).
// index.ts 의 "시험이 따로 읽는 곳"만 잘라(타입은 node 의 stripTypeScriptTypes 로 지움) 돌린다. 이름·계좌·키·카드·결제자는 모두 지어낸 시험 값이에요(진짜 비밀 값 아님).
// 가짜 DB 는 schema.sql 규칙을 흉내 낸다: 기본 키·부분 유일 색인 → 23505 · check → 23514 · not null → 23502 · 외래 키 → 23503(지우면 on delete set null)
//  · 모르는 칸 → 넣기 PGRST204, 읽기·거르기 42703 · select('a,b') 는 그 칸만(* 와 빈 것은 전부) · 한 문장은 한꺼번에(하나라도 걸리면 아무것도 안 바뀜)
//  · 정수 칸(INT_COLS)에 소수·글자 → 22P02 · int 범위 밖 → 22003.
//  칸 목록·기본값·not null 이 SQL 과 같은지는 tests/bakje-subs-sql.test.mjs 가 본다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { format } from 'node:util';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';

// ================= 함수 불러오기 =================
export const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'supabase', 'functions', 'bakje-billing', 'index.ts');
export const SOURCE = fs.readFileSync(SRC, 'utf8');
const START = '// ==== 시험이 따로 읽는 곳 시작 ====', END = '// ==== 시험이 따로 읽는 곳 끝 ====';
// 시작 표시부터 끝 표시 앞까지. 표시가 하나라도 없거나 두 번이거나 차례가 틀리면 바로 멈춘다(끝 표시가 없을 때 파일 거의 전체를 읽던 것 — Task 1 검토 Minor 3)
export function partOf(source) {
  const a = source.indexOf(START), z = source.indexOf(END);
  assert.ok(a >= 0, '시험할 곳 시작 표시가 없어요: ' + START);
  assert.ok(z >= 0, '시험할 곳 끝 표시가 없어요: ' + END);
  assert.ok(source.indexOf(START, a + 1) < 0 && source.indexOf(END, z + 1) < 0, '시험할 곳 표시가 두 번 있어요');
  assert.ok(a < z, '시험할 곳 표시 차례가 틀려요(끝 표시가 시작보다 앞)');
  const part = source.slice(a, z);
  assert.ok(part.length > 1000, '시험할 곳이 너무 짧아요');
  return part;
}
const CODE = stripTypeScriptTypes(partOf(SOURCE));
const compiled = new Map();
// loadBilling(['nextAtOf', …]) → { makeHandler, nextAtOf, … } — 부를 때마다 모듈을 새로 만든다(모듈 안 값 — vapid·envOf 등 — 이 시험끼리 섞이지 않게).
//  console 칸을 주면 함수 안의 console.log/error 가 그리로 간다(setupBilling 은 logs 에 모음). 없으면 진짜 console.
//  주의: envOf·db·http 는 makeHandler(deps) 가 넣는다 — sealText 처럼 비밀 값을 쓰는 것은 그 모듈의 makeHandler({ db, env }) 를 먼저 불러야 한다.
export function loadBilling(names = [], { console: con = globalThis.console } = {}) {
  for (const n of names) assert.ok(typeof n === 'string' && /^[A-Za-z_$][\w$]*$/.test(n), '꺼낼 이름이 이상해요: ' + n);
  const key = names.join(',');
  if (!compiled.has(key)) compiled.set(key, new Function('console', CODE + '\nreturn { makeHandler' + names.map((n) => ', ' + n).join('') + ' };'));
  return compiled.get(key)(con);
}

// ================= 시험 값(지어낸 것 — 카드 시험 값 그대로) =================
export const STORE = 'store-00000000-0000-test', CHANNEL = 'channel-key-00000000-0000-test', SECRET = 'portone-secret-for-test-only';
export const HOOK = 'https://discord.com/api/webhooks/1/test-hook';
export const DAY = 86400000;
export const BEFORE_DEC = Date.parse('2026-11-23T12:00:00+09:00');   // 12/1 전(11/23 — 신청을 받기 시작한 날)
export const AFTER_DEC = Date.parse('2026-12-05T12:00:00+09:00');    // 12/1 뒤
export const PAID_FROM = Date.parse('2027-01-01T00:00:00+09:00');    // 유료화 — 이용 기간을 세기 시작하는 때
export const AFTER_JAN = Date.parse('2027-01-10T12:00:00+09:00');    // 유료화 뒤
// 달력으로 n 개월 뒤 0시(12/30 — 1/10 결제 → 2/10 0시 = "2/9까지"). 서버 코드를 베끼지 않고 날짜 글자로 센다. 같은 날이 없는 달이면 다음 달 1일
//  monthEnd = 새로 시작(그날 0시부터) · monthAfter = 남은 기간에 이어서(하루 중간에 끝나면 다음 날부터)
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
export const monthEnd = (from, n = 1) => {
  let [y, m, d] = new Date(from + 9 * 3600000).toISOString().slice(0, 10).split('-').map(Number);
  for (m += n; m > 12; m -= 12) y++;
  if (d > MONTH_DAYS[m - 1] + (m === 2 && y % 4 === 0 ? 1 : 0)) { d = 1; if (++m > 12) { m = 1; y++; } }
  return Date.parse(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}T00:00:00+09:00`);
};
export const monthAfter = (end, n = 1) => monthEnd(end + DAY - 1, n);
export const BILLING = { bank: '먼치은행', number: '000-0000-0000', holder: '먼치', prices: { munchkin: 3000, album: 3000, bundle: 5000 }, year: { munchkin: 30000, album: 30000, bundle: 50000 } };
// 변경-1123 4번: 카드 단추는 모두(on all) · 테스트 모드 동안 결제는 심사 계정·운영자만 · live 면 모두
export const CARD = { on: 'all', mode: 'test', channelKey: CHANNEL, testers: ['inicistest'] };
export const LIVE = { ...CARD, mode: 'live' };
export const TEST_CHANNEL = { type: 'TEST', id: 'channel-id-test', key: CHANNEL, name: 'KG이니시스 테스트', pgProvider: 'INICIS_V2', pgMerchantId: 'INIpayTest' };
export const MEMBERS = [
  { id: 'mDj', login_id: 'bamtol', nickname: '밤톨', verified: false, state: 'active', is_admin: false, role: 'dj' },
  { id: 'mKg', login_id: 'inicistest', nickname: '심사', verified: false, state: 'active', is_admin: false, role: 'dj' },
  { id: 'mOp', login_id: 'opsmunchi', nickname: '운영', verified: false, state: 'active', is_admin: true, role: 'dj' },
  { id: 'mEtc', login_id: 'dalmuri', nickname: '달무리', verified: false, state: 'active', is_admin: false, role: 'listener' }
];
export const URL_FN = 'https://example.supabase.co/functions/v1/bakje-billing';
// ---- 자동 갱신(지어낸 것) ----
export const BILL_CHANNEL = 'channel-key-00000000-0000-bill';   // 정기결제 채널 키(비밀 아님 — bj_settings card.billChannelKey)
export const BILL_LIVE_CHANNEL = { type: 'LIVE', id: 'channel-id-bill', key: BILL_CHANNEL, name: 'KG이니시스 정기결제', pgProvider: 'INICIS_V2', pgMerchantId: 'INIBillTst' };
export const BILL_TEST_CHANNEL = { ...BILL_LIVE_CHANNEL, type: 'TEST', name: 'KG이니시스 정기결제 테스트' };
// card 설정 + 자동 갱신 단추 모두에게(subOn all) · 정기결제 채널 키 — CARD·LIVE 는 마이그레이션 전 모양 그대로(subOn 없음 = 'off')
export const SUB_CARD = { ...CARD, subOn: 'all', billChannelKey: BILL_CHANNEL };
export const SUB_LIVE = { ...LIVE, subOn: 'all', billChannelKey: BILL_CHANNEL };
export const SUB_DATA_KEY = 'sub-data-key-for-test-only-not-a-real-secret-0000';                    // 함수 비밀 값 SUB_DATA_KEY(시험용)
export const WEBHOOK_SECRET = 'whsec_' + Buffer.from('portone-webhook-secret-for-test-only').toString('base64');   // PORTONE_WEBHOOK_SECRET(시험용)
export const RENEW_KEY = 'renew-key-for-test-only-'.padEnd(64, '0');                                 // junlive_secrets bj_renew_cron(시험용 64자)
// 결제하는 분(포트원 빌링키 조회 답의 customer) — 회원 닉네임(밤톨·달무리)과 다른 지어낸 이름(사전 점검 S2: 닉네임은 운영자 알림에 정상으로 나옴)
export const PAYER = { name: '먼치결제자', phone: '01000000000', email: 'munchi-payer@example.com' };

// 포트원 V2 GET /payments/{paymentId} 답(카드 1회 — 필요한 칸만)
export const payment = (o, over = {}) => ({
  status: 'PAID', id: 'mk-' + o.id, transactionId: 'tx-test-1', merchantId: 'merchant-test', storeId: STORE,
  channel: { type: 'LIVE', id: 'channel-id-test', key: CHANNEL, name: 'KG이니시스', pgProvider: 'INICIS_V2', pgMerchantId: 'INIpayTest' },
  orderName: '시험', amount: { total: o.amount, taxFree: 0, vat: 0, supply: o.amount, discount: 0, paid: o.amount, cancelled: 0, cancelledTaxFree: 0 },
  currency: 'KRW', paidAt: '2026-12-05T03:00:00Z', ...over
});
// 포트원 V2 GET /billing-keys/{billingKey} 답(발급된 빌링키). 기본은 정기결제 LIVE 채널 · issueId·customer.id 없음 · 결제하는 분 PAYER.
//  sub-key 는 issueId·customer.id 가 없거나 다르면 400(전체 검토 고침 2 — 보안 I-2) — 붙일 키는 over 로 그 구독의 issueId·회원 번호를 준다(예약 작업 조회 답에는 없어도 됨).
//  응답 customer 는 name 이 글(요청의 { full } 과 다름). 가짜 포트원에 넣기: net.keys[k.billingKey] = k
//  번호는 부를 때마다 새 무작위 글(차례 번호가 아님 — 어느 시험을 먼저 돌려도 같은 뜻, setupBilling 앞뒤에 만든 것끼리도 겹치지 않음: Task 1 검토 Minor 6). 시험은 k.billingKey 를 쓴다.
const freshId = () => crypto.randomBytes(6).toString('hex');
export function billingKey(over = {}) {
  return {
    status: 'ISSUED', billingKey: 'billing-key-test-' + freshId(), merchantId: 'merchant-test', storeId: STORE,
    methods: [{ type: 'BillingKeyPaymentMethodCard', card: { publisher: 'MUNCHI', issuer: 'MUNCHI', brand: 'LOCAL', type: 'CREDIT', ownerType: 'PERSONAL', bin: '00000000', name: '먼치카드', number: '00000000****1234' } }],
    channels: [{ ...BILL_LIVE_CHANNEL }],
    customer: { name: PAYER.name, phoneNumber: PAYER.phone, email: PAYER.email },
    issueName: '먼치킨 이용권 자동 갱신 카드 등록', requestedAt: '2026-11-23T03:00:00.000Z', issuedAt: '2026-11-23T03:00:05.000Z', ...over
  };
}

// ================= 가짜 Supabase(이 함수가 쓰는 만큼) =================
const clone = (v) => structuredClone(v);
// supabase-js 는 undefined 칸을 보내지 않는다(JSON) — 그 칸은 기본값 / 안 바뀜
const clean = (v) => Object.fromEntries(Object.entries(v || {}).filter(([, x]) => x !== undefined));
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
// 기본 키
const KEYS = { bj_orders: ['id'], bj_entitlements: ['member', 'product'], bj_settings: ['key'], bj_albums: ['id'], bj_hosts: ['host'], bj_album_owners: ['album', 'member'],
  bj_push_subs: ['id'], bj_bots: ['id'], bj_members: ['id'], bj_sessions: ['token'], bj_member_devices: ['device'], junlive_devices: ['id'], bj_subs: ['id'], junlive_secrets: ['key'],
  bj_ambassadors: ['member'] };   // main 합침(2026-12-07): 엠베서더 표
// 칸 목록을 아는 표(모르는 칸 → 오류). 다른 표는 칸을 따지지 않는다.
export const COLUMNS = {
  bj_subs: ['id', 'member', 'plan', 'months', 'amount', 'album', 'state', 'billing_key', 'key_hash', 'key_gone', 'issue_id', 'card_label', 'customer', 'channel', 'test_only',
    'cycle', 'next_at', 'tries', 'lock_at', 'notice_at', 'last_error', 'agreed_at', 'agreed_ver', 'created', 'canceled'],
  bj_orders: ['id', 'member', 'nick', 'plan', 'months', 'amount', 'payer', 'album', 'state', 'created', 'sent', 'done', 'note', 'until_to', 'want_host', 'want_label', 'want_name',
    'pay', 'pay_id', 'pay_at', 'pay_channel', 'test_only', 'sub', 'sub_cycle', 'granted', 'receipt_kind', 'receipt_no']
};
// 넣을 때 빠진 칸의 값(SQL default · 비면 null). 기본값 없는 not null 칸(id·plan·months·amount·created·payer)은 꼭 넣어야 한다.
export const DEFAULTS = {
  bj_subs: { member: null, album: null, state: 'ready', billing_key: null, key_hash: null, key_gone: true, issue_id: null, card_label: '', customer: null, channel: null, test_only: false,
    cycle: 0, next_at: null, tries: 0, lock_at: null, notice_at: null, last_error: '', agreed_at: null, agreed_ver: '', canceled: null },
  // 마이그레이션 bakje_card_pay · bakje_cash_receipt · bakje_subs 뒤의 bj_orders(granted — 전체 검토 고침 5 · receipt_kind·receipt_no — main 현금영수증)
  bj_orders: { member: null, nick: '', album: null, state: 'pending', sent: null, done: null, note: '', until_to: null, want_host: null, want_label: null, want_name: null,
    pay: 'bank', pay_id: null, pay_at: null, pay_channel: null, test_only: false, sub: null, sub_cycle: null, granted: null, receipt_kind: null, receipt_no: null }
};
// 정수 칸(int = 32비트 · bigint) — 진짜 DB 처럼: 소수·글자·참거짓 → 22P02 · 숫자 글('12') → 수 · int 범위 밖 → 22003 · NaN·Infinity → null(supabase-js 가 JSON 으로 보냄)
//  (Task 1 검토 Minor 1). SQL 과 같은지는 tests/bakje-subs-sql.test.mjs 가 본다.
export const INT_COLS = {
  bj_subs: { months: 'int', amount: 'int', cycle: 'int', next_at: 'bigint', tries: 'int', lock_at: 'bigint', notice_at: 'bigint', agreed_at: 'bigint', created: 'bigint', canceled: 'bigint' },
  bj_orders: { months: 'int', amount: 'int', created: 'bigint', sent: 'bigint', done: 'bigint', until_to: 'bigint', pay_at: 'bigint', sub_cycle: 'int', granted: 'bigint' }
};
export const NOT_NULL = {
  bj_subs: ['id', 'plan', 'months', 'amount', 'state', 'key_gone', 'card_label', 'test_only', 'cycle', 'tries', 'last_error', 'agreed_ver', 'created'],
  bj_orders: ['id', 'nick', 'plan', 'months', 'amount', 'payer', 'state', 'created', 'note', 'pay', 'test_only']
};
const SUB_STATES = ['ready', 'active', 'failing', 'stopped', 'canceled'];
const ORDER_STATES = ['pending', 'paid', 'rejected', 'canceled', 'test'];
const okIn = (v, list) => v == null || list.includes(v);   // check 는 null 이면 통과(not null 은 따로)
const CHECKS = {
  bj_orders: (r) => okIn(r.state, ORDER_STATES) && okIn(r.pay, ['bank', 'card', 'gift']) && okIn(r.plan, ['munchkin', 'album', 'bundle', 'add-album', 'add-munchkin'])
    && (r.months == null || (r.months >= 0 && r.months <= 12)) && (r.amount == null || r.amount >= 0) && okIn(r.receipt_kind, ['personal', 'business']),
  bj_subs: (r) => okIn(r.plan, ['munchkin', 'album', 'bundle']) && okIn(r.months, [1, 12]) && (r.amount == null || r.amount > 0) && okIn(r.state, SUB_STATES)
};
// 유일 색인(기본 키 말고) — 칸 묶음 + 조건(부분 색인). 칸 하나라도 null 이면 겹치지 않음(Postgres 처럼)
export const INDEXES = {
  bj_orders: [
    { name: 'bj_orders_pay_id', cols: ['pay_id'], where: (r) => r.pay_id != null },
    { name: 'bj_orders_sub_once', cols: ['sub', 'sub_cycle'], where: (r) => r.sub != null && (r.state === 'paid' || r.state === 'test') }
  ],
  bj_push_subs: [{ name: 'bj_push_subs_endpoint_key', cols: ['endpoint'] }],
  bj_subs: [
    { name: 'bj_subs_one', cols: ['member'], where: (r) => ['ready', 'active', 'failing'].includes(r.state) },
    { name: 'bj_subs_key', cols: ['key_hash'], where: (r) => r.key_hash != null && r.key_gone === false }
  ]
};
// 외래 키 — 모두 ref(id) · on delete set null(사전 점검 M4: 회차 신청을 구독 줄보다 먼저 넣으면 진짜 DB 처럼 실패)
export const FKS = [
  { table: 'bj_orders', col: 'sub', ref: 'bj_subs' },
  { table: 'bj_subs', col: 'member', ref: 'bj_members' },
  { table: 'bj_subs', col: 'album', ref: 'bj_albums' }
];
const pg = (code, message) => ({ code, message, details: null, hint: null });
// 보낸 값 v(이미 복사본)의 정수 칸을 진짜 DB 가 받는 값으로 바꾼다 — 받을 수 없으면 오류(INT_COLS 위 설명)
const INT_MAX = 2147483647;
function toInts(name, v) {
  for (const [c, t] of Object.entries(INT_COLS[name] || {})) {
    if (!(c in v) || v[c] === null) continue;
    let x = v[c];
    if (typeof x === 'number' && !Number.isFinite(x)) { v[c] = null; continue; }
    if (typeof x === 'string' && /^\s*-?\d+\s*$/.test(x)) x = Number(x);
    if (typeof x !== 'number' || !Number.isInteger(x)) return pg('22P02', `invalid input syntax for type ${t === 'int' ? 'integer' : 'bigint'}: "${String(v[c])}"`);
    if (t === 'int' && (x > INT_MAX || x < -INT_MAX - 1)) return pg('22003', 'integer out of range');
    v[c] = x;
  }
  return null;
}
const cmp = (op, a, b) => a != null && (op === 'eq' ? a === b : op === 'neq' ? a !== b : op === 'lt' ? a < b : op === 'lte' ? a <= b : op === 'gt' ? a > b : a >= b);
const lit = (v) => (v !== '' && Number.isFinite(Number(v)) ? Number(v) : v);
const listOf = (vs) => (Array.isArray(vs) ? vs : String(vs).replace(/^\(|\)$/g, '').split(',').map((x) => lit(x.trim().replace(/^"|"$/g, ''))));

export function fakeDb(seed = {}) {
  const T = {};
  for (const [k, rows] of Object.entries(seed)) T[k] = rows.map((r) => ({ ...(DEFAULTS[k] || {}), ...clean(clone(r)) }));
  const tbl = (name) => (T[name] ||= []);
  const hits = new Map(), files = new Map();
  const pk = (name) => KEYS[name] || ['id'];
  const same = (a, b, cols) => cols.every((c) => a[c] === b[c]);
  const covered = (ix, r) => !ix.cols.some((c) => r[c] == null) && (!ix.where || ix.where(r));
  const unknown = (name, cols) => (COLUMNS[name] ? cols.find((c) => !COLUMNS[name].includes(c)) : undefined);
  // 한 문장이 끝난 뒤의 표(after)에서 바뀐 줄(items: [{ row, fk }] — fk = 외래 키를 볼 칸)이 규칙을 지키는지
  function verify(name, after, items) {
    for (const { row } of items) {
      const miss = [...(NOT_NULL[name] || []), ...pk(name)].find((c) => row[c] == null);
      if (miss) return pg('23502', `null value in column "${miss}" of relation "${name}" violates not-null constraint`);
    }
    for (const { row } of items) if (CHECKS[name] && !CHECKS[name](row)) return pg('23514', `new row for relation "${name}" violates check constraint`);
    const uniques = [{ name: name + '_pkey', cols: pk(name) }, ...(INDEXES[name] || [])];
    for (const { row } of items)
      for (const ix of uniques)
        if (covered(ix, row) && after.some((o) => o !== row && covered(ix, o) && same(o, row, ix.cols))) return pg('23505', `duplicate key value violates unique constraint "${ix.name}"`);
    for (const { row, fk } of items)
      for (const f of FKS)
        if (f.table === name && fk.includes(f.col) && row[f.col] != null && !tbl(f.ref).some((r) => r.id === row[f.col]))
          return pg('23503', `insert or update on table "${name}" violates foreign key constraint "${name}_${f.col}_fkey"`);
    return null;
  }
  const fkCols = (name) => FKS.filter((f) => f.table === name).map((f) => f.col);
  function from(name) {
    const st = { op: 'select', filters: [], order: [], limit: null, ret: false, single: '', vals: null, opts: {}, cols: null, bad: '' };
    const keep = (r) => st.filters.every((f) => f(r));
    const need = (c) => { if (!st.bad && unknown(name, [c])) st.bad = c; };
    const pick = (rows) => rows.map((r) => (st.cols ? Object.fromEntries(st.cols.map((c) => [c, c in r ? clone(r[c]) : null])) : clone(r)));
    function finish(rows) {
      if (!st.single) return { data: pick(rows), error: null };
      if (rows.length > 1 || (st.single === 'one' && rows.length !== 1)) return { data: null, error: pg('PGRST116', 'JSON object requested, multiple (or no) rows returned') };
      return { data: rows[0] ? pick(rows)[0] : null, error: null };
    }
    function run() {
      if (st.bad) return { data: null, error: pg('42703', `column ${name}.${st.bad} does not exist`) };
      const rows = tbl(name);
      if (st.op === 'insert' || st.op === 'upsert') {
        const vals = (Array.isArray(st.vals) ? st.vals : [st.vals]).map((v) => clean(clone(v)));
        for (const v of vals) {
          const u = unknown(name, Object.keys(v));
          if (u) return { data: null, error: pg('PGRST204', `Could not find the '${u}' column of '${name}' in the schema cache`) };
          const bad = toInts(name, v);
          if (bad) return { data: null, error: bad };
        }
        const target = st.opts.onConflict ? st.opts.onConflict.split(',').map((c) => c.trim()) : pk(name);
        const after = rows.slice(), items = [], plan = [];
        for (const v of vals) {
          const old = st.op === 'upsert' ? after.find((r) => same(r, v, target)) : null;
          if (old) {
            if (st.opts.ignoreDuplicates) continue;
            if (!rows.includes(old)) return { data: null, error: pg('21000', 'ON CONFLICT DO UPDATE command cannot affect row a second time') };
            const next = { ...old, ...v };
            after[after.indexOf(old)] = next;
            items.push({ row: next, fk: Object.keys(v) }); plan.push([old, next]);
            continue;
          }
          const row = { ...(DEFAULTS[name] || {}), ...v };
          after.push(row);
          items.push({ row, fk: fkCols(name) }); plan.push([null, row]);
        }
        const error = verify(name, after, items);
        if (error) return { data: null, error };
        const out = [];
        for (const [old, next] of plan) { if (old) { Object.assign(old, next); out.push(old); } else { rows.push(next); out.push(next); } }
        return st.ret ? finish(out) : { data: null, error: null };
      }
      if (st.op === 'update') {
        const v = clean(clone(st.vals));
        const u = unknown(name, Object.keys(v));
        if (u) return { data: null, error: pg('PGRST204', `Could not find the '${u}' column of '${name}' in the schema cache`) };
        const bad = toInts(name, v);
        if (bad) return { data: null, error: bad };
        const hit = rows.filter(keep);
        const after = rows.map((r) => (hit.includes(r) ? { ...r, ...v } : r));
        const items = after.filter((r, i) => hit.includes(rows[i])).map((row) => ({ row, fk: Object.keys(v) }));
        const error = verify(name, after, items);
        if (error) return { data: null, error };
        for (const r of hit) Object.assign(r, v);
        return st.ret ? finish(hit) : { data: null, error: null };
      }
      if (st.op === 'delete') {
        const gone = rows.filter(keep);
        for (let i = rows.length - 1; i >= 0; i--) if (keep(rows[i])) rows.splice(i, 1);
        // on delete set null
        for (const f of FKS) if (f.ref === name) for (const r of tbl(f.table)) if (r[f.col] != null && gone.some((g) => g.id === r[f.col])) r[f.col] = null;
        return st.ret ? finish(gone) : { data: null, error: null };
      }
      let out = rows.filter(keep);
      if (st.order.length) {
        // Postgres 처럼: 오름차순은 null 이 뒤, 내림차순은 null 이 앞
        const by = (a, b, [c, asc]) => (a[c] == null && b[c] == null ? 0 : a[c] == null ? (asc ? 1 : -1) : b[c] == null ? (asc ? -1 : 1) : (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0) * (asc ? 1 : -1));
        out = [...out].sort((a, b) => { for (const o of st.order) { const d = by(a, b, o); if (d) return d; } return 0; });
      }
      if (st.limit != null) out = out.slice(0, st.limit);
      return finish(out);
    }
    const b = {
      select(cols) {
        if (st.op !== 'select') st.ret = true;
        const list = typeof cols === 'string' ? cols.split(',').map((c) => c.trim()).filter(Boolean) : [];
        assert.ok(list.every((c) => c === '*' || /^[A-Za-z_][A-Za-z0-9_]*$/.test(c)), '가짜 DB select: 칸 이름만 받아요(묶어 읽기·별명 없음) — ' + cols);
        st.cols = !list.length || list.includes('*') ? null : list;
        for (const c of st.cols || []) need(c);
        return b;
      },
      insert(v) { st.op = 'insert'; st.vals = v; return b; },
      upsert(v, opts = {}) { st.op = 'upsert'; st.vals = v; st.opts = opts; return b; },
      update(v) { st.op = 'update'; st.vals = v; return b; },
      delete() { st.op = 'delete'; return b; },
      eq(c, v) { need(c); st.filters.push((r) => r[c] === v); return b; },
      neq(c, v) { need(c); st.filters.push((r) => r[c] != null && r[c] !== v); return b; },
      in(c, vs) { need(c); const list = listOf(vs); st.filters.push((r) => list.includes(r[c])); return b; },
      is(c, v) { need(c); st.filters.push((r) => (r[c] ?? null) === v); return b; },
      not(c, op, v) {
        need(c);
        assert.ok(['is', 'eq', 'in'].includes(op), '가짜 DB not: is·eq·in 만 — ' + op);
        if (op === 'is') st.filters.push((r) => (r[c] ?? null) !== v);
        else if (op === 'eq') st.filters.push((r) => r[c] != null && r[c] !== v);
        else { const list = listOf(v); st.filters.push((r) => r[c] != null && !list.includes(r[c])); }
        return b;
      },
      lt(c, v) { need(c); st.filters.push((r) => cmp('lt', r[c], v)); return b; },
      lte(c, v) { need(c); st.filters.push((r) => cmp('lte', r[c], v)); return b; },
      gt(c, v) { need(c); st.filters.push((r) => cmp('gt', r[c], v)); return b; },
      gte(c, v) { need(c); st.filters.push((r) => cmp('gte', r[c], v)); return b; },
      // or("칸.is.null,칸.lt.<수>") 꼴만(칸.연산.값 을 쉼표로 — 연산 is·eq·neq·lt·lte·gt·gte). 묶음 and(…)·in.(…) 은 받지 않음(시험이 바로 멈춤)
      or(expr) {
        const parts = String(expr).split(',').map((p) => {
          const m = p.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)\.(is|eq|neq|lt|lte|gt|gte)\.([^()]+)$/);
          assert.ok(m, '가짜 DB or: 모르는 꼴이에요 — ' + p);
          const [, c, op, raw] = m;
          need(c);
          if (op === 'is') {
            assert.ok(['null', 'true', 'false'].includes(raw), '가짜 DB or: is 는 null·true·false 만 — ' + p);
            const want = raw === 'null' ? null : raw === 'true';
            return (r) => (r[c] ?? null) === want;
          }
          const v = lit(raw);
          return (r) => cmp(op, r[c], v);
        });
        st.filters.push((r) => parts.some((f) => f(r)));
        return b;
      },
      order(c, o = {}) { need(c); st.order.push([c, o.ascending !== false]); return b; },
      limit(n) { st.limit = n; return b; },
      maybeSingle() { st.single = 'maybe'; return b; },
      single() { st.single = 'one'; return b; },
      then(res, rej) { return Promise.resolve().then(run).then(res, rej); }
    };
    return b;
  }
  return {
    T, hits, files, from,
    rpc: async (name, a) => {
      assert.equal(name, 'fp_hit');
      const n = (hits.get(a.p_key) || 0) + 1;
      hits.set(a.p_key, n);
      return { data: n <= a.p_max, error: null };
    },
    storage: {
      from(bucket) {
        return {
          upload: async (p, blob, opts) => { files.set(`${bucket}/${p}`, { text: await blob.text(), opts }); return { data: { path: p }, error: null }; },
          remove: async (paths) => { for (const p of paths) files.delete(`${bucket}/${p}`); return { data: [], error: null }; }
        };
      }
    }
  };
}

// ================= 가짜 인터넷: 포트원 · 디스코드 웹후크 =================
// 포트원: GET /payments/{id}(payments 표) · POST /payments/{id}/billing-key(빌링키 결제 — chargeWith) · GET·DELETE /billing-keys/{key}(keys 표 — deleteWith)
//  chargeWith(fn): fn({ paymentId, body, key }) → 'PAID'(기본) | 'FAILED'(502 PG_PROVIDER + 조회 FAILED) | 'LOST_PAID'(답 끊김 — 결제는 됨, 조회 PAID) | 'LOST_NONE'(답 끊김 — 결제 없음, 조회 404) | Response(그대로)
//   · 그 번호에 이미 PAID 가 있으면 fn 을 부르지 않고 409 ALREADY_PAID(포트원은 한 번호에 성공 하나만) · 모르는 빌링키·다른 상점 404 · 지운 빌링키 409
//   · "POST·GET 모두 끊김" 은 setDown(true) — 포트원 모든 길이 500(fn 안에서 불러도 됨: 다음 요청부터)
//  deleteWith(fn): fn({ billingKey, key }) → 200(지움 — 상태 DELETED) | 404 | 409 | 500 … | Response — 없으면 있는 키 200 · 지운 키 409 · 없는 키 404
//  calls = 포트원에 보낸 요청 { url, method, auth, body } · hooks = 디스코드 글 · mails = (Task 15) 메일 — 메일 회사 길은 그 과제가 더한다
export function fakeNet({ clock = () => Date.now() } = {}) {
  const calls = [], hooks = [], payments = {}, keys = {}, mails = [], pushes = [];
  let down = false, delay = 0, charge = null, drop = null, seq = 0;
  const iso = () => new Date(clock()).toISOString();
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const NO_KEY = { type: 'BILLING_KEY_NOT_FOUND', message: '빌링키가 존재하지 않습니다.' };
  const GONE_KEY = { type: 'BILLING_KEY_ALREADY_DELETED', message: '빌링키가 이미 삭제되었습니다.' };
  function payWithKey(paymentId, b) {
    const k = isObj(b) ? keys[b.billingKey] : null;
    if (!k || k.storeId !== b.storeId) return reply(404, NO_KEY);
    if (k.status !== 'ISSUED') return reply(409, GONE_KEY);
    if (payments[paymentId]?.status === 'PAID') return reply(409, { type: 'ALREADY_PAID', message: '이미 결제가 완료되었습니다.' });
    const how = charge ? charge({ paymentId, body: b, key: k }) : 'PAID';
    if (how instanceof Response) return how;
    const total = Number(b.amount?.total) || 0, n = ++seq;
    const c = isObj(b.customer) ? b.customer : {};
    const rec = (status) => ({
      status, id: paymentId, transactionId: 'tx-bill-' + n, merchantId: k.merchantId, storeId: k.storeId, channel: { ...(k.channels?.[0] || {}) }, billingKey: k.billingKey,
      orderName: b.orderName, amount: { total, taxFree: 0, vat: 0, supply: total, discount: 0, paid: status === 'PAID' ? total : 0, cancelled: 0, cancelledTaxFree: 0 }, currency: b.currency,
      customer: { id: c.id, name: isObj(c.name) ? c.name.full : c.name, phoneNumber: c.phoneNumber, email: c.email }, requestedAt: iso(),
      ...(status === 'PAID' ? { paidAt: iso() } : { failedAt: iso(), failure: { reason: '시험: 카드 거절', pgCode: 'TEST-FAIL', pgMessage: '시험: 카드 거절' } })
    });
    if (how === 'PAID') { payments[paymentId] = rec('PAID'); return reply(200, { payment: { pgTxId: 'pg-tx-test-' + n, paidAt: iso() } }); }
    if (how === 'FAILED') { payments[paymentId] = rec('FAILED'); return reply(502, { type: 'PG_PROVIDER', message: '시험: 카드 거절', pgCode: 'TEST-FAIL', pgMessage: '시험: 카드 거절' }); }
    if (how === 'LOST_PAID') { payments[paymentId] = rec('PAID'); throw new TypeError('시험: 포트원 답이 끊겼어요(결제는 됨)'); }
    if (how === 'LOST_NONE') throw new TypeError('시험: 포트원 답이 끊겼어요(결제 없음)');
    throw new Error('chargeWith 가 모르는 답을 줬어요: ' + String(how));
  }
  function deleteKey(id) {
    const k = keys[id];
    const want = drop ? drop({ billingKey: id, key: k || null }) : null;
    if (want instanceof Response) return want;
    const status = want ?? (!k ? 404 : k.status === 'DELETED' ? 409 : 200);
    if (status === 200) { if (k) Object.assign(k, { status: 'DELETED', deletedAt: iso() }); return reply(200, { deletedAt: iso() }); }
    if (status === 404) return reply(404, NO_KEY);
    if (status === 409) return reply(409, GONE_KEY);
    return reply(status, { type: 'UNKNOWN', message: '시험: 포트원 고장' });
  }
  const fetch = async (url, init = {}) => {
    url = String(url);
    if (url.startsWith('https://api.portone.io/')) {
      const method = String(init.method || 'GET').toUpperCase();
      let body = null;
      if (typeof init.body === 'string') { try { body = JSON.parse(init.body); } catch { body = init.body; } }
      calls.push({ url, method, auth: new Headers(init.headers || {}).get('authorization'), body });
      if (delay) await new Promise((r) => setTimeout(r, delay));   // 동시에 온 요청이 모두 포트원 답을 기다리게(경쟁 시험)
      if (down) return reply(500, { type: 'UNKNOWN', message: '시험: 포트원 고장' });
      const p = new URL(url).pathname;
      let m;
      if (method === 'GET' && (m = p.match(/^\/payments\/([^/]+)$/))) {
        const pay = payments[decodeURIComponent(m[1])];
        return pay ? reply(200, pay) : reply(404, { type: 'PAYMENT_NOT_FOUND', message: '결제 건이 존재하지 않습니다.' });
      }
      if (method === 'POST' && (m = p.match(/^\/payments\/([^/]+)\/billing-key$/))) return payWithKey(decodeURIComponent(m[1]), body);
      if ((m = p.match(/^\/billing-keys\/([^/]+)$/))) {
        const id = decodeURIComponent(m[1]);
        if (method === 'GET') return keys[id] ? reply(200, keys[id]) : reply(404, NO_KEY);
        if (method === 'DELETE') return deleteKey(id);
      }
      throw new Error(`시험에서 모르는 포트원 길이에요: ${method} ${p}`);
    }
    if (url.startsWith('https://discord.com/api/webhooks/')) { hooks.push(JSON.parse(init.body).content); return new Response(null, { status: 204 }); }
    // 운영자 앱 푸시(fcm — 암호문 그대로 모음 · main 현금영수증 시험의 가짜 휴대폰이 풂)
    if (url.startsWith('https://fcm.googleapis.com/')) { pushes.push(new Uint8Array(init.body)); return new Response(null, { status: 201 }); }
    // 스푼 공개 검색(회원 탭 "지금 방송 중" 한 번 더 확인): spoonLive[태그] = true·false(없으면 스푼이 답하지 않음)
    if (url.startsWith('https://kr-gw.spooncast.net/search/user?keyword=')) {
      const tag = new URL(url).searchParams.get('keyword'); spoonAsked.push(tag);
      if (!(tag in spoonLive)) throw new Error('시험: 스푼이 답하지 않음');
      return reply(200, { results: [{ tag: tag + '_other', is_live: !spoonLive[tag] }, { tag, is_live: spoonLive[tag] }] });
    }
    throw new Error('시험에서 모르는 주소예요: ' + url);
  };
  const spoonLive = {}, spoonAsked = [];
  return {
    fetch, spoonLive, spoonAsked, calls, hooks, payments, keys, mails, pushes,
    setDown: (v) => { down = v; }, setDelay: (ms) => { delay = ms; },
    chargeWith: (fn) => { charge = fn || null; }, deleteWith: (fn) => { drop = fn || null; }
  };
}

// ================= 함수에 보내는 요청 =================
// 예약 작업(pg_cron)이 부르는 renew-run: key 를 안 주면 맞는 열쇠(RENEW_KEY) · null 이면 머리말 없음 · 글이면 그 값
export function renewRequest(key = RENEW_KEY) {
  return new Request(URL_FN + '/renew-run', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(key == null ? {} : { 'x-renew-key': key }) }, body: '{}' });
}
// 포트원 웹훅(Standard Webhooks): 본문 { type, timestamp, data: { storeId, ...data } } · 머리말 webhook-id·webhook-timestamp(초)·webhook-signature(v1,<base64 HMAC-SHA256>)
//  서명 글 = `${id}.${timestamp}.${본문}`, 열쇠 = secret 의 whsec_ 뒤를 base64 로 푼 것.
//  id: 그 webhook-id(같은 id 로 여러 번 = 포트원 재시도) — 없으면 부를 때마다 새 무작위 번호(차례 번호 아님 — Minor 6) · secret: 서명 열쇠(기본 WEBHOOK_SECRET) · at: 서명 시각(ms, 기본 now)
//  tamper: 서명한 뒤 본문을 바꿈(true = data 에 칸 하나 더함, 함수 = 그 함수가 바꾼 글) · raw: 본문 글 그대로(서명은 그 글로) · bare: webhook 머리말 없음
export function webhookRequest(type, data = {}, { id, secret = WEBHOOK_SECRET, at, tamper, raw, bare, now = Date.now() } = {}) {
  const when = at ?? now;
  const msgId = id ?? 'msg_test_' + freshId();
  const ts = Math.floor(when / 1000);
  const text = raw ?? JSON.stringify({ type, timestamp: new Date(when).toISOString(), data: { storeId: STORE, ...data } });
  const sig = 'v1,' + crypto.createHmac('sha256', Buffer.from(String(secret).replace(/^whsec_/, ''), 'base64')).update(`${msgId}.${ts}.${text}`).digest('base64');
  const changed = typeof tamper === 'function' ? tamper(text) : text.replace(/\}\s*\}\s*$/, ',"tampered":true}}');
  const sent = !tamper ? text : changed !== text ? changed : text + ' ';
  const headers = { 'Content-Type': 'application/json', ...(bare ? {} : { 'webhook-id': msgId, 'webhook-timestamp': String(ts), 'webhook-signature': sig }) };
  return new Request(URL_FN + '/portone-hook', { method: 'POST', headers, body: sent });
}

// ================= 한 번에 차리기 =================
export const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
// 함수 안 console → logs(글 한 줄씩). BILLING_LOGS=1 이면 화면에도
function collector(logs) {
  const put = (...a) => { const t = format(...a); logs.push(t); if (process.env.BILLING_LOGS) process.stderr.write(t + '\n'); };
  return { log: put, info: put, warn: put, error: put, debug: put };
}
// setupBilling(opts) → { db, T, net, env, handler, get, call, renew, hook, setNow, now, logs, bodies, tokens }
//  opts: now · card(null 이면 카드 설정 없음) · billing · env(기본 env 위에 덮음) · owners · albums · ents · hosts
//   · subs(bj_subs) · orders(bj_orders) · members(기본 MEMBERS — 주면 그 목록으로 바꿈) · secrets(junlive_secrets, 기본 [{ key: 'bj_renew_cron', value: RENEW_KEY }])
//   · ambs(bj_ambassadors — main 엠베서더 시험)
//  call(who, action, body) = 회원 who 의 세션으로 POST(who null = 로그인 안 한 방문자) · get(route) = GET <함수>/<route> · renew(key?) · hook(type, data, opts) — 모두 { status, body }
//  logs = 함수의 console 글 · bodies = 받은 답 본문 전부(assertNoSecrets 가 봄)
export function setupBilling({ now = BEFORE_DEC, card = CARD, billing = BILLING, env = {}, owners = [], albums = [], ents = [], hosts = [],
  subs = [], orders = [], members = MEMBERS, secrets = [{ key: 'bj_renew_cron', value: RENEW_KEY }], ambs = [] } = {}) {
  let clock = now;
  const tokens = {}, sessions = [];
  for (const m of members) { const t = crypto.randomBytes(32).toString('base64url'); tokens[m.id] = t; sessions.push({ token: sha(t), member: m.id, expires: now + 365 * DAY }); }
  const db = fakeDb({
    bj_members: members, bj_sessions: sessions, bj_orders: orders, bj_entitlements: ents, bj_push_subs: [],
    bj_settings: [{ key: 'billing', value: billing, updated: 0 }, ...(card ? [{ key: 'card', value: card, updated: 0 }] : [])],
    bj_albums: albums, bj_hosts: [...albums.map((a) => ({ host: `${a.id}.xn--s22bu18a0ub.com`, album: a.id, created: 1 })), ...hosts.map((host) => ({ host, album: albums[0]?.id || 'aany', created: 1 }))],
    bj_album_owners: owners, bj_subs: subs, junlive_secrets: secrets, bj_ambassadors: ambs
  });
  const net = fakeNet({ clock: () => clock });
  const E = { PORTONE_API_SECRET: SECRET, PORTONE_STORE_ID: STORE, BILLING_WEBHOOK: HOOK, SUB_DATA_KEY, PORTONE_WEBHOOK_SECRET: WEBHOOK_SECRET, ...env };
  const logs = [], bodies = [];
  const handler = loadBilling([], { console: collector(logs) }).makeHandler({ db, env: (k) => E[k], fetch: net.fetch, clock: () => clock });
  const send = async (req) => {
    const res = await handler(req);
    const text = await res.text();
    let body;
    try { body = JSON.parse(text); } catch { body = text; }
    bodies.push(body);
    return { status: res.status, body };
  };
  const call = (who, action, body = {}) => {
    const headers = { 'Content-Type': 'application/json', ...(who ? { 'x-bj-session': tokens[who] } : {}) };
    return send(new Request(URL_FN, { method: 'POST', headers, body: JSON.stringify({ action, ...body }) }));
  };
  return {
    db, T: db.T, net, env: E, handler, tokens, logs, bodies, call,
    get: (route) => send(new Request(URL_FN + '/' + route)),
    renew: (key = RENEW_KEY) => send(renewRequest(key)),
    hook: (type, data, opts = {}) => send(webhookRequest(type, data, { now: clock, ...opts })),
    setNow: (t) => { clock = t; }, now: () => clock
  };
}

// ================= 확인 도우미 =================
export const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.ok, true); return r.body; };
export const row = (s, id) => s.T.bj_orders.find((o) => o.id === id);
export const entOf = (s, member, product) => s.T.bj_entitlements.find((e) => e.member === member && e.product === product)?.until;
// 비밀 글자(빌링키·결제자 이름·휴대폰·이메일 …)가 받은 답·디스코드 알림·함수 기록·메일 어디에도 없음(그대로 · JSON 글 · 주소 글 모양 모두)
export function assertNoSecrets(s, words) {
  assert.ok(Array.isArray(words) && words.length > 0 && words.every((w) => typeof w === 'string' && w.length > 0), '찾을 비밀 글자를 하나 이상 주세요');
  const places = { bodies: s.bodies, 'net.hooks': s.net.hooks, logs: s.logs, 'net.mails': s.net.mails };
  for (const [where, v] of Object.entries(places)) {
    const text = JSON.stringify(v ?? []);
    for (const w of words)
      for (const form of new Set([w, JSON.stringify(w).slice(1, -1), encodeURIComponent(w)]))
        assert.ok(!text.includes(form), `${where} 에 비밀 글자가 나왔어요: ${w}`);
  }
}
