import { brl, cents, days, escape, moneyInput, labels } from './quote.js';
import { renderIntake } from './portal.js';

const tabLabels = {
  preco: 'Preço e custo',
  modelos: 'Banco de modelos',
  arquivo: 'Orçamentos anteriores',
  solicitacoes: 'Solicitações',
  clickup: 'Histórico do ClickUp',
};
const norm = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .trim()
    .toLowerCase();

function field(name, label, value, attrs = '') {
  return `<label>${label}<input name="${name}" value="${escape(value)}" ${attrs}></label>`;
}
function area(name, label, value, max) {
  return `<label>${label}<textarea name="${name}" maxlength="${max}">${escape(value)}</textarea></label>`;
}
function num(input, label, allowBlank = false) {
  if (allowBlank && !String(input ?? '').trim()) return null;
  const value = cents(input ?? '');
  if (value === null) throw new Error('Informe um valor válido em ' + label + '.');
  return value;
}
function margin(input) {
  const text = String(input || '')
    .trim()
    .replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(text) || Number(text) >= 100)
    throw new Error('Informe uma margem entre 0% e 99,99%.');
  return Number(text);
}
function count(input) {
  const text = String(input || '')
    .trim()
    .replace(',', '.');
  const result = Number(text);
  if (!/^\d+(\.\d{1,3})?$/.test(text) || !Number.isFinite(result) || result > 100000) {
    throw new Error('Informe gramas e horas dentro do limite de 100.000.');
  }
  return result;
}

export function calculatePrice({ gramas, horas, kg, maquina, margem, extras }) {
  const base = Math.round(
    (count(gramas) * num(kg, 'filamento')) / 1000 +
      count(horas) * num(maquina, 'hora de máquina') +
      (num(extras, 'outros custos', true) ?? 0),
  );
  const net = Math.round(margin(margem) * 100);
  if (!Number.isSafeInteger(base)) throw new Error('Os valores calculados ultrapassam o limite.');
  const share = BigInt(10000 - net);
  const selling = Number((BigInt(base) * 10000n + share - 1n) / share);
  if (!Number.isSafeInteger(selling))
    throw new Error('Os valores calculados ultrapassam o limite.');
  return { base, selling };
}

function calculator(cfg, apply = false) {
  return `<form class="form" data-calculator>
    <div class="split">
      ${field('gramas', 'Material (g)', '', 'inputmode="decimal" required')}
      ${field('horas', 'Tempo de máquina (h)', '', 'inputmode="decimal" required')}
    </div>
    <div class="split">
      ${field('kg', 'Filamento (R$/kg)', moneyInput(cfg.filamento_kg_centavos), 'inputmode="decimal" required')}
      ${field('maquina', 'Hora de máquina (R$)', moneyInput(cfg.maquina_hora_centavos), 'inputmode="decimal" required')}
    </div>
    <div class="split">
      ${field('extras', 'Outros custos (R$)', '', 'inputmode="decimal"')}
      ${field('margem', 'Margem sobre a venda (%)', cfg.margem_percentual ?? '', 'inputmode="decimal" required')}
    </div>
    <div class="actions"><button class="primary">Calcular preço</button>
    ${apply ? '<button type="button" class="secondary" data-use-price disabled>Usar estimativa neste pedido</button>' : ''}</div>
    <p data-price role="status"></p>
  </form>`;
}
function bindCalculator(root, onUse) {
  const form = root.querySelector('[data-calculator]');
  if (!form) return;
  const result = form.querySelector('[data-price]');
  const apply = form.querySelector('[data-use-price]');
  let estimate;
  form.oninput = () => {
    estimate = null;
    result.textContent = '';
    if (apply) apply.disabled = true;
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    try {
      estimate = calculatePrice(Object.fromEntries(new FormData(form)));
      result.textContent = `Custo previsto ${brl(estimate.base)} · Preço sugerido ${brl(estimate.selling)}`;
      if (apply) apply.disabled = false;
    } catch (error) {
      result.textContent = error.message;
    }
  };
  if (apply)
    apply.onclick = () => {
      if (estimate) onUse(estimate);
    };
}

