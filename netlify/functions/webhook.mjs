import {json,verify,same,signature,configured} from '../../lib/security.mjs';
export default async function(req){
  const url=new URL(req.url);
  if(req.method==='GET') {
    if(url.searchParams.get('hub.mode')==='subscribe' && same(url.searchParams.get('hub.verify_token'),process.env.META_VERIFY_TOKEN))return new Response(url.searchParams.get('hub.challenge')||'',{headers:{'Content-Type':'text/plain'}});
    return json({error:'Verificação inválida'},403);
  }
  if(req.method!=='POST')return json({error:'Método inválido'},405);
  if(!configured()) return json({error:'Integração não configurada'},503);
  const raw=await req.text();
  if(!verify(raw,req.headers.get('x-hub-signature-256'),process.env.META_APP_SECRET))return json({error:'Assinatura inválida'},401);
  let payload;
  try{payload=JSON.parse(raw)}catch{return json({error:'JSON inválido'},400)}
  const jobs=[];
  for(const entry of payload.entry||[])for(const change of entry.changes||[]){
    if(change.field!=='messages'||String(change.value?.metadata?.phone_number_id)!==process.env.WHATSAPP_PHONE_ID)continue;
    for(const m of change.value.messages||[]) if(m.id&&/^\d{6,20}$/.test(m.from||'')){
      jobs.push({id:m.id,from:m.from,timestamp:m.timestamp,type:m.type,text:m.type==='text'?{body:String(m.text?.body||'').slice(0,5000)}:undefined});
    }
  }
  if(!jobs.length)return json({ok:true});
  // URL de origem controlada pelo Netlify, nunca por dados do webhook.
  const base=process.env.URL || url.origin;
  const dest=new URL('/.netlify/functions/process-background',base);
  try{
    const responses=await Promise.all(jobs.map(job=>{
      const body=JSON.stringify(job);
      return fetch(dest,{method:'POST',headers:{'Content-Type':'application/json','x-worker-signature':signature(body,process.env.WORKER_SECRET)},body,signal:AbortSignal.timeout(8000)});
    }));
    if(responses.some(r=>!r.ok))return json({error:'Fila indisponível'},503);
    return json({ok:true});
  }catch{return json({error:'Fila indisponível'},503)}
}
