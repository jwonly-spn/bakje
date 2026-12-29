// 추억앨범 미리 보기 가짜 서버(이 PC 미리 보기만 — 올리는 파일 아님). tools/serve.mjs 가 주소에 ?mock=… 이 있을 때만 index.html 에 /bakje/mock.js 로 끼운다.
//  fetch 를 가로채 Supabase(함수 bakje·bakje-billing·bakje-social, 공개 버킷)로 가는 요청에만 지어낸 답을 준다 — 실제 서버·포트원·KG 에는 아무것도 보내지 않는다.
//  올리는 app.js 는 이 파일을 모른다(app.js 는 이 PC 주소에서 window.__bjMockPortOne 이 있으면 그것을 결제창으로 쓸 뿐).
//  앨범은 지어낸 "먼치"(주소에 ?album= 이 없으면 album=munchi 를 붙인다 — 실제 DJ 앨범·사진을 쓰지 않게). 회원은 지어낸 밤톨.
//  종류(?mock=, 이 탭 sessionStorage mock_kind 에 기억):
//   sub-off(보통 계정 — 카드 결제창도 자동 갱신 단추도 없음, 지금 화면) · tester(심사 계정 — 카드 결제창 열림, 자동 갱신 단추 없음)
//   · sub(심사 계정 · 자동 갱신 꺼짐 · 먼치킨 기간 있음) · sub-on(켜짐) · sub-soon(7일 안에 결제) · sub-failing(실패 중 · 남은 2번)
//   · sub-stopped(멈춤 — &why=card|customer|price|album|key|account, 없으면 card)
//  자동 갱신(정기결제 Task 10 — 서버 bakje-billing v7 답 모양·글 그대로, 먼치킨홈 tools/preview-mock.js 와 같은 셈):
//   info.card.sub {show, canPay, channelKey, agreeVer} · info.subs(subOut) · 동작 sub-quote·sub-start·sub-key·sub-card·sub-cancel
//   · 가짜 카드 등록 창(__bjMockPortOne.requestIssueBillingKey): sessionStorage mock_sub 가 ok·fail·cancel·mobile-ok·mobile-cancel 이면 그대로, 없으면 화면에 가짜 창
//     (휴대폰은 redirectUrl 에 billingKey 또는 code·message 를 붙여 넘어감) · mock_charge=fail 이면 sub-key 의 첫 결제가 안 됨 · mock_busy=1 이면 sub-cancel 이 409(결제 중)
//   · 가짜 카드 결제창(__bjMockPortOne.requestPayment): mock_pay 가 ok·fail·cancel·mobile-ok·mobile-cancel 이면 그대로, 없으면 화면에 가짜 창
//   · 시험용(이 페이지 메모리에만): window.__bjCalls = 부른 bakje-billing 동작 이름 · __bjLastIssue = 등록 창에 넘긴 값 · __bjLastSubKey = sub-key 에 보낸 칸 이름
//  가짜 빌링키는 이 가짜 서버 장부(sessionStorage mock_st)에만 — 진짜 값이 아님.
//  운영자 앱(정기결제 Task 11 — /bakje/ops/?mock=ops-subs · ?mock=ops-subs-0): 서버 v7 운영자 동작 답 모양·글 그대로
//   ops-orders(확인할 것·지난 신청 — 🔁 회차 신청 포함) · ops-subs(counts·subs) · ops-sub-cancel · ops-sub-now · ops-confirm · ops-reject · ops-billing · push-list
//   · ops-subs = 자동 갱신 넷(오늘 결제 · 실패 중 · 🧪 테스트 · 1년) · ops-subs-0 = 켜진 것 없음 · mock_busy=1 이면 끄기·지금으로가 409(결제 중)
//   · "회원" 탭(고침 라운드 1 — 이용권 선물 사진용): ops-members = 지어낸 회원 넷(밤톨 DJ · 달무리 리스너 · 먼치 엠베서더 · 운영자) · ops-gift = 서버처럼 산 요금제 그대로 늘림(v28 — 처리한 것의 그 닉네임 마지막 돈 낸 신청 · 엠베서더 PRO · 1/1 전이면 1/1 부터 · 같은 key 한 번)
//   · 로그인: 아무 아이디·비밀번호 → 운영자(info.admin 은 운영자 앱에서만 true) · 시험용 window.__bjOps = 운영자 가짜 장부(이 페이지 메모리에만)
//   · 닉네임·입금자명·카드 이름은 모두 지어낸 것(달무리·밤톨·먼치·초코칩 · 달빛카드·별빛카드·구름카드)
//  전체 검토 고침(11/24): &own=1 = 로그인한 밤톨이 이 앨범(먼치)의 주인(앨범 맨 위 7일 띠 사진용) · 운영자 &late=1 = 달무리의 결제 차례가 2시간 지남(counts.late)
//   · sub-cancel 은 서버처럼 카드 등록 전(카드 이름 없음) ready 면 그 구독의 기다리는 첫 신청도 정리
(() => {
  const SB = 'https://aksegkhhugqvvaidgvro.supabase.co';
  const q = new URLSearchParams(location.search);
  const OPS = location.pathname.includes('/ops/');
  // 앨범 페이지: 지어낸 앨범 "munchi"(먼치)로 — app.js 가 주소를 읽기 전에 붙여 둔다
  if (!OPS && !q.get('album')) { q.set('album', 'munchi'); history.replaceState(history.state, '', location.pathname + '?' + q + location.hash); }
  if (q.get('mock') && q.get('mock') !== '1') sessionStorage.setItem('mock_kind', q.get('mock'));
  if (q.get('why')) sessionStorage.setItem('mock_why', q.get('why'));
  if (q.get('own')) sessionStorage.setItem('mock_own', '1');
  if (q.get('late')) sessionStorage.setItem('mock_late', '1');
  if (q.get('amb')) sessionStorage.setItem('mock_amb', '1');   // &amb=1 = 엠베서더(정기결제 칸 "엠베서더는 무료라 정기결제가 필요 없어요." 사진용 — 2026-12-11)
  if (q.get('login')) localStorage.setItem('bj_session', 'T'.repeat(43));   // &login=1 = 로그인한 밤톨로 바로 열기(2026-12-11)
  const kind = sessionStorage.getItem('mock_kind') || 'sub-off';
  const subKind = kind.startsWith('sub') && kind !== 'sub-off';
  const tester = kind === 'tester' || subKind;
  const now = Date.now(), DAY = 86400000;
  // 서버와 같은 날짜 셈(한국 시각): 다음 결제 = 끝나기 3일 전 그날 오전 10시 · 실패 뒤 = 다음 날 오전 10시
  const KST = 9 * 3600000;
  const kstDay = (ms) => Math.floor((ms + KST) / DAY) * DAY - KST;
  const nextAtOf = (end) => kstDay(end - 3 * DAY) + 10 * 3600000;
  const retryAtOf = (t) => kstDay(t) + DAY + 10 * 3600000;
  const rid = () => Math.random().toString(36).slice(2, 13).padEnd(11, 'z');
  const PAID_FROM = Date.parse('2027-01-01T00:00:00+09:00');
  const calMonth = (ms, n) => { const d = new Date(ms + 9 * 3600000); d.setUTCMonth(d.getUTCMonth() + n); return d.getTime() - 9 * 3600000; };   // 한 달 = 달력(12/30)
  const SUB_ENTS = { 'sub-soon': now + 6 * DAY, 'sub-failing': now + 2 * DAY, 'sub-stopped': now + DAY };
  const firstSub = () => {
    if (!subKind || kind === 'sub') return [];
    const base = { id: 'sabcdefghijk', plan: 'munchkin', months: 1, amount: 3000, album: null, testOnly: true, created: now - 10 * DAY, canceled: null, noticeAt: null, cardLabel: '달빛카드 ****5678', issueId: 'mk-iaaaaaaaaaaa', cycle: 1 };
    const end = SUB_ENTS[kind] || now + 12 * DAY;
    if (kind === 'sub-failing') return [{ ...base, state: 'failing', nextAt: retryAtOf(now), tries: 1, lastError: 'card' }];
    if (kind === 'sub-stopped') return [{ ...base, state: 'stopped', nextAt: null, tries: 3, lastError: sessionStorage.getItem('mock_why') || 'card' }];
    return [{ ...base, state: 'active', nextAt: nextAtOf(end), tries: 0, lastError: '' }];
  };
  const TOKEN = 'T'.repeat(43);
  const PLAN = { munchkin: '먼치킨', album: '추억앨범', bundle: '먼치킨 + 추억앨범' };
  const PRICE = { munchkin: 3000, album: 3000, bundle: 5000 }, YEAR = { munchkin: 30000, album: 30000, bundle: 50000 };
  const PRODUCTS = { munchkin: ['munchkin'], album: ['album'], bundle: ['munchkin', 'album'] };
  let st = null;
  try { st = JSON.parse(sessionStorage.getItem('mock_st') || 'null'); } catch { st = null; }
  // 본인인증(2026-12-18): 밤톨은 본인인증한 회원. &verify=need = 인증 없이 가입했던 회원(다음 로그인 때 한 번 — 사진용)
  if (q.get('verify')) sessionStorage.setItem('mock_verify', q.get('verify'));
  const needVerify = sessionStorage.getItem('mock_verify') === 'need';
  st ||= { me: { id: 'mabcdefghijk', nickname: '밤톨', loginId: 'bamtol_dj', kakao: false, verified: !needVerify }, orders: [], owns: sessionStorage.getItem('mock_own') ? ['munchi'] : [], paid: {} };
  st.ents ||= { munchkin: SUB_ENTS[kind] || now + 12 * DAY };   // 이용 기간(제품마다 끝나는 때)
  st.subs ||= firstSub();   // 자동 갱신(서버 bj_subs — 화면에 주는 칸만)
  st.keys ||= {};           // 가짜 등록 창이 준 가짜 빌링키 → {issueId, label}(이 가짜 서버 장부에만)
  window.__bjCalls = [];
  const save = () => sessionStorage.setItem('mock_st', JSON.stringify(st));
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const notFound = () => new Response('not found', { status: 404 });
  // 서버 info.card(변경-1123): {show, canPay, mode, storeId, channelKey} · card.sub(v7): {show, canPay, channelKey, agreeVer}
  const card = { show: true, canPay: tester, mode: 'test', storeId: 'store-mock', channelKey: 'channel-key-mock' };
  const subCard = subKind ? { show: true, canPay: true, channelKey: 'channel-key-bill-mock', agreeVer: 'sub-3', months: [1] } : { show: false, canPay: false, channelKey: '', agreeVer: 'sub-3', months: [1] };
  const SUB_ON = '정기결제가 이미 켜져 있어요. 내 정보 › 이용권에서 바꿀 수 있어요.';
  const SUB_CHECKING = '앞에서 시작한 정기결제의 결제를 확인하고 있어요. 잠시 뒤 다시 해 주세요.';
  const SUB_NO_PERIOD = '지금 쓰는 이용권이 없어요. 결제하면서 켜 주세요.';
  const SUB_KEY_BAD = '카드 등록을 확인하지 못했어요. 다시 등록해 주세요.';
  const SUB_ENDED = '이미 끝난 정기결제예요. 새로 켜 주세요.';
  const SUB_FIRST_FAIL = '카드 결제가 되지 않았어요. 다른 카드로 다시 켜 주세요.';
  const SUB_NOT_FOUND = '정기결제를 찾을 수 없어요.';
  const SUB_BUSY = '지금 자동 결제 중이에요. 1분 뒤 다시 해 주세요.';
  const CARD_CLOSED = '카드 결제는 KG이니시스 심사가 끝나면 열려요. 지금은 계좌이체로 결제할 수 있어요.';
  // 서버 subOut 과 같은 칸(비밀 칸 없음)
  const subOut = (s) => ({ id: s.id, plan: s.plan, months: s.months, amount: s.amount, charge: Math.min(s.amount, s.months === 12 ? YEAR[s.plan] : PRICE[s.plan] * s.months), state: s.state,
    nextAt: s.nextAt ?? null, noticeAt: s.noticeAt ?? null, cardLabel: s.cardLabel || '', tries: s.tries || 0, triesLeft: 3 - (s.tries || 0), cycle: s.cycle || 0, album: s.album ?? null,
    testOnly: s.testOnly === true, created: s.created, canceled: s.canceled ?? null, lastError: s.lastError || '' });
  const entsNow = () => ({ ...st.ents });
  // 돌아올 주소(서버 returnBase·withPay·withSub 와 같은 떼기 — 이 미리 보기 주소 그대로, 없으면 이 앨범 첫 화면)
  const DROP = ['pay', 'paymentId', 'code', 'message', 'pgCode', 'pgMessage', 'transactionType', 'txId', 'sub', 'billingKey'];
  const backTo = (base, k, v) => {
    let u;
    try { u = new URL(String(base || '')); if (u.origin !== location.origin) throw Error('밖'); } catch { u = new URL(location.origin + '/bakje/?album=munchi&mock=' + kind); }
    for (const d of DROP) u.searchParams.delete(d);
    u.hash = '';
    u.searchParams.set(k, v);
    return u.toString();
  };
  // 서버 subPick 과 같은 셈: pay = 결제 뒤 가장 먼저 끝나는 날의 3일 전 10시 · key = 지금 끝나는 날의 3일 전 10시(지났으면 지금)
  function subPick(b) {
    if (!PRODUCTS[b.plan]) return { error: '정기결제할 이용권을 골라 주세요.' };
    if (![1, 12].includes(Number(b.months))) return { error: '기간을 골라 주세요.' };
    if (Number(b.months) !== 1) return { error: '정기결제는 1개월 이용권에서만 할 수 있어요. 1년 이용권은 한 번만 결제해요.' };   // 2026-12-09 KG 검수 — 서버 SUB_MONTHS [1]
    if (b.start !== 'pay' && b.start !== 'key') return { error: '요청 모양이 올바르지 않아요.' };
    const months = Number(b.months), ents = entsNow(), products = PRODUCTS[b.plan];
    const amount = months === 12 ? YEAR[b.plan] : PRICE[b.plan] * months, t = Date.now();
    const withAlbum = products.includes('album');
    if (b.start === 'pay') {
      const from = Math.min(...products.map((p) => Math.max(t, ents[p] || 0, PAID_FROM))), end = calMonth(from, months), nextAt = nextAtOf(end);
      return { plan: b.plan, months, amount, start: 'pay', from, end, nextAt, soon: nextAt <= t, none: false, album: withAlbum ? st.owns[0] || null : null };
    }
    const end = Math.min(...products.map((p) => ents[p] || 0)), nextAt = Math.max(t, nextAtOf(end));
    return { plan: b.plan, months, amount, start: 'key', end, nextAt, soon: nextAt <= t, none: end <= t || (withAlbum && !st.owns.length), album: withAlbum ? st.owns[0] || null : null };
  }
  // 카드 등록 창 값(서버 subIssue 와 같은 모양 — customerId 는 화면이 customer 안에 넣는다)
  const issueOf = (s, amount, back) => ({ storeId: 'store-mock', channelKey: subCard.channelKey, billingKeyMethod: 'CARD', issueId: s.issueId, issueName: `${PLAN[s.plan]} 이용권 ${s.months === 12 ? '1년' : s.months + '개월'} 정기결제`,
    displayAmount: amount, currency: 'KRW', redirectUrl: backTo(back, 'sub', s.id), offerPeriod: { interval: s.months === 12 ? '1y' : '1m' }, customerId: st.me.id });
  const amountOf = (b) => (Number(b.months) === 12 ? YEAR[b.plan] : PRICE[b.plan] * (Number(b.months) || 1));
  const periodOf = (o) => (o.months === 12 ? '1년' : o.months + '개월');
  const newOrder = (b, pay) => ({ id: 'o' + rid(), plan: b.plan, months: Number(b.months) || 0, amount: amountOf(b), payer: '밤톨' + (1000 + Math.floor(Math.random() * 9000)), album: b.album || null, state: 'pending', created: Date.now(), sent: null, done: null,
    nick: st.me.nickname, until_to: null, newAlbum: null, pay, payAt: null, sub: null, subCycle: null });
  // 지어낸 앨범(먼치) — 글은 없음(실제 사진을 쓰지 않음)
  const feed = () => ({ album: { id: q.get('album') || 'munchi', name: '먼치 추억앨범' }, profile: { name: '먼치', bio: '미리 보기용 지어낸 앨범이에요.' }, posts: [], snapAt: now });
  // 운영자 가짜 장부(종류가 바뀌면 새로): 자동 갱신(서버 bj_subs 에서 운영자 화면에 주는 칸 + 닉네임) · 기다림·지난 신청(orderOut 모양) · 계좌·가격
  //  하루 넘은 때는 한국 날짜에 붙인 시각(사진을 다시 찍어도 같은 글 — when() 이 날짜·시각으로 보여 줌)
  const HOUR = 3600000;
  const opsOrder = (x) => ({ id: 'o' + rid(), plan: 'munchkin', months: 1, amount: 3000, payer: '', album: null, state: 'paid', created: x.done || now, sent: null, done: null, nick: '', until_to: null,
    newAlbum: null, pay: 'card', payAt: x.pay === 'bank' ? null : x.done ?? null, sub: null, subCycle: null, ...x });
  const opsSeed = () => ({
    kind,
    subs: kind === 'ops-subs-0' ? [] : [
      { id: 'sdalmuri0001', nick: '달무리', plan: 'munchkin', months: 1, amount: 3000, state: 'active', nextAt: sessionStorage.getItem('mock_late') ? now - 2 * HOUR : kstDay(now) + 10 * HOUR, tries: 0, testOnly: false, cardLabel: '달빛카드 ****5678', cycle: 2, created: now - 60 * DAY },
      { id: 'sbamtol00002', nick: '밤톨', plan: 'bundle', months: 1, amount: 5000, state: 'failing', nextAt: retryAtOf(now), tries: 1, testOnly: false, cardLabel: '별빛카드 ****4321', cycle: 1, created: now - 27 * DAY, lastError: 'card' },
      { id: 'smunchi00003', nick: '먼치', plan: 'album', months: 1, amount: 3000, state: 'active', nextAt: kstDay(now) + 9 * DAY + 10 * HOUR, tries: 0, testOnly: true, cardLabel: '달빛카드 ****5678', cycle: 1, created: now - 20 * 60000 },
      { id: 'schoco000004', nick: '초코칩', plan: 'bundle', months: 12, amount: 50000, state: 'active', nextAt: kstDay(now) + 200 * DAY + 10 * HOUR, tries: 0, testOnly: false, cardLabel: '구름카드 ****1357', cycle: 0, created: now - 5 * HOUR }],
    waiting: [
      opsOrder({ nick: '먼치', payer: '먼치0812', pay: 'bank', state: 'pending', created: now - 40 * 60000, sent: now - 10 * 60000 }),
      opsOrder({ nick: '밤톨', payer: '밤톨3091', pay: 'bank', state: 'pending', plan: 'album', months: 12, amount: 30000, created: now - 2 * HOUR })],
    recent: [
      opsOrder({ nick: '먼치', plan: 'album', state: 'test', done: now - 20 * 60000, sub: 'smunchi00003', subCycle: 1 }),
      opsOrder({ nick: '초코칩', payer: '초코칩0420', pay: 'bank', plan: 'bundle', months: 12, amount: 50000, done: now - 5 * HOUR }),
      opsOrder({ nick: '밤톨', payer: '밤톨3091', pay: 'bank', state: 'rejected', done: kstDay(now) - 2 * DAY + 15 * HOUR + 12 * 60000 }),
      opsOrder({ nick: '밤톨', plan: 'bundle', amount: 5000, done: kstDay(now) - 27 * DAY + 21 * HOUR + 30 * 60000, sub: 'sbamtol00002', subCycle: 1 }),
      opsOrder({ nick: '달무리', done: kstDay(now) - 29 * DAY + 10 * HOUR + 2 * 60000, sub: 'sdalmuri0001', subCycle: 2 }),
      opsOrder({ nick: '초코칩', plan: 'album', done: kstDay(now) - 40 * DAY + 20 * HOUR + 45 * 60000 })],
    billing: { bank: '토스뱅크', number: '1000-0000-0000', holder: '뉴비랩', prices: PRICE, year: YEAR, albumOpen: true },
    devices: [{ id: 'pabcdefghijk', label: 'iPhone · 2026.11.20 연결', created: now - 4 * DAY, ok: now - 3 * HOUR }],
    members: [
      { id: 'mbamtol', nick: '밤톨', how: 'kakao', role: 'dj', admin: false, state: 'active', created: now - 20 * DAY, seen: now - 2 * HOUR, bot: true, studio: true, albums: 1, ents: { munchkin: null, album: null }, amb: null, spoon: [{ nick: '밤톨', tag: 'bamtol' }], botSeen: now - 5 * DAY, studioSeen: now - 60000, live: 'studio' },
      { id: 'mdalmuri', nick: '달무리', how: 'id', role: 'dj', admin: false, state: 'active', created: now - 12 * DAY, seen: now - 5 * HOUR, bot: true, studio: false, albums: 0, ents: { munchkin: Date.parse('2027-01-31T00:00:00+09:00'), album: null }, amb: null, spoon: [{ nick: '달무리', tag: 'dalmuri' }], botSeen: now - 3 * HOUR },
      { id: 'mmunchi', nick: '먼치', how: 'kakao', role: 'dj', admin: false, state: 'active', created: now - 30 * DAY, seen: now - DAY, bot: true, studio: true, albums: 1, ents: { munchkin: null, album: null }, amb: { since: now - 9 * DAY, note: '' }, spoon: [], botSeen: now - 5 * DAY, studioSeen: now - 2 * HOUR },
      { id: 'mop', nick: '운영자', how: 'id', role: 'dj', admin: true, state: 'active', created: now - 60 * DAY, seen: now - 60000, bot: true, studio: true, albums: 1, ents: { munchkin: null, album: null }, amb: null, spoon: [], botSeen: now - 60000 }]
  });
  if (OPS && (!st.ops || st.ops.kind !== kind)) st.ops = opsSeed();
  window.__bjOps = st.ops;

  // 무무 공지 미리 보기의 사진(<img>)은 fetch 를 타지 않으니, 버킷 주소를 이 PC 그림으로 바꿔 실제 서버에 닿지 않게(ops.js nShow)
  window.__bjMockPhoto = (src) => (String(src).startsWith(SB + '/storage/v1/object/public/mumu-notices/') ? '/bakje/ops/icon-512.png' : src);
  const real = window.fetch.bind(window);
  window.fetch = async (url, init = {}) => {
    const u = String(url instanceof Request ? url.url : url);
    if (!u.startsWith(SB)) return real(url, init);
    await new Promise((r) => setTimeout(r, 200));
    const path = new URL(u).pathname;
    let b = {};
    try { b = init.body ? JSON.parse(init.body) : {}; } catch { b = {}; }
    const sess = Boolean(init.headers?.['x-bj-session']);
    // 공개 버킷: 앨범 글(feed.json) · 뽑기판 없음 · 호스트 표 없음
    if (path.includes('/storage/v1/object/public/bakje/')) return path.endsWith('/feed.json') ? reply(feed()) : notFound();
    if (path.endsWith('/bakje/feed')) return reply({ ok: true, snap: feed() });
    if (path.endsWith('/bakje/members-config')) return reply({ ok: true, members: { password: true, kakao: true, verify: { storeId: 'store-mock', channelKey: 'channel-key-mock' }, age14: true } });
    if (path.endsWith('/bakje/sso-check')) return reply({ ok: true, has: true });   // 로그인 이어 주기는 건너뜀(서버 주소로 넘어가지 않게)
    if (path.endsWith('/bakje/visit')) return reply({ ok: true, today: 12, total: 345 });
    if (path.endsWith('/bakje-social/notes')) return reply({ ok: true, notes: [] });
    // 공지(운영자 앱 "공지" 탭, 2026-12-21 · 올릴 곳 program 12/23): bakje-notices 답 모양 그대로 · 사진 올리기는 받은 척만, 보기는 앱 아이콘 그림
    if (path.includes('/storage/v1/object/upload/sign/mumu-notices/')) return reply({ Key: 'mumu-notices/mock' });
    if (path.includes('/storage/v1/object/public/mumu-notices/')) return real('icon-512.png');
    if (path.endsWith('/bakje-notices')) {
      if (!sess) return reply({ ok: false, error: '다시 로그인해 주세요.' }, 401);
      let rows;
      try { rows = JSON.parse(sessionStorage.getItem('mock_notices') || 'null'); } catch { rows = null; }
      const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
      rows ||= [
        { id: '20261221-hello1', date: today, title: '주요공지를 운영자 앱에서 써요', body: '이제 이 앱에서 공지를 쓰면 무무스튜디오에 바로 보여요.\n앱 업데이트는 필요 없어요.', important: false, pinned: true, program: 'studio', until: null },
        { id: '20261220-check2', date: '2026-12-20', title: '방송 전에 마이크를 확인해 주세요', body: '방송을 켜기 전에 마이크 연결을 먼저 확인해 주세요.', important: true, pinned: false, program: 'studio', until: '2026-12-31' },
        { id: '20261219-both33', date: '2026-12-19', title: '연말에도 문의를 받아요', body: '궁금한 점은 언제든 디스코드에 남겨 주세요.', important: false, pinned: false, program: 'all', until: null },
        { id: '20261218-bot444', date: '2026-12-18', title: '먼치킨 봇 새 소식', body: '먼치킨 봇 주요공지에만 보이는 예시 글이에요.', important: false, pinned: false, program: 'bot', until: null }];
      const keep = () => sessionStorage.setItem('mock_notices', JSON.stringify(rows));
      const sorted = () => rows.filter((r) => !r.deleted).sort((a, c) => (c.pinned - a.pinned) || (c.important - a.important) || c.date.localeCompare(a.date));
      const find = () => rows.find((r) => r.id === b.id && !r.deleted);
      switch (b.action) {
        case 'me': return reply({ ok: true, admin: true });
        case 'list': return reply({ ok: true, notices: sorted() });
        case 'save': {
          if (!String(b.title || '').trim()) return reply({ ok: false, error: '제목을 적어 주세요.' }, 400);
          if (b.program !== undefined && !['studio', 'all', 'bot'].includes(b.program)) return reply({ ok: false, error: '글을 다시 확인해 주세요.' }, 400);
          const row = { title: b.title.trim(), body: String(b.body || '').trim(), important: b.important === true, pinned: b.pinned === true, until: b.until || null, date: b.date || today, program: b.program || (b.id && find()?.program) || 'studio' };
          if (b.id) { const r = find(); if (!r) return reply({ ok: false, error: '없는 공지예요.' }, 404); Object.assign(r, row); keep(); return reply({ ok: true, notice: r }); }
          const n = { id: row.date.replace(/-/g, '') + '-' + Math.random().toString(36).slice(2, 8), ...row }; rows.push(n); keep(); return reply({ ok: true, notice: n });
        }
        case 'pin': { const r = find(); if (!r) return reply({ ok: false, error: '없는 공지예요.' }, 404); r.pinned = b.pinned === true; keep(); return reply({ ok: true, notice: r }); }
        case 'delete': { const r = find(); if (!r) return reply({ ok: false, error: '없는 공지예요.' }, 404); r.deleted = true; keep(); return reply({ ok: true, id: b.id }); }
        case 'photo': { const p = `n/2026-12/mock${Math.random().toString(36).slice(2, 10)}.jpg`; return reply({ ok: true, upload: { path: p, token: 'mock', url: SB + '/storage/v1/object/upload/sign/mumu-notices/' + p, publicUrl: SB + '/storage/v1/object/public/mumu-notices/' + p } }); }
      }
      return reply({ ok: false, error: '글을 다시 확인해 주세요.' }, 400);
    }
    if (path.endsWith('/bakje/member')) {
      switch (b.action) {
        case 'login': case 'ticket': return reply({ ok: true, session: TOKEN, member: st.me });
        // 새로 가입 = 본인인증·닉네임 전(가입 2단계 사진용)
        case 'signup': st.me = { id: 'mabcdefghijk', nickname: '', loginId: b.loginId || 'bamtol_dj', kakao: false, verified: false }; save(); return reply({ ok: true, session: TOKEN, member: st.me });
        case 'verify-start': case 'find-start': return reply({ ok: true, id: 'bjv-' + 'a'.repeat(20) });
        // 본인인증 마무리: 가짜 창에서 "인증하기"를 골랐으면 인증한 회원으로
        case 'verify-done': st.me.verified = true; save(); return reply({ ok: true, member: st.me });
        case 'find-done': return reply({ ok: true, account: { loginId: st.me.loginId, kakao: false }, reset: 'R'.repeat(43) });
        case 'me': return sess ? reply({ ok: true, member: st.me, banned: false, owns: st.owns }) : reply({ ok: false, error: '다시 로그인해 주세요.' }, 401);
        case 'nickname': st.me.nickname = b.nickname; save(); return reply({ ok: true, member: st.me });
        case 'logout': return reply({ ok: true });
        case 'sso-ticket': return reply({ ok: false, error: '미리 보기' }, 400);
        case 'password': return reply({ ok: true });
      }
      return reply({ ok: false, error: '미리 보기에서 안 되는 요청' }, 400);
    }
    if (path.endsWith('/bakje-billing')) {
      window.__bjCalls.push(b.action);
      if (!sess) return reply({ ok: false, error: '다시 로그인해 주세요.' }, 401);
      switch (b.action) {
        case 'info': return reply({ ok: true, open: true, albumOpen: true, munchkinFrom: Date.parse('2026-11-23T00:00:00+09:00'), munchkinPaidFrom: PAID_FROM, now: Date.now(),
          bank: { bank: '토스뱅크', number: '1000-0000-0000', holder: '뉴비랩' }, prices: PRICE, year: YEAR, months: [1, 12], addons: {}, ents: entsNow(), owns: st.owns, albums: [],
          orders: st.orders, admin: OPS, card: { ...card, sub: subCard }, subs: st.subs.map(subOut), ...(sessionStorage.getItem('mock_amb') ? { ambassador: true } : {}) });
        case 'order': { const o = newOrder(b, 'bank'); st.orders.unshift(o); save(); return reply({ ok: true, order: o, bank: {} }); }
        case 'card-start': {
          if (!card.canPay) return reply({ ok: false, error: CARD_CLOSED }, 403);
          let o = st.orders.find((x) => x.pay === 'card' && x.state === 'pending' && !x.sub && x.plan === b.plan && x.months === (Number(b.months) || 0) && (x.album || null) === (b.album || null));
          if (!o) { o = newOrder(b, 'card'); st.orders.unshift(o); save(); }
          return reply({ ok: true, order: o, pay: { storeId: card.storeId, channelKey: card.channelKey, paymentId: 'mk-' + o.id, orderName: `${PLAN[o.plan] || o.plan} 이용권 ${periodOf(o)}`, totalAmount: o.amount, currency: 'KRW', payMethod: 'CARD', redirectUrl: backTo(b.returnUrl, 'pay', o.id) } });
        }
        case 'card-done': {
          const o = st.orders.find((x) => x.id === b.id);
          if (!o) return reply({ ok: false, error: '신청을 찾을 수 없어요.' }, 404);
          const p = st.paid['mk-' + o.id];
          if (p === 'ok' && o.state === 'pending') { o.state = 'test'; o.payAt = Date.now(); o.done = Date.now(); save(); }
          if (o.state === 'test') return reply({ ok: true, state: 'test', order: o });
          if (p === 'fail') return reply({ ok: true, state: 'failed', order: o, message: '카드사에서 결제를 거절했어요. 다른 카드로 다시 해 주세요.' });
          return reply({ ok: true, state: 'pending', order: o });
        }
        case 'sent': { const o = st.orders.find((x) => x.id === b.id); if (o) o.sent = Date.now(); save(); return reply({ ok: true, order: o }); }
        case 'cancel': { const o = st.orders.find((x) => x.id === b.id && !x.sub && x.state === 'pending'); if (!o) return reply({ ok: false, error: '취소할 신청을 찾을 수 없어요.' }, 404); o.state = 'canceled'; o.done = Date.now(); save(); return reply({ ok: true, order: o }); }
        // ── 자동 갱신(서버 v7 과제 3·5 의 답 모양) ──
        case 'sub-quote': {
          const r = subPick(b);
          if (r.error) return reply({ ok: false, error: r.error }, 400);
          if (r.none) return reply({ ok: false, error: SUB_NO_PERIOD }, 400);
          return reply({ ok: true, amount: r.amount, nextAt: r.nextAt, end: r.end, soon: r.soon });
        }
        case 'sub-start': {
          if (!subCard.canPay) return reply({ ok: false, error: CARD_CLOSED }, 403);
          if (b.agree !== true) return reply({ ok: false, error: '정기결제 안내를 읽고 동의해 주세요.' }, 400);
          if (typeof b.agreeVer !== 'string' || !b.agreeVer) return reply({ ok: false, error: '화면을 새로 고친 뒤 다시 해 주세요.' }, 409);
          if (b.agreeVer !== 'sub-3') return reply({ ok: false, error: '안내 글이 바뀌었어요. 다시 읽고 켜 주세요.' }, 409);
          const r = subPick(b);
          if (r.error) return reply({ ok: false, error: r.error }, 400);
          if (st.subs.some((x) => x.state === 'active' || x.state === 'failing')) return reply({ ok: false, error: SUB_ON }, 409);
          if (r.none) return reply({ ok: false, error: SUB_NO_PERIOD }, 400);
          // 앞서 켜다 만 ready: 카드 등록 전이면 정리(첫 신청도) · 카드를 받았으면 409
          for (const old of st.subs.filter((x) => x.state === 'ready')) {
            if (old.cardLabel) return reply({ ok: false, error: SUB_CHECKING }, 409);
            old.state = 'canceled'; old.canceled = Date.now(); old.nextAt = null;
            for (const o of st.orders) if (o.sub === old.id && o.state === 'pending') { o.state = 'canceled'; o.done = Date.now(); }
          }
          const s = { id: 's' + rid(), plan: r.plan, months: r.months, amount: r.amount, album: r.album, state: 'ready', nextAt: null, noticeAt: null, cardLabel: '', tries: 0, cycle: 0, testOnly: true,
            created: Date.now(), canceled: null, lastError: '', issueId: 'mk-i' + rid(), payNext: r.start === 'pay' ? r.nextAt : null };
          st.subs.unshift(s);
          let order = null;
          if (r.start === 'pay') { order = { ...newOrder(b, 'card'), sub: s.id, subCycle: 1 }; st.orders.unshift(order); }
          save();
          return reply({ ok: true, sub: subOut(s), order, issue: issueOf(s, r.amount, b.returnUrl) });
        }
        case 'sub-key': {
          const s = st.subs.find((x) => x.id === b.id);
          if (!s) return reply({ ok: false, error: SUB_NOT_FOUND }, 404);
          const k = st.keys[String(b.billingKey || '')];
          if (!k || k.issueId !== s.issueId) return reply({ ok: false, error: SUB_KEY_BAD }, 400);
          if (s.state === 'canceled' || s.state === 'stopped') return reply({ ok: false, error: SUB_ENDED }, 409);
          const t = Date.now();
          window.__bjLastSubKey = Object.keys(b).sort();   // 시험용: 화면이 보낸 칸 이름만(값은 남기지 않음)
          s.cardLabel = k.label;
          if (s.state === 'active' || s.state === 'failing') {   // 카드 바꾸기 — 실패 중이었으면 그 자리에서 한 번(테스트 결제)
            if (s.state === 'active') { save(); return reply({ ok: true, state: 'active', sub: subOut(s) }); }
            const o = { ...newOrder({ plan: s.plan, months: s.months }, 'card'), sub: s.id, subCycle: s.cycle + 1, state: 'test', payAt: t, done: t, amount: subOut(s).charge };
            st.orders.unshift(o);
            Object.assign(s, { state: 'active', tries: 0, lastError: '', cycle: s.cycle + 1, nextAt: nextAtOf(Math.max(t, st.ents.munchkin || 0) + s.months * 30 * DAY) });
            save(); return reply({ ok: true, state: 'test', sub: subOut(s), order: o });
          }
          const first = st.orders.find((o) => o.sub === s.id && o.subCycle === 1);
          if (!first) {   // 자동 갱신만 켜기(결제 없음)
            const end = Math.min(...PRODUCTS[s.plan].map((p) => entsNow()[p] || 0));
            Object.assign(s, { state: 'active', nextAt: Math.max(t, nextAtOf(end)) });
            save(); return reply({ ok: true, state: 'active', sub: subOut(s) });
          }
          if (sessionStorage.getItem('mock_charge') === 'fail') {
            Object.assign(s, { state: 'canceled', canceled: t, nextAt: null, lastError: 'card' });
            Object.assign(first, { state: 'canceled', done: t });
            save(); return reply({ ok: true, state: 'failed', sub: subOut(s), order: first, message: SUB_FIRST_FAIL });
          }
          // 테스트 모드(심사 계정)라 첫 회차는 테스트 결제(이용권 없음 — 서버 test_only)
          Object.assign(first, { state: 'test', payAt: t, done: t });
          Object.assign(s, { state: 'active', cycle: 1, nextAt: s.payNext });
          save(); return reply({ ok: true, state: 'test', sub: subOut(s), order: first });
        }
        case 'sub-card': {
          const s = st.subs.find((x) => x.id === b.id);
          if (!s) return reply({ ok: false, error: SUB_NOT_FOUND }, 404);
          if (s.state === 'ready') return reply({ ok: false, error: SUB_CHECKING }, 409);
          if (s.state !== 'active' && s.state !== 'failing') return reply({ ok: false, error: SUB_ENDED }, 409);
          s.issueId = 'mk-i' + rid(); save();
          return reply({ ok: true, sub: subOut(s), issue: issueOf(s, subOut(s).charge, b.returnUrl) });
        }
        case 'sub-cancel': {
          const s = st.subs.find((x) => x.id === b.id);
          if (!s) return reply({ ok: false, error: SUB_NOT_FOUND }, 404);
          if (sessionStorage.getItem('mock_busy') === '1') return reply({ ok: false, error: SUB_BUSY }, 409);
          // 카드 등록 전(카드 이름 없음) ready 는 그 구독의 기다리는 첫 신청도 정리(서버 고침 7)
          if (s.state === 'ready' && !s.cardLabel) for (const o of st.orders) if (o.sub === s.id && o.state === 'pending') { o.state = 'canceled'; o.done = Date.now(); }
          if (['ready', 'active', 'failing'].includes(s.state)) Object.assign(s, { state: 'canceled', canceled: Date.now(), nextAt: null });
          save(); return reply({ ok: true, sub: subOut(s) });
        }
      }
      // ── 운영자(서버 v7 — 운영자 앱에서만) ──
      if (!OPS) return reply({ ok: false, error: '미리 보기에서 안 되는 요청' }, 400);   // 앨범 쪽은 Task 10 그대로
      const ops = st.ops;
      const busy = () => sessionStorage.getItem('mock_busy') === '1';
      switch (b.action) {
        case 'ops-orders': return reply({ ok: true, waiting: ops.waiting, recent: ops.recent, billing: ops.billing });
        case 'ops-subs': {   // 켜진 것(active·failing) next_at 오름차순 · today·tomorrow = 한국 날짜
          const on = ops.subs.filter((s) => s.state === 'active' || s.state === 'failing').sort((x, y) => (x.nextAt ?? Infinity) - (y.nextAt ?? Infinity));
          const today = kstDay(Date.now()), days = on.filter((s) => s.nextAt != null).map((s) => kstDay(s.nextAt));
          const late = on.filter((s) => s.nextAt != null && s.nextAt < Date.now() - 15 * 60000).length;   // 서버 counts.late(결제 차례가 15분 넘게 지남)
          return reply({ ok: true, counts: { on: on.length, failing: on.filter((s) => s.state === 'failing').length, today: days.filter((d) => d === today).length, tomorrow: days.filter((d) => d === today + DAY).length, late },
            subs: on.map((s) => ({ id: s.id, nick: s.nick, plan: s.plan, months: s.months, charge: subOut(s).charge, state: s.state, nextAt: s.nextAt ?? null, tries: s.tries || 0, testOnly: s.testOnly === true, cardLabel: s.cardLabel || '', cycle: s.cycle || 0 })) });
        }
        case 'ops-sub-cancel': {
          const s = ops.subs.find((x) => x.id === b.id);
          if (!s) return reply({ ok: false, error: SUB_NOT_FOUND }, 404);
          if (busy()) return reply({ ok: false, error: SUB_BUSY }, 409);
          if (['ready', 'active', 'failing'].includes(s.state)) Object.assign(s, { state: 'canceled', canceled: Date.now(), nextAt: null });
          save(); return reply({ ok: true, sub: subOut(s) });
        }
        case 'ops-sub-now': {
          const s = ops.subs.find((x) => x.id === b.id);
          if (!s) return reply({ ok: false, error: SUB_NOT_FOUND }, 404);
          if (s.testOnly !== true) return reply({ ok: false, error: '테스트 구독만 할 수 있어요.' }, 400);
          if (s.state !== 'active' && s.state !== 'failing') return reply({ ok: false, error: '켜져 있는 정기결제만 할 수 있어요.' }, 409);
          if (busy()) return reply({ ok: false, error: SUB_BUSY }, 409);
          s.nextAt = Date.now(); save(); return reply({ ok: true, sub: subOut(s) });
        }
        case 'ops-confirm': case 'ops-reject': {
          const i = ops.waiting.findIndex((x) => x.id === b.id);
          if (i < 0) return reply({ ok: false, error: b.action === 'ops-confirm' ? '확인할 신청을 찾을 수 없어요(이미 처리했을 수 있어요).' : '신청을 찾을 수 없어요.' }, 404);
          const [o] = ops.waiting.splice(i, 1);
          Object.assign(o, { state: b.action === 'ops-confirm' ? 'paid' : 'rejected', done: Date.now() });
          ops.recent.unshift(o); save();
          return reply({ ok: true, order: o, ...(b.action === 'ops-confirm' ? { until: { [o.plan === 'album' ? 'album' : 'munchkin']: Date.now() + o.months * 30 * DAY } } : {}) });
        }
        case 'ops-billing': ops.billing = { ...ops.billing, bank: b.bank, number: b.number, holder: b.holder, prices: b.prices, year: b.year }; save(); return reply({ ok: true, billing: ops.billing });
        case 'push-list': return reply({ ok: true, devices: ops.devices });
        case 'ops-members': (ops.members || []).slice(0, 2).forEach((m, i) => { m.gifts ??= 2 - i; }); return reply({ ok: true, members: ops.members || [] });
        // 선물 취소(12/30): 밤톨 = 선물 둘(고르기) · 다른 분 = 하나 — 지어낸 값
        case 'ops-gift-list': {
          const jan = Date.parse('2027-01-01T00:00:00+09:00'), D = 86400000;
          const all = [{ id: 'ogift000001', plan: 'bundle', months: 1, pay: 'gift', state: 'paid', created: jan - 2 * D, note: '이벤트 참여', after: { munchkin: jan + 37 * D, album: null } },
            { id: 'ogift000002', plan: 'munchkin', months: 0, pay: 'gift', state: 'paid', created: jan - 9 * D, note: '', after: { munchkin: jan + 60 * D } }];
          return reply({ ok: true, gifts: b.member === ops.members[0].id ? all : all.slice(0, 1) });
        }
        case 'ops-gift-cancel': { const m = ops.members.find((x) => x.id === b.member); m.gifts = (m.gifts || 1) - 1; return reply({ ok: true, member: { ...m } }); }
        case 'ops-gift-plan':
        case 'ops-gift': {   // 서버 ops-gift 와 같은 답 모양(v28 산 요금제 그대로 · 1/1 전이면 1/1 부터 + 30일·360일 · 7일은 이용권마다 · 같은 key 면 again)
          const m = (ops.members || []).find((x) => x.id === b.member);
          if (!m) return reply({ ok: false, error: '회원을 찾을 수 없어요(탈퇴했을 수 있어요).' }, 400);
          if (m.state === 'banned') return reply({ ok: false, error: '이용이 막힌 계정에는 선물할 수 없어요.' }, 400);
          const out = (o, plan, extra = {}) => ({ ok: true, order: o, plan, until: plan === 'album' ? m.ents.album : m.ents.munchkin, ...(plan === 'bundle' ? { albumUntil: m.ents.album } : {}), member: m, ...extra });
          const had = ops.recent.find((o) => o.id === 'o' + b.key);
          if (had) return reply(out(had, had.plan, { again: true }));
          // 산 요금제: 처리한 것에서 그 닉네임의 마지막 돈 낸 신청(선물 뺌) — PRO·PRO로 올리기 = bundle · 추억앨범만 = album · 그 밖 = munchkin · 엠베서더 = bundle
          const last = ops.recent.filter((o) => o.nick === m.nick && o.state === 'paid' && o.pay !== 'gift').sort((a, c) => (c.done || 0) - (a.done || 0))[0];
          const own = m.amb || (last && last.plan !== 'munchkin' && last.plan !== 'album') ? 'bundle' : last?.plan === 'album' ? 'album' : 'munchkin';
          if (b.action === 'ops-gift-plan') return reply({ ok: true, plan: own });
          const plan = b.tier === 'pro' ? 'bundle' : b.tier === 'plus' && own === 'bundle' ? 'munchkin' : own;   // 고른 등급(12/28)
          const add = (cur) => Math.max(Date.now(), cur || 0, Date.parse('2027-01-01T00:00:00+09:00')) + (b.days ? Number(b.days) : Number(b.months) === 12 ? 360 : Number(b.months) * 30) * DAY;   // v27 7일·2개월
          const ents = { ...m.ents };
          for (const p of plan === 'bundle' ? ['munchkin', 'album'] : [plan]) ents[p] = add(m.ents[p]);
          m.ents = ents;
          const main = plan === 'album' ? ents.album : ents.munchkin;
          const o = opsOrder({ id: 'o' + b.key, nick: m.nick, plan, months: b.days ? 0 : Number(b.months), until_to: b.days ? main : null, amount: 0, pay: 'gift', payAt: null, done: Date.now(), note: String(b.note || '') });
          ops.recent.unshift(o); save();
          return reply(out(o, plan));
        }
      }
      return reply({ ok: false, error: '미리 보기에서 안 되는 요청' }, 400);
    }
    return reply({ ok: false, error: '미리 보기' }, 404);
  };

  // 가짜 창(결제창·카드 등록 창 같이 씀): 글 몇 줄 + 단추 셋 — 열린 <dialog> 가 있으면 그 안에(모달 밖은 눌리지 않음), 없으면 body 에
  const fakeWindow = (lines, buttons) => new Promise((resolve) => {
    const wrap = document.createElement('div');
    Object.assign(wrap.style, { position: 'fixed', inset: '0', zIndex: '99', background: 'rgba(0,0,0,.55)', display: 'grid', placeItems: 'center', padding: '16px' });
    const box = document.createElement('div');
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', lines[0]);
    Object.assign(box.style, { background: '#fff', color: '#222', borderRadius: '12px', padding: '20px', width: 'min(360px,100%)', font: '15px/1.5 system-ui,sans-serif', display: 'grid', gap: '10px' });
    lines.forEach((t, i) => { const p = document.createElement('p'); p.textContent = t; p.style.margin = '0'; if (!i) p.style.fontWeight = '700'; box.append(p); });
    for (const [v, t] of buttons) {
      const bt = document.createElement('button'); bt.type = 'button'; bt.textContent = t;
      Object.assign(bt.style, { minHeight: '44px', borderRadius: '8px', border: '1px solid #999', background: v === 'ok' ? '#0095f6' : '#fff', color: v === 'ok' ? '#fff' : '#222', fontWeight: '700', cursor: 'pointer' });
      bt.addEventListener('click', () => { wrap.remove(); resolve(v); });
      box.append(bt);
    }
    wrap.append(box); (document.querySelector('dialog[open]') || document.body).append(wrap);
    box.querySelector('button').focus();
  });
  const who = (c) => `${c?.fullName || ''} · ${c?.phoneNumber || ''} · ${c?.email || ''}`;
  // 가짜 포트원 — 실제 PortOne.requestPayment·requestIssueBillingKey 와 같은 모양으로 답한다(PC: 답 · 휴대폰: redirectUrl 로 넘어감)
  window.__bjMockPortOne = {
    // 가짜 본인인증 창(KG이니시스 통합인증 흉내) — 이름·전화번호를 받지 않고 고르기만
    async requestIdentityVerification(req) {
      const pick = await fakeWindow(['가짜 KG이니시스 통합인증 창 (미리 보기)', '토스·PASS·네이버 등으로 본인인증'], [['ok', '인증하기'], ['cancel', '닫기']]);
      await new Promise((r) => setTimeout(r, 200));
      return pick === 'ok' ? { identityVerificationId: req.identityVerificationId } : { identityVerificationId: req.identityVerificationId, code: 'IDENTITY_VERIFICATION_CANCELLED', message: '본인인증을 그만뒀어요.' };
    },
    async requestPayment(req) {
      const preset = sessionStorage.getItem('mock_pay') || '';
      const mobile = preset.startsWith('mobile-');
      const pick = preset ? preset.replace('mobile-', '') : await fakeWindow(['가짜 KG이니시스 결제창 (미리 보기)', req.orderName, Number(req.totalAmount).toLocaleString('ko-KR') + '원', who(req.customer)], [['ok', '결제하기'], ['fail', '카드 거절'], ['cancel', '닫기']]);
      await new Promise((r) => setTimeout(r, 200));
      if (pick === 'ok' || pick === 'fail') { st.paid[req.paymentId] = pick; save(); }
      const fail = pick === 'cancel' ? { code: 'FAILURE_TYPE_PG', message: '결제를 그만뒀어요.' } : pick === 'fail' ? { code: 'FAILURE_TYPE_PG', message: '카드사에서 결제를 거절했어요. 다른 카드로 다시 해 주세요.' } : null;
      if (mobile) {
        const back = new URL(req.redirectUrl);
        back.searchParams.set('paymentId', req.paymentId);
        back.searchParams.set('transactionType', 'PAYMENT');
        if (fail) { back.searchParams.set('code', fail.code); back.searchParams.set('message', fail.message); }
        location.href = back.href;
        return new Promise(() => {});   // 휴대폰은 페이지가 넘어가 끝나지 않는다
      }
      return fail ? { paymentId: req.paymentId, transactionType: 'PAYMENT', ...fail } : { paymentId: req.paymentId, transactionType: 'PAYMENT', txId: 'tx-mock' };
    },
    async requestIssueBillingKey(req) {
      window.__bjLastIssue = req;   // 시험용: 등록 창에 넘긴 값(이 페이지 메모리에만 — 지어낸 값)
      const preset = sessionStorage.getItem('mock_sub') || '';
      const mobile = preset.startsWith('mobile-');
      const pick = preset ? preset.replace('mobile-', '') : await fakeWindow(['가짜 KG이니시스 카드 등록 창 (미리 보기)', req.issueName, '표시 금액 ' + Number(req.displayAmount).toLocaleString('ko-KR') + '원', who(req.customer)], [['ok', '카드 등록'], ['fail', '카드 거절'], ['cancel', '닫기']]);
      await new Promise((r) => setTimeout(r, 200));
      let billingKey = '';
      if (pick === 'ok') {
        billingKey = 'billing-key-mock-' + rid();
        // 지어낸 카드 이름: 처음 등록은 달빛카드, 카드 바꾸기(이미 달빛카드를 쓰는 중)면 별빛카드
        st.keys[billingKey] = { issueId: req.issueId, label: st.subs.some((x) => x.cardLabel === '달빛카드 ****5678' && x.state !== 'ready') ? '별빛카드 ****4321' : '달빛카드 ****5678' };
        save();
      }
      const fail = pick === 'cancel' ? { code: 'FAILURE_TYPE_PG', message: '카드 등록을 그만뒀어요.' } : pick === 'fail' ? { code: 'FAILURE_TYPE_PG', message: '카드사에서 카드 등록을 거절했어요. 다른 카드로 다시 해 주세요.' } : null;
      if (mobile) {
        const back = new URL(req.redirectUrl);
        back.searchParams.set('transactionType', 'ISSUE_BILLING_KEY');
        if (fail) { back.searchParams.set('code', fail.code); back.searchParams.set('message', fail.message); } else back.searchParams.set('billingKey', billingKey);
        location.href = back.href;
        return new Promise(() => {});
      }
      return fail ? { transactionType: 'ISSUE_BILLING_KEY', ...fail } : { transactionType: 'ISSUE_BILLING_KEY', billingKey };
    }
  };
})();
