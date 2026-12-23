-- 주요공지 올릴 곳에 '먼치킨 봇만'(bot) 더하기
--  (2026-12-23 지원 님 "내 운영페이지에서 무무먼치킨 동시에 올리기, 무무만 올리기, 먼치킨만 올리기 선택할 수 잇게해")
--  studio = 무무스튜디오만 · bot = 먼치킨 봇만 · all = 둘 다. 있던 글과 처음 값(studio)은 그대로예요.
--
--  적용 순서: ① 이 파일 → ② 함수 bakje-notices → ③ 박제관 사이트(한이준.com/ops/).
--  되돌리기: 사이트 → 함수 차례로 되돌리고 이 표는 그대로 둬요(받는 값이 하나 많을 뿐이라 옛 함수도 그대로 돌아요).
--            표를 꼭 좁혀야 하면 bot 글부터 처리해야 해요(지운 글도 표에 남아 있어서 검사에 걸려요).

alter table public.jl_mumu_notices
  drop constraint if exists jl_mumu_notices_program_check,
  add constraint jl_mumu_notices_program_check check (program in ('studio', 'all', 'bot'));
