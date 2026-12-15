// bakje-records · verify_jwt=false, 로그인은 기존 x-bj-session으로 확인한다.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { handler } from './handler.mjs';

const url = Deno.env.get('SUPABASE_URL')!;
const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {auth:{persistSession:false}});
async function checkPass(token: string) {
  const response = await fetch(url + '/functions/v1/bakje-billing', {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(9000),
    headers:{'Content-Type':'application/json', apikey:Deno.env.get('SUPABASE_ANON_KEY')!, 'x-bj-session':token},
    body: JSON.stringify({action:'munchkin-pass'})
  });
  return response.ok ? await response.json() : {ok:false,status:response.status};
}
Deno.serve(handler(db, checkPass));
