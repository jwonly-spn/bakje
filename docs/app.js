// 추억앨범 — 최초 박제판·박제판을 모아 두는 DJ 개인 SNS(DJ마다 따로 떨어진 앨범, 주소마다 하나).
// 어느 앨범인지: 주소(호스트)로 고른다 — 공개 버킷 h/<호스트>.json(없으면 함수 GET host). 미리 보기(localhost)는 ?album=.
// 보기: 공개 버킷의 snap/<앨범>/feed.json(서버가 글이 바뀔 때마다 새로 씀). 하트·글쓰기: Supabase 함수 bakje.
// 글쓰기는 "주인 기기"만 — 이 브라우저가 만든 열쇠(IndexedDB, 밖으로 못 꺼냄)로 서명한다(BAKJE/1).

const SB = 'https://aksegkhhugqvvaidgvro.supabase.co';
const KEY = 'sb_publishable_45cIqG4dGLSlev-rmNiVDg_uG8szVzD';
const API = SB + '/functions/v1/bakje/';
const PUB = SB + '/storage/v1/object/public/bakje/';
const MAX_PHOTOS = 10;
const PAPERS = [['cream', '크림'], ['rose', '분홍'], ['sky', '하늘'], ['lilac', '라일락'], ['mint', '민트']];
const KIND_NAME = { post: '게시물', board: '박제판', first: '최초 박제판', letter: '박제 편지' };
// 화면 틀(세로 ÷ 가로): 모든 글 9:16. 사진이 틀과 다르면 자르지 않고 남는 곳을 같은 사진으로 흐리게 채운다.
const FRAME = 16 / 9;
// 탭: 게시물 = 일반 게시물(post, 2026-11-05) + 최초 박제판(먼치킨 최초 박제판이 저절로 올라온다) · 박제판 = 올린 박제판 사진 · 달력 = 박제판을 달·날로 골라 보기
// 피드 = 일반 게시물(인스타그램 피드처럼 내려 보기, 2026-11-05). 처음 들어오면 늘 게시물 탭(주소에 t=feed 를 남기지 않는다).
const tabOf = (kind) => (kind === 'first' ? 'all' : kind === 'post' ? 'feed' : 'board');
const tabParam = (t) => (t === 'all' || t === 'feed' ? null : t);
const byDate = (list) => [...list].sort((a, b) => b.at - a.at);   // 날짜가 새것 먼저(같으면 서버 차례)
const LEGACY = 'hanijun';   // 한이준 앨범(처음 앨범)
const ALBUM_RE = /^[a-z][a-z0-9-]{1,30}$/;
const HOST = location.hostname.toLowerCase();
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(HOST);
const siteName = () => S.feed?.album?.name || (ALBUM === LEGACY ? '한이준 추억앨범' : '추억앨범');
// 프로필 사진을 따로 올리지 않았을 때(설정 › 사진 바꾸기로 바꾼다) — 한이준 앨범만 그림이 있다
const defaultAvatar = () => (ALBUM === LEGACY ? 'profile.webp' : 'icon.svg');
const enc = new TextEncoder();

// ---------- 작은 도구 ----------
const $ = (sel, root = document) => root.querySelector(sel);
// 안내 글 줄바꿈(2026-11-23 사용자 "글들이 줄바꿈 없이 난해해 보여"): 글은 그대로 두고 한글 문장 끝(. ? !) 뒤 빈칸에서 줄을 나눈다.
//  h(…, { lines: '…' }) 로 쓴다. 사용자 글(댓글·소개·캡션)에는 쓰지 않는다.
const SENTENCE_END = /(?<=[가-힣"”')\]][.?!])\s+/;
function linesOf(s) {
  const box = document.createElement('span');
  box.className = 'lines';
  String(s).split(SENTENCE_END).forEach((x, i) => { if (i) box.append(document.createElement('br')); box.append(x); });
  return box;
}
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'lines') el.append(linesOf(v));
    else if (k === 'value') el.value = v;
    else if (k === 'style') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (typeof v === 'boolean') el[k] = v;
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}
const ICONS = {
  heart: '<path d="M12 20.3s-7.4-4.5-9.2-9.1C1.5 7.9 3.5 4.6 7 4.6c2 0 3.6 1.1 5 2.9 1.4-1.8 3-2.9 5-2.9 3.5 0 5.5 3.3 4.2 6.6-1.8 4.6-9.2 9.1-9.2 9.1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  'plus-square': '<rect x="3.5" y="3.5" width="17" height="17" rx="4.5"/><path d="M12 8v8M8 12h8"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  more: '<circle cx="5" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.3" fill="currentColor" stroke="none"/>',
  share: '<path d="M4 13v6a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-6M16 7l-4-4-4 4M12 3v13"/>',
  pin: '<path d="M9 3.5h6l-1 6.5 3 3H7l3-3-1-6.5zM12 13v7.5"/>',
  grid: '<rect x="3.5" y="3.5" width="7" height="9" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="6" rx="1.6"/><rect x="3.5" y="15.5" width="7" height="5" rx="1.6"/><rect x="13.5" y="12.5" width="7" height="8" rx="1.6"/>',
  feed: '<rect x="4" y="3.5" width="16" height="12" rx="2"/><path d="M4 19h16M4 21.5h9"/>',
  left: '<path d="M15 5l-7 7 7 7"/>',
  right: '<path d="M9 5l7 7-7 7"/>',
  stack: '<rect x="7.5" y="7.5" width="13" height="13" rx="2"/><path d="M4 16.5V6a2 2 0 0 1 2-2h10.5"/>',
  letter: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3.6 6.5l8.4 6.4 8.4-6.4"/>',
  photo: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4"/>',
  trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0V4z"/><path d="M8 6H5.5a2.5 2.5 0 0 0 2.6 4.4M16 6h2.5a2.5 2.5 0 0 1-2.6 4.4M12 13v3.5M8.5 20h7M10 16.5h4l.5 3.5h-5z"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/><circle cx="8.5" cy="14.5" r="1" fill="currentColor" stroke="none"/><circle cx="12" cy="14.5" r="1" fill="currentColor" stroke="none"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 20.5c1.4-3.6 4.4-5.5 8-5.5s6.6 1.9 8 5.5"/>',
  comment: '<path d="M20.5 11.6c0 4.4-3.8 7.9-8.5 7.9-1.3 0-2.6-.3-3.7-.8L3.5 20l1.3-3.9c-.9-1.3-1.3-2.8-1.3-4.5 0-4.4 3.8-7.9 8.5-7.9s8.5 3.5 8.5 7.9z"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  block: '<circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M8.5 21h7"/>',
  headphones: '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3.5" y="14" width="4.5" height="6.5" rx="1.5"/><rect x="16" y="14" width="4.5" height="6.5" rx="1.5"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0"/>'
};
// 댓글 단 사람 표시(서버 bakje-social 이 정함 — 2026-11-23): owner 이 앨범 주인 · dj 이용권을 결제한 회원 · fan 리스너(결제하지 않은 회원)
//  이름 앞 작은 그림 + 이름 뒤 글 배지(DJ · 리스너 — 화면 읽기는 배지 글을 읽는다)
const ROLE_ICON = { owner: ['mic', 'DJ', 'role-owner'], dj: ['mic', 'DJ', 'role-dj'], fan: ['headphones', '리스너', 'role-fan'] };
const SOCIAL = '../bakje-social/';
const LETTER = '../bakje-letter/';   // 편지함(2026-12-09)
function icon(name, cls = '') {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('viewBox', '0 0 24 24');
  el.setAttribute('aria-hidden', 'true');
  el.setAttribute('class', ('ic ' + cls).trim());
  el.innerHTML = ICONS[name];
  return el;
}
const ls = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* 저장 못 해도 됨 */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* 없음 */ } }
};
// 이 탭에서만 기억(휴대폰 본인인증 창에 갔다 돌아올 때 무엇을 하던 중이었는지 · 가입 종류 · 앨범 사이 로그인을 이미 해 봤는지 등)
const ss = {
  get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { sessionStorage.setItem(k, v); } catch { /* 저장 못 해도 됨 */ } },
  del(k) { try { sessionStorage.removeItem(k); } catch { /* 없음 */ } }
};
const b64url = (bytes) => {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const hexOf = (buf) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha256hex = async (v) => hexOf(await crypto.subtle.digest('SHA-256', typeof v === 'string' ? enc.encode(v) : v));
const randomToken = () => b64url(crypto.getRandomValues(new Uint8Array(24)));
const ALPHA = 'abcdefghijkmnpqrstuvwxyz23456789';
const randomId = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((x) => ALPHA[x & 31]).join('');
const KST = 'Asia/Seoul';
const dayOf = (t) => new Intl.DateTimeFormat('en-CA', { timeZone: KST, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));
const dateText = (t) => new Intl.DateTimeFormat('ko-KR', { timeZone: KST, year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(t));
const num = (n) => Number(n || 0).toLocaleString('ko-KR');
const param = (k) => new URLSearchParams(location.search).get(k);
function urlWith(changes) {
  const u = new URL(location.href);
  for (const [k, v] of Object.entries(changes)) { if (v == null || v === '') u.searchParams.delete(k); else u.searchParams.set(k, v); }
  return u.pathname + u.search;
}
function vid() {
  let v = ls.get('bj_vid');
  if (!v || !/^[-_A-Za-z0-9]{32}$/.test(v)) { v = randomToken(); ls.set('bj_vid', v); }
  return v;
}
function readSet(k) { try { return new Set(JSON.parse(ls.get(k) || '[]')); } catch { return new Set(); } }

// ---------- 카카오 로그인·휴대폰 본인인증에서 돌아온 자리 ----------
// 주소에 붙어 온 값(#bjlogin=… · #bjlogin-error=… · #bjsso=… · ?bjverify=1&identityVerificationId=…)을 맨 먼저 떼어 두고 주소를 원래대로 돌린다
//  (앨범·탭·글 번호를 읽기 전에 — 본인인증을 시작할 때 있던 주소로 되돌린다).
const RETURN = (() => {
  try {
    const m = /^#(bjlogin|bjlogin-error|bjsso)=([-_A-Za-z0-9]{1,64})$/.exec(location.hash);
    if (m) {
      history.replaceState(history.state, '', location.pathname + location.search);
      return m[1] === 'bjlogin' ? { kind: 'ticket', ticket: m[2] } : m[1] === 'bjsso' ? { kind: 'sso', code: m[2] } : { kind: 'login-error', code: m[2] };
    }
    const q = new URLSearchParams(location.search);
    if (q.get('bjverify') !== '1') return null;
    let saved = null;
    try { saved = JSON.parse(ss.get('bj_verify') || 'null'); } catch { /* 없음 */ }
    ss.del('bj_verify');
    const back = typeof saved?.back === 'string' && /^(\?.*)?$/.test(saved.back) && !saved.back.includes('bjverify') ? saved.back : '';
    history.replaceState(null, '', location.pathname + back);
    const id = q.get('identityVerificationId') || '';
    return {
      kind: 'verify', mode: saved?.mode === 'find' || saved?.mode === 'join' ? saved.mode : '', savedId: typeof saved?.id === 'string' ? saved.id : '',
      id: /^[-_A-Za-z0-9]{4,80}$/.test(id) ? id : '', code: q.get('code') || '', message: (q.get('message') || '').slice(0, 200)
    };
  } catch { return null; }
})();

// ---------- 휴대폰 카드 결제에서 돌아온 자리(2026-11-23) ----------
// 서버 card-start 의 redirectUrl = 이 앨범 주소 + ?pay=<신청 번호>, 포트원이 paymentId·code·message 를 덧붙인다. 떼어 두고 주소에서 지운다.
const PAY_BACK = (() => {
  try {
    const q = new URLSearchParams(location.search);
    if (!q.has('pay')) return null;
    const id = q.get('pay') || '';
    const out = /^o[a-z0-9]{11}$/.test(id) && (!q.get('paymentId') || q.get('paymentId') === 'mk-' + id) ? { id, code: q.get('code') || '', message: q.get('message') || '' } : null;
    const u = new URL(location.href);
    for (const k of ['pay', 'paymentId', 'code', 'message', 'pgCode', 'pgMessage', 'transactionType', 'txId']) u.searchParams.delete(k);
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
    return out;
  } catch { return null; }
})();
// ---------- 휴대폰 카드 등록(자동 갱신)에서 돌아온 자리(2026-11-24 정기결제) ----------
// 서버 sub-start·sub-card 의 redirectUrl = 이 앨범 주소 + ?sub=<구독 번호>, 포트원이 billingKey(또는 code·message)를 덧붙인다.
//  PAY_BACK 과 같은 자리에서 떼어 두고 곧바로 주소에서 지운다 — 빌링키가 주소·방문 기록에 남지 않게(메모리에서 한 번 쓰고 비움, subBack).
const SUB_BACK = (() => {
  try {
    const q = new URLSearchParams(location.search);
    if (!q.has('sub') && !q.has('billingKey')) return null;
    const id = q.get('sub') || '', key = q.get('billingKey') || '';
    const out = /^s[a-z0-9]{11}$/.test(id) ? { id, billingKey: /^[!-~]{1,200}$/.test(key) ? key : '', code: q.get('code') || '', message: q.get('message') || '' } : null;
    const u = new URL(location.href);
    for (const k of ['sub', 'billingKey', 'code', 'message', 'pgCode', 'pgMessage', 'transactionType']) u.searchParams.delete(k);
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
    return out;
  } catch { return null; }
})();

// ---------- 어느 앨범인지 ----------
// 한 번 알아낸 앨범은 이 브라우저에 기억해 두고(다음엔 바로 그린다), 뒤에서 다시 확인한다.
const albumParam = LOCAL ? (param('album') || '') : '';
let ALBUM = ALBUM_RE.test(albumParam) ? albumParam : (ls.get('bj_album') || (LOCAL ? LEGACY : ''));
async function resolveAlbum() {
  if (LOCAL) return ALBUM;
  try {
    const r = await fetch(PUB + 'h/' + HOST + '.json?t=' + Math.floor(Date.now() / 60000), { cache: 'no-store' });
    if (r.ok) { const j = await r.json(); if (ALBUM_RE.test(j?.album || '')) return j.album; }
  } catch { /* 함수로 */ }
  try { const j = await call('host', { query: { h: HOST } }); if (ALBUM_RE.test(j.album || '')) return j.album; }
  catch (e) { if (e.status === 404) return null; }
  return ALBUM || undefined;   // 인터넷 문제: 기억한 앨범(없으면 모름)
}
const feedKey = () => (ALBUM === LEGACY ? 'bj_feed' : 'bj_feed:' + ALBUM);

// ---------- 주인 기기 열쇠 ----------
const DEV_DB = 'bakje-owner', DEV_STORE = 'keys', DEV_ID = 'main';
const deviceSupported = () => typeof indexedDB !== 'undefined' && !!globalThis.crypto?.subtle && isSecureContext;
function openDevDb() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DEV_DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(DEV_STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
function devTx(db, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(DEV_STORE, mode);
    const req = fn(t.objectStore(DEV_STORE));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
  });
}
let device = null;
async function identity({ create = true } = {}) {
  if (device) return device;
  if (!deviceSupported()) return null;
  const db = await openDevDb();
  try {
    let rec = await devTx(db, 'readonly', (s) => s.get(DEV_ID));
    if (!rec) {
      if (!create) return null;
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
      rec = { privateKey: pair.privateKey, publicKey: b64url(await crypto.subtle.exportKey('spki', pair.publicKey)), created: Date.now() };
      await devTx(db, 'readwrite', (s) => s.put(rec, DEV_ID));
      try { navigator.storage?.persist?.()?.catch?.(() => {}); } catch { /* 선택 */ }
    }
    device = rec;
    return rec;
  } finally { db.close(); }
}
async function forgetDevice() {
  device = null;
  await new Promise((resolve) => { const r = indexedDB.deleteDatabase(DEV_DB); r.onsuccess = r.onerror = r.onblocked = () => resolve(); });
}
async function signed(action, payload) {
  const me = await identity();
  if (!me) throw Error('이 브라우저에서는 주인 기기를 쓸 수 없어요.');
  const timestamp = Date.now(), nonce = randomToken();
  const text = `BAKJE/1\n${action}\n${timestamp}\n${nonce}\n${me.publicKey}\n${await sha256hex(JSON.stringify(payload ?? null))}`;
  const signature = b64url(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, me.privateKey, enc.encode(text)));
  return { action, timestamp, nonce, publicKey: me.publicKey, signature, payload };
}

// ---------- 서버 ----------
// session: 회원 로그인 표(x-bj-session)를 함께 보낸다(있을 때만)
async function call(path, { method = 'GET', body, query = {}, timeout = 25000, session = false, base = API } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  const sent = session ? S.session : '';   // 이 요청에 실은 로그인 표 — 401 이 늦게 와도 어느 로그인의 답인지 안다
  const sess = sent ? { 'x-bj-session': sent } : {};
  let res;
  try {
    const qs = method === 'GET' ? '?' + new URLSearchParams({ apikey: KEY, ...(ALBUM ? { album: ALBUM } : {}), ...query }) : '';
    res = await fetch(base + path + qs, {
      method, signal: ctl.signal, cache: 'no-store',
      headers: method === 'GET' ? sess : { apikey: KEY, 'Content-Type': 'application/json', ...sess },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch {
    throw Object.assign(Error('인터넷 연결을 확인해 주세요.'), { status: 0 });
  } finally { clearTimeout(timer); }
  let data = null;
  try { data = await res.json(); } catch { /* 아래 */ }
  if (!res.ok || !data?.ok) throw Object.assign(Error(data?.error || '잠시 문제가 생겼어요. 조금 뒤에 다시 해 주세요.'), { status: res.status, data, sent });
  return data;
}
// 주인 요청에는 늘 이 앨범을 넣는다(서명 안 — 다른 앨범 주소에서 쓸 수 없다)
// 주인 동작: 이 기기가 주인 기기면 기기 서명, 아니면 DJ 계정(로그인 + 이 앨범 연결)으로(2026-11-05)
const acctOwner = () => Boolean(S.session && Array.isArray(S.owns) && S.owns.includes(ALBUM));
const ownerCall = async (action, payload) => (acctOwner() && ls.get('bj_owner') !== '1')
  ? call('owner', { method: 'POST', body: { action, payload: { ...payload, album: ALBUM } }, session: true })
  : call('owner', { method: 'POST', body: await signed(action, { ...payload, album: ALBUM }) });
// 주인 표시 = 주인 기기 또는 DJ 계정
function syncOwner() {
  const on = ls.get('bj_owner') === '1' || acctOwner();
  if (on !== S.owner) { S.owner = on; render(); }
  if (on && !S.notes && !S.notesBusy) loadNotes();
}

// ---------- DJ 알림(누가 하트·댓글·답글을 남겼는지 — 서버 bakje-social, 주인만) ----------
const notesKey = () => 'bj_notes_seen_' + ALBUM;
async function notesCall() {
  if (acctOwner() && ls.get('bj_owner') !== '1') return call(SOCIAL + 'notes', { method: 'POST', body: { album: ALBUM }, session: true });
  return call(SOCIAL + 'notes', { method: 'POST', body: await signed('notes', { album: ALBUM }) });
}
async function loadNotes() {
  S.notesBusy = true;
  try { S.notes = (await notesCall()).notes || []; } catch { /* 다음에 다시 */ }
  S.notesBusy = false;
  paintBell();
}
const unreadNotes = () => { const seen = Number(ls.get(notesKey()) || 0); return (S.notes || []).filter((n) => n.at > seen).length; };
function bellButton() {
  if (!S.owner) return null;
  const n = unreadNotes();
  return h('button', { class: 'icon-btn bell', id: 'bell', type: 'button', 'aria-label': n ? `알림 ${n}개 새로 왔어요` : '알림', title: '알림', onclick: openNotes },
    icon('bell'), n ? h('i', { class: 'bell-dot', text: n > 99 ? '99+' : String(n) }) : null);
}
function paintBell() { const b = $('#bell'); if (b) b.replaceWith(bellButton()); }
// 하트는 글마다 묶어서("밤톨님, 달무리님 외 3명"), 댓글·답글은 하나씩
function noteRows(notes) {
  const rows = [], hearts = new Map();
  for (const n of notes) {
    if (n.kind !== 'heart') { rows.push({ at: n.at, post: n.post, list: [n], kind: n.kind }); continue; }
    if (!hearts.has(n.post)) { const g = { at: n.at, post: n.post, list: [], kind: 'heart' }; hearts.set(n.post, g); rows.push(g); }
    hearts.get(n.post).list.push(n);
  }
  return rows.sort((a, b) => b.at - a.at);
}
function noteText(r) {
  if (r.kind === 'heart') {
    const names = [...new Set(r.list.filter((n) => n.nick).map((n) => n.nick))].slice(0, 2);
    const rest = r.list.length - r.list.filter((n) => n.nick && names.includes(n.nick)).length;
    if (!names.length) return [h('b', { text: `손님 ${num(r.list.length)}명` }), '이 하트를 눌렀어요.'];
    return [h('b', { text: names.join('님, ') + '님' }), rest > 0 ? ` 외 ${num(rest)}명` : '', '이 하트를 눌렀어요.'];
  }
  const n = r.list[0];
  return [h('b', { text: (n.nick || '회원') + '님' }), r.kind === 'reply' ? '이 답글을 남겼어요: ' : '이 댓글을 남겼어요: ', h('span', { class: 'note-quote', text: n.text })];
}
function openNotes() {
  const seen = Number(ls.get(notesKey()) || 0);
  const box = h('div', { class: 'sheet-body notes-body' });
  const paint = () => {
    const rows = noteRows(S.notes || []);
    if (!S.notes) { box.replaceChildren(h('p', { class: 'muted', text: '불러오는 중…' })); return; }
    if (!rows.length) { box.replaceChildren(h('p', { class: 'muted notes-empty', lines: '아직 알림이 없어요. 누가 하트를 누르거나 댓글을 달면 여기에 보여요.' })); return; }
    box.replaceChildren(h('ul', { class: 'notes' }, rows.map((r) => {
      const p = findPost(r.post), ph = p?.photos?.[0];
      return h('li', null, h('button', { class: 'note' + (r.at > seen ? ' new' : ''), type: 'button', onclick: () => { d.dismiss(); if (p) openViewer(r.post); else toast('지운 글이에요.'); } },
        h('span', { class: 'note-ic ' + r.kind }, icon(r.kind === 'heart' ? 'heart' : 'comment')),
        h('span', { class: 'note-text' }, h('span', null, ...noteText(r)), h('time', { class: 'muted', text: ago(r.at) })),
        ph ? h('img', { class: 'note-thumb', src: photoUrl(ph.t), alt: '', loading: 'lazy' }) : null));
    })), h('p', { class: 'muted small notes-foot', lines: '최근 60일 알림이에요. 로그인하지 않은 사람의 하트는 "손님"으로 보여요.' }));
  };
  // 새 편지가 있으면 맨 위에 한 줄(2026-12-09)
  const letterRow = S.letterInfo?.n > 0 ? h('div', { class: 'lt-note-wrap' }, h('button', { class: 'note new', type: 'button', onclick: () => { d.dismiss(); openLetterBox(); } },
    h('span', { class: 'note-ic lt' }, icon('letter')),
    h('span', { class: 'note-text' }, h('b', { text: `📮 새 편지 ${num(S.letterInfo.n)}통` }), h('span', { class: 'muted small', text: '눌러서 편지함 열기' })))) : null;
  const d = sheet(h('div', null,
    h('div', { class: 'sheet-head' }, h('h2', { text: '알림' }), h('button', { class: 'icon-btn', type: 'button', 'aria-label': '닫기', onclick: () => d.dismiss() }, icon('close'))),
    letterRow, box), { cls: 'small', label: '알림' });
  paint();
  const mark = () => { const top = Math.max(0, ...(S.notes || []).map((n) => n.at)); if (top) ls.set(notesKey(), String(top)); paintBell(); };
  mark();
  loadNotes().then(() => { paint(); mark(); });
}
async function fetchFeed(fresh) {
  try {
    const r = await fetch(PUB + `snap/${ALBUM}/feed.json?t=` + (fresh ? Date.now() : Math.floor(Date.now() / 10000)), { cache: 'no-store' });
    if (r.ok) { const j = await r.json(); if (j && Array.isArray(j.posts)) return j; }
  } catch { /* 함수로 */ }
  return (await call('feed')).snap;
}
async function put(file, blob, bucket = 'bakje') {
  let res;
  try {
    res = await fetch(`${SB}/storage/v1/object/upload/sign/${bucket}/${file.path}?token=${encodeURIComponent(file.token)}`, {
      method: 'PUT', body: blob,
      headers: { apikey: KEY, 'Content-Type': 'image/jpeg', 'cache-control': 'max-age=31536000', 'x-upsert': 'false' }
    });
  } catch { throw Error('사진을 올리지 못했어요. 인터넷 연결을 확인해 주세요.'); }
  if (!res.ok) throw Error(`사진을 올리지 못했어요 (${res.status}). 다시 해 주세요.`);
}

// ---------- 사진 줄이기(자르지 않음, 위치 정보 등은 빠짐) ----------
async function readImage(file) {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  try { await img.decode(); } catch { URL.revokeObjectURL(url); throw Error('사진을 읽을 수 없어요: ' + (file.name || '사진')); }
  return { img, url };
}
function shrink(img, maxEdge, quality) {
  const W = img.naturalWidth, H = img.naturalHeight;
  const s = Math.min(1, maxEdge / Math.max(W, H));
  const w = Math.max(1, Math.round(W * s)), hh = Math.max(1, Math.round(H * s));
  const c = document.createElement('canvas');
  c.width = w; c.height = hh;
  const x = c.getContext('2d');
  x.fillStyle = '#fff';
  x.fillRect(0, 0, w, hh);
  x.imageSmoothingQuality = 'high';
  x.drawImage(img, 0, 0, w, hh);
  return new Promise((resolve, reject) => c.toBlob((b) => {
    c.width = c.height = 0;
    b ? resolve({ blob: b, w, h: hh }) : reject(Error('사진을 바꾸지 못했어요.'));
  }, 'image/jpeg', quality));
}
async function preparePhoto(file) {
  const { img, url } = await readImage(file);
  try {
    const full = await shrink(img, 2560, 0.9);
    const thumb = await shrink(img, 720, 0.82);
    return { kind: 'new', full: full.blob, thumb: thumb.blob, w: full.w, h: full.h, preview: URL.createObjectURL(thumb.blob) };
  } finally { URL.revokeObjectURL(url); }
}

// ---------- 상태 ----------
const S = {
  feed: null,
  tab: ['board', 'cal'].includes(param('t')) ? param('t') : param('t') === 'letter' ? 'cal' : 'all',
  view: ls.get('bj_view') === 'feed' ? 'feed' : 'grid',
  owner: ls.get('bj_owner') === '1',
  hearted: readSet('bj_hearted'),
  vid: vid(),
  cal: calFromUrl(),   // 달력: {ym: 'YYYY-MM' | null(가장 최근 박제판이 있는 달), day: 'YYYY-MM-DD' | null(그 달 전체)}
  // 회원: members = 서버의 회원 설정(없으면 예전 서버 — 회원·댓글 화면을 숨긴다), session = 로그인 표(이 주소의 localStorage), me = 내 계정
  members: null,
  session: /^[-_A-Za-z0-9]{43}$/.test(ls.get('bj_session') || '') ? ls.get('bj_session') : '',
  me: null,
  owns: [],      // 내 계정이 관리하는 앨범(DJ 계정) — 서버 me 의 owns
  banned: false
};
if (S.session) {
  try { const m = JSON.parse(ls.get('bj_me') || 'null'); if (m && typeof m.id === 'string') S.me = m; } catch { /* 없음 */ }
  try { const o = JSON.parse(ls.get('bj_owns') || '[]'); if (Array.isArray(o)) S.owns = o.filter((x) => typeof x === 'string'); } catch { /* 없음 */ }
  if (S.owns.includes(ALBUM)) S.owner = true;
}
const posts = () => S.feed?.posts || [];
const findPost = (id) => posts().find((p) => p.id === id);
// 지금 보이는 글(큰 화면의 이전·다음 차례와 같다): 날짜가 새것 먼저. 달력 탭은 고른 달·날의 박제판
function shown() {
  if (S.tab === 'cal') return calSelection();
  return byDate(posts().filter((p) => tabOf(p.kind) === S.tab));
}
const profileName = () => S.feed?.profile?.name || siteName();
function setFeed(feed) {
  if (!feed || !Array.isArray(feed.posts)) return;
  if (S.feed && feed.snapAt < S.feed.snapAt) return;
  S.feed = feed;
  try { ls.set(feedKey(), JSON.stringify(feed)); } catch { /* 너무 크면 안 남김 */ }
}

// ---------- 알림·확인 ----------
let toastTimer = 0;
function toast(message, bad = false) {
  let el = $('#toast');
  if (!el) {
    el = h('div', { id: 'toast', class: 'toast', role: 'status', 'aria-live': 'polite' });
    // 큰 화면·글쓰기 창(맨 위 층) 위에도 보이게 popover 로 띄운다
    if ('popover' in HTMLElement.prototype) el.popover = 'manual';
    document.body.append(el);
  }
  el.textContent = message;
  el.classList.toggle('bad', bad);
  if (el.popover) { try { el.hidePopover(); } catch { /* 이미 닫힘 */ } try { el.showPopover(); } catch { /* 안 됨 */ } }
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('show');
    if (el.popover) setTimeout(() => { if (!el.classList.contains('show')) try { el.hidePopover(); } catch { /* 이미 닫힘 */ } }, 250);
  }, 2600);
}
// 작은 창. 닫을 때는 d.dismiss() — close 이벤트를 기다리지 않고 바로 치운다.
//  sticky: 바깥(어두운 곳)을 눌러도 닫지 않는다(쓰던 글이 날아가지 않게).
function sheet(content, { cls = '', label = '', sticky = false, onClose } = {}) {
  const d = h('dialog', { class: 'sheet ' + cls, 'aria-label': label });
  d.append(content);
  let done = false;
  d.dismiss = () => {
    if (done) return;
    done = true;
    try { if (d.open) d.close(); } catch { /* 이미 닫힘 */ }
    d.remove();
    onClose?.();
  };
  d.addEventListener('close', () => d.dismiss());
  d.addEventListener('click', (e) => { if (e.target === d && !sticky) d.dismiss(); });
  document.body.append(d);
  d.showModal();
  return d;
}
function confirmBox(message, okText = '확인', danger = false) {
  return new Promise((resolve) => {
    let answer = false;
    const ok = h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), type: 'button', text: okText, onclick: () => { answer = true; d.dismiss(); } });
    const d = sheet(h('div', { class: 'confirm' },
      h('p', { text: message }),
      h('div', { class: 'row end' }, h('button', { class: 'btn', type: 'button', text: '그만두기', onclick: () => d.dismiss() }), ok)
    ), { cls: 'small', label: '확인', onClose: () => resolve(answer) });
    ok.focus();
  });
}

// ---------- 하트 ----------
function paintHearts(id) {
  const p = findPost(id);
  if (!p) return;
  const on = S.hearted.has(id);
  document.querySelectorAll(`[data-heart="${id}"]`).forEach((b) => {
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-label', on ? '하트 취소' : '하트');
    const c = b.querySelector('.count');
    if (c) c.textContent = num(p.hearts);
  });
  document.querySelectorAll(`[data-hearts-of="${id}"]`).forEach((el) => { el.textContent = num(p.hearts); });
  const total = $('#stat-hearts');
  if (total) total.textContent = num(posts().reduce((n, x) => n + (x.hearts || 0), 0));
}
const heartBusy = new Set();
async function toggleHeart(id, force) {
  const p = findPost(id);
  if (!p || heartBusy.has(id)) return;
  const on = force ?? !S.hearted.has(id);
  if (on === S.hearted.has(id)) return;
  heartBusy.add(id);
  const before = p.hearts || 0;
  p.hearts = Math.max(0, before + (on ? 1 : -1));
  on ? S.hearted.add(id) : S.hearted.delete(id);
  ls.set('bj_hearted', JSON.stringify([...S.hearted]));
  paintHearts(id);
  try {
    const r = await call('heart', { method: 'POST', body: { post: id, vid: S.vid, on } });
    if (typeof r.hearts === 'number') p.hearts = r.hearts;
    // DJ 알림(누가 하트를 눌렀는지) — 주인 본인은 빼고, 실패해도 하트는 그대로
    if (!S.owner && !r.limited) call(SOCIAL + 'heart-note', { method: 'POST', body: { post: id, vid: S.vid, on }, session: true }).catch(() => {});
  } catch (e) {
    p.hearts = before;
    on ? S.hearted.delete(id) : S.hearted.add(id);
    ls.set('bj_hearted', JSON.stringify([...S.hearted]));
    toast(e.message, true);
  } finally {
    heartBusy.delete(id);
    paintHearts(id);
  }
}
function burst(host) {
  const b = h('span', { class: 'burst', 'aria-hidden': 'true' }, icon('heart', 'fillable'));
  host.append(b);
  setTimeout(() => b.remove(), 900);
}

