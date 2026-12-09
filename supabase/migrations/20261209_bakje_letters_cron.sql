-- 2026-12-09 bakje_letters_cron: 편지 7일 지우기 예약 bj-letters-sweep(pg_cron, 한 시간에 한 번 17분). 함수 bakje-letter 를 올린 뒤에 적용한다(bakje_letters → 함수 → 이것).
-- 함수의 POST /bakje-letter/sweep 을 부른다. 머리말 x-sweep-key 가 junlive_secrets 의 bj_letters_sweep 값과 같아야 통과(아니면 403).
-- 지우는 것: 받은 뒤 7일 지난 편지(사진 파일까지) · 사진을 올리다 만 편지(state up)로 1시간 지난 것.
-- 열쇠 값은 DB 안에서 gen_random_uuid 로만 만든다(20261209_bakje_letters) — 이 파일에도 어디에도 적지 않는다.
-- cron.schedule(이름, …) 은 같은 이름이 있으면 바꿔 쓰므로 여러 번 돌려도 작업은 하나다.
-- 끄려면(주석): select cron.unschedule('bj-letters-sweep');
select cron.schedule('bj-letters-sweep', '17 * * * *', $$
  select net.http_post(
    url := 'https://aksegkhhugqvvaidgvro.supabase.co/functions/v1/bakje-letter/sweep',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-sweep-key', (select value from public.junlive_secrets where key = 'bj_letters_sweep')),
    body := '{}'::jsonb, timeout_milliseconds := 60000);
$$);
