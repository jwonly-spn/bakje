// 추억앨범·먼치킨 계좌이체 이용권 — Supabase Edge Function "bakje-billing" (verify_jwt false, 2026-11-05)
// 흐름: 로그인한 회원이 이용권 신청(먼치킨 / 추억앨범 / 먼치킨+추억앨범 × 1개월·1년) → 운영자 계좌·금액·입금자명을 보고 이체
//  추가(add-album·add-munchkin): 가진 이용권 끝나는 날까지, 더하는 것의 한 달 값(1년치로 샀으면 1년 값÷12) × 남은 날÷30
//  → "입금했어요"(운영자 앱 푸시 bj_push_subs + 디스코드 웹후크 BILLING_WEBHOOK 이 있으면 그것도)
//  → 운영자(bj_members.is_admin)가 운영자 앱(사이트 /ops/ 를 아이폰 홈 화면에 추가)에서 확인 → 이용 기간을 한 달(달력) 단위로 연장(bj_entitlements, 추억앨범은 bj_albums.paid_until 도)
// 회원 세션은 bakje 와 같은 x-bj-session(bj_sessions sha256). 표: supabase/schema.sql "bakje_billing".
// v4(2026-11-05 밤, 먼치킨 계정): 앨범이 없는 DJ 도 먼치킨.com/album 에서 추억앨범을 신청한다 — 주소 이름(<이름>.먼치킨.com)·앨범 이름을 함께 적고(order newAlbum),
//  운영자가 입금을 확인하면(ops-confirm) 앨범·주소(bj_hosts + 저장소 h/<주소>.json)가 저절로 생기고 신청한 계정이 바로 주인(bj_album_owners)이 된다.
//  그 계정에 이어진 먼치킨(bj_member_devices, 봇 프로그램)이 있으면 최초 박제판 저절로 올리기도 잇는다(bj_bots). info 에 가진 앨범 목록(albums), album-name(주소 이름 확인).
// v5(2026-11-07, 사용자 "2027년 1월 1일부터 이용권을 사지 않은 DJ 의 먼치킨은 바로 막기"):
//  ① munchkin-pass: 로그인한 먼치킨(봇 프로그램)이 켤 때·방송마다 자기 계정의 먼치킨 이용권을 묻는다(회원 세션 — info 와 같은 길) → {active, until, kind, from, now, free, waiting, sent}
//     kind = 'munchkin'(먼치킨만) | 'bundle'(먼치킨 + 추억앨범·먼치킨 추가) | null. 청취자 정보는 오가지 않는다(계정의 이용권만).
//  ② (v6 ⑥ 에서 없앰 — 지금부터 받음) 먼치킨 이용권 신청은 2026-12-01 부터 받는다(12월 띠의 [이용권 신청] — 1월 1일 전에 미리 낼 수 있게). 무료 기간에 확인된 먼치킨 기간은 2027-01-01 부터 센다
//     (12월에 낸 1개월 = 1월 1일 ~ 1월 31일 — 무료인 12월 날을 돈 내고 쓴 것으로 치지 않는다). 먼치킨 추가(add-munchkin) 값도 1월 1일부터의 날만 센다.
//  ③ info 의 munchkinFrom = 먼치킨 이용권 신청을 받기 시작하는 때(v6: 11월 23일 — 옛 화면용), munchkinPaidFrom = 이용권이 있어야 쓰는 때(1월 1일).
// v6(2026-11-23, 사용자 11/22 "응 붙여" — KG이니시스 심사용 카드 결제창 1단계, 포트원 V2):
//  ① card-start: order 와 같은 검사·같은 금액(buildOrder) → bj_orders(pending, pay 'card', pay_id 'mk-<신청 번호>') + 결제창에 넘길 값(pay)
//     같은 내용(이용권·기간·앨범·금액)의 결제 안 끝난 카드 신청이 있으면 그것을 다시 준다(기다리는 신청 3개 한도에 안 걸리게).
//  ② card-done: 서버가 포트원 GET /payments/{paymentId}(Authorization: PortOne <PORTONE_API_SECRET>)로 직접 물어 마무리(finishCard).
//     TEST 채널 → state 'test'(이용권 없음) · LIVE 라도 테스트 모드에서 만든 신청(test_only) → 'test'(운영자에게 환불 알림) · LIVE + 보통 신청 + 결제 번호·상점·금액·통화 맞음 → paid + 기간(grantOrder).
//     pending → 다음 상태는 조건부 update 한 번(두 번 반영 막음). 금액이 다르면 신청은 기다림 그대로 + 운영자 알림 한 번(pay_channel 로 표시).
//  ③ 카드 단추(info.card {show, canPay, mode, storeId, channelKey}): bj_settings "card" {on off|testers|all, mode test|live, channelKey, testers[login_id]}.
//     show = on 이 off 가 아님 · canPay = show + 채널 키·상점 아이디(비밀 값 PORTONE_STORE_ID) 있음 + (mode live 거나 testers·운영자).
//     mode test 에서 만든 카드 신청은 test_only(어떤 결제가 와도 이용권 없음 — 새 앨범 주소는 잡지 않고 메모에만).
//  ⑥ 변경-1123(사용자 11/23 "모든 사람들이 볼 수 있게"): 12/1 신청 문을 없애고 지금부터 받는다 · 새 추억앨범 신청은 기본 열림(billing.albumOpen:false 면 닫힘)
//     · 1/1 전에 확인된 결제는 먼치킨·추억앨범 모두 2027-01-01 0시부터 센다(PAID_FROM — 새 앨범은 바로 만들어져 쓰고, 돈 낸 기간은 1/1 부터)
//     · prices: 로그인 안 한 방문자도 가격·카드 표시를 본다(계좌·결제는 로그인 뒤) · card-start returnUrl(먼치킨.com·그 하위·추억앨범 주소만, 아니면 먼치킨.com/album).
//  ④ 카드 신청은 sent·ops-confirm 이 받지 않고 운영자 기다림 목록·알림 숫자에서 빠진다. cancel 은 카드면 먼저 포트원에 물어 PAID 면 취소 대신 마친다.
//  ⑤ info 를 부를 때 내 결제 안 끝난 카드 신청(1분 지난 것, 최대 3개)을 다시 물어 마무리(창을 닫아 버린 경우). 결제하는 분 이름·휴대폰·이메일은 받지도 두지도 않는다(화면 → 결제창).
//  ⑦ 고침 1회차(보안 검토 11/23): 취소·거절한 카드 신청에 뒤늦게 결제가 끝나면 이용권 없이 운영자에게 환불 알림 한 번(lateCard)
//     · 결제창을 닫은 카드 신청(포트원 결제 없음 404·READY)은 card-start(다른 내용일 때)·info 다시 확인 때 취소로 정리(dropCard) — pay_channel 'NONE' = 결제 없음을 확인함
//     · 금액이 다른 결제가 들어온 신청은 취소할 수 있고 운영자 지난 신청에도 보임 · card-done 1시간 300번(album-name 과 같은 값)
//     · returnUrl 은 bakje siteOf 와 같은 판단(먼치킨.com·www + bj_hosts) · 봇 waiting·ops-reject 는 계좌이체 신청만
//  표: 마이그레이션 bakje_card_pay(bj_orders pay·pay_id·pay_at·pay_channel·test_only, state 'test') — 이 함수보다 먼저 적용한다.
// v7(2026-11-25, 현금영수증): 계좌이체 "입금했어요"(sent) 때 손님이 원하면 현금영수증 받을 번호를 함께 받는다(선택 — 없으면 전과 같음).
//  receipt {kind 'personal'(개인 소득공제) | 'business'(사업자 지출증빙), number} → bj_orders receipt_kind·receipt_no(숫자만). 운영자가 입금을 확인한 뒤 손택스로 발급.
//  번호는 운영자 목록(opsOut)에만 — 회원 답(orderOut)·운영자 알림(디스코드·푸시)·console 기록에는 넣지 않는다. 알림에는 "🧾 현금영수증: 소득공제/지출증빙" 한 줄만.
//  표: 마이그레이션 bakje_cash_receipt(bj_orders receipt_kind·receipt_no) — 이 함수보다 먼저 적용한다.
// 2026-11-28 먼치킨 엠베서더(표 bj_ambassadors — 마이그레이션 bakje_ambassadors 를 이 함수보다 먼저): munchkin-pass·info 는 엠베서더면 운영자처럼 이용권 있음 ·
//  amb-album(엠베서더가 돈 없이 앨범 하나 만들기) · 운영자 ops-members(회원 탭 목록)·ops-amb(주기·풀기). 자세한 것은 isAmb 위 주석.
// v17(2026-11-28 밤, 운영자 메시지 — 표 bj_op_messages, 마이그레이션 bakje_op_messages 를 이 함수보다 먼저): 운영자 ops-msg-send(회원 한 명에게 글 1~500자)·ops-msgs(최근 7일)·ops-msg-del ·
//  회원 op-msg-seen(봇의 [확인했어요] — 처음 한 번만 운영자 휴대폰에 푸시). 봇은 spoon-link report 답으로 메시지를 받는다. 답장은 없다. 자세한 것은 MSG_KEEP 위 주석.
// v18(2026-11-28 밤, 전체 메시지 — 사용자 "운영자 페이지에서 전체 메세지도", 마이그레이션 bakje_op_messages_all 을 이 함수보다 먼저): ops-msg-send-all {body} →
//  봇을 쓰는 회원마다 한 줄씩(같은 batch) · 묶음 메시지는 확인해도 운영자 푸시 없음 · ops-msgs 줄에 batch · ops-msg-del {batch} 로 묶음째 지우기. 봇·spoon-link 는 그대로.
// v19(2026-11-29, 사용자 "엠베서더 줄 때 앨범도 같이 열어줘"): ops-amb {on:true, album:{label, name?}} — 앨범 없는 회원이면 엠베서더를 주면서 amb-album 과 같은 앨범도 만든다(ops-amb 위 주석).
// v20(2026-12-07 main 에 합침 — 만든 것은 2026-11-23~24 auto-renew, 사용자 11/23 "추천대로 해" — 카드 자동 갱신, 기획/정기결제-20261123): 표 bj_subs + bj_orders sub·sub_cycle·granted
//  (마이그레이션 20261207_bakje_subs → 이 함수 → 곧바로 20261207_bakje_renew_cron). 아래 "(v7)"·"(과제 N)" 표시는 만들 때(auto-renew)의 이름 — 현금영수증 v7 과 다른 것.
//  올리기 차례(합침 고침 라운드 1): ① 마이그레이션 20261207_bakje_subs ② 20261207_bakje_gift ③ 이 함수(곧바로 — 사이를 띄우지 않기)
//   ④ 함수를 올린 직후 granted 채우기 update 를 한 번 더(마이그레이션 bakje_subs 맨 아래 "update bj_orders set granted = done …" 그대로 — 마이그레이션과 함수 사이에
//      옛 함수가 마친 카드 결제가 있으면 새 함수가 기간을 한 번 더 주지 않게 · 바뀐 줄이 0이면 끝, 검토 7 Minor 4) ⑤ 20261207_bakje_renew_cron
//   비밀 값: PORTONE_API_SECRET · PORTONE_STORE_ID · SUB_DATA_KEY · PORTONE_WEBHOOK_SECRET(V2 실연동 웹훅) · PORTONE_WEBHOOK_SECRET_TEST(V2 테스트 웹훅) — 웹훅은 둘 중 있는 것으로 확인
//  ① 바탕: card 설정에 subOn(off|testers|all — 자동 갱신 단추 누구에게) · billChannelKey(정기결제 채널 키, 비밀 아님) → info.card.sub {show, canPay, channelKey, agreeVer}
//     · info.subs(내 자동 갱신 — bj_subs 는 늘 SUB_COLS 칸만 읽음) · munchkin-pass renew {on, nextAt, amount, failing} | null · orderOut sub·subCycle
//     · 날짜: 다음 결제 = 끝나기 3일 전 그 한국 날짜 오전 10시(nextAtOf) · 실패 뒤 = 다음 날 오전 10시(retryAtOf) · 회차 금액 = min(동의한 금액, 지금 가격)(subCharge)
//     · 빌링키·결제하는 분은 AES-GCM 으로 잠가 둔다(sealText/openText, 열쇠 = SHA-256(비밀 값 SUB_DATA_KEY)).
//     · 구독 신청(bj_orders.sub 가 있음)은 서버만 다룬다 — card-done·cancel 은 찾지 않고, info 다시 확인·card-start 다시 쓰기·정리·기다리는 신청 3개 셈에서 빠진다.
//  ② 켜기(과제 3): sub-quote(값 보기 — 금액·다음 결제일) → sub-start(동의 확인 · bj_subs ready 를 먼저 넣고, 결제와 함께면 첫 회차 신청 — buildOrder 그대로 · 카드 등록 창 값 issue)
//     → sub-key(서버가 포트원 GET /billing-keys 로 직접 확인 · 잠가 저장 · 첫 회차가 있으면 바로 POST /payments/{id}/billing-key → 조회 → finishCard → grantOrder → subPaid)
//     · 첫 결제가 안 되면 구독 canceled + 카드 등록 지움 + 첫 신청 취소(계획 P3) · 결제하는 분은 조회 답 customer, 없으면 화면이 보낸 값을 그 한 번만(저장 안 함 — P7)
//     · 같은 회차 두 번째 성공은 그 신청 취소 + 운영자 환불 알림(twiceSub) · 자동 결제 알림 첫 줄은 🔁
//  ③ 예약 결제(과제 4): POST /bakje-billing/renew-run(pg_cron bj-renew 10분마다 · 머리말 x-renew-key = junlive_secrets bj_renew_cron, 같은 길이 비교 — 아니면 401)
//     → ② 켜다 만 ready 정리 · ③ 결제할 때가 된 구독 25건(renewOne: 잠금 → 앞 시도 먼저 조회 → 회원·앨범·미룸·금액·결제하는 분 → 회차 신청 → 빌링키 결제)
//     · 실패는 다음 날 오전 10시에 다시, 3번이면 멈춤 + 운영자 알림(subFailed) · ④ 끝난 구독의 카드 등록 지우기 → 답 {ok, charged, failed, moved, stopped, cleaned}
//     · 계좌이체·카드 1회로 기간이 늘면 그 회원 구독의 다음 결제일을 뒤로(grantOrder 끝 — 계획 P6)
//  ④ 끄기·카드 바꾸기·운영자(과제 5): sub-cancel(잠금 중이면 409 · canceled + 카드 등록 지움 — 안 되면 예약 작업 정리가 다시 · 남은 기간 그대로)
//     · sub-card(켜진 구독에 새 카드 등록 창 값 — 새 issueId) → sub-key 교체 길(새 키 저장 → 아무도 안 쥔 옛 키 지움 → 실패 중이면 잠금을 풀고 그 자리에서 renewOne 한 번)
//     · 운영자 ops-subs(켜진 수·실패 중·오늘·내일 결제 — 한국 날짜 · 목록 200개) · ops-sub-cancel(대신 끄기) · ops-sub-now(테스트 구독만 다음 결제를 지금으로)
//  ⑤ 포트원 웹훅(과제 6): POST /bakje-billing/portone-hook(Standard Webhooks 서명 · 5분 · 본문 4096 · 비밀 값 PORTONE_WEBHOOK_SECRET(실연동)·PORTONE_WEBHOOK_SECRET_TEST(테스트) 중 있는 것 —
//     하나라도 맞으면 통과, 둘 다 없으면 503 · 서명이 맞기 전엔 신청·구독 표·포트원 없음, 401 은 하루 한 번 알림만)
//     → 본문은 type·paymentId·billingKey 만 믿고 포트원에 다시 물음: Transaction.Paid(finishCard — 회차면 subPaid · 늦은 결제·답이 끊긴 결제의 마지막 안전망)
//     · Transaction.Cancelled·PartialCancelled(paid 신청이면 운영자 알림 한 번) · BillingKey.Deleted(켜진 구독 멈춤 + 알림) — 몇 번 와도 결과는 한 번
//     · 자동 갱신 회차 신청은 구독 잠금(lock_at) 아래에서만 마침 — 잠겨 있으면 503(포트원이 다시 보냄 · 고침 라운드 1)
//     · 예약 작업 ② ready 정리: 첫 신청이 결제 없음(404)이면 하루(READY_TTL) 지난 뒤에만 P3(그 전엔 그대로 — 늦게 기록된 결제는 웹훅이 마침)
//  bj_subs.billing_key·customer(잠근 글)·key_hash 는 답·console 기록·운영자 알림·오류 글 어디에도 넣지 않는다(bj_subs 쓰기 오류는 code 만 남김 — qs).
//  ⑥ 전체 검토 고침(2026-11-24 과제 12 — 기획/정기결제-20261123/검토/4-고칠-목록.md):
//     · 카드 등록 채널(TEST·LIVE) ⇔ test_only: 첫 등록·카드 바꾸기 때 어긋나면 키를 붙이지 않고(dropLateKey) 거절 · 결제 직전에 저장된 채널이 어긋나면 멈춤 + 알림(wantChannel)
//     · 빌링키 조회 답에 issueId·customer.id 가 없거나 다르면 400(fail closed) · 웹훅·renew-run 401 은 값 없이 종류만 기록 + 하루 한 번 운영자 알림(denied)
//     · 카드 결제 기간 늘리기 표시 bj_orders.granted — 끊긴 늘리기는 예약 작업이 15분 뒤 다시(regrant) · renew-run 답 skipped·errors · ops-subs counts.late
//     · 카드 등록 전(빌링키 없음) ready 구독을 끄면 그 구독의 기다리는 첫 신청도 정리(cancelSub)
//  ⑦ 엠베서더(2026-12-07 합침 — 컨트롤러 판정): sub-start·sub-card 는 400(SUB_AMB — 결제·카드 등록 없음) · info.card.sub 는 show·canPay 거짓
//     · 예약 작업이 결제할 차례의 구독 회원이 엠베서더면 결제하지 않고 끔(canceled + dropKey · 운영자 알림 한 번 · 시도 수 그대로 — renewLocked ②-2)
//     · 고침 라운드 1(검토 7): sub-key 처음 등록도 엠베서더면 결제 없이 끔(400 · 키 지움) · 엠베서더라 끈 구독은 last_error 'amb'(화면 "엠베서더라서 자동 갱신을 껐어요")
//       · munchkin-pass 는 엠베서더에게 renew 를 싣지 않음 · amb-album·ops-amb 앨범 열기는 결제 없는 자동 갱신 첫 회차(새 앨범) 신청을 정리하고 연다(돈이 들어온 것이면 409 + 알림)
//  ⑧ 이용권 선물(합침 고침 라운드 1 — 1월 1일 미리 해 보기 ③-3 · 시즌 2 1등 상): 운영자 ops-gift {member, months 1|2|12 또는 days 7(v27), note?, key} → 먼치킨 이용권만 ·
//     금액 0 · pay 'gift' 신청 줄(바로 paid) + grantOrder(1/1 전이면 1/1 부터) · 같은 key 두 번이면 한 번 · 막힌·없는 회원 400. 표: 마이그레이션 20261207_bakje_gift(pay 'gift').
//     v28(12/13 친구 초대 이벤트 — 지원 님 "응 산 요금제에 맞춰서 고쳐"): 먼치킨 이용권만 → 산 요금제 그대로(giftPlanOf — PRO 면 봇 + 추억앨범 · PLUS 추억앨범만이면 추억앨범 ·
//      PLUS 봇·산 적 없음은 봇) · 7일은 이용권마다 자기 끝에서 7일 · 답에 plan(늘린 요금제)·albumUntil(PRO) 더함
//  ⑨ 입금 확인 전 임시 이용권(고침 라운드 1 D — 사용자 12/6 밤): 1/1 뒤 munchkin-pass 가 "입금했어요" 한 먼치킨 계좌이체 신청의 가장 이른 sent + 48시간까지 active(temp·tempUntil)
//     · info.tempUntil(화면 한 줄) · 한 사람당 한 번(sent 찍힌 거절·취소 신청이 있으면 없음) · 운영자·엠베서더·추억앨범은 그대로 — tempPassOf
//     · sent 는 처음 한 번만 찍는다(고침 라운드 2 — 검토 8 Important 1: 다시 보내면 sent 가 새로 찍혀 임시 이용권이 48시간씩 계속 늘던 것)
//  고침 라운드 2(검토 8): sub-key again 길도 새로 결제하기 직전 엠베서더면 결제 없이 끔(Minor 1) · 1년 할인 셈(boughtYearly)에서 선물 뺌(Minor 2)
// v23(2026-12-11 KG 카드 심사 2단계 — 결제 방법 1회 결제·정기결제 나눔): 회원에게 보이는 글 "자동 갱신" → "정기결제"(subName "… 이용권 1개월 정기결제" — KG 카드 등록 창·주문 이름,
//  SUB_YEAR_NO·SUB_ON·SUB_CHECKING·SUB_ENDED·SUB_KEY_USED·SUB_NOT_FOUND·SUB_AMB·sub-start 글 — 기록·운영자 알림 글은 그대로) · 동의 글 판 sub-2(화면이 "카드를 등록하면
//  첫 달 ○원이 지금 바로 결제돼요"·이용 기간을 밝힘) · info.card.sub.canPay 는 비밀 값 SUB_DATA_KEY 가 있고 정기결제 채널 키가 카드 1회 채널 키와 다를 때만 · health v 10.
// 주의: MCP 로 올릴 때 백슬래시-u 글자 표기가 풀려 버리므로 이 파일에는 그런 표기를 쓰지 않는다.
import { createClient } from 'jsr:@supabase/supabase-js@2';

// ==== 시험이 따로 읽는 곳 시작 ====
// 시험: tests/bakje-billing-card.test.mjs 가 이 사이만 잘라 가짜 DB·가짜 fetch 로 돌린다(그 사이에는 Deno·바깥 모듈을 쓰지 않는다).
// db = supabase-js 손님(service_role) · envOf = 비밀 값 읽기 · http = fetch — makeHandler 가 넣는다.
let db: any = null;
let envOf: (k: string) => string | undefined = () => undefined;
let http: typeof fetch = (input, init) => fetch(input, init);
const BROKEN = '잠시 문제가 생겼어요. 조금 뒤에 다시 해 주세요.';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'apikey, authorization, content-type, x-client-info, x-bj-session',
  'Access-Control-Max-Age': '86400'
};
// 이름(사람에게 보이는 글 — 카드 결제창 주문 이름·운영자 알림)은 2026-12-08 요금제 이름 PLUS·PRO(사용자 "그대로"). 요금 코드(키)는 그대로 — 사이트 album.js·app.js·ops.js·봇 album-ui.js PLAN_NAME 과 같은 글.
const PLANS: Record<string, { name: string; products: string[] }> = {
  munchkin: { name: '먼치킨 PLUS (봇)', products: ['munchkin'] },
  album: { name: '먼치킨 PLUS (추억앨범)', products: ['album'] },
  bundle: { name: '먼치킨 PRO', products: ['munchkin', 'album'] },
  // 남은 기간에 맞춰 추가(먼치킨을 쓰다가 추억앨범을 더하기 등): 가진 이용권이 끝나는 날까지, 남은 날만큼 낸다(addonQuote)
  'add-album': { name: 'PRO로 올리기 (추억앨범 더하기)', products: ['album'] },
  'add-munchkin': { name: 'PRO로 올리기 (먼치킨 봇 더하기)', products: ['munchkin'] }
};
const ADDON: Record<string, { have: string; add: string }> = { 'add-album': { have: 'munchkin', add: 'album' }, 'add-munchkin': { have: 'album', add: 'munchkin' } };
const MONTHS = [1, 12];
const DAY = 86400000;
// 이용 기간 더하기(2026-12-30 지원 님 "1월 10일에 결제하면 2월 9일까지 이런식으로" — 전에는 1개월 = 30일): 한국 시각 달력으로 센다.
//  · 시작한 날 0시부터 다음 달 같은 날 0시까지(1/10 결제 → 2/10 0시 = 화면 "2/9까지") · 1년도 같음(2027-01-01 → 2028-01-01)
//  · 다음 달에 같은 날이 없으면 그달 마지막 날까지(1/31 → 3/1 0시 = "2/28까지" · 2/29 의 1년 뒤도 3/1). 이어서 늘려도 날이 줄지 않는다
const KST_SHIFT = 9 * 3600000;
const plusMonths = (from: number, months: number) => {
  const d = new Date(from + KST_SHIFT), day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const month = d.getUTCMonth();
  d.setUTCDate(day);
  if (d.getUTCMonth() !== month) d.setUTCDate(1);
  return d.getTime() - KST_SHIFT;
};
// 개월을 세기 시작하는 때: 남은 기간이 있으면 끝나는 날에 이어서(하루 중간에 끝나면 다음 날 0시), 없으면 오늘 0시 · 무료 기간(12/31까지)은 1월 1일부터
const termStart = (cur: number, now: number) => {
  const at = Math.max(cur, now, PAID_FROM), day = Math.floor((at + KST_SHIFT) / DAY) * DAY - KST_SHIFT;
  return cur > now && at > day ? day + DAY : day;
};
const ALPHA = 'abcdefghijkmnpqrstuvwxyz23456789';
const enc = new TextEncoder();

