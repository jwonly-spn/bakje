// 추억앨범 사이트 편지함(2026-12-09) 화면 시험: node --test tests/bakje-letter-site.test.mjs
// docs/app.js 는 브라우저 모듈이라 글자로 읽어 약속(주소·함수·안내 글)만 본다(bakje-social-marks.test.mjs 꼴).
// 기준: 기획/추억앨범편지함-20261209/계획.md Task 5·6.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const app = read('docs', 'app.js'), css = read('docs', 'styles.css'), html = read('docs', 'index.html'), deploy = read('tools', 'deploy.cjs');

test('청취자: 편지함 상태는 함수가 아니라 rpc(bj_letters_box)로 — 머리말 없이 GET', () => {
  assert.ok(app.includes("const LETTER = '../bakje-letter/';"));
  assert.ok(app.includes('/rest/v1/rpc/bj_letters_box?'));
  assert.match(app, /async function letterBoxInfo\(\)/);
  assert.match(app, /p_album: ALBUM, apikey: KEY/);
});

test('청취자: 편지 쓰기 창 — 이름 셋·글 300자·사진 1장(2048·0.88)·편지지 색 · 보내기 = start → PUT → finish', () => {
  assert.match(app, /async function openLetterComposer\(\)/);
  for (const s of ["'먼치킨 닉네임'", "'익명'", "'직접 쓰기'", 'LETTER_TEXT_MAX = 300', 'LETTER_NAME_MAX = 20', 'shrink(img, 2048, 0.88)',
    "call(LETTER + 'start'", "call(LETTER + 'finish'", "'bakje-letters'", 'vid: S.vid']) assert.ok(app.includes(s), s);
  assert.ok(app.includes("class: 'letter-send"), '편지 보내기 단추');
  assert.ok(app.includes("text: '편지 보내기'"));
});

