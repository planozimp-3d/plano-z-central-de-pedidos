export async function conectar(config) {
  const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2.90.0');
  const client = createClient(config.supabaseUrl, config.publishableKey, {
    auth: { flowType: 'pkce', storageKey: 'plano-z-central-auth' },
  });
  function check({ data, error }) {
    if (error) throw new Error(error.message);
    return data;
  }
  async function rows(table, sort, ascending, orderId) {
    const all = [];
    for (let start = 0; ; start += 200) {
      let query = client
        .from(table)
        .select('*')
        .order(sort, { ascending })
        .range(start, start + 199);
      if (orderId) query = query.eq('pedido_id', orderId);
      if (sort !== 'id' && table !== 'pagamentos')
        query = query.order(table === 'arquivo_clickup' ? 'tarefa_id' : 'id');
      const page = check(await query);
      all.push(...page);
      if (page.length < 200) return all;
    }
  }
  const api = {
    async rpc(action, data) {
      return check(await client.rpc(action, data));
    },
    async syncUpdates() {
      const session = check(await client.auth.getSession()).session;
      if (!session) return;
      await fetch(new URL('/functions/v1/sincronizar-atualizacoes', config.supabaseUrl), {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + session.access_token, apikey: config.publishableKey },
        signal: AbortSignal.timeout(20000),
      });
    },
    async list(role) {
      if (role === 'producao' || role === 'conteudo') {
        return { pedidos: await this.rpc('listar_tarefas'), clientes: [], alertCfg: null };
      }
      await this.rpc('expirar_orcamentos');
      const [pedidos, clientes, settings, tarefas, equipe] = await Promise.all([
        rows('progresso_pedidos', 'criado_em', false),
        rows('clientes', 'nome', true),
        client.from('configuracoes').select('*').single(),
        this.rpc('listar_tarefas'),
        this.rpc('responsaveis_disponiveis'),
      ]);
      const assignments = new Map(tarefas.map((task) => [task.id, task]));
      return {
        pedidos: pedidos.map((order) => {
          const task = assignments.get(order.id);
          return {
            ...order,
            responsaveis: task?.responsaveis ?? [],
            responsaveis_automaticos: task?.responsaveis_automaticos,
            responsavel_direto: task?.responsavel_direto,
          };
        }),
        clientes,
        equipe,
        alertCfg: check(settings),
      };
    },
    async toolkit(tab) {
      if (tab === 'modelos') return { modelos: await rows('modelos_reuso', 'nome', true) };
      if (tab === 'arquivo') return { orcamentos: await rows('orcamentos', 'publicado_em', false) };
      if (tab === 'solicitacoes')
        return { solicitacoes: await rows('solicitacoes_pedido', 'criado_em', false) };
      if (tab === 'clickup')
        return { clickup: await rows('arquivo_clickup', 'importado_em', false) };
      return {};
    },
    async detail(id, role) {
      if (role === 'producao' || role === 'conteudo') {
        const result = await this.rpc('detalhar_tarefa', { p_id: id });
        if (!result) throw new Error('Esta tarefa já foi concluída ou não está na sua fila.');
        return result;
      }
      const [record, arquivos, pagamentos, historico, orcamentos, configReply, origem, assignment] =
        await Promise.all([
          client.from('progresso_pedidos').select('*').eq('id', id).single(),
          rows('arquivos', 'criado_em', false, id),
          rows('pagamentos', 'confirmado_em', false, id),
          rows('historico', 'id', false, id),
          rows('orcamentos', 'versao', false, id),
          client.from('configuracoes').select('*').single(),
          client
            .from('arquivo_clickup')
            .select('link,status_anterior')
            .eq('pedido_id', id)
            .maybeSingle(),
          client.from('pedidos').select('responsavel_id').eq('id', id).single(),
        ]);
      return {
        pedido: check(record),
        arquivos,
        pagamentos,
        historico,
        orcamentos,
        cfg: check(configReply),
        origemClickup: check(origem),
        responsavelId: check(assignment).responsavel_id,
      };
    },
    async prepareQuoteFiles(orderId, files) {
      for (const file of files) {
        const path = orderId + '/' + file.id;
        const blob = await this.fileBlob(orderId, file.id);
        const { error } = await client.storage.from('orcamento-midia').upload(path, blob, {
          contentType: file.mime,
          cacheControl: '60',
          upsert: false,
        });
        if (
          error &&
          error.statusCode !== '409' &&
          error.status !== 409 &&
          error.error !== 'Duplicate'
        )
          throw new Error(error.message);
      }
    },
    async fileBlob(orderId, fileId) {
      const file = await this.file({ pedido_id: orderId, acao: 'baixar', arquivo_id: fileId });
      return new Blob([Uint8Array.from(atob(file.conteudo), (char) => char.charCodeAt(0))], {
        type: file.mime,
      });
    },
    async file(payload, file) {
      const session = check(await client.auth.getSession()).session;
      if (!session) throw new Error('Entre novamente para continuar.');
      if (file) {
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(new Error('Não foi possível ler o arquivo.'));
          reader.readAsDataURL(file);
        });
        payload = { ...payload, conteudo: dataUrl.slice(dataUrl.indexOf(',') + 1) };
      }
      const response = await fetch(new URL('/functions/v1/drive', config.supabaseUrl), {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + session.access_token,
          apikey: config.publishableKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.erro || 'A integração com o Drive está indisponível.');
      return data;
    },
  };
  return {
    client,
    api,
    async session() {
      return check(await client.auth.getSession()).session;
    },
    async login(email, password) {
      return check(await client.auth.signInWithPassword({ email, password })).session;
    },
    async register(email, senha, convite) {
      const response = await fetch(new URL('/functions/v1/cadastro-equipe', config.supabaseUrl), {
        method: 'POST',
        headers: { apikey: config.publishableKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, senha, convite }),
      });
      const data = await response.json();
      if (!response.ok || data.criado !== true)
        throw new Error(data.erro || 'Não foi possível criar sua conta.');
    },
    async logout() {
      check(await client.auth.signOut());
    },
  };
}