// ---------- 글 그리기(인스타그램처럼) ----------
// 저장소 경로 → 주소(글쓰기 미리 보기는 이 브라우저의 blob: 주소를 그대로 쓴다)
const photoUrl = (path) => (/^(blob:|https?:)/.test(path) ? path : PUB + path);
const avatarSrc = (path) => (path ? photoUrl(path) : defaultAvatar());
function avatarEl(size = '', ring = false) {
  return h('span', { class: `avatar ${size}${ring ? ' ring' : ''}` },
    h('img', { class: 'avatar-img', src: avatarSrc(S.feed?.profile?.avatar), alt: '' }));
}
function letterCard(letter, at) {
  return h('div', { class: 'letter paper-' + (letter.paper || 'cream') },
    letter.to ? h('p', { class: 'to', text: 'To. ' + letter.to }) : null,
    letter.text ? h('p', { class: 'body', text: letter.text }) : null,
    h('div', { class: 'sign' },
      letter.from ? h('p', { class: 'from', text: 'From. ' + letter.from }) : null,
      h('p', { class: 'when', text: dateText(at) }))
  );
}
// 사진 비율(세로 ÷ 가로) — 휴대폰 큰 화면의 사진 칸 높이. 아주 극단적인 사진만 0.25~4 로 막는다.
const photoRatio = (ph) => (ph?.w > 0 && ph?.h > 0 ? String(Math.min(4, Math.max(0.25, ph.h / ph.w))) : '');
// 사진 넘기기: 사진은 자르지 않는다(contain). 휴대폰은 칸이 사진 비율 그대로, PC 는 남는 곳이 검정(2026-11-05)
function carousel(post) {
  const list = post.photos;
  const track = h('div', { class: 'slides', tabindex: '0', 'aria-label': '사진' });
  const dots = list.length > 1 ? h('div', { class: 'dots' }, list.map((_, i) => h('span', { class: i ? '' : 'on' }))) : null;
  const counter = list.length > 1 ? h('span', { class: 'counter', text: `1/${list.length}` }) : null;
  list.forEach((ph, i) => {
    track.append(h('div', { class: 'slide' },
      h('img', { class: 's-bg', src: photoUrl(ph.t), alt: '', 'aria-hidden': 'true', decoding: 'async', loading: i ? 'lazy' : 'eager' }),
      h('img', { class: 's-img', src: photoUrl(ph.f), alt: `${KIND_NAME[post.kind]} 사진 ${i + 1}`, decoding: 'async', loading: i ? 'lazy' : 'eager', width: String(ph.w), height: String(ph.h) })));
  });
  const go = (d) => track.scrollBy({ left: d * track.clientWidth, behavior: 'smooth' });
  const prev = list.length > 1 ? h('button', { class: 'nav prev', type: 'button', 'aria-label': '이전 사진', onclick: () => go(-1) }, icon('left')) : null;
  const next = list.length > 1 ? h('button', { class: 'nav next', type: 'button', 'aria-label': '다음 사진', onclick: () => go(1) }, icon('right')) : null;
  let raf = 0;
  track.addEventListener('scroll', () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
      // 휴대폰: 사진 칸 높이를 지금 사진 비율에 맞춘다(사진마다 비율이 달라도 여백 없이)
      if (list[i]) wrap.closest('.post')?.style.setProperty('--pratio', photoRatio(list[i]));
      if (dots) [...dots.children].forEach((d, k) => d.classList.toggle('on', k === i));
      if (counter) counter.textContent = `${i + 1}/${list.length}`;
      if (prev) prev.disabled = i <= 0;
      if (next) next.disabled = i >= list.length - 1;
    });
  }, { passive: true });
  if (prev) prev.disabled = true;
  track.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); go(-1); } if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); go(1); } });
  // 두 번 톡 → 하트
  let last = 0, lx = 0, ly = 0;
  const wrap = h('div', { class: 'carousel' }, track, prev, next, counter, dots);
  track.addEventListener('pointerup', (e) => {
    const now = e.timeStamp;
    if (now - last < 320 && Math.abs(e.clientX - lx) < 30 && Math.abs(e.clientY - ly) < 30) {
      last = 0;
      burst(wrap);
      if (!S.hearted.has(post.id)) toggleHeart(post.id, true);
    } else { last = now; lx = e.clientX; ly = e.clientY; }
  });
  return wrap;
}
// 최초 박제판의 판 이름·채운 칸(먼치킨이 올린 글은 extra, 손으로 올린 글은 글 첫 줄에서)
function firstInfo(post) {
  const x = post.extra || {};
  const title = x.title || (post.caption || '').split('\n')[0].replace(/^🏆\s*/, '').replace(/\s*최초\s*박제판?\s*$/, '').trim().slice(0, 20);
  return { title, filled: Number(x.filled) || 0, total: Number(x.total) || 0, bot: x.bot === true };
}
// 최초 박제판 종료 날짜(ends, 한국 날짜) → 남은 날. 오늘이 끝나는 날이면 0, 지났으면 음수
function endsInfo(post) {
  if (post.kind !== 'first' || !/^\d{4}-\d{2}-\d{2}$/.test(post.ends || '')) return null;
  const left = Math.round((Date.parse(post.ends + 'T00:00:00Z') - Date.parse(dayOf(Date.now()) + 'T00:00:00Z')) / 86400000);
  const [, m, d] = post.ends.split('-').map(Number);
  const date = `${m}월 ${d}일`;
  return left > 0 ? { left, tag: `D-${left}`, text: `${date} 종료`, long: `종료까지 ${num(left)}일 · ${date}` }
    : left === 0 ? { left, tag: 'D-DAY', text: '오늘 종료', long: `오늘(${date}) 종료` }
    : { left, tag: '종료', text: `${date} 종료됨`, long: `${date}에 종료됐어요` };
}
// 한 글(큰 화면): 머리(앨범 이름) · 사진(왼쪽 위에 후원자 닉네임) · 하트 줄 · 글 칸(후원자 닉네임 → 스푼 테마 → 날짜 → 글).
//  넓은 화면에서는 사진 왼쪽, 나머지 오른쪽. 사진 칸은 9:16 틀이다. preview: 글쓰기 미리 보기(단추 없이)
function postCard(post, { preview = false } = {}) {
  const hasPhotos = post.photos?.length > 0;
  const fi = post.kind === 'first' ? firstInfo(post) : null;
  const sub = fi ? [h('span', { class: 'kind kind-first', text: KIND_NAME.first }), fi.total ? ` · ${num(fi.filled)}/${num(fi.total)}칸` : '']
    : post.pinned ? ['고정됨'] : [];
  const head = h('header', { class: 'p-head' },
    preview ? null : h('button', { class: 'icon-btn p-back', type: 'button', 'aria-label': '뒤로', onclick: () => closeViewer() }, icon('left')),
    avatarEl('sm'),
    h('div', { class: 'p-who' },
      h('strong', { text: profileName() }),
      sub.length ? h('span', { class: 'p-sub' }, sub) : null),
    S.owner && !preview ? h('button', { class: 'icon-btn', type: 'button', 'aria-label': '글 메뉴', onclick: () => postMenu(post) }, icon('more')) : null);
  const media = hasPhotos
    ? h('div', { class: 'p-media' }, carousel(post), donorMark(post))
    : h('div', { class: 'p-media letter-only paper-' + (post.letter?.paper || 'cream') }, letterCard(post.letter || {}, post.at));
  const talk = !preview && !!S.members;   // 댓글(서버가 회원 기능을 아는 판일 때만)
  const actions = h('div', { class: 'p-actions' },
    heartButton(post),
    talk ? h('button', { class: 'icon-btn', type: 'button', 'aria-label': '댓글 달기', onclick: () => focusComposer(post.id) }, icon('comment')) : null,
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': '링크 공유', onclick: () => sharePost(post) }, icon('share')),
    h('p', { class: 'p-likes' }, '하트 ', h('b', { dataset: { heartsOf: post.id }, text: num(post.hearts) }), '개'));
  const theme = post.theme || fi?.title || '';
  const end = endsInfo(post);
  const body = h('div', { class: 'p-body' },
    h('div', { class: 'p-info' },
      post.donor ? h('strong', { class: 'p-donor', text: post.donor }) : null,
      theme ? h('p', { class: 'p-theme' }, h('span', { class: 'p-label', text: '스푼 테마' }), theme) : null,
      end ? h('p', { class: 'p-ends' + (end.left < 0 ? ' is-over' : end.left <= 3 ? ' is-soon' : '') },
        h('span', { class: 'p-dday', text: end.tag }), end.long) : null,
      h('time', { class: 'p-day', datetime: new Date(post.at).toISOString(), text: dateText(post.at) })),
    hasPhotos && post.letter ? letterCard(post.letter, post.at) : null,
    post.caption ? h('p', { class: 'p-caption', text: post.caption }) : null,
    talk ? h('section', { class: 'cm', 'aria-label': '댓글', dataset: { comments: post.id } }) : null);
  const card = h('article', { class: 'post in-viewer' + (preview ? ' is-preview' : '') + (talk ? ' has-compose' : ''), dataset: { post: post.id } },
    head, media, actions, body, talk ? h('div', { class: 'p-compose', dataset: { compose: post.id } }) : null);
  card.style.setProperty('--ratio', String(FRAME));
  // 휴대폰(2026-11-04 사용자 "모바일에서 이런 여백들이 너무 거슬려"): 사진 칸을 첫 사진 비율(세로/가로) 그대로 — 화면 너비를 꽉 채우고 흐린 여백이 없다.
  //  비율이 너무 극단이면 0.5~2 사이로(나머지는 예전처럼 흐린 채움). 넓은 화면은 9:16 틀 그대로(--ratio).
  const p0 = hasPhotos ? post.photos[0] : null;
  if (photoRatio(p0)) card.style.setProperty('--pratio', photoRatio(p0));   // 넘기면 carousel 이 그 사진 비율로 바꾼다
  return card;
}
// ---------- 피드(일반 게시물 — 인스타그램 피드처럼 위에서 아래로) ----------
//  사진은 자르지 않는다: 칸은 첫 사진 비율(세로÷가로 0.5~1.6), 더 길면 남는 곳을 흐리게. 내리면 8개씩 더 붙인다.
const FEED_STEP = 8;
function feedView(list) {
  S.feedShown = Math.max(S.feedShown || FEED_STEP, FEED_STEP);
  const col = h('div', { class: 'feed' });
  const more = h('div', { class: 'feed-more', 'aria-hidden': 'true' });
  const add = () => {
    const from = col.querySelectorAll('.fpost').length, to = Math.min(list.length, S.feedShown);
    for (let i = from; i < to; i++) col.insertBefore(feedCard(list[i], i), more);
    more.hidden = to >= list.length;
  };
  col.append(more);
  add();
  if (list.length > S.feedShown && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver((es) => {
      if (!es.some((e) => e.isIntersecting)) return;
      S.feedShown += FEED_STEP;
      add();
      if (S.feedShown >= list.length) io.disconnect();
    }, { rootMargin: '900px 0px' });
    io.observe(more);
  }
  return col;
}
function feedCard(post, i) {
  const p0 = post.photos?.[0];
  const ratio = p0?.w > 0 && p0?.h > 0 ? Math.min(1.6, Math.max(0.5, p0.h / p0.w)) : 1;
  const media = post.photos?.length ? h('div', { class: 'f-media' }, carousel(post), donorMark(post)) : null;
  if (media) {
    media.style.setProperty('--fratio', String(ratio));
    if (i > 1) media.querySelectorAll('img').forEach((im) => { im.loading = 'lazy'; });
  }
  const open = (focus) => { openViewer(post.id); if (focus) setTimeout(() => focusComposer(post.id), 350); };
  const cap = post.caption ? h('p', { class: 'f-cap' }, h('b', { text: profileName() + ' ' }), h('span', { text: post.caption })) : null;
  const capWrap = cap ? h('div', { class: 'f-cap-wrap' }, cap) : null;
  if (capWrap) requestAnimationFrame(() => {
    if (cap.scrollHeight > cap.clientHeight + 2) capWrap.append(h('button', { class: 'f-more', type: 'button', text: '더 보기', onclick: (e) => { cap.classList.add('open'); e.currentTarget.remove(); } }));
  });
  const cc = Number(post.cc) || 0;
  return h('article', { class: 'fpost', dataset: { post: post.id } },
    h('header', { class: 'f-head' },
      avatarEl('sm', true),
      h('div', { class: 'f-who' }, h('strong', { text: profileName() }), h('time', { class: 'muted', datetime: new Date(post.at).toISOString(), text: ago(post.at) })),
      S.owner ? h('button', { class: 'icon-btn', type: 'button', 'aria-label': '글 메뉴', onclick: () => postMenu(post) }, icon('more')) : null),
    media,
    h('div', { class: 'f-actions' },
      heartButton(post),
      S.members ? h('button', { class: 'icon-btn', type: 'button', 'aria-label': '댓글 달기', onclick: () => open(true) }, icon('comment')) : null,
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': '링크 공유', onclick: () => sharePost(post) }, icon('share'))),
    h('p', { class: 'f-likes' }, '하트 ', h('b', { dataset: { heartsOf: post.id }, text: num(post.hearts) }), '개'),
    capWrap,
    S.members && cc ? h('button', { class: 'f-comments', type: 'button', text: `댓글 ${num(cc)}개 모두 보기`, onclick: () => open(false) }) : null,
    S.members && !cc ? h('button', { class: 'f-comments', type: 'button', text: '댓글 달기…', onclick: () => open(true) }) : null);
}
// 사진 왼쪽 위 후원자 닉네임(워터마크처럼)
const donorMark =(post, cls = 'donor-mark') => (post.donor ? h('span', { class: cls, text: post.donor }) : null);
function heartButton(post) {
  const on = S.hearted.has(post.id);
  return h('button', {
    class: 'heart' + (on ? ' on' : ''), type: 'button', dataset: { heart: post.id },
    'aria-pressed': String(on), 'aria-label': on ? '하트 취소' : '하트',
    onclick: () => toggleHeart(post.id)
  }, icon('heart', 'fillable'));
}
// 한글 주소를 브라우저는 xn-- 글자로 보여 준다(주소창 복사도 그렇게 됨) → 공유할 때는 한글로 되돌린다(퓨니코드 풀기, RFC 3492)
function punyLabel(label) {
  if (!/^xn--/i.test(label)) return label;
  try {
    const src = label.slice(4).toLowerCase(), out = [];
    let n = 128, i = 0, bias = 72, at = 0;
    const cut = src.lastIndexOf('-');
    if (cut > 0) { for (let j = 0; j < cut; j++) out.push(src.charCodeAt(j)); at = cut + 1; }
    while (at < src.length) {
      const old = i;
      for (let w = 1, k = 36; ; k += 36) {
        if (at >= src.length) return label;
        const c = src.charCodeAt(at++);
        const d = c >= 48 && c <= 57 ? c - 22 : c >= 97 && c <= 122 ? c - 97 : 36;
        if (d >= 36) return label;
        i += d * w;
        const t = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias;
        if (d < t) break;
        w *= 36 - t;
      }
      const len = out.length + 1;
      let delta = old === 0 ? Math.floor((i - old) / 700) : (i - old) >> 1;
      delta += Math.floor(delta / len);
      let k = 0;
      while (delta > 455) { delta = Math.floor(delta / 35); k += 36; }
      bias = k + Math.floor((36 * delta) / (delta + 38));
      n += Math.floor(i / len); i %= len;
      out.splice(i++, 0, n);
    }
    return String.fromCodePoint(...out);
  } catch { return label; }
}
const prettyHost = (host = location.hostname) => host.split('.').map(punyLabel).join('.');
// 공유 주소: https://도담.먼치킨.com · 게시물은 /?p=글
const shareUrl = (post) => 'https://' + prettyHost() + (location.pathname === '/' ? '' : location.pathname) + (post ? (location.pathname === '/' ? '/' : '') + '?p=' + post.id : '');
async function sharePost(post) {
  const url = /^(localhost|127\.)/.test(location.hostname) ? location.origin + location.pathname + (post ? '?p=' + post.id : '') : shareUrl(post);
  const title = post ? `${profileName()} · ${KIND_NAME[post.kind]}` : profileName();
  try {
    // url 칸으로 넘기면 아이폰이 다시 xn-- 로 바꾸므로 글(text)로 넘긴다
    if (navigator.share && matchMedia('(pointer: coarse)').matches) { await navigator.share({ title, text: url }); return; }
  } catch (e) { if (e?.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(url); toast('링크를 복사했어요 · ' + url.replace(/^https:\/\//, '')); } catch { prompt('이 링크를 복사해 주세요', url); }
}

// ---------- 모아 보기(3칸 격자 9:16 — 사진은 자르지 않고 남는 곳은 흐리게) ----------
//  최초 박제판은 9:16 칸에서 위쪽에 판 그림, 아래에 판 이름·채운 칸을 보여 준다.
function tile(post) {
  const first = post.photos?.[0];
  const fi = post.kind === 'first' ? firstInfo(post) : null;
  let body;
  if (first && fi) {
    const src = photoUrl(first.t), pct = fi.total ? Math.round((fi.filled / fi.total) * 100) : 0, end = endsInfo(post);
    body = h('span', { class: 'first-tile' },
      h('img', { class: 't-bg', src, alt: '', 'aria-hidden': 'true', loading: 'lazy', decoding: 'async' }),
      h('span', { class: 'ft-img' }, h('img', { class: 't-img', src, alt: '', loading: 'lazy', decoding: 'async' })),
      h('span', { class: 'ft-info' },
        h('span', { class: 'ft-label' }, icon('trophy'), '최초 박제판'),
        fi.title ? h('strong', { class: 'ft-title', text: fi.title }) : null,
        fi.total ? h('span', { class: 'ft-bar' }, h('i', { style: { width: pct + '%' } })) : null,
        fi.total ? h('span', { class: 'ft-count', text: `${num(fi.filled)} / ${num(fi.total)}칸` }) : null,
        end ? h('span', { class: 'ft-ends' + (end.left < 0 ? ' is-over' : end.left <= 3 ? ' is-soon' : '') },
          h('b', { text: end.tag }), end.left < 0 ? null : end.text) : null));
  } else if (first) {
    const src = photoUrl(first.t);
    body = h('span', { class: 't-media' },
      h('img', { class: 't-bg', src, alt: '', 'aria-hidden': 'true', loading: 'lazy', decoding: 'async' }),
      h('img', { class: 't-img', src, alt: '', loading: 'lazy', decoding: 'async' }));
  } else {
    const l = post.letter || {};
    body = h('span', { class: 'letter-tile paper-' + (l.paper || 'cream') },
      l.to ? h('span', { class: 'to', text: 'To. ' + l.to }) : null,
      h('span', { class: 'body', text: (l.text || '').slice(0, 160) }));
  }
  // 댓글 수(cc — 서버가 미리 만든 목록에 있을 때만, 0이면 안 보임 · 회원 기능을 숨긴 동안은 안 보임)
  const cc = S.members && Number(post.cc) > 0 ? Number(post.cc) : 0;
  const badges = h('span', { class: 'badges' },
    cc ? h('span', { class: 'cc' }, icon('comment', 'fillable'), h('span', { text: num(cc) })) : null,
    post.pinned ? icon('pin') : null,
    post.photos?.length > 1 ? icon('stack') : null,
    post.kind === 'letter' && first ? icon('letter') : null);
  const over = h('span', { class: 't-over' },
    h('span', { class: 'o-item' }, icon('heart', 'fillable'), h('span', { dataset: { heartsOf: post.id }, text: num(post.hearts) })),
    cc ? h('span', { class: 'o-item' }, icon('comment', 'fillable'), h('span', { text: num(cc) })) : null);
  const endLabel = fi ? endsInfo(post)?.long : '';
  return h('button', { class: 'tile', type: 'button', 'aria-label': `${KIND_NAME[post.kind]} · ${post.donor ? post.donor + ' · ' : ''}${endLabel ? endLabel + ' · ' : ''}${cc ? `댓글 ${num(cc)}개 · ` : ''}${dateText(post.at)} 열기`, onclick: () => openViewer(post.id) },
    body, first ? donorMark(post, 'donor-mark t-donor') : null, badges, over);
}

// ---------- 달력: 박제판을 달별로 모아 보기(달을 누르면 그 달, 날을 누르면 그날) ----------
const pad2 = (n) => String(n).padStart(2, '0');
const ymOf = (t) => dayOf(t).slice(0, 7);
function calFromUrl() {
  const d = param('d'), m = param('m');
  const okYm = (v) => /^\d{4}-(0[1-9]|1[0-2])$/.test(v || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(d || '') && okYm(d.slice(0, 7)) && Number(d.slice(8)) >= 1 && Number(d.slice(8)) <= 31) return { ym: d.slice(0, 7), day: d };
  return { ym: okYm(m) ? m : null, day: null };
}
const calPosts = () => byDate(posts().filter((p) => tabOf(p.kind) === 'board'));
function calYm() { const l = calPosts()[0]; return S.cal.ym || (l ? ymOf(l.at) : dayOf(Date.now()).slice(0, 7)); }
function calSelection() {
  const ym = calYm(), d = S.cal.day;
  return calPosts().filter((p) => (d ? dayOf(p.at) === d : ymOf(p.at) === ym));
}
function setCal(ym, day = null) {
  S.cal = { ym, day };
  history.replaceState(history.state, '', urlWith({ m: day ? null : ym, d: day }));
  render();
}
function monthCalendar() {
  const items = calPosts(), ym = calYm(), [Y, M] = ym.split('-').map(Number), sel = S.cal.day;
  const byDay = new Map(), byMonth = new Map();
  for (const p of items) {
    const k = dayOf(p.at);
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(p);
    byMonth.set(k.slice(0, 7), (byMonth.get(k.slice(0, 7)) || 0) + 1);
  }
  const today = dayOf(Date.now()), years = [Number(today.slice(0, 4)), Y, ...items.map((p) => Number(dayOf(p.at).slice(0, 4)))];
  const minY = Math.min(...years), maxY = Math.max(...years);
  // 다른 해로: 그해 박제판이 있는 가장 늦은 달(없으면 같은 달)
  const toYear = (y) => { const has = [...byMonth.keys()].filter((k) => k.startsWith(y + '-')).sort(); setCal(has.at(-1) || `${y}-${pad2(M)}`); };
  const yearNav = h('div', { class: 'cal-year' },
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': '이전 해', disabled: Y <= minY, onclick: () => toYear(Y - 1) }, icon('left')),
    h('strong', { text: `${Y}년` }),
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': '다음 해', disabled: Y >= maxY, onclick: () => toYear(Y + 1) }, icon('right')));
  const months = h('div', { class: 'cal-months', 'aria-label': `${Y}년 달 고르기` }, Array.from({ length: 12 }, (_, i) => {
    const key = `${Y}-${pad2(i + 1)}`, n = byMonth.get(key) || 0, on = key === ym;
    return h('button', { type: 'button', class: 'cal-m' + (on ? ' on' : '') + (n ? ' has' : ''), 'aria-pressed': String(on && !sel), 'aria-label': `${i + 1}월 박제판 ${n}개`, onclick: () => setCal(key) },
      h('span', { text: `${i + 1}월` }), h('small', { text: n ? `${n}개` : '' }));
  }));
  const count = byMonth.get(ym) || 0;
  const head = h('div', { class: 'cal-head' },
    h('button', { type: 'button', class: 'cal-title' + (sel ? '' : ' on'), 'aria-pressed': String(!sel), onclick: () => setCal(ym) }, `${M}월`, h('span', { text: count ? ` 박제판 ${count}개` : ' 박제판 없음' })),
    sel ? h('button', { type: 'button', class: 'link-btn', text: `${M}월 전체 보기`, onclick: () => setCal(ym) }) : null);
  const firstDow = new Date(Date.UTC(Y, M - 1, 1)).getUTCDay(), days = new Date(Date.UTC(Y, M, 0)).getUTCDate();
  const cells = [...'일월화수목금토'].map((w, i) => h('span', { class: 'cal-w' + (i === 0 ? ' sun' : i === 6 ? ' sat' : ''), text: w }));
  for (let i = 0; i < firstDow; i++) cells.push(h('span', { class: 'cal-d blank', 'aria-hidden': 'true' }));
  for (let d = 1; d <= days; d++) {
    const key = `${ym}-${pad2(d)}`, list = byDay.get(key) || [], dow = (firstDow + d - 1) % 7;
    const cls = 'cal-d' + (key === sel ? ' on' : '') + (key === today ? ' today' : '') + (dow === 0 ? ' sun' : dow === 6 ? ' sat' : '');
    const dn = h('span', { class: 'dn', text: String(d) });
    if (!list.length) { cells.push(h('span', { class: cls }, dn)); continue; }
    const top = list[0], ph = top.photos?.[0];
    const face = ph
      ? h('span', { class: 'd-face' }, h('img', { class: 'd-bg', src: photoUrl(ph.t), alt: '', 'aria-hidden': 'true', loading: 'lazy', decoding: 'async' }), h('img', { class: 'd-img', src: photoUrl(ph.t), alt: '', loading: 'lazy', decoding: 'async' }))
      : h('span', { class: 'd-face d-paper paper-' + (top.letter?.paper || 'cream') }, icon('letter'));
    cells.push(h('button', { type: 'button', class: cls + ' has' + (ph ? ' photo' : ' paper'), 'aria-pressed': String(key === sel), 'aria-label': `${M}월 ${d}일 박제판 ${list.length}개`, onclick: () => setCal(ym, key === sel ? null : key) },
      face, dn, list.length > 1 ? h('span', { class: 'dc', text: String(list.length) }) : null));
  }
  return h('section', { class: 'cal', 'aria-label': '박제판 달력' }, yearNav, months, head, h('div', { class: 'cal-grid' }, cells));
}
function calView() {
  const list = calSelection(), sel = S.cal.day, [, M] = calYm().split('-').map(Number);
  const when = sel ? `${M}월 ${Number(sel.slice(8))}일` : `${M}월`;
  const out = [monthCalendar()];
  if (!calPosts().length) out.push(h('div', { class: 'empty-state' },
    h('span', { class: 'empty-icon' }, icon('calendar')), h('h2', { text: '아직 박제판이 없어요' }),
    h('p', { class: 'muted', text: '박제판 탭에 올린 사진을 여기서 달별로 모아 볼 수 있어요.' }),
    S.owner ? h('button', { class: 'link-btn', type: 'button', onclick: () => openComposer(), text: '첫 박제판 올리기' }) : null));
  else if (!list.length) out.push(h('p', { class: 'sel-empty', lines: `${when}에는 박제판이 없어요. 위 달력에서 박제판이 있는 달이나 날을 눌러 보세요.` }));
  else out.push(h('h3', { class: 'sec-title sel-title' }, icon('photo'), `${when}의 박제판`, h('small', { text: num(list.length) })), h('div', { class: 'grid' }, list.map((p) => tile(p))));
  return h('div', { class: 'letters' }, out);
}
// 고정한 글 = 하이라이트 동그라미
function highlight(post) {
  const first = post.photos?.[0];
  const label = (post.caption || post.letter?.to || KIND_NAME[post.kind]).replace(/\s+/g, ' ').slice(0, 8);
  const face = first
    ? h('img', { src: photoUrl(first.t), alt: '', loading: 'lazy', decoding: 'async' })
    : h('span', { class: 'hl-letter paper-' + (post.letter?.paper || 'cream') }, icon('letter'));
  return h('button', { class: 'hl-item', type: 'button', 'aria-label': `고정한 글 ${label} 열기`, onclick: () => openViewer(post.id) },
    h('span', { class: 'hl-ring' }, h('span', { class: 'hl-face' }, face)), h('span', { class: 'hl-label', text: label }));
}

// ---------- 큰 화면(한 글) ----------
let viewer = null, pushedViewer = false;
function viewerStage(post) {
  const list = shown(), i = list.findIndex((p) => p.id === post.id);
  const prev = i > 0 ? list[i - 1] : null, next = i >= 0 && i < list.length - 1 ? list[i + 1] : null;
  const stage = h('div', { class: 'v-stage', onclick: (e) => { if (e.target.classList.contains('v-stage')) closeViewer(); } },
    h('button', { class: 'v-close', type: 'button', 'aria-label': '닫기', onclick: () => closeViewer() }, icon('close')),
    prev ? h('button', { class: 'v-nav prev', type: 'button', 'aria-label': '이전 글', onclick: () => openViewer(prev.id, { replace: true }) }, icon('left')) : null,
    postCard(post),
    next ? h('button', { class: 'v-nav next', type: 'button', 'aria-label': '다음 글', onclick: () => openViewer(next.id, { replace: true }) }, icon('right')) : null);
  if (S.members) paintComments(post.id, stage);   // 받아 둔 댓글이 있으면 바로 그린다(새로 받는 건 openViewer)
  return stage;
}
function openViewer(id, { push = true, replace = false } = {}) {
  const post = findPost(id);
  if (!post) { if (!push) { history.replaceState(null, '', urlWith({ p: null })); } toast('글을 찾을 수 없어요', true); return; }
  if (viewer?.open) viewer.replaceChildren(viewerStage(post));
  else {
    viewer = h('dialog', { class: 'viewer', 'aria-label': KIND_NAME[post.kind] }, viewerStage(post));
    viewer.addEventListener('cancel', (e) => { e.preventDefault(); closeViewer(); });
    viewer.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (e.target?.closest?.('textarea, input')) return;   // 댓글을 쓰는 중에는 글을 넘기지 않는다
      const b = viewer?.querySelector(e.key === 'ArrowLeft' ? '.v-nav.prev' : '.v-nav.next');
      if (b) { e.preventDefault(); b.click(); }
    });
    document.body.append(viewer);
    viewer.showModal();
  }
  viewer.dataset.post = id;
  if (S.members) loadComments(id);
  if (replace) history.replaceState(history.state, '', urlWith({ p: id }));
  else if (push) { history.pushState({ p: id }, '', urlWith({ p: id })); pushedViewer = true; }
}
function closeViewer({ fromHistory = false } = {}) {
  if (!viewer) return;
  const v = viewer;
  viewer = null;
  v.close();
  v.remove();
  if (fromHistory) return;
  if (pushedViewer && history.state?.p) { pushedViewer = false; history.back(); }
  else history.replaceState(null, '', urlWith({ p: null }));
}
addEventListener('popstate', () => {
  const p = param('p');
  if (!p && viewer) closeViewer({ fromHistory: true });
  else if (p && viewer?.dataset.post !== p) openViewer(p, { push: false });
});

// ---------- 화면 ----------
function render() {
  const app = $('#app');
  if (param('owner') !== null && !S.owner) { app.replaceChildren(registerView()); return; }
  const all = posts();
  const counts = { all: all.filter((p) => tabOf(p.kind) !== 'board').length, board: all.filter((p) => tabOf(p.kind) === 'board').length };
  const hearts = all.reduce((n, p) => n + (p.hearts || 0), 0);
  const prof = S.feed?.profile || {};
  document.title = profileName();
  const topbar = h('header', { class: 'topbar' },
    h('div', { class: 'topbar-in' },
      h('a', { class: 'brand', href: './', text: siteName() }),
      h('div', { class: 'row' },
        letterIconButton(),
        bellButton(),
        S.owner ? h('button', { class: 'icon-btn', type: 'button', 'aria-label': '새 게시물', title: '새 게시물', onclick: () => openComposer() }, icon('plus-square')) : null,
        S.owner ? h('button', { class: 'icon-btn', type: 'button', 'aria-label': '설정', title: '설정', onclick: () => openSettings() }, icon('gear')) : null,
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': '이 앨범 링크 공유', title: '링크 공유', onclick: () => sharePost(null) }, icon('share')),
        h('span', { id: 'member-slot', class: 'member-slot' }, memberButton()))));
  const stat = (n, label, id) => h('li', null, h('b', { id, text: num(n) }), h('span', { text: label }));
  const profile = h('section', { class: 'pf' },
    h('div', { class: 'pf-avatar' }, avatarEl('xl', true)),
    h('div', { class: 'pf-info' },
      h('div', { class: 'pf-row' },
        h('h1', { class: 'pf-name', text: profileName() }),
        S.owner ? h('div', { class: 'pf-actions' },
          h('button', { class: 'btn soft', type: 'button', text: '프로필 편집', onclick: () => openSettings() }),
          h('button', { class: 'btn soft', type: 'button', text: '새 게시물', onclick: () => openComposer() })) : null,
        letterSlot()),
      h('ul', { class: 'pf-stats' },
        stat(counts.all, '게시물'), stat(counts.board, '박제판'), stat(hearts, '하트', 'stat-hearts'))),
    h('div', { class: 'pf-bio' },
      h('p', { class: 'pf-visit', id: 'visits' }, S.visits ? visitParts() : null),
      prof.bio ? h('p', { text: prof.bio }) : (S.owner ? h('p', { class: 'hint', text: '프로필 편집에서 이름·소개·프로필 사진을 바꿀 수 있어요.' }) : null),
      prof.link ? h('a', { class: 'pf-link', href: prof.link, target: '_blank', rel: 'noopener noreferrer' }, icon('link'), prof.link.replace(/^https:\/\//, '').slice(0, 48)) : null));
  const pinned = all.filter((p) => p.pinned);
  const highlights = pinned.length ? h('div', { class: 'hl', 'aria-label': '고정한 글' }, pinned.map(highlight)) : null;
  const tabs = h('nav', { class: 'tabs', role: 'tablist', 'aria-label': '종류' },
    [['feed', '피드', 'feed'], ['all', '게시물', 'grid'], ['board', '박제판', 'photo'], ['cal', '달력', 'calendar']].map(([k, label, ic]) => h('button', {
      type: 'button', role: 'tab', 'aria-selected': String(S.tab === k), class: S.tab === k ? 'on' : '',
      onclick: () => {
        if (S.tab === k) return;
        S.tab = k;
        if (k === 'cal') S.cal = { ym: null, day: null };
        history.replaceState(history.state, '', urlWith({ t: tabParam(k), m: null, d: null }));
        render();
      }
    }, icon(ic), h('span', { text: label }))));
  const list = shown();
  let body;
  if (!S.feed) body = h('div', { class: 'empty-state' }, h('p', { text: '불러오는 중…' }));
  else if (S.tab === 'cal') body = calView();
  else if (!list.length) body = h('div', { class: 'empty-state' },
    h('span', { class: 'empty-icon' }, icon(S.tab === 'all' ? 'trophy' : S.tab === 'feed' ? 'feed' : 'photo')),
    h('h2', { text: S.tab === 'all' ? '아직 게시물이 없어요' : S.tab === 'feed' ? '아직 피드가 없어요' : '아직 박제판이 없어요' }),
    S.tab === 'all' ? h('p', { class: 'muted', text: '먼치킨 최초 박제판에 이름이 적히면 저절로 올라와요.' }) : null,
    S.owner && S.tab !== 'all' ? h('button', { class: 'link-btn', type: 'button', onclick: () => openComposer(), text: S.tab === 'feed' ? '첫 피드 올리기' : '첫 박제판 올리기' }) : null);
  else if (S.tab === 'feed') body = feedView(list);
  else body = h('div', { class: 'grid' }, list.map((p) => tile(p)));
  const footer = h('footer', { class: 'foot' },
    h('p', null, siteName(), !S.owner ? [' · ', h('a', { href: '?owner', text: '주인 기기 등록' })] : null),
    S.members ? h('p', { class: 'foot-links' },
      h('a', { href: 'https://xn--s22bu18a0ub.com/terms.html', target: '_blank', rel: 'noopener', text: '이용약관' }), ' · ',
      h('a', { href: 'https://xn--s22bu18a0ub.com/privacy.html', target: '_blank', rel: 'noopener', text: '개인정보처리방침' })) : null,
    // 운영자 사업자 정보 — 평소엔 접어 두고 누르면 펼침(전자상거래법 표시 사항, 모든 앨범 같은 운영자)
    h('details', { class: 'foot-biz' },
      h('summary', { text: '사업자 정보' }),
      h('p', { text: '뉴비랩 (NEWVIE Lab) · 대표 이지원 · 사업자등록번호 748-15-02934 · 통신판매업 신고번호 제2026-대구수성구-1478호' }),
      h('p', { text: '대구광역시 수성구 동대구로 336 · 전화번호 0505-008-0032 · likegorogoro@naver.com' })));
  app.replaceChildren(topbar, h('main', { class: 'wrap' }, renewTopSlot(), profile, highlights, pickSlot(), tabs, body), footer);
}

// ---------- 결제 7일 전 띠(앨범 맨 위 — 전체 검토 고침 9) ----------
// 약관 3장 "자동 결제 7일 전에 사이트… 알림 띠로" — 내 정보 › 이용권 창을 열지 않아도 보이게, 로그인한 이 앨범의 주인(acctOwner)에게만.
//  글·조건은 이용권 창 띠(renewSoonBand)와 같음 = 먼치킨.com 띠와 같음(켜짐 · 다음 결제가 7일 안) · 모양도 같은 .notice(새 모양 없음 — 자리 띄우기만 .renew-top).
//  이용권 정보는 이 페이지에서 로그인마다 한 번만 묻는다(계정이 바뀌면 다시) · 이용권 창을 그리면(paintPlan) 그 값으로 다시 그림.
const RENEW_TOP = { el: null, who: '', busy: false };
function renewTopSlot() {
  RENEW_TOP.el ||= h('div', { class: 'renew-top', hidden: true });
  paintRenewTop();
  return RENEW_TOP.el;
}
function paintRenewTop() {
  const el = RENEW_TOP.el;
  if (!el) return;
  const band = acctOwner() && RENEW_TOP.who === S.session && BILL.info ? renewSoonBand(BILL.info) : null;
  el.hidden = !band;
  el.replaceChildren(...(band ? [band] : []));
  if (!acctOwner() || RENEW_TOP.who === S.session || RENEW_TOP.busy) return;
  const who = S.session;
  RENEW_TOP.busy = true;
  billCall('info')
    .then((info) => { if (S.session === who) { BILL.info = info; BILL.at = Date.now(); } })
    .catch(() => { /* 못 받으면 띠 없이 — 이용권 창은 따로 다시 묻는다 */ })
    .finally(() => { RENEW_TOP.busy = false; RENEW_TOP.who = who; paintRenewTop(); });
}

// ---------- 주인 기기 등록 ----------
function guessLabel() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return '아이폰';
  if (/iPad|Macintosh.*Mobile/.test(ua)) return '아이패드';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? '안드로이드 휴대폰' : '안드로이드 태블릿';
  if (/Windows/.test(ua)) return 'Windows PC';
  if (/Mac/.test(ua)) return 'Mac';
  return '내 기기';
}
function registerView() {
  const back = h('a', { class: 'btn', href: './', text: '돌아가기' });
  if (!deviceSupported()) return h('main', { class: 'wrap narrow' }, h('section', { class: 'card' },
    h('h1', { text: '주인 기기 등록' }),
    h('p', { lines: '이 브라우저에서는 등록할 수 없어요. 크롬·사파리·엣지 최신 버전으로 열어 주세요.' }), back));
  const code = h('input', { id: 'code', class: 'input code', inputmode: 'text', autocomplete: 'one-time-code', autocapitalize: 'characters', maxlength: '9', placeholder: 'ABCD-EFGH', required: true });
  code.addEventListener('input', () => {
    const v = code.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    code.value = v.length > 4 ? v.slice(0, 4) + '-' + v.slice(4) : v;
  });
  const label = h('input', { id: 'label', class: 'input', value: guessLabel(), maxlength: '40' });
  const status = h('p', { class: 'status', role: 'status' });
  const go = h('button', { class: 'btn primary', type: 'submit', text: '등록하기' });
  const form = h('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault();
    go.disabled = true; status.textContent = '확인하는 중…'; status.classList.remove('bad');
    try {
      await ownerCall('register', { code: code.value, label: label.value });
      S.owner = true; ls.set('bj_owner', '1');
      history.replaceState(null, '', urlWith({ owner: null }));
      render();
      toast('주인 기기로 등록했어요');
    } catch (err) {
      status.textContent = err.message; status.classList.add('bad');
    } finally { go.disabled = false; }
  } },
    h('label', { for: 'code', text: '등록 코드 8자리' }), code,
    h('label', { for: 'label', text: '이 기기 이름' }), label,
    status, h('div', { class: 'row end' }, back, go));
  return h('main', { class: 'wrap narrow' }, h('section', { class: 'card' },
    h('h1', { text: '주인 기기 등록' }),
    h('p', { class: 'muted', lines: '이 기기에서 박제판과 편지를 올릴 수 있게 등록해요. 등록 코드는 이미 등록한 기기의 ⚙ 설정 › "새 기기 등록 코드"에서 만들 수 있어요.' }),
    form));
}

// ---------- 글 메뉴(주인) ----------
function postMenu(post) {
  const d = sheet(h('div', { class: 'menu' },
    h('button', { type: 'button', onclick: () => { d.dismiss(); closeViewer(); openComposer(post); } }, icon('edit'), '고치기'),
    h('button', { type: 'button', onclick: async () => {
      d.dismiss();
      try { const r = await ownerCall('pin', { id: post.id, pinned: !post.pinned }); setFeed(r.snap); refreshAfterChange(post.id); toast(post.pinned ? '고정을 풀었어요' : '맨 위에 고정했어요'); }
      catch (e) { toast(e.message, true); }
    } }, icon('pin'), post.pinned ? '고정 풀기' : '맨 위에 고정'),
    h('button', { type: 'button', class: 'danger', onclick: async () => {
      d.dismiss();
      if (!await confirmBox('이 글을 지울까요? 사진도 함께 지워지고 되돌릴 수 없어요.', '지우기', true)) return;
      try { const r = await ownerCall('delete', { id: post.id }); setFeed(r.snap); closeViewer(); render(); toast('지웠어요'); }
      catch (e) { toast(e.message, true); }
    } }, icon('trash'), '지우기'),
    h('button', { type: 'button', onclick: () => d.dismiss() }, '그만두기')
  ), { cls: 'small', label: '글 메뉴' });
}
function refreshAfterChange(id) {
  render();
  if (viewer && id && findPost(id)) viewer.replaceChildren(viewerStage(findPost(id)));
}

// ---------- 글쓰기(주인) ----------
function openComposer(post = null) {
  const editing = !!post;
  // 새 글: 지금 보는 탭에 맞춰(게시물 탭 → 일반 게시물, 박제판·달력 탭 → 박제판)
  let kind = KIND_NAME[post?.kind] ? post.kind : (S.tab === 'board' || S.tab === 'cal' ? 'board' : 'post');
  const photos = (post?.photos || []).map((p) => ({ kind: 'old', ...p, preview: photoUrl(p.t) }));
  const L = post?.letter || {};
  let paper = L.paper || 'cream';
  let busy = false, preparing = 0;

  const kindSeg = h('div', { class: 'seg wide', role: 'radiogroup', 'aria-label': '종류' });
  const strip = h('div', { class: 'strip' });
  const fileInput = h('input', { type: 'file', accept: 'image/*', multiple: true, class: 'hidden', id: 'pick' });
  const photoHint = h('p', { class: 'muted small' });
  const ratioHint = h('p', { class: 'muted small ratio-hint' });
  const letterBox = h('div', { class: 'stack' });
  const to = h('input', { class: 'input', id: 'to', maxlength: '40', value: L.to || '', placeholder: '예: 밤톨님' });
  const text = h('textarea', { class: 'input letter-input', id: 'ltext', rows: '8', maxlength: '5000', value: L.text || '', placeholder: '편지 내용을 적어 주세요' });
  const from = h('input', { class: 'input', id: 'from', maxlength: '40', value: editing ? (L.from || '') : (S.feed?.profile?.name || ''), placeholder: '보내는 사람' });
  const papers = h('div', { class: 'papers', role: 'radiogroup', 'aria-label': '편지지 색' });
  const caption = h('textarea', { class: 'input caption-input', id: 'caption', rows: '7', maxlength: '2200', value: post?.caption || '' });
  const donor = h('input', { class: 'input', id: 'donor', maxlength: '40', value: post?.donor || '', placeholder: '예: 밤톨 (사진 왼쪽 위에 보여요)', autocomplete: 'off' });
  const theme = h('input', { class: 'input', id: 'theme', maxlength: '40', value: post?.theme || '', placeholder: '예: 스푸니 가을', autocomplete: 'off' });
  const day = h('input', { class: 'input', id: 'day', type: 'date', value: dayOf(post?.at || Date.now()), max: dayOf(Date.now()) });
  // 최초 박제판만: 그 시즌 스푼이 끝나는 날(목록·글에 "D-5"처럼 남은 날이 보인다).
  //  먼치킨이 올린 판은 봇의 최초 박제판 화면에서 정한다(여기서 고쳐도 봇이 다시 덮으니 막아 둔다)
  const fromBot = post?.extra?.bot === true;
  const ends = h('input', { class: 'input', id: 'ends', type: 'date', value: post?.ends || '', min: '2015-01-01', disabled: fromBot });
  const endsBox = h('div', { class: 'stack' },
    h('label', { for: 'ends', text: '종료 날짜' }), ends,
    h('p', { class: 'muted small', lines: fromBot
      ? '먼치킨 봇이 올린 박제판이라 종료 날짜는 봇의 최초 박제판 화면에서 정해요. 정하면 여기에도 바로 보여요.'
      : '시즌 스푼이 끝나는 날을 고르면 목록과 글에 "D-5"처럼 남은 날이 보여요. 비워 두면 안 보여요.' }));
  // 미리 보기: 지금 적은 내용이 휴대폰·PC 에서 어떻게 보일지(줄바꿈 그대로)
  let pvMode = matchMedia('(max-width: 735px)').matches ? 'm' : 'pc', pvRaf = 0;
  const pvSeg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': '미리 보기 화면' });
  const pvBox = h('div', { class: 'pv-box' });
  const pvStage = h('div', { class: 'pv-stage' });
  pvBox.append(pvStage);
  function paintPreview() {
    cancelAnimationFrame(pvRaf);
    pvRaf = requestAnimationFrame(() => {
      pvSeg.replaceChildren(...[['m', '휴대폰'], ['pc', 'PC']].map(([k, label]) => h('button', {
        type: 'button', role: 'radio', 'aria-checked': String(pvMode === k), class: pvMode === k ? 'on' : '',
        onclick: () => { pvMode = k; paintPreview(); }
      }, label)));
      const shots = photos.filter((p) => p.preview).map((p) => ({ f: p.kind === 'new' ? p.preview : p.f, t: p.kind === 'new' ? p.preview : p.t, w: p.w || 9, h: p.h || 16 }));
      const fake = {
        id: post?.id || 'preview', kind, caption: caption.value.trim(), donor: donor.value.trim().replace(/\s+/g, ' '), theme: theme.value.trim().replace(/\s+/g, ' '), ends: kind === 'first' ? ends.value : '',
        at: day.value ? Date.parse(day.value + 'T12:00:00+09:00') : Date.now(), hearts: post?.hearts || 0, pinned: pinned.checked, photos: shots,
        letter: kind === 'letter' ? { to: to.value, text: text.value, from: from.value, paper } : null, extra: post?.extra
      };
      pvStage.className = 'pv-stage pv-' + pvMode;
      pvStage.replaceChildren(shots.length || kind === 'letter' ? postCard(fake, { preview: true }) : h('p', { class: 'muted small pv-empty', text: '사진을 고르면 여기에 미리 보여요.' }));
      // 상자 너비에 맞춰 줄인다(휴대폰 390 · PC 765 — styles.css .pv-m/.pv-pc 와 같게)
      const natural = pvMode === 'pc' ? 765 : 390;
      pvStage.style.zoom = String(Math.min(1, (pvBox.clientWidth || natural) / natural));
    });
  }
  const pinned = h('input', { type: 'checkbox', id: 'pinned', checked: !!post?.pinned });
  const status = h('p', { class: 'status', role: 'status' });
  const submit = h('button', { class: 'btn primary', type: 'submit', text: editing ? '고친 내용 저장' : '올리기' });

  // 종류 = 올라갈 탭(2026-11-05 사용자 "탭은 게시물·박제판인데 올릴 땐 박제판·최초 박제판이라 이상해 · 어느 걸 누른 건지 모르겠어"):
  //  일반 게시물·최초 박제판 → 게시물 탭, 박제판 → 박제판·달력 탭. 고른 것은 파란 칸 + 체크. 예전 박제 편지 글을 고칠 때만 편지가 보인다.
  const KINDS = [['post', '일반 게시물', 'feed', '피드 탭'], ['board', '박제판', 'photo', '박제판 탭'], ['first', '최초 박제판', 'trophy', '게시물 탭'],
    ...(post?.kind === 'letter' ? [['letter', '박제 편지', 'letter', '박제판 탭']] : [])];
  function paintKind() {
    kindSeg.replaceChildren(...KINDS.map(([k, label, ic, where]) => h('button', {
      type: 'button', role: 'radio', 'aria-checked': String(kind === k), class: 'kind-opt' + (kind === k ? ' on' : ''),
      onclick: () => { kind = k; paintKind(); paintStrip(); }
    }, h('span', { class: 'kind-top' }, kind === k ? icon('check') : icon(ic), label), h('span', { class: 'kind-where', text: where }))));
    letterBox.hidden = kind !== 'letter';
    endsBox.hidden = kind !== 'first';
    boardRow.hidden = kind === 'post';
    photoHint.textContent = kind === 'post' ? `사진을 골라 주세요 (${MAX_PHOTOS}장까지 · 어떤 비율이든 괜찮아요)`
      : kind === 'board' ? `9:16 박제판 사진을 골라 주세요 (${MAX_PHOTOS}장까지)`
      : kind === 'first' ? '최초 박제판 사진을 골라 주세요 (먼치킨 최초 박제판은 저절로 올라와요)'
      : '편지를 그림으로 올리려면 9:16 사진을 골라 주세요 (안 골라도 돼요)';
    caption.placeholder = kind === 'letter' ? '한마디 더 적어 보세요 (안 써도 돼요)' : kind === 'post' ? '이야기를 적어 보세요 (안 써도 돼요)' : '이 박제판 이야기를 적어 보세요 (안 써도 돼요)';
  }
  // 박제판 사진이 9:16 이 아니면 알려 준다(일반 게시물은 어떤 비율이든 그대로)
  function paintRatio() {
    const off = kind === 'post' ? 0 : photos.filter((p) => p.w && p.h && Math.abs(p.h / p.w - FRAME) / FRAME > 0.03).length;
    ratioHint.replaceChildren(...(off ? [linesOf(`${off}장은 9:16 사진이 아니에요. 휴대폰에선 사진 비율 그대로, PC에선 남는 곳이 검게 보여요.`)] : []));
  }
  function paintPapers() {
    papers.replaceChildren(...PAPERS.map(([k, label]) => h('button', {
      type: 'button', role: 'radio', 'aria-checked': String(paper === k), 'aria-label': label + ' 편지지',
      class: `swatch paper-${k}` + (paper === k ? ' on' : ''), onclick: () => { paper = k; paintPapers(); }
    })));
  }
  function paintStrip() {
    const items = photos.map((p, i) => h('div', { class: 'thumb' },
      p.preview ? h('img', { src: p.preview, alt: `사진 ${i + 1}` }) : h('span', { class: 'spin' }),
      h('span', { class: 'no', text: String(i + 1) }),
      h('div', { class: 'thumb-tools' },
        h('button', { type: 'button', 'aria-label': '앞으로', disabled: i === 0, onclick: () => { [photos[i - 1], photos[i]] = [photos[i], photos[i - 1]]; paintStrip(); } }, icon('left')),
        h('button', { type: 'button', 'aria-label': '빼기', onclick: () => { const [x] = photos.splice(i, 1); if (x.kind === 'new' && x.preview) URL.revokeObjectURL(x.preview); paintStrip(); } }, icon('close')),
        h('button', { type: 'button', 'aria-label': '뒤로', disabled: i === photos.length - 1, onclick: () => { [photos[i + 1], photos[i]] = [photos[i], photos[i + 1]]; paintStrip(); } }, icon('right')))));
    if (photos.length < MAX_PHOTOS) items.push(h('label', { class: 'thumb add', for: 'pick' }, icon('plus'), h('span', { text: '사진 고르기' })));
    strip.replaceChildren(...items);
    paintRatio();
    paintPreview();
  }
  fileInput.addEventListener('change', async () => {
    const files = [...fileInput.files].slice(0, MAX_PHOTOS - photos.length);
    if (fileInput.files.length > files.length) toast(`사진은 ${MAX_PHOTOS}장까지예요`, true);
    fileInput.value = '';
    for (const f of files) {
      const slot = { kind: 'new', preview: '' };
      photos.push(slot);
      paintStrip();
      preparing++;
      try { Object.assign(slot, await preparePhoto(f)); }
      catch (e) { photos.splice(photos.indexOf(slot), 1); toast(e.message, true); }
      finally { preparing--; paintStrip(); }
    }
  });
  // 후원자 닉네임·스푼 테마(박제판만 — 일반 게시물에선 숨김)
  const boardRow = h('div', { class: 'row two' },
    h('div', { class: 'stack' }, h('label', { for: 'donor', text: '후원자 닉네임' }), donor),
    h('div', { class: 'stack' }, h('label', { for: 'theme', text: '스푼 테마' }), theme));
  paintKind(); paintPapers(); paintStrip();
  letterBox.append(
    h('label', { for: 'to', text: '받는 사람' }), to,
    h('label', { for: 'ltext', text: '편지' }), text,
    h('label', { for: 'from', text: '보내는 사람' }), from,
    h('span', { class: 'label', text: '편지지' }), papers);

  const form = h('form', { class: 'composer-form', onsubmit: async (e) => {
    e.preventDefault();
    if (busy) return;
    if (preparing) { status.textContent = '사진을 준비하고 있어요. 잠깐만 기다려 주세요.'; return; }
    if (kind !== 'letter' && !photos.length) { status.textContent = '사진을 한 장 이상 골라 주세요.'; status.classList.add('bad'); return; }
    if (kind === 'letter' && !photos.length && !text.value.trim()) { status.textContent = '편지 내용을 쓰거나 사진을 골라 주세요.'; status.classList.add('bad'); text.focus(); return; }
    busy = true; submit.disabled = true; status.classList.remove('bad');
    try {
      let id = post?.id;
      const fresh = photos.filter((p) => p.kind === 'new' && !p.f);
      if (fresh.length) {
        status.textContent = '사진을 올릴 준비 중…';
        const up = await ownerCall('upload', id ? { post: id, count: fresh.length } : { count: fresh.length });
        id = up.post;
        for (let i = 0; i < fresh.length; i++) {
          status.textContent = `사진 올리는 중… ${i + 1}/${fresh.length}`;
          await put(up.files[i].full, fresh[i].full);
          await put(up.files[i].thumb, fresh[i].thumb);
          fresh[i].f = up.files[i].full.path;
        }
      }
      // 이번에 새로 고른 사진이 다른 글 번호로 올라갔으면(다시 시도 등) 그 번호를 쓴다
      if (!id) id = photos.find((p) => p.f)?.f.split('/')[1] || randomId(10);
      status.textContent = '저장하는 중…';
      const payload = {
        id, kind, caption: caption.value, donor: donor.value, theme: theme.value, ends: kind === 'first' ? ends.value : '', day: day.value, pinned: pinned.checked,
        photos: photos.map((p) => ({ f: p.f, w: p.w, h: p.h })),
        letter: kind === 'letter' ? { to: to.value, text: text.value, from: from.value, paper } : null
      };
      const r = await ownerCall(editing ? 'edit' : 'post', payload);
      setFeed(r.snap);
      photos.forEach((p) => { if (p.kind === 'new' && p.preview) URL.revokeObjectURL(p.preview); });
      d.dismiss();
      // 올린 글이 보이는 탭으로(달력을 보고 있으면 방금 올린 박제판의 달로)
      if (S.tab === 'cal' && tabOf(kind) === 'board') { if (day.value) S.cal = { ym: day.value.slice(0, 7), day: null }; history.replaceState(history.state, '', urlWith({ m: S.cal.ym, d: null })); }
      else if (!editing && S.tab !== tabOf(kind)) { S.tab = tabOf(kind); history.replaceState(history.state, '', urlWith({ t: tabParam(S.tab), m: null, d: null })); }
      refreshAfterChange(id);
      toast(editing ? '고쳤어요' : '올렸어요');
    } catch (err) {
      status.textContent = err.message; status.classList.add('bad');
    } finally { busy = false; submit.disabled = false; }
  } },
    h('div', { class: 'sheet-head' }, h('h2', { text: editing ? '글 고치기' : '새 글 올리기' }),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': '닫기', onclick: async () => { if (!busy && (await maybeLeave())) d.dismiss(); } }, icon('close'))),
    h('div', { class: 'sheet-body stack' },
      kindSeg,
      h('span', { class: 'label', text: '사진' }), photoHint, strip, ratioHint, fileInput,
      letterBox,
      boardRow,
      endsBox,
      h('label', { for: 'caption', text: '글' }), caption,
      h('div', { class: 'row two' },
        h('div', { class: 'stack' }, h('label', { for: 'day', text: '날짜' }), day),
        h('label', { class: 'check', for: 'pinned' }, pinned, h('span', { text: '맨 위에 고정' }))),
      h('div', { class: 'pv-head' }, h('span', { class: 'label', text: '미리 보기' }), pvSeg),
      h('p', { class: 'muted small', lines: '줄바꿈이 실제 화면에서 어떻게 보이는지 확인해 보세요. 글을 고치면 바로 바뀌어요.' }),
      pvBox),
    h('div', { class: 'sheet-foot' }, status, submit));
  for (const el of [caption, donor, theme, ends, day, to, text, from]) el.addEventListener('input', paintPreview);
  pinned.addEventListener('change', paintPreview);
  // 창 너비가 바뀌면 미리 보기 배율만 다시(높이 변화로는 다시 그리지 않는다)
  let pvW = 0;
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (pvBox.clientWidth !== pvW) { pvW = pvBox.clientWidth; paintPreview(); } }).observe(pvBox);
  const dirty = () => photos.some((p) => p.kind === 'new') || caption.value !== (post?.caption || '') || text.value !== (L.text || '')
    || donor.value !== (post?.donor || '') || theme.value !== (post?.theme || '') || ends.value !== (post?.ends || '');
  const maybeLeave = async () => !dirty() || confirmBox('쓰던 내용을 버리고 닫을까요?', '닫기', true);
  const d = sheet(form, { cls: 'composer', label: editing ? '글 고치기' : '새 글 올리기', sticky: true });
  d.addEventListener('cancel', async (e) => { e.preventDefault(); if (!busy && (await maybeLeave())) d.dismiss(); });
}

// ---------- 프로필 사진 1:1 자르기(정사각형이 아닌 사진을 골랐을 때) ----------
// 끌어서 옮기기 · 손가락 두 개/휠/막대로 확대. 고른 영역을 512×512 JPEG 로 돌려준다(그만두면 null).
function cropSquare(img) {
  return new Promise((resolve) => {
    const W = img.naturalWidth, H = img.naturalHeight;
    const S = Math.max(200, Math.min(320, window.innerWidth - 72));
    const base = S / Math.min(W, H);
    let z = 1, ox = 0, oy = 0, result = null;
    const pic = h('img', { class: 'crop-img', src: img.src, alt: '', draggable: 'false' });
    const stage = h('div', { class: 'crop-stage' }, pic, h('div', { class: 'crop-ring' }));
    stage.style.width = stage.style.height = S + 'px';             // CSP: style 속성은 막혀 있어 CSSOM 으로
    const range = h('input', { class: 'crop-zoom', type: 'range', min: '100', max: '400', value: '100', 'aria-label': '확대' });
    const clamp = () => {
      const sc = base * z, dw = W * sc, dh = H * sc;
      ox = Math.min(0, Math.max(S - dw, ox)); oy = Math.min(0, Math.max(S - dh, oy));
      pic.style.width = dw + 'px'; pic.style.height = dh + 'px';
      pic.style.transform = `translate(${ox}px, ${oy}px)`;
    };
    // (cx, cy) 자리를 그대로 두고 확대
    const zoomAt = (nz, cx = S / 2, cy = S / 2) => {
      nz = Math.min(4, Math.max(1, nz));
      const sc = base * z, ns = base * nz;
      ox = cx - (cx - ox) / sc * ns; oy = cy - (cy - oy) / sc * ns;
      z = nz; range.value = String(Math.round(z * 100)); clamp();
    };
    // 처음: 가운데(세로로 긴 사진은 얼굴이 위쪽에 있는 일이 많아 위에서 1/4 쯤)
    ox = (S - W * base) / 2; oy = H > W ? -(H * base - S) / 4 : (S - H * base) / 2; clamp();
    range.addEventListener('input', () => zoomAt(Number(range.value) / 100));
    const pts = new Map();
    let last = null;
    const local = (e) => { const r = stage.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const pinch = () => { const [a, b] = [...pts.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
    stage.addEventListener('pointerdown', (e) => { stage.setPointerCapture(e.pointerId); pts.set(e.pointerId, local(e)); last = pts.size === 2 ? pinch() : null; });
    stage.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      const p = local(e), prev = pts.get(e.pointerId);
      pts.set(e.pointerId, p);
      if (pts.size === 1) { ox += p.x - prev.x; oy += p.y - prev.y; clamp(); }
      else if (pts.size === 2) { const now = pinch(); if (last && last.d > 0) { ox += now.x - last.x; oy += now.y - last.y; zoomAt(z * now.d / last.d, now.x, now.y); } last = now; }
    });
    const up = (e) => { pts.delete(e.pointerId); last = pts.size === 2 ? pinch() : null; };
    stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
    stage.addEventListener('wheel', (e) => { e.preventDefault(); const p = local(e); zoomAt(z * (e.deltaY < 0 ? 1.1 : 1 / 1.1), p.x, p.y); }, { passive: false });
    const ok = h('button', { class: 'btn primary', type: 'button', text: '이 영역으로 쓰기' });
    ok.addEventListener('click', () => {
      const sc = base * z, side = S / sc;
      const c = document.createElement('canvas');
      c.width = c.height = 512;
      const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, 512, 512);
      x.imageSmoothingQuality = 'high';
      x.drawImage(img, -ox / sc, -oy / sc, side, side, 0, 0, 512, 512);
      ok.disabled = true;
      c.toBlob((b) => { c.width = c.height = 0; result = b; d.dismiss(); }, 'image/jpeg', 0.88);
    });
    const d = sheet(h('div', { class: 'crop' },
      h('div', { class: 'sheet-head' }, h('h2', { text: '프로필 사진 영역 고르기' }), h('button', { class: 'icon-btn', type: 'button', 'aria-label': '닫기', onclick: () => d.dismiss() }, icon('close'))),
      h('div', { class: 'sheet-body stack' },
        h('p', { class: 'muted small', text: '사진을 끌어서 옮기고, 아래 막대(휴대폰은 두 손가락)로 크기를 맞춰 주세요.' }),
        stage, range,
        h('div', { class: 'row end' }, h('button', { class: 'btn', type: 'button', text: '그만두기', onclick: () => d.dismiss() }), ok))
    ), { label: '프로필 사진 영역 고르기', sticky: true, onClose: () => resolve(result) });
  });
}

// ---------- 설정(주인) ----------
function openSettings() {
  const prof = S.feed?.profile || {};
  let avatar = prof.avatar || '';
  let avatarBlob = null, avatarPreview = '';
  const avatarImg = h('div', { class: 'avatar-edit' });
  const paintAvatar = () => avatarImg.replaceChildren(h('img', { class: 'avatar lg', src: avatarPreview || avatarSrc(avatar), alt: '프로필 사진' }));
  paintAvatar();
  const pick = h('input', { type: 'file', accept: 'image/*', class: 'hidden', id: 'avatar-pick' });
  pick.addEventListener('change', async () => {
    const f = pick.files[0]; pick.value = '';
    if (!f) return;
    try {
      const { img, url } = await readImage(f);
      let blob = null;
      try {
        // 정사각형(2% 안)이면 그대로, 아니면 1:1 영역을 고르게 한다
        const W = img.naturalWidth, H = img.naturalHeight;
        blob = Math.abs(W - H) <= Math.max(W, H) * 0.02 ? (await shrink(img, 512, 0.88)).blob : await cropSquare(img);
      } finally { URL.revokeObjectURL(url); }
      if (!blob) return;
      avatarBlob = blob;
      if (avatarPreview) URL.revokeObjectURL(avatarPreview);
      avatarPreview = URL.createObjectURL(avatarBlob);
      paintAvatar();
    } catch (e) { toast(e.message, true); }
  });
  const name = h('input', { class: 'input', id: 'pname', maxlength: '30', value: prof.name || '', placeholder: siteName() });
  const bio = h('textarea', { class: 'input', id: 'pbio', rows: '3', maxlength: '300', value: prof.bio || '', placeholder: '소개를 적어 주세요' });
  const link = h('input', { class: 'input', id: 'plink', type: 'url', maxlength: '300', value: prof.link || '', placeholder: 'https://' });
  const pstatus = h('p', { class: 'status', role: 'status' });
  const save = h('button', { class: 'btn primary', type: 'button', text: '프로필 저장' });
  save.addEventListener('click', async () => {
    save.disabled = true; pstatus.classList.remove('bad');
    try {
      const payload = { name: name.value, bio: bio.value, link: link.value.trim() };
      if (avatarBlob) {
        pstatus.textContent = '사진 올리는 중…';
        const up = await ownerCall('upload', { avatar: true });
        await put(up.files[0].full, avatarBlob);
        payload.avatar = up.files[0].full.path;
      } else if (!avatar && prof.avatar) payload.avatar = '';
      pstatus.textContent = '저장하는 중…';
      const r = await ownerCall('profile', payload);
      setFeed(r.snap);
      avatarBlob = null;
      render();
      pstatus.textContent = '저장했어요';
    } catch (e) { pstatus.textContent = e.message; pstatus.classList.add('bad'); }
    finally { save.disabled = false; }
  });
  const devList = h('ul', { class: 'devices' }, h('li', { class: 'muted', text: '불러오는 중…' }));
  async function loadDevices() {
    try {
      const r = await ownerCall('devices', {});
      devList.replaceChildren(...r.devices.map((dv) => h('li', { class: dv.state === 'approved' ? '' : 'off' },
        h('div', null,
          h('strong', { text: dv.label || '내 기기' }), dv.id === r.me ? h('span', { class: 'tag', text: '이 기기' }) : null,
          h('p', { class: 'muted small', text: dv.state === 'approved' ? `마지막 사용 ${dateText(dv.seen)}` : '막힘' })),
        dv.state === 'approved' && dv.id !== r.me ? h('button', { class: 'btn small', type: 'button', text: '막기', onclick: async () => {
          if (!await confirmBox(`"${dv.label}" 기기에서 더는 글을 올리지 못하게 할까요?`, '막기', true)) return;
          try { await ownerCall('revoke', { id: dv.id }); loadDevices(); } catch (e) { toast(e.message, true); }
        } }) : null)));
    } catch (e) { devList.replaceChildren(h('li', { class: 'bad', text: e.message })); }
  }
  loadDevices();
  const codeOut = h('p', { class: 'code-out', role: 'status' });
  const makeCode = h('button', { class: 'btn', type: 'button', text: '새 기기 등록 코드 만들기', onclick: async () => {
    makeCode.disabled = true;
    try {
      const r = await ownerCall('newcode', {});
      codeOut.replaceChildren(h('strong', { text: r.code }), h('span', { class: 'muted small', text: ` · ${new Date(r.expires).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })}까지 한 번 쓸 수 있어요` }));
    } catch (e) { toast(e.message, true); }
    finally { makeCode.disabled = false; }
  } });
  const leave = h('button', { class: 'btn danger', type: 'button', text: '이 기기 등록 풀기', onclick: async () => {
    if (!await confirmBox('이 기기에서 더는 글을 올리지 않게 할까요? 다시 쓰려면 등록 코드가 필요해요.', '등록 풀기', true)) return;
    try {
      const me = await identity({ create: false });
      if (me) { const id = await sha256hex(Uint8Array.from(atob(me.publicKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))); await ownerCall('revoke', { id }).catch(() => {}); }
    } finally {
      await forgetDevice();
      S.owner = false; ls.del('bj_owner');
      d.dismiss(); render(); toast('등록을 풀었어요');
    }
  } });
  const d = sheet(h('div', { class: 'settings' },
    h('div', { class: 'sheet-head' }, h('h2', { text: '설정' }), h('button', { class: 'icon-btn', type: 'button', 'aria-label': '닫기', onclick: () => d.dismiss() }, icon('close'))),
    h('div', { class: 'sheet-body stack' },
      h('h3', { text: '프로필' }),
      h('div', { class: 'row' }, avatarImg, h('div', { class: 'stack tight' },
        h('label', { class: 'btn small', for: 'avatar-pick', text: '사진 바꾸기' }),
        h('button', { class: 'btn small', type: 'button', text: '기본 사진으로', onclick: () => { avatar = ''; avatarBlob = null; if (avatarPreview) URL.revokeObjectURL(avatarPreview); avatarPreview = ''; paintAvatar(); } })), pick),
      h('label', { for: 'pname', text: '이름' }), name,
      h('label', { for: 'pbio', text: '소개' }), bio,
      h('label', { for: 'plink', text: '링크 (예: 스푼 방송 주소)' }), link,
      h('div', { class: 'row end' }, pstatus, save),
      S.members ? ownerCommentSettings(() => d.dismiss()) : null,
      S.members ? ownerLetterSettings() : null,
      h('h3', { text: '관리 · 주인 기기' }),
      h('p', { class: 'muted small', text: '앨범에 연결한 DJ 계정과, 여기 있는 주인 기기에서 글을 올리고 고칠 수 있어요.' }),
      devList,
      h('div', { class: 'stack tight' }, makeCode, codeOut),
      h('p', { class: 'muted small', text: '이 코드는 다른 DJ 계정을 이 앨범에 연결할 때(내 정보 › DJ 계정으로 이 앨범 관리하기)나, 이 사이트 맨 아래 "주인 기기 등록"에 넣으면 돼요.' }),
      ls.get('bj_owner') === '1' ? h('div', { class: 'row end' }, leave) : h('p', { class: 'muted small', lines: 'DJ 계정으로 관리하고 있어요. 다른 기기에서도 로그인만 하면 돼요.' })
    )), { cls: 'settings-sheet', label: '설정' });
}

// ---------- 회원(로그인·가입·본인인증) ----------
// 한 계정을 모든 앨범에서 쓰지만, 로그인은 주소(앨범 사이트)마다 따로다 — 로그인 표는 이 주소의 localStorage(bj_session).
// 서버가 예전 판이라 members-config 가 없으면 회원·댓글 화면은 모두 숨긴다(S.members = null).
// 본인인증(2026-12-18 다시 켬 — 11/18 사용자 "가입할 때 한 번만"): 포트원 V2 브라우저 SDK(누를 때만 불러온다) · KG이니시스 통합인증.
//  새 회원은 가입 때 한 번, 인증 없이 가입한 회원은 다음 로그인 때 한 번(이미 로그인해 있으면 이 브라우저에서 처음 열 때 한 번).
//  PC 는 결과가 바로 오고, 휴대폰은 ?bjverify=1 로 돌아온다(RETURN). 만 14세는 가입할 때 체크도 그대로 받는다(서버가 인증 생년월일로 다시 본다).
const NO_SESSION = new Set(['signup', 'login', 'ticket', 'find-start', 'find-done', 'reset']);
const LOGIN_ID_RE = /^[a-z0-9_]{4,20}$/;
const VERIFY_TEXT = '악플을 막으려고 휴대폰 본인인증을 한 번 해요. 이름·전화번호·생년월일은 저장하지 않아요. 만 14세 이상만 가입할 수 있어요.';
const AGE14_NEED = '"만 14세 이상이에요"에 체크해 주세요.';
const KAKAO_ERRORS = {
  cancel: '카카오 로그인을 그만뒀어요.',
  fail: '카카오 로그인을 하지 못했어요. 다시 해 주세요.',
  banned: '이용이 막힌 계정이에요.',
  setup: '카카오 로그인 준비 중이에요.',
  'sso-none': '다른 추억앨범에서 로그인한 기록이 없어요. 여기서 로그인해 주세요.',
  // 처음 카카오로 가입하는데 만 14세 체크 없이 왔을 때(서버 kakao — 계정은 만들지 않았다)
  age14: '처음 가입하는 카카오 계정이에요. "만 14세 이상이에요"에 체크한 뒤 카카오 단추를 다시 눌러 주세요.'
};
// 'ok' · 'old'(예전 서버 — 회원 기능 없음) · 'hidden'(로그인 방법이 하나도 없음 — 회원·댓글을 모두 숨김) · 'net'(인터넷 문제)
async function loadMembersConfig() {
  try {
    const m = (await call('members-config')).members;
    if (!m || typeof m !== 'object') return 'old';
    const password = m.password !== false, kakao = m.kakao === true;
    if (!password && !kakao) return 'hidden';
    // 본인인증 창을 여는 값(서버가 비밀 값을 못 찾으면 null — 그때는 "본인인증 준비 중"만 보이고 로그인은 그대로)
    const v = m.verify;
    const verify = v && typeof v.storeId === 'string' && v.storeId && typeof v.channelKey === 'string' && v.channelKey ? { storeId: v.storeId, channelKey: v.channelKey } : null;
    S.members = { password, kakao, verify };
    return 'ok';
  } catch (e) { return e.status === 0 ? 'net' : 'old'; }
}
// 이 브라우저에 적힌 로그인이 이 탭의 로그인과 같은가 — 다른 탭에서 새로 로그인했으면 거기 적힌 것(표·내 계정·앨범)을 이 탭이 고치거나 지우지 않는다
const ownsStore = () => (ls.get('bj_session') || '') === S.session;
function saveMe(member, banned) {
  S.me = member && typeof member.id === 'string' ? member : null;
  if (banned !== undefined) S.banned = banned === true;
  if (!ownsStore()) return;
  if (S.me) ls.set('bj_me', JSON.stringify(S.me)); else ls.del('bj_me');
}
function setSession(token, member) {
  if (!/^[-_A-Za-z0-9]{43}$/.test(token || '')) throw Error('로그인을 처음부터 다시 해 주세요.');
  S.session = token;
  ls.set('bj_session', token);
  saveMe(member, false);
  memberChanged();
}
function setOwns(list) {
  S.owns = Array.isArray(list) ? list.filter((x) => typeof x === 'string') : [];
  if (ownsStore()) { if (S.owns.length) ls.set('bj_owns', JSON.stringify(S.owns)); else ls.del('bj_owns'); }
  syncOwner();
}
// 로그아웃·탈퇴: 이 브라우저의 로그인을 지운다
function dropSession() {
  ls.del('bj_session');
  forgetSession();
}
// 서버가 "로그인이 끝났다"(401)고 한 표(sent)만 푼다(2026-12-25): 늦게 온 옛 답이 그 사이 새로 한 로그인을 지우지 않게.
//  다른 탭에서 새로 로그인했으면 그 로그인은 그대로 두고, 같은 계정이면 이 탭도 이어서 쓴다(다른 계정이면 이 탭만 로그인 전으로)
let leaving = false;   // 로그아웃하는 중 — 다른 탭의 로그인을 이어받지 않는다(로그아웃을 눌렀는데 로그인이 남지 않게)
function expireSession(sent) {
  if (!sent || sent !== S.session) return;
  const saved = ls.get('bj_session') || '';
  if (saved === sent || !/^[-_A-Za-z0-9]{43}$/.test(saved)) { dropSession(); return; }
  let me = null;
  try { me = JSON.parse(ls.get('bj_me') || 'null'); } catch { /* 없음 */ }
  if (leaving || !S.me || me?.id !== S.me.id) { forgetSession(); return; }
  S.session = saved;
  memberChanged();
}
function forgetSession() {
  const had = Boolean(S.session || S.me);
  S.session = '';
  saveMe(null, false);
  setOwns([]);
  if (had) memberChanged();
}
// 로그아웃 = 모든 추억앨범에서(서버가 이 계정의 세션을 모두 지운다 — 다른 앨범 주소도 다음에 열면 로그아웃)
async function logoutAll() {
  const who = S.session;
  leaving = true;
  await call('member', { method: 'POST', body: { action: 'logout' }, session: true }).catch(() => {}).finally(() => { leaving = false; });
  if (S.session && S.session !== who) return;   // 기다리는 사이 새로 로그인했으면 그 로그인은 그대로
  dropSession();
  ls.del('bj_sso_at'); ss.set('bj_sso_tried', '1');
}
// ---- 앨범 사이 로그인 이어 주기(2026-11-05) ----
// 다른 DJ 앨범 주소(예: 한이준.com ↔ 도담.먼치킨.com)는 로그인 표를 서로 못 보므로, 서버 주소에 쿠키를 하나 맡겨 둔다(sso-set).
//  열 때: 로그인 표가 없으면 그 쿠키로 바로 로그인(쿠키를 막는 브라우저는 로그인 창의 "다른 앨범 계정으로 계속" 한 번)
const SSO_FRESH_MS = 50 * 86400000;
async function trySso() {
  if (S.session || ss.get('bj_sso_tried')) return;
  ss.set('bj_sso_tried', '1');
  try {
    const r = await fetch(API + 'sso-check?' + new URLSearchParams({ h: location.host }), { credentials: 'include', cache: 'no-store' }).then((x) => x.json());
    if (!r?.ticket || S.session) return;
    const t = await memberCall('ticket', { ticket: r.ticket });
    if (S.session) return;   // 그 사이 직접 로그인했으면 그 로그인을 쓴다
    setSession(t.session, t.member);
    ls.set('bj_sso_at', String(Date.now()));
    await loadMe();
    toast('다른 추억앨범에서 로그인한 계정으로 이어서 로그인했어요');
  } catch { /* 조용히 — 로그인 단추로 하면 된다 */ }
}
// 로그인한 뒤: 서버에 쿠키를 맡겨 둔다(이미 있으면 그대로, 없으면 서버 주소에 잠깐 들렀다 돌아온다 — 50일에 한 번쯤)
async function ssoRemember() {
  if (!S.session || Date.now() - Number(ls.get('bj_sso_at') || 0) < SSO_FRESH_MS) return;
  try {
    const r = await fetch(API + 'sso-check?' + new URLSearchParams({ h: location.host, peek: '1' }), { credentials: 'include', cache: 'no-store' }).then((x) => x.json());
    if (r?.has) { ls.set('bj_sso_at', String(Date.now())); return; }
    const t = await memberCall('sso-ticket');
    location.href = API + 'sso-set?' + new URLSearchParams({ t: t.ticket, h: location.host, r: location.pathname + location.search });
  } catch { /* 다음에 다시 */ }
}
function ssoContinue() {
  location.href = API + 'sso?' + new URLSearchParams({ h: location.host, r: location.pathname + location.search });
}
// 로그인·로그아웃·닉네임·본인인증이 바뀌면: 맨 위 줄 + 열린 글의 댓글(내 댓글·쓰기 칸)
function memberChanged() {
  syncOwner();
  paintMember();
  if (!S.session) for (const st of CM.values()) {
    st.list?.forEach((c) => { c.mine = false; });
    if (st.me) st.me = { can: false, why: st.off ? 'off' : 'login' };
  }
  const id = viewer?.dataset.post;
  if (id) { paintComments(id); loadComments(id); }
}
// 본인인증 마무리(verify-done·find-done)도 bakje 로(2026-12-18): 같은 사람 값은 CI, 없으면 DI 만 — 개인정보처리방침 글과 같게.
//  (11/5 에 따로 올린 bakje-verify — 이름·생년월일·전화번호 해시도 남김 — 는 쓰지 않는다. 카카오 인증서는 CI 가 없어 서버가 다른 방법을 안내한다)
async function memberCall(action, body = {}) {
  const auth = !NO_SESSION.has(action);
  try { return await call('member', { method: 'POST', body: { action, ...body }, session: auth }); }
  catch (e) { if (auth && e.status === 401 && /다시 로그인/.test(e.message)) expireSession(e.sent); throw e; }   // 비밀번호를 틀린 401 은 로그인을 풀지 않는다
}
async function commentCall(action, body = {}) {
  try { return await call('comment', { method: 'POST', body: { action, ...body }, session: true }); }
  catch (e) { if (e.status === 401) expireSession(e.sent); throw e; }
}
async function loadMe() {
  if (!S.session) { saveMe(null, false); return; }
  const who = S.session;
  try { const r = await memberCall('me'); if (S.session !== who) return; saveMe(r.member, r.banned === true); setOwns(r.owns); }
  catch { /* 401 이면 이미 로그아웃했고, 인터넷 문제면 기억해 둔 계정으로 */ }
}

// 맨 위 줄: 로그인 전 "로그인", 로그인 뒤 닉네임(할 일이 남았으면 빨간 점)
function memberButton() {
  if (!S.members) return null;
  if (!S.me) return h('button', { class: 'btn small primary login-btn', type: 'button', text: '먼치킨 계정으로 로그인', onclick: () => openAccount('login') });
  const todo = !S.me.verified || !S.me.nickname;
  return h('button', { class: 'me-btn', type: 'button', title: '내 정보', 'aria-label': `내 정보${S.me.nickname ? ' · ' + S.me.nickname : ''}${todo ? ' · 할 일이 남았어요' : ''}`, onclick: () => openAccount('me') },
    icon('user'), h('span', { class: 'me-name', text: S.me.nickname || '내 정보' }), todo ? h('i', { class: 'me-dot', 'aria-hidden': 'true' }) : null);
}
function paintMember() {
  const slot = $('#member-slot');
  if (slot) slot.replaceChildren(...[memberButton()].filter(Boolean));
}

// ---------- 이용권(카드 결제 · 계좌이체, 서버 bakje-billing) ----------
// 카드(2026-11-23 변경-1123): card-start(서버가 금액·주문 이름·결제 번호를 정함) → 포트원 V2 결제창(KG이니시스) → card-done(서버가 포트원에 물어 마무리).
//  카드 단추는 서버 info.card 를 따른다 — show 면 보이고, canPay 가 아니면 눌리지 않고 아래에 안내(심사 중에는 계좌이체). 계좌이체는 전과 같다.
//  결제하는 분 이름·휴대폰·이메일은 결제창으로만 넘기고 어디에도 저장하지 않는다(이 화면의 메모리에만, 새로 고치면 사라짐).
// 2026-12-08 요금제 이름(사용자 "그대로"): 요금 코드는 그대로 두고 보이는 이름만 — PLUS = 먼치킨 봇만·추억앨범만 · PRO = 먼치킨 + 추억앨범 + 휴대폰 먼치킨(서버 bakje-billing PLANS 와 같은 글)
const PLAN_NAME = { munchkin: '먼치킨 PLUS (봇)', album: '먼치킨 PLUS (추억앨범)', bundle: '먼치킨 PRO', 'add-album': 'PRO로 올리기 (추억앨범 더하기)', 'add-munchkin': 'PRO로 올리기 (먼치킨 봇 더하기)' };
const PLAN_STATE = { paid: '확인됐어요', rejected: '거절됐어요', canceled: '취소했어요', test: '테스트 결제(실제 결제 아님)' };
const wonText = (n) => Number(n || 0).toLocaleString('ko-KR') + '원';
// 끝나는 날 글(합침 고침 라운드 1 — 1/1 미리 해 보기 ③ #6·#12): 이용권·앨범 기간은 "그 순간까지"라 끝 − 1ms 의 한국 날짜로 보인다
//  (1/1 전 1개월 = 1/31 0시에 끝 → "2027. 1. 30.까지" · 12/31 23:59:59 끝 → "12. 31.") · 폰·PC 시간대와 상관없이 · 먼치킨홈 album.js·app.js·ops.js 같은 글
const endDay = (ms) => { const d = new Date(Number(ms) - 1 + 9 * 3600000); return `${d.getUTCFullYear()}. ${d.getUTCMonth() + 1}. ${d.getUTCDate()}.`; };
// 입금 확인 전 임시 이용권(합침 고침 라운드 1 D — 서버 info.tempUntil): "입금했어요" 뒤 48시간 · 1/1 뒤에만 서버가 줌 · 시는 내림(끝보다 늦게 보이지 않게) · 한국 시각
const tempText = (ms) => { const d = new Date(Number(ms) + 9 * 3600000); return `입금 확인 전에도 ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 ${d.getUTCHours()}시까지 먼저 쓸 수 있어요.`; };
// 내 정보 이용권 칸의 먼치킨 줄(고침 라운드 2 — 컨트롤러 사진 확인: "없음" 아래 따로 붙은 한 줄이 어긋나 보임 → 줄 자체를 이 글로) · 먼치킨홈 album.js·app.js 같은 글
const tempRow = (ms) => { const d = new Date(Number(ms) + 9 * 3600000); return `입금 확인 중 · ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 ${d.getUTCHours()}시까지 먼저 써요`; };
const MUNCHKIN_IN = ['munchkin', 'bundle', 'add-munchkin'];   // 먼치킨이 든 신청(서버 MUNCHKIN_PLANS)
const planPeriod = (o) => (o.months ? (o.months === 12 ? '1년' : o.months + '개월') : `${endDay(o.until_to)}까지`);
const WAIT_NOTE = '운영자가 직접 확인하고 이용기간이 연장되기까지 최대 24시간이 걸릴 수 있어요.';
const PAY_BANNER = '유료화는 1월 1일부터이며, 이전에 결제한 내역은 자동으로 1월 1일부터 사용됩니다.';
const PAID_FROM = Date.parse('2027-01-01T00:00:00+09:00');   // 서버 info.munchkinPaidFrom 이 없을 때만
const PORTONE_SDK = 'https://cdn.portone.io/v2/browser-sdk.esm.js';
const CARD_TEST = '🧪 테스트 결제예요 — 실제로 돈이 나가지 않고 이용권도 생기지 않아요';
const CARD_LATER = '카드 결제는 KG이니시스 심사가 끝나면 열려요. 지금은 계좌이체로 결제할 수 있어요.';
const CARD_WAIT = '카드 결제를 아직 마치지 않았어요.';
const CARD_FAIL = '결제를 마치지 못했어요. 다시 결제하거나 신청을 취소해 주세요.';
const CARD_CHECK = '결제를 확인하고 있어요. 잠시 뒤 [결제 다시 확인]을 눌러 주세요.';   // 먼치킨홈 album.js(7175d0a)와 같은 글
const PAYER = { name: '', phone: '', email: '' };
// 먼치킨 엠베서더(2026-11-28, 서버 info.ambassador): 운영자가 고른 DJ — 엠베서더인 동안 먼치킨·추억앨범·송출 무료(새로 살 것이 없어 신청 칸 대신 안내)
const AMB_LINE = '🎖️ 먼치킨 엠베서더 · 모두 무료';
const AMB_NOTE = '먼치킨 엠베서더라서 먼치킨·추억앨범·송출을 모두 무료로 써요. 이용권을 따로 사지 않아도 돼요. 추억앨범이 없으면 먼치킨.com/album 내 정보에서 바로 만들 수 있어요.';
let PLAN_NOTE = null;   // 카드 결제 결과·멈춘 까닭 {text, bad, sub?} — 이용권 창을 다음에 그릴 때 한 번 보인다
// 카드 자동 갱신(2026-11-24 정기결제 — 서버 bakje-billing v7, 먼치킨.com/album 과 같은 글·같은 단추): info.card.sub = {show, canPay, channelKey, agreeVer} · info.subs = 내 자동 갱신(최근 것부터).
//  체크 상자는 기본 꺼짐(이용권 창을 새로 열면 다시 꺼짐) · 금액·다음 결제일·카드 이름은 서버 값만(sub-quote·subs — 화면은 날짜를 글로만 바꾼다, monthDay).
//  카드 번호는 KG 카드 등록 창만 받는다. 화면이 서버로 보내는 것은 빌링키 글자 하나와 결제하는 분 셋뿐(저장하지 않음).
//  휴대폰 돌아옴의 billingKey 는 주소에서 떼어 메모리에서 한 번 쓰고 버린다(localStorage·sessionStorage·console 에 두지 않음).
//  켜는 곳·끄는 곳은 같은 화면(내 정보 › 이용권의 "자동 갱신" 칸)·확인 한 번. 카드 등록 창은 이 창(<dialog>)을 닫은 뒤 연다(모달 위에서는 KG 창이 눌리지 않음).
const SUB_PLANS = ['munchkin', 'album', 'bundle'];   // 정기결제(코드 이름 sub·자동 갱신) 이용권(더하기 add-* 는 빼기) × 1개월(12/9 KG 검수 — 1년은 한 번만 결제)
// 화면 글은 "정기결제"(2026-12-11 KG 카드 심사 — 먼치킨.com 과 같게: 결제 방법 [1개월 이용권 · 1회 결제] [1개월 정기결제 · 매월 자동결제] [1년 이용권 · 1회 결제]를 따로 고름).
//  코드·서버 이름(sub·renew·자동 갱신)은 그대로 둔다.
// 동의 글 판(전체 검토 고침 8): 이 화면이 보여 주는 동의 글(subConsent) 판 — 서버 bakje-billing SUB_AGREE_VER 와 같은 글자. 동의 글을 고치면 같이 올린다
//  (서버 판과 다르면 sub-start 가 409 — 이 화면이 본 글을 기록하게, info 값을 되돌려 보내지 않음)
const SUB_AGREE_VER = 'sub-3';   // sub-3(12/30): 한 달을 달력대로 · sub-2(2026-12-11 KG 2단계): 결제하며 시작하면 "첫 달 ○원이 지금 바로 결제돼요"·이용 기간을 밝힌 글
// 결제 방법 세 갈래(2026-12-11 KG 카드 심사 — 먼치킨.com album.js WAYS 와 같은 글): 이용권 창 "이용권 신청" 칸
const WAYS = [['once', '1개월 이용권', '1회 결제'], ['sub', '1개월 정기결제', '매월 자동결제'], ['year', '1년 이용권', '1회 결제']];
const WAY_NOTE = {
  once: '1개월 이용권은 한 번만 결제하는 1회 결제예요. 1월 10일에 결제하면 2월 9일까지 쓰고, 자동으로 다시 결제되지 않아요.',
  sub: '1개월 정기결제는 카드로 매월 자동결제돼요. 정기결제를 시작할 때 첫 달 값이 바로 결제되고, 그 뒤로는 이용 기간이 끝나기 3일 전에 다음 한 달 값이 결제돼요. 1월 1일 전에 시작하면 이용 기간은 1월 1일부터 1월 31일까지예요. 내 정보 › 이용권 › [정기결제 끄기]로 언제든 끌 수 있어요.',
  year: '1년 이용권은 한 번만 결제하는 1회 결제예요. 1년(12개월) 동안 쓰고, 자동으로 연장되거나 다시 결제되지 않아요.'
};
const DAY = 86400000;
const SUB_SOON = 7 * DAY;                            // 결제 7일 전 알림(설계안 — 그 안이면 "곧"·띠)
const SUB_STOP = '카드 등록을 마치지 못했어요. 다시 해 주세요.';
const SUB_ENDED_ALL = '정기결제가 멈췄어요. 이용 기간은 원래 끝나는 날까지 써요.';
const SUB_FAILS = '자동 결제가 3번 안 돼 정기결제가 멈췄어요. 이용 기간은 원래 끝나는 날까지 써요.';
// 엠베서더가 된 뒤 남은 구독(2026-12-07 main 합침 — 서버 renew-run 이 결제하지 않고 끔) · 먼치킨.com 과 같은 글
const SUB_AMB_NOTE = '엠베서더라서 결제하지 않아요. 다음 결제 차례에 정기결제가 저절로 꺼져요. 지금 꺼도 돼요.';
// 엠베서더라 서버가 끈 자동 갱신(까닭 'amb' — 합침 고침 라운드 1): 꺼짐 아래 한 줄
const SUB_AMB_OFF = '엠베서더라서 정기결제를 껐어요.';
// 멈춘 까닭(서버 lastError) → 글. account·모르는 까닭은 SUB_ENDED_ALL(사전 점검 S3)
const SUB_STOPPED = { card: SUB_FAILS, customer: SUB_FAILS, price: '이용권 가격이 바뀌어 정기결제가 멈췄어요.', album: '추억앨범을 찾을 수 없어 정기결제가 멈췄어요.', key: '등록한 카드가 지워져 정기결제가 멈췄어요.' };
// 정기결제 화면 상태(메모리에만): agree = (필수) 동의 체크(agreeKey = 그 동의를 한 이용권·기간·앨범 — 바뀌면 다시 꺼짐) · q = sub-quote 답 {[이용권·기간·앨범·start]: {amount, nextAt, soon} | {error}} · note = 보일 글 {text, bad, at: pay(결제 칸)|box(자동 갱신 칸)}
//  focus = 이용권 창을 그린 뒤 초점(note·box·pay·check) · wait = 휴대폰 등록에서 돌아왔는데 로그인 전(아이디로 로그인하면 이어서) · draw = 지금 그린 동의 글 칸을 다시 그림
const SUB = { agree: false, agreeKey: '', q: {}, note: null, focus: '', wait: null, draw: null };
const BILL = { info: null, at: 0 };   // 마지막으로 받은 이용권 정보(info)와 받은 때 — 서버 시각 셈·자동 갱신 창이 씀
function subReset() { SUB.agree = false; SUB.agreeKey = ''; SUB.q = {}; SUB.note = null; SUB.focus = ''; SUB.draw = null; }
async function billCall(action, body = {}) {
  try { return await call('../bakje-billing', { method: 'POST', body: { action, ...body }, session: true }); }
  catch (e) { if (e.status === 401) expireSession(e.sent); throw e; }
}
async function copyLine(text, label) {
  try { await navigator.clipboard.writeText(text); toast(`${label} 복사했어요`); } catch { prompt(`${label} 복사해 주세요`, text); }
}
// 결제 단추를 누를 때만 SDK 를 불러온다. 미리 보기(이 PC)는 가짜 결제창(window.__bjMockPortOne)을 쓴다 — 실제 포트원에 아무것도 보내지 않는다.
let portoneJob = null;
function loadPortOne() {
  if (LOCAL && window.__bjMockPortOne) return Promise.resolve(window.__bjMockPortOne);
  portoneJob ||= import(PORTONE_SDK).then((m) => {
    const p = m.default?.requestPayment ? m.default : m;
    // 카드 1회 결제창(requestPayment)과 자동 갱신 카드 등록 창(requestIssueBillingKey)이 둘 다 있어야
    if (typeof p?.requestPayment !== 'function' || typeof p?.requestIssueBillingKey !== 'function') throw Error('sdk');
    return p;
  }).catch(() => { portoneJob = null; throw Error('결제창을 불러오지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요.'); });
  return portoneJob;
}
// 결제하는 분 칸(KG 결제창에 꼭 필요한 이름·휴대폰·이메일). key 는 같은 창에 여러 벌 있을 때 칸 이름을 나누는 글자.
//  sub = 정기결제 길(정기결제 결제 칸·켜기 창·카드 바꾸기 창): 그 길에서는 sub-key 로 먼치킨 서버를 거쳐 가서 안내 글이 다르다(전체 검토 고침 11 ①)
const PAYER_NOTE = '카드 결제창에 넘기는 정보예요. 결제 회사로만 보내고 먼치킨은 저장하지 않아요.';
const PAYER_NOTE_SUB = '카드 결제창에 넘기는 정보예요. 먼치킨 서버가 결제 회사로 넘기기만 하고 저장하지 않아요.';
function payerBox(key, st, sub = false) {
  const id = (k) => `pay-${key}-${k}`;
  const mk = (k, props) => {
    const el = h('input', { class: 'input', id: id(k), value: PAYER[k], 'aria-required': 'true', dataset: { payer: k }, ...props });
    el.addEventListener('input', () => {
      PAYER[k] = el.value; el.removeAttribute('aria-invalid');
      for (const x of document.querySelectorAll(`input[data-payer="${k}"]`)) if (x !== el) x.value = el.value;   // 다른 칸도 같은 글로
    });
    return el;
  };
  const name = mk('name', { autocomplete: 'name' });
  const phone = mk('phone', { type: 'tel', autocomplete: 'tel', inputmode: 'tel' });
  const email = mk('email', { type: 'email', autocomplete: 'email', inputmode: 'email', autocapitalize: 'none', spellcheck: 'false' });
  st.id = id('status');
  const note = h('p', { class: 'field-hint', id: id('note'), lines: sub ? PAYER_NOTE_SUB : PAYER_NOTE });
  const el = h('fieldset', { class: 'payer', 'aria-describedby': id('note') },
    h('legend', { text: '결제하는 분' }),
    note,
    field(id('name'), '이름', name), field(id('phone'), '휴대폰 번호', phone), field(id('email'), '이메일', email));
  const read = () => {
    const bad = (box, message) => { box.setAttribute('aria-invalid', 'true'); box.setAttribute('aria-describedby', st.id); say(st, message, true); box.focus(); return null; };
    const fullName = name.value.trim(), phoneNumber = phone.value.replace(/[\s-]/g, ''), mail = email.value.trim();
    if (!fullName) return bad(name, '결제하는 분 이름을 넣어 주세요.');
    if (!phoneNumber) return bad(phone, '휴대폰 번호를 넣어 주세요.');
    if (!/^[0-9]+$/.test(phoneNumber)) return bad(phone, '휴대폰 번호는 숫자로 넣어 주세요.');
    if (!mail) return bad(email, '이메일을 넣어 주세요.');
    if (!email.checkValidity()) return bad(email, '이메일 주소를 다시 봐 주세요.');
    return { fullName, phoneNumber, email: mail };
  };
  return { el, read };
}
// 현금영수증 받기(선택, 2026-11-25): 계좌이체 "입금했어요" 위의 접힌 칸 — 펼치면 개인(소득공제)·사업자(지출증빙) 고르기 + 번호 칸.
//  기본은 접힘·비어 있음. 접혀 있거나 번호가 비어 있으면 보내지 않는다(전과 같음). 번호 검사는 서버가 — 틀리면 서버 글을 이 칸 아래에(bad).
//  먼치킨홈 album.js receiptBox 와 같은 글자. 번호는 이 화면의 메모리에만(저장하지 않음).
const RECEIPT_KINDS = [['personal', '개인(소득공제)', '휴대폰 번호 또는 현금영수증 카드 번호'], ['business', '사업자(지출증빙)', '사업자등록번호']];
const RECEIPT = {};   // 신청 번호 → {open, kind, number} — 이용권 창을 다시 그려도 쓴 글이 남게(메모리에만)
function receiptBox(key) {
  const id = (k) => `rc-${key}-${k}`;
  const mem = (RECEIPT[key] ||= { open: false, kind: RECEIPT_KINDS[0][0], number: '' });
  const st = statusEl();
  st.id = id('status');
  const num = h('input', { class: 'input', id: id('no'), type: 'text', inputmode: 'numeric', autocomplete: 'off', maxlength: '30', value: mem.number });
  const [label] = field(id('no'), RECEIPT_KINDS.find((x) => x[0] === mem.kind)[2], num);
  const calm = () => { num.removeAttribute('aria-invalid'); num.removeAttribute('aria-describedby'); say(st, ''); };
  num.addEventListener('input', () => { mem.number = num.value; calm(); });
  const pick = (v) => {
    mem.kind = v;
    for (const b of btns) { const on = b.dataset.kind === v; b.className = on ? 'on' : ''; b.setAttribute('aria-pressed', String(on)); }
    label.textContent = RECEIPT_KINDS.find((x) => x[0] === v)[2];
    calm();
  };
  const btns = RECEIPT_KINDS.map(([v, text]) => h('button', { type: 'button', class: v === mem.kind ? 'on' : '', 'aria-pressed': String(v === mem.kind), dataset: { kind: v }, onclick: () => pick(v) }, text));
  const el = h('details', { class: 'receipt', open: mem.open },
    h('summary', { text: '현금영수증 받기(선택)' }),
    h('fieldset', { class: 'payer', 'aria-label': '현금영수증', 'aria-describedby': id('note') },
      h('div', { class: 'seg plan-seg', role: 'group', 'aria-label': '현금영수증 종류' }, btns),
      label, num,
      h('p', { class: 'field-hint', id: id('note'), lines: '입금을 확인한 뒤 발급해 드려요.' }),
      st));
  el.addEventListener('toggle', () => { mem.open = el.open; });
  const read = () => {
    const number = num.value.replace(/[\s-]+/g, '');
    return el.open && number ? { kind: mem.kind, number } : null;
  };
  const bad = (message) => { el.open = true; num.setAttribute('aria-invalid', 'true'); num.setAttribute('aria-describedby', st.id); say(st, message, true); num.focus(); };
  return { el, read, bad };
}
// 휴대폰 결제에서 돌아올 곳: 지금 이 앨범 주소(서버가 허용 목록으로 다시 확인 — 아니면 먼치킨.com/album)
const payReturnUrl = () => location.origin + location.pathname + location.search;
async function payWithCard(body, st, payer, again) {
  const customer = payer?.read();
  if (!customer) return;
  const sdk = loadPortOne();
  sdk.catch(() => {});
  const r = await billCall('card-start', { ...body, returnUrl: payReturnUrl() });
  const o = r.order, p = r.pay || {};
  let PortOne, res;
  try { PortOne = await sdk; } catch (e) { PLAN_NOTE = { text: e.message, bad: true }; again(); return; }
  say(st, '결제창을 여는 중이에요…');
  try {
    res = await PortOne.requestPayment({ storeId: p.storeId, channelKey: p.channelKey, paymentId: p.paymentId, orderName: p.orderName, totalAmount: p.totalAmount,
      currency: p.currency, payMethod: p.payMethod, redirectUrl: p.redirectUrl, customer });
  } catch (e) { res = { code: 'ERROR', message: e?.message || '' }; }
  if (!res || res.code != null) { PLAN_NOTE = { text: res?.message ? `${CARD_FAIL} (${String(res.message).slice(0, 100)})` : CARD_FAIL, bad: true }; again(); return; }
  say(st, '결제를 확인하는 중이에요…');
  await finishCard(o.id);
  again();
}
// 서버에 결제 마무리를 묻는다 → paid(이용 기간 생김) · test(테스트 결제 — 이용권 없음) · pending(아직) · failed(message)
async function finishCard(id) {
  let r;
  try { r = await billCall('card-done', { id }); }
  catch (e) { PLAN_NOTE = { text: e.message, bad: true }; return; }
  if (r.state === 'paid') { PLAN_NOTE = { text: r.message || '카드로 결제했어요. 이용 기간에 더했어요.' }; toast('결제했어요'); }
  else if (r.state === 'test') { PLAN_NOTE = { text: r.message || '테스트 결제를 마쳤어요. 실제 결제가 아니라 이용권은 생기지 않아요.' }; toast('테스트 결제를 마쳤어요'); }
  else if (r.state === 'failed') PLAN_NOTE = { text: r.message || CARD_FAIL, bad: true };
  // pending: 방금 결제했는데 포트원 쪽 반영이 늦을 수 있다 — 다시 결제하라고 하지 않고 [결제 다시 확인](card-done 다시)으로
  else PLAN_NOTE = { text: CARD_CHECK, check: id };
}
// 휴대폰 카드 결제에서 돌아옴(?pay=): code 가 있으면(그만둠·실패) 내 결제 안 끝난 카드 신청일 때만 그 글을 보이고, 없으면 card-done 으로 마무리 → 내 정보 › 이용권
async function payBack(p) {
  if (!S.me) { toast('로그인한 뒤 내 정보 › 이용권에서 카드 결제를 확인해 주세요.'); openAccount('login'); return; }
  if (p.code) {
    try {
      const info = await billCall('info');
      if ((info.orders || []).some((x) => x.id === p.id && x.pay === 'card' && x.state === 'pending')) PLAN_NOTE = { text: p.message ? `${CARD_FAIL} (${p.message.slice(0, 100)})` : CARD_FAIL, bad: true };
    } catch { /* 이용권 창이 다시 불러온다 */ }
  } else await finishCard(p.id);
  openAccount('plan');
}

// ---------- 카드 자동 갱신(정기결제 — 포트원 V2 빌링키 → KG이니시스 카드 등록 창, 먼치킨.com/album 과 같은 글·같은 단추) ----------
// 자동 갱신: subCanPay = 켜는 단추를 보임(서버 card.sub.canPay — 테스트 동안은 심사 계정·운영자만) · subNow = 켜진 것(active·failing) · subLast = 맨 앞이 멈춘 것
//  먼치킨 엠베서더(info.ambassador)는 이용권이 무료라 켜는 단추를 보이지 않는다(2026-12-07 합침 — 서버도 card.sub.canPay 거짓 · sub-start 400). 켜 둔 것은 끄기만 보임
const subCanPay = (info) => info?.ambassador !== true && info?.card?.sub?.canPay === true && info.card.canPay === true;
const subNow = (info) => (info?.subs || []).find((s) => s.state === 'active' || s.state === 'failing') || null;
const subLast = (info) => { const s = info?.subs?.[0]; return s?.state === 'stopped' ? s : null; };
// 서버 시각(info.now + 받은 뒤 지난 시간 — PC 시계가 틀려도) — 7일 안인지 보는 데만 쓴다
const serverNow = () => (Number(BILL.info?.now) > 0 ? Number(BILL.info.now) + (Date.now() - BILL.at) : Date.now());
// 날짜 글(한국 시각): monthDay(ms) = "1월 28일" · monthDay(ms, true) = "2027년 1월 28일" — 서버가 준 값을 글로만 바꾼다
const monthDay = (ms, year = false) => { const d = new Date(Number(ms) + 9 * 3600000); return `${year ? d.getUTCFullYear() + '년 ' : ''}${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`; };
// 결제 7일 안 띠(이용권 창 맨 위 — 유료화 띠 아래)
function renewSoonBand(info) {
  if (info?.ambassador === true) return null;   // 엠베서더는 결제하지 않음(차례가 오면 서버가 끔) — 자동 갱신 칸의 안내만
  const s = subNow(info);
  if (!s || s.state !== 'active' || !s.nextAt || serverNow() < s.nextAt - SUB_SOON) return null;
  return h('p', { class: 'notice', role: 'note', lines: `정기결제: ${monthDay(s.nextAt)}에 ${wonText(s.charge)}이 결제돼요. 내 정보 › 이용권에서 끌 수 있어요.` });
}
// 자동 갱신만 켤 수 있는 이용권(설계안 3-2): 그 이용권의 제품 기간이 모두 남았고(추억앨범이 들어가면 내 앨범도) 가격이 있는 것 — 서버(sub-quote·sub-start)가 다시 본다
function renewChoices(info) {
  const ents = info?.ents || {}, t = serverNow(), owns = (info?.owns || []).length > 0;
  const has = (p) => Number(ents[p]) > t;
  return SUB_PLANS.filter((k) => info?.prices?.[k] > 0 && (k === 'munchkin' ? has('munchkin') : k === 'album' ? owns && has('album') : owns && has('munchkin') && has('album')));
}
// 정기결제 동의 글(설계안 9-2 — 금액·다음 결제일·끝은 서버 sub-quote 값). 다음 결제가 7일 안이면(미리 알릴 수 없음) "곧(○월 ○일)"
//  판 sub-2(2026-12-11 KG 2단계 — 먼치킨.com album.js 와 같은 글, 서버 SUB_AGREE_VER 와 같아야 함): q.start 가
//   pay(결제하며 시작 — sub-start 가 카드 등록 직후 첫 달을 바로 결제) → "첫 달 ○원이 지금 바로 결제돼요" · 이용 기간 · 그 뒤 매월 자동 결제
//   key(정기결제 켜기 창 — 지금 결제 없음) → "지금은 결제하지 않아요." + 예전 글
function subConsent(q) {
  const soon = q.soon === true || q.nextAt - serverNow() < SUB_SOON;
  const next = h('li', null, '다음 결제: ', soon ? h('b', { text: `곧(${monthDay(q.nextAt)})` }) : [h('b', { text: monthDay(q.nextAt, true) }), ' · 결제 7일 전에 알려 드려요.']);
  const tail = [h('li', { text: '내 정보 › 이용권 › [정기결제 끄기]로 언제든 끌 수 있고, 끄면 남은 기간은 그대로 써요.' }),
    h('li', { text: '가격이 오르면 30일 전에 알려 드리고, 동의하지 않으면 정기결제가 멈춰요.' })];
  if (q.start === 'pay') return h('ul', { class: 'sub-consent' },
    h('li', null, '카드를 등록하면 첫 달 ', h('b', { text: wonText(q.amount) }), '이 지금 바로 결제돼요.'),
    h('li', null, '이용 기간: ', h('b', { text: subPeriodText(q, BILL.info?.ents) })),
    h('li', null, '그 뒤로는 이용 기간이 끝나기 3일 전에 이 카드로 ', h('b', { text: wonText(q.amount) }), '을 1개월마다 자동 결제해요.'),
    next, ...tail);
  // key 인데 이용 기간이 3일 안으로 남았으면 서버가 다음 결제를 "지금"으로 잡아 예약 작업(10분마다)이 곧 결제한다(재검토 중간 1)
  const payNow = q.nextAt - serverNow() < 3600000;
  return h('ul', { class: 'sub-consent' },
    payNow ? h('li', null, '카드를 등록하면 곧바로(10분 안에) ', h('b', { text: wonText(q.amount) }), '이 결제돼요.') : h('li', { text: '지금은 결제하지 않아요.' }),
    h('li', null, '정기결제를 시작하면 이용 기간이 끝나기 3일 전에 이 카드로 ', h('b', { text: wonText(q.amount) }), '을 1개월마다 저절로 결제해요.'),
    next, ...tail);
}
// 첫 달 이용 기간(동의 글 sub-2): 서버 sub-quote 의 end(첫 달을 결제한 뒤 가장 먼저 끝나는 때) · from 이 그 첫날 — 서버 셈
//  (제품마다 지금·지금 끝·1/1 중 늦은 날부터 달력으로 한 달)과 같다. 묶음(PRO)처럼 제품마다 지금 끝나는 날이 달라 시작을 확실히 모르면 끝날만("~ ○월 ○일까지").
const SUB_PRODUCTS = { munchkin: ['munchkin'], album: ['album'], bundle: ['munchkin', 'album'] };
const kstDayNo = (ms) => Math.floor((Number(ms) + 9 * 3600000) / DAY);
function subPeriodText(q, ents) {
  const last = Number(q.end) - 1, start = Number(q.from);
  const sure = (SUB_PRODUCTS[q.plan] || []).every((p) => kstDayNo(Math.max(start, Number(ents?.[p]) || 0)) === kstDayNo(start));
  if (!q.from || !sure) return `~ ${monthDay(last, true)}까지`;
  const sameYear = new Date(start + 9 * 3600000).getUTCFullYear() === new Date(last + 9 * 3600000).getUTCFullYear();
  return `${monthDay(start, true)} ~ ${monthDay(last, !sameYear)}`;
}
// sub-quote(값 보기 — 아무것도 바꾸지 않음)를 한 번 묻고 답을 SUB.q 에 둔다 → 그린 칸(SUB.draw)을 다시 그림
const subQuoting = new Set();
function loadQuote(k, body) {
  if (subQuoting.has(k)) return;
  subQuoting.add(k); SUB.q[k] = null;
  billCall('sub-quote', body)
    .then((r) => { SUB.q[k] = { amount: r.amount, nextAt: r.nextAt, end: r.end, from: r.from, soon: r.soon === true, start: body.start, plan: body.plan }; })
    .catch((e) => { SUB.q[k] = { error: e.message }; })
    .finally(() => { subQuoting.delete(k); SUB.draw?.(); });
}
const subQuoteView = (q) => (q?.amount ? subConsent(q) : q?.error ? h('p', { class: 'status bad', text: q.error }) : h('p', { class: 'status', text: '불러오는 중이에요…' }));
// 정기결제 (필수) 동의 체크(2026-12-11 KG 카드 심사 — 먼치킨.com 과 같은 글): 결제 칸(subPayArea)과 [정기결제 켜기] 창이 같이 쓴다.
//  동의는 본 금액·이용권 그대로일 때만 — 이용권·기간·앨범(qKey)이 바뀌면 체크를 다시 끈다(다른 금액에 한 동의가 남지 않게)
const SUB_AGREE_TEXT = '결제 금액, 결제 주기, 해지 방법을 확인했으며 매월 자동결제에 동의합니다.';
const SUB_CLOSED = '정기결제는 KG이니시스 카드 심사가 끝나면 열려요.';
function subAgreeBox(id, terms, qKey) {
  if (SUB.agreeKey !== qKey) { SUB.agree = false; SUB.agreeKey = qKey; }
  const box = h('input', { type: 'checkbox', id, checked: SUB.agree, 'aria-required': 'true', 'aria-describedby': terms });
  return { box, el: h('label', { class: 'check sub-agree', for: id }, box, h('span', null, SUB_AGREE_TEXT + ' ', h('em', { text: '(필수)' }))) };
}
// 결제 방법 "1개월 정기결제"의 결제 칸(2026-12-11 KG 카드 심사 — 1회 결제와 길을 나눔, 예전 결제 칸 안 자동 갱신 체크 상자 subChoice 를 대신함):
//  카드만(계좌이체 없음) · 금액 + "매월 자동결제 (첫 달은 오늘 결제)"(위 금액 줄 — paintPlan) · 결제하는 분 · 동의 글(서버 sub-quote 값 — 판 sub-2) · (필수) 동의 체크
//  → [카드 등록하고 ○원 결제 · 정기결제 시작]
//  (체크하고 동의 글을 받은 뒤에만 눌림) → subWithCard(sub-start start 'pay'·agree·agreeVer → KG 카드 등록 창 → sub-key 첫 결제).
//  엠베서더 · 이미 정기결제 중 · 단추가 닫힘(subCanPay 아님 — 심사 전·보통 계정)이면 안내만(닫힘이면 꺼진 단추도 보임).
function subPayArea(key, body, { info, disabled = false, amount = 0, pick }) {
  const btnText = `카드 등록하고 ${wonText(amount)} 결제 · 정기결제 시작`;
  if (info.ambassador === true) return [h('p', { class: 'notice', lines: '엠베서더는 무료라 정기결제가 필요 없어요.' })];
  if (subNow(info)) return [h('p', { class: 'notice', lines: '정기결제 중이에요. 내 정보에서 끌 수 있어요.' })];
  const how = h('p', { class: 'field-hint', lines: '정기결제는 카드로만 해요. 계좌이체는 1회 결제(1개월 이용권·1년 이용권)에서 할 수 있어요.' });
  const closed = `sub-${key}-closed`;
  if (!subCanPay(info)) return [
    h('button', { class: 'btn block', type: 'button', text: btnText, disabled: true, 'aria-describedby': closed }),
    h('p', { class: 'field-hint', id: closed, lines: SUB_CLOSED }), how];
  const st = statusEl();
  const payer = payerBox(key, st, true);
  const qBody = { plan: body.plan, months: 1, ...(body.album ? { album: body.album } : {}), start: 'pay' };
  const qKey = JSON.stringify(qBody);
  const tid = `sub-${key}-terms`;
  const terms = h('div', { class: 'sub-terms', id: tid, 'aria-live': 'polite' });
  const agree = subAgreeBox(`sub-agree-${key}`, tid, qKey);
  const btn = h('button', { class: 'btn primary block', type: 'button', text: btnText, disabled: true,
    onclick: (e) => busy(e.currentTarget, st, async () => {
      if (!SUB.agree) { agree.box.focus(); throw Error('정기결제에 동의해 주세요.'); }
      if (!SUB.q[qKey]?.amount) return;
      await subWithCard({ ...body, months: 1 }, st, payer, pick);
    }) });
  const draw = () => {
    terms.replaceChildren(subQuoteView(SUB.q[qKey]));
    if (!btn.dataset.busy) btn.disabled = disabled || !SUB.agree || !SUB.q[qKey]?.amount;
  };
  agree.box.addEventListener('change', () => { SUB.agree = agree.box.checked; SUB.note = null; say(st, ''); draw(); });
  SUB.draw = draw;
  if (!SUB.q[qKey] && !subQuoting.has(qKey)) loadQuote(qKey, qBody);
  draw();
  if (SUB.note?.at === 'pay') say(st, SUB.note.text, SUB.note.bad);
  return [
    info.card?.mode === 'test' ? h('p', { class: 'notice pay-test', text: CARD_TEST }) : null,
    payer.el,
    h('div', { class: 'agree sub-agree-box' }, terms, agree.el),
    st, btn, how];
}
// 카드 등록 창(포트원 requestIssueBillingKey → KG): 서버가 준 issue 칸을 하나씩 넘긴다(customerId 는 customer 안에만 — 사전 점검 S9).
//  답 {billingKey} 또는 {stop: 보일 글}. 휴대폰은 페이지가 넘어갔다가 ?sub= 로 돌아온다(subBack).
async function issueWindow(sdk, issue, customer) {
  let PortOne;
  try { PortOne = await sdk; } catch (e) { return { stop: e.message }; }
  const i = issue || {};
  let res;
  try {
    res = await PortOne.requestIssueBillingKey({ storeId: i.storeId, channelKey: i.channelKey, billingKeyMethod: i.billingKeyMethod, issueId: i.issueId, issueName: i.issueName,
      displayAmount: i.displayAmount, currency: i.currency, redirectUrl: i.redirectUrl, offerPeriod: i.offerPeriod,
      customer: { fullName: customer.fullName, phoneNumber: customer.phoneNumber, email: customer.email, customerId: i.customerId } });
  } catch (e) { res = { code: 'ERROR', message: e?.message || '' }; }
  if (!res || res.code != null || typeof res.billingKey !== 'string' || !res.billingKey) return { stop: res?.message || SUB_STOP };
  return { billingKey: res.billingKey };
}
// 글을 남기고 이용권 창을 다시 연다(닫혀 있으면 새로) — 그린 뒤 초점은 SUB.focus
function subShow(note, pick) {
  SUB.note = note; SUB.focus = note.focus || note.at;
  showStep('plan', { keep: true, pick });
}
// sub-key 답 마무리: {state: active|test|failed|pending, sub, order?, message?}
//  from = pay(결제하고 켜기) · key(자동 갱신만 켜기) · card(카드 바꾸기) · back(휴대폰 돌아옴)
function subDone(k, from, pick) {
  SUB.q = {};
  const ok = k.state === 'active' || k.state === 'test';
  if (ok && k.order && from !== 'card') {
    // 첫 결제까지 마침 — 카드 1회 결제를 마친 때와 같게(결제하는 분 칸 비움 · 결과는 이용권 창 맨 위 글 + "자동 갱신 켜짐 · 다음 결제")
    SUB.agree = false; PAYER.name = PAYER.phone = PAYER.email = '';
    toast(k.state === 'test' ? '테스트 결제를 마쳤어요' : '결제했어요');
    if (from === 'back') { subShow({ text: '정기결제를 시작했어요.', at: 'box' }); return; }
    PLAN_NOTE = { text: k.message || (k.state === 'test' ? '테스트 결제를 마쳤어요. 실제 결제가 아니라 이용권은 생기지 않아요.' : '카드로 결제했어요. 이용 기간에 더했어요.'), sub: k.sub };
    SUB.note = null; SUB.focus = 'note';
    showStep('plan', { keep: true });
    return;
  }
  if (ok) {
    PAYER.name = PAYER.phone = PAYER.email = '';
    const text = from === 'card' ? (k.order ? '카드를 바꾸고 결제했어요.' : '카드를 바꿨어요.') : '정기결제를 시작했어요.';
    toast(text.replace(/\.$/, ''));
    subShow({ text, at: 'box' });
    return;
  }
  const text = k.message || (k.state === 'pending' ? '결제를 확인하고 있어요. 잠시 뒤 내 정보 › 이용권에서 확인해 주세요.' : SUB_STOP);
  toast(text, k.state === 'failed');
  subShow({ text, bad: k.state === 'failed', at: from === 'pay' ? 'pay' : 'box', focus: from === 'pay' ? 'check' : 'box' }, from === 'pay' ? pick : undefined);
}
// 카드 등록 창부터 끝까지(결제하고 켜기·자동 갱신만 켜기·카드 바꾸기 같이 씀): 이 창(<dialog>)을 먼저 닫고 등록 창을 연다(모달 위에서는 KG 창이 눌리지 않음)
//  → 이용권 창을 "확인하는 중"으로 다시 열고 sub-key → 결과. 이 뒤의 글·오류는 다시 연 이용권 창(결제 칸·자동 갱신 칸)·알림으로.
async function subKeyFlow(sdk, id, issue, customer, from, pick) {
  const at = from === 'pay' ? 'pay' : 'box';
  closeAccount();
  toast('카드 등록 창을 여는 중이에요…');
  const res = await issueWindow(sdk, issue, customer);
  if (res.stop) {
    // 켜다 만 자동 갱신(카드 등록 전 ready)은 조용히 끈다 — 서버가 그 첫 신청도 정리해 새 앨범 신청·주소가 하루 동안 막히지 않게(전체 검토 고침 7).
    //  카드 바꾸기(켜진 구독)는 끄지 않는다. 끄기가 안 돼도 글만(하루 뒤 예약 작업이 정리)
    if (from !== 'card') await billCall('sub-cancel', { id }).catch(() => {});
    toast(res.stop, true); subShow({ text: res.stop, bad: true, at }, from === 'pay' ? pick : undefined); return;
  }
  openAccount('plan', { keep: true, wait: from === 'pay' ? '카드를 확인하고 결제하는 중이에요…' : '카드를 확인하는 중이에요…' });
  let k;
  try { k = await billCall('sub-key', { id, billingKey: res.billingKey, customer }); }
  catch (e) { toast(e.message, true); subShow({ text: e.message, bad: true, at }, from === 'pay' ? pick : undefined); return; }
  subDone(k, from, pick);
}
// 결제하고 자동 갱신 켜기(설계안 3-1): sub-start(동의 — 서버가 금액·첫 회차 신청·등록 창 값을 정함) → KG 카드 등록 창 → sub-key(서버가 카드 확인·첫 결제) → 결과.
//  등록 창에서 그만두거나 안 되면 그 글만(켜다 만 자동 갱신과 첫 신청은 서버가 정리 — 다음 켜기 때나 하루 뒤). 휴대폰은 ?sub= 로 돌아온다(subBack).
async function subWithCard(body, st, payer, pick) {
  const customer = payer?.read();
  if (!customer) return;
  const sdk = loadPortOne();
  sdk.catch(() => {});
  SUB.note = null;
  const r = await billCall('sub-start', { ...body, start: 'pay', agree: true, agreeVer: SUB_AGREE_VER, returnUrl: payReturnUrl() });
  await subKeyFlow(sdk, r.sub.id, r.issue, customer, 'pay', pick);
}
// 휴대폰 카드 등록에서 돌아옴(?sub=): 주소는 맨 처음에 이미 지웠다(SUB_BACK — billingKey 는 메모리에서 한 번 쓰고 비움).
//  로그인 전이면 로그인 창(이 페이지에서 아이디로 로그인하면 이어서) · code 면 그 글(내 켜다 만 자동 갱신일 때만 주소에 실려 온 글)
//  · 아니면 sub-key(customer 없음 — 서버가 카드 조회 답의 결제하는 분을 씀, 계획 P7) → 내 정보 › 이용권.
async function subBack(p) {
  if (!S.me) { SUB.wait = p; openAccount('login'); return; }
  const key = p.billingKey; p.billingKey = '';
  openAccount('plan', { wait: '카드를 확인하는 중이에요…' });
  let was = null;
  try { was = ((await billCall('info')).subs || []).find((s) => s.id === p.id) || null; } catch { /* 아래 sub-key 가 다시 본다 */ }
  if (p.code || !key) {
    if (was?.state === 'ready') {
      // 휴대폰에서 등록 창을 그만둠 — 카드를 받기 전(카드 이름 없음)인 켜다 만 자동 갱신은 조용히 끈다(전체 검토 고침 7 — PC 와 같게)
      if (!was.cardLabel) await billCall('sub-cancel', { id: p.id }).catch(() => {});
      const text = p.message ? p.message.slice(0, 100) : SUB_STOP; toast(text, true); subShow({ text, bad: true, at: 'box' });
    }
    else showStep('plan', { keep: true });
    return;
  }
  let k;
  try { k = await billCall('sub-key', { id: p.id, billingKey: key }); }
  catch (e) { toast(e.message, true); subShow({ text: e.message, bad: true, at: 'box' }); return; }
  subDone(k, was && (was.state === 'active' || was.state === 'failing') ? 'card' : 'back');
}
// 자동 갱신 끄기(설계안 3-4 — 확인 한 번): sub-cancel → 남은 기간은 그대로. 결제 중이면 서버 글(409 "1분 뒤 다시")이 자동 갱신 칸 상태 글로
async function subCancel(s, again) {
  if (!confirm('정기결제를 끌까요? 남은 기간은 그대로 써요.')) return;
  SUB.note = null;
  await billCall('sub-cancel', { id: s.id });
  toast('정기결제를 껐어요');
  SUB.q = {}; SUB.focus = 'box';
  again();
}
// 이용권 창의 "자동 갱신" 칸(이용 기간 바로 아래): 켜짐(다음 결제·금액·카드 + [카드 바꾸기] [자동 갱신 끄기] 같은 크기) · 실패 중(빨간 띠) · 멈춤 · 켜는 중 · 꺼짐(기간이 있으면 [자동 갱신 켜기])
//  켜진 것이 있으면 단추가 닫혀 있어도(subCanPay 아님) 늘 보인다 — 끄기는 언제든.
function subArea(info, again) {
  const live = subNow(info), last = live ? null : subLast(info);
  const head = info.subs?.[0];
  const ready = !live && head?.state === 'ready' && head.cardLabel ? head : null;   // 카드를 받고 첫 결제를 확인하는 중(카드 이름이 있음 — 등록 창을 닫은 것은 꺼짐으로 봄)
  const ambOff = !live && !last && !ready && head?.state === 'canceled' && head.lastError === 'amb';
  const choices = subCanPay(info) ? renewChoices(info) : [];
  if (!live && !last && !ready && !ambOff && !choices.length) return null;
  const st = statusEl();
  if (SUB.note?.at === 'box') say(st, SUB.note.text, SUB.note.bad);
  let body;
  if (live) {
    const off = h('button', { class: 'btn', type: 'button', text: '정기결제 끄기', onclick: (e) => busy(e.currentTarget, st, () => subCancel(live, again)) });
    // 엠베서더가 된 뒤 남은 구독: 결제하지 않고 다음 결제 차례에 서버가 저절로 끔(지금 꺼도 됨) — 카드 바꾸기는 서버가 막아 단추를 뺌(2026-12-07 합침)
    if (info.ambassador === true) body = [h('p', { class: 'notice', role: 'note', lines: SUB_AMB_NOTE }), st, h('div', { class: 'plan-btns' }, off)];
    else body = [
      // 실패 띠: 다음 시도 날짜는 서버 nextAt 그대로("내일"은 실패한 날에만 맞아서 — 전체 검토 고침 11 ②)
      live.state === 'failing' && live.nextAt ? h('p', { class: 'notice bad-notice', role: 'note', lines: `${monthDay(live.nextAt - DAY)} 자동 결제가 안 됐어요. ${monthDay(live.nextAt)}에 다시 해요(남은 ${live.triesLeft}번). 카드를 바꿀 수 있어요.` }) : null,
      // "켜짐 · 다음 결제 ○월 ○일 · ○○원 · ○○카드 ****1234" — 상태는 초록 굵게(.ok), 카드 이름은 한 줄로(.nobr)
      //  실패 중이면 초록 "켜짐" 대신 경고 글자(.bad) "실패 중"(위 빨간 띠와 부딪히지 않게 — 고침 11 ③)
      h('p', { class: 'sub-line' }, live.state === 'failing' ? h('b', { class: 'bad', text: '실패 중' }) : h('b', { class: 'ok', text: '켜짐' }),
        [live.nextAt ? `다음 결제 ${monthDay(live.nextAt)}` : '', wonText(live.charge)].filter(Boolean).map((t) => ' · ' + t).join(''),
        live.cardLabel ? [' · ', h('span', { class: 'nobr', text: live.cardLabel })] : null),
      live.testOnly ? h('p', { class: 'notice pay-test', text: CARD_TEST }) : null,
      st,
      h('div', { class: 'plan-btns even' }, h('button', { class: 'btn', type: 'button', text: '카드 바꾸기', onclick: () => showStep('renew-card', { id: live.id }) }), off)];
  } else if (ready) body = [h('p', { class: 'notice', lines: '정기결제를 시작하는 중이에요. 결제를 확인하고 있어요.' }), st];
  else body = [last ? h('p', { class: 'notice', role: 'note', lines: SUB_STOPPED[last.lastError] || SUB_ENDED_ALL }) : h('p', { class: 'sub-line muted', text: '꺼짐' }),
    ambOff ? h('p', { class: 'notice', role: 'note', lines: SUB_AMB_OFF }) : null, st,
    choices.length ? h('button', { class: 'btn block', type: 'button', text: '정기결제 켜기', onclick: () => showStep('renew-on', {}) }) : null];
  return h('section', { class: 'plan-sub', id: 'sub-box', 'aria-labelledby': 'sub-box-title' }, h('h3', { class: 'plan-order-title', id: 'sub-box-title', tabindex: '-1', text: '정기결제' }), body);
}

// 1회 결제 칸: 카드(info.card.show 일 때 — canPay 가 아니면 눌리지 않고 안내) + 계좌이체. 카드가 없으면 전처럼 [신청하기] 하나.
//  정기결제는 여기에 없다(2026-12-11 — 결제 방법 "1개월 정기결제"를 고르면 subPayArea)
function payArea(key, body, { info, again, disabled = false }) {
  const st = statusEl();
  const card = info.card || {};
  const bankBtn = (text, cls) => h('button', { class: cls, type: 'button', text, disabled, onclick: (e) => busy(e.currentTarget, st, async () => {
    await billCall('order', body); toast('신청했어요. 계좌로 이체해 주세요'); again();
  }) });
  if (!card.show) return [st, bankBtn('신청하기', 'btn primary block')];
  const payer = card.canPay ? payerBox(key, st) : null;
  const later = `pay-${key}-later`;
  const payBtn = h('button', { class: 'btn primary block', type: 'button', text: '카드로 결제', disabled: disabled || !card.canPay, 'aria-describedby': card.canPay ? null : later,
    onclick: (e) => busy(e.currentTarget, st, () => payWithCard(body, st, payer, again)) });
  return [
    card.canPay && card.mode === 'test' ? h('p', { class: 'notice pay-test', text: CARD_TEST }) : null,
    payer?.el,
    st,
    payBtn,
    card.canPay ? null : h('p', { class: 'field-hint', id: later, lines: CARD_LATER }),
    bankBtn('계좌이체로 신청', 'btn block')];
}
async function paintPlan(box, pick = { plan: 'munchkin', months: 1, sub: false }) {
  let info;
  try { info = await billCall('info'); }
  catch (e) { box.replaceChildren(h('p', { class: 'status bad', text: e.message })); return; }
  if (!box.isConnected) return;
  BILL.info = info; BILL.at = Date.now();
  RENEW_TOP.who = S.session; paintRenewTop();   // 앨범 맨 위 7일 띠도 같은 값으로(켜고 끄면 바로)
  const again = (p = pick) => paintPlan(box, p);
  const now = Date.now(), ents = info.ents || {}, owns = info.owns || [], album = owns[0];
  const card = info.card || {};
  const kv = (k, ...v) => h('div', { class: 'kv-row' }, h('dt', { text: k }), h('dd', null, ...v));
  const copyBtn = (text, label) => h('button', { class: 'copy-chip', type: 'button', onclick: () => copyLine(text, label) }, '복사');
  const until = (k) => (ents[k] > now ? h('b', { text: `${endDay(ents[k])}까지` }) : h('span', { class: 'muted', text: '없음' }));
  const temp = Number(info.tempUntil) > now ? Number(info.tempUntil) : 0;   // 입금 확인 전 임시 이용권(고침 라운드 1 D) — 먼치킨 줄이 "입금 확인 중 · …까지 먼저 써요"(라운드 2)
  const parts = [];
  // 위 띠(변경-1123): 유료화 전(서버 시각으로 2027-01-01 0시 전)에만
  if ((Number(info.now) || now) < (Number(info.munchkinPaidFrom) || PAID_FROM)) parts.push(h('p', { class: 'notice plan-banner', text: PAY_BANNER }));
  // 그 아래 자동 갱신 결제 7일 안 띠
  const soonBand = renewSoonBand(info);
  if (soonBand) parts.push(soonBand);
  if (PLAN_NOTE?.sub) {
    // 결제하면서 자동 갱신을 켰으면(서버 sub 가 active) 결과 글 아래 다음 결제일도
    const n = PLAN_NOTE;
    PLAN_NOTE = null;
    parts.push(h('div', { class: 'notice', role: 'status', id: 'plan-note', tabindex: '-1' }, h('p', { lines: n.text }),
      n.sub.state === 'active' && n.sub.nextAt ? h('p', null, h('b', { text: `정기결제 켜짐 · 다음 결제 ${monthDay(n.sub.nextAt)}` })) : null));
  }
  if (PLAN_NOTE) {
    const n = PLAN_NOTE;
    PLAN_NOTE = null;
    parts.push(h('p', { class: 'notice' + (n.bad ? ' bad-notice' : ''), role: n.bad ? 'alert' : 'status', lines: n.text }));
    if (n.check) {
      const st0 = statusEl();
      parts.push(st0, h('button', { class: 'btn block', type: 'button', text: '결제 다시 확인', onclick: (e) => busy(e.currentTarget, st0, async () => { await finishCard(n.check); again(); }) }));
    }
  }
  // 먼치킨 엠베서더(2026-11-28 — 운영자가 고른 DJ): 이용권 대신 "엠베서더 · 모두 무료" 한 줄
  parts.push(h('dl', { class: 'kv' }, info.ambassador ? kv('이용권', h('b', { text: AMB_LINE }))
    : [kv('먼치킨', temp ? h('b', { text: tempRow(temp) }) : until('munchkin')), kv('추억앨범', until('album'))]));
  // 이용 기간 바로 아래 "자동 갱신" 칸(켜는 곳·끄는 곳이 같은 화면·같은 깊이)
  const subBox = subArea(info, again);
  if (subBox) parts.push(subBox);
  const bank = info.bank;

  // 진행 중인 신청(계좌이체: 입금 안내 · 카드: 결제를 아직 마치지 않음) — 자동 갱신 회차 신청(o.sub)은 서버만 다루니 빼고(다시 결제·취소할 수 없음)
  for (const o of info.orders.filter((x) => x.state === 'pending' && !x.sub)) {
    const st = statusEl();
    const head = [h('p', { class: 'plan-order-title', text: `${PLAN_NAME[o.plan] || o.plan} · ${planPeriod(o)}${o.pay === 'card' ? ' · 카드' : ''}` }), h('p', { class: 'plan-amount', text: wonText(o.amount) })];
    const cancelBtn = (warn) => h('button', { class: 'btn', type: 'button', text: '신청 취소', onclick: (e) => busy(e.currentTarget, st, async () => {
      if (!confirm(warn)) return;
      const r = await billCall('cancel', { id: o.id });
      if (r.finished) { PLAN_NOTE = { text: r.message || '결제가 이미 끝나 있어서 취소하지 않았어요.' }; toast('결제가 이미 끝나 있었어요'); }
      else toast('신청을 취소했어요');
      again();
    }) });
    if (o.pay === 'card') {
      // [다시 결제]는 처음 신청과 같은 내용으로(서버가 같은 신청을 다시 줌) — 새 추억앨범 신청이면 주소 이름·앨범 이름도(먼치킨홈 cardBodyOf 와 같게)
      const body = { plan: o.plan, ...(o.months ? { months: o.months } : {}), ...(o.album ? { album: o.album } : {}),
        ...(o.newAlbum ? { newAlbum: { label: o.newAlbum.label, name: o.newAlbum.name } } : {}) };
      const payer = card.canPay ? payerBox('o-' + o.id, st) : null;
      parts.push(h('section', { class: 'plan-order' }, ...head,
        h('p', { class: 'notice', lines: card.canPay ? `${CARD_WAIT} 다시 결제하거나 신청을 취소할 수 있어요.` : `${CARD_WAIT} 신청을 취소할 수 있어요.` }),
        card.canPay && card.mode === 'test' ? h('p', { class: 'notice pay-test', text: CARD_TEST }) : null,
        payer?.el, st,
        h('div', { class: 'plan-btns' }, cancelBtn('이 카드 신청을 취소할까요?'),
          card.canPay ? h('button', { class: 'btn primary', type: 'button', text: '다시 결제', onclick: (e) => busy(e.currentTarget, st, () => payWithCard(body, st, payer, again)) }) : null)));
      continue;
    }
    const rc = o.sent ? null : receiptBox('o-' + o.id);
    parts.push(h('section', { class: 'plan-order' }, ...head,
      bank ? h('dl', { class: 'kv' },
        kv('은행', bank.bank),
        kv('계좌', h('span', { class: 'mono', text: bank.number }), copyBtn(bank.number.replace(/[^0-9]/g, ''), '계좌번호')),
        kv('예금주', bank.holder),
        kv('입금자명', h('b', { class: 'mono', text: o.payer }), copyBtn(o.payer, '입금자명'))) : null,
      o.sent ? h('p', { class: 'notice', lines: `입금했다고 알렸어요. ${WAIT_NOTE}${temp && MUNCHKIN_IN.includes(o.plan) ? ' ' + tempText(temp) : ''}` })
        : h('p', { class: 'field-hint', lines: '이체할 때 받는 분에게 보이는 이름(입금자명)을 위 글자 그대로 적어 주세요. 이체한 뒤 "입금했어요"를 눌러 주세요.' }),
      rc?.el,
      st,
      h('div', { class: 'plan-btns' },
        cancelBtn('이 신청을 취소할까요? 이미 이체했다면 취소하지 말고 "입금했어요"를 눌러 주세요.'),
        !o.sent ? h('button', { class: 'btn primary', type: 'button', text: '입금했어요', onclick: (e) => busy(e.currentTarget, st, async () => {
          // 현금영수증(선택): 펼쳐서 번호를 적었으면 함께 보낸다 — 번호가 틀리면(400) 서버 글을 그 칸 아래에
          const receipt = rc.read();
          try { await billCall('sent', { id: o.id, ...(receipt ? { receipt } : {}) }); }
          catch (err) { if (receipt && err.status === 400) { rc.bad(err.message); return; } throw err; }
          delete RECEIPT['o-' + o.id];
          toast(receipt ? '운영자에게 알렸어요. 현금영수증도 신청했어요' : '운영자에게 알렸어요'); again();
        }) }) : null)));
  }

  if (info.ambassador) parts.push(h('p', { class: 'notice', lines: AMB_NOTE }));
  else if (!info.open) parts.push(h('p', { class: 'notice', lines: '이용권 신청을 준비하고 있어요. 조금 뒤에 다시 와 주세요.' }));
  else {
    // 쓰는 중에 다른 것 더하기(끝나는 날을 맞춰서, 남은 날만큼)
    for (const [key, q] of Object.entries(info.addons || {})) {
      const needAlbum = key === 'add-album' && !album;
      const have = key === 'add-album' ? '먼치킨' : '추억앨범', add = key === 'add-album' ? '추억앨범' : '먼치킨';
      parts.push(h('section', { class: 'plan-add' },
        h('p', { class: 'plan-order-title', text: `${add} 더하기` }),
        h('p', { class: 'small', text: `쓰고 있는 ${have}이 끝나는 ${endDay(q.until)}까지 ${add}도 함께 써요(${q.days}일).` }),
        h('p', { class: 'small muted', text: `${add} ${q.yearly ? '1년 값 ÷ 12' : '한 달 값'} = 한 달 ${wonText(q.perMonth)} 기준으로 남은 날만큼` }),
        h('p', { class: 'plan-amount', text: wonText(q.amount) }),
        needAlbum ? h('p', { class: 'field-hint', lines: '추억앨범은 앨범을 연결한 DJ 계정만 신청할 수 있어요. 내 정보 › "DJ 계정으로 이 앨범 관리하기"를 먼저 해 주세요.' }) : null,
        ...payArea('add-' + key, { plan: key, album }, { info, again, disabled: needAlbum })));
    }
    // 새 이용권 고르기
    const price = (plan, m) => (m === 12 ? info.year[plan] : info.prices[plan] * m);
    const needs = (plan) => plan !== 'munchkin';
    const usable = (plan) => info.prices[plan] > 0 && (!needs(plan) || album);
    if (!usable(pick.plan)) pick = { ...pick, plan: ['munchkin', 'bundle', 'album'].find(usable) || pick.plan };
    const seg = (items, cur, on) => h('div', { class: 'seg plan-seg', role: 'group' }, items.map(([v, label, ok = true]) =>
      h('button', { type: 'button', class: v === cur ? 'on' : '', 'aria-pressed': String(v === cur), disabled: !ok, onclick: () => on(v) }, label)));
    if (pick.months !== 1) pick = { ...pick, sub: false };
    const amount = price(pick.plan, pick.months);
    const full = info.prices[pick.plan] * 12;
    // 결제 방법 세 갈래(2026-12-11 KG 카드 심사 — 먼치킨.com 과 같은 이름): 고른 것은 pick.months·pick.sub
    const way = pick.months === 12 ? 'year' : pick.sub ? 'sub' : 'once';
    const ways = seg(WAYS.map(([v, name, how]) => [v, [h('span', { class: 'way-name', text: name }), ' ', h('span', { class: 'way-how', text: how })]]), way,
      (v) => { if (v !== way) SUB.agree = false; again({ ...pick, months: v === 'year' ? 12 : 1, sub: v === 'sub' }); });   // 결제 방법을 바꾸면 (필수) 동의 체크는 꺼짐(2026-12-11 검토)
    ways.classList.add('ways');
    ways.setAttribute('aria-label', '결제 방법');
    const subWay = way === 'sub' && SUB_PLANS.includes(pick.plan);
    const body = { plan: pick.plan, months: pick.months, album };
    parts.push(h('section', { class: 'plan-pick' },
      h('p', { class: 'plan-order-title', text: '이용권 신청' }),
      seg([['munchkin', 'PLUS 먼치킨 봇', usable('munchkin')], ['album', 'PLUS 추억앨범', usable('album')], ['bundle', 'PRO', usable('bundle')]], pick.plan, (v) => again({ ...pick, plan: v })),
      ways,
      h('p', { class: 'field-hint way-note', lines: WAY_NOTE[way] }),
      pick.plan === 'bundle' ? h('p', { class: 'field-hint', text: '먼치킨 PRO는 먼치킨 봇 + 추억앨범 + 휴대폰 먼치킨이에요.' }) : null,
      h('p', { class: 'plan-amount' }, wonText(amount), subWay ? h('span', { class: 'plan-amount-how', text: ' · 매월 자동결제 (첫 달은 오늘 결제)' }) : null),
      pick.months === 12 && full > amount ? h('p', { class: 'small ok', text: `한 달씩보다 ${wonText(full - amount)} 아껴요 (한 달 ${wonText(Math.round(amount / 12))}꼴)` }) : null,
      !album ? h('p', { class: 'field-hint', text: '추억앨범 이용권은 앨범을 연결한 DJ 계정만 신청할 수 있어요.' }) : null,
      h('p', { class: 'small muted', lines: '쓰고 있는 기간이 남아 있으면 그 끝에 이어서 늘어나요. 한 달은 달력대로 세요. 1월 10일부터면 2월 9일까지예요.' }),
      ...(subWay ? subPayArea('pick', body, { info, disabled: !usable(pick.plan), amount, pick })
        : payArea('pick', body, { info, again, disabled: !usable(pick.plan) }))));
  }
  parts.push(h('p', { class: 'notice', lines: `계좌이체로 신청했다면 이체한 뒤 "입금했어요"를 눌러 주세요. ${WAIT_NOTE}` }));
  const done = info.orders.filter((o) => o.state !== 'pending').slice(0, 6);
  if (done.length) parts.push(h('section', { class: 'plan-done' }, h('p', { class: 'plan-order-title', text: '지난 신청' }),
    done.map((o) => h('div', { class: 'plan-done-row' },
      // 자동 갱신 회차 신청이면 끝에 "· 🔁 자동 결제"(🔁 는 화면 읽기에서 숨김)
      o.sub ? h('span', null, `${PLAN_NAME[o.plan] || o.plan} ${planPeriod(o)} · ${wonText(o.amount)}${o.pay === 'card' ? ' · 카드' : ''} · `, h('span', { 'aria-hidden': 'true', text: '🔁' }), ' 정기결제')
        : o.pay === 'gift' ? h('span', { text: `${PLAN_NAME[o.plan] || o.plan} ${planPeriod(o)} · 🎁 선물` })   // 운영자 이용권 선물(고침 라운드 1 — 돈 없음)
        : h('span', { text: `${PLAN_NAME[o.plan] || o.plan} ${planPeriod(o)} · ${wonText(o.amount)}${o.pay === 'card' ? ' · 카드' : ''}` }),
      h('span', { class: o.state === 'paid' ? 'ok' : 'muted', text: (o.pay === 'gift' ? '받았어요' : o.pay === 'card' && o.state === 'paid' ? '결제했어요' : PLAN_STATE[o.state] || o.state)
        + (o.pay === 'card' && o.payAt && o.state !== 'paid' && o.state !== 'test' ? ' (결제한 돈은 돌려 드려요)' : '')   // 취소한 뒤 결제가 들어옴 — 서버가 운영자에게 알림
        + (o.state === 'rejected' && o.note ? ` (${o.note})` : '') })))));
  box.replaceChildren(...parts);
  // 자동 갱신 일이 끝나 다시 그렸으면 그 자리로 초점(결과 글 · 자동 갱신 칸 제목 · 결제 단추 · 체크 상자)
  const f = SUB.focus;
  SUB.focus = '';
  if (f) setTimeout(() => {
    const el = (f === 'note' && box.querySelector('#plan-note')) || (f === 'check' && box.querySelector('#sub-agree-pick')) || (f === 'pay' && box.querySelector('.plan-pick .btn.primary')) || box.querySelector('#sub-box-title');
    if (!el) return;
    el.scrollIntoView({ block: 'center' });
    el.focus({ preventScroll: true });
  }, 50);
}

// ---------- 회원 창(로그인·가입·닉네임·찾기·내 정보) — 한 창 안에서 단계만 바꾼다 ----------
let acct = null;   // {d, box, step}
function openAccount(step, data = {}) {
  if (!S.members) return null;
  if (!acct) {
    const box = h('div', { class: 'acct' });
    const d = sheet(box, { cls: 'small acct-sheet', label: '회원', sticky: true, onClose: () => { if (acct?.d === d) acct = null; } });
    acct = { d, box, step: '' };
  }
  showStep(step, data);
  return acct;
}
function closeAccount() { acct?.d.dismiss(); }
function showStep(step, data = {}) {
  if (!acct) return void openAccount(step, data);
  const v = (STEPS[step] || STEPS.login)(data || {});
  acct.step = v.name || step;
  const head = h('div', { class: 'sheet-head' },
    v.back ? h('button', { class: 'icon-btn sheet-back', type: 'button', 'aria-label': '뒤로', onclick: () => showStep(v.back, v.backData || {}) }, icon('left')) : null,
    h('h2', { text: v.title }),
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': '닫기', onclick: () => closeAccount() }, icon('close')));
  const body = h('div', { class: 'sheet-body stack acct-body' }, v.body);
  acct.box.replaceChildren(head, body);
  acct.d.setAttribute('aria-label', v.title);
  if (v.focus && !matchMedia('(pointer: coarse)').matches) setTimeout(() => v.focus.focus(), 30);
  v.after?.();
}
const statusEl = () => h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
function say(el, message, bad = false) { el.textContent = message || ''; el.classList.toggle('bad', !!bad); }
async function busy(btn, st, fn) {
  if (btn.dataset.busy) return;
  const had = document.activeElement === btn;   // 누른 단추에 초점이 있었나(꺼지는 동안 초점이 문서 처음으로 빠진다)
  btn.dataset.busy = '1'; btn.disabled = true; say(st, '');
  try { await fn(); } catch (e) { say(st, e.message, true); } finally {
    delete btn.dataset.busy; btn.disabled = false;
    // 화면이 그대로이고 초점이 아무 데도 없으면 그 단추로 돌려준다(키보드로 쓰는 분이 자리를 잃지 않게 — 2026-11-24, 먼치킨.com/album 과 같게)
    if (had && btn.isConnected && (!document.activeElement || document.activeElement === document.body)) btn.focus({ preventScroll: true });
  }
}
const linkBtn = (text, onclick) => h('button', { class: 'link-btn', type: 'button', text, onclick });
function field(id, label, input, hint) {
  if (hint) input.setAttribute('aria-describedby', id + '-hint');
  return [h('label', { for: id, text: label }), input, hint ? h('p', { class: 'field-hint', id: id + '-hint', lines: hint }) : null];
}
const pwInput = (id, auto) => h('input', { class: 'input', id, type: 'password', autocomplete: auto, maxlength: '64' });
function checkNewPassword(pw, pw2) {
  const n = [...pw.value].length;
  if (n < 8 || n > 64) { pw.focus(); return '비밀번호는 8~64자로 정해 주세요.'; }
  if (pw.value !== pw2.value) { pw2.focus(); return '비밀번호 두 칸이 서로 달라요.'; }
  return '';
}
// 가입 단계 표시(1 가입 → 2 본인인증 → 3 닉네임)
function joinSteps(at) {
  return h('ol', { class: 'join-steps', 'aria-label': `가입 ${at}단계 (모두 3단계)` }, ['가입', '본인인증', '닉네임'].map((t, i) =>
    h('li', { class: i + 1 === at ? 'on' : i + 1 < at ? 'done' : '' }, h('b', null, i + 1 < at ? icon('check') : String(i + 1)), h('span', { text: t }))));
}
// 카카오 로그인 단추(카카오 디자인 안내: 노란 #FEE500 · 검은 말풍선 · 글자 85% 검정 · 모서리 12px)
function kakaoSymbol() {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('viewBox', '0 0 18 18');
  el.setAttribute('aria-hidden', 'true');
  el.setAttribute('class', 'kakao-sym');
  el.innerHTML = '<path fill="#000" d="M9 1.6C4.58 1.6 1 4.4 1 7.86c0 2.21 1.47 4.16 3.69 5.27l-.94 3.45c-.08.3.26.55.52.38l4.12-2.72c.2.02.4.02.61.02 4.42 0 8-2.8 8-6.4S13.42 1.6 9 1.6z"/>';
  return el;
}
function kakaoButton(onclick = () => kakaoLogin()) {
  return h('button', { class: 'kakao-btn', type: 'button', onclick }, kakaoSymbol(), h('span', { text: '카카오 로그인' }));
}
// 카카오에서 돌아오면 같은 주소 #bjlogin=<표> (RETURN → handleReturn).
//  age14: 가입 화면에서 "만 14세 이상이에요"에 체크함(a=1) — 서버는 처음 카카오로 가입할 때만 본다(없으면 #bjlogin-error=age14)
function kakaoLogin(age14 = false) {
  location.href = API + 'kakao-start?' + new URLSearchParams({ apikey: KEY, h: location.host, r: location.pathname + location.search, ...(age14 ? { a: '1' } : {}) });
}
// 가입할 때 "만 14세 이상이에요" 체크 칸(아이디 가입·카카오 첫 가입 둘 다 — 서버도 다시 본다)
function ageBox(id) {
  const box = h('input', { type: 'checkbox', id });
  const wrap = h('div', { class: 'agree' }, h('div', { class: 'agree-row' },
    h('label', { class: 'check', for: id }, box, h('span', null, h('em', { text: '(필수)' }), ' 만 14세 이상이에요'))));
  return { box, wrap };
}
function afterLogin(message) {
  toast(message);
  // 휴대폰 카드 등록에서 돌아왔는데 로그인 전이었으면 이어서 마친다(이 페이지 안에서 로그인했을 때만 — 빌링키는 메모리에만 있으니까)
  if (SUB.wait) { const p = SUB.wait; SUB.wait = null; subBack(p); return; }
  loginNext();
  letterAfterLogin();
}
// 로그인 뒤 할 일: 본인인증 전이면 먼저 본인인증(인증 없이 가입했던 회원도 이번 로그인 때 한 번 — 닉네임이 있으면 가입 단계 표시 없이) → 닉네임
function loginNext() {
  if (S.me && !S.me.verified) { verifyAsked(); openAccount('verify', { join: !S.me.nickname }); }
  else if (S.me && !S.me.nickname) openAccount('nickname', { join: true });
  else { closeAccount(); afterJoin(); }
}
// 이미 로그인해 있는데 본인인증 전인 회원(11/18~12/18 사이 가입): 이 브라우저에서 한 번만 본인인증 창을 띄운다(계정마다)
const verifyAskedKey = () => 'bj_verify_asked:' + (S.me?.id || '');
function verifyAsked() { if (S.me) ls.set(verifyAskedKey(), '1'); }
function askVerifyOnce() {
  if (!S.members || !S.me || S.me.verified || S.banned || acct || ls.get(verifyAskedKey()) === '1') return;
  verifyAsked();
  openAccount('verify', {});
}

// 포트원 본인인증 SDK — 결제와 같은 loadPortOne(누를 때만 불러온다 · 본인인증 단계를 열면 미리 받아 둔다)
// mode: 'join'(내 계정 본인인증) · 'find'(아이디·비밀번호 찾기). PC 는 끝난 본인인증 번호를 돌려주고,
//  휴대폰은 본인인증 창으로 넘어갔다가 ?bjverify=1 로 돌아온다(이 함수는 끝나지 않는다).
async function portoneVerify(mode) {
  const cfg = S.members?.verify;
  if (!cfg) throw Error('본인인증 준비 중이에요. 조금 뒤에 다시 해 주세요.');
  const sdk = loadPortOne().then((p) => {
    if (typeof p?.requestIdentityVerification !== 'function') throw Error('sdk');
    return p;
  }).catch(() => { throw Error('본인인증 창을 불러오지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요.'); });
  sdk.catch(() => {});
  const { id } = await memberCall(mode === 'find' ? 'find-start' : 'verify-start');
  const PortOne = await sdk;
  ss.set('bj_verify', JSON.stringify({ mode, id, back: location.search, at: Date.now() }));
  let res;
  try {
    res = await PortOne.requestIdentityVerification({
      storeId: cfg.storeId, identityVerificationId: id, channelKey: cfg.channelKey,
      redirectUrl: location.origin + location.pathname + '?bjverify=1',
      // KG이니시스 통합인증(실채널 2026-12-18): 고객 정보를 미리 채우지 않음(flgFixedUser 는 꼭 넣어야 함). 만 14세는 서버가 생년월일로 다시 본다.
      // 채널의 결제대행사 것만 쓰이고 나머지는 무시된다.
      bypass: { inicisUnified: { flgFixedUser: 'N' } }
    });
  } catch (e) {
    ss.del('bj_verify');
    throw Error(e?.message || '본인인증 창을 열지 못했어요. 다시 해 주세요.');
  }
  ss.del('bj_verify');
  if (!res) throw Error('본인인증 결과를 받지 못했어요. 다시 해 주세요.');
  if (res.code != null) throw Error(res.message || '본인인증을 마치지 못했어요. 다시 해 주세요.');
  return id;
}
// 가입·로그인을 다 마친 뒤: 서버에 로그인 맡겨 두기(예전 가입 창의 DJ 고르기 값이 남아 있으면 지운다 — 고르기는 2026-11-23 없앰)
function afterJoin() {
  ss.del('bj_join_role');
  ssoRemember();
}

const STEPS = {
  login(x) {
    if (S.me) return STEPS.me();
    const id = h('input', { class: 'input', id: 'm-id', name: 'username', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', maxlength: '20', value: x.loginId || '' });
    const pw = pwInput('m-pw', 'current-password');
    const st = statusEl();
    const go = h('button', { class: 'btn primary block', type: 'submit', text: '로그인' });
    const form = h('form', { class: 'stack', onsubmit: (e) => {
      e.preventDefault();
      const loginId = id.value.trim().toLowerCase();
      if (!loginId || !pw.value) { say(st, '아이디와 비밀번호를 넣어 주세요.', true); (loginId ? pw : id).focus(); return; }
      busy(go, st, async () => {
        const r = await memberCall('login', { loginId, password: pw.value });
        setSession(r.session, r.member);
        afterLogin('로그인했어요');
      });
    } }, field('m-id', '아이디', id), field('m-pw', '비밀번호', pw), st, go);
    return {
      title: '먼치킨 계정으로 로그인', focus: x.loginId ? pw : id,
      body: [
        // 먼치킨 계정 = 이 사이트·먼치킨.com/album·먼치킨 봇·먼치킨 송출이 함께 쓰는 계정(bj_members — 서버 bakje member, 프로그램은 account.cjs)
        h('p', { class: 'acct-lead', lines: '먼치킨.com·먼치킨 봇·먼치킨 송출과 같은 계정이에요. 로그인하면 모든 DJ 추억앨범에 댓글을 달 수 있어요.' }),
        h('button', { class: 'btn block sso-btn', type: 'button', onclick: () => ssoContinue() }, icon('check'), '다른 추억앨범에서 로그인했다면 → 그 계정으로 계속'),
        S.members.kakao ? [kakaoButton(), h('p', { class: 'or' }, h('span', { text: '또는' }))] : null,
        form,
        h('div', { class: 'acct-links' }, linkBtn('먼치킨 계정 만들기', () => showStep('signup')), h('span', { class: 'sep', 'aria-hidden': 'true' }), linkBtn('아이디·비밀번호 찾기', () => showStep('find')))
      ]
    };
  },

  signup(x) {
    if (S.me) return STEPS.me();
    // 만 14세 체크는 맨 위 한 칸 — 카카오 가입과 아이디 가입 둘 다 이것을 본다
    const age = ageBox('s-age14');
    const kst = statusEl();
    if (x.kakaoAge) say(kst, KAKAO_ERRORS.age14, true);
    age.box.addEventListener('change', () => { if (age.box.checked) say(kst, ''); });
    const kakaoJoin = () => {
      if (!age.box.checked) { say(kst, AGE14_NEED, true); age.box.focus(); return; }
      kakaoLogin(true);
    };
    const id = h('input', { class: 'input', id: 's-id', name: 'username', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', maxlength: '20' });
    id.addEventListener('input', (e) => { if (e.isComposing) return; const v = id.value.toLowerCase().replace(/[^a-z0-9_]/g, ''); if (v !== id.value) id.value = v; });
    const pw = pwInput('s-pw', 'new-password'), pw2 = pwInput('s-pw2', 'new-password');
    const all = h('input', { type: 'checkbox', id: 'agree-all' });
    const terms = h('input', { type: 'checkbox', id: 'agree-terms' });
    const privacy = h('input', { type: 'checkbox', id: 'agree-privacy' });
    all.addEventListener('change', () => { terms.checked = privacy.checked = all.checked; });
    for (const c of [terms, privacy]) c.addEventListener('change', () => { all.checked = terms.checked && privacy.checked; });
    const agreeRow = (box, forId, text, href) => h('div', { class: 'agree-row' },
      h('label', { class: 'check', for: forId }, box, h('span', null, h('em', { text: '(필수)' }), ' ' + text)),
      h('a', { class: 'agree-view', href, target: '_blank', rel: 'noopener', text: '보기', 'aria-label': text.replace(/에 동의해요$/, '') + ' 보기' }));
    // 청취자/DJ 고르기는 없앴다(2026-11-23 — DJ·리스너는 댓글 마크처럼 결제로만 정해진다). 내 앨범 잇기는 내 정보 › "DJ 계정으로 이 앨범 관리하기"
    const st = statusEl();
    const go = h('button', { class: 'btn primary block', type: 'submit', text: '가입하기' });
    const form = h('form', { class: 'stack', onsubmit: (e) => {
      e.preventDefault();
      const loginId = id.value.trim().toLowerCase();
      if (!LOGIN_ID_RE.test(loginId)) { say(st, '아이디는 영어 소문자·숫자·_ 로 4~20자예요.', true); id.focus(); return; }
      const bad = checkNewPassword(pw, pw2);
      if (bad) { say(st, bad, true); return; }
      if (!age.box.checked) { say(st, AGE14_NEED, true); age.box.focus(); return; }
      if (!terms.checked || !privacy.checked) { say(st, '이용약관과 개인정보 수집·이용에 동의해 주세요.', true); return; }
      busy(go, st, async () => {
        const r = await memberCall('signup', { loginId, password: pw.value, agree: true, age14: true });
        setSession(r.session, r.member);
        toast('가입했어요');
        verifyAsked();
        showStep('verify', { join: true });
      });
    } },
      field('s-id', '아이디', id, '영어 소문자·숫자·_ 로 4~20자'),
      field('s-pw', '비밀번호', pw, '8자 이상'),
      field('s-pw2', '비밀번호 확인', pw2),
      h('div', { class: 'agree' },
        h('label', { class: 'check agree-all', for: 'agree-all' }, all, h('span', { text: '모두 동의해요' })),
        agreeRow(terms, 'agree-terms', '이용약관에 동의해요', 'https://xn--s22bu18a0ub.com/terms.html'),
        agreeRow(privacy, 'agree-privacy', '개인정보 수집·이용에 동의해요', 'https://xn--s22bu18a0ub.com/privacy.html')),
      st, go);
    return {
      title: '먼치킨 계정 만들기', back: 'login', focus: x.kakaoAge ? age.box : id,
      body: [
        joinSteps(1),
        h('p', { class: 'acct-lead', lines: '먼치킨.com·먼치킨 봇·먼치킨 송출과 같은 계정이에요. 한 번 만들면 어디서나 이 계정으로 로그인해요.' }),
        age.wrap,
        S.members.kakao ? [kakaoButton(kakaoJoin), kst, h('p', { class: 'or' }, h('span', { text: '또는 아이디로 가입' }))] : kst,
        form
      ]
    };
  },

  nickname(x) {
    if (!S.me) return STEPS.login({});
    const had = S.me.nickname || '';
    const nk = h('input', { class: 'input', id: 'm-nick', maxlength: '12', value: had, autocomplete: 'nickname', spellcheck: 'false' });
    const st = statusEl();
    const go = h('button', { class: 'btn primary block', type: 'submit', text: had ? '바꾸기' : '정하기' });
    const form = h('form', { class: 'stack', onsubmit: (e) => {
      e.preventDefault();
      const v = nk.value.normalize('NFC').trim().replace(/\s+/g, ' ');
      const n = [...v].length;
      if (n < 2 || n > 12) { say(st, '닉네임은 2~12자로 정해 주세요.', true); nk.focus(); return; }
      busy(go, st, async () => {
        if (v !== had) {
          const r = await memberCall('nickname', { nickname: v });
          saveMe(r.member);
          memberChanged();
          toast(had ? '닉네임을 바꿨어요' : '닉네임을 정했어요');
        }
        if (x.from === 'me') showStep('me');
        else { closeAccount(); if (S.me?.verified) toast('이제 댓글을 달 수 있어요'); afterJoin(); }
      });
    } }, field('m-nick', '닉네임', nk, '한글·영문·숫자·_ 로 2~12자예요. 가운데 빈칸도 쓸 수 있어요.'), st, go);
    return {
      title: had ? '닉네임 바꾸기' : '닉네임 정하기', back: x.from === 'me' ? 'me' : null, focus: nk,
      body: [
        x.join ? joinSteps(3) : null,
        h('p', { class: 'acct-lead', text: '댓글에는 닉네임만 보여요.' }),
        form,
        !S.me.verified && x.from !== 'me' ? h('p', { class: 'field-hint center' }, '본인인증을 마치면 댓글을 달 수 있어요. ', linkBtn('본인인증하기', () => showStep('verify', { join: x.join }))) : null
      ]
    };
  },

  // 휴대폰 본인인증(가입 2단계 · 인증 없이 가입한 회원은 로그인 때 한 번)
  verify(x) {
    if (!S.me) return STEPS.login({});
    if (S.me.verified) return {
      title: '본인인증', back: x.from === 'me' ? 'me' : null,
      body: [h('p', { class: 'acct-lead' }, '이미 본인인증했어요.'), h('button', { class: 'btn primary block', type: 'button', text: '확인', onclick: () => (x.from === 'me' ? showStep('me') : closeAccount()) })]
    };
    const cfg = S.members.verify;
    const st = statusEl();
    const go = h('button', { class: 'btn primary block', type: 'button', text: '휴대폰 본인인증하기', disabled: !cfg });
    const conflict = h('div', { class: 'notice', hidden: true });
    const next = () => {
      if (x.from === 'me') { showStep('me'); return; }
      if (!S.me?.nickname) showStep('nickname', { join: x.join });
      else { closeAccount(); toast('이제 댓글을 달 수 있어요'); afterJoin(); }
    };
    const finish = async (id) => {
      say(st, '본인인증 결과를 확인하는 중…');
      try {
        const r = await memberCall('verify-done', { id });
        saveMe(r.member);
        memberChanged();
        toast('본인인증을 마쳤어요');
        next();
      } catch (e) {
        // 같은 사람이 이미 다른 계정으로 인증했다 → 그 계정을 알려 준다(아이디는 일부만)
        if (e.status === 409 && e.data?.hint) {
          const hint = e.data.hint;
          say(st, '');
          go.hidden = true;
          conflict.hidden = false;
          conflict.replaceChildren(...[
            h('strong', { text: e.data.error || '이미 본인인증한 계정이 있어요. 그 계정으로 로그인해 주세요.' }),
            hint.loginId ? h('p', null, '그 계정의 아이디: ', h('b', { text: hint.loginId })) : null,
            hint.kakao ? h('p', { text: '그 계정은 카카오로 가입했어요.' }) : null,
            h('button', { class: 'btn small primary', type: 'button', text: '로그아웃하고 그 계정으로 로그인', onclick: async () => { await logoutAll(); showStep('login', {}); } })
          ].filter(Boolean));
          return;
        }
        throw e;
      }
    };
    go.addEventListener('click', () => busy(go, st, async () => { await finish(await portoneVerify('join')); }));
    if (!cfg) say(st, '본인인증 준비 중이에요. 조금 뒤에 다시 해 주세요.');
    else if (x.error) say(st, x.error, true);
    return {
      title: '본인인증', back: x.from === 'me' ? 'me' : null,
      body: [
        x.join ? joinSteps(2) : null,
        h('p', { class: 'acct-lead strong', lines: VERIFY_TEXT }),
        h('ul', { class: 'acct-points' }, h('li', { text: '가입할 때 한 번만 하면 돼요.' }), h('li', { text: '한 사람은 계정을 하나만 만들 수 있어요.' })),
        conflict, st, go,
        x.from === 'me' ? null : h('div', { class: 'acct-links' }, linkBtn('나중에 할게요', () => { if (!S.me?.nickname) showStep('nickname', { join: x.join }); else { closeAccount(); afterJoin(); } }))
      ],
      after: () => {
        if (cfg) loadPortOne().catch(() => {});
        if (x.pendingId) busy(go, st, () => finish(x.pendingId));
      }
    };
  },

  // 아이디·비밀번호 찾기: 가입 때 한 휴대폰 본인인증을 다시 하면 아이디를 알려 주고 비밀번호를 새로 정한다
  find(x) {
    const cfg = S.members.verify;
    const st = statusEl();
    const go = h('button', { class: 'btn primary block', type: 'button', text: '휴대폰 본인인증하기', disabled: !cfg });
    const done = async (id) => {
      say(st, '본인인증 결과를 확인하는 중…');
      const r = await memberCall('find-done', { id });
      showStep('found', { account: r.account || {}, reset: typeof r.reset === 'string' ? r.reset : null });
    };
    go.addEventListener('click', () => busy(go, st, async () => { await done(await portoneVerify('find')); }));
    if (!cfg) say(st, '본인인증 준비 중이에요. 조금 뒤에 다시 해 주세요.');
    else if (x.error) say(st, x.error, true);
    return {
      title: '아이디·비밀번호 찾기', back: S.me ? null : 'login',
      body: [
        h('p', { class: 'acct-lead', text: '가입할 때 한 휴대폰 본인인증을 다시 하면 아이디를 알려 드리고, 비밀번호를 새로 정할 수 있어요.' }),
        st, go,
        h('p', { class: 'field-hint' }, '본인인증을 안 한 계정이면 운영자(', h('a', { href: 'mailto:likegorogoro@naver.com', text: 'likegorogoro@naver.com' }), ')에게 알려 주세요.'),
        S.members.kakao ? [h('p', { class: 'field-hint', text: '카카오로 가입했다면 카카오 로그인을 눌러 주세요.' }), kakaoButton()] : null,
        h('div', { class: 'acct-links' }, linkBtn('먼치킨 계정 만들기', () => showStep('signup')))
      ],
      after: () => {
        if (cfg) loadPortOne().catch(() => {});
        if (x.pendingId) busy(go, st, () => done(x.pendingId));
      }
    };
  },

  found(x) {
    const a = x.account || {};
    const parts = [];
    if (a.loginId) {
      parts.push(h('div', { class: 'found-id' }, h('span', { text: '내 아이디' }), h('strong', { text: a.loginId })));
      if (x.reset && !S.me) {
        const pw = pwInput('r-pw', 'new-password'), pw2 = pwInput('r-pw2', 'new-password');
        const st = statusEl();
        const go = h('button', { class: 'btn primary block', type: 'submit', text: '새 비밀번호로 로그인' });
        parts.push(h('form', { class: 'stack', onsubmit: (e) => {
          e.preventDefault();
          const bad = checkNewPassword(pw, pw2);
          if (bad) { say(st, bad, true); return; }
          busy(go, st, async () => {
            const r = await memberCall('reset', { reset: x.reset, password: pw.value });
            setSession(r.session, r.member);
            afterLogin('비밀번호를 바꾸고 로그인했어요');
          });
        } },
          h('p', { class: 'acct-lead', text: '비밀번호를 새로 정하면 바로 로그인돼요. 10분 안에 해 주세요.' }),
          // 비밀번호 관리 프로그램이 아이디를 함께 기억하게
          h('input', { type: 'text', class: 'hidden', autocomplete: 'username', value: a.loginId, tabindex: '-1', 'aria-hidden': 'true' }),
          field('r-pw', '새 비밀번호', pw, '8자 이상'), field('r-pw2', '새 비밀번호 확인', pw2), st, go));
        parts.push(h('div', { class: 'acct-links' }, linkBtn('지금 비밀번호로 로그인할게요', () => showStep('login', { loginId: a.loginId }))));
      } else parts.push(h('button', { class: 'btn primary block', type: 'button', text: '로그인하러 가기', onclick: () => showStep('login', { loginId: a.loginId }) }));
    }
    if (a.kakao) parts.push(h('p', { class: 'acct-lead', text: '카카오로 가입한 계정이에요. 카카오 로그인을 눌러 주세요.' }), S.members.kakao ? kakaoButton() : null);
    if (!a.loginId && !a.kakao) parts.push(h('p', { class: 'acct-lead', text: '계정을 찾지 못했어요.' }));
    return { title: '계정 찾기', back: 'login', body: parts };
  },

  me() {
    if (!S.me) return STEPS.login({});
    const m = S.me;
    const row = (k, ...v) => h('div', { class: 'kv-row' }, h('dt', { text: k }), h('dd', null, ...v));
    const todo = !m.verified ? h('button', { class: 'btn primary block', type: 'button', text: '본인인증하기', onclick: () => showStep('verify', { from: 'me' }) })
      : !m.nickname ? h('button', { class: 'btn primary block', type: 'button', text: '닉네임 정하기', onclick: () => showStep('nickname', { from: 'me' }) }) : null;
    const item = (label, fn, cls = '') => h('button', { type: 'button', class: cls, onclick: fn }, label);
    return {
      title: '내 정보',
      body: [
        S.banned ? h('p', { class: 'notice bad-notice', lines: '이용이 막힌 계정이에요. 댓글을 달 수 없어요.' }) : null,
        h('dl', { class: 'kv' },
          row('닉네임', m.nickname ? h('b', { text: m.nickname }) : h('span', { class: 'muted', text: '아직 안 정했어요' })),
          row('로그인', m.loginId ? `아이디 ${m.loginId}` : m.kakao ? '카카오' : '—'),
          row('본인인증', m.verified ? h('span', { class: 'ok' }, icon('check'), '했어요') : h('span', { class: 'bad', text: '아직 안 했어요' }))),
        !m.verified ? h('p', { class: 'field-hint', text: '본인인증과 닉네임이 있어야 댓글을 달 수 있어요.' })
          : !m.nickname ? h('p', { class: 'field-hint', text: '닉네임을 정하면 댓글을 달 수 있어요.' }) : null,
        todo,
        h('div', { class: 'menu acct-menu' },
          m.nickname ? item('닉네임 바꾸기', () => showStep('nickname', { from: 'me' })) : null,
          m.loginId ? item('비밀번호 바꾸기', () => showStep('password')) : null,
          item('이용권 (먼치킨 · 추억앨범)', () => showStep('plan')),
          !acctOwner() ? item('DJ 계정으로 이 앨범 관리하기', () => showStep('claim', { from: 'me' })) : null,
          item('로그아웃', async () => { await logoutAll(); closeAccount(); toast('모든 추억앨범에서 로그아웃했어요'); }),
          item('탈퇴하기', () => showStep('withdraw'), 'danger')),
        h('p', { class: 'acct-foot' },
          h('a', { href: 'https://xn--s22bu18a0ub.com/terms.html', target: '_blank', rel: 'noopener', text: '이용약관' }), ' · ',
          h('a', { href: 'https://xn--s22bu18a0ub.com/privacy.html', target: '_blank', rel: 'noopener', text: '개인정보처리방침' }))
      ]
    };
  },

  // 이용권(카드 결제 · 계좌이체): 먼치킨만 · 추억앨범만 · 둘 다 × 1개월·1년, 쓰는 중에 다른 것 더하기
  //  x.keep: 자동 갱신 일(카드 등록 창)에서 돌아와 다시 열 때 — 체크·동의 글·남은 글을 그대로(아니면 새로 열 때마다 기본 꺼짐) · x.pick: 고르던 이용권·기간
  //  x.wait: 카드를 확인하는 동안 보일 글(그동안은 이용권을 그리지 않음)
  plan(x) {
    if (!S.me) return STEPS.login({});
    if (!x.keep) subReset();
    if (x.wait) return { title: '이용권', body: [h('div', { class: 'stack plan-box' }, h('p', { class: 'status', role: 'status', 'aria-live': 'polite', text: x.wait }))] };
    const box = h('div', { class: 'stack plan-box' }, h('p', { class: 'muted', text: '불러오는 중이에요…' }));
    return { title: '이용권', back: 'me', body: [box], after: () => paintPlan(box, x.pick) };
  },

  // 정기결제만 켜기(이용권 › 정기결제 › [정기결제 켜기] — 설계안 3-2, 결제 없음): 이용권(그 제품 기간이 다 남은 것만) → 결제하는 분
  //  → 동의 글(서버 sub-quote 값) → (필수) 동의 체크(2026-12-11 KG 카드 심사 — 결제 칸과 같은 글) → [정기결제 켜기] → sub-start(start key)
  //  → 이 창을 닫고 KG 카드 등록 창 → sub-key → 이용권 창. 기간은 1개월만(12/9 KG 검수 — 서버 SUB_MONTHS)
  'renew-on'(x) {
    if (!S.me) return STEPS.login({});
    const info = BILL.info;
    const plans = info ? renewChoices(info) : [];
    if (!info || !subCanPay(info) || !plans.length) return { title: '정기결제 켜기', back: 'plan', body: [h('p', { class: 'acct-lead', lines: !info || !subCanPay(info) ? SUB_CLOSED : '지금 쓰는 이용권이 없어요. 결제하면서 켜 주세요.' })] };
    const plan = plans.includes(x.plan) ? x.plan : plans[0];
    const months = 1;   // 정기결제는 1개월만(12/9 KG 검수 — 서버 SUB_MONTHS)
    const album = plan !== 'munchkin' ? (info.owns || [])[0] : null;
    const qBody = { plan, months, ...(album ? { album } : {}), start: 'key' };
    const qKey = JSON.stringify(qBody);
    const st = statusEl();
    const payer = payerBox('r', st, true);
    const terms = h('div', { class: 'sub-terms', id: 'renew-terms', 'aria-live': 'polite' });
    if (!x.seg) { SUB.agree = false; SUB.agreeKey = ''; }   // 창을 새로 열면 동의 체크는 꺼짐
    const agree = subAgreeBox('sub-agree-r', 'renew-terms', qKey);
    const btn = h('button', { class: 'btn primary block', type: 'submit', text: '정기결제 켜기', disabled: true, 'aria-describedby': 'renew-terms' });
    const draw = () => { const q = SUB.q[qKey]; terms.replaceChildren(subQuoteView(q)); if (!btn.dataset.busy) btn.disabled = !q?.amount || !SUB.agree; };
    agree.box.addEventListener('change', () => { SUB.agree = agree.box.checked; say(st, ''); draw(); });
    const again = (patch, seg) => showStep('renew-on', { plan, months, ...patch, seg });
    const seg = (label, items, cur, on) => h('div', { class: 'seg plan-seg', role: 'group', 'aria-label': label }, items.map(([v, text]) =>
      h('button', { type: 'button', class: v === cur ? 'on' : '', 'aria-pressed': String(v === cur), onclick: () => on(v) }, text)));
    const segs = [
      seg('이용권 종류', plans.map((k) => [k, { munchkin: 'PLUS 먼치킨 봇', album: 'PLUS 추억앨범', bundle: 'PRO' }[k]]), plan, (v) => again({ plan: v }, '이용권 종류'))];
    const form = h('form', { class: 'stack', noValidate: true, onsubmit: (e) => {
      e.preventDefault();
      busy(btn, st, async () => {
        if (!SUB.q[qKey]?.amount) return;
        if (!SUB.agree) { agree.box.focus(); throw Error('정기결제에 동의해 주세요.'); }
        const customer = payer.read();
        if (!customer) return;
        const sdk = loadPortOne();
        sdk.catch(() => {});
        SUB.note = null;
        const r = await billCall('sub-start', { ...qBody, agree: true, agreeVer: SUB_AGREE_VER, returnUrl: payReturnUrl() });
        await subKeyFlow(sdk, r.sub.id, r.issue, customer, 'key');
      });
    } }, info.card?.mode === 'test' ? h('p', { class: 'notice pay-test', text: CARD_TEST }) : null, payer.el, h('div', { class: 'agree sub-agree-box' }, terms, agree.el), st, btn);
    return {
      title: '정기결제 켜기', back: 'plan',
      focus: x.seg ? null : segs[0].querySelector('[aria-pressed="true"]'),
      body: [h('p', { class: 'acct-lead', text: '지금 쓰는 이용권이 끝나기 전에 카드로 1개월씩 매월 자동결제해요.' }), h('section', { class: 'plan-sub' }, segs, form)],
      after: () => {
        SUB.draw = draw;
        if (!SUB.q[qKey] && !subQuoting.has(qKey)) loadQuote(qKey, qBody);
        draw();
        if (x.seg) acct?.box.querySelector(`[aria-label="${x.seg}"] [aria-pressed="true"]`)?.focus();
      }
    };
  },

  // 카드 바꾸기(이용권 › 자동 갱신 › [카드 바꾸기] — 설계안 3-5): 결제하는 분 → [새 카드 등록하기] → sub-card → 이 창을 닫고 KG 카드 등록 창 → sub-key(바꾸기)
  //  실패 중이면 서버가 새 카드로 바로 한 번 결제한다 — 그 금액(서버 charge)을 미리 보인다
  'renew-card'(x) {
    if (!S.me) return STEPS.login({});
    const s = subNow(BILL.info);
    if (!s || s.id !== x.id) return { title: '카드 바꾸기', back: 'plan', body: [h('p', { class: 'acct-lead', text: '켜져 있는 정기결제가 없어요.' })] };
    const st = statusEl();
    const payer = payerBox('c', st, true);
    const btn = h('button', { class: 'btn primary block', type: 'submit', text: '새 카드 등록하기' });
    const form = h('form', { class: 'stack', noValidate: true, onsubmit: (e) => {
      e.preventDefault();
      busy(btn, st, async () => {
        const customer = payer.read();
        if (!customer) return;
        const sdk = loadPortOne();
        sdk.catch(() => {});
        SUB.note = null;
        const r = await billCall('sub-card', { id: s.id, returnUrl: payReturnUrl() });
        await subKeyFlow(sdk, s.id, r.issue, customer, 'card');
      });
    } }, payer.el, st, btn);
    return {
      title: '카드 바꾸기', back: 'plan', focus: payer.el.querySelector('input'),
      body: [
        h('p', { class: 'acct-lead', text: '새 카드를 등록하면 다음 자동 결제부터 그 카드로 해요.' }),
        h('section', { class: 'plan-sub' },
          s.state === 'failing' ? h('p', { class: 'notice', text: `자동 결제가 안 된 상태라 새 카드를 등록하면 바로 ${wonText(s.charge)}을 결제해요.` }) : null,
          BILL.info?.card?.mode === 'test' ? h('p', { class: 'notice pay-test', text: CARD_TEST }) : null,
          form)]
    };
  },

  // DJ 계정: 앨범 등록 코드로 이 앨범을 내 계정에 잇는다(주인 기기 대신 — 어느 기기에서든 로그인만 하면 관리)
  claim(x) {
    if (!S.me) return STEPS.login({});
    const code = h('input', { class: 'input', id: 'c-code', maxlength: '9', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'ABCD-2345' });
    const st = statusEl();
    const go = h('button', { class: 'btn primary block', type: 'submit', text: '이 앨범 연결하기' });
    const done = () => { ss.del('bj_join_role'); closeAccount(); ssoRemember(); };
    const form = h('form', { class: 'stack', onsubmit: (e) => {
      e.preventDefault();
      if (!S.me.verified) { showStep('verify', { from: 'me' }); return; }
      if (code.value.replace(/[^A-Za-z0-9]/g, '').length !== 8) { say(st, '등록 코드 8자리를 넣어 주세요.', true); code.focus(); return; }
      busy(go, st, async () => {
        const r = await memberCall('album-claim', { album: ALBUM, code: code.value });
        if (r.member) saveMe(r.member);
        setOwns(r.owns);
        memberChanged();
        toast('이제 이 계정으로 앨범을 관리할 수 있어요');
        done();
      });
    } }, field('c-code', '앨범 등록 코드', code, '운영자에게 받은 8자리'), st, go);
    return {
      title: 'DJ 앨범 연결', back: x.from === 'me' ? 'me' : undefined, focus: code,
      body: [
        h('p', { class: 'acct-lead', lines: `${siteName()}을(를) 이 계정으로 관리해요. 연결하면 어느 기기에서든 로그인만 하면 글을 올리고 고칠 수 있어요.` }),
        h('p', { class: 'field-hint', lines: '앨범 등록 코드는 먼치킨 이용권을 결제하면 운영자가 드려요. 본인인증을 한 계정만 연결할 수 있어요.' }),
        form,
        x.join ? h('div', { class: 'acct-links' }, linkBtn('나중에 할게요', done)) : null
      ]
    };
  },

  password() {
    if (!S.me?.loginId) return STEPS.me();
    const old = pwInput('p-old', 'current-password'), pw = pwInput('p-new', 'new-password'), pw2 = pwInput('p-new2', 'new-password');
    const st = statusEl();
    const go = h('button', { class: 'btn primary block', type: 'submit', text: '바꾸기' });
    const form = h('form', { class: 'stack', onsubmit: (e) => {
      e.preventDefault();
      if (!old.value) { say(st, '지금 비밀번호를 넣어 주세요.', true); old.focus(); return; }
      const bad = checkNewPassword(pw, pw2);
      if (bad) { say(st, bad, true); return; }
      busy(go, st, async () => {
        await memberCall('password', { old: old.value, password: pw.value });
        toast('비밀번호를 바꿨어요');
        showStep('me');
      });
    } },
      h('input', { type: 'text', class: 'hidden', autocomplete: 'username', value: S.me.loginId, tabindex: '-1', 'aria-hidden': 'true' }),
      field('p-old', '지금 비밀번호', old), field('p-new', '새 비밀번호', pw, '8자 이상'), field('p-new2', '새 비밀번호 확인', pw2),
      h('p', { class: 'field-hint', text: '바꾸면 다른 기기에서는 다시 로그인해야 해요.' }), st, go);
    return { title: '비밀번호 바꾸기', back: 'me', focus: old, body: [form] };
  },

  withdraw() {
    if (!S.me) return STEPS.login({});
    const m = S.me;
    const pw = m.loginId ? pwInput('w-pw', 'current-password') : null;
    const st = statusEl();
    const go = h('button', { class: 'btn danger-fill block', type: 'button', text: '탈퇴하기' });
    go.addEventListener('click', async () => {
      if (pw && !pw.value) { say(st, '비밀번호를 넣어 주세요.', true); pw.focus(); return; }
      if (!await confirmBox('정말 탈퇴할까요? 계정과 내가 단 댓글이 모두 지워지고 되돌릴 수 없어요.', '탈퇴하기', true)) return;
      busy(go, st, async () => {
        await memberCall('withdraw', pw ? { password: pw.value } : {});
        dropSession();
        closeAccount();
        toast('탈퇴했어요');
      });
    });
    return {
      title: '탈퇴하기', back: 'me', focus: pw,
      body: [
        h('div', { class: 'notice' },
          h('strong', { text: '탈퇴하면' }),
          h('ul', null, h('li', { text: '계정과 내가 단 댓글이 모두 지워져요.' }), h('li', { text: '되돌릴 수 없어요.' }))),
        pw ? field('w-pw', '비밀번호', pw) : h('p', { class: 'field-hint', text: '카카오로 가입한 계정은 비밀번호 없이 탈퇴해요.' }),
        st, go
      ]
    };
  }
};

// ---------- 댓글(큰 화면) ----------
const CM = new Map();       // 글 번호 → {list, off, me:{can, why}} 또는 {err}
const cmSeq = new Map();    // 늦게 온 옛 답이 새 답을 덮지 않게
const drafts = new Map();   // 쓰던 댓글(다시 그려도 남게)
function ago(t) {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return '방금';
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}일 전`;
  const sameYear = dayOf(t).slice(0, 4) === dayOf(Date.now()).slice(0, 4);
  return new Intl.DateTimeFormat('ko-KR', { timeZone: KST, ...(sameYear ? {} : { year: 'numeric' }), month: 'long', day: 'numeric' }).format(new Date(t));
}
const fullTime = (t) => new Intl.DateTimeFormat('ko-KR', { timeZone: KST, year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(t));
async function loadComments(id) {
  if (!S.members || !id) return;
  const seq = (cmSeq.get(id) || 0) + 1;
  cmSeq.set(id, seq);
  let next;
  const who = S.session;
  try {
    const r = await call(SOCIAL + 'comments', { query: { post: id }, session: true });
    next = {
      list: Array.isArray(r.comments) ? r.comments.filter((c) => c && typeof c.id === 'string') : [],
      off: r.off === true,
      me: r.me && typeof r.me === 'object' ? r.me : { can: false, why: 'login' }
    };
  } catch (e) {
    if (cmSeq.get(id) !== seq) return;
    if (e.status === 401) expireSession(e.sent);
    if (!CM.get(id) || CM.get(id).err) CM.set(id, { list: [], err: e.status === 404 ? '댓글을 불러오지 못했어요.' : e.message });
    paintComments(id);
    return;
  }
  if (cmSeq.get(id) !== seq) return;
  CM.set(id, next);
  if (next.me.why === 'login') expireSession(who);   // 서버에서는 로그인이 이미 끝났다
  const p = findPost(id);
  if (p && (Number(p.cc) || 0) !== next.list.length) { p.cc = next.list.length; render(); }
  paintComments(id);
}
function paintComments(id, root = viewer) {
  if (!root) return;
  const st = CM.get(id);
  const box = root.querySelector(`[data-comments="${id}"]`);
  if (box) box.replaceChildren(...commentsContent(id, st));
  const comp = root.querySelector(`[data-compose="${id}"]`);
  if (!comp) return;
  const state = composerState(st);
  if (state === 'can' && comp.dataset.state === 'can' && comp.querySelector('textarea')) return;   // 쓰던 칸은 그대로
  comp.dataset.state = state;
  comp.replaceChildren(...composerContent(id, st));
}
function commentsContent(id, st) {
  const n = st?.list?.length || 0;
  const out = [h('h3', { class: 'cm-title' }, '댓글', n ? h('span', { text: num(n) }) : null)];
  if (!st) out.push(h('p', { class: 'cm-empty', text: '댓글을 불러오는 중…' }));
  else if (st.err) out.push(h('p', { class: 'cm-empty' }, st.err + ' ', h('button', { class: 'link-btn', type: 'button', text: '다시 불러오기', onclick: () => { CM.delete(id); paintComments(id); loadComments(id); } })));
  else if (!n) out.push(h('p', { class: 'cm-empty', lines: st.off ? '아직 댓글이 없어요.' : '아직 댓글이 없어요. 첫 댓글을 남겨 보세요.' }));
  else {
    // 답글(한 단계)은 그 댓글 아래에. 지워진 댓글에 남은 답글은 "지워진 댓글" 아래에.
    const ids = new Set(st.list.map((c) => c.id)), kids = new Map(), tops = [];
    for (const c of st.list) {
      if (!c.p) { tops.push(c); continue; }
      if (!kids.has(c.p)) kids.set(c.p, []);
      kids.get(c.p).push(c);
    }
    for (const [pid, list] of kids) if (!ids.has(pid)) tops.push({ id: pid, gone: true, at: list[0].at });
    tops.sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0));
    out.push(h('ul', { class: 'cm-list' }, tops.map((c) => commentItem(id, c, kids.get(c.id) || []))));
  }
  return out;
}
const replyTo = new Map();   // 글 → {id: 답글을 달 댓글, nick}
function roleMark(c) {
  const r = ROLE_ICON[c.r];
  return r ? h('span', { class: 'cm-role ' + r[2], title: r[1], 'aria-hidden': 'true' }, icon(r[0])) : null;
}
function commentItem(postId, c, replies = [], top = null) {
  const at = Number(c.at) || Date.now();
  const kids = replies.length ? h('ul', { class: 'cm-replies' }, replies.map((r) => commentItem(postId, r, [], c))) : null;
  if (c.gone) return h('li', { class: 'cm-item cm-gone', dataset: { cid: c.id } }, h('div', { class: 'cm-main' }, h('p', { class: 'cm-text muted', text: '지워진 댓글이에요.' }), kids));
  return h('li', { class: 'cm-item' + (c.mine ? ' mine' : '') + (top ? ' cm-reply' : ''), dataset: { cid: c.id } },
    h('div', { class: 'cm-row' },
      h('div', { class: 'cm-main' },
        h('p', { class: 'cm-head' },
          roleMark(c),
          h('b', { class: 'cm-nick', text: c.nick || '(알 수 없음)' }),
          c.r === 'owner' ? h('span', { class: 'cm-tag cm-tag-dj', text: 'DJ' })
            : c.r === 'dj' ? h('span', { class: 'cm-tag cm-tag-paid', text: 'DJ' })
            : c.r === 'fan' ? h('span', { class: 'cm-tag cm-tag-fan', text: '리스너' }) : null,
          c.mine ? h('span', { class: 'cm-tag', text: '내 댓글' }) : null,
          h('time', { class: 'cm-time', datetime: new Date(at).toISOString(), title: fullTime(at), text: ago(at) })),
        h('p', { class: 'cm-text', text: c.text || '' }),
        h('button', { class: 'cm-reply-btn', type: 'button', text: '답글 달기', onclick: () => startReply(postId, top || c, c) })),
      h('button', { class: 'icon-btn cm-more', type: 'button', 'aria-label': `${c.nick || ''} 댓글 메뉴`, onclick: () => commentMenu(postId, c) }, icon('more'))),
    kids);
}
// 답글 달기: 쓰기 칸 위에 "○○님에게 답글"을 보이고, 답글에 다는 답글이면 @닉네임을 먼저 넣는다
function startReply(postId, top, target) {
  const why = composerState(CM.get(postId));
  if (why !== 'can') { focusComposer(postId); return; }
  replyTo.set(postId, { id: top.id, nick: target.nick || '' });
  if (target !== top && target.nick) {
    const cur = drafts.get(postId) || '';
    if (!cur.startsWith('@' + target.nick)) drafts.set(postId, `@${target.nick} ${cur}`);
  }
  const comp = viewer?.querySelector(`[data-compose="${postId}"]`);
  if (comp) comp.dataset.state = '';
  paintComments(postId);
  focusComposer(postId);
}
function composerState(st) {
  if (!st) return 'loading';
  if (st.err) return 'error';
  if (st.me?.can) return 'can';
  return st.me?.why || (st.off ? 'off' : 'login');
}
// 맨 아래 쓰기 칸 — 쓸 수 없으면 왜 그런지와 할 일(로그인·본인인증·닉네임)
function composerContent(id, st) {
  const state = composerState(st);
  if (state === 'loading' || state === 'error') return [];
  if (state === 'can') return [commentForm(id)];
  const cta = (label, fn, ic) => h('button', { class: 'cm-cta', type: 'button', onclick: fn }, icon(ic), h('span', { text: label }));
  const note = (text, btn) => h('p', { class: 'cm-why' }, h('span', { text }), btn || null);
  if (state === 'login') return [cta('먼치킨 계정으로 로그인하고 댓글 달기', () => openAccount('login'), 'user')];
  if (state === 'verify') return [cta('본인인증하고 댓글 달기', () => openAccount('verify', {}), 'check')];
  if (state === 'nickname') return [note('닉네임을 정하면 댓글을 달 수 있어요', h('button', { class: 'btn small primary', type: 'button', text: '닉네임 정하기', onclick: () => openAccount('nickname', {}) }))];
  if (state === 'blocked') return [note('이 앨범에서는 댓글을 달 수 없어요')];
  if (state === 'off') return [note('댓글을 받지 않는 앨범이에요')];
  if (state === 'banned') return [note('이용이 막힌 계정이라 댓글을 달 수 없어요')];
  return [note('지금은 댓글을 달 수 없어요')];
}
function commentForm(id) {
  const ta = h('textarea', { class: 'cm-input', rows: '1', maxlength: '300', placeholder: '댓글 달기…', 'aria-label': '댓글 쓰기' });
  ta.value = drafts.get(id) || '';
  const send = h('button', { class: 'cm-send', type: 'submit', text: '게시' });
  const count = h('span', { class: 'cm-count', 'aria-live': 'polite' });
  const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, 128) + 'px'; };
  const sync = () => {
    send.disabled = !ta.value.trim() || ta.readOnly;
    const n = [...ta.value].length;
    count.textContent = n > 250 ? `${n}/300` : '';
  };
  ta.addEventListener('input', () => { drafts.set(id, ta.value); sync(); grow(); });
  const rt = replyTo.get(id);
  if (rt) ta.placeholder = `${rt.nick || ''}님에게 답글 달기…`;
  const form = h('form', { class: 'cm-form' + (rt ? ' replying' : ''), onsubmit: (e) => { e.preventDefault(); postComment(id, ta, sync, grow); } },
    rt ? h('p', { class: 'cm-replying' }, h('span', { text: `${rt.nick || ''}님에게 답글` }),
      h('button', { class: 'link-btn', type: 'button', text: '그만두기', onclick: () => {
        replyTo.delete(id);
        const comp = viewer?.querySelector(`[data-compose="${id}"]`);
        if (comp) comp.dataset.state = '';
        paintComments(id);
      } })) : null,
    ta, count, send);
  // PC: Ctrl(⌘)+Enter 로 바로 게시(Enter 는 줄바꿈 — 5줄까지)
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); form.requestSubmit(); } });
  sync();
  requestAnimationFrame(grow);
  return form;
}
async function postComment(id, ta, sync, grow) {
  const text = ta.value.replace(/\r\n?/g, '\n').trim();
  if (!text || ta.readOnly) return;
  ta.readOnly = true;
  sync();
  try {
    const parent = replyTo.get(id)?.id || null;
    let r;
    try { r = await call(SOCIAL + 'comment', { method: 'POST', body: { action: 'add', album: ALBUM, post: id, text, parent }, session: true }); }
    catch (e) { if (e.status === 401) expireSession(e.sent); throw e; }
    drafts.delete(id);
    replyTo.delete(id);
    ta.value = '';
    grow();
    const st = CM.get(id);
    if (st?.list && r.comment && !st.list.some((c) => c.id === r.comment.id)) st.list.push({ ...r.comment, mine: true });
    bumpCc(id, 1);
    const comp = viewer?.querySelector(`[data-compose="${id}"]`);
    if (comp && parent) comp.dataset.state = '';
    paintComments(id);
    viewer?.querySelector(`[data-cid="${r.comment?.id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  } catch (e) {
    toast(e.message, true);
    if (e.status === 403) loadComments(id);   // 차단·댓글 끔 등 — 쓰기 칸을 새로(쓰던 글은 drafts 에 남는다)
  } finally {
    ta.readOnly = false;
    sync();
  }
}
// 하트 줄의 말풍선: 쓸 수 있으면 쓰기 칸으로, 아니면 할 일(로그인·본인인증·닉네임) 창으로
function focusComposer(id) {
  const comp = viewer?.querySelector(`[data-compose="${id}"]`);
  const ta = comp?.querySelector('textarea');
  if (ta) { comp.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); ta.focus({ preventScroll: true }); return; }
  const why = composerState(CM.get(id));
  if (why === 'login' || (why === 'loading' && !S.me)) openAccount('login');
  else if (why === 'verify') openAccount('verify', {});
  else if (why === 'nickname') openAccount('nickname', {});
  else comp?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
function bumpCc(id, d) {
  const p = findPost(id);
  if (!p) return;
  p.cc = Math.max(0, (Number(p.cc) || 0) + d);
  render();
}
function dropComment(postId, cid) {
  const st = CM.get(postId);
  if (st?.list) st.list = st.list.filter((c) => c.id !== cid);
  bumpCc(postId, -1);
  paintComments(postId);
}
function commentMenu(postId, c) {
  const item = (label, ic, fn, danger = false) => h('button', { type: 'button', class: danger ? 'danger' : '', onclick: () => { d.dismiss(); fn(); } }, icon(ic), label);
  const items = [];
  if (c.mine) items.push(item('내 댓글 지우기', 'trash', () => deleteMyComment(postId, c), true));
  else items.push(item('신고하기', 'flag', () => reportComment(c)));
  if (S.owner && !c.mine) {
    items.push(item('댓글 지우기 (앨범 주인)', 'trash', () => ownerDeleteComment(postId, c), true));
    if (c.m) items.push(item('이 회원 차단하기', 'block', () => blockMember(c.m, c.nick), true));
  }
  items.push(h('button', { type: 'button', onclick: () => d.dismiss() }, '그만두기'));
  const d = sheet(h('div', { class: 'menu' }, h('p', { class: 'menu-title', text: `${c.nick || ''}님의 댓글` }), items), { cls: 'small', label: '댓글 메뉴' });
}
async function deleteMyComment(postId, c) {
  if (!await confirmBox('내 댓글을 지울까요?', '지우기', true)) return;
  try { await commentCall('delete', { id: c.id }); dropComment(postId, c.id); toast('댓글을 지웠어요'); }
  catch (e) { toast(e.message, true); }
}
async function ownerDeleteComment(postId, c) {
  if (!await confirmBox('이 댓글을 지울까요? 되돌릴 수 없어요.', '지우기', true)) return;
  try { await ownerCall('comment-delete', { id: c.id }); dropComment(postId, c.id); toast('댓글을 지웠어요'); }
  catch (e) { toast(e.message, true); }
}
async function blockMember(member, nick) {
  if (!member) return false;
  if (!await confirmBox(`${nick || '이 회원'}님이 이 앨범에 댓글을 달지 못하게 할까요? 이미 단 댓글은 남아 있어요. ⚙ 설정에서 언제든 풀 수 있어요.`, '차단하기', true)) return false;
  try { await ownerCall('member-block', { member }); toast(`${nick || '회원'}님을 차단했어요`); return true; }
  catch (e) { toast(e.message, true); return false; }
}
function reportComment(c) {
  if (!S.me) { toast('로그인하면 신고할 수 있어요.'); openAccount('login'); return; }
  const reasons = ['욕설·비하', '괴롭힘·따돌림', '광고·도배', '개인정보 노출', '그 밖의 이유'];
  const d = sheet(h('div', { class: 'menu' },
    h('p', { class: 'menu-title', text: '신고하는 이유를 골라 주세요' }),
    reasons.map((reason) => h('button', { type: 'button', onclick: async () => {
      d.dismiss();
      try { await commentCall('report', { id: c.id, reason }); toast('신고했어요. 앨범 주인과 운영자가 확인해요.'); }
      catch (e) { toast(e.message, true); }
    } }, reason)),
    h('button', { type: 'button', onclick: () => d.dismiss() }, '그만두기')), { cls: 'small', label: '댓글 신고' });
}

// ---------- 댓글 관리(주인 ⚙ 설정) ----------
function ownerCommentSettings(closeSettings) {
  const on = h('input', { type: 'checkbox', id: 'cm-on', class: 'switch', role: 'switch', disabled: true });
  const onNote = h('p', { class: 'muted small', text: '지금 상태를 확인하는 중…' });
  const blockList = h('ul', { class: 'devices' }, h('li', { class: 'muted', text: '불러오는 중…' }));
  const reportList = h('ul', { class: 'devices reports' }, h('li', { class: 'muted', text: '불러오는 중…' }));
  const paintOn = (v) => {
    on.checked = v;
    on.disabled = false;
    onNote.replaceChildren(linesOf(v ? '본인인증한 회원이 글마다 댓글을 달 수 있어요.' : '새 댓글을 받지 않아요. 이미 달린 댓글은 그대로 보여요.'));
  };
  on.addEventListener('change', async () => {
    const want = on.checked;
    on.disabled = true;
    try {
      const r = await ownerCall('comments-set', { on: want });
      paintOn(typeof r.on === 'boolean' ? r.on : want);
      CM.clear();
      toast(want ? '댓글을 받아요' : '댓글을 받지 않아요');
    } catch (e) { paintOn(!want); toast(e.message, true); }
  });
  async function loadBlocks() {
    try {
      const r = await ownerCall('blocks', {});
      const rows = Array.isArray(r.blocks) ? r.blocks : [];
      blockList.replaceChildren(...(rows.length ? rows.map((b) => h('li', null,
        h('div', null, h('strong', { text: b.nick || '(닉네임 없음)' }), h('p', { class: 'muted small', text: b.at ? `${dateText(b.at)}에 차단` : '차단함' })),
        h('button', { class: 'btn small', type: 'button', text: '풀기', onclick: async () => {
          if (!await confirmBox(`${b.nick || '이 회원'}님의 차단을 풀까요?`, '풀기')) return;
          try { await ownerCall('member-unblock', { member: b.member }); toast('차단을 풀었어요'); loadBlocks(); } catch (e) { toast(e.message, true); }
        } }))) : [h('li', { class: 'muted', text: '차단한 회원이 없어요.' })]));
      if (typeof r.on === 'boolean') { paintOn(r.on); return true; }   // 서버가 댓글 받기 상태를 함께 알려 주면 그 값
    } catch (e) { blockList.replaceChildren(h('li', { class: 'bad', text: e.message })); }
    return false;
  }
  // 댓글 받기 상태를 따로 묻는 동작이 없으면: 가장 새 글의 댓글 목록(off)으로 안다. 글이 없으면 처음 값(켜짐)
  async function probeOn() {
    const p0 = byDate(posts())[0];
    if (!p0) { paintOn(true); return; }
    try { paintOn((await call('comments', { query: { post: p0.id } })).off !== true); }
    catch { paintOn(true); onNote.replaceChildren(linesOf('지금 상태를 알 수 없어요. 바꾸면 그대로 저장돼요.')); }
  }
  async function loadReports() {
    try {
      const r = await ownerCall('reports', {});
      const rows = Array.isArray(r.reports) ? r.reports : [];
      reportList.replaceChildren(...(rows.length ? rows.map((x) => h('li', { class: 'report' },
        h('div', { class: 'r-main' },
          h('p', { class: 'r-head' }, h('strong', { text: x.nick || '(알 수 없음)' }), h('span', { class: 'tag warn', text: `신고 ${num(x.count || 1)}번` })),
          h('p', { class: 'r-text', text: x.text || '' }),
          h('p', { class: 'muted small', text: x.at ? `${ago(x.at)} 신고` : '' })),
        h('div', { class: 'r-actions' },
          findPost(x.post) ? h('button', { class: 'btn small', type: 'button', text: '글 보기', onclick: () => { closeSettings(); openViewer(x.post); } }) : null,
          h('button', { class: 'btn small danger', type: 'button', text: '지우기', onclick: async () => {
            if (!await confirmBox('신고된 이 댓글을 지울까요? 되돌릴 수 없어요.', '지우기', true)) return;
            try { await ownerCall('comment-delete', { id: x.comment }); CM.delete(x.post); bumpCc(x.post, -1); toast('댓글을 지웠어요'); loadReports(); } catch (e) { toast(e.message, true); }
          } }),
          x.member ? h('button', { class: 'btn small danger', type: 'button', text: '차단', onclick: async () => { if (await blockMember(x.member, x.nick)) loadBlocks(); } }) : null))) : [h('li', { class: 'muted', text: '신고된 댓글이 없어요.' })]));
    } catch (e) { reportList.replaceChildren(h('li', { class: 'bad', text: e.message })); }
  }
  loadBlocks().then((known) => { if (!known) probeOn(); });
  loadReports();
  return [
    h('h3', { text: '댓글' }),
    h('label', { class: 'switch-row', for: 'cm-on' }, h('span', { text: '댓글 받기' }), on),
    onNote,
    h('h4', { text: '차단한 회원' }),
    h('p', { class: 'muted small', text: '차단한 회원은 이 앨범에 댓글을 달 수 없어요.' }),
    blockList,
    h('h4', { text: '신고된 댓글' }),
    reportList
  ];
}

// 카카오·휴대폰 본인인증에서 돌아왔을 때 마무리(RETURN — 맨 위에서 주소를 이미 정리했다)
async function handleReturn() {
  const R = RETURN;
  if (!R) return;
  if (R.kind === 'sso') { if (R.code === 'ok') ls.set('bj_sso_at', String(Date.now())); return; }
  if (R.kind === 'login-error') {
    if (R.code === 'sso-none') { toast(KAKAO_ERRORS['sso-none']); openAccount('login'); return; }
    // 처음 카카오로 가입하는데 만 14세 체크가 없었다 → 가입 화면(맨 위 체크 칸)에서 다시
    if (R.code === 'age14') { if (!S.me) openAccount('signup', { kakaoAge: true }); return; }
    toast(KAKAO_ERRORS[R.code] || KAKAO_ERRORS.fail, R.code !== 'cancel'); return;
  }
  if (R.kind === 'ticket') {
    try {
      const r = await memberCall('ticket', { ticket: R.ticket });
      setSession(r.session, r.member);
      ls.set('bj_sso_at', String(Date.now()));   // 카카오·다른 앨범 계정 둘 다 서버 쿠키가 이미 있다
      await loadMe();
      afterLogin('로그인했어요');
    } catch (e) { toast(e.message, true); }
    return;
  }
  // 휴대폰 본인인증 창에서 돌아옴(?bjverify=1)
  if (R.kind !== 'verify') return;
  const mode = R.mode || (S.session ? 'join' : 'find');
  if (R.savedId && R.id && R.savedId !== R.id) { toast('본인인증을 처음부터 다시 해 주세요.', true); return; }
  if (mode === 'join' && !S.me) { toast('로그인이 풀렸어요. 다시 로그인한 뒤 본인인증을 해 주세요.', true); openAccount('login'); return; }
  if (R.code) { openAccount(mode === 'find' ? 'find' : 'verify', { error: R.message || '본인인증을 마치지 못했어요. 다시 해 주세요.' }); return; }
  if (!R.id) { toast('본인인증 결과를 받지 못했어요. 다시 해 주세요.', true); return; }
  openAccount(mode === 'find' ? 'find' : 'verify', { pendingId: R.id, join: mode === 'join' && !S.me?.nickname });
}
async function startMembers(pageReady) {
  let r = await loadMembersConfig();
  if (r === 'net') { await new Promise((ok) => setTimeout(ok, 5000)); r = await loadMembersConfig(); }
  if (r !== 'ok') {
    if (RETURN) {
      await pageReady;
      toast(RETURN.kind === 'login-error' ? (KAKAO_ERRORS[RETURN.code] || KAKAO_ERRORS.fail) : '지금은 로그인할 수 없어요. 조금 뒤에 다시 해 주세요.', RETURN.code !== 'cancel');
    }
    return;
  }
  await loadMe();
  syncOwner();
  if (!(param('owner') !== null && !S.owner)) render();   // 맨 위 로그인 단추·바닥 약관 링크(주인 기기 등록 화면은 그대로)
  // 휴대폰 결제·카드 등록에서 돌아온 페이지(PAY_BACK·SUB_BACK)에서는 ssoRemember 를 하지 않는다 — 그 함수는 50일에 한 번쯤 서버 주소로 페이지를 넘겨
  //  메모리에만 둔 빌링키·결과가 사라진다(전체 검토 고침 10 ① — 먼치킨.com 처럼 돌아온 일을 먼저 마치고, 쿠키 맡기기는 다음에 열 때)
  //  · 로그인이 풀린 채 돌아왔으면 조용한 로그인(trySso)을 기다린 뒤 이어서 마친다(② — 먼치킨.com 과 같은 꼴)
  const back = Boolean(PAY_BACK || SUB_BACK);
  let sso = null;
  if (!RETURN) { if (!S.session) sso = trySso(); else if (!back) ssoRemember(); }
  // 회원 설정보다 먼저 열린 큰 화면에는 댓글 칸이 없다 → 다시 그린다(이미 있으면 openViewer 가 불러왔다)
  const id = viewer?.dataset.post;
  if (id && findPost(id) && !viewer.querySelector('[data-comments]')) { viewer.replaceChildren(viewerStage(findPost(id))); loadComments(id); }
  await pageReady;
  await handleReturn();
  if (back && sso) await sso;   // trySso 는 오류를 삼킨다(로그인이 안 되면 아래가 로그인 창을 연다)
  if (PAY_BACK) await payBack(PAY_BACK);
  // 휴대폰 카드 등록(자동 갱신)에서 돌아옴(?sub=…) — 주소는 맨 처음에 이미 지웠다(SUB_BACK 에 떼어 둠)
  if (SUB_BACK) await subBack(SUB_BACK);
  // 이미 로그인해 있는데 본인인증 전이면(11/18~12/18 사이 가입) 이 브라우저에서 한 번 본인인증 창을 띄운다 — 돌아온 일이 없을 때만
  if (!RETURN && !back) askVerifyOnce();
}


// ---------- 편지함 — 청취자가 DJ 에게 편지(2026-12-09) ----------
// 사진 1장 + 글 300자 + 이름(먼치킨 닉네임·익명·직접 쓰기). DJ는 송출·이 앨범에서 읽고 방송 배경으로 쓴다.
// DJ 가 방송 중일 때만 받고, 방송이 끝나면 서버가 지운다(12/9 사용자 "방송 중일 때만 받는거고 방송 종료되면 사라지는걸로").
// 열렸는지는 함수가 아니라 rpc bj_letters_box(머리말 없는 GET — 함수 호출 수를 안 씀). 보내기 = 함수 bakje-letter start → (사진이면 비공개 칸 PUT) → finish.
// 서버 약속: supabase/functions/bakje-letter/index.ts · 설계 기획\추억앨범편지함-20261209\설계.md
const LETTER_TEXT_MAX = 300, LETTER_NAME_MAX = 20;
const LETTER_SENT = '방송 중에 DJ가 배경으로 띄울 수도 있어요. 보낸 편지는 방송이 끝나면 저절로 지워져요.';
const LETTER_BAD_PHOTO = '이 사진은 열 수 없어요. 다른 사진을 골라 주세요.';
const LETTER_NOT_SENT = '보내지 못했어요. 다시 보내 주세요.';
const LETTER_CLOSED = '지금은 편지함이 닫혀 있어요.';
const LETTER_OFF_AIR = '편지는 DJ가 방송할 때만 받아요.';
const chars = (v) => [...String(v || '')].length;
async function letterBoxInfo() {
  try {
    const r = await fetch(`${SB}/rest/v1/rpc/bj_letters_box?` + new URLSearchParams({ p_album: ALBUM, apikey: KEY }), { cache: 'no-store' });
    const j = r.ok ? await r.json() : null;
    if (j && typeof j === 'object') return { open: j.open === true, mode: j.mode === 'anyone' ? 'anyone' : 'member', n: Number(j.n) || 0, last: Number(j.last) || 0, live: j.live === true };
  } catch { /* 닫힌 것으로 */ }
  return { open: false, mode: 'member', n: 0, last: 0, live: false };
}
function letterSlot() {
  if (!S.letterEl) S.letterEl = h('div', { class: 'pf-letter', id: 'letter-slot' });
  paintLetterSlot();
  return S.letterEl;
}
function paintLetterSlot() {
  if (!S.letterEl) return;
  // 주인(DJ)에게는 받은 편지 단추(편지함을 닫아 둬도), 청취자에게는 편지함이 열렸고 DJ 가 방송 중일 때 편지 보내기 · 방송 중이 아니면 안내 한 줄
  const n = S.letterInfo?.n || 0;
  if (S.owner && S.letterInfo) S.letterEl.replaceChildren(h('button', { class: 'letter-send btn soft', type: 'button', onclick: () => openLetterBox() }, icon('letter'), h('span', { text: n ? `받은 편지 ${num(n)}통` : '받은 편지' })));
  else if (S.letterInfo?.open && S.letterInfo?.live) S.letterEl.replaceChildren(h('button', { class: 'letter-send btn soft', type: 'button', onclick: () => openLetterComposer() }, icon('letter'), h('span', { text: '편지 보내기' })));
  else S.letterEl.replaceChildren(...(S.letterInfo?.open ? [h('p', { class: 'letter-off muted small' }, icon('letter'), h('span', { text: LETTER_OFF_AIR }))] : []));
}
function letterSay(el, message, bad = false) { el.replaceChildren(h('span', { lines: message })); el.classList.toggle('bad', !!bad); }
// 로그인 창에서 돌아오면(카카오도 같은 탭) 쓰던 편지 창을 다시 — 30분 안에만
function letterAfterLogin() {
  const t = Number(ss.get('bj_letter_next') || 0);
  ss.del('bj_letter_next');
  if (t && Date.now() - t < 1800000 && S.me) openLetterComposer();
}
// 처음 열 때: 편지함이 열렸으면 단추 · 주소에 ?letter 가 있으면 쓰기 창(DJ 가 나눠 준 편지함 주소)
async function letterStart() {
  S.letterInfo = await letterBoxInfo();
  paintLetterSlot();
  paintLetterIcon();
  if (param('letter') !== null) {
    history.replaceState(history.state, '', urlWith({ letter: null }));
    openLetterComposer();
  }
}
async function openLetterComposer() {
  if ($('dialog.letter-composer')) return;
  const info = await letterBoxInfo();
  S.letterInfo = info; paintLetterSlot();
  if (!info.open) { toast(LETTER_CLOSED, true); return; }
  if (!info.live) { toast(LETTER_OFF_AIR, true); return; }
  if (info.mode === 'member' && !S.me) {
    if (!S.members) { toast('지금은 로그인할 수 없어요. 조금 뒤에 다시 해 주세요.', true); return; }
    ss.set('bj_letter_next', String(Date.now()));
    history.replaceState(history.state, '', urlWith({ letter: '1' }));   // 카카오에서 돌아와도 다시 쓰기 창
    toast('로그인하면 편지를 보낼 수 있어요.');
    openAccount('login');
    return;
  }
  const nick = S.me?.nickname || '';
  let kind = nick ? 'nick' : 'anon', paper = 'cream', photo = null, busy = false, preparing = false;
  const nameSeg = h('div', { class: 'seg wide', role: 'radiogroup', 'aria-label': '보내는 이름' });
  const custom = h('input', { class: 'input', id: 'lt-name', maxlength: String(LETTER_NAME_MAX), placeholder: '예: 먼치', autocomplete: 'off' });
  const customBox = h('div', { class: 'stack' }, custom);
  const text = h('textarea', { class: 'input', id: 'lt-text', rows: '6', maxlength: String(LETTER_TEXT_MAX), placeholder: 'DJ에게 하고 싶은 말을 적어 주세요.' });
  const count = h('span', { class: 'muted small lt-count', 'aria-live': 'polite' });
  const fileInput = h('input', { type: 'file', accept: 'image/*', class: 'hidden', id: 'lt-pick' });
  const photoBox = h('div', { class: 'letter-photo' });
  const papers = h('div', { class: 'papers', role: 'radiogroup', 'aria-label': '편지지 색' });
  const status = h('p', { class: 'status', role: 'status' });
  const submit = h('button', { class: 'btn primary', type: 'submit', text: '보내기' });
  function paintName() {
    const opts = [...(nick ? [['nick', '먼치킨 닉네임']] : []), ['anon', '익명'], ['custom', '직접 쓰기']];
    nameSeg.replaceChildren(...opts.map(([k, label]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(kind === k), class: kind === k ? 'on' : '',
      onclick: () => { kind = k; paintName(); if (k === 'custom') custom.focus(); } }, label)));
    customBox.hidden = kind !== 'custom';
  }
  const nameHint = () => kind === 'nick' ? `${nick} 이름으로 보내요.` : kind === 'anon' ? '이름 없이 보내요.' : '';
  const hint = h('p', { class: 'field-hint' });
  function paintHint() { hint.textContent = nameHint(); hint.hidden = !hint.textContent; }
  function paintCount() { count.textContent = `${chars(text.value)}/${LETTER_TEXT_MAX}`; }
  function paintPapers() {
    papers.replaceChildren(...PAPERS.map(([k, label]) => h('button', {
      type: 'button', role: 'radio', 'aria-checked': String(paper === k), 'aria-label': label + ' 편지지',
      class: `swatch paper-${k}` + (paper === k ? ' on' : ''), onclick: () => { paper = k; paintPapers(); }
    })));
  }
  function paintPhoto() {
    if (preparing) { photoBox.replaceChildren(h('div', { class: 'thumb' }, h('span', { class: 'spin' }))); return; }
    photoBox.replaceChildren(photo
      ? h('div', { class: 'thumb' }, h('img', { src: photo.preview, alt: '고른 사진' }),
        h('div', { class: 'thumb-tools' }, h('span'), h('button', { type: 'button', 'aria-label': '사진 빼기', onclick: () => { URL.revokeObjectURL(photo.preview); photo = null; paintPhoto(); } }, icon('close'))))
      : h('label', { class: 'thumb add', for: 'lt-pick' }, icon('photo'), h('span', { text: '사진 고르기' })));
  }
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    preparing = true; paintPhoto(); status.textContent = '';
    try {
      const { img, url } = await readImage(file);
      try {
        let out = await shrink(img, 2048, 0.88);
        if (out.blob.size > 5900000) out = await shrink(img, 1600, 0.8);
        if (photo) URL.revokeObjectURL(photo.preview);
        photo = { blob: out.blob, w: out.w, h: out.h, preview: URL.createObjectURL(out.blob) };
      } finally { URL.revokeObjectURL(url); }
    } catch { letterSay(status, LETTER_BAD_PHOTO, true); }
    finally { preparing = false; paintPhoto(); }
  });
  text.addEventListener('input', paintCount);
  const dirty = () => !!photo || !!text.value.trim();
  const maybeLeave = async () => !dirty() || confirmBox('쓰던 편지를 버리고 닫을까요?', '닫기', true);
  const sentView = () => h('div', { class: 'letter-sent' },
    h('span', { class: 'letter-sent-ic' }, icon('check')),
    h('h3', { text: '편지를 보냈어요' }),
    h('p', { class: 'muted', lines: LETTER_SENT }),
    h('div', { class: 'row center' },
      h('button', { class: 'btn', type: 'button', text: '닫기', onclick: () => d.dismiss() }),
      h('button', { class: 'btn primary', type: 'button', text: '한 통 더 쓰기', onclick: () => { d.dismiss(); openLetterComposer(); } })));
  const form = h('form', { class: 'composer-form', onsubmit: async (e) => {
    e.preventDefault();
    if (busy) return;
    if (preparing) { status.textContent = '사진을 준비하고 있어요. 잠깐만 기다려 주세요.'; return; }
    const body = text.value.trim();
    if (!photo && !body) { letterSay(status, '사진이나 글을 넣어 주세요.', true); text.focus(); return; }
    if (kind === 'custom' && !custom.value.trim()) { letterSay(status, '이름을 적어 주세요.', true); custom.focus(); return; }
    busy = true; submit.disabled = true; status.classList.remove('bad'); status.textContent = '보내는 중…';
    let r;
    try {
      r = await call(LETTER + 'start', { method: 'POST', session: !!S.session, body: {
        album: ALBUM, kind, name: kind === 'custom' ? custom.value : '', text: text.value, paper, photo: !!photo,
        ...(photo ? { w: photo.w, h: photo.h } : {}), vid: S.vid } });
    } catch (err) {
      if (err.status === 401) expireSession(err.sent);
      letterSay(status, err.message, true); busy = false; submit.disabled = false; return;
    }
    try {
      if (r.upload) {
        status.textContent = '사진 올리는 중…';
        await put({ path: r.upload.path, token: r.upload.token }, photo.blob, 'bakje-letters');
        await call(LETTER + 'finish', { method: 'POST', body: { album: ALBUM, id: r.id } });
      }
      if (photo) URL.revokeObjectURL(photo.preview);
      photo = null; text.value = '';
      form.replaceChildren(head, h('div', { class: 'sheet-body' }, sentView()));
    } catch { letterSay(status, LETTER_NOT_SENT, true); }
    finally { busy = false; submit.disabled = false; }
  } });
  const head = h('div', { class: 'sheet-head' }, h('h2', { text: '편지 보내기' }),
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': '닫기', onclick: async () => { if (!busy && (await maybeLeave())) d.dismiss(); } }, icon('close')));
  form.append(head,
    h('div', { class: 'sheet-body stack' },
      h('p', { class: 'field-hint', lines: `${profileName()}에게 사진 한 장과 짧은 글을 보내요. 사진이나 글 하나만 보내도 돼요.` }),
      h('span', { class: 'label', text: '보내는 이름' }), nameSeg, customBox, hint,
      h('span', { class: 'label', text: '사진 (한 장)' }), photoBox, fileInput,
      h('div', { class: 'lt-head' }, h('label', { for: 'lt-text', text: '글' }), count), text,
      h('span', { class: 'label', text: '편지지' }), papers),
    h('div', { class: 'sheet-foot' }, status, submit));
  nameSeg.addEventListener('click', paintHint);
  paintName(); paintHint(); paintCount(); paintPapers(); paintPhoto();
  const d = sheet(form, { cls: 'composer letter-composer', label: '편지 보내기', sticky: true, onClose: () => { if (photo) URL.revokeObjectURL(photo.preview); } });
  d.addEventListener('cancel', async (e) => { e.preventDefault(); if (!busy && (await maybeLeave())) d.dismiss(); });
}

// ---------- DJ 편지함 — 주인이 DJ 계정으로 로그인했을 때(2026-12-09) ----------
// 함수 bakje-letter 의 주인 길(list·mark·remove·block·unblock-all·settings)은 x-bj-session + 앨범 주인만 — 주인 기기 서명은 안 받는다.
const LETTER_GONE = '이미 지워진 편지예요.';
const LETTER_NEED_ACCOUNT = '편지함은 DJ 계정으로 로그인하면 쓸 수 있어요. 내 정보 › DJ 계정으로 이 앨범 관리하기를 먼저 해 주세요.';
async function letterCall(route, body = {}) {
  try { return await call(LETTER + route, { method: 'POST', body: { album: ALBUM, ...body }, session: true }); }
  catch (e) { if (e.status === 401) expireSession(e.sent); throw e; }
}
const letterWho = (l) => (l.kind === 'anon' || !l.name ? '익명' : l.name);
// 같은 편지 사진은 처음 받은 주소를 50분 동안 다시 쓴다(주소가 같아야 브라우저가 받아 둔 사진을 씀 — 서버 내려받기 몫 아끼기 · 주소는 1시간짜리)
const letterUrls = new Map();
function keepLetterUrls(letters) {
  const now = Date.now();
  for (const l of letters || []) {
    if (!l.photo?.url) continue;
    const kept = letterUrls.get(l.id);
    if (kept && now - kept.at < 3000000) l.photo.url = kept.url;
    else letterUrls.set(l.id, { url: l.photo.url, at: now });
  }
}
function letterWhoEl(l) {
  return h('span', { class: 'lt-who' }, h('b', { text: letterWho(l) }),
    l.kind === 'nick' ? h('span', { class: 'lt-nick', title: '먼치킨 닉네임', 'aria-label': '먼치킨 닉네임' }, icon('check')) : null,
    l.kind === 'custom' ? h('span', { class: 'tag', text: '직접 쓴 이름' }) : null);
}
// 맨 위 줄 편지함 아이콘(주인만 — 새 편지 수 점)
function letterIconButton() {
  if (!S.owner || !S.letterInfo) return null;
  const n = S.letterInfo.n || 0;
  return h('button', { class: 'icon-btn lt-icon', id: 'lt-icon', type: 'button', 'aria-label': n ? `편지함 · 새 편지 ${n}통` : '편지함', title: '편지함', onclick: () => openLetterBox() },
    icon('letter'), n ? h('i', { class: 'bell-dot', text: n > 99 ? '99+' : String(n) }) : null);
}
function paintLetterIcon() { paintLetterSlot(); const b = $('#lt-icon'); const nb = letterIconButton(); if (b && nb) b.replaceWith(nb); else if (b) b.remove(); else if (nb) $('#bell')?.before(nb); }
async function refreshLetterInfo() { S.letterInfo = await letterBoxInfo(); paintLetterSlot(); paintLetterIcon(); }

// [사진 저장]: 송출 배경과 같은 그림(LetterDraw — 1080×1920, 사진 장 + 글 장)을 만들어 휴대폰은 공유 창(사진 저장), PC 는 내려받기
async function saveLetterImages(l) {
  if (!globalThis.LetterDraw) throw Error('잠시 문제가 생겼어요. 새로 고침한 뒤 다시 해 주세요.');
  let photo = null;
  if (l.photo?.url) {
    let res;
    try { res = await fetch(l.photo.url); } catch { throw Error('인터넷 연결을 확인해 주세요.'); }
    if (!res.ok) throw Error('사진을 불러오지 못했어요. 편지함을 다시 열어 주세요.');
    photo = await createImageBitmap(await res.blob());
  }
  const pages = await LetterDraw.draw({ kind: l.kind, name: l.name, text: l.text, paper: l.paper, at: l.at }, {
    photo, fonts: { pen: '"Nanum Pen Script"', body: '"Pretendard Variable"' },
    makeCanvas: (w, hh) => Object.assign(document.createElement('canvas'), { width: w, height: hh }) });
  const files = [];
  for (const [i, p] of pages.entries()) {
    const blob = await LetterDraw.toJpeg(p.canvas);
    files.push(new File([blob], `편지-${l.id}-${i + 1}.jpg`, { type: 'image/jpeg' }));
    p.canvas.width = p.canvas.height = 0;
  }
  photo?.close?.();
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files })) {
    try { await navigator.share({ files }); } catch (e) { if (e?.name === 'AbortError') return false; throw e; }
  } else {
    for (const f of files) {
      const a = h('a', { href: URL.createObjectURL(f), download: f.name, hidden: true });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    }
  }
  return true;
}

function openLetterBox() {
  if (!acctOwner()) { toast(LETTER_NEED_ACCOUNT, true); return; }
  const box = h('div', { class: 'sheet-body lt-box' }, h('p', { class: 'muted', text: '불러오는 중…' }));
  const title = h('h2', { text: '편지함' });
  const back = h('button', { class: 'icon-btn lt-back', type: 'button', 'aria-label': '목록으로', hidden: true, onclick: () => showList() }, icon('left'));
  let data = null;
  const gone = () => { toast(LETTER_GONE, true); load(); };
  async function load() {
    try {
      data = await letterCall('list'); keepLetterUrls(data.letters);
      S.letterInfo = { ...(S.letterInfo || {}), open: data.settings?.on !== false && (S.letterInfo?.open ?? true), n: data.letters.filter((x) => x.state === 'new').length };
      paintLetterIcon();
      showList();
    } catch (e) { box.replaceChildren(h('p', { class: 'bad', text: e.message })); }
  }
  function row(l) {
    const thumb = l.photo ? h('img', { class: 'lt-thumb', src: l.photo.url, alt: '', loading: 'lazy' }) : h('span', { class: 'lt-thumb paper-' + l.paper }, icon('letter'));
    return h('li', null, h('button', { class: 'lt-row' + (l.state === 'new' ? ' new' : ''), type: 'button', onclick: () => showLetter(l) },
      thumb,
      h('span', { class: 'lt-main' },
        h('span', { class: 'lt-top' }, letterWhoEl(l), l.state === 'new' ? h('span', { class: 'tag new', text: '새 편지' }) : l.state === 'used' ? h('span', { class: 'tag', text: '사용함' }) : null),
        h('span', { class: 'lt-text', text: l.text ? [...l.text.replace(/\s+/g, ' ')].slice(0, 40).join('') + ([...l.text].length > 40 ? '…' : '') : (l.photo ? '(사진만 보냈어요)' : '') }),
        h('span', { class: 'muted small', text: LetterDraw.when(l.at) }))));
  }
  function showList() {
    title.textContent = '편지함'; back.hidden = true;
    const rows = data?.letters || [];
    box.replaceChildren(...[
      data?.full ? h('p', { class: 'notice warn', lines: '편지함이 가득 찼어요. 지금은 새 편지를 받지 못해요. 다 본 편지를 지우면 다시 받아요.' }) : null,
      data?.settings && !data.settings.on ? h('p', { class: 'notice', lines: '지금은 편지함을 닫아 두었어요. 설정에서 다시 열 수 있어요.' }) : null,
      rows.length ? h('ul', { class: 'lt-list' }, rows.map(row))
        : h('p', { class: 'muted lt-empty', lines: '아직 받은 편지가 없어요. 설정 › 편지함에서 편지함 주소를 복사해 청취자에게 알려 주세요.' }),
      h('p', { class: 'muted small', lines: '편지는 방송이 끝나면 저절로 지워져요. 사진 저장으로 남겨 둘 수 있어요.' })].filter(Boolean));
    box.scrollTop = 0;
  }
  function showLetter(l) {
    title.textContent = letterWho(l) === '익명' ? '익명의 편지' : `${letterWho(l)}님의 편지`; back.hidden = false;
    const status = h('p', { class: 'status', role: 'status' });
    const save = h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      save.disabled = true; status.classList.remove('bad'); status.textContent = '그림을 만드는 중…';
      try {
        const done = await saveLetterImages(l);
        status.textContent = '';
        if (!done) return;
        toast('사진으로 저장했어요');
        if (l.state !== 'used') { l.state = 'used'; letterCall('mark', { id: l.id, state: 'used' }).catch(() => { /* 다음에 */ }); }
      } catch (e) { letterSay(status, e.message, true); }
      finally { save.disabled = false; }
    } }, icon('photo'), h('span', { text: '사진 저장' }));
    const del = h('button', { class: 'btn danger', type: 'button', text: '지우기', onclick: async () => {
      if (!await confirmBox('이 편지를 지울까요? 되돌릴 수 없어요.', '지우기', true)) return;
      try { await letterCall('remove', { id: l.id }); toast('편지를 지웠어요'); load(); }
      catch (e) { if (e.status === 404) { toast(LETTER_GONE, true); load(); } else toast(e.message, true); }
    } });
    const block = h('button', { class: 'btn danger', type: 'button', text: '막기', onclick: async () => {
      const who = letterWho(l) === '익명' ? '이 편지를 보낸 사람' : `${letterWho(l)}님`;
      if (!await confirmBox(`${who}이 이 앨범에 편지를 보내지 못하게 할까요? 설정 › 편지함에서 모두 풀 수 있어요.`, '막기', true)) return;
      try { await letterCall('block', { id: l.id }); toast('막았어요'); }
      catch (e) { if (e.status === 404) gone(); else toast(e.message, true); }
    } });
    box.replaceChildren(h('article', { class: 'lt-detail' },
      l.photo ? h('img', { class: 'lt-photo', src: l.photo.url, alt: '보낸 사진' }) : null,
      h('div', { class: 'lt-paper paper-' + l.paper },
        h('p', { class: 'lt-meta' }, letterWhoEl(l), h('span', { class: 'muted small', text: LetterDraw.when(l.at) })),
        l.text ? h('p', { class: 'lt-body', text: l.text }) : null),
      h('p', { class: 'muted small', text: '방송이 끝나면 지워져요' }),
      h('div', { class: 'row lt-actions' }, save, block, del),
      status));
    box.scrollTop = 0;
    if (l.state === 'new') {
      l.state = 'read';
      letterCall('mark', { id: l.id, state: 'read' }).then(() => {
        if (S.letterInfo) { S.letterInfo.n = Math.max(0, (S.letterInfo.n || 0) - 1); paintLetterIcon(); }
      }).catch((e) => { if (e.status === 404) { toast(LETTER_GONE, true); load(); } });
    }
  }
  const d = sheet(h('div', { class: 'settings' },
    h('div', { class: 'sheet-head' }, back, title, h('button', { class: 'icon-btn', type: 'button', 'aria-label': '닫기', onclick: () => d.dismiss() }, icon('close'))),
    box), { cls: 'settings-sheet letter-box', label: '편지함' });
  load();
}