export function costPanel(detail, canWrite) {
  const p = detail.pedido;
  if (!['orcamento', 'aprovado', 'producao', 'aguardando_entrega', 'finalizado'].includes(p.etapa))
    return '';
  const visible = [
    p.custo_previsto_centavos,
    p.custo_real_centavos,
    p.preco_sugerido_centavos,
  ].some((v) => v != null);
  if (!visible && !canWrite) return '';
  return `<section class="card-section" data-cost-panel><h3>Custos do pedido</h3>
    <p>Previsto <strong>${p.custo_previsto_centavos == null ? '—' : brl(p.custo_previsto_centavos)}</strong>
    · Real <strong>${p.custo_real_centavos == null ? '—' : brl(p.custo_real_centavos)}</strong></p>
    ${
      p.custo_previsto_centavos != null && p.custo_real_centavos != null
        ? `<p>Variação de custo ${brl(p.custo_real_centavos - p.custo_previsto_centavos)}.</p>`
        : ''
    }
    ${p.total_centavos && p.custo_real_centavos != null ? `<p>Diferença entre venda e custo real ${brl(p.total_centavos - p.custo_real_centavos)}.</p>` : ''}
    ${p.preco_sugerido_centavos != null ? `<p>Preço sugerido para o orçamento ${brl(p.preco_sugerido_centavos)}.</p>` : ''}
    ${
      canWrite
        ? `<details><summary>Registrar custos</summary><form class="form" data-cost-form><div class="split">
      ${field('previsto', 'Custo previsto (R$)', moneyInput(p.custo_previsto_centavos), 'inputmode="decimal"')}
      ${field('real', 'Custo real (R$)', moneyInput(p.custo_real_centavos), 'inputmode="decimal"')}
      </div><div><button class="primary">Salvar custos</button></div></form></details>
      <details><summary>Calcular pelo material e tempo</summary><div class="details-body">${calculator(detail.cfg, true)}</div></details>`
        : ''
    }
  </section>`;
}
export function bindCosts(root, detail, ctx) {
  const p = detail.pedido;
  const save = (estimated, real, price) =>
    ctx.api.rpc('salvar_custos', {
      p_id: p.id,
      p_previsto: estimated,
      p_real: real,
      p_sugerido: price,
    });
  const cost = root.querySelector('[data-cost-form]');
  if (cost)
    cost.onsubmit = (event) => {
      event.preventDefault();
      const v = Object.fromEntries(new FormData(cost));
      ctx.run(
        () =>
          save(
            num(v.previsto, 'custo previsto', true),
            num(v.real, 'custo real', true),
            p.preco_sugerido_centavos ?? null,
          ),
        'Custos registrados.',
      );
    };
  bindCalculator(root, ({ base, selling }) =>
    ctx.run(
      () => save(base, p.custo_real_centavos ?? null, selling),
      'Estimativa registrada para o próximo orçamento.',
    ),
  );
}

function openPricing(root, ctx) {
  root.innerHTML = `<div class="dashboard-panels"><section class="quote-card"><h2>Calcular preço</h2>${calculator(ctx.settings)}
    <p class="muted">O preço sugerido usa custo ÷ (1 − margem). O orçamento aceita ajuste manual.</p>
    </section>${
      ctx.can('administracao')
        ? `<section class="quote-card"><h2>Valores padrão</h2><form class="form" data-price-defaults>
    ${field('kg', 'Filamento (R$/kg)', moneyInput(ctx.settings.filamento_kg_centavos), 'inputmode="decimal"')}
    ${field('maquina', 'Hora de máquina (R$)', moneyInput(ctx.settings.maquina_hora_centavos), 'inputmode="decimal"')}
    ${field('margem', 'Margem sobre a venda (%)', ctx.settings.margem_percentual ?? '', 'inputmode="decimal"')}
    <div><button class="primary">Salvar valores padrão</button></div></form></section>`
        : ''
    }</div>`;
  bindCalculator(root);
  const form = root.querySelector('[data-price-defaults]');
  if (form)
    form.onsubmit = (event) => {
      event.preventDefault();
      const v = Object.fromEntries(new FormData(form));
      ctx.run(
        () =>
          ctx.api.rpc('configurar_preco', {
            p_filamento: num(v.kg, 'filamento', true),
            p_maquina: num(v.maquina, 'hora de máquina', true),
            p_margem: v.margem.trim() ? margin(v.margem) : null,
          }),
        'Valores padrão salvos.',
      );
    };
}