class Fail extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
const fail = (status: number, message: string) => new Fail(status, message);
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
async function q<T = any>(p: PromiseLike<{ data: T; error: any }>): Promise<T> {
  const { data, error } = await p;
  if (error) { console.error(error); throw fail(503, BROKEN); }
  return data;
}
const env = (k: string) => (envOf(k) || '').trim();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha256hex = async (s: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const rid = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((x) => ALPHA[x & 31]).join('');
const digits4 = () => String(1000 + (crypto.getRandomValues(new Uint16Array(1))[0] % 9000));
const hit = async (key: string, seconds: number, max: number) => Boolean(await q(db.rpc('fp_hit', { p_key: key, p_seconds: seconds, p_max: max })));
const line = (v: unknown, max: number) => typeof v === 'string' ? [...v.replace(/[\r\n\t]+/g, ' ')].filter((ch) => ch.charCodeAt(0) >= 32).join('').trim().slice(0, max) : '';

// ── 새 추억앨범 주소 이름(<이름>.먼치킨.com) ──
// 한글·영어 소문자·숫자 1~15자, - 는 가운데에만. 주소는 퓨니코드 소문자(new URL 이 바꿔 준다).
const LABEL_RE = /^[가-힣a-z0-9](?:[가-힣a-z0-9-]{0,13}[가-힣a-z0-9])?$/;
const LABEL_RESERVED = new Set(['www', 'test', 'ops', 'api', 'admin', 'mail', 'help', 'app', 'dev', 'staging', 'album', '먼치킨', '모바일', '운영자', '관리자', '추억앨범', '키우기', '공식', '스푼', 'spoon']);
const ALBUM_SUFFIX = '.xn--s22bu18a0ub.com';   // .먼치킨.com
const HOST_TAKEN_OPS = '주소가 이미 쓰이고 있어요 — 거절하고 다른 주소로 다시 신청하게 해 주세요';
function labelOf(v: unknown) {
  const label = typeof v === 'string' ? v.normalize('NFC').trim().toLowerCase() : '';
  if (!label) return { label, host: '', reason: '주소 이름을 적어 주세요.' };
  if (!LABEL_RE.test(label)) return { label, host: '', reason: '주소 이름은 한글·영어 소문자·숫자로 1~15자예요. - 는 가운데에만 쓸 수 있어요.' };
  if (LABEL_RESERVED.has(label)) return { label, host: '', reason: '쓸 수 없는 주소 이름이에요. 다른 이름을 골라 주세요.' };
  // xn-- 로 시작하는 이름은 한글 주소를 바꾼 글자(퓨니코드)라 그대로 받지 않는다(다른 한글 이름과 같은 주소가 된다)
  if (label.startsWith('xn--')) return { label, host: '', reason: '이 이름으로는 주소를 만들 수 없어요. 다른 이름을 골라 주세요.' };
  let host = '';
  try { host = new URL('https://' + label + '.먼치킨.com').hostname.toLowerCase(); } catch { /* 아래 */ }
  if (!/^[a-z0-9.-]{3,253}$/.test(host) || !host.endsWith(ALBUM_SUFFIX) || host.slice(0, -ALBUM_SUFFIX.length).includes('.')) return { label, host: '', reason: '이 이름으로는 주소를 만들 수 없어요. 다른 이름을 골라 주세요.' };
  return { label, host, reason: '' };
}
// 주소가 쓰이고 있으면 그 까닭(빈 글 = 쓸 수 있음): 이미 있는 앨범 주소 · 다른 회원이 신청해 확인을 기다리는 주소
async function hostTaken(host: string, member: string) {
  if (await q(db.from('bj_hosts').select('host').eq('host', host).maybeSingle())) return '이미 쓰이고 있는 주소예요. 다른 이름을 골라 주세요.';
  const w: any = await q(db.from('bj_orders').select('member').eq('want_host', host).eq('state', 'pending').neq('member', member).limit(1));
  if (w.length) return '다른 분이 먼저 신청한 주소예요. 다른 이름을 골라 주세요.';
  return '';
}
// 새 추억앨범 신청 값(order newAlbum {label, name}) — album-name 과 같은 검사 + 앨범 이름은 한 줄 2~40자(비우면 '<닉네임> 추억앨범')
const ALBUM_WAITING = '확인을 기다리는 추억앨범 신청이 있어요. 그 신청을 마치거나 취소한 뒤 다시 해 주세요.';
const albumNameOf = (v: any, me: any) => {
  const name = line(v.name, 200) || `${me.nickname || 'DJ'} 추억앨범`;
  if ([...name].length < 2 || [...name].length > 40) throw fail(400, '앨범 이름은 2~40자로 정해 주세요.');
  return name;
};
async function newAlbumOf(v: unknown, me: any, pay = 'bank') {
  if (!isObj(v)) throw fail(400, '새 추억앨범의 주소 이름을 정해 주세요.');
  const n = labelOf(v.label);
  if (n.reason) throw fail(400, n.reason);
  const taken = await hostTaken(n.host, me.id);
  if (taken) throw fail(409, taken);
  const name = albumNameOf(v, me);
  // 새 앨범 신청은 한 번에 하나만(입금 확인 때 앨범이 둘 생기지 않게)
  //  카드(v6): 결제 안 끝난(돈이 들어온 적 없는) 카드 새 앨범 신청이면 넘긴다(busy — buildOrder 가 같은 내용이면 다시 쓰고, 다르면 정리한 뒤 다시 본다)
  const mine: any = await q(db.from('bj_orders').select('id,pay,want_host,pay_channel').eq('member', me.id).eq('state', 'pending').not('want_host', 'is', null).limit(1));
  const busy = Boolean(mine.length && pay === 'card' && mine[0].pay === 'card' && !mine[0].pay_channel);
  if (mine.length && !busy) throw fail(409, ALBUM_WAITING);
  return { host: n.host, label: n.label, name, busy };
}
// 테스트 모드 카드 신청의 새 앨범 칸(v6): 같은 검사를 하되 주소는 잡아 두지 않고(want_host 비움 — 이용권이 안 생기는 신청이 진짜 DJ 의 주소를 막지 않게) 적은 이름만 메모에
function testAlbumNote(v: unknown, me: any) {
  if (!isObj(v)) throw fail(400, '새 추억앨범의 주소 이름을 정해 주세요.');
  const n = labelOf(v.label);
  if (n.reason) throw fail(400, n.reason);
  return `테스트 결제 신청 — 새 추억앨범 주소 이름 ${n.label} · ${albumNameOf(v, me)}`;
}
// 대표 주소: www 아닌 것 먼저, 그다음 먼저 넣은 것(bakje album-info 와 같게)
const mainHost = (hosts: any[]) => [...hosts].sort((a, b) => Number(a.host.startsWith('www.')) - Number(b.host.startsWith('www.')) || (a.created || 0) - (b.created || 0))[0]?.host || '';
// 가진 앨범: [{id, name, host(퓨니코드), site, paidUntil, state}]
async function albumsOf(ids: string[]) {
  if (!ids.length) return [];
  const [rows, hosts]: any = await Promise.all([
    q(db.from('bj_albums').select('id,name,state,paid_until').in('id', ids)),
    q(db.from('bj_hosts').select('host,album,created').in('album', ids))]);
  return ids.map((id) => rows.find((r: any) => r.id === id)).filter(Boolean).map((a: any) => {
    const host = mainHost(hosts.filter((h: any) => h.album === a.id));
    return { id: a.id, name: a.name || '', host, site: host ? `https://${host}/` : '', paidUntil: a.paid_until ? Number(a.paid_until) : null, state: a.state };
  });
}

// 로그인한 회원(bakje 와 같은 세션 표)
async function needMember(req: Request, now: number) {
  const token = req.headers.get('x-bj-session') || '';
  if (!/^[-_A-Za-z0-9]{43}$/.test(token)) throw fail(401, '다시 로그인해 주세요.');
  const s: any = await q(db.from('bj_sessions').select('member,expires').eq('token', await sha256hex(token)).maybeSingle());
  if (!s || s.expires < now) throw fail(401, '다시 로그인해 주세요.');
  const m: any = await q(db.from('bj_members').select('id,login_id,nickname,verified,state,is_admin').eq('id', s.member).maybeSingle());
  if (!m) throw fail(401, '다시 로그인해 주세요.');
  if (m.state === 'banned') throw fail(403, '이용이 막힌 계정이에요.');
  return m;
}
// 운영자 설정 한 건만 공유한다. 앱에서 한 채팅으로 전송할 수 있는 길이(UTF-16)만 허용한다.
const defaultFreeChat = {
  bot: '지금 이 방송은 먼치킨 봇 무료 버전과 함께합니다.',
  studio: '지금 이 방송은 MUMU Studio 무료 버전과 함께합니다.',
};
function freeChatLines(v: unknown) {
  const valid = (s: unknown): s is string => typeof s === 'string' && !!s.trim() && s.trim().length <= 195
    && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(s);
  if (!isObj(v) || !valid(v.bot) || !valid(v.studio)) throw fail(400, '두 문구 모두 한 줄로 195자 이내로 입력해 주세요.');
  return { bot: v.bot.trim(), studio: v.studio.trim() };
}
async function readFreeChat() {
  const row: any = await q(db.from('bj_settings').select('value').eq('key', 'free_chat').maybeSingle());
  return row ? freeChatLines(row.value) : defaultFreeChat;
}
async function cfg() {
  const r: any = await q(db.from('bj_settings').select('value').eq('key', 'billing').maybeSingle());
  const v = isObj(r?.value) ? r.value : {};
  const p = isObj(v.prices) ? v.prices : {};
  const y = isObj(v.year) ? v.year : {};
  const price = (o: any, k: string) => (Number.isSafeInteger(o[k]) && o[k] > 0 ? o[k] : 0);
  return {
    bank: line(v.bank, 30), number: line(v.number, 40), holder: line(v.holder, 30),
    prices: { munchkin: price(p, 'munchkin'), album: price(p, 'album'), bundle: price(p, 'bundle') } as Record<string, number>,
    // 1년치 한 번에(12개월) 할인 값 — 없으면 월 값 × 12
    year: { munchkin: price(y, 'munchkin'), album: price(y, 'album'), bundle: price(y, 'bundle') } as Record<string, number>,
    // 새 추억앨범 신청을 받는가 — 2026-11-23(변경-1123) 기본 열림. 운영자가 끄려면 albumOpen:false(그때 화면은 베타 안내). 가진 앨범 연장은 늘 된다
    albumOpen: v.albumOpen !== false
  };
}
// 유료화 2027년 1월 1일 0시(한국) — 그때부터 이용권이 있어야 봇이 방송에 들어간다(앱 desktop/munchkin-pass.cjs 의 PAID_FROM 과 같은 때).
// 신청은 지금부터 받는다(변경-1123 — 12/1 문 없앰). 1/1 전에 확인된 결제는 먼치킨·추억앨범 모두 이용 기간을 1월 1일부터 센다(무료인 날을 돈 내고 쓴 것으로 치지 않는다).
const PAID_FROM = Date.parse('2027-01-01T00:00:00+09:00');
// 옛 화면(먼치킨.com/album v10)은 info.munchkinFrom 이 지나야 먼치킨 이용권 신청 칸을 연다 — 신청을 받기 시작한 때(11/23)를 준다(새 화면은 쓰지 않음)
const ORDER_OPENED = Date.parse('2026-11-23T00:00:00+09:00');
// 운영자 계정의 먼치킨 이용권 끝나는 때(munchkin-pass) — 새 숫자 대신 bakje 가 받는 가장 먼 날(종료 날짜 2100-12-31)과 같은 날
const ADMIN_UNTIL = Date.parse('2100-12-31T23:59:59+09:00');
// 먼치킨 엠베서더(2026-11-28, 사용자 "디제이 몇 명을 뽑아 엠베서더 — 먼치킨도 추억앨범도 전부 무료"): 표 bj_ambassadors 에 줄이 있는 회원.
//  엠베서더인 동안: munchkin-pass 는 운영자처럼 늘 있음(끝나는 때 ADMIN_UNTIL · kind bundle — 송출도 같은 답을 씀) · info 의 이용권(ents)도 그날까지로 보인다(+ ambassador)
//  · 가진 추억앨범은 결제 끝나는 날이 지나도 쓸 수 있다(bakje·bakje-pick 의 albumRow 가 본다) · 앨범이 없으면 amb-album 으로 돈 없이 하나 만든다.
//  이용권 줄(bj_entitlements)·앨범 결제 끝나는 날(paid_until)은 건드리지 않는다 — 운영자가 풀면(줄을 지우면) 그 자리에서 보통 회원과 같아진다.
const FREE_END = PAID_FROM - 1;   // 엠베서더가 만든 앨범의 결제 끝나는 날 = 무료 기간 끝(12/31 23:59:59 — 베타와 같음). 엠베서더인 동안은 지나도 쓴다
// 12월 무료 추억앨범(v22, 2026-12-09 사용자 "12월 31일까지 모두가 무료로 사용할 수 있게 · 베타테스터 신청도 전부 없애고"):
//  무료 기간(PAID_FROM 전)에는 엠베서더가 아니어도 로그인한 회원 누구나 amb-album 길로 추억앨범을 돈 없이 바로 하나 만든다.
//  결제 끝나는 날 = FREE_END(12/31 23:59:59) — 1/1 0시부터는 보기만(이용권으로 연장하면 1/1 부터 이어서 다시 씀) · 앨범 메모 FREE_ALBUM_NOTE.
const FREE_ALBUM_NOTE = '12월 무료';
const GIFT_ALBUM_NOTE = 'PRO 선물';
const FREE_ALBUM_OVER = '추억앨범 무료 만들기는 12월 31일까지였어요. 이용권을 신청하면 앨범을 만들 수 있어요.';
const isAmb = async (member: string) => Boolean(await q(db.from('bj_ambassadors').select('member').eq('member', member).maybeSingle()));
// 운영자 앱 "회원" 탭 한 줄(ops-members · ops-amb). 비밀번호·카카오 번호·본인인증 값은 내보내지 않는다(가입 방법은 칸이 비었는지만 본다).
const MEMBER_COLS = 'id,login_id,kakao,nickname,role,is_admin,state,created,seen';
// spoon(11/28 밤 사용자 "왜 회원 중에 긴새벽이 없지"): 그 회원의 먼치킨(봇·송출 기기)에 남은 스푼 닉네임·태그 — 카카오로 가입하며 먼치킨 닉네임을 안 정한 회원도 알아보게.
//  최근에 쓴 기기 먼저, 같은 닉네임·태그는 한 번, 3개까지. 기기 표(junlive_devices — 사용 승인)에 이미 있는 값이라 새로 모으는 것은 없다.
function memberOut(m: any, devs: any[], owns: any[], ents: any[], ambs: any[], spoonOf: Map<string, any> = new Map()) {
  const mine = (list: any[]) => list.filter((x) => x.member === m.id);
  const seenSpoon = new Set<string>(), spoon: any[] = [];
  for (const d of [...mine(devs)].sort((a, b) => (Number(b.seen) || 0) - (Number(a.seen) || 0))) {
    const s = spoonOf.get(d.device);
    if (!s || !(s.nick || s.tag) || seenSpoon.has(s.nick + '@' + s.tag) || spoon.length >= 3) continue;
    seenSpoon.add(s.nick + '@' + s.tag); spoon.push({ nick: s.nick, tag: s.tag });
  }
  const e: Record<string, number> = Object.fromEntries(mine(ents).map((x) => [x.product, Number(x.until)]));
  const progs = new Set(mine(devs).map((d) => d.program));
  const a = ambs.find((x) => x.member === m.id);
  const used = (...programs: string[]) => mine(devs).filter((d) => programs.includes(d.program)).reduce((t, d) => Math.max(t, Number(d.seen) || 0, Number(spoonOf.get(d.device)?.seen) || 0), 0) || null;
  return { id: m.id, nick: m.nickname || '', how: m.kakao && m.login_id ? 'both' : m.kakao ? 'kakao' : m.login_id ? 'id' : '', role: m.role === 'dj' ? 'dj' : 'listener',
    admin: m.is_admin === true, state: m.state || 'active', created: Number(m.created) || 0, seen: Number(m.seen) || 0, bot: progs.has('bot'), studio: progs.has('studio'), web: progs.has('web'),
    albums: mine(owns).length, ents: { munchkin: e.munchkin || null, album: e.album || null }, amb: a ? { since: Number(a.since) || 0, note: a.note || '' } : null, spoon,
    // botSeen(11/28 밤 사용자 "최근 봇 사용순서대로"): 이어진 봇 기기가 마지막으로 서버에 닿은 때(사용 승인 표 seen · 계정 잇기 표 seen 중 늦은 것) · 없으면 null
    // studioSeen(12/22 지원 님 "무무로 방송중인데 12월 17일이 가장 최신 사용으로 나와"): 무무스튜디오 기기도 같은 방법으로 — 화면이 둘 중 늦은 것을 보여 준다
    botSeen: used('bot', 'web'), studioSeen: used('studio'),
    // live: 지금 방송 중인 프로그램('studio' 무무 · 'bot' 먼치킨 봇 · 'web' 웹에서 켠 봇 · '' 아님)
    live: ['studio', 'bot', 'web'].find((p) => mine(devs).some((d) => d.program === p && spoonOf.get(d.device)?.live)) || '' };
}
// 기기 번호 → 스푼 닉네임·태그(junlive_devices). 주소가 너무 길어지지 않게 100개씩 묻는다.
const LIVE_FRESH = 12 * 60000;   // 상태는 늦어도 5분마다 온다 — 두 번 빠질 때까지는 방송 중으로 본다
// 무무 0.1.23 까지는 스푼이 4시간에 끝낸 방송을 몰라 계속 "방송 중"으로 보낸다(12/22 지원 님 "긴새벽 방송중 아닌데 운영페이지에선 무무로 방송중이라고 떠").
//  그래서 무무가 방송 중이라는 회원만 스푼 공개 검색으로 한 번 더 본다. 태그가 똑같은 사람이 아니라고 할 때만 뺀다(못 물으면 보고를 믿는다). 1분 기억.
const liveSeen = new Map<string, { at: number; on: boolean | null }>();
async function spoonSaysLive(tag: string): Promise<boolean | null> {
  const kept = liveSeen.get(tag);
  if (kept && Date.now() - kept.at < 60000) return kept.on;
  let on: boolean | null = null;
  try {
    const res = await http('https://kr-gw.spooncast.net/search/user?keyword=' + encodeURIComponent(tag), { signal: AbortSignal.timeout(3000) });
    const me = res.ok ? ((await res.json())?.results || []).find((x: any) => x?.tag === tag) : null;
    if (typeof me?.is_live === 'boolean') on = me.is_live;
  } catch { /* 못 물었다 */ }
  if (liveSeen.size > 500) liveSeen.clear();
  liveSeen.set(tag, { at: Date.now(), on });
  return on;
}
async function spoonMap(devs: any[]) {
  const ids = [...new Set(devs.map((d) => d.device).filter((x) => typeof x === 'string' && x))] as string[];
  const out = new Map<string, any>();
  for (let i = 0; i < ids.length; i += 100) {
    const rows: any = await q(db.from('junlive_devices').select('id,nickname,tag,seen').in('id', ids.slice(i, i + 100)));
    for (const r of rows || []) out.set(r.id, { nick: line(r.nickname, 40), tag: line(r.tag, 40), seen: Number(r.seen) || 0 });
    // 프로그램이 몇 분마다 보내는 상태 한 줄(12/22 지원 님 "아직 운영페이지에 똑바로 안떠"): 사용 승인 seen 은 켤 때만 바뀌어 방송 중에도 옛 시각이었다.
    //  report 에는 봇 주소 열쇠가 있어 화면으로 내보내지 않는다(때와 방송 중인지만 쓴다). 못 읽으면 예전처럼 seen 만.
    const now: any = await q(db.from('jl_bot_status').select('device_id,at,report').in('device_id', ids.slice(i, i + 100))).catch(() => []);
    for (const r of now || []) {
      const at = Date.parse(r.at) || 0, old = out.get(r.device_id) || { nick: '', tag: '', seen: 0 };
      out.set(r.device_id, { ...old, seen: Math.max(old.seen, at), live: r.report?.live === true && Date.now() - at < LIVE_FRESH });
    }
  }
  // 웹 기기의 승인 신청자(web-…)는 스푼 계정이 아니다. 확인 전이나 연결 해제 후에는 비워 둔다.
  for (const d of devs) if (d.program === 'web') {
    const prev = out.get(d.device) || { seen: 0 };
    out.set(d.device, { ...prev, nick: line(d.web_spoon_nick || '', 40), tag: line(d.web_spoon_tag || '', 40).replace(/^@+/, '') });
  }
  const studio = new Set(devs.filter((d) => d.program === 'studio').map((d) => d.device));
  await Promise.all([...out].filter(([id, d]) => d.live && d.tag && studio.has(id)).slice(0, 40).map(async ([, d]) => { if (await spoonSaysLive(d.tag) === false) d.live = false; }));
  return out;
}
// 그 회원 한 사람 몫만 읽기(ops-amb 의 답)
async function memberRow(id: string) {
  const m: any = await q(db.from('bj_members').select(MEMBER_COLS).eq('id', id).maybeSingle());
  if (!m) return null;
  const [devs, owns, ents, ambs]: any = await Promise.all([
    q(db.from('bj_member_devices').select('member,program,device,seen,web_spoon_nick,web_spoon_tag').eq('member', id)),
    q(db.from('bj_album_owners').select('member').eq('member', id)),
    q(db.from('bj_entitlements').select('member,product,until').eq('member', id)),
    q(db.from('bj_ambassadors').select('member,since,note').eq('member', id))]);
  const gifts: any[] = await q(db.from('bj_orders').select('member').eq('member', id).eq('pay', 'gift').eq('state', 'paid'));
  return { ...memberOut(m, devs, owns, ents, ambs, await spoonMap(devs)), ...giftCount(gifts, id) };
}
// ── 운영자 메시지(v17, 2026-11-28 밤 — 사용자 "답장 기능 없이 내가 메세지 보내고, 그 사람이 확인하기 누르면 나한테 확인했음") ──
// 표 bj_op_messages(id 번호 · member 받는 회원 · body 글 · created 보낸 때 · by_member 보낸 운영자 · delivered 봇에 처음 닿은 때 · seen [확인했어요] 누른 때).
//  운영자: ops-msg-send {member, body} → 넣기 · ops-msgs → 최근 7일 전부(새것부터) · ops-msg-del {id} → 지우기(봇 알림칸에서도 다음 report 부터 사라짐).
//  회원(봇이 계정 세션으로): op-msg-seen {id} → 내 메시지면 seen 을 적고, 처음 적을 때만 운영자 휴대폰에 푸시(pushTo null — 입금 알림과 같은 길). 이미 확인했으면 그대로.
//  봇에 보내는 것은 spoon-link(본 줄 저장소) report 의 답 — 그쪽이 delivered 를 채운다. 30일 지난 줄은 여기서 가끔(2%) 지운다.
const MSG_KEEP = 7 * DAY, MSG_DROP = 30 * DAY, MSG_MAX = 500;
const MSG_NONE = '메시지를 찾을 수 없어요.';
// 전체 메시지(v18): 받는 사람마다 한 줄씩 넣고(fan-out) 같은 묶음 번호 batch('b' + 11자)를 적는다 — 봇·spoon-link 는 한 사람 메시지와 똑같이 받는다. batch null = 한 사람에게 보낸 것.
// b는 기존 봇 전용, s는 봇과 무무 공통. 예전 화면에서 보낸 글의 대상은 넓히지 않는다.
const BATCH_RE = /^[bs][a-z2-9]{11}$/;
async function allRecipients(both: boolean) {
  const devs: any[] = await q(db.from('bj_member_devices').select('member').in('program', both ? ['bot','studio'] : ['bot']).limit(10000));
  const ids = [...new Set(devs.map((d) => d.member).filter((x) => typeof x === 'string' && x))] as string[];
  const out: string[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const rows: any[] = await q(db.from('bj_members').select('id,state,is_admin').in('id', ids.slice(i, i + 100)));
    for (const m of rows) if (m.is_admin !== true && m.state === 'active') out.push(m.id);
  }
  return out;
}
// 글 다듬기: 줄바꿈은 두고(\r\n·\r → \n) 탭은 빈칸으로, 그 밖의 제어 문자(C0·DEL·C1)는 뺀다 → 앞뒤 공백을 자르고 1~500자(글자 수 — 표의 char_length 와 같은 셈)
function msgBody(v: unknown) {
  if (typeof v !== 'string') throw fail(400, '보낼 글을 적어 주세요.');
  const text = [...v.normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, ' ')].filter((ch) => {
    const c = ch.charCodeAt(0);
    return ch === '\n' || (c >= 32 && c !== 127 && !(c >= 128 && c <= 159));
  }).join('').trim();
  const n = [...text].length;
  if (!n) throw fail(400, '보낼 글을 적어 주세요.');
  if (n > MSG_MAX) throw fail(400, `글은 ${MSG_MAX}자까지 보낼 수 있어요. 지금 ${n}자예요.`);
  return text;
}
const msgId = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && /^[0-9]{1,15}$/.test(v) ? Number(v) : NaN);
// 회원 이름(운영자 메시지 목록·확인 알림): 먼치킨 닉네임 → 이어진 먼치킨 기기의 스푼 닉네임(봇 먼저, 그다음 최근 기기 — spoonMap) → 'DJ'
async function namesOf(ids: string[]) {
  const uniq = [...new Set(ids.filter((x) => typeof x === 'string' && x))];
  const out = new Map<string, string>();
  if (!uniq.length) return out;
  const [ms, devs]: any = await Promise.all([
    q(db.from('bj_members').select('id,nickname').in('id', uniq)),
    q(db.from('bj_member_devices').select('member,program,device,seen,web_spoon_nick,web_spoon_tag').in('member', uniq))]);
  const spoonOf = await spoonMap(devs);
  for (const id of uniq) {
    const nick = line(ms.find((m: any) => m.id === id)?.nickname, 40);
    const dev = devs.filter((d: any) => d.member === id).sort((a: any, b: any) => Number(b.program === 'bot') - Number(a.program === 'bot') || (Number(b.seen) || 0) - (Number(a.seen) || 0))
      .map((d: any) => spoonOf.get(d.device)?.nick).find(Boolean);
    out.set(id, nick || dev || 'DJ');
  }
  return out;
}
const msgOut = (r: any, name: string) => ({ id: Number(r.id), member: r.member, name: name || 'DJ', body: r.body, created: Number(r.created),
  delivered: r.delivered == null ? null : Number(r.delivered), seen: r.seen == null ? null : Number(r.seen), batch: typeof r.batch === 'string' ? r.batch : null });
// 30일 지난 메시지는 가끔(2%) 지운다(다른 표와 같은 꼴) — 못 지워도 하던 일은 그대로
async function dropOldMsgs(now: number) {
  if (Math.random() >= 0.02) return;
  const { error } = await db.from('bj_op_messages').delete().lt('created', now - MSG_DROP);
  if (error) console.error('지난 메시지 지우기', error.code || '');
}

// 먼치킨 이용 기간이 생기는 신청(먼치킨만·먼치킨 + 추억앨범·먼치킨 추가)
const MUNCHKIN_PLANS = ['munchkin', 'bundle', 'add-munchkin'];
// 이용권 선물(ops-gift v28)이 늘릴 요금제 — 받는 사람이 산 요금제 그대로. munchkin-pass kind 와 같은 생각: 돈 내고 산 마지막 신청(선물 뺌 · 테스트 결제는 paid 가 아니라 빠짐) · 엠베서더는 PRO
//  PRO(bundle)·PRO로 올리기(add-album·add-munchkin) → 'bundle'(봇 + 추억앨범 — 휴대폰 먼치킨은 두 이용권이 다 남아 있으면 PRO) · PLUS 추억앨범만(album) → 'album'
//  · PLUS 봇(munchkin)·산 적 없음 → 'munchkin'(v27 까지와 같음)
//  album = 늘릴 추억앨범: 지금도 가진 앨범 중 결제 끝나는 날(paid_until)이 있는 것만 — 마지막 신청의 앨범이 우선, 아니면 끝나는 날이 가장 늦은 것.
//   paid_until 이 비어 있는 앨범(시범 — 검사 안 함)은 건드리지 않음(선물로 끝나는 날이 새로 생기지 않게). 없으면 null(추억앨범 이용권 기간만 늘림)
//  tier(12/28 지원 님 선물 창에서 등급 고르기 "바로 고쳐"): 'pro' → 늘 bundle · 'plus' → 봇만(추억앨범만 산 분은 지금처럼 추억앨범) · 없으면(옛 화면) 산 요금제 그대로
const GIFT_DAYS = 7;
// PRO 를 선물받은 분의 추억앨범 이용권 끝(12/29 지원 님 "ㅇㅇ 고쳐" — 1/1 뒤에도 앨범을 새로 만들 수 있게): 선물(PRO·추억앨범)을 받았고 그 이용권이 지금 남아 있으면 끝(ms) · 아니면 0
async function giftAlbumUntil(member: string, now: number): Promise<number> {
  const until = Number((await entsOf(member)).album) || 0;
  if (!(until > now)) return 0;
  const got: any = await q(db.from('bj_orders').select('id').eq('member', member).eq('state', 'paid').eq('pay', 'gift').in('plan', ['bundle', 'album']).limit(1));
  return got?.length ? until : 0;
}
// ── 이용권 선물 취소(ops-gift-cancel, 12/30 지원 님 "이용권 선물 취소 기능만들어") ──
// 이용권은 끝나는 날 하나로만 남아서, 그 회원에게 늘린 신청을 받은 차례대로 다시 세어 본다(giftRun — grantOrder 와 같은 셈).
//  · 취소한 선물은 취소한 때까지만 쓴 것으로 세고(아직 시작 전이면 없던 것), 뒤에 붙은 산 이용권·다른 선물은 제 날 수 그대로 앞으로 당겨진다.
//  · 다시 센 날이 지금 저장된 날과 다르면(누가 따로 고침) 고치지 않고 멈춘다. 고칠 때는 다시 센 두 날의 차이만큼만 뺀다.
const GIFT_GAP = 10 * 60000;   // 신청의 때와 실제로 늘린 때가 어긋나는 만큼(같은 날로 봄)
const GIFT_USED = '이미 다 쓴 선물이라 취소할 수 없어요.';
const GIFT_ODD = '이용권 날짜가 받은 기록과 달라서 멈췄어요. 아무것도 바뀌지 않았어요.';
const GIFT_SUB = '자동 갱신을 켠 분이라 취소할 수 없어요. 결제일과 이용권이 어긋날 수 있어요.';
const GIFT_MOVED = '방금 이용권 기간이 바뀌었어요. 창을 닫고 다시 해 주세요.';
const giftAt = (o: any) => Number(o.granted ?? o.done ?? o.created);
// cut = {id, at}: 그 선물을 at 에 취소한 것으로 셈(Infinity 면 취소하지 않은 것) · upto: 그때까지 늘린 것만
function giftRun(orders: any[], product: string, cut: { id: string; at: number }, start = 0, upto = Infinity): number {
  let cur = start;
  const rows = orders.filter((o) => PLANS[o.plan]?.products.includes(product) && giftAt(o) <= upto)
    .sort((a, b) => giftAt(a) - giftAt(b) || Number(a.created) - Number(b.created) || (a.id < b.id ? -1 : 1));
  for (const o of rows) {
    const t = giftAt(o), base = Number(o.months) ? termStart(cur, t) : Math.max(t, cur, PAID_FROM);
    const end = Number(o.months) ? plusMonths(base, Number(o.months)) : o.pay === 'gift' ? base + GIFT_DAYS * DAY : Math.max(cur, Number(o.until_to) || t);
    const stop = o.id === cut.id ? cut.at : o.state === 'canceled' ? Number(o.done) : Infinity;
    cur = stop >= end ? end : stop <= base ? cur : stop;
  }
  return cur;
}
type GiftSet = { table: string; key: Record<string, string>; col: string; from: number; to: number | null };
// 취소하면 바뀔 것 — sets: 고칠 줄 · again: 이미 취소대로 되어 있음. 안 되는 까닭은 Fail 로.
async function giftCancelPlan(g: any, now: number): Promise<{ sets: GiftSet[]; again: boolean }> {
  const at = g.state === 'canceled' ? Number(g.done) : now;
  const real = (list: any[]) => list.filter((o) => o.state === 'paid' || (o.pay === 'gift' && o.granted != null));
  const mine = real(await q(db.from('bj_orders').select('*').eq('member', g.member).in('state', ['paid', 'canceled'])));
  const ents = await entsOf(g.member);
  const products = PLANS[g.plan].products;
  const keep = { id: g.id, at: Infinity }, cut = { id: g.id, at };
  const sets: GiftSet[] = [];
  let touched = 0;
  const put = (act: number, old: number, next: number, set: Omit<GiftSet, 'from' | 'to'>, none: number | null) => {
    if (old - next < GIFT_GAP) return;
    touched++;
    if (Math.abs(Math.max(act, FREE_END) - Math.max(next, FREE_END)) < GIFT_GAP) return;   // 이미 취소대로(앞서 하다 끊긴 것)
    if (Math.abs(act - old) >= GIFT_GAP) throw fail(409, GIFT_ODD);
    sets.push({ ...set, from: act, to: next > FREE_END ? act - (old - next) : none });
  };
  for (const p of products) put(ents[p] || 0, giftRun(mine, p, keep), giftRun(mine, p, cut), { table: 'bj_entitlements', key: { member: g.member, product: p }, col: 'until' }, null);
  if (products.includes('album')) {
    const ids = [...new Set([...await ownsOf(g.member), g.album].filter(Boolean))] as string[];
    const albums: any[] = ids.length ? await q(db.from('bj_albums').select('id,note,created,paid_until').in('id', ids)) : [];
    const on: any[] = ids.length ? real(await q(db.from('bj_orders').select('*').in('album', ids).in('state', ['paid', 'canceled']))) : [];
    for (const a of albums) {
      if (a.paid_until == null) continue;   // 끝나는 날이 없는 앨범(시범)은 선물도 안 건드렸다
      const rows = on.filter((o) => o.album === a.id);
      // PRO 를 선물받아 만든 앨범은 만들 때의 추억앨범 이용권 끝에서 시작했다(amb-album)
      const run = (c: typeof cut) => giftRun(rows, 'album', c, a.note === GIFT_ALBUM_NOTE ? Math.max(FREE_END, giftRun(mine, 'album', c, 0, Number(a.created))) : FREE_END);
      put(Number(a.paid_until), run(keep), run(cut), { table: 'bj_albums', key: { id: a.id }, col: 'paid_until' }, FREE_END);
    }
  }
  if (!touched) throw fail(409, GIFT_USED);
  if (sets.length) {
    const subs: any[] = await q(db.from('bj_subs').select('plan').eq('member', g.member).eq('state', 'active').eq('test_only', false));
    if (subs.some((s) => PLANS[s.plan]?.products.some((p) => products.includes(p)))) throw fail(409, GIFT_SUB);
  }
  return { sets, again: !sets.length };
}
// 읽은 값 그대로일 때만 고침(그새 바뀌었으면 false)
async function giftPut(s: GiftSet, from: number | null, to: number | null): Promise<boolean> {
  if (from == null) { await q(db.from(s.table).upsert({ ...s.key, [s.col]: to })); return true; }
  let b: any = to == null ? db.from(s.table).delete() : db.from(s.table).update({ [s.col]: to });
  for (const [k, v] of Object.entries(s.key)) b = b.eq(k, v);
  return (await q<any[]>(b.eq(s.col, from).select(s.col)))?.length > 0;
}
const giftCount = (list: any[], id: string) => { const n = list.filter((o) => o.member === id).length; return n ? { gifts: n } : {}; };   // 회원 탭 [선물 취소] 단추
async function giftPlanOf(member: string, tier?: string): Promise<{ plan: string; album: string | null }> {
  const [last, amb, owns]: any = await Promise.all([
    q(db.from('bj_orders').select('plan,album').eq('member', member).eq('state', 'paid').neq('pay', 'gift').order('done', { ascending: false }).limit(1)),
    isAmb(member), ownsOf(member)]);
  const o = last?.[0];
  const bought = amb || (o && o.plan !== 'munchkin' && o.plan !== 'album') ? 'bundle' : o?.plan === 'album' ? 'album' : 'munchkin';
  const plan = tier === 'pro' ? 'bundle' : tier === 'plus' && bought === 'bundle' ? 'munchkin' : bought;
  if (plan === 'munchkin' || !owns.length) return { plan, album: null };
  const rows: any[] = await q(db.from('bj_albums').select('id,paid_until').in('id', owns));
  const paid = rows.filter((a) => a.paid_until != null).sort((a, b) => Number(b.paid_until) - Number(a.paid_until));
  return { plan, album: (paid.find((a) => a.id === o?.album) || paid[0])?.id ?? null };
}
// 입금 확인 전 임시 이용권(합침 고침 라운드 1 D — 사용자 12/6 밤 "나 추천대로"): 1/1(PAID_FROM) 뒤에만 · 먼치킨이 든 계좌이체 신청을 "입금했어요"(sent) 하고
//  기다리는 중이면 그중 가장 이른 sent + 48시간까지 먼치킨(봇·송출)을 먼저 쓴다 → 그때(ms) · 없으면 0. 추억앨범(쓰기·이용권)은 건드리지 않는다.
//  · 한 사람당 한 번: sent 가 찍힌 채 paid 가 아닌 끝난 계좌이체 신청(거절·취소)이 하나라도 있으면 0(입금 안 하고 눌렀다가 거절된 분은 다시 못 받음)
//    — 돈을 낸 적이 있는(paid) 분은 다음 계좌이체 때도 받음 · 여러 신청을 겹쳐 눌러도 가장 이른 sent 기준이라 늘어나지 않음
//  · 운영자가 거절하면 그 다음 물음부터 0(그 신청이 pending 이 아니게 되고, 거절된 sent 신청이 생김)
const TEMP_MS = 48 * 3600000;
async function tempPassOf(member: string, now: number) {
  if (now < PAID_FROM) return 0;
  const [wait, ended]: any = await Promise.all([
    q(db.from('bj_orders').select('sent').eq('member', member).eq('state', 'pending').eq('pay', 'bank').in('plan', MUNCHKIN_PLANS).not('sent', 'is', null)
      .order('sent', { ascending: true }).limit(1)),
    q(db.from('bj_orders').select('id').eq('member', member).eq('pay', 'bank').in('state', ['rejected', 'canceled']).not('sent', 'is', null).limit(1))]);
  if (!wait.length || ended.length) return 0;
  // 12월에 "입금했어요" 한 신청도 1/1 0시부터 48시간(검토 고침 Minor 4 — 1/1 전 48시간은 무료 기간이라 쓸모없음)
  const until = Math.max(Number(wait[0].sent), PAID_FROM) + TEMP_MS;
  return until > now ? until : 0;
}
const ALBUM_BETA = '추억앨범은 지금 베타 테스트 중이라 아직 신청할 수 없어요. 추후 공개할게요.';
const yearOf = (c: any, k: string) => c.year[k] || c.prices[k] * 12;
const priceOf = (c: any, plan: string, months: number) => (months === 12 ? yearOf(c, plan) : c.prices[plan] * months);
// 추가 값: 더하는 것의 한 달 값 × 남은 날 ÷ 30(꽉 찬 한 달은 31일이어도 한 달 값까지만 — 12/30 달력으로 세며), 100원 단위 올림(1년치로 샀으면 1년 값 × 남은 날 ÷ 365). 끝나는 날은 가진 이용권과 같게.
//  한 달 값 = 가진 이용권을 1년치로 샀으면 더하는 것 1년 값 ÷ 12(예: 30,000 ÷ 12 = 2,500), 달마다 샀으면 더하는 것 월 값.
// 남은 날이 몇 달치인지: 날 ÷ 30 과 (꽉 찬 달 수 + 나머지, 나머지는 한 달까지) 중 적은 쪽 — 전보다 비싸지지 않게
function monthShare(from: number, end: number, days: number): number {
  let full = 0, at = from;
  for (let next = plusMonths(at, 1); next <= end; next = plusMonths(at, 1)) { at = next; full++; }
  const rest = Math.ceil((end - at) / DAY);
  return Math.min(days / 30, full + Math.min(1, rest / 30));
}
function addonQuote(c: any, plan: string, ents: Record<string, number>, now: number, yearly: boolean) {
  const a = ADDON[plan];
  const end = ents[a.have] || 0;
  if (end <= now + DAY) return null;                       // 가진 이용권이 없거나 하루도 안 남음
  if ((ents[a.add] || 0) >= end) return null;              // 이미 그날까지 있음
  // 무료 기간(12월 31일까지) 날은 세지 않는다(먼치킨·추억앨범 모두 — 변경-1123)
  const from = Math.max(now, ents[a.add] || 0, PAID_FROM);
  if (from >= end) return null;
  const days = Math.ceil((end - from) / DAY);
  const perMonth = yearly ? yearOf(c, a.add) / 12 : c.prices[a.add];
  if (!(perMonth > 0)) return null;
  // 1년치 기준(2026-12-12 — 1년이 달력 1년이 되며 ÷30 이면 365일 = 30,500원으로 1년 값보다 비싸지던 것): 1년 값 × 남은 날 ÷ 365,
  //  윤년 366일이어도 1년 값을 넘지 않게(남은 날이 들어가는 해 수 × 1년 값까지)
  const amount = yearly
    ? Math.min(Math.ceil((yearOf(c, a.add) * days / 365) / 100) * 100, yearOf(c, a.add) * Math.ceil(days / 366))
    : Math.ceil(Math.round(perMonth * monthShare(from, end, days)) / 100) * 100;
  return { amount, until: end, days, perMonth: Math.round(perMonth), yearly };
}
// 가진 이용권을 마지막으로 1년치로 샀는지(마지막 확인된 일반 신청 기준)
//  운영자 선물(pay gift)은 빼고 "돈 내고 산 마지막 이용권" 기준(고침 라운드 2 — 검토 8 Minor 2: 1년치를 산 DJ 가 1개월 선물을 받으면 추가 값이 달마다 기준으로 올라가던 것)
async function boughtYearly(member: string, product: string) {
  const plans = Object.keys(PLANS).filter((k) => !ADDON[k] && PLANS[k].products.includes(product));
  const r: any = await q(db.from('bj_orders').select('months').eq('member', member).eq('state', 'paid').neq('pay', 'gift').in('plan', plans).order('done', { ascending: false }).limit(1));
  return r?.[0]?.months === 12;
}
async function addonsOf(c: any, member: string, ents: Record<string, number>, now: number) {
  const out: Record<string, any> = {};
  for (const k of Object.keys(ADDON)) {
    if ((ents[ADDON[k].have] || 0) <= now + DAY) continue;
    const quote = addonQuote(c, k, ents, now, await boughtYearly(member, ADDON[k].have));
    if (quote) out[k] = quote;
  }
  return out;
}
const open = (c: any) => Boolean(c.bank && c.number && c.holder);
const ownsOf = async (member: string) => ((await q(db.from('bj_album_owners').select('album').eq('member', member))) as any[]).map((r) => r.album);
const entsOf = async (member: string) => Object.fromEntries(((await q(db.from('bj_entitlements').select('product,until').eq('member', member))) as any[]).map((e) => [e.product, Number(e.until)]));
// 이용 기간 + 가진 앨범: 추억앨범 기간은 bj_entitlements 와 가진 앨범의 결제 끝나는 날(paid_until) 중 늦은 쪽(운영자가 앨범에 바로 넣은 기간도 보이게)
async function entsFull(member: string) {
  const [ents, albums]: any = await Promise.all([entsOf(member), ownsOf(member).then(albumsOf)]);
  for (const a of albums) if (a.paidUntil && a.paidUntil > (ents.album || 0)) ents.album = a.paidUntil;
  return { ents, albums };
}
// newAlbum: 새 추억앨범 신청이면 {label(주소 이름), name(앨범 이름), host(퓨니코드)} — 확인되면 album 에 새 앨범 번호가 들어간다
// pay(v6) = 'bank'(계좌이체) | 'card'(카드) | 'gift'(운영자 선물 — 금액 0 · 고침 라운드 1) · payAt = 카드 결제가 끝난 때 · state 'test' = 테스트 결제(실제 결제 아님 — 이용권 없음)
// 회원에게 주는 답이라 현금영수증 번호는 넣지 않는다(v7 — 운영자 답은 opsOut)
// sub·subCycle(v7) = 자동 갱신 회차 신청이면 그 구독 번호·회차(아니면 null)
const orderOut = (o: any) => ({ id: o.id, plan: o.plan, months: o.months, amount: o.amount, payer: o.payer, album: o.album, state: o.state, created: o.created, sent: o.sent ?? null, done: o.done ?? null, nick: o.nick, until_to: o.until_to ?? null,
  newAlbum: o.want_host ? { label: o.want_label || '', name: o.want_name || '', host: o.want_host } : null, pay: o.pay === 'card' || o.pay === 'gift' ? o.pay : 'bank', payAt: o.pay_at ?? null,
  sub: o.sub ?? null, subCycle: o.sub_cycle ?? null });
