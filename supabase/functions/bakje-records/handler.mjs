// 앱 로그인 세션과 기존 이용권 확인 결과만 사용한다.
const errors={400:'보관할 기록을 확인해 주세요.',401:'다시 로그인해 주세요.',403:'PLUS 이용권을 확인해 주세요.',
 413:'보관 용량을 넘었어요.',429:'오늘은 세 번 모두 올렸어요. 내일 다시 시도해 주세요.',503:'서버 보관 준비 중'};
function reply(status,body={}){
 return Response.json(status===200?{ok:true,...body}:{ok:false,error:errors[status]}, {status,headers:{'Cache-Control':'no-store'}});
}
async function hash(token){
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token));
 return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}
export function handler(db,checkPass){
 return async req=>{
  if(req.method!=='POST')return reply(400);
  const token=req.headers.get('x-bj-session')||'';
  if(!/^[-_A-Za-z0-9]{43}$/.test(token))return reply(401);
  let b;
  try{
   let size=0,body='';
   for await(const bytes of req.body){
    if((size+=bytes.length)>34000)return reply(413);
    body+=new TextDecoder().decode(bytes);
   }
   b=JSON.parse(body);
  }catch{return reply(400);}
  if(!['bot','live'].includes(b?.program)||!['upload','download'].includes(b.action)||
    Object.keys(b).some(k=>!['action','program','data'].includes(k)))return reply(400);
  const input=b.action==='upload'?b.data:null;
  if(b.action==='upload'){
   if(typeof input!=='string'||!input||input.length>32768)return reply(413);
   if(!/^H4sI[A-Za-z0-9+/]+={0,2}$/.test(input)||input.length%4)return reply(400);
  }
  try{
   const pass=await checkPass(token);
   if(!pass.ok)return reply([401,403].includes(pass.status)?pass.status:503);
   if(pass.free!==true&&pass.active!==true)return reply(403);
   const {data,error}=await db.rpc('bj_records_sync',{p_session:await hash(token),p_program:b.program,p_data:input});
   if(error||!data)return reply(503);
   if(data.status!==200)return reply(errors[data.status]?data.status:503);
   return reply(200,input===null?{data:data.data}:{left:data.left});
  }catch{return reply(503);}
 };
}
