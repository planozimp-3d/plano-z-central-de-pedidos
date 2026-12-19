import { demoOwners, folders, inFolder } from './folders.js';
import { config } from './config.js';
import { conectar } from './backend.js';
import { demonstracao } from './demo.js';
import { bindQuote, quoteVersions } from './quote-office.js';
import { orderAlerts, orderMessage } from './alerts.js';
import { openDashboard, openQueue, openSettings, roleLabels } from './views.js';
import { cents } from './quote.js';
import {
  dueForContact,
  publicationForm,
  retomarLabel,
  returnForm,
  whatsappApprovalForm,
} from './service-panels.js';
import { forgetUpload, pendingUploads, rememberUpload } from './drive-retry.js';
import { openSupport, supportAlerts } from './support.js';
import { releaseAlerts } from './updates.js';
import {
  busyStart,
  confirmHold,
  inputFeedback,
  mountBoardGestures,
  mountTheme,
  particles,
  showSkeleton,
} from './interactions.js';
import { bindCosts, costPanel, openToolkit } from './toolkit.js';

const $ = (id) => document.getElementById(id);
const stages = {
  pendente: 'Pendente',
  orcamento: 'Orçamento',
  aguardando_aprovacao: 'Aguardando aprovação',
  aprovado: 'Aprovado',
  producao: 'Produção',
  aguardando_entrega: 'Aguardando entrega / pagamento',
  finalizado: 'Finalizado',
  cancelado: 'Cancelado',
};
const types = {
  referencia: 'Imagem de referência',
  foto_fatiador: 'Foto do fatiador',
  modelo_3d: 'Modelo 3D',
  foto_final: 'Foto final',
  comprovante_sinal: 'Comprovante do sinal',
  comprovante_final: 'Comprovante final',
  pdf_orcamento: 'PDF do orçamento',
};
const dateTime = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'America/Sao_Paulo',
});
const dateOnly = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeZone: 'UTC' });
const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const maxBytes = 8 * 1024 * 1024;
const state = {
  backend: null,
  api: null,
  role: null,
  demo: false,
  page: 'pedidos',
  pedidos: [],
  clientes: [],
  equipe: [],
  detailId: null,
  loading: false,
  pending: false,
  dragged: null,
  toolTab: 'preco',
  month: '',
  folder: 'geral',
  uploadUser: null,
  perfil: null,
  selectionMode: false,
  selected: new Set(),
};
const navigation = {
  pedidos: ['orders-tab', 'Pastas de pedidos', 'Acompanhe os pedidos por etapa e por responsável.'],
  clientes: ['clients-tab', 'Clientes', 'Cadastro de contatos da Plano Z.', 'atendimento'],
  producao: [
    'production-tab',
    'Produção',
    'Fila de pedidos liberados e fotos finais pendentes.',
    'producao',
  ],
  conteudo: [
    'content-tab',
    'Conteúdo',
    'Pedidos finalizados com foto aguardando postagem.',
    'conteudo',
  ],
  dashboard: [
    'dashboard-tab',
    'Indicadores',
    'Recebimentos, valores a receber, aprovações e prazos.',
    'atendimento',
  ],
  ferramentas: ['tools-tab', 'Ferramentas', 'Preço, modelos, orçamentos e entrada de pedidos.'],
  suporte: ['support-tab', 'Suporte', 'Envie problemas e sugestões à equipe.'],
  configuracoes: [
    'settings-tab',
    'Configurações',
    'Regras da operação e acessos da equipe.',
    'administracao',
  ],
};
const configured = Boolean(config.supabaseUrl && config.publishableKey);
const dialog = $('dialog');
const support = supportAlerts({
  panel: $('support-popup'),
  badge: $('support-count'),
  openPage: () => switchPage('suporte'),
  status: showStatus,
});
const releases = releaseAlerts({
  popup: $('update-popup'),
  badge: $('update-badge'),
  sound: support.sound,
  status: showStatus,
  openHistory: () => {
    if (state.pending) return false;
    switchPage('suporte');
    const history = $('support-update-history');
    if (history) {
      history.focus({ preventScroll: true });
      history.scrollIntoView({ block: 'start' });
    }
    return Boolean(history);
  },
});
mountTheme($('theme-toggle'));
inputFeedback();
mountBoardGestures($('board'), {
  open: (id) => openOrder(id).catch((error) => showStatus(error.message, true)),
  selectable: canSelectOrder,
  select: (id) => {
    state.selectionMode = true;
    chooseOrder(id);
  },
});
let disposeQuote;

function esc(value) {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}
const brl = (value) => currency.format(Number(value) / 100);
const at = (value) => (value ? dateTime.format(new Date(value)) : '—');
const on = (value) => (value ? dateOnly.format(new Date(value + 'T00:00:00Z')) : '—');
const can = (role) => state.role === 'administracao' || state.role === role;
const restricted = () => ['producao', 'conteudo'].includes(state.role);
const canOpenPage = (page) => {
  if (page === 'suporte') return !state.demo;
  if (restricted()) return page === 'pedidos' || page === state.role;
  return !navigation[page][3] || can(navigation[page][3]);
};
const ownersOf = (order) => order.responsaveis ?? (state.demo ? demoOwners(order) : []);
const clientOf = (order) => state.clientes.find((c) => c.id === order.cliente_id);
const openStage = (stage) => !['finalizado', 'cancelado'].includes(stage);
const norm = (value) =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
const paid = (detail, kind) => detail.pagamentos.find((p) => p.tipo === kind);
const has = (detail, kind) => detail.arquivos.some((f) => f.tipo === kind);

function clientText(name, label, value, opts = '') {
  return `<label>${label}<input name="${name}" value="${esc(value)}" ${opts}></label>`;
}
function clientArea(name, label, value, opts = '') {
  return `<label>${label}<textarea name="${name}" ${opts}>${esc(value)}</textarea></label>`;
}
function validLink(value) {
  try {
    const parsed = new URL(value);
    return ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password
      ? parsed.href
      : '';
  } catch {
    return '';
  }
}
function showStatus(message, error = false) {
  const line = dialog.open ? $('dialog-status') : $('panel-status');
  line.textContent = message;
  line.hidden = !message;
  line.classList.toggle('error', error);
}
function showDialog(title, markup) {
  disposeQuote?.();
  disposeQuote = null;
  $('dialog-title').textContent = title;
  $('dialog-body').innerHTML = markup;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  showStatus('');
}
function addForm(id, save, success, after) {
  $(id).addEventListener('submit', (event) => {
    event.preventDefault();
    run(() => save(Object.fromEntries(new FormData(event.currentTarget))), success, after);
  });
}

async function run(task, success = '', after = null) {
  if (state.pending) return;
  state.pending = true;
  const endProgress = busyStart();
  const controls = [
    ...document.querySelectorAll('.dialog-body button, #create, #logout, #reload'),
  ].filter((el) => !el.disabled);
  controls.forEach((el) => {
    el.disabled = true;
  });
  showStatus('Processando…');
  try {
    await task();
    if (after) await after();
    else {
      await refresh();
      if (state.detailId && dialog.open) {
        if (restricted() && !state.pedidos.some((order) => order.id === state.detailId))
          dialog.close();
        else await openOrder(state.detailId);
      }
    }
    if (success) {
      showStatus(success);
      particles(dialog.open ? $('dialog-status') : $('panel-status'));
    } else {
      const current = dialog.open ? $('dialog-status') : $('panel-status');
      if (current.textContent === 'Processando…') showStatus('');
    }
  } catch (error) {
    showStatus(error.message, true);
  } finally {
    controls.forEach((el) => {
      el.disabled = false;
    });
    state.pending = false;
    endProgress();
  }
}

