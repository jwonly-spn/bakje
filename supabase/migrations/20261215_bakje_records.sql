-- 먼치킨 로그인은 Supabase Auth 대신 bj_sessions를 쓴다.
-- API에서 표를 직접 읽을 수 없고 서버가 확인한 세션으로만 아래 RPC를 호출한다.
create table public.bj_plus_records (
  member text primary key references public.bj_members(id) on delete cascade,
  bot text check (octet_length(bot) <= 32768),
  live text check (octet_length(live) <= 32768),
  write_day date not null,
  writes smallint not null check (writes between 1 and 3)
);
alter table public.bj_plus_records enable row level security;
revoke all on public.bj_plus_records from public, anon, authenticated;
create policy bj_plus_owner on public.bj_plus_records for all
 using (member = current_setting('app.bj_records_member', true))
 with check (member = current_setting('app.bj_records_member', true));

-- RLS를 우회하는 서버 역할에서도 입력에 회원 번호가 없으며 읽기와 쓰기에 같은 본인 조건을 건다.
create function public.bj_records_sync(p_session text, p_program text, p_data text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  who text;
  today date := (now() at time zone 'Asia/Seoul')::date;
  used smallint;
  payload text;
begin
  if p_program is null or p_program not in ('bot','live') then raise exception 'bad program'; end if;
  select s.member into who from public.bj_sessions s join public.bj_members m on m.id=s.member
   where s.token=p_session and s.expires > extract(epoch from now())*1000 and m.state <> 'banned';
  if who is null then return jsonb_build_object('status',401); end if;
  perform set_config('app.bj_records_member', who, true);
  if p_data is null then
    select case when p_program='bot' then bot else live end into payload
      from public.bj_plus_records where member=who;
    return jsonb_build_object('status',200,'data',payload);
  end if;
  if octet_length(p_data) not between 1 and 32768 then return jsonb_build_object('status',413); end if;
  -- 두 PC가 동시에 저장해도 한 행의 잠금 안에서 횟수를 확인한다.
  insert into public.bj_plus_records as r(member,bot,live,write_day,writes)
    values(who,case when p_program='bot' then p_data end,case when p_program='live' then p_data end,today,1)
    on conflict(member) do update set
      bot=coalesce(excluded.bot,r.bot),live=coalesce(excluded.live,r.live),
      writes=case when r.write_day=today then r.writes+1 else 1 end,write_day=today
    where r.member=who and (r.write_day<>today or r.writes<3)
    returning writes into used;
  if used is null then return jsonb_build_object('status',429); end if;
  return jsonb_build_object('status',200,'left',3-used);
end;
$$;
revoke all on function public.bj_records_sync(text,text,text) from public,anon,authenticated;
grant execute on function public.bj_records_sync(text,text,text) to service_role;
grant select,insert,update on public.bj_plus_records to service_role;
