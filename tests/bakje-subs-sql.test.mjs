// 자동 갱신 표(마이그레이션 bakje_subs) 글 확인 + 시험 도우미(tests/helpers/billing-fakes.mjs) 약속 확인: node --test tests/bakje-subs-sql.test.mjs
// 기준: 기획/정기결제-20261123/설계안.md 7장 SQL(표·칸·색인 그대로) · 계획.md Task 1 · 사전 점검 H3·M4·S7.
// DB 에는 아무것도 보내지 않는다 — SQL 은 글로만 읽고, 가짜 DB 가 같은 규칙(부분 유일·check·외래 키·not null)을 지키는지 본다.
// 이름·키·카드는 모두 지어낸 시험 값이에요(진짜 비밀 값 아님).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  fakeDb, fakeNet, setupBilling, loadBilling, partOf, SOURCE, assertNoSecrets, webhookRequest, renewRequest, billingKey, payment,
  COLUMNS, DEFAULTS, NOT_NULL, INDEXES, INT_COLS, MEMBERS, STORE, CHANNEL, BILL_CHANNEL, BILL_LIVE_CHANNEL, BILL_TEST_CHANNEL, CARD, LIVE, SUB_CARD, SUB_LIVE,
  SUB_DATA_KEY, WEBHOOK_SECRET, RENEW_KEY, PAYER, AFTER_DEC, URL_FN, ok
} from './helpers/billing-fakes.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIG_FILE = path.join(ROOT, 'supabase', 'migrations', '20261207_bakje_subs.sql');
const read = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const MIG_RAW = fs.existsSync(MIG_FILE) ? read(MIG_FILE) : '';
const SCHEMA_RAW = read(path.join(ROOT, 'supabase', 'schema.sql'));

