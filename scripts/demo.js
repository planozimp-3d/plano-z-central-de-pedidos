import { addCalendarDays, days, defaults, quoteTotal, signal } from './quote.js';

function sampleModel() {
  const top = [],
    bottom = [];
  for (let i = 0; i < 6; i++) {
    const angle = (i * Math.PI) / 3;
    top.push([18 * Math.cos(angle), 18 * Math.sin(angle), 5]);
    bottom.push([20 * Math.cos(angle), 20 * Math.sin(angle), 0]);
  }
  const faces = [];
  for (let i = 0; i < 6; i++) {
    const j = (i + 1) % 6;
    faces.push(
      [[0, 0, 5], top[i], top[j]],
      [[0, 0, 0], bottom[j], bottom[i]],
      [bottom[i], bottom[j], top[j]],
      [bottom[i], top[j], top[i]],
    );
  }
  const face = (vertices) =>
    'facet normal 0 0 0\nouter loop\n' +
    vertices.map((vertex) => 'vertex ' + vertex.join(' ')).join('\n') +
    '\nendloop\nendfacet';
  return new Blob(['solid amostra\n', faces.map(face).join('\n'), '\nendsolid amostra'], {
    type: 'model/stl',
  });
}

export function demonstracao() {
  const settings = {
    ...defaults,
    alerta_sinal_dias: 2,
    alerta_entrega_dias: 2,
    filamento_kg_centavos: 8500,
    maquina_hora_centavos: 500,
    margem_percentual: 30,
  };
  const equipe = [
    { nome: 'Plano Z', email: 'plano.z.imp@gmail.com', papel: 'administracao', ativo: true },
  ];
  const modelos = [
    {
      id: 'modelo-banco',
      nome: 'Placa de bancada',
      link: 'https://example.com/modelo',
      notas: 'Modelo fictício para testar a referência.',
      ativo: true,
    },
  ];
  const solicitacoes = [];
  const clickup = [];
  const clientes = [
    {
      id: 'demo-a',
      nome: 'Marina Exemplo',
      telefone: '(00) 00000-0000',
      instagram: '',
      observacoes: '',
    },
    {
      id: 'demo-b',
      nome: 'Ateliê Exemplo',
      telefone: '(00) 00000-0000',
      instagram: '',
      observacoes: '',
    },
  ];
  const base = {
    tamanho: '',
    cor: '',
    referencia_url: '',
    pasta_drive_id: null,
    total_centavos: null,
    sinal_centavos: null,
    prazo_dias: null,
    aprovado_em: null,
    prazo_entrega: null,
    imprimindo_em: null,
    pronto_em: null,
    entregue_em: null,
  };
  const now = new Date().toISOString();
  const threeDaysAgo = new Date(Date.now() - 3 * 86400000).toISOString();
  const today = days.format(new Date());
  const pedidos = [
    {
      ...base,
      id: 'd1',
      numero: 'DEMO_0001',
      cliente_id: 'demo-a',
      titulo: 'Porta-copos em relevo',
      descricao: 'Par de porta-copos para conferir as medidas.',
      etapa: 'pendente',
    },
    {
      ...base,
      id: 'd2',
      numero: 'DEMO_0002',
      cliente_id: 'demo-b',
      titulo: 'Placa para bancada',
      descricao: 'Placa personalizada em duas cores.',
      referencia_url: 'https://example.com/',
      etapa: 'orcamento',
      tempo_fatiador_minutos: 90,
      valor_fatiador_centavos: 12000,
    },
    {
      ...base,
      id: 'd3',
      numero: 'DEMO_0003',
      cliente_id: 'demo-a',
      titulo: 'Miniatura personalizada',
      descricao: 'Peça de teste com sinal de R$ 40,00.',
      etapa: 'aprovado',
      total_centavos: 16000,
      sinal_centavos: 4000,
      prazo_dias: 7,
      aprovado_em: threeDaysAgo,
    },
    {
      ...base,
      id: 'd4',
      numero: 'DEMO_0004',
      cliente_id: 'demo-b',
      titulo: 'Organizador de mesa',
      descricao: 'Peça de teste abaixo de R$ 100,00.',
      etapa: 'aguardando_entrega',
      pronto_em: now,
      total_centavos: 6800,
      sinal_centavos: 0,
      prazo_dias: 7,
      aprovado_em: now,
    },
    {
      ...base,
      id: 'd5',
      numero: 'DEMO_0005',
      cliente_id: 'demo-a',
      titulo: 'Kit de chaveiros',
      descricao: 'Orçamento fictício perto do vencimento.',
      etapa: 'aguardando_aprovacao',
      total_centavos: 8800,
      sinal_centavos: 0,
      prazo_dias: 7,
    },
    {
      ...base,
      id: 'd6',
      numero: 'DEMO_0006',
      cliente_id: 'demo-b',
      titulo: 'Suporte de controle',
      descricao: 'Pedido legado para testar o alerta de foto final.',
      etapa: 'finalizado',
      pronto_em: now,
      entregue_em: now,
      total_centavos: 7500,
      sinal_centavos: 0,
      prazo_dias: 7,
    },
    {
      ...base,
      id: 'd7',
      numero: 'DEMO_0007',
      cliente_id: 'demo-a',
      titulo: 'Letreiro de bancada',
      descricao: 'Exemplo de prazo de entrega vencido.',
      etapa: 'producao',
      prazo_entrega: addCalendarDays(today, -1),
      total_centavos: 9500,
      sinal_centavos: 0,
      prazo_dias: 7,
      aprovado_em: threeDaysAgo,
    },
  ];
  let next = pedidos.length + 1;
  const arquivos = [
    {
      id: 'modelo-exemplo',
      pedido_id: 'd2',
      tipo: 'modelo_3d',
      nome: 'Amostra de acabamento.stl',
      blob: sampleModel(),
    },
  ];
  const orcamentos = [
    {
      id: 'orcamento-exemplo',
      pedido_id: 'd5',
      versao: 1,
      status: 'enviado',
      codigo_publico: '5'.repeat(64),
      total_centavos: 8800,
      sinal_centavos: 0,
      prazo_dias: 7,
      data_orcamento: addCalendarDays(today, -3),
      validade_dias: 3,
      valido_ate: addCalendarDays(today, 1) + 'T00:00:00-03:00',
      publicado_em: threeDaysAgo,
      percentual_sinal: 25,
      minimo_sinal_centavos: 10000,
      cliente_nome: clientes[0].nome,
      cliente_telefone: clientes[0].telefone,
      observacoes: '',
      arquivos: [],
      itens: [
        {
          tipo: 'Impressão',
          descricao: 'Kit de chaveiros',
          quantidade: 4,
          valor_unitario_centavos: 2200,
        },
      ],
    },
  ];
  const mediaUrls = new Map();
  const pagamentos = [
    {
      pedido_id: 'd6',
      tipo: 'final',
      valor_centavos: 7500,
      confirmado_em: now,
      confirmado_por: 'Demonstração',
    },
  ];
  const historico = pedidos.map((p) => ({
    pedido_id: p.id,
    para: p.etapa,
    acao: 'Exemplo de demonstração',
    criado_em: now,
    autor: 'Demonstração',
  }));

  function evento(pedido, acao, nota) {
    historico.unshift({
      pedido_id: pedido.id,
      para: pedido.etapa,
      acao,
      nota,
      criado_em: new Date().toISOString(),
      autor: 'Demonstração',
    });
  }
  function get(id) {
    const pedido = pedidos.find((p) => p.id === id);
    if (!pedido) throw new Error('Pedido não encontrado.');
    return pedido;
  }
  function pedidoCampos(data) {
    return {
      titulo: data.p_titulo.trim(),
      descricao: data.p_descricao.trim(),
      tamanho: data.p_tamanho.trim(),
      cor: data.p_cor.trim(),
      referencia_url: data.p_referencia.trim(),
    };
  }
  function tem(pedido, tipo) {
    return arquivos.some((a) => a.pedido_id === pedido.id && a.tipo === tipo);
  }
  function pago(pedido, tipo) {
    return pagamentos.some((p) => p.pedido_id === pedido.id && p.tipo === tipo);
  }
  function byCode(code) {
    return orcamentos.find((q) => q.codigo_publico === code);
  }
  function invitation(code) {
    return solicitacoes.find((s) => s.codigo === code);
  }
  function invitationState(s) {
    return !s || s.arquivado
      ? 'indisponivel'
      : s.recebido_em
        ? 'recebido'
        : Date.parse(s.valido_ate) <= Date.now()
          ? 'expirado'
          : 'aberto';
  }
  function snapshot(pedido) {
    const quote = orcamentos.filter((q) => q.pedido_id === pedido.id).at(-1);
    return {
      ...pedido,
      sinal_confirmado: pago(pedido, 'sinal'),
      quitacao_confirmada: pago(pedido, 'final'),
      tem_foto_final: tem(pedido, 'foto_final'),
      orcamento_status: quote?.status,
      orcamento_valido_ate: quote?.valido_ate,
    };
  }
  function effective(quote) {
    if (!quote) return 'indisponivel';
    const order = get(quote.pedido_id);
    if (order.etapa === 'cancelado' && ['enviado', 'aprovado'].includes(quote.status))
      return 'cancelado';
    return quote.status === 'enviado' && Date.parse(quote.valido_ate) <= Date.now()
      ? 'expirado'
      : quote.status;
  }
  function respond(code, next, note) {
    const q = byCode(code);
    if (effective(q) !== 'enviado') return effective(q);
    if (next === 'ajuste_solicitado' && !note?.trim()) throw new Error('Descreva o ajuste.');
    const pedido = get(q.pedido_id);
    q.status = next;
    if (next === 'aprovado') {
      q.aprovado_em = new Date().toISOString();
      pedido.aprovado_em = q.aprovado_em;
      pedido.etapa = 'aprovado';
      if (!pedido.sinal_centavos) {
        pedido.prazo_entrega = addCalendarDays(days.format(new Date()), q.prazo_dias);
        q.prazo_entrega = pedido.prazo_entrega;
      }
      evento(pedido, 'Orçamento aprovado pelo cliente');
    } else {
      q.nota_ajuste = note.trim();
      Object.assign(pedido, {
        etapa: 'orcamento',
        total_centavos: null,
        sinal_centavos: null,
        prazo_dias: null,
        ajuste_solicitado_em: new Date().toISOString(),
      });
      evento(pedido, 'Ajuste solicitado pelo cliente', q.nota_ajuste);
    }
    return next;
  }
  return {
    async list() {
      for (const q of orcamentos) {
        if (effective(q) === 'expirado' && q.status === 'enviado') {
          q.status = 'expirado';
          const pedido = get(q.pedido_id);
          pedido.etapa = 'cancelado';
          evento(pedido, 'Orçamento expirado');
        }
      }
      return { pedidos: pedidos.map(snapshot), clientes: [...clientes], alertCfg: { ...settings } };
    },
    async toolkit(tab) {
      if (tab === 'modelos') return { modelos: [...modelos] };
      if (tab === 'arquivo') return { orcamentos: [...orcamentos] };
      if (tab === 'solicitacoes') return { solicitacoes: [...solicitacoes] };
      if (tab === 'clickup') return { clickup: [...clickup] };
      return {};
    },
    publicIntake: {
      async state(code) {
        return invitationState(invitation(code));
      },
      async submit(code, values) {
        const s = invitation(code);
        if (invitationState(s) !== 'aberto') return invitationState(s);
        const mapped = Object.fromEntries(
          Object.entries(values).map(([key, value]) => [key.slice(2), value]),
        );
        Object.assign(s, mapped, { recebido_em: new Date().toISOString() });
        return 'recebido';
      },
    },
    async detail(id) {
      return {
        pedido: snapshot(get(id)),
        arquivos: arquivos.filter((a) => a.pedido_id === id),
        pagamentos: pagamentos.filter((p) => p.pedido_id === id),
        historico: historico.filter((h) => h.pedido_id === id),
        orcamentos: orcamentos
          .filter((q) => q.pedido_id === id)
          .sort((a, b) => b.versao - a.versao),
        cfg: { ...settings },
        origemClickup: clickup.find((item) => item.pedido_id === id),
      };
    },
    async prepareQuoteFiles() {},
    async fileBlob(orderId, fileId) {
      const file = arquivos.find((a) => a.id === fileId && a.pedido_id === orderId);
      if (!file) throw new Error('Arquivo indisponível.');
      return file.blob;
    },
    dispose() {
      mediaUrls.forEach((url) => URL.revokeObjectURL(url));
    },
    demoCustomer: {
      async read(code) {
        const q = byCode(code);
        if (!q) return null;
        const { cliente_telefone, nota_ajuste, ...safe } = q;
        return { ...safe, status: effective(q), tem_midia: q.arquivos.length > 0 };
      },
      async files(code) {
        const q = byCode(code);
        if (!['enviado', 'aprovado'].includes(effective(q))) return [];
        return arquivos
          .filter((item) => q.arquivos.includes(item.id))
          .map(({ id, nome, tipo, blob }) => {
            if (!mediaUrls.has(id)) mediaUrls.set(id, URL.createObjectURL(blob));
            return { id, nome, tipo, url: mediaUrls.get(id) };
          });
      },
      async approve(code) {
        return respond(code, 'aprovado');
      },
      async adjust(code, note) {
        return respond(code, 'ajuste_solicitado', note);
      },
    },
    async file(data, blob) {
      const pedido = get(data.pedido_id);
      if (data.acao === 'pasta') {
        pedido.pasta_simulada = true;
        evento(pedido, 'Criação de pasta simulada');
        return {};
      }
      if (data.acao === 'baixar')
        return { ...arquivos.find((a) => a.id === data.arquivo_id && a.pedido_id === pedido.id) };
      if (
        data.tipo === 'referencia' &&
        arquivos.filter((a) => a.pedido_id === pedido.id && a.tipo === 'referencia').length >= 4
      ) {
        throw new Error('Cada pedido aceita até quatro imagens de referência.');
      }
      arquivos.push({
        id: data.arquivo_id,
        pedido_id: pedido.id,
        tipo: data.tipo,
        nome: data.nome,
        blob,
      });
      evento(pedido, 'Arquivo anexado', data.nome);
      return {};
    },
    async rpc(action, data) {
      if (action === 'listar_equipe') return [...equipe];
      if (action === 'configurar_operacao') {
        Object.assign(settings, {
          percentual_sinal: data.p_percentual,
          minimo_sinal_centavos: data.p_minimo,
          validade_dias: data.p_validade,
          prazo_padrao_dias: data.p_prazo,
          alerta_sinal_dias: data.p_sinal,
          alerta_entrega_dias: data.p_entrega,
        });
        return;
      }
      if (action === 'configurar_equipe') {
        const email = data.p_email.trim().toLowerCase();
        if (
          (data.p_papel !== 'administracao' || !data.p_ativo) &&
          !equipe.some((e) => e.email !== email && e.ativo && e.papel === 'administracao')
        ) {
          throw new Error('Mantenha pelo menos um administrador ativo.');
        }
        const account = equipe.find((e) => e.email === email);
        const values = { email, nome: data.p_nome, papel: data.p_papel, ativo: data.p_ativo };
        if (account) Object.assign(account, values);
        else equipe.push(values);
        return;
      }
      if (action === 'indicadores') {
        const month = data.p_mes.slice(0, 7);
        const sent = orcamentos.filter(
          (q) => q.publicado_em && days.format(new Date(q.publicado_em)).slice(0, 7) === month,
        );
        const approved = orcamentos.filter(
          (q) => q.aprovado_em && days.format(new Date(q.aprovado_em)).slice(0, 7) === month,
        );
        const current = pedidos.map(snapshot);
        const etapas = {};
        for (const item of current) etapas[item.etapa] = (etapas[item.etapa] || 0) + 1;
        return {
          recebido_centavos: pagamentos
            .filter((p) => days.format(new Date(p.confirmado_em)).slice(0, 7) === month)
            .reduce((a, p) => a + p.valor_centavos, 0),
          sinais_centavos: current
            .filter((p) => p.etapa === 'aprovado' && !p.sinal_confirmado)
            .reduce((a, p) => a + (p.sinal_centavos || 0), 0),
          restantes_centavos: current
            .filter(
              (p) =>
                ['aprovado', 'producao', 'aguardando_entrega'].includes(p.etapa) &&
                !p.quitacao_confirmada,
            )
            .reduce((a, p) => a + (p.total_centavos - p.sinal_centavos), 0),
          ticket_centavos: approved.length
            ? Math.round(approved.reduce((a, p) => a + p.total_centavos, 0) / approved.length)
            : null,
          enviados: sent.length,
          aprovados: sent.filter((q) => q.status === 'aprovado').length,
          etapas,
          atrasados: current
            .filter(
              (p) =>
                ['aprovado', 'producao', 'aguardando_entrega'].includes(p.etapa) &&
                !p.entregue_em &&
                p.prazo_entrega &&
                p.prazo_entrega < days.format(new Date()),
            )
            .map((p) => p.id),
        };
      }
      if (action === 'configurar_preco') {
        Object.assign(settings, {
          filamento_kg_centavos: data.p_filamento,
          maquina_hora_centavos: data.p_maquina,
          margem_percentual: data.p_margem,
        });
        return;
      }
      if (action === 'salvar_modelo') {
        const model = modelos.find((m) => m.id === data.p_id);
        const v = {
          nome: data.p_nome,
          link: data.p_link,
          notas: data.p_notas,
          ativo: data.p_ativo,
        };
        if (model) Object.assign(model, v);
        else modelos.push({ ...v, id: crypto.randomUUID() });
        return;
      }
      if (action === 'novo_convite_pedido') {
        const codigo = (crypto.randomUUID() + crypto.randomUUID()).replaceAll('-', '');
        solicitacoes.unshift({
          id: crypto.randomUUID(),
          codigo,
          valido_ate: new Date(Date.now() + 7 * 86400000).toISOString(),
        });
        return codigo;
      }
      if (action === 'tratar_solicitacao') {
        const s = solicitacoes.find((item) => item.id === data.p_id);
        if (!s) throw new Error('Solicitação indisponível.');
        if (s.pedido_id) return s.pedido_id;
        if (data.p_arquivar) {
          s.arquivado = true;
          return null;
        }
        if (s.arquivado || !s.recebido_em) throw new Error('Solicitação indisponível.');
        const client =
          data.p_cliente ||
          (await this.rpc('salvar_cliente', {
            p_nome: s.nome,
            p_telefone: s.telefone,
            p_instagram: '',
            p_observacoes: '',
          }));
        s.pedido_id = await this.rpc('criar_pedido', {
          p_cliente_id: client,
          p_titulo: s.titulo,
          p_descricao: s.descricao,
          p_tamanho: s.tamanho,
          p_cor: s.cor,
          p_referencia: s.referencia,
        });
        return s.pedido_id;
      }
      if (action === 'importar_arquivo_clickup') {
        let added = 0;
        for (const row of data.p_linhas) {
          if (!clickup.some((item) => item.tarefa_id === row.tarefa_id)) {
            clickup.push(row);
            added++;
          }
        }
        return added;
      }
      if (action === 'importar_tarefa_guiada') {
        const item = clickup.find((row) => row.tarefa_id === data.p_linha.tarefa_id) || {
          ...data.p_linha,
        };
        if (item.pedido_id) return item.pedido_id;
        if (data.p_pedido) get(data.p_pedido);
        const advanced = ['producao', 'aguardando_entrega'].includes(data.p_etapa);
        if (
          !data.p_pedido &&
          advanced &&
          (!(data.p_total > 0 && data.p_total < settings.minimo_sinal_centavos) ||
            !data.p_prazo ||
            !data.p_aprovacao)
        )
          throw new Error('Informe uma aprovação real e um total sem sinal.');
        const id =
          data.p_pedido ||
          (await this.rpc('criar_pedido', {
            p_cliente_id: data.p_cliente,
            p_titulo: item.titulo,
            p_descricao: item.descricao || item.titulo,
            p_tamanho: '',
            p_cor: '',
            p_referencia: data.p_referencia || '',
          }));
        const order = get(id);
        if (!data.p_pedido) {
          order.etapa = data.p_etapa;
          if (advanced)
            Object.assign(order, {
              total_centavos: data.p_total,
              sinal_centavos: 0,
              prazo_dias: data.p_prazo,
              aprovado_em: data.p_aprovacao + 'T12:00:00-03:00',
              prazo_entrega: addCalendarDays(data.p_aprovacao, data.p_prazo),
            });
        }
        item.pedido_id = id;
        if (!clickup.includes(item)) clickup.push(item);
        evento(order, 'Tarefa vinculada ao ClickUp', item.tarefa_id);
        return id;
      }
      if (action === 'salvar_orcamento') {
        const pedido = get(data.p_pedido);
        if (pedido.etapa !== 'orcamento') throw new Error('O pedido precisa estar em Orçamento.');
        const current = data.p_id ? orcamentos.find((q) => q.id === data.p_id) : null;
        const related = orcamentos.filter((q) => q.pedido_id === pedido.id);
        if (
          (!current && related.some((q) => q.status === 'rascunho')) ||
          (current && current.status !== 'rascunho')
        ) {
          throw new Error('Atualize o rascunho do pedido.');
        }
        const client = clientes.find((c) => c.id === pedido.cliente_id);
        const total = quoteTotal(data.p_itens);
        const cfg = settings;
        const values = {
          cliente_nome: client.nome,
          cliente_telefone: client.telefone,
          itens: data.p_itens,
          observacoes: data.p_observacoes,
          prazo_dias: data.p_prazo,
          data_orcamento: data.p_data,
          validade_dias: cfg.validade_dias,
          valido_ate: addCalendarDays(data.p_data, cfg.validade_dias + 1) + 'T00:00:00-03:00',
          percentual_sinal: cfg.percentual_sinal,
          minimo_sinal_centavos: cfg.minimo_sinal_centavos,
          total_centavos: total,
          sinal_centavos: signal(total, cfg.minimo_sinal_centavos, cfg.percentual_sinal),
          arquivos: data.p_arquivos,
        };
        const q = current ?? {
          id: crypto.randomUUID(),
          pedido_id: pedido.id,
          status: 'rascunho',
          versao: related.length + 1,
        };
        Object.assign(q, values);
        if (!current) orcamentos.push(q);
        evento(pedido, 'Rascunho de orçamento salvo');
        return q.id;
      }
      if (action === 'enviar_orcamento') {
        const q = orcamentos.find((v) => v.id === data.p_id);
        if (q.status === 'enviado') return q.codigo_publico;
        const pedido = get(q.pedido_id);
        if (
          pedido.etapa !== 'orcamento' ||
          q.status !== 'rascunho' ||
          !pedido.tempo_fatiador_minutos
        ) {
          throw new Error('Preencha o tempo do fatiador antes de publicar.');
        }
        if (Date.parse(q.valido_ate) <= Date.now())
          throw new Error('Atualize a data do orçamento antes de publicar.');
        q.codigo_publico = (crypto.randomUUID() + crypto.randomUUID()).replaceAll('-', '');
        q.status = 'enviado';
        q.publicado_em = new Date().toISOString();
        Object.assign(pedido, {
          etapa: 'aguardando_aprovacao',
          total_centavos: q.total_centavos,
          ajuste_solicitado_em: null,
          sinal_centavos: q.sinal_centavos,
          prazo_dias: q.prazo_dias,
        });
        evento(pedido, 'Orçamento enviado');
        return q.codigo_publico;
      }
      if (action === 'salvar_cliente') {
        const values = {
          nome: data.p_nome.trim(),
          telefone: data.p_telefone.trim(),
          instagram: data.p_instagram.trim(),
          observacoes: data.p_observacoes.trim(),
        };
        if (data.p_id)
          Object.assign(
            clientes.find((c) => c.id === data.p_id),
            values,
          );
        else {
          const id = crypto.randomUUID();
          clientes.push({ ...values, id });
          return id;
        }
        return data.p_id;
      }
      if (action === 'criar_pedido') {
        const id = crypto.randomUUID();
        const pedido = {
          ...base,
          ...pedidoCampos(data),
          id,
          numero: 'DEMO_' + String(next++).padStart(4, '0'),
          cliente_id: data.p_cliente_id,
          etapa: 'pendente',
        };
        pedidos.unshift(pedido);
        evento(pedido, 'Pedido criado');
        return id;
      }
      const pedido = get(data.p_id);
      if (action === 'salvar_custos') {
        Object.assign(pedido, {
          custo_previsto_centavos: data.p_previsto,
          custo_real_centavos: data.p_real,
          preco_sugerido_centavos: data.p_sugerido,
        });
        evento(pedido, 'Custos do pedido atualizados');
        return;
      }
      if (action === 'agendar_retorno') {
        Object.assign(pedido, {
          retomar_em: data.p_data,
          retomar_nota: data.p_data ? data.p_nota : null,
        });
        evento(pedido, data.p_data ? 'Retorno agendado' : 'Retorno concluído', data.p_nota);
        return;
      }
      if (action === 'registrar_aprovacao_whatsapp') {
        const quote = orcamentos.filter((q) => q.pedido_id === pedido.id).at(-1);
        const evidence = data.p_evidencia?.trim();
        if (!evidence || !data.p_data) throw new Error('Informe a data e a evidência.');
        if (
          quote
            ? !['enviado', 'expirado'].includes(quote.status)
            : pedido.etapa !== 'aguardando_aprovacao' ||
              !clickup.some((item) => item.pedido_id === pedido.id)
        ) {
          throw new Error('Orçamento indisponível para aprovação.');
        }
        const total = quote?.total_centavos ?? data.p_total_centavos;
        const prazo = quote?.prazo_dias ?? data.p_prazo;
        if (!(total > 0 && prazo > 0)) throw new Error('Informe total e prazo.');
        const sinal =
          quote?.sinal_centavos ??
          signal(total, settings.minimo_sinal_centavos, settings.percentual_sinal);
        const aprovado = data.p_data + 'T12:00:00-03:00';
        if (quote) Object.assign(quote, { status: 'aprovado', aprovado_em: aprovado });
        Object.assign(pedido, {
          etapa: 'aprovado',
          aprovado_em: aprovado,
          total_centavos: total,
          sinal_centavos: sinal,
          prazo_dias: prazo,
          prazo_entrega: sinal ? null : addCalendarDays(data.p_data, prazo),
        });
        evento(pedido, 'Aprovação registrada pelo WhatsApp', data.p_data + ' · ' + evidence);
        return;
      }
      if (action === 'registrar_publicacao') {
        if (pedido.etapa !== 'finalizado' || !tem(pedido, 'foto_final'))
          throw new Error('Finalize o pedido e anexe a foto.');
        const link = data.p_link.trim().split(/[?#]/, 1)[0];
        if (!/^https:\/\/(www\.)?instagram\.com\/(p|reel|tv)\/[\w-]+\/?$/i.test(link)) {
          throw new Error('Informe o link de uma publicação ou Reel do Instagram.');
        }
        pedido.postagem_url = link;
        pedido.postado_em ||= new Date().toISOString();
        evento(pedido, 'Postagem registrada', link);
        return;
      }
      if (action === 'editar_pedido') {
        if (pedido.etapa === 'orcamento' && !data.p_referencia.trim() && !tem(pedido, 'referencia'))
          throw new Error('Mantenha uma referência no pedido.');
        Object.assign(pedido, pedidoCampos(data));
        evento(pedido, 'Dados do pedido atualizados');
      }
      if (action === 'salvar_fatiador') {
        pedido.valor_fatiador_centavos = data.p_valor;
        pedido.tempo_fatiador_minutos = data.p_minutos;
        evento(pedido, 'Dados do fatiador atualizados');
      }
      if (action === 'registrar_execucao') {
        const printing = data.p_acao === 'imprimindo';
        pedido[printing ? 'imprimindo_em' : 'entregue_em'] = new Date().toISOString();
        evento(pedido, printing ? 'Impressão iniciada' : 'Entrega ou retirada confirmada');
      }
      if (action === 'confirmar_pagamento') {
        const sinal = data.p_tipo === 'sinal';
        const valor = sinal ? pedido.sinal_centavos : pedido.total_centavos - pedido.sinal_centavos;
        if (valor > 0 && !data.p_arquivo && !data.p_recibo?.trim())
          throw new Error('Anexe um comprovante ou informe o recibo de pagamento em dinheiro.');
        if (!pago(pedido, data.p_tipo)) {
          pagamentos.push({
            pedido_id: pedido.id,
            tipo: data.p_tipo,
            valor_centavos: valor,
            recibo: data.p_recibo?.trim(),
            comprovante_id: data.p_arquivo,
            confirmado_em: new Date().toISOString(),
            confirmado_por: 'Demonstração',
          });
          evento(pedido, sinal ? 'Recebimento do sinal confirmado' : 'Quitação registrada');
          if (sinal)
            pedido.prazo_entrega = addCalendarDays(days.format(new Date()), pedido.prazo_dias);
        }
      }
      if (action === 'mover_pedido') {
        const to = data.p_para;
        if (pedido.etapa === to) return;
        if (to === 'orcamento' && pedido.etapa === 'pendente') {
          if (!pedido.referencia_url && !tem(pedido, 'referencia'))
            throw new Error('Anexe uma referência ou informe o link do modelo.');
        } else if (to === 'producao' && pedido.etapa === 'aprovado') {
          if (pedido.sinal_centavos > 0 && !pago(pedido, 'sinal'))
            throw new Error('Confirme o recebimento do sinal antes de liberar a produção.');
        } else if (to === 'aguardando_entrega' && pedido.etapa === 'producao') {
          pedido.pronto_em = new Date().toISOString();
        } else if (to === 'finalizado' && pedido.etapa === 'aguardando_entrega') {
          if (!pedido.entregue_em || !pago(pedido, 'final') || !tem(pedido, 'foto_final'))
            throw new Error('Registre a entrega, o pagamento e a foto final.');
        } else if (
          to === 'cancelado' &&
          !['finalizado', 'cancelado'].includes(pedido.etapa) &&
          data.p_motivo?.trim()
        ) {
          // A demonstração segue o mesmo motivo registrado pelo painel.
        } else {
          throw new Error('Esta etapa depende da ação prevista no fluxo do pedido.');
        }
        pedido.etapa = to;
        evento(pedido, 'Etapa alterada', data.p_motivo);
      }
    },
  };
}
