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
test('fluxo de venda, áudio e vídeo, só com confirmação',()=>{
 const a=next(null,msg(cfg.trigger),cfg,now);assert.equal(a.stage,'name');assert.deepEqual(a.steps.map(x=>x.type),['audio','text']);
 assert.equal(next({stage:'name'},msg(cfg.trigger),cfg,now),null);
 const b=next({stage:'name'},msg('Carlos'),cfg,now);assert.equal(b.name,'Carlos');assert.equal(b.stage,'intro');assert.deepEqual(b.steps.map(x=>x.type),['text','video','text']);
 const c=next({stage:'intro'},msg('Sim'),cfg,now);assert.equal(c.stage,'offer');
 const d=next({stage:'offer'},msg('Pode'),cfg,now);assert.equal(d.stage,'pending');assert.match(expand(d.steps[0].value,cfg,{name:'Carlos'}),/chave-exemplo/);
 assert.equal(next({stage:'pending'},msg('Sim'),cfg,now),null);
});
test('recusa cancela, respostas não previstas vão para manual',()=>{
 assert.equal(next({stage:'offer'},msg('Não quero'),cfg,now).stage,'cancelled');
 assert.equal(next({stage:'offer'},msg('Quanto custa?'),cfg,now).stage,'manual');
 assert.equal(next({stage:'sending'},msg('Sim'),cfg,now),null);
 assert.equal(next({stage:'sending'},msg('Pare'),cfg,now).stage,'cancelled');
 assert.equal(next({stage:'paid'},msg(cfg.trigger),cfg,now),null);
});
test('configuração exige Pix e preserva gatilho',()=>{
 assert.throws(()=>configFrom({enabled:true},defaults));
 const c=configFrom({enabled:true,pix:'teste',initialMin:10,initialMax:2},defaults);
 assert.equal(c.initialMax,10);assert.ok(c.enabledAt>0);
 assert.throws(()=>configFrom({audio:'http://x.com/audio.mp3'},defaults));
});
test('assinatura e comparação de segurança',()=>{
 const sig=signature('payload','secret');assert.ok(verify('payload',sig,'secret'));assert.ok(!verify('other',sig,'secret'));assert.ok(!verify('payload',sig,''));assert.ok(!same('',''));
});

test('gatilho aceita apenas diferenças invisíveis de apresentação',()=>{
  const variant=cfg.trigger.replace('músicas de','músicas  de').replace('🤘','🤘\uFE0F');
  assert.equal(matchesTrigger(variant,cfg.trigger),true);
  assert.equal(matchesTrigger(cfg.trigger.replace('R$10','R$11'),cfg.trigger),false);
  assert.equal(matchesTrigger('Oi',cfg.trigger),false);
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
