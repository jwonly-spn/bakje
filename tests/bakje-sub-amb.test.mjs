// 먼치킨 엠베서더와 자동 갱신(2026-12-07 main 합침 — 컨트롤러 판정) 시험: node --test tests/bakje-sub-amb.test.mjs
// 엠베서더는 이용권이 무료라 자동 갱신을 켤 필요가 없다:
//  ① sub-start → 400(결제·카드 등록·구독 줄·신청 없음) · sub-card → 400 · info.card.sub 는 show·canPay 거짓(엠베서더 아닌 회원은 그대로)
//  ② renew-run 이 결제할 차례인 구독의 회원이 지금 엠베서더면 결제하지 않고 끔(canceled · 남은 기간 그대로 · 카드 등록 지움 · 시도 수 그대로) + 운영자 알림 한 번
//     · 엠베서더 아닌 구독은 같은 차례에 그대로 결제 · 아직 차례가 아닌 구독은 건드리지 않음
// 이름·키·카드·결제자는 모두 지어낸 시험 값이에요(진짜 비밀 값 아님).
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadBilling, fakeDb, setupBilling as setup, billingKey, ok, sha, SUB_LIVE, DAY, SUB_DATA_KEY, PAYER } from './helpers/billing-fakes.mjs';

const K = (s) => Date.parse(s + ':00+09:00');   // 'YYYY-MM-DDTHH:mm' 한국 시각
const NOW = K('2027-01-28T10:00');               // 1/31 0시에 끝나는 1개월 구독의 다음 결제 차례
const END = K('2027-01-31T00:00');
const AMB = { member: 'mDj', since: 1, note: '시험 엠베서더', by_member: null };
const AMB_NO = '엠베서더는 이용권이 무료라 자동 갱신을 켤 필요가 없어요.';
const AMB_OFF = '🎖 엠베서더라 자동 갱신을 껐어요';
const AGREE = { agree: true, agreeVer: 'sub-1' };
const ZERO = { ok: true, charged: 0, failed: 0, moved: 0, stopped: 0, cleaned: 0, skipped: 0, errors: 0 };
const ENTS = [{ member: 'mDj', product: 'munchkin', until: END }, { member: 'mEtc', product: 'munchkin', until: END }];

// 잠근 빌링키(setupBilling 과 같은 SUB_DATA_KEY — 함수가 풀어 씀) · 켜진 구독 한 줄 + 그 빌링키(포트원 조회 답)
const sealer = loadBilling(['sealText']);
sealer.makeHandler({ db: fakeDb({}), env: (k) => ({ SUB_DATA_KEY })[k] });
async function liveSub(id, member, more = {}) {
  const k = billingKey({ billingKey: 'billing-key-' + id });
  return {
    k, row: {
      id, member, plan: 'munchkin', months: 1, amount: 3000, album: null, state: 'active', billing_key: await sealer.sealText(k.billingKey), key_hash: sha(k.billingKey), key_gone: false,
      issue_id: 'mk-i' + id.slice(1).padEnd(11, '0').slice(0, 11), card_label: '먼치카드 ****1234', customer: null, channel: 'LIVE', test_only: false, cycle: 1, next_at: NOW, tries: 0,
      lock_at: null, notice_at: null, last_error: '', agreed_at: NOW - 40 * DAY, agreed_ver: 'sub-1', created: NOW - 40 * DAY, canceled: null, ...more
    }
  };
}
async function prep(subs, opts = {}) {
  const made = await Promise.all(subs.map(([id, member, more]) => liveSub(id, member, more)));
  const s = setup({ now: NOW, card: SUB_LIVE, subs: made.map((m) => m.row), ents: ENTS, ambs: [AMB], ...opts });
  for (const m of made) s.net.keys[m.k.billingKey] = m.k;
  return { s, keys: made.map((m) => m.k) };
}
const subOf = (s, id) => s.T.bj_subs.find((x) => x.id === id);
const subOrders = (s, id) => s.T.bj_orders.filter((o) => o.sub === id);
const posts = (s) => s.net.calls.filter((c) => c.method === 'POST' && c.url.endsWith('/billing-key'));
const deletes = (s) => s.net.calls.filter((c) => c.method === 'DELETE');
const ambOff = (s) => s.net.hooks.filter((t) => t.startsWith(AMB_OFF));

