-- 2026-12-09 bakje_letters: 추억앨범 편지함(청취자 → DJ 편지 · 사진 1장 + 글 300자 · 받은 뒤 7일 지움). schema.sql 맨 끝 구역과 같은 내용(마이그레이션 이름 bakje_letters).
-- 순서: ① 이 마이그레이션 → ② 함수 bakje-letter 올리기(verify_jwt false) → get_edge_function 으로 한국어 글 확인 · GET health
--       → ③ 20261209_bakje_letters_cron.sql(7일 지우기 예약 — 함수가 먼저 있어야 함).
-- 되돌리기(편지·사진이 모두 사라져요):
--  select cron.unschedule('bj-letters-sweep');
--  drop function if exists bj_letters_box(text); drop function if exists bj_storage_bytes();
--  drop table if exists bj_letter_blocks; drop table if exists bj_letters;
--  사진 칸 bakje-letters 는 안의 파일을 먼저 비운 뒤(함수 sweep 또는 대시보드 Storage) 대시보드에서 칸을 지운다(storage 표를 SQL 로 직접 지우지 않는다).
--  delete from bj_meta where key = 'letters'; delete from junlive_secrets where key = 'bj_letters_sweep';
--
--  bj_letters: 편지 한 통. 읽기·쓰기는 서버 함수(service_role)만 — RLS 켜고 정책 없음.
--   id 12자 · album 받는 앨범 · member 로그인해서 보냈으면 회원 번호(아니면 null) · voter 손님 기기 표시(바꾼 값, 막기용)
--   kind nick(먼치킨 닉네임) | anon(익명) | custom(직접 쓴 이름) · name 보일 이름(익명은 '')
--   text 글(300자까지) · photo 사진 경로(bakje-letters 칸의 '<album>/<id>.jpg', 없으면 null) · photo_w/photo_h 사진 크기
--   paper 편지지 색 · state up(사진 올리는 중 — DJ 에게 안 보임) | new | read | used(배경으로·사진 저장함)
--   created 받은 때(ms) · expires 지울 때(created + 7일)
--  bj_letter_blocks: DJ 가 막은 사람(앨범마다). who = 회원 번호(m…) 또는 'v:' + 손님 기기 표시.
--  bj_letters_box(앨범): 화면·송출·봇이 함수 호출 없이 부르는 살피기 — {open, mode, n(새 편지 수), last(마지막 편지 때)}. 글·이름·사진은 안 내놓는다.
--  bj_storage_bytes(): 저장소 전체 크기(바이트) — 800MB 넘으면 함수가 사진만 잠깐 안 받는다. service_role 만.
--  bj_meta (album, 'letters'): {off, mode:'member'|'anyone', at} — 없으면 열림·로그인한 사람만.
create table if not exists bj_letters (
  id text primary key check (id ~ '^[a-z0-9]{12}$'),
  album text not null references bj_albums(id) on delete cascade,
  member text references bj_members(id) on delete set null,
  voter text,
  kind text not null check (kind in ('nick', 'anon', 'custom')),
  name text not null default '' check (char_length(name) <= 40),
  text text not null default '' check (char_length(text) <= 300),
  photo text,
  photo_w int,
  photo_h int,
  paper text not null default 'cream' check (paper in ('cream', 'rose', 'sky', 'lilac', 'mint')),
  state text not null default 'up' check (state in ('up', 'new', 'read', 'used')),
  created bigint not null,
  expires bigint not null
);
create index if not exists bj_letters_album on bj_letters(album, created desc);
create index if not exists bj_letters_expires on bj_letters(expires);
alter table bj_letters enable row level security;
revoke all on bj_letters from anon, authenticated;
grant all on bj_letters to service_role;

create table if not exists bj_letter_blocks (
  album text not null references bj_albums(id) on delete cascade,
  who text not null,
  at bigint not null,
  primary key (album, who)
);
alter table bj_letter_blocks enable row level security;
revoke all on bj_letter_blocks from anon, authenticated;
grant all on bj_letter_blocks to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bakje-letters', 'bakje-letters', false, 6291456, array['image/jpeg'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- 열림 = 앨범 active + (결제 끝나는 날 안 지남 또는 주인 중 엠베서더 — bakje-pick albumRow 와 같음) + 편지함 끄지 않음
create or replace function bj_letters_box(p_album text)
  returns jsonb
  language sql
  stable
  security definer
  set search_path = public
as $$
  with a as (
    select id, state, paid_until from bj_albums where id = p_album
  ), m as (
    select value from bj_meta where album = p_album and key = 'letters'
  ), now_ms as (
    select (extract(epoch from now()) * 1000)::bigint as t
  )
  select case when not exists (select 1 from a) then
    jsonb_build_object('open', false, 'mode', 'member', 'n', 0, 'last', 0)
  else jsonb_build_object(
    'open', (select a.state = 'active'
                    and (a.paid_until is null or a.paid_until >= (select t from now_ms)
                         or exists (select 1 from bj_album_owners o join bj_ambassadors b on b.member = o.member where o.album = p_album))
             from a)
            and coalesce((select (value->>'off')::boolean from m), false) = false,
    'mode', case when (select value->>'mode' from m) = 'anyone' then 'anyone' else 'member' end,
    'n', (select count(*) from bj_letters where album = p_album and state = 'new' and expires > (select t from now_ms)),
    'last', coalesce((select max(created) from bj_letters where album = p_album and state <> 'up'), 0)
  ) end;
$$;
revoke execute on function bj_letters_box(text) from public;
grant execute on function bj_letters_box(text) to anon, authenticated;
grant execute on function bj_letters_box(text) to service_role;

create or replace function bj_storage_bytes()
  returns bigint
  language sql
  stable
  security definer
  set search_path = public, storage
as $$
  select coalesce(sum((metadata->>'size')::bigint), 0)::bigint from storage.objects;
$$;
revoke execute on function bj_storage_bytes() from public, anon, authenticated;
grant execute on function bj_storage_bytes() to service_role;

-- 7일 지우기 예약(20261209_bakje_letters_cron)이 함수에 보낼 열쇠 — 값은 DB 안에서만 만들고 어디에도 적지 않는다.
insert into junlive_secrets (key, value)
select 'bj_letters_sweep', replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
where not exists (select 1 from junlive_secrets where key = 'bj_letters_sweep');

notify pgrst, 'reload schema';
