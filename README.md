# Plano Z · Central de Pedidos

## Versão completa — Fases 1 a 5

O pacote reúne o painel, a página pública do cliente, o gerador de PDF, as migrações do Supabase e a integração com o Meu Drive. O único acesso inicial é **plano.z.imp@gmail.com**, com perfil administrativo temporário. O banco está preparado para adicionar os perfis individuais depois.

O painel inclui cadastro de clientes, pedidos numerados, Kanban, histórico, anexos no Drive, filas de produção e conteúdo, indicadores e configuração da equipe. Em **Ferramentas** ficam precificação, banco de modelos, arquivo de orçamentos, solicitações de clientes e importação de histórico do ClickUp. Da coluna **Pendente**, um pedido pode ir para **Orçamento** após receber uma imagem ou link de referência. Cancelamentos registram o motivo.

A checklist de **Aprovado** exige a confirmação do sinal quando aplicável. Para confirmar o pagamento, o atendimento escolhe um comprovante privado ou escreve o recibo do pagamento em dinheiro. O registro é separado para sinal e quitação. A etapa **Finalizado** exige entrega, quitação e foto final.

Ao publicar o link, o pedido vai para **Aguardando aprovação**. A resposta do cliente atualiza o card para **Aprovado** ou, em caso de ajuste, devolve para **Orçamento** com a nota e o histórico da versão. A produção continua dependendo da checklist. A página do cliente exibe valores, imagens e o modelo selecionado. O atendimento combina o pagamento pelo WhatsApp.

A demonstração descarta alterações ao sair e usa apenas dados fictícios. Abra **Placa para bancada**, clique em **Montar orçamento**, salve, gere o PDF, publique e clique em **Abrir como cliente**. O exemplo traz um modelo STL. Teste **Pedir ajuste**, volte ao card e publique a versão seguinte. O modo fictício também tem pedidos em **Aprovado** e **Aguardando entrega / pagamento** para testar as checklists.

## Roteiro rápido de instalação

| Onde | O que você precisa fazer |
| --- | --- |
| GitHub | Criar um repositório público só para a Central, subir o conteúdo da pasta e ativar o Pages na branch `main`, pasta `/ (root)`. |
| Supabase | Criar o projeto, aplicar o SQL, implantar as funções privadas e públicas e criar as contas de login por e-mail e senha. A URL do projeto e a chave **Publishable** vão em `config.js`. |
| Google Drive | Criar a pasta restrita e implantar o Apps Script da Central usando a conta Plano Z como proprietária. |
| Google Sheets | As planilhas de backup são criadas automaticamente. Autorize o Apps Script de backup e instale o acionador semanal. |
| ClickUp | Etapa opcional. Exporte o CSV e importe no painel quando decidir trazer o histórico. |

Guarde senhas, segredos OAuth, chaves de serviço e segredos das funções nos painéis de configuração. O repositório público contém o código e a configuração pública do frontend.

## 1. Prévia local

Extraia o ZIP. No Windows, abra o terminal dentro da pasta `plano-z-central-de-pedidos` e execute:

```powershell
py -m http.server 8000
```

