-- 2026-12-09 bakje_subs_monthly: 자동 갱신(정기결제)은 1개월만 — KG이니시스 검수 답 "정기결제는 월 단위만 가능"(12/9 사용자 회신: 1년 이용권은 1회 일반결제).
--  bj_subs.months 를 1 만 받게 좁힌다(예전 check months in (1, 12)). 서버 bakje-billing 도 sub-quote·sub-start 에서 12 를 400(SUB_YEAR_NO)으로 막는다.
--  1년 이용권 자체(bj_orders.months 12 — 계좌이체·카드 1회 결제)는 그대로.
--  적용 전 확인: select count(*) from bj_subs where months <> 1;  → 0 이어야 한다(12/9 확인: bj_subs 0줄 · card subOn off).
--  올리는 차례: 이 마이그레이션은 card subOn 이 off 인 동안 아무 때나 올려도 된다(옛 함수 v21 이 1년 sub-start 를 받아도 bj_subs insert 에서 막혀 503 — 결제 전 단계). subOn 을 켜는 것은 SUB_MONTHS 가 든 bakje-billing 을 올린 뒤 맨 마지막.
--  되돌리기: alter table bj_subs drop constraint bj_subs_months_check; alter table bj_subs add constraint bj_subs_months_check check (months in (1, 12));
alter table bj_subs drop constraint if exists bj_subs_months_check;
alter table bj_subs add constraint bj_subs_months_check check (months = 1);
