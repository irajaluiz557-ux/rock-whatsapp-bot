import express from 'express';
import multer from 'multer';
import QRCode from 'qrcode';
import wa from 'whatsapp-web.js';
import {mkdirSync,readFileSync,writeFileSync,renameSync,existsSync,unlinkSync,rmSync,readlinkSync,statSync} from 'node:fs';
import path from 'node:path';
import {hostname} from 'node:os';
import {createHash,timingSafeEqual,randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {defaults,configFrom,next,normal,matchesTrigger,timestampSeconds,freshAfter,expand,delivered,waitForReceipt} from './lib/flow.mjs';
import {memoryRatio,recoveryHistory,canRecover,MEMORY_HIGH} from './lib/health.mjs';
import {AUDIO_UPLOAD_MAX,VIDEO_UPLOAD_MAX,VIDEO_SEND_MAX,VIDEO_DURATION_MAX,MP4_INPUT,videoArgs} from './lib/video.mjs';
const {Client,LocalAuth,MessageMedia}=wa;
const exec=promisify(execFile);
const PASSWORD=process.env.ADMIN_PASSWORD||'';
const ROOT=process.env.RAILWAY_VOLUME_MOUNT_PATH||process.env.DATA_DIR||'/data';
const ORIGIN='https://rockflow.netlify.app';
const SESSION=path.join(ROOT,'session');
const PROFILE=path.join(SESSION,'session');
const CONNECT_TIMEOUT=180000;
// Railway mounts the volume into only one replica. Never remove a lock
// owned by a live process in this container, or touch the account data.
function recoverStaleChromiumLock(){
  let target;
  try{target=readlinkSync(path.join(PROFILE,'SingletonLock'))}catch(e){if(e.code==='ENOENT')return;throw e}
  const match=/^(.+)-(\d+)$/.exec(target);
  if(!match)throw Error('Bloqueio do Chromium não reconhecido.');
  const [,host,pid]=match;
  if(host===hostname()){
    try{process.kill(Number(pid),0);throw Error('Ainda existe um processo Chromium usando a sessão.')}
    catch(e){if(e.code!=='ESRCH')throw e}
  }else if(!process.env.RAILWAY_VOLUME_MOUNT_PATH){
    throw Error('Sessão pertence a outro computador.');
  }
  // Only transient singleton artifacts. The WhatsApp credentials are preserved.
  for(const name of ['SingletonSocket','SingletonCookie','SingletonLock']){
    try{unlinkSync(path.join(PROFILE,name))}catch(e){if(e.code!=='ENOENT')throw e}
  }
  console.log('Bloqueio antigo do Chromium removido; sessão preservada.');
}
const MEDIA=path.join(ROOT,'media');
mkdirSync(MEDIA,{recursive:true});
const DB=path.join(ROOT,'rock.json');
function load(){if(!existsSync(DB))return {cfg:{...defaults,initialMin:4,initialMax:7,mediaDelay:3},leads:{},telegram:{},media:{}};return JSON.parse(readFileSync(DB,'utf8'))}
const state=load();
const migrate=state.cfg?.flowVersion!==2;
state.cfg={...defaults,...state.cfg,flowVersion:2};state.telegram??={};state.media??={};
if(migrate){
  // New approved script replaces old text, while media, trigger, delays and sales are retained.
  for(const k of ['askName','nameReply','videoText1','videoText2','askPix','pixIntro','pixLabel','pix','pixFinal','price'])state.cfg[k]=defaults[k];
}
for(const l of Object.values(state.leads)){
  if(l.stage==='sending'||(migrate&&['name','intro','offer','confirm','rearmed'].includes(l.stage))){
    l.stage='manual';l.notice='Atendimento manual — nenhuma etapa antiga será repetida automaticamente.';
  }
}
function validMedia(id,kind){const file=state.media[id];return Boolean(file?.kind===kind&&typeof file.file==='string'&&existsSync(path.join(MEDIA,file.file)))}
function validAudio(id){return validMedia(id,'audio')}
function validVideo(id){return validMedia(id,'video')}
if(state.cfg.enabled&&(!validAudio(state.cfg.audio)||!validVideo(state.cfg.video)||!state.cfg.pix)){
  state.cfg.enabled=false;console.warn('Bot pausado: configure áudio, vídeo e Pix para o novo fluxo.');
}

function save(){const tmp=DB+'.tmp';writeFileSync(tmp,JSON.stringify(state),{mode:0o600});renameSync(tmp,DB)}
save();
let client=null, status='disconnected', qr=null, readyAt=0, generation=0, polling=false;
let connectionError=null, initializing=null, stopping=false, connectTimer=null;
let recovering=false, activePoll=null, pollFailures=0, memoryWarnings=0, lastMemoryLog=0;
function clearConnectTimer(){if(connectTimer)clearTimeout(connectTimer);connectTimer=null}
async function bounded(promise,ms){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Tempo limite de encerramento da sessão.')),ms)})])}finally{clearTimeout(timer)}}
function handoffInterrupted(){for(const l of Object.values(state.leads))if(l.stage==='sending'){l.stage='manual';l.notice='Sessão interrompida durante o envio. Confira a conversa; não haverá reenvio automático.'}}
function pauseAutomation(){state.cfg.enabled=false;handoffInterrupted();for(const l of Object.values(state.leads))if(['name','confirm'].includes(l.stage)){l.stage='manual';l.notice='Bot pausado; atendimento manual.'}save();console.log('Bot pausado; ative novamente após reconectar.')}
const diagnosis={events:0,fallback:0,accepted:0,lastAt:null,lastReason:'Aguardando mensagem nova.',lastSource:null,pollAt:null,pollError:null,pollCount:0,pollCandidates:0,received:0,sent:0,recoveries:0,memoryPercent:null};
function diagnostic(reason,source){
  diagnosis.lastAt=Date.now();diagnosis.lastReason=reason;diagnosis.lastSource=source;
  console.log('[entrada]',source,reason);
}
const delay=(a,b=a)=>new Promise(r=>setTimeout(r,(a+Math.random()*(b-a))*1000));
const same=(a,b)=>Boolean(a&&b)&&timingSafeEqual(createHash('sha256').update(a).digest(),createHash('sha256').update(b).digest());
const privateChat=id=>typeof id==='string'&&(/@c\.us$|@lid$/).test(id);
const fresh=m=>status==='ready'&&freshAfter(m.timestamp,readyAt*1000);
const eventCache=new Map(), sending=new Set(), outgoing=new Map(), ackCache=new Map();
function remember(id){if(eventCache.has(id))return false;eventCache.set(id,Date.now());if(eventCache.size>2000)eventCache.delete(eventCache.keys().next().value);return true}
function transition(id,stage,extra={}){const l=state.leads[id];if(!l)return;Object.assign(l,{stage,updatedAt:Date.now(),...extra});save()}
function owns(id,run){return state.leads[id]?.stage==='sending'&&state.leads[id]?.run===run&&state.cfg.enabled&&status==='ready'}
function info(){return {config:{...state.cfg},leads:Object.values(state.leads).sort((a,b)=>b.updatedAt-a.updatedAt),integration:status==='ready',connection:{status,qr,error:connectionError},diagnosis:{...diagnosis},telegram:Boolean(state.telegram.token&&state.telegram.chat),media:Object.fromEntries(Object.entries(state.media).map(([k,v])=>[k,{kind:v.kind,name:v.name}]))}}
async function notify(lead){const {token,chat}=state.telegram;if(!token||!chat)return false;const r=await fetch('https://api.telegram.org/bot'+token+'/sendMessage',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({chat_id:chat,text:'🔔 Venda pendente — Rock\nCliente: '+(lead.name||'Sem nome')+'\nValor: R$ '+Number(lead.price).toFixed(2).replace('.',',')+'\nConfira o Pix no Rock Flow.'}),signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error('Falha no Telegram');return true}
function recordAck(message,ack){
  if(!message||!(message.fromMe||message.id?.fromMe))return;
  const id=message.id?._serialized;if(!id||!Number.isInteger(ack))return;
  const previous=ackCache.get(id);
  // Keep the most advanced delivery receipt; never downgrade a confirmed receipt.
  if(previous===undefined||ack>previous)ackCache.set(id,ack);
  if(ackCache.size>2000)ackCache.delete(ackCache.keys().next().value);
}
async function sendStep(id,step,lead,cfg){
  let body,options={waitUntilMsgSent:true};
  if(step.type==='text')body=expand(step.value,{...cfg,price:lead.price},lead);
  else if(['audio','video'].includes(step.type)){
    if(!validMedia(step.value,step.type))throw Error('Mídia ausente');
    body=MessageMedia.fromFilePath(path.join(MEDIA,state.media[step.value].file));
    if(step.type==='audio')options.sendAudioAsVoice=true;
  }else throw Error('Etapa inválida');
  sending.add(id);
  const sendClient=client,sendGeneration=generation;
  const task=Promise.resolve().then(()=>sendClient.sendMessage(id,body,options)).then(message=>{
    if(!message?.id?._serialized)throw Error('Envio não confirmado');
    outgoing.set(message.id._serialized,Date.now());
    if(outgoing.size>1000)outgoing.delete(outgoing.keys().next().value);
    recordAck(message,message.ack);
    return message;
  }).finally(()=>{if(sendGeneration===generation)sending.delete(id)});
  return bounded(task,60000);
}
async function waitForDelivery(message,id,run){
  const mid=message.id._serialized,c=client,gen=generation;
  return waitForReceipt({
    isActive:()=>gen===generation&&owns(id,run),
    readAck:()=>delivered(message.ack)?message.ack:ackCache.get(mid)??message.ack,
    refreshAck:async()=>{try{const refreshed=await bounded(c.getMessageById(mid),3000);if(refreshed)recordAck(refreshed,refreshed.ack)}catch{}},
    sleep:()=>delay(1)
  });
}
async function incoming(m,source='evento'){
  if(!m||m.fromMe||m.id?.fromMe)return;
  diagnosis.received++;
  const id=typeof m.from==='string'?m.from:m.from?._serialized;
  if(!privateChat(id))return;
  if(!fresh(m)){if(source!=='consulta')diagnostic('Mensagem antiga, data inválida ou sessão não pronta. Ignorada.',source);return} // no history replay, including fallback
  const messageId=m.id?._serialized;
  if(!messageId){diagnostic('Mensagem sem identificador. Ignorada.',source);return}
  if(!remember(messageId))return;
  if(source==='consulta')diagnosis.fallback++;else diagnosis.events++;
  if(!state.cfg.enabled){diagnostic('Bot pausado. Ignorada.',source);return}
  if(!validAudio(state.cfg.audio)||!validVideo(state.cfg.video)){diagnostic('Áudio ou vídeo não configurado. Ignorada.',source);return}
  if(!freshAfter(m.timestamp,state.cfg.enabledAt||0)){diagnostic('Mensagem anterior à ativação. Ignorada.',source);return}
  const old=state.leads[id], originalStage=old?.stage, cfg={...state.cfg};
  const text=m.type==='chat'||m.type==='text'?normal(m.body):'';
  const type=m.type==='chat'||m.type==='text'?'text':m.type;
  const plan=next(old,{type,timestamp:timestampSeconds(m.timestamp),text:{body:text}},cfg);
  if(!plan){
    diagnostic(!old?'Texto diferente do gatilho configurado. Ignorada.':old.stage==='manual'?'Lead já atendido. Para testar de novo, libere um novo teste neste lead.':'Etapa sem avanço automático. Ignorada.',source);
    return;
  }
  if(!old){ // exact opt-in phrase, except invisible presentation differences.
    if(!matchesTrigger(text,cfg.trigger))return;
    state.leads[id]={id,phone:id.endsWith('@c.us')?id.split('@')[0]:null,name:'',price:cfg.price,createdAt:Date.now(),updatedAt:Date.now()};
  }
  diagnosis.accepted++;diagnostic('Mensagem aceita: '+plan.stage,source);
  const run=randomUUID();
  transition(id,plan.steps.length?'sending':plan.stage,{run,...(plan.name?{name:plan.name}:{}),notice:plan.reason||null});
  if(!plan.steps.length)return;
  const lead=state.leads[id];
  try{
    if(!old){
      m.getContact().then(contact=>{if(/^\d{7,20}$/.test(contact.number||'')&&state.leads[id]===lead){lead.phone=contact.number;save()}}).catch(()=>{})
    }
    const initial=!old||originalStage==='rearmed';
    let chat, lastMessage;
    if(initial&&plan.steps[0].type==='audio'){
      try{chat=await bounded(m.getChat(),2000);await bounded(chat.sendStateRecording(),2000)}catch{}
    }
    try{
      for(let i=0;i<plan.steps.length;i++){
        const step=plan.steps[i];
        if(i===0&&initial)await delay(cfg.initialMin,cfg.initialMax);
        else if(i>0&&['audio','video'].includes(plan.steps[i-1].type))await delay(cfg.mediaDelay);
        else await delay(cfg.replyMin,cfg.replyMax);
        if(!owns(id,run))return;
        lastMessage=await sendStep(id,step,lead,cfg);
        if(!owns(id,run))return;
        if(step.type==='audio'&&chat){try{await bounded(chat.clearState(),2000)}catch{};chat=null}
        if(step.delivery){
          diagnostic('Mídia enviada; aguardando confirmação de entrega.',source);
          if(!await waitForDelivery(lastMessage,id,run))return;
          if(!owns(id,run))return;
          diagnostic(step.type==='audio'?'Áudio entregue ao dispositivo do lead.':'Vídeo entregue ao dispositivo do lead.',source);
          if(step.type==='audio')diagnosis.sent++;
        }
      }
      if(!owns(id,run))return;
      const sentTime=timestampSeconds(lastMessage?.timestamp);
      const awaitingAt=Number.isFinite(sentTime)?sentTime*1000:Date.now();
      if(plan.stage==='pending'){
        transition(id,'pending',{pendingAt:Date.now(),notice:'Pix enviado. Aguardando confirmação manual.'});
        if(cfg.notifications)try{await notify(lead)}catch{if(state.leads[id]?.stage==='pending')transition(id,'pending',{notice:'Pix enviado; alerta Telegram não entregue.'})}
      }else transition(id,plan.stage,{awaitingAt,notice:plan.stage==='name'?'Aguardando o nome.':'Aguardando autorização explícita para enviar Pix.'});
      diagnostic('Etapa concluída: '+plan.stage,source);
    }finally{try{if(chat)await bounded(chat.clearState(),2000)}catch{}}
  }catch(e){
    if(state.leads[id]?.run===run&&state.leads[id]?.stage==='sending')transition(id,'manual',{notice:'Envio ou entrega não confirmado. Confira a conversa e assuma manualmente.'});
    diagnostic('Envio/entrega não confirmado; fluxo interrompido.',source);console.error('Envio não concluído:',e.message)
  }
}
async function connect(){
  if(stopping)throw Error('Aguarde o encerramento da sessão.');
  if(client)throw Error('Já existe uma sessão em andamento. Desconecte ou redefina primeiro.');
  if(PASSWORD.length<16)throw Error('Configure ADMIN_PASSWORD com 16 caracteres ou mais.');
  if(process.env.RAILWAY_ENVIRONMENT&&!process.env.RAILWAY_VOLUME_MOUNT_PATH)throw Error('Anexe um volume persistente em /data antes de conectar.');
  recoverStaleChromiumLock();
  const gen=++generation;
  console.log('Iniciando navegador do WhatsApp');
  status='connecting';qr=null;connectionError=null;clearConnectTimer();
  const c=new Client({authStrategy:new LocalAuth({dataPath:SESSION}),authTimeoutMs:CONNECT_TIMEOUT,puppeteer:{headless:true,timeout:60000,protocolTimeout:CONNECT_TIMEOUT,executablePath:process.env.PUPPETEER_EXECUTABLE_PATH||'/usr/bin/chromium',args:['--no-sandbox','--disable-setuid-sandbox','--disable-dev-shm-usage']}});
  client=c;
  c.on('qr',async code=>{if(gen!==generation)return;clearConnectTimer();status='qr';console.log('QR Code gerado (disponível no painel autenticado)');const data=await QRCode.toDataURL(code,{width:280,margin:2});if(gen===generation&&status==='qr')qr=data});
  c.on('authenticated',()=>{if(gen===generation){status='connecting';qr=null;console.log('WhatsApp autenticado; aguardando sessão pronta');clearConnectTimer();connectTimer=setTimeout(()=>{if(gen===generation&&status==='connecting'){status='error';connectionError='Autenticado, mas WhatsApp Web não ficou pronto. Redefina a sessão.'}},CONNECT_TIMEOUT+15000)}});
  c.on('ready',()=>{if(gen===generation){clearConnectTimer();readyAt=Math.floor(Date.now()/1000);status='ready';qr=null;connectionError=null;console.log('WhatsApp pronto; bot '+(state.cfg.enabled?'ativo':'pausado')+'; áudio '+(validAudio(state.cfg.audio)?'configurado':'ausente')+'; vídeo '+(validVideo(state.cfg.video)?'configurado':'ausente'));
    pollFailures=0;memoryWarnings=0;
    c.pupPage?.once('error',()=>{if(gen===generation)recoverSession('página do Chromium interrompida').catch(()=>{})});
    c.pupBrowser?.once('disconnected',()=>{if(gen===generation)recoverSession('navegador desconectado').catch(()=>{})});
    pollUnread()}});
  const disconnected=(reason)=>{if(gen===generation){clearConnectTimer();status='error';connectionError=reason==='auth_failure'?'WhatsApp recusou a sessão. Redefina e escaneie novamente.':'A sessão foi interrompida. Desconecte ou redefina antes de reconectar.';qr=null;readyAt=0;pauseAutomation();console.warn('Sessão interrompida:',reason)}};
  c.on('disconnected',()=>disconnected('disconnected'));c.on('auth_failure',()=>disconnected('auth_failure'));
  const receive=(m,source)=>{if(gen===generation)incoming(m,source).catch(e=>console.error('Evento interrompido:',e.message))};
  c.on('message',m=>receive(m,'evento'));
  c.on('message_ack',(message,ack)=>{if(gen===generation)recordAck(message,ack)});
  // Both documented events may carry the same inbound message; remember() deduplicates.
  c.on('message_create',m=>{if(!m.fromMe)receive(m,'message_create')});
  c.on('unread_count',chat=>{if(chat?.unreadCount>0&&chat.lastMessage&&!chat.lastMessage.fromMe)receive(chat.lastMessage,'consulta')});
  c.on('message_create',m=>{if(gen!==generation||!m.fromMe||!fresh(m)||!state.leads[m.to]||sending.has(m.to)||outgoing.has(m.id?._serialized))return;const l=state.leads[m.to];if(!['paid','cancelled','manual'].includes(l.stage))transition(m.to,'manual',{notice:'Atendimento manual iniciado.'})});
  connectTimer=setTimeout(()=>{if(gen===generation&&status==='connecting'){status='error';connectionError='Não apareceu um QR Code em 3 minutos. Redefina a sessão.'}},CONNECT_TIMEOUT+15000);
  const task=c.initialize().catch(e=>{console.error('Conexão falhou:',e.message);if(gen===generation){disconnected('initialize');connectionError='Não foi possível iniciar o navegador do WhatsApp. Tente redefinir a sessão.'}});
  initializing=task;task.finally(()=>{if(initializing===task)initializing=null});
}
function cgroupMemoryRatio(){
  for(const [currentFile,limitFile,statFile,key] of [
    ['/sys/fs/cgroup/memory.current','/sys/fs/cgroup/memory.max','/sys/fs/cgroup/memory.stat','inactive_file'],
    ['/sys/fs/cgroup/memory/memory.usage_in_bytes','/sys/fs/cgroup/memory/memory.limit_in_bytes','/sys/fs/cgroup/memory/memory.stat','total_inactive_file']
  ]){
    try{
      const current=Number(readFileSync(currentFile,'utf8').trim()),limit=Number(readFileSync(limitFile,'utf8').trim());
      const stats=readFileSync(statFile,'utf8').split('\n').map(line=>line.split(/\s+/));
      const inactive=Number(stats.find(x=>x[0]===key)?.[1]||0);
      const ratio=memoryRatio(current,inactive,limit);if(ratio!==null)return ratio;
    }catch{}
  }
  return null;
}
async function recoverSession(reason){
  if(recovering||stopping||status!=='ready'||!state.cfg.enabled)return;
  const now=Date.now();state.recoveryHistory=recoveryHistory(state.recoveryHistory,now);
  if(!canRecover(state.recoveryHistory,now)){
    pauseAutomation();status='error';connectionError='Limite de reconexões automáticas atingido. Confira o serviço; desconecte e reconecte sem redefinir a sessão.';
    diagnostic('Recuperações repetidas: bot pausado para sua segurança.','saúde');return;
  }
  recovering=true;state.recoveryHistory.push(now);diagnosis.recoveries++;
  handoffInterrupted();save();
  console.warn('Recuperação automática da sessão: '+reason);
  try{
    // Preserve the WhatsApp profile, audio and the user's active/paused setting.
    await disconnect(false,true);
    await connect();
    console.log('Reconexão automática iniciada; aguardando WhatsApp pronto.');
  }catch(e){
    console.error('Não foi possível reciclar o navegador; reinicialização controlada do serviço.');
    // The existing Railway On Failure policy can relaunch this container.
    // Budget is persisted to prevent a restart loop. Never clear /data.
    handoffInterrupted();save();
    process.exit(1);
  }finally{recovering=false}
}
function monitorMemory(){
  if(status!=='ready'||!state.cfg.enabled||recovering||stopping){memoryWarnings=0;return}
  const ratio=cgroupMemoryRatio();
  if(ratio===null)return;
  diagnosis.memoryPercent=Math.round(ratio*100);
  if(ratio<MEMORY_HIGH){memoryWarnings=0;return}
  memoryWarnings++;
  if(Date.now()-lastMemoryLog>60000){lastMemoryLog=Date.now();console.warn('Memória do serviço elevada: '+diagnosis.memoryPercent+'%')}
  if(memoryWarnings>=2&&sending.size===0)recoverSession('pressão sustentada de memória').catch(()=>{});
}
setInterval(monitorMemory,20000).unref();

let lastPollLog=0;
async function pollUnread(){
  if(polling||recovering||status!=='ready'||!client)return;
  polling=true;const c=client,gen=generation;
  try{
    // When paused, display that the session is connected without scanning messages.
    if(!state.cfg.enabled){diagnosis.pollError='Bot pausado. Ative para receber mensagens novas.';return}
    // Do not stack fresh getChats calls behind a stuck browser evaluation.
    if(!activePoll){
      const task=Promise.resolve().then(()=>c.getChats());
      activePoll=task;
      task.finally(()=>{if(activePoll===task)activePoll=null}).catch(()=>{});
    }
    const chats=await bounded(activePoll,15000);
    if(gen!==generation||status!=='ready'||!state.cfg.enabled)return;
    diagnosis.pollAt=Date.now();diagnosis.pollError=null;diagnosis.pollCount++;pollFailures=0;
    const cutoff=Math.max(readyAt*1000,state.cfg.enabledAt||0);
    const recent=chats.filter(x=>!x.isGroup&&privateChat(x.id?._serialized)&&freshAfter(x.lastMessage?.timestamp??x.timestamp,cutoff))
      .sort((a,b)=>Number(b.lastMessage?.timestamp??b.timestamp)-Number(a.lastMessage?.timestamp??a.timestamp)).slice(0,20);
    diagnosis.pollCandidates=recent.length;
    // Only the latest message of recent private chats; reading the chat must not
    // make a new opt-in invisible. No replay or scan of older messages.
    for(const chat of recent){
      let m=chat.lastMessage;
      if(!m&&gen===generation){try{const latest=await bounded(chat.fetchMessages({limit:1}),2500);m=latest?.[0]}catch{}}
      if(gen!==generation||status!=='ready'||!state.cfg.enabled)return;
      if(!m||m.fromMe||m.id?.fromMe||!privateChat(m.from)||!freshAfter(m.timestamp,cutoff))continue;
      incoming(m,'consulta').catch(e=>console.error('Consulta interrompida:',e.message));
    }
    if(Date.now()-lastPollLog>60000){lastPollLog=Date.now();console.log('Verificação ativa; conversas recentes: '+recent.length+'; entradas aceitas: '+diagnosis.accepted+'; áudios enviados: '+diagnosis.sent)}
  }catch(e){
    if(gen!==generation)return;
    pollFailures++;diagnosis.pollError='Verificação sem resposta ('+pollFailures+'/2).';
    console.warn('WhatsApp sem resposta na verificação; falhas seguidas: '+pollFailures);
    if(pollFailures>=2)recoverSession('verificação de mensagens travada').catch(()=>{});
  }finally{if(gen===generation)polling=false}
}
setInterval(()=>{pollUnread()},30000).unref();
async function disconnect(reset=false,preserveAutomation=false){
  if(stopping)throw Error('Encerramento em andamento.');
  stopping=true;++generation;clearConnectTimer();status='stopping';qr=null;readyAt=0;
  activePoll=null;polling=false;pollFailures=0;memoryWarnings=0;
  if(preserveAutomation){handoffInterrupted();save()}else pauseAutomation();
  const c=client,init=initializing;
  try{
    // Close the browser without calling logout on a partially initialized session.
    if(c?.pupBrowser?.isConnected())await bounded(c.pupBrowser.close(),10000);
    if(init)await bounded(init,10000);
    // The browser may have been created while initialize() was still running.
    if(c?.pupBrowser?.isConnected())await bounded(c.pupBrowser.close(),10000);
    client=null;initializing=null;sending.clear();ackCache.clear();
    if(reset)rmSync(SESSION,{recursive:true,force:true});
    status='disconnected';connectionError=null;
  }catch(e){
    status='error';connectionError='Não foi possível encerrar o navegador com segurança. Reinicie o serviço Railway e tente novamente.';
    throw Error(connectionError);
  }finally{stopping=false}
}
const app=express();app.disable('x-powered-by');
app.use((req,res,next)=>{
  if(req.headers.origin===ORIGIN){res.set('Access-Control-Allow-Origin',ORIGIN);res.set('Vary','Origin');res.set('Access-Control-Allow-Headers','Authorization, Content-Type');res.set('Access-Control-Allow-Methods','GET, POST, OPTIONS')}
  if(req.method==='OPTIONS')return res.sendStatus(204);
  res.set('X-Content-Type-Options','nosniff');res.set('Referrer-Policy','no-referrer');next();
});
app.get('/health',(_,res)=>res.json({ok:true}));
const failures=new Map();
app.use('/api',(req,res,next)=>{
  res.set('Cache-Control','no-store');
  if(PASSWORD.length<16)return res.status(503).json({error:'Configure ADMIN_PASSWORD no Railway (mínimo 16 caracteres).'});
  const ip=req.headers['x-real-ip']||req.socket.remoteAddress||'unknown',attempt=failures.get(ip)||{n:0,until:Date.now()+600000};
  if(attempt.until<Date.now()){attempt.n=0;attempt.until=Date.now()+600000}
  if(attempt.n>=10)return res.status(429).json({error:'Muitas tentativas. Aguarde alguns minutos.'});
  if(!same(req.headers.authorization,'Bearer '+PASSWORD)){attempt.n++;failures.set(ip,attempt);if(failures.size>1000)failures.delete(failures.keys().next().value);return res.status(401).json({error:'Senha incorreta.'})}
  failures.delete(ip);next()
});
app.get('/api',(_,res)=>res.json(info()));
// RockVoice uses only authenticated, user-confirmed one-recipient sends.
// No contacts are enumerated and no automated funnel is triggered by this route.
app.get('/api/voice/status',(_,res)=>res.json({connection:{status,qr,error:connectionError}}));
const voiceUpload=multer({dest:MEDIA,limits:{fileSize:20*1024*1024,files:1,fields:3,fieldSize:256}});
let voiceBusy=false, lastVoiceAt=0;
const voiceRequests=new Map();
app.post('/api/voice/send',voiceUpload.single('audio'),async(req,res)=>{
  const file=req.file,phone=String(req.body?.phone||'').replace(/^\+/,'');
  const requestId=String(req.body?.requestId||'');
  let output=null,claimed=false;
  try{
    if(!file||!/^\d{8,15}$/.test(phone)||! /^[a-f0-9-]{36}$/i.test(requestId))return res.status(400).json({error:'Informe o número completo (DDI + DDD + número) e um áudio.'});
    if(status!=='ready'||!client)return res.status(409).json({error:'WhatsApp não conectado. Abra Integrações e conecte primeiro.'});
    for(const [key,value] of voiceRequests)if(Date.now()-value.at>15*60*1000)voiceRequests.delete(key);
    const previous=voiceRequests.get(requestId);
    if(previous)return res.status(409).json({error:'Esta solicitação já foi processada ou está em andamento. Confira a conversa antes de reenviar.'});
    if(voiceBusy||Date.now()-lastVoiceAt<2000)return res.status(429).json({error:'Aguarde o envio anterior terminar.'});
    voiceBusy=true;claimed=true;lastVoiceAt=Date.now();voiceRequests.set(requestId,{at:Date.now()});
    const c=client,gen=generation;
    const number=await c.getNumberId(phone);
    const id=number?._serialized;
    if(!privateChat(id))return res.status(404).json({error:'Número não encontrado no WhatsApp.'});
    let related=Object.values(state.leads).filter(l=>l.id===id||l.phone===phone);
    if(sending.has(id)||related.some(l=>l.stage==='sending'||sending.has(l.id)))return res.status(409).json({error:'Já há uma resposta automática em envio para este contato. Aguarde ou pause o bot.'});
    output=file.path+'.ogg';
    const inputOptions=['-protocol_whitelist','file,pipe','-format_whitelist','mp3,ogg,mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,wav,aac,flac,amr'];
    const probe=await exec('ffprobe',['-v','error',...inputOptions,'-show_entries','format=duration','-of','default=noprint_wrappers=1:nokey=1',file.path],{timeout:15000});
    const duration=Number(probe.stdout.trim());
    if(!Number.isFinite(duration)||duration<=0||duration>300)return res.status(400).json({error:'Use um áudio válido de até 5 minutos.'});
    await exec('ffmpeg',['-nostdin','-y',...inputOptions,'-i',file.path,'-vn','-c:a','libopus','-ac','1','-b:a','32k','-f','ogg',output],{timeout:65000});
    if(gen!==generation||status!=='ready'||client!==c)return res.status(409).json({error:'A sessão foi interrompida. Reconecte antes de enviar.'});
    // A manually selected recipient stays in manual mode instead of racing the funnel.
    related=Object.values(state.leads).filter(l=>l.id===id||l.phone===phone);
    if(sending.has(id)||related.some(l=>l.stage==='sending'||sending.has(l.id)))return res.status(409).json({error:'O fluxo automático iniciou uma resposta. Aguarde ou pause o bot.'});
    for(const lead of related)if(!['paid','cancelled','manual','pending'].includes(lead.stage))transition(lead.id,'manual',{notice:'Atendimento manual pelo RockVoice.'});
    sending.add(id);
    try{
      const message=await c.sendMessage(id,MessageMedia.fromFilePath(output),{sendAudioAsVoice:true,sendSeen:false,waitUntilMsgSent:true});
      if(!message?.id?._serialized)throw Error('Envio não confirmado');
      outgoing.set(message.id._serialized,Date.now());
      if(outgoing.size>1000)outgoing.delete(outgoing.keys().next().value);
    }finally{sending.delete(id)}
    res.json({ok:true});
  }catch(e){
    console.warn('RockVoice: envio não confirmado.');
    res.status(502).json({error:'Não foi possível confirmar o envio. Confira a conversa antes de tentar novamente.'});
  }finally{
    if(claimed)voiceBusy=false;
    if(file)try{unlinkSync(file.path)}catch{}
    if(output)try{unlinkSync(output)}catch{}
  }
});

// Disk-based upload: RAM is not used to buffer a large source video.
const uploader=multer({dest:MEDIA,limits:{fileSize:VIDEO_UPLOAD_MAX,files:1}});
let uploadBusy=false;
app.post('/api/upload',(req,res)=>{
  if(uploadBusy)return res.status(409).json({error:'Já existe uma mídia em processamento. Aguarde.'});
  uploadBusy=true;
  uploader.single('file')(req,res,async(error)=>{
    const f=req.file;
    let destPath=null,reconnect=false,success=false;
    try{
      if(error)return res.status(400).json({error:error.code==='LIMIT_FILE_SIZE'?'Vídeo: limite de 100 MB. Áudio: 20 MB.':'Não foi possível carregar o arquivo.'});
      if(!f)return res.status(400).json({error:'Selecione arquivo.'});
      const kind=f.mimetype.startsWith('audio/')?'audio':f.mimetype==='video/mp4'?'video':null;
      if(!kind)throw Error('Formato inválido. Use áudio ou vídeo MP4.');
      if(kind==='audio'&&f.size>AUDIO_UPLOAD_MAX)throw Error('Áudio: limite de 20 MB.');
      const id=String(Date.now())+String(Math.floor(Math.random()*9000+1000)),dest=id+(kind==='audio'?'.ogg':'.mp4');
      destPath=path.join(MEDIA,dest);
      let compressed=false;
      if(kind==='audio'){
        await exec('ffmpeg',['-nostdin','-y','-i',f.path,'-vn','-c:a','libopus','-ac','1','-b:a','32k',destPath],{timeout:60000});
      }else{
        const probe=await exec('ffprobe',['-v','error',...MP4_INPUT,'-show_entries','format=duration:stream=codec_type,codec_name','-of','json',f.path],{timeout:15000});
        const info=JSON.parse(probe.stdout),duration=Number(info.format?.duration);
        if(!Number.isFinite(duration)||duration<=0||duration>VIDEO_DURATION_MAX||!info.streams?.some(x=>x.codec_type==='video'))throw Error('Selecione um vídeo MP4 válido de até 10 minutos.');
        const codecOk=info.streams.some(x=>x.codec_type==='video'&&x.codec_name==='h264')&&info.streams.filter(x=>x.codec_type==='audio').every(x=>x.codec_name==='aac');
        if(f.size<=VIDEO_SEND_MAX&&codecOk)renameSync(f.path,destPath);
        else{
          if(state.cfg.enabled)throw Error('Pause o bot antes de comprimir um vídeo grande.');
          if(['connecting','qr','stopping'].includes(status)||recovering)throw Error('Aguarde o término da conexão do WhatsApp e tente novamente.');
          // Chromium nearly fills the current 1 GB allocation; release it during transcoding.
          // Preserve its profile and reconnect automatically, without requesting a fresh QR.
          if(client){reconnect=true;console.log('Liberando memória para compressão do vídeo; sessão preservada.');await disconnect(false,true)}
          console.log('Comprimindo vídeo demonstrativo.');
          await exec('ffmpeg',videoArgs(f.path,destPath,duration),{timeout:240000});
          compressed=true;
          if(statSync(destPath).size>VIDEO_SEND_MAX)throw Error('O vídeo ficou acima de 15 MB após compressão. Envie uma versão mais curta.');
        }
      }
      const bytes=statSync(destPath).size;
      state.media[id]={kind,file:dest,name:String(f.originalname).slice(0,150),bytes};save();success=true;
      res.json({media:{id,bytes,originalBytes:f.size,compressed}});
    }catch(e){
      // Return actionable validation errors without exposing ffmpeg's command line or server paths.
      const msg=/^(?:Formato inválido|Áudio:|Selecione um vídeo|Pause o bot|Aguarde o término|O vídeo ficou)/.test(e.message)?e.message:'Não foi possível processar a mídia. Use MP4 compatível, com até 10 minutos.';
      if(!res.headersSent)res.status(400).json({error:msg});
      console.warn('Upload de mídia não concluído.');
    }finally{
      if(f)try{unlinkSync(f.path)}catch{}
      if(destPath&&!success)try{unlinkSync(destPath)}catch{}
      uploadBusy=false;
      if(reconnect&&status==='disconnected'&&!client)try{await connect();console.log('Reconectando WhatsApp após compressão.')}catch(e){console.warn('Reconexão precisa de atenção.')}
    }
  });
});
app.use(express.json({limit:'100kb'}));
app.post('/api',async(req,res)=>{
 try{
  const b=req.body||{};
  if(b.action==='connect'){console.log('Solicitação de conexão recebida');await connect();return res.json({ok:true})}
  if(b.action==='disconnect'){await disconnect();return res.json({ok:true})}
  if(b.action==='resetSession'){console.log('Solicitação de redefinição da sessão recebida');await disconnect(true);return res.json({ok:true})}
  if(b.action==='save'){
    const cfg=configFrom(b.config||{},state.cfg);
    if(cfg.enabled&&status!=='ready')return res.status(409).json({error:'Conecte o WhatsApp primeiro.'});
    if((cfg.audio&&!validAudio(cfg.audio))||(cfg.video&&!validVideo(cfg.video)))return res.status(400).json({error:'Envie áudio e vídeo pelo painel e salve os IDs gerados.'});
    state.cfg=cfg;if(!cfg.enabled){handoffInterrupted();for(const l of Object.values(state.leads))if(['name','confirm'].includes(l.stage)){l.stage='manual';l.notice='Bot pausado; atendimento manual.'}}save();console.log('Configuração salva; bot '+(cfg.enabled?'ativo':'pausado')+'; áudio '+(validAudio(cfg.audio)?'configurado':'ausente')+'; vídeo '+(validVideo(cfg.video)?'configurado':'ausente'));if(cfg.enabled)pollUnread();return res.json({config:cfg})
  }
  if(b.action==='rearm'&&typeof b.id==='string'&&Object.hasOwn(state.leads,b.id)){
    const l=state.leads[b.id];
    if(!['manual','cancelled'].includes(l.stage)||sending.has(b.id))return res.status(409).json({error:'Só é possível liberar contatos em atendimento manual ou cancelado, sem envio em andamento.'});
    transition(b.id,'rearmed',{rearmedAt:Date.now(),notice:'Teste liberado: aguarde uma NOVA mensagem de entrada deste contato.'});
    console.log('Novo teste liberado para um lead individual.');
    return res.json({ok:true});
  }
  if(b.action==='lead'&&typeof b.id==='string'&&Object.hasOwn(state.leads,b.id)&&['paid','manual','cancelled','pending'].includes(b.stage)){
    if(b.stage==='paid'&&state.leads[b.id].stage!=='pending')return res.status(409).json({error:'Só confirme Pix pendentes.'});
    transition(b.id,b.stage,b.stage==='paid'?{paidAt:Date.now(),notice:'Pagamento confirmado manualmente.'}:{});
    return res.json({ok:true})
  }
  if(b.action==='telegram'){if(typeof b.token!=='string'||typeof b.chat!=='string'||!/^\d+:[\w-]+$/.test(b.token)||! /^-?\d+$/.test(b.chat))return res.status(400).json({error:'Token ou chat ID inválido.'});state.telegram={token:b.token,chat:b.chat};save();return res.json({ok:true})}
  if(b.action==='testTelegram')return res.json({ok:await notify({name:'Teste do painel',price:10})});
  return res.status(400).json({error:'Ação inválida.'})
 }catch(e){return res.status(400).json({error:e.message||'Falha ao concluir.'})}
});
app.use(express.static(path.join(process.cwd(),'public'),{index:'index.html',setHeaders(res){res.set('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://*.up.railway.app; frame-ancestors 'none'; base-uri 'self'")}}));
app.use((err,req,res,next)=>res.status(400).json({error:'Arquivo inválido ou acima do limite.'}));
const server=app.listen(Number(process.env.PORT)||8080,'0.0.0.0',()=>{console.log('Rock Flow QR disponível');if(PASSWORD.length>=16&&existsSync(path.join(ROOT,'session'))&&(!process.env.RAILWAY_ENVIRONMENT||process.env.RAILWAY_VOLUME_MOUNT_PATH))connect().catch(e=>console.error('Reconexão:',e.message))});

// Close Chrome before Railway stops the container to avoid stale profile locks.
let shuttingDown=false;
async function shutdown(){
  if(shuttingDown)return;shuttingDown=true;
  ++generation;clearConnectTimer();status='stopping';readyAt=0;
  server.close();
  try{if(client?.pupBrowser?.isConnected())await bounded(client.pupBrowser.close(),8000)}catch(e){console.warn('Encerramento do Chromium:',e.message)}
  process.exit(0);
}
process.once('SIGTERM',shutdown);
process.once('SIGINT',shutdown);
