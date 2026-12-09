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
  assert.ok(app.includes("const LETTER_SENT = '방송 중에 DJ가 배경으로 띄울 수도 있어요. 보낸 편지는 7일 뒤 저절로 지워져요.';"));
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
