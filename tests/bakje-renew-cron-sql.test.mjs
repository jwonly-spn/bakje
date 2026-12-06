// Task 7: 예약 작업 bj-renew 마이그레이션 글 확인(적용하지 않음 — 파일 글만 본다)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const MIG = readFileSync(new URL('../supabase/migrations/20261207_bakje_renew_cron.sql', import.meta.url), 'utf8');
const SCHEMA = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
const code = (s) => s.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');

test('열쇠 bj_renew_cron: 없을 때만 gen_random_uuid 둘을 이어 넣음', () => {
  const c = code(MIG);
  assert.match(c, /insert into public\.junlive_secrets \(key, value\)/);
  assert.match(c, /select 'bj_renew_cron', replace\(gen_random_uuid\(\)::text, '-', ''\) \|\| replace\(gen_random_uuid\(\)::text, '-', ''\)/);
  assert.match(c, /where not exists \(select 1 from public\.junlive_secrets where key = 'bj_renew_cron'\)/);
});

test('cron.schedule bj-renew 10분마다 · 주소 · 머리말 · 본문 · 60000', () => {
  const c = code(MIG);
  assert.match(c, /cron\.schedule\('bj-renew', '\*\/10 \* \* \* \*'/);
  assert.ok(c.includes("url := 'https://aksegkhhugqvvaidgvro.supabase.co/functions/v1/bakje-billing/renew-run'"));
  assert.ok(c.includes("'Content-Type', 'application/json'"));
  assert.ok(c.includes("'x-renew-key', (select value from public.junlive_secrets where key = 'bj_renew_cron')"));
  assert.ok(c.includes("body := '{}'::jsonb"));
  assert.ok(c.includes('timeout_milliseconds := 60000'));
  assert.equal((c.match(/cron\.schedule\(/g) || []).length, 1);
});

test('끄는 법이 주석에 있음', () => {
  assert.match(MIG, /^--.*select cron\.unschedule\('bj-renew'\);/m);
  assert.ok(!code(MIG).includes('unschedule'));
});

test('열쇠 값 글자가 파일에 없음(32자 이상 16진 덩어리 없음)', () => {
  assert.ok(!/[0-9a-f]{32,}/i.test(MIG));
  assert.ok(!/[0-9a-f]{32,}/i.test(SCHEMA.slice(SCHEMA.indexOf('bj_renew_cron'))));
});

test('schema.sql: bj-renew 안내는 주석으로만(실제 cron.schedule 없음)', () => {
  assert.ok(SCHEMA.includes('bj-renew'));
  const live = code(SCHEMA);
  assert.ok(!live.includes('cron.schedule'), 'schema.sql 에 실제로 도는 cron.schedule 이 있으면 안 돼요');
  assert.ok(!live.includes('bj_renew_cron'));
});
