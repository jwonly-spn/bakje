// 약관·방침에 카드 자동 갱신(정기결제 v7 — 기획/정기결제-20261123 과제 8): node --test tests/terms-renew.test.mjs
// 글에 쓰는 숫자는 설계안·서버(bakje-billing v7) 것만: 끝나기 3일 전 그날 오전 10시 · 안 되면 다음 날 오전 10시, 3번 · 결제 7일 전 알림 · 1년 = 360일 · 값을 올리면 30일 전 알림
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const terms = read('docs', 'terms.html'), privacy = read('docs', 'privacy.html');
// 태그를 뺀 글(문장 찾기용)
const plain = (html) => html.replace(/<br>/g, '\n').replace(/<[^>]+>/g, '');
const T = plain(terms), P = plain(privacy);
// 그 글이 든 <li>·<tr> 한 덩어리
const itemOf = (html, tag, needle) => [...html.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>[\\s\\S]*?</${tag}>`, 'g'))].map((m) => m[0]).find((x) => x.includes(needle)) || '';

test('약관: 옛 "저절로 다시 결제되지 않아요" · "신청할 때마다 한 번씩만" 은 없다', () => {
  assert.ok(!terms.includes('이용권은 저절로 다시 결제되지 않아요'));
  assert.ok(!terms.includes('카드도 신청할 때마다 한 번씩만'));
});

test('약관: 자동 갱신 — 고른 분만 · 3일 전 오전 10시 · 다음 날 다시 3번 · 7일 전 알림(띠) · 빌링키 · 언제든 끄기 · 30일 전', () => {
  for (const s of ['자동 갱신', '빌링키', '3일 전', '7일 전', '언제든', '30일 전']) assert.ok(T.includes(s), s);
  assert.match(T, /직접 켠 분만/);
  assert.match(T, /끝나기 3일 전, 그날 오전 10시/);
  assert.match(T, /다음 날 오전 10시에 다시/);
  assert.match(T, /모두 3번/);
  // 자동 갱신은 1개월만(2026-12-09 KG이니시스 검수 "정기결제는 월 단위만") — 1년 이용권은 한 번만 결제
  assert.match(T, /1개월 = 30일/);
  assert.ok(!T.includes('1년 = 360일'), '자동 갱신 1년 줄이 남아 있어요');
  assert.match(itemOf(terms, 'li', '직접 켠 분만'), /카드로 결제하는 1개월 이용권\(/);
  assert.match(T, /1년 이용권은 자동 갱신 없이 한 번만 결제해요/);
  // 결제 7일 전 알림은 사이트·먼치킨 프로그램 띠로만(메일은 과제 15 뒤에 더함)
  const notice = itemOf(terms, 'li', '7일 전');
  assert.match(notice, /사이트와 먼치킨 프로그램의 알림 띠/);
  assert.ok(!/메일/.test(notice), '7일 전 알림에 메일이 들어 있어요');
  // 첫 결제까지 7일이 안 남았을 때 켜면 7일 전 알림은 못 함 → 켜는 화면에서 날짜·금액(서버 sub-quote nextAt·amount·soon) — 고침 1 Important 1
  assert.match(notice, /결제할 날까지 7일이 안 남았으면, 켜는 화면에서 결제할 날과 금액을 바로 보여 드려요/);
  // 계좌이체로 산 분도 카드로 켤 수 있음 — "계좌이체는 자동 갱신이 없어요" 처럼 못 켠다고 읽히지 않게(고침 1)
  assert.ok(!terms.includes('계좌이체는 자동 갱신이 없어요'));
  assert.match(T, /계좌이체로는 자동 결제를 할 수 없어요/);
  // 카드를 바꾼 그 자리 결제도 3번에 셈(높임 명령 "세요" 없이 — 고침 1)
  assert.match(T, /이 결제도 3번에 들어가요/);
  assert.ok(!terms.includes('3번 안에 세요'));
  // 빌링키 = 결제 회사가 만든 결제용 번호(카드 번호 아님) · 카드 번호 대신 암호화 보관(빌링키 하나만 둔다고 읽히지 않게 — 고침 1) · 카드 번호는 받지 않음
  const key = itemOf(terms, 'li', '빌링키)를 암호화');
  assert.match(key, /카드 번호 대신 결제 회사\(포트원\)가 만든 결제용 번호\(빌링키\)를 암호화해서 보관해요/);
  assert.ok(!terms.includes('빌링키)만'));
  assert.match(key, /카드 번호가 아니/);
  assert.match(key, /먼치킨은 받지 않아요/);
  // 끄기: 내 정보 › 이용권 · 언제든 · 남은 기간 그대로 · 결제 회사에서도 지움
  const off = itemOf(terms, 'li', '끌 수 있어요');
  assert.match(off, /언제든 내 정보 › 이용권에서 끌 수 있어요/);
  assert.match(off, /그대로 써요/);
  assert.match(off, /결제 회사\(포트원\)에서 모두 지워요/);
  // 값: 올려도 켠 때 값 · 올려야 하면 30일 전 알림·동의 · 동의 안 하면 멈춤
  const price = itemOf(terms, 'li', '30일 전');
  assert.match(price, /켤 때 값으로 결제해요/);
  assert.match(price, /동의하지 않으면 자동 갱신이 멈춰요/);
});

test('약관: 카드 결제 줄에 자동 갱신 한 줄', () => {
  assert.match(itemOf(terms, 'li', '카드 결제는 결제 대행 회사'), /자동 갱신/);
});

test('약관: 환불 — 자동 결제된 회차도 같은 규칙(시작 전 전액 · 시작하고 3일 안 전액 · 그 뒤 같은 계산)', () => {
  // 기간 시작 뜻이 위 줄(카드는 결제한 날)과 달라 "그대로" 가 아니라 "이렇게 적용" · 3일 전부터(고침 1)
  const r = itemOf(terms, 'li', '자동 갱신으로 결제된 회차에는');
  assert.ok(r, '환불 칸에 자동 갱신 회차 줄이 없어요');
  assert.match(r, /위 규칙을 이렇게 적용해요/);
  assert.match(r, /끝나기 3일 전부터 미리 되고/);
  assert.ok(!r.includes('위 규칙 그대로'));
  assert.match(r, /시작되기 전까지는 언제든 취소하고 낸 돈을 모두 돌려받을 수 있어요/);
  assert.match(r, /3일 안에도 모두/);
  // 지금 환불 글은 그대로
  for (const s of ['3일 안에는 철회(취소)하고 낸 돈을 모두 돌려받을 수 있어요.', '낸 돈 × 남은 날 ÷ 전체 날', '3영업일 안에']) assert.ok(terms.includes(s), s);
  // 앞 커밋(ea18fda)의 송출 무료 덤 글도 그대로 — main(11/28 f9f632a)이 '유용한 도구' 전체로 넓힘(2026-12-07 합침)
  assert.ok(terms.includes('유용한 도구(먼치킨 송출·SoundDeck 등 — 먼치킨.com/tools 에 안내)는 먼치킨 이용권에 함께 드리는 무료 덤이에요.'));
});

test('방침: "자동 갱신을 켤 때" 줄 · 이름·휴대폰·이메일은 넘기기만 · 35줄 "먼치킨 서버에는 저장하지 않아요" 그대로', () => {
  const row = itemOf(privacy, 'tr', '자동 갱신을 켤 때');
  assert.ok(row, '"자동 갱신을 켤 때" 줄이 없어요');
  for (const s of ['빌링키', '암호화', '가려진 끝 4자리', '다음 결제일', '회차', '결제가 안 된 횟수']) assert.ok(row.includes(s), s);
  assert.match(row, /먼치킨 서버가 결제 회사로 넘기기만 하고 저장하지 않아요/);
  assert.ok(privacy.includes('먼치킨 서버에는 저장하지 않아요'));
  assert.match(itemOf(privacy, 'tr', '카드로 결제할 때'), /먼치킨 서버에는 저장하지 않아요/);
});

test('방침: 보관 — 끄거나 멈추거나 탈퇴하면 빌링키를 지움 · 포트원 정기결제 · 쓰는 곳', () => {
  const keep = itemOf(privacy, 'li', '빌링키');
  assert.match(keep, /끄거나, 자동 갱신이 멈추거나, 탈퇴하면/);
  assert.match(keep, /지워요/);
  // main(11/25 본인인증 줄)이 '카드 결제창·본인인증 창 연결과 결과 확인'으로 바꿈 — 2026-12-07 합침
  assert.match(itemOf(privacy, 'tr', '포트원(코리아포트원'), /카드 결제창·본인인증 창 연결과 결과 확인, 정기결제\(빌링키 보관·결제\)/);
  assert.match(P, /자동 갱신을 켠 분의 다음 결제/);
});
