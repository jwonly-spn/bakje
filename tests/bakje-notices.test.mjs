// 무무 주요공지 쓰기 함수(bakje-notices) — 가짜 Supabase 로만(인터넷 없음).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {handler, photoOk, PUBLIC_BASE, koreaDay} from '../supabase/functions/bakje-notices/handler.mjs';

const ADMIN = 'a'.repeat(43), USER = 'u'.repeat(43);
const hash = (s) => createHash('sha256').update(s).digest('hex');
const NOW = Date.parse('2026-12-21T03:00:00Z');
function fake() {
  const rows = new Map(), admins = new Map([[hash(ADMIN), 'm_admin']]);
  const api = {
    async adminOf(h) { return admins.get(h) || null; },
    async list() { return [...rows.values()].filter((r) => !r.deleted_at); },
    async get(id) { return rows.get(id) || null; },
    async insert(r) { if (rows.has(r.id)) throw Error('dup'); rows.set(r.id, {...r}); return rows.get(r.id); },
    async update(id, f) { Object.assign(rows.get(id), f); return rows.get(id); },
    async signUpload(path) { return {signedUrl: 'https://x.supabase.co/storage/v1/object/upload/sign/mumu-notices/' + path + '?token=t', token: 't'}; }
  };
  const run = handler(api, {now: () => NOW});
  const call = async (token, body, origin = 'https://xn--hu5bi2af5y.com') => {
    const res = await run(new Request('https://fake.invalid/', {method: 'POST', headers: {'x-bj-session': token, origin}, body: typeof body === 'string' ? body : JSON.stringify(body)}));
    return {...await res.json(), status: res.status, cors: res.headers.get('access-control-allow-origin')};
  };
  return {call, rows};
}

test('운영자만: 로그인 없음 401 · 일반 회원 403 · 운영자 통과', async () => {
  const {call} = fake();
  assert.equal((await call('bad', {action: 'me'})).status, 401);
  const u = await call(USER, {action: 'me'});
  assert.equal(u.status, 403); assert.equal(u.error, '운영자만 쓸 수 있어요.');
  assert.equal((await call(ADMIN, {action: 'me'})).admin, true);
});

test('쓰기 → 고치기 → 고정 → 지우기(목록에서 빠짐)', async () => {
  const {call, rows} = fake();
  const w = await call(ADMIN, {action: 'save', title: '  새 소식 ', body: '첫 줄이에요.\r\n둘째 줄이에요.\n\n\n\n끝.', important: true});
  assert.equal(w.status, 200);
  assert.match(w.notice.id, /^20261221-[a-z2-9]{6}$/);
  assert.equal(w.notice.date, '2026-12-21');
  assert.equal(w.notice.title, '새 소식');
  assert.equal(w.notice.body, '첫 줄이에요.\n둘째 줄이에요.\n\n끝.');
  assert.equal(w.notice.important, true); assert.equal(w.notice.pinned, false);
  assert.equal(rows.get(w.notice.id).updated_by, 'm_admin');
  const e = await call(ADMIN, {action: 'save', id: w.notice.id, title: '고친 소식', body: '고쳤어요.', pinned: true});
  assert.equal(e.notice.title, '고친 소식'); assert.equal(e.notice.pinned, true); assert.equal(e.notice.important, false);
  assert.equal((await call(ADMIN, {action: 'pin', id: w.notice.id, pinned: false})).notice.pinned, false);
  assert.equal((await call(ADMIN, {action: 'delete', id: w.notice.id})).id, w.notice.id);
  assert.ok(rows.get(w.notice.id).deleted_at, '지운 글은 표에 남고 표시만(되살릴 수 있게)');
  assert.deepEqual((await call(ADMIN, {action: 'list'})).notices, []);
  assert.equal((await call(ADMIN, {action: 'save', id: w.notice.id, title: 'x'})).status, 404);
  assert.equal((await call(ADMIN, {action: 'pin', id: 'nope', pinned: true})).status, 404);
});

