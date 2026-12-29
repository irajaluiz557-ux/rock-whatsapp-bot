import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults,next,configFrom,expand,freshAfter,matchesTrigger,timestampSeconds} from '../lib/flow.mjs';
import {signature,verify,same} from '../lib/security.mjs';
const now=Date.now(),cfg={...defaults,enabled:true,enabledAt:now-5000,pix:'chave-exemplo',audio:'123456',video:'234567'};
const msg=(body,time=now)=>({type:'text',timestamp:Math.floor(time/1000),text:{body}});
test('ignora qualquer contato que não use o gatilho exato',()=>{
 for(const t of ['Oi','Bom dia','Olá! Posso ter mais informações sobre isso?','Sim',cfg.trigger+'!'])assert.equal(next(null,msg(t),cfg,now),null);
 assert.equal(next(null,msg(cfg.trigger),{...cfg,enabled:false},now),null);
 assert.equal(next(null,msg(cfg.trigger,now-360000),cfg,now),null);
 assert.equal(next(null,msg(cfg.trigger,now-6000),cfg,now),null);
});
test('somente uma nota de voz e atendimento manual',()=>{
 const a=next(null,msg(cfg.trigger),cfg,now);
 assert.equal(a.stage,'manual');assert.deepEqual(a.steps,[{type:'audio',value:cfg.audio}]);
 for(const stage of ['manual','name','intro','offer','pending','paid','cancelled','sending']){
   for(const text of [cfg.trigger,'Carlos','Sim','Pode','Qual o Pix?'])assert.equal(next({stage},msg(text),cfg,now),null);
 }
 assert.equal(next(null,msg(cfg.trigger),{...cfg,audio:''},now),null);
 assert.equal(next(null,{...msg(cfg.trigger),type:'audio'},cfg,now),null);
});
test('recusa cancela uma nota de voz ainda em preparação',()=>{
 assert.deepEqual(next({stage:'sending'},msg('Pare'),cfg,now),{stage:'cancelled',steps:[]});
 assert.equal(next({stage:'manual'},msg('Não quero'),cfg,now),null);
});
test('configuração exige áudio, sem exigir Pix',()=>{
 assert.throws(()=>configFrom({enabled:true},defaults));
 const c=configFrom({enabled:true,audio:'123456',pix:'',initialMin:10,initialMax:2},defaults);
 assert.equal(c.initialMax,10);assert.ok(c.enabledAt>0);
 assert.equal(c.pix,'');assert.throws(()=>configFrom({audio:'http://x.com/audio.mp3'},defaults));
});
test('assinatura e comparação de segurança',()=>{
 const sig=signature('payload','secret');assert.ok(verify('payload',sig,'secret'));assert.ok(!verify('other',sig,'secret'));assert.ok(!verify('payload',sig,''));assert.ok(!same('',''));
});

test('gatilho aceita apenas diferenças invisíveis de apresentação',()=>{
  const variant=cfg.trigger.replace('músicas de','músicas  de').replace('🤘','🤘\uFE0F');
  assert.equal(matchesTrigger(variant,cfg.trigger),true);
  assert.equal(matchesTrigger(cfg.trigger.replace('R$10','R$11'),cfg.trigger),false);
  assert.equal(matchesTrigger('Oi',cfg.trigger),false);
  assert.equal(next(null,msg(variant),cfg,now).stage,'manual');
});
test('timestamp string/milissegundos e rejeição de histórico',()=>{
  assert.equal(timestampSeconds(String(Math.floor(now/1000))),Math.floor(now/1000));
  assert.equal(timestampSeconds(now),Math.floor(now/1000));
  assert.equal(freshAfter(now-10000,now-5000,now),false);
  assert.equal(freshAfter('invalid',now-5000,now),false);
  assert.equal(freshAfter(now+120000,now-5000,now),false);
  assert.equal(freshAfter(String(Math.floor(now/1000)),now-5000,now),true);
});

test('rearmar um contato requer uma nova mensagem exata após a liberação',()=>{
 const l={stage:'rearmed',rearmedAt:now-3000};
 assert.equal(next(l,msg(cfg.trigger,now-4000),cfg,now),null);
 assert.equal(next(l,msg('Oi'),cfg,now),null);
 assert.deepEqual(next(l,msg(cfg.trigger),cfg,now),{stage:'manual',steps:[{type:'audio',value:cfg.audio}]});
 assert.equal(next({stage:'manual'},msg(cfg.trigger),cfg,now),null);
});
