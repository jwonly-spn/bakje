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

-- 2026-11-23 bakje_subs: 이용권 자동 갱신(카드 정기결제 — 함수 bakje-billing v7). 지금 신청 1건·이용권 0 이라 안전. 함수 v7 보다 먼저 적용한다.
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
--   1) 마이그레이션 bakje_subs  2) 함수 bakje-billing v7 올리기  3) 마이그레이션 bakje_renew_cron(supabase/migrations/20261123_bakje_renew_cron.sql: 열쇠 bj_renew_cron 만들기 + cron.schedule('bj-renew', …))
--   끄려면: select cron.unschedule('bj-renew');