// 설정 › 편지함
const letterBoxUrl = () => (LOCAL ? location.origin + location.pathname + '?album=' + ALBUM + '&letter' : 'https://' + prettyHost() + location.pathname + '?letter');
function ownerLetterSettings() {
  if (!acctOwner()) return [h('h3', { text: '편지함' }), h('p', { class: 'muted small', lines: LETTER_NEED_ACCOUNT })];
  const on = h('input', { type: 'checkbox', id: 'lt-on', class: 'switch', role: 'switch', disabled: true });
  const onNote = h('p', { class: 'muted small', text: '지금 상태를 확인하는 중…' });
  const modeSeg = h('div', { class: 'seg wide', role: 'radiogroup', 'aria-label': '누가 편지를 보낼 수 있나요' });
  const modeNote = h('p', { class: 'muted small' });
  const blockLine = h('div', { class: 'row lt-blocks' });
  let cur = null;
  function paint(st, blocked) {
    cur = st;
    on.checked = st.on; on.disabled = false;
    onNote.replaceChildren(linesOf(st.on ? '청취자가 이 앨범에 편지를 보낼 수 있어요.' : '새 편지를 받지 않아요. 받은 편지는 그대로 있어요.'));
    modeSeg.replaceChildren(...[['member', '로그인한 사람만'], ['anyone', '누구나']].map(([k, label]) => h('button', {
      type: 'button', role: 'radio', 'aria-checked': String(st.mode === k), class: st.mode === k ? 'on' : '', onclick: () => { if (cur.mode !== k) save({ mode: k }); } }, label)));
    modeNote.replaceChildren(linesOf(st.mode === 'anyone' ? '로그인하지 않은 사람도 보낼 수 있어요. 이름은 익명이나 직접 쓴 이름으로 보여요.' : '먼치킨 계정으로 로그인한 사람만 보낼 수 있어요.'));
    if (blocked != null) paintBlocks(blocked);
  }
  function paintBlocks(n) {
    blockLine.replaceChildren(...[h('span', { class: 'muted small', text: n ? `막은 사람 ${num(n)}명` : '막은 사람이 없어요.' }),
      n ? h('button', { class: 'btn small', type: 'button', text: '모두 풀기', onclick: async () => {
        if (!await confirmBox('막은 사람을 모두 풀까요?', '모두 풀기')) return;
        try { await letterCall('unblock-all'); toast('모두 풀었어요'); paintBlocks(0); } catch (e) { toast(e.message, true); }
      } }) : null].filter(Boolean));
  }
  async function save(change) {
    on.disabled = true;
    try { const r = await letterCall('settings', change); paint(r.settings); refreshLetterInfo(); toast(r.settings.on ? '편지함을 열었어요' : '편지함을 닫았어요'); }
    catch (e) { if (cur) paint(cur); toast(e.message, true); }
  }
  on.addEventListener('change', () => save({ on: on.checked }));
  letterCall('list').then((r) => paint(r.settings || { on: true, mode: 'member' }, Number(r.blocked) || 0))
    .catch((e) => onNote.replaceChildren(h('span', { class: 'bad', text: e.message })));
  const url = letterBoxUrl();
  return [
    h('h3', { text: '편지함' }),
    h('label', { class: 'switch-row', for: 'lt-on' }, h('span', { text: '편지 받기' }), on),
    onNote,
    h('h4', { text: '누가 보낼 수 있나요' }), modeSeg, modeNote,
    blockLine,
    h('h4', { text: '편지함 주소' }),
    h('div', { class: 'row lt-url' }, h('code', { text: url.replace(/^https?:\/\//, '') }),
      h('button', { class: 'btn small', type: 'button', text: '주소 복사', onclick: async () => {
        try { await navigator.clipboard.writeText(url); toast('편지함 주소를 복사했어요'); } catch { prompt('이 주소를 복사해 주세요', url); }
      } })),
    h('p', { class: 'muted small', lines: `주소 끝의 '?letter' 로 들어오면 바로 편지 쓰기 창이 열려요. 방송 공지나 프로필에 올려 두세요.` }),
    h('button', { class: 'btn soft', type: 'button', onclick: () => openLetterBox() }, icon('letter'), h('span', { text: '받은 편지 보기' }))
  ];
}

// ---------- 실시간 뽑기판(2026-11-10) ----------
// 먼치킨 뽑기판이 판이 바뀔 때마다 서버(bakje-pick)에 보내면 서버가 공개 버킷 snap/<앨범>/pick.json 을 새로 쓴다(끝나면 state done, 지우면 파일 없음).
// LIVE: 프로필 아래·탭 위에 카드 — 화면이 보일 때만 3초마다 다시 받는다. 끝난 판: "지난 뽑기판"(접어 둠, 보고 있던 판이 끝나면 펼친 채로), 1분마다.
// 파일이 없으면 아무것도 안 보이고 1분마다 새 판이 생겼는지 본다. 새로 열린 칸만 살짝 뒤집힌다(처음 그릴 때·다른 판이면 움직이지 않는다).
// 칸 수(9~100)에 맞춰 열 수를 정하고, 칸 크기(--cell)는 그려진 너비로 잰다(글자 크기가 칸을 따라간다).
const PICK = { data: null, raw: '', timer: 0, busy: false, el: null, opened: null, unfold: new Set(), ro: null };
const PICK_LIVE_MS = 3000, PICK_IDLE_MS = 60000;
function pickSlot() {
  if (!PICK.el) PICK.el = h('div', { class: 'pick-slot', hidden: true });
  return PICK.el;
}
// 받은 파일 → 그릴 모양(이상한 값은 버린다 — 서버가 이미 검사하지만 한 번 더)
function pickOf(j) {
  if (!j || typeof j !== 'object' || j.v !== 1 || (j.state !== 'live' && j.state !== 'done')) return null;
  const cells = Number(j.cells);
  if (!Number.isInteger(cells) || cells < 9 || cells > 100) return null;
  const str = (v, n) => (typeof v === 'string' ? [...v.trim()].slice(0, n).join('') : '');
  const int = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
  const prizes = (Array.isArray(j.prizes) ? j.prizes : []).slice(0, 30)
    .map((p) => ({ name: str(p?.name, 20), count: int(p?.count), left: Math.min(int(p?.left), int(p?.count)) }))
    .filter((p) => p.name && p.count > 0);
  const opened = new Map();
  for (const o of Array.isArray(j.opened) ? j.opened : []) {
    const n = o?.n;
    if (Number.isInteger(n) && n >= 1 && n <= cells && !opened.has(n)) opened.set(n, { n, prize: str(o.prize, 20) || null, name: str(o.name, 40) });
  }
  const t = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
  return {
    id: str(j.id, 64), title: str(j.title, 20) || '뽑기판', cells, blank: str(j.blank, 8) || '꽝', state: j.state,
    startedAt: t(j.startedAt), endedAt: t(j.endedAt), updatedAt: t(j.updatedAt), prizes, opened: [...opened.values()]
  };
}
const pickCols = (n) => Math.max(3, Math.ceil(Math.sqrt(n)));   // 9 → 3 · 30 → 6 · 100 → 10
function pickDate(t) {
  if (!t) return '';
  const sameYear = dayOf(t).slice(0, 4) === dayOf(Date.now()).slice(0, 4);
  return new Intl.DateTimeFormat('ko-KR', { timeZone: KST, ...(sameYear ? {} : { year: 'numeric' }), month: 'long', day: 'numeric' }).format(new Date(t));
}
// 칸 하나: 안 연 칸 = 분홍 바탕 번호 · 연 칸 = 회색 바탕에 상품 이름(굵게) 또는 꽝 글자 + 연 사람(있을 때만, 작게)
// 칸이 작아 이름이 다 안 들어가면(sizePickGrid 가 잰다) 이름 대신 표(상품 차례 번호 · 꽝은 ✕)를 보이고, 상품 줄에도 같은 표를 붙인다.
function pickCell(n, o, d, order) {
  if (!o) return h('li', { class: 'pc', title: `${n}번 칸`, 'aria-label': `${n}번 칸, 아직 안 열렸어요` }, h('span', { class: 'pc-n', text: String(n) }));
  const win = Boolean(o.prize), label = o.prize || d.blank;
  const at = win ? d.prizes.findIndex((p) => p.name === o.prize) : -1;
  const li = h('li', {
    class: 'pc open ' + (win ? 'win' : 'blank') + (order >= 0 ? ' flip' : ''),
    title: [`${n}번 칸`, label, o.name].filter(Boolean).join(' · '),
    'aria-label': `${n}번 칸, ${win ? label + ' 당첨' : label}${o.name ? ', ' + o.name + '님' : ''}`
  }, h('b', { class: 'pc-p', text: label }), h('b', { class: 'pc-k', 'aria-hidden': 'true', text: win ? (at >= 0 ? String(at + 1) : '★') : '✕' }),
    o.name ? h('small', { class: 'pc-who', text: o.name }) : null);
  if (order > 0) li.style.setProperty('--d', Math.min(order, 12) * 70 + 'ms');   // 한꺼번에 여러 칸이 열렸으면 차례로
  return li;
}
function pickParts(d, fresh) {
  const live = d.state === 'live';
  const wins = d.prizes.reduce((s, p) => s + p.count, 0), winsLeft = d.prizes.reduce((s, p) => s + p.left, 0);
  const openedN = d.opened.length, head = wins ? `${num(d.cells)}칸 중 당첨 ${num(wins)}칸` : `${num(d.cells)}칸`;
  const sum = head + (live ? ` · 남은 칸 ${num(d.cells - openedN)}` : ` · 연 칸 ${num(openedN)}`);
  const cols = pickCols(d.cells), byN = new Map(d.opened.map((o) => [o.n, o]));
  const grid = h('ol', { class: 'pick-grid ' + (cols <= 5 ? 'few' : cols <= 7 ? 'mid' : 'dense'), 'aria-label': `${num(d.cells)}칸 뽑기판`, dataset: { cols: String(cols) } });
  grid.style.setProperty('--cols', String(cols));
  let order = 0;
  for (let n = 1; n <= d.cells; n++) grid.append(pickCell(n, byN.get(n), d, fresh.has(n) ? order++ : -1));
  // 상품 줄: 진행 중이면 "남음 남은/전체"(다 나온 상품은 줄을 긋는다), 끝난 판이면 "나옴 나온/전체"
  const rows = d.prizes.map((p, i) => h('li', { class: live && !p.left ? 'gone' : null },
    h('i', { class: 'pp-k', 'aria-hidden': 'true', text: String(i + 1) }), h('b', { text: p.name }),
    h('span', { text: live ? `남음 ${num(p.left)}/${num(p.count)}` : `나옴 ${num(p.count - p.left)}/${num(p.count)}` })));
  const info = h('div', { class: 'pick-info' },
    rows.length || [...d.blank].length > 1 ? h('ul', { class: 'pick-prizes', 'aria-label': live ? '상품(남은 칸 / 전체 칸)' : '상품(나온 칸 / 전체 칸)' }, rows,
      h('li', { class: 'pp-blank' }, h('i', { class: 'pp-k', 'aria-hidden': 'true', text: '✕' }), h('b', { text: d.blank }))) : null,
    live && wins && !winsLeft ? h('p', { class: 'pick-note', text: '🏁 당첨 칸이 모두 나왔어요' }) : null);
  return { sum, grid, info };
}
function pickCard(d, fresh) {
  const { sum, grid, info } = pickParts(d, fresh);
  const sep = () => h('span', { class: 'pick-sep', 'aria-hidden': 'true', text: '·' });
  if (d.state === 'live') {
    return h('section', { class: 'pick live', 'aria-label': '지금 뽑기판' },
      h('div', { class: 'pick-in' },
        h('div', { class: 'pick-head' },
          h('p', { class: 'pick-kicker' }, h('span', { text: '🎁 지금 뽑기판' }), sep(), h('span', { class: 'pick-live', text: 'LIVE' })),
          h('h2', { class: 'pick-title', text: d.title }),
          h('p', { class: 'pick-sum', text: sum })),
        info, grid));
  }
  const day = pickDate(d.endedAt || d.updatedAt || d.startedAt);
  const det = h('details', { class: 'pick done', open: PICK.unfold.has(d.id) },
    h('summary', { class: 'pick-head' },
      h('p', { class: 'pick-kicker' }, h('span', { text: '🎁 지난 뽑기판' }), day ? [sep(), h('span', { text: day })] : null),
      h('h2', { class: 'pick-title', text: d.title }),
      h('p', { class: 'pick-sum', text: sum }),
      icon('right', 'pick-chev')),
    h('div', { class: 'pick-in' }, info, grid));
  det.addEventListener('toggle', () => { if (det.open) PICK.unfold.add(d.id); else PICK.unfold.delete(d.id); });
  return det;
}
// 칸 크기 재기: 그려진 너비 ÷ 열 수 → --cell(글자 크기가 따라간다), 아주 작으면 닉네임은 숨긴다(칸에 마우스를 올리면 title 로 보인다).
// 그다음 이름이 칸에 다 안 들어가는 칸은 표로(.key) — 상품 줄의 같은 표가 보이게 카드에 show-key · show-blank-key
function sizePickGrid(g) {
  const cols = Number(g.dataset.cols) || 6, gap = parseFloat(getComputedStyle(g).columnGap) || 0;
  const cell = (g.clientWidth - (cols - 1) * gap) / cols;
  if (!(cell > 0)) return;
  g.style.setProperty('--cell', cell.toFixed(1) + 'px');
  g.classList.toggle('tiny', cell < 46);
  const open = [...g.querySelectorAll('.pc.open')];
  for (const c of open) c.classList.remove('key');
  const cut = open.filter((c) => { const b = c.querySelector('.pc-p'); return b && (b.scrollHeight > b.clientHeight + 1 || b.scrollWidth > b.clientWidth + 1); });
  for (const c of cut) c.classList.add('key');
  const card = g.closest('.pick');
  card?.classList.toggle('show-key', cut.some((c) => c.classList.contains('win')));
  card?.classList.toggle('show-blank-key', cut.some((c) => c.classList.contains('blank')));
}
function paintPick(fresh = new Set()) {
  const slot = pickSlot(), d = PICK.data;
  PICK.ro?.disconnect();
  if (!d) { slot.hidden = true; slot.replaceChildren(); return; }
  const card = pickCard(d, fresh);
  slot.replaceChildren(card);
  slot.hidden = false;
  const g = card.querySelector('.pick-grid');
  if (!PICK.ro && typeof ResizeObserver === 'function') PICK.ro = new ResizeObserver((list) => { for (const e of list) sizePickGrid(e.target); });
  if (PICK.ro) PICK.ro.observe(g); else sizePickGrid(g);
  document.fonts?.ready?.then(() => { if (g.isConnected) sizePickGrid(g); });   // 글꼴이 늦게 오면 글자 너비가 바뀐다 → 다시 잰다
}
function setPick(next) {
  const prev = PICK.data, fresh = new Set();
  if (next && prev && prev.id === next.id && PICK.opened) for (const o of next.opened) if (!PICK.opened.has(o.n)) fresh.add(o.n);
  if (next?.state === 'done' && prev?.state === 'live' && prev.id === next.id) PICK.unfold.add(next.id);   // 보고 있던 판이 끝나면 펼친 채로
  PICK.data = next;
  PICK.opened = next ? new Set(next.opened.map((o) => o.n)) : null;
  paintPick(fresh);
}
function schedulePick() {
  clearTimeout(PICK.timer);
  PICK.timer = 0;
  if (document.visibilityState === 'hidden') return;
  PICK.timer = setTimeout(loadPick, PICK.data?.state === 'live' ? PICK_LIVE_MS : PICK_IDLE_MS);
}
async function loadPick() {
  clearTimeout(PICK.timer);
  PICK.timer = 0;
  if (PICK.busy || !ALBUM) return;
  PICK.busy = true;
  const ctl = new AbortController(), stop = setTimeout(() => ctl.abort(), 10000);
  try {
    // 주소 끝에 시간을 붙여 CDN 이 기억한 예전 파일을 피한다
    const r = await fetch(PUB + `snap/${ALBUM}/pick.json?t=${Date.now()}`, { cache: 'no-store', signal: ctl.signal });
    if (r.ok) {
      const text = await r.text();
      if (text !== PICK.raw) { const next = pickOf(JSON.parse(text)); PICK.raw = text; setPick(next); }
    } else if (r.status === 400 || r.status === 404) {   // 파일 없음(저장소는 400 으로 답하기도 한다)
      if (PICK.raw || PICK.data) { PICK.raw = ''; setPick(null); }
    }
    // 그 밖(잠깐 서버 문제)은 지난 판 그대로
  } catch { /* 인터넷 문제·읽지 못한 파일 — 지난 판 그대로 */ }
  finally { clearTimeout(stop); PICK.busy = false; schedulePick(); }
}
function startPick() {
  pickSlot();
  loadPick();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') loadPick();
    else { clearTimeout(PICK.timer); PICK.timer = 0; }
  });
}

// ---------- 시작 ----------
// 주인 기기인지(기기 서명으로 묻는다) + DJ 계정인지 → S.owner
async function checkOwner() {
  try {
    const me = await identity({ create: false });
    if (!me) ls.del('bj_owner');
    else {
      const r = await call('owner', { method: 'POST', body: await signed('me', { album: ALBUM }) });
      r.state === 'approved' ? ls.set('bj_owner', '1') : ls.del('bj_owner');
    }
  } catch { /* 인터넷 문제면 그대로 둔다 */ }
  syncOwner();
}
async function refresh(fresh = false) {
  try {
    const before = S.feed?.snapAt || 0;
    setFeed(await fetchFeed(fresh));
    if ((S.feed?.snapAt || 0) !== before) {
      if (!viewer) render();
      else {
        const id = viewer.dataset.post;
        render();
        // 댓글을 쓰고 있으면 큰 화면은 그대로 둔다(쓰던 칸·커서가 사라지지 않게)
        const typing = viewer.contains(document.activeElement) && document.activeElement.matches('textarea, input');
        if (!typing && findPost(id)) viewer.replaceChildren(viewerStage(findPost(id)));
      }
    }
  } catch (e) {
    if (!S.feed) { $('#app').replaceChildren(h('main', { class: 'wrap narrow' }, h('section', { class: 'card' }, h('h1', { text: '불러오지 못했어요' }), h('p', { text: e.message }), h('button', { class: 'btn primary', type: 'button', text: '다시 불러오기', onclick: () => refresh(true) })))); }
  }
}
// 방문자 수: 이 브라우저는 하루(한국 날짜)에 한 번만 센다. 주인 기기는 세지 않고 수만 본다.
const visitParts = () => ['오늘 ', h('b', { text: num(S.visits.today) }), h('span', { class: 'sep', text: '·' }), '전체 ', h('b', { text: num(S.visits.total) })];
async function countVisit() {
  try {
    const r = await call('visit', { method: 'POST', body: { album: ALBUM, vid: S.vid, peek: S.owner } });
    S.visits = { today: Number(r.today) || 0, total: Number(r.total) || 0 };
    const el = $('#visits');
    if (el) el.replaceChildren(...visitParts());
  } catch { /* 못 세도 화면은 그대로 */ }
}
function noAlbum(message) {
  $('#app').replaceChildren(h('main', { class: 'wrap narrow' }, h('section', { class: 'card' },
    h('h1', { text: '앨범을 찾을 수 없어요' }), h('p', { text: message }))));
}
(async function start() {
  // 처음 오는 브라우저는 앨범부터 알아낸다. 기억한 앨범이 있으면 바로 그리고 뒤에서 확인(바뀌었으면 다시 연다).
  if (!ALBUM) {
    const a = await resolveAlbum();
    if (!a) return noAlbum(a === null ? '주소를 다시 확인해 주세요.' : '인터넷 연결을 확인하고 다시 열어 주세요.');
    ALBUM = a; ls.set('bj_album', a);
  } else if (!LOCAL) {
    resolveAlbum().then((a) => {
      if (a === null) { ls.del('bj_album'); ls.del(feedKey()); location.reload(); }
      else if (a && a !== ALBUM) { ls.set('bj_album', a); location.reload(); }
    });
  }
  try { const cached = JSON.parse(ls.get(feedKey()) || 'null'); if (cached?.posts && (cached.album?.id || LEGACY) === ALBUM) S.feed = cached; } catch { /* 없음 */ }
  render();
  startPick();
  let pageReady;
  const membersDone = startMembers(new Promise((r) => { pageReady = r; }));
  await refresh();
  const p = param('p');
  if (p && findPost(p)) openViewer(p, { push: false });
  else if (p) history.replaceState(null, '', urlWith({ p: null }));
  pageReady();
  membersDone.catch(() => { /* 회원 없이도 */ }).then(letterStart);
  countVisit();
  checkOwner();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (Date.now() - (S.feed?.snapAt || 0) > 30000) refresh();
    if (S.letterInfo) refreshLetterInfo();
  });
})();