test('엠베서더 sub-start: 결제와 함께·결제 없이 모두 400(같은 글) — 구독 줄·신청·포트원 부름 없음 · 엠베서더 아닌 회원은 그대로 켜짐', async () => {
  const s = setup({ now: NOW, card: SUB_LIVE, ents: ENTS, ambs: [AMB] });
  for (const body of [{ plan: 'munchkin', months: 1, start: 'pay' }, { plan: 'munchkin', months: 1, start: 'key' }, { plan: 'bundle', months: 12, start: 'pay' }]) {
    const r = await s.call('mDj', 'sub-start', { ...body, ...AGREE });
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.deepEqual(r.body, { ok: false, error: AMB_NO }, JSON.stringify(body));
  }
  assert.equal(s.T.bj_subs.length, 0, '구독 줄을 만들지 않음');
  assert.equal(s.T.bj_orders.length, 0, '첫 회차 신청을 만들지 않음');
  assert.equal(s.net.calls.length, 0, '포트원을 부르지 않음');
  // 엠베서더가 아닌 회원(같은 설정)은 그대로 켜짐(카드 등록 창 값이 옴)
  const other = ok(await s.call('mEtc', 'sub-start', { plan: 'munchkin', months: 1, start: 'key', ...AGREE }));
  assert.equal(other.sub.state, 'ready');
  assert.ok(other.issue?.issueId);
  assert.equal(s.T.bj_subs.length, 1);
});

test('엠베서더 info: card.sub show·canPay 거짓·채널 키 빈 글(켜는 단추 없음) · 엠베서더 아닌 회원은 show·canPay 참', async () => {
  const s = setup({ now: NOW, card: SUB_LIVE, ents: ENTS, ambs: [AMB] });
  const amb = ok(await s.call('mDj', 'info'));
  assert.equal(amb.ambassador, true);
  assert.equal(amb.card.sub.show, false);
  assert.equal(amb.card.sub.canPay, false);
  assert.equal(amb.card.sub.channelKey, '');
  assert.equal(amb.card.sub.agreeVer, 'sub-1');
  assert.equal(amb.card.canPay, true, '카드 1회 결제 칸은 그대로(엠베서더 화면이 신청 칸 대신 안내를 보임)');
  const dj = ok(await s.call('mEtc', 'info'));
  assert.equal(dj.ambassador, false);
  assert.equal(dj.card.sub.show, true);
  assert.equal(dj.card.sub.canPay, true);
});

test('엠베서더 sub-card(켜 둔 구독의 카드 바꾸기): 400 · 새 등록 번호를 만들지 않음 · [끄기]는 그대로 됨', async () => {
  const { s } = await prep([['samb00000001', 'mDj', { next_at: NOW + 10 * DAY }]]);
  const before = subOf(s, 'samb00000001').issue_id;
  const r = await s.call('mDj', 'sub-card', { id: 'samb00000001' });
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { ok: false, error: AMB_NO });
  assert.equal(subOf(s, 'samb00000001').issue_id, before);
  const off = ok(await s.call('mDj', 'sub-cancel', { id: 'samb00000001' }));
  assert.equal(off.sub.state, 'canceled');
});

