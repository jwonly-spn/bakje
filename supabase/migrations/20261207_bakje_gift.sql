-- 2026-12-07 bakje_gift: 운영자 이용권 선물(함수 bakje-billing 합침 v20 ops-gift — 1월 1일 미리 해 보기 ③-3). 올린 날: (비어 있음 — 올릴 때 적기). bakje_subs 다음 · 함수보다 먼저 적용한다.
--  bj_orders pay 에 'gift' 를 더한다(운영자 선물 — 금액 0 · 바로 paid · 먼치킨 이용권만). 지금 줄은 그대로(bank·card 만 있음).
--  계좌이체 확인(pay bank)·현금영수증·카드 확인과 예약 작업 다시 늘리기(pay card)는 pay 로 고르므로 선물은 섞이지 않는다.
--  되돌리기: 선물 줄(pay = 'gift')이 없을 때만 — alter table bj_orders drop constraint bj_orders_pay_check; alter table bj_orders add constraint bj_orders_pay_check check (pay in ('bank', 'card'));
alter table bj_orders drop constraint if exists bj_orders_pay_check;
alter table bj_orders add constraint bj_orders_pay_check check (pay in ('bank', 'card', 'gift'));