// 운영자 목록·운영자 동작의 답(v7): orderOut + 현금영수증 번호 전체(운영자가 손택스에 넣는다). 회원에게는 이것을 쓰지 않는다.
const opsOut = (o: any) => ({ ...orderOut(o), receipt: receiptKindText(o.receipt_kind) && o.receipt_no ? { kind: o.receipt_kind, number: String(o.receipt_no) } : null,
  ...(o.pay === 'gift' ? { note: o.note || '' } : {}) });   // 선물 메모는 운영자 답에만(고침 라운드 1)

// ── 현금영수증(v7) ──
// 계좌이체 "입금했어요" 때 원하면 받는다(선택). number 는 하이픈·빈칸을 빼고 숫자만 남겨 검사·저장한다.
//  personal(개인 소득공제) = 휴대폰 번호(01 로 시작 10~11자리) 또는 현금영수증 카드 번호(13~19자리) · business(사업자 지출증빙) = 사업자등록번호 10자리.
//  receipt 가 없거나 번호가 비어 있으면 받지 않는 것(null). 틀리면 400.
const RECEIPT_BAD = '현금영수증 번호를 다시 확인해 주세요.';
const receiptKindText = (k: unknown) => (k === 'personal' ? '소득공제' : k === 'business' ? '지출증빙' : '');
function receiptOf(v: unknown): { kind: string; number: string } | null {
  if (v == null) return null;
  if (!isObj(v)) throw fail(400, RECEIPT_BAD);
  const raw = typeof v.number === 'string' ? v.number : v.number == null ? '' : String(v.number);
  const number = raw.replace(/[\s-]+/g, '');
  if (!number) return null;
  const kind = v.kind === 'personal' || v.kind === 'business' ? v.kind : '';
  if (!kind) throw fail(400, '현금영수증 종류를 골라 주세요.');
  const good = kind === 'personal' ? /^01[0-9]{8,9}$/.test(number) || /^[0-9]{13,19}$/.test(number) : /^[0-9]{10}$/.test(number);
  if (!good) throw fail(400, RECEIPT_BAD);
  return { kind, number };
}
// 운영자 알림 한 줄(번호는 넣지 않는다)
const receiptNote = (o: any) => (receiptKindText(o.receipt_kind) && o.receipt_no ? `\n🧾 현금영수증: ${receiptKindText(o.receipt_kind)}` : '');
const periodText = (o: any) => (o.months ? `${o.months === 12 ? '1년' : o.months + '개월'}` : `${new Date(Number(o.until_to) + 9 * 3600000).toISOString().slice(0, 10)}까지`);
const won = (n: number) => n.toLocaleString('ko-KR') + '원';
// 자동 갱신 회차 신청(v7, o.sub 있음)의 운영자 알림 제목 "🔁 자동 결제 ○○원" — 환불이 필요하면 뒤에 " ⚠️ 환불 필요" · 보통 신청이면 빈 글(원래 제목을 씀)
const autoTitle = (o: any, refund = false) => (o?.sub ? `🔁 자동 결제 ${won(Number(o.amount) || 0)}${refund ? ' ⚠️ 환불 필요' : ''}` : '');
async function notifyOps(text: string, title: string, body: string) {
  await pushTo(null, { title, body, url: '/ops/', badge: await waitingCount() });
  const url = env('BILLING_WEBHOOK');
  if (!/^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\//.test(url)) return;
  try { await http(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: text.slice(0, 1900), allowed_mentions: { parse: [] } }), signal: AbortSignal.timeout(8000) }); }
  catch { /* 알림이 안 가도 운영자 화면에 남아 있다 */ }
}
// 운영자 앱 알림 숫자: "입금했어요"를 누른 계좌이체 신청(카드 신청은 운영자가 확인할 것이 없어 빠진다 — v6)
const waitingCount = async () => ((await q(db.from('bj_orders').select('id').eq('state', 'pending').eq('pay', 'bank').not('sent', 'is', null))) as any[]).length;
const quiet = async (p: Promise<unknown>) => { try { await p; } catch (e) { console.error('알림', e); } };

// ── 운영자 앱 푸시(Web Push · VAPID · aes128gcm) ──
// 아이폰은 홈 화면에 추가한 웹 앱만 푸시를 받는다(iOS 16.4+). VAPID 열쇠는 처음 쓸 때 여기서 만들어 bj_settings "vapid" 에 둔다(밖으로 안 나감).
const Z = String.fromCharCode(0);
const PUSH_HOST = /^https:\/\/([a-z0-9-]+\.)*(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)\//;
const b64u = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (ch) => ch.charCodeAt(0));
const cat = (...parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of parts) { out.set(x, i); i += x.length; } return out; };
let vapidCache: { key: CryptoKey; pub: string } | null = null;
async function vapid() {
  if (vapidCache) return vapidCache;
  let r: any = await q(db.from('bj_settings').select('value').eq('key', 'vapid').maybeSingle());
  if (!r?.value?.jwk) {
    const kp: any = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const value = { jwk: await crypto.subtle.exportKey('jwk', kp.privateKey), pub: b64u(await crypto.subtle.exportKey('raw', kp.publicKey)) };
    await q(db.from('bj_settings').upsert({ key: 'vapid', value, updated: Date.now() }, { onConflict: 'key', ignoreDuplicates: true }));
    r = await q(db.from('bj_settings').select('value').eq('key', 'vapid').maybeSingle());
  }
  const key = await crypto.subtle.importKey('jwk', r.value.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return (vapidCache = { key, pub: r.value.pub });
}
async function vapidAuth(endpoint: string) {
  const v = await vapid();
  const part = (o: unknown) => b64u(enc.encode(JSON.stringify(o)));
  const unsigned = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:likegorogoro@naver.com' });
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, v.key, enc.encode(unsigned));
  return `vapid t=${unsigned}.${b64u(sig)}, k=${v.pub}`;
}
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, len * 8));
}
async function seal(sub: any, text: string) {
  const ua = unb64u(sub.p256dh), auth = unb64u(sub.auth);
  const mine: any = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const minePub = new Uint8Array(await crypto.subtle.exportKey('raw', mine.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', ua, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, mine.privateKey, 256));
  const ikm = await hkdf(auth, shared, cat(enc.encode('WebPush: info' + Z), ua, minePub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm' + Z), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce' + Z), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, cat(enc.encode(text), new Uint8Array([2]))));
  const head = new Uint8Array(21); head.set(salt, 0); new DataView(head.buffer).setUint32(16, 4096); head[20] = 65;
  return cat(head, minePub, body);
}
// member 가 있으면 그 사람 기기만, 없으면 모든 운영자 기기. 받은 기기 수를 돌려준다.
async function pushTo(member: string | null, msg: Record<string, unknown>) {
  let ids: string[] = member ? [member] : ((await q(db.from('bj_members').select('id').eq('is_admin', true))) as any[]).map((r) => r.id);
  if (!ids.length) return 0;
  const subs: any[] = await q(db.from('bj_push_subs').select('*').in('member', ids));
  const text = JSON.stringify(msg);
  let sent = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      const r = await http(s.endpoint, { method: 'POST', body: await seal(s, text), signal: AbortSignal.timeout(8000),
        headers: { 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high', Authorization: await vapidAuth(s.endpoint) } });
      if (r.status === 404 || r.status === 410) await q(db.from('bj_push_subs').delete().eq('id', s.id));   // 앱을 지웠거나 폰을 바꿈
      else if (r.ok) { sent++; await q(db.from('bj_push_subs').update({ ok: Date.now() }).eq('id', s.id)); }
      else console.error('push', r.status, (await r.text().catch(() => '')).slice(0, 200));
    } catch (e) { console.error('push', String(e)); }
  }));
  return sent;
}

// ── 새 추억앨범 만들기(운영자가 입금을 확인할 때) ──
// 앨범(bj_albums) → 주소(bj_hosts) → 사이트가 읽는 주소 파일(저장소 h/<주소>.json — bakje writeHost 와 같은 모양) → 주인(신청한 계정, bj_album_owners)
//  → 그 계정을 DJ 로 → 신청에 새 앨범 번호 → 그 계정의 먼치킨(봇 프로그램 중 사용 승인된 가장 최근 기기)을 최초 박제판 저절로 올리기에 잇는다(bj_bots).
// 중간에 실패하면 만든 것을 지운다(앨범을 지우면 주소·주인·봇 줄은 함께 지워진다).
// extra(2026-11-28 엠베서더 amb-album): note = 앨범 메모 · paidUntil = 결제 끝나는 날 · 신청(o.id)이 없으면 신청 줄은 고치지 않는다
async function makeAlbum(o: any, now: number, extra: { note?: string; paidUntil?: number } = {}) {
  if (!o.member) throw fail(409, '신청한 회원이 탈퇴했어요. 이 신청은 거절해 주세요.');
  const host = String(o.want_host || '');
  if (await q(db.from('bj_hosts').select('host').eq('host', host).maybeSingle())) throw fail(409, HOST_TAKEN_OPS);
  const name = line(o.want_name, 40) || '추억앨범';
  let id = '';
  for (let i = 0; i < 5 && !id; i++) {
    const cand = 'a' + rid(9);   // ALBUM_RE ^[a-z][a-z0-9-]{1,30}$ 에 맞는 번호
    const { error } = await db.from('bj_albums').insert({ id: cand, name, note: extra.note || '먼치킨.com 신청 ' + o.id, created: now, ...(extra.paidUntil ? { paid_until: extra.paidUntil } : {}) });
    if (!error) id = cand;
    else if (error.code !== '23505') { console.error(error); throw fail(503, BROKEN); }
  }
  if (!id) throw fail(503, BROKEN);
  let wrote = false;
  try {
    const h = await db.from('bj_hosts').insert({ host, album: id, created: now });
    if (h.error) { if (h.error.code === '23505') throw fail(409, HOST_TAKEN_OPS); console.error(h.error); throw fail(503, BROKEN); }
    const up = await db.storage.from('bakje').upload(`h/${host}.json`, new Blob([JSON.stringify({ album: id, name })], { type: 'application/json' }), { upsert: true, contentType: 'application/json', cacheControl: '60' });
    if (up.error) { console.error('host', up.error.message); throw fail(503, BROKEN); }
    wrote = true;
    await q(db.from('bj_album_owners').upsert({ album: id, member: o.member, created: now }));
    await q(db.from('bj_members').update({ role: 'dj' }).eq('id', o.member));
    if (o.id) await q(db.from('bj_orders').update({ album: id }).eq('id', o.id));
    const devs: any[] = await q(db.from('bj_member_devices').select('device,seen').eq('member', o.member).eq('program', 'bot').order('seen', { ascending: false }).limit(20));
    if (devs.length) {
      const ok: any[] = await q(db.from('junlive_devices').select('id,nickname,tag').in('id', devs.map((d) => d.device)).eq('state', 'approved'));
      const pick = devs.map((d) => ok.find((x) => x.id === d.device)).find(Boolean);
      if (pick) await q(db.from('bj_bots').upsert({ id: pick.id, album: id, label: [pick.nickname, pick.tag && '@' + pick.tag].filter(Boolean).join(' ').slice(0, 40), created: now }));
    }
    return id;
  } catch (e) {
    try {
      if (wrote) { const rm = await db.storage.from('bakje').remove([`h/${host}.json`]); if (rm.error) console.error('주소 파일 지우기', rm.error.message); }
      const del = await db.from('bj_albums').delete().eq('id', id);
      if (del.error) console.error('앨범 지우기', del.error);
    } catch (x) { console.error(x); }
    throw e;
  }
}

// ── 신청 만들기(order · card-start 가 같이 씀 — 검사가 두 벌이 되지 않게, v6) ──
// 금액은 서버가 정한다(priceOf · addonQuote — 화면이 보낸 값은 안 믿음). 한도·횟수는 order 의 것 그대로(1시간 10번 · 기다리는 신청 3개).
//  pay 'card' + testOnly(테스트 모드에서 만든 카드 신청): 어떤 결제가 와도 이용권 없음. 새 앨범 주소는 잡아 두지 않고 메모(note)에만.
//  카드는 같은 내용(이용권·기간·앨범·금액)의 결제 안 끝난 카드 신청이 있으면 새로 안 만들고 그것을 준다(reuse).
//  extra.sub(v7 — 자동 갱신 첫 회차): 그 구독의 신청(sub·sub_cycle)으로 늘 새로 만든다(다시 쓰기 없음). 구독 줄(bj_subs)을 먼저 넣은 뒤 부른다(외래 키).
// 연장할 추억앨범 고르기(buildOrder·자동 갱신이 같이 씀): 보낸 album 이 가진 앨범이면 그것, 가진 앨범이 하나면 그것, 아니면 null
const albumPick = (b: any, owns: string[]) => (typeof b.album === 'string' && owns.includes(b.album) ? b.album : owns.length === 1 ? owns[0] : null);
// 신청 줄 만들기(buildOrder · 자동 갱신 회차 신청이 같이 씀 — 사전 점검 S6): 번호 'o'+11자 · 입금자명(닉네임 6자 + 숫자 4자리)
//  · 카드면 pay_id 'mk-'+번호·test_only(+ 메모 · 자동 갱신 회차면 sub·sub_cycle)
function orderRow(me: any, now: number, v: { plan: string; months: number; amount: number; album: string | null; untilTo?: number | null; want?: { host: string; label: string; name: string } | null;
  pay?: string; testOnly?: boolean; note?: string; sub?: string; subCycle?: number }): any {
  const payer = ((me.nickname || 'DJ').replace(/\s+/g, '').slice(0, 6)) + digits4();
  const id = 'o' + rid(11);
  return { id, member: me.id, nick: me.nickname || '', plan: v.plan, months: v.months, amount: v.amount, payer, album: v.album, created: now, until_to: v.untilTo ?? null,
    want_host: v.want?.host ?? null, want_label: v.want?.label ?? null, want_name: v.want?.name ?? null,
    ...(v.pay === 'card' ? { pay: 'card', pay_id: 'mk-' + id, test_only: v.testOnly === true, ...(v.note ? { note: v.note } : {}), ...(v.sub ? { sub: v.sub, sub_cycle: v.subCycle ?? 1 } : {}) } : {}) };
}
async function buildOrder(b: any, me: any, now: number, c: any, pay = 'bank', testOnly = false, extra: { sub?: string; subCycle?: number } = {}): Promise<{ row: any; reuse: boolean }> {
  if (!open(c)) throw fail(503, '이용권 신청을 준비하고 있어요. 조금 뒤에 다시 해 주세요.');
  const plan = typeof b.plan === 'string' && PLANS[b.plan] ? b.plan : '';
  if (!plan) throw fail(400, '이용권을 골라 주세요.');
  const add = ADDON[plan];
  if (!c.prices[add ? add.add : plan]) throw fail(400, '이 이용권은 아직 준비 중이에요.');
  const months = add ? 0 : Number(b.months);
  if (!add && !MONTHS.includes(months)) throw fail(400, '기간을 골라 주세요.');
  // 본인인증은 2026-11-18 뺐다 — 로그인한 회원이면 신청할 수 있다
  let amount = add ? 0 : priceOf(c, plan, months), untilTo: number | null = null;
  if (add) {
    const quote = (await addonsOf(c, me.id, (await entsFull(me.id)).ents, now))[plan];
    if (!quote) throw fail(400, `지금은 ${PLANS[plan].name}를 할 수 없어요. 일반 이용권으로 신청해 주세요.`);
    amount = quote.amount; untilTo = quote.until;
  }
  let album: string | null = null, want: { host: string; label: string; name: string; busy: boolean } | null = null, note = '';
  if (PLANS[plan].products.includes('album')) {
    const owns = await ownsOf(me.id);
    if (!owns.length) {   // 앨범이 아직 없는 DJ — 새 추억앨범 신청(v4). 베타 동안(albumOpen 아님)에는 받지 않는다(운영자가 직접 만든 시범 앨범만)
      if (testOnly) note = testAlbumNote(b.newAlbum, me);
      else {
        if (!c.albumOpen) throw fail(403, ALBUM_BETA);
        want = await newAlbumOf(b.newAlbum, me, pay);
      }
    }
    else {
      album = albumPick(b, owns);
      if (!album) throw fail(400, '연장할 추억앨범을 골라 주세요.');
    }
  }
  if (pay === 'card') {
    // 자동 갱신 회차 신청(sub 있음 — v7)은 서버만 다룬다: 다시 쓰지도 정리하지도 않는다
    const mine: any[] = await q(db.from('bj_orders').select('*').eq('member', me.id).eq('state', 'pending').eq('pay', 'card').is('sub', null));
    const same = extra.sub ? undefined : mine.find((o) => !o.pay_channel && o.plan === plan && o.months === months && (o.album ?? null) === album && (o.want_host ?? null) === (want?.host ?? null)
      && o.amount === amount && (o.until_to ?? null) === untilTo && o.test_only === testOnly);
    // 결제창을 닫아 버린 다른 내용의 카드 신청(돈이 들어온 적 없음)은 포트원에 물어 결제 없음(404)·READY 면 취소로 정리 — 기다리는 신청 한도에 막히지 않게(고침 2)
    await Promise.all(mine.filter((o) => o !== same && !o.pay_channel).map((o) => dropIfUnpaid(o, now)));
    if (same) return { row: same, reuse: true };
    // 새 앨범 신청은 한 번에 하나만 — 결제 안 끝난 카드 새 앨범 신청이 정리되고 나서도 남아 있으면 409
    if (want?.busy) {
      const still: any[] = await q(db.from('bj_orders').select('id').eq('member', me.id).eq('state', 'pending').not('want_host', 'is', null).limit(1));
      if (still.length) throw fail(409, ALBUM_WAITING);
    }
  }
  if (!await hit('bjod:' + me.id, 3600, 10)) throw fail(429, '신청을 너무 자주 했어요. 조금 뒤에 다시 해 주세요.');
  const waiting: any = await q(db.from('bj_orders').select('id').eq('member', me.id).eq('state', 'pending').is('sub', null));   // 자동 갱신 회차 신청은 셈에서 빠진다(v7)
  if (waiting.length >= 3) throw fail(409, '확인을 기다리는 신청이 있어요. 그 신청을 마치거나 취소한 뒤 다시 해 주세요.');
  const row: any = orderRow(me, now, { plan, months, amount, album, untilTo, want, pay, testOnly, note, sub: extra.sub, subCycle: extra.subCycle });
  await q(db.from('bj_orders').insert(row));
  return { row: { ...row, state: 'pending' }, reuse: false };
}

// 이용 기간 늘리기(ops-confirm · 카드 결제가 같이 씀 — v6). 새 추억앨범 신청이면 앨범부터 만든다.
//  계좌이체(ops-confirm): 앨범을 만들다 실패하면 신청을 기다림으로 되돌리고 오류(운영자가 다시 확인하거나 거절).
//  카드(card): 돈이 이미 들어왔으니 paid 그대로 두고 기간은 늘린다 — albumFail 에 까닭(운영자 알림: 직접 만들거나 환불).
async function grantOrder(o: any, now: number, card = false) {
  let albumFail = '';
  if (o.want_host && !o.album) {
    try { o.album = await makeAlbum(o, now); }
    catch (e) {
      if (!card) {
        const { error } = await db.from('bj_orders').update({ state: 'pending', done: null }).eq('id', o.id).eq('state', 'paid');
        if (error) console.error('되돌리기', error);
        throw e;
      }
      console.error('카드 결제 앨범 만들기', e);
      albumFail = e instanceof Fail ? e.message : BROKEN;
    }
  }
  // 일반: 지금(또는 남은 끝)부터 개월 수만큼 더함(termStart·plusMonths — 한국 시각 달력) · 추가(months 0): 맞춘 끝나는 날(until_to)까지
  //  무료 기간(12월 31일까지)에 확인돼도 1월 1일부터 센다 — 먼치킨(v5)·추억앨범과 앨범 결제 끝나는 날 모두(변경-1123). 새 앨범은 바로 만들어져 그 전에도 쓴다
  const out: Record<string, number> = {};
  //  선물 날 수(giftDays — v28 ops-gift 만 넣는 잠깐 값, 표에 없음): 이용권마다 자기 끝(지금·1월 1일 중 늦은 때)부터 그 날 수 — PRO 선물이 봇·추억앨범 끝이 달라도 각각 7일씩
  const next = (cur: number) => (o.months ? plusMonths(termStart(cur, now), Number(o.months))
    : o.giftDays ? Math.max(now, cur, PAID_FROM) + Number(o.giftDays) * DAY : Math.max(cur, Number(o.until_to) || now));
  if (o.member) {
    const ents = await entsOf(o.member);
    for (const p of PLANS[o.plan].products) {
      const until = next(ents[p] || 0);
      await q(db.from('bj_entitlements').upsert({ member: o.member, product: p, until }));
      out[p] = until;
    }
  }
  if (o.album && PLANS[o.plan].products.includes('album')) {
    const a: any = await q(db.from('bj_albums').select('paid_until').eq('id', o.album).maybeSingle());
    if (a) {
      const until = next(Number(a.paid_until || 0));
      await q(db.from('bj_albums').update({ paid_until: until }).eq('id', o.album));
      out.albumPaid = until;
    }
  }
  // 계좌이체·카드 1회로 기간이 늘면(구독 회차 신청이 아닐 때 — 회차는 subPaid 가 맡음) 그 회원 구독의 다음 결제일을 뒤로(계획 P6). 실패해도 늘린 기간은 그대로.
  if (!o.sub && o.member) { try { await laterNext(o.member); } catch (e) { if (!(e instanceof Fail)) console.error('자동 갱신 다음 결제일', errName(e)); } }
  return { until: out, albumFail };
}

