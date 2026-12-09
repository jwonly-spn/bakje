-- 2026-12-09 bakje_letters_cron: 편지 지우기 예약 bj-letters-sweep(pg_cron, 5분마다 — 지울 것이 있을 때만 함수를 부름). 함수 bakje-letter 를 올린 뒤에 적용한다(bakje_letters → 함수 → 이것).
-- 함수의 POST /bakje-letter/sweep 을 부른다. 머리말 x-sweep-key 가 junlive_secrets 의 bj_letters_sweep 값과 같아야 통과(아니면 403).
-- 지우는 것(사진 파일까지): 방송이 끝난 앨범의 편지(방송 중 표시 10분 없음 — bj_letters_due) · 안전망 하루 지난 편지 · 사진을 올리다 만 편지(state up)로 1시간 지난 것.
-- bj_letters_tick() 이 방송 중인 앨범의 seen 을 적고 지울 편지 수를 돌려준다 — 0 이면 net.http_post 를 부르지 않는다.
-- 열쇠 값은 DB 안에서 gen_random_uuid 로만 만든다(20261209_bakje_letters) — 이 파일에도 어디에도 적지 않는다.
-- cron.schedule(이름, …) 은 같은 이름이 있으면 바꿔 쓰므로 여러 번 돌려도 작업은 하나다.
-- 끄려면(주석): select cron.unschedule('bj-letters-sweep');
select cron.schedule('bj-letters-sweep', '*/5 * * * *', $$
  select net.http_post(
    url := 'https://aksegkhhugqvvaidgvro.supabase.co/functions/v1/bakje-letter/sweep',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-sweep-key', (select value from public.junlive_secrets where key = 'bj_letters_sweep')),
    body := '{}'::jsonb, timeout_milliseconds := 60000)
  where public.bj_letters_tick() > 0;
$$);