async function refresh() {
  if (state.loading || !state.api) return;
  state.loading = true;
  const api = state.api;
  const endProgress = busyStart();
  try {
    const data = await api.list(state.role);
    if (api !== state.api) return;
    Object.assign(state, data);
    render();
  } finally {
    state.loading = false;
    endProgress();
  }
}

function canSelectOrder(id) {
  return (
    can('atendimento') &&
    !state.demo &&
    state.pedidos.some((p) => p.id === id && openStage(p.etapa))
  );
}
function chooseOrder(id) {
  if (!canSelectOrder(id)) return;
  if (state.selected.has(id)) state.selected.delete(id);
  else if (state.selected.size < 50) state.selected.add(id);
  else {
    showStatus('Selecione até 50 pedidos por vez.', true);
    return;
  }
  render();
  [...$('board').querySelectorAll('[data-order]')].find((el) => el.dataset.order === id)?.focus();
}
function selectionBar(orders) {
  const enabled = orders && can('atendimento') && !state.demo;
  const button = $('select-orders'),
    bar = $('selection-bar');
  button.hidden = !enabled;
  button.textContent = state.selectionMode ? 'Sair da seleção' : 'Selecionar pedidos';
  button.setAttribute('aria-pressed', String(state.selectionMode));
  const selected = state.pedidos.filter((p) => state.selected.has(p.id) && canSelectOrder(p.id));
  bar.hidden = !enabled || !state.selectionMode || !selected.length;
  if (bar.hidden) {
    bar.replaceChildren();
    return;
  }
  bar.innerHTML = `<div class="selection-label"><span class="selection-stack" aria-hidden="true"><i></i><i></i><i></i></span>
      <span><strong>${selected.length}</strong> ${selected.length === 1 ? 'pedido selecionado' : 'pedidos selecionados'}</span></div>
    <button class="primary" type="button" data-batch-assignment>Atribuir em lote</button>
    <button class="secondary" type="button" data-clear-selection>Limpar</button>`;
  bar.querySelector('[data-clear-selection]').onclick = () => {
    state.selected.clear();
    render();
    button.focus();
  };
  bar.querySelector('[data-batch-assignment]').onclick = () => {
    state.detailId = null;
    showDialog(
      'Atribuir pedidos em lote',
      `<form class="form" id="batch-assignment">
      <p>${selected.length} ${selected.length === 1 ? 'pedido selecionado' : 'pedidos selecionados'}.</p>
      ${assigneePicker()}
      <div><button class="primary">Salvar responsável</button></div>
    </form>`,
    );
    addForm(
      'batch-assignment',
      (values) =>
        state.api.rpc('atribuir_pedidos_em_lote', {
          p_ids: selected.map((p) => p.id),
          p_responsavel: values.p_responsavel || null,
        }),
      'Pedidos atualizados.',
      async () => {
        state.selected.clear();
        state.selectionMode = false;
        dialog.close();
        await refresh();
        button.focus();
      },
    );
  };
}
function activateCard(el) {
  if (state.selectionMode && canSelectOrder(el.dataset.order)) chooseOrder(el.dataset.order);
  else openOrder(el.dataset.order).catch((error) => showStatus(error.message, true));
}

