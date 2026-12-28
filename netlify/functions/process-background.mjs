import {createHash,randomUUID} from 'node:crypto';
import {db,read,config,cas,leadKey} from '../../lib/store.mjs';
import {next,expand} from '../../lib/flow.mjs';
import {verify,configured} from '../../lib/security.mjs';
import {send,notify} from '../../lib/meta.mjs';
const delay=(a,b=a)=>new Promise(r=>setTimeout(r,1000*(a+Math.random()*(b-a))));
export default async function(req){
  if(req.method!=='POST'||!configured())return;
  const raw=await req.text();
  if(!verify(raw,req.headers.get('x-worker-signature'),process.env.WORKER_SECRET))return;
  const msg=JSON.parse(raw);
  if(!msg.id||!/^\d{6,20}$/.test(msg.from))return;
  const dedup='event/'+createHash('sha256').update(msg.id).digest('hex');
  if(!(await db().setJSON(dedup,{at:Date.now()},{onlyIfNew:true})).modified)return;
  const key=leadKey(msg.from);
  const cfg=await config();
  const old=await read(key);
  const plan=next(old?.data,msg,cfg);
  if(!plan)return;
  const run=randomUUID();
  const lead={id:msg.from,name:plan.name||old?.data.name||'',price:old?.data.price??cfg.price,createdAt:old?.data.createdAt||Date.now(),updatedAt:Date.now(),stage:plan.steps.length?'sending':plan.stage,run,notice:old?.data.notice||null};
  if(!(await cas(key,lead,old)))return; // outro evento/operador já assumiu
  if(!plan.steps.length)return;
  const own=async()=>{const e=await read(key);return e?.data.stage==='sending'&&e.data.run===run?e:null};
  try{
    for(let i=0;i<plan.steps.length;i++){
      const step=plan.steps[i];
      if(!old&&i===0) await delay(cfg.initialMin,cfg.initialMax);
      else if(i>0&&plan.steps[i-1].type==='audio')await delay(cfg.mediaDelay);
      else await delay(cfg.replyMin,cfg.replyMax);
      const current=await config();
      if(!await own())return;
      if(!current.enabled){
        const e=await own();if(e)await cas(key,{...e.data,stage:'manual',updatedAt:Date.now(),notice:'Bot pausado durante envio.'},e);
        return;
      }
      const value=step.type==='text'?expand(step.value,{...cfg,price:lead.price},lead):step.value;
      await send(lead.id,step.type,value);
    }
    const e=await own();
    if(!e)return;
    const final={...e.data,stage:plan.stage,updatedAt:Date.now(),...(plan.stage==='pending'?{pendingAt:Date.now(),notice:'Pix enviado. Aguardando confirmação.'}:{})};
    if(!await cas(key,final,e))return;
    if(plan.stage==='pending'&&cfg.notifications){
      try{await notify(final)}catch{const entry=await read(key);if(entry?.data.stage==='pending')await cas(key,{...entry.data,notice:'Pix enviado; alerta Telegram não entregue.'},entry)}
    }
  }catch(error){
    const e=await own();
    if(e)await cas(key,{...e.data,stage:'manual',notice:'Falha no envio; revise a integração e assuma manualmente.',updatedAt:Date.now()},e);
    console.error('Processamento interrompido:',error.message);
  }
}
