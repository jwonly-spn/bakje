// 약관·방침은 먼치킨.com 으로 옮김(2026-12-11 KG 카드 심사 사이트 수정 1단계 — 원본은 먼치킨홈 docs/terms.html·privacy.html):
//  박제관 docs/terms.html·privacy.html 은 먼치킨.com 으로 넘겨 주는 페이지만 · 추억앨범 화면의 약관·방침 링크도 먼치킨.com 으로.
//  예전에 여기서 보던 글(정기결제 줄 · 빌링키 · 보관 · 문장마다 줄 · 편지함 · 베타테스터 줄)은 먼치킨홈 tools/check-home.mjs 가 본다.
//  node --test tests/terms-renew.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const HOME = 'https://xn--s22bu18a0ub.com';   // 먼치킨.com

for (const [f, name] of [['terms.html', '이용약관'], ['privacy.html', '개인정보처리방침']]) {
  test(`${f}: 먼치킨.com 으로 넘겨 주는 페이지(바로 이동 · canonical · 검색에서 빼기 · 링크 하나)`, () => {
    const html = read('docs', f);
    assert.ok(html.includes(`<meta http-equiv="refresh" content="0; url=${HOME}/${f}">`), '바로 이동');
    assert.ok(html.includes(`<link rel="canonical" href="${HOME}/${f}">`), 'canonical');
    assert.ok(html.includes('<meta name="robots" content="noindex">'), '검색에서 빼기');
    assert.ok(html.includes(`<a href="${HOME}/${f}">먼치킨.com ${name} 보기</a>`), '먼치킨.com 링크');
    assert.ok(!/<script\b/.test(html), '스크립트 없음');
    assert.ok(!/<h2>/.test(html), '약관·방침 글이 남아 있지 않음(원본은 먼치킨홈 하나)');
  });
}

test('추억앨범 화면의 약관·방침 링크는 먼치킨.com 으로(가입 동의 · 결제 칸 · 정기결제 켜기 창)', () => {
  const app = read('docs', 'app.js');
  assert.ok(!/href: '(?:\.\/)?(?:terms|privacy)\.html'/.test(app), '박제관 안 약관·방침 주소가 남아 있어요');
  assert.ok((app.match(new RegExp(`'${HOME.replace(/\./g, '\\.')}/terms\\.html'`, 'g')) || []).length >= 2);
  assert.ok((app.match(new RegExp(`'${HOME.replace(/\./g, '\\.')}/privacy\\.html'`, 'g')) || []).length >= 2);
});