// ---- SQL 글 읽기(이 두 파일에 맞춘 만큼 — 글자('…') 밖의 -- 만 주석, 글자 안의 ; 는 없다고 본다) ----
const stripLine = (l) => { let str = false; for (let i = 0; i < l.length; i++) { if (l[i] === "'") str = !str; else if (!str && l[i] === '-' && l[i + 1] === '-') return l.slice(0, i); } return l; };
const noComments = (sql) => sql.split('\n').map(stripLine).join('\n');
const statements = (sql) => noComments(sql).split(';').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
// 날짜 머리 주석("-- 2026-11-23 이름: …")부터 다음 날짜 머리 주석(없으면 끝)까지
function sectionOf(sql, name) {
  const lines = sql.split('\n');
  const start = lines.findIndex((l) => new RegExp(`^-- \\d{4}-\\d{2}-\\d{2} ${name}:`).test(l));
  if (start < 0) return '';
  const after = lines.findIndex((l, i) => i > start && /^-- \d{4}-\d{2}-\d{2} [a-z_]+:/.test(l));
  return lines.slice(start, after < 0 ? undefined : after).join('\n');
}
// 괄호·글자 밖의 쉼표로 나누기(create table 칸 목록)
function splitTop(s) {
  const out = [];
  let depth = 0, cur = '', str = false;
  for (const ch of s) {
    if (ch === "'") str = !str;
    if (!str && ch === '(') depth++;
    if (!str && ch === ')') depth--;
    if (!str && depth === 0 && ch === ',') { out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
const tableCols = (stmt) => Object.fromEntries(splitTop(stmt.slice(stmt.indexOf('(') + 1, stmt.lastIndexOf(')'))).map((d) => [d.split(' ')[0], d]));
// 칸 정의 → 기본값(없으면 undefined) · not null 인가
function defaultOf(def) {
  const m = def.match(/\bdefault ('(?:[^']|'')*'|true|false|-?\d+)/);
  if (!m) return undefined;
  const v = m[1];
  if (v.startsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  if (v === 'true' || v === 'false') return v === 'true';
  return Number(v);
}
const notNull = (def) => /\bnot null\b/.test(def) || /\bprimary key\b/.test(def);
// 가짜 DB 의 칸 목록·기본값·not null 이 SQL 과 같은지
function sameAsSql(table, defs) {
  assert.deepEqual([...COLUMNS[table]].sort(), Object.keys(defs).sort(), table + ' 칸 목록');
  for (const [c, def] of Object.entries(defs)) {
    const d = defaultOf(def);
    if (d !== undefined) assert.equal(DEFAULTS[table][c], d, `${table}.${c} 기본값`);
    else if (notNull(def)) assert.ok(!(c in DEFAULTS[table]), `${table}.${c} 는 기본값 없이 꼭 넣는 칸`);
    else assert.equal(DEFAULTS[table][c], null, `${table}.${c} 는 비면 null`);
  }
  assert.deepEqual([...NOT_NULL[table]].sort(), Object.keys(defs).filter((c) => notNull(defs[c])).sort(), table + ' not null');
}

const MIG = statements(MIG_RAW);
const SUBS_COLS = ['id', 'member', 'plan', 'months', 'amount', 'album', 'state', 'billing_key', 'key_hash', 'key_gone', 'issue_id', 'card_label', 'customer', 'channel', 'test_only',
  'cycle', 'next_at', 'tries', 'lock_at', 'notice_at', 'last_error', 'agreed_at', 'agreed_ver', 'created', 'canceled'];
const createSubs = () => MIG.find((s) => s.startsWith('create table if not exists bj_subs ('));

// ================= 마이그레이션 글 =================

test('마이그레이션 SQL 문이 schema.sql 끝 구역(bakje_subs)에 같은 차례로 있다(주석 줄 뺀 문장 비교)', () => {
  assert.equal(MIG.length, 13, '마이그레이션 문 13개(표 1 · 색인 3 · 권한 3 · bj_orders 칸 3 · 색인 1 · granted 채우기 1 · 카드 설정 1) — 파일이 없거나 다름');
  const sec = sectionOf(SCHEMA_RAW, 'bakje_subs');
  assert.ok(sec, 'schema.sql 에 "-- 2026-12-07 bakje_subs:" 구역이 없어요');
  assert.deepEqual(statements(sec), MIG);
  assert.equal(sec.split('\n')[0], MIG_RAW.split('\n')[0], '머리 주석 첫 줄이 같다');
  assert.ok(SCHEMA_RAW.indexOf('\n-- 2026-12-07 bakje_subs:') > SCHEMA_RAW.indexOf('\n-- 2026-11-23 bakje_card_pay:'), 'bakje_card_pay 뒤에');
  // 머리 주석에 설계안 7장 뜻(ready · 회원마다 하나 · 앱 쪽 AES-GCM)
  const head = MIG_RAW.split('\n').filter((l) => l.startsWith('--')).join('\n');
  for (const w of ['ready', '하루', '회원마다', 'AES-GCM', 'SUB_DATA_KEY']) assert.ok(head.includes(w), '머리 주석에 ' + w);
});

test('bj_subs 칸과 제약: plan·months·state check · member·album on delete set null · amount > 0 · bj_orders sub·sub_cycle', () => {
  const create = createSubs();
  assert.ok(create, 'create table bj_subs 가 없어요');
  const cols = tableCols(create);
  assert.deepEqual(Object.keys(cols), SUBS_COLS);
  assert.equal(cols.id, 'id text primary key');
  assert.equal(cols.member, 'member text references bj_members(id) on delete set null');
  assert.equal(cols.album, 'album text references bj_albums(id) on delete set null');
  assert.equal(cols.plan, "plan text not null check (plan in ('munchkin', 'album', 'bundle'))");
  assert.equal(cols.months, 'months int not null check (months in (1, 12))');
  assert.equal(cols.amount, 'amount int not null check (amount > 0)');
  assert.equal(cols.state, "state text not null default 'ready' check (state in ('ready', 'active', 'failing', 'stopped', 'canceled'))");
  for (const c of ['billing_key', 'key_hash', 'issue_id', 'customer', 'channel']) assert.equal(cols[c], c + ' text');
  assert.equal(cols.key_gone, 'key_gone boolean not null default true');
  assert.equal(cols.card_label, "card_label text not null default ''");
  assert.equal(cols.test_only, 'test_only boolean not null default false');
  for (const c of ['cycle', 'tries']) assert.equal(cols[c], c + ' int not null default 0');
  for (const c of ['next_at', 'lock_at', 'notice_at', 'agreed_at', 'canceled']) assert.equal(cols[c], c + ' bigint');
  for (const c of ['last_error', 'agreed_ver']) assert.equal(cols[c], c + " text not null default ''");
  assert.equal(cols.created, 'created bigint not null');
  // bj_orders 회차 칸 — bj_subs 를 만든 뒤에
  const sub = MIG.indexOf('alter table bj_orders add column if not exists sub text references bj_subs(id) on delete set null');
  assert.ok(sub > MIG.indexOf(create), 'bj_orders.sub 는 bj_subs 뒤에');
  assert.ok(MIG.includes('alter table bj_orders add column if not exists sub_cycle int'));
  // 카드 결제 기간 늘리기 표시(전체 검토 고침 5 — DB I1) · 이 칸이 생기기 전에 끝난 카드 결제는 늘린 것으로(예약 작업이 다시 늘리지 않게)
  assert.ok(MIG.includes('alter table bj_orders add column if not exists granted bigint'));
  const fill = MIG.indexOf("update bj_orders set granted = done where state = 'paid' and pay = 'card' and granted is null");
  assert.ok(fill > MIG.indexOf('alter table bj_orders add column if not exists granted bigint'), 'granted 칸을 만든 뒤 채움');
  assert.deepEqual(MIG.filter((s) => s.startsWith('update bj_orders')).length, 1, 'bj_orders 는 이 한 문만 바꿈');
});

test('색인 넷: bj_subs_one · bj_subs_key · bj_subs_due · bj_orders_sub_once', () => {
  for (const s of [
    "create unique index if not exists bj_subs_one on bj_subs(member) where state in ('ready', 'active', 'failing')",
    'create unique index if not exists bj_subs_key on bj_subs(key_hash) where key_hash is not null and key_gone = false',
    "create index if not exists bj_subs_due on bj_subs(next_at) where state in ('active', 'failing')",
    "create unique index if not exists bj_orders_sub_once on bj_orders(sub, sub_cycle) where sub is not null and state in ('paid', 'test')"
  ]) assert.ok(MIG.includes(s), s);
  // 가짜 DB 도 같은 유일 색인을 안다(아래 "가짜 DB 부분 유일" 이 움직임을 본다)
  assert.deepEqual(INDEXES.bj_subs.map((x) => x.name), ['bj_subs_one', 'bj_subs_key']);
  assert.deepEqual(INDEXES.bj_orders.map((x) => x.name), ['bj_orders_pay_id', 'bj_orders_sub_once']);
});

test('bj_subs 는 service_role 만: enable row level security · revoke all from anon, authenticated · grant all to service_role', () => {
  for (const s of ['alter table bj_subs enable row level security', 'revoke all on bj_subs from anon, authenticated', 'grant all on bj_subs to service_role'])
    assert.ok(MIG.includes(s), s);
  assert.ok(!MIG.some((s) => /create policy/i.test(s)), '정책(policy) 없음 — service_role 만');
  assert.ok(!MIG.some((s) => /^grant /.test(s) && /\b(anon|authenticated)\b/.test(s)), 'anon·authenticated 에 주지 않음');
});

test('카드 설정: subOn 이 없을 때만 {"subOn":"off","billChannelKey":""} 더함 · 이 파일에 cron.schedule 없음(예약 작업은 Task 7)', () => {
  const upd = MIG.filter((s) => s.startsWith('update bj_settings'));
  assert.deepEqual(upd, [`update bj_settings set value = value || '{"subOn":"off","billChannelKey":""}'::jsonb where key = 'card' and not (value ? 'subOn')`]);
  assert.deepEqual(JSON.parse(upd[0].match(/'(\{.*?\})'::jsonb/)[1]), { subOn: 'off', billChannelKey: '' });
  assert.ok(MIG_RAW.length > 0 && !MIG_RAW.includes('cron.schedule'), '마이그레이션 bakje_subs 에 cron.schedule 글이 없어야 해요');
  // 그 밖의 표는 건드리지 않음(지우기·이름 바꾸기 없음)
  assert.ok(!MIG.some((s) => /^(drop|truncate|delete)\b/.test(s) || / drop (column|table)\b/.test(s)));
});

test('가짜 DB 칸·기본값·not null 이 SQL 과 같다(bj_subs · bj_orders)', () => {
  sameAsSql('bj_subs', tableCols(createSubs()));
  // bj_orders: 처음 만든 표 + 그 뒤 마이그레이션들이 더한 칸(schema.sql 전체)
  const all = statements(SCHEMA_RAW);
  const defs = tableCols(all.find((s) => s.startsWith('create table if not exists bj_orders (')));
  for (const s of all) {
    const m = s.match(/^alter table bj_orders add column if not exists (.+)$/);
    if (m) defs[m[1].split(' ')[0]] = m[1];
  }
  sameAsSql('bj_orders', defs);
});

// ================= 가짜 DB(뒤 과제의 약속) =================
const subRow = (id, member, state, more = {}) => ({ id, member, plan: 'munchkin', months: 1, amount: 3000, state, created: 1, ...more });
const orderRow = (id, more = {}) => ({ id, member: 'mDj', nick: '밤톨', plan: 'munchkin', months: 1, amount: 3000, payer: '밤톨0000', created: 1, pay: 'card', pay_id: 'mk-' + id, ...more });
const code = (r) => r.error?.code ?? null;

test('가짜 DB 부분 유일: 같은 member active 둘 → 23505 · canceled 는 여러 줄 · 같은 (sub, sub_cycle) paid 둘 → 23505 · state 에 없는 값 → 23514', async () => {
  const db = fakeDb({ bj_members: MEMBERS, bj_subs: [], bj_orders: [] });
  const subs = db.from.bind(null, 'bj_subs');
  assert.equal(code(await subs().insert(subRow('s1', 'mDj', 'active'))), null);
  assert.equal(code(await subs().insert(subRow('s2', 'mDj', 'active'))), '23505');
  assert.equal(code(await subs().insert(subRow('s2', 'mDj', 'ready'))), '23505', 'ready·failing 도 켜진 것');
  for (const id of ['s3', 's4']) assert.equal(code(await subs().insert(subRow(id, 'mDj', 'canceled'))), null);
  assert.equal(code(await subs().insert(subRow('s5', 'mDj', 'stopped'))), null);
  assert.equal(code(await subs().update({ state: 'active' }).eq('id', 's3')), '23505', 'update 충돌도 23505');
  assert.equal(db.T.bj_subs.find((r) => r.id === 's3').state, 'canceled', '실패한 update 는 아무것도 안 바꿈');
  // 탈퇴한 회원(member null)은 여럿이어도 된다(Postgres 처럼 null 은 서로 다름)
  for (const id of ['s6', 's7']) assert.equal(code(await subs().insert(subRow(id, null, 'active'))), null);
  // 한 update 로 두 줄을 같은 회원 active 로 → 23505(둘 다 그대로)
  for (const id of ['u1', 'u2']) assert.equal(code(await subs().insert(subRow(id, 'mOp', 'canceled'))), null);
  assert.equal(code(await subs().update({ state: 'active' }).in('id', ['u1', 'u2'])), '23505');
  assert.deepEqual(db.T.bj_subs.filter((r) => r.member === 'mOp').map((r) => r.state), ['canceled', 'canceled']);
  // 같은 기본 키 → 23505
  assert.equal(code(await subs().insert(subRow('s1', 'mEtc', 'canceled'))), '23505');

  // bj_subs_key: 같은 key_hash 는 key_gone false 일 때만 하나
  assert.equal(code(await subs().insert(subRow('k1', 'mEtc', 'active', { key_hash: 'h1', key_gone: false }))), null);
  assert.equal(code(await subs().insert(subRow('k2', 'mKg', 'active', { key_hash: 'h1', key_gone: false }))), '23505');
  assert.equal(code(await subs().insert(subRow('k2', 'mKg', 'active', { key_hash: 'h1' }))), null, 'key_gone 기본값 true');
  assert.equal(code(await subs().update({ key_gone: false }).eq('id', 'k2')), '23505');
  assert.equal(code(await subs().update({ key_gone: true }).eq('id', 'k1')), null);
  assert.equal(code(await subs().update({ key_gone: false }).eq('id', 'k2')), null);

  // bj_orders_sub_once: 한 회차에 paid·test 하나
  const orders = db.from.bind(null, 'bj_orders');
  for (const id of ['oa', 'ob', 'oc']) assert.equal(code(await orders().insert(orderRow(id, { sub: 's1', sub_cycle: 1 }))), null, '기다림은 여럿');
  assert.equal(code(await orders().update({ state: 'paid' }).eq('id', 'oa')), null);
  assert.equal(code(await orders().update({ state: 'paid' }).eq('id', 'ob')), '23505');
  assert.equal(code(await orders().update({ state: 'test' }).eq('id', 'ob')), '23505');
  assert.equal(code(await orders().update({ state: 'canceled' }).eq('id', 'ob')), null);
  assert.equal(code(await orders().insert(orderRow('od', { sub: 's1', sub_cycle: 1, state: 'paid' }))), '23505', 'insert 충돌도 23505');
  assert.equal(code(await orders().insert(orderRow('od', { sub: 's1', sub_cycle: 2, state: 'paid' }))), null, '다음 회차는 됨');
  assert.equal(code(await orders().insert(orderRow('oe', { pay: 'bank', pay_id: null, state: 'paid' }))), null, '구독 아닌 신청(sub null)은 상관없음');
  // bj_orders_pay_id: 같은 결제 번호 둘 → 23505 · 없으면(null) 여럿
  assert.equal(code(await orders().insert(orderRow('of', { pay_id: 'mk-oa' }))), '23505');
  assert.equal(code(await orders().insert(orderRow('og', { pay: 'bank', pay_id: null }))), null);

  // check → 23514
  assert.equal(code(await subs().insert(subRow('x1', 'mDj', 'paused'))), '23514');
  assert.equal(code(await subs().insert(subRow('x1', null, 'canceled', { plan: 'add-album' }))), '23514');
  assert.equal(code(await subs().insert(subRow('x1', null, 'canceled', { months: 3 }))), '23514');
  assert.equal(code(await subs().insert(subRow('x1', null, 'canceled', { amount: 0 }))), '23514');
  assert.equal(code(await subs().update({ state: 'paused' }).eq('id', 's3')), '23514');
  assert.equal(code(await orders().update({ state: 'weird' }).eq('id', 'oc')), '23514');
  assert.equal(db.T.bj_orders.find((r) => r.id === 'oc').state, 'pending');
});

test('가짜 DB 외래 키(M4): bj_orders.sub → bj_subs.id · bj_subs.member·album → 23503 · 지우면 set null · not null 23502 · 모르는 칸', async () => {
  const db = fakeDb({ bj_members: MEMBERS, bj_albums: [{ id: 'amunchi', name: '먼치 추억앨범', state: 'active', paid_until: null }], bj_subs: [subRow('s1', 'mDj', 'active', { album: 'amunchi' })], bj_orders: [] });
  // 구독 줄보다 회차 신청을 먼저 넣으면 진짜 DB 처럼 실패
  assert.equal(code(await db.from('bj_orders').insert(orderRow('o1', { sub: 'snothing', sub_cycle: 1 }))), '23503');
  assert.equal(code(await db.from('bj_orders').insert(orderRow('o1', { sub: 's1', sub_cycle: 1 }))), null);
  assert.equal(code(await db.from('bj_orders').update({ sub: 'snothing' }).eq('id', 'o1')), '23503');
  assert.equal(code(await db.from('bj_orders').update({ state: 'paid' }).eq('id', 'o1')), null, '외래 키 칸을 안 바꾸면 검사 안 함');
  assert.equal(code(await db.from('bj_subs').insert(subRow('s2', 'mNobody', 'canceled'))), '23503');
  assert.equal(code(await db.from('bj_subs').insert(subRow('s2', 'mEtc', 'canceled', { album: 'anothing' }))), '23503');
  // 지우면 가리키던 칸이 null(on delete set null)
  assert.equal(code(await db.from('bj_albums').delete().eq('id', 'amunchi')), null);
  assert.equal(db.T.bj_subs[0].album, null);
  assert.equal(code(await db.from('bj_members').delete().eq('id', 'mDj')), null);
  assert.equal(db.T.bj_subs[0].member, null);
  assert.equal(code(await db.from('bj_subs').delete().eq('id', 's1')), null);
  assert.equal(db.T.bj_orders[0].sub, null);
  // not null → 23502(기본값 있는 칸에 null 을 넣어도)
  const { created, ...noCreated } = subRow('s3', 'mEtc', 'canceled');
  assert.equal(created, 1);
  assert.equal(code(await db.from('bj_subs').insert(noCreated)), '23502');
  assert.equal(code(await db.from('bj_subs').insert(subRow('s3', 'mEtc', 'canceled', { key_gone: null }))), '23502');
  assert.equal(code(await db.from('bj_orders').insert(orderRow('o2', { payer: undefined }))), '23502', 'undefined 는 보내지 않은 칸(기본값 없음)');
  assert.equal(code(await db.from('bj_subs').insert(subRow('s3', 'mEtc', 'canceled', { card_label: undefined }))), null, 'undefined 는 기본값');
  assert.equal(db.T.bj_subs.find((r) => r.id === 's3').card_label, '');
  // 모르는 칸(이름 틀림)은 진짜 DB 처럼 실패 — 넣기 PGRST204 · 읽기·거르기 42703
  assert.equal(code(await db.from('bj_subs').insert(subRow('s4', 'mEtc', 'canceled', { keyHash: 'h' }))), 'PGRST204');
  assert.equal(code(await db.from('bj_subs').update({ nextAt: 1 }).eq('id', 's3')), 'PGRST204');
  assert.equal(code(await db.from('bj_subs').select('id,nextAt')), '42703');
  assert.equal(code(await db.from('bj_subs').select('id').eq('nextAt', 1)), '42703');
  assert.equal(code(await db.from('bj_subs').select('id').or('lockAt.is.null,lockAt.lt.5')), '42703');
});

test('가짜 DB 읽기: select(칸) 은 그 칸만 · * 와 빈 것은 전부 · update().select(칸) · or(칸.is.null,칸.lt.수) · lte · gte · single', async () => {
  const db = fakeDb({ bj_subs: [subRow('s1', 'mDj', 'active', { next_at: 100, lock_at: null }), subRow('s2', 'mEtc', 'failing', { next_at: 200, lock_at: 50 }),
    subRow('s3', 'mKg', 'active', { next_at: 300, lock_at: 150 })] });
  const one = await db.from('bj_subs').select('id, state').eq('id', 's1').maybeSingle();
  assert.deepEqual(one.data, { id: 's1', state: 'active' });
  const all = await db.from('bj_subs').select('*').eq('id', 's1').maybeSingle();
  assert.equal(all.data.key_gone, true, '기본값이 들어 있음');
  assert.deepEqual(Object.keys(all.data).sort(), [...COLUMNS.bj_subs].sort());
  assert.deepEqual(Object.keys((await db.from('bj_subs').select().eq('id', 's1')).data[0]).sort(), [...COLUMNS.bj_subs].sort());
  const upd = await db.from('bj_subs').update({ lock_at: 999 }).eq('id', 's1').select('id');
  assert.deepEqual(upd.data, [{ id: 's1' }]);
  assert.equal((await db.from('bj_subs').update({ lock_at: null }).eq('id', 's1')).data, null, 'select 없으면 data null');
  const ids = async (b) => (await b).data.map((r) => r.id);
  assert.deepEqual(await ids(db.from('bj_subs').select('id').or('lock_at.is.null,lock_at.lt.100').order('id')), ['s1', 's2']);
  assert.deepEqual(await ids(db.from('bj_subs').select('id').lte('next_at', 200).order('id')), ['s1', 's2']);
  assert.deepEqual(await ids(db.from('bj_subs').select('id').gte('next_at', 200).order('id')), ['s2', 's3']);
  assert.deepEqual(await ids(db.from('bj_subs').select('id').in('state', ['active', 'failing']).lte('next_at', 300).or('lock_at.is.null,lock_at.lt.160').order('next_at', { ascending: false }).limit(2)), ['s3', 's2']);
  assert.deepEqual((await db.from('bj_subs').select('id').eq('id', 's2').single()).data, { id: 's2' });
  assert.equal(code(await db.from('bj_subs').select('id').eq('id', 'none').single()), 'PGRST116');
  assert.throws(() => db.from('bj_subs').select('id').or('and(a.eq.1,b.eq.2)'), /or/, '모르는 or 꼴은 시험이 바로 멈춤');
});

// ================= 가짜 포트원·디스코드 =================

test('가짜 포트원 빌링키: GET /billing-keys · POST /payments/{id}/billing-key(chargeWith PAID·FAILED·답 끊김 둘) · DELETE(deleteWith 200·404·500)', async () => {
  const net = fakeNet({ clock: () => AFTER_DEC });
  const k = billingKey();
  net.keys[k.billingKey] = k;
  const api = (p, init) => net.fetch('https://api.portone.io' + p, { ...init, headers: { Authorization: 'PortOne test', 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const got = await api('/billing-keys/' + encodeURIComponent(k.billingKey) + '?storeId=' + STORE);
  assert.equal(got.status, 200);
  const info = await got.json();
  assert.equal(info.status, 'ISSUED');
  assert.equal(info.storeId, STORE);
  assert.equal(info.channels[0].key, BILL_CHANNEL);
  assert.deepEqual(info.customer, { name: PAYER.name, phoneNumber: PAYER.phone, email: PAYER.email });
  assert.equal(info.issueId, undefined, '기본 가짜 키는 issueId 없음(S1)');
  assert.notEqual(PAYER.name, '밤톨', '결제자 이름은 회원 닉네임과 다름(S2)');
  assert.equal((await api('/billing-keys/billing-key-none')).status, 404);
  const pay = (id, more = {}) => api(`/payments/${encodeURIComponent(id)}/billing-key`, { method: 'POST', body: JSON.stringify({ storeId: STORE, billingKey: k.billingKey, orderName: '먼치킨 PLUS (봇) 이용권 1개월 자동 갱신',
    customer: { id: 'mDj', name: { full: PAYER.name }, phoneNumber: PAYER.phone, email: PAYER.email }, amount: { total: 3000 }, currency: 'KRW', ...more }) });
  // 기본: PAID
  const r1 = await pay('mk-oaaaaaaaaaaa');
  assert.equal(r1.status, 200);
  assert.equal(typeof (await r1.json()).payment.pgTxId, 'string');
  const p1 = await (await api('/payments/mk-oaaaaaaaaaaa')).json();
  assert.equal(p1.status, 'PAID');
  assert.equal(p1.id, 'mk-oaaaaaaaaaaa');
  assert.equal(p1.storeId, STORE);
  assert.equal(p1.amount.total, 3000);
  assert.equal(p1.currency, 'KRW');
  assert.equal(p1.channel.type, 'LIVE');
  assert.equal(p1.paidAt, new Date(AFTER_DEC).toISOString());
  assert.equal(p1.customer.name, PAYER.name);
  // 같은 결제 번호로 또 → 포트원은 성공 하나만(409 ALREADY_PAID, chargeWith 를 부르지 않음)
  let asked = 0;
  net.chargeWith((x) => { asked++; assert.equal(x.paymentId, 'mk-obbbbbbbbbbb'); assert.equal(x.key.billingKey, k.billingKey); assert.equal(x.body.amount.total, 3000); return 'FAILED'; });
  const again = await pay('mk-oaaaaaaaaaaa');
  assert.equal(again.status, 409);
  assert.equal((await again.json()).type, 'ALREADY_PAID');
  assert.equal(asked, 0);
  // FAILED: 502 PG_PROVIDER + 조회하면 FAILED
  const r2 = await pay('mk-obbbbbbbbbbb');
  assert.equal(r2.status, 502);
  assert.equal((await r2.json()).type, 'PG_PROVIDER');
  assert.equal(asked, 1);
  assert.equal((await (await api('/payments/mk-obbbbbbbbbbb')).json()).status, 'FAILED');
  // 답 끊김(결제는 됨) · 답 끊김(결제 없음): fetch 가 실패하고, 조회는 PAID / 404
  net.chargeWith(() => 'LOST_PAID');
  await assert.rejects(pay('mk-occcccccccccc'));
  assert.equal((await (await api('/payments/mk-occcccccccccc')).json()).status, 'PAID');
  net.chargeWith(() => 'LOST_NONE');
  await assert.rejects(pay('mk-oddddddddddd'));
  assert.equal((await api('/payments/mk-oddddddddddd')).status, 404);
  // TEST 채널 빌링키 → 결제도 TEST 채널 · Response 를 돌려주면 그대로
  const t = billingKey({ channels: [{ ...BILL_TEST_CHANNEL }] });
  net.keys[t.billingKey] = t;
  net.chargeWith(() => 'PAID');
  assert.equal((await pay('mk-oeeeeeeeeeee', { billingKey: t.billingKey })).status, 200);
  assert.equal((await (await api('/payments/mk-oeeeeeeeeeee')).json()).channel.type, 'TEST');
  net.chargeWith(() => new Response(JSON.stringify({ type: 'INVALID_REQUEST' }), { status: 400 }));
  assert.equal((await pay('mk-offfffffffff')).status, 400);
  net.chargeWith(null);
  // 모르는 빌링키 404 · 다른 상점 404
  assert.equal((await pay('mk-ogggggggggggg', { billingKey: 'billing-key-none' })).status, 404);
  assert.equal((await pay('mk-ogggggggggggg', { storeId: 'store-else' })).status, 404);
  // DELETE: 기본 200(상태 DELETED) → 또 지우면 409 · 없는 키 404 · deleteWith 500 이면 그대로
  const d = billingKey();
  net.keys[d.billingKey] = d;
  net.deleteWith(() => 500);
  assert.equal((await api('/billing-keys/' + d.billingKey, { method: 'DELETE' })).status, 500);
  assert.equal(net.keys[d.billingKey].status, 'ISSUED', '500 이면 안 지워짐');
  net.deleteWith(() => 404);
  assert.equal((await api('/billing-keys/' + d.billingKey, { method: 'DELETE' })).status, 404);
  net.deleteWith(null);
  assert.equal((await api('/billing-keys/' + d.billingKey, { method: 'DELETE' })).status, 200);
  assert.equal(net.keys[d.billingKey].status, 'DELETED');
  assert.equal((await api('/billing-keys/' + d.billingKey, { method: 'DELETE' })).status, 409);
  assert.equal((await api('/billing-keys/billing-key-none', { method: 'DELETE' })).status, 404);
  assert.equal((await pay('mk-ohhhhhhhhhhh', { billingKey: d.billingKey })).status, 409, '지운 빌링키로는 결제 안 됨');
  // 고장(setDown): 모든 포트원 길 500
  net.setDown(true);
  assert.equal((await pay('mk-oiiiiiiiiiii')).status, 500);
  assert.equal((await api('/billing-keys/' + k.billingKey)).status, 500);
  net.setDown(false);
  // 부른 기록: 방법·본문
  const posts = net.calls.filter((c) => c.method === 'POST' && c.url.endsWith('/billing-key'));
  assert.ok(posts.length >= 8);
  assert.equal(posts[0].body.billingKey, k.billingKey);
  assert.equal(posts[0].auth, 'PortOne test');
  assert.deepEqual(net.mails, []);
  await assert.rejects(net.fetch('https://evil.example/'), /모르는 주소/);
});

// ================= setupBilling · loadBilling · 웹훅·예약 작업 요청 =================

test('loadBilling(names): makeHandler + 그 이름들 · 부를 때마다 새로 · 없는 이름은 바로 실패', () => {
  const a = loadBilling(['PLANS', 'priceOf']);
  const b = loadBilling(['PLANS']);
  assert.equal(typeof a.makeHandler, 'function');
  assert.equal(a.PLANS.bundle.name, '먼치킨 PRO');
  assert.equal(typeof a.priceOf, 'function');
  assert.notEqual(a.PLANS, b.PLANS, '모듈 안 값이 섞이지 않게 새로 만든다');
  assert.throws(() => loadBilling(['noSuchThing0']), /noSuchThing0/);
  assert.throws(() => loadBilling(['a; process.exit(1)']), /이름/);
});

test('setupBilling: 기본 표·env · handler·get·call·bodies · logs 는 console 칸으로 모음(전역 console 안 씀)', async () => {
  const s = setupBilling({ card: LIVE, now: AFTER_DEC });
  assert.equal(typeof s.handler, 'function');
  assert.equal(s.env.SUB_DATA_KEY, SUB_DATA_KEY);
  assert.equal(s.env.PORTONE_WEBHOOK_SECRET, WEBHOOK_SECRET);
  assert.match(WEBHOOK_SECRET, /^whsec_[A-Za-z0-9+/]+=*$/);
  assert.deepEqual(s.T.bj_subs, []);
  assert.deepEqual(s.T.junlive_secrets, [{ key: 'bj_renew_cron', value: RENEW_KEY }]);
  assert.equal(RENEW_KEY.length, 64);
  assert.deepEqual(s.T.bj_members.map((m) => m.id), MEMBERS.map((m) => m.id));
  const h = await s.get('health');
  assert.equal(h.status, 200);
  assert.equal(h.body.ok, true);
  const o = ok(await s.call('mDj', 'card-start', { plan: 'munchkin', months: 1 })).order;
  assert.equal(s.bodies.length, 2);
  assert.deepEqual(s.bodies[0], h.body);
  // 고장이면 함수가 console.error 로 남김 → s.logs 에(전역 console 은 안 부름)
  const orig = console.error;
  let leaked = 0;
  console.error = () => { leaked++; };
  try {
    s.net.setDown(true);
    assert.equal((await s.call('mDj', 'card-done', { id: o.id })).status, 503);
  } finally { console.error = orig; }
  assert.equal(leaked, 0);
  assert.ok(s.logs.some((l) => l.includes('portone')), JSON.stringify(s.logs));
  // 칸: subs·orders·members·secrets
  const m = setupBilling({ members: [MEMBERS[0]], subs: [subRow('s1', 'mDj', 'active')], orders: [orderRow('o1', { sub: 's1', sub_cycle: 1 })], secrets: [], card: SUB_CARD });
  assert.deepEqual(m.T.bj_members.map((x) => x.id), ['mDj']);
  assert.equal(m.T.bj_subs[0].key_gone, true, '기본값이 채워짐');
  assert.equal(m.T.bj_subs[0].cycle, 0);
  assert.equal(m.T.bj_orders[0].sub_cycle, 1);
  assert.equal(m.T.bj_orders[0].pay_channel, null);
  assert.deepEqual(m.T.junlive_secrets, []);
  assert.equal(m.T.bj_settings.find((x) => x.key === 'card').value.subOn, 'all');
  assert.deepEqual(SUB_CARD, { ...CARD, subOn: 'all', billChannelKey: BILL_CHANNEL });
  assert.deepEqual(SUB_LIVE, { ...LIVE, subOn: 'all', billChannelKey: BILL_CHANNEL });
  assert.equal(BILL_LIVE_CHANNEL.type, 'LIVE');
  assert.equal(BILL_TEST_CHANNEL.type, 'TEST');
  assert.notEqual(BILL_CHANNEL, CHANNEL);
  // 시험 값은 카드 시험과 같다(값 그대로)
  assert.equal(payment({ id: 'oaaaaaaaaaaa', amount: 3000 }).storeId, STORE);
  assert.equal(payment({ id: 'oaaaaaaaaaaa', amount: 3000 }).channel.key, CHANNEL);
});

test('renew(key?): renew() = 맞는 열쇠 · renew(null) = 머리말 없음 · renew(글) = 그 값', async () => {
  const base = renewRequest();
  assert.equal(base.method, 'POST');
  assert.equal(base.url, URL_FN + '/renew-run');
  assert.equal(base.headers.get('x-renew-key'), RENEW_KEY);
  assert.equal(renewRequest(undefined).headers.get('x-renew-key'), RENEW_KEY);
  assert.equal(renewRequest(null).headers.has('x-renew-key'), false);
  assert.equal(renewRequest('x'.repeat(64)).headers.get('x-renew-key'), 'x'.repeat(64));
  assert.equal(await base.text(), '{}');
  const s = setupBilling();
  const r = await s.renew();
  assert.equal(typeof r.status, 'number');
  assert.equal(s.bodies.length, 1);
});

test('hook(type, data, {id, secret, at, tamper, raw, bare}): Standard Webhooks 서명(v1, HMAC-SHA256 · whsec_ 뒤 base64 열쇠)', async () => {
  const T = AFTER_DEC + 1234;
  const sign = (secret, id, ts, body) => 'v1,' + crypto.createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64')).update(`${id}.${ts}.${body}`).digest('base64');
  const req = webhookRequest('Transaction.Paid', { paymentId: 'mk-oaaaaaaaaaaa', transactionId: 'tx-1' }, { id: 'msg_test_fixed', now: T });
  assert.equal(req.method, 'POST');
  assert.equal(req.url, URL_FN + '/portone-hook');
  const body = await req.text();
  assert.deepEqual(JSON.parse(body), { type: 'Transaction.Paid', timestamp: new Date(T).toISOString(), data: { storeId: STORE, paymentId: 'mk-oaaaaaaaaaaa', transactionId: 'tx-1' } });
  assert.equal(req.headers.get('webhook-id'), 'msg_test_fixed');
  assert.equal(req.headers.get('webhook-timestamp'), String(Math.floor(T / 1000)));
  assert.equal(req.headers.get('webhook-signature'), sign(WEBHOOK_SECRET, 'msg_test_fixed', Math.floor(T / 1000), body));
  // id 를 안 주면 부를 때마다 새 번호
  const a = webhookRequest('BillingKey.Deleted', { billingKey: 'billing-key-x' }, { now: T });
  const b = webhookRequest('BillingKey.Deleted', { billingKey: 'billing-key-x' }, { now: T });
  assert.notEqual(a.headers.get('webhook-id'), b.headers.get('webhook-id'));
  // at = 그 시각으로 서명(5분 넘음 시험) · secret = 다른 열쇠로 서명
  const old = webhookRequest('Transaction.Paid', { paymentId: 'mk-o1' }, { id: 'm1', now: T, at: T - 6 * 60000 });
  assert.equal(old.headers.get('webhook-timestamp'), String(Math.floor((T - 6 * 60000) / 1000)));
  const other = 'whsec_' + Buffer.from('another-made-up-secret').toString('base64');
  const wrong = webhookRequest('Transaction.Paid', { paymentId: 'mk-o1' }, { id: 'm1', now: T, secret: other });
  const wb = await wrong.text();
  assert.equal(wrong.headers.get('webhook-signature'), sign(other, 'm1', Math.floor(T / 1000), wb));
  assert.notEqual(wrong.headers.get('webhook-signature'), sign(WEBHOOK_SECRET, 'm1', Math.floor(T / 1000), wb));
  // tamper = 서명한 뒤 본문을 바꿈 · raw = 본문 글 그대로(서명은 맞음) · bare = webhook 머리말 없음
  const tam = webhookRequest('Transaction.Paid', { paymentId: 'mk-o1' }, { id: 'm2', now: T, tamper: true });
  const tb = await tam.text();
  assert.notEqual(tam.headers.get('webhook-signature'), sign(WEBHOOK_SECRET, 'm2', Math.floor(T / 1000), tb));
  assert.equal(JSON.parse(tb).type, 'Transaction.Paid');
  const big = 'x'.repeat(4097);
  const rw = webhookRequest('Transaction.Paid', {}, { id: 'm3', now: T, raw: big });
  assert.equal(await rw.text(), big);
  assert.equal(rw.headers.get('webhook-signature'), sign(WEBHOOK_SECRET, 'm3', Math.floor(T / 1000), big));
  const bare = webhookRequest('Transaction.Paid', { paymentId: 'mk-o1' }, { now: T, bare: true });
  for (const h of ['webhook-id', 'webhook-timestamp', 'webhook-signature']) assert.equal(bare.headers.has(h), false);
  // setupBilling.hook: 지금 시계로 · 답은 bodies 에
  const s = setupBilling({ now: T });
  const r = await s.hook('Transaction.Paid', { paymentId: 'mk-o1' }, { id: 'msg_same' });
  assert.equal(typeof r.status, 'number');
  assert.equal(s.bodies.length, 1);
});

test('assertNoSecrets(s, words): bodies·net.hooks·logs·net.mails 어디에 있어도 실패 · 없으면 통과', () => {
  const word = 'billing-key-leak-0001';
  const clean = setupBilling();
  assertNoSecrets(clean, [word, PAYER.phone, PAYER.email, PAYER.name]);
  const puts = {
    bodies: (s) => s.bodies.push({ a: word }),
    hooks: (s) => s.net.hooks.push('알림 ' + word),
    logs: (s) => s.logs.push('기록 ' + word),
    mails: (s) => s.net.mails.push({ to: 'a@example.com', text: word })
  };
  for (const [where, put] of Object.entries(puts)) {
    const s = setupBilling();
    put(s);
    assert.throws(() => assertNoSecrets(s, ['other-word-0001', word]), new RegExp(where), where);
  }
  // 주소 글(%40)로 바뀌어도 찾는다
  const e = setupBilling();
  e.bodies.push({ url: 'https://x.example/?e=' + encodeURIComponent(PAYER.email) });
  assert.throws(() => assertNoSecrets(e, [PAYER.email]), /bodies/);
  assert.throws(() => assertNoSecrets(clean, []), /글자/);
  assert.throws(() => assertNoSecrets(clean, ['']), /글자/);
});

// ================= 도우미 보강(Task 1 검토 Minor 1·3·6 — Task 2 에서) =================
// bj_orders 칸 정의: 처음 만든 표 + 그 뒤 마이그레이션들이 더한 칸(schema.sql 전체)
function ordersDefs() {
  const all = statements(SCHEMA_RAW);
  const defs = tableCols(all.find((s) => s.startsWith('create table if not exists bj_orders (')));
  for (const s of all) {
    const m = s.match(/^alter table bj_orders add column if not exists (.+)$/);
    if (m) defs[m[1].split(' ')[0]] = m[1];
  }
  return defs;
}
const intTypes = (defs) => Object.fromEntries(Object.entries(defs).map(([c, d]) => [c, d.split(' ')[1]]).filter(([, t]) => t === 'int' || t === 'bigint'));

test('가짜 DB 정수 칸(INT_COLS) 이 SQL 의 int·bigint 칸과 같다(bj_subs · bj_orders)', () => {
  assert.deepEqual(INT_COLS.bj_subs, intTypes(tableCols(createSubs())));
  assert.deepEqual(INT_COLS.bj_orders, intTypes(ordersDefs()));
  assert.equal(INT_COLS.bj_subs.next_at, 'bigint');
  assert.equal(INT_COLS.bj_orders.sub_cycle, 'int');
});

test('가짜 DB 정수 칸: 소수·글자·참거짓 → 22P02(insert·update·upsert — 아무것도 안 바뀜) · 숫자 글은 수로 · int 범위 밖 → 22003 · NaN 은 null(JSON 처럼)', async () => {
  const db = fakeDb({ bj_members: MEMBERS, bj_subs: [subRow('s1', 'mDj', 'active', { next_at: 100 })], bj_orders: [orderRow('o1', { sub: 's1', sub_cycle: 1 })] });
  const subs = () => db.from('bj_subs'), orders = () => db.from('bj_orders');
  // insert
  assert.equal(code(await subs().insert(subRow('s2', 'mEtc', 'canceled', { months: 1.5 }))), '22P02');
  assert.equal(code(await subs().insert(subRow('s2', 'mEtc', 'canceled', { next_at: 100.25 }))), '22P02', 'bigint 도');
  assert.equal(code(await orders().insert(orderRow('o2', { amount: 2999.9 }))), '22P02');
  assert.equal(code(await orders().insert(orderRow('o2', { created: 'abc' }))), '22P02');
  assert.equal(code(await orders().insert(orderRow('o2', { sub_cycle: true }))), '22P02');
  assert.equal(db.T.bj_subs.length, 1);
  assert.equal(db.T.bj_orders.length, 1);
  // update — 실패하면 아무것도 안 바뀜
  assert.equal(code(await subs().update({ next_at: 1.5, tries: 1 }).eq('id', 's1')), '22P02');
  assert.equal(db.T.bj_subs[0].next_at, 100);
  assert.equal(db.T.bj_subs[0].tries, 0);
  assert.equal(code(await orders().update({ sub_cycle: 2.5 }).eq('id', 'o1')), '22P02');
  assert.equal(db.T.bj_orders[0].sub_cycle, 1);
  // upsert
  assert.equal(code(await subs().upsert(subRow('s1', 'mDj', 'active', { cycle: 0.5 }))), '22P02');
  assert.equal(db.T.bj_subs[0].cycle, 0);
  // 정수는 그대로 · 숫자 글('12')은 Postgres 처럼 수로 · 큰 수는 bigint 만
  assert.equal(code(await subs().update({ next_at: 1795000000000, tries: 2 }).eq('id', 's1')), null);
  assert.equal(db.T.bj_subs[0].next_at, 1795000000000);
  assert.equal(code(await subs().update({ cycle: '3' }).eq('id', 's1')), null);
  assert.equal(db.T.bj_subs[0].cycle, 3);
  assert.equal(code(await subs().update({ tries: 2147483648 }).eq('id', 's1')), '22003', 'int 는 32비트');
  assert.equal(db.T.bj_subs[0].tries, 2);
  // NaN·Infinity 는 supabase-js 가 JSON 으로 보내면 null — 비어도 되는 칸은 null, not null 칸은 23502
  assert.equal(code(await subs().update({ lock_at: Number.NaN }).eq('id', 's1')), null);
  assert.equal(db.T.bj_subs[0].lock_at, null);
  assert.equal(code(await subs().update({ tries: Number.POSITIVE_INFINITY }).eq('id', 's1')), '23502');
  assert.equal(db.T.bj_subs[0].tries, 2);
  // 정수 칸을 모르는 표(bj_entitlements 등)는 그대로
  assert.equal(code(await db.from('bj_entitlements').insert({ member: 'mDj', product: 'munchkin', until: 1.5 })), null);
});

test('loadBilling 의 잘라 읽기(partOf): 시작·끝 표시가 하나라도 없거나 두 번이거나 차례가 틀리면 바로 실패', () => {
  const START = '// ==== 시험이 따로 읽는 곳 시작 ====', END = '// ==== 시험이 따로 읽는 곳 끝 ====';
  const part = partOf(SOURCE);
  assert.ok(part.startsWith(START));
  assert.ok(!part.includes(END), '끝 표시 앞까지만');
  assert.ok(SOURCE.slice(SOURCE.indexOf(END)).includes('Deno.serve'), '끝 표시 뒤(Deno.serve)는 안 읽음');
  assert.throws(() => partOf(SOURCE.replace(END, '// 끝')), /끝 표시/);
  assert.throws(() => partOf(SOURCE.replace(START, '// 시작')), /시작 표시/);
  assert.throws(() => partOf(SOURCE + '\n' + END + '\n'), /두 번/);
  assert.throws(() => partOf(SOURCE + '\n' + START + '\n'), /두 번/);
  assert.throws(() => partOf(`${END}\n${'x'.repeat(2000)}\n${START}\n`), /차례/);
  assert.throws(() => partOf(`${START}\nlet a = 1;\n${END}\n`), /짧/);
});

test('billingKey·webhookRequest 의 기본 번호는 차례에서 나오지 않음(어느 시험을 먼저 돌려도 같은 뜻) · 겹치지 않음', async () => {
  const many = Array.from({ length: 200 }, () => billingKey().billingKey);
  assert.equal(new Set(many).size, many.length);
  for (const k of many) assert.match(k, /^billing-key-test-[0-9a-f]{12}$/);
  const ids = Array.from({ length: 200 }, () => webhookRequest('Transaction.Paid', {}).headers.get('webhook-id'));
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^msg_test_[0-9a-f]{12}$/);
  // 새로 불러온 도우미(차례가 처음부터인 것과 같음)도 앞 것과 겹치지 않는다 — 차례 번호(0001…)였다면 같은 번호가 나옴
  const fresh = await import(new URL('./helpers/billing-fakes.mjs?fresh=' + Date.now(), import.meta.url).href);
  const again = await import(new URL('./helpers/billing-fakes.mjs?again=' + Date.now(), import.meta.url).href);
  assert.notEqual(fresh.billingKey().billingKey, again.billingKey().billingKey);
  assert.notEqual(fresh.webhookRequest('x', {}).headers.get('webhook-id'), again.webhookRequest('x', {}).headers.get('webhook-id'));
  // 직접 준 id 는 그대로
  assert.equal(webhookRequest('x', {}, { id: 'msg_given' }).headers.get('webhook-id'), 'msg_given');
});

// ---- 2026-12-09 bakje_subs_monthly: 자동 갱신은 1개월만(KG이니시스 검수 "정기결제는 월 단위만") — schema.sql 끝 구역 = 마이그레이션 ----
test('마이그레이션 20261209_bakje_subs_monthly: bj_subs months check 를 1 만 · schema.sql 끝 구역과 같은 문장', () => {
  const mig = read(path.join(ROOT, 'supabase', 'migrations', '20261209_bakje_subs_monthly.sql'));
  const strip = (sql) => sql.split('\n').map((l) => l.replace(/--.*$/, '')).join('\n').split(';').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  assert.match(mig.split('\n')[0], /^-- 2026-12-09 bakje_subs_monthly: /);
  assert.deepEqual(strip(mig), ['alter table bj_subs drop constraint if exists bj_subs_months_check',
    'alter table bj_subs add constraint bj_subs_months_check check (months = 1)']);
  const at = SCHEMA_RAW.replace(/\r\n/g, '\n').indexOf('\n-- 2026-12-09 bakje_subs_monthly:');
  assert.ok(at > 0, 'schema.sql 에 bakje_subs_monthly 구역이 없어요');
  assert.deepEqual(strip(SCHEMA_RAW.replace(/\r\n/g, '\n').slice(at)), strip(mig));
});
