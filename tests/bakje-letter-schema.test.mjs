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

test('방송 중(12/9 사용자 "방송 중일 때만"): 앨범 주인 기기·이은 봇이 7분 안에 live · 송출 letters-live 7분 · 살피기 rpc 에 live', () => {
  const block = (head) => { const at = mig.indexOf(head); return at < 0 ? '' : mig.slice(at, mig.indexOf('$$;', at) + 3); };
  const fn = block('create or replace function bj_album_live(p_album text)');
  assert.ok(fn, 'bj_album_live 가 없어요');
  for (const w of ['security definer', 'jl_bot_status', "interval '7 minutes'", "report->'live' = 'true'::jsonb", 'bj_album_owners', 'bj_member_devices', 'bj_bots', "'letters-live'", '420000']) assert.ok(fn.includes(w), w);
  assert.ok(mig.includes('revoke execute on function bj_album_live(text) from public, anon, authenticated;'));
  assert.ok(mig.includes("'live', bj_album_live(p_album)"), '살피기 rpc 가 방송 중인지 알려 준다');
});

test('방송이 끝나면 지움: bj_letters_due(방송 중 표시 10분 없음) · bj_letters_tick(방송 중이면 seen 적기) · 둘 다 service_role 만', () => {
  const block = (head) => { const at = mig.indexOf(head); return at < 0 ? '' : mig.slice(at, mig.indexOf('$$;', at) + 3); };
  const due = block('create or replace function bj_letters_due()');
  const tick = block('create or replace function bj_letters_tick()');
  assert.ok(due && tick, 'bj_letters_due·bj_letters_tick 이 없어요');
  for (const w of ['not bj_album_live(', '600000', 'max(l.created)', "'letters-live'"]) assert.ok(due.includes(w), w);
  for (const w of ["'letters-live'", "'seen'", 'bj_album_live(']) assert.ok(tick.includes(w), w);
  for (const n of ['bj_letters_due()', 'bj_letters_tick()']) {
    assert.ok(mig.includes(`revoke execute on function ${n} from public, anon, authenticated;`), n);
    assert.ok(mig.includes(`grant execute on function ${n} to service_role;`), n);
  }
  assert.ok(cron.includes("'*/5 * * * *'"), '5분마다');
  assert.ok(cron.includes('where public.bj_letters_tick() > 0'), '지울 것이 있을 때만 함수를 부른다');
  assert.doesNotMatch(mig + cron, /7일/);
});

test('schema.sql 편지함 구역에도 같은 내용이 있고 그 구역 끝은 notify', () => {
  const at = schema.indexOf('bakje_letters (2026-12-09)');
  assert.ok(at > 0, 'schema.sql 에 편지함 구역이 없어요');
  // 편지함 구역 = 그 머리부터 다음 구역(편지함이 아닌 '-- 2026-…' 머리) 앞까지 — 2026-12-11 합침: 뒤에 정기결제 구역(bakje_subs·bakje_gift·bakje_subs_monthly)이 붙음
  const rest = schema.slice(at);
  const next = rest.search(/\n-- \d{4}-\d{2}-\d{2} (?!bakje_letters)[a-z_]+:/);
  const tail = next < 0 ? rest : rest.slice(0, next);
  assert.match(tail, /bj_letters_box/);
  assert.match(tail, /bj_letter_blocks/);
  assert.match(tail, /bj_album_live/); assert.match(tail, /bj_letters_due/);
  assert.match(tail.trimEnd(), /notify pgrst, 'reload schema';$/);
});
