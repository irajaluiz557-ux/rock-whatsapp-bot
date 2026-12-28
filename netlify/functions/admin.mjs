import {validAdmin,json,configured} from '../../lib/security.mjs';
import {db,read,config,cas,leads,leadKey} from '../../lib/store.mjs';
import {configFrom} from '../../lib/flow.mjs';
import {upload,notify} from '../../lib/meta.mjs';
export default async function(req){
  if(!validAdmin(req))return json({error:'Acesso negado. Configure ADMIN_PASSWORD no Netlify.'},401);
  try{
    if(req.method==='GET'){
      return json({config:await config(),leads:await leads(),integration:configured(),telegram:Boolean(process.env.TELEGRAM_BOT_TOKEN&&process.env.TELEGRAM_CHAT_ID)});
    }
    if(req.method!=='POST')return json({error:'Método inválido'},405);
    if(req.headers.get('content-type')?.includes('multipart/form-data')){
      const form=await req.formData(),file=form.get('file');
      if(!file||typeof file==='string'||!file.size||file.size>4*1024*1024||!['audio/ogg','audio/mpeg','audio/aac','audio/mp4','video/mp4'].includes(file.type))return json({error:'Use áudio OGG/MP3/AAC ou vídeo MP4, até 4 MB.'},400);
      if(!process.env.WHATSAPP_TOKEN||!process.env.WHATSAPP_PHONE_ID||!process.env.GRAPH_VERSION)return json({error:'Configure a API Meta primeiro.'},409);
      return json({media:await upload(file)});
    }
    const body=await req.json();
    if(body.action==='save'){
      const old=await read('config'),previous=await config();
      const updated=configFrom(body.config||{},previous);
      if(updated.enabled&&!configured())return json({error:'Configure todas as variáveis da integração antes de ativar.'},409);
      if(!await cas('config',updated,old))return json({error:'Configuração alterada. Atualize a página.'},409);
      return json({config:updated});
    }
    if(body.action==='lead'&&/^\d{6,20}$/.test(String(body.id))&&['paid','manual','cancelled','pending'].includes(body.stage)){
      const key=leadKey(body.id),old=await read(key);
      if(!old)return json({error:'Lead não encontrado'},404);
      if(body.stage==='paid'&&old.data.stage!=='pending')return json({error:'Só confirme pagamentos pendentes.'},409);
      if(!await cas(key,{...old.data,stage:body.stage,updatedAt:Date.now(),...(body.stage==='paid'?{paidAt:Date.now(),notice:'Pagamento confirmado manualmente.'}:{})},old))return json({error:'Lead atualizado. Recarregue.'},409);
      return json({ok:true});
    }
    if(body.action==='testTelegram')return json({ok:await notify({name:'Teste do painel',price:10})});
    return json({error:'Ação inválida'},400);
  }catch(error){console.error('Admin:',error.message);return json({error:'Não foi possível concluir. Confira as configurações e os dados informados.'},400)}
}
