export const defaults = {
  enabled:false, enabledAt:0, trigger:'Olá! Tenho interesse no pacote de +6.000 músicas de Rock por R$10. 🤘',
  question:'Qual é seu nome? Pra eu salvar seu contato aqui. 🤘',
  greeting:'Prazer, {nome}! Vou te mandar um vídeo mostrando o pacote de músicas por dentro.',
  greetingWithoutVideo:'Prazer, {nome}! Obrigado pelo interesse.',
  explanation:'Eu te mando o link de acesso aqui mesmo pelo WhatsApp. As músicas ficam separadas e organizadas dentro do Google Drive, podendo ser ouvidas ou baixadas pelo celular e computador. Posso te mandar o que você vai receber?',
  offer:"🎸 *PACK ROCK'N ROLL DAS ANTIGAS*\n\n🎧 +6.000 músicas nacionais e internacionais\n📂 Organizadas por décadas (60, 70, 80 e 90)\n📱 Acesso pelo celular e computador\n🔊 Ouça offline após baixar\n♾️ Acesso vitalício\n\n🎁 *BÔNUS EXCLUSIVOS:*\n✔️ Capas originais dos álbuns\n✔️ Atualizações futuras gratuitas\n✔️ +3 pacotes de brinde (Rock, Clássicos e Pop Rock)\n✔️ Playlist exclusiva com 55 álbuns\n✔️ Tutorial completo de acesso\n\n🔥 *TUDO ISSO POR APENAS {valor}!*\n\nVocê paga uma única vez, sem mensalidades.\n\nPosso te mandar a chave Pix pra liberar seu acesso? 🤘",
  payment:'Perfeito, {nome}! 🤘\n\n*Chave Pix ({tipoPix}):*\n{pix}\n\n*Valor: {valor}*\n\nAssim que realizar o pagamento, me envie o comprovante aqui que já te mando o acesso completo + todos os bônus.',
  pix:'',pixType:'E-mail',price:10,audio:'',video:'',initialMin:4,initialMax:7,mediaDelay:3,replyMin:2,replyMax:5, notifications:true
};
export const normal = x => String(x||'').normalize('NFC').trim();
// Only Unicode presentation/spacing differences are ignored, never words or digits.
export const triggerText = x => normal(x).replace(/[\uFE0E\uFE0F]/g,'').replace(/\s+/gu,' ');
export const matchesTrigger = (a,b) => triggerText(a) === triggerText(b);
export function timestampSeconds(value){
  const n=Number(value);
  if(!Number.isFinite(n)||n<=0)return NaN;
  return Math.floor(n>1e12?n/1000:n);
}
export function freshAfter(value,cutoff,now=Date.now()){
  const t=timestampSeconds(value);
  return Number.isFinite(t)&&t>Math.floor(cutoff/1000)&&now-t*1000<=300000&&t*1000-now<=60000;
}
export const affirmative = x => /^(?:sim|s|ss|pode|claro|quero|manda|mande|ok|beleza|blz|com certeza|positivo)\b|^👍/iu.test(x) && !/\bn[aã]o\b|\?/iu.test(x);
export const refusal = x => /^(?:n[aã]o|pare|parar|sair)\b|sem interesse|n[aã]o quero/iu.test(x);
export const isName = x => /^[\p{L}.' -]{2,40}$/u.test(x) && x.split(/\s+/).length<=4 && !affirmative(x) && !refusal(x);
export const money = n => new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(n);
export function expand(text,cfg,lead={}) {
  const map={nome:lead.name||'meu amigo',valor:money(cfg.price),pix:cfg.pix,tipoPix:cfg.pixType};
  return text.replace(/\{(nome|valor|pix|tipoPix)\}/g,(_, k)=>String(map[k]));
}
export function next(lead,msg,cfg,now=Date.now()) {
  const text=msg.type==='text'?normal(msg.text?.body):'';
  if(!cfg.enabled || !freshAfter(msg.timestamp,cfg.enabledAt||0,now)) return null;
  if(!lead) {
    if(!matchesTrigger(text,cfg.trigger)) return null;
    return {stage:'name',steps:[...(cfg.audio?[{type:'audio',value:cfg.audio}]:[]),{type:'text',value:cfg.question}]};
  }
  if(['paid','manual','cancelled','pending'].includes(lead.stage)) return null;
  if(refusal(text)) return {stage:'cancelled',steps:[]};
  if(matchesTrigger(text,cfg.trigger)) return null;
  if(lead.stage==='sending') return null;
  if(lead.stage==='name') {
    if(!isName(text)) return {stage:'manual',steps:[]};
    return {stage:'intro',name:text,steps:[{type:'text',value:cfg.video?cfg.greeting:cfg.greetingWithoutVideo},...(cfg.video?[{type:'video',value:cfg.video}]:[]),{type:'text',value:cfg.explanation}]};
  }
  if(!affirmative(text)) return {stage:'manual',steps:[]};
  if(lead.stage==='intro') return {stage:'offer',steps:[{type:'text',value:cfg.offer}]};
  if(lead.stage==='offer') return {stage:'pending',steps:[{type:'text',value:cfg.payment}]};
  return null;
}
export function configFrom(input,previous=defaults) {
  const out={...defaults,...previous};
  for(const k of ['trigger','question','greeting','greetingWithoutVideo','explanation','offer','payment','pix','pixType','audio','video']) {
    if(typeof input[k]==='string') out[k]=input[k].trim().slice(0, k==='offer'||k==='payment'?4096:1500);
  }
  for(const k of ['enabled','notifications']) if(typeof input[k]==='boolean') out[k]=input[k];
  for(const k of ['price','initialMin','initialMax','mediaDelay','replyMin','replyMax']) {
    if(typeof input[k]==='number' && Number.isFinite(input[k])) out[k]=k==='price'?Math.max(0.01,Math.min(99999,input[k])):Math.max(0,Math.min(60,input[k]));
  }
  if(!out.trigger || !out.question || !out.offer || !out.payment) throw Error('Preencha as mensagens obrigatórias.');
  if(out.enabled && !out.pix) throw Error('Informe a chave Pix antes de ativar.');
  if(out.enabled && !previous.enabled) out.enabledAt=Date.now();
  out.initialMax=Math.max(out.initialMin,out.initialMax);
  out.replyMax=Math.max(out.replyMin,out.replyMax);
  for(const key of ['audio','video']) if(out[key] && !/^\d{5,64}$/.test(out[key]) && !/^https:\/\/[^\s]+$/i.test(out[key])) throw Error('Mídia: use um ID da Meta ou um link HTTPS autorizado.');
  return out;
}
