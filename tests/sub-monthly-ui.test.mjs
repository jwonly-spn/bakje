// 자동 갱신 1개월만(2026-12-09 KG이니시스 검수 "정기결제는 월 단위만") — 추억앨범 화면(docs/app.js) 글 검사: node --test tests/sub-monthly-ui.test.mjs
//  결제 칸: 1년이면 체크 상자 대신 안내(SUB_YEAR_NOTE) · on() 거짓(→ sub-start 안 부르고 카드 1회 결제) · SUB.on 끔
//  자동 갱신 켜기 창: 기간 고르기 없음 · months 1 고정 · 동의 글에 1년(360일) 갈래 없음
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = fs.readFileSync(path.join(ROOT, 'docs', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const fnBody = (start, end) => { const a = app.indexOf(start); assert.ok(a >= 0, start + ' 이 없어요'); const b = app.indexOf(end, a + start.length); return app.slice(a, b > a ? b : undefined); };

test('결제 칸 subChoice: 1년이면 안내 한 줄 · on() 거짓 · SUB.on 끔 — 서버 SUB_YEAR_NO 와 같은 글', () => {
  const body = fnBody('function subChoice(', '\nfunction ');
  assert.match(body, /if \(body\.months !== 1\) \{ SUB\.on = false; return \{ el: h\('p', \{ class: 'field-hint', lines: SUB_YEAR_NOTE \}\), on: \(\) => false \}; \}/);
  // 1년 갈래가 체크 상자(input checkbox)보다 앞
  assert.ok(body.indexOf('body.months !== 1') < body.indexOf("type: 'checkbox'"));
  const note = /const SUB_YEAR_NOTE = '([^']+)';/.exec(app)?.[1];
  const server = /const SUB_YEAR_NO = '([^']+)';/.exec(fs.readFileSync(path.join(ROOT, 'supabase', 'functions', 'bakje-billing', 'index.ts'), 'utf8'))?.[1];
  assert.equal(note, '자동 갱신은 1개월 이용권에서만 켤 수 있어요. 1년 이용권은 한 번만 결제해요.');
  assert.equal(note, server);
});

test('자동 갱신 켜기 창: 기간 고르기 없음 · months 1 고정 · 동의 글에 1년(360일) 없음', () => {
  const renew = fnBody("'renew-on'(x) {", '\n  },\n');
  assert.match(renew, /const months = 1;/);
  assert.ok(!renew.includes("seg('기간'"), '자동 갱신 켜기 창에 기간 고르기가 남아 있어요');
  assert.ok(!app.includes('1년(360일)'), '동의 글에 1년(360일)이 남아 있어요');
  assert.match(app, /'을 1개월\(30일\)마다 저절로 결제해요\.'/);
});