// ── 카드 결제(포트원 V2 · KG이니시스, v6) ──
// 설정은 billing 과 따로 bj_settings "card" 에 둔다(ops-billing 이 billing 을 통째로 새로 써서 모르는 칸이 지워진다).
// 채널 키·상점 아이디는 비밀이 아니다(브라우저 결제창에 넘김). 결제 확인 열쇠 PORTONE_API_SECRET 는 서버에만 — 답·기록·알림에 내보내지 않는다.
const PORTONE_API = 'https://api.portone.io';
const PAY_RETURN = 'https://xn--s22bu18a0ub.com/album/';   // 휴대폰 결제에서 돌아오는 곳(기본 — 먼치킨.com/album) — 포트원이 paymentId·code·message 를 덧붙인다
const PAY_ID_RE = /^mk-o[a-z0-9]{11}$/;
const CARD_RECHECK_AFTER = 60000;   // info 가 다시 물어보는 결제 안 끝난 카드 신청: 만든 지 1분 지난 것(설계안 2-4)
async function cardCfg() {
  const r: any = await q(db.from('bj_settings').select('value').eq('key', 'card').maybeSingle());
  const v = isObj(r?.value) ? r.value : {};
  return {
    on: v.on === 'testers' || v.on === 'all' ? v.on : 'off',
    mode: v.mode === 'live' ? 'live' : 'test',
    channelKey: line(v.channelKey, 200),
    testers: Array.isArray(v.testers) ? v.testers.filter((x: unknown) => typeof x === 'string').map((x: string) => x.trim().toLowerCase()) : [],
    // 자동 갱신(v7): 단추 누구에게(off|testers|all — 마이그레이션 bakje_subs 가 "off" 로 넣음) · 정기결제 채널 키(비밀 아님 — 카드 등록 창에 넘김)
    subOn: v.subOn === 'testers' || v.subOn === 'all' ? v.subOn : 'off',
    billChannelKey: line(v.billChannelKey, 200)
  };
}
// 테스트 결제를 해 보는 사람: 운영자 또는 card.testers 의 로그인 아이디(카드 1회·자동 갱신이 같이 씀)
const testerOf = (cc: any, me: any) => Boolean(me) && (me.is_admin === true || (typeof me.login_id === 'string' && cc.testers.includes(me.login_id)));
// 카드 단추(변경-1123 4번): show = on 이 off 가 아님(모두에게 보임) · canPay = 실제로 결제창을 열 수 있음
//  (채널 키·상점 아이디가 있고, mode live 거나 — test 동안은 — testers·운영자). show 가 거짓이면 키는 빈 글. me 가 없으면(로그인 안 함) 결제 못 함·키 빈 글.
function cardFor(cc: any, me: any) {
  const storeId = env('PORTONE_STORE_ID');
  const show = cc.on !== 'off';
  const tester = testerOf(cc, me);
  const canPay = show && Boolean(me) && Boolean(cc.channelKey && storeId) && (cc.mode === 'live' || tester);
  const keys = show && Boolean(me);
  return { show, canPay, mode: cc.mode, storeId: keys ? storeId : '', channelKey: keys ? cc.channelKey : '' };
}
// 자동 갱신 단추(v7 — info.card.sub): show = subOn all 이거나 (testers 이고 테스트 결제를 해 보는 사람)
//  · canPay = show + 로그인 + 정기결제 채널 키·상점 아이디 + (mode live 거나 — test 동안은 — 테스트 결제를 해 보는 사람) · show 가 거짓이면 채널 키는 빈 글
//    + (v23) 비밀 값 SUB_DATA_KEY 가 있음(없으면 카드 등록 뒤 빌링키를 잠그지 못해 503) · 정기결제 채널 키가 카드 1회 채널 키와 다름(일반결제 MID 로 정기결제가 나가지 않게)
//  · agreeVer = 지금 동의 글 판(화면이 sub-start 에 함께 보냄 — 설계안 6-1)
function subFor(cc: any, me: any) {
  const storeId = env('PORTONE_STORE_ID');
  const tester = testerOf(cc, me);
  const show = cc.subOn === 'all' || (cc.subOn === 'testers' && tester);
  const canPay = show && Boolean(me) && Boolean(cc.billChannelKey && storeId) && (cc.mode === 'live' || tester)
    && Boolean(env('SUB_DATA_KEY')) && cc.billChannelKey !== cc.channelKey;
  return { show, canPay, channelKey: show ? cc.billChannelKey : '', agreeVer: SUB_AGREE_VER, months: SUB_MONTHS };
}
// 결제창에서 돌아올 주소(변경-1123 6번, 휴대폰 결제): 화면이 보낸 returnUrl 은 https 이고 주소가 먼치킨.com·www.먼치킨.com 이거나
//  추억앨범 주소(bj_hosts)일 때만 쓴다 — bakje siteOf(CENTER + bj_hosts)와 같은 판단(고침 5). 아니면 먼치킨.com/album. 그 주소에 ?pay=<신청 번호>(포트원이 paymentId·code·message 를 덧붙임).
const CENTER_HOST = 'xn--s22bu18a0ub.com';
// 돌아올 주소에서 떼는 칸 — 자동 갱신 카드 등록(v7)이 덧붙이는 sub·billingKey 도(주소에 빌링키가 섞여 돌지 않게)
const RETURN_DROP = ['pay', 'paymentId', 'code', 'message', 'pgCode', 'pgMessage', 'transactionType', 'txId', 'sub', 'billingKey'];
async function returnBase(v: unknown) {
  if (typeof v !== 'string' || !v.startsWith('https://')) return '';
  let u: URL;
  try { u = new URL(v); } catch { return ''; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return '';
  const host = u.hostname.toLowerCase();
  const ok = host === CENTER_HOST || host === 'www.' + CENTER_HOST || Boolean(await q(db.from('bj_hosts').select('host').eq('host', host).maybeSingle()));
  if (!ok) return '';
  for (const k of RETURN_DROP) u.searchParams.delete(k);
  u.hash = '';
  return u.toString();
}
const withPay = (base: string, id: string) => { const u = new URL(base || PAY_RETURN); u.searchParams.set('pay', id); return u.toString(); };
// 결제창에 넘길 값 — 금액·이름·결제 번호는 모두 서버가 정한 것
const payOf = (o: any, card: any, back = '') => ({ storeId: card.storeId, channelKey: card.channelKey, paymentId: o.pay_id, orderName: `${PLANS[o.plan].name} 이용권 ${periodText(o)}`,
  totalAmount: o.amount, currency: 'KRW', payMethod: 'CARD', redirectUrl: withPay(back, o.id) });
// 포트원 결제 조회: 결제 시도 전이면 null(404), 못 물으면 503(이용권은 주지 않는다)
async function portonePayment(payId: string) {
  const secret = env('PORTONE_API_SECRET');
  if (!secret || !PAY_ID_RE.test(String(payId || ''))) { console.error('portone: 결제 확인 열쇠가 없거나 결제 번호 모양이 달라요'); throw fail(503, BROKEN); }
  let r: Response;
  try { r = await http(`${PORTONE_API}/payments/${encodeURIComponent(payId)}`, { headers: { Authorization: `PortOne ${secret}` }, signal: AbortSignal.timeout(10000) }); }
  catch (e) { console.error('portone', String(e)); throw fail(503, BROKEN); }
  if (r.status === 404) return null;
  const p: any = await r.json().catch(() => null);
  if (!r.ok || !isObj(p)) { console.error('portone', r.status, line(p?.type, 60)); throw fail(503, BROKEN); }
  return p;
}
const CARD_DONE_MSG: Record<string, string> = {
  failed: '결제가 되지 않았어요. 다시 결제하거나 신청을 취소해 주세요.',
  cancelled: '취소된 결제예요. 이 신청을 취소하고 새로 신청해 주세요.',
  mismatch: '결제 내용이 신청과 달라 이용권을 드리지 못했어요. 운영자가 확인하고 연락드릴게요.',
  refund: '테스트 결제 신청이라 이용권은 생기지 않아요. 실제로 나간 돈은 돌려 드려요.',
  album: '결제는 끝났어요. 앨범은 운영자가 곧 만들어 드릴게요.',
  grant: '결제는 끝났어요. 이용 기간은 잠시 뒤 저절로 늘어나요.',   // 늘리기가 끊기면 예약 작업이 15분 뒤 다시 늘림(regrant — 전체 검토 고침 2)
  canceled: '취소한 신청이에요. 새로 신청해 주세요.',
  late: '취소한 신청이라 이용권은 생기지 않아요. 결제한 돈은 운영자가 돌려 드려요.',
  rejected: '운영자가 거절한 신청이에요. 새로 신청해 주세요.',
  twice: '이번 회차는 이미 결제돼 있어요. 두 번째 결제는 운영자가 돌려 드려요.'
};
// 이미 끝난 신청은 포트원에 다시 묻지 않고 그 상태로 답한다
function settled(o: any) {
  if (!o) throw fail(404, '신청을 찾을 수 없어요.');
  if (o.state === 'paid' || o.state === 'test' || o.state === 'pending') return { state: o.state, order: o };
  return { state: 'failed', order: o, message: CARD_DONE_MSG[o.state === 'rejected' ? 'rejected' : 'canceled'] };
}
const reread = async (o: any) => await q(db.from('bj_orders').select('*').eq('id', o.id).maybeSingle());
// 조건부 update 가 빗나갔을 때(그 사이 다른 요청이 상태를 바꿈): 다시 읽어 취소·거절이 됐으면(예: 결제가 끝나는 순간 다른 탭의 card-start 가 READY 로 보고 정리)
//  이미 받은 포트원 답으로 lateCard — 이용권 없이 운영자에게 환불 알림 한 번(고침 2회차 1). 그 밖에는 그 상태로 답한다.
async function missed(o: any, now: number, p: any): Promise<{ state: string; order: any; message?: string }> {
  const fresh = await reread(o);
  if (fresh && (fresh.state === 'canceled' || fresh.state === 'rejected')) return lateCard(fresh, now, p);
  return settled(fresh);
}
// 카드 신청 마무리(card-done · cancel · info 다시 확인이 같이 씀). 이용권을 줄지는 화면이 아니라 포트원이 알려 준 결제로만 정한다:
//  TEST 채널(또는 모르는 채널) → 'test'(이용권·앨범 없음) · LIVE 라도 테스트 모드에서 만든 신청(test_only) → 'test' + 운영자에게 환불 알림
//  LIVE + 보통 신청 + 결제 번호·상점·금액·통화가 신청과 같음 → paid + 기간. pending 에서 바꾸기는 조건부 update 한 번(card-done 두 번·동시에 와도 한 번).
//  got: 이미 물어 본 포트원 답(cancel) — 없으면 여기서 묻는다.
async function finishCard(o: any, now: number, got?: any): Promise<{ state: string; order: any; message?: string }> {
  if (o.state === 'canceled' || o.state === 'rejected') return lateCard(o, now, got);
  if (o.state !== 'pending') return settled(o);
  const p = got === undefined ? await portonePayment(o.pay_id) : got;
  if (!p) return { state: 'pending', order: o };
  const status = String(p.status || '');
  if (status === 'FAILED') return { state: 'failed', order: o, message: CARD_DONE_MSG.failed };
  if (status === 'CANCELLED' || status === 'PARTIAL_CANCELLED') return { state: 'failed', order: o, message: CARD_DONE_MSG.cancelled };
  if (status !== 'PAID') return { state: 'pending', order: o };   // READY · PENDING 등 — 아직 결제가 안 끝남(다시 결제할 수 있음)
  const type = isObj(p.channel) ? p.channel.type : '';
  const channel = type === 'LIVE' || type === 'TEST' ? type : '?';
  const paidAt = Date.parse(String(p.paidAt || ''));
  const at = Number.isFinite(paidAt) ? paidAt : now;
  const what = `${o.nick || '(닉네임 없음)'} · ${PLANS[o.plan].name} ${periodText(o)}`;
  // 자동 갱신 회차 신청(v7): 운영자 알림 제목·첫 줄이 "🔁 자동 결제 ○○원"(그 아래 줄은 카드 1회와 같은 글) · 환불이 필요한 때는 푸시 제목 뒤에 " ⚠️ 환불 필요"
  const auto = autoTitle(o);
  const head = auto ? auto + '\n' : '';
  const refundTitle = autoTitle(o, true);
  // paid·test 로 바꾸기: 같은 회차의 다른 신청이 이미 paid·test 면 유일 색인 bj_orders_sub_once 가 막는다(23505 — 다섯 겹 ④) → twiceSub
  const settle = async (v: Record<string, unknown>) => {
    const up = await db.from('bj_orders').update(v).eq('id', o.id).eq('state', 'pending').select('*');
    if (up.error) { if (o.sub && up.error.code === '23505') return { twice: true, rows: null }; console.error(up.error); throw fail(503, BROKEN); }
    return { twice: false, rows: up.data as any[] };
  };
  if (channel !== 'LIVE' || o.test_only === true) {
    const u = await settle({ state: 'test', done: now, pay_at: at, pay_channel: channel });
    if (u.twice) return twiceSub(o, now, p);
    const r: any = u.rows;
    if (!r?.[0]) return missed(o, now, p);
    const real = channel === 'LIVE';
    if (real) await quiet(notifyOps(`${head}⚠️ 실제 돈이 들어온 테스트 결제 신청 — 환불 필요\n${what}\n금액 ${won(o.amount)} · 결제 번호 ${o.pay_id}\n이용권은 주지 않았어요. 포트원 콘솔에서 결제를 취소해 주세요.`,
      refundTitle || `⚠️ 테스트 결제 신청에 실제 결제 ${won(o.amount)}`, `${what}\n환불(결제 취소)이 필요해요.`));
    else await quiet(notifyOps(`${head}🧪 테스트 결제 — 이용권 안 줌\n${what}\n금액 ${won(o.amount)} · 결제 번호 ${o.pay_id}`, auto || `🧪 테스트 결제 ${won(o.amount)}`, `${what}\n테스트 결제라 이용권은 주지 않았어요.`));
    return { state: 'test', order: r[0], ...(real ? { message: CARD_DONE_MSG.refund } : {}) };
  }
  const total = isObj(p.amount) ? Number(p.amount.total) : NaN;
  if (p.id !== o.pay_id || p.storeId !== env('PORTONE_STORE_ID') || p.currency !== 'KRW' || total !== Number(o.amount)) {
    // 이용권 없음 · 신청은 기다림 그대로. 알림은 한 번만(pay_channel 이 비어 있을 때 채우면서)
    const r: any = await q(db.from('bj_orders').update({ pay_channel: channel, pay_at: at }).eq('id', o.id).eq('state', 'pending').is('pay_channel', null).select('id'));
    if (!r?.[0]) { const fresh = await reread(o); if (fresh && (fresh.state === 'canceled' || fresh.state === 'rejected')) return lateCard(fresh, now, p); }
    else await quiet(notifyOps(`${head}⚠️ 카드 결제가 신청과 달라요 — 이용권 안 줌\n${what}\n신청 금액 ${won(o.amount)} · 결제 금액 ${Number.isFinite(total) ? won(total) : '?'} ${line(p.currency, 8)}\n결제 번호 ${o.pay_id} — 포트원 콘솔에서 확인하고 결제를 취소해 주세요.`,
      refundTitle || '⚠️ 카드 결제가 신청과 달라요', `${what}\n신청 금액 ${won(o.amount)} — 포트원 콘솔에서 확인해 주세요.`));
    return { state: 'failed', order: { ...o, pay_channel: channel, pay_at: o.pay_at ?? at }, message: CARD_DONE_MSG.mismatch };
  }
  const u = await settle({ state: 'paid', done: now, pay_at: at, pay_channel: 'LIVE' });
  if (u.twice) return twiceSub(o, now, p);
  const r: any = u.rows;
  if (!r?.[0]) return missed(o, now, p);
  const paid = r[0];
  let g: { until: Record<string, number>; albumFail: string } | null = null;
  try { g = await grantOrder(paid, now, true); } catch (e) { console.error('카드 결제 기간 늘리기', e); }
  // 늘렸으면 granted(전체 검토 고침 5) — 비어 있으면 예약 작업이 15분 뒤 다시 늘린다(regrant). 표시만 못 하면 한 번 더 늘 수 있음(DJ 손해 없음 · 그때 알림)
  if (g) { try { await q(db.from('bj_orders').update({ granted: now }).eq('id', paid.id).eq('state', 'paid').is('granted', null)); } catch { /* q 가 기록 */ } }
  const fresh = paid.want_host ? `\n📚 새 추억앨범 · ${paid.want_label}.먼치킨.com` : '';
  // 늘리기가 끊김: 예약 작업이 15분(LOCK_STALE) 뒤 저절로 다시 늘린다(regrant) — 운영자가 직접 늘리면 두 번이 되므로 하지 말라고(전체 검토 고침 2)
  const after = !g ? '⚠️ 이용 기간을 늘리지 못했어요 — 15분 뒤 저절로 다시 늘려요. 직접 늘리지 말고, 다시 실패 알림이 오면 그때 확인해 주세요.'
    : g.albumFail ? `⚠️ 앨범을 못 만들었어요(${g.albumFail}) — 직접 만들거나 환불해 주세요.` : '이용 기간을 늘렸어요.';
  const title = auto || `💳 카드 결제 ${won(paid.amount)}`;
  await quiet(notifyOps(`${title}\n${what}${fresh}\n${after}`, title, `${what}${fresh}\n${after}`));
  return { state: 'paid', order: paid, ...(!g ? { message: CARD_DONE_MSG.grant } : g.albumFail ? { message: CARD_DONE_MSG.album } : {}) };
}
// 같은 회차 두 번째 성공(자동 갱신 — bj_orders_sub_once 가 막음): 이 신청은 취소로 · pay_channel·pay_at 은 본 결제로 · 기간은 안 늘림 · LIVE 면 운영자에게 환불 알림 한 번
//  답 state 'twice' — 부르는 쪽은 그 회차가 이미 끝난 것으로 본다(다음 결제일은 끝난 신청 기준 — 사전 점검 H2)
async function twiceSub(o: any, now: number, p: any): Promise<{ state: string; order: any; message?: string }> {
  const type = isObj(p?.channel) ? p.channel.type : '';
  const channel = type === 'LIVE' || type === 'TEST' ? type : '?';
  const paidAt = Date.parse(String(p?.paidAt || ''));
  const at = Number.isFinite(paidAt) ? paidAt : now;
  const r: any = await q(db.from('bj_orders').update({ state: 'canceled', done: now, pay_channel: channel, pay_at: at, note: '같은 회차 두 번째 결제' }).eq('id', o.id).eq('state', 'pending').select('*'));
  const row = r?.[0] || (await reread(o)) || o;
  if (r?.[0] && channel === 'LIVE') {
    const what = `${o.nick || '(닉네임 없음)'} · ${PLANS[o.plan].name} ${periodText(o)} · ${o.sub_cycle}회차`;
    await quiet(notifyOps(`⚠️ 같은 회차에 결제가 두 번 — 환불 필요\n${what}\n금액 ${won(o.amount)} · 결제 번호 ${o.pay_id}\n이용 기간은 한 번만 늘렸어요. 포트원 콘솔에서 이 결제를 취소해 주세요.`,
      autoTitle(o, true), `${what}\n같은 회차에 결제가 두 번 — 환불(결제 취소)이 필요해요.`));
  }
  return { state: 'twice', order: row, message: CARD_DONE_MSG.twice };
}
// 취소·거절한 카드 신청에 뒤늦게 결제가 끝난 경우(취소한 사이 다른 창·휴대폰 결제창에서 결제를 마침 — 고침 1):
//  이용권은 주지 않고, 결제를 처음 본 때 pay_channel(LIVE 면 pay_at 도)을 채우며 운영자에게 한 번 알린다(LIVE = 환불 필요).
//  결제가 없으면 pay_channel 'NONE'(결제 없음을 확인함)으로 표시해 info 다시 확인이 또 묻지 않게 한다. card-done 은 'NONE' 이어도 묻는다(그 뒤에 결제가 끝날 수 있어서).
async function lateCard(o: any, now: number, got?: any) {
  const base = settled(o);
  if (o.pay_channel && o.pay_channel !== 'NONE') return o.pay_channel === 'LIVE' ? { ...base, message: CARD_DONE_MSG.late } : base;
  const p = got === undefined ? await portonePayment(o.pay_id) : got;
  const same = (b: any) => (o.pay_channel ? b.eq('pay_channel', o.pay_channel) : b.is('pay_channel', null));
  if (!p || String(p.status || '') !== 'PAID') {
    if (!o.pay_channel) await q(same(db.from('bj_orders').update({ pay_channel: 'NONE' }).eq('id', o.id).eq('state', o.state)));
    return base;
  }
  const type = isObj(p.channel) ? p.channel.type : '';
  const channel = type === 'LIVE' || type === 'TEST' ? type : '?';
  const paidAt = Date.parse(String(p.paidAt || ''));
  const at = Number.isFinite(paidAt) ? paidAt : now;
  const real = channel === 'LIVE';
  const r: any = await q(same(db.from('bj_orders').update({ pay_channel: channel, ...(real ? { pay_at: at } : {}) }).eq('id', o.id).eq('state', o.state)).select('*'));
  const row = r?.[0] || (await reread(o)) || o;
  if (r?.[0]) {
    const what = `${o.nick || '(닉네임 없음)'} · ${PLANS[o.plan].name} ${periodText(o)}`;
    const total = isObj(p.amount) ? Number(p.amount.total) : NaN;
    const why = o.state === 'rejected' ? '거절한' : '취소한';
    // 자동 갱신 회차 신청(v7): 제목·첫 줄 "🔁 자동 결제 ○○원" — 실제 돈이면 제목 뒤 " ⚠️ 환불 필요"(고침 라운드 2)
    const head = autoTitle(o) ? autoTitle(o) + '\n' : '';
    if (real) await quiet(notifyOps(`${head}⚠️ ${why} 신청에 결제가 들어왔어요 — 환불 필요\n${what}\n결제 금액 ${Number.isFinite(total) ? won(total) : '?'} · 결제 번호 ${o.pay_id}\n이용권은 주지 않았어요. 포트원 콘솔에서 결제를 취소해 주세요.`,
      autoTitle(o, true) || `⚠️ ${why} 신청에 결제 ${Number.isFinite(total) ? won(total) : ''}`, `${what}\n환불(결제 취소)이 필요해요.`));
    else await quiet(notifyOps(`${head}🧪 ${why} 신청에 테스트 결제가 들어왔어요(실제 돈 아님)\n${what}\n결제 번호 ${o.pay_id}`, autoTitle(o) || `🧪 ${why} 신청에 테스트 결제`, what));
  }
  return { state: 'failed', order: row, message: real ? CARD_DONE_MSG.late : base.message };
}
// 결제창을 닫아 버린 카드 신청 정리(고침 2): 기다림 → 취소, pay_channel 'NONE'(결제 없음을 확인함). 돈이 들어온 적 있는 신청은 건드리지 않는다.
async function dropCard(o: any, now: number) {
  await q(db.from('bj_orders').update({ state: 'canceled', done: now, pay_channel: 'NONE' }).eq('id', o.id).eq('state', 'pending').is('pay_channel', null));
}
// card-start 때(다른 내용): 포트원이 결제 없음(404)·READY·카드 거절(FAILED — 돈이 없음)이라고 하면 정리 · 그 밖(결제 끝남·취소됨 등)은 그대로 — 못 물으면 그대로 둔다(신청은 막지 않는다)
async function dropIfUnpaid(o: any, now: number, got?: any) {
  try {
    const p = got === undefined ? await portonePayment(o.pay_id) : got;
    const status = p ? String(p.status || '') : '';
    if (!p || status === 'READY' || status === 'FAILED') { await dropCard(o, now); return true; }
  } catch (e) { if (!(e instanceof Fail)) console.error('카드 정리', e); }
  return false;
}
// 카드 신청 다시 확인(info — 결제창을 닫아 버린 경우): 만든 지 1분 지난 것·최대 3개. 못 물어도 info 는 그대로 된다.
//  기다림: 결제 없음(404) → 정리 · READY 는 그대로(결제창이 열려 있을 수 있음 — 다른 탭이 결제 중인 신청을 지우지 않게, READY 정리는 card-start 때만)
//   · 그 밖 → 마무리(finishCard) / 취소·거절(pay_channel 비어 있음): 뒤늦은 결제가 있나 한 번(lateCard).
//  pay_channel 이 채워진 것(결제를 봤거나 'NONE' 으로 정리·확인한 것)은 다시 묻지 않는다. 자동 갱신 회차 신청(sub 있음 — v7)은 서버만 다뤄서 묻지 않는다.
async function recheckCards(member: string, now: number) {
  if (!env('PORTONE_API_SECRET')) return;
  try {
    const rows: any[] = await q(db.from('bj_orders').select('*').eq('member', member).in('state', ['pending', 'canceled', 'rejected']).eq('pay', 'card').is('pay_channel', null)
      .is('sub', null).lt('created', now - CARD_RECHECK_AFTER).order('created', { ascending: false }).limit(3));
    await Promise.all(rows.map(async (o) => {
      try {
        if (o.state !== 'pending') { await lateCard(o, now); return; }
        const p = await portonePayment(o.pay_id);
        if (!p) await dropCard(o, now);
        else await finishCard(o, now, p);
      } catch (e) { if (!(e instanceof Fail)) console.error('카드 다시 확인', e); }
    }));
  } catch (e) { if (!(e instanceof Fail)) console.error('카드 다시 확인', e); }
}

// ── 자동 갱신 바탕(v7 — 카드 정기결제, 기획/정기결제-20261123 설계안 3·4·6·7장 + 사용자 결정 11/23) ──
// 숫자는 모두 설계안 것: 끝나기 3일 전 그날 오전 10시(한국) 첫 시도 · 실패 뒤 다음 날 오전 10시 · 3번 다 안 되면 멈춤 · 결제 7일 전 알림
//  · 잠금 15분 · 카드 등록 전(ready) 하루 · 한 번에 25건.
const SUB_PLANS = ['munchkin', 'album', 'bundle'];   // 자동 갱신 이용권(더하기 add-* 는 빼기) × 1개월(SUB_MONTHS)
// 자동 갱신 기간(2026-12-09 KG이니시스 검수 "정기결제는 월 단위만"): 1개월만 · 1년 이용권은 자동 갱신 없이 한 번만 결제(일반결제 — MONTHS 그대로)
const SUB_MONTHS = [1];
const SUB_YEAR_NO = '정기결제는 1개월 이용권에서만 할 수 있어요. 1년 이용권은 한 번만 결제해요.';
const SUB_AGREE_VER = 'sub-3';                         // 동의 글 판(sub-3 12/30 — 한 달을 달력대로 · sub-2 — 첫 달 바로 결제·이용 기간을 밝힌 글)
const RENEW_BEFORE = 3 * DAY, RENEW_HOUR = 10, RENEW_TRIES = 3, NOTICE_BEFORE = 7 * DAY;
const LOCK_STALE = 15 * 60000, READY_TTL = DAY, RENEW_BATCH = 25;
// bj_subs 를 답에 쓰려고 읽을 때는 늘 이 칸만 — 잠근 빌링키(billing_key)·잠근 결제하는 분(customer)·빌링키 해시(key_hash)는 빠진다
const SUB_COLS = 'id,member,plan,months,amount,album,state,key_gone,issue_id,card_label,channel,test_only,cycle,next_at,tries,lock_at,notice_at,last_error,agreed_at,agreed_ver,created,canceled';
const SUB_ERRORS = ['', 'card', 'customer', 'price', 'album', 'key', 'account', 'amb'];   // last_error 로 화면에 보이는 글(그 밖은 빈 글) · amb = 엠베서더라 끔(canceled — 고침 라운드 1)
const HOUR_MS = 3600000, KST_MS = 9 * HOUR_MS;   // 한국 시각 = UTC + 9시간(서머타임 없음)
// 그 한국 날짜 0시
const kstDayStart = (ms: number) => Math.floor((ms + KST_MS) / DAY) * DAY - KST_MS;
// 다음 결제 = 끝나기 3일 전 그 한국 날짜 오전 10시(예: 1/31 0시 끝 → 1/28 10시)
const nextAtOf = (end: number) => kstDayStart(end - RENEW_BEFORE) + RENEW_HOUR * HOUR_MS;
// 실패 뒤 다시 = 다음 한국 날짜 오전 10시
const retryAtOf = (now: number) => kstDayStart(now) + DAY + RENEW_HOUR * HOUR_MS;
// 그 이용권이 덮는 끝나는 날들: 제품마다 ents[제품](없으면 0) + (앨범 제품이고 albumPaid 가 있으면) 그 앨범 결제 끝나는 날
//  ents 는 entsOf(표 그대로) · albumPaid 는 그 구독 앨범의 paid_until(없는 앨범이면 null) — grantOrder 가 늘리는 값과 같게(사전 점검 S10)
function subEnds(plan: string, ents: Record<string, number>, albumPaid: number | null) {
  const products = PLANS[plan].products;
  const out = products.map((p) => Number(ents[p]) || 0);
  if (products.includes('album') && albumPaid != null) out.push(Number(albumPaid) || 0);
  return out;
}
// 지금 가장 먼저 끝나는 날
const subEndOf = (plan: string, ents: Record<string, number>, albumPaid: number | null) => Math.min(...subEnds(plan, ents, albumPaid));
// 지금 결제하면 가장 먼저 끝나는 날 — grantOrder 와 같은 셈(제품마다 plusMonths(termStart(끝, 지금), 개월))
const quoteEnd = (plan: string, months: number, ents: Record<string, number>, albumPaid: number | null, now: number) =>
  Math.min(...subEnds(plan, ents, albumPaid).map((end) => plusMonths(termStart(end, now), months)));
// 그 끝(가장 먼저 끝나는 날)의 첫날 — 화면이 "○월 ○일 ~ ○월 ○일"로 보여 줌
const quoteFrom = (plan: string, ents: Record<string, number>, albumPaid: number | null, now: number) => Math.min(...subEnds(plan, ents, albumPaid).map((end) => termStart(end, now)));
// 회차 금액 = min(동의한 금액, 지금 가격) — 가격을 내리면 내린 값, 올리면 옛 값. 그 이용권이 준비 중(월 값 0 — buildOrder 와 같은 뜻)이면 0
const subCharge = (sub: any, c: any) => (c.prices[sub.plan] > 0 ? Math.min(Number(sub.amount) || 0, priceOf(c, sub.plan, Number(sub.months))) : 0);
// 화면에 주는 구독 — 비밀 칸 없음(SUB_COLS 로 읽은 줄)
const subOut = (s: any, c: any) => ({
  id: s.id, plan: s.plan, months: Number(s.months), amount: Number(s.amount), charge: subCharge(s, c), state: s.state,
  nextAt: s.next_at == null ? null : Number(s.next_at), noticeAt: s.notice_at == null ? null : Number(s.notice_at), cardLabel: s.card_label || '',
  tries: Number(s.tries) || 0, triesLeft: RENEW_TRIES - (Number(s.tries) || 0), cycle: Number(s.cycle) || 0, album: s.album ?? null, testOnly: s.test_only === true,
  created: Number(s.created), canceled: s.canceled == null ? null : Number(s.canceled), lastError: SUB_ERRORS.includes(s.last_error) ? s.last_error : ''
});
// 잠근 글(빌링키·결제하는 분): AES-256-GCM, 열쇠 = SHA-256(비밀 값 SUB_DATA_KEY), 모양 v1.<iv 12바이트>.<암호글 + 확인 16바이트>(base64url)
//  비밀 값이 없거나 풀 수 없으면 503 — 원래 글·열쇠는 기록에 남기지 않는다.
async function subKey(use: 'encrypt' | 'decrypt') {
  const raw = env('SUB_DATA_KEY');
  if (!raw) { console.error('자동 갱신: 비밀 값 SUB_DATA_KEY 가 없어요'); throw fail(503, BROKEN); }
  return crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', enc.encode(raw)), 'AES-GCM', false, [use]);
}
async function sealText(plain: string) {
  const key = await subKey('encrypt');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return `v1.${b64u(iv)}.${b64u(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plain)))}`;
}
const SEALED_RE = /^v1\.([-_A-Za-z0-9]{16})\.([-_A-Za-z0-9]{22,})$/;
async function openText(sealed: string) {
  const key = await subKey('decrypt');
  const m = typeof sealed === 'string' ? SEALED_RE.exec(sealed) : null;
  if (!m) { console.error('자동 갱신: 잠근 글 모양이 달라요'); throw fail(503, BROKEN); }
  try { return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(m[1]) }, key, unb64u(m[2]))); }
  catch { console.error('자동 갱신: 잠근 글을 풀지 못했어요(열쇠가 다르거나 글이 바뀜)'); throw fail(503, BROKEN); }
}

