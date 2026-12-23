// 운영자 앱 "공지" 탭(2026-12-21 지원 님 "아니 공지 https://xn--hu5bi2af5y.com/ops/여기서 되게하라고") — 글자 검사(브라우저 없이).
//  화면을 눌러 본 확인은 tools/serve.mjs + ?mock=ops-subs#news(가짜 서버 bakje-notices)로 했어요.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ops = fs.readFileSync(path.join(ROOT, 'docs', 'ops', 'ops.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'docs', 'ops', 'index.html'), 'utf8');
// ops.js 안의 순수 함수만 꺼내 돌려 본다
const pick = (name) => { const m = new RegExp(`^(?:const ${name} = [^\\n]+|function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\})`, 'm').exec(ops); assert.ok(m, name); return m[0]; };
const box = {};
vm.runInNewContext([
  "const N_PUBLIC = 'https://aksegkhhugqvvaidgvro.supabase.co/storage/v1/object/public/mumu-notices/';",
  pick('N_PHOTO_LINE'), pick('N_PHOTO_PATH'), pick('nPhotoSrc'), pick('nPhotoCount'), pick('nBreak'), pick('nBlocks'),
  'box.f = { nPhotoSrc, nPhotoCount, nBreak, nBlocks };'].join('\n'), {box});
const {nPhotoSrc, nPhotoCount, nBreak, nBlocks} = box.f;
const B = 'https://aksegkhhugqvvaidgvro.supabase.co/storage/v1/object/public/mumu-notices/';

test('탭·서버 연결: 공지 탭 · bakje-notices · 운영자 세션 그대로 · 판 번호 올림', () => {
  assert.match(ops, /news: '공지'/);
  assert.match(ops, /tab\('news', '공지'\)/);
  assert.match(ops, /const news = \(action, extra = \{\}\) => call\('bakje-notices'/);
  assert.match(ops, /if \(key === 'news'\) loadNews\(\)/);
  assert.ok(!/service_role|sb_secret_/.test(ops), '비밀 키 없음');
  assert.ok(Number(html.match(/src="ops\.js\?v=(\d+)"/)?.[1]) >= 26);
  assert.ok(Number(html.match(/href="ops\.css\?v=(\d+)"/)?.[1]) >= 17);
  assert.match(html, /connect-src https:\/\/aksegkhhugqvvaidgvro\.supabase\.co;/);
  assert.match(html, /img-src 'self' data: https:\/\/aksegkhhugqvvaidgvro\.supabase\.co;/);
});
test('올릴 곳(12/23): 셋 중 하나 · 새 글은 둘 다 · 고칠 때는 그 글 값 · 저장할 때 보냄', () => {
  const w = {};
  vm.runInNewContext([/const N_WHERE = \{[\s\S]*?\n\};/.exec(ops)[0], pick('nWhere'), 'w.f = { N_WHERE, nWhere };'].join('\n'), {w});
  const {N_WHERE, nWhere} = w.f;
  assert.deepEqual(Object.entries(N_WHERE).map(([k, v]) => k + '=' + v.name), ['all=무무·먼치킨 동시에', 'studio=무무만', 'bot=먼치킨만']);
  assert.deepEqual([{program: 'all'}, {program: 'studio'}, {program: 'bot'}, {}, null, {program: 'constructor'}].map(nWhere), ['all', 'studio', 'bot', 'studio', 'studio', 'studio']);
  assert.match(ops, /let where = n \? nWhere\(n\) : 'all';/);
  assert.match(ops, /until: until\.value \|\| null, program: where \}/);
  assert.match(ops, /\$\{N_WHERE\[nWhere\(n\)\]\.app\} 주요공지에서 사라져요/);
});
test('지우기는 한 번 더 묻고, 쓰던 글은 다시 그려도 그대로', () => {
  assert.match(ops, /title: '이 공지를 지울까요\?', ok: '지우기', danger: true/);
  assert.match(ops, /if \(newsEd\) return newsEd\.el;/);
  assert.match(ops, /title: '쓰던 글을 버릴까요\?'/);
});
test('사진 주소: 버킷 · 먼치킨.com/mumu/ 만, 나머지는 막음(무무 앱과 같은 규칙)', () => {
  assert.equal(nPhotoSrc(B + 'n/2026-12/a.jpg'), B + 'n/2026-12/a.jpg');
  assert.equal(nPhotoSrc('img/a.png'), 'https://xn--s22bu18a0ub.com/mumu/img/a.png');
  for (const bad of [B + '../x.png', B + 'a.svg', 'https://evil.example/a.png', '//x/a.png', 'javascript:alert(1)',
    'https://aksegkhhugqvvaidgvro.supabase.co/storage/v1/object/public/bakje/a.png']) assert.equal(nPhotoSrc(bad), null, bad);
});
test('문장마다 줄 바꾸기 · 사진 수 · 미리 보기 덩이', () => {
  assert.equal(nBreak('안녕하세요. 반가워요! 괜찮나요? 네'), '안녕하세요.\n반가워요!\n괜찮나요?\n네');
  assert.equal(nBreak('0.1.14 가 나왔어요.'), '0.1.14 가 나왔어요.');
  assert.equal(nPhotoCount(`a\n[사진: ${B}a.jpg]\n [사진: img/b.png] \nb`), 2);
  assert.equal(JSON.stringify(nBlocks(`첫 줄\n둘째 줄\n[사진: ${B}a.jpg]\n\n다음\n[사진: https://evil.example/x.png]`)),
    JSON.stringify([{text: ['첫 줄', '둘째 줄']}, {photo: B + 'a.jpg'}, {text: ['다음']}, {bad: '[사진: https://evil.example/x.png]'}]));
});