function render() {
  $('board').removeAttribute('aria-busy');
  const orders = state.page === 'pedidos';
  selectionBar(orders);
  const clientsPage = state.page === 'clientes';
  const queue = ['producao', 'conteudo'].includes(state.page);
  const [, title, description] = navigation[state.page];
  $('page-title').textContent = title;
  $('page-help').textContent = description;
  Object.entries(navigation).forEach(([page, [id]]) => {
    $(id).hidden = !canOpenPage(page);
    $(id).setAttribute('aria-current', page === state.page ? 'page' : 'false');
  });
  $('toolbar').hidden = !(orders || clientsPage || queue);
  $('search').placeholder = clientsPage ? 'Nome ou telefone' : 'Pedido, produto ou cliente';
  $('create').hidden = !can('atendimento') || !(orders || clientsPage);
  $('create').textContent = orders ? 'Novo pedido' : 'Novo cliente';
  $('alert-filter-label').hidden = !orders || restricted() || state.folder === 'retomar';
  $('task-folders').hidden = !orders;
  if (orders) {
    const keys =
      state.role === 'administracao' ? Object.keys(folders) : ['geral', 'minhas', 'compartilhadas'];
    if (can('atendimento')) keys.splice(1, 0, 'retomar');
    const dueCount = can('atendimento') ? state.pedidos.filter((p) => dueForContact(p)).length : 0;
    $('task-folders').innerHTML = keys
      .map(
        (key) =>
          `<button type="button" class="secondary" data-folder="${key}" aria-pressed="${state.folder === key}">
        ${key === 'retomar' ? retomarLabel + (dueCount ? ' (' + dueCount + ')' : '') : folders[key]}</button>`,
      )
      .join('');
    $('task-folders')
      .querySelectorAll('[data-folder]')
      .forEach((button) => {
        button.onclick = () => {
          state.folder = button.dataset.folder;
          render();
          $('task-folders').querySelector('[aria-pressed="true"]')?.focus();
        };
      });
  }

  const term = norm($('search').value.trim());
  const matches = (...fields) => fields.some((field) => norm(field).includes(term));
  if (!orders) $('metrics').innerHTML = '';
  if (queue) {
    openQueue($('board'), state.page, state.pedidos, term, viewContext());
    return;
  }
  if (state.page === 'dashboard') {
    openDashboard($('board'), viewContext());
    return;
  }
  if (state.page === 'configuracoes') {
    openSettings($('board'), viewContext());
    return;
  }
  if (state.page === 'suporte') {
    openSupport($('board'), {
      api: state.api,
      admin: state.role === 'administracao',
      notifications: state.perfil?.notifica_suporte,
      status: showStatus,
      run,
      poll: support.poll,
      markRead: support.markRead,
      sound: support.sound,
      setSound: support.setSound,
      updatesPoll: releases.poll,
    });
    return;
  }
  if (state.page === 'ferramentas') {
    openToolkit($('board'), viewContext());
    return;
  }
  if (clientsPage) {
    const matchesList = state.clientes.filter((c) => matches(c.nome, c.telefone, c.instagram));
    $('board').innerHTML = matchesList.length
      ? `<div class="client-list">${matchesList
          .map(
            (c) => `
      <button type="button" class="client-card" data-client="${esc(c.id)}">
        <h2>${esc(c.nome)}</h2><p class="muted">${esc(c.telefone)}</p>
      </button>`,
          )
          .join('')}</div>`
      : '<p class="empty">Nenhum cliente encontrado.</p>';
    $('board')
      .querySelectorAll('[data-client]')
      .forEach((el) => (el.onclick = () => clientForm(el.dataset.client)));
    return;
  }

  const contacts = state.folder === 'retomar';
  const visible = state.pedidos.filter((p) =>
    contacts
      ? dueForContact(p)
      : inFolder(p, state.folder, state.perfil?.operacao || state.role, ownersOf(p)),
  );
  const active = visible.filter((p) => openStage(p.etapa));
  const alertById = new Map(
    visible.map((p) => [p.id, restricted() ? [] : orderAlerts(p, state.alertCfg)]),
  );
  const urgent = visible.filter(
    (p) => p.etapa !== 'cancelado' && alertById.get(p.id).some((a) => a.priority === 'urgent'),
  ).length;
  const stat = (value, label) =>
    `<div class="stat"><strong>${value}</strong><span>${label}</span></div>`;
  $('metrics').innerHTML =
    state.role === 'conteudo'
      ? stat(visible.length, 'Para postagem')
      : [
          stat(
            restricted() ? visible.length : active.length,
            restricted() ? 'Tarefas na fila' : 'Em andamento',
          ),
          stat(active.filter((p) => p.etapa === 'aprovado').length, 'Aprovados'),
          stat(active.filter((p) => p.etapa === 'producao').length, 'Em produção'),
          restricted() ? '' : stat(urgent, 'Com alerta urgente'),
        ].join('');

  const alertOnly = !contacts && !restricted() && $('alert-filter').checked;
  const filtered = visible.filter(
    (p) =>
      matches(p.numero, p.titulo, clientOf(p)?.nome) &&
      (!alertOnly || (p.etapa !== 'cancelado' && alertById.get(p.id).length)),
  );
  if (contacts) {
    filtered.sort((a, b) => a.retomar_em.localeCompare(b.retomar_em));
    $('metrics').innerHTML = stat(visible.length, 'Retornos de hoje e atrasados');
    $('board').innerHTML = filtered.length
      ? `<div class="client-list">${filtered
          .map((p) => card(p, alertById.get(p.id), false))
          .join('')}</div>`
      : '<p class="empty">Nenhum retorno para hoje.</p>';
    $('board')
      .querySelectorAll('[data-order]')
      .forEach((button) => {
        button.onclick = () => activateCard(button);
      });
    return;
  }
  const defaultColumns =
    state.role === 'producao'
      ? ['orcamento', 'aprovado', 'producao', 'aguardando_entrega', 'finalizado']
      : ['finalizado'];
  const columns = restricted()
    ? Object.entries(stages).filter(
        ([key]) => defaultColumns.includes(key) || visible.some((order) => order.etapa === key),
      )
    : Object.entries(stages);
  const scrollLeft = $('board').querySelector('.kanban')?.scrollLeft ?? 0;
  $('board').innerHTML = `<div class="kanban" aria-label="Etapas do pedido" tabindex="0">
    ${columns
      .map(([key, label]) => {
        const list = filtered.filter((p) => p.etapa === key);
        return `<section class="column" data-stage="${key}" aria-label="${label}">
        <h2>${label} <span class="count">${list.length}</span></h2>
        ${list.length ? list.map((p) => card(p, alertById.get(p.id))).join('') : '<p class="empty">Sem pedidos</p>'}
      </section>`;
      })
      .join('')}</div>`;
  $('board').querySelector('.kanban').scrollLeft = scrollLeft;
  $('board')
    .querySelectorAll('[data-order]')
    .forEach((el) => {
      el.onclick = () => activateCard(el);
      el.ondragstart = (event) => {
        state.dragged = el.dataset.order;
        event.dataTransfer.setData('text/plain', state.dragged);
        event.dataTransfer.effectAllowed = 'move';
      };
      el.ondragend = () => {
        state.dragged = null;
        $('board')
          .querySelectorAll('.drop-active')
          .forEach((c) => c.classList.remove('drop-active'));
      };
    });
  $('board')
    .querySelectorAll('[data-stage]')
    .forEach((col) => {
      col.ondragover = (event) => {
        if (!state.dragged || state.pending) return;
        event.preventDefault();
        col.classList.add('drop-active');
      };
      col.ondragleave = (event) => {
        if (!col.contains(event.relatedTarget)) col.classList.remove('drop-active');
      };
      col.ondrop = (event) => {
        event.preventDefault();
        col.classList.remove('drop-active');
        const id = state.dragged;
        state.dragged = null;
        if (!id || state.pending) return;
        if (col.dataset.stage === 'cancelado') {
          openOrder(id)
            .then(() => {
              const cancel = $('cancel-order')?.closest('details');
              if (cancel) {
                cancel.open = true;
                cancel.querySelector('textarea').focus();
              }
            })
            .catch((error) => showStatus(error.message, true));
        } else {
          run(() => move(id, col.dataset.stage), 'Etapa atualizada.');
        }
      };
    });
}
function viewContext() {
  return {
    api: state.api,
    role: state.role,
    owners: ownersOf,
    demo: state.demo,
    settings: state.alertCfg,
    orders: state.pedidos,
    clients: state.clientes,
    client: clientOf,
    can,
    matches: (order, query) =>
      [order.numero, order.titulo, clientOf(order)?.nome].some((value) =>
        norm(value).includes(query),
      ),
    month: state.month,
    setMonth: (value) => {
      state.month = value;
    },
    toolTab: state.toolTab,
    selectTool: (value) => {
      state.toolTab = value;
      render();
    },
    stages,
    open: (id) => openOrder(id).catch((error) => showStatus(error.message, true)),
    dialog: showDialog,
    body: $('dialog-body'),
    close: () => dialog.close(),
    safeLink: validLink,
    status: showStatus,
    download,
    newOrder,
    refresh,
    run,
  };
}
function card(p, alerts, draggable = openStage(p.etapa) && can('atendimento')) {
  const selectable = state.selectionMode && canSelectOrder(p.id);
  const selected = selectable && state.selected.has(p.id);
  return `<button class="order-card" type="button" data-order="${esc(p.id)}" draggable="${draggable && !state.selectionMode}"
    ${selectable ? `aria-pressed="${selected}"` : ''}>
    <span class="code">${esc(p.numero)}</span><strong>${esc(p.titulo)}</strong>${clientOf(p) ? `<p>${esc(clientOf(p).nome)}</p>` : ''}
    <div class="card-flags">
      ${p.total_centavos != null ? `<span class="flag">${brl(p.total_centavos)}</span>` : ''}
      ${p.prazo_entrega ? `<span class="flag">${on(p.prazo_entrega)}</span>` : ''}
      ${p.retomar_em ? `<span class="flag">Retorno em ${on(p.retomar_em)}</span>` : ''}
      ${p.responsavel_direto ? `<span class="flag">Responsável: ${esc(p.responsavel_direto)}</span>` : ''}
      ${ownersOf(p)
        .map((owner) => `<span class="flag">${folders[owner]}</span>`)
        .join('')}
      ${alerts.map((alert) => `<span class="flag ${alert.priority === 'urgent' ? 'warn' : ''}">${esc(alert.label)}</span>`).join('')}
    </div>
  </button>`;
}