function editableModel(ctx, model = {}) {
  ctx.dialog(
    model.id ? 'Editar modelo' : 'Novo modelo',
    `<form class="form" id="save-model">
    ${field('nome', 'Nome do modelo', model.nome, 'required maxlength="140"')}
    ${field('link', 'Link do modelo', model.link, 'required type="url" maxlength="1500"')}
    ${area('notas', 'Material, licença ou observações', model.notas, 600)}
    <label class="alert-filter"><input name="ativo" type="checkbox" ${model.ativo === false ? '' : 'checked'}> Disponível para novos pedidos</label>
    <div><button class="primary">Salvar modelo</button></div></form>`,
  );
  const form = ctx.body.querySelector('form');
  form.onsubmit = (event) => {
    event.preventDefault();
    const v = Object.fromEntries(new FormData(form));
    ctx.run(
      () =>
        ctx.api.rpc('salvar_modelo', {
          p_id: model.id || null,
          p_nome: v.nome,
          p_link: v.link,
          p_notas: v.notas,
          p_ativo: Boolean(v.ativo),
        }),
      'Modelo salvo.',
      async () => {
        ctx.close();
        await ctx.refresh();
      },
    );
  };
}

function openModels(root, data, ctx) {
  root.innerHTML = `<section class="quote-card"><div class="split"><h2>Banco de modelos</h2>
    ${ctx.can('producao') || ctx.can('atendimento') ? '<button class="primary" data-new-model>Novo modelo</button>' : ''}</div>
    <label>Buscar modelo<input type="search" data-search-model></label><div class="work-list" data-models></div></section>`;
  const list = root.querySelector('[data-models]');
  const input = root.querySelector('[data-search-model]');
  const canEdit = ctx.can('producao') || ctx.can('atendimento');
  function render() {
    const filtered = data.modelos.filter((model) =>
      norm(model.nome + ' ' + model.notas).includes(norm(input.value)),
    );
    list.innerHTML = filtered.length
      ? filtered
          .map(
            (model) => `<article class="queue-card"><div>
      <h3>${escape(model.nome)}${model.ativo ? '' : ' · Inativo'}</h3><p class="preline">${escape(model.notas)}</p></div>
      <div class="actions"><a class="secondary" href="${escape(ctx.safeLink(model.link))}" target="_blank" rel="noopener noreferrer">Abrir modelo</a>
      ${canEdit ? `<button class="secondary" data-edit-model="${model.id}">Editar</button>` : ''}
      ${model.ativo && ctx.can('atendimento') ? `<button class="primary" data-use-model="${model.id}">Usar em novo pedido</button>` : ''}</div></article>`,
          )
          .join('')
      : '<p class="muted">Nenhum modelo encontrado.</p>';
    list.querySelectorAll('[data-edit-model]').forEach(
      (el) =>
        (el.onclick = () =>
          editableModel(
            ctx,
            data.modelos.find((m) => m.id === el.dataset.editModel),
          )),
    );
    list.querySelectorAll('[data-use-model]').forEach(
      (el) =>
        (el.onclick = () => {
          const model = data.modelos.find((m) => m.id === el.dataset.useModel);
          ctx.newOrder({ titulo: model.nome, descricao: model.notas, referencia_url: model.link });
        }),
    );
  }
  const add = root.querySelector('[data-new-model]');
  if (add) add.onclick = () => editableModel(ctx);
  input.oninput = render;
  render();
}

function openArchive(root, data, ctx) {
  root.innerHTML = `<section class="quote-card"><h2>Orçamentos anteriores</h2>
    <label>Buscar pelo cliente, pedido ou situação<input type="search" data-search-quotes></label><ul class="queue-links" data-archive></ul></section>`;
  const input = root.querySelector('[data-search-quotes]');
  const list = root.querySelector('[data-archive]');
  function render() {
    const matches = data.orcamentos
      .filter((q) => q.status !== 'rascunho')
      .map((q) => ({ q, p: ctx.orders.find((p) => p.id === q.pedido_id) }))
      .filter(({ q, p }) =>
        norm([q.cliente_nome, p?.numero, p?.titulo, labels[q.status]].join(' ')).includes(
          norm(input.value),
        ),
      );
    list.innerHTML = matches.length
      ? matches
          .map(
            ({ q, p }) => `<li><button class="secondary" data-archive-order="${q.pedido_id}">
      <strong>${escape(p?.numero || '')} · ${escape(q.cliente_nome)} · versão ${q.versao}</strong>
      <span>${escape(labels[q.status])} · ${brl(q.total_centavos)}</span></button></li>`,
          )
          .join('')
      : '<li>Nenhum orçamento encontrado.</li>';
    list
      .querySelectorAll('[data-archive-order]')
      .forEach((el) => (el.onclick = () => ctx.open(el.dataset.archiveOrder)));
  }
  input.oninput = render;
  render();
}

