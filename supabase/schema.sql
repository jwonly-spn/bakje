-- 박제관 — 내 박제판·박제 편지를 올리는 개인 SNS (Supabase 프로젝트 aksegkhhugqvvaidgvro, 마이그레이션 bakje_schema)
-- 표는 모두 서버 함수(bakje, service_role)만 읽고 쓴다(RLS 켜고 정책 없음). 사진·미리 만든 목록은 공개 버킷 bakje.
-- 함께 쓰는 것: fp_hit·fp_limits(호출 한도), junlive_access_nonces(서명 한 번만), junlive_secrets ip_salt.

create table if not exists bj_devices (
  id text primary key,                 -- 공개키(SPKI DER)의 SHA-256 hex
  public_key text not null,            -- base64url SPKI
  label text not null default '',
  state text not null check (state in ('approved', 'revoked')),
  created bigint not null,
  seen bigint not null
);

create table if not exists bj_posts (
  id text primary key,                 -- 10자 무작위
  kind text not null check (kind in ('board', 'letter')),
  caption text not null default '',
  letter jsonb,                        -- {to, text, from, paper}
  photos jsonb not null default '[]',  -- [{f, t, w, h}] 버킷 안 경로
  at bigint not null,                  -- 보여 주는 날짜(정렬)
  created bigint not null,
  updated bigint not null,
  pinned boolean not null default false,
  hearts integer not null default 0
);
create index if not exists bj_posts_order on bj_posts (pinned desc, at desc, created desc);

create table if not exists bj_hearts (
  post text not null references bj_posts(id) on delete cascade,
  voter text not null,                 -- sha256(소금 + 브라우저 무작위 열쇠)
  created bigint not null,
  primary key (post, voter)
);

create table if not exists bj_meta (
  key text primary key,                -- profile · owner_code
  value jsonb not null
);

alter table bj_devices enable row level security;
alter table bj_posts enable row level security;
alter table bj_hearts enable row level security;
alter table bj_meta enable row level security;
revoke all on bj_devices, bj_posts, bj_hearts, bj_meta from anon, authenticated;
grant select, insert, update, delete on bj_devices, bj_posts, bj_hearts, bj_meta to service_role;

-- 하트 켜기·끄기를 한 번에(같은 사람 두 번 안 셈)
create or replace function bj_heart(p_post text, p_voter text, p_on boolean, p_now bigint)
returns json language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not exists (select 1 from bj_posts where id = p_post) then
    return json_build_object('ok', false);
  end if;
  if p_on then
    insert into bj_hearts(post, voter, created) values (p_post, p_voter, p_now) on conflict do nothing;
    get diagnostics n = row_count;
    if n > 0 then update bj_posts set hearts = hearts + 1 where id = p_post; end if;
  else
    delete from bj_hearts where post = p_post and voter = p_voter;
    get diagnostics n = row_count;
    if n > 0 then update bj_posts set hearts = greatest(hearts - 1, 0) where id = p_post; end if;
  end if;
  return json_build_object('ok', true, 'changed', n > 0, 'hearts', (select hearts from bj_posts where id = p_post));
end $$;
revoke execute on function bj_heart(text, text, boolean, bigint) from public, anon, authenticated;
grant execute on function bj_heart(text, text, boolean, bigint) to service_role;

-- 최초 박제판(2026-11-03, 마이그레이션 bakje_first_board): 글 종류 first(1:1) + 먼치킨 봇이 저절로 올리는 글
alter table bj_posts drop constraint if exists bj_posts_kind_check;
alter table bj_posts add constraint bj_posts_kind_check check (kind in ('board', 'first', 'letter'));
-- 2026-11-05 bakje_post_kind_sso: 일반 게시물(post)  (로그인 이어 주기 표는 파일 맨 끝)
alter table bj_posts drop constraint if exists bj_posts_kind_check;
alter table bj_posts add constraint bj_posts_kind_check check (kind in ('post', 'board', 'first', 'letter'));
alter table bj_posts add column if not exists src text;      -- 먼치킨이 올린 글: fb:<기기 번호 앞 16자>:<판 번호>
alter table bj_posts add column if not exists extra jsonb;   -- {title, filled, total, bot, hash}
create unique index if not exists bj_posts_src on bj_posts (src) where src is not null;
create table if not exists bj_bots (
  id text primary key,                 -- 먼치킨 승인 기기 번호(junlive_devices.id). 이 표에 있는 기기만 POST bot 을 쓸 수 있다
  label text not null default '',
  created bigint not null
);
create table if not exists bj_bot_gone (
  src text primary key,                -- 주인이 지운 먼치킨 글(다시 만들지 않는다)
  at bigint not null
);
alter table bj_bots enable row level security;
alter table bj_bot_gone enable row level security;
revoke all on bj_bots, bj_bot_gone from anon, authenticated;
grant select, insert, update, delete on bj_bots, bj_bot_gone to service_role;
-- 기기를 넣을 때(예: 이 PC 먼치킨): insert into bj_bots (id, label, created) select id, '이 PC 먼치킨', (extract(epoch from now())*1000)::bigint
--   from junlive_devices where id like '<기기 번호 앞자리>%' and state = 'approved';

-- 후원자 닉네임(2026-11-03, 마이그레이션 bakje_donor): 주인이 적는 한 줄 — 사진 왼쪽 위·글 칸에 보인다
alter table bj_posts add column if not exists donor text not null default '';
-- 스푼 테마 이름(2026-11-03, 마이그레이션 bakje_theme): 주인이 적는 한 줄 — 글 칸에 보인다
alter table bj_posts add column if not exists theme text not null default '';

-- 종료 날짜(2026-11-03, 마이그레이션 bakje_ends): 최초 박제판마다 주인이 적는 YYYY-MM-DD(한국 날짜) — 사이트가 남은 날을 계산한다
alter table bj_posts add column if not exists ends text not null default '';

-- 방문자 수(2026-11-03, 마이그레이션 bakje_visits): 브라우저마다(해시) 하루 한 번. bj_visits 는 이틀 지나면 지운다, 수는 bj_visit_counts(날짜·total)
create table if not exists bj_visits (day text not null, voter text not null, primary key (day, voter));
create table if not exists bj_visit_counts (key text primary key, n bigint not null default 0);
alter table bj_visits enable row level security;
alter table bj_visit_counts enable row level security;
revoke all on bj_visits, bj_visit_counts from anon, authenticated;
grant select, insert, update, delete on bj_visits, bj_visit_counts to service_role;
create or replace function bj_visit(p_day text, p_voter text, p_count boolean) returns json language plpgsql set search_path = public as $$
declare added int := 0; t bigint; a bigint;
begin
  if p_count then
    insert into bj_visits (day, voter) values (p_day, p_voter) on conflict do nothing;
    get diagnostics added = row_count;
    if added > 0 then
      insert into bj_visit_counts (key, n) values (p_day, 1), ('total', 1)
        on conflict (key) do update set n = bj_visit_counts.n + 1;
      delete from bj_visits where day < to_char(p_day::date - 2, 'YYYY-MM-DD');
    end if;
  end if;
  select n into t from bj_visit_counts where key = p_day;
  select n into a from bj_visit_counts where key = 'total';
  return json_build_object('today', coalesce(t, 0), 'total', coalesce(a, 0));