// ── 자동 갱신 켜기(v7 과제 3 — 설계안 3-1·3-2·6-2·6-3) ──
const SUB_ON = '정기결제가 이미 켜져 있어요. 내 정보 › 이용권에서 바꿀 수 있어요.';
const SUB_CHECKING = '앞에서 시작한 정기결제의 결제를 확인하고 있어요. 잠시 뒤 다시 해 주세요.';
const SUB_NO_PERIOD = '지금 쓰는 이용권이 없어요. 결제하면서 켜 주세요.';
const SUB_KEY_BAD = '카드 등록을 확인하지 못했어요. 다시 등록해 주세요.';
const SUB_ENDED = '이미 끝난 정기결제예요. 새로 켜 주세요.';
const SUB_FIRST_FAIL = '카드 결제가 되지 않았어요. 다른 카드로 다시 켜 주세요.';
const SUB_PAY_WAIT = '결제를 확인하고 있어요. 잠시 뒤 내 정보 › 이용권에서 확인해 주세요.';
const CARD_CLOSED = '카드 결제는 KG이니시스 심사가 끝나면 열려요. 지금은 계좌이체로 결제할 수 있어요.';
const NOT_READY = '이 이용권은 아직 준비 중이에요.';
const SUB_KEY_USED = '이미 다른 정기결제에 쓰인 카드 등록이에요.';
const SUB_NOT_FOUND = '정기결제를 찾을 수 없어요.';
// 엠베서더(2026-12-07 합침 — 컨트롤러 판정): 이용권이 무료라 자동 갱신을 켜지 않음(sub-start·sub-card 400) · 예약 작업은 결제하지 않고 끔(renewLocked ②-2)
const SUB_AMB = '엠베서더는 이용권이 무료라 정기결제가 필요 없어요.';
const SUB_AMB_OFF = '🎖 엠베서더라 자동 갱신을 껐어요';
// 카드 등록 채널(TEST·LIVE)이 구독과 어긋날 때(전체 검토 고침 1 — 보안 I-1): 첫 등록 · 카드 바꾸기
const SUB_MODE_ON = '결제 설정이 바뀌는 중이에요. 잠시 뒤 다시 켜 주세요.';
const SUB_MODE_SWAP = '결제 설정이 바뀌는 중이에요. 잠시 뒤 카드를 다시 바꿔 주세요.';
const SUB_MODE_LOG = '자동 갱신: 카드 등록 채널(TEST·LIVE)이 구독(테스트·실결제)과 맞지 않아요';
// 구독에 맞는 카드 등록 채널 종류 — 테스트 구독(test_only)은 TEST, 진짜 구독은 LIVE. 모르는 채널('?')은 늘 어긋남(닫힌 채 실패)
const wantChannel = (sub: any) => (sub.test_only === true ? 'TEST' : 'LIVE');
// bj_subs 쓰기: 진짜 DB 오류 글은 줄 값(잠근 빌링키·해시)을 담기도 해서 code 만 남긴다
async function qs<T = any>(p: PromiseLike<{ data: T; error: any }>): Promise<T> {
  const { data, error } = await p;
  if (error) { console.error('bj_subs', line(error.code, 10) || '?'); throw fail(503, BROKEN); }
  return data;
}
// 포트원 요청이 끊겼을 때 기록에는 오류 이름만(Deno fetch 오류 글에는 주소 — 빌링키 — 가 들어감)
const errName = (e: unknown) => (e instanceof Error ? line(e.name, 40) : 'error');
// '<이용권 이름> 이용권 <1개월|1년> 정기결제' — 카드 등록 창 issueName · 빌링키 결제 orderName(v23 — 화면 이름과 같게 "자동 갱신" → "정기결제")
const subName = (plan: string, months: number) => `${PLANS[plan].name} 이용권 ${periodText({ months })} 정기결제`;
// 카드 등록에서 돌아올 주소(휴대폰): returnBase(허용 목록) 또는 먼치킨.com/album 에 ?sub=<구독 번호>(포트원이 billingKey·code·message 를 덧붙임)
const withSub = (base: string, id: string) => { const u = new URL(base || PAY_RETURN); u.searchParams.set('sub', id); return u.toString(); };
// 포트원 빌링키 조회(설계안 6-3): 없음(404) → null · 못 물으면 503
async function portoneBillingKey(key: string) {
  const secret = env('PORTONE_API_SECRET');
  if (!secret) { console.error('portone: 결제 확인 열쇠가 없어요'); throw fail(503, BROKEN); }
  let r: Response;
  try { r = await http(`${PORTONE_API}/billing-keys/${encodeURIComponent(key)}`, { headers: { Authorization: `PortOne ${secret}` }, signal: AbortSignal.timeout(10000) }); }
  catch (e) { console.error('portone billing-key', errName(e)); throw fail(503, BROKEN); }
  if (r.status === 404) return null;
  const k: any = await r.json().catch(() => null);
  if (!r.ok || !isObj(k)) { console.error('portone billing-key', r.status, line(k?.type, 60)); throw fail(503, BROKEN); }
  return k;
}
// 포트원 빌링키 지우기: 지움(2xx)·없음(404)·이미 지움 → true · 그 밖 → false(예약 작업 정리 ④ 가 다시)
async function portoneDeleteKey(key: string) {
  const secret = env('PORTONE_API_SECRET');
  if (!secret || !key) { console.error('portone: 결제 확인 열쇠가 없어요'); return false; }
  try {
    const r = await http(`${PORTONE_API}/billing-keys/${encodeURIComponent(key)}`, { method: 'DELETE', headers: { Authorization: `PortOne ${secret}` }, signal: AbortSignal.timeout(10000) });
    if (r.ok || r.status === 404) return true;
    const p: any = await r.json().catch(() => null);
    if (r.status === 409 && p?.type === 'BILLING_KEY_ALREADY_DELETED') return true;
    console.error('portone delete-key', r.status, line(p?.type, 60));
  } catch (e) { console.error('portone delete-key', errName(e)); }
  return false;
}
// 빌링키 결제 한 번(설계안 6-2): 금액·이름·번호는 신청(서버) 값. 답이 실패·끊겨도 throw 하지 않고 기록만(상태·type — 값 없이) — 결과는 늘 GET /payments 로 본다
//  답 'sent'(2xx) · 'rejected'(포트원이 2xx 아닌 답 — 받아서 끝낸 요청) · 'lost'(답이 끊김·보내지 못함 — 결제가 됐는지 모름)
async function portoneCharge(o: any, billingKey: string, customer: { name: string; phoneNumber: string; email: string }): Promise<'sent' | 'rejected' | 'lost'> {
  const secret = env('PORTONE_API_SECRET');
  if (!secret || !PAY_ID_RE.test(String(o.pay_id || ''))) { console.error('portone: 결제 확인 열쇠가 없거나 결제 번호 모양이 달라요'); return 'lost'; }
  const body = { storeId: env('PORTONE_STORE_ID'), billingKey, orderName: subName(o.plan, Number(o.months)),
    customer: { id: o.member, name: { full: customer.name }, phoneNumber: customer.phoneNumber, email: customer.email }, amount: { total: Number(o.amount) }, currency: 'KRW' };
  try {
    const r = await http(`${PORTONE_API}/payments/${encodeURIComponent(o.pay_id)}/billing-key`, { method: 'POST', headers: { Authorization: `PortOne ${secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
    if (r.ok) return 'sent';
    const p: any = await r.json().catch(() => null);
    console.error('portone charge', r.status, line(p?.type, 60));
    return 'rejected';
  } catch (e) { console.error('portone charge', errName(e)); return 'lost'; }
}
// 결제하는 분(계획 P7): 빌링키 조회 답 customer(이름·휴대폰·이메일이 다 있으면) 먼저, 아니면 화면이 sub-key 에 보낸 {fullName, phoneNumber, email}(그 한 번만 — 저장 안 함)
//  한 줄 글로 다듬고 길이는 이 파일의 다른 칸과 같은 값(이름·번호 40 · 긴 글 200)
function customerOf(keyInfo: any, given: unknown) {
  const pick = (name: unknown, phoneNumber: unknown, email: unknown) => {
    const out = { name: line(name, 40), phoneNumber: line(phoneNumber, 40), email: line(email, 200) };
    return out.name && out.phoneNumber && out.email ? out : null;
  };
  const c = isObj(keyInfo?.customer) ? keyInfo.customer : null;
  const fromKey = c ? pick(isObj(c.name) ? c.name.full : c.name, c.phoneNumber, c.email) : null;
  return fromKey || (isObj(given) ? pick(given.fullName, given.phoneNumber, given.email) : null);
}
const cardOf = (k: any) => (Array.isArray(k?.methods) ? k.methods : []).map((m: any) => (isObj(m) && isObj(m.card) ? m.card : null)).find(Boolean) || {};
// 빌링키 조회 답에 무엇이 남는지(값 없이 참거짓만 — Task 13 이 기록으로 봄)
function keyFields(k: any) {
  const has = (v: unknown) => typeof v === 'string' && v.trim() !== '';
  const c = isObj(k?.customer) ? k.customer : {};
  return { issueId: has(k?.issueId), customerId: has(c.id), name: has(isObj(c.name) ? c.name.full : c.name), phone: has(c.phoneNumber), email: has(c.email), cardNumber: has(cardOf(k).number) };
}
// 화면용 카드 이름 "○○카드 ****1234"(포트원이 가려서 준 번호의 끝 4자리 — 없으면 이름만)
function cardLabelOf(k: any) {
  const card = cardOf(k);
  const last4 = /([0-9]{4})$/.exec(typeof card.number === 'string' ? card.number : '')?.[1] || '';
  return line([line(card.name, 30), last4 ? '****' + last4 : ''].filter(Boolean).join(' '), 40);
}
// 그 구독의 지금 기간(사전 점검 S10): entsOf + (앨범 이용권이면) 그 앨범 paid_until — 앨범이 없으면 null, 있는데 비었으면 0
async function subNow(member: string | null, plan: string, album: string | null) {
  const ents: Record<string, number> = member ? await entsOf(member) : {};
  let albumPaid: number | null = null;
  if (album && PLANS[plan].products.includes('album')) {
    const a: any = await q(db.from('bj_albums').select('paid_until').eq('id', album).maybeSingle());
    if (a) albumPaid = Number(a.paid_until || 0);
  }
  return { ents, albumPaid };
}
// sub-quote·sub-start 가 같이 씀: 이용권(SUB_PLANS)·기간(SUB_MONTHS — 1개월만, 12/9)·start(pay|key)·준비 중 검사 → 금액(priceOf) · 앨범(buildOrder 와 같은 고르기) · 끝 · 다음 결제일
//  pay: 결제 뒤 끝(quoteEnd) · 그 3일 전 10시 / key: 지금 끝(subEndOf) · max(지금, 3일 전 10시) — none = 지금 쓰는 기간이 없음(앨범 이용권은 가진 앨범도 있어야)
async function subPick(b: any, me: any, now: number, c: any) {
  const plan = typeof b.plan === 'string' && SUB_PLANS.includes(b.plan) ? b.plan : '';
  if (!plan) throw fail(400, '정기결제할 이용권을 골라 주세요.');
  const months = Number(b.months);
  if (!MONTHS.includes(months)) throw fail(400, '기간을 골라 주세요.');
  if (!SUB_MONTHS.includes(months)) throw fail(400, SUB_YEAR_NO);
  if (b.start !== 'pay' && b.start !== 'key') throw fail(400, '요청 모양이 올바르지 않아요.');
  if (!c.prices[plan]) throw fail(400, NOT_READY);
  const withAlbum = PLANS[plan].products.includes('album');
  let album: string | null = null;
  if (withAlbum) {
    const owns = await ownsOf(me.id);
    if (owns.length) { album = albumPick(b, owns); if (!album) throw fail(400, '연장할 추억앨범을 골라 주세요.'); }
  }
  const { ents, albumPaid } = await subNow(me.id, plan, album);
  const amount = priceOf(c, plan, months);
  if (b.start === 'pay') {
    const end = quoteEnd(plan, months, ents, albumPaid, now), nextAt = nextAtOf(end);
    return { plan, months, album, amount, start: 'pay', from: quoteFrom(plan, ents, albumPaid, now), end, nextAt, soon: nextAt <= now, none: false };
  }
  const end = subEndOf(plan, ents, albumPaid), nextAt = Math.max(now, nextAtOf(end));
  return { plan, months, album, amount, start: 'key', end, nextAt, soon: nextAt <= now, none: end <= now || (withAlbum && !album) };
}
// 자동 결제 한 번 = 저장한 빌링키를 풀어 portoneCharge → portonePayment → finishCard(→ grantOrder). 조회가 끊기면 pending(다음 차례에 다시 조회).
//  금액은 신청(o.amount) 그대로 — 회차 금액(subCharge)은 신청을 만드는 쪽이 정한다.
//  포트원이 결제 요청에 2xx 아닌 답을 했고(받아서 끝낸 요청) 그 번호에 결제도 없음(404) → failed(결제가 생길 수 없음 — 끊김처럼 pending 으로 두면
//  예약 작업이 10분마다 같은 회차 새 신청을 만들며 실패를 세지 않음). 답이 끊긴 것(lost)은 그대로 pending.
async function chargeSub(sub: any, o: any, customer: { name: string; phoneNumber: string; email: string }, now: number): Promise<{ state: string; order: any; message?: string }> {
  const k: any = await qs(db.from('bj_subs').select('billing_key').eq('id', sub.id).maybeSingle());
  if (!k?.billing_key) { console.error('자동 갱신: 저장한 카드 등록이 없어요'); throw fail(503, BROKEN); }
  const sent = await portoneCharge(o, await openText(k.billing_key), customer);
  let p: any;
  try { p = await portonePayment(o.pay_id); }
  catch (e) { if (e instanceof Fail) return { state: 'pending', order: o }; throw e; }
  if (!p && sent === 'rejected') return { state: 'failed', order: o, message: CARD_DONE_MSG.failed };
  return finishCard(o, now, p);
}
// 회차 결제가 끝남(paid·test): 조건부(cycle = 회차 − 1 — 두 번 불려도 한 번)로 cycle·tries 0·last_error 비움·active·다음 결제일
//  다음 결제일 = nextAtOf(max(지금 가장 먼저 끝나는 날, expectedEnd))(계획 P5) — expectedEnd 는 부르는 쪽이 기간을 늘리기 전에 셈(사전 점검 H2)
//  · 구독 album 이 비었고 신청에 album 이 생겼으면(새 앨범) 채움 · 끈·멈춘 구독(canceled·stopped)은 회차만 맞추고 상태·다음 결제는 그대로(사전 점검 M2)
async function subPaid(sub: any, o: any, expectedEnd: number, now: number) {
  const fresh: any = (await reread(o)) || o;
  const album = sub.album || fresh.album || null;
  const { ents, albumPaid } = await subNow(sub.member ?? null, sub.plan, album);
  const nextAt = nextAtOf(Math.max(subEndOf(sub.plan, ents, albumPaid), Number(expectedEnd) || 0));
  const cycle = Number(o.sub_cycle);
  const live: any = await qs(db.from('bj_subs').update({ cycle, tries: 0, last_error: '', state: 'active', next_at: nextAt, ...(!sub.album && album ? { album } : {}) })
    .eq('id', sub.id).eq('cycle', cycle - 1).in('state', ['ready', 'active', 'failing']).select(SUB_COLS));
  if (live?.[0]) return live[0];
  const done: any = await qs(db.from('bj_subs').update({ cycle }).eq('id', sub.id).eq('cycle', cycle - 1).in('state', ['canceled', 'stopped']).select(SUB_COLS));
  return done?.[0] || null;
}
// 첫 결제가 안 됨(계획 P3): 구독 canceled(last_error 까닭) · 첫 신청 canceled 'NONE'(돈이 들어온 적 있는 신청 — pay_channel 있음 — 은 그대로) · 포트원 카드 등록 지움(되면 key_gone)
//  key 가 빈 글이면(예약 작업 ② — 풀어 둔 빌링키가 없음) 지우기는 같은 차례 정리 ④ 가 한다
async function firstFailed(sub: any, o: any, key: string, why: string, note: string, now: number) {
  await qs(db.from('bj_subs').update({ state: 'canceled', canceled: now, next_at: null, last_error: why }).eq('id', sub.id).eq('state', 'ready'));
  if (o) await q(db.from('bj_orders').update({ state: 'canceled', done: now, pay_channel: 'NONE', note }).eq('id', o.id).eq('state', 'pending').is('pay_channel', null));
  if (key && await portoneDeleteKey(key)) await qs(db.from('bj_subs').update({ key_gone: true, billing_key: null }).eq('id', sub.id).eq('state', 'canceled'));
}
// 이미 끝난 회차 신청(paid·test — 다른 길이 먼저 마침)의 "결제 전 끝"(새 결제 길의 expected 자리 — subPaid 가 max(지금 끝, 이 값)으로 다음 결제일을 정함 · P5)
//  · test: 기간이 안 늘어 지금 셈(quoteEnd)과 같음
//  · paid: 기간을 이미 늘렸으니 지금 기간으로 다시 셈하면 한 달 밀림(H2) — 그 신청이 끝난 때에 가진 기간이 없던 것처럼 셈한 끝(max(끝난 때, 1/1) + 개월).
//    실제 결제 전 끝보다 늦지 않고, 기간 늘리기가 실패했어도 다음 결제일이 지금 근처가 되어 곧바로 다음 회차를 결제하지 않게(과제 3 고침 라운드 1 Minor 4)
//  sub-key(useKey)·예약 작업(renewOne·ready 정리)·(과제 6) 웹훅이 같이 쓴다(장부 Task 4 안내 ①)
async function endAfter(sub: any, done: any, now: number) {
  if (done.state !== 'test') return quoteEnd(sub.plan, Number(sub.months), {}, null, Number(done.done) || now);
  const { ents, albumPaid } = await subNow(sub.member ?? null, sub.plan, sub.album || done.album || null);
  return quoteEnd(sub.plan, Number(sub.months), ents, albumPaid, now);
}
// 계좌이체·카드 1회로 기간이 늘었을 때(grantOrder 끝 — 계획 P6): 그 회원의 active·test_only 아님·잠금 없음 구독의 next_at = max(지금 값, 지금 끝 3일 전 10시)
//  (예약 작업의 미룸과 같은 셈을 미리 — 화면·알림 날짜가 틀리지 않게) · 앞당기지 않음 · 그새 다른 값이 됐으면 빗나감
async function laterNext(member: string) {
  const live: any[] = await qs(db.from('bj_subs').select(SUB_COLS).eq('member', member).eq('state', 'active').eq('test_only', false).is('lock_at', null));
  for (const s of live) {
    const { ents, albumPaid } = await subNow(member, s.plan, s.album ?? null);
    const due = nextAtOf(subEndOf(s.plan, ents, albumPaid));
    if (s.next_at != null && due <= Number(s.next_at)) continue;
    const b = db.from('bj_subs').update({ next_at: due }).eq('id', s.id).eq('state', 'active').is('lock_at', null);
    await qs(s.next_at == null ? b.is('next_at', null) : b.eq('next_at', s.next_at));
  }
}
// 어느 구독에도 붙지 않은 카드 등록(늦게 옴·다른 키·저장이 빗나감)만 포트원에서 지운다.
//  지금 DB 에서 이 빌링키를 쥔 구독(key_gone false)이 하나라도 있으면 — 이 구독 자신이라도(잠금이 넘어가 다른 요청이 저장함 등) — 지우지 않는다(고침 라운드 2).
//  끝난 구독이 아직 쥔 키는 예약 작업 정리 ④ 가 지우고 key_gone 을 맞춘다.
async function dropLateKey(sub: any, key: string, hash: string) {
  const held: any[] = await qs(db.from('bj_subs').select('id').eq('key_hash', hash).eq('key_gone', false).limit(1));
  if (held.length) return;
  await portoneDeleteKey(key);
}
// sub-key 본체(잠금을 쥔 채 — 부르는 쪽이 끝에 푼다): 빌링키 확인 → 끝난 구독이면 지우고 409 → 켜진 구독(active·failing)이면 카드 바꾸기(swapKey — 과제 5)
//  → (ready) 저장 → 첫 회차 결제(또는 결제 없이 켜기)
async function useKey(sub: any, key: string, given: unknown, me: any, now: number) {
  const [c, cc]: any = await Promise.all([cfg(), cardCfg()]);
  // ① 빌링키 확인(설계안 6-3): 발급됨 · 우리 상점 · 정기결제 채널 · 이 구독의 카드 등록 번호(issueId) · 이 회원(customer.id)
  //  issueId·customer.id 는 둘 다 있어야 하고 둘 다 맞아야 붙인다 — 없으면 거절(전체 검토 고침 2 — 보안 I-2: 주소에서 새어 나간 남의 빌링키를 내 구독에 붙이지 않게)
  const info = await portoneBillingKey(key);
  if (info) console.log('billing-key fields', JSON.stringify(keyFields(info)));
  const ch = info && cc.billChannelKey && Array.isArray(info.channels) ? info.channels.find((x: any) => isObj(x) && x.key === cc.billChannelKey) : null;
  const cid = isObj(info?.customer) ? info.customer.id : null;
  if (!info || info.status !== 'ISSUED' || info.storeId !== env('PORTONE_STORE_ID') || !ch
    || typeof info.issueId !== 'string' || !info.issueId || info.issueId !== sub.issue_id || typeof cid !== 'string' || !cid || cid !== me.id) throw fail(400, SUB_KEY_BAD);
  const hash = await sha256hex(key);
  if (sub.state === 'canceled' || sub.state === 'stopped') { await dropLateKey(sub, key, hash); throw fail(409, SUB_ENDED); }
  if (sub.state === 'active' || sub.state === 'failing') return swapKey(sub, key, hash, info, ch, given, now, c);   // 켜진 구독 — 카드 바꾸기(설계안 3-5)
  // 엠베서더(합침 고침 라운드 1 — 검토 7 Minor 1): 카드 등록 창에 가 있는 사이 엠베서더가 됐으면 결제하지 않고 끈다 — 처음 받은 키(구독에 아직 키 없음)만.
  //  첫 회차 신청은 P3 꼴로 정리(돈이 들어온 적 있는 신청 — pay_channel 있음 — 은 그대로) · 키는 붙이지 않고 아무도 안 쥐면 지움 · 까닭 'amb' · 400 SUB_AMB.
  //  앞서 받은 키(key_gone false — 첫 결제 확인 중)는 이미 결제가 있을 수 있어 그대로 이어 간다(들어온 돈은 기간으로 · 다음 차례에 renew-run 이 결제 없이 끔).
  if (sub.key_gone !== false && await isAmb(me.id)) {
    const o: any = ((await q(db.from('bj_orders').select('*').eq('sub', sub.id).eq('sub_cycle', 1).order('created', { ascending: false }).limit(1))) as any[])[0] || null;
    await firstFailed(sub, o, '', 'amb', '먼치킨 엠베서더 — 결제하지 않음', now);
    await dropLateKey(sub, key, hash);
    throw fail(400, SUB_AMB);
  }
  // ② 저장: 잠근 빌링키·해시(같은 빌링키 두 구독 막기 — bj_subs_key)·채널·카드 이름. 앞서 받은 키가 있으면(첫 결제 확인 중) 같은 키일 때만 이어서
  const label = cardLabelOf(info), channel = ch.type === 'LIVE' || ch.type === 'TEST' ? ch.type : '?';
  const again = sub.key_gone === false;
  // 첫 등록의 채널이 구독(테스트·실결제)과 어긋남(전체 검토 고침 1 — 설정을 바꾸는 사이): 키는 붙이지 않고(아무도 안 쥐면 지움) P3 꼴로 정리 + 글
  //  (앞서 받은 키 — again — 는 저장할 때 이미 맞춰 봤다)
  if (!again && channel !== wantChannel(sub)) {
    console.error(SUB_MODE_LOG);
    const o: any = ((await q(db.from('bj_orders').select('*').eq('sub', sub.id).eq('sub_cycle', 1).order('created', { ascending: false }).limit(1))) as any[])[0] || null;
    await firstFailed(sub, o, '', 'key', '결제 설정이 바뀌는 중 — 결제하지 않음', now);
    await dropLateKey(sub, key, hash);
    const now2: any = await q(db.from('bj_subs').select(SUB_COLS).eq('id', sub.id).maybeSingle());
    const ord = o ? (await reread(o)) || o : null;
    return { ok: true, state: 'failed', sub: subOut(now2 || sub, c), ...(ord ? { order: orderOut(ord) } : {}), message: SUB_MODE_ON };
  }
  let s1: any;
  if (again) {
    s1 = (await qs(db.from('bj_subs').update({ channel, card_label: label }).eq('id', sub.id).eq('state', 'ready').eq('lock_at', now).eq('key_gone', false).eq('key_hash', hash).select(SUB_COLS)))?.[0];
    if (!s1) { await dropLateKey(sub, key, hash); throw fail(409, SUB_CHECKING); }   // 다른 카드 등록 — 아무 구독도 안 쓰는 새 키는 지움(앞 키는 그대로)
  } else {
    const up = await db.from('bj_subs').update({ billing_key: await sealText(key), key_hash: hash, key_gone: false, channel, card_label: label })
      .eq('id', sub.id).eq('state', 'ready').eq('lock_at', now).eq('key_gone', true).select(SUB_COLS);
    if (up.error) { if (up.error.code === '23505') throw fail(409, SUB_KEY_USED); console.error('bj_subs', line(up.error.code, 10) || '?'); throw fail(503, BROKEN); }
    s1 = up.data?.[0];
    if (!s1) { await dropLateKey(sub, key, hash); throw fail(409, SUB_ENDED); }   // 그새 끝남(잠금이 15분 넘게 걸림 등)
  }
  // 다음 결제일 기준(H2)이 될 지금 기간은 첫 신청을 읽기 전에 — 그 사이 웹훅(과제 6)이 첫 결제를 마쳐 기간을 늘렸으면 신청이 이미 paid 로 보여 endAfter 로 감
  //  (기간 늘리기는 신청을 paid 로 바꾼 뒤에만 하므로, 이 뒤에 읽은 신청이 pending 이면 이 기간은 아직 안 늘어난 것)
  const before = await subNow(s1.member, s1.plan, s1.album);
  const first: any[] = await q(db.from('bj_orders').select('*').eq('sub', sub.id).eq('sub_cycle', 1).order('created', { ascending: false }).limit(1));
  let o = first[0];
  const answer = async (state: string, order: any, message?: string) => {
    const now2: any = await q(db.from('bj_subs').select(SUB_COLS).eq('id', sub.id).maybeSingle());
    const ord = order ? (await reread(order)) || order : null;
    return { ok: true, state, sub: subOut(now2 || s1, c), ...(ord ? { order: orderOut(ord) } : {}), ...(message ? { message } : {}) };
  };
  // ③-가 자동 갱신만 켜기(3-2 — 첫 회차 신청 없음): 결제 없이 active · 다음 결제 = 지금 끝 3일 전 10시(지났으면 지금)
  if (!o) {
    const { ents, albumPaid } = before;
    const on: any[] = await qs(db.from('bj_subs').update({ state: 'active', next_at: Math.max(now, nextAtOf(subEndOf(s1.plan, ents, albumPaid))), tries: 0, last_error: '' })
      .eq('id', sub.id).eq('state', 'ready').select('id'));
    if (!on?.[0]) throw fail(409, SUB_ENDED);   // 그새 끝남(저장한 키는 예약 작업 정리 ④ 가 지움)
    return answer('active', null);
  }
  // 끝난 신청(paid·test — 다른 길이 먼저 마침)은 그 신청 기준 "결제 전 끝"(endAfter)으로 마침
  if (o.state === 'paid' || o.state === 'test') { await subPaid(s1, o, await endAfter(s1, o, now), now); return answer(o.state === 'test' ? 'test' : 'active', o); }
  if (o.state !== 'pending') { await firstFailed(s1, o, key, 'card', '자동 결제 실패', now); return answer('failed', o, SUB_FIRST_FAIL); }
  // ③-나 첫 회차 결제. 다음 결제일 기준은 결제(기간 늘리기) 전에 셈(사전 점검 H2 — before 는 첫 신청을 읽기 전 기간)
  const expected = quoteEnd(s1.plan, Number(s1.months), before.ents, before.albumPaid, now);
  let r: { state: string; order: any; message?: string } | null = null;
  // 앞 시도 먼저 조회(다섯 겹 ②): 앞 sub-key 가 결제를 보냈을 수 있음(키를 이미 받음) — 결제가 있으면 그 결제로 마침.
  //  가격 검사·금액 내리기보다 먼저(고침 라운드 1 Important 1 — 이미 낸 결제를 조회 없이 취소하거나 금액을 바꿔 "다름"이 되지 않게)
  if (again) {
    let p: any;
    try { p = await portonePayment(o.pay_id); } catch (e) { if (e instanceof Fail) return answer('pending', o, SUB_PAY_WAIT); throw e; }
    if (p) r = await finishCard(o, now, p);
  }
  // 앞서 받은 키인데 앞 결제가 없음(again · p 없음 — 고침 라운드 2, 검토 8 Minor 1): 새로 결제하기 직전 엠베서더면 결제하지 않고 끈다(처음 등록 길과 같음 —
  //  첫 회차 신청 정리 · 붙인 키는 포트원에서 지움 · 까닭 'amb' · 400 SUB_AMB). 처음 받은 키는 위에서 이미 봤다.
  if (!r && again && await isAmb(me.id)) {
    await firstFailed(s1, o, key, 'amb', '먼치킨 엠베서더 — 결제하지 않음', now);
    throw fail(400, SUB_AMB);
  }
  if (!r) {   // 새로 결제할 때만: 회차 금액 = min(동의한 금액, 지금 가격) — 준비 중(0)이면 결제하지 않음(계획 P8)
    const charge = subCharge(s1, c);
    if (!charge) { await firstFailed(s1, o, key, 'price', '이용권 준비 중 — 결제하지 않음', now); return answer('failed', o, NOT_READY); }
    if (charge < Number(o.amount)) {
      const cut: any = await q(db.from('bj_orders').update({ amount: charge }).eq('id', o.id).eq('state', 'pending').is('pay_channel', null).select('*'));
      if (cut?.[0]) o = cut[0];
    }
    const who = customerOf(info, given);
    if (!who) { await firstFailed(s1, o, key, 'customer', '자동 결제 실패', now); return answer('failed', o, SUB_FIRST_FAIL); }
    r = await chargeSub(s1, o, who, now);
  }
  if (r.state === 'paid' || r.state === 'test') { await subPaid(s1, r.order, expected, now); return answer(r.state === 'test' ? 'test' : 'active', r.order, r.message); }
  if (r.state === 'twice') {   // 같은 회차가 이미 다른 신청으로 끝남 — 그 신청 기준으로 마침
    const done: any[] = await q(db.from('bj_orders').select('*').eq('sub', sub.id).eq('sub_cycle', 1).in('state', ['paid', 'test']).limit(1));
    if (done[0]) await subPaid(s1, done[0], await endAfter(s1, done[0], now), now);
    return answer(done[0]?.state === 'test' ? 'test' : 'active', done[0] || r.order, r.message);
  }
  if (r.state === 'failed') {
    // 돈이 들어왔는데 이용권을 못 준 결제(금액이 다름·취소한 신청에 결제 — pay_channel 있음)는 finishCard 의 글 그대로(운영자 알림은 이미 감)
    const money = Boolean(r.order?.pay_channel && r.order.pay_channel !== 'NONE');
    await firstFailed(s1, r.order || o, key, 'card', '자동 결제 실패', now);
    return answer('failed', r.order || o, money ? r.message : SUB_FIRST_FAIL);
  }
  return answer('pending', r.order || o, SUB_PAY_WAIT);   // 답·조회 모두 끊김 — 구독은 ready 그대로(키 있음), 예약 작업 정리가 다시 조회
}

// ── 예약 결제(v7 과제 4 — 설계안 3-3·6-5·6-6 + 사용자 결정 4: 끝나기 3·2·1일 전 하루 한 번씩 3번) ──
// 예약 작업 열쇠(계획 P2): 머리말 x-renew-key 와 junlive_secrets bj_renew_cron 값을 같은 길이로 비교(jl-watch same 과 같음) — 값이 없거나 빈 글이면 늘 거짓. 값은 기록·답에 안 냄.
const sameText = (a: unknown, b: unknown) => {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || !a.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
};
async function renewKeyOk(req: Request) {
  const { data, error } = await db.from('junlive_secrets').select('value').eq('key', 'bj_renew_cron').maybeSingle();
  if (error) { console.error('junlive_secrets', line(error.code, 10) || '?'); throw fail(503, BROKEN); }
  return sameText(req.headers.get('x-renew-key') || '', typeof data?.value === 'string' ? data.value : '');
}
// 한 차례가 쓰는 시간: 예약 작업(pg_net)이 답을 기다리는 60초(jl-watch 와 같은 timeout_milliseconds — 계획 Task 7). 지금까지 가장 오래 걸린 하나만큼도
//  남지 않았으면 남은 것은 다음 차례(사전 점검 S14 — 끊겨도 잠금·앞 시도 조회가 있어 두 번 결제는 없음). tick = makeHandler 의 시계.
const RENEW_RUN_MS = 60000;
let tick: () => number = () => Date.now();
// 멈춤 알림의 까닭 글(운영자 — last_error 마다)
const SUB_WHY: Record<string, string> = {
  card: `카드 결제가 ${RENEW_TRIES}번 되지 않았어요`,
  customer: '결제하는 분 이름·휴대폰·이메일을 찾지 못했어요',
  key: '카드 등록을 찾지 못했어요',
  album: '추억앨범이 지워졌거나 주인이 바뀌었어요',
  price: '이용권이 준비 중(가격 0)이라 결제하지 않았어요',
  channel: '카드 등록 채널(테스트·실결제)이 구독과 맞지 않아요'   // last_error 는 'key'(화면 글) — 알림 까닭만 따로(전체 검토 고침 1)
};
// 자동 갱신 운영자 알림: 제목 한 줄 + 닉네임·이용권(+ 덧붙일 줄) 한 줄씩(빌링키·결제하는 분은 넣지 않음). 알림이 안 가도 하던 일은 그대로.
async function subNotice(sub: any, head: string, extra = '') {
  await quiet((async () => {
    const m: any = sub.member ? await q(db.from('bj_members').select('nickname').eq('id', sub.member).maybeSingle()) : null;
    const body = `${line(m?.nickname, 40) || '(닉네임 없음)'}\n${subName(sub.plan, Number(sub.months))}${extra ? '\n' + extra : ''}`;
    await notifyOps(`${head}\n${body}`, head, body);
  })());
}
// "⚠️ 자동 갱신 멈춤" — 닉네임·이용권·까닭 한 줄씩
async function stopNotice(sub: any, why: string) {
  await subNotice(sub, '⚠️ 자동 갱신 멈춤', `까닭: ${SUB_WHY[why] || why}`);
}
// 자동 결제가 안 됨(why: card·customer·key): 회차 신청(있으면) canceled 'NONE'·'자동 결제 실패'(돈이 들어온 적 있는 신청 — pay_channel 있음 — 은 그대로) · tries + 1
//  · RENEW_TRIES 에 닿으면 stopped·next_at 없음 + 운영자 알림(기간은 원래 끝나는 날까지) · 아니면 failing·다음 한국 날짜 오전 10시
//  · 두 갈래 모두 last_error = why(사전 점검 S4) · o 가 없으면(결제하는 분·카드 등록이 없어 신청 전) 신청 정리만 건너뜀(S18) · 답 = 바뀐 state(빗나가면 null)
async function subFailed(sub: any, o: any, now: number, why: string) {
  if (o) await q(db.from('bj_orders').update({ state: 'canceled', done: now, pay_channel: 'NONE', note: '자동 결제 실패' }).eq('id', o.id).eq('state', 'pending').is('pay_channel', null));
  const was = Number(sub.tries) || 0, tries = was + 1, stop = tries >= RENEW_TRIES;
  const v = stop ? { state: 'stopped', next_at: null, tries, last_error: why } : { state: 'failing', next_at: retryAtOf(now), tries, last_error: why };
  const r: any[] = await qs(db.from('bj_subs').update(v).eq('id', sub.id).in('state', ['active', 'failing']).eq('tries', was).select('id'));
  if (!r?.[0]) return null;
  if (stop) await stopNotice(sub, why);
  return v.state;
}
const unlockSub = async (id: string, now: number) => {
  try { await qs(db.from('bj_subs').update({ lock_at: null }).eq('id', id).eq('lock_at', now)); } catch { /* 기록은 qs 가 남김 — 잠금은 15분 뒤 저절로 풀림 */ }
};
// 회차 결제 한 번(예약 작업 ③ · 과제 5 카드 바꾸기도 씀 — 그때는 부르는 쪽이 자기 잠금을 먼저 풀고 next_at = now 로 둔 뒤): 조건부 잠금(다섯 겹 ①) → renewLocked → 늘 잠금 풂.
//  답 'charged'(그 회차 끝남) | 'failed'(실패 — 내일 다시) | 'moved'(그새 기간을 더 삼) | 'stopped'(멈춤·탈퇴) | 'skipped'(잠금을 못 잡음·결과를 아직 모름)
//  given = 그 자리 결제 때 화면이 보낸 결제하는 분(과제 5 — 조회 답에 없을 때 그 한 번만, 저장 안 함 · P7)
async function renewOne(sub: any, now: number, c: any, given?: unknown): Promise<string> {
  const got: any[] = await qs(db.from('bj_subs').update({ lock_at: now }).eq('id', sub.id).in('state', ['active', 'failing']).lte('next_at', now)
    .or(`lock_at.is.null,lock_at.lt.${now - LOCK_STALE}`).select(SUB_COLS));
  if (!got?.[0]) return 'skipped';
  try { return await renewLocked(got[0], now, c, given); }
  finally { await unlockSub(got[0].id, now); }
}
// 잠근 채(s = 잠그며 다시 읽은 줄):
//  ⑤ 앞 시도 먼저(다섯 겹 ② — 회원·앨범·미룸·가격 검사보다 먼저: 그 검사로 멈춰도 이미 들어온 돈은 마치게. 과제 3 고침 라운드 1 Important 1 과 같은 차례)
//     이번 회차의 pending 신청을 모두 포트원에 물음 — 결제 없음(404)·FAILED → 그 신청만 정리하고 계속 · PAID(·취소됨) → finishCard(두 번째 성공은 twiceSub — 사전 점검 M3)
//     · 아직 결제 중·조회 실패 → 결과를 모르니 skipped. 그 회차에 paid·test 가 하나라도 생겼으면 subPaid 만(새 결제 없음).
//     · 돈은 들어왔는데 이용권을 못 준 결제(금액 다름 등 — 운영자 알림은 finishCard 가 보냄)·취소된 결제는 이번 회차를 또 결제하지 않고 실패로 셈(내일 다시)
//  ② 회원: 탈퇴(member null) → canceled · 막힌 계정 · 운영자(test_only 아님 — 계획 P4) → stopped 'account' (카드 등록은 ④ 가 지움)
//  ③ 앨범(test_only 아님 — S15): 앨범 이용권인데 구독 album 이 비었고 1회차 이상 · 그 앨범의 주인이 아님 → stopped 'album' + 알림
//  ④ 미룸(test_only 아님 — P5): 지금 끝 3일 전 10시가 아직이면 결제 없이 next_at 만(active·tries 0·까닭 비움 — S4)
//  ⑥ 회차 금액 0(준비 중) → stopped 'price' + 알림(P8 — 0원 결제 없음) ⑦ 결제하는 분: 포트원 빌링키 조회 답(없거나 ISSUED 아님 → 'key' 실패 · 결제하는 분 없음 → 'customer' 실패)
//  ⑧ 다음 결제일 기준을 결제 전에 셈(H2) → 회차 신청(orderRow — S6) → chargeSub → paid·test: subPaid · twice: 끝난 신청으로 subPaid · failed: subFailed · pending: 그대로(시도 안 셈)
async function renewLocked(s: any, now: number, c: any, given: unknown): Promise<string> {
  const cycle = (Number(s.cycle) || 0) + 1, months = Number(s.months);
  // 잠금을 쥔 채 바꾸기(다른 차례가 15분 넘은 잠금을 넘겨받았으면 빗나감)
  const set = async (v: Record<string, unknown>) =>
    Boolean(((await qs(db.from('bj_subs').update(v).eq('id', s.id).eq('lock_at', now).in('state', ['active', 'failing']).select('id'))) as any[])?.[0]);
  const failed = async (o: any, why: string) => ((await subFailed(s, o, now, why)) === 'stopped' ? 'stopped' : 'failed');
  const doneOf = async () => ((await q(db.from('bj_orders').select('*').eq('sub', s.id).eq('sub_cycle', cycle).in('state', ['paid', 'test']).order('done', { ascending: true }).limit(1))) as any[])[0] || null;
  const before = await subNow(s.member ?? null, s.plan, s.album ?? null);
  const expected = quoteEnd(s.plan, months, before.ents, before.albumPaid, now);   // 결제(기간 늘리기) 전 — H2
  // ⑤ 앞 시도
  const pend: any[] = await q(db.from('bj_orders').select('*').eq('sub', s.id).eq('sub_cycle', cycle).eq('state', 'pending').order('created', { ascending: true }));
  let finished: any = null, bad: any = null, twice = false;
  for (const o of pend) {
    let p: any;
    try { p = await portonePayment(o.pay_id); } catch (e) { if (e instanceof Fail) return 'skipped'; throw e; }
    const st = p ? String(p.status || '') : '';
    if (!p || st === 'FAILED') { await dropCard(o, now); continue; }
    if (st !== 'PAID' && st !== 'CANCELLED' && st !== 'PARTIAL_CANCELLED') return 'skipped';
    const r = await finishCard(o, now, p);
    if (r.state === 'paid' || r.state === 'test') finished = finished || r.order;
    else if (r.state === 'twice') twice = true;
    else if (r.state === 'failed') bad = bad || r.order || o;
    else return 'skipped';
  }
  if (finished) { await subPaid(s, finished, expected, now); return 'charged'; }
  const prior = await doneOf();
  if (prior) { await subPaid(s, prior, await endAfter(s, prior, now), now); return 'charged'; }
  if (twice) return 'skipped';   // 두 번째 성공을 봤는데 끝난 신청을 못 찾음 — 결제하지 않고 다음 차례
  if (bad) return failed(bad, 'card');
  // ② 회원
  const me: any = s.member ? await q(db.from('bj_members').select('id,nickname,state,is_admin').eq('id', s.member).maybeSingle()) : null;
  if (!me) { await set({ state: 'canceled', canceled: now, next_at: null }); return 'stopped'; }
  if (me.state === 'banned' || (me.is_admin === true && s.test_only !== true)) { await set({ state: 'stopped', next_at: null, last_error: 'account' }); return 'stopped'; }
  // ②-2 엠베서더(2026-12-07 합침 — 컨트롤러 판정): 이용권이 무료라 결제하지 않고 이 구독을 끔 — sub-cancel 과 같은 결과(canceled · 남은 기간 그대로)
  //  · 카드 등록은 dropKey(그 빌링키를 쥔 다른 구독이 없을 때만 포트원에서 지움 · 안 되면 예약 작업 ④ 가 다시) · 시도 수(tries)는 늘리지 않음
  //  · 끈 차례만 운영자 알림 한 번(set 이 빗나가면 알림 없음) · 앞 시도(⑤)는 위에서 이미 마침(들어온 돈은 기간으로)
  if (await isAmb(me.id)) {
    if (!(await set({ state: 'canceled', canceled: now, next_at: null, last_error: 'amb' }))) return 'skipped';   // 까닭 'amb' — 화면 "엠베서더라서 자동 갱신을 껐어요"(고침 라운드 1 Minor 3)
    try { await dropKey(s.id); } catch (e) { console.error('자동 갱신: 엠베서더 카드 등록 지우기', s.id, e instanceof Fail ? e.status : errName(e)); }   // 끄기는 그대로 — ④ 가 다시
    await subNotice(s, SUB_AMB_OFF, '결제하지 않았어요. 남은 기간은 그대로예요.');
    return 'stopped';
  }
  // ③ 앨범
  if (s.test_only !== true && PLANS[s.plan].products.includes('album')) {
    const owner = s.album ? await q(db.from('bj_album_owners').select('album').eq('album', s.album).eq('member', me.id).maybeSingle()) : null;
    if (s.album ? !owner : (Number(s.cycle) || 0) >= 1) {
      if (await set({ state: 'stopped', next_at: null, last_error: 'album' })) await stopNotice(s, 'album');
      return 'stopped';
    }
  }
  // ④ 미룸
  if (s.test_only !== true) {
    const due = nextAtOf(subEndOf(s.plan, before.ents, before.albumPaid));
    if (due > now) { await set({ state: 'active', next_at: due, tries: 0, last_error: '' }); return 'moved'; }
  }
  // ⑥ 금액
  const charge = subCharge(s, c);
  if (!charge) {
    if (await set({ state: 'stopped', next_at: null, last_error: 'price' })) await stopNotice(s, 'price');
    return 'stopped';
  }
  // ⑥-2 카드 등록 채널(전체 검토 고침 1 — 보안 I-1): 저장된 채널이 구독(테스트·실결제)과 어긋나면 결제하지 않고 멈춤 + 알림 한 번
  //  (진짜 구독이 TEST 키면 기간이 안 늘고 회차만 넘어감 · 테스트 구독이 LIVE 키면 실제 돈이 나가고 이용권이 없음)
  if (s.key_gone === false && s.channel !== wantChannel(s)) {
    console.error(SUB_MODE_LOG);
    if (await set({ state: 'stopped', next_at: null, last_error: 'key' })) await stopNotice(s, 'channel');
    return 'stopped';
  }
  // ⑦ 결제하는 분
  const k: any = await qs(db.from('bj_subs').select('billing_key').eq('id', s.id).maybeSingle());
  const info = k?.billing_key ? await portoneBillingKey(await openText(k.billing_key)) : null;
  if (!info || info.status !== 'ISSUED') return failed(null, 'key');
  const who = customerOf(info, given);
  if (!who) return failed(null, 'customer');
  // ⑧ 회차 신청 → 결제
  const o = orderRow(me, now, { plan: s.plan, months, amount: charge, album: s.album ?? null, pay: 'card', testOnly: s.test_only === true, sub: s.id, subCycle: cycle });
  await q(db.from('bj_orders').insert(o));
  const r = await chargeSub(s, { ...o, state: 'pending' }, who, now);
  if (r.state === 'paid' || r.state === 'test') { await subPaid(s, r.order, expected, now); return 'charged'; }
  if (r.state === 'twice') {
    const d = await doneOf();
    if (d) await subPaid(s, d, await endAfter(s, d, now), now);
    return d ? 'charged' : 'skipped';
  }
  if (r.state === 'failed') return failed(r.order || o, 'card');
  return 'skipped';   // 답·조회 끊김 — 신청은 pending 그대로, 다음 차례 ⑤ 가 조회
}
// 켜다 만 ready 정리(예약 작업 ② — 설계안 7장 "하루 지나도 ready 면 canceled") · 15분 안 잠금은 건너뜀(사전 점검 S5)
//  카드 등록을 받음(key_gone false): 잠그고 첫 회차 신청을 봄 — 결제가 있으면 finishCard → subPaid(다음 결제일은 결제 전 셈 — H2)
//   · 거절(FAILED)·끝난 신청 → P3(canceled + 첫 신청 'NONE' — 카드 등록은 같은 차례 ④ 가 지움) · 결제 중·조회 실패는 그대로(다음 차례)
//   · 결제 없음(404)은 첫 신청을 만든 지 하루(READY_TTL) 넘었을 때만 P3, 그 전엔 그대로(장부 Task 6 판정 ① — 포트원이 결제를 늦게 기록하면
//     웹훅·다음 차례가 pending 신청으로 정상 마침 · 일찍 취소하면 늦은 결제가 환불 소동이 됨)
//   · 첫 신청이 없음(결제 없이 켜기가 끝나지 못함)이면 하루 뒤 canceled. 답 'charged' | 'failed' | 'cleaned' | null(그대로)
async function readyKeyed(r: any, now: number) {
  const got: any[] = await qs(db.from('bj_subs').update({ lock_at: now }).eq('id', r.id).eq('state', 'ready').eq('key_gone', false)
    .or(`lock_at.is.null,lock_at.lt.${now - LOCK_STALE}`).select(SUB_COLS));
  const s = got?.[0];
  if (!s) return null;
  try {
    // 지금 기간은 첫 신청을 읽기 전에(H2 — 그 사이 웹훅이 마쳐 기간을 늘렸으면 신청이 paid 로 보여 endAfter 로 감 · renewLocked 와 같은 차례)
    const { ents, albumPaid } = await subNow(s.member ?? null, s.plan, s.album ?? null);
    const first: any = ((await q(db.from('bj_orders').select('*').eq('sub', s.id).eq('sub_cycle', 1).order('created', { ascending: false }).limit(1))) as any[])[0];
    const p3 = async (o: any) => { await firstFailed(s, o, '', 'card', '자동 결제 실패', now); return 'failed'; };
    if (!first) {
      if (Number(s.created) >= now - READY_TTL) return null;
      const gone: any[] = await qs(db.from('bj_subs').update({ state: 'canceled', canceled: now, next_at: null }).eq('id', s.id).eq('state', 'ready').eq('lock_at', now).select('id'));
      return gone?.[0] ? 'cleaned' : null;
    }
    if (first.state === 'paid' || first.state === 'test') { await subPaid(s, first, await endAfter(s, first, now), now); return 'charged'; }
    if (first.state !== 'pending') return p3(first);
    const expected = quoteEnd(s.plan, Number(s.months), ents, albumPaid, now);
    let p: any;
    try { p = await portonePayment(first.pay_id); } catch (e) { if (e instanceof Fail) return null; throw e; }
    const st = p ? String(p.status || '') : '';
    if (st === 'FAILED') return p3(first);
    if (!p) return Number(first.created) < now - READY_TTL ? p3(first) : null;
    if (st !== 'PAID' && st !== 'CANCELLED' && st !== 'PARTIAL_CANCELLED') return null;
    const done = await finishCard(first, now, p);
    if (done.state === 'paid' || done.state === 'test') { await subPaid(s, done.order, expected, now); return 'charged'; }
    if (done.state === 'twice') {
      const d: any = ((await q(db.from('bj_orders').select('*').eq('sub', s.id).eq('sub_cycle', 1).in('state', ['paid', 'test']).limit(1))) as any[])[0];
      if (!d) return null;
      await subPaid(s, d, await endAfter(s, d, now), now);
      return 'charged';
    }
    if (done.state === 'failed') return p3(done.order || first);
    return null;
  } finally { await unlockSub(s.id, now); }
}
//  카드 등록 전(key_gone true)이고 하루 지남: canceled + 첫 신청 정리(dropCard — 카드 등록이 없으니 결제가 있을 수 없음 · sub-start 의 앞 ready 정리와 같음)
async function readyDrop(r: any, now: number) {
  const gone: any[] = await qs(db.from('bj_subs').update({ state: 'canceled', canceled: now, next_at: null }).eq('id', r.id).eq('state', 'ready').eq('key_gone', true)
    .lt('created', now - READY_TTL).or(`lock_at.is.null,lock_at.lt.${now - LOCK_STALE}`).select('id'));
  if (!gone?.[0]) return null;
  const firsts: any[] = await q(db.from('bj_orders').select('*').eq('sub', r.id).eq('state', 'pending'));
  for (const o of firsts) await dropCard(o, now);
  return 'cleaned';
}
// 카드 등록 지우기(예약 작업 ④ — 설계안 3-3 ④·6-6): key_gone false 이고 (canceled·stopped · 탈퇴(member null) · 막힌 계정) 인 구독(15분 안 잠금은 다음 차례)
const endedKeys = async (now: number) => {
  const pick = () => db.from('bj_subs').select('id').eq('key_gone', false).or(`lock_at.is.null,lock_at.lt.${now - LOCK_STALE}`).order('created', { ascending: true }).limit(RENEW_BATCH);
  const [ended, orphan, banned]: any = await Promise.all([qs(pick().in('state', ['canceled', 'stopped'])), qs(pick().is('member', null)),
    q(db.from('bj_members').select('id').eq('state', 'banned'))]);
  const blocked: any[] = banned.length ? await qs(pick().in('member', banned.map((m: any) => m.id))) : [];
  return [...new Set([...ended, ...orphan, ...blocked].map((x: any) => x.id as string))];
};
//  지우기 전 지금 DB 에서 같은 빌링키를 쥔 다른 구독(key_gone false)이 있으면 포트원에서는 지우지 않고 이 줄에서만 뗌(과제 3 dropLateKey 와 같은 꼴)
//  · 포트원 지우기가 되면 key_gone true·잠근 빌링키·결제하는 분 비움 · 안 되면 그대로(다음 차례 다시 — RF3). 답 = 포트원에서 지웠나
async function dropKey(id: string) {
  const k: any = await qs(db.from('bj_subs').select('billing_key,key_hash').eq('id', id).eq('key_gone', false).maybeSingle());
  if (!k) return false;
  const held: any[] = k.key_hash ? await qs(db.from('bj_subs').select('id').eq('key_hash', k.key_hash).eq('key_gone', false).neq('id', id).limit(1)) : [];
  if (!held.length && k.billing_key && !(await portoneDeleteKey(await openText(k.billing_key)))) return false;
  const off: any[] = await qs(db.from('bj_subs').update({ key_gone: true, billing_key: null, customer: null }).eq('id', id).eq('key_gone', false).select('id'));
  return Boolean(off?.[0]) && !held.length;
}
// 결제됨(paid)인데 기간 늘리기 표시(granted)가 없는 카드 신청 다시 늘리기(예약 작업 ②-2 — 전체 검토 고침 5 · DB I1 작은 안):
//  finishCard 가 paid 로 바꾼 뒤 grantOrder 가 끝나기 전에 끊긴 경우(배포가 겹침·런타임 종료 · grantOrder 실패). 마친 지 15분(LOCK_STALE) 지난 카드 신청만
//  (구독 회차·카드 1회 모두 · 한 차례 RENEW_BATCH 개) → grantOrder 다시 → granted 를 조건부로 채움(채운 쪽만 운영자 알림 한 번).
//  첫 늘리기가 됐는데 표시만 못 한 드문 경우엔 한 번 더 늘어남(DJ 손해 없음 — 알림으로 운영자가 앎). 다시 늘리기가 실패하면 granted 는 비운 채(다음 차례 · 답 errors).
//  계좌이체 확인(ops-confirm)은 granted 를 쓰지 않아 고르지 않는다(pay 'card' 만). 답 null(수에 넣지 않음)
//  다시 늘리기도 실패하면 운영자 알림(그 신청마다 하루 한 번 — hit bjrg:<신청 번호>, 웹훅 401 알림과 같은 하루) — finishCard 알림이 "다시 실패 알림이 오면 그때 확인"이라고 한 그 알림(전체 검토 고침 2)
const REGRANT_HEAD = '⚠️ 기간 늘리기를 다시 했어요 — 확인해 주세요';
const REGRANT_FAIL = '⚠️ 기간 늘리기를 다시 해도 안 됐어요 — 확인해 주세요';
async function regrant(o: any, now: number) {
  const what = `${o.nick || '(닉네임 없음)'} · ${PLANS[o.plan].name} ${periodText(o)}${o.sub ? ` · ${o.sub_cycle}회차` : ''}`;
  let g: { until: Record<string, number>; albumFail: string };
  try { g = await grantOrder(o, now, true); }
  catch (e) {
    try {
      if (await hit('bjrg:' + o.id, 86400, 1)) {
        const tail = '예약 작업이 10분마다 다시 해요. 직접 늘리면 두 번 늘 수 있어요.';
        await quiet(notifyOps(`${REGRANT_FAIL}\n${what}\n금액 ${won(Number(o.amount) || 0)} · 결제 번호 ${o.pay_id}\n${tail}`, REGRANT_FAIL, `${what}\n${tail}`));
      }
    } catch { /* hit 가 기록 — 다음 차례 다시 */ }
    throw e;   // 답 errors 에 셈 · granted 는 비운 채(다음 차례 다시)
  }
  const r: any[] = await q(db.from('bj_orders').update({ granted: now }).eq('id', o.id).eq('state', 'paid').is('granted', null).select('id'));
  if (!r?.[0]) return null;
  const after = g.albumFail ? `⚠️ 앨범을 못 만들었어요(${g.albumFail}) — 직접 만들거나 환불해 주세요.` : '끊겼던 이용 기간 늘리기를 다시 했어요. 두 번 늘지 않았는지 확인해 주세요.';
  await quiet(notifyOps(`${REGRANT_HEAD}\n${what}\n금액 ${won(Number(o.amount) || 0)} · 결제 번호 ${o.pay_id}\n${after}`, REGRANT_HEAD, `${what}\n${after}`));
  return null;
}
// 예약 작업 한 차례(설계안 3-3): ① (과제 15 자리 — 결제 전 알림, 지금은 없음) ② 켜다 만 ready 정리 ②-2 끊긴 기간 늘리기 다시(regrant)
//  ③ 결제할 때가 된 구독(active·failing · next_at ≤ 지금 · 잠금 없음) next_at 오름차순 25건(RENEW_BATCH — 남은 것은 10분 뒤 차례) → 하나씩 renewOne ④ 끝난 구독의 카드 등록 지우기.
//  하나가 실패해도(503 등 — 기록은 그 자리에서) 다음 것은 함 · 답은 수만 — skipped(잠금을 못 잡음·결과를 아직 모름) · errors(한 차례가 오류로 끝남 — 전체 검토 고침 6 · DB I2:
//  비밀 값이 비거나 바뀌어 모든 차례가 503 이어도 200 이라 아무도 모르던 것을 답·기록에서 보이게)
async function runRenew(now: number) {
  const out: Record<string, number> = { charged: 0, failed: 0, moved: 0, stopped: 0, cleaned: 0, skipped: 0, errors: 0 };
  const t0 = tick();
  let slow = 0;
  // 하나 처리: 시간이 남았으면 돌리고 결과를 셈(true = 지운 카드 등록) · 시간이 없으면 false(그 뒤는 모두 다음 차례)
  const step = async (fn: () => Promise<string | boolean | null>) => {
    if (tick() - t0 + slow >= RENEW_RUN_MS) return false;
    const a = tick();
    try {
      const r = await fn();
      if (r === true) out.cleaned++;
      else if (typeof r === 'string' && r in out && r !== 'errors') out[r]++;
    } catch (e) { out.errors++; console.error('자동 갱신 차례', e instanceof Fail ? e.status : errName(e)); }
    finally { slow = Math.max(slow, tick() - a); }
    return true;
  };
  const free = `lock_at.is.null,lock_at.lt.${now - LOCK_STALE}`;
  // ② ready 정리
  const [keyed, old]: any = await Promise.all([
    qs(db.from('bj_subs').select(SUB_COLS).eq('state', 'ready').eq('key_gone', false).or(free).order('created', { ascending: true }).limit(RENEW_BATCH)),
    qs(db.from('bj_subs').select(SUB_COLS).eq('state', 'ready').eq('key_gone', true).lt('created', now - READY_TTL).or(free).order('created', { ascending: true }).limit(RENEW_BATCH))]);
  for (const r of keyed) if (!(await step(() => readyKeyed(r, now)))) return out;
  for (const r of old) if (!(await step(() => readyDrop(r, now)))) return out;
  // ②-2 끊긴 기간 늘리기 다시(고침 5) — 고르기가 안 돼도 ③ 결제는 그대로(errors 에 셈)
  let ungranted: any[] = [];
  try {
    ungranted = await q(db.from('bj_orders').select('*').eq('state', 'paid').eq('pay', 'card').is('granted', null).lt('done', now - LOCK_STALE)
      .order('done', { ascending: true }).limit(RENEW_BATCH));
  } catch { out.errors++; }
  for (const o of ungranted) if (!(await step(() => regrant(o, now)))) return out;
  // ③ 결제
  const c = await cfg();
  const due: any[] = await qs(db.from('bj_subs').select(SUB_COLS).in('state', ['active', 'failing']).lte('next_at', now).or(free).order('next_at', { ascending: true }).limit(RENEW_BATCH));
  for (const s of due) if (!(await step(() => renewOne(s, now, c)))) return out;
  // ④ 카드 등록 지우기
  for (const id of await endedKeys(now)) if (!(await step(() => dropKey(id)))) return out;
  return out;
}

// ── 끄기·카드 바꾸기(v7 과제 5 — 설계안 3-4·3-5·6-1·8-4) ──
const SUB_BUSY = '지금 자동 결제 중이에요. 1분 뒤 다시 해 주세요.';
const SUB_SWAP_FAIL = '카드는 바꿨지만 이번 결제가 되지 않았어요. 내 정보 › 이용권에서 확인해 주세요.';
// 카드 등록 창 값(sub-start · sub-card 가 같이 씀 — 같은 모양): 상점·정기결제 채널 키·issueId·이름·보여 줄 금액·돌아올 주소(?sub=<구독 번호>)·기간·회원 번호(화면은 customer.id 로 — S9)
const subIssue = (cc: any, sub: { id: string; plan: string; months: number }, issueId: string, amount: number, back: string, member: string) => ({
  storeId: env('PORTONE_STORE_ID'), channelKey: cc.billChannelKey, billingKeyMethod: 'CARD', issueId, issueName: subName(sub.plan, sub.months), displayAmount: amount,
  currency: 'KRW', redirectUrl: withSub(back, sub.id), offerPeriod: { interval: sub.months === 12 ? '1y' : '1m' }, customerId: member });
// 자동 갱신 끄기(설계안 3-4 — 회원 sub-cancel · 운영자 ops-sub-cancel 이 같이 씀 · member null = 회원 상관없이)
//  조건부 update 한 번(state ready·active·failing · 잠금 없음 또는 15분 지남): canceled·canceled = 지금·next_at 없음 + 잠금(lock_at = 지금 — 카드 등록 지우기가 예약 작업 ④ 와 겹치지 않게)
//  → 카드 등록 지우기(dropKey — 되면 key_gone true·잠근 빌링키·결제하는 분 비움 · 안 되면 그대로 두고 예약 작업 정리 ④ 가 다시 — RF3) → 잠금 풂
//  · 잠금 중(예약 결제·카드 등록 처리 중) → 409(끝난 뒤 끄기 — 설계안 3-4) · 이미 끈·멈춘 구독은 바꾸지 않고 그대로 답
//  · 이용 기간(bj_entitlements·앨범 paid_until)은 건드리지 않음(남은 기간 그대로)
//  · 남은 결제 안 끝난 회차 신청(bj_orders pending)은 건드리지 않고 포트원에도 묻지 않음 — 늦게 끝난 결제는 웹훅(과제 6)이 finishCard 로 마침
//  · 예외(전체 검토 고침 7 — 코드 I3): 카드 등록 전(빌링키 없음 — key_gone true)인 ready 구독을 끌 때는 그 구독의 기다리는 첫 신청도 정리(dropCard — pay_channel 없는 것만)
//    빌링키가 없으면 결제가 있을 수 없어서 안전 · 켜다 만 새 추억앨범 신청이 하루 동안 다른 신청·그 주소를 막지 않게(화면이 등록 창을 닫으면 조용히 부름)
async function cancelSub(id: string, member: string | null, now: number) {
  const mine = (b: any) => (member ? b.eq('member', member) : b);
  const cur: any = await qs(mine(db.from('bj_subs').select('id').eq('id', id)).maybeSingle());
  if (!cur) throw fail(404, SUB_NOT_FOUND);
  const off = { state: 'canceled', canceled: now, next_at: null, lock_at: now }, free = `lock_at.is.null,lock_at.lt.${now - LOCK_STALE}`;
  // 카드 등록 전 ready 를 먼저 조건부로(그 사이 카드를 받았으면 빗나가고 아래 보통 길로)
  const bare: any[] = await qs(mine(db.from('bj_subs').update(off).eq('id', id)).eq('state', 'ready').eq('key_gone', true).or(free).select('id'));
  const got: any[] = bare?.[0] ? bare : await qs(mine(db.from('bj_subs').update(off).eq('id', id)).in('state', ['ready', 'active', 'failing']).or(free).select('id'));
  if (got?.[0]) {
    try {
      if (bare?.[0]) for (const o of (await q(db.from('bj_orders').select('*').eq('sub', id).eq('state', 'pending'))) as any[]) await dropCard(o, now);
      else await dropKey(id);
    } catch (e) { console.error('자동 갱신 끄기: 카드 등록·첫 신청 정리', e instanceof Fail ? e.status : errName(e)); }   // 끄기는 그대로 — ④ 가 다시
    finally { await unlockSub(id, now); }
  }
  const fresh: any = await qs(db.from('bj_subs').select(SUB_COLS).eq('id', id).maybeSingle());
  if (!fresh) throw fail(404, SUB_NOT_FOUND);
  if (!got?.[0] && fresh.state !== 'canceled' && fresh.state !== 'stopped') throw fail(409, SUB_BUSY);
  return fresh;
}
// 엠베서더 앨범 열기(amb-album·ops-amb — 합침 고침 라운드 1, 검토 7 Minor 6): 새 앨범 신청 검사(newAlbumOf)가 "기다리는 새 앨범 신청"으로 409 이면
//  그 신청이 자동 갱신 첫 회차(sub 있음)일 때만 sub-cancel 처럼 정리하고 한 번 더 본다(엠베서더는 이용권이 무료라 자동 갱신이 필요 없음).
//  · 카드를 받은 적 없는 구독(key_gone · 카드 이름 없음)은 결제가 있을 수 없어 바로 끔(cancelSub 가 첫 신청도 정리)
//  · 카드를 받은 적 있으면 포트원에 물어 결제가 없음(404)·READY·FAILED 일 때만 끄고 정리(dropCard) — 결제가 끝났으면(돈이 들어옴) 정리하지 않고 409 그대로 + 운영자 알림 한 번
//  · pay_at·pay_channel(NONE 아님)이 이미 있으면 묻지 않고 돈이 들어온 것으로 봄 · 못 물으면(503)·잠금 중(409)이면 그대로 409(알림 없음 — 다시 누르면 됨)
//  · 계좌이체 새 앨범 신청(sub 없음)은 전처럼 409(운영자가 확인·거절)
//  · 끈 구독은 last_error 'amb'(renew 가 끈 것과 같은 까닭 글)
const AMB_ALBUM_PAID = '⚠️ 엠베서더 앨범을 열지 못했어요 — 결제가 들어온 자동 갱신 새 앨범 신청이 있어요';
async function clearSubAlbumWait(member: string, now: number) {
  const rows: any[] = await q(db.from('bj_orders').select('*').eq('member', member).eq('state', 'pending').not('want_host', 'is', null).not('sub', 'is', null));
  let cleared = false;
  for (const o of rows) {
    const s: any = await qs(db.from('bj_subs').select(SUB_COLS).eq('id', o.sub).maybeSingle());
    let paid = Boolean(o.pay_at) || Boolean(o.pay_channel && o.pay_channel !== 'NONE');
    if (!paid && !(s && s.key_gone === true && !s.card_label)) {
      let p: any;
      try { p = await portonePayment(o.pay_id); } catch (e) { if (e instanceof Fail) continue; throw e; }
      const status = p ? String(p.status || '') : '';
      if (p && status !== 'READY' && status !== 'FAILED') paid = true;
    }
    if (paid) {
      const body = `${o.nick || 'DJ'} · ${o.want_label || ''} 새 앨범 신청 — 그 신청을 먼저 확인해 주세요(결제를 마치거나 환불).`;
      await quiet(notifyOps(`${AMB_ALBUM_PAID}\n${body}`, AMB_ALBUM_PAID, body));
      continue;
    }
    if (s && ['ready', 'active', 'failing'].includes(s.state)) {
      try { await cancelSub(s.id, member, now); } catch (e) { if (e instanceof Fail) continue; throw e; }
      await q(db.from('bj_subs').update({ last_error: 'amb' }).eq('id', s.id).eq('state', 'canceled'));   // 끈 까닭 — 화면 "엠베서더라서 자동 갱신을 껐어요"
    }
    await dropCard(o, now);   // 조건부(기다림 · pay_channel 없음) — cancelSub 가 이미 정리했으면 아무것도 안 바뀜
    cleared = true;
  }
  return cleared;
}
async function ambAlbumWant(v: unknown, who: any, now: number) {
  try { return await newAlbumOf(v, who); }
  catch (e) {
    if (!(e instanceof Fail) || e.status !== 409 || e.message !== ALBUM_WAITING) throw e;
    if (!(await clearSubAlbumWait(who.id, now))) throw e;
    return await newAlbumOf(v, who);
  }
}
// 카드 바꾸기(설계안 3-5 — sub-key 가 켜진 구독 active·failing 에 새 빌링키를 받음 · 확인 ①은 useKey 가 마침 · 잠금은 sub-key 가 쥐고 옴)
//  ① 새 키 저장(잠근 채 · 상태가 그대로일 때만 — 같은 빌링키를 다른 구독이 쥐고 있으면 409) · 실패 중(failing)이면 next_at = 지금도 같이
//  ② 옛 키: 자기 줄에서 뗀 뒤(①) 지금 그 키를 쥔 구독이 하나도 없을 때만 포트원에서 지움(dropLateKey 와 같은 꼴 — 같은 키를 다시 보냈으면 이 줄이 쥐고 있어 안 지움)
//     · 지우기가 안 돼도 바꾸기는 그대로(기록만)
//  ③ 실패 중이었으면 잠금을 먼저 풀고 renewOne 한 번(그 안에서 다시 조건부 잠금 — 예약 작업과 겹쳐도 결제는 한 번 · 잠금을 쥔 채 부르면 늘 건너뜀)
//     · given = 화면이 sub-key 에 보낸 결제하는 분(조회 답에 없을 때 그 한 번만 — 저장 안 함 · P7)
//  답 {ok, state: active|test|failed|pending, sub, order?(이번 회차를 마친 신청), message?} — sub-key 답과 같은 모양
async function swapKey(sub: any, key: string, hash: string, info: any, ch: any, given: unknown, now: number, c: any) {
  const label = cardLabelOf(info), channel = ch.type === 'LIVE' || ch.type === 'TEST' ? ch.type : '?';
  // 새 키의 채널이 구독(테스트·실결제)과 어긋남(전체 검토 고침 1): 붙이지 않고(아무도 안 쥐면 지움) 409 — 옛 키·구독은 그대로
  if (channel !== wantChannel(sub)) { console.error(SUB_MODE_LOG); await dropLateKey(sub, key, hash); throw fail(409, SUB_MODE_SWAP); }
  const failing = sub.state === 'failing';
  const old: any = await qs(db.from('bj_subs').select('billing_key,key_hash').eq('id', sub.id).maybeSingle());
  const up = await db.from('bj_subs').update({ billing_key: await sealText(key), key_hash: hash, key_gone: false, channel, card_label: label, ...(failing ? { next_at: now } : {}) })
    .eq('id', sub.id).eq('state', sub.state).eq('lock_at', now).select(SUB_COLS);
  if (up.error) { if (up.error.code === '23505') throw fail(409, SUB_KEY_USED); console.error('bj_subs', line(up.error.code, 10) || '?'); throw fail(503, BROKEN); }
  const s1 = up.data?.[0];
  if (!s1) { await dropLateKey(sub, key, hash); throw fail(409, SUB_ENDED); }   // 그새 끝남(잠금이 15분 넘게 걸림 등)
  if (old?.billing_key && old.key_hash && old.key_hash !== hash) {
    try {
      const held: any[] = await qs(db.from('bj_subs').select('id').eq('key_hash', old.key_hash).eq('key_gone', false).limit(1));
      // 지우지 못하면 기록에 구독 번호(비밀 아님 — 전체 검토 고침 4 · 보안 M-2: 운영자가 포트원 콘솔에서 찾아 지울 수 있게)
      if (!held.length && !(await portoneDeleteKey(await openText(old.billing_key)))) console.error('자동 갱신: 옛 카드 등록을 지우지 못했어요', sub.id);
    } catch (e) { console.error('자동 갱신: 옛 카드 등록 지우기', sub.id, e instanceof Fail ? e.status : errName(e)); }
  }
  const answer = async (state: string, order?: any, message?: string) => {
    const now2: any = await qs(db.from('bj_subs').select(SUB_COLS).eq('id', sub.id).maybeSingle());
    return { ok: true, state, sub: subOut(now2 || s1, c), ...(order ? { order: orderOut(order) } : {}), ...(message ? { message } : {}) };
  };
  if (!failing) return answer('active');
  await unlockSub(sub.id, now);
  let r = 'skipped';
  try { r = await renewOne(s1, now, c, given); } catch (e) { if (!(e instanceof Fail)) throw e; }   // 못 물음(503) — next_at 이 지금이라 예약 작업이 다시
  if (r === 'charged') {
    const done: any = ((await q(db.from('bj_orders').select('*').eq('sub', sub.id).eq('sub_cycle', (Number(s1.cycle) || 0) + 1).in('state', ['paid', 'test']).order('done', { ascending: true }).limit(1))) as any[])[0];
    return answer(done?.state === 'test' ? 'test' : 'active', done);
  }
  if (r === 'moved') return answer('active');
  if (r === 'skipped') return answer('pending', null, SUB_PAY_WAIT);   // 예약 작업이 먼저 잡았거나 결과를 아직 모름
  return answer('failed', null, SUB_SWAP_FAIL);
}

// ── 포트원 웹훅(v7 과제 6 — 설계안 6-4 · 계획 R3): POST /bakje-billing/portone-hook ──
// 회원 로그인 없이 열리는 길이라 서명이 맞기 전엔 신청·구독 표와 포트원을 하나도 부르지 않는다: 본문 크기(413) → 비밀 값(503) → 머리말·시각·서명(401) → 그다음에만 본문을 푼다.
//  (401 이면 denied — 종류만 기록 + 하루 한 번 운영자 알림: fp_hit 한 번과 알림 보내기만 · 전체 검토 고침 3)
//  서명(Standard Webhooks): 글 = `${webhook-id}.${webhook-timestamp}.${본문 그대로}` · HMAC-SHA256 · 열쇠 = 비밀 값(앞의 whsec_ 를 떼고 base64 를 풂)
//   · 비밀 값 둘(합침 고침 라운드 1 B): PORTONE_WEBHOOK_SECRET(실연동 LIVE)·PORTONE_WEBHOOK_SECRET_TEST(테스트 TEST) 중 있는 것으로 모두 계산 — 하나라도 맞으면 통과,
//     둘 다 없거나 모양이 다르면 503(전과 같음) · 맞은 열쇠 종류와 그 결제·카드 등록의 채널(LIVE·TEST)이 다르면 처리는 그대로 하고 기록 한 줄(hookKindCheck)
//   · webhook-signature 는 빈칸으로 나뉜 v1,<base64> 여럿 — 하나라도 같으면 됨(같은 길이 비교 · 포트원이 열쇠를 바꾸는 동안 둘이 옴)
//   · webhook-timestamp(초)가 지금과 5분 넘게 다르면 401(옛 웹훅 다시 보내기 막음)
//  본문은 type 과 data.paymentId·data.billingKey 만 믿는다 — 금액·상점·상태는 늘 포트원에 다시 물어 정한다. 같은 웹훅이 몇 번 와도 결과는 한 번(조건부 update · 한 번만 세기).
//  답: 처리했거나 할 것이 없으면 늘 200 {ok:true} · DB·포트원을 못 불러 처리하지 못했으면 503(포트원이 다시 보냄 — 늦은 결제를 잃지 않게)
//  서명·비밀 값·본문은 기록에 남기지 않는다(오류 때 type 과 상태 숫자만).
const HOOK_MAX = 4096, HOOK_SKEW = 5 * 60000;   // 본문 크기(handle 과 같은 값) · 시각 차이 5분
const HOOK_CANCEL = '↩️ 카드 결제가 취소됐어요 — 이용 기간은 그대로예요';
const HOOK_KEY_GONE = '⚠️ 등록 카드가 지워져 자동 갱신 멈춤';
const b64 = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(buf)));
// 웹훅 비밀 값 둘(종류 · 이름) — 이름만 기록에 남긴다(값은 안 남김)
const HOOK_SECRETS: [string, string][] = [['LIVE', 'PORTONE_WEBHOOK_SECRET'], ['TEST', 'PORTONE_WEBHOOK_SECRET_TEST']];
const hookKey = (s: string) => { try { const k = Uint8Array.from(atob(s.replace(/^whsec_/, '')), (ch) => ch.charCodeAt(0)); return k.length ? k : null; } catch { return null; } };
// 맞은 비밀 값 종류와 채널이 다를 때 기록 한 줄(처리는 이미 끝남 — 이 확인이 실패해도 답은 그대로). 처리하는 type 넷만 본다(모르는 type 은 DB 를 안 부름).
//  결제 번호·카드 등록 번호·비밀 값은 기록하지 않는다.
async function hookKindCheck(kind: string, type: string, data: any) {
  try {
    const t = (v: unknown) => (typeof v === 'string' ? v : '');
    let ch = '';
    if ((type === 'Transaction.Paid' || type === 'Transaction.Cancelled' || type === 'Transaction.PartialCancelled') && PAY_ID_RE.test(t(data.paymentId))) {
      const o: any = await q(db.from('bj_orders').select('pay_channel').eq('pay_id', t(data.paymentId)).eq('pay', 'card').maybeSingle());
      ch = String(o?.pay_channel || '');
    } else if (type === 'BillingKey.Deleted' && /^[!-~]+$/.test(line(t(data.billingKey), 200))) {
      const s: any[] = await qs(db.from('bj_subs').select('channel').eq('key_hash', await sha256hex(line(t(data.billingKey), 200))).limit(1));
      ch = String(s?.[0]?.channel || '');
    }
    if ((ch === 'LIVE' || ch === 'TEST') && ch !== kind) console.log(`portone 웹훅: ${kind === 'LIVE' ? '실연동' : '테스트'} 비밀 값으로 맞았는데 채널은 ${ch} — 그대로 처리했어요`, type);
  } catch { /* 기록만 — 답은 그대로 */ }
}
// 401 을 조용히 두지 않기(전체 검토 고침 3 — 보안 I-3 · DB I2): 값 없이 종류만 한 줄 + 운영자 알림은 하루 한 번(hit bj401:<길> — 밖에서 막 보내도 알림이 쏟아지지 않게).
//  서명·열쇠·본문 글자는 기록·알림에 넣지 않는다. 알림을 못 보내도(DB·알림 고장) 답은 그대로 401 {ok:false}.
//  웹훅 비밀 값이 틀렸거나(테스트 값·whsec_ 모양) cron 열쇠 줄이 어긋나면 안전망·자동 결제가 소리 없이 멈추던 것을 운영자가 알게.
const DENY_HEAD: Record<string, string> = { hook: '⚠️ 포트원 웹훅 서명이 맞지 않아요 — 비밀 값을 확인해 주세요', renew: '⚠️ 자동 결제 예약 작업 열쇠가 맞지 않아요' };
async function denied(route: 'hook' | 'renew', kind: string) {
  console.error(route === 'hook' ? 'portone 웹훅 401' : 'renew-run 401', kind);
  try {
    if (await hit('bj401:' + route, 86400, 1)) {
      const head = DENY_HEAD[route], body = `맞지 않은 곳: ${kind} · 오늘은 이 알림을 다시 보내지 않아요.`;
      await quiet(notifyOps(`${head}\n${body}`, head, body));
    }
  } catch { /* hit 가 기록 — 답은 그대로 */ }
  return json(401, { ok: false });
}
async function portoneHook(req: Request, now: number) {
  const body = new Uint8Array(await req.arrayBuffer());
  if (body.length > HOOK_MAX) return json(413, { ok: false });
  const keys: { kind: string; key: Uint8Array }[] = [];
  for (const [kind, name] of HOOK_SECRETS) {
    const secret = env(name);
    if (!secret) continue;
    const key = hookKey(secret);
    if (key) keys.push({ kind, key });
    else console.error(`portone 웹훅: 비밀 값 ${name} 모양이 달라요`);
  }
  if (!keys.length) { console.error('portone 웹훅: 비밀 값 PORTONE_WEBHOOK_SECRET·PORTONE_WEBHOOK_SECRET_TEST 가 둘 다 없거나 모양이 달라요'); return json(503, { ok: false }); }
  const id = req.headers.get('webhook-id') || '', ts = req.headers.get('webhook-timestamp') || '', sigs = req.headers.get('webhook-signature') || '';
  if (!id || !sigs || !/^[0-9]+$/.test(ts)) return denied('hook', '머리말');
  if (!(Math.abs(now - Number(ts) * 1000) <= HOOK_SKEW)) return denied('hook', '시각');
  const signed = cat(enc.encode(`${id}.${ts}.`), body);
  const wants: string[] = [];
  for (const k of keys) {
    const hmac = await crypto.subtle.importKey('raw', k.key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    wants.push(b64(await crypto.subtle.sign('HMAC', hmac, signed)));
  }
  let good = '';   // 맞은 열쇠 종류(LIVE·TEST)
  for (const part of sigs.split(' ')) {   // 맞는 것을 찾아도 끝까지 봄(어느 자리·어느 열쇠가 맞는지 시간으로 드러나지 않게)
    const i = part.indexOf(',');
    if (!(i > 0 && part.slice(0, i) === 'v1')) continue;
    for (let n = 0; n < wants.length; n++) if (sameText(part.slice(i + 1), wants[n]) && !good) good = keys[n].kind;
  }
  if (!good) return denied('hook', '서명');
  let b: any = null;
  try { b = JSON.parse(new TextDecoder().decode(body)); } catch { /* 모르는 모양 — 아무것도 안 함 */ }
  const type = isObj(b) && typeof b.type === 'string' ? b.type : '';
  const data = isObj(b) && isObj(b.data) ? b.data : {};
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  try {
    if (type === 'Transaction.Paid') await hookPaid(text(data.paymentId), now);
    else if (type === 'Transaction.Cancelled' || type === 'Transaction.PartialCancelled') await hookCancelled(text(data.paymentId), id);
    else if (type === 'BillingKey.Deleted') await hookKeyGone(text(data.billingKey));
  } catch (e) {
    if (!(e instanceof Fail)) throw e;
    console.error('portone 웹훅', type, e.status);
    return json(503, { ok: false });
  }
  await hookKindCheck(good, type, data);
  return json(200, { ok: true });
}
// Transaction.Paid: 그 결제 번호의 카드 신청을 finishCard(포트원 조회 답으로만 — 기다림이면 paid·test, 취소·거절한 신청이면 lateCard 환불 알림 한 번, 끝난 신청은 그대로)
//  · 자동 갱신 회차 신청이면 subPaid(끈·멈춘 구독은 회차만 — M2). 다음 결제일 기준(expectedEnd)은 renew-run 과 같은 셈(장부 Task 6 판정 ②·사전 점검 H2):
//    그 회원의 지금 기간을 먼저 읽고 신청을 다시 읽어 — 그때도 pending 이면 그 기간은 아직 안 늘어난 것(늘리기는 paid 로 바꾼 뒤에만) → quoteEnd(finishCard 전)
//    · 이미 paid·test 로 끝났거나 같은 회차 두 번째(twice)면 끝난 신청 기준 endAfter(subPaid 조건 cycle 이라 두 번 불려도 한 번)
//  자동 갱신 회차 신청은 구독 잠금(lock_at — renewOne·readyKeyed·sub-key 와 같은 조건부 잠금, 상태 조건 없음) 아래에서만 마친다(고침 라운드 1 Important 1):
//   다른 길이 신청을 paid 로 바꾼 뒤 기간을 늘리기 전에 웹훅이 끝난 신청으로 subPaid 하면 다음 결제일이 3일 일러지고(endAfter 는 아래 한계값),
//   웹훅이 마치는 사이 예약 작업이 돌아도 같음 — cycle 조건은 두 번 늘리기만 막고 틀린 다음 결제일이 먼저 이기는 것은 못 막음.
//   잠금이 잡혀 있으면(예약 결제·카드 등록·끄기 처리 중) 아무것도 하지 않고 503 — 포트원이 다시 보내고, 그때는 끝난 회차라 그대로 끝남.
//  카드 1회 신청(구독 아님)은 구독 잠금과 상관없이 바로 finishCard. 웹훅은 결제를 새로 하지 않는다(POST 없음).
async function hookPaid(payId: string, now: number) {
  if (!PAY_ID_RE.test(payId)) return;
  const o: any = await q(db.from('bj_orders').select('*').eq('pay_id', payId).eq('pay', 'card').maybeSingle());
  if (!o) return;
  if (!o.sub) { await finishCard(o, now); return; }
  const got: any[] = await qs(db.from('bj_subs').update({ lock_at: now }).eq('id', o.sub).or(`lock_at.is.null,lock_at.lt.${now - LOCK_STALE}`).select(SUB_COLS));
  const sub = got?.[0];
  if (!sub) {
    if (!(await qs(db.from('bj_subs').select('id').eq('id', o.sub).maybeSingle()))) { await finishCard(o, now); return; }   // 구독 줄이 없음
    console.log('portone 웹훅: 자동 갱신을 다른 일이 처리하는 중이라 다음에 다시 받아요');
    throw fail(503, BROKEN);
  }
  try {
    const before = await subNow(sub.member ?? null, sub.plan, sub.album ?? null);
    const cur: any = (await reread(o)) || o;
    if (cur.state === 'paid' || cur.state === 'test') { await subPaid(sub, cur, await endAfter(sub, cur, now), now); return; }
    if (cur.state !== 'pending') { await finishCard(cur, now); return; }   // 취소·거절한 회차 신청 → lateCard
    const expected = quoteEnd(sub.plan, Number(sub.months), before.ents, before.albumPaid, now);
    const r = await finishCard(cur, now);
    if (r.state === 'paid' || r.state === 'test') await subPaid(sub, r.order, expected, now);
    else if (r.state === 'twice') {
      const d: any = ((await q(db.from('bj_orders').select('*').eq('sub', sub.id).eq('sub_cycle', cur.sub_cycle).in('state', ['paid', 'test']).limit(1))) as any[])[0];
      if (d) await subPaid(sub, d, await endAfter(sub, d, now), now);
    }
  } finally { await unlockSub(sub.id, now); }
}
// Transaction.Cancelled·PartialCancelled: paid 카드 신청이고 포트원 조회도 취소(CANCELLED·PARTIAL_CANCELLED)면 운영자 알림 — 신청·금액 한 줄씩
//  · 같은 웹훅(webhook-id)은 하루 한 번만(bjwh: — 포트원 재시도) · 한 번만 세기는 조회로 취소를 본 뒤에(조회가 실패해 다시 오면 그때 알리게)
//  · 이용 기간·신청 상태는 그대로(되돌릴지는 운영자가 정함)
async function hookCancelled(payId: string, msgId: string) {
  if (!PAY_ID_RE.test(payId)) return;
  const o: any = await q(db.from('bj_orders').select('*').eq('pay_id', payId).eq('pay', 'card').eq('state', 'paid').maybeSingle());
  if (!o) return;
  const p = await portonePayment(payId);
  const st = p ? String(p.status || '') : '';
  if (st !== 'CANCELLED' && st !== 'PARTIAL_CANCELLED') return;
  if (!await hit('bjwh:' + msgId, 86400, 1)) return;
  const what = `${o.nick || '(닉네임 없음)'} · ${PLANS[o.plan].name} ${periodText(o)}${o.sub ? ` · ${o.sub_cycle}회차` : ''}`;
  const cut = isObj(p.amount) ? Number(p.amount.cancelled) : NaN;
  const money = `금액 ${won(Number(o.amount) || 0)}${Number.isFinite(cut) && cut > 0 ? ` · 취소 ${won(cut)}` : ''}`;
  await quiet(notifyOps(`${HOOK_CANCEL}\n신청 ${what}\n${money}`, '↩️ 카드 결제가 취소됐어요', `${what}\n${money}\n이용 기간은 그대로예요.`));
}
// BillingKey.Deleted: 그 빌링키를 쥔 구독(key_hash · key_gone false)이 있고 포트원 조회가 DELETED 면 key_gone true·잠근 빌링키·결제하는 분 비움(dropKey 와 같은 칸)
//  · 켜진(active·failing) 구독이고 회원이 있고 막히지 않았으면 stopped·까닭 'key'·next_at 없음 + 알림 "⚠️ 등록 카드가 지워져 자동 갱신 멈춤"(이용 기간은 원래 끝나는 날까지)
//  · 끈·멈춘·ready 구독, 막힘·탈퇴 회원의 켜진 구독은 칸만 맞추고 상태·알림 없음 — 우리가 지운 키의 웹훅(sub-cancel·첫 결제 실패는 상태를 먼저 바꾸고 지우지만,
//    예약 작업 ④ 는 막힘·탈퇴 회원의 켜진 구독을 상태 그대로 둔 채 지우고 나서 key_gone 을 씀 — 장부 Task 6 판정 ③) · 이미 맞춘 키는 포트원에도 다시 묻지 않음
async function hookKeyGone(key: string) {
  const k = line(key, 200);
  if (!k || !/^[!-~]+$/.test(k)) return;
  const held: any[] = await qs(db.from('bj_subs').select(SUB_COLS).eq('key_hash', await sha256hex(k)).eq('key_gone', false));
  if (!held.length) return;
  const info = await portoneBillingKey(k);
  if (!info || info.status !== 'DELETED') return;
  const gone = { key_gone: true, billing_key: null, customer: null };
  for (const s of held) {
    if (s.state === 'active' || s.state === 'failing') {
      const m: any = s.member ? await q(db.from('bj_members').select('state').eq('id', s.member).maybeSingle()) : null;
      if (m && m.state !== 'banned') {
        const stop: any[] = await qs(db.from('bj_subs').update({ ...gone, state: 'stopped', next_at: null, last_error: 'key' }).eq('id', s.id).eq('key_gone', false)
          .in('state', ['active', 'failing']).select('id'));
        if (stop?.[0]) { await subNotice(s, HOOK_KEY_GONE); continue; }
      }
    }
    await qs(db.from('bj_subs').update(gone).eq('id', s.id).eq('key_gone', false));
  }
}

async function handle(req: Request, now: number) {
  const raw = await req.text();
  if (raw.length > 4096) throw fail(413, '보낸 내용이 너무 커요.');
  let b: any; try { b = JSON.parse(raw); } catch { throw fail(400, '요청 모양이 올바르지 않아요.'); }
  if (!isObj(b) || typeof b.action !== 'string') throw fail(400, '요청 모양이 올바르지 않아요.');
  // 가격·카드 표시(변경-1123 1번 — 로그인 안 한 방문자도 상품·가격·위 띠를 본다). 계좌·내 신청·결제 키는 주지 않는다.
  if (b.action === 'prices') {
    const [c, cc]: any = await Promise.all([cfg(), cardCfg()]);
    return { ok: true, open: open(c), prices: c.prices, year: { munchkin: yearOf(c, 'munchkin'), album: yearOf(c, 'album'), bundle: yearOf(c, 'bundle') }, months: MONTHS,
      albumOpen: c.albumOpen, freeAlbum: now < PAID_FROM, munchkinFrom: ORDER_OPENED, munchkinPaidFrom: PAID_FROM, now, card: cardFor(cc, null) };
  }
  const me = await needMember(req, now);
  switch (b.action) {
    // 내 이용권 화면: 계좌·가격·지금 이용 기간·내 신청 · 가진 앨범(albums, v4)
    case 'info': {
      await recheckCards(me.id, now);   // 결제창을 닫아 버린 카드 신청 마무리(v6)
      const [c, cc, full, orders, amb, subs]: any = await Promise.all([cfg(), cardCfg(), entsFull(me.id),
        q(db.from('bj_orders').select('*').eq('member', me.id).order('created', { ascending: false }).limit(20)), isAmb(me.id),
        q(db.from('bj_subs').select(SUB_COLS).eq('member', me.id).order('created', { ascending: false }).limit(20))]);   // 내 자동 갱신(v7 — 비밀 칸 없이)
      const { albums } = full, owns = albums.map((a: any) => a.id);
      // 엠베서더(2026-11-28): 추가 결제 값은 내지 않으니 주지 않고, 이용권은 운영자처럼 그날까지로 보인다(실제 이용권 줄은 그대로 — 풀면 원래대로)
      const addons = amb ? {} : await addonsOf(c, me.id, full.ents, now);
      const ents = amb ? { ...full.ents, munchkin: Math.max(Number(full.ents.munchkin) || 0, ADMIN_UNTIL), album: Math.max(Number(full.ents.album) || 0, ADMIN_UNTIL) } : full.ents;
      // 입금 확인 전 임시 이용권(고침 라운드 1 D): 화면 한 줄용 끝(ms) · 없으면 null — ents 는 산 기간 그대로
      const tempUntil = amb || me.is_admin === true ? 0 : await tempPassOf(me.id, now);
      const giftAlbum = !owns.length && await giftAlbumUntil(me.id, now) > 0;   // 12/29: 앨범 없이 PRO 를 선물받은 분 — 화면이 돈 없이 만드는 칸을 연다(amb-album)
      return { ok: true, open: open(c), bank: open(c) ? { bank: c.bank, number: c.number, holder: c.holder } : null, prices: c.prices, year: { munchkin: yearOf(c, 'munchkin'), album: yearOf(c, 'album'), bundle: yearOf(c, 'bundle') }, months: MONTHS, addons, ents, owns, albums, orders: orders.map(orderOut), admin: me.is_admin === true, tempUntil: tempUntil > (Number(full.ents.munchkin) || 0) ? tempUntil : null,
        ambassador: amb === true,   // 먼치킨 엠베서더(2026-11-28) — 화면은 "엠베서더 · 무료"로 보이고, 앨범이 없으면 amb-album 칸을 연다
        // albumOpen: 새 추억앨범 신청을 받는지(아니면 베타 — 화면은 안내·미리 보기) · munchkinFrom: 먼치킨 이용권을 받기 시작하는 때(그 전엔 무료)
        // munchkinPaidFrom: 이용권이 있어야 먼치킨을 쓰는 때(그 전엔 무료 — v5)
        // card(v6): {show, canPay, mode, storeId, channelKey} — 카드 단추를 보일지 · 실제로 결제할 수 있는지 · now: 서버 시각(위 띠를 1/1 0시에 저절로 내리게)
        //  card.sub(v7): {show, canPay, channelKey, agreeVer} — 자동 갱신 단추(엠베서더면 show·canPay 거짓 — 합침 판정) · subs(v7): 내 자동 갱신(subOut — created 내림차순 20개)
        // freeAlbum(v22): 지금 누구나 추억앨범을 돈 없이 만들 수 있는가(무료 기간 — 12/31 23:59:59 까지 · amb-album)
        giftAlbum, albumOpen: c.albumOpen, freeAlbum: now < PAID_FROM, munchkinFrom: ORDER_OPENED, munchkinPaidFrom: PAID_FROM, now, card: { ...cardFor(cc, me), sub: amb ? { ...subFor(cc, me), show: false, canPay: false, channelKey: '' } : subFor(cc, me) }, subs: subs.map((s: any) => subOut(s, c)) };
    }
    // 먼치킨 이용권(v5): 로그인한 먼치킨 프로그램이 켤 때·방송마다 묻는다. 본인인증·신청 여부와 관계없이 답한다(가볍게 — 이용권·신청·자동 갱신 표만, 자동 갱신이 켜져 있으면 가격도).
    //  active = 지금 이용권 기간 안 · until = 끝나는 때(ms, 없으면 null) · kind = 마지막으로 확인된 먼치킨 신청이 먼치킨만이면 'munchkin', 추억앨범과 함께면 'bundle'
    //  waiting = 확인을 기다리는 먼치킨 신청 수 · sent = 그중 "입금했어요"를 누른 것이 있는가 · free = 아직 무료 기간 · now = 서버 시각(PC 시계가 틀렸을 때 앱이 맞춘다)
    //  renew(v7) = 켜진 자동 갱신(active·failing)이 있으면 {on: true, nextAt, amount(회차 금액), failing} · 없으면 null — 봇 화면 표시용(막을지 판단에는 안 씀)
    case 'munchkin-pass': {
      const [ents, paid, waiting, amb, live]: any = await Promise.all([entsOf(me.id),
        q(db.from('bj_orders').select('plan').eq('member', me.id).eq('state', 'paid').neq('pay', 'gift').in('plan', MUNCHKIN_PLANS).order('done', { ascending: false }).limit(1)),   // 선물은 kind 셈에서 뺌
        q(db.from('bj_orders').select('sent').eq('member', me.id).eq('state', 'pending').eq('pay', 'bank').in('plan', MUNCHKIN_PLANS).limit(5)),   // 확인을 기다리는 것은 계좌이체 신청만(v6)
        me.is_admin === true ? false : isAmb(me.id),
        q(db.from('bj_subs').select(SUB_COLS).eq('member', me.id).in('state', ['active', 'failing']).limit(1))]);
      const sub = live?.[0];
      const renew = sub ? { on: true, nextAt: sub.next_at == null ? null : Number(sub.next_at), amount: subCharge(sub, await cfg()), failing: sub.state === 'failing' } : null;
      // 운영자 계정(bj_members.is_admin — needMember 가 이미 읽음)은 늘 이용권이 있다고 답한다(2026-11-23 Ruling: PC 쪽 운영자 판정을 서버로 옮김).
      //  끝나는 때는 bakje 가 받는 가장 먼 날(2100-12-31)과 같은 날 — 이용권 줄(bj_entitlements)은 만들지 않는다
      //  먼치킨 엠베서더(2026-11-28)도 같다(kind bundle — 먼치킨 + 추억앨범 · ambassador true). 풀리면 다음 물음부터 이용권 줄대로.
      const real = me.is_admin === true || amb ? ADMIN_UNTIL : Number(ents.munchkin) || 0, plan = paid?.[0]?.plan;
      // 입금 확인 전 임시 이용권(고침 라운드 1 D): 산 기간이 그보다 짧을 때만 until 을 늘리고 temp·tempUntil 을 더함(옛 봇은 until·active 만 읽어도 됨)
      //  · 운영자·엠베서더는 그대로(묻지 않음) · 산 기간이 임시 끝보다 길면 temp 칸 없음(이미 쓰는 이용권이라 "임시"로 보이지 않게)
      const tempUntil = me.is_admin === true || amb ? 0 : await tempPassOf(me.id, now);
      const temp = tempUntil > real;
      const until = temp ? tempUntil : real;
      // 문구 조회가 실패해도 이용권 확인은 계속한다. 이전 앱·체험·유료 회원은 추가 조회하지 않는다.
      const freeChat = b.freeChat === true && now >= PAID_FROM && until <= now
        ? await readFreeChat().catch(() => null) : null;
      return { ok: true, active: until > now, until: until || null, kind: until ? (amb || (plan && plan !== 'munchkin') ? 'bundle' : 'munchkin') : null, ...(temp ? { temp: true, tempUntil } : {}),
        ...(freeChat ? { freeChat } : {}),
        // 엠베서더는 결제하지 않으니(차례가 오면 renew-run 이 끔) renew 를 싣지 않는다 — 봇 자동 갱신 띠가 "곧 결제"를 보이지 않게(고침 라운드 1 Minor 2)
        from: PAID_FROM, now, free: now < PAID_FROM, waiting: waiting.length, sent: waiting.some((o: any) => Boolean(o.sent)), renew: amb ? null : renew, ...(amb ? { ambassador: true } : {}) };
    }
    // 새 추억앨범 주소 이름 확인(쓰는 대로 바로) → {label, host, free, reason?}
    case 'album-name': {
      if (!await hit('bjan:' + me.id, 3600, 300)) throw fail(429, '너무 자주 확인했어요. 조금 뒤에 다시 해 주세요.');
      const n = labelOf(b.label);
      if (n.reason) return { ok: true, label: n.label, host: n.host, free: false, reason: n.reason };
      const taken = await hostTaken(n.host, me.id);
      return { ok: true, label: n.label, host: n.host, free: !taken, ...(taken ? { reason: taken } : {}) };
    }
    // 엠베서더 앨범 만들기(2026-11-28): 엠베서더이고 가진 추억앨범이 없으면 주소 이름(album-name 과 같은 검사)·앨범 이름(선택)으로 돈 없이 바로 만든다 → {album}
    //  결제 끝나는 날 = 무료 기간 끝(FREE_END) — 엠베서더인 동안은 지나도 쓰고, 풀리면 그날대로(1/1 뒤면 보기만 — 연장하면 다시 씀).
    //  두 번 눌러 앨범이 둘 생기지 않게: 검사를 다 통과한 뒤 10초에 한 번(fp_hit) + 만들기 직전 가진 앨범 다시 확인. 기다리는 새 앨범 신청이 있으면 409(newAlbumOf).
    //  v22(2026-12-09): 무료 기간(PAID_FROM 전)에는 엠베서더가 아니어도 누구나(위 FREE_ALBUM_NOTE) — 1/1 0시부터는 다시 엠베서더만.
    case 'amb-album': {
      const amb = await isAmb(me.id);
      const gifted = await giftAlbumUntil(me.id, now);   // 12/29: PRO 를 선물받은 분은 1/1 뒤에도 · 앨범 끝 = 선물 이용권 끝(12월에 만들어도)
      if (!amb && !gifted && !(now < PAID_FROM)) throw fail(403, FREE_ALBUM_OVER);
      if (!amb && !(await cfg()).albumOpen) throw fail(403, ALBUM_BETA);   // 운영자가 새 앨범 신청을 껐으면(albumOpen false) 무료 길도 닫힘(검토 M1)
      if ((await ownsOf(me.id)).length) throw fail(400, '이미 추억앨범이 있어요. 내 정보에서 볼 수 있어요.');
      const want = await ambAlbumWant(b, me, now);   // 결제 없는 자동 갱신 첫 회차 새 앨범 신청은 정리하고 연다(고침 라운드 1)
      if (!await hit('bjamb:' + me.id, 10, 1)) throw fail(429, '방금 앨범 만들기를 눌렀어요. 10초 뒤에 다시 해 주세요.');
      if ((await ownsOf(me.id)).length) throw fail(400, '이미 추억앨범이 있어요. 내 정보에서 볼 수 있어요.');
      let id = '';
      try { id = await makeAlbum({ id: null, member: me.id, want_host: want.host, want_name: want.name }, now, { note: amb ? '먼치킨 엠베서더' : gifted ? GIFT_ALBUM_NOTE : FREE_ALBUM_NOTE, paidUntil: Math.max(FREE_END, gifted) }); }
      catch (e) { if (e instanceof Fail && e.status === 409) throw fail(409, '이미 쓰이고 있는 주소예요. 다른 이름을 골라 주세요.'); throw e; }
      return { ok: true, album: (await albumsOf([id]))[0] || null };
    }
    case 'order': {
      const c = await cfg();
      const { row } = await buildOrder(b, me, now, c, 'bank', false);
      return { ok: true, order: orderOut(row), bank: { bank: c.bank, number: c.number, holder: c.holder } };
    }
    // 카드 결제 시작(v6): order 와 같은 검사·같은 금액으로 카드 신청을 만들고(같은 내용이 있으면 그것) 결제창에 넘길 값을 준다
    case 'card-start': {
      const [c, cc]: any = await Promise.all([cfg(), cardCfg()]);
      const card = cardFor(cc, me);
      if (!card.canPay) throw fail(403, '카드 결제는 KG이니시스 심사가 끝나면 열려요. 지금은 계좌이체로 결제할 수 있어요.');
      // 테스트 모드(mode test)에서 만든 카드 신청은 test_only — 어떤 결제가 와도 이용권 없음
      const { row } = await buildOrder(b, me, now, c, 'card', card.mode === 'test');
      return { ok: true, order: orderOut(row), pay: payOf(row, card, await returnBase(b.returnUrl)) };
    }
    // 카드 결제 마치기(v6): 서버가 포트원에 직접 물어 확인 → {state: paid | test | pending | failed, order, message?}
    //  자동 갱신 회차 신청(sub 있음 — v7)은 서버만 마친다 → 찾을 수 없음(404)
    case 'card-done': {
      if (!await hit('bjcd:' + me.id, 3600, 300)) throw fail(429, '너무 자주 확인했어요. 조금 뒤에 다시 해 주세요.');
      const o: any = await q(db.from('bj_orders').select('*').eq('id', String(b.id || '')).eq('member', me.id).eq('pay', 'card').is('sub', null).maybeSingle());
      if (!o) throw fail(404, '신청을 찾을 수 없어요.');
      const r = await finishCard(o, now);
      return { ok: true, state: r.state, order: orderOut(r.order), ...(r.message ? { message: r.message } : {}) };
    }
    // "입금했어요" — 운영자에게 알림. 현금영수증(v7): receipt {kind, number} 를 함께 보내면 저장(선택 — 없으면 전과 같음, 번호가 틀리면 400 이고 아무것도 안 바뀜)
    //  sent 는 처음 한 번만 찍는다(고침 라운드 2 — 검토 8 Important 1): 이미 보낸 신청이면 아무것도 안 바꾸고 그대로 ok(운영자 알림도 다시 안 감 · 현금영수증도 처음 것 그대로)
    //   — 임시 이용권(tempPassOf)이 "가장 이른 sent + 48시간"이라, 다시 보낼 때마다 sent 를 새로 찍으면 계속 늘어났다
    case 'sent': {
      const receipt = receiptOf(b.receipt);
      const set = receipt ? { sent: now, receipt_kind: receipt.kind, receipt_no: receipt.number } : { sent: now };
      // q() 는 DB 오류를 통째로 console 에 적는다 — 번호가 기록에 남지 않게 여기서는 오류 번호만 적는다
      const { data: r, error } = await db.from('bj_orders').update(set).eq('id', String(b.id || '')).eq('member', me.id).eq('state', 'pending').eq('pay', 'bank').is('sent', null).select('*');   // 카드 신청은 받지 않는다(v6)
      if (error) { console.error('입금했어요', error.code || ''); throw fail(503, BROKEN); }
      const o = r?.[0];
      if (!o) {
        const had: any = await q(db.from('bj_orders').select('*').eq('id', String(b.id || '')).eq('member', me.id).eq('state', 'pending').eq('pay', 'bank').not('sent', 'is', null).maybeSingle());
        if (had) return { ok: true, order: orderOut(had) };   // 이미 보냄 — 그대로
        throw fail(404, '신청을 찾을 수 없어요.');
      }
      const fresh = o.want_host ? `\n📚 새 추억앨범 · ${o.want_label}.먼치킨.com` : '';
      const slip = receiptNote(o);
      await notifyOps(`💸 입금했어요\n${o.nick || '(닉네임 없음)'} · ${PLANS[o.plan].name} ${periodText(o)}${fresh}\n금액 ${won(o.amount)} · 입금자명 ${o.payer}${slip}\n운영자 앱에서 확인해 주세요.`,
        `💸 ${won(o.amount)} 입금했어요`, `${o.payer} · ${PLANS[o.plan].name} ${periodText(o)}${fresh}${slip}\n토스뱅크에서 들어왔는지 보고 확인해 주세요.`);
      return { ok: true, order: orderOut(o) };
    }
    case 'cancel': {
      // 카드 신청(v6): 먼저 포트원에 물어 결제가 끝나 있으면 취소하지 않고 마친다(결제했는데 취소돼 버리는 일 막기). 못 물으면 취소하지 않는다(503).
      //  자동 갱신 회차 신청(sub 있음 — v7)은 회원이 취소하지 않는다(자동 갱신 끄기로) → 찾을 수 없음(404)
      const mine: any = await q(db.from('bj_orders').select('*').eq('id', String(b.id || '')).eq('member', me.id).eq('state', 'pending').is('sub', null).maybeSingle());
      if (mine?.pay === 'card') {
        const p = await portonePayment(mine.pay_id);
        if (p && String(p.status || '') === 'PAID') {
          const done = await finishCard(mine, now, p);
          // 금액·통화·상점·결제 번호가 달라 이용권을 못 준 결제(failed): 신청은 취소로(돈은 운영자가 환불 — 알림은 이미 감)
          if (done.state !== 'failed') return { ok: true, finished: true, state: done.state, order: orderOut(done.order),
            message: done.message || (done.state === 'paid' ? '결제가 이미 끝나 있어서 취소하지 않았어요. 이용 기간이 생겼어요.' : '테스트 결제가 이미 끝나 있어서 취소하지 않았어요.') };
        }
      }
      const r: any = await q(db.from('bj_orders').update({ state: 'canceled', done: now }).eq('id', String(b.id || '')).eq('member', me.id).eq('state', 'pending').is('sub', null).select('*'));
      if (!r?.[0]) throw fail(404, '취소할 신청을 찾을 수 없어요.');
      return { ok: true, order: orderOut(r[0]) };
    }
    // 무무는 두 앱 공통 글만 읽는다. 봇과 같은 회원별 행을 사용해 수신·확인을 공유한다.
    case 'op-msg-studio': {
      const rows: any[] = await q(db.from('bj_op_messages').select('id,body,created,seen,delivered')
        .eq('member', me.id).like('batch', 's%').gte('created', now - MSG_KEEP).order('created', {ascending:false}).limit(50));
      const ids = rows.filter(r => r.delivered == null).map(r => r.id);
      if (ids.length) await q(db.from('bj_op_messages').update({delivered:now}).eq('member', me.id).in('id',ids).is('delivered',null));
      return {ok:true, msgs:rows.map(r => ({id:Number(r.id), body:r.body, at:Number(r.created), seen:r.seen == null ? null : Number(r.seen)}))};
    }
    // 운영자 메시지 [확인했어요](v17 — 봇이 계정 세션으로): {id} → {seen}. 남의 메시지·없는 번호·지운 메시지는 404.
    //  seen 은 비어 있을 때만 채운다(조건부 update 한 번) — 그것을 채운 요청만 운영자에게 푸시(두 번 눌러도·동시에 와도 알림은 한 번).
    //  전체 메시지(batch 있음, v18)는 seen 만 적고 푸시는 보내지 않는다(수십 명이 확인할 때마다 알림이 오면 시끄러움 — 운영자 앱 목록에서 본다).
    case 'op-msg-seen': {
      const id = msgId(b.id);
      if (!Number.isSafeInteger(id) || id <= 0) throw fail(404, MSG_NONE);
      const m: any = await q(db.from('bj_op_messages').select('*').eq('id', id).eq('member', me.id).maybeSingle());
      if (!m) throw fail(404, MSG_NONE);
      if (m.seen != null) return { ok: true, seen: Number(m.seen) };
      const r: any = await q(db.from('bj_op_messages').update({ seen: now }).eq('id', id).eq('member', me.id).is('seen', null).select('seen'));
      if (!r?.[0]) {   // 그 사이 다른 요청이 먼저 적었거나 운영자가 지움
        const again: any = await q(db.from('bj_op_messages').select('seen').eq('id', id).eq('member', me.id).maybeSingle());
        if (!again) throw fail(404, MSG_NONE);
        return { ok: true, seen: again.seen == null ? now : Number(again.seen) };
      }
      if (typeof m.batch === 'string' && m.batch) return { ok: true, seen: now };
      const name = (await namesOf([me.id]).catch(() => new Map<string, string>())).get(me.id) || 'DJ';
      // 앞 40자는 글자 덩어리(grapheme)로 센다 — 가족·깃발·피부색 이모지가 반으로 잘리지 않게(검토 4)
      const flat = String(m.body || '').replace(/\s+/g, ' ').trim();
      const parts = typeof Intl?.Segmenter === 'function' ? [...new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(flat)].map((x) => x.segment) : [...flat];
      const head = parts.slice(0, 40).join('') + (parts.length > 40 ? '…' : '');
      await quiet(pushTo(null, { title: '✅ 메시지 확인', body: `${name}님이 확인했어요 — ${head}`, url: '/ops/#msgs' }));
      return { ok: true, seen: now };
    }
    // 자동 갱신 값 보기(v7): {plan, months, album?, newAlbum?, start: pay|key} → {amount, nextAt, end, soon} — 동의 글의 금액·날짜(서버 값). 아무것도 바꾸지 않는다.
    case 'sub-quote': {
      if (!await hit('bjsq:' + me.id, 3600, 300)) throw fail(429, '너무 자주 확인했어요. 조금 뒤에 다시 해 주세요.');   // album-name 과 같은 값
      const pick = await subPick(b, me, now, await cfg());
      if (pick.none) throw fail(400, SUB_NO_PERIOD);
      return { ok: true, amount: pick.amount, nextAt: pick.nextAt, end: pick.end, soon: pick.soon, ...(pick.start === 'pay' ? { from: pick.from } : {}) };
    }
    // 자동 갱신 켜기 시작(v7 — 설계안 3-1·3-2): 동의 확인 → bj_subs(ready)를 먼저 넣고(사전 점검 M4) → 결제와 함께(pay)면 첫 회차 신청(buildOrder 그대로) → 카드 등록 창 값(issue)
    //  앞서 켜다 만 ready: 카드 등록 전이면 정리(canceled + 첫 신청 dropCard) · 카드 등록을 받았거나 처리 중(잠금)이면 409(첫 결제 확인 중)
    case 'sub-start': {
      const [c, cc, amb]: any = await Promise.all([cfg(), cardCfg(), isAmb(me.id)]);
      if (amb) throw fail(400, SUB_AMB);   // 엠베서더(합침 판정): 결제·카드 등록 없이 거절 — 구독 줄·신청을 만들지 않음
      if (!subFor(cc, me).canPay) throw fail(403, CARD_CLOSED);
      if (b.agree !== true) throw fail(400, '정기결제 안내를 읽고 동의해 주세요.');
      // 동의 글 판(전체 검토 고침 8 — 코드 I1): 화면은 자기 JS 에 박힌 판(SUB_AGREE_VER 상수)을 보낸다 — 다르면 지금 글 · 없으면(옛 화면) 새로 고치게
      if (typeof b.agreeVer !== 'string' || !b.agreeVer) throw fail(409, '화면을 새로 고친 뒤 다시 해 주세요.');
      if (b.agreeVer !== SUB_AGREE_VER) throw fail(409, '안내 글이 바뀌었어요. 다시 읽고 켜 주세요.');
      const pick = await subPick(b, me, now, c);
      const on: any[] = await q(db.from('bj_subs').select('id').eq('member', me.id).in('state', ['active', 'failing']).limit(1));
      if (on.length) throw fail(409, SUB_ON);
      if (!await hit('bjsb:' + me.id, 3600, 10)) throw fail(429, '정기결제를 너무 자주 시작했어요. 조금 뒤에 다시 해 주세요.');
      if (pick.none) throw fail(400, SUB_NO_PERIOD);
      const back = await returnBase(b.returnUrl);
      const stale = now - LOCK_STALE;
      const olds: any[] = await q(db.from('bj_subs').select(SUB_COLS).eq('member', me.id).eq('state', 'ready'));
      for (const old of olds) {
        if (old.key_gone === false || (old.lock_at != null && Number(old.lock_at) >= stale)) throw fail(409, SUB_CHECKING);
        const gone: any[] = await qs(db.from('bj_subs').update({ state: 'canceled', canceled: now, next_at: null }).eq('id', old.id).eq('state', 'ready').eq('key_gone', true)
          .or(`lock_at.is.null,lock_at.lt.${stale}`).select('id'));
        if (!gone?.[0]) throw fail(409, SUB_CHECKING);
        const firsts: any[] = await q(db.from('bj_orders').select('*').eq('sub', old.id).eq('state', 'pending'));
        for (const o of firsts) await dropCard(o, now);
      }
      // 테스트 모드(mode test)에서 켠 자동 갱신은 test_only — 회차마다 테스트(이용권 없음)
      //  새 구독은 이 요청이 끝날 때까지 잠가 둔다(lock_at) — 동시에 온 다른 탭의 sub-start 가 만드는 중인 구독을 "앞 ready" 로 정리하지 않게(그쪽은 409)
      const testOnly = cc.mode === 'test';
      const id = 's' + rid(11), issueId = 'mk-i' + rid(11);
      const ins = await db.from('bj_subs').insert({ id, member: me.id, plan: pick.plan, months: pick.months, amount: pick.amount, album: pick.album, state: 'ready',
        issue_id: issueId, test_only: testOnly, agreed_at: now, agreed_ver: SUB_AGREE_VER, created: now, lock_at: now }).select(SUB_COLS);
      if (ins.error) { if (ins.error.code === '23505') throw fail(409, SUB_CHECKING); console.error('bj_subs', line(ins.error.code, 10) || '?'); throw fail(503, BROKEN); }
      const sub = ins.data[0];
      let order: any = null;
      try {
        if (pick.start === 'pay') {
          try { order = (await buildOrder(b, me, now, c, 'card', testOnly, { sub: id, subCycle: 1 })).row; }
          catch (e) {
            try { await qs(db.from('bj_subs').update({ state: 'canceled', canceled: now }).eq('id', id).eq('state', 'ready')); } catch { /* 기록은 qs 가 남김 — 하루 뒤 정리 */ }
            throw e;
          }
          // 그새(잠금이 15분 넘게 걸림 등) 이 구독이 정리됐으면 방금 만든 신청도 정리
          const still: any = await q(db.from('bj_subs').select('state').eq('id', id).maybeSingle());
          if (still?.state !== 'ready') { await dropCard(order, now); throw fail(409, SUB_CHECKING); }
        }
      } finally {
        try { await qs(db.from('bj_subs').update({ lock_at: null }).eq('id', id).eq('lock_at', now)); } catch { /* 기록은 qs 가 남김 — 잠금은 15분 뒤 저절로 풀림 */ }
      }
      return { ok: true, sub: subOut(sub, c), order: order ? orderOut(order) : null, issue: subIssue(cc, { id, plan: pick.plan, months: pick.months }, issueId, pick.amount, back, me.id) };
    }
    // 카드 등록 뒤(v7 — 설계안 3-1 ①~④·6-3): {id, billingKey, customer?} → {state: active|test|failed|pending, sub, order?, message?}
    //  구독을 조건부 잠금(비었거나 15분 지남)으로 잡고 처리 · 끝에 풂. 빌링키는 ASCII 한 줄만 받고 답·기록에 내지 않는다.
    //  켜진 구독(active·failing)이면 카드 바꾸기(과제 5 — sub-card 다음): 새 키 저장 · 옛 키 지움 · 실패 중이었으면 그 자리에서 한 번 결제
    case 'sub-key': {
      if (!await hit('bjsk:' + me.id, 3600, 10)) throw fail(429, '너무 자주 했어요. 조금 뒤에 다시 해 주세요.');
      const key = line(b.billingKey, 200);
      if (!key || !/^[!-~]+$/.test(key)) throw fail(400, SUB_KEY_BAD);
      const id = String(b.id || '');
      const mine: any = await q(db.from('bj_subs').select('id').eq('id', id).eq('member', me.id).maybeSingle());
      if (!mine) throw fail(404, SUB_NOT_FOUND);
      const locked: any[] = await qs(db.from('bj_subs').update({ lock_at: now }).eq('id', id).eq('member', me.id).or(`lock_at.is.null,lock_at.lt.${now - LOCK_STALE}`).select(SUB_COLS));
      if (!locked?.[0]) throw fail(409, '처리하고 있어요. 잠시 뒤 다시 해 주세요.');
      try { return await useKey(locked[0], key, b.customer, me, now); }
      finally {
        try { await qs(db.from('bj_subs').update({ lock_at: null }).eq('id', id).eq('lock_at', now)); } catch { /* 기록은 qs 가 남김 — 잠금은 15분 뒤 저절로 풀림 */ }
      }
    }
    // 자동 갱신 끄기(v7 과제 5 — 설계안 3-4, 켜는 곳과 같은 화면·확인 한 번): {id} → {ok, sub} · 결제 중(잠금)이면 409(1분 뒤 다시) · 남은 기간 그대로
    case 'sub-cancel': {
      const c = await cfg();
      return { ok: true, sub: subOut(await cancelSub(String(b.id || ''), me.id, now), c) };
    }
    // 카드 바꾸기 시작(v7 과제 5 — 설계안 3-5): {id, returnUrl?} → {ok, sub, issue}(sub-start 와 같은 모양 · 새 issueId · displayAmount = 회차 금액 subCharge) → 다음은 sub-key(교체 길)
    //  켜진 구독(active·failing)만 · 1시간 10번(bjsc: — sub-start·sub-key 와 같은 값)
    case 'sub-card': {
      if (!await hit('bjsc:' + me.id, 3600, 10)) throw fail(429, '너무 자주 했어요. 조금 뒤에 다시 해 주세요.');
      if (await isAmb(me.id)) throw fail(400, SUB_AMB);   // 엠베서더(합침 판정): 새 카드 등록 없음 — 켜 둔 것은 [끄기] 로(예약 작업도 결제 없이 끔)
      const id = String(b.id || '');
      const cur: any = await qs(db.from('bj_subs').select(SUB_COLS).eq('id', id).eq('member', me.id).maybeSingle());
      if (!cur) throw fail(404, SUB_NOT_FOUND);
      if (cur.state === 'ready') throw fail(409, SUB_CHECKING);
      if (cur.state !== 'active' && cur.state !== 'failing') throw fail(409, SUB_ENDED);
      const [c, cc, back]: any = await Promise.all([cfg(), cardCfg(), returnBase(b.returnUrl)]);
      const issueId = 'mk-i' + rid(11);
      const up: any[] = await qs(db.from('bj_subs').update({ issue_id: issueId }).eq('id', id).eq('member', me.id).in('state', ['active', 'failing']).select(SUB_COLS));
      const sub = up?.[0];
      if (!sub) throw fail(409, SUB_ENDED);
      return { ok: true, sub: subOut(sub, c), issue: subIssue(cc, { id, plan: sub.plan, months: Number(sub.months) }, issueId, subCharge(sub, c), back, me.id) };
    }
  }
  // ── 운영자 ──
  if (me.is_admin !== true) throw fail(403, '운영자만 할 수 있어요.');
  switch (b.action) {
    case 'ops-free-chat':
      return { ok: true, freeChat: await readFreeChat(), defaults: defaultFreeChat };
    case 'ops-free-chat-save': {
      const value = freeChatLines(b.freeChat);
      await q(db.from('bj_settings').upsert({ key: 'free_chat', value, updated: now }, { onConflict: 'key' }));
      return { ok: true, freeChat: value };
    }
    case 'ops-orders': {
      const [waiting, recent, odd, c]: any = await Promise.all([
        q(db.from('bj_orders').select('*').eq('state', 'pending').eq('pay', 'bank').order('created', { ascending: true }).limit(200)),   // 카드 신청은 확인할 것이 없어 빠진다(v6)
        q(db.from('bj_orders').select('*').neq('state', 'pending').order('done', { ascending: false }).limit(30)),
        // 돈이 들어왔는데 이용권을 못 준 기다림 카드 신청(금액이 다름 — 고침 3): 지난 신청 맨 위에(환불 확인용)
        q(db.from('bj_orders').select('*').eq('state', 'pending').eq('pay', 'card').not('pay_at', 'is', null).order('created', { ascending: false }).limit(30)),
        cfg()]);
      return { ok: true, waiting: waiting.map(opsOut), recent: [...odd, ...recent].map(opsOut), billing: c };   // 운영자 목록만 현금영수증 번호 전체(v7)
    }
    // 회원 목록(2026-11-28 운영자 앱 "회원" 탭): 닉네임·가입 방법·가입한 때·최근·쓰는 프로그램·앨범 수·이용권·엠베서더(memberOut — 비밀 값은 안 나감)
    case 'ops-members': {
      const [ms, devs, owns, ents, ambs]: any = await Promise.all([
        q(db.from('bj_members').select(MEMBER_COLS).order('created', { ascending: false }).limit(2000)),
        q(db.from('bj_member_devices').select('member,program,device,seen,web_spoon_nick,web_spoon_tag').limit(10000)),
        q(db.from('bj_album_owners').select('member').limit(10000)),
        q(db.from('bj_entitlements').select('member,product,until').limit(10000)),
        q(db.from('bj_ambassadors').select('member,since,note').limit(2000))]);
      const spoonOf = await spoonMap(devs);
      const gifts: any[] = await q(db.from('bj_orders').select('member').eq('pay', 'gift').eq('state', 'paid').limit(10000));
      return { ok: true, members: ms.map((m: any) => ({ ...memberOut(m, devs, owns, ents, ambs, spoonOf), ...giftCount(gifts, m.id) })) };
    }
    // 엠베서더 주기·풀기(2026-11-28): {member, on: true|false, note?} — on 이면 줄을 넣고(이미 있으면 처음 준 때 그대로), false 면 지운다 → {member: 회원 탭 한 줄}
    //  v19(11/29 사용자 "엠베서더 줄 때 앨범도 같이 열어줘"): on + album {label, name?} 이면 앨범도 같이 — amb-album 과 같은 앨범(메모 '먼치킨 엠베서더' · 결제 끝나는 날 FREE_END · 주인·DJ·봇 잇기).
      //  이미 앨범이 있는 회원이면 album 은 넘긴다(새로 안 만듦). 주소 검사(newAlbumOf — 이름·쓰는 주소·기다리는 새 앨범 신청)는 엠베서더 줄을 넣기 전에 해서, 주소가 안 되면 아무것도 안 바뀐다.
      //  이름을 비우면 '<먼치킨 닉네임 또는 주소 이름> 추억앨범'. 검사 뒤 만들기가 실패하면 엠베서더는 준 채로 {albumError} 를 함께 돌려준다(운영자가 다른 주소로 다시 — 이미 엠베서더라 또 주기만 하면 됨).
      //  → {member, album?: 만든 앨범(albumsOf 모양), albumError?}
    case 'ops-amb': {
      const id = typeof b.member === 'string' ? b.member : '';
      if (typeof b.on !== 'boolean') throw fail(400, '주기·풀기를 골라 주세요.');
      const who: any = id ? await q(db.from('bj_members').select('id,nickname').eq('id', id).maybeSingle()) : null;
      if (!who) throw fail(404, '회원을 찾을 수 없어요.');
      let want: any = null;
      if (b.on && b.album != null && !(await ownsOf(id)).length) {
        if (!isObj(b.album)) throw fail(400, '새 추억앨범의 주소 이름을 정해 주세요.');
        const label = labelOf(b.album.label).label;
        want = await ambAlbumWant({ label: b.album.label, name: line(b.album.name, 200) || `${who.nickname || label} 추억앨범` }, who, now);   // amb-album 과 같게(고침 라운드 1)
        // 같은 회원에게 거의 동시에 두 번(다른 주소) 보내 앨범이 둘 생기지 않게 — amb-album 과 같은 10초 한도(같은 열쇠)
        if (!await hit('bjamb:' + id, 10, 1)) throw fail(429, '방금 앨범 만들기를 눌렀어요. 10초 뒤에 다시 해 주세요.');
      }
      if (b.on) await q(db.from('bj_ambassadors').upsert({ member: id, since: now, note: line(b.note, 100), by_member: me.id }, { onConflict: 'member', ignoreDuplicates: true }));
      else await q(db.from('bj_ambassadors').delete().eq('member', id));
      let album: any = null, albumError = '';
      if (want) {
        try {
          if ((await ownsOf(id)).length) throw fail(400, '이미 추억앨범이 있어요.');
          const aid = await makeAlbum({ id: null, member: id, want_host: want.host, want_name: want.name }, now, { note: '먼치킨 엠베서더', paidUntil: FREE_END });
          album = (await albumsOf([aid]))[0] || null;
        } catch (e) {
          if (!(e instanceof Fail)) console.error(e);
          albumError = e instanceof Fail ? (e.status === 409 ? '이미 쓰이고 있는 주소예요. 다른 이름을 골라 주세요.' : e.message) : BROKEN;
        }
      }
      return { ok: true, member: await memberRow(id), ...(album ? { album } : {}), ...(albumError ? { albumError } : {}) };
    }
    // 이용권 선물(합침 고침 라운드 1 — 1/1 미리 해 보기 ③ #3, 시즌 2 1등 등): {member, months: 1 | 2 | 12 또는 days: 7, note?, key} → {order, plan, until, albumUntil?, member, again?}
    //  v28: 산 요금제 그대로(giftPlanOf — 위 머리말 ⑧) · 돈 없이(amount 0 · pay 'gift') · 신청 줄을 바로 paid 로 넣고 grantOrder 로 늘림(1/1 전이면 1/1 부터 셈 — 계좌이체 확인과 같은 셈)
    //  · key(화면이 창을 열 때 만든 11자 — 성공할 때까지 같은 값)로 신청 번호 'o'+key → 두 번 눌러도·답이 끊겨 다시 보내도 선물은 한 번(again true · 늘리지 않음)
    //  · granted 를 조건부로 채운 요청만 늘림(동시에 두 번 와도 한 번) — 늘리다 실패하면 granted 를 비우고 503(같은 key 로 다시 누르면 그때 늘림)
    //  · 막힌 계정·탈퇴(회원 없음) → 400 · 확인할 것(pay bank)·현금영수증·카드 확인·예약 작업 다시 늘리기(pay card)에 안 섞임 · 메모는 운영자 답(opsOut)에만
    //  tier('plus' | 'pro' — 12/28): 운영자가 고른 등급(giftPlanOf). 다른 값이면 400 · 없으면 산 요금제 그대로(옛 화면)
    // 선물 창이 처음 골라 둘 등급: {member} → {plan} (산 요금제 — 아무것도 바꾸지 않음)
    case 'ops-gift-plan': {
      const id = typeof b.member === 'string' ? b.member : '';
      const who: any = id ? await q(db.from('bj_members').select('id').eq('id', id).maybeSingle()) : null;
      if (!who) throw fail(400, '회원을 찾을 수 없어요(탈퇴했을 수 있어요).');
      return { ok: true, plan: (await giftPlanOf(id)).plan };
    }
    case 'ops-gift': {
      const id = typeof b.member === 'string' ? b.member : '';
      // v27(12/13 친구 초대 이벤트 — 지원 님 "선물에 7일 2개월 을 더하는 서버고침도 해"): 개월 1·2·12 또는 days 7.
      //  7일은 개월로 못 적어 신청 줄을 "추가"처럼 months 0 + until_to(끝나는 때)로 넣는다 — 화면들은 "YYYY-MM-DD까지"로 보여 주고, grantOrder 는 max(남은 끝, until_to).
      const byDays = b.days != null, days = byDays && typeof b.days === 'number' ? b.days : 0;   // 숫자 7 만(검토 낮음 B)
      const months = byDays ? 0 : Number(b.months);
      if (byDays ? (days !== 7 || b.months != null) : (months !== 1 && months !== 2 && months !== 12)) throw fail(400, '기간을 골라 주세요.');   // 날 수와 개월을 같이 보내면 거절(검토 낮음 A)
      if (b.tier !== undefined && b.tier !== 'plus' && b.tier !== 'pro') throw fail(400, 'PLUS와 PRO 중에서 골라 주세요.');
      const key = typeof b.key === 'string' && /^[a-z0-9]{11}$/.test(b.key) ? b.key : '';
      if (!key) throw fail(400, '선물 번호가 올바르지 않아요. 창을 닫고 다시 해 주세요.');
      const who: any = id ? await q(db.from('bj_members').select('id,nickname,state').eq('id', id).maybeSingle()) : null;
      if (!who) throw fail(400, '회원을 찾을 수 없어요(탈퇴했을 수 있어요).');
      if (who.state === 'banned') throw fail(400, '이용이 막힌 계정에는 선물할 수 없어요.');
      const oid = 'o' + key;
      // v28(12/13 지원 님 "응 산 요금제에 맞춰서 고쳐"): 산 요금제 그대로 늘림 — PRO 면 봇 + 추억앨범, PLUS 추억앨범만이면 추억앨범, 그 밖(PLUS 봇·산 적 없음)은 봇
      const gp = await giftPlanOf(id, b.tier);
      const main = gp.plan === 'album' ? 'album' : 'munchkin';   // 답 until·7일 줄의 until_to 가 가리키는 이용권
      // 날 수 선물의 끝나는 때(줄에 보이는 날): 지금·남은 끝·1월 1일 중 늦은 때부터 days 일(1월 1일 전이면 1월 1일부터 — 개월 선물과 같음) · 실제 늘리기는 이용권마다(grantOrder giftDays)
      const dayEnd = days ? Math.max(now, (await entsOf(id))[main] || 0, PAID_FROM) + days * DAY : null;
      const row = { id: oid, member: id, nick: who.nickname || '', plan: gp.plan, months, amount: 0, payer: '', album: gp.album, created: now, until_to: dayEnd,
        state: 'paid', done: now, pay: 'gift', note: line(b.note, 100) };
      const put = await db.from('bj_orders').insert(row);
      let again = false;
      if (put.error) {
        if (put.error.code !== '23505') { console.error('이용권 선물', put.error.code); throw fail(503, BROKEN); }
        const had: any = await q(db.from('bj_orders').select('*').eq('id', oid).maybeSingle());
        if (had?.pay === 'gift' && had.state === 'canceled') throw fail(409, '취소한 선물이에요. 창을 닫고 다시 해 주세요.');
        if (!had || had.pay !== 'gift' || had.member !== id) throw fail(409, '선물 번호가 겹쳤어요. 창을 닫고 다시 해 주세요.');
        again = true;
      }
      // 늘리기는 granted 를 채운 요청 하나만(처음 · 앞서 늘리다 실패해 비어 있는 것)
      const claim: any[] = await q(db.from('bj_orders').update({ granted: now }).eq('id', oid).eq('pay', 'gift').is('granted', null).select('*'));
      // 같은 key 로 다시 온 것(again)은 처음 넣은 줄의 요금제·앨범 그대로(그 사이 산 요금제가 바뀌어도 한 번 정한 선물은 안 바뀜)
      const plan = claim?.[0]?.plan || (again ? (await q(db.from('bj_orders').select('plan').eq('id', oid).maybeSingle()) as any)?.plan : null) || gp.plan;
      const mainOf = plan === 'album' ? 'album' : 'munchkin';
      let got: Record<string, number> = {};
      if (claim?.[0]) {
        const c = claim[0];
        // 늘리기 전 값(검토 중간 1 — PRO 는 이용권 둘 + 앨범 하나를 차례로 쓰니, 중간에 끊긴 채 같은 key 로 다시 누르면 이미 늘린 쪽이 한 번 더 늘던 것):
        //  실패하면 늘리기 전 값으로 되돌린 뒤에만 granted 를 비움 — 되돌리기까지 실패하면 granted 를 그대로 둬(두 번 늘지 않게) 503
        //  · 늘리기 전 값을 읽다 실패하면(아직 아무것도 안 씀) 바로 granted 를 비움(다시 검토 중간 1 — 선물이 "이미 선물했어요"로 사라지지 않게)
        let before: any = null, albumBefore: any = null, wrote = false;
        try {
          before = await entsOf(id);
          albumBefore = c.album ? await q(db.from('bj_albums').select('paid_until').eq('id', c.album).maybeSingle()) : null;
          wrote = true;
          // 7일 줄(months 0)은 이용권마다 자기 끝에서 7일(giftDays) — PRO 의 봇·추억앨범 끝이 달라도 한쪽이 다른 쪽 끝으로 뛰지 않게
          got = (await grantOrder({ ...c, ...(Number(c.months) ? {} : { giftDays: GIFT_DAYS }) }, now)).until;
        }
        catch (e) {
          if (wrote) try {
            for (const p of PLANS[c.plan].products) {
              if (before[p] == null) await q(db.from('bj_entitlements').delete().eq('member', id).eq('product', p));
              else await q(db.from('bj_entitlements').upsert({ member: id, product: p, until: before[p] }));
            }
            if (albumBefore) await q(db.from('bj_albums').update({ paid_until: albumBefore.paid_until }).eq('id', c.album));
          } catch (r) {
            console.error('이용권 선물 되돌리기', errName(r));   // granted 는 그대로 — 같은 key 로 다시 눌러도 더 늘지 않음(운영자가 기간을 보고 판단)
            throw e;
          }
          await quiet(Promise.resolve(db.from('bj_orders').update({ granted: null }).eq('id', oid).eq('granted', now)));
          throw e;
        }
      }
      const ents = claim?.[0] ? null : (await entsFull(id)).ents;   // again: 추억앨범 끝은 앨범 결제 끝나는 날과 견줘 늦은 쪽(entsFull — 회원 화면과 같은 날)
      // 이번에 늘린 추억앨범 끝 = 이용권 줄과 앨범 결제 끝나는 날 중 늦은 쪽(검토 낮음 2)
      if (got.albumPaid && got.albumPaid > (got.album || 0)) got.album = got.albumPaid;
      const endOf = (p: string) => got[p] ?? ents?.[p] ?? null;
      const o: any = await q(db.from('bj_orders').select('*').eq('id', oid).maybeSingle());
      // plan = 늘린 요금제(munchkin·bundle·album — 화면 "먼치킨 PRO로 늘렸어요") · until = 봇(추억앨범만이면 추억앨범) 끝 · albumUntil = PRO 의 추억앨범 끝
      return { ok: true, order: opsOut(o || row), plan, until: endOf(mainOf), ...(plan === 'bundle' ? { albumUntil: endOf('album') } : {}),
        member: await memberRow(id), ...(again && !claim?.[0] ? { again: true } : {}) };
    }
    // 취소할 수 있는 선물 목록(12/30): {member} → gifts: [신청 줄 + after(취소하면 남는 끝나는 날)] · why = 못 하는 까닭(고를 것이 없을 때 보여 줌)
    case 'ops-gift-list': {
      const id = typeof b.member === 'string' ? b.member : '';
      const rows: any[] = id ? await q(db.from('bj_orders').select('*').eq('member', id).eq('pay', 'gift').eq('state', 'paid').not('granted', 'is', null).order('created', { ascending: false })) : [];
      const gifts: any[] = [];
      let why = rows.length ? GIFT_USED : '취소할 선물이 없어요.';
      for (const g of rows) {
        try {
          const { sets } = await giftCancelPlan(g, now);
          const after = Object.fromEntries(sets.filter((s) => s.table === 'bj_entitlements').map((s) => [s.key.product, s.to]));
          gifts.push({ ...opsOut(g), after });
        } catch (e) { if (!(e instanceof Fail) || e.status !== 409) throw e; if (e.message !== GIFT_USED) why = e.message; }
      }
      return { ok: true, gifts, ...(gifts.length ? {} : { why }) };
    }
    // 이용권 선물 취소(12/30): {member, id} → 선물로 남은 날만 뺀다(giftCancelPlan). 두 번 눌러도 한 번(again) · 하다 끊겨도 다시 누르면 이어서 끝낸다
    case 'ops-gift-cancel': {
      const id = typeof b.member === 'string' ? b.member : '', oid = typeof b.id === 'string' ? b.id : '';
      const g: any = id && oid ? await q(db.from('bj_orders').select('*').eq('id', oid).eq('member', id).eq('pay', 'gift').not('granted', 'is', null).maybeSingle()) : null;
      if (!g || (g.state !== 'paid' && g.state !== 'canceled')) throw fail(404, '선물을 찾을 수 없어요.');
      // 막 취소한 것은 먼저 온 요청이 아직 빼는 중일 수 있어 손대지 않는다(끊긴 것 이어 하기는 30초 뒤부터)
      if (g.state === 'canceled' && now - Number(g.done) < 30000) return { ok: true, again: true, order: opsOut(g), member: await memberRow(id) };
      const plan = await giftCancelPlan(g, now);
      if (g.state === 'paid') {
        const claim: any[] = await q(db.from('bj_orders').update({ state: 'canceled', done: now }).eq('id', oid).eq('state', 'paid').select('id'));
        if (!claim?.length) return { ok: true, again: true, member: await memberRow(id) };   // 같은 때 두 번 눌림 — 먼저 온 쪽이 뺀다
      }
      const did: GiftSet[] = [];
      try {
        for (const s of plan.sets) { if (!await giftPut(s, s.from, s.to)) throw fail(409, GIFT_MOVED); did.push(s); }
      } catch (e) {
        // 뺀 것을 되돌린 뒤에만 선물을 살린다. 되돌리다 끊기면 취소로 남고, 다시 누르면 남은 것만 뺀다
        try {
          for (const s of did) if (!await giftPut(s, s.to, s.from)) throw e;
          if (g.state === 'paid') await q(db.from('bj_orders').update({ state: 'paid', done: g.done }).eq('id', oid).eq('state', 'canceled'));
        } catch (r) { console.error('이용권 선물 취소 되돌리기', errName(r)); }
        throw e;
      }
      const o: any = await q(db.from('bj_orders').select('*').eq('id', oid).maybeSingle());
      return { ok: true, order: opsOut(o || g), member: await memberRow(id), ...(g.state === 'canceled' && plan.again ? { again: true } : {}) };
    }
    // 운영자 메시지 보내기(v17): {member, body} → {msg}. 글은 msgBody 로 다듬는다(줄바꿈은 둠 · 1~500자). 봇은 다음 report(5분 안) 때 받는다.
    case 'ops-msg-send': {
      const id = typeof b.member === 'string' ? b.member : '';
      if (!id || !await q(db.from('bj_members').select('id').eq('id', id).maybeSingle())) throw fail(404, '회원을 찾을 수 없어요.');
      const body = msgBody(b.body);
      const r: any = await q(db.from('bj_op_messages').insert({ member: id, body, created: now, by_member: me.id }).select('*'));
      await dropOldMsgs(now);
      // 글은 이미 들어갔다 — 이름 읽기가 잠깐 막혀도 503 을 내지 않는다(운영자가 안 간 줄 알고 다시 보내 같은 글이 두 번 가지 않게, 검토 2)
      const name = (await namesOf([id]).catch(() => new Map<string, string>())).get(id) || 'DJ';
      return { ok: true, msg: msgOut(r[0], name) };
    }
    // 전체 메시지 보내기(v18): {body} → {batch, count}. 받는 사람(allRecipients)마다 한 줄씩, 같은 batch·같은 때. 받는 사람이 없으면 400.
    //  500명씩 넣는다(그보다 적으면 한 번에 — 다 들어가거나 하나도 안 들어감).
    case 'ops-msg-send-all':
    case 'ops-msg-send-both': {
      const body = msgBody(b.body);
      const both = b.action === 'ops-msg-send-both';
      const to = await allRecipients(both);
      if (!to.length) throw fail(400, both ? '받을 회원이 없어요. 먼치킨 봇이나 무무스튜디오에 로그인한 회원이 있어야 해요.' : '받을 회원이 없어요. 먼치킨 봇에 로그인한 회원이 있어야 보낼 수 있어요.');
      const batch = (both ? 's' : 'b') + rid(11);
      for (let i = 0; i < to.length; i += 500) await q(db.from('bj_op_messages').insert(to.slice(i, i + 500).map((member) => ({ member, body, created: now, by_member: me.id, batch }))));
      await dropOldMsgs(now);
      return { ok: true, batch, count: to.length };
    }
    // 보낸 메시지(v17): 최근 7일 전부, 새것부터 → {msgs:[{id, member, name, body, created, delivered, seen, batch}]} (batch — v18 전체 메시지 묶음, 아니면 null)
    case 'ops-msgs': {
      const rows: any[] = await q(db.from('bj_op_messages').select('*').gte('created', now - MSG_KEEP).order('created', { ascending: false }).limit(5000));   // 전체 메시지는 받는 사람마다 한 줄이라 넉넉히
      const names = await namesOf(rows.map((r) => r.member));
      await dropOldMsgs(now);
      return { ok: true, msgs: rows.map((r) => msgOut(r, names.get(r.member) || 'DJ')) };
    }
    // 메시지 지우기(v17): {id} → 봇 알림칸에서도 다음 report 부터 사라진다. 없는 번호여도 {ok:true}(이미 지웠을 수 있음)
    //  v18: {batch} 면 그 전체 메시지 묶음의 줄을 모두 지운다(없는 묶음이어도 {ok:true}).
    case 'ops-msg-del': {
      if (b.batch !== undefined && b.batch !== null) {
        if (typeof b.batch !== 'string' || !BATCH_RE.test(b.batch)) throw fail(400, '지울 메시지를 골라 주세요.');
        await q(db.from('bj_op_messages').delete().eq('batch', b.batch));
        return { ok: true };
      }
      const id = msgId(b.id);
      if (!Number.isSafeInteger(id) || id <= 0) throw fail(400, '지울 메시지를 골라 주세요.');
      await q(db.from('bj_op_messages').delete().eq('id', id));
      return { ok: true };
    }
    // 운영자 앱 알림 받는 기기
    case 'push-key': return { ok: true, key: (await vapid()).pub };
    case 'push-add': {
      const s = isObj(b.sub) ? b.sub : {}, k = isObj(s.keys) ? s.keys : {};
      const endpoint = typeof s.endpoint === 'string' && s.endpoint.length < 1000 && PUSH_HOST.test(s.endpoint) ? s.endpoint : '';
      const ok64 = (v: unknown, lo: number, hi: number) => typeof v === 'string' && /^[-_A-Za-z0-9]+$/.test(v) && v.length >= lo && v.length <= hi;
      if (!endpoint || !ok64(k.p256dh, 80, 100) || !ok64(k.auth, 16, 30)) throw fail(400, '알림 정보가 올바르지 않아요.');
      const old: any = await q(db.from('bj_push_subs').select('id').eq('endpoint', endpoint).maybeSingle());
      const row = { id: old?.id || 'p' + rid(11), member: me.id, endpoint, p256dh: k.p256dh, auth: k.auth, label: line(b.label, 40) || '내 폰', created: now };
      await q(db.from('bj_push_subs').upsert(row, { onConflict: 'endpoint' }));
      return { ok: true, id: row.id };
    }
    case 'push-list': {
      const r: any = await q(db.from('bj_push_subs').select('id,label,created,ok').eq('member', me.id).order('created', { ascending: false }));
      return { ok: true, devices: r };
    }
    case 'push-del': {
      await q(db.from('bj_push_subs').delete().eq('id', String(b.id || '')).eq('member', me.id));
      return { ok: true };
    }
    case 'push-test': {
      const n = await pushTo(me.id, { title: '🔔 시험 알림', body: '이 알림이 보이면 입금 알림도 이 폰으로 와요.', url: '/ops/', badge: await waitingCount() });
      return { ok: true, sent: n };
    }
    case 'ops-confirm': {
      // 계좌이체 신청만(카드 신청은 포트원 결제로만 마친다 — 운영자가 잘못 눌러 돈 없이 기간이 느는 일 막기, v6)
      const r: any = await q(db.from('bj_orders').update({ state: 'paid', done: now }).eq('id', String(b.id || '')).eq('state', 'pending').eq('pay', 'bank').select('*'));
      const o = r?.[0];
      if (!o) throw fail(404, '확인할 신청을 찾을 수 없어요(이미 처리했을 수 있어요).');
      // 새 추억앨범 신청: 상태를 먼저 paid 로 바꿔 두 번 확인을 막은 뒤 앨범을 만든다 — 만들다 실패하면 다시 기다림으로 되돌린다(grantOrder)
      const { until } = await grantOrder(o, now);
      return { ok: true, order: opsOut(o), until };
    }
    case 'ops-reject': {
      const r: any = await q(db.from('bj_orders').update({ state: 'rejected', done: now, note: line(b.note, 200) }).eq('id', String(b.id || '')).eq('state', 'pending').eq('pay', 'bank').select('*'));   // 계좌이체 신청만(v6)
      if (!r?.[0]) throw fail(404, '신청을 찾을 수 없어요.');
      return { ok: true, order: opsOut(r[0]) };
    }
    // 계좌·가격 정하기(가격 0 = 그 이용권은 "준비 중")
    case 'ops-billing': {
      const p = isObj(b.prices) ? b.prices : {};
      const y = isObj(b.year) ? b.year : {};
      const price = (o: any, k: string) => { const n = Number(o[k]); return Number.isSafeInteger(n) && n >= 0 && n <= 1000000 ? n : 0; };
      const value = { bank: line(b.bank, 30), number: line(b.number, 40), holder: line(b.holder, 30),
        prices: { munchkin: price(p, 'munchkin'), album: price(p, 'album'), bundle: price(p, 'bundle') },
        year: { munchkin: price(y, 'munchkin'), album: price(y, 'album'), bundle: price(y, 'bundle') },
        // 새 추억앨범 신청 받기: 보낸 값이 있으면 그것, 없으면 지금 값 그대로(운영자 앱 설정 저장으로 저절로 바뀌지 않게)
        albumOpen: typeof b.albumOpen === 'boolean' ? b.albumOpen : (await cfg()).albumOpen };
      await q(db.from('bj_settings').upsert({ key: 'billing', value, updated: now }));
      return { ok: true, billing: value };
    }
    // 자동 갱신 한눈에(v7 과제 5 — 설계안 6-1·8-4): counts {on(켜짐 = active·failing), failing, today·tomorrow(켜진 것 중 next_at 의 한국 날짜가 오늘·내일), late(결제 차례가 15분 넘게 지남)}
    //  · subs = 켜진 것 next_at 오름차순 200개(기다림 목록과 같은 수) — 비밀 칸 없이(SUB_COLS 로 읽어 고른 칸만)
    case 'ops-subs': {
      const [c, list, all]: any = await Promise.all([cfg(),
        qs(db.from('bj_subs').select(SUB_COLS).in('state', ['active', 'failing']).order('next_at', { ascending: true }).limit(200)),
        qs(db.from('bj_subs').select('state,next_at').in('state', ['active', 'failing']))]);
      const ids = [...new Set((list as any[]).map((s) => s.member).filter(Boolean))];
      const names: any[] = ids.length ? await q(db.from('bj_members').select('id,nickname').in('id', ids)) : [];
      const today = kstDayStart(now);
      const days = (all as any[]).filter((s) => s.next_at != null).map((s) => kstDayStart(Number(s.next_at)));
      // late(전체 검토 고침 6 · DB I2): 결제 차례(next_at)가 15분(LOCK_STALE) 넘게 지났는데 아직 켜짐·실패 중 — 예약 작업이 멈췄거나 밀림
      const late = (all as any[]).filter((s) => s.next_at != null && Number(s.next_at) < now - LOCK_STALE).length;
      return { ok: true,
        counts: { on: all.length, failing: (all as any[]).filter((s) => s.state === 'failing').length, today: days.filter((d) => d === today).length, tomorrow: days.filter((d) => d === today + DAY).length, late },
        subs: (list as any[]).map((s) => ({ id: s.id, nick: names.find((m) => m.id === s.member)?.nickname || '', plan: s.plan, months: Number(s.months), charge: subCharge(s, c), state: s.state,
          nextAt: s.next_at == null ? null : Number(s.next_at), tries: Number(s.tries) || 0, testOnly: s.test_only === true, cardLabel: s.card_label || '', cycle: Number(s.cycle) || 0 })) };
    }
    // 운영자가 대신 끄기(v7 과제 5 — 설계안 8-4, DJ 가 연락으로 해지를 부탁할 때): sub-cancel 과 같은 일(회원 상관없이) → {ok, sub}
    case 'ops-sub-cancel': {
      const c = await cfg();
      return { ok: true, sub: subOut(await cancelSub(String(b.id || ''), null, now), c) };
    }
    // 다음 결제를 지금으로(v7 과제 5 — 설계안 12장 R12 테스트 한 바퀴): 테스트 구독(test_only)만 next_at = 지금(다음 예약 작업 차례에 결제 · failing 이면 그대로 failing)
    //  · 진짜 구독 400 · 켜져 있지 않음 409 · 결제 중(잠금 — 끄기와 같은 조건) 409 → {ok, sub}
    case 'ops-sub-now': {
      const id = String(b.id || '');
      const cur: any = await qs(db.from('bj_subs').select(SUB_COLS).eq('id', id).maybeSingle());
      if (!cur) throw fail(404, SUB_NOT_FOUND);
      if (cur.test_only !== true) throw fail(400, '테스트 구독만 할 수 있어요.');
      if (cur.state !== 'active' && cur.state !== 'failing') throw fail(409, '켜져 있는 정기결제만 할 수 있어요.');
      const [c, up]: any = await Promise.all([cfg(), qs(db.from('bj_subs').update({ next_at: now }).eq('id', id).eq('test_only', true).in('state', ['active', 'failing'])
        .or(`lock_at.is.null,lock_at.lt.${now - LOCK_STALE}`).select(SUB_COLS))]);
      if (!up?.[0]) throw fail(409, SUB_BUSY);
      return { ok: true, sub: subOut(up[0], c) };
    }
  }
  throw fail(400, '모르는 요청이에요.');
}

function makeHandler(deps: { db: any; env: (k: string) => string | undefined; fetch?: typeof fetch; clock?: () => number }) {
  db = deps.db; envOf = deps.env; http = deps.fetch || ((input, init) => fetch(input, init)); vapidCache = null;
  const clock = deps.clock || Date.now;
  tick = clock;
  return async (req: Request) => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const route = new URL(req.url).pathname.replace(/^.*?\/bakje-billing\/?/, '').replace(/\/+$/, '');
    try {
      if (req.method === 'GET' && route === 'health') return json(200, { ok: true, v: 12, giftDays: true, giftPlan: true, giftTier: true, giftAlbum: true, giftCancel: true, monthCal: true, year: true, addon: true, push: true, newAlbum: true, albumGate: true, munchkinPass: true, card: true, receipt: true, amb: true, opMsg: true, opMsgAll: true, sub: true, freeAlbum: true });
      // 예약 작업(pg_cron bj-renew — 과제 4): 열쇠가 없거나 다르면 401 {ok:false} · 답은 수만
      if (req.method === 'POST' && route === 'renew-run') {
        if (!(await renewKeyOk(req))) return await denied('renew', '열쇠');
        return json(200, { ok: true, ...(await runRenew(clock())) });
      }
      // 포트원 웹훅(과제 6): 서명이 맞기 전엔 신청·구독 표·포트원을 부르지 않음(401 은 하루 한 번 알림만) · 답 200 {ok:true} | 401 · 413 · 503 {ok:false}
      if (req.method === 'POST' && route === 'portone-hook') return await portoneHook(req, clock());
      if (req.method === 'POST' && (route === '' || route === 'api')) return json(200, await handle(req, clock()));
      return json(404, { ok: false, error: '찾을 수 없어요.' });
    } catch (e) {
      if (e instanceof Fail) return json(e.status, { ok: false, error: e.message });
      console.error(e);
      return json(500, { ok: false, error: BROKEN });
    }
  };
}
// ==== 시험이 따로 읽는 곳 끝 ====

Deno.serve(makeHandler({
  db: createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } }),
  env: (k) => Deno.env.get(k)
}));
