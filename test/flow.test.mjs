import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults,next,configFrom,expand,freshAfter,matchesTrigger,timestampSeconds,delivered,extractName,affirmative,waitForReceipt} from '../lib/flow.mjs';
import {signature,verify,same} from '../lib/security.mjs';
const now=Date.now(),cfg={...defaults,enabled:true,enabledAt:now-5000,audio:'123456',video:'234567'};
const msg=(body,time=now)=>({type:'text',timestamp:Math.floor(time/1000),text:{body}});
const wait=stage=>({stage,awaitingAt:now-3000});
test('nenhum contato sem o gatilho exato recebe a primeira mensagem',()=>{
 for(const t of ['Oi','Bom dia','Olá! Posso ter mais informações sobre isso?','Sim',cfg.trigger+'!'])assert.equal(next(null,msg(t),cfg,now),null);
 assert.equal(next(null,msg(cfg.trigger),{...cfg,enabled:false},now),null);
 assert.equal(next(null,msg(cfg.trigger,now-360000),cfg,now),null);
 assert.equal(next(null,msg(cfg.trigger,now-6000),cfg,now),null);
});
test('áudio e vídeo exigem entrega; perguntas em mensagens separadas',()=>{
 const a=next(null,msg(cfg.trigger),cfg,now);
 assert.deepEqual(a,{stage:'name',steps:[{type:'audio',value:cfg.audio,delivery:true},{type:'text',value:cfg.askName}]});
 assert.equal(delivered(0),false);assert.equal(delivered(1),false);assert.equal(delivered(2),true);assert.equal(delivered(3),true);
 const b=next(wait('name'),msg('Meu nome é João Silva'),cfg,now);
 assert.equal(b.name,'João Silva');assert.equal(b.stage,'confirm');
 assert.deepEqual(b.steps,[{type:'text',value:cfg.nameReply},{type:'video',value:cfg.video,delivery:true},{type:'text',value:cfg.videoText1},{type:'text',value:cfg.videoText2},{type:'text',value:cfg.askPix}]);
 assert.match(expand(b.steps[0].value,cfg,{name:b.name}),/Ótimo João Silva/);
});
test('somente sim claro autoriza Pix separado em quatro mensagens',()=>{
 for(const t of ['sim','Sim!','Pode mandar','Sim, pode enviar','claro']){
  const a=next(wait('confirm'),msg(t),cfg,now);assert.equal(a.stage,'pending');
  assert.deepEqual(a.steps.map(x=>x.value),[cfg.pixIntro,cfg.pixLabel,cfg.pix,cfg.pixFinal]);
 }
 for(const t of ['quanto custa','Sim, mas como funciona?','pode explicar','Sim mas preciso saber','ok','👍','não entendi','qual a chave?','é confiável?']){
  const a=next(wait('confirm'),msg(t),cfg,now);assert.equal(a.stage,'manual');assert.deepEqual(a.steps,[]);
 }
 assert.equal(next(wait('confirm'),msg('não'),cfg,now).stage,'cancelled');
});
test('nome reconhecido sem confundir perguntas e cumprimentos',()=>{
 for(const t of ['José','maria','João de Souza','me chamo Ana Paula','Meu nome é Pedro'])assert.ok(extractName(t));
 for(const t of ['Quanto custa','Como funciona','Qual o valor','Já salvei','manda o video','Sim','Só uma dúvida','Boa noite','Oi','não entendi','Me manda o pix'])assert.equal(next(wait('name'),msg(t),cfg,now).stage,'manual');
 assert.equal(next(wait('name'),msg('João',now-4000),cfg,now),null);
});
test('nenhum envio automático depois de manual, cancelado, pendente ou pago',()=>{
 for(const stage of ['manual','cancelled','pending','paid'])for(const t of [cfg.trigger,'Carlos','Sim','Pode','Qual o Pix?'])assert.equal(next({stage},msg(t),cfg,now),null);
 assert.equal(next({stage:'sending'},msg('Pare'),cfg,now).stage,'cancelled');
 assert.equal(next({stage:'sending'},msg('Quanto custa?'),cfg,now).stage,'manual');
 assert.equal(next({stage:'sending'},msg(cfg.trigger),cfg,now),null);
});
test('habilitação exige áudio, vídeo e Pix',()=>{
 assert.throws(()=>configFrom({enabled:true},defaults));
 assert.throws(()=>configFrom({enabled:true,audio:'123456'},defaults));
 const c=configFrom({enabled:true,audio:'123456',video:'234567',initialMin:10,initialMax:2},defaults);
 assert.equal(c.initialMax,10);assert.ok(c.enabledAt>0);
 assert.equal(c.pix,'suporte.acervodorock@gmail.com');assert.throws(()=>configFrom({audio:'http://x.com/audio.mp3'},defaults));
});
test('assinatura e comparação de segurança',()=>{
 const sig=signature('payload','secret');assert.ok(verify('payload',sig,'secret'));assert.ok(!verify('other',sig,'secret'));assert.ok(!verify('payload',sig,''));assert.ok(!same('',''));
});
test('gatilho aceita apenas diferenças invisíveis de apresentação',()=>{
 const variant=cfg.trigger.replace('músicas de','músicas  de').replace('🤘','🤘\uFE0F');
 assert.equal(matchesTrigger(variant,cfg.trigger),true);assert.equal(matchesTrigger(cfg.trigger.replace('R$10','R$11'),cfg.trigger),false);
 assert.equal(next(null,msg(variant),cfg,now).stage,'name');
});
test('timestamp string/milissegundos e rejeição de histórico',()=>{
 assert.equal(timestampSeconds(String(Math.floor(now/1000))),Math.floor(now/1000));
 assert.equal(timestampSeconds(now),Math.floor(now/1000));
 assert.equal(freshAfter(now-10000,now-5000,now),false);
 assert.equal(freshAfter('invalid',now-5000,now),false);
 assert.equal(freshAfter(now+120000,now-5000,now),false);
 assert.equal(freshAfter(String(Math.floor(now/1000)),now-5000,now),true);
});
test('novo teste requer nova mensagem exata após a liberação',()=>{
 const l={stage:'rearmed',rearmedAt:now-3000};
 assert.equal(next(l,msg(cfg.trigger,now-4000),cfg,now),null);
 assert.equal(next(l,msg('Oi'),cfg,now),null);
 assert.equal(next(l,msg(cfg.trigger),cfg,now).stage,'name');
});

test('aguardar recibo de entrega não libera mensagens com ACK apenas do servidor',async()=>{
 let t=0,ack=1,refresh=0;
 const opts={isActive:()=>true,readAck:()=>ack,refreshAck:async()=>{refresh++},sleep:async()=>{t+=1000;if(t===3000)ack=2},clock:()=>t,timeout:5000};
 assert.equal(await waitForReceipt(opts),true);assert.equal(t,3000);assert.equal(refresh,1);
 t=0;ack=1;await assert.rejects(waitForReceipt({...opts,sleep:async()=>{t+=1000}}),/não confirmada/);
 t=0;ack=1;assert.equal(await waitForReceipt({...opts,isActive:()=>t<2000,sleep:async()=>{t+=1000}}),false);
 t=0;ack=-1;await assert.rejects(waitForReceipt(opts),/falha de entrega/);
});