test('renew-run: 엠베서더 구독은 결제 API 0번·canceled(남은 기간·시도 수·회차 그대로)·카드 등록 지움·알림 한 번 · 엠베서더 아닌 구독은 같은 차례에 그대로 결제 · 다음 차례엔 아무것도 안 함', async () => {
  const { s, keys } = await prep([['samb00000001', 'mDj'], ['snorm0000001', 'mEtc']]);
  assert.deepEqual(ok(await s.renew()), { ...ZERO, charged: 1, stopped: 1 });
  // 엠베서더: 결제 없음
  const a = subOf(s, 'samb00000001');
  assert.equal(subOrders(s, 'samb00000001').length, 0, '회차 신청을 만들지 않음');
  assert.equal(a.state, 'canceled');
  assert.equal(a.canceled, NOW);
  assert.equal(a.next_at, null);
  assert.equal(a.tries, 0, '시도 수는 늘리지 않음');
  assert.equal(a.cycle, 1);
  assert.equal(a.last_error, 'amb', '까닭 amb — 화면 "엠베서더라서 자동 갱신을 껐어요"(고침 라운드 1 Minor 3)');
  assert.equal(a.lock_at, null, '잠금은 풂');
  assert.equal(a.key_gone, true);
  assert.equal(a.billing_key, null);
  assert.equal(s.T.bj_entitlements.find((e) => e.member === 'mDj').until, END, '남은 기간 그대로');
  const del = deletes(s);
  assert.equal(del.length, 1, '포트원 카드 등록 지우기 한 번(그 키를 쥔 다른 구독 없음)');
  assert.ok(del[0].url.endsWith('/billing-keys/' + encodeURIComponent(keys[0].billingKey)));
  assert.equal(s.net.keys[keys[0].billingKey].status, 'DELETED');
  assert.equal(ambOff(s).length, 1, '운영자 알림 한 번');
  assert.ok(ambOff(s)[0].includes('밤톨'), ambOff(s)[0]);
  // 엠베서더 아님: 그대로 결제
  const p = posts(s);
  assert.equal(p.length, 1, '결제 API 는 엠베서더 아닌 구독 하나만');
  assert.equal(p[0].body.billingKey, keys[1].billingKey);
  const o = subOrders(s, 'snorm0000001');
  assert.equal(o.length, 1);
  assert.equal(o[0].state, 'paid');
  assert.equal(o[0].member, 'mEtc');
  assert.equal(subOf(s, 'snorm0000001').cycle, 2);
  assert.equal(subOf(s, 'snorm0000001').state, 'active');
  // 다음 차례(10분 뒤): 엠베서더 구독은 이미 꺼짐 — 결제·지우기·알림 더 없음
  s.setNow(NOW + 10 * 60000);
  assert.deepEqual(ok(await s.renew()), ZERO);
  assert.equal(posts(s).length, 1);
  assert.equal(deletes(s).length, 1);
  assert.equal(ambOff(s).length, 1);
  // 빌링키는 답·알림·기록 어디에도 없음
  const all = JSON.stringify([s.bodies, s.net.hooks, s.logs]);
  for (const k of keys) assert.ok(!all.includes(k.billingKey));
});

test('renew-run: 엠베서더 구독이라도 결제할 차례(next_at)가 아니면 건드리지 않음 · 엠베서더를 풀면 보통처럼 결제', async () => {
  const { s } = await prep([['samb00000001', 'mDj', { next_at: NOW + DAY }]]);
  assert.deepEqual(ok(await s.renew()), ZERO);
  assert.equal(subOf(s, 'samb00000001').state, 'active');
  assert.equal(s.net.calls.length, 0);
  // 엠베서더를 풀고(줄 지움) 차례가 오면 보통 구독처럼 결제
  s.T.bj_ambassadors.length = 0;
  s.setNow(NOW + DAY);
  s.T.bj_entitlements.find((e) => e.member === 'mDj').until = END + DAY;
  assert.deepEqual(ok(await s.renew()), { ...ZERO, charged: 1 });
  assert.equal(posts(s).length, 1);
  assert.equal(subOf(s, 'samb00000001').cycle, 2);
  assert.equal(ambOff(s).length, 0);
});