Se estiver usando macOS ou Linux, use `python3 -m http.server 8000`. Abra [http://localhost:8000](http://localhost:8000) e clique em **Abrir demonstração**. O modo de demonstração abre com pedidos fictícios e funciona com o Supabase ainda por configurar.

## 2. GitHub e Supabase

1. Crie um repositório público separado na conta Plano Z, por exemplo `plano-z-central-de-pedidos`.
2. Suba o conteúdo da pasta do projeto para a **raiz** do repositório, incluindo `.nojekyll`. Mantenha `index.html` na raiz. Em **Settings → Pages**, selecione **Deploy from a branch**, branch `main` e `/ (root)`. Guarde a URL exata publicada.
3. Crie o projeto no [Supabase](https://supabase.com/dashboard). Use um projeto dedicado à Central. Em um projeto vazio, execute uma vez `instalacao/instalacao_nova.sql` no **SQL Editor**. Esse arquivo reúne as migrações 001 a 005. Em seguida, execute as migrações restantes na pasta `supabase/migrations/`. Em instalações existentes, execute apenas as migrações faltantes, na ordem numérica. Faça a migração antes de publicar o código novo. O SQL cadastra a conta Plano Z, configura as permissões e cria o bucket privado de mídia.
4. No arquivo `config.js`, preencha `supabaseUrl` com a URL do projeto e `publishableKey` com a chave **Publishable**, começando por `sb_publishable_`. Faça commit desse arquivo com esses dois valores públicos.
5. Em **Authentication → URL Configuration**, registre a URL do GitHub Pages, incluindo o caminho e a barra final, em **Site URL** e em **Redirect URLs**.
6. Em **Authentication → Sign In / Providers**, mantenha o provedor **Email** habilitado e desative o cadastro público em **Allow new users to sign up**.
7. Em **Authentication → Users → Add user → Create new user**, crie `plano.z.imp@gmail.com` com uma senha própria e marque **Auto Confirm User**. Copie o **User UID** da conta criada. No **SQL Editor**, execute o vínculo inicial abaixo, substituindo `COLE_O_USER_UID` pelo ID copiado.

```sql
update public.equipe e
set auth_user_id = u.id
from auth.users u
where e.email = 'plano.z.imp@gmail.com'
  and lower(u.email) = e.email
  and u.email_confirmed_at is not null
  and u.id = 'COLE_O_USER_UID'::uuid;
```

[GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) · [Login por senha no Supabase](https://supabase.com/docs/guides/auth/passwords)

## 3. Meu Drive e Apps Script

1. Entre como `plano.z.imp@gmail.com` no [Google Drive](https://drive.google.com/). Crie a pasta **Plano Z — Central de Pedidos** e deixe o acesso geral como **Restrito**. Copie o ID depois de `/folders/` no link da pasta.
2. Gere um segredo aleatório com pelo menos 32 caracteres, por exemplo usando o gerador de senhas de um gerenciador. Você vai colar o mesmo valor em dois painéis privados.
3. Abra o [Google Apps Script](https://script.google.com/) com a mesma conta. Crie um projeto e substitua o conteúdo de `Code.gs` pelo arquivo `google-apps-script/Code.gs`.
4. Em **Configurações do projeto**, marque a opção para mostrar o manifesto `appsscript.json` no editor e cole o conteúdo do manifesto do pacote. Ainda nas configurações, adicione as **Propriedades do script** `ROOT_FOLDER_ID` (ID da pasta) e `DRIVE_BRIDGE_SECRET` (segredo gerado).
5. Escolha **Implantar → Nova implantação → App da Web**. Em **Executar como**, selecione a própria conta Plano Z. Em **Quem tem acesso**, escolha **Qualquer pessoa** para permitir chamadas da função do Supabase sem uma sessão Google interativa. Autorize o acesso ao Drive na conta proprietária e copie a URL terminada em `/exec`. A ponte só executa operações assinadas com o segredo da Etapa 4 e trabalha dentro da pasta configurada.

Cada pedido recebe uma subpasta pelo número do pedido. Se a integração falhar durante a criação, o pedido permanece cadastrado e o card oferece **Vincular pasta** para tentar novamente. Os colaboradores baixam os anexos pelo painel, após a validação da sessão. O link direto da pasta segue as permissões próprias do Drive.

[Implantar Apps Script como app da Web](https://developers.google.com/apps-script/guides/web?hl=pt-BR)

## 4. Implantar a função de arquivos

1. No Supabase, abra **Edge Functions → Secrets** e salve:
   - `CENTRAL_SITE_ORIGIN` com a origem do endereço publicado, por exemplo `https://planozimp-3d.github.io`, sem o caminho, sem barra final.
   - `DRIVE_BRIDGE_URL` com a URL `/exec` do Apps Script.
   - `DRIVE_BRIDGE_SECRET` com o mesmo segredo salvo no Apps Script.
2. Em **Edge Functions**, crie uma função pelo editor com o nome exato `drive`, substitua seu `index.ts` pelo conteúdo de `supabase/functions/drive/index.ts` e implante. Mantenha a verificação de JWT da função `drive` ativada. Se ela já existir, atualize o código para aceitar os PDFs. A função verifica a sessão, o papel, a etapa do pedido e o tipo de arquivo antes de liberar o download.
3. Crie a função `orcamento-midia` no mesmo editor, com `supabase/functions/orcamento-midia/index.ts`. Na configuração **dessa função**, desative **Verify JWT**. Ela atende à página sem login, consulta no banco o código do orçamento e assina somente os arquivos selecionados para aquele link. As URLs dos arquivos expiram em cinco minutos. O bucket `orcamento-midia` continua privado.
4. Crie também a função `cadastro-equipe` com `supabase/functions/cadastro-equipe/index.ts` e deixe **Verify JWT** desativado para receber o cadastro antes do login. A função valida o convite individual antes de criar a conta.
5. Alternativa pelo terminal, com a CLI do Supabase instalada e na pasta do projeto:

```text
supabase login
supabase link --project-ref REFERENCIA_DO_PROJETO
supabase functions deploy drive
supabase functions deploy orcamento-midia --no-verify-jwt
supabase functions deploy cadastro-equipe --no-verify-jwt
```

Chaves privadas, segredo da ponte e credenciais Google pertencem aos painéis de configuração. A chave pública do Supabase é a única chave usada no site.

[Implantar Edge Functions pelo painel](https://supabase.com/docs/guides/functions/quickstart-dashboard) · [Variáveis e segredos](https://supabase.com/docs/guides/functions/secrets)

## 5. Verificar a instalação

- Abra o Pages em uma janela anônima e entre com o e-mail e a senha da Plano Z. Uma conta fora da lista deve ficar sem acesso aos pedidos.
- Crie um cliente e um pedido **fictícios**. Confirme o número, o histórico e a nova pasta na raiz privada.
- Tente mover o pedido a **Orçamento** sem referência. O painel deve bloquear. Adicione um link ou anexe uma imagem e tente novamente.
- Em **Orçamento**, registre o valor e o tempo do fatiador. Teste também o upload e o download de um anexo fictício. O limite desta ponte é de 8 MB por arquivo.
- No pedido fictício, publique um orçamento com referência e um STL ou 3MF leve. Abra o endereço do cliente em aba anônima e no celular. Teste o PDF e o modelo 3D.
- Solicite ajuste pelo link, confira o histórico no painel e publique uma nova versão. Aprove pelo link novo. A versão anterior continua no histórico. O pedido aprovado para na checklist de **Aprovado**. Para testar a trava, tente liberar um pedido de R$ 100 ou mais com o sinal pendente.
- Selecione **Guardar PDF no Drive** para arquivar a versão emitida junto ao pedido. Os comprovantes ficam apenas na área interna.
- Depois do vencimento, a página pública bloqueia a aprovação. O painel registra o cancelamento ao consultar os pedidos. O dia exibido como validade é o último dia em que o cliente pode aprovar, até o fim do dia em São Paulo.

## Adicionar logins individuais depois

Em **Configurações → Equipe e acesso**, use **Convidar Rodrigo**, **Convidar Ryan** ou **Convidar Gustavo**. Rodrigo pode usar um e-mail pessoal para a conta de Atendimento. O e-mail da Plano Z continua com perfil administrativo. Envie cada link apenas para a pessoa correspondente. O convite vale por 48 horas, só pode ser usado uma vez e já define a função. Pelo link ou pelo botão **Criar conta**, cada pessoa escolhe seu e-mail e uma senha de pelo menos 12 caracteres. Gerar outro convite para a mesma pessoa invalida o anterior.

Para vincular manualmente uma conta confirmada que já existe no Supabase, use **Configurações → Adicionar pessoa** e informe o e-mail, o UID e o papel. Reserve **Administração** para quem gerencia os acessos. O histórico identifica a conta que fez cada ação.

| Pasta ou papel | O que aparece |
| --- | --- |
| Visão geral | Todos os pedidos que a conta pode consultar. |
| Minhas tarefas | Pedidos com uma ação atribuída à função. Para o perfil administrativo, essa pasta mostra as tarefas do Atendimento. |
| Compartilhadas | Pedidos em etapas que exigem a participação de mais de uma função, dentro da visão da pessoa. |
| Atendimento (Rodrigo) | Entrada, orçamento e aprovação, confirmação de sinal, entrega e quitação. |
| Produção (Ryan) | Orçamento técnico, aprovados, impressão e foto final pendente. A produção continua dependendo da liberação pelo atendimento. |
| Conteúdo (Gustavo) | Pedidos finalizados com foto e postagem pendente. A tarefa sai da fila quando a postagem é registrada. |


## Arquivos do cliente

O atendimento seleciona os arquivos que ficam visíveis em cada versão. Fotos, referências e até um modelo STL ou 3MF são copiados para o bucket privado ao publicar. Os originais permanecem no Drive. Prepare uma cópia de até **8 MB** para exibição. Se o dispositivo não abrir o modelo, o orçamento e seus botões continuam disponíveis. O acesso ao visualizador usa um navegador com WebGL.

A página pública recebe apenas os dados do orçamento daquele código, sem o telefone do cliente, comprovantes, IDs internos ou links do Drive. Para compartilhar, use **Abrir e compartilhar** no card. O botão **Abrir WhatsApp** prepara a mensagem, e o envio fica com você.

Os arquivos JavaScript de terceiros em `vendor/` são distribuídos com suas licenças. O visualizador usa Three.js, e o PDF usa jsPDF e AutoTable.


## Alertas e atalhos

O Kanban destaca orçamentos perto do vencimento (até 24 h), orçamentos sem resposta, pedidos de ajuste, sinais pendentes, entregas próximas ou atrasadas e pendências de quitação, entrega, foto final ou postagem. O filtro **Só pedidos com alertas** reduz o quadro aos cards com pendências. O prazo próximo e a espera para sinal urgente começam com **2 dias**. Altere esses prazos na tela **Configurações**.

Os botões **Lembrar sinal pelo WhatsApp** e **Avisar pedido pronto pelo WhatsApp** preenchem a conversa sem enviar. O primeiro aparece enquanto o sinal está pendente. O segundo aparece enquanto o pedido pronto aguarda entrega ou retirada. O pagamento exige comprovante ou recibo no painel. No pedido finalizado com foto, **Marcar como postado** registra o responsável e limpa a pendência. Pedidos antigos finalizados sem foto permitem anexar a foto faltante.

## Backup semanal de pedidos no Drive

A exportação cria uma planilha privada por execução com número do pedido, cliente, produto, etapa, valores, datas, marcações e link da pasta. O contato do cliente, os comprovantes, os arquivos e os códigos públicos do orçamento ficam fora da planilha. É um registro da carteira de pedidos, e uma cópia completa do banco exige outro procedimento.

1. Gere um segredo exclusivo de pelo menos 32 caracteres. No Supabase, em **Edge Functions → Secrets**, salve como `BACKUP_SECRET`. Crie a função **backup-pedidos** com o código de `supabase/functions/backup-pedidos/index.ts` e **Verify JWT** desativado para essa função. Ela autentica cada chamada com o segredo próprio. Pela CLI, use `supabase functions deploy backup-pedidos --no-verify-jwt`.
2. No Google Apps Script, com a conta proprietária do Drive, crie um projeto separado para o backup. Copie `google-apps-script-backup/Code.gs` e o manifesto `appsscript.json` dessa pasta para o editor.
3. Nas **Propriedades do script**, adicione `BACKUP_ENDPOINT` com `https://<projeto>.supabase.co/functions/v1/backup-pedidos`, `BACKUP_SECRET` com o mesmo segredo e `ROOT_FOLDER_ID` com o ID da pasta privada da Central.
4. Selecione e execute **gerarBackupPedidos**. Autorize as permissões solicitadas e confira a planilha em **Backups de pedidos**, dentro da pasta da Central.
5. Execute **instalarBackupSemanal** uma vez. O Apps Script agenda a exportação para a janela das 4 h às 5 h de segunda-feira, no horário de São Paulo. O backup deixa um arquivo por execução. O histórico e os erros ficam em **Execuções** no Apps Script.

[Acionadores instaláveis do Google Apps Script](https://developers.google.com/apps-script/guides/triggers/installable?hl=pt-BR)


## Produção, conteúdo e indicadores

- **Produção** abre para Ryan após o login. Mostra a fila por prazo, pedidos elegíveis que aguardam liberação do atendimento e peças com foto faltante. Ryan pode marcar a impressão e anexar modelo ou foto pelo card.
- **Conteúdo** abre para Gustavo após o login. Mostra pedidos finalizados com foto que ainda precisam de postagem. Ele baixa a foto no painel e marca a postagem manualmente.
- **Indicadores** mostra o dinheiro recebido no mês, os valores ainda a receber, o ticket médio dos orçamentos aprovados, a proporção de versões enviadas no mês que foram aprovadas e os pedidos atrasados. A lista de atrasos e o saldo em aberto mostram a carteira atual ao trocar o mês.

## Precificação, modelos, solicitação e portal

- Em **Ferramentas → Preço e custo**, preencha os valores reais de filamento por kg, hora de máquina e margem. O cálculo combina material, tempo e custos extras. Os exemplos da demonstração são fictícios. O ambiente real começa sem valores padrão.
- No card do pedido, em **Custos do pedido**, a produção pode registrar o custo previsto e o real. A opção de usar a estimativa preenche a sugestão de preço no próximo rascunho. Orçamentos emitidos preservam seus próprios valores e versões.
- **Banco de modelos** organiza links reutilizáveis. Use apenas arquivos cuja licença permita a produção pretendida. A biblioteca interna é separada dos modelos que o cliente recebe na página pública.
- **Solicitações** gera um convite de uso único com validade de 7 dias. O cliente informa contato, descrição, cor, medidas e um link de referência. Após conferência, converta em um pedido **Pendente**, vinculado a um cliente existente ou novo.
- Depois de aprovar, o cliente encontra **Acompanhar pedido** na própria página. O portal mostra somente o número, o produto, a etapa pública e a previsão de entrega. A página usa o código individual do orçamento aprovado.
- **Orçamentos anteriores** permite pesquisar versões por cliente, pedido ou situação e voltar ao histórico do card.

## Atribuição de pedidos

Ao criar um pedido, **Responsável individual** permite indicar alguém com conta ativa de Atendimento, Produção ou Conteúdo. A atribuição aparece na fila da pessoa e pode ser alterada no card enquanto o pedido estiver em andamento. As filas por etapa e as permissões da função continuam valendo.

## Suporte, avisos e histórico de atualizações

A aba **Suporte** aceita relatos de problemas e sugestões. A pessoa que enviou acompanha seus chamados. A administração acompanha os chamados da equipe e marca os resolvidos. Cada administrador indicado recebe seu próprio contador e pop-up enquanto a Central estiver aberta. Em **Permitir avisos do navegador**, o usuário pode autorizar avisos também com a aba em segundo plano.

As novas versões publicadas com sucesso no GitHub Pages são registradas automaticamente por `sincronizar-atualizacoes`. A Central consulta as publicações enquanto há usuários conectados. Todas as contas da equipe recebem o pop-up com confirmação individual. Em **Suporte → Histórico de atualizações**, a equipe consegue consultar versões, datas e os links para os commits. O cadastro do histórico exige implantar `supabase/functions/sincronizar-atualizacoes/index.ts` com **Verify JWT** desativado, pois a função valida a sessão da equipe internamente. O projeto de referência consulta o repositório público da Plano Z.

No quadro, **Selecionar pedidos** abre a barra de ações com a opção de atribuir até 50 pedidos em lote. Em celular, deslize no card para revelar ações. Para confirmar um cancelamento, segure o botão ou confirme com dois cliques. Use o botão de tema para alternar entre claro e escuro.

## Retornos, aprovações e arquivos

No card, **Próximo contato** agenda uma data. Em **Retomar hoje**, o atendimento encontra os retornos do dia e os atrasados. Quando houver aprovação no WhatsApp, registre a data e a evidência no card. A confirmação do sinal continua na etapa **Aprovado**. No fluxo de Conteúdo, informe a URL da postagem ou Reel do Instagram ao registrar a publicação.

Um envio pendente pode ser retomado no mesmo navegador pelo card. O botão **Tentar de novo** conserva o identificador do arquivo. Arquivos confirmados aparecem como **Salvo no Drive**. A implantação da ponte do Drive continua necessária para usar a pasta e os anexos.

## Histórico do ClickUp

1. No ClickUp, exporte as tarefas em CSV com **Task ID**, **Task Name** e, se disponíveis, **Status**, **Description** e **Task Link**. O importador também reconhece nomes comuns dessas colunas em português.
2. Em **Ferramentas → Histórico do ClickUp**, selecione o CSV e confira as etapas sugeridas, os vínculos e os dados faltantes. Use **Criar ou vincular pedido** em uma tarefa da prévia ou arquive o lote no histórico. O identificador da tarefa evita duplicatas na importação do histórico. Quando a tarefa já estiver vinculada ao quadro, use **Abrir no quadro**.
3. Para retomar uma tarefa, clique em **Usar em novo pedido**, associe o cliente e revise os dados. A tarefa antiga fica arquivada. Para um pedido trazido como **Aguardando aprovação** e sem proposta publicada na Central, o card oferece **Reabrir para montar orçamento na Central**. Anexos e comentários do ClickUp exigem transferência manual. Se o seu plano limitar exportações, um CSV preparado manualmente com os mesmos cabeçalhos também funciona.

[Exportar tarefas do ClickUp](https://help.clickup.com/hc/pt-br/articles/6310551109527-Exporta%C3%A7%C3%A3o-de-dados-de-tarefas)
