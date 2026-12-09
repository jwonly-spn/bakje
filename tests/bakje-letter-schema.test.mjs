// 추억앨범 편지함(2026-12-09) 마이그레이션 글 검사 — 표·비공개 칸·살피기 rpc·지우기 예약.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../supabase/', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const mig = read('migrations/20261209_bakje_letters.sql');
const cron = read('migrations/20261209_bakje_letters_cron.sql');
const schema = read('schema.sql');

test('편지 표 둘이 있고 RLS 를 켜고 anon·authenticated 를 막는다', () => {
  for (const t of ['bj_letters', 'bj_letter_blocks']) {
    assert.match(mig, new RegExp(`create table if not exists ${t} \\(`));
    assert.match(mig, new RegExp(`alter table ${t} enable row level security;`));
    assert.match(mig, new RegExp(`revoke all on ${t} from anon, authenticated;`));
    assert.match(mig, new RegExp(`grant all on ${t} to service_role;`));
  }
  assert.match(mig, /state text not null default 'up' check \(state in \('up', 'new', 'read', 'used'\)\)/);
  assert.match(mig, /kind text not null check \(kind in \('nick', 'anon', 'custom'\)\)/);
  assert.match(mig, /paper text not null default 'cream' check \(paper in \('cream', 'rose', 'sky', 'lilac', 'mint'\)\)/);
});

test('사진 칸 bakje-letters 는 비공개 · 6MB · jpeg 만', () => {
  assert.match(mig, /values \('bakje-letters', 'bakje-letters', false, 6291456, array\['image\/jpeg'\]\)/);
});

test('anon 은 살피기 rpc 만 부르고, 저장 공간 셈은 service_role 만', () => {
  assert.match(mig, /grant execute on function bj_letters_box\(text\) to anon, authenticated;/);
  assert.match(mig, /create or replace function bj_letters_box\(p_album text\)[\s\S]*?security definer/);
  assert.match(mig, /revoke execute on function bj_storage_bytes\(\) from public, anon, authenticated;/);
  assert.doesNotMatch(mig, /grant execute on function bj_storage_bytes\(\) to anon/);
});

test('저장소 표를 SQL 로 직접 지우지 않는다', () => {
  assert.doesNotMatch(mig + cron, /delete from storage\./i);
});

test('지우기 예약은 열쇠 이름만 쓰고 값은 적지 않는다', () => {
  assert.match(cron, /cron\.schedule\(\s*'bj-letters-sweep'/);
  assert.match(cron, /x-sweep-key/);
  assert.match(cron, /where key = 'bj_letters_sweep'/);
  assert.doesNotMatch(cron, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
  assert.match(mig, /insert into junlive_secrets[\s\S]*'bj_letters_sweep'/);
});

test('schema.sql 끝 구역에도 같은 내용이 있고 끝은 notify', () => {
  const at = schema.indexOf('bakje_letters (2026-12-09)');
  assert.ok(at > 0, 'schema.sql 에 편지함 구역이 없어요');
  const tail = schema.slice(at);
  assert.match(tail, /bj_letters_box/);
  assert.match(tail, /bj_letter_blocks/);
  assert.match(schema.trimEnd(), /notify pgrst, 'reload schema';$/);
});