async function openInvitation(ctx, code) {
  if (ctx.demo) {
    ctx.dialog('Formulário do cliente · demonstração', '<div data-intake></div>');
    const root = ctx.body.querySelector('[data-intake]');
    await renderIntake(root, {
      code,
      api: ctx.api.publicIntake,
      demo: true,
      onReturn: async () => {
        ctx.close();
        await ctx.refresh();
      },
    });
    return;
  }
  const path = new URL('./solicitar.html', location.href);
  path.searchParams.set('c', code);
  ctx.dialog(
    'Link para solicitar pedido',
    `<div class="form"><p>Convite de uso único, válido por 7 dias.</p>
    <label>Link<input readonly value="${escape(path.href)}" data-invitation-link></label>
    <div class="actions"><button class="primary" data-copy-invitation>Copiar link</button>
    <a class="secondary" href="${escape(path.href)}" target="_blank" rel="noopener noreferrer">Abrir formulário</a></div></div>`,
  );
  ctx.body.querySelector('[data-copy-invitation]').onclick = async () => {
    const field = ctx.body.querySelector('[data-invitation-link]');
    try {
      await navigator.clipboard.writeText(path.href);
      ctx.status('Link copiado.');
    } catch {
      field.focus();
      field.select();
      ctx.status('Link selecionado para copiar.');
    }
  };
}

function openIntake(root, data, ctx) {
  if (!ctx.can('atendimento')) {
    root.textContent = 'Acesso do atendimento.';
    return;
  }
  const outstanding = data.solicitacoes.filter(
    (s) => !s.arquivado && !s.pedido_id && (s.recebido_em || Date.parse(s.valido_ate) > Date.now()),
  );
  root.innerHTML = `<section class="quote-card"><div class="split"><h2>Solicitações de clientes</h2><button class="primary" data-create-invitation>Gerar link de solicitação</button></div>
    <div class="work-list">${
      outstanding.length
        ? outstanding
            .map(
              (s) => `<article class="queue-card"><div>
      <h3>${escape(s.titulo || 'Convite aguardando preenchimento')}</h3>
      ${
        s.recebido_em
          ? `<p>${escape(s.nome)} · ${escape(s.telefone)}</p><p class="preline">${escape(s.descricao)}</p>`
          : `<p class="muted">Válido até ${escape(new Date(s.valido_ate).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }))}.</p>`
      }</div>
      <div class="actions"><button class="secondary" data-drop-invitation="${s.id}">Arquivar</button>
      ${
        s.recebido_em
          ? `<button class="primary" data-convert="${s.id}">Converter em pedido</button>`
          : `<button class="secondary" data-link-invite="${s.id}">Abrir convite</button>`
      }</div></article>`,
            )
            .join('')
        : '<p>Nenhuma solicitação pendente.</p>'
    }
    </div></section>`;
  root.querySelector('[data-create-invitation]').onclick = () => {
    let code;
    ctx.run(
      async () => {
        code = await ctx.api.rpc('novo_convite_pedido');
      },
      '',
      async () => {
        await ctx.refresh();
        await openInvitation(ctx, code);
      },
    );
  };
  root
    .querySelectorAll('[data-link-invite]')
    .forEach(
      (el) =>
        (el.onclick = () =>
          openInvitation(ctx, outstanding.find((s) => s.id === el.dataset.linkInvite).codigo)),
    );
  root.querySelectorAll('[data-drop-invitation]').forEach(
    (el) =>
      (el.onclick = () =>
        ctx.run(
          () =>
            ctx.api.rpc('tratar_solicitacao', {
              p_id: el.dataset.dropInvitation,
              p_cliente: null,
              p_arquivar: true,
            }),
          'Solicitação arquivada.',
        )),
  );
  root.querySelectorAll('[data-convert]').forEach(
    (el) =>
      (el.onclick = () => {
        const s = outstanding.find((item) => item.id === el.dataset.convert);
        ctx.dialog(
          'Converter solicitação',
          `<form class="form"><p>${escape(s.titulo)} · ${escape(s.nome)}</p><label>Cliente<select name="cliente">
      <option value="">Cadastrar cliente informado</option>${ctx.clients.map((c) => `<option value="${c.id}">${escape(c.nome)} · ${escape(c.telefone)}</option>`).join('')}
      </select></label><div><button class="primary">Criar pedido pendente</button></div></form>`,
        );
        const form = ctx.body.querySelector('form');
        form.onsubmit = (event) => {
          event.preventDefault();
          let id,
            folderFailed = false;
          ctx.run(
            async () => {
              id = await ctx.api.rpc('tratar_solicitacao', {
                p_id: s.id,
                p_cliente: form.elements.cliente.value || null,
                p_arquivar: false,
              });
              try {
                await ctx.api.file({ acao: 'pasta', pedido_id: id });
              } catch {
                folderFailed = true;
              }
            },
            '',
            async () => {
              await ctx.refresh();
              await ctx.open(id);
              ctx.status(
                folderFailed ? 'Pedido criado. A pasta do Drive ficou pendente.' : 'Pedido criado.',
              );
            },
          );
        };
      }),
  );
}

