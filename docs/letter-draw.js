// 추억앨범 편지 → 스푼 방송 배경 그림(1080×1920 JPEG, 2026-12-09).
// 송출(app/public, 편지함 탭의 [배경으로]·[사진 저장])과 추억앨범 사이트(박제관 docs, DJ 의 [사진 저장])가 같은 파일을 쓴다.
// 원본은 본 줄 app/public/letter-draw.js — 사이트 사본은 `node tools/sync-letter-draw.mjs` 로만 바꾼다(손으로 고치지 않기).
// 일반 스크립트(모듈 아님): globalThis.LetterDraw 를 만든다. 계산(plan·wrapLines·when·label)은 캔버스 없이 돈다(시험이 vm 으로 부름).
// 모양(시안 기획\추억앨범편지함-20261209\시안 · 12/9 사용자 "사진도 크게 보여야"): 사진이 있으면 사진은 늘 화면 가득 크게(photo — 자르지 않음,
// 남는 곳은 흐린 같은 사진). 글이 두 줄까지면 사진 위쪽 이름표 칸에 함께(한 장), 길면 글 배경(text — 편지지 줄 + 오른쪽 위 작은 사진)을 둘째 장으로.
// 글은 채팅 위 안전 구역(위 230~980)에.
(function (root) {
  'use strict';
  const SIZE = Object.freeze({ w: 1080, h: 1920 });
  const SAFE = Object.freeze({ top: 230, bottom: 980 });
  const PAPERS = Object.freeze({
    cream: Object.freeze({ bg: '#fbf3e4', rule: '#ecdfc6' }),
    rose: Object.freeze({ bg: '#fdebef', rule: '#f2cfd8' }),
    sky: Object.freeze({ bg: '#e8f1fb', rule: '#cddff1' }),
    lilac: Object.freeze({ bg: '#f1ecfb', rule: '#ddd2f2' }),
    mint: Object.freeze({ bg: '#e7f5ee', rule: '#c9e7d8' }),
  });
  const INK = '#3b332b', SUB = '#8a7c6c', FOOT = '#a3927e';
  const TEXT_LH = 1.64;
  // 사진 위 이름표 칸(왼쪽 40 · 폭 1000 까지): 이름표 한 줄 + 짧은 글 두 줄까지(40px, 줄 높이 1.45)
  const CAP = { x: 40, maxW: 1000, pad: 27, px: 40, lh: 1.45, lines: 2 };
  // 글 배경(시안 B-2): 머리(손글씨 92px) · 받은 때 · 글 칸은 430 부터 안전 구역 끝까지
  const TEXT_BOX = { x: 86, w: 908, y: 430, h: SAFE.bottom - 430 };

  const clean = (s) => String(s == null ? '' : s).replace(/\r\n?/g, '\n').trim();
  // 띄어쓰기 단위로 끊고(낱말 안은 안 끊음), 한 낱말이 한 줄보다 길면 글자 단위로. 줄바꿈 글자는 지킨다.
  function wrapLines(text, maxWidth, widthOf) {
    const out = [];
    for (const para of clean(text).split('\n')) {
      if (!para.trim()) { out.push(''); continue; }
      let line = '';
      for (const word of para.split(/ +/)) {
        if (!word) continue;
        const cand = line ? line + ' ' + word : word;
        if (widthOf(cand) <= maxWidth) { line = cand; continue; }
        if (line) { out.push(line); line = ''; }
        if (widthOf(word) <= maxWidth) { line = word; continue; }
        for (const ch of word) {
          if (!line || widthOf(line + ch) <= maxWidth) line += ch;
          else { out.push(line); line = ch; }
        }
      }
      if (line) out.push(line);
    }
    return out;
  }

  const fits = (text, box, px, lh, widthOf) => wrapLines(text, box.w, (s) => widthOf(s, px)).length * px * lh <= box.h;

  // 몇 장으로 갈지: 사진은 늘 크게 한 장 · 글이 사진 위 칸에 두 줄까지 들어가면 거기에(caption), 아니면 글 배경을 둘째 장으로.
  // 글 배경 글씨 크기는 54 에서 2씩 줄이되 40 아래로는 안 줄인다(설계 5).
  function plan(letter, widthOf) {
    const text = clean(letter && letter.text);
    const hasPhoto = Boolean(letter && letter.hasPhoto);
    let textPx = 40;
    for (let px = 54; px > 40; px -= 2) if (fits(text, TEXT_BOX, px, TEXT_LH, widthOf)) { textPx = px; break; }
    if (!hasPhoto) return { pages: ['text'], caption: false, textPx };
    if (!text) return { pages: ['photo'], caption: false, textPx };
    if (wrapLines(text, CAP.maxW - CAP.pad * 2, (t) => widthOf(t, CAP.px)).length <= CAP.lines) return { pages: ['photo'], caption: true, textPx };
    return { pages: ['photo', 'text'], caption: false, textPx };
  }

  function label(letter) {
    const name = String((letter && letter.name) || '').trim();
    if (!name || (letter && letter.kind) === 'anon') return { title: '📮 익명의 편지', tag: '📮 익명으로 온 사진' };
    return { title: `📮 ${name}님의 편지`, tag: `📮 ${name}님이 보낸 사진` };
  }

  // 서울 시각 "12월 9일 밤 10:24"
  function when(ms) {
    const d = new Date(Number(ms) + 9 * 3600 * 1000);
    const h = d.getUTCHours();
    const part = h < 6 ? '새벽' : h < 11 ? '아침' : h < 17 ? '낮' : h < 20 ? '저녁' : '밤';
    return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 ${part} ${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  }

  // ── 그리기(캔버스) ──
  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  const dims = (img) => ({ w: img.naturalWidth || img.videoWidth || img.width || 1, h: img.naturalHeight || img.videoHeight || img.height || 1 });
  function cover(ctx, img, x, y, w, h) {
    const d = dims(img), s = Math.max(w / d.w, h / d.h), sw = w / s, sh = h / s;
    ctx.drawImage(img, (d.w - sw) / 2, (d.h - sh) / 2, sw, sh, x, y, w, h);
  }
  function smooth(ctx) { ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; }
  // 흐린 같은 사진 바탕(밝기 62%). ctx.filter 가 되면 blur, 안 되면(옛 사파리) 작게 줄였다 키워서 흐리게.
  function blurBack(ctx, photo, makeCanvas) {
    ctx.fillStyle = '#111';
    ctx.fillRect(0, 0, SIZE.w, SIZE.h);
    if (!photo) return;
    smooth(ctx);
    let done = false;
    try {
      ctx.filter = 'blur(48px)';
      if (ctx.filter === 'blur(48px)') { cover(ctx, photo, -80, -80, SIZE.w + 160, SIZE.h + 160); done = true; }
    } catch { /* 옛 브라우저 */ }
    try { ctx.filter = 'none'; } catch { /* 없음 */ }
    if (!done) {
      const a = makeCanvas(54, 96), b = makeCanvas(216, 384);
      const ac = a.getContext('2d'), bc = b.getContext('2d');
      smooth(ac); smooth(bc);
      cover(ac, photo, 0, 0, 54, 96);
      bc.drawImage(a, 0, 0, 216, 384);
      ctx.drawImage(b, 0, 0, SIZE.w, SIZE.h);
    }
    ctx.fillStyle = 'rgba(0,0,0,.38)';
    ctx.fillRect(0, 0, SIZE.w, SIZE.h);
  }
  function ellipsize(ctx, s, maxW) {
    if (ctx.measureText(s).width <= maxW) return s;
    const ch = [...s];
    while (ch.length && ctx.measureText(ch.join('') + '…').width > maxW) ch.pop();
    return ch.join('') + '…';
  }
  // 손글씨 머리 글: 큰 크기부터 줄여 maxW 에 맞추고, 그래도 넘치면 … 로
  function fitTitle(ctx, s, pen, from, to, maxW) {
    let px = from;
    for (; px > to; px -= 2) { ctx.font = `${px}px ${pen}`; if (ctx.measureText(s).width <= maxW) break; }
    ctx.font = `${px}px ${pen}`;
    return { text: ellipsize(ctx, s, maxW), px };
  }
  function lines(ctx, text, box, px, lh, body) {
    ctx.font = `600 ${px}px ${body}`;
    ctx.fillStyle = INK;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const step = px * lh, pad = (step - px) / 2;
    wrapLines(text, box.w, (s) => ctx.measureText(s).width).forEach((t, i) => ctx.fillText(t, box.x, box.y + i * step + pad));
  }

  function drawPhoto(ctx, l, photo, f, makeCanvas, caption) {
    blurBack(ctx, photo, makeCanvas);
    const d = dims(photo), s = Math.min(SIZE.w / d.w, 1440 / d.h);
    const w = Math.round(d.w * s), h = Math.round(d.h * s);
    const top = h <= SAFE.bottom - SAFE.top ? SAFE.top + Math.round((SAFE.bottom - SAFE.top - h) / 2) : 215;
    smooth(ctx);
    ctx.drawImage(photo, Math.round((SIZE.w - w) / 2), top, w, h);
    // 이름표(+ 짧은 글 두 줄까지): 사진 위쪽 왼편 흰 칸
    const inner = CAP.maxW - CAP.pad * 2;
    ctx.font = `700 ${CAP.px}px ${f.body}`;
    const tag = ellipsize(ctx, label(l).tag, inner);
    let cw = ctx.measureText(tag).width;
    ctx.font = `600 ${CAP.px}px ${f.body}`;
    const cap = caption ? wrapLines(l.text, inner, (t) => ctx.measureText(t).width).slice(0, CAP.lines) : [];
    for (const t of cap) cw = Math.max(cw, ctx.measureText(t).width);
    const step = CAP.px * CAP.lh, tx = CAP.x, ty = top + 24;
    const ch = cap.length ? 18 + step + 8 + cap.length * step + 18 : 70;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.25)'; ctx.shadowBlur = 30; ctx.shadowOffsetY = 8;
    ctx.fillStyle = 'rgba(255,255,255,.93)';
    rr(ctx, tx, ty, Math.ceil(cw) + CAP.pad * 2, ch, cap.length ? 30 : 35);
    ctx.fill();
    ctx.restore();
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.font = `700 ${CAP.px}px ${f.body}`;
    ctx.fillStyle = cap.length ? SUB : INK;
    ctx.fillText(tag, tx + CAP.pad, cap.length ? ty + 18 + step / 2 : ty + 36);
    ctx.font = `600 ${CAP.px}px ${f.body}`;
    ctx.fillStyle = INK;
    cap.forEach((t, i) => ctx.fillText(t, tx + CAP.pad, ty + 18 + step + 8 + i * step + step / 2));
  }

  function drawText(ctx, l, photo, px, f) {
    const paper = PAPERS[l.paper] || PAPERS.cream;
    ctx.fillStyle = paper.bg;
    ctx.fillRect(0, 0, SIZE.w, SIZE.h);
    ctx.fillStyle = paper.rule;
    for (let y = 118; y < SIZE.h; y += 91) ctx.fillRect(0, y, SIZE.w, 3);
    const g = ctx.createLinearGradient(0, 0, 0, 230);
    g.addColorStop(0, 'rgba(59,51,43,.32)'); g.addColorStop(1, 'rgba(59,51,43,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, SIZE.w, 230);
    if (photo) {
      ctx.save();
      ctx.translate(SIZE.w - 86 - 85, 222 + 100);
      ctx.rotate(5 * Math.PI / 180);
      ctx.shadowColor = 'rgba(0,0,0,.18)'; ctx.shadowBlur = 20; ctx.shadowOffsetY = 6;
      ctx.fillStyle = '#fff';
      rr(ctx, -85, -100, 170, 200, 14);
      ctx.fill();
      ctx.shadowColor = 'transparent';
      smooth(ctx);
      cover(ctx, photo, -75, -90, 150, 180);
      ctx.restore();
    }
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    const t = fitTitle(ctx, label(l).title, f.pen, 92, 70, photo ? TEXT_BOX.w - 210 : TEXT_BOX.w);
    ctx.fillStyle = INK;
    ctx.fillText(t.text, TEXT_BOX.x, 232 + (92 - t.px) / 2);
    ctx.font = `32px ${f.body}`;
    ctx.fillStyle = SUB;
    ctx.fillText(when(l.at), TEXT_BOX.x, 232 + 92 + 14);
    lines(ctx, l.text, TEXT_BOX, px, TEXT_LH, f.body);
    ctx.font = `30px ${f.body}`;
    ctx.fillStyle = FOOT; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('추억앨범 편지함', SIZE.w / 2, SIZE.h - 70);
  }

  // letter: {kind, name, text, paper, at(받은 때 ms)} · photo: 그릴 수 있는 그림(ImageBitmap·img) 또는 null
  // fonts: {pen, body} = CSS 글꼴 이름 목록(송출 'JunPen'·'JunSans', 사이트 '"Nanum Pen Script"'·'"Pretendard Variable"')
  async function draw(letter, opts) {
    const o = opts || {};
    const photo = o.photo || null;
    const makeCanvas = o.makeCanvas || ((w, h) => Object.assign(root.document.createElement('canvas'), { width: w, height: h }));
    const f = { pen: `${(o.fonts && o.fonts.pen) || 'cursive'}, sans-serif`, body: `${(o.fonts && o.fonts.body) || 'sans-serif'}, sans-serif` };
    const fontSet = root.document && root.document.fonts;
    if (fontSet && fontSet.load) {
      try { await Promise.all([fontSet.load(`66px ${f.pen}`, '편지'), fontSet.load(`600 40px ${f.body}`, '편지')]); } catch { /* 없으면 대신 글꼴 */ }
    }
    const pd = photo ? dims(photo) : null;
    const l = { ...letter, text: clean(letter && letter.text), hasPhoto: Boolean(photo), photoW: pd ? pd.w : 0, photoH: pd ? pd.h : 0 };
    const probe = makeCanvas(8, 8).getContext('2d');
    const p = plan(l, (s, px) => { probe.font = `600 ${px}px ${f.body}`; return probe.measureText(s).width; });
    const out = [];
    for (const kind of p.pages) {
      const canvas = makeCanvas(SIZE.w, SIZE.h);
      const ctx = canvas.getContext('2d');
      if (kind === 'photo') drawPhoto(ctx, l, photo, f, makeCanvas, p.caption);
      else drawText(ctx, l, photo, p.textPx, f);
      out.push({ kind, canvas });
    }
    return out;
  }

  // 방송 배경 한도(엔진 임시 배경 4MB) 안으로: 품질 0.9 에서 0.05 씩 낮춘다
  async function toJpeg(canvas, maxBytes) {
    const max = Number(maxBytes) > 0 ? Number(maxBytes) : 3600000;
    let blob = null;
    for (let q = 90; q >= 45; q -= 5) {
      blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', q / 100));
      if (blob && blob.size <= max) return blob;
    }
    return blob;
  }

  const api = Object.freeze({ SIZE, SAFE, PAPERS, label, when, wrapLines, plan, draw, toJpeg });
  root.LetterDraw = api;
  if (typeof module === 'object' && module && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