end $$;
revoke all on function bj_visit(text, text, boolean) from public, anon, authenticated;
grant execute on function bj_visit(text, text, boolean) to service_role;

-- 추억앨범 여러 개(2026-11-04, 마이그레이션 bakje_albums): DJ마다 따로 떨어진 앨범. 지금 있는 것은 모두 앨범 hanijun.
--  사이트는 주소(호스트)로 앨범을 고른다(공개 버킷 h/<호스트>.json). 목록은 snap/<앨범>/feed.json. 모든 앨범을 모아 보는 곳은 없다.
create table if not exists bj_albums (
  id text primary key check (id ~ '^[a-z][a-z0-9-]{1,30}$'),
  name text not null default '',
  state text not null default 'active' check (state in ('active', 'readonly')),   -- readonly: 보기만(글쓰기·봇 올리기 막힘)
  note text not null default '',
  created bigint not null
);
create table if not exists bj_hosts (
  host text primary key check (host ~ '^[a-z0-9.-]{3,253}$'),   -- 퓨니코드 소문자
  album text not null references bj_albums(id) on delete cascade,
  created bigint not null
);
alter table bj_albums enable row level security;
alter table bj_hosts enable row level security;
revoke all on bj_albums, bj_hosts from anon, authenticated;
grant select, insert, update, delete on bj_albums, bj_hosts to service_role;

insert into bj_albums (id, name, created) values ('hanijun', '한이준 추억앨범', (extract(epoch from now()) * 1000)::bigint) on conflict do nothing;
insert into bj_hosts (host, album, created)
select h, 'hanijun', (extract(epoch from now()) * 1000)::bigint
from unnest(array['xn--hu5bi2af5y.com', 'www.xn--hu5bi2af5y.com', 'jwonly-spn.github.io']) as h
on conflict do nothing;

alter table bj_posts add column if not exists album text not null default 'hanijun' references bj_albums(id) on delete cascade;
alter table bj_devices add column if not exists album text not null default 'hanijun' references bj_albums(id) on delete cascade;
alter table bj_bots add column if not exists album text not null default 'hanijun' references bj_albums(id) on delete cascade;
alter table bj_meta add column if not exists album text not null default 'hanijun' references bj_albums(id) on delete cascade;
alter table bj_meta drop constraint if exists bj_meta_pkey;
alter table bj_meta add primary key (album, key);
create index if not exists bj_posts_album_order on bj_posts (album, pinned desc, at desc, created desc);
create index if not exists bj_devices_album on bj_devices (album);

-- 방문자 수: 앨범마다 따로(열쇠 = <앨범>:<날짜> · <앨범>:total)
update bj_visit_counts set key = 'hanijun:' || key where key not like '%:%';
create or replace function bj_visit(p_album text, p_day text, p_voter text, p_count boolean) returns json language plpgsql set search_path = public as $$
declare added int := 0; t bigint; a bigint;
begin
  if p_count then
    insert into bj_visits (day, voter) values (p_day, p_voter) on conflict do nothing;
    get diagnostics added = row_count;
    if added > 0 then
      insert into bj_visit_counts (key, n) values (p_album || ':' || p_day, 1), (p_album || ':total', 1)
        on conflict (key) do update set n = bj_visit_counts.n + 1;
      delete from bj_visits where day < to_char(p_day::date - 2, 'YYYY-MM-DD');
    end if;
  end if;
  select n into t from bj_visit_counts where key = p_album || ':' || p_day;
  select n into a from bj_visit_counts where key = p_album || ':total';
  return json_build_object('today', coalesce(t, 0), 'total', coalesce(a, 0));
end $$;
revoke all on function bj_visit(text, text, text, boolean) from public, anon, authenticated;
grant execute on function bj_visit(text, text, text, boolean) to service_role;

-- 하트: 어느 앨범 글인지도 돌려준다(그 앨범 목록만 다시 쓰게)
create or replace function bj_heart(p_post text, p_voter text, p_on boolean, p_now bigint)
returns json language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not exists (select 1 from bj_posts where id = p_post) then
    return json_build_object('ok', false);
  end if;
  if p_on then
    insert into bj_hearts(post, voter, created) values (p_post, p_voter, p_now) on conflict do nothing;
    get diagnostics n = row_count;
    if n > 0 then update bj_posts set hearts = hearts + 1 where id = p_post; end if;
  else
    delete from bj_hearts where post = p_post and voter = p_voter;
    get diagnostics n = row_count;
    if n > 0 then update bj_posts set hearts = greatest(hearts - 1, 0) where id = p_post; end if;
  end if;
  return json_build_object('ok', true, 'changed', n > 0, 'hearts', (select hearts from bj_posts where id = p_post), 'album', (select album from bj_posts where id = p_post));
end $$;
revoke execute on function bj_heart(text, text, boolean, bigint) from public, anon, authenticated;
grant execute on function bj_heart(text, text, boolean, bigint) to service_role;

-- 회원·본인인증·댓글(2026-11-04, 마이그레이션 bakje_members): 사용자 "회원가입 한 사람들은 댓글을 달 수 있어 · 악플러 방지를 위해 본인인증".
--  한 계정을 모든 앨범에서. 로그인 = 아이디·비밀번호(PBKDF2) 또는 카카오(회원번호의 소금 해시). 본인인증(포트원 V2·다날)은 가입 때 한 번 —
--  저장하는 것은 같은 사람 값(DI)의 소금 해시(person)뿐(이름·전화번호·생년월일은 저장하지 않는다). 한 사람 = 한 계정(person 유일).
--  운영자가 쫓아낸 사람(bj_banned_people)은 새 계정도 인증이 안 된다. 세션·표는 원문 대신 sha256 만 둔다.
create table if not exists bj_members (
  id text primary key check (id ~ '^m[a-z2-9]{11}$'),
  login_id text unique check (login_id is null or login_id ~ '^[a-z0-9_]{4,20}$'),
  pw text,                                  -- pbkdf2$<반복>$<소금>$<값>
  kakao text unique,                        -- sha256(소금 + 카카오 회원번호) 앞 40자
  nickname text not null default '',
  person text unique,                       -- sha256(소금 + DI) 앞 48자 — 본인인증한 사람
  verified bigint,                          -- 본인인증한 때(ms) · null = 아직
  state text not null default 'active' check (state in ('active', 'banned')),
  created bigint not null,
  seen bigint not null,
  check (login_id is not null or kakao is not null)
);
create unique index if not exists bj_members_nick on bj_members (lower(nickname)) where nickname <> '';
create table if not exists bj_banned_people (person text primary key, at bigint not null, note text not null default '');
create table if not exists bj_sessions (
  token text primary key,                   -- sha256(세션 열쇠)
  member text not null references bj_members(id) on delete cascade,
  created bigint not null, seen bigint not null, expires bigint not null
);
create index if not exists bj_sessions_member on bj_sessions (member);
create table if not exists bj_tickets (       -- 카카오 로그인 뒤 사이트로 넘기는 표(login, 2분) · 비밀번호 새로 정하기 표(reset, 10분) — 한 번만
  token text primary key, kind text not null check (kind in ('login', 'reset')),
  member text not null references bj_members(id) on delete cascade, host text not null default '', expires bigint not null
);
create table if not exists bj_oauth_states (state text primary key, host text not null, path text not null, expires bigint not null);
create table if not exists bj_verifications (  -- 본인인증 번호(포트원 identityVerificationId) — join: 가입 · find: 아이디·비밀번호 찾기
  id text primary key, purpose text not null check (purpose in ('join', 'find')),
  member text references bj_members(id) on delete cascade, created bigint not null, done bigint
);
create table if not exists bj_comments (
  id text primary key,
  album text not null references bj_albums(id) on delete cascade,
  post text not null references bj_posts(id) on delete cascade,
  member text not null references bj_members(id) on delete cascade,
  text text not null,
  created bigint not null,
  state text not null default 'visible' check (state in ('visible', 'deleted')),
  deleted_by text
);
create index if not exists bj_comments_post on bj_comments (post, created);
create index if not exists bj_comments_album on bj_comments (album, state);
create index if not exists bj_comments_member on bj_comments (member);
create table if not exists bj_album_blocks (   -- 앨범 주인이 막은 회원(그 앨범에서만)
  album text not null references bj_albums(id) on delete cascade,
  member text not null references bj_members(id) on delete cascade,
  at bigint not null, primary key (album, member)
);
create table if not exists bj_reports (
  comment text not null references bj_comments(id) on delete cascade,
  reporter text not null references bj_members(id) on delete cascade,
  reason text not null default '', at bigint not null, primary key (comment, reporter)
);
alter table bj_members enable row level security;
alter table bj_banned_people enable row level security;
alter table bj_sessions enable row level security;
alter table bj_tickets enable row level security;
alter table bj_oauth_states enable row level security;
alter table bj_verifications enable row level security;
alter table bj_comments enable row level security;
alter table bj_album_blocks enable row level security;
alter table bj_reports enable row level security;
revoke all on bj_members, bj_banned_people, bj_sessions, bj_tickets, bj_oauth_states, bj_verifications, bj_comments, bj_album_blocks, bj_reports from anon, authenticated;
grant select, insert, update, delete on bj_members, bj_banned_people, bj_sessions, bj_tickets, bj_oauth_states, bj_verifications, bj_comments, bj_album_blocks, bj_reports to service_role;