function parseCSV(text, delimiter) {
  const result = [];
  let row = [],
    cell = '',
    quoted = false;
  const pushCell = () => {
    row.push(cell);
    cell = '';
  };
  const pushRow = () => {
    pushCell();
    if (row.some((value) => value.trim())) result.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (quoted || !cell) quoted = !quoted;
      else cell += ch;
    } else if (!quoted && ch === delimiter) pushCell();
    else if (!quoted && (ch === '\n' || ch === '\r')) {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      pushRow();
    } else cell += ch;
  }
  if (quoted) throw new Error('O CSV contém um campo com aspas em aberto.');
  if (cell || row.length) pushRow();
  return result;
}
export function clickupRows(text) {
  text = text.replace(/^\uFEFF/, '');
  const first = text.split(/\r?\n/, 1)[0] || '';
  const delimiter = first.includes(';') && !first.includes(',') ? ';' : ',';
  const [header, ...data] = parseCSV(text, delimiter);
  if (!header) throw new Error('O CSV está vazio.');
  const keys = header.map(norm);
  const find = (...names) => keys.findIndex((key) => names.includes(key));
  const index = {
    tarefa_id: find('task id', 'id da tarefa', 'id'),
    titulo: find('task name', 'nome da tarefa', 'nome', 'tarefa'),
    status_anterior: find('status', 'task status', 'situacao'),
    descricao: find(
      'task content',
      'description',
      'task description',
      'descricao',
      'conteudo da tarefa',
    ),
    cliente_csv: find('client', 'customer', 'cliente', 'nome do cliente'),
    anexos_csv: find('attachments', 'anexos'),
    link: find('task link', 'task url', 'link da tarefa', 'url da tarefa', 'link'),
  };
  if (index.tarefa_id < 0 || index.titulo < 0)
    throw new Error('Inclua as colunas Task ID e Task Name na exportação do ClickUp.');
  const rows = [];
  let skipped = 0;
  for (const values of data) {
    const row = Object.fromEntries(
      Object.entries(index).map(([key, i]) => [key, (values[i] || '').trim()]),
    );
    if (!row.tarefa_id || !row.titulo || row.tarefa_id.length > 120) {
      skipped++;
      continue;
    }
    row.titulo = row.titulo.slice(0, 180);
    row.status_anterior = row.status_anterior.slice(0, 120);
    row.descricao = row.descricao.slice(0, 1500);
    if (!/^https?:\/\/[^\s]+$/i.test(row.link) || row.link.length > 1500) row.link = '';
    row.cliente_csv ||= /^\[([^\]]+)\]/.exec(row.titulo)?.[1] || '';
    try {
      const files = JSON.parse(row.anexos_csv);
      row.anexos_csv = Array.isArray(files) ? files.length : 0;
    } catch {
      row.anexos_csv = 0;
    }
    rows.push(row);
  }
  return { rows, skipped };
}

