// 추억앨범 · 입금 확인(운영자 앱) — 아이폰 홈 화면에 추가해서 쓴다. 푸시 알림은 홈 화면 앱에서만 된다(iOS 16.4+).
// "공지" 탭(2026-12-21): 무무스튜디오·먼치킨 봇 주요공지 쓰기·고치기·사진·지우기·고정·올릴 곳 고르기(12/23) — 함수 bakje-notices.
// 서버: bakje(회원 로그인) · bakje-billing(입금 목록·확인·알림 기기 · "회원" 탭 — 회원 목록·먼치킨 엠베서더 주기·풀기, 2026-11-28 · 이용권 선물 ops-gift — 합침 고침 라운드 1) · 자동 갱신 한눈에·대신 끄기("처리한 것" 맨 위 — 정기결제, 2026-12-07 합침). 세션은 이 앱 저장소(localStorage)에만.
'use strict';
const SB = 'https://aksegkhhugqvvaidgvro.supabase.co/functions/v1/';
// 2026-12-08 요금제 이름(사용자 "그대로"): 요금 코드는 그대로 두고 보이는 이름만 — PLUS = 먼치킨 봇만·추억앨범만 · PRO = 먼치킨 + 추억앨범 + 휴대폰 먼치킨(서버 bakje-billing PLANS 와 같은 글)
const PLAN = { munchkin: '먼치킨 PLUS (봇)', album: '먼치킨 PLUS (추억앨범)', bundle: '먼치킨 PRO', 'add-album': 'PRO로 올리기 (추억앨범 더하기)', 'add-munchkin': 'PRO로 올리기 (먼치킨 봇 더하기)' };
const STATE = { paid: '확인함', rejected: '거절함', canceled: 'DJ가 취소', pending: '기다림', test: '🧪 테스트' };
// 카드 결제(포트원 · KG이니시스) 신청은 운영자가 확인할 것이 없어 "확인할 것"에 오지 않는다 — 지난 신청에만 💳 로 보인다.
//  state test = 테스트 결제(실제 결제 아님, 이용권 없음). 입금자명 자리에는 "카드 결제".
const isCard = (o) => o.pay === 'card';
// 운영자 이용권 선물(pay gift — 합침 고침 라운드 1): 돈 없이 바로 늘어남 · 확인할 것에 안 옴 · 처리한 것에 "🎁 선물"(메모는 운영자에게만)
const isGift = (o) => o.pay === 'gift';
const payerText = (o) => (isCard(o) ? '카드 결제' : isGift(o) ? '선물' : o.payer);
// 돈이 들어왔는데 이용권을 주지 않은 카드 신청(취소한 뒤 결제됨 · 금액이 다름): payAt 이 있고 결제됨·테스트가 아님 → 포트원 콘솔에서 환불 확인
const refundCheck = (o) => isCard(o) && o.payAt && o.state !== 'paid' && o.state !== 'test';
const stateText = (o) => (refundCheck(o) ? '⚠️ 환불 확인' : isCard(o) && o.state === 'paid' ? '💳 결제됨' : isGift(o) ? (o.state === 'canceled' ? '🎁 선물 취소' : '🎁 선물') : STATE[o.state] || o.state);
const app = document.getElementById('app');
const ls = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} }
};
// 화면(탭) — 주소 끝 #msgs 처럼 열면 그 화면부터(운영자 메시지 확인 알림을 누르면 /ops/#msgs, 2026-11-28)
// 베타 탭은 2026-12-09 없앰(사용자 "베타테스터 신청도 전부 없애고" — 추억앨범은 12월 31일까지 누구나 무료) · 옛 #beta 주소는 확인할 것으로
const TABS = { wait: '확인할 것', done: '처리한 것', mem: '회원', msgs: '보낸 메시지', news: '공지', set: '설정' };
const tabOfHash = () => { const k = location.hash.slice(1); return Object.hasOwn(TABS, k) ? k : 'wait'; };
const S = { session: ls.get('ops_session'), me: null, tab: tabOfHash(), data: null, busy: false, devices: null, members: null, membersErr: '', mFilter: 'all', mQuery: '',
  msgs: null, msgsErr: '', drafts: {}, subs: null, news: null, newsErr: '' };

