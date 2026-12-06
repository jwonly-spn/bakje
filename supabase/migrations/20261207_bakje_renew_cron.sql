-- 2026-12-07 bakje_renew_cron: 자동 갱신 예약 작업 bj-renew(pg_cron, 10분마다). 함수 bakje-billing(합침 v20 · health v8)을 올린 뒤에 적용한다(bakje_subs·bakje_gift → 함수 → granted 채우기 한 번 더 → 이것). 올린 날: (비어 있음 — 올릴 때 적기).
-- 함수의 예약 결제 길 POST /bakje-billing/renew-run 을 부른다. 머리말 x-renew-key 가 junlive_secrets 의 bj_renew_cron 값과 같아야 통과(아니면 401).
-- 열쇠 값은 DB 안에서 gen_random_uuid 로만 만든다 — 이 파일에도 어디에도 적지 않는다.
-- pg_cron 의 cron.schedule(이름, …) 은 같은 이름이 이미 있으면 새로 만들지 않고 바꿔 쓰므로 여러 번 돌려도 작업은 하나다.
-- 끄려면(주석): select cron.unschedule('bj-renew');
insert into public.junlive_secrets (key, value)
select 'bj_renew_cron', replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
where not exists (select 1 from public.junlive_secrets where key = 'bj_renew_cron');

select cron.schedule('bj-renew', '*/10 * * * *', $$
  select net.http_post(
    url := 'https://aksegkhhugqvvaidgvro.supabase.co/functions/v1/bakje-billing/renew-run',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-renew-key', (select value from public.junlive_secrets where key = 'bj_renew_cron')),
    body := '{}'::jsonb, timeout_milliseconds := 60000);
$$);