const stageAliases = {
  pendente: 'pendente',
  aberto: 'pendente',
  'to do': 'pendente',
  orcamento: 'orcamento',
  'em orcamento': 'orcamento',
  estimativa: 'orcamento',
  'aguardando aprovacao': 'aguardando_aprovacao',
  aprovado: 'aguardando_aprovacao',
  'em producao': 'producao',
  producao: 'producao',
  'in progress': 'producao',
  'aguardando entrega': 'aguardando_entrega',
  'aguardando entrega / pagamento': 'aguardando_entrega',
  pronto: 'aguardando_entrega',
};
const migrationStages = [
  'pendente',
  'orcamento',
  'aguardando_aprovacao',
  'producao',
  'aguardando_entrega',
];
export const suggestedClickupStage = (status) => {
  const key = norm(status);
  return Object.hasOwn(stageAliases, key) ? stageAliases[key] : '';
};

function guidedClickup(ctx, item) {
  if (item.pedido_id) {
    ctx.open(item.pedido_id);
    return;
  }
  const suggested = suggestedClickupStage(item.status_anterior);
  const autoClient = ctx.clients.filter(
    (client) => item.cliente_csv && norm(client.nome) === norm(item.cliente_csv),
  );
  ctx.dialog(
    'Importar tarefa para o quadro',
    `<form class="form" data-guide-clickup>
    <p><strong>${escape(item.titulo)}</strong> · Status original: ${escape(item.status_anterior || 'não informado')}</p>
    <label>Destino<select name="modo"><option value="novo">Criar pedido</option><option value="vincular">Vincular a pedido existente</option></select></label>
    <fieldset data-new-card>
      <label>Cliente<select name="cliente" aria-label="Cliente" required><option value="">Selecione um cliente cadastrado</option>
        ${ctx.clients.map((client) => `<option value="${escape(client.id)}" ${autoClient.length === 1 && client.id === autoClient[0].id ? 'selected' : ''}>${escape(client.nome)}</option>`).join('')}
      </select></label>
      ${ctx.clients.length ? '' : '<p class="muted">Cadastre o cliente em Clientes e volte à importação.</p>'}
      <label>Etapa do quadro<select name="etapa" required><option value="">Selecione a etapa</option>
        ${migrationStages.map((stage) => `<option value="${stage}" ${stage === suggested ? 'selected' : ''}>${escape(ctx.stages[stage])}</option>`).join('')}
      </select></label>
      ${field('referencia', 'Link de referência', '', 'type="url" maxlength="1500"')}
      <fieldset data-approved-card hidden>
        <p class="muted">Informe uma aprovação confirmada. Para pedidos com sinal obrigatório, use Aguardando aprovação e registre a aprovação e o pagamento no card.</p>
        ${field('total', 'Total aprovado (R$)', '', 'inputmode="decimal"')}
        ${field('prazo', 'Prazo de entrega (dias)', '', 'type="number" min="1" max="3650"')}
        ${field('aprovacao', 'Data da aprovação', '', 'type="date" max="' + days.format(new Date()) + '"')}
      </fieldset>
    </fieldset>
    <fieldset data-existing-card hidden disabled>
      <label>Pedido de destino<select name="pedido" aria-label="Pedido de destino" required><option value="">Selecione</option>
        ${ctx.orders.map((order) => `<option value="${escape(order.id)}">${escape(order.numero)} · ${escape(order.titulo)}</option>`).join('')}
      </select></label>
    </fieldset>
    <p class="muted">Confira o cliente, os contatos e os anexos na tarefa original antes de confirmar.</p>
    <div><button class="primary">Confirmar importação</button></div>
  </form>`,
  );
  const form = ctx.body.querySelector('[data-guide-clickup]');
  const sync = () => {
    const linking = form.elements.modo.value === 'vincular';
    const afterApproval = ['producao', 'aguardando_entrega'].includes(form.elements.etapa.value);
    const newCard = form.querySelector('[data-new-card]');
    const oldCard = form.querySelector('[data-existing-card]');
    const approvalFields = form.querySelector('[data-approved-card]');
    newCard.hidden = newCard.disabled = linking;
    oldCard.hidden = oldCard.disabled = !linking;
    approvalFields.hidden = approvalFields.disabled = !afterApproval;
    approvalFields.querySelectorAll('input').forEach((input) => {
      input.required = afterApproval;
    });
    form.elements.referencia.required = form.elements.etapa.value === 'orcamento';
  };
  form.onchange = sync;
  sync();
  form.onsubmit = (event) => {
    event.preventDefault();
    const inputs = Object.fromEntries(new FormData(form));
    let id;
    ctx.run(
      async () => {
        const values = {
          p_pedido: inputs.pedido || null,
          p_cliente: inputs.cliente || null,
          p_etapa: inputs.etapa || null,
          p_referencia: inputs.referencia || null,
          p_total: inputs.total ? num(inputs.total, 'Total aprovado') : null,
          p_prazo: inputs.prazo ? Number(inputs.prazo) : null,
          p_aprovacao: inputs.aprovacao || null,
        };
        id = await ctx.api.rpc('importar_tarefa_guiada', { p_linha: item, ...values });
      },
      '',
      async () => {
        await ctx.refresh();
        ctx.open(id);
      },
    );
  };
}

