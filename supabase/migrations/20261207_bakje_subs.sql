-- 2026-12-07 bakje_subs: 이용권 자동 갱신(카드 정기결제 — 함수 bakje-billing 합침 v20 · health v8). 올린 날: (비어 있음 — 올릴 때 적기). 함수보다 먼저 적용하고 함수는 곧바로 이어 올린다.
-- schema.sql 맨 끝 구역과 같은 내용(마이그레이션 이름 bakje_subs). 예약 작업(pg_cron bj-renew)은 이 파일에 넣지 않는다(마이그레이션 bakje_renew_cron).
--  bj_subs: 자동 갱신 하나 = 한 줄. 켜진 자동 갱신(ready·active·failing)은 회원마다 하나(bj_subs_one — 먼치킨 + 추억앨범 묶음이 두 제품을 덮어서 제품마다가 아니라 회원마다).
--   state ready = 카드 등록 전(하루 지나도 ready 면 예약 작업이 canceled 로 정리) · active = 켜짐 · failing = 결제가 안 돼 다음 날 다시(3번까지)
--   · stopped = 멈춤(기간은 원래 날에 끝남) · canceled = 끔(남은 기간 그대로). 회원이 탈퇴하면 member 는 null(예약 작업이 결제하지 않고 빌링키를 지움).
--   billing_key·customer 는 앱(함수) 쪽 AES-GCM 으로 잠근 값(열쇠 = 함수 비밀 값 SUB_DATA_KEY) — 답·기록·알림·오류 글에 내지 않고, Claude 가 SELECT 하지 않는 칸.
--   key_hash = sha256(빌링키): 같은 빌링키를 두 구독에 못 붙임(bj_subs_key — 포트원에서 지운 것 key_gone 은 빠짐). 다음 결제 차례 찾기는 bj_subs_due(next_at).
--  bj_orders sub·sub_cycle: 자동 갱신 회차 신청(그 구독 · 몇 번째 회차). bj_orders_sub_once = 한 회차에 paid·test 한 번만(두 번째 성공이 와도 기간은 한 번).
--  bj_orders granted: 카드 결제(paid)로 이용 기간을 늘린 때 — 비어 있으면 예약 작업(renew-run)이 15분 뒤 다시 늘린다(paid 와 늘리기 사이에 끊긴 것 — DB 검토 I1).
--  bj_settings "card": subOn(자동 갱신 단추 누구에게 off|testers|all)·billChannelKey(정기결제 채널 키 — 비밀 아님)를 없을 때만 더한다(지금 값은 그대로).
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
