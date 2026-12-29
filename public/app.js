'use strict';
const $=id=>document.getElementById(id), all=s=>[...document.querySelectorAll(s)];
let backend='',password='', snapshot=null, dirty=false, timer=null, seenPending=new Set(), firstLoad=true;
const fmt=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}), stages={name:'Aguardando nome',intro:'Aguardando resposta',offer:'Oferta enviada',confirm:'Aguardando autorização do Pix',sending:'Enviando / aguardando entrega',pending:'Pix pendente',paid:'Confirmado',manual:'Atendimento manual',rearmed:'Aguardando novo teste',cancelled:'Cancelado'};
async function api(body){
  const opts={headers:{Authorization:'Bearer '+password},cache:'no-store'};
  if(body!==undefined){opts.method='POST';if(body instanceof FormData)opts.body=body;else{opts.headers['Content-Type']='application/json';opts.body=JSON.stringify(body)}}
  const url=backend+'/api'+(body instanceof FormData?'/upload':'');
  const r=await fetch(url,opts);
  let data;try{data=await r.json()}catch{throw Error('API indisponível. Confira o deploy e as variáveis do Netlify.')}
  if(!r.ok)throw Error(data.error||'Falha na comunicação');
  return data;
}
function toast(message){$('toast').textContent=message;$('toast').hidden=false;clearTimeout(toast.timeout);toast.timeout=setTimeout(()=>$('toast').hidden=true,4500)}
function page(id){all('[data-view]').forEach(x=>x.hidden=x.dataset.view!==id);all('[data-page]').forEach(x=>x.classList.toggle('active',x.dataset.page===id));$('page-title').textContent={overview:'Visão geral',flow:'Editar fluxo',leads:'Leads e vendas',settings:'Integrações'}[id]}
all('[data-page]').forEach(b=>b.onclick=()=>page(b.dataset.page));
const onRailway=location.hostname.endsWith('.up.railway.app');
if(onRailway){$('backend').value=location.origin;$('backend').readOnly=true}
else {try{$('backend').value=localStorage.getItem('rock-backend')||''}catch{}}
function validBackend(value){const u=new URL(value);if(u.protocol!=='https:'||!u.hostname.endsWith('.up.railway.app')||u.username||u.password||u.port||u.pathname!=='/'||u.search||u.hash)throw Error('Informe a URL HTTPS do serviço Railway (.up.railway.app).');return u.origin}
function fill(cfg){const f=$('flow-form');for(const [k,v] of Object.entries(cfg))if(f.elements.namedItem(k))f.elements.namedItem(k).value=v;$('telegram-toggle').checked=cfg.notifications;dirty=false;$('edit-status').textContent='Fluxo salvo.'}
$('flow-form').oninput=()=>{dirty=true;$('edit-status').textContent='Alterações ainda não salvas.'};
function readForm(){const out={...snapshot.config};for(const el of $('flow-form').elements)if(el.name)out[el.name]=el.type==='number'?Number(el.value):el.value;return out}
function elem(tag,txt,cls){const el=document.createElement(tag);if(txt!==undefined)el.textContent=txt;if(cls)el.className=cls;return el}
function row(lead){
 const r=elem('div',undefined,'row'),person=elem('div',undefined,'person');person.append(elem('strong',lead.name||'Sem nome'),elem('small',(lead.phone?'+'+lead.phone:lead.id)+' • '+new Date(lead.updatedAt).toLocaleString('pt-BR')));if(lead.notice){person.append(document.createElement('br'),elem('small',lead.notice))}r.append(person);
 const badge=elem('span',stages[lead.stage]||lead.stage,'pill '+(lead.stage==='pending'?'pending':lead.stage==='paid'?'on':''));r.append(badge,elem('strong',fmt.format(lead.price)));
 const buttons=elem('div',undefined,'row-actions'),a=elem('a','Abrir conversa');a.href='https://wa.me/'+encodeURIComponent(lead.phone||lead.id.split('@')[0]);a.target='_blank';a.rel='noopener noreferrer';if(lead.phone||lead.id.endsWith('@c.us'))buttons.append(a);
 if(lead.stage==='pending'){const b=elem('button','Confirmar Pix','primary');b.onclick=async()=>{if(confirm('Você conferiu que o valor realmente caiu na sua conta?'))await leadAction(lead.id,'paid')};buttons.append(b)}
 if(!['paid','manual','cancelled'].includes(lead.stage)){const b=elem('button','Assumir','secondary');b.onclick=()=>leadAction(lead.id,'manual');buttons.append(b)}
 if(lead.stage==='manual'){const b=elem('button','Marcar pendente','secondary');b.onclick=()=>leadAction(lead.id,'pending');buttons.append(b)}
 if(['manual','cancelled'].includes(lead.stage)){const b=elem('button','Liberar novo teste','secondary');b.onclick=async()=>{if(!confirm('Liberar apenas este contato? O áudio só será enviado se ele mandar novamente o gatilho, após a liberação.'))return;try{await api({action:'rearm',id:lead.id});await refresh();toast('Teste liberado. Envie novamente a mensagem de entrada.')}catch(e){toast(e.message)}};buttons.append(b)}
 r.append(buttons);return r;
}
function renderList(target,items,empty){const d=$(target);d.replaceChildren();if(!items.length)d.append(elem('p',empty,'empty'));else items.forEach(x=>d.append(row(x)))}
function renderLeads(){const filter=$('filter').value,q=$('search').value.toLowerCase();renderList('lead-list',snapshot.leads.filter(l=>(filter==='all'||l.stage===filter)&&((l.name||'')+' '+l.id).toLowerCase().includes(q)),'Nenhum lead encontrado.')}
$('filter').onchange=renderLeads;$('search').oninput=renderLeads;
function render(data,initial=false){
 snapshot=data;const leads=data.leads,pending=leads.filter(l=>l.stage==='pending'),paid=leads.filter(l=>l.stage==='paid');
 $('m-leads').textContent=leads.length;$('m-pending').textContent=pending.length;$('m-paid').textContent=paid.length;$('m-money').textContent=fmt.format(paid.reduce((t,l)=>t+l.price,0));$('m-rate').textContent='Conversão: '+(leads.length?(paid.length/leads.length*100).toFixed(1).replace('.',','):0)+'%';$('nav-count').textContent=pending.length;
 $('toggle').textContent=data.config.enabled?'Pausar bot':'Ativar bot';$('side-status').textContent=data.config.enabled?'● Bot ativo':'● Desativado';$('side-status').className='pill '+(data.config.enabled?'on':'');$('banner').hidden=data.integration;$('banner').textContent='WhatsApp desconectado. Abra Integrações e escaneie o QR Code.';
 $('integration-info').textContent={ready:'WhatsApp conectado.',qr:'Escaneie o QR Code abaixo.',connecting:'Iniciando sessão. Aguarde alguns segundos.',disconnected:'WhatsApp desconectado.',stopping:'Encerrando sessão...',error:'Sessão com erro.'}[data.connection?.status]||'Aguardando conexão.';
 if(data.connection?.error)$('integration-info').textContent+=' '+data.connection.error;
 const d=data.diagnosis;if(d){
   $('diagnostic-count').textContent='Eventos: '+d.events+' • Recuperadas: '+d.fallback+' • Aceitas: '+d.accepted+' • Áudios enviados: '+(d.sent||0);
   $('diagnostic-last').textContent=d.lastReason+(d.lastAt?' — '+new Date(d.lastAt).toLocaleTimeString('pt-BR'):'');
   $('diagnostic-poll').textContent=(d.pollError||(d.pollAt?'Última verificação: '+new Date(d.pollAt).toLocaleTimeString('pt-BR'):'Verificação de mensagens ainda não iniciada.'))+(Number.isFinite(d.memoryPercent)?' • Memória: '+d.memoryPercent+'%':'')+(d.recoveries?' • Reconexões: '+d.recoveries:'');
 }
 const qr=data.connection?.qr;$('qr-wrap').hidden=!qr;if(qr)$('qr-img').src=qr;else $('qr-img').removeAttribute('src');
 $('connect-wa').disabled=['ready','connecting','qr','stopping','error'].includes(data.connection?.status);$('disconnect-wa').disabled=data.connection?.status==='stopping';$('reset-wa').disabled=data.connection?.status==='stopping';
 $('telegram-state').textContent=data.telegram?'Telegram configurado.':'Telegram opcional: informe o token e o chat ID para alertas com o painel fechado.';
 $('test-telegram').disabled=!data.telegram;
 if(initial||!dirty)fill(data.config);
 renderList('pending-list',pending,'Nenhum pagamento pendente no momento.');renderLeads();
 for(const l of pending){if(!firstLoad&&!seenPending.has(l.id)){toast('Nova venda pendente: '+(l.name||'Novo lead'));if('Notification' in window&&Notification.permission==='granted')new Notification('Venda pendente',{body:(l.name||'Novo lead')+' • '+fmt.format(l.price)})}seenPending.add(l.id)}
 firstLoad=false;
}
async function refresh(initial=false){try{render(await api(),initial)}catch(e){toast(e.message)}}
async function leadAction(id,stage){try{await api({action:'lead',id,stage});await refresh();toast('Registro atualizado.')}catch(e){toast(e.message)}}
$('login-form').onsubmit=async e=>{e.preventDefault();password=$('password').value;$('login-error').textContent='';try{backend=validBackend($('backend').value);const data=await api();try{localStorage.setItem('rock-backend',backend)}catch{}$('password').value='';$('login').hidden=true;$('app').hidden=false;render(data,true);timer=setInterval(()=>refresh(),5000)}catch(err){password='';$('login-error').textContent=err.message}};
$('logout').onclick=()=>{clearInterval(timer);password='';snapshot=null;dirty=false;firstLoad=true;seenPending.clear();$('app').hidden=true;$('login').hidden=false};
$('refresh').onclick=()=>refresh();
async function save(config,replaceForm=true){try{const r=await api({action:'save',config});if(replaceForm)fill(r.config);await refresh();toast('Configurações salvas.')}catch(e){toast(e.message)}}
$('flow-form').onsubmit=e=>{e.preventDefault();save(readForm())};
$('toggle').onclick=()=>{if(dirty){toast('Salve as alterações do fluxo antes de ativar ou pausar.');return}save({...snapshot.config,enabled:!snapshot.config.enabled})};
$('telegram-toggle').onchange=()=>{if(dirty){$('telegram-toggle').checked=snapshot.config.notifications;toast('Salve primeiro as mudanças do fluxo.');return}save({...snapshot.config,notifications:$('telegram-toggle').checked})};
$('test-telegram').onclick=async()=>{try{const r=await api({action:'testTelegram'});toast(r.ok?'Alerta de teste enviado.':'Telegram não configurado.')}catch(e){toast(e.message)}};
async function allowNotifications(){if(!('Notification' in window)){toast('Este navegador não oferece alertas.');return}const result=await Notification.requestPermission();toast(result==='granted'?'Alertas ativados enquanto o painel estiver aberto.':'Permissão não concedida.')}
$('enable-notify').onclick=allowNotifications;$('notify-settings').onclick=allowNotifications;
all('[data-upload]').forEach(b=>b.onclick=async()=>{
 const k=b.dataset.upload,file=$(k+'-upload').files[0];if(!file){toast('Escolha um arquivo.');return}
 const max=k==='video'?100:20;if(file.size>max*1024*1024){toast('Limite de '+max+' MB para '+(k==='video'?'vídeo':'áudio')+'.');return}
 b.disabled=true;const original=b.textContent;b.textContent='Enviando / processando…';
 $('edit-status').textContent='Carregando mídia. Aguarde a conclusão.';
 try{
  const fd=new FormData();fd.append('file',file);const r=await api(fd);$('flow-form').elements.namedItem(k).value=r.media.id;
  dirty=true;const size=r.media.bytes? ' ('+(r.media.bytes/1048576).toFixed(1).replace('.',',')+' MB)':'';
  $('edit-status').textContent=(r.media.compressed?'Vídeo comprimido':'Mídia carregada')+size+'. Salve o fluxo.';
  toast((r.media.compressed?'Vídeo comprimido com sucesso':'Mídia carregada')+size+'.');
 }catch(e){$('edit-status').textContent='Falha ao carregar. Confira o aviso.';toast(e.message)}finally{b.disabled=false;b.textContent=original}
});


$('connect-wa').onclick=async()=>{try{await api({action:'connect'});await refresh();toast('Conexão iniciada. Aguarde o QR Code.')}catch(e){toast(e.message)}};
$('disconnect-wa').onclick=async()=>{if(!confirm('Desconectar o WhatsApp e pausar o bot?'))return;try{await api({action:'disconnect'});await refresh();toast('WhatsApp desconectado. O bot foi pausado.')}catch(e){toast(e.message)}};
$('save-telegram').onclick=async()=>{try{await api({action:'telegram',token:$('telegram-token').value.trim(),chat:$('telegram-chat').value.trim()});$('telegram-token').value='';$('telegram-chat').value='';await refresh();toast('Telegram salvo.')}catch(e){toast(e.message)}};

$('reset-wa').onclick=async()=>{if(!confirm('Redefinir apenas a sessão do WhatsApp? Será necessário escanear outro QR Code. Seus leads, mídias e configurações serão preservados.'))return;try{await api({action:'resetSession'});await refresh();toast('Sessão redefinida. Conecte novamente e clique em Ativar bot.')}catch(e){toast(e.message);await refresh()}};