test('청취자: 주소에 ?letter 가 있으면 열리자마자 쓰기 창 · 로그인한 사람만이면 로그인 뒤 다시 쓰기 창', () => {
  assert.ok(app.includes("param('letter') !== null"));
  assert.ok(app.includes("urlWith({ letter: null })"));
  assert.ok(app.includes("ss.set('bj_letter_next'"));
  assert.ok(app.includes("openAccount('login')"));
  assert.match(app, /function afterLogin\(message\) \{[\s\S]{0,400}letterAfterLogin\(\)/);
});

test('청취자 안내 글: 보냄·사진 못 엶·못 보냄 — 문장마다 줄(lines)', () => {
  assert.ok(app.includes("const LETTER_SENT = '방송 중에 DJ가 배경으로 띄울 수도 있어요. 보낸 편지는 방송이 끝나면 저절로 지워져요.';"));
  assert.ok(app.includes("h('h3', { text: '편지를 보냈어요' })"));
  assert.ok(app.includes("const LETTER_BAD_PHOTO = '이 사진은 열 수 없어요. 다른 사진을 골라 주세요.';"));
  assert.ok(app.includes("const LETTER_NOT_SENT = '보내지 못했어요. 다시 보내 주세요.';"));
  assert.ok(app.includes('lines: LETTER_SENT'));
  assert.match(app, /function letterSay\(el, message, bad = false\) \{ el\.replaceChildren\(h\('span', \{ lines: message \}\)\)/);
  assert.ok(app.includes('letterSay(status, LETTER_BAD_PHOTO, true)'));
  assert.ok(app.includes('letterSay(status, LETTER_NOT_SENT, true)'));
});

test('모양·주소: letter-draw.js 가 app.js 보다 먼저 · 배포가 해시를 붙임 · 파일이 있음 · 쓰기 창 모양', () => {
  const a = html.indexOf('src="letter-draw.js?v='), b = html.indexOf('src="app.js?v=');
  assert.ok(a > 0 && b > a, 'index.html 에 letter-draw.js?v= 가 app.js 앞에 있어야 해요');
  assert.ok(deploy.includes("hash8('letter-draw.js')"));
  assert.ok(deploy.includes("'docs/letter-draw.js'"));
  assert.ok(fs.existsSync(path.join(ROOT, 'docs', 'letter-draw.js')));
  for (const s of ['.letter-send', '.letter-composer', '.letter-sent', '.letter-photo']) assert.ok(css.includes(s), s);
});

// ── DJ 편지함(Task 6) ──
test('DJ: 편지함 목록·크게 보기 — 주인(DJ 계정)만 · 이름 표시 셋 · 남은 날 · 지워진 편지', () => {
  assert.match(app, /function openLetterBox\(\)/);
  assert.ok(app.includes("letterCall('list')"));
  assert.ok(app.includes("'직접 쓴 이름'"));
  assert.ok(app.includes("'방송이 끝나면 지워져요'"));
  assert.ok(!app.includes('일 뒤 지워져요'));
  assert.ok(app.includes("const LETTER_GONE = '이미 지워진 편지예요.';"));
  assert.match(app, /e\.status === 404\) \{ toast\(LETTER_GONE, true\)/);
  assert.ok(app.includes("letterCall('mark', { id: l.id, state: 'read' })"));
  assert.ok(app.includes("'편지함이 가득 찼어요."));
  assert.ok(app.includes('LetterDraw.when(l.at)'));
});

test('DJ: [사진 저장] — 그림을 그려 휴대폰은 공유(사진 저장), PC 는 내려받기 · 끝나면 used', () => {
  assert.match(app, /async function saveLetterImages\(l\)/);
  for (const s of ['LetterDraw.draw(', 'LetterDraw.toJpeg(', 'createImageBitmap(', "pen: '\"Nanum Pen Script\"'", "body: '\"Pretendard Variable\"'",
    'navigator.canShare?.({ files })', 'navigator.share({ files })', 'download: f.name', '`편지-${l.id}-${i + 1}.jpg`', "letterCall('mark', { id: l.id, state: 'used' })"]) assert.ok(app.includes(s), s);
});

test('DJ: 알림 종 맨 위 새 편지 줄 · 맨 위 줄 편지함 아이콘(새 편지 수)', () => {
  assert.ok(app.includes('`📮 새 편지 ${num(S.letterInfo.n)}통`'));
  assert.match(app, /function letterIconButton\(\)/);
  assert.ok(app.includes("icon('letter')"));
});

test('DJ: 설정 — 편지 받기 스위치 · 누가 쓸 수 있나(로그인한 사람만/누구나) · 막은 사람 모두 풀기 · 편지함 주소(?letter) 복사', () => {
  assert.match(app, /function ownerLetterSettings\(\)/);
  assert.ok(app.includes("S.members ? ownerLetterSettings() : null"));
  for (const s of ["id: 'lt-on', class: 'switch', role: 'switch'", "'로그인한 사람만'", "'누구나'", '`막은 사람 ${num(n)}명`', "'모두 풀기'", "letterCall('unblock-all')",
    "letterCall('settings', change)", "'?letter'", "'편지함 주소를 복사했어요'"]) assert.ok(app.includes(s), s);
  for (const s of ['.lt-list', '.lt-row', '.lt-detail', '.lt-icon']) assert.ok(css.includes(s), s);
});

test('DJ: 목록·막은 사람 줄에 빈 칸(null)이 "null" 글자로 찍히지 않는다', () => {
  const at = app.indexOf('function showList()'), list = app.slice(at, app.indexOf('function showLetter(', at));
  assert.match(list, /box\.replaceChildren\(\.\.\.\[[\s\S]*\]\.filter\(Boolean\)\)/);
  const bl = app.slice(app.indexOf('function paintBlocks(n)'), app.indexOf('async function save(change)'));
  assert.match(bl, /blockLine\.replaceChildren\(\.\.\.\[[\s\S]*\]\.filter\(Boolean\)\)/);
});

test('DJ: 휴대폰 맨 위 줄엔 편지함 아이콘을 숨기고 프로필에 [받은 편지 N통] · 알림 줄은 .letter 모양과 안 겹침', () => {
  assert.ok(app.includes('`받은 편지 ${num(n)}통`'));
  assert.match(css, /@media \(max-width: 480px\) \{ \.topbar \.lt-icon \{ display: none; \} \}/);
  assert.ok(!app.includes("class: 'note-ic letter'"));
});

// ── 방송 중에만 받기 · 방송이 끝나면 지움(12/9 사용자 "방송 중일 때만 받는거고 방송 종료되면 사라지는걸로 하자") ──
test('청취자: 살피기 rpc 의 live 를 읽고 — 방송 중이면 [편지 보내기], 아니면 "방송할 때만 받아요" 한 줄 · 쓰기 창도 막음', () => {
  assert.ok(app.includes('live: j.live === true'));
  assert.ok(app.includes("const LETTER_OFF_AIR = '편지는 DJ가 방송할 때만 받아요.';"));
  const slot = app.slice(app.indexOf('function paintLetterSlot()'), app.indexOf('function letterSay('));
  assert.ok(slot.includes('S.letterInfo?.open && S.letterInfo?.live'), '방송 중일 때만 편지 보내기 단추');
  assert.ok(slot.includes('LETTER_OFF_AIR'), '방송 중이 아니면 안내 한 줄');
  const comp = app.slice(app.indexOf('async function openLetterComposer()'), app.indexOf('const nick = S.me?.nickname'));
  assert.ok(comp.includes('if (!info.live) { toast(LETTER_OFF_AIR, true); return; }'));
});

test('청취자: 화면을 다시 보면(다른 앱에서 돌아오면) 방송 중인지 다시 살핀다', () => {
  const at = app.lastIndexOf("addEventListener('visibilitychange', () => {");
  assert.ok(at > 0 && app.slice(at, at + 300).includes('if (S.letterInfo) refreshLetterInfo();'));
  assert.ok(!app.includes('if (S.owner && S.letterInfo) refreshLetterInfo();'), '주인만이 아니라 청취자도');
});

test('편지함 글에 "7일" 이 남지 않는다', () => {
  const at = app.indexOf('// 사진 1장 + 글 300자 + 이름'), end = app.indexOf('function ownerLetterSettings()');
  assert.ok(at > 0 && end > at);
  assert.doesNotMatch(app.slice(at, end + 4000), /7일/);
});

test('DJ: 같은 편지 사진은 한 번 받은 주소를 다시 쓴다(50분 안) · 사진 저장도 다시 받지 않음(내려받기 몫 아끼기)', () => {
  assert.ok(app.includes('const letterUrls = new Map();'));
  assert.ok(app.includes('function keepLetterUrls(letters) {'));
  assert.ok(app.includes("data = await letterCall('list'); keepLetterUrls(data.letters);"));
  assert.ok(app.includes('3000000'));
  assert.ok(!app.includes("fetch(l.photo.url, { cache: 'no-store' })"));
});

// ── 개인정보 처리방침(Task 10 — 올리기 전 사용자 OK) ──
test('개인정보 방침: 편지함 — 모으는 것·누가 보나·방송이 끝나면 지움(늦어도 하루)·막은 사람·적용 날짜', () => {
  const p = read('docs', 'privacy.html');
  const row = p.match(/<tr><th scope="row">추억앨범 편지함으로 편지를 보낼 때<\/th><td>([\s\S]*?)<\/td><\/tr>/)?.[1] || '';
  assert.ok(row, '편지함 줄이 없어요');
  for (const s of ['보내는 이름', '글', '사진', '회원 번호', '다시 풀 수 없게 바꾼 값', '그 앨범의 DJ', '방송이 끝나면', '늦어도 받은 뒤 하루']) assert.ok(row.includes(s), s);
  assert.ok(!/7일/.test(row));
  const keep = p.slice(p.indexOf('<h2>3. 보관하는 기간</h2>'), p.indexOf('<h2>4.'));
  assert.ok(keep.includes('추억앨범 편지함') && keep.includes('방송이 끝나면') && keep.includes('모두 풀기'));
  const use = p.slice(p.indexOf('<h2>2. 쓰는 곳</h2>'), p.indexOf('<h2>3.'));
  assert.ok(use.includes('추억앨범 편지함'));
  assert.match(p, /<p class="doc-date">2026년 12월 \d+일부터 적용해요 \([^)]*편지함[^)]*\)<\/p>/);
});