// ── 고침 라운드 1(검토 7 Minor 1·2·3) ──
test('sub-key: 켜기 시작(결제와 함께)한 뒤 엠베서더가 되면 처음 등록은 결제 없이 400 · 구독 canceled(까닭 amb)·첫 신청 정리·키 지움 · info 에 까닭 amb', async () => {
  const s = setup({ now: NOW, card: SUB_LIVE, ents: ENTS, ambs: [] });
  const st = ok(await s.call('mDj', 'sub-start', { plan: 'munchkin', months: 1, start: 'pay', ...AGREE }));
  s.T.bj_ambassadors.push(AMB);   // 카드 등록 창에 가 있는 사이 운영자가 엠베서더를 줌
  const k = billingKey({ billingKey: 'billing-key-late-amb', issueId: st.issue.issueId, customer: { id: 'mDj', name: { full: PAYER.name }, phoneNumber: PAYER.phone, email: PAYER.email } });
  s.net.keys[k.billingKey] = k;
  const r = await s.call('mDj', 'sub-key', { id: st.sub.id, billingKey: k.billingKey });
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { ok: false, error: AMB_NO });
  assert.equal(posts(s).length, 0, '결제 API 를 부르지 않음');
  const sub = subOf(s, st.sub.id);
  assert.equal(sub.state, 'canceled');
  assert.equal(sub.last_error, 'amb');
  assert.equal(sub.key_gone, true, '키를 붙이지 않음');
  assert.equal(sub.billing_key, null);
  assert.equal(sub.lock_at, null, '잠금은 풂');
  const first = subOrders(s, st.sub.id);
  assert.equal(first.length, 1);
  assert.equal(first[0].state, 'canceled');
  assert.equal(first[0].pay_channel, 'NONE');
  assert.equal(deletes(s).length, 1, '아무도 안 쥔 새 키는 포트원에서 지움');
  assert.equal(s.net.keys[k.billingKey].status, 'DELETED');
  assert.equal(s.T.bj_entitlements.find((e) => e.member === 'mDj').until, END, '기간 그대로');
  const info = ok(await s.call('mDj', 'info'));
  assert.equal(info.subs[0].state, 'canceled');
  assert.equal(info.subs[0].lastError, 'amb');
  // 엠베서더가 아닌 회원의 같은 길은 그대로 결제(첫 회차 1번)
  const t = setup({ now: NOW, card: SUB_LIVE, ents: ENTS, ambs: [] });
  const st2 = ok(await t.call('mEtc', 'sub-start', { plan: 'munchkin', months: 1, start: 'pay', ...AGREE }));
  const k2 = billingKey({ billingKey: 'billing-key-not-amb', issueId: st2.issue.issueId, customer: { id: 'mEtc', name: { full: PAYER.name }, phoneNumber: PAYER.phone, email: PAYER.email } });
  t.net.keys[k2.billingKey] = k2;
  const r2 = ok(await t.call('mEtc', 'sub-key', { id: st2.sub.id, billingKey: k2.billingKey }));
  assert.equal(r2.sub.state, 'active');
  assert.equal(posts(t).length, 1);
});

test('munchkin-pass: 엠베서더에게는 renew 를 싣지 않음(켜 둔 구독이 있어도 null) · 엠베서더 아닌 회원은 renew {on:true}', async () => {
  const { s } = await prep([['samb00000001', 'mDj', { next_at: NOW + 10 * DAY }], ['snorm0000001', 'mEtc', { next_at: NOW + 10 * DAY }]]);
  const amb = ok(await s.call('mDj', 'munchkin-pass'));
  assert.equal(amb.ambassador, true);
  assert.equal(amb.renew, null);
  assert.equal(amb.active, true);
  const dj = ok(await s.call('mEtc', 'munchkin-pass'));
  assert.equal(dj.ambassador, undefined);
  assert.equal(dj.renew.on, true);
  assert.equal(dj.renew.amount, 3000);
});

test('info: 예약 작업이 엠베서더라 끈 구독은 subs[0] state canceled · lastError amb(화면이 한 줄로 알림)', async () => {
  const { s } = await prep([['samb00000001', 'mDj']]);
  assert.deepEqual(ok(await s.renew()), { ...ZERO, stopped: 1 });
  const info = ok(await s.call('mDj', 'info'));
  assert.equal(info.subs[0].state, 'canceled');
  assert.equal(info.subs[0].lastError, 'amb');
});