-- 사진(원본 크기 줄인 것·작은 그림)과 미리 만든 목록 snap/feed.json
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bakje', 'bakje', true, 15728640, array['image/jpeg', 'application/json'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- 2026-11-05 bakje_post_kind_sso: 앨범 사이 로그인 이어 주기(서버 쿠키 bj_sso — 한 번 로그인하면 다른 DJ 앨범 주소에서도)
alter table bj_tickets drop constraint if exists bj_tickets_kind_check;
alter table bj_tickets add constraint bj_tickets_kind_check check (kind in ('login', 'reset', 'sso'));

-- 2026-11-05 bakje_dj_accounts: DJ 계정(회원가입 때 청취자/DJ, DJ 는 등록 코드로 앨범을 계정에 잇는다 — 주인 기기 대신). 앨범마다 결제 끝나는 날(비우면 시범 — 검사 안 함).
alter table bj_members add column if not exists role text not null default 'listener';
alter table bj_members drop constraint if exists bj_members_role_check;
alter table bj_members add constraint bj_members_role_check check (role in ('listener', 'dj'));
create table if not exists bj_album_owners (
  album text not null references bj_albums(id) on delete cascade,
  member text not null references bj_members(id) on delete cascade,
  created bigint not null,
  primary key (album, member)
);
create index if not exists bj_album_owners_member on bj_album_owners(member);
alter table bj_album_owners enable row level security;
revoke all on bj_album_owners from anon, authenticated;
grant all on bj_album_owners to service_role;
alter table bj_albums add column if not exists paid_until bigint;

-- 2026-11-05 bakje_billing: 계좌이체 이용권(신청 → 운영자 계좌로 이체 → 운영자가 휴대폰 운영자 화면에서 확인 → 이용 기간 연장, 30일 단위)
alter table bj_members add column if not exists is_admin boolean not null default false;
create table if not exists bj_settings (key text primary key, value jsonb not null, updated bigint not null default 0);
create table if not exists bj_orders (
  id text primary key,
  member text references bj_members(id) on delete set null,
  nick text not null default '',
  plan text not null check (plan in ('munchkin', 'album', 'bundle')),
  months int not null check (months between 1 and 12),
  amount int not null check (amount >= 0),
  payer text not null,
  album text references bj_albums(id) on delete set null,
  state text not null default 'pending' check (state in ('pending', 'paid', 'rejected', 'canceled')),
  created bigint not null,
  sent bigint,
  done bigint,
  note text not null default ''
);
create index if not exists bj_orders_member on bj_orders(member, created desc);
create index if not exists bj_orders_state on bj_orders(state, created desc);
create table if not exists bj_entitlements (
  member text not null references bj_members(id) on delete cascade,
  product text not null check (product in ('munchkin', 'album')),
  until bigint not null,
  primary key (member, product)
);
alter table bj_settings enable row level security;
alter table bj_orders enable row level security;
alter table bj_entitlements enable row level security;
revoke all on bj_settings, bj_orders, bj_entitlements from anon, authenticated;
grant all on bj_settings, bj_orders, bj_entitlements to service_role;
insert into bj_settings (key, value, updated) values ('billing', '{"bank":"","number":"","holder":"","prices":{"munchkin":3000,"album":0,"bundle":5000}}'::jsonb, 0) on conflict (key) do nothing;

-- 2026-11-05 bakje_billing_addon: 1년 할인 가격(bj_settings billing.year) · 남은 기간에 맞춰 추가(add-album · add-munchkin, months 0, until_to)
alter table bj_orders drop constraint if exists bj_orders_plan_check;
alter table bj_orders add constraint bj_orders_plan_check check (plan in ('munchkin', 'album', 'bundle', 'add-album', 'add-munchkin'));
alter table bj_orders drop constraint if exists bj_orders_months_check;
alter table bj_orders add constraint bj_orders_months_check check (months between 0 and 12);
alter table bj_orders add column if not exists until_to bigint;

