'use strict';
const $=id=>document.getElementById(id), all=s=>[...document.querySelectorAll(s)];
let password='', snapshot=null, dirty=false, timer=null, seenPending=new Set(), firstLoad=true;
const fmt=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}), stages={name:'Aguardando nome',intro:'Aguardando resposta',offer:'Oferta enviada',sending:'Enviando',pending:'Pix pendente',paid:'Confirmado',manual:'Atendimento manual',cancelled:'Cancelado'};
async function api(body){
  const opts={headers:{Authorization:'Bearer '+password},cache:'no-store'};
  if(body!==undefined){opts.method='POST';if(body instanceof FormData)opts.body=body;else{opts.headers['Content-Type']='application/json';opts.body=JSON.stringify(body)}}
  const r=await fetch('/.netlify/functions/admin',opts);
  let data;try{data=await r.json()}catch{throw Error('API indisponível. Confira o deploy e as variáveis do Netlify.')}
  if(!r.ok)throw Error(data.error||'Falha na comunicação');
  return data;
}
function toast(message){$('toast').textContent=message;$('toast').hidden=false;clearTimeout(toast.timeout);toast.timeout=setTimeout(()=>$('toast').hidden=true,4500)}
function page(id){all('[data-view]').forEach(x=>x.hidden=x.dataset.view!==id);all('[data-page]').forEach(x=>x.classList.toggle('active',x.dataset.page===id));$('page-title').textContent={overview:'Visão geral',flow:'Editar fluxo',leads:'Leads e vendas',settings:'Integrações'}[id]}
all('[data-page]').forEach(b=>b.onclick=()=>page(b.dataset.page));
$('webhook-url').value=location.origin+'/.netlify/functions/webhook';
$('copy-url').onclick=async()=>{try{await navigator.clipboard.writeText($('webhook-url').value);toast('URL copiada.')}catch{toast('Selecione e copie a URL.')}};
function fill(cfg){const f=$('flow-form');for(const [k,v] of Object.entries(cfg))if(f.elements.namedItem(k))f.elements.namedItem(k).value=v;$('telegram-toggle').checked=cfg.notifications;dirty=false;$('edit-status').textContent='Fluxo salvo.'}
$('flow-form').oninput=()=>{dirty=true;$('edit-status').textContent='Alterações ainda não salvas.'};
function readForm(){const out={...snapshot.config};for(const el of $('flow-form').elements)if(el.name)out[el.name]=el.type==='number'?Number(el.value):el.value;return out}
function elem(tag,txt,cls){const el=document.createElement(tag);if(txt!==undefined)el.textContent=txt;if(cls)el.className=cls;return el}
function row(lead){
 const r=elem('div',undefined,'row'),person=elem('div',undefined,'person');person.append(elem('strong',lead.name||'Sem nome'),elem('small','+'+lead.id+' • '+new Date(lead.updatedAt).toLocaleString('pt-BR')));if(lead.notice){person.append(document.createElement('br'),elem('small',lead.notice))}r.append(person);
 const badge=elem('span',stages[lead.stage]||lead.stage,'pill '+(lead.stage==='pending'?'pending':lead.stage==='paid'?'on':''));r.append(badge,elem('strong',fmt.format(lead.price)));
 const buttons=elem('div',undefined,'row-actions'),a=elem('a','Abrir conversa');a.href='https://wa.me/'+encodeURIComponent(lead.id);a.target='_blank';a.rel='noopener noreferrer';buttons.append(a);
 if(lead.stage==='pending'){const b=elem('button','Confirmar Pix','primary');b.onclick=async()=>{if(confirm('Você conferiu que o valor realmente caiu na sua conta?'))await leadAction(lead.id,'paid')};buttons.append(b)}
 if(!['paid','manual','cancelled'].includes(lead.stage)){const b=elem('button','Assumir','secondary');b.onclick=()=>leadAction(lead.id,'manual');buttons.append(b)}
 if(lead.stage==='manual'){const b=elem('button','Marcar pendente','secondary');b.onclick=()=>leadAction(lead.id,'pending');buttons.append(b)}
 r.append(buttons);return r;
}
function renderList(target,items,empty){const d=$(target);d.replaceChildren();if(!items.length)d.append(elem('p',empty,'empty'));else items.forEach(x=>d.append(row(x)))}
function renderLeads(){const filter=$('filter').value,q=$('search').value.toLowerCase();renderList('lead-list',snapshot.leads.filter(l=>(filter==='all'||l.stage===filter)&&((l.name||'')+' '+l.id).toLowerCase().includes(q)),'Nenhum lead encontrado.')}
$('filter').onchange=renderLeads;$('search').oninput=renderLeads;
function render(data,initial=false){
 snapshot=data;const leads=data.leads,pending=leads.filter(l=>l.stage==='pending'),paid=leads.filter(l=>l.stage==='paid');
 $('m-leads').textContent=leads.length;$('m-pending').textContent=pending.length;$('m-paid').textContent=paid.length;$('m-money').textContent=fmt.format(paid.reduce((t,l)=>t+l.price,0));$('m-rate').textContent='Conversão: '+(leads.length?(paid.length/leads.length*100).toFixed(1).replace('.',','):0)+'%';$('nav-count').textContent=pending.length;
 $('toggle').textContent=data.config.enabled?'Pausar bot':'Ativar bot';$('side-status').textContent=data.config.enabled?'● Bot ativo':'● Desativado';$('side-status').className='pill '+(data.config.enabled?'on':'');$('banner').hidden=data.integration;$('banner').textContent='Integração ainda não configurada. Cadastre as variáveis no Netlify antes de ativar.';
 $('integration-info').textContent=data.integration?'Variáveis da integração presentes. Faça um teste real do webhook.':'Aguardando configuração da API oficial.';
 $('telegram-state').textContent=data.telegram?'Credenciais do Telegram presentes.':'Telegram opcional: configure TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID.';
 $('test-telegram').disabled=!data.telegram;
 if(initial||!dirty)fill(data.config);
 renderList('pending-list',pending,'Nenhum pagamento pendente no momento.');renderLeads();
 for(const l of pending){if(!firstLoad&&!seenPending.has(l.id)){toast('Nova venda pendente: '+(l.name||'Novo lead'));if('Notification' in window&&Notification.permission==='granted')new Notification('Venda pendente',{body:(l.name||'Novo lead')+' • '+fmt.format(l.price)})}seenPending.add(l.id)}
 firstLoad=false;
}
async function refresh(initial=false){try{render(await api(),initial)}catch(e){toast(e.message)}}
async function leadAction(id,stage){try{await api({action:'lead',id,stage});await refresh();toast('Registro atualizado.')}catch(e){toast(e.message)}}
$('login-form').onsubmit=async e=>{e.preventDefault();password=$('password').value;$('login-error').textContent='';try{const data=await api();$('password').value='';$('login').hidden=true;$('app').hidden=false;render(data,true);timer=setInterval(()=>refresh(),12000)}catch(err){password='';$('login-error').textContent=err.message}};
$('logout').onclick=()=>{clearInterval(timer);password='';snapshot=null;dirty=false;firstLoad=true;seenPending.clear();$('app').hidden=true;$('login').hidden=false};
$('refresh').onclick=()=>refresh();
async function save(config,replaceForm=true){try{const r=await api({action:'save',config});if(replaceForm)fill(r.config);await refresh();toast('Configurações salvas.')}catch(e){toast(e.message)}}
$('flow-form').onsubmit=e=>{e.preventDefault();save(readForm())};
$('toggle').onclick=()=>{if(dirty){toast('Salve as alterações do fluxo antes de ativar ou pausar.');return}save({...snapshot.config,enabled:!snapshot.config.enabled})};
$('telegram-toggle').onchange=()=>{if(dirty){$('telegram-toggle').checked=snapshot.config.notifications;toast('Salve primeiro as mudanças do fluxo.');return}save({...snapshot.config,notifications:$('telegram-toggle').checked})};
$('test-telegram').onclick=async()=>{try{const r=await api({action:'testTelegram'});toast(r.ok?'Alerta de teste enviado.':'Telegram não configurado.')}catch(e){toast(e.message)}};
async function allowNotifications(){if(!('Notification' in window)){toast('Este navegador não oferece alertas.');return}const result=await Notification.requestPermission();toast(result==='granted'?'Alertas ativados enquanto o painel estiver aberto.':'Permissão não concedida.')}
$('enable-notify').onclick=allowNotifications;$('notify-settings').onclick=allowNotifications;
all('[data-upload]').forEach(b=>b.onclick=async()=>{const k=b.dataset.upload,file=$(k+'-upload').files[0];if(!file){toast('Escolha um arquivo.');return}if(file.size>4*1024*1024){toast('Limite de 4 MB. Use um ID de mídia para vídeos maiores.');return}b.disabled=true;try{const fd=new FormData();fd.append('file',file);const r=await api(fd);$('flow-form').elements.namedItem(k).value=r.media.id;dirty=true;$('edit-status').textContent='Mídia carregada. Salve o fluxo.';toast('Mídia carregada na Meta.')}catch(e){toast(e.message)}finally{b.disabled=false}});