// ---------- 작은 도구 ----------
// 안내 글 줄바꿈(2026-11-23 사용자 "글들이 줄바꿈 없이 난해해 보여"): 글은 그대로 두고 한글 문장 끝(. ? !) 뒤 빈칸에서 줄을 나눈다.
//  h(…, { lines: '…' }) 로 쓴다. 사용자 글(댓글·소개·캡션)에는 쓰지 않는다.
const SENTENCE_END = /(?<=[가-힣"”')\]][.?!])\s+/;
function linesOf(s) {
  const box = document.createElement('span');
  box.className = 'lines';
  String(s).split(SENTENCE_END).forEach((x, i) => { if (i) box.append(document.createElement('br')); box.append(x); });
  return box;
}
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'text') el.textContent = v;
    else if (k === 'lines') el.append(linesOf(v));
    else if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : String(kid));
  return el;
}
// 작은 그림(선 아이콘 — 글자색을 따라감). 아래 탭 막대·머리 단추에 쓴다(2026-11-28 휴대폰 정리).
const ICONS = {
  wait: ['M3.5 13.5h4.8l1.6 3h4.2l1.6-3h4.8', 'M6 5h12l2.5 8.5V19H3.5v-5.5z'],
  done: ['M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z', 'M8 12.4l2.8 2.8L16.2 9.6'],
  mem: ['M9 4.8a3.2 3.2 0 1 0 0 6.4a3.2 3.2 0 1 0 0-6.4z', 'M3 19.2c.5-3.2 2.9-5.2 6-5.2s5.5 2 6 5.2', 'M16.3 6.4a2.6 2.6 0 1 1 0 5.2', 'M17.2 14.2c2.1.3 3.5 1.9 3.9 4.6'],
  msgs: ['M5.5 5.5h13a2.5 2.5 0 0 1 2.5 2.5v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16V8a2.5 2.5 0 0 1 2.5-2.5z', 'M3.6 7.4l8.4 6.1 8.4-6.1'],
  set: ['M4 7h9', 'M18 7h2', 'M4 17h3', 'M12 17h8', 'M15.5 4.8a2.2 2.2 0 1 0 0 4.4a2.2 2.2 0 1 0 0-4.4z', 'M9.5 14.8a2.2 2.2 0 1 0 0 4.4a2.2 2.2 0 1 0 0-4.4z'],
  refresh: ['M19.5 12a7.5 7.5 0 1 1-2.2-5.3', 'M19.8 4.2v4.6h-4.6'],
  news: ['M4 10v4a1 1 0 0 0 1 1h2l6 4V5L7 9H5a1 1 0 0 0-1 1z', 'M16.5 9.2a3.6 3.6 0 0 1 0 5.6', 'M19 6.8a7 7 0 0 1 0 10.4']
};
function icon(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('class', 'ico');
  for (const d of ICONS[name] || []) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); svg.append(p); }
  return svg;
}
// 한 줄 정보(가입 방법 · 가입한 날 · 최근…): 조각마다 묶어서 좁은 화면에서도 조각 가운데서 끊기지 않게
const meta = (cls, parts) => { const list = parts.filter(Boolean); return list.length ? h('p', { class: 'meta ' + cls }, list.map((t) => h('span', { text: t }))) : null; };
const won = (n) => Number(n || 0).toLocaleString('ko-KR') + '원';
const day = (ms) => { const d = new Date(Number(ms)); return `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`; };
const ymd = (ms) => { const d = new Date(Number(ms)); return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`; };   // 좁은 칸용(연결한 날)
// 끝나는 날 글(합침 고침 라운드 1 — 1/1 미리 해 보기 ③ #6·#12): 이용권·앨범 기간은 "그 순간까지"라 끝 − 1ms 의 한국 날짜로 보인다
//  (1/1 전 1개월 = 1/31 0시에 끝 → "2027. 1. 30.까지" · 12/31 23:59:59 끝 → "12. 31.") · 폰·PC 시간대와 상관없이 · 먼치킨홈 album.js·app.js·ops.js 같은 글
const endDay = (ms) => { const d = new Date(Number(ms) - 1 + 9 * 3600000); return `${d.getUTCFullYear()}. ${d.getUTCMonth() + 1}. ${d.getUTCDate()}.`; };
const mdhm = (ms) => { const d = new Date(Number(ms)); return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };
const when = (ms) => {
  const s = Math.round((Date.now() - Number(ms)) / 1000);
  if (s < 60) return '방금';
  if (s < 3600) return Math.floor(s / 60) + '분 전';
  if (s < 86400) return Math.floor(s / 3600) + '시간 전';
  const d = new Date(Number(ms));
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const period = (o) => (o.months ? (o.months === 12 ? '1년' : o.months + '개월') : `${endDay(o.until_to)}까지`);
// 한국 날짜(폰 시간대와 상관없이 — 자동 결제는 한국 시각으로 잡힌다)
const kday = (ms) => { const d = new Date(Number(ms) + 9 * 3600000); return `${d.getUTCFullYear()}. ${d.getUTCMonth() + 1}. ${d.getUTCDate()}.`; };
// 자동 갱신 회차 신청이면 "🔁 n회차 · "(정기결제 v7 orderOut.sub·subCycle)
const cycleText = (o) => (o.sub ? (o.subCycle ? `🔁 ${o.subCycle}회차 · ` : '🔁 ') : '');
// 새 추억앨범 신청(앨범이 없는 DJ 가 먼치킨.com/album 에서): 입금을 확인하면 앨범·주소가 바로 만들어진다
const newAlbumLine = (o) => (o.newAlbum ? `📚 새 추억앨범 · ${o.newAlbum.label}.먼치킨.com · ${o.newAlbum.name}` : '');
// 현금영수증(2026-11-25): DJ 가 "입금했어요" 때 적은 번호(서버 ops-orders 만 줌 — 숫자만). 입금을 확인한 뒤 손택스로 발급한다. 없으면 아무것도 안 보임.
//  보기 좋게 하이픈: 휴대폰 010-1234-5678 · 사업자등록번호 123-45-67890 · 현금영수증 카드 번호 4자리씩. [번호 복사]는 숫자만.
const RECEIPT = { personal: '소득공제', business: '지출증빙' };
const receiptOf = (o) => (o.receipt && Object.hasOwn(RECEIPT, o.receipt.kind) &&/^[0-9]+$/.test(String(o.receipt.number || '')) ? o.receipt : null);
function receiptNo(r) {
  const n = String(r.number);
  if (r.kind === 'business' && n.length === 10) return `${n.slice(0, 3)}-${n.slice(3, 5)}-${n.slice(5)}`;
  if (/^01[0-9]{8,9}$/.test(n)) return `${n.slice(0, 3)}-${n.slice(3, n.length - 4)}-${n.slice(-4)}`;
  return n.match(/.{1,4}/g).join('-');
}
const receiptText = (r) => `🧾 ${RECEIPT[r.kind]} ${receiptNo(r)}`;
const copyReceipt = (r) => copy(r.number, '현금영수증 번호');
let toastTimer = 0;
function toast(text, bad = false) {
  const t = document.getElementById('toast');
  t.textContent = text; t.className = bad ? 'bad' : ''; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
}
async function copy(text, label) {
  try { await navigator.clipboard.writeText(text); toast(`${label} 복사했어요`); } catch { toast('복사하지 못했어요', true); }
}
const standalone = () => window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const pushReady = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

class Fail extends Error { constructor(status, message) { super(message); this.status = status; } }
async function call(fn, body, timeout = 20000) {
  let r;
  const sent = S.session;   // 이 요청에 실은 로그인 표
  try {
    r = await fetch(SB + fn, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(sent ? { 'x-bj-session': sent } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
  } catch { throw new Fail(0, '인터넷 연결을 확인해 주세요.'); }
  const j = await r.json().catch(() => null);
  // 늦게 온 옛 로그인의 답은 지금 로그인을 풀지 않는다(2026-12-25)
  if (r.status === 401 && sent) { if (S.session === sent) signOut(); throw new Fail(401, '다시 로그인해 주세요.'); }
  if (!r.ok || !j?.ok) throw new Fail(r.status, j?.error || '잠시 문제가 생겼어요.');
  return j;
}
const bill = (action, extra = {}) => call('bakje-billing', { action, ...extra });

// 확인 창(<dialog>)
//  fields(2026-11-29 엠베서더 앨범 주소): [{key, label, value, placeholder, suffix, hint, max}] — 있으면 답이 {value: input 칸 글, [key]: 그 칸 글} 모양
// choice(합침 고침 라운드 1 — 이용권 선물): {key, label, options: [[값, 글]…], value} → 둘 중 하나 고르기(작은 탭 모양 · 라디오) — 답 {value, [key]: 고른 값, …fields} · 여러 칸이면 배열(12/28)
function ask({ title, lines = [], ok = '확인', cancel = '취소', danger = false, input = null, fields = null, choice = null }) {
  return new Promise((resolve) => {
    const field = input ? h('input', { class: 'field', type: 'text', placeholder: input, maxlength: '200' }) : null;
    const choices = choice ? [].concat(choice) : [], picked = {};
    const segs = choices.map((c) => {
      const seg = h('div', { class: 'seg small-seg' + (c.stack ? ' stack' : ''), role: 'radiogroup', 'aria-label': c.label });
      picked[c.key] = String(c.value);
      for (const [v, label] of c.options) {
        const b = h('button', { type: 'button', role: 'radio', class: v === picked[c.key] ? 'on' : '', 'aria-checked': String(v === picked[c.key]), text: label,
          onclick: () => { picked[c.key] = v; for (const x of seg.children) { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-checked', String(on)); } } });
        seg.append(b);
      }
      return h('div', { class: 'ask-field' }, h('span', { class: 'small', text: c.label }), seg);
    });
    const extra = (fields || []).map((f) => ({ ...f, el: h('input', { class: 'field', type: 'text', placeholder: f.placeholder || '', maxlength: String(f.max || 200), value: f.value || '', autocomplete: 'off' }) }));
    const dlg = h('dialog', { class: 'sheet' },
      h('h2', { text: title }),
      ...lines.map((l) => h('p', { lines: l })),
      ...segs,
      ...extra.map((f) => h('label', { class: 'ask-field' },
        h('span', { class: 'small', text: f.label }),
        f.suffix ? h('span', { class: 'with-suffix' }, f.el, h('span', { class: 'muted', text: f.suffix })) : f.el,
        f.hint ? h('span', { class: 'muted small', text: f.hint }) : null)),
      field,
      h('div', { class: 'sheet-btns' },
        h('button', { class: 'btn', type: 'button', text: cancel, onclick: () => dlg.close('') }),
        h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), type: 'button', text: ok, onclick: () => dlg.close('ok') })));
    const answer = () => (fields || choice ? { value: field ? field.value.trim() : '', ...picked, ...Object.fromEntries(extra.map((f) => [f.key, f.el.value.trim()])) } : (field ? field.value.trim() : true));
    dlg.addEventListener('close', () => { dlg.remove(); resolve(dlg.returnValue === 'ok' ? answer() : null); });
    document.body.append(dlg);
    dlg.showModal();
    segs[0]?.querySelector('.on')?.focus();   // 창이 열리면 첫 칸이 아니라 골라진 칸에 테두리(다른 등급을 고른 것처럼 보이지 않게)
  });
}

// ---------- 화면 ----------
function render() {
  const refocus = keepFocus();
  app.replaceChildren();
  document.body.classList.remove('tabs-on');
  if (!standalone() && isIOS() && !ls.get('ops_skip_install')) return app.append(installView());
  if (!S.session) return app.append(loginView());
  document.body.classList.add('tabs-on');
  const view = { wait: waitView, done: doneView, mem: membersView, msgs: msgsView, news: newsView }[S.tab] || settingsView;
  app.append(header(), view(), tabs());
  refocus();
}
// 1분마다 다시 그려도 쓰던 찾기 칸은 그대로(글자·커서 자리)
function keepFocus() {
  const el = document.activeElement, key = el?.dataset?.keep;
  if (!key) return () => {};
  const [a, b] = [el.selectionStart, el.selectionEnd];
  return () => { const n = app.querySelector(`[data-keep="${key}"]`); if (n) { n.focus({ preventScroll: true }); try { n.setSelectionRange(a, b); } catch {} } };
}
// 탭 옮기기: 주소 끝(#)도 맞춘다(새로 고쳐도 그 화면) · 그 화면 데이터를 부른다 · 맨 위로
function go(key) {
  if (!Object.hasOwn(TABS, key)) key = 'wait';
  const same = S.tab === key;
  S.tab = key;
  try { history.replaceState(null, '', key === 'wait' ? location.pathname + location.search : '#' + key); } catch {}
  render();
  if (!same) scrollTo(0, 0);
  if (key === 'mem') loadMembers().then(render);
  if (key === 'msgs') loadMsgs().then(render);
  if (key === 'news') loadNews().then(render);
}
addEventListener('hashchange', () => { const k = tabOfHash(); if (k !== S.tab) go(k); });

function installView() {
  return h('section', { class: 'install' },
    h('img', { class: 'app-icon', src: 'icon-180.png', alt: '' }),
    h('h1', { text: '입금 확인 앱 설치' }),
    h('p', { class: 'muted', lines: '홈 화면에 추가해야 입금 알림(푸시)을 받을 수 있어요. 스토어에서 받지 않아도 돼요.' }),
    h('ol', { class: 'steps' },
      h('li', null, h('b', { text: '아래쪽 가운데 ' }), h('span', { class: 'share-ico', 'aria-hidden': 'true', text: '⬆︎' }), h('b', { text: ' 공유 단추' }), '를 눌러요'),
      h('li', null, '목록을 내려 ', h('b', { text: '"홈 화면에 추가"' }), '를 눌러요'),
      h('li', null, h('b', { text: '"웹 앱으로 열기"' }), '가 켜져 있는지 보고 오른쪽 위 ', h('b', { text: '추가' }), '를 눌러요'),
      h('li', null, '홈 화면의 ', h('b', { text: '입금 확인' }), ' 아이콘으로 열어요')),
    h('button', { class: 'link', type: 'button', text: '설치하지 않고 여기서 보기(알림은 안 와요)', onclick: () => { ls.set('ops_skip_install', '1'); render(); } }));
}

function loginView() {
  const id = h('input', { class: 'field', type: 'text', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', placeholder: '아이디', required: true });
  const pw = h('input', { class: 'field', type: 'password', autocomplete: 'current-password', placeholder: '비밀번호', required: true });
  const msg = h('p', { class: 'error', role: 'alert' });
  const btn = h('button', { class: 'btn primary wide', type: 'submit', text: '로그인' });
  const form = h('form', { class: 'login', onsubmit: async (e) => {
    e.preventDefault();
    if (S.busy) return;
    S.busy = true; btn.disabled = true; msg.textContent = '';
    try {
      const j = await call('bakje/member', { action: 'login', loginId: id.value.trim(), password: pw.value });
      S.session = j.session;
      const info = await bill('info');
      if (!info.admin) { S.session = null; throw new Fail(403, '운영자 계정이 아니에요.'); }
      ls.set('ops_session', S.session);
      S.me = j.member;
      await load();
      syncPush();
    } catch (err) { msg.textContent = err.message; }
    S.busy = false; btn.disabled = false;
  } },
    h('img', { class: 'app-icon', src: 'icon-180.png', alt: '' }),
    h('h1', { text: '입금 확인' }),
    h('p', { class: 'muted', text: '먼치킨 계정(운영자)으로 로그인해 주세요.' }),
    id, pw, msg, btn);
  return form;
}

// 머리: 지금 화면 이름(크게) · 운영자 이름 · [새로 고침] [설정](2026-11-28 휴대폰 정리 — 탭은 아래 막대로, 설정은 여기로)
function header() {
  const n = (S.data?.waiting || []).filter((o) => o.sent).length;
  return h('header', { class: 'top' },
    h('div', { class: 'top-text' }, h('h1', { text: TABS[S.tab] }), h('p', { class: 'muted small', text: S.me ? `입금 확인 · ${S.me.nickname || '운영자'}` : '입금 확인' })),
    h('div', { class: 'top-btns' },
      h('button', { class: 'round', type: 'button', 'aria-label': '새로 고침', onclick: () => load(true) }, h('span', { class: 'ico-wrap' + (S.busy ? ' spin' : '') }, icon('refresh'))),
      h('button', { class: 'round' + (S.tab === 'set' ? ' on' : ''), type: 'button', 'aria-label': '설정', 'aria-pressed': String(S.tab === 'set'), onclick: () => go('set') }, icon('set'))),
    n ? h('span', { class: 'sr-only', text: `입금했다고 한 신청 ${n}개` }) : null);
}

// 아래 탭 막대(엄지 닿는 곳) — 그림 + 이름 + 기다리는 수
function tabs() {
  const n = (S.data?.waiting || []).length;
  const tab = (key, label, count = 0) => h('button', { type: 'button', class: 'tab' + (S.tab === key ? ' on' : ''), 'aria-current': S.tab === key ? 'page' : null,
    'aria-label': count ? `${label}, ${count}개` : label, onclick: () => go(key) },
    h('span', { class: 'tab-ico' }, icon(key), count ? h('span', { class: 'badge', 'aria-hidden': 'true', text: count > 99 ? '99+' : String(count) }) : null),
    h('span', { class: 'tab-label', text: label }));
  return h('nav', { class: 'tabbar', 'aria-label': '화면 고르기' },
    h('div', { class: 'tabbar-in' }, tab('wait', '확인할 것', n), tab('done', '처리한 것'), tab('mem', '회원'), tab('msgs', '메시지'), tab('news', '공지')));
}

function waitView() {
  if (!S.data) return h('p', { class: 'empty', text: '불러오는 중이에요…' });
  const list = [...S.data.waiting].sort((a, b) => (b.sent ? 1 : 0) - (a.sent ? 1 : 0) || (a.sent || a.created) - (b.sent || b.created));
  if (!list.length) return h('div', { class: 'empty' }, h('p', { class: 'big', text: '✓' }), h('p', { text: '확인할 입금이 없어요.' }));
  return h('section', { class: 'list' }, list.map(orderCard));
}

function orderCard(o) {
  const r = receiptOf(o);
  return h('article', { class: 'card' + (o.sent ? ' sent' : '') },
    h('div', { class: 'card-top' },
      h('span', { class: 'chip ' + (o.sent ? 'green' : 'gray'), text: o.sent ? `입금했어요 · ${when(o.sent)}` : `신청만 함 · ${when(o.created)}` }),
      h('span', { class: 'muted small', text: o.nick || '(닉네임 없음)' })),
    h('p', { class: 'amount', text: won(o.amount) }),
    // 입금자명: 이름표 위 · 이름 아래(긴 이름도 한 줄 전체 폭 — 현금영수증 칸과 같은 모양)
    h('button', { class: 'payer', type: 'button', 'aria-label': `입금자명 ${o.payer} — 복사`, onclick: () => copy(o.payer, '입금자명') },
      h('span', { class: 'rc' }, h('span', { class: 'muted small', text: '입금자명' }), h('b', { text: o.payer })), h('span', { class: 'copy', text: '복사' })),
    // 현금영수증 번호(입금자명 칸과 같은 모양 — 누르면 숫자만 복사)
    r ? h('button', { class: 'payer receipt', type: 'button', 'aria-label': `${receiptText(r)} — 번호 복사`, onclick: () => copyReceipt(r) },
      h('span', { class: 'rc' }, h('span', { class: 'muted small', text: `🧾 ${RECEIPT[r.kind]}` }), h('b', { text: receiptNo(r) })), h('span', { class: 'copy', text: '번호 복사' })) : null,
    h('p', { class: 'plan', text: `${PLAN[o.plan] || o.plan} · ${period(o)}${o.album ? ' · 앨범 ' + o.album : ''}` }),
    o.newAlbum ? h('p', { class: 'plan new-album', text: newAlbumLine(o) }) : null,
    h('div', { class: 'card-btns' },
      h('button', { class: 'btn', type: 'button', text: '거절', onclick: () => reject(o) }),
      h('button', { class: 'btn primary', type: 'button', text: '입금 확인', onclick: () => confirmPaid(o) })));
}

async function confirmPaid(o) {
  const yes = await ask({ title: '입금이 들어왔나요?', ok: o.newAlbum ? '들어왔어요 · 앨범 만들기' : '들어왔어요 · 기간 늘리기', cancel: '아직',
    lines: [`토스뱅크에서 입금자명 "${o.payer}", ${won(o.amount)}이 들어왔는지 확인해 주세요.`, `${o.nick || 'DJ'} · ${PLAN[o.plan] || o.plan} ${period(o)}`,
      ...(o.newAlbum ? [newAlbumLine(o), '입금을 확인하면 앨범과 주소가 바로 만들어져요.'] : []),
      ...(receiptOf(o) ? [`${receiptText(receiptOf(o))} — 확인한 뒤 현금영수증을 발급해 주세요.`] : [])] });
  if (!yes) return;
  try {
    const j = await bill('ops-confirm', { id: o.id });
    const u = j.until || {};
    const parts = [u.munchkin ? `먼치킨 ${endDay(u.munchkin)}까지` : '', u.album ? `추억앨범 ${endDay(u.album)}까지` : ''].filter(Boolean);
    if (j.order?.newAlbum) parts.unshift(`앨범을 만들었어요 · ${j.order.newAlbum.label}.먼치킨.com`);
    toast(`확인했어요 · ${parts.join(' · ') || '기간을 늘렸어요'}`);
    await load();
  } catch (err) { toast(err.message, true); }
}

async function reject(o) {
  const note = await ask({ title: '이 신청을 거절할까요?', danger: true, ok: '거절', cancel: '닫기', input: '까닭(DJ에게 보여요, 비워도 돼요)',
    lines: [`${o.nick || 'DJ'} · ${won(o.amount)} · 입금자명 ${o.payer}`] });
  if (note == null) return;
  try { await bill('ops-reject', { id: o.id, note }); toast('거절했어요'); await load(); } catch (err) { toast(err.message, true); }
}

function doneView() {
  const list = S.data?.recent || [];
  // 한 장: 위 줄 = 상태 · 처리한 때, 아래 = 금액·입금자 · DJ·이용권(전체 폭 — 좁은 오른쪽 칸에서 날짜가 두 줄로 깨지던 것, 11/28)
  //  맨 위에 자동 갱신 한 줄·목록(subsView — 정기결제, 2026-12-07 합침) · 자동 갱신 회차 신청은 "🔁 N회차"
  return h('div', null, subsView(),
    !list.length ? h('p', { class: 'empty', text: '아직 처리한 신청이 없어요.' })
    : h('section', { class: 'list' }, list.map((o) => {
      const r = receiptOf(o);
      return h('article', { class: 'card slim' },
        h('div', { class: 'card-top' }, h('span', { class: 'chip ' + (o.state === 'paid' ? 'green' : 'gray'), text: stateText(o) }), h('span', { class: 'muted small', text: o.done ? when(o.done) : '' })),
        h('b', { class: 'slim-title', text: `${won(o.amount)} · ${payerText(o)}` }),
        meta('muted small', [isCard(o) ? '💳 카드' : '', cycleText(o).replace(/ · $/, '').trim(), o.nick, `${PLAN[o.plan] || o.plan} ${period(o)}`, isGift(o) && o.note ? '메모 ' + o.note : '']),
        o.newAlbum ? h('p', { class: 'muted small', text: newAlbumLine(o) }) : null,
        r ? h('div', { class: 'slim-row' }, h('p', { class: 'muted small', text: receiptText(r) }),
          h('button', { class: 'btn small', type: 'button', text: '번호 복사', 'aria-label': `${receiptText(r)} — 번호 복사`, onclick: () => copyReceipt(r) })) : null);
    })));
}

// ---------- 자동 갱신(정기결제 — 서버 bakje-billing v7 ops-subs·ops-sub-cancel·ops-sub-now) ----------
// "처리한 것" 맨 위: 한 줄(켜진 수·실패 중·오늘 결제 예정) + 켜진 목록(다음 결제가 빠른 차례, 200개까지).
//  DJ 가 연락으로 해지를 부탁하면 [자동 갱신 끄기]로 대신 끈다. 🧪 테스트 구독만 [다음 결제를 지금으로](다음 자동 결제 차례에 결제).
//  카드는 가려진 이름(cardLabel)만 — 빌링키·결제하는 분 이름·연락처는 서버가 주지 않는다.
function subsView() {
  const d = S.subs;
  if (!d) return null;   // 아직 불러오지 않음
  if (d.error) return h('h2', { class: 'sub-sum error', text: `🔁 자동 갱신을 불러오지 못했어요 · ${d.error}` });
  const c = d.counts || {};
  // 결제 늦음(서버 counts.late — 결제 차례가 15분 넘게 지났는데 아직 켜짐·실패 중: 예약 작업이 멈췄거나 밀림 · 전체 검토 고침 6) — 있을 때만 붙임
  const sum = h('h2', { class: 'sub-sum', text: `🔁 자동 갱신 ${c.on || 0}명 · 실패 중 ${c.failing || 0} · 오늘 결제 예정 ${c.today || 0}${c.late > 0 ? ` · ⚠️ 결제 늦음 ${c.late}` : ''}` });
  if (!d.subs?.length) return sum;
  return [sum, h('div', { class: 'group' }, d.subs.map(subRow))];
}

function subRow(s) {
  const failing = s.state === 'failing';
  return h('div', { class: 'dev sub-row' },
    h('div', null,
      h('b', { text: `${won(s.charge)} · ${s.nick || '(닉네임 없음)'}` }),
      h('p', { class: 'muted small', text: `${PLAN[s.plan] || s.plan} ${period(s)}${s.cardLabel ? ' · ' + s.cardLabel : ''}` }),
      s.nextAt ? h('p', { class: 'muted small', text: `다음 결제 ${kday(s.nextAt)}` }) : null),
    h('div', { class: 'right' },
      h('span', { class: 'chip ' + (failing ? 'gray' : 'green'), text: failing ? `⚠️ 실패 ${s.tries}번` : '켜짐' }),
      s.testOnly ? h('span', { class: 'chip gray', text: STATE.test }) : null),
    h('div', { class: 'sub-btns' },
      h('button', { class: 'btn small', type: 'button', text: '자동 갱신 끄기', onclick: () => cancelSub(s) }),
      s.testOnly ? h('button', { class: 'btn small', type: 'button', text: '다음 결제를 지금으로', onclick: (e) => subNow(s, e.currentTarget) }) : null));
}

async function cancelSub(s) {
  const yes = await ask({ title: '자동 갱신을 끌까요?', danger: true, ok: '자동 갱신 끄기', cancel: '닫기',
    lines: [`${s.nick || 'DJ'} · ${PLAN[s.plan] || s.plan} ${period(s)} · ${won(s.charge)}`, '다음 결제부터 멈추고 등록한 카드도 지워요.', '남은 이용 기간은 그대로예요.', '다시 켜려면 DJ가 새로 켜야 해요.'] });
  if (!yes) return;
  try { await bill('ops-sub-cancel', { id: s.id }); toast('자동 갱신을 껐어요'); } catch (err) { toast(err.message, true); }
  await reload();
}

async function subNow(s, btn) {
  btn.disabled = true;
  try { await bill('ops-sub-now', { id: s.id }); toast('다음 결제를 지금으로 바꿨어요 · 10분 안에 결제돼요'); } catch (err) { toast(err.message, true); btn.disabled = false; }
  await reload();
}

// 작은 도구(옛 베타 구역에 있던 것 — 회원·메시지 탭이 같이 씀)
const md = (ms) => { const d = new Date(Number(ms)); return `${d.getMonth() + 1}월 ${d.getDate()}일`; };
let acting = null;   // 지금 처리 중인 일 { id, kind } — 두 번 누르기 막기

// 설정 본문은 주기적으로 다시 그려진다. 편집 중인 문구는 별도 창에 유지한다.
async function editFreeChat() {
  if (document.querySelector('.free-chat-edit')) return;
  const title = h('h2', { id: 'free-chat-title', text: '무료 방송 안내 문구' });
  const dlg = h('dialog', { class: 'sheet free-chat-edit', 'aria-labelledby': title.id }, title);
  const dismiss = () => { dlg.close(); dlg.remove(); };
  const cancel = h('button', { type: 'button', class: 'btn', text: '취소', onclick: dismiss });
  const info = h('p', { class: 'hint', text: '문구를 불러오는 중이에요.' });
  const error = h('p', { role: 'alert', class: 'error', hidden: true });
  const save = h('button', { type: 'button', class: 'btn primary', text: '저장', disabled: true });
  dlg.append(info, error, h('div', { class: 'sheet-btns' }, cancel, save));
  dlg.addEventListener('cancel', e => { e.preventDefault(); if (!cancel.disabled) dismiss(); });
  document.body.append(dlg);
  dlg.showModal();
  try {
    const {freeChat, defaults} = await bill('ops-free-chat');
    if (!dlg.open) return;
    info.replaceChildren(linesOf('앱이 이용권을 다시 확인하면 바뀌어요. 보통 30분 안에 반영돼요.'));
    const fields = {};
    for (const [key, label] of [['bot','먼치킨 봇'],['studio','MUMU Studio']]) {
      const id = 'free-chat-' + key;
      const box = h('textarea', { class: 'field', rows: 3, id, maxlength: 195, spellcheck: 'false' });
      box.value = freeChat[key];
      fields[key] = box;
      const reset = h('button', { type: 'button', text: '기본 문구로', 'aria-label': label + ' 기본 문구로',
        onclick: () => { if (!box.disabled) { box.value = defaults[key]; box.focus(); } } });
      error.before(h('div', { class: 'ask-field' },
        h('div', { class: 'free-chat-line' }, h('label', { for: id, text: label }), reset), box));
    }
    save.disabled = false;
    save.onclick = async () => {
      error.hidden = true;
      const value = {};
      for (const [key, box] of Object.entries(fields)) {
        if (!box.value.trim() || box.value.trim().length > 195 || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(box.value)) {
          error.textContent = '각 문구를 한 줄로 195자 이내로 입력해 주세요.';
          error.hidden = false; box.focus(); return;
        }
        value[key] = box.value.trim();
      }
      const controls = dlg.querySelectorAll('button,textarea');
      controls.forEach(el => { el.disabled = true; });
      try {
        await bill('ops-free-chat-save', {freeChat: value});
        dismiss();
        toast('무료 방송 안내 문구를 저장했어요.');
      } catch (err) {
        controls.forEach(el => { el.disabled = false; });
        error.textContent = err.message;
        error.hidden = false;
      }
    };
  } catch (err) {
    info.textContent = '문구를 불러오지 못했어요.';
    error.textContent = err.message;
    error.hidden = false; cancel.textContent = '닫기';
  }
}
function settingsView() {
  const wrap = h('section', { class: 'settings' });
  // 알림
  const perm = pushReady() ? Notification.permission : 'unsupported';
  const devs = S.devices;
  const mine = ls.get('ops_push_id');
  wrap.append(h('h2', { text: '알림' }),
    h('div', { class: 'group' },
      h('p', { class: 'small', lines: !pushReady() ? (isIOS() && !standalone() ? '홈 화면에 추가한 앱에서만 알림을 켤 수 있어요.' : '이 기기에서는 알림을 쓸 수 없어요.')
        : perm === 'granted' ? 'DJ가 "입금했어요"를 누르거나 운영자 메시지를 확인하면 이 폰으로 알림이 와요.'
        : perm === 'denied' ? '알림이 꺼져 있어요. 아이폰 설정 › 알림 › 입금 확인 에서 켜 주세요.'
        : '알림을 켜면 DJ가 입금했을 때 바로 알려 드려요.' }),
      pushReady() && perm !== 'denied' ? h('button', { class: 'btn primary wide', type: 'button', text: perm === 'granted' && mine ? '알림 다시 연결' : '알림 켜기', onclick: () => enablePush(true) }) : null,
      perm === 'granted' && mine ? h('button', { class: 'btn wide', type: 'button', text: '시험 알림 보내기', onclick: testPush }) : null),
    h('h2', { text: '알림 받는 기기' }),
    h('div', { class: 'group' },
      !devs ? h('p', { class: 'muted small', text: '불러오는 중이에요…' })
        : !devs.length ? h('p', { class: 'muted small', text: '아직 없어요.' })
        : devs.map((d) => h('div', { class: 'dev' },
          h('div', { class: 'dev-text' }, h('b', { text: d.label + (d.id === mine ? ' (이 폰)' : '') }), meta('muted small', [`연결 ${ymd(d.created)}`, d.ok ? '마지막 알림 ' + when(d.ok) : ''])),
          h('button', { class: 'btn small', type: 'button', text: '지우기', 'aria-label': `${d.label} 지우기`, onclick: () => removeDevice(d) }))),
      h('p', { class: 'muted small', lines: '폰을 바꾸면: 새 폰에서 이 앱을 다시 홈 화면에 추가 → 로그인 → 알림 켜기. 예전 폰은 여기서 지우면 돼요(앱을 지운 폰은 저절로 빠져요).' })));
  wrap.append(h('h2', { text: '무료 방송 안내' }),
    h('div', { class: 'group' },
      h('p', { class: 'small', text: '무료 버전에서 방송을 시작할 때 한 번, 이후 10분마다 채팅으로 안내해요.' }),
      h('button', { class: 'btn tonal', type: 'button', text: '안내 문구 변경', onclick: editFreeChat })));
  // 계좌·가격
  const b = S.data?.billing;
  if (b) {
    const f = (label, name, value, type = 'text') => h('label', { class: 'f' }, h('span', { text: label }), h('input', { class: 'field', name, value: value ?? '', type, inputmode: type === 'number' ? 'numeric' : null }));
    const form = h('form', { class: 'group', onsubmit: async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(form));
      const n = (k) => Number(v[k] || 0);
      try {
        await bill('ops-billing', { bank: v.bank, number: v.number, holder: v.holder,
          prices: { munchkin: n('pm'), album: n('pa'), bundle: n('pb') }, year: { munchkin: n('ym'), album: n('ya'), bundle: n('yb') } });
        toast('저장했어요'); await load();
      } catch (err) { toast(err.message, true); }
    } },
      f('은행', 'bank', b.bank), f('계좌번호', 'number', b.number), f('예금주', 'holder', b.holder),
      h('p', { class: 'muted small', text: '한 달 값(0이면 "준비 중")' }),
      h('div', { class: 'grid3' }, f('PLUS 봇', 'pm', b.prices.munchkin, 'number'), f('PLUS 추억앨범', 'pa', b.prices.album, 'number'), f('PRO', 'pb', b.prices.bundle, 'number')),
      h('p', { class: 'muted small', text: '1년 한 번에(비우면 한 달 값 × 12)' }),
      h('div', { class: 'grid3' }, f('PLUS 봇', 'ym', b.year.munchkin || '', 'number'), f('PLUS 추억앨범', 'ya', b.year.album || '', 'number'), f('PRO', 'yb', b.year.bundle || '', 'number')),
      h('button', { class: 'btn primary wide', type: 'submit', text: '계좌·가격 저장' }));
    wrap.append(h('h2', { text: '계좌·가격' }), form);
  }
  wrap.append(h('h2', { text: '계정' }),
    h('div', { class: 'group' },
      h('p', { class: 'small', text: S.me ? `${S.me.nickname || ''}${S.me.loginId ? ' · ' + S.me.loginId : ''}` : '' }),
      h('button', { class: 'btn wide', type: 'button', text: '이 폰에서 로그아웃', onclick: logoutHere })));
  if (!devs) loadDevices();
  return wrap;
}

// ---------- 회원 · 먼치킨 엠베서더(2026-11-28, bakje-billing ops-members · ops-amb) ----------
// 사용자 "디제이 몇 명을 뽑아 먼치킨 엠베서더 — 먼치킨도 추억앨범도 전부 무료". 운영자가 이 탭에서 [엠베서더 주기]·[풀기].
//  엠베서더인 동안: 먼치킨·송출 이용권이 늘 있고, 가진 추억앨범은 결제 끝나는 날이 지나도 쓴다. 앨범이 없으면 줄 때 주소 칸으로 같이 열고(11/29), DJ 도 먼치킨.com/album 내 정보에서 바로 만들 수 있다.
//  풀면 그 자리에서 보통 회원과 같아진다(산 이용권·앨범·글은 그대로). 비밀번호·카카오 번호·본인인증 값은 서버가 보내지 않는다.
const HOW = { kakao: '카카오', id: '아이디', both: '카카오 + 아이디' };
const M_FILTER = [['all', '전체'], ['amb', '엠베서더'], ['dj', 'DJ'], ['listener', '리스너']];
// 보이는 이름: 먼치킨 닉네임 → 없으면(카카오로 가입하며 안 정함) 이어진 먼치킨의 스푼 닉네임 → 그래도 없으면 (닉네임 없음) — 11/28 밤 사용자 "왜 긴새벽이 없지"
const spoonOf = (m) => (Array.isArray(m.spoon) ? m.spoon.filter((s) => s && (s.nick || s.tag)) : []);
const mNick = (m) => m.nick || spoonOf(m)[0]?.nick || '(닉네임 없음)';
const spoonText = (s) => [s.nick, s.tag ? '@' + s.tag : ''].filter(Boolean).join(' ');
// 찾기: 먼치킨 닉네임·스푼 닉네임·스푼 태그에서, 빈칸·꾸밈 글자는 빼고("긴새벽" 으로 "긴 새벽⸝⸝ ☾" 도 찾게)
const plain = (v) => String(v || '').toLowerCase().replace(/[^0-9a-z가-힣ㄱ-ㅎㅏ-ㅣ]+/g, '');
const mHit = (m, q) => !q || [m.nick, ...spoonOf(m).flatMap((s) => [s.nick, s.tag])].some((v) => plain(v).includes(q));
const recent = (ms) => Number(ms) > Date.now() - 7 * 86400000;
// 마지막으로 프로그램을 쓴 때(12/22 지원 님 "무무로 방송중인데 12월 17일이 가장 최신 사용으로 나와"): 먼치킨 봇과 무무스튜디오 중 늦은 것
const usedAt = (m) => Math.max(Number(m.botSeen) || 0, Number(m.studioSeen) || 0);
const usedText = (m) => (m.live ? (m.live === 'studio' ? '무무로' : m.live === 'web' ? '웹 봇으로' : '봇으로') + ' 지금 방송 중' : usedAt(m) ? ((Number(m.studioSeen) || 0) >= (Number(m.botSeen) || 0) ? '무무 ' : '봇 ') + when(usedAt(m)) : '최근 ' + (m.seen ? when(m.seen) : '—'));
function membersView() {
  // 순서(11/28 밤 사용자 "최근 봇 사용순서대로"): 봇·무무를 마지막으로 쓴 때(없으면 0) → 같으면 최근 접속 → 가입
  const list = S.members && [...S.members].sort((a, b) => (b.live ? 1 : 0) - (a.live ? 1 : 0) || usedAt(b) - usedAt(a) || (Number(b.seen) || 0) - (Number(a.seen) || 0) || (Number(b.created) || 0) - (Number(a.created) || 0));
  if (!list) return S.membersErr
    ? h('div', { class: 'empty' }, h('p', { text: S.membersErr }), h('button', { class: 'link', type: 'button', text: '다시 불러오기', onclick: () => loadMembers().then(render) }))
    : h('p', { class: 'empty', text: '불러오는 중이에요…' });
  const amb = list.filter((m) => m.amb).length;
  const search = h('input', { class: 'field', type: 'search', placeholder: '닉네임·스푼 닉네임으로 찾기', value: S.mQuery, 'aria-label': '닉네임·스푼 닉네임으로 찾기', autocomplete: 'off', enterkeyhint: 'search', 'data-keep': 'm-search' });
  // 쓰는 동안 목록만 바꾼다(입력 칸을 다시 그리지 않아 글자가 끊기지 않게)
  search.addEventListener('input', () => { S.mQuery = search.value; const box = app.querySelector('.members .list'); if (box) box.replaceWith(memberList()); });
  const seg = h('nav', { class: 'seg small-seg', 'aria-label': '회원 고르기' }, M_FILTER.map(([k, label]) => h('button', { type: 'button', class: S.mFilter === k ? 'on' : '', 'aria-pressed': String(S.mFilter === k),
    onclick: () => { S.mFilter = k; render(); } }, label)));
  function memberList() {
    const qq = plain(S.mQuery);
    const rows = list.filter((m) => (S.mFilter === 'all' || (S.mFilter === 'amb' ? m.amb : m.role === S.mFilter)) && mHit(m, qq));
    return rows.length ? h('div', { class: 'list' }, rows.map(memberCard)) : h('div', { class: 'list' }, h('p', { class: 'empty', text: S.mFilter === 'amb' && !qq ? '아직 엠베서더가 없어요.' : '맞는 회원이 없어요.' }));
  }
  return h('section', { class: 'members' },
    h('div', { class: 'beta-head' },
      h('b', { class: 'beta-title', text: '먼치킨 계정' }),
      // 최근 7일은 목록과 같은 기준(봇·무무를 켠 때)으로 센다(12/22 지원 님 "쓰는 사람이 거의 없다고 나오는데 최근 7일은 28명이야 이거 뭐야?" — 예전에는 로그인만 한 회원까지 셌다)
      h('div', { class: 'stats' },
        h('div', { class: 'stat' }, h('span', { text: '지금 방송 중' }), h('b', { text: String(list.filter((m) => m.live).length) })),
        h('div', { class: 'stat' }, h('span', { text: '최근 7일 쓴 분' }), h('b', { text: String(list.filter((m) => m.live || recent(usedAt(m))).length) })),
        h('div', { class: 'stat' }, h('span', { text: '모든 회원' }), h('b', { text: String(list.length) })),
        h('div', { class: 'stat' }, h('span', { text: '엠베서더' }), h('b', { text: String(amb) }))),
      h('p', { class: 'muted small', lines: '최근 7일 쓴 분은 봇이나 무무를 켠 회원이에요. 엠베서더는 먼치킨·추억앨범·송출을 모두 무료로 써요.' }),
      seg, search),
    memberList());
}
// 회원 한 장(11/28 휴대폰 정리): 이름·표시 → 스푼 → 정보 두 줄 → [메시지] [엠베서더] 나란히(조용한 단추 — 예전엔 카드마다 큰 파란 단추)
function memberCard(m) {
  const busy = acting?.id === m.id;
  const uses = [m.bot ? '봇' : m.web ? '웹 봇' : '', m.studio ? '송출' : ''].filter(Boolean);
  const ent = (k, name) => (m.ents?.[k] > Date.now() ? `${name} ${endDay(m.ents[k])}까지` : '');
  const ents = [ent('munchkin', '먼치킨'), ent('album', '추억앨범')].filter(Boolean);
  const msgBtn = h('button', { class: 'btn', type: 'button', 'aria-label': `${mNick(m)}님에게 메시지 보내기`, onclick: () => composeMsg(m) }, icon('msgs'), ' 메시지');
  let amb = null;
  if (m.admin) amb = null;   // 운영자는 엠베서더 단추 없음(아래 안내 한 줄) — [메시지]만 한 줄 가득
  else if (m.amb) amb = h('button', { class: 'btn', type: 'button', disabled: !!acting, text: busy && acting.kind === 'take' ? '푸는 중…' : '엠베서더 풀기', onclick: () => setAmb(m, false) });
  else amb = h('button', { class: 'btn tonal', type: 'button', disabled: !!acting, text: busy ? '주는 중…' : '엠베서더 주기', onclick: () => setAmb(m, true) });
  return h('article', { class: 'card member' + (m.amb ? ' sent' : '') },
    h('div', { class: 'card-top' },
      h('b', { class: 'who-s', text: mNick(m) }),
      m.admin ? h('span', { class: 'chip blue', text: '운영자' }) : m.amb ? h('span', { class: 'chip green', text: '🎖️ 엠베서더' }) : h('span', { class: 'chip gray', text: m.role === 'dj' ? 'DJ' : '리스너' })),
    spoonOf(m).length ? h('p', { class: 'small spoon' }, h('span', { class: 'muted', text: '스푼 ' }), spoonOf(m).map(spoonText).join(' · '), m.nick ? '' : h('span', { class: 'muted', text: ' (먼치킨 닉네임 안 정함)' })) : null,
    meta('muted small', [HOW[m.how] || '—', `${md(m.created)} 가입`, usedText(m)]),
    meta('small', [uses.length ? `${uses.join('·')} 씀` : '프로그램 안 씀', m.albums ? `추억앨범 ${m.albums}개` : '추억앨범 없음']),
    ents.length ? meta('muted small', ents.map((t, i) => (i ? t : '이용권 ' + t))) : null,
    m.admin ? h('p', { class: 'muted small', text: '운영자 계정은 늘 무료예요.' }) : null,
    m.amb ? h('p', { class: 'plan new-album', text: `🎖️ ${md(m.amb.since)}부터 엠베서더${m.amb.note ? ' · ' + m.amb.note : ''}` }) : null,
    // 앨범 없는 엠베서더(11/29): [추억앨범 열기] — 줄 때 주소를 비웠거나 예전(11/28)에 준 엠베서더
    m.amb && !m.albums && !m.admin ? h('div', { class: 'card-btns one' }, h('button', { class: 'btn tonal', type: 'button', disabled: !!acting, text: busy && acting.kind === 'album' ? '여는 중…' : '추억앨범 열기', onclick: () => setAmb(m, true) })) : null,
    m.state === 'banned' ? h('p', { class: 'error', text: '이용이 막힌 계정이에요.' }) : null,
    h('div', { class: 'card-btns' + (amb ? ' even' : ' one') }, msgBtn, amb),
    // 이용권 선물(합침 고침 라운드 1): 운영자·막힌 계정은 없음(운영자는 늘 무료 · 막힌 계정은 서버도 400)
    !m.admin && m.state !== 'banned' ? h('div', { class: 'card-btns one' }, h('button', { class: 'btn', type: 'button', disabled: !!acting, 'aria-label': `${mNick(m)}님에게 이용권 선물하기`,
      text: busy && acting.kind === 'gift' ? '선물하는 중…' : '🎁 이용권 선물', onclick: () => giveGift(m) })) : null,
    m.gifts ? h('div', { class: 'card-btns one' }, h('button', { class: 'btn', type: 'button', disabled: !!acting, 'aria-label': `${mNick(m)}님에게 준 선물 취소하기`,
      text: busy && acting.kind === 'gift-cancel' ? '취소하는 중…' : '선물 취소', onclick: () => cancelGift(m) })) : null);
}
// 이용권 선물(합침 고침 라운드 1 — 1/1 미리 해 보기 ③-3 · 시즌 2 1등 등, bakje-billing ops-gift): 산 요금제 그대로(v28 — PRO 면 봇 + 추억앨범 · PLUS 추억앨범만이면 추억앨범 · PLUS 봇·산 적 없음은 봇) · 7일/1개월/2개월/1년 · 메모 한 줄(운영자만 봄)
//  돈 없이 바로 늘어나요(1월 1일 전이면 1월 1일부터 셈 — 계좌이체 확인과 같음). 회원의 내 신청·처리한 것에 "🎁 선물".
//  선물 번호(key 11자)는 그 회원에게 처음 창을 열 때 만들어 성공할 때까지 같은 값 — 답이 끊겨 다시 눌러도 선물은 한 번(서버 again).
//  서버가 4xx 로 거절하면(아무것도 안 생김) 번호를 버리고 다음에 새로 만든다.
const GIFT_ALPHA = 'abcdefghijkmnpqrstuvwxyz23456789';
const giftKeys = new Map();
const giftKey = (id) => { if (!giftKeys.has(id)) giftKeys.set(id, [...crypto.getRandomValues(new Uint8Array(11))].map((x) => GIFT_ALPHA[x & 31]).join('')); return giftKeys.get(id); };
//  등급 고르기(12/28 지원 님): 처음 값은 서버가 답한 산 요금제(PRO 를 산 분·엠베서더는 PRO, 나머지는 PLUS). 못 물으면 창을 열지 않는다(틀린 등급을 골라 두지 않게).
async function giveGift(m) {
  const nick = mNick(m);
  if (acting) return;
  acting = { id: m.id, kind: 'gift-open' };
  render();
  let bought;
  try { bought = (await bill('ops-gift-plan', { member: m.id })).plan; }
  catch (err) { toast(err.message, true); return; }
  finally { acting = null; render(); }
  const got = await ask({ title: `${nick}님에게 이용권을 선물할까요?`, ok: '선물하기',
    lines: ['고른 요금제로 돈 없이 바로 늘려요.', `PLUS는 ${bought === 'album' ? '추억앨범만' : '먼치킨만'}, PRO는 먼치킨과 추억앨범이 같이 늘어요.`, '1월 1일 전에 주면 1월 1일부터 세요.', '회원의 내 신청에 "🎁 선물"로 보여요.'],
    choice: [{ key: 'tier', label: '요금제', options: [['plus', 'PLUS'], ['pro', 'PRO']], value: bought === 'bundle' ? 'pro' : 'plus' },
      { key: 'months', label: '이용권 기간', options: [['d7', '7일'], ['1', '1개월'], ['2', '2개월'], ['12', '1년']], value: '1' }],
    input: '메모(운영자만 봐요, 비워도 돼요)' });
  if (got == null) return;
  acting = { id: m.id, kind: 'gift' };
  render();
  try {
    const span = got.months === 'd7' ? { days: 7 } : { months: Number(got.months) };   // 7일·2개월 — 12/13 친구 초대 이벤트(서버 v27)
    const j = await bill('ops-gift', { member: m.id, tier: got.tier, ...span, key: giftKey(m.id), ...(got.value ? { note: got.value } : {}) });
    giftKeys.delete(m.id);
    const i = S.members.findIndex((x) => x.id === m.id);
    if (i >= 0 && j.member) S.members[i] = j.member;
    // v28: 늘린 요금제(plan)와 끝나는 날 — PRO 는 봇·추억앨범 두 날, 추억앨범만이면 추억앨범 날(옛 서버 답은 plan 이 없어 봇으로 봄)
    const plan = j.plan || 'munchkin';
    const end = [j.until ? `${plan === 'album' ? '추억앨범' : '봇'} ${endDay(j.until)}까지` : '', plan === 'bundle' && j.albumUntil ? `추억앨범 ${endDay(j.albumUntil)}까지` : ''].filter(Boolean).join(' · ');
    const what = `${PLAN[plan] || PLAN.munchkin}로`;
    toast(j.again ? `이미 ${what} 선물했어요${end ? ' · ' + end : ''}` : `${nick}님에게 ${what} 선물했어요${end ? ' · ' + end : ''}`);
  } catch (err) {
    if (err.status >= 400 && err.status < 500) giftKeys.delete(m.id);
    toast(err.message, true);
  } finally { acting = null; render(); }
}
// 이용권 선물 취소(12/30 지원 님 "이용권 선물 취소 기능만들어" — ops-gift-list·ops-gift-cancel): 선물로 남은 날만 빼고 산 이용권·다른 선물은 그대로.
const giftName = (g) => `${PLAN[g.plan] || g.plan} ${g.months ? period(g) : '7일'} · ${day(g.created)} 선물`;
async function cancelGift(m) {
  if (acting) return;
  const nick = mNick(m);
  const busyWith = (v) => { acting = v; render(); };
  busyWith({ id: m.id, kind: 'gift-open' });
  let list;
  try {
    const j = await bill('ops-gift-list', { member: m.id });
    list = j.gifts;
    if (!list.length) { toast(j.why, true); return; }
  } catch (err) { toast(err.message, true); return; }
  finally { busyWith(null); }
  let g = list[0];
  if (list.length > 1) {
    const got = await ask({ title: `${nick}님에게 준 선물 중 무엇을 취소할까요?`, ok: '다음', cancel: '닫기',
      choice: [{ key: 'id', label: '선물', stack: true, options: list.map((x) => [x.id, giftName(x)]), value: g.id }] });
    if (!got) return;
    g = list.find((x) => x.id === got.id);
  }
  const left = Object.entries(g.after).map(([p, t]) => `${p === 'album' ? '추억앨범' : '먼치킨'}: ${t ? endDay(t) + '까지 남아요' : '이용권이 없어져요'}`);
  const yes = await ask({ title: `${nick}님에게 준 선물을 취소할까요?`, danger: true, ok: '선물 취소하기', cancel: '닫기',
    lines: [giftName(g), ...(g.note ? ['메모 ' + g.note] : []), '선물로 남은 날만 빼요. 직접 산 이용권과 다른 선물은 그대로예요.', ...left] });
  if (!yes || acting) return;
  busyWith({ id: m.id, kind: 'gift-cancel' });
  try {
    const j = await bill('ops-gift-cancel', { member: m.id, id: g.id });
    const i = S.members.findIndex((x) => x.id === m.id);
    if (i >= 0 && j.member) S.members[i] = j.member;
    toast(j.again ? '이미 취소한 선물이에요' : `${nick}님에게 준 선물을 취소했어요`);
  } catch (err) { toast(err.message, true); }
  finally { busyWith(null); }
}
// 앨범 주소 이름 추천(2026-11-29 사용자 "엠베서더 줄 때 앨범도 같이 열어줘"): 닉네임(없으면 스푼 닉네임)에서 한글·영어·숫자만 → 소문자 15자
//  예) "긴 새벽⸝⸝ ☾" → "긴새벽". 서버 labelOf 가 다시 검사한다(예약어·이미 쓰는 주소 등).
const albumLabelOf = (m) => [...String(m.nick || spoonOf(m)[0]?.nick || '').normalize('NFC').replace(/[^0-9A-Za-z가-힣]/g, '').toLowerCase()].slice(0, 15).join('');
const albumFields = (m) => {
  const label = albumLabelOf(m);
  return [
    { key: 'label', label: '추억앨범 주소', value: label, placeholder: '예: 먼치', suffix: '.먼치킨.com', max: 15, hint: '한글·영어 소문자·숫자 15자까지 · 비우면 앨범은 안 만들어요' },
    { key: 'name', label: '앨범 이름', value: label ? `${label} 추억앨범` : '', placeholder: '비우면 "<주소> 추억앨범"', max: 40 }];
};
// on: 주기(앨범 없으면 주소 칸 — 같이 열기) · 풀기 · 이미 엠베서더인데 앨범이 없으면 [추억앨범 열기](같은 ops-amb — 처음 준 때·메모는 그대로)
async function setAmb(m, on) {
  const nick = mNick(m);
  const withAlbum = on && !m.albums;
  const onlyAlbum = on && !!m.amb;
  let got;
  if (onlyAlbum) got = await ask({ title: `${nick}님 추억앨범을 열까요?`, ok: '앨범 열기', lines: ['엠베서더라서 돈 없이 바로 만들어요. 주인은 이 회원이에요.'], fields: albumFields(m) });
  else if (on) got = await ask({ title: `${nick}님을 먼치킨 엠베서더로 할까요?`, ok: '엠베서더 주기', input: '메모(운영자만 봐요, 비워도 돼요)',
    lines: ['엠베서더인 동안 먼치킨·추억앨범·송출을 모두 무료로 써요.', withAlbum ? '추억앨범도 같이 열어 둘게요.' : '이미 추억앨범이 있어요. 그 앨범을 무료로 계속 써요.', '언제든 풀 수 있어요.'],
    fields: withAlbum ? albumFields(m) : null });
  else got = await ask({ title: `${nick}님의 엠베서더를 풀까요?`, ok: '풀기', danger: true,
    lines: ['풀면 바로 보통 회원과 같아져요. 1월 1일부터는 이용권이 있어야 먼치킨·송출을 쓰고, 추억앨범은 결제 끝나는 날이 지나면 보기만 돼요.', '산 이용권·만든 앨범·글은 그대로 남아요.'] });
  if (got == null) return;
  const note = on && !onlyAlbum ? (typeof got === 'object' ? got.value : got) : '';
  const album = withAlbum && got.label ? { label: got.label, ...(got.name ? { name: got.name } : {}) } : null;
  if (onlyAlbum && !album) return toast('추억앨범 주소를 적어 주세요', true);
  acting = { id: m.id, kind: onlyAlbum ? 'album' : on ? 'give' : 'take' };
  render();
  try {
    const j = await bill('ops-amb', { member: m.id, on, ...(note ? { note } : {}), ...(album ? { album } : {}) });
    const i = S.members.findIndex((x) => x.id === m.id);
    if (i >= 0 && j.member) S.members[i] = j.member;
    const opened = j.album ? `${album.label}.먼치킨.com 열었어요` : '';
    if (j.albumError) toast(`${onlyAlbum ? '' : nick + '님을 엠베서더로 했어요. '}앨범은 못 만들었어요: ${j.albumError}`, true);
    else if (!on) toast(`${nick}님의 엠베서더를 풀었어요`);
    else if (onlyAlbum) toast(opened || '이미 추억앨범이 있어요');
    else toast(`${nick}님을 엠베서더로 했어요${opened ? ' · ' + opened : ''}`);
  } catch (err) { toast(err.message, true); }
  finally { acting = null; render(); }
}
let membersLoading = null;
function loadMembers() {
  if (!S.session) return Promise.resolve(false);
  if (membersLoading) return membersLoading;
  membersLoading = (async () => {
    try { S.members = (await bill('ops-members')).members || []; S.membersErr = ''; return true; }
    catch (err) { S.membersErr = err.message; if (S.tab === 'mem' && err.status !== 401) toast(err.message, true); return false; }
    finally { membersLoading = null; }
  })();
  return membersLoading;
}

// ---------- 운영자 메시지(2026-11-28, bakje-billing ops-msg-send · ops-msg-send-both · ops-msgs · ops-msg-del) ----------
// 사용자 "먼치킨 쓰는 사람들한테 개인적으로 봇에 메세지 … 그 사람이 확인하기 누르면 나한테 확인했음 하고 뜨게". 답장은 없다.
//  회원 카드 [메시지] → 아래에서 올라오는 쓰기 칸(1~500자, 줄바꿈 됨) → 보내기. DJ 봇(0.24.2+)은 5분마다 보내는 상태 한 줄의 답으로 받는다.
//  "메시지" 탭 = 최근 7일 보낸 것(새것부터): 아직 안 닿음(delivered 없음) · 봇에 닿음 · ✅ 확인(seen). DJ 가 확인하면 운영자 폰에 알림(누르면 /ops/#msgs).
//  전체 메시지(사용자 "운영자 페이지에서 전체 메세지도 가능하게"): [모두에게 보내기] → ops-msg-send-both — 두 앱의 회원마다 한 줄(같은 batch).
//   목록에서 같은 batch 는 카드 하나("📢 전체 (N명)") · 눌러서 받은 사람마다 상태 · [지우기]는 묶음 전체. 전체 메시지는 확인해도 휴대폰 알림이 안 온다(서버).
const MSG_MAX = 500;
function msgState(x) {
  if (x.seen) return [`✅ 확인 ${mdhm(x.seen)}`, 'green'];
  if (x.delivered) return [x.batch?.startsWith('s') ? '앱에 닿음' : '봇에 닿음', 'blue'];
  return ['아직 안 닿음', 'gray'];
}
// 전체 메시지를 받는 회원 수(두 앱을 같이 쓰면 한 명). 회원 목록이 없으면 null.
const allTargets = () => (S.members ? S.members.filter((m) => (m.bot || m.studio) && !m.admin && m.state === 'active').length : null);

// 쓰기 칸(아래에서 올라옴) — 한 사람에게 · 모두에게 같이 씀. 쓰던 글은 닫아도 남겨 둔다(key 마다, 보내면 지움).
//  head = 제목 아래에 넣을 것들(안내·경고) · before() = 보내기 전에 한 번 더 묻기(아니면 false) · send(body) = 보내기(실패하면 throw — 글은 그대로)
function composeSheet({ key, title, aria, head, before, send }) {
  const area = h('textarea', { class: 'field msg-area', rows: '6', maxlength: String(MSG_MAX), placeholder: '보낼 글을 써 주세요.\n줄바꿈도 돼요.', 'aria-label': aria + ' 글' });
  area.value = S.drafts[key] || '';
  const left = h('p', { class: 'msg-count muted small', 'aria-live': 'polite' });
  const sendBtn = h('button', { class: 'btn primary', type: 'submit', text: '보내기' });
  const cancel = h('button', { class: 'btn', type: 'button', text: '닫기', onclick: () => dlg.close() });
  let sending = false;
  const sync = () => {
    const n = area.value.length;
    left.textContent = `남은 글자 ${MSG_MAX - n}`;
    left.classList.toggle('warn', MSG_MAX - n <= 20);
    sendBtn.disabled = sending || !area.value.trim();
    S.drafts[key] = area.value;
  };
  area.addEventListener('input', sync);
  const form = h('form', { class: 'sheet-form', onsubmit: async (e) => {
    e.preventDefault();
    if (!area.value.trim() || sending) return;
    if (before && !(await before())) return;
    sending = true; sendBtn.textContent = '보내는 중…'; sync(); area.readOnly = true;
    try {
      await send(area.value);
      delete S.drafts[key];
      dlg.close();
    } catch (err) {
      toast(err.message, true);   // 쓴 글은 그대로 남는다
      sending = false; sendBtn.textContent = '보내기'; area.readOnly = false; sync();
    }
  } }, h('h2', { text: title }), head, area, left, h('div', { class: 'sheet-btns' }, cancel, sendBtn));
  const dlg = h('dialog', { class: 'sheet up', 'aria-label': aria }, form);
  // 휴대폰 글자판이 올라오면 쓰기 칸도 그 위로(아이폰 홈 화면 앱은 화면 아래 칸을 글자판이 가린다)
  const vv = window.visualViewport;
  const fit = () => {
    if (!vv) return;
    const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    dlg.style.bottom = kb + 'px';
    dlg.style.maxHeight = Math.max(240, vv.height - 12) + 'px';
  };
  vv?.addEventListener('resize', fit); vv?.addEventListener('scroll', fit);
  dlg.addEventListener('click', (e) => { if (e.target === dlg && !sending) dlg.close(); });   // 바깥(어두운 곳)을 누르면 닫기
  dlg.addEventListener('cancel', (e) => { if (sending) e.preventDefault(); });
  dlg.addEventListener('close', () => { vv?.removeEventListener('resize', fit); vv?.removeEventListener('scroll', fit); dlg.remove(); });
  document.body.append(dlg);
  sync(); fit();
  dlg.showModal();
  area.focus({ preventScroll: true });
  return dlg;
}
function composeMsg(m) {
  const nick = mNick(m);
  composeSheet({ key: m.id, title: `${nick}님에게 메시지`, aria: `${nick}님에게 메시지 보내기`,
    head: [h('p', { class: 'muted small', lines: '먼치킨 봇 화면에 창으로 떠요. DJ가 [확인했어요]를 누르면 알려 드려요.' }),
      m.bot ? null : h('p', { class: 'msg-warn small', lines: '이 회원은 아직 먼치킨 봇에 로그인하지 않았어요. 봇에 로그인하면 보여요.' })],
    send: async (body) => {
      const j = await bill('ops-msg-send', { member: m.id, body });
      // 메시지 탭 목록에 바로 더함(이름이 안 왔으면 카드의 이름) — 메시지 탭을 열면 서버에서 새로 받는다
      if (S.msgs && j.msg) S.msgs = [{ name: nick, member: m.id, created: Date.now(), delivered: null, seen: null, batch: null, ...j.msg }, ...S.msgs.filter((x) => x.id !== j.msg.id)];
      toast(`${nick}님에게 보냈어요 · 메시지 탭에서 확인했는지 볼 수 있어요`);
      if (S.tab === 'msgs') render();
    } });
}
// 모두에게 보내기: 받는 수 줄(회원 목록이 없으면 불러와서 채움 — 못 불러오면 그 줄은 빠짐) → [보내기] → "N명에게 보낼까요?" → ops-msg-send-both
function composeAll() {
  const who = h('p', { class: 'msg-warn small', hidden: true });
  const paint = () => { const n = allTargets(); who.hidden = n == null; who.textContent = n == null ? '' : `먼치킨 봇이나 무무스튜디오를 쓰는 회원 ${n}명에게 보내요.`; };
  paint();
  if (!S.members) loadMembers().then(paint);
  composeSheet({ key: '*all', title: '모두에게 메시지', aria: '모두에게 메시지 보내기',
    head: [who, h('p', { class: 'muted small', lines: '두 앱을 쓰는 분은 한 명으로 세요. 무무스튜디오는 업데이트 후 방송을 쉬는 동안에만 창이 떠요. 확인 여부는 이 탭에서 볼 수 있어요.' })],
    before: async () => {
      const n = allTargets();
      return !!(await ask({ title: n == null ? '두 앱 회원 모두에게 보낼까요?' : `${n}명에게 보낼까요?`, ok: '보내기', cancel: '아직',
        lines: ['먼치킨 봇과 무무스튜디오에 떠요.', '운영자 계정과 이용이 막힌 계정은 빠져요.'] }));
    },
    send: async (body) => {
      const j = await bill('ops-msg-send-both', { body });
      if (!j.count) toast('받을 회원이 없어요 · 두 앱을 쓰는 회원이 아직 없어요', true);
      else toast(`${j.count}명에게 보냈어요 · 누가 확인했는지 이 탭에서 볼 수 있어요`);
      if (S.tab === 'msgs') { await loadMsgs(); render(); }
    } });
}

// 목록 묶기: batch 가 같은 줄은 한 묶음(전체 메시지), 나머지는 한 장씩 — 새것부터
function msgItems(list) {
  const out = [], groups = new Map();
  for (const x of list) {
    if (x.batch == null) { out.push({ one: x, created: Number(x.created) }); continue; }
    let g = groups.get(x.batch);
    if (!g) { g = { batch: x.batch, rows: [], body: x.body, created: Number(x.created) }; groups.set(x.batch, g); out.push(g); }
    g.rows.push(x); g.created = Math.max(g.created, Number(x.created));
  }
  return out.sort((a, b) => b.created - a.created);
}
// 위 숫자 칸: 보낸 메시지 = 건(전체 메시지 한 번 = 1건) · 확인 · 아직 안 닿음 = 받은 사람 수(전체 메시지는 사람마다 셈)
function msgsView() {
  const list = S.msgs;
  if (!list) return S.msgsErr
    ? h('div', { class: 'empty' }, h('p', { text: S.msgsErr }), h('button', { class: 'link', type: 'button', text: '다시 불러오기', onclick: () => loadMsgs().then(render) }))
    : h('p', { class: 'empty', text: '불러오는 중이에요…' });
  const items = msgItems(list);
  const seen = list.filter((x) => x.seen).length, notYet = list.filter((x) => !x.delivered).length;
  return h('section', { class: 'msgs' },
    h('div', { class: 'beta-head' },
      h('b', { class: 'beta-title', text: '최근 7일 보낸 메시지' }),
      h('div', { class: 'stats three' },
        h('div', { class: 'stat' }, h('span', { text: '보낸 메시지' }), h('b', { text: `${items.length}건` })),
        h('div', { class: 'stat' }, h('span', { text: '확인' }), h('b', { text: `${seen}명` })),
        h('div', { class: 'stat' }, h('span', { text: '아직 안 닿음' }), h('b', { text: `${notYet}명` }))),
      h('p', { class: 'muted small', lines: '한 사람에게는 회원 탭에서 회원 카드의 [메시지]를 눌러 보내요. DJ가 확인하면 알림이 와요.' }),
      h('div', { class: 'card-btns one' },
        h('button', { class: 'btn tonal', type: 'button', onclick: composeAll }, '📢 모두에게 보내기'),
        h('button', { class: 'btn', type: 'button', text: '회원 고르러 가기', onclick: () => go('mem') }))),
    items.length ? h('div', { class: 'list' }, items.map((it) => (it.one ? msgCard(it.one) : batchCard(it))))
      : h('div', { class: 'empty' }, h('p', { lines: '최근 7일 동안 보낸 메시지가 없어요.' })));
}
function msgCard(x) {
  const [label, tone] = msgState(x);
  const busy = acting?.id === 'msg' + x.id;
  return h('article', { class: 'card msg-card' + (x.seen ? ' sent' : '') },
    h('div', { class: 'card-top' }, h('b', { class: 'who-s', text: x.name || 'DJ' }), h('span', { class: 'chip ' + tone, text: label })),
    h('p', { class: 'msg', text: x.body }),   // 운영자가 쓴 글 그대로(줄바꿈 그대로)
    h('div', { class: 'slim-row' },
      meta('muted small', [`보냄 ${when(x.created)}`, !x.delivered ? '먼치킨을 켜면 떠요' : !x.seen ? '아직 확인 전' : '']),
      h('button', { class: 'btn small', type: 'button', disabled: !!acting, text: busy ? '지우는 중…' : '지우기', 'aria-label': `${x.name || 'DJ'}님에게 보낸 메시지 지우기`, onclick: () => delMsg(x) })));
}
// 전체 메시지 한 묶음: "📢 전체 (N명)" · 글 · 보낸 때 · [봇에 닿음 a명 · ✅ 확인 b명 — 받은 사람 보기](누르면 사람마다 상태) · [지우기] = 묶음 전체
const openBatches = new Set();   // 펼친 묶음(1분마다 다시 그려도 펼친 그대로)
const openBodies = new Set();    // 받은 사람 목록과 본문은 따로 접어요.
function batchBody({ batch, body }) {
  const text = String(body ?? '');
  if (text.length <= 64 && text.split('\n').length <= 2) return h('p', { class: 'msg', text });
  const preview = text.replace(/\s+/g, ' ').trim();
  return h('details', { class: 'batch-body', open: openBodies.has(batch), ontoggle: (e) => {
    if (e.target.open) openBodies.add(batch); else openBodies.delete(batch);
  } },
    h('summary', null,
      h('span', { class: 'batch-preview', text: preview }),
      h('span', { class: 'recips-more small' },
        h('span', { class: 'when-closed', text: '본문 펼치기' }),
        h('span', { class: 'when-open', text: '본문 접기' }),
        h('span', { class: 'chev', 'aria-hidden': 'true', text: '›' }))),
    h('p', { class: 'msg', text }));
}
const rankOf = (x) => (x.seen ? 0 : x.delivered ? 1 : 2);
function batchCard(g) {
  const n = g.rows.length;
  const got = g.rows.filter((x) => x.delivered || x.seen).length, seen = g.rows.filter((x) => x.seen).length;
  const busy = acting?.id === 'batch' + g.batch;
  // 받은 사람: 확인한 분(최근 먼저) → 봇에 닿음 → 아직 안 닿음, 같으면 이름 순
  const rows = [...g.rows].sort((a, b) => rankOf(a) - rankOf(b) || (Number(b.seen) || 0) - (Number(a.seen) || 0) || String(a.name || '').localeCompare(String(b.name || ''), 'ko'));
  const box = h('details', { class: 'recips-box', open: openBatches.has(g.batch), ontoggle: (e) => { if (e.target.open) openBatches.add(g.batch); else openBatches.delete(g.batch); } },
    h('summary', { class: 'recips-sum' },
      h('span', { class: 'meta small' }, h('span', { text: `${g.batch.startsWith('s') ? '앱' : '봇'}에 닿음 ${got}명` }), h('span', { text: `✅ 확인 ${seen}명` })),
      h('span', { class: 'recips-more small' }, h('span', { class: 'when-closed', text: `받은 사람 ${n}명 보기` }), h('span', { class: 'when-open', text: '접기' }), h('span', { class: 'chev', 'aria-hidden': 'true', text: '›' }))),
    h('ul', { class: 'recips' }, rows.map((x) => { const [label, tone] = msgState(x); return h('li', null, h('span', { class: 'recip-name', text: x.name || 'DJ' }), h('span', { class: 'chip ' + tone, text: label })); })));
  return h('article', { class: 'card msg-card batch' + (seen === n && n ? ' sent' : '') },
    h('div', { class: 'card-top' }, h('b', { class: 'who-s', text: `📢 전체 (${n}명)` }), h('span', { class: 'chip blue', text: '모두에게' })),
    batchBody(g),
    h('div', { class: 'slim-row' },
      meta('muted small', [`보냄 ${when(g.created)}`, got < n ? `${n - got}명은 아직 받지 않았어요` : '']),
      h('button', { class: 'btn small', type: 'button', disabled: !!acting, text: busy ? '지우는 중…' : '지우기', 'aria-label': `${n}명에게 보낸 전체 메시지 지우기`, onclick: () => delBatch(g) })),
    box);
}
async function delMsg(x) {
  if (acting) return;
  const yes = await ask({ title: '이 메시지를 지울까요?', ok: '지우기', danger: true, cancel: '닫기',
    lines: [`${x.name || 'DJ'}님에게 ${when(x.created)} 보낸 메시지예요.`, 'DJ 봇의 알림칸에서도 사라져요. 되돌릴 수 없어요.'] });
  if (!yes) return;
  acting = { id: 'msg' + x.id, kind: 'del' };
  render();
  try {
    await bill('ops-msg-del', { id: x.id });
    if (S.msgs) S.msgs = S.msgs.filter((y) => y.id !== x.id);
    toast('메시지를 지웠어요');
  } catch (err) { toast(err.message, true); }
  finally { acting = null; render(); }
}
async function delBatch(g) {
  if (acting) return;
  const yes = await ask({ title: '전체 메시지를 지울까요?', ok: '모두 지우기', danger: true, cancel: '닫기',
    lines: [`${g.rows.length}명에게 ${when(g.created)} 보낸 전체 메시지예요.`, '받은 분들의 앱에서 사라져요. 되돌릴 수 없어요.'] });
  if (!yes) return;
  acting = { id: 'batch' + g.batch, kind: 'del' };
  render();
  try {
    await bill('ops-msg-del', { batch: g.batch });
    if (S.msgs) S.msgs = S.msgs.filter((y) => y.batch !== g.batch);
    openBatches.delete(g.batch);
    openBodies.delete(g.batch);
    toast('전체 메시지를 지웠어요');
  } catch (err) { toast(err.message, true); }
  finally { acting = null; render(); }
}
let msgsLoading = null;
function loadMsgs() {
  if (!S.session) return Promise.resolve(false);
  if (msgsLoading) return msgsLoading;
  msgsLoading = (async () => {
    try {
      const list = (await bill('ops-msgs')).msgs || [];
      S.msgs = [...list].sort((a, b) => Number(b.created) - Number(a.created)); S.msgsErr = '';
      return true;
    } catch (err) { S.msgsErr = err.message; if (S.tab === 'msgs' && err.status !== 401) toast(err.message, true); return false; }
    finally { msgsLoading = null; }
  })();
  return msgsLoading;
}

// ---------- 공지(2026-12-21 지원 님 "공지사항 내가 직접 쓰고 고치고 사진도 넣고 삭제할 수 있고 고정도 할 수 있게 해줘" → "아니 공지 https://xn--hu5bi2af5y.com/ops/여기서 되게하라고") ----------
//  무무스튜디오·먼치킨 봇 "주요공지" 메뉴의 글을 여기서 쓰고·고치고·사진 넣고·지우고·고정해요. 서버 = 함수 bakje-notices(운영자만 · bj_members.is_admin).
//  무무 앱은 표 jl_mumu_notices 를 30분마다 바로 읽어요(앱 업데이트 없음). 0.1.13 이하 앱은 먼치킨홈 정적 파일을 읽어요(먼치킨홈 저장소 30분 자동 맞춤).
//  사진: 이 폰에서 줄여서(긴 변 1600px JPEG · 위치 정보 빠짐, GIF 는 그대로) 서명 주소로 올리고, 글자 커서 자리에 [사진: 주소] 한 줄을 넣어요.
//  쓰는 중인 글은 1분마다 다시 그려도·다른 탭에 다녀와도 그대로(newsEd 한 덩이를 붙였다 뗐다).
const KEY = 'sb_publishable_45cIqG4dGLSlev-rmNiVDg_uG8szVzD';   // 공개 키(사진 올리기 서명 주소에 같이 보냄 — 비밀 아님)
const STORE = 'https://aksegkhhugqvvaidgvro.supabase.co/storage/v1/object/';
const N_BUCKET = 'mumu-notices', N_PUBLIC = STORE + 'public/' + N_BUCKET + '/';
const N_MAX_TITLE = 80, N_MAX_BODY = 4000, N_MAX_PHOTOS = 20, N_SIDE = 1600, N_FILE = 5 * 1024 * 1024;
const N_PHOTO_LINE = /^\[사진\s*:\s*(\S+?)\s*\]$/;
const N_PHOTO_PATH = /^(?!.*\.\.)(?!\/)[A-Za-z0-9][A-Za-z0-9._/-]{0,199}\.(?:png|jpe?g|webp|gif)$/i;
const news = (action, extra = {}) => call('bakje-notices', { action, ...extra });
// 올릴 곳(2026-12-23 지원 님 "무무먼치킨 동시에 올리기, 무무만 올리기, 먼치킨만 올리기 선택할 수 잇게해") — 표의 program 칸.
//  name = 고르기 단추·목록 표시, app = 안내 글에 넣는 앱 이름
const N_WHERE = {
  all: { name: '무무·먼치킨 동시에', chip: '무무·먼치킨', app: '무무스튜디오와 먼치킨 봇' },
  studio: { name: '무무만', chip: '무무만', app: '무무스튜디오' },
  bot: { name: '먼치킨만', chip: '먼치킨만', app: '먼치킨 봇' }
};
const nWhere = (n) => (Object.hasOwn(N_WHERE, n?.program || '') ? n.program : 'studio');   // 값이 없던 옛 글은 무무 글
let newsEd = null;   // 쓰는 중인 글 { el, id, dirty }
const koreaToday = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
const nDay = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? `${+m[1] === +koreaToday().slice(0, 4) ? '' : m[1] + '년 '}${+m[2]}월 ${+m[3]}일` : ''; };
// 사진 줄 주소 → 보여 줄 주소(공지 사진 버킷 · 먼치킨.com/mumu/ 아래 그림만 — 무무 앱과 같은 규칙), 아니면 null
function nPhotoSrc(raw) {
  let p = String(raw || '').trim();
  if (p.startsWith(N_PUBLIC)) return N_PHOTO_PATH.test(p.slice(N_PUBLIC.length)) ? p : null;
  for (const o of ['https://xn--s22bu18a0ub.com/mumu/', 'https://먼치킨.com/mumu/']) if (p.startsWith(o)) { p = p.slice(o.length); break; }
  if (/^[a-z]+:/i.test(p) || p.startsWith('//')) return null;
  return N_PHOTO_PATH.test(p) ? 'https://xn--s22bu18a0ub.com/mumu/' + p : null;
}
const nPhotoCount = (body) => String(body || '').split('\n').filter((l) => N_PHOTO_LINE.test(l.trim())).length;
// 문장 끝(. ? !) 뒤에 글이 이어지면 줄을 바꿔요 — 사진 줄은 그대로
const nBreak = (text) => String(text || '').split('\n').map((l) => N_PHOTO_LINE.test(l.trim()) ? l : l.replace(/([.?!…]+["')\]」』]*)[ \t]+(?=\S)/g, '$1\n')).join('\n');
// 본문 → 미리 보기 덩이(무무 앱 게시판과 같은 규칙: 빈 줄로 문단, 사진 줄은 사진, 틀린 사진 줄은 빠짐)
function nBlocks(body) {
  const out = [];
  for (const para of String(body || '').replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    let lines = [];
    for (const raw of para.split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      const m = N_PHOTO_LINE.exec(line);
      if (!m) { lines.push(line); continue; }
      if (lines.length) out.push({ text: lines });
      lines = [];
      const src = nPhotoSrc(m[1]);
      out.push(src ? { photo: src } : { bad: line });
    }
    if (lines.length) out.push({ text: lines });
  }
  return out;
}
const nShow = (src) => (window.__bjMockPhoto ? window.__bjMockPhoto(src) : src);   // 미리 보기(가짜 서버)에서만 바꿈
function nChips(n) {
  return [h('span', { class: 'chip green', text: N_WHERE[nWhere(n)].chip }),
    n.pinned ? h('span', { class: 'chip blue', text: '📌 고정' }) : null,
    n.important ? h('span', { class: 'chip red', text: '중요' }) : null,
    n.until ? h('span', { class: 'chip gray', text: `${nDay(n.until)}까지` }) : null];
}
let newsLoading = null;
function loadNews() {
  if (!S.session) return Promise.resolve(false);
  if (newsLoading) return newsLoading;
  newsLoading = (async () => {
    try { S.news = (await news('list')).notices || []; S.newsErr = ''; return true; }
    catch (err) { S.newsErr = err.message; if (S.tab === 'news' && err.status !== 401) toast(err.message, true); return false; }
    finally { newsLoading = null; }
  })();
  return newsLoading;
}
function newsView() {
  if (newsEd) return newsEd.el;
  const list = S.news;
  if (!list) return S.newsErr
    ? h('div', { class: 'empty' }, h('p', { text: S.newsErr }), h('button', { class: 'link', type: 'button', text: '다시 불러오기', onclick: () => loadNews().then(render) }))
    : h('p', { class: 'empty', text: '불러오는 중이에요…' });
  return h('section', { class: 'news' },
    h('div', { class: 'beta-head' },
      h('b', { class: 'beta-title', text: '주요공지' }),
      h('p', { class: 'muted small', lines: '글마다 무무스튜디오와 먼치킨 봇 중 올릴 곳을 골라요. 올리면 주요공지 메뉴에 30분 안에 보여요. 고정한 글은 맨 위에 있어요.' }),
      h('button', { class: 'btn primary wide', type: 'button', text: '✏️ 새 공지 쓰기', onclick: () => editNews(null) })),
    list.length ? h('div', { class: 'list' }, list.map(newsCard)) : h('div', { class: 'empty' }, h('p', { text: '아직 쓴 공지가 없어요.' })));
}
function newsCard(n) {
  const busy = acting?.id === 'news' + n.id;
  const text = n.body.split('\n').filter((l) => l.trim() && !N_PHOTO_LINE.test(l.trim())).join('\n');
  const photos = nPhotoCount(n.body);
  return h('article', { class: 'card news-card' + (n.pinned ? ' pinned' : '') },
    h('div', { class: 'card-top' }, h('span', { class: 'news-chips' }, nChips(n)), h('span', { class: 'muted small', text: nDay(n.date) })),
    h('b', { class: 'news-title', text: n.title }),
    text ? h('p', { class: 'news-snip', text }) : null,
    photos ? h('p', { class: 'muted small', text: `🖼️ 사진 ${photos}장` }) : null,
    h('div', { class: 'card-btns three' },
      h('button', { class: 'btn small', type: 'button', disabled: !!acting, text: '고치기', onclick: () => editNews(n) }),
      h('button', { class: 'btn small tonal', type: 'button', disabled: !!acting, 'aria-pressed': String(n.pinned), text: busy && acting.kind === 'pin' ? '바꾸는 중…' : n.pinned ? '고정 풀기' : '고정', onclick: () => pinNews(n) }),
      h('button', { class: 'btn small', type: 'button', disabled: !!acting, text: busy && acting.kind === 'del' ? '지우는 중…' : '지우기', 'aria-label': `"${n.title}" 공지 지우기`, onclick: () => delNews(n) })));
}
async function pinNews(n) {
  if (acting) return;
  const want = !n.pinned;
  acting = { id: 'news' + n.id, kind: 'pin' };
  render();
  try { await news('pin', { id: n.id, pinned: want }); await loadNews(); toast(want ? '맨 위에 고정했어요' : '고정을 풀었어요'); }
  catch (err) { toast(err.message, true); }
  finally { acting = null; render(); }
}
async function delNews(n) {
  if (acting) return;
  const yes = await ask({ title: '이 공지를 지울까요?', ok: '지우기', danger: true, cancel: '닫기',
    lines: [`"${n.title}"`, `${N_WHERE[nWhere(n)].app} 주요공지에서 사라져요.`] });
  if (!yes) return;
  acting = { id: 'news' + n.id, kind: 'del' };
  render();
  try { await news('delete', { id: n.id }); if (S.news) S.news = S.news.filter((x) => x.id !== n.id); toast('공지를 지웠어요'); }
  catch (err) { toast(err.message, true); }
  finally { acting = null; render(); }
}
// 사진 줄이기(자르지 않음 · 위치 정보 빠짐)
async function nShrink(file) {
  if (!/^image\//.test(file.type) && !/\.(jpe?g|png|webp|gif|heic|heif)$/i.test(file.name)) throw new Error('사진 파일만 넣을 수 있어요.');
  if (file.type === 'image/gif') { if (file.size > N_FILE) throw new Error('GIF 는 5MB 까지예요.'); return file; }
  let img;
  try { img = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch {
    img = await new Promise((ok, no) => { const i = new Image(), u = URL.createObjectURL(file); i.onload = () => { URL.revokeObjectURL(u); ok(i); }; i.onerror = () => { URL.revokeObjectURL(u); no(new Error('이 사진은 열 수 없어요. 다른 사진으로 해 주세요.')); }; i.src = u; });
  }
  const w0 = img.width || img.naturalWidth, h0 = img.height || img.naturalHeight, k = Math.min(1, N_SIDE / Math.max(w0, h0));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w0 * k)); c.height = Math.max(1, Math.round(h0 * k));
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  img.close?.();
  for (const q of [0.86, 0.75, 0.6]) { const b = await new Promise((r) => c.toBlob(r, 'image/jpeg', q)); if (b && b.size <= N_FILE) return b; }
  throw new Error('사진이 너무 커요. 다른 사진으로 해 주세요.');
}
async function nPut(up, blob) {
  let r;
  try {
    r = await fetch(`${STORE}upload/sign/${N_BUCKET}/${up.path}?token=${encodeURIComponent(up.token)}`, { method: 'PUT', body: blob,
      headers: { apikey: KEY, 'Content-Type': blob.type, 'cache-control': 'max-age=31536000', 'x-upsert': 'false' } });
  } catch { throw new Error('사진을 올리지 못했어요. 인터넷 연결을 확인해 주세요.'); }
  if (!r.ok) throw new Error(`사진을 올리지 못했어요 (${r.status}). 다시 해 주세요.`);
}
function closeNews() { newsEd = null; render(); scrollTo(0, 0); }
function editNews(n) {
  const ed = { id: n?.id || null, dirty: false };
  const title = h('input', { class: 'field', type: 'text', maxlength: String(N_MAX_TITLE), autocomplete: 'off', placeholder: '예: 0.1.14 업데이트 안내', 'data-keep': 'n-title', id: 'n-title' });
  title.value = n?.title || '';
  const body = h('textarea', { class: 'field news-body', rows: '12', maxlength: String(N_MAX_BODY), placeholder: '쉬운 말로 짧게 써 주세요.\n문장이 끝나면 줄을 바꿔요.', 'data-keep': 'n-body', id: 'n-body' });
  body.value = n?.body || '';
  let where = n ? nWhere(n) : 'all';   // 새 글은 둘 다, 고칠 때는 그 글이 올라간 곳
  const whereHint = h('p', { class: 'muted small', 'aria-live': 'polite' });
  const whereSeg = h('div', { class: 'seg small-seg', role: 'radiogroup', 'aria-label': '올릴 곳' }, Object.entries(N_WHERE).map(([key, w]) =>
    h('button', { type: 'button', role: 'radio', 'data-where': key, text: w.name, onclick: () => { if (where !== key) { where = key; drawWhere(); changed(); } } })));
  function drawWhere() {
    for (const b of whereSeg.children) { const on = b.dataset.where === where; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); }
    whereHint.textContent = `${N_WHERE[where].app} 주요공지에 보여요.`;
  }
  drawWhere();
  const count = h('span', { class: 'muted small', 'aria-live': 'polite' });
  const pin = h('input', { type: 'checkbox', id: 'n-pin' }); pin.checked = n?.pinned === true;
  const imp = h('input', { type: 'checkbox', id: 'n-imp' }); imp.checked = n?.important === true;
  const until = h('input', { class: 'field', type: 'date', id: 'n-until', min: n?.date || koreaToday(), 'aria-label': '보이는 마지막 날' }); until.value = n?.until || '';
  const file = h('input', { type: 'file', accept: 'image/*', multiple: true, class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true' });
  const err = h('p', { class: 'error', role: 'alert' });
  const preview = h('div', { class: 'news-preview', hidden: true });
  let caret = null;
  for (const ev of ['input', 'keyup', 'click', 'select', 'blur']) body.addEventListener(ev, () => { caret = body.selectionEnd; });
  function changed() {
    ed.dirty = true;
    const p = nPhotoCount(body.value);
    count.textContent = `${body.value.length.toLocaleString()} / ${N_MAX_BODY.toLocaleString()}자 · 사진 ${p} / ${N_MAX_PHOTOS}장`;
    count.classList.toggle('over', body.value.length > N_MAX_BODY || p > N_MAX_PHOTOS);
    if (!preview.hidden) drawPreview();
  }
  function drawPreview() {
    const kids = [];
    for (const b of nBlocks(body.value)) {
      if (b.photo) { const img = h('img', { class: 'news-photo', src: nShow(b.photo), alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }); img.addEventListener('error', () => img.replaceWith(h('p', { class: 'error', text: '사진을 불러오지 못했어요. 앱에서도 이 사진은 빠져요.' })), { once: true }); kids.push(img); }
      else if (b.bad) kids.push(h('p', { class: 'error', text: `이 사진 줄은 앱에 안 보여요: ${b.bad}` }));
      else kids.push(h('p', null, b.text.flatMap((l, i) => (i ? [h('br'), l] : [l]))));
    }
    preview.replaceChildren(
      h('p', { class: 'muted small', text: `${N_WHERE[where].app}에서 이렇게 보여요` }),
      h('div', { class: 'card-top' }, h('span', { class: 'news-chips' }, nChips({ program: where, pinned: pin.checked, important: imp.checked, until: until.value })), h('span', { class: 'muted small', text: nDay(n?.date || koreaToday()) })),
      h('b', { class: 'news-title', text: title.value.trim() || '(제목)' }),
      h('div', { class: 'news-text' }, kids.length ? kids : h('p', { class: 'muted', text: '(글이 아직 없어요)' })));
  }
  for (const x of [title, body]) x.addEventListener('input', changed);
  for (const x of [pin, imp, until]) x.addEventListener('change', changed);
  changed(); ed.dirty = false;
  function insertLine(line) {
    const v = body.value, at = caret === null ? v.length : Math.min(caret, v.length);
    const before = v.slice(0, at), after = v.slice(at);
    const pre = before && !before.endsWith('\n') ? '\n' : '', post = after.startsWith('\n') ? '' : '\n';
    body.value = before + pre + line + post + after;
    caret = (before + pre + line + post).length;
    changed();
  }
  const photoBtn = h('button', { class: 'btn small', type: 'button', text: '🖼️ 사진 넣기', onclick: () => file.click() });
  file.addEventListener('change', async () => {
    const files = [...file.files];
    file.value = '';
    if (!files.length || photoBtn.disabled) return;
    photoBtn.disabled = true; err.textContent = '';
    let done = 0;
    try {
      for (const f of files) {
        if (nPhotoCount(body.value) >= N_MAX_PHOTOS) throw new Error(`사진은 한 글에 ${N_MAX_PHOTOS}장까지예요.`);
        photoBtn.textContent = files.length > 1 ? `올리는 중 ${done + 1}/${files.length}` : '올리는 중…';
        const blob = await nShrink(f);
        const { upload } = await news('photo', { type: blob.type });
        await nPut(upload, blob);
        insertLine(`[사진: ${upload.publicUrl}]`);
        done++;
      }
      toast(done > 1 ? `사진 ${done}장을 넣었어요` : '사진을 넣었어요');
    } catch (e) { err.textContent = e.message; }
    finally { photoBtn.disabled = false; photoBtn.textContent = '🖼️ 사진 넣기'; }
  });
  const prevBtn = h('button', { class: 'btn small', type: 'button', text: '👀 미리 보기', 'aria-expanded': 'false', onclick: () => {
    const open = preview.hidden; preview.hidden = !open;
    prevBtn.setAttribute('aria-expanded', String(open)); prevBtn.textContent = open ? '미리 보기 닫기' : '👀 미리 보기';
    if (open) { drawPreview(); preview.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  } });
  const tidyBtn = h('button', { class: 'btn small', type: 'button', text: '↵ 문장마다 줄 바꾸기', onclick: () => { const v = nBreak(body.value); if (v !== body.value) { body.value = v; changed(); } } });
  const save = h('button', { class: 'btn primary wide', type: 'button', text: n ? '고친 내용 저장' : '공지 올리기', onclick: async () => {
    if (save.disabled) return;
    err.textContent = '';
    if (!title.value.trim()) { title.focus(); err.textContent = '제목을 적어 주세요.'; return; }
    if (body.value.length > N_MAX_BODY) { body.focus(); err.textContent = `글은 ${N_MAX_BODY}자까지예요.`; return; }
    if (until.value && until.value < (n?.date || koreaToday())) { err.textContent = '보이는 마지막 날이 글 날짜보다 앞이에요.'; return; }
    save.disabled = true; save.textContent = '저장하는 중…';
    try {
      const req = { title: title.value, body: body.value, important: imp.checked, pinned: pin.checked, until: until.value || null, program: where };
      if (n) Object.assign(req, { id: n.id, date: n.date });
      await news('save', req);
      newsEd = null;
      await loadNews();
      toast(n ? '고친 내용을 저장했어요' : '공지를 올렸어요');
      render(); scrollTo(0, 0);
    } catch (e) { err.textContent = e.message; save.disabled = false; save.textContent = n ? '고친 내용 저장' : '공지 올리기'; }
  } });
  const back = async () => {
    if (ed.dirty && !await ask({ title: '쓰던 글을 버릴까요?', lines: ['저장하지 않은 글은 사라져요.'], ok: '버리기', danger: true, cancel: '계속 쓰기' })) return;
    closeNews();
  };
  const check = (input, label, hint) => h('label', { class: 'news-check', for: input.id }, input, h('span', null, h('b', { text: label }), h('span', { class: 'muted small', text: hint })));
  ed.el = h('section', { class: 'news news-edit' },
    h('div', { class: 'slim-row news-edit-head' }, h('b', { class: 'beta-title', text: n ? '공지 고치기' : '새 공지 쓰기' }), h('button', { class: 'btn small', type: 'button', text: '목록으로', onclick: back })),
    h('div', { class: 'card' },
      h('div', { class: 'news-where' }, h('span', { class: 'news-label', text: '올릴 곳' }), whereSeg, whereHint),
      h('label', { class: 'news-label', for: 'n-title', text: '제목' }), title,
      h('div', { class: 'slim-row' }, h('label', { class: 'news-label', for: 'n-body', text: '글' }), count), body,
      h('div', { class: 'news-tools' }, photoBtn, tidyBtn, prevBtn), file,
      h('p', { class: 'muted small', lines: '사진은 글자 커서가 있는 자리에 한 줄로 들어가요. [사진: …] 줄을 지우면 그 사진도 빠져요.' }),
      check(pin, '📌 맨 위에 고정', '목록 맨 위에 늘 보여요.'),
      check(imp, '중요 표시', '‘중요’ 표시가 붙어요.'),
      h('label', { class: 'news-label', for: 'n-until', text: '보이는 마지막 날 (비워 두면 계속 보여요)' }), until),
    preview, err, save);
  newsEd = ed;
  render(); scrollTo(0, 0);
  if (!n) title.focus({ preventScroll: true });
}
addEventListener('beforeunload', (e) => { if (newsEd?.dirty) { e.preventDefault(); e.returnValue = ''; } });

// ---------- 데이터 ----------
let loading = null;
async function load(manual = false) {
  if (!S.session) return render();
  if (loading) return loading;
  loading = (async () => {
    const [ok] = await Promise.all([
      (async () => {
        try {
          // 자동 갱신 목록은 따로 받아(안 되면 그 자리에 까닭 한 줄) 신청 목록이 막히지 않게(정기결제 — 2026-12-07 합침)
          const [orders, subs] = await Promise.all([bill('ops-orders'), bill('ops-subs').catch((err) => ({ error: err.message }))]);
          S.data = orders; S.subs = subs; setBadge(); return true;
        }
        catch (err) { if (err.status !== 401) toast(err.message, true); return false; }
      })(),
      S.tab === 'mem' ? loadMembers() : true,
      S.tab === 'msgs' ? loadMsgs() : true,
      S.tab === 'news' ? loadNews() : true]);
    if (manual && ok) toast('새로 불러왔어요');
    loading = null;
    render();
  })();
  return loading;
}
// 운영자가 바꾼 뒤 다시 읽기 — 그 전에 시작한 불러오기(1분마다)가 있으면 끝난 뒤 새로
async function reload() { if (loading) await loading; await load(); }
function setBadge() {
  const n = (S.data?.waiting || []).filter((o) => o.sent).length;
  try { n ? navigator.setAppBadge?.(n) : navigator.clearAppBadge?.(); } catch {}
}
async function loadDevices() {
  try { S.devices = (await bill('push-list')).devices; } catch { S.devices = []; }
  if (S.tab === 'set') render();
}
function signOut() {
  S.session = null; S.me = null; S.data = null; S.subs = null; S.devices = null; S.members = null; S.membersErr = ''; S.msgs = null; S.msgsErr = ''; S.drafts = {}; S.news = null; S.newsErr = ''; newsEd = null;
  ls.set('ops_session', null);
  render();
}
async function logoutHere() {
  if (!await ask({ title: '이 폰에서 로그아웃할까요?', lines: ['이 폰으로 오던 입금 알림도 멈춰요.'], ok: '로그아웃', danger: true })) return;
  const mine = ls.get('ops_push_id');
  if (mine) { try { await bill('push-del', { id: mine }); } catch {} ls.set('ops_push_id', null); }
  try { const reg = await navigator.serviceWorker?.getRegistration(); await (await reg?.pushManager.getSubscription())?.unsubscribe(); } catch {}
  signOut();
}

// ---------- 푸시 ----------
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
function deviceLabel() {
  const ua = navigator.userAgent;
  const name = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'iPad' : /Android/.test(ua) ? 'Android 폰' : '컴퓨터';
  const d = new Date();
  return `${name} · ${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()} 연결`;
}
async function register() {
  if (!pushReady()) return null;
  return navigator.serviceWorker.register('sw.js', { scope: './' });
}
async function enablePush(fromTap) {
  if (!pushReady()) return toast(isIOS() && !standalone() ? '홈 화면에 추가한 앱에서 알림을 켤 수 있어요' : '이 기기에서는 알림을 쓸 수 없어요', true);
  try {
    const perm = Notification.permission === 'granted' ? 'granted' : fromTap ? await Notification.requestPermission() : Notification.permission;
    if (perm !== 'granted') { if (fromTap) toast('알림이 허용되지 않았어요. 아이폰 설정 › 알림에서 켤 수 있어요', true); render(); return; }
    await register();
    const reg = await navigator.serviceWorker.ready;
    const { key } = await bill('push-key');
    let sub = await reg.pushManager.getSubscription();
    if (sub) {
      const cur = sub.options?.applicationServerKey;
      const same = cur && btoa(String.fromCharCode(...new Uint8Array(cur))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') === key;
      if (!same) { await sub.unsubscribe(); sub = null; }
    }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64u(key) });
    const j = await bill('push-add', { sub: sub.toJSON(), label: ls.get('ops_push_label') || deviceLabel() });
    if (!ls.get('ops_push_label')) ls.set('ops_push_label', deviceLabel());
    ls.set('ops_push_id', j.id);
    if (fromTap) toast('알림을 켰어요');
    S.devices = null;
    render();
  } catch (err) { if (fromTap) toast(err.message || '알림을 켜지 못했어요', true); }
}
// 앱을 열 때마다: 이미 허용했으면 조용히 다시 연결(서버 기록이 없어졌거나 폰을 바꾼 경우 대비)
function syncPush() { if (pushReady() && Notification.permission === 'granted') enablePush(false); }
async function testPush() {
  try { const j = await bill('push-test'); toast(j.sent ? `알림을 보냈어요(${j.sent}대)` : '받을 기기가 없어요. "알림 다시 연결"을 눌러 주세요', !j.sent); }
  catch (err) { toast(err.message, true); }
}
async function removeDevice(d) {
  if (!await ask({ title: '이 기기를 지울까요?', lines: [d.label, '이 기기로는 입금 알림이 더 오지 않아요.'], ok: '지우기', danger: true })) return;
  try { await bill('push-del', { id: d.id }); if (d.id === ls.get('ops_push_id')) ls.set('ops_push_id', null); S.devices = null; render(); }
  catch (err) { toast(err.message, true); }
}

// ---------- 시작 ----------
async function start() {
  register().catch(() => {});
  render();
  if (!S.session) return;
  try { S.me = (await call('bakje/member', { action: 'me' })).member; } catch {}   // 로그인 유지(60일씩 늘어남)
  await load();
  syncPush();
}
// 새 화면이 올라왔으면 저절로 새로 연다(12/22 — 휴대폰에 열어 둔 옛 화면이 그대로 남아 고친 것이 안 보였다). 글을 쓰거나 처리 중이면 다음에.
const MY_VERSION = /ops\.js\?v=(\d+)/.exec(document.currentScript?.src || '')?.[1] || '';
let versionAt = Date.now();
async function freshScreen() {
  if (!MY_VERSION || Date.now() - versionAt < 60000 || acting || S.busy || newsEd?.dirty || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) return;
  versionAt = Date.now();
  try {
    const html = await (await fetch(location.pathname, { cache: 'no-store' })).text(), next = /ops\.js\?v=(\d+)/.exec(html)?.[1];
    if (next && Number(next) > Number(MY_VERSION) && !acting) location.reload();
  } catch {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.session) { load(); freshScreen(); } });
// 서비스 워커: 'refresh' = 새 알림이 옴 · { open: '#msgs' } = 알림을 눌렀음(앱이 이미 열려 있을 때 — 그 화면으로)
navigator.serviceWorker?.addEventListener('message', (e) => {
  const d = e.data;
  if (d && typeof d === 'object' && typeof d.open === 'string') { const k = d.open.replace(/^#/, ''); if (Object.hasOwn(TABS, k) && S.session) go(k); return; }
  if (d === 'refresh' && S.session) load();
});
setInterval(() => { if (document.visibilityState === 'visible' && S.session) load(); }, 60000);
start();