function clientForm(id) {
  const c = state.clientes.find((item) => item.id === id) ?? {};
  if (!can('atendimento')) {
    showDialog(
      c.nome,
      `<p>${esc(c.telefone)}</p><p>${esc(c.instagram)}</p><p class="preline">${esc(c.observacoes)}</p>`,
    );
    return;
  }
  state.detailId = null;
  showDialog(
    id ? 'Editar cliente' : 'Novo cliente',
    `<form class="form" id="client-form">
    ${clientText('p_nome', 'Nome', c.nome, 'required maxlength="100"')}
    ${clientText('p_telefone', 'Telefone', c.telefone, 'required maxlength="30" type="tel"')}
    ${clientText('p_instagram', 'Instagram', c.instagram, 'maxlength="100"')}
    ${clientArea('p_observacoes', 'Observações', c.observacoes, 'maxlength="1500"')}
    <div class="actions"><button class="primary">Salvar cliente</button></div>
  </form>`,
  );
  addForm(
    'client-form',
    (values) => state.api.rpc('salvar_cliente', { p_id: id || null, ...values }),
    'Cliente salvo.',
    async () => {
      dialog.close();
      await refresh();
    },
  );
}
function orderInputs(order = {}) {
  return `${clientText('p_titulo', 'Produto ou serviço', order.titulo, 'required maxlength="180"')}
    ${clientArea('p_descricao', 'Descrição do pedido', order.descricao, 'required maxlength="1500"')}
    <div class="split">${clientText('p_tamanho', 'Tamanho', order.tamanho, 'maxlength="100"')}
    ${clientText('p_cor', 'Cor', order.cor, 'maxlength="100"')}</div>
    ${clientText('p_referencia', 'Link da referência', order.referencia_url, 'type="url" maxlength="1500" placeholder="https://"')}`;
}
function assigneePicker(selected) {
  return `<label>Responsável individual<select name="p_responsavel" aria-label="Responsável individual">
    <option value="">Fila automática da etapa</option>
    ${state.equipe
      .map(
        (person) => `<option value="${esc(person.id)}" ${person.id === selected ? 'selected' : ''}>
      ${esc(person.nome)} · ${esc(folders[person.papel])}</option>`,
      )
      .join('')}
  </select></label>`;
}
function newOrder(seed = {}) {
  state.detailId = null;
  if (!state.clientes.length) {
    clientForm();
    showStatus('Cadastre o cliente para abrir o primeiro pedido.');
    return;
  }
  const options = state.clientes
    .map((c) => `<option value="${esc(c.id)}">${esc(c.nome)} · ${esc(c.telefone)}</option>`)
    .join('');
  showDialog(
    'Novo pedido',
    `<form class="form" id="order-form">
    <label>Cliente<select name="p_cliente_id" aria-label="Cliente" required><option value="">Selecione</option>${options}</select></label>
    ${orderInputs(seed)}
    ${state.demo ? '' : assigneePicker()}
    <div class="actions"><button class="primary">Criar pedido</button></div>
  </form>`,
  );
  let id;
  let driveError;
  addForm(
    'order-form',
    async (values) => {
      id = await state.api.rpc(
        state.demo ? 'criar_pedido' : 'criar_pedido_atribuido',
        state.demo ? values : { ...values, p_responsavel: values.p_responsavel || null },
      );
      try {
        await state.api.file({ pedido_id: id, acao: 'pasta' });
      } catch (error) {
        driveError = error;
      }
    },
    '',
    async () => {
      await refresh();
      await openOrder(id);
      if (driveError)
        throw new Error(
          'Pedido salvo. A pasta do Drive ficou pendente. Use “Vincular pasta” no card.',
        );
    },
  );
}

