-- 무무스튜디오 주요공지 — 운영자가 직접 쓰고·고치고·사진 넣고·지우고·고정해요.
--  쓰는 곳: 운영자 앱 한이준.com/ops/ 의 "무무 공지" 탭(12/21 지원 님 "아니 공지 https://xn--hu5bi2af5y.com/ops/여기서 되게하라고").
--  (2026-12-21 지원 님 "공지사항 내가 직접 쓰고 고치고 사진도 넣고 삭제할 수 있고 고정도 할 수 있게 해줘")
--
--  읽기: 누구나(공개 키) — 무무 앱이 REST 로 지운 글을 뺀 목록을 읽어요.
--  쓰기: 이 표에 직접 쓸 수 있는 공개 역할은 없어요. 함수 bakje-notices(서버 역할)가
--        x-bj-session 세션을 아래 jl_mumu_notice_admin 으로 확인한 뒤에만 써요.
--        운영자 기준 = bj_members.is_admin = true (bakje-billing info.admin 과 같은 칸).
--  사진: 버킷 mumu-notices(공개 읽기 · 5MB · 그림만). 올리기는 함수가 만든 서명 주소로만.
--
--  적용 순서: ① 이 파일 → ② 함수 bakje-notices 올리기(verify_jwt false) → ③ 박제관 사이트(한이준.com/ops/) 올리기.
--  되돌리기: drop table public.jl_mumu_notices; drop function public.jl_mumu_notice_admin(text);
--            버킷은 대시보드에서 비우고 지워요.

create table if not exists public.jl_mumu_notices (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9-]{0,47}$'),
  date date not null default ((now() at time zone 'Asia/Seoul')::date),
  title text not null check (char_length(title) between 1 and 80),
  body text not null default '' check (char_length(body) <= 4000),
  important boolean not null default false,
  pinned boolean not null default false,
  program text not null default 'studio' check (program in ('studio', 'all')),
  until date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text references public.bj_members(id) on delete set null,
  deleted_at timestamptz
);
create index if not exists jl_mumu_notices_live on public.jl_mumu_notices (pinned desc, important desc, date desc, id desc) where deleted_at is null;

create or replace function public.jl_mumu_notices_touch() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end;
$$;
drop trigger if exists jl_mumu_notices_touch on public.jl_mumu_notices;
create trigger jl_mumu_notices_touch before update on public.jl_mumu_notices for each row execute function public.jl_mumu_notices_touch();

alter table public.jl_mumu_notices enable row level security;
revoke all on public.jl_mumu_notices from public, anon, authenticated;
-- 공개 역할은 화면에 보일 열만 읽어요(쓴 사람·만든 때·지운 때는 안 보여요). 지운 글 빼기는 아래 읽기 정책이 해요 —
--  읽는 쪽(무무 앱 major-notices.cjs · 먼치킨홈 tools/mumu-notices.mjs)은 이 열만 select 하고 deleted_at 으로 거르지 않아요(열 권한 없음 → 거르면 권한 오류).
grant select (id, date, title, body, important, pinned, program, until, deleted_at) on public.jl_mumu_notices to anon, authenticated;
grant select, insert, update on public.jl_mumu_notices to service_role;
drop policy if exists jl_mumu_notices_read on public.jl_mumu_notices;
create policy jl_mumu_notices_read on public.jl_mumu_notices for select to anon, authenticated using (deleted_at is null);
-- 쓰기 정책은 일부러 없어요(공개 역할은 쓰기 권한도 없음). 서버 역할만 써요.

-- 세션(sha256 해시) → 운영자 회원 번호. 운영자가 아니거나 세션이 끝났으면 null.
create or replace function public.jl_mumu_notice_admin(p_session text)
returns text language sql stable security invoker set search_path = '' as $$
  select m.id from public.bj_sessions s join public.bj_members m on m.id = s.member
   where s.token = p_session
     and s.expires > extract(epoch from now()) * 1000
     and m.state <> 'banned'
     and m.is_admin = true
   limit 1;
$$;
revoke all on function public.jl_mumu_notice_admin(text) from public, anon, authenticated;
grant execute on function public.jl_mumu_notice_admin(text) to service_role;

-- 사진 버킷: 공개 읽기(주소만 알면 보임) · 한 장 5MB · 그림 파일만. 올리기 정책은 없어요(서명 주소로만).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('mumu-notices', 'mumu-notices', true, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- 지금 공지 옮기기: 먼치킨.com/mumu/notices-v2.json 의 "notices" 목록을 그대로 넣어요.
--  2026-12-21 기준 그 파일은 빈 목록이라 옮길 글이 없어요. 적용 전에 글이 다시 생겼으면
--  아래 '[]' 자리에 그 파일의 notices 목록(JSON 그대로)을 붙여 넣어요. 같은 번호는 건너뛰어요.
--  사진 줄 [사진: img/a.png] 은 그대로 두면 앱이 먼치킨.com/mumu/img/a.png 로 보여 줘요.
insert into public.jl_mumu_notices (id, date, title, body, important, program, until)
select n.id, n.date::date, left(n.title, 80), left(coalesce(n.body, ''), 4000), coalesce(n.important, false),
       coalesce(n.program, 'studio'), n.until::date
  from jsonb_to_recordset('[]'::jsonb) as n(id text, date text, title text, body text, important boolean, program text, until text)
 where n.id ~ '^[a-z0-9][a-z0-9-]{0,47}$' and coalesce(n.program, 'studio') in ('studio', 'all')
on conflict (id) do nothing;