function openClickup(root, data, ctx) {
  root.innerHTML = `<section class="quote-card"><h2>Histórico do ClickUp</h2>
    ${
      ctx.can('atendimento')
        ? `<form class="form" data-clickup-upload><label>CSV exportado do ClickUp<input type="file" accept=".csv,text/csv"></label>
      <p class="muted">A importação arquiva os dados originais. Converta em pedido apenas as tarefas que precisam voltar para o fluxo.</p>
      <p data-csv-summary role="status"></p><div data-csv-preview></div>
      <div><button class="primary" disabled>Importar tarefas no histórico</button></div></form>`
        : ''
    }
    <label>Buscar no histórico<input type="search" data-search-clickup></label><div class="work-list" data-clickup-list></div></section>`;
  const list = root.querySelector('[data-clickup-list]');
  const search = root.querySelector('[data-search-clickup]');
  function render() {
    const rows = data.clickup.filter((item) =>
      norm(item.tarefa_id + ' ' + item.titulo + ' ' + item.status_anterior).includes(
        norm(search.value),
      ),
    );
    list.innerHTML = rows.length
      ? rows
          .map(
            (
              item,
            ) => `<article class="queue-card"><div><p class="code">${escape(item.tarefa_id)} · ${escape(item.status_anterior)}</p>
      <h3>${escape(item.titulo)}</h3><p class="preline">${escape(item.descricao)}</p></div><div class="actions">
      ${ctx.safeLink(item.link) ? `<a class="secondary" href="${escape(item.link)}" target="_blank" rel="noopener noreferrer">Ver tarefa</a>` : ''}
      ${
        item.pedido_id
          ? `<button class="secondary" data-linked-order="${escape(item.pedido_id)}">Abrir no quadro</button>`
          : ctx.can('atendimento')
            ? `<button class="secondary" data-use-task="${escape(item.tarefa_id)}">Usar em novo pedido</button>`
            : ''
      }
      </div></article>`,
          )
          .join('')
      : '<p>Nenhuma tarefa no arquivo.</p>';
    list
      .querySelectorAll('[data-linked-order]')
      .forEach((el) => (el.onclick = () => ctx.open(el.dataset.linkedOrder)));
    list.querySelectorAll('[data-use-task]').forEach(
      (el) =>
        (el.onclick = () => {
          const item = data.clickup.find((row) => row.tarefa_id === el.dataset.useTask);
          guidedClickup(ctx, item);
        }),
    );
  }
  search.oninput = render;
  render();
  const form = root.querySelector('[data-clickup-upload]');
  if (!form) return;
  const pick = form.querySelector('input');
  const button = form.querySelector('button');
  const note = form.querySelector('[data-csv-summary]');
  const preview = form.querySelector('[data-csv-preview]');
  let parsed,
    revision = 0;
  pick.onchange = async () => {
    const seq = ++revision;
    const file = pick.files[0];
    button.disabled = true;
    parsed = null;
    note.textContent = '';
    preview.replaceChildren();
    if (!file) return;
    try {
      if (file.size > 5 * 1024 * 1024)
        throw new Error('Exporte listas menores, com até 5 MB por arquivo.');
      const info = clickupRows(await file.text());
      if (seq !== revision) return;
      const existing = new Map(data.clickup.map((row) => [row.tarefa_id, row]));
      const entries = new Map();
      let duplicates = 0;
      for (const row of info.rows) {
        if (entries.has(row.tarefa_id)) {
          duplicates++;
          continue;
        }
        entries.set(row.tarefa_id, { ...row, pedido_id: existing.get(row.tarefa_id)?.pedido_id });
      }
      parsed = { rows: [...entries.values()].filter((row) => !existing.has(row.tarefa_id)) };
      const rows = [...entries.values()];
      note.textContent = `${rows.length} tarefas únicas · ${rows.length - parsed.rows.length} já arquivadas · ${duplicates} duplicadas no CSV · ${info.skipped} linhas sem ID ou nome válido.`;
      if (rows.length)
        preview.innerHTML = `<details open><summary>Prévia da importação</summary>
        <label>Buscar na prévia<input type="search" data-preview-search></label>
        <div class="work-list" data-preview-list></div></details>`;
      const show = () => {
        const term = norm(preview.querySelector('[data-preview-search]').value);
        const matches = rows.filter((row) =>
          norm(row.titulo + ' ' + row.tarefa_id + ' ' + row.status_anterior).includes(term),
        );
        const target = preview.querySelector('[data-preview-list]');
        target.innerHTML =
          matches
            .slice(0, 100)
            .map((row, i) => {
              const stage = suggestedClickupStage(row.status_anterior);
              const missing = [
                !row.cliente_csv && 'cliente',
                !row.descricao && 'descrição',
                !row.link && 'link original',
                !row.status_anterior && 'status',
                !row.anexos_csv && 'anexos',
              ].filter(Boolean);
              return `<article class="queue-card"><div><strong>${escape(row.titulo)}</strong>
            <p>${escape(row.status_anterior || 'Sem status')} → ${escape(ctx.stages[stage] || 'Revisar etapa ou arquivar')}</p>
            <p class="muted">${row.pedido_id ? 'Já vinculada' : existing.has(row.tarefa_id) ? 'Já arquivada' : 'Nova tarefa'}.
              ${missing.length ? 'A conferir: ' + escape(missing.join(', ')) + '.' : ''} ${row.anexos_csv ? row.anexos_csv + ' anexos no ClickUp.' : ''}</p></div>
            <button type="button" class="secondary" data-guide-row="${i}">${row.pedido_id ? 'Abrir no quadro' : 'Criar ou vincular pedido'}</button></article>`;
            })
            .join('') +
          (matches.length > 100 ? '<p>Use a busca para localizar as demais tarefas.</p>' : '');
        target
          .querySelectorAll('[data-guide-row]')
          .forEach(
            (el) => (el.onclick = () => guidedClickup(ctx, matches[Number(el.dataset.guideRow)])),
          );
      };
      const searchPreview = preview.querySelector('[data-preview-search]');
      if (searchPreview) {
        searchPreview.oninput = show;
        show();
      }
      button.disabled = !parsed.rows.length;
    } catch (error) {
      if (seq === revision) note.textContent = error.message;
    }
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    const rows = parsed?.rows;
    if (!rows?.length) return;
    let total = 0;
    ctx.run(
      async () => {
        for (let i = 0; i < rows.length; i += 200)
          total += await ctx.api.rpc('importar_arquivo_clickup', {
            p_linhas: rows.slice(i, i + 200),
          });
      },
      '',
      async () => {
        await ctx.refresh();
        ctx.status(`${total} novas tarefas arquivadas.`);
      },
    );
  };
}

