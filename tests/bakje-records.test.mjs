import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {readFileSync} from 'node:fs';
import {handler} from '../supabase/functions/bakje-records/handler.mjs';

const tokenA='a'.repeat(43),tokenB='b'.repeat(43);
const hash=s=>createHash('sha256').update(s).digest('hex');
const sample=gzipSync(JSON.stringify({stats:[[15,4,6]]})).toString('base64');
function fake(){
 const records=new Map(),members=new Map([[hash(tokenA),'a'],[hash(tokenB),'b']]);
 const db={async rpc(fn,{p_session,p_program,p_data}){
  assert.equal(fn,'bj_records_sync');
  const member=members.get(p_session);
  if(!member)return {data:{status:401}};
  const r=records.get(member)||{writes:0};
  if(p_data===null)return {data:{status:200,data:r[p_program]??null}};
  if(r.writes>=3)return {data:{status:429}};
  r[p_program]=p_data;r.writes++;records.set(member,r);
  return {data:{status:200,left:3-r.writes}};
 }};
 const pass={ok:true,active:true};
 const run=handler(db,()=>pass);
 const call=async(token,body={})=>{
  const res=await run(new Request('https://fake.invalid/',{method:'POST',headers:{'x-bj-session':token},body:JSON.stringify({action:'download',program:'bot',...body})}));
  return {...await res.json(),status:res.status};
 };
 return {call,pass};
}
test('가짜 Supabase에서 계정과 프로그램별 분리, 소유자 위조 거절',async()=>{
 const {call}=fake();
 assert.equal((await call(tokenA,{action:'upload',data:sample})).left,2);
 assert.equal((await call(tokenA)).data,sample);
 assert.equal((await call(tokenA,{program:'live'})).data,null);
 assert.equal((await call(tokenB)).data,null);
 assert.equal((await call(tokenB,{member:'a'})).status,400);
 assert.equal((await call('x'.repeat(43))).status,401);
});
test('무료 기간과 만료, 하루 합산 상한과 용량 상한',async()=>{
 const {call,pass}=fake();pass.active=false;
 assert.equal((await call(tokenA)).status,403);
 pass.free=true;
 const upload={action:'upload',data:sample};
 assert.equal((await call(tokenA,{...upload,data:'x'.repeat(32769)})).status,413);
 for(const program of ['bot','live','live'])assert.equal((await call(tokenA,{...upload,program})).status,200);
 assert.equal((await call(tokenA,upload)).status,429);
 assert.equal((await call(tokenB,upload)).status,200);
});
test('표 직접 접근과 회원 번호 입력 금지, 동시 요청은 SQL에서 제한',()=>{
 const sql=readFileSync(new URL('../supabase/migrations/20261215_bakje_records.sql',import.meta.url),'utf8');
 for(const clause of ['enable row level security','with check (member =','where member=who','s.token=p_session','from public, anon, authenticated','on conflict(member) do update','r.writes<3','Asia/Seoul'])assert.ok(sql.includes(clause));
});