-- 2026-11-05 bakje_ops_push: 운영자 앱(입금 확인, 사이트 /ops/ 홈 화면 앱) 푸시 알림 받는 기기. VAPID 열쇠는 bj_settings "vapid"(bakje-billing 이 처음 쓸 때 만든다)
create table if not exists bj_push_subs (
  id text primary key,
  member text not null references bj_members(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  label text not null default '',
  created bigint not null,
  ok bigint
);
create index if not exists bj_push_subs_member on bj_push_subs(member);
alter table bj_push_subs enable row level security;
revoke all on bj_push_subs from anon, authenticated;
grant all on bj_push_subs to service_role;

-- 2026-11-05 bakje_replies_notes: 답글(한 단계) · DJ 알림(하트·댓글·답글) — 함수 bakje-social
alter table bj_comments add column if not exists parent text references bj_comments(id) on delete set null;
create index if not exists bj_comments_parent on bj_comments(parent);
create table if not exists bj_notes (
  id bigserial primary key,
  album text not null references bj_albums(id) on delete cascade,
  kind text not null check (kind in ('heart', 'comment', 'reply')),
  post text not null references bj_posts(id) on delete cascade,
  member text references bj_members(id) on delete set null,
  voter text,
  nick text not null default '',
  text text not null default '',
  comment text,
  created bigint not null
);
create index if not exists bj_notes_album on bj_notes(album, created desc);
create index if not exists bj_notes_heart on bj_notes(post, voter) where kind = 'heart';
alter table bj_notes enable row level security;
revoke all on bj_notes from anon, authenticated;
grant all on bj_notes to service_role;
grant usage, select on sequence bj_notes_id_seq to service_role;

-- 2026-11-05 munchkin_accounts: 먼치킨 계정 — 먼치킨 프로그램(봇·송출)도 같은 회원 계정(bj_members)으로 로그인한다(함수 bakje v9 · bakje-billing v4).
--  bj_member_devices: 로그인한 먼치킨 기기(junlive_devices.id = 기기 공개 키 sha256 hex) ↔ 회원. 입금 확인으로 새 앨범이 생기면 그 회원의 봇 기기를 bj_bots 에 잇는다.
--  bj_app_logins: 프로그램 카카오 로그인 자리(10분) — 프로그램이 비밀 값의 sha256 만 보내고(secret), 브라우저에서 로그인한 회원이 승인하면(member) 프로그램이 비밀 값으로 세션을 받아 간다.
--  bj_orders want_*: 앨범이 없는 DJ 의 새 추억앨범 신청(주소 이름 · 퓨니코드 주소 · 앨범 이름) — 운영자가 입금을 확인하면 앨범·주소가 저절로 생긴다.
create table if not exists bj_member_devices (
  device text primary key,                  -- junlive_devices.id(기기 공개 키 sha256 hex)
  member text not null references bj_members(id) on delete cascade,
  program text not null default 'bot' check (program in ('bot', 'studio')),
  created bigint not null,
  seen bigint not null
);
create index if not exists bj_member_devices_member on bj_member_devices(member);
create table if not exists bj_app_logins (
  id text primary key,                      -- 'app-' + 20자
  secret text not null,                     -- sha256(프로그램이 만든 비밀 값) hex
  member text references bj_members(id) on delete cascade,   -- 승인한 회원(아직이면 null)
  created bigint not null,
  expires bigint not null
);
alter table bj_orders add column if not exists want_host text;    -- 새 앨범 주소(퓨니코드, 예: xn--qh3bm70b.xn--s22bu18a0ub.com)
alter table bj_orders add column if not exists want_label text;   -- 주소 이름(예: 밤톨)
alter table bj_orders add column if not exists want_name text;    -- 앨범 이름(예: 밤톨 추억앨범)
create index if not exists bj_orders_want_host on bj_orders(want_host) where want_host is not null;
alter table bj_member_devices enable row level security;
alter table bj_app_logins enable row level security;
revoke all on bj_member_devices, bj_app_logins from anon, authenticated;
grant all on bj_member_devices, bj_app_logins to service_role;

-- 2026-11-23 bakje_card_pay: 이용권 카드 결제(포트원 V2 · KG이니시스 — 함수 bakje-billing v6). 지금 신청 0건이라 안전. 함수보다 먼저 적용한다.
--  bj_orders pay: 'bank'(계좌이체 — 지금까지의 신청 모두) | 'card' · pay_id: 포트원 paymentId('mk-' + 신청 번호, 한 신청 = 한 결제 번호)
--  pay_at: 카드 결제가 끝난 때 · pay_channel: 포트원이 알려 준 채널 종류(TEST / LIVE) · test_only: 심사 보기로 만든 신청(어떤 결제가 와도 이용권 없음)
--  state 'test': 테스트 결제(실제 결제 아님 — 이용권·앨범 없음). munchkin-pass·boughtYearly 는 state 'paid' 만 보므로 저절로 빠진다.
--  bj_settings "card": 카드 단추를 누구에게(on off|testers|all) · mode test|live · 채널 키(비밀 아님) · 심사 계정 login_id. billing 과 따로(ops-billing 이 billing 을 통째로 새로 쓴다).
--  카드 결제 때 결제하는 분 이름·휴대폰·이메일은 이 표에 두지 않는다(화면 → 결제창으로만).
alter table bj_orders add column if not exists pay text not null default 'bank';
alter table bj_orders drop constraint if exists bj_orders_pay_check;
alter table bj_orders add constraint bj_orders_pay_check check (pay in ('bank', 'card'));
alter table bj_orders add column if not exists pay_id text;            -- 포트원 paymentId
create unique index if not exists bj_orders_pay_id on bj_orders(pay_id) where pay_id is not null;
alter table bj_orders add column if not exists pay_at bigint;           -- 결제 끝난 때
alter table bj_orders add column if not exists pay_channel text;        -- 포트원이 알려 준 채널 종류 TEST / LIVE · NONE = 포트원에 결제가 없는 것을 확인하고 정리함(다시 묻지 않음)
alter table bj_orders add column if not exists test_only boolean not null default false;  -- 심사 보기로 만든 신청(어떤 결제가 와도 이용권 없음)
alter table bj_orders drop constraint if exists bj_orders_state_check;
alter table bj_orders add constraint bj_orders_state_check check (state in ('pending', 'paid', 'rejected', 'canceled', 'test'));
insert into bj_settings (key, value, updated)
  values ('card', '{"on":"off","mode":"test","channelKey":"","testers":["inicistest"]}'::jsonb, 0) on conflict (key) do nothing;

-- 2026-11-25 bakje_beta: 추억앨범 베타테스터 10명 추가 모집(함수 bakje-beta v1). 함수보다 먼저 적용한다(되돌리기는 마이그레이션 파일 머리 주석).
--  되돌려도 뽑혀서 생긴 앨범(bj_albums note '베타테스터 …')과 jl_watch_alerts 줄(key 'beta-apply')은 남아요.
--  bj_beta_apps: 베타 신청(회원마다 한 줄 — 다시 보내면 그 줄을 고친다). 읽기·쓰기는 서버 함수(service_role)만 — RLS 켜고 정책 없음.
--   id 'b' + 11자 · member 먼치킨 계정 · nick 계정 닉네임 · spoon_nick 적은 스푼 닉네임 · want_label 주소 이름 · want_host 주소(퓨니코드)
--   want_name 앨범 이름 · msg 하고 싶은 말 · photos 첨부 사진 경로(bakje-beta 칸의 '<member>/<12자>.<webp|jpg|png>', 3~10장)
--   state wait(기다림) | picked(뽑힘 — 앨범이 생김) | passed(넘김 — 신청한 분 화면엔 모집 중엔 기다림) | canceled(취소)
--   created 신청 때 · decided 정한 때(뽑기·넘기기·취소) · album 뽑혀서 생긴 앨범 번호
--   모집 끝 정리(ops-purge): 안 뽑힌 줄(wait·passed·canceled)은 통째로 지우고, 뽑힌 줄은 사진·하고 싶은 말·계정 닉네임(nick)을 비운다(스푼 닉네임·주소·앨범 이름만 남음).
--  bj_beta_claim: 뽑기 자리 잡기 — 한 번에 하나(advisory lock). wait·passed 인지, 뽑힌 수가 seats 보다 적은지 보고 picked 로. 'ok' | 'full' | 'state'.
--  bakje-beta 칸: 비공개(public false), 장당 5MB, webp·jpeg·png 만. 화면은 함수가 주는 서명 올리기 주소로만 올리고, 운영자 앱은 1시간짜리 서명 보기 주소로만 본다.
--  bj_settings "beta": {open, seats:10, until:2026-12-31 23:59:59(한국), closedAt} — 없을 때만 넣는다.
create table if not exists bj_beta_apps (
  id text primary key,                                           -- 'b' + 11자
  member text not null unique references bj_members(id) on delete cascade,
  nick text,                                                     -- 먼치킨 계정 닉네임(신청 때)
  spoon_nick text not null,                                      -- 적은 스푼 닉네임
  want_label text not null,                                      -- 주소 이름(예: 먼치)
  want_host text not null,                                       -- 주소(퓨니코드, <이름>.xn--s22bu18a0ub.com)
  want_name text not null,                                       -- 앨범 이름
  msg text,                                                      -- 하고 싶은 말(100자 · 정리 때 비우거나 줄째 지움)
  photos text[] not null default '{}',                           -- 첨부 사진 경로(bakje-beta 칸)
  state text not null default 'wait' check (state in ('wait', 'picked', 'passed', 'canceled')),
  created bigint not null,
  decided bigint,
  album text references bj_albums(id) on delete set null
);
create index if not exists bj_beta_apps_state on bj_beta_apps(state, created desc);
create index if not exists bj_beta_apps_want_host on bj_beta_apps(want_host);
alter table bj_beta_apps enable row level security;
revoke all on bj_beta_apps from anon, authenticated;
grant all on bj_beta_apps to service_role;

create or replace function bj_beta_claim(p_id text, p_seats int, p_now bigint)
  returns text
  language plpgsql
  set search_path = public
as $$
declare
  cur text;
  n int;
begin
  perform pg_advisory_xact_lock(hashtext('bj_beta'));
  select state into cur from bj_beta_apps where id = p_id for update;
  if cur is null or cur not in ('wait', 'passed') then
    return 'state';
  end if;
  select count(*) into n from bj_beta_apps where state = 'picked';
  if n >= p_seats then
    return 'full';
  end if;
  update bj_beta_apps set state = 'picked', decided = p_now where id = p_id;
  return 'ok';
end;
$$;
revoke all on function bj_beta_claim(text, int, bigint) from public, anon, authenticated;
grant execute on function bj_beta_claim(text, int, bigint) to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bakje-beta', 'bakje-beta', false, 5242880, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

insert into bj_settings (key, value, updated)
  values ('beta', '{"open":false,"seats":10,"until":1798729199000,"closedAt":null}'::jsonb, 0) on conflict (key) do nothing;

-- 2026-11-25 bakje_cash_receipt: 계좌이체 이용권 현금영수증 받을 번호(선택 — 함수 bakje-billing v7). 함수보다 먼저 적용한다.
--  손님이 "입금했어요"를 누를 때 원하면 적는다 → 운영자가 입금을 확인한 뒤 손택스로 발급(이용권은 모두 10만 원 밑이라 원할 때만).
--  receipt_kind: 'personal'(개인 소득공제) | 'business'(사업자 지출증빙) · receipt_no: 숫자만(휴대폰 번호·현금영수증 카드 번호 또는 사업자등록번호). 둘 다 null 이면 받지 않음.
--  번호는 운영자 목록에만 보이고, 회원 답·운영자 알림(디스코드·푸시)·함수 기록에는 넣지 않는다.
alter table bj_orders add column if not exists receipt_kind text;   -- 'personal' | 'business'
alter table bj_orders add column if not exists receipt_no text;     -- 숫자만(하이픈·빈칸 뺌)
alter table bj_orders drop constraint if exists bj_orders_receipt_kind_check;
alter table bj_orders add constraint bj_orders_receipt_kind_check check (receipt_kind is null or receipt_kind in ('personal', 'business'));

-- 2026-11-26 bakje_beta_v2: 추억앨범 베타 신청을 쉽게(안 A — 함수 bakje-beta v2). schema.sql 맨 끝 구역과 같은 내용(마이그레이션 이름 bakje_beta_v2).
--  새 신청 화면은 주소 이름·앨범 이름을 받지 않고, 뽑힌 분이 나중에 정한다(함수 claim). 옛 화면은 계속 보낼 수 있다.
--  → bj_beta_apps 의 want_label·want_host·want_name 이 비어 있을 수 있게 not null 을 푼다. 셋은 함께 비거나 함께 찬다(bj_beta_apps_want_all).
--  다시 돌려도 된다(drop not null 은 이미 풀려 있어도 오류 없음 · 제약은 지우고 다시 만든다).
-- 순서: ① 이 마이그레이션 → ② 함수 bakje-beta v2 올리기(verify_jwt false) → get_edge_function 으로 한국어 글 확인 · GET …/bakje-beta/health 가 {ok:true, v:2}
--  → ③ 먼치킨.com 새 신청 화면(먼치킨.com/beta) · 봇·송출 0.23.6.
--  v1 함수는 주소 셋을 늘 채우므로 ①만 먼저 올려도 그대로 돈다. 거꾸로 ②를 먼저 올리면 주소 없는 신청이 not null 에 막혀 503.
-- 되돌리기(v1 로): 먼저 함수를 v1 로 되돌리고 새 화면을 내린 뒤, 주소가 빈 신청이 없을 때만(있으면 그분이 주소를 정하거나 신청을 정리한 뒤):
--  select count(*) from bj_beta_apps where want_label is null or want_host is null or want_name is null;   -- 0 이어야 함
--  alter table bj_beta_apps drop constraint if exists bj_beta_apps_want_all;
--  alter table bj_beta_apps alter column want_label set not null, alter column want_host set not null, alter column want_name set not null;
--  notify pgrst, 'reload schema';
alter table bj_beta_apps alter column want_label drop not null;
alter table bj_beta_apps alter column want_host drop not null;
alter table bj_beta_apps alter column want_name drop not null;
alter table bj_beta_apps drop constraint if exists bj_beta_apps_want_all;
alter table bj_beta_apps add constraint bj_beta_apps_want_all check ((want_label is null and want_host is null and want_name is null) or (want_label is not null and want_host is not null and want_name is not null));

-- 2026-11-28 bakje_ambassadors: 먼치킨 엠베서더(사용자 "디제이 몇 명을 뽑아 엠베서더 권한 — 먼치킨도 추억앨범도 전부 무료").
--  운영자가 운영자 앱 "회원" 탭에서 주고 푼다(함수 bakje-billing ops-amb). 줄이 있으면 엠베서더, 풀면 줄을 지운다.
--  엠베서더인 동안: 먼치킨·송출 이용권(munchkin-pass)이 늘 있음 · 가진 추억앨범은 결제 끝나는 날이 지나도 씀(bakje·bakje-pick) · 댓글 표시 DJ(bakje-social).
--  이용권 줄(bj_entitlements)·앨범 결제 끝나는 날(bj_albums.paid_until)은 건드리지 않는다 — 풀면 그 자리에서 보통 회원과 같아진다.
-- 순서: ① 이 마이그레이션 → ② 함수 bakje · bakje-pick · bakje-social · bakje-billing 올리기(모두 verify_jwt false) → ③ 운영자 앱·먼치킨.com·추억앨범 화면.
--  함수가 먼저 올라가면 이 표가 없어 엠베서더를 묻는 곳이 503 이 된다(그래서 꼭 이것부터).
-- 되돌리기: 함수를 앞 판으로 되돌린 뒤 drop table if exists bj_ambassadors;
create table if not exists bj_ambassadors (
  member text primary key references bj_members(id) on delete cascade,
  since bigint not null,
  note text not null default '',
  by_member text references bj_members(id) on delete set null
);
alter table bj_ambassadors enable row level security;
revoke all on bj_ambassadors from anon, authenticated;
grant all on bj_ambassadors to service_role;

-- 2026-11-28 bakje_op_messages(마이그레이션 20261128_bakje_op_messages 와 같은 내용): 운영자 메시지(사용자 "먼치킨 쓰는 사람들한테 개인적으로 봇에 메세지 … 답장 기능 없이 내가 메세지 보내고, 그 사람이 확인하기 누르면 나한테 확인했음").
--  운영자가 운영자 앱 "회원" 탭에서 회원 한 명에게 글(1~500자, 줄바꿈 됨)을 보낸다(함수 bakje-billing v17 ops-msg-send). 답장은 없다.
--  DJ 의 먼치킨 봇(0.24.2~)은 켜져 있는 동안 5분마다 보내는 상태 한 줄(함수 spoon-link v10 report — 본 줄 저장소)의 답으로 그 회원의 최근 7일 메시지를 받는다
--  (서버 호출 수는 늘지 않는다). 처음 실린 때 delivered 를 채운다. DJ 가 [확인했어요]를 누르면 bakje-billing op-msg-seen → seen 을 채우고 운영자 휴대폰에 푸시(처음 한 번만).
--  30일 지난 줄은 bakje-billing 이 가끔(2%) 지운다. 청취자 정보는 없다(운영자가 쓴 글과 때만).
--  id 번호(자동) · member 받는 회원 · body 글 · created 보낸 때(ms — bj 표들과 같음) · by_member 보낸 운영자 · delivered 봇에 처음 닿은 때 · seen [확인했어요] 누른 때
--  읽기·쓰기는 서버 함수(service_role)만 — RLS 켜고 정책 없음.
-- 순서: ① 이 마이그레이션 → ② 함수 bakje-billing v17 → ③ 함수 spoon-link v10(본 줄 저장소, get_edge_function 으로 한국어 글 확인) → ④ 운영자 앱(박제관 deploy.cjs) → ⑤ 봇 0.24.2.
--  함수가 먼저 올라가면 이 표가 없어 bakje-billing 의 메시지 동작이 503 이 된다(spoon-link report 는 msgs 칸 없이 {ok:true} — 봇은 그대로 돈다). 그래서 꼭 이것부터.
-- 되돌리기(보낸 메시지가 모두 사라져요): 함수 bakje-billing·spoon-link 를 앞 판으로 되돌린 뒤 drop table if exists bj_op_messages;
create table if not exists bj_op_messages (
  id bigint generated always as identity primary key,
  member text not null references bj_members(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created bigint not null,
  by_member text references bj_members(id) on delete set null,
  delivered bigint,
  seen bigint
);
create index if not exists bj_op_messages_member on bj_op_messages(member, created desc);
create index if not exists bj_op_messages_created on bj_op_messages(created);
alter table bj_op_messages enable row level security;
revoke all on bj_op_messages from anon, authenticated;
grant all on bj_op_messages to service_role;
grant usage, select on sequence bj_op_messages_id_seq to service_role;

-- 2026-11-28 bakje_op_messages_all(마이그레이션 20261128_bakje_op_messages_all 과 같은 내용): 운영자 전체 메시지(사용자 "운영자 페이지에서 전체 메세지도 가능하게") — 함수 bakje-billing v18 ops-msg-send-all.
--  받는 사람(먼치킨 봇을 쓰는 회원 — 운영자·막힌 회원은 빼고)마다 bj_op_messages 에 한 줄씩 넣고(fan-out), 같은 묶음 번호 batch('b' + 11자)를 적는다.
--  batch null = 한 사람에게 보낸 것(지금까지의 줄 모두). 봇·spoon-link 는 바뀌지 않는다(회원마다 자기 줄을 그대로 받음).
--  묶음 메시지는 DJ 가 [확인했어요]를 눌러도 운영자 푸시를 보내지 않는다(seen 은 적음). 운영자 앱은 batch 로 묶어 보이고 ops-msg-del {batch} 로 한꺼번에 지운다.
-- 순서: ① bakje_op_messages(먼저 — 표) → ② 이 마이그레이션 → ③ 함수 bakje-billing v18 → ④ 운영자 앱.
--  v17 함수는 batch 칸을 모르니 이것만 먼저 적용해도 그대로 돈다. 거꾸로 v18 을 먼저 올리면 전체 메시지 보내기·묶음 지우기가 503(칸이 없음).
-- 되돌리기: 함수를 v17 로 되돌린 뒤(전체 메시지로 들어간 줄도 지우려면 먼저 delete from bj_op_messages where batch is not null;)
--  drop index if exists bj_op_messages_batch; alter table bj_op_messages drop column if exists batch; notify pgrst, 'reload schema';
alter table bj_op_messages add column if not exists batch text;
create index if not exists bj_op_messages_batch on bj_op_messages(batch) where batch is not null;

notify pgrst, 'reload schema';

-- ==== bakje_letters (2026-12-09) ====
-- 마이그레이션 20261209_bakje_letters 와 같은 내용. 지우기 예약은 20261209_bakje_letters_cron(함수 bakje-letter 를 올린 뒤).
-- 2026-12-09 bakje_letters: 추억앨범 편지함(청취자 → DJ 편지 · 사진 1장 + 글 300자 · DJ 가 방송 중일 때만 받고 방송이 끝나면 지움 — 12/9 사용자). schema.sql 맨 끝 구역과 같은 내용(마이그레이션 이름 bakje_letters).
-- 순서: ① 이 마이그레이션 → ② 함수 bakje-letter 올리기(verify_jwt false) → get_edge_function 으로 한국어 글 확인 · GET health
--       → ③ 20261209_bakje_letters_cron.sql(지우기 예약 — 함수가 먼저 있어야 함).
-- 되돌리기(편지·사진이 모두 사라져요):
--  select cron.unschedule('bj-letters-sweep');
--  drop function if exists bj_letters_tick(); drop function if exists bj_letters_due();
--  drop function if exists bj_letters_box(text); drop function if exists bj_album_live(text); drop function if exists bj_storage_bytes();
--  drop table if exists bj_letter_blocks; drop table if exists bj_letters;
--  사진 칸 bakje-letters 는 안의 파일을 먼저 비운 뒤(함수 sweep 또는 대시보드 Storage) 대시보드에서 칸을 지운다(storage 표를 SQL 로 직접 지우지 않는다).
--  delete from bj_meta where key in ('letters', 'letters-live'); delete from junlive_secrets where key = 'bj_letters_sweep';
--
--  bj_letters: 편지 한 통. 읽기·쓰기는 서버 함수(service_role)만 — RLS 켜고 정책 없음.
--   id 12자 · album 받는 앨범 · member 로그인해서 보냈으면 회원 번호(아니면 null) · voter 손님 기기 표시(바꾼 값, 막기용)
--   kind nick(먼치킨 닉네임) | anon(익명) | custom(직접 쓴 이름) · name 보일 이름(익명은 '')
--   text 글(300자까지) · photo 사진 경로(bakje-letters 칸의 '<album>/<id>.jpg', 없으면 null) · photo_w/photo_h 사진 크기
--   paper 편지지 색 · state up(사진 올리는 중 — DJ 에게 안 보임) | new | read | used(배경으로·사진 저장함)
--   created 받은 때(ms) · expires 안전망(created + 하루 — 보통은 방송이 끝나면 그 전에 지움)
--  bj_letter_blocks: DJ 가 막은 사람(앨범마다). who = 회원 번호(m…) 또는 'v:' + 손님 기기 표시.
--  bj_letters_box(앨범): 화면·송출·봇이 함수 호출 없이 부르는 살피기 — {open, mode, n(새 편지 수), last(마지막 편지 때), live(DJ 가 방송 중)}. 글·이름·사진은 안 내놓는다.
--  bj_album_live(앨범): DJ 가 방송 중인가 — 편지는 방송 중에만 받는다(함수 start 가 묻는다). service_role 만(살피기 rpc 안에서는 씀).
--  bj_letters_due() · bj_letters_tick(): 방송이 끝난 앨범(방송 중 표시 10분 없음)을 찾고, 예약 작업이 5분마다 부른다. service_role 만.
--  bj_storage_bytes(): 저장소 전체 크기(바이트) — 800MB 넘으면 함수가 사진만 잠깐 안 받는다. service_role 만.
--  bj_meta (album, 'letters'): {off, mode:'member'|'anyone', at} — 없으면 열림·로그인한 사람만.
--  bj_meta (album, 'letters-live'): {liveAt(송출이 알린 방송 중 때), seen(예약 작업이 본 방송 중 때)} — 설정과 따로 둔다.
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

-- 방송 중(12/9 사용자 "방송 중일 때만 받는거고 방송 종료되면 사라지는걸로 하자"):
--  ① 앨범 주인 기기(bj_album_owners → bj_member_devices) 또는 앨범에 이은 봇(bj_bots.album)의 상태 한 줄(jl_bot_status —
--     봇이 방송에 들어가거나 나오면 몇 초 안에, 그 밖엔 5분마다 보냄)이 7분 안에 live
--  ② 송출이 7분 안에 "방송 중" 을 알림(bj_meta 'letters-live' liveAt — 함수 bakje-letter live, 방송 중 5분마다) — 봇 없이 송출만 켠 DJ
create or replace function bj_album_live(p_album text)
  returns boolean
  language sql
  stable
  security definer
  set search_path = public
as $$
  select exists (
    select 1 from jl_bot_status s
    where s.at > now() - interval '7 minutes'
      and s.report->'live' = 'true'::jsonb
      and s.device_id in (
        select d.device from bj_album_owners o join bj_member_devices d on d.member = o.member where o.album = p_album
        union
        select b.id from bj_bots b where b.album = p_album)
  ) or coalesce((select (value->>'liveAt')::bigint from bj_meta where album = p_album and key = 'letters-live'), 0)
       > (extract(epoch from now()) * 1000)::bigint - 420000;
$$;
revoke execute on function bj_album_live(text) from public, anon, authenticated;
grant execute on function bj_album_live(text) to service_role;

-- 열림 = 앨범 active + (결제 끝나는 날 안 지남 또는 주인 중 엠베서더 — bakje-pick albumRow 와 같음) + 편지함 끄지 않음 · live = 방송 중(편지는 방송 중에만 받음)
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
    jsonb_build_object('open', false, 'mode', 'member', 'n', 0, 'last', 0, 'live', false)
  else jsonb_build_object(
    'open', (select a.state = 'active'
                    and (a.paid_until is null or a.paid_until >= (select t from now_ms)
                         or exists (select 1 from bj_album_owners o join bj_ambassadors b on b.member = o.member where o.album = p_album))
             from a)
            and coalesce((select (value->>'off')::boolean from m), false) = false,
    'mode', case when (select value->>'mode' from m) = 'anyone' then 'anyone' else 'member' end,
    'n', (select count(*) from bj_letters where album = p_album and state = 'new' and expires > (select t from now_ms)),
    'last', coalesce((select max(created) from bj_letters where album = p_album and state <> 'up'), 0),
    'live', bj_album_live(p_album)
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

-- 방송이 끝난 앨범: 편지가 있는데 지금 방송 중이 아니고, 마지막으로 방송 중이던 때(마지막 편지 · 예약 작업이 본 방송 중 seen ·
--  송출 liveAt 중 늦은 것)에서 10분이 지남 — 잠깐 끊겼다 다시 이어져도 편지가 사라지지 않게
create or replace function bj_letters_due()
  returns setof text
  language sql
  stable
  security definer
  set search_path = public
as $$
  select l.album from bj_letters l
  group by l.album
  having not bj_album_live(l.album)
     and greatest(max(l.created),
                  coalesce((select greatest(coalesce((m.value->>'seen')::bigint, 0), coalesce((m.value->>'liveAt')::bigint, 0))
                            from bj_meta m where m.album = l.album and m.key = 'letters-live'), 0))
         < (extract(epoch from now()) * 1000)::bigint - 600000;
$$;
revoke execute on function bj_letters_due() from public, anon, authenticated;
grant execute on function bj_letters_due() to service_role;

-- 예약 작업(20261209_bakje_letters_cron, 5분마다): 편지가 있는 앨범이 방송 중이면 seen 을 적고, 지울 편지가 몇 통인지 돌려준다
--  (방송이 끝난 앨범 · 안전망 하루 지난 것 · 1시간 넘게 올리다 만 것). 0 이면 예약 작업이 함수를 부르지 않는다(함수 호출 수 아낌).
create or replace function bj_letters_tick()
  returns integer
  language plpgsql
  security definer
  set search_path = public
as $$
declare
  t bigint := (extract(epoch from now()) * 1000)::bigint;
  a text;
  n integer;
begin
  for a in select distinct album from bj_letters loop
    if bj_album_live(a) then
      insert into bj_meta (album, key, value) values (a, 'letters-live', jsonb_build_object('seen', t))
      on conflict (album, key) do update set value = bj_meta.value || jsonb_build_object('seen', t);
    end if;
  end loop;
  select count(*) into n from bj_letters l
   where l.album in (select bj_letters_due()) or l.expires < t or (l.state = 'up' and l.created < t - 3600000);
  return n;
end;
$$;
revoke execute on function bj_letters_tick() from public, anon, authenticated;
grant execute on function bj_letters_tick() to service_role;

-- 지우기 예약(20261209_bakje_letters_cron)이 함수에 보낼 열쇠 — 값은 DB 안에서만 만들고 어디에도 적지 않는다.
insert into junlive_secrets (key, value)
select 'bj_letters_sweep', replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
where not exists (select 1 from junlive_secrets where key = 'bj_letters_sweep');

notify pgrst, 'reload schema';

-- 2026-12-07 bakje_subs: 이용권 자동 갱신(카드 정기결제 — 함수 bakje-billing 합침 v20 · health v8). 올린 날: (비어 있음 — 올릴 때 적기). 함수보다 먼저 적용하고 함수는 곧바로 이어 올린다.
--  bj_subs: 자동 갱신 하나 = 한 줄. 켜진 자동 갱신(ready·active·failing)은 회원마다 하나(bj_subs_one — 먼치킨 + 추억앨범 묶음이 두 제품을 덮어서 제품마다가 아니라 회원마다).
--   state ready = 카드 등록 전(하루 지나도 ready 면 예약 작업이 canceled 로 정리) · active = 켜짐 · failing = 결제가 안 돼 다음 날 다시(3번까지)
--   · stopped = 멈춤(기간은 원래 날에 끝남) · canceled = 끔(남은 기간 그대로). 회원이 탈퇴하면 member 는 null(예약 작업이 결제하지 않고 빌링키를 지움).
--   billing_key·customer 는 앱(함수) 쪽 AES-GCM 으로 잠근 값(열쇠 = 함수 비밀 값 SUB_DATA_KEY) — 답·기록·알림·오류 글에 내지 않고, Claude 가 SELECT 하지 않는 칸.
--   key_hash = sha256(빌링키): 같은 빌링키를 두 구독에 못 붙임(bj_subs_key — 포트원에서 지운 것 key_gone 은 빠짐). 다음 결제 차례 찾기는 bj_subs_due(next_at).
--  bj_orders sub·sub_cycle: 자동 갱신 회차 신청(그 구독 · 몇 번째 회차). bj_orders_sub_once = 한 회차에 paid·test 한 번만(두 번째 성공이 와도 기간은 한 번).
--  bj_orders granted: 카드 결제(paid)로 이용 기간을 늘린 때 — 비어 있으면 예약 작업(renew-run)이 15분 뒤 다시 늘린다(paid 와 늘리기 사이에 끊긴 것 — DB 검토 I1).
--  bj_settings "card": subOn(자동 갱신 단추 누구에게 off|testers|all)·billChannelKey(정기결제 채널 키 — 비밀 아님)를 없을 때만 더한다(지금 값은 그대로).
--  예약 작업(pg_cron bj-renew)은 마이그레이션 bakje_renew_cron(따로).
create table if not exists bj_subs (
  id text primary key,                                   -- 's' + 11자
  member text references bj_members(id) on delete set null,
  plan text not null check (plan in ('munchkin', 'album', 'bundle')),
  months int not null check (months in (1, 12)),
  amount int not null check (amount > 0),                -- 동의한 금액(회차마다 min(이 값, 지금 가격))
  album text references bj_albums(id) on delete set null,
  state text not null default 'ready' check (state in ('ready', 'active', 'failing', 'stopped', 'canceled')),
  billing_key text,                                      -- 암호화한 빌링키 — 답·기록에 안 냄, Claude SELECT 금지 칸
  key_hash text,                                         -- sha256(빌링키) — 같은 빌링키 두 번 막기
  key_gone boolean not null default true,                -- 포트원에서 지웠나(정리용)
  issue_id text,                                         -- 카드 등록 창에 준 번호
  card_label text not null default '',                   -- 화면용 "○○카드 ****1234"(포트원이 가려서 주는 값 — 있으면)
  customer text,                                         -- (6-4 2순위일 때만) 암호화한 이름·휴대폰·이메일 — Claude SELECT 금지 칸
  channel text,                                          -- TEST / LIVE
  test_only boolean not null default false,
  cycle int not null default 0,                          -- 끝낸 회차 수
  next_at bigint, tries int not null default 0, lock_at bigint, notice_at bigint, last_error text not null default '',
  agreed_at bigint, agreed_ver text not null default '', -- 동의한 때·동의 글 판
  created bigint not null, canceled bigint
);
create unique index if not exists bj_subs_one on bj_subs(member) where state in ('ready', 'active', 'failing');
create unique index if not exists bj_subs_key on bj_subs(key_hash) where key_hash is not null and key_gone = false;
create index if not exists bj_subs_due on bj_subs(next_at) where state in ('active', 'failing');
alter table bj_subs enable row level security;
revoke all on bj_subs from anon, authenticated;
grant all on bj_subs to service_role;
alter table bj_orders add column if not exists sub text references bj_subs(id) on delete set null;
alter table bj_orders add column if not exists sub_cycle int;
alter table bj_orders add column if not exists granted bigint;           -- 카드 결제로 이용 기간을 늘린 때(끊기면 예약 작업이 15분 뒤 다시 늘림 — 전체 검토 고침 5)
create unique index if not exists bj_orders_sub_once on bj_orders(sub, sub_cycle) where sub is not null and state in ('paid', 'test');
-- 이 칸이 생기기 전에 끝난 카드 결제(v6)는 늘린 것으로 본다(예약 작업이 다시 늘리지 않게)
update bj_orders set granted = done where state = 'paid' and pay = 'card' and granted is null;
-- 카드 설정에 정기결제 채널 키(비밀 아님)와 자동 갱신 단추 누구에게
update bj_settings set value = value || '{"subOn":"off","billChannelKey":""}'::jsonb where key = 'card' and not (value ? 'subOn');

-- [bakje_renew_cron] 예약 작업 bj-renew(자동 갱신, 10분마다) — 여기서는 실행하지 않는다. 적용 차례:
--   1) 마이그레이션 bakje_subs  2) 마이그레이션 bakje_gift  3) 함수 bakje-billing(합침 v20 · health v8) 곧바로 올리기
--   4) 함수를 올린 직후 위 granted 채우기 update("update bj_orders set granted = done where state = 'paid' and pay = 'card' and granted is null")를 한 번 더(검토 7 Minor 4 — 바뀐 줄 0 이면 끝)
--   5) 마이그레이션 bakje_renew_cron(supabase/migrations/20261207_bakje_renew_cron.sql: 열쇠 bj_renew_cron 만들기 + cron.schedule('bj-renew', …))
--   끄려면: select cron.unschedule('bj-renew');