export function openToolkit(root, ctx) {
  const available = Object.entries(tabLabels).filter(
    ([key]) => key !== 'solicitacoes' || ctx.can('atendimento'),
  );
  const tab = available.some(([key]) => key === ctx.toolTab) ? ctx.toolTab : 'preco';
  root.innerHTML = `<nav class="subnav" aria-label="Ferramentas">
    ${available.map(([key, label]) => `<button type="button" data-tool="${key}" aria-pressed="${key === tab}">${label}</button>`).join('')}
    </nav><div data-tool-body></div>`;
  const body = root.querySelector('[data-tool-body]');
  root
    .querySelectorAll('[data-tool]')
    .forEach((button) => (button.onclick = () => ctx.selectTool(button.dataset.tool)));
  if (tab === 'preco') {
    openPricing(body, ctx);
    return;
  }
  body.innerHTML = '<p class="notice">Carregando…</p>';
  ctx.api
    .toolkit(tab)
    .then((data) => {
      if (!body.isConnected) return;
      if (tab === 'modelos') openModels(body, data, ctx);
      if (tab === 'arquivo') openArchive(body, data, ctx);
      if (tab === 'solicitacoes') openIntake(body, data, ctx);
      if (tab === 'clickup') openClickup(body, data, ctx);
    })
    .catch((error) => {
      body.textContent = error.message;
    });
}
