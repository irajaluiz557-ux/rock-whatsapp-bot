export const defaults = {
  flowVersion:2,enabled:false,enabledAt:0, trigger:'Olá! Tenho interesse no pacote de +6.000 músicas de Rock por R$10. 🤘',
  askName:'Antes de te mostrar o pacote, *me salva aqui nos contatos* e me diz seu nome pra mim salvar aqui também',
  nameReply:'Ótimo {nome}, já salvei seu contato, vou te mandar um vídeo mostrando o pacote por dentro, pra você ver a organização, e entender como funciona',
  videoText1:'É um pacote organizado com +6 mil músicas e atualizações inclusas.',
  videoText2:'Eu te envio o acesso ao Drive aqui no WhatsApp, com tutorial de instalação + brindes extras por apenas R$10 reais',
  askPix:'Posso te mandar aqui a minha chave pix?',
  pixIntro:'Beleza, vou te mandar aqui',
  pixLabel:'Chave pix (E-mail): 👇',
  pix:'suporte.acervodorock@gmail.com',
  pixFinal:'Assim que realizar o pagamento me envie aqui o comprovante, que já te mando o seu acesso + os outros bônus como prometido',
  pixType:'E-mail',price:10,audio:'',video:'',initialMin:4,initialMax:7,mediaDelay:3,replyMin:2,replyMax:5,notifications:true
};
export const normal = x => String(x||'').normalize('NFC').trim();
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
const fold=x=>normal(x).normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/\s+/g,' ').trim();
const responseText=x=>fold(x).replace(/[.!]+$/g,'').replace(/,/g,' ').replace(/\s+/g,' ').trim();
export const affirmative=x=>/^(?:sim|s|ss|pode|pode (?:mandar|enviar)|manda|mande|claro|quero sim|quero|com certeza|sim (?:pode(?: mandar| enviar)?|manda|mande|quero)|pode sim)$/u.test(responseText(x));
export const refusal=x=>/^(?:nao|n|nn|nao quero|nao obrigado|nao obrigada|agora nao|sem interesse|pare|parar|sair|nao tenho interesse)$/u.test(responseText(x));
const nonName=new Set('oi ola bom boa dia tarde noite tudo bem sim nao pode claro quero manda mande enviar envie quanto custa qual quais como quando onde porque por que preco valor dinheiro pix pacote musica musicas rock brinde bonus acesso drive link video audio funciona seguro confiavel duvida pergunta endereco contato salvei salvo obrigado obrigada valeu beleza blz ok certo legal top show gostaria queria tenho tem ainda voce vcs me te aqui ai depois agora vou ei e eh entendi entendo interesse interessado consigo posso consegue sabe saber ja somente apenas reais pagamento paga barato caro isso aquilo sera sera que meu nome sou eu'.split(' '));
export function extractName(value){
  const raw=normal(value).replace(/[.!]+$/u,'').trim();
  const explicit=/^(?:meu nome (?:é|e)|(?:eu )?sou|me chamo)\s*[:,-]?\s+/iu;
  const name=raw.replace(explicit,'').trim();
  if(!/^[\p{L}][\p{L}'’.-]*(?:\s+[\p{L}][\p{L}'’.-]*){0,3}$/u.test(name)||name.length>48)return null;
  if(fold(name).split(/\s+/).some(w=>nonName.has(w)))return null;
  if(affirmative(name)||refusal(name))return null;
  return name;
}
export const isName=x=>Boolean(extractName(x));
export const money=n=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(n);
export function expand(text,cfg,lead={}){
  const map={nome:lead.name||'meu amigo',valor:money(cfg.price),pix:cfg.pix,tipoPix:cfg.pixType};
  return text.replace(/\{(nome|valor|pix|tipoPix)\}/g,(_,k)=>String(map[k]));
}
export const delivered=ack=>Number.isInteger(ack)&&ack>=2&&ack<=4;
// Receipt wait is dependency-injected for deterministic tests; it never retries a send.
export async function waitForReceipt({isActive,readAck,refreshAck,sleep,clock=Date.now,timeout=120000,refreshEvery=8000}){
  const until=clock()+timeout;let lastRefresh=-Infinity;
  while(clock()<until){
    if(!isActive())return false;
    const ack=readAck();
    if(delivered(ack))return true;
    if(ack===-1)throw Error('WhatsApp informou falha de entrega');
    if(clock()-lastRefresh>=refreshEvery){
      lastRefresh=clock();await refreshAck();
      if(!isActive())return false;
      if(delivered(readAck()))return true;
    }
    await sleep();
  }
  throw Error('Entrega da mídia não confirmada em 120 segundos');
}
const textStep=value=>({type:'text',value});
export function next(lead,msg,cfg,now=Date.now()){
  if(!cfg.enabled||!freshAfter(msg.timestamp,cfg.enabledAt||0,now))return null;
  const text=msg.type==='text'?normal(msg.text?.body):'';
  const entry=msg.type==='text'&&matchesTrigger(text,cfg.trigger);
  if(!lead||lead.stage==='rearmed'){
    if(lead&&(!lead.rearmedAt||!freshAfter(msg.timestamp,lead.rearmedAt,now)))return null;
    if(!entry||!cfg.audio||!cfg.video||!cfg.pix)return null;
    return {stage:'name',steps:[{type:'audio',value:cfg.audio,delivery:true},textStep(cfg.askName)]};
  }
  if(['manual','cancelled','pending','paid'].includes(lead.stage))return null;
  if(entry)return null; // never replay the opening on a repeated trigger.
  if(lead.stage==='sending'){
    return {stage:refusal(text)?'cancelled':'manual',steps:[],reason:refusal(text)?'Lead recusou durante o envio.':'Lead respondeu durante o envio. Assuma a conversa.'};
  }
  if(!['name','confirm'].includes(lead.stage)||!lead.awaitingAt||!freshAfter(msg.timestamp,lead.awaitingAt,now))return null;
  if(refusal(text))return {stage:'cancelled',steps:[],reason:'Lead recusou. Nenhuma nova mensagem automática.'};
  if(lead.stage==='name'){
    const name=msg.type==='text'?extractName(text):null;
    if(!name)return {stage:'manual',steps:[],reason:'Nome não confirmado ou dúvida. Responda manualmente.'};
    return {stage:'confirm',name,steps:[textStep(cfg.nameReply),{type:'video',value:cfg.video,delivery:true},textStep(cfg.videoText1),textStep(cfg.videoText2),textStep(cfg.askPix)]};
  }
  if(msg.type==='text'&&affirmative(text)){
    return {stage:'pending',steps:[textStep(cfg.pixIntro),textStep(cfg.pixLabel),textStep(cfg.pix),textStep(cfg.pixFinal)]};
  }
  return {stage:'manual',steps:[],reason:'Dúvida ou resposta não afirmativa. Não foi enviado Pix.'};
}
export function configFrom(input,previous=defaults){
  const out={...defaults,...previous,flowVersion:2};
  const fields=['trigger','askName','nameReply','videoText1','videoText2','askPix','pixIntro','pixLabel','pix','pixFinal','audio','video'];
  for(const k of fields)if(typeof input[k]==='string')out[k]=input[k].trim().slice(0,1500);
  for(const k of ['enabled','notifications'])if(typeof input[k]==='boolean')out[k]=input[k];
  for(const k of ['price','initialMin','initialMax','mediaDelay','replyMin','replyMax']){
    if(typeof input[k]==='number'&&Number.isFinite(input[k]))out[k]=k==='price'?Math.max(.01,Math.min(99999,input[k])):Math.max(0,Math.min(60,input[k]));
  }
  if(!out.trigger)throw Error('Informe a mensagem de entrada.');
  if(out.enabled&&fields.some(k=>!out[k]))throw Error('Envie áudio e vídeo e preencha todas as mensagens antes de ativar.');
  for(const k of ['audio','video'])if(out[k]&&!/^\d{5,64}$/.test(out[k]))throw Error('Envie a mídia no painel para gerar um ID válido.');
  if(out.enabled&&!previous.enabled)out.enabledAt=Date.now();
  out.initialMax=Math.max(out.initialMin,out.initialMax);out.replyMax=Math.max(out.replyMin,out.replyMax);
  return out;
}