-- 2026-12-07 bakje_gift: 운영자 이용권 선물(함수 bakje-billing 합침 v20 ops-gift — 1월 1일 미리 해 보기 ③-3). 올린 날: (비어 있음 — 올릴 때 적기). bakje_subs 다음 · 함수보다 먼저 적용한다.
--  bj_orders pay 에 'gift' 를 더한다(운영자 선물 — 금액 0 · 바로 paid · 먼치킨 이용권만). 지금 줄은 그대로(bank·card 만 있음).
--  계좌이체 확인(pay bank)·현금영수증·카드 확인과 예약 작업 다시 늘리기(pay card)는 pay 로 고르므로 선물은 섞이지 않는다.
--  되돌리기: 선물 줄(pay = 'gift')이 없을 때만 — alter table bj_orders drop constraint bj_orders_pay_check; alter table bj_orders add constraint bj_orders_pay_check check (pay in ('bank', 'card'));
alter table bj_orders drop constraint if exists bj_orders_pay_check;
alter table bj_orders add constraint bj_orders_pay_check check (pay in ('bank', 'card', 'gift'));

-- 2026-12-09 bakje_subs_monthly: 자동 갱신(정기결제)은 1개월만 — KG이니시스 검수 답 "정기결제는 월 단위만 가능"(12/9 사용자 회신: 1년 이용권은 1회 일반결제).
--  bj_subs.months 를 1 만 받게 좁힌다(예전 check months in (1, 12)). 서버 bakje-billing 도 sub-quote·sub-start 에서 12 를 400(SUB_YEAR_NO)으로 막는다.
--  1년 이용권 자체(bj_orders.months 12 — 계좌이체·카드 1회 결제)는 그대로.
--  적용 전 확인: select count(*) from bj_subs where months <> 1;  → 0 이어야 한다(12/9 확인: bj_subs 0줄 · card subOn off).
--  되돌리기: alter table bj_subs drop constraint bj_subs_months_check; alter table bj_subs add constraint bj_subs_months_check check (months in (1, 12));
alter table bj_subs drop constraint if exists bj_subs_months_check;
alter table bj_subs add constraint bj_subs_months_check check (months = 1);
