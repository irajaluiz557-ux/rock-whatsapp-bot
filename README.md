# Rock Flow QR — Netlify + Railway

Painel web roxo hospedado no Netlify, com servidor Node/Chromium persistente no Railway. O fluxo usa o QR Code do WhatsApp Web (integração não oficial, sujeita a indisponibilidade e restrições de conta). Somente conversas privadas iniciadas pela frase configurada podem entrar no fluxo. Não realiza importação de contatos nem disparo em massa.

## 1. Railway (motor)

1. Em https://railway.com/new, selecione Deploy from GitHub Repo.
2. Escolha irajaluiz557-ux/rock-whatsapp-bot, branch main. O Dockerfile na raiz é detectado automaticamente. Não altere a pasta base.
3. Abra o serviço. Adicione um **Volume** com caminho de montagem `/data` antes de conectar o WhatsApp. Essa pasta preserva a sessão, leads, mídia e configurações. Mantenha apenas uma instância/replica e o serviço sempre ativo.
4. Em Variables, crie apenas `ADMIN_PASSWORD`, com senha aleatória, exclusiva de pelo menos 16 caracteres. Guarde-a fora do GitHub. O Railway cria PORT e RAILWAY_VOLUME_MOUNT_PATH automaticamente.
5. Em Settings → Networking/Public Networking, gere um domínio HTTPS `*.up.railway.app`. Aguarde o deploy ficar saudável. Se necessário, configure Healthcheck Path `/health`.
6. Abra o painel em https://rockflow.netlify.app e entre com o domínio Railway completo e a senha configurada. O serviço Railway também serve o painel diretamente em seu próprio domínio.

**Custos:** Railway pode cobrar pelo funcionamento contínuo do Chromium e pelo volume. Verifique o plano e configure limite de despesas; não é uma hospedagem gratuita garantida. O QR não é uma API oficial da Meta.

## 2. Conectar / testar

1. Na aba Integrações, clique Conectar / gerar QR Code. Aguarde e escaneie em WhatsApp → Aparelhos conectados → Conectar aparelho.
2. Em Editar fluxo, envie o áudio e o vídeo demonstrativo autorizados (áudio até 20 MB; vídeo MP4 até 100 MB e 10 minutos, com compressão automática para até 15 MB), confira as mensagens e a chave Pix. A ativação exige as duas mídias. O áudio é convertido em OGG/Opus, e o ID gerado fica no formulário. Salve.
3. Confira a frase de entrada: `Olá! Tenho interesse no pacote de +6.000 músicas de Rock por R$10. 🤘`.
4. Clique Ativar bot. Envie a frase de outro número depois da conexão. Teste também uma mensagem comum: não deve disparar. A automação atende o texto, não confirma a origem no anúncio.
5. Após a confirmação de entrega do áudio, o bot pede o nome. Só um nome reconhecido libera vídeo e mensagens da oferta; só uma autorização afirmativa clara libera o Pix em mensagens separadas. Dúvidas, recusas, falhas de entrega ou respostas durante um envio interrompem o fluxo; assuma manualmente. Em reinício no meio de uma sequência, não há reenvio automático.
6. Para concluir, confirme o Pix apenas após verificar o crédito na conta. O painel registra a venda, não entrega automaticamente.

A tela de gravação é uma indicação visual enquanto o áudio pré-gravado está sendo preparado. O bot requer áudio e vídeo válidos para ativar. Para ambas as mídias, a próxima mensagem só é liberada após o recibo de entrega ao dispositivo (não apenas confirmação pelo servidor), com prazo máximo de 120 segundos; isso não significa que o cliente ouviu ou assistiu. O modo QR pode deixar de funcionar se WhatsApp Web mudar. O bot não cria contatos na agenda do telefone.

## 3. Notificações

O painel exibe um alerta para novas vendas pendentes enquanto estiver aberto. Permita notificações do navegador. Para avisos com o painel fechado, opcionalmente crie um bot no Telegram, inicie uma conversa com ele e salve o token e chat ID em Integrações. Clique Testar Telegram. O token fica no volume, não no GitHub. Proteja o acesso à conta Railway e ao volume.

## 4. Segurança

- Nunca compartilhe o QR, senha, volume ou arquivos de sessão.
- O painel só envia a senha para o domínio Railway que você selecionou. Escolha o domínio da sua própria conta. Toda conexão pública deve utilizar HTTPS.
- O Chromium utiliza parâmetros de sandbox reduzido para compatibilidade com contêiner; não faça o servidor acessar páginas de terceiros. Use um serviço dedicado e mantenha as dependências atualizadas.
- Não coloque dados pessoais ou mídia privada no repositório. Dados são salvos no volume com acesso administrativo; configure retenção e backups conforme suas obrigações. Retenha apenas leads necessários.
- O código não envia mensagens a partir de histórico, grupos ou lista de contatos. Ações dependem de evento recebido após o estado de conexão pronto. O bot começa desativado; desconectar pausa a automação.
- Não existe confirmação bancária automática. Comercialize somente conteúdo autorizado e cumpra as promessas da oferta.
- O projeto anterior Cloud API foi substituído; não precisa de WHATSAPP_TOKEN, META_APP_SECRET, WORKER_SECRET ou demais variáveis Meta no Netlify. Se já criou credenciais, remova-as pelo próprio painel do Netlify quando confirmar que não são utilizadas em outro serviço.

## Testes

Na raiz: `npm test` e `npm run build`. Esses testes validam regras de entrada e estados; a sessão real do WhatsApp só pode ser testada depois de hospedar o motor e escanear um QR válido.
