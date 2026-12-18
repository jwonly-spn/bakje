// 추억앨범 휴대폰 본인인증 다시 켬(2026-12-18 — 11/18 사용자 "가입할 때 한 번만", 12/18 "켜 줘").
// KG이니시스 통합인증(포트원 V2). 새 회원은 가입 때 한 번, 인증 없이 가입한 회원은 다음 로그인 때 한 번.
// 로그인 자체는 막지 않는다(먼치킨 봇·무무스튜디오 로그인은 그대로). 결제(bakje-billing)는 건드리지 않는다.
// node --test tests/bakje-verify-on.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const app = read('docs', 'app.js');
const bakje = read('supabase', 'functions', 'bakje', 'index.ts');
const social = read('supabase', 'functions', 'bakje-social', 'index.ts');
const billing = read('supabase', 'functions', 'bakje-billing', 'index.ts');

// 한 case 블록(다음 case 전까지)
const caseOf = (src, name) => {
  const i = src.indexOf(`case '${name}': {`);
  assert.ok(i >= 0, name + ' 이 없어요');
  const j = src.indexOf("\n    case '", i + 10);
  return src.slice(i, j < 0 ? undefined : j);
};

test('서버: VERIFY_ON = true · 비밀 값이 없으면 503(410 아님)', () => {
  assert.ok(bakje.includes('const VERIFY_ON = true;'));
  assert.ok(!bakje.includes('VERIFY_GONE'));
  assert.ok(bakje.includes("const verifyReady = () => VERIFY_ON && Boolean(env('PORTONE_API_SECRET') && env('PORTONE_STORE_ID') && env('PORTONE_CHANNEL_KEY'));"));
  for (const c of ['verify-start', 'find-start']) assert.ok(caseOf(bakje, c).includes('throw fail(503, VERIFY_WAIT)'), c);
});

test('서버: members-config 가 본인인증 창 값(storeId·channelKey)을 돌려준다 — API 비밀 값은 안 보낸다', () => {
  const line = bakje.split('\n').find((l) => l.includes("route === 'members-config'"));
  assert.ok(line.includes("verify: verifyReady() ? { storeId: env('PORTONE_STORE_ID'), channelKey: env('PORTONE_CHANNEL_KEY') } : null"));
  assert.ok(line.includes('age14: true'));
  assert.ok(!line.includes('PORTONE_API_SECRET'));
});

test('서버: 같은 사람 값은 CI 먼저, 없으면 DI · 만 14세는 인증 생년월일로 다시 본다', () => {
  assert.ok(bakje.includes("typeof c.ci === 'string' && c.ci.length >= 10 ? 'ci:' + c.ci : typeof c.di === 'string' && c.di.length >= 10 ? 'di:' + c.di"));
  assert.ok(bakje.includes("if (age < MIN_AGE) throw fail(403, '만 14세 이상만 가입할 수 있어요.');"));
  // CI·DI 둘 다 없으면(카카오 인증서) 받지 않고 다른 방법을 안내한다 — 이름·생년월일·전화번호로 만든 값은 남기지 않는다(개인정보처리방침과 같게)
  assert.ok(bakje.includes("if (!who) throw fail(400, '카카오 인증서로는 본인인증을 마칠 수 없어요."));
  assert.ok(!/person2/.test(bakje));
});

test('서버: 댓글·신고·앨범 연결은 본인인증한 회원만 · 쫓아내면 같은 사람 값도 막는다', () => {
  assert.ok(/if \(me\.state === 'banned'\) return 'banned';\r?\n  if \(!me\.verified\) return 'verify';/.test(bakje));
  assert.ok(/if \(me\.state === 'banned'\) return 'banned';\r?\n  if \(!me\.verified\) return 'verify';/.test(social), 'bakje-social 댓글도');
  assert.ok(social.includes("verify: '본인인증을 하면 댓글을 달 수 있어요.'"));
  assert.ok(caseOf(bakje, 'report').includes("if (!me.verified) throw fail(403, '본인인증을 하면 신고할 수 있어요.');"));
  assert.ok(caseOf(bakje, 'album-claim').includes("if (!me.verified) throw fail(403, '본인인증을 먼저 해 주세요.');"));
  assert.ok(bakje.includes("if (m.person) await q(db.from('bj_banned_people').upsert({ person: m.person, at: now, note: text(b.note, 200, '메모') }));"));
});

test('서버: 로그인·가입·카카오는 본인인증으로 막지 않는다(먼치킨 봇·무무스튜디오 로그인 그대로)', () => {
  for (const c of ['login', 'signup', 'ticket']) assert.ok(!caseOf(bakje, c).includes('verified'), c);
  // 가입 때 만 14세 체크는 그대로
  assert.ok(caseOf(bakje, 'signup').includes('if (b.age14 !== true)'));
  assert.ok(bakje.includes("if (!m && !age14) return redirect(back + '#bjlogin-error=age14');"));
});

test('결제(bakje-billing)는 이번에 건드리지 않았다 — 본인인증 게이트 없음', () => {
  assert.ok(!billing.includes('me.verified'));
});

test('사이트: 가입 → 본인인증 → 닉네임(3단계) · 만 14세 체크 칸 그대로', () => {
  assert.ok(app.includes("['가입', '본인인증', '닉네임']"));
  assert.ok(/toast\('가입했어요'\);\s+verifyAsked\(\);\s+showStep\('verify', \{ join: true \}\);/.test(app));
  assert.ok(app.includes("memberCall('signup', { loginId, password: pw.value, agree: true, age14: true })"));
  assert.ok(app.includes("const age = ageBox('s-age14');"));
  assert.ok(app.includes('verify(x) {'));
  assert.ok(app.includes("bypass: { inicisUnified: { flgFixedUser: 'N' } }"));
});

test('사이트: 인증 안 한 회원은 로그인 때 한 번 · 이미 로그인해 있으면 이 브라우저에서 한 번', () => {
  assert.ok(app.includes("if (S.me && !S.me.verified) { verifyAsked(); openAccount('verify', { join: !S.me.nickname }); }"));
  assert.ok(app.includes("if (!RETURN && !back) askVerifyOnce();"));
  assert.ok(app.includes("ls.get(verifyAskedKey()) === '1'"));
});

test('사이트: 본인인증 마무리도 bakje 로(bakje-verify 안 씀) · 찾기는 본인인증으로 · 휴대폰은 ?bjverify=1 로 돌아온다', () => {
  assert.ok(!app.includes("'/functions/v1/bakje-verify/'"));
  assert.ok(app.includes("try { return await call('member', { method: 'POST', body: { action, ...body }, session: auth }); }"));
  assert.ok(app.includes("new Set(['signup', 'login', 'ticket', 'find-start', 'find-done', 'reset'])"));
  assert.ok(app.includes("redirectUrl: location.origin + location.pathname + '?bjverify=1'"));
  assert.ok(app.includes("if (q.get('bjverify') !== '1') return null;"));
  assert.ok(app.includes("memberCall('find-done', { id })"));
  assert.ok(app.includes('found(x) {'));
});

test('사이트: 댓글 칸·말풍선·내 정보에 본인인증 할 일', () => {
  assert.ok(app.includes("if (state === 'verify') return [cta('본인인증하고 댓글 달기'"));
  assert.ok(app.includes("else if (why === 'verify') openAccount('verify', {});"));
  assert.ok(app.includes("row('본인인증', m.verified"));
  assert.ok(app.includes('const todo = !S.me.verified || !S.me.nickname;'));
});