test('틀린 글 막기: 빈 제목 · 긴 글 · 모르는 칸 · 틀린 날짜 · 다른 주소 사진', async () => {
  const {call} = fake();
  assert.equal((await call(ADMIN, {action: 'save', title: ' '})).status, 400);
  assert.equal((await call(ADMIN, {action: 'save', title: 'a'.repeat(81)})).status, 413);
  assert.equal((await call(ADMIN, {action: 'save', title: 't', body: 'a'.repeat(4001)})).status, 413);
  assert.equal((await call(ADMIN, {action: 'save', title: 't', member: 'x'})).status, 400);
  assert.equal((await call(ADMIN, {action: 'save', title: 't', until: '2026-02-30'})).status, 400);
  assert.equal((await call(ADMIN, {action: 'save', title: 't', date: '2026-12-21', until: '2026-12-20'})).status, 400);
  assert.equal((await call(ADMIN, {action: 'save', title: 't', body: '[사진: https://evil.example/a.png]'})).status, 400);
  assert.equal((await call(ADMIN, {action: 'save', title: 't', body: '[사진: ' + PUBLIC_BASE + '../x.png]'})).status, 400);
  assert.equal((await call(ADMIN, {action: 'save', title: 't', body: ('[사진: img/a.png]\n').repeat(21)})).status, 400);
  assert.equal((await call(ADMIN, {action: 'nope'})).status, 400);
  assert.equal((await call(ADMIN, '{bad')).status, 400);
  assert.equal((await call(ADMIN, 'x'.repeat(30000))).status, 413);
  const ok = await call(ADMIN, {action: 'save', title: 't', body: '[사진: ' + PUBLIC_BASE + 'n/2026-12/abc.jpg]\n[사진: img/a.png]', until: '2026-12-31'});
  assert.equal(ok.status, 200); assert.equal(ok.notice.until, '2026-12-31');
});

test('사진 올리기 주소: 그림 종류만 · 버킷 안 경로 · 공개 주소', async () => {
  const {call} = fake();
  assert.equal((await call(ADMIN, {action: 'photo', type: 'image/svg+xml'})).status, 400);
  const p = await call(ADMIN, {action: 'photo', type: 'image/jpeg'});
  assert.match(p.upload.path, /^n\/2026-12\/[a-z2-9]{16}\.jpg$/);
  assert.equal(p.upload.publicUrl, PUBLIC_BASE + p.upload.path);
  assert.ok(photoOk(p.upload.publicUrl));
  assert.equal((await call(USER, {action: 'photo', type: 'image/jpeg'})).status, 403);
});

test('CORS 는 운영자 앱(한이준.com) 만', async () => {
  const {call} = fake();
  assert.equal((await call(ADMIN, {action: 'me'})).cors, 'https://xn--hu5bi2af5y.com');
  assert.equal((await call(ADMIN, {action: 'me'}, 'https://xn--s22bu18a0ub.com')).cors, null);
  assert.equal((await call(ADMIN, {action: 'me'}, 'https://evil.example')).cors, null);
  assert.equal(koreaDay(Date.parse('2026-12-20T15:30:00Z')), '2026-12-21');
});

test('SQL: 공개 쓰기 없음 · 지운 글 안 보임 · 운영자 기준 is_admin · 버킷 공개 읽기', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20261221_mumu_notices.sql', import.meta.url), 'utf8');
  assert.match(sql, /revoke all on public\.jl_mumu_notices from public, anon, authenticated;/);
  // 공개 역할 읽기는 화면에 보일 열만(열 단위) — 표 전체 읽기 권한은 주지 않아요
  assert.match(sql, /grant select \(id, date, title, body, important, pinned, program, until, deleted_at\) on public\.jl_mumu_notices to anon, authenticated;/);
  assert.doesNotMatch(sql, /grant select on public\.jl_mumu_notices to anon/);
  assert.match(sql, /for select to anon, authenticated using \(deleted_at is null\)/);
  assert.doesNotMatch(sql, /create policy[^;]*for (insert|update|delete|all)/i);
  assert.match(sql, /m\.is_admin = true/);
  assert.match(sql, /grant execute on function public\.jl_mumu_notice_admin\(text\) to service_role;/);
  assert.match(sql, /'mumu-notices', 'mumu-notices', true, 5242880/);
});
