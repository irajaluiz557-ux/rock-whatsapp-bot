const version=()=>process.env.GRAPH_VERSION;
const endpoint=(suffix='messages')=> 'https://graph.facebook.com/'+version()+'/'+process.env.WHATSAPP_PHONE_ID+'/'+suffix;
const headers=()=>({Authorization:'Bearer '+process.env.WHATSAPP_TOKEN});
async function result(r){
  const payload=await r.json().catch(()=>({}));
  if(!r.ok) throw Error('Meta HTTP '+r.status+' / código '+(payload.error?.code||'desconhecido'));
  return payload;
}
export async function send(to,type,value){
  const message=type==='text'?{body:value,preview_url:false}:/^\d+$/.test(value)?{id:value}:{link:value};
  return result(await fetch(endpoint(),{method:'POST',headers:{...headers(),'Content-Type':'application/json'},body:JSON.stringify({messaging_product:'whatsapp',to,type,[type]:message}),signal:AbortSignal.timeout(25000)}));
}
export async function upload(file){
  const form=new FormData();
  form.set('messaging_product','whatsapp');form.set('file',file);form.set('type',file.type);
  return result(await fetch(endpoint('media'),{method:'POST',headers:headers(),body:form,signal:AbortSignal.timeout(40000)}));
}
export async function notify(lead){
  if(!process.env.TELEGRAM_BOT_TOKEN||!process.env.TELEGRAM_CHAT_ID)return false;
  const text='🔔 Venda pendente — Rock\nCliente: '+(lead.name||'Sem nome')+'\nValor: R$ '+Number(lead.price).toFixed(2).replace('.',',')+'\nConfira o pagamento no seu painel Netlify.';
  const r=await fetch('https://api.telegram.org/bot'+process.env.TELEGRAM_BOT_TOKEN+'/sendMessage',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:process.env.TELEGRAM_CHAT_ID,text}),signal:AbortSignal.timeout(10000)});
  if(!r.ok) throw Error('Telegram HTTP '+r.status);
  return true;
}
