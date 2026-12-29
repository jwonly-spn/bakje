// 정기결제 1개월만(2026-12-09 KG이니시스 검수 "정기결제는 월 단위만") + 결제 방법 세 갈래(2026-12-11 KG 카드 심사 — "1개월 일반결제와 정기결제를 따로")
//  — 추억앨범 화면(docs/app.js) 글 검사: node --test tests/sub-monthly-ui.test.mjs
//  이용권 신청 칸: [1개월 이용권 · 1회 결제] [1개월 정기결제 · 매월 자동결제] [1년 이용권 · 1회 결제] 를 따로 고름(먼치킨.com album.js 와 같은 글)
//  1회 결제 칸(payArea)엔 정기결제 체크 상자가 없음 · 정기결제 칸(subPayArea)은 카드만 · (필수) 동의 체크 뒤에만 [카드 등록하고 정기결제 시작]
//  정기결제 켜기 창: 기간 고르기 없음 · months 1 고정 · 같은 (필수) 동의 체크 · 동의 글에 1년(360일) 갈래 없음
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = fs.readFileSync(path.join(ROOT, 'docs', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const fnBody = (start, end) => { const a = app.indexOf(start); assert.ok(a >= 0, start + ' 이 없어요'); const b = app.indexOf(end, a + start.length); return app.slice(a, b > a ? b : undefined); };

test('결제 방법 세 갈래: 1개월 이용권(1회 결제) · 1개월 정기결제(매월 자동결제) · 1년 이용권(1회 결제) — 고른 갈래마다 안내 한 줄', () => {
  assert.ok(app.includes("const WAYS = [['once', '1개월 이용권', '1회 결제'], ['sub', '1개월 정기결제', '매월 자동결제'], ['year', '1년 이용권', '1회 결제']];"));
  const plan = fnBody('async function paintPlan(', '\nasync function ');
  assert.match(plan, /const way = pick\.months === 12 \? 'year' : pick\.sub \? 'sub' : 'once';/);
  assert.match(plan, /again\(\{ \.\.\.pick, months: v === 'year' \? 12 : 1, sub: v === 'sub' \}\)/);
  // 결제 방법을 바꾸면 (필수) 동의 체크는 꺼짐(2026-12-11 검토 E)
  assert.match(plan, /\(v\) => \{ if \(v !== way\) SUB\.agree = false; again\(/);
  assert.match(plan, /ways\.setAttribute\('aria-label', '결제 방법'\);/);
  assert.match(plan, /lines: WAY_NOTE\[way\]/);
  assert.ok(!plan.includes("seg([[1, '1개월'], [12, '1년']]"), '옛 [1개월 | 1년] 고르기가 남아 있어요');
  // 정기결제를 고르면 정기결제 칸, 아니면 1회 결제 칸
  assert.match(plan, /\.\.\.\(subWay \? subPayArea\('pick', body, \{ info, disabled: !usable\(pick\.plan\), amount, pick \}\)\s+: payArea\('pick', body, \{ info, again, disabled: !usable\(pick\.plan\) \}\)\)/);
  // 금액 줄: 정기결제면 "3,000원 · 매월 자동결제 (첫 달은 오늘 결제)"(2026-12-11 검토 A)
  assert.match(plan, /h\('p', \{ class: 'plan-amount' \}, wonText\(amount\), subWay \? h\('span', \{ class: 'plan-amount-how', text: ' · 매월 자동결제 \(첫 달은 오늘 결제\)' \}\) : null\)/);
  // 1년은 정기결제 없음(서버 SUB_MONTHS [1] — SUB_YEAR_NO 와 같은 뜻) · 1년 안내 글
  assert.match(plan, /if \(pick\.months !== 1\) pick = \{ \.\.\.pick, sub: false \};/);
  assert.match(app, /year: '1년 이용권은 한 번만 결제하는 1회 결제예요\. 1년\(12개월\) 동안 쓰고, 자동으로 연장되거나 다시 결제되지 않아요\.'/);
  assert.match(fs.readFileSync(path.join(ROOT, 'supabase', 'functions', 'bakje-billing', 'index.ts'), 'utf8'), /const SUB_MONTHS = \[1\];/);
});

test('1회 결제 칸(payArea): 정기결제 체크 상자 없음 · 카드 1회 결제와 계좌이체만', () => {
  const pay = fnBody('function payArea(', '\nasync function paintPlan(');
  assert.ok(!pay.includes('subChoice') && !pay.includes('subWithCard') && !pay.includes("type: 'checkbox'"), '1회 결제 칸에 정기결제 길이 남아 있어요');
  assert.match(pay, /payWithCard\(body, st, payer, again\)/);
  assert.match(pay, /bankBtn\('계좌이체로 신청', 'btn block'\)/);
  assert.ok(!app.includes('function subChoice('), '옛 subChoice 가 남아 있어요');
  assert.ok(!app.includes('SUB_YEAR_NOTE'), '옛 SUB_YEAR_NOTE 가 남아 있어요');
});

test('정기결제 칸(subPayArea): 카드만 · (필수) 동의 체크 뒤에만 [카드 등록하고 정기결제 시작] · 엠베서더·이미 정기결제 중·닫힘 안내', () => {
  const sub = fnBody('function subPayArea(', '\n// ');
  assert.ok(app.includes("const SUB_AGREE_TEXT = '결제 금액, 결제 주기, 해지 방법을 확인했으며 매월 자동결제에 동의합니다.';"));
  assert.ok(app.includes("const SUB_CLOSED = '정기결제는 KG이니시스 카드 심사가 끝나면 열려요.';"));
  assert.match(sub, /if \(info\.ambassador === true\) return \[h\('p', \{ class: 'notice', lines: '엠베서더는 무료라 정기결제가 필요 없어요\.' \}\)\];/);
  assert.match(sub, /if \(subNow\(info\)\) return \[h\('p', \{ class: 'notice', lines: '정기결제 중이에요\. 내 정보에서 끌 수 있어요\.' \}\)\];/);
  assert.match(sub, /const btnText = `카드 등록하고 \$\{wonText\(amount\)\} 결제 · 정기결제 시작`;/);
  assert.match(sub, /if \(!subCanPay\(info\)\) return \[\s+h\('button', \{ class: 'btn block', type: 'button', text: btnText, disabled: true/);
  assert.match(sub, /h\('button', \{ class: 'btn primary block', type: 'button', text: btnText, disabled: true,/);
  assert.match(sub, /lines: SUB_CLOSED/);
  // 계좌이체 단추 없음 · 카드만 안내
  assert.ok(!sub.includes('bankBtn') && !sub.includes("billCall('order'"), '정기결제 칸에 계좌이체가 있어요');
  assert.match(sub, /정기결제는 카드로만 해요\. 계좌이체는 1회 결제\(1개월 이용권·1년 이용권\)에서 할 수 있어요\./);
  // 동의: 체크 + 서버 동의 글을 받은 뒤에만 눌림 · 누를 때도 다시 봄 · 서버엔 agree·agreeVer(subWithCard) · months 1
  assert.match(sub, /const agree = subAgreeBox\(`sub-agree-\$\{key\}`, tid, qKey\);/);
  assert.match(sub, /btn\.disabled = disabled \|\| !SUB\.agree \|\| !SUB\.q\[qKey\]\?\.amount;/);
  assert.match(sub, /if \(!SUB\.agree\) \{ agree\.box\.focus\(\); throw Error\('정기결제에 동의해 주세요\.'\); \}/);
  assert.match(sub, /await subWithCard\(\{ \.\.\.body, months: 1 \}, st, payer, pick\);/);
  assert.match(sub, /const qBody = \{ plan: body\.plan, months: 1,/);
  assert.match(sub, /const payer = payerBox\(key, st, true\);/);
  // 동의 체크는 (필수) 표시 · 이용권·기간·앨범(qKey)이 바뀌면 다시 꺼짐
  const box = fnBody('function subAgreeBox(', '\n}');
  assert.match(box, /if \(SUB\.agreeKey !== qKey\) \{ SUB\.agree = false; SUB\.agreeKey = qKey; \}/);
  assert.match(box, /'aria-required': 'true'/);
  assert.match(box, /SUB_AGREE_TEXT \+ ' ', h\('em', \{ text: '\(필수\)' \}\)/);
  // 이용권 창 "확인할 곳" 으로 갈 때 새 동의 체크로
  assert.ok(app.includes("(f === 'check' && box.querySelector('#sub-agree-pick'))"));
});

test('정기결제 켜기 창: 기간 고르기 없음 · months 1 고정 · (필수) 동의 체크 · 동의 글에 1년(360일) 없음', () => {
  const renew = fnBody("'renew-on'(x) {", '\n  },\n');
  assert.match(renew, /const months = 1;/);
  assert.ok(!renew.includes("seg('기간'"), '정기결제 켜기 창에 기간 고르기가 남아 있어요');
  assert.match(renew, /title: '정기결제 켜기'/);
  assert.match(renew, /const agree = subAgreeBox\('sub-agree-r', 'renew-terms', qKey\);/);
  assert.match(renew, /btn\.disabled = !q\?\.amount \|\| !SUB\.agree;/);
  assert.match(renew, /if \(!SUB\.agree\) \{ agree\.box\.focus\(\); throw Error\('정기결제에 동의해 주세요\.'\); \}/);
  assert.ok(!app.includes('1년(360일)마다'), '동의 글에 1년(360일) 갈래가 남아 있어요');
  assert.match(app, /'을 1개월마다 저절로 결제해요\.'/);
});

test('화면 이름은 "정기결제"(옛 "자동 갱신" 글 없음 — 코드·서버 이름은 그대로) · 끄는 단추 [정기결제 끄기]', () => {
  const code = app.split('\n').map((l) => { const c = l.indexOf('//'); return c >= 0 ? l.slice(0, c) : l; }).join('\n');
  assert.ok(!code.includes('자동 갱신'), '화면 글에 "자동 갱신" 이 남아 있어요');
  for (const t of ["text: '정기결제 끄기'", "text: '정기결제 켜기'", "text: '정기결제' })", "'정기결제를 끌까요? 남은 기간은 그대로 써요.'", '내 정보 › 이용권 › [정기결제 끄기]로 언제든 끌 수 있고']) assert.ok(app.includes(t), t);
  // 동의 글 판은 그대로(뜻이 같은 글 — 서버 SUB_AGREE_VER 와 같아야 함)
  assert.match(app, /const SUB_AGREE_VER = 'sub-3';/);
  assert.match(fs.readFileSync(path.join(ROOT, 'supabase', 'functions', 'bakje-billing', 'index.ts'), 'utf8'), /const SUB_AGREE_VER = 'sub-3';/);
});

test('동의 글 판 sub-2(2026-12-11 검토 A): 결제하며 시작(pay) → 첫 달 지금 바로 결제 · 이용 기간 · 그 뒤 매월 자동 결제 / 켜기만(key) → 지금은 결제하지 않아요', () => {
  const c = fnBody('function subConsent(', '\n}\n');
  assert.match(c, /if \(q\.start === 'pay'\) return/);
  assert.match(c, /'카드를 등록하면 첫 달 ', h\('b', \{ text: wonText\(q\.amount\) \}\), '이 지금 바로 결제돼요\.'/);
  assert.match(c, /'이용 기간: ', h\('b', \{ text: subPeriodText\(q, BILL\.info\?\.ents\) \}\)/);
  assert.match(c, /'그 뒤로는 이용 기간이 끝나기 3일 전에 이 카드로 ', h\('b', \{ text: wonText\(q\.amount\) \}\), '을 1개월마다 자동 결제해요\.'/);
  assert.match(c, /h\('li', \{ text: '지금은 결제하지 않아요\.' \}\)/);
  // key 인데 다음 결제가 1시간 안(이용 기간 3일 안 — 서버가 "지금"으로 잡음)이면 "곧바로(10분 안에) 결제돼요"(재검토 중간 1)
  assert.match(c, /const payNow = q\.nextAt - serverNow\(\) < 3600000;/);
  assert.match(c, /payNow \? h\('li', null, '카드를 등록하면 곧바로\(10분 안에\) ', h\('b', \{ text: wonText\(q\.amount\) \}\), '이 결제돼요\.'\) : h\('li', \{ text: '지금은 결제하지 않아요\.' \}\)/);
  // sub-quote 답의 end·start·plan 을 담음
  assert.match(app, /SUB\.q\[k\] = \{ amount: r\.amount, nextAt: r\.nextAt, end: r\.end, from: r\.from, soon: r\.soon === true, start: body\.start, plan: body\.plan \};/);
  // 이용 기간 셈: 서버 quoteEnd(제품마다 지금·끝·1/1 중 늦은 날부터 달력 한 달) 와 같게 — 지어낸 값으로 돌려 봄
  const src = fnBody('const SUB_PRODUCTS = ', '\n// ') .split('\n').filter((l) => !l.startsWith('//')).join('\n');
  const monthDay = (ms, year = false) => { const d = new Date(Number(ms) + 9 * 3600000); return `${year ? d.getUTCFullYear() + '년 ' : ''}${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`; };
  const periodOf = new Function('DAY', 'monthDay', src + '\nreturn subPeriodText;')(86400000, monthDay);
  const DAY = 86400000, JAN1 = Date.parse('2027-01-01T00:00:00+09:00');
  // 12월에 시작(기간 없음) → 1/1 ~ 1/31
  assert.equal(periodOf({ plan: 'munchkin', from: JAN1, end: JAN1 + 31 * DAY }, {}), '2027년 1월 1일 ~ 1월 31일');
  // 이미 2/10 까지 쓰는 중 → 2/10 ~ 3/9
  const feb10 = Date.parse('2027-02-10T00:00:00+09:00');
  assert.equal(periodOf({ plan: 'munchkin', from: feb10, end: feb10 + 28 * DAY }, { munchkin: feb10 }), '2027년 2월 10일 ~ 3월 9일');
  // 첫날을 안 주는 옛 서버 → 끝날만
  assert.equal(periodOf({ plan: 'munchkin', end: feb10 + 28 * DAY }, { munchkin: feb10 }), '~ 2027년 3월 9일까지');
  // 묶음(PRO) — 먼치킨은 2/10 까지, 추억앨범은 없음 → 시작이 제품마다 달라 끝날만
  assert.equal(periodOf({ plan: 'bundle', from: JAN1, end: JAN1 + 31 * DAY }, { munchkin: feb10 }), '~ 2027년 1월 31일까지');
  // 해를 넘기면 끝날에도 해
  const dec20 = Date.parse('2027-12-20T00:00:00+09:00');
  assert.equal(periodOf({ plan: 'album', from: dec20, end: dec20 + 31 * DAY }, { album: dec20 }), '2027년 12월 20일 ~ 2028년 1월 19일');
});
