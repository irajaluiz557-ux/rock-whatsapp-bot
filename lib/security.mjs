import {createHmac,timingSafeEqual,createHash} from 'node:crypto';
export const json=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
export function same(a,b){
  if(typeof a!=='string'||typeof b!=='string'||!a||!b)return false;
  return timingSafeEqual(createHash('sha256').update(a).digest(),createHash('sha256').update(b).digest());
}
export const validAdmin=req=>same(req.headers.get('authorization'),'Bearer '+process.env.ADMIN_PASSWORD)&&Boolean(process.env.ADMIN_PASSWORD)&&process.env.ADMIN_PASSWORD.length>=16;
export const signature=(raw,key)=>'sha256='+createHmac('sha256',key).update(raw).digest('hex');
export const verify=(raw,sig,key)=>Boolean(key)&&same(sig,signature(raw,key));
export const configured=()=>['ADMIN_PASSWORD','WHATSAPP_TOKEN','WHATSAPP_PHONE_ID','META_APP_SECRET','META_VERIFY_TOKEN','GRAPH_VERSION','WORKER_SECRET'].every(k=>Boolean(process.env[k])) && (process.env.ADMIN_PASSWORD||'').length>=16 && (process.env.WORKER_SECRET||'').length>=32;
