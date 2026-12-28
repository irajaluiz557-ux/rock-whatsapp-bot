# Rock Flow — WhatsApp Cloud

Painel roxo para operar a oferta Rock sem deixar um computador ligado. Front-end estático, funções Netlify e armazenamento privado Netlify Blobs. A automação vem **desativada**.

## 1. Deploy

1. No Netlify, escolha **Add new project → Import an existing project → GitHub**.
2. Selecione este repositório e confirme. O arquivo netlify.toml já define build e pasta public.
3. Em **Project configuration → Environment variables**, crie as variáveis abaixo (contexto de produção, acessíveis às funções). Redeploy após alterar.
4. Abra o site e entre usando a senha ADMIN_PASSWORD. O painel não é protegido pelo GitHub: a autenticação acontece no servidor.

| Variável | Preenchimento |
|---|---|
| ADMIN_PASSWORD | Senha única, aleatória, com pelo menos 16 caracteres |
| WORKER_SECRET | Segredo aleatório independente, pelo menos 32 caracteres |
| WHATSAPP_TOKEN | Token de acesso da Meta para WhatsApp (produção: token autorizado e gerenciado) |
| WHATSAPP_PHONE_ID | Phone Number ID da Meta, não é o telefone |
| META_APP_SECRET | App Secret do aplicativo Meta |
| META_VERIFY_TOKEN | Texto secreto criado por você para verificar webhook |
| GRAPH_VERSION | Versão da Graph API habilitada no seu aplicativo, no formato vNN.N |
| TELEGRAM_BOT_TOKEN | Opcional: token do seu bot no Telegram |
| TELEGRAM_CHAT_ID | Opcional: identificador do chat onde você quer os alertas |

Nunca coloque credenciais, arquivos de áudio privados, mensagens reais de clientes ou chaves de pagamento no GitHub. O repositório pode ser privado ou público; recomendamos torná-lo privado. Os dados ficam no armazenamento do deploy. Proteja também o acesso à conta Netlify.

## 2. Conectar WhatsApp oficial

1. Em developers.facebook.com, crie/abra um aplicativo com WhatsApp Business Platform. Configure o número comercial e suas permissões. O QR do bot antigo **não** funciona nesta integração. Consulte a Meta sobre o suporte a coexistência com o WhatsApp Business App e a elegibilidade do seu número antes de migrar.
2. Copie a URL exibida em Integrações do painel (https://seu-site.netlify.app/.netlify/functions/webhook).
3. No webhook do app Meta, informe a URL e o mesmo META_VERIFY_TOKEN. Assine o campo messages e conecte o aplicativo à conta WhatsApp Business.
4. Configure o fluxo e a chave Pix pelo painel. Use somente conteúdo e mídias que você tem autorização de comercializar.
5. Em Editar fluxo, carregue áudio e vídeo. O painel envia arquivos até 4 MB para a Meta. Para arquivos maiores, utilize um ID de mídia já obtido pela API Meta ou uma URL HTTPS direta de mídia autorizada. IDs de mídia têm validade limitada; substitua se expirarem. Se não houver áudio ou vídeo, o fluxo usa a alternativa textual.
6. Teste primeiro com um número autorizado de teste do Meta; envie a frase de entrada exata após ativar. Confirme que mensagens comuns, grupos e eventos antigos não iniciam atendimento.
7. Ative o bot quando tudo estiver configurado. O fluxo aceita apenas o gatilho exato no primeiro contato e responde dentro da janela de atendimento do cliente; eventos recebidos com atraso superior a cinco minutos são ignorados. A origem Ads é inferida pela frase, não verificada pela plataforma.

## 3. Alertas de venda pendente

Quando o Pix é enviado com sucesso, o lead fica pendente no painel. Para receber alertas mesmo com o painel fechado, crie seu bot no Telegram, inicie uma conversa com ele, obtenha o chat ID e configure as duas variáveis acima. No painel, ative a opção Telegram e use Testar Telegram. Não publique o token. Alertas nativos de navegador são opcionais e dependem do painel aberto/permissão.

Só marque uma venda como confirmada após verificar o crédito na conta. A confirmação não envia o produto automaticamente. O botão Abrir conversa direciona para o WhatsApp; verifique a compatibilidade do seu número com o aplicativo. Para enviar mensagens manualmente, use um atendimento profissional compatível com seu número Cloud API.

## 4. Segurança e limitações

- Webhook verifica a assinatura HMAC da Meta; processamento de fundo verifica assinatura própria. O painel exige autenticação e usa HTTPS em produção.
- Eventos repetidos são deduplicados e alterações de etapa usam escrita condicional. Em falha de envio, a etapa passa para atendimento manual, sem reenvio automático; se uma execução for interrompida à força, o lead pode ficar em Enviando e deve ser assumido manualmente.
- Não há lista de contatos, disparo em massa, reativação automática ou leitura do WhatsApp pessoal. O status de gravação não faz parte da integração Cloud API implementada.
- Caso a fila esteja indisponível o webhook devolve erro; a Meta pode tentar novamente. Se um evento for recebido quando um envio já estiver em andamento, a automação não avança automaticamente, exceto recusa; use atendimento manual se necessário.
- Custos e limites dependem dos planos Netlify e Meta; não há garantia de hospedagem gratuita ou disponibilidade contínua. Respeite regras da Meta e LGPD. O armazenamento retém histórico e deduplicação; o operador deve remover dados expirados em Data & Storage > Blobs conforme sua política de retenção.
- O painel não substitui um CRM completo; não integra extrato bancário ou confirma vendas automaticamente. Use apenas afirmações verdadeiras e conteúdo licenciado.

## Teste local

Node 22+; npm install; npm test; npm run build. Para executar funções e Blobs localmente use Netlify Dev com um projeto vinculado. Nunca execute teste de envio com uma conta real sem configurar e conferir o gatilho.

Documentação: https://docs.netlify.com/build/functions/background-functions/ • https://docs.netlify.com/build/data-and-storage/netlify-blobs/ • https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/