function section(title, content) {
  return `<section class="card-section"><h3>${title}</h3>${content}</section>`;
}
function nextButton(id, title) {
  return `<button type="button" class="primary" id="${id}">${title}</button>`;
}
function checkline(label, checked) {
  return `<li><strong>${checked ? 'Concluído' : 'Pendente'}</strong> · ${label}</li>`;
}
function paymentForm(detail, kind) {
  const p = detail.pedido;
  const relevant = detail.arquivos.filter((f) => f.tipo === 'comprovante_' + kind);
  const options = relevant
    .map((f) => `<option value="${esc(f.id)}">${esc(f.nome)}</option>`)
    .join('');
  const due = kind === 'sinal' ? p.sinal_centavos : p.total_centavos - p.sinal_centavos;
  return `<details><summary>Registrar ${kind === 'sinal' ? 'sinal' : 'pagamento final'} · ${brl(due)}</summary>
    <form class="form" id="payment-form">
      ${
        due > 0
          ? `<label>Comprovante anexado<select name="p_arquivo" aria-label="Comprovante anexado"><option value="">Selecione se houver arquivo</option>${options}</select></label>
      ${clientArea('p_recibo', 'Recibo de pagamento em dinheiro', '', 'maxlength="1000" placeholder="Ex.: Recebido em dinheiro em DD/MM/AAAA."')}`
          : ''
      }
      <div class="actions"><button class="primary">${due ? 'Confirmar recebimento' : 'Registrar quitação'}</button></div>
    </form></details>`;
}
function workflow(detail) {
  const p = detail.pedido;
  const client = clientOf(p);
  const whatsapp = (kind) => {
    if (!can('atendimento')) return '';
    const link = orderMessage(p, client, kind);
    if (!link) return '';
    const label =
      kind === 'sinal' ? 'Lembrar sinal pelo WhatsApp' : 'Avisar pedido pronto pelo WhatsApp';
    return state.demo
      ? `<button type="button" class="secondary" data-demo-message="${esc(new URL(link).searchParams.get('text'))}">${label}</button>`
      : `<a class="secondary" href="${esc(link)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  };
  switch (p.etapa) {
    case 'pendente':
      return section(
        'Checklist do pedido',
        `<ul class="step-list">
        ${checkline('Referência do cliente anexada ou link informado', Boolean(p.referencia_url) || has(detail, 'referencia'))}</ul>
        ${can('atendimento') ? nextButton('advance', 'Enviar para orçamento') : ''}`,
      );
    case 'orcamento':
      return section(
        'Dados do fatiador',
        `<p>Valor estimado <strong>${p.valor_fatiador_centavos == null ? '—' : brl(p.valor_fatiador_centavos)}</strong> · Tempo <strong>${p.tempo_fatiador_minutos ?? '—'} min</strong></p>
        ${
          can('producao')
            ? `<details><summary>Editar estimativa</summary>
          <form class="form" id="slicer-form">
            ${clientText('valor', 'Valor estimado (R$)', p.valor_fatiador_centavos == null ? '' : (p.valor_fatiador_centavos / 100).toFixed(2).replace('.', ','), 'required inputmode="decimal"')}
            ${clientText('minutos', 'Tempo em minutos', p.tempo_fatiador_minutos, 'required type="number" min="1" max="5256000" step="1"')}
            <div class="actions"><button class="primary">Salvar dados</button></div>
          </form></details>`
            : ''
        }
        ${can('atendimento') ? '<p class="muted">Cadastre o orçamento abaixo para publicar o link do cliente.</p>' : ''}`,
      );
    case 'aguardando_aprovacao':
      if (detail.origemClickup && !detail.orcamentos.length) {
        return section(
          'Aprovação',
          `<p>Pedido importado enquanto aguardava resposta. Consulte o orçamento original no ClickUp.</p>
          <div class="actions">${nextButton('reopen-clickup-quote', 'Reabrir para montar orçamento na Central')}</div>`,
        );
      }
      return section('Aprovação', '<p>Aguardando resposta do cliente.</p>');
    case 'aprovado':
      if (restricted()) return section('Produção', '<p>Aguardando liberação do atendimento.</p>');
      return section(
        'Checklist para produção',
        `<ul class="step-list">
        ${checkline('Cliente aprovou o orçamento', Boolean(p.aprovado_em))}
        ${
          p.sinal_centavos > 0
            ? checkline(
                'Sinal confirmado · ' + brl(p.sinal_centavos),
                Boolean(paid(detail, 'sinal')),
              )
            : '<li>Sinal dispensado</li>'
        }</ul>
        ${can('atendimento') && p.sinal_centavos > 0 && !paid(detail, 'sinal') ? paymentForm(detail, 'sinal') : ''}
        ${can('atendimento') ? `<div class="actions">${nextButton('advance', 'Liberar produção')}${whatsapp('sinal')}</div>` : ''}`,
      );
    case 'producao':
      return section(
        'Produção',
        `<p>${p.imprimindo_em ? 'Impressão iniciada em ' + at(p.imprimindo_em) : 'Na fila para impressão.'}</p>
        ${
          can('producao')
            ? `<div class="actions">
          ${!p.imprimindo_em ? nextButton('printing', 'Marcar imprimindo') : ''}
          ${nextButton('advance', 'Marcar peça pronta')}
        </div>`
            : ''
        }`,
      );
    case 'aguardando_entrega':
      if (restricted())
        return section(
          'Checklist da produção',
          `<ul class="step-list">
        ${checkline('Foto final anexada', has(detail, 'foto_final'))}</ul>`,
        );
      return section(
        'Checklist para finalizar',
        `<ul class="step-list">
        ${checkline('Entrega ou retirada confirmada', Boolean(p.entregue_em))}
        ${checkline('Pagamento final registrado', Boolean(paid(detail, 'final')))}
        ${checkline('Foto final anexada', has(detail, 'foto_final'))}</ul>
        ${can('atendimento') && !paid(detail, 'final') ? paymentForm(detail, 'final') : ''}
        ${
          can('atendimento')
            ? `<div class="actions">
          ${!p.entregue_em ? nextButton('delivered', 'Confirmar entrega ou retirada') : ''}
          ${nextButton('advance', 'Finalizar pedido')}
          ${whatsapp('pronto')}
        </div>`
            : ''
        }`,
      );
    case 'finalizado':
      if (state.role === 'producao')
        return section('Produção', '<p>Anexe a foto final do pedido.</p>');
      return section(
        'Postagem no Instagram',
        p.postado_em
          ? `<p>Registrada em ${at(p.postado_em)}.</p>
          ${validLink(p.postagem_url) ? `<p><a href="${esc(validLink(p.postagem_url))}" target="_blank" rel="noopener noreferrer">Abrir publicação</a></p>` : ''}
          ${
            state.role === 'administracao' && !state.demo && has(detail, 'foto_final')
              ? `<details><summary>${p.postagem_url ? 'Editar link' : 'Adicionar link'}</summary>${publicationForm(p.postagem_url)}</details>`
              : ''
          }`
          : `<p>Postagem pendente.</p>${can('conteudo') && has(detail, 'foto_final') ? publicationForm('') : ''}`,
      );
    default:
      return '';
  }
}

function allowedFiles(stage) {
  const list = [];
  if (can('atendimento')) {
    if (['pendente', 'orcamento'].includes(stage)) list.push('referencia');
    if (stage === 'aprovado') list.push('comprovante_sinal');
    if (stage === 'aguardando_entrega') list.push('comprovante_final');
  }
  if (can('producao')) {
    if (stage === 'orcamento') list.push('foto_fatiador');
    if (['orcamento', 'aprovado', 'producao', 'aguardando_entrega'].includes(stage))
      list.push('modelo_3d');
    if (['producao', 'aguardando_entrega', 'finalizado'].includes(stage)) list.push('foto_final');
  }
  return list;
}
function attachments(detail, pending) {
  const p = detail.pedido;
  const allowed = allowedFiles(p.etapa);
  const items = detail.arquivos
    .map(
      (f) =>
        `<li><button type="button" class="secondary" data-download="${esc(f.id)}">Baixar</button> ${esc(f.nome)} <span class="flag">${esc(types[f.tipo] || f.tipo)}</span> <span class="flag">Salvo no Drive</span></li>`,
    )
    .join('');
  return section(
    'Arquivos do pedido',
    `
    ${
      restricted()
        ? ''
        : p.pasta_drive_id
          ? `<p><a target="_blank" rel="noopener noreferrer" href="https://drive.google.com/drive/folders/${encodeURIComponent(p.pasta_drive_id)}">Abrir pasta no Drive</a></p>`
          : p.pasta_simulada
            ? '<p class="muted">Pasta simulada nesta demonstração.</p>'
            : `<p class="muted">Pasta do Drive pendente.</p>${can('atendimento') ? '<button type="button" class="secondary" id="link-folder">Tentar vincular pasta</button>' : ''}`
    }
    ${items ? `<ul class="file-list">${items}</ul>` : '<p class="muted">Nenhum arquivo anexado.</p>'}
    ${
      pending.length
        ? `<ul class="file-list">${pending
            .map(
              (item) => `<li>
      <strong>${esc(item.file.name)}</strong> <span class="flag warn">Envio pendente neste navegador</span>
      <button type="button" class="secondary" data-retry-file="${esc(item.id)}">Tentar de novo</button>
      <button type="button" class="secondary" data-remove-file="${esc(item.id)}">Descartar tentativa</button>
    </li>`,
            )
            .join('')}</ul>`
        : ''
    }
    ${
      allowed.length
        ? `<details><summary>Anexar arquivo</summary><form id="upload-form" class="form">
      <label>Tipo<select name="tipo" aria-label="Tipo">${allowed.map((type) => `<option value="${type}">${types[type]}</option>`).join('')}</select></label>
      <label>Arquivo<input type="file" name="arquivo" required></label>
      <p class="muted">Até 8 MB por arquivo. Formatos conforme o tipo de anexo.</p>
      <div class="actions"><button class="primary">Anexar ao pedido</button></div>
    </form></details>`
        : ''
    }`,
  );
}
function paymentHistory(detail) {
  if (!detail.pagamentos.length) return '';
  return section(
    'Pagamentos confirmados',
    detail.pagamentos
      .map(
        (p) => `
    <p><strong>${p.tipo === 'sinal' ? 'Sinal' : 'Final'} · ${brl(p.valor_centavos)}</strong></p>
    <p class="muted">${at(p.confirmado_em)} · ${esc(p.confirmado_por)}</p>
    ${p.recibo ? `<p class="preline">Recibo: ${esc(p.recibo)}</p>` : ''}
  `,
      )
      .join(''),
  );
}
function history(detail) {
  return section(
    'Histórico',
    detail.historico.length
      ? `<ol class="history">${detail.historico
          .map(
            (event) => `
      <li><strong>${esc(event.acao)}</strong>
        ${event.de && event.de !== event.para ? `<span> · ${esc(stages[event.de])} → ${esc(stages[event.para])}</span>` : ''}
        <small>${at(event.criado_em)} · ${esc(event.autor)}${event.nota ? ' · ' + esc(event.nota) : ''}</small>
      </li>`,
          )
          .join('')}</ol>`
      : '<p class="muted">Sem alterações registradas.</p>',
  );
}
function orderSummary(p) {
  const c = clientOf(p);
  const reference = validLink(p.referencia_url);
  return section(
    'Detalhes do pedido',
    `<div class="split">
    <p><span class="code">${esc(p.numero)}</span> <span class="flag">${stages[p.etapa]}</span></p>
    ${p.total_centavos != null ? `<p><strong>${brl(p.total_centavos)}</strong></p>` : ''}
  </div>
  ${c ? `<p><strong>${esc(c.nome)}</strong> · ${esc(c.telefone)}</p>` : ''}
  ${p.descricao ? `<p class="preline">${esc(p.descricao)}</p>` : ''}
  ${p.tamanho || p.cor ? `<p class="muted">Tamanho: ${esc(p.tamanho || '—')} · Cor: ${esc(p.cor || '—')}</p>` : ''}
  ${p.prazo_entrega ? `<p>Prazo de entrega: <strong>${on(p.prazo_entrega)}</strong></p>` : ''}
  ${reference ? `<p><a href="${esc(reference)}" target="_blank" rel="noopener noreferrer">Abrir link de referência</a></p>` : ''}
  ${
    can('atendimento') && ['pendente', 'orcamento'].includes(p.etapa)
      ? `
    <details><summary>Editar pedido</summary><form class="form" id="edit-order">
      ${orderInputs(p)}<div class="actions"><button class="primary">Salvar alterações</button></div>
    </form></details>`
      : ''
  }`,
  );
}
function acceptExtensions(type) {
  if (type === 'modelo_3d') return '.stl,.3mf';
  return '.png,.jpg,.jpeg,.webp' + (type.startsWith('comprovante_') ? ',.pdf' : '');
}
async function compressReference(file) {
  const image = await createImageBitmap(file).catch(() => {
    throw new Error('A imagem de referência não pôde ser aberta.');
  });
  try {
    const scale = Math.min(1, 2000 / Math.max(image.width, image.height));
    if (scale === 1 && file.size <= maxBytes) return file;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d', { alpha: false });
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    if (!blob) throw new Error('Não foi possível reduzir a imagem.');
    return new File([blob], file.name.replace(/\.[^.]+$/, '.jpg'), { type: 'image/jpeg' });
  } finally {
    image.close();
  }
}
async function upload(data, orderId) {
  const picked = data.arquivo;
  if (!picked?.size) throw new Error('Escolha um arquivo.');
  const extension = '.' + picked.name.split('.').at(-1).toLowerCase();
  if (!acceptExtensions(data.tipo).split(',').includes(extension))
    throw new Error('Formato incompatível com o tipo escolhido.');
  const file = data.tipo === 'referencia' ? await compressReference(picked) : picked;
  if (file.size > maxBytes) throw new Error('O arquivo excede 8 MB.');
  const id = crypto.randomUUID();
  const payload = {
    pedido_id: orderId,
    acao: 'anexar',
    tipo: data.tipo,
    nome: file.name,
    arquivo_id: id,
  };
  return queueAttachment(payload, file);
}
async function queueAttachment(payload, file) {
  const orderId = payload.pedido_id;
  if (!state.uploadUser) return state.api.file(payload, file);
  const item = await rememberUpload(
    state.uploadUser + '/' + orderId,
    payload.arquivo_id,
    payload,
    file,
  );
  try {
    await sendPendingUpload(item);
  } catch (error) {
    if (state.detailId === orderId && dialog.open) await openOrder(orderId);
    throw error;
  }
}
async function sendPendingUpload(item) {
  await state.api.file(item.payload, item.file);
  await forgetUpload(item.id);
}

async function download(orderId, fileId) {
  const file = await state.api.file({ pedido_id: orderId, acao: 'baixar', arquivo_id: fileId });
  const blob =
    file.blob ??
    new Blob([Uint8Array.from(atob(file.conteudo), (char) => char.charCodeAt(0))], {
      type: file.mime,
    });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.nome;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function bindDetail(detail, pending) {
  const p = detail.pedido;
  const stage = p.etapa;
  const attach = $('upload-form');
  if (attach) {
    const setAccept = () => {
      attach.elements.arquivo.accept = acceptExtensions(attach.elements.tipo.value);
    };
    attach.elements.tipo.addEventListener('change', setAccept);
    setAccept();
    addForm('upload-form', (values) => upload(values, p.id), 'Arquivo anexado.');
  }
  if ($('edit-order'))
    addForm(
      'edit-order',
      (values) => state.api.rpc('editar_pedido', { p_id: p.id, ...values }),
      'Pedido atualizado.',
    );
  if ($('slicer-form'))
    addForm(
      'slicer-form',
      (values) => {
        const parts = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(values.valor.trim());
        const unit = parts ? Number(parts[1]) * 100 + Number((parts[2] || '').padEnd(2, '0')) : NaN;
        if (!Number.isSafeInteger(unit) || unit < 0)
          throw new Error('Informe um valor válido, por exemplo 25,50.');
        return state.api.rpc('salvar_fatiador', {
          p_id: p.id,
          p_valor: unit,
          p_minutos: Number(values.minutos),
        });
      },
      'Dados do fatiador salvos.',
    );
  if ($('payment-form'))
    addForm(
      'payment-form',
      (values) =>
        state.api.rpc('confirmar_pagamento', {
          p_id: p.id,
          p_tipo: stage === 'aprovado' ? 'sinal' : 'final',
          p_arquivo: values.p_arquivo || null,
          p_recibo: values.p_recibo || null,
        }),
      'Recebimento registrado.',
    );
  const cancelForm = $('cancel-order');
  if (cancelForm) {
    confirmHold(cancelForm);
    cancelForm.onsubmit = (event) => {
      event.preventDefault();
      if (cancelForm.dataset.confirmed !== 'yes') {
        cancelForm.querySelector('[data-hold-confirm]').focus();
        return;
      }
      delete cancelForm.dataset.confirmed;
      const values = new FormData(cancelForm);
      run(() => move(p.id, 'cancelado', values.get('motivo')), 'Pedido cancelado.');
    };
  }

  const advanceTo = {
    pendente: 'orcamento',
    aprovado: 'producao',
    producao: 'aguardando_entrega',
    aguardando_entrega: 'finalizado',
  };
  if ($('advance'))
    $('advance').onclick = () => run(() => move(p.id, advanceTo[stage]), 'Etapa atualizada.');
  if ($('assign-order'))
    addForm(
      'assign-order',
      (values) =>
        state.api.rpc('definir_responsavel_pedido', {
          p_id: p.id,
          p_responsavel: values.p_responsavel || null,
        }),
      'Responsável atualizado.',
    );
  if ($('reopen-clickup-quote'))
    $('reopen-clickup-quote').onclick = () =>
      run(
        () => state.api.rpc('reabrir_orcamento_clickup', { p_id: p.id }),
        'Pedido voltou para Orçamento.',
      );
  if ($('printing'))
    $('printing').onclick = () => run(() => execution(p.id, 'imprimindo'), 'Impressão iniciada.');
  if ($('delivered'))
    $('delivered').onclick = () => run(() => execution(p.id, 'entregue'), 'Entrega registrada.');
  if ($('publication-form'))
    addForm(
      'publication-form',
      (values) => state.api.rpc('registrar_publicacao', { p_id: p.id, p_link: values.p_link }),
      'Postagem registrada.',
    );
  if ($('return-form'))
    addForm(
      'return-form',
      (values) => state.api.rpc('agendar_retorno', { p_id: p.id, ...values }),
      'Retorno agendado.',
    );
  if ($('finish-return'))
    $('finish-return').onclick = () =>
      run(
        () => state.api.rpc('agendar_retorno', { p_id: p.id, p_data: null, p_nota: null }),
        'Retorno concluído.',
      );
  if ($('whatsapp-approval-form'))
    addForm(
      'whatsapp-approval-form',
      (values) =>
        state.api.rpc('registrar_aprovacao_whatsapp', {
          p_id: p.id,
          p_data: values.p_data,
          p_evidencia: values.p_evidencia,
          p_total_centavos: values.total ? cents(values.total) : null,
          p_prazo: values.p_prazo ? Number(values.p_prazo) : null,
        }),
      'Aprovação registrada.',
    );
  $('dialog-body')
    .querySelectorAll('[data-retry-file]')
    .forEach((button) => {
      button.onclick = () =>
        run(
          () => sendPendingUpload(pending.find((item) => item.id === button.dataset.retryFile)),
          'Arquivo anexado.',
        );
    });
  $('dialog-body')
    .querySelectorAll('[data-remove-file]')
    .forEach((button) => {
      button.onclick = () =>
        run(() => forgetUpload(button.dataset.removeFile), 'Tentativa removida deste navegador.');
    });
  if ($('link-folder'))
    $('link-folder').onclick = () =>
      run(() => state.api.file({ pedido_id: p.id, acao: 'pasta' }), 'Pasta vinculada.');
  $('dialog-body')
    .querySelectorAll('[data-download]')
    .forEach((el) => {
      el.onclick = () =>
        run(
          () => download(p.id, el.dataset.download),
          'Download iniciado.',
          async () => {},
        );
    });
  $('dialog-body')
    .querySelectorAll('[data-demo-message]')
    .forEach((button) => {
      button.onclick = () => showStatus('Mensagem de exemplo · ' + button.dataset.demoMessage);
    });
}
async function openOrder(id) {
  state.detailId = id;
  const sourceApi = state.api;
  const scope = state.uploadUser;
  const endProgress = busyStart();
  let detail, pending;
  try {
    detail = await sourceApi.detail(id, state.role);
    pending = await pendingUploads(
      scope && scope + '/' + id,
      new Set(detail.arquivos.map((file) => file.id)),
    );
  } finally {
    endProgress();
  }
  if (state.detailId !== id || sourceApi !== state.api) return;
  const p = detail.pedido;
  const cancel =
    can('atendimento') && openStage(p.etapa)
      ? `
    <details class="card-section"><summary class="danger">Cancelar pedido</summary>
      <form id="cancel-order" class="form">
        ${clientArea('motivo', 'Motivo do cancelamento', '', 'required maxlength="500"')}
        <p id="hold-cancel-hint" class="muted" data-hold-hint>Segure o botão ou confirme com dois cliques.</p>
        <div class="actions"><button type="button" class="secondary danger hold-button" data-hold-confirm
          aria-describedby="hold-cancel-hint"><span>Confirmar cancelamento</span></button></div>
      </form>
    </details>`
      : '';
  const alerts = restricted() ? [] : orderAlerts(p, state.alertCfg);
  const notice = alerts.length
    ? `<div class="notice" aria-label="Alertas do pedido">
    ${alerts.map((a) => `<span class="flag ${a.priority === 'urgent' ? 'warn' : ''}">${esc(a.label)}</span>`).join(' ')}
  </div>`
    : '';
  if (restricted()) {
    const automatic = detail.fila_automatica !== false;
    const task = automatic
      ? workflow(detail)
      : section('Responsabilidade', '<p>Pedido atribuído a você pelo atendimento.</p>');
    showDialog(
      p.titulo,
      orderSummary(p) +
        task +
        (automatic && state.role === 'producao' ? costPanel(detail, true) : '') +
        attachments(detail, pending),
    );
    bindDetail(detail, pending);
    if (automatic && state.role === 'producao') bindCosts($('dialog-body'), detail, viewContext());
    return;
  }
  const source = validLink(detail.origemClickup?.link);
  const originalTask = source
    ? section(
        'Origem do pedido',
        `<p><a class="secondary" href="${esc(source)}"
    target="_blank" rel="noopener noreferrer">Abrir tarefa e anexos no ClickUp</a></p>`,
      )
    : '';
  const assignee =
    !state.demo && can('atendimento') && openStage(p.etapa)
      ? section(
          'Responsável individual',
          `<form class="form" id="assign-order">${assigneePicker(detail.responsavelId)}
      <div><button class="secondary">Salvar responsável</button></div>
    </form>`,
        )
      : '';
  const contact = can('atendimento') && p.etapa !== 'finalizado' ? returnForm(p) : '';
  const approval = can('atendimento') ? whatsappApprovalForm(detail) : '';
  showDialog(
    p.titulo,
    notice +
      orderSummary(p) +
      originalTask +
      assignee +
      contact +
      workflow(detail) +
      approval +
      quoteVersions(detail, can('atendimento'), state.demo) +
      costPanel(detail, can('producao')) +
      attachments(detail, pending) +
      paymentHistory(detail) +
      history(detail) +
      cancel,
  );
  bindDetail(detail, pending);
  bindCosts($('dialog-body'), detail, viewContext());
  bindQuote(detail, {
    api: state.api,
    sendAttachment: queueAttachment,
    client: clientOf(p),
    body: $('dialog-body'),
    dialog: showDialog,
    status: showStatus,
    run,
    refresh,
    open: openOrder,
    setCleanup: (fn) => {
      disposeQuote = fn;
    },
  });
}
const move = (id, to, reason = null) =>
  state.api.rpc('mover_pedido', { p_id: id, p_para: to, p_motivo: reason });
const execution = (id, action) => state.api.rpc('registrar_execucao', { p_id: id, p_acao: action });

function activate(api, role, demo, identity, uploadUser = null, perfil = null) {
  Object.assign(state, {
    api,
    role,
    demo,
    uploadUser,
    perfil,
    selectionMode: false,
    selected: new Set(),
    page: 'pedidos',
    folder: 'geral',
    toolTab: 'preco',
    month: '',
  });
  $('account').textContent = identity;
  const roles = perfil?.papeis ?? [];
  $('active-role-control').hidden = roles.length < 2;
  $('active-role').replaceChildren(
    ...roles.map((papel) => new Option(roleLabels[papel], papel, false, papel === role)),
  );
  $('logout').textContent = demo ? 'Sair da demonstração' : 'Sair';
  $('search').value = '';
  $('alert-filter').checked = false;
  $('demo-banner').hidden = !demo;
  $('welcome').hidden = true;
  $('context').hidden = false;
  $('panel').hidden = false;
  $('metrics').replaceChildren();
  $('selection-bar').hidden = true;
  showSkeleton($('board'));
  support.configure(perfil?.notifica_suporte ? api : null);
  releases.configure(demo ? null : api);
  return refresh();
}
function authForm(register) {
  $('login-form').hidden = !state.backend || register;
  $('show-registration').hidden = !state.backend || register;
  $('registration-form').hidden = !state.backend || !register;
  $('start-demo').hidden = register;
  $('login-status').textContent = '';
}
function inviteCode(value) {
  const input = value.trim();
  if (/^[0-9a-f]{64}$/.test(input)) return input;
  try {
    const url = new URL(input);
    if (url.origin !== location.origin) return '';
    const code = new URLSearchParams(url.hash.slice(1)).get('convite');
    return /^[0-9a-f]{64}$/.test(code) ? code : '';
  } catch {
    return '';
  }
}
function showRegistration(code = '') {
  authForm(true);
  const form = $('registration-form');
  form.elements.convite.value = code;
  if (code) form.elements.email.focus();
  else form.elements.convite.focus();
}
function consumeInvite() {
  const code = inviteCode(location.href);
  if (code) window.history.replaceState(null, '', location.pathname + location.search);
  return code;
}
function welcome(status) {
  Object.assign(state, {
    api: null,
    role: null,
    demo: false,
    uploadUser: null,
    perfil: null,
    selected: new Set(),
    selectionMode: false,
    pedidos: [],
    clientes: [],
    equipe: [],
  });
  support.configure(null);
  releases.configure(null);
  $('selection-bar').hidden = true;
  $('welcome').hidden = false;
  $('context').hidden = true;
  $('panel').hidden = true;
  authForm(false);
  $('login-status').textContent =
    status ?? (configured ? '' : 'O login será liberado após a configuração do Supabase.');
}
function switchPage(page) {
  if (state.pending || !canOpenPage(page)) return;
  state.page = page;
  $('search').value = '';
  showStatus('');
  render();
}

$('start-demo').onclick = () =>
  activate(demonstracao(), 'administracao', true, 'Ambiente de demonstração').catch((error) =>
    showStatus(error.message, true),
  );
async function openSession(session) {
  if (!session) {
    welcome();
    return;
  }
  const role = await state.backend.api.rpc('meu_papel');
  if (!role) {
    await state.backend.logout();
    welcome('Esta conta ainda não tem acesso à Central da Plano Z.');
    return;
  }
  const perfil = await state.backend.api.rpc('meu_perfil_operacional');
  await activate(state.backend.api, role, false, session.user.email, session.user.id, perfil);
}
$('login-form').onsubmit = async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const credentials = new FormData(form);
  $('login').disabled = true;
  $('login-status').textContent = 'Entrando…';
  try {
    const session = await state.backend.login(
      credentials.get('email').trim().toLowerCase(),
      credentials.get('password'),
    );
    await openSession(session);
  } catch (error) {
    welcome(
      error.message === 'Invalid login credentials'
        ? 'E-mail ou senha incorretos.'
        : 'Não foi possível entrar. ' + error.message,
    );
  } finally {
    form.elements.password.value = '';
    $('login').disabled = false;
  }
};
$('show-registration').onclick = () => showRegistration();
window.addEventListener('hashchange', () => {
  if (!state.backend || $('welcome').hidden || $('register').disabled) return;
  const code = consumeInvite();
  if (code) showRegistration(code);
});
$('show-login').onclick = () => {
  $('registration-form').reset();
  authForm(false);
  $('login-form').elements.email.focus();
};
$('registration-form').onsubmit = async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const fields = new FormData(form);
  const code = inviteCode(fields.get('convite'));
  const email = fields.get('email').trim().toLowerCase();
  if (!code) {
    $('login-status').textContent = 'Cole o link ou código do convite enviado pelo Rodrigo.';
    return;
  }
  $('register').disabled = true;
  $('show-login').disabled = true;
  $('login-status').textContent = 'Criando conta…';
  try {
    await state.backend.register(email, fields.get('password'), code);
    form.reset();
    $('login-form').elements.email.value = email;
    try {
      await openSession(await state.backend.login(email, fields.get('password')));
    } catch {
      welcome('Conta criada. Entre com o e-mail e a senha que você escolheu.');
    }
  } catch (error) {
    $('login-status').textContent = error.message;
  } finally {
    form.elements.password.value = '';
    $('register').disabled = false;
    $('show-login').disabled = false;
  }
};
$('active-role').onchange = async (event) => {
  const input = event.currentTarget;
  const role = input.value;
  if (state.pending || state.loading || dialog.open) {
    input.value = state.role;
    showStatus('Aguarde a ação atual para trocar de função.', true);
    return;
  }
  input.disabled = true;
  state.pending = true;
  try {
    await state.api.rpc('selecionar_papel', { p_papel: role });
    location.reload();
  } catch (error) {
    input.value = state.role;
    input.disabled = false;
    state.pending = false;
    showStatus(error.message, true);
  }
};
$('logout').onclick = async () => {
  try {
    if (!state.demo) await state.backend.logout();
    else state.api.dispose();
    welcome();
  } catch (error) {
    showStatus(error.message, true);
  }
};
Object.entries(navigation).forEach(([page, [id]]) => {
  $(id).onclick = () => switchPage(page);
});
$('create').onclick = () => (state.page === 'pedidos' ? newOrder() : clientForm());
$('select-orders').onclick = () => {
  state.selectionMode = !state.selectionMode;
  if (!state.selectionMode) state.selected.clear();
  render();
};
$('reload').onclick = () => run(async () => {}, 'Dados atualizados.');
$('search').oninput = render;
$('alert-filter').onchange = render;
$('close').onclick = () => {
  if (!state.pending) dialog.close();
};
dialog.addEventListener('cancel', (event) => {
  if (state.pending) event.preventDefault();
});
dialog.addEventListener('close', () => {
  disposeQuote?.();
  disposeQuote = null;
  state.detailId = null;
});

setInterval(() => {
  if (
    !document.hidden &&
    !dialog.open &&
    !state.pending &&
    !state.dragged &&
    state.api &&
    !state.demo &&
    ['pedidos', 'producao', 'conteudo'].includes(state.page)
  ) {
    refresh().catch(() => {});
  }
}, 30000);

welcome();
if (configured) {
  const code = consumeInvite();
  $('login-status').textContent = 'Verificando sessão…';
  $('start-demo').disabled = true;
  (async () => {
    try {
      state.backend = await conectar(config);
      if (code) {
        showRegistration(code);
      } else {
        await openSession(await state.backend.session());
      }
    } catch (error) {
      welcome('Não foi possível abrir o painel. ' + error.message);
    } finally {
      $('start-demo').disabled = false;
    }
  })();
}
