import { brl, cents, days, displayDate, escape, moneyInput } from './quote.js';

export const roleLabels = {
  administracao: 'Administração',
  atendimento: 'Atendimento',
  producao: 'Produção',
  conteudo: 'Conteúdo',
};
const roleOptions = (selected = '') =>
  Object.entries(roleLabels)
    .map(
      ([value, label]) =>
        `<option value="${value}" ${selected === value ? 'selected' : ''}>${label}</option>`,
    )
    .join('');
const num = (name, label, value, min, max, step = '1') =>
  `<label>${label}<input name="${name}" type="number" value="${escape(value)}" required min="${min}" max="${max}" step="${step}"></label>`;

export function openQueue(root, style, orderList, query, ctx) {
  const production = style === 'producao';
  const safeMatch = (order) => !query || ctx.matches(order, query);
  const orders = orderList.filter((p) => safeMatch(p) && ctx.owners(p).includes(style));
  orders.sort((a, b) =>
    production
      ? (a.prazo_entrega || '9999').localeCompare(b.prazo_entrega || '9999') ||
        a.numero.localeCompare(b.numero)
      : (a.entregue_em || a.criado_em || '').localeCompare(b.entregue_em || b.criado_em || '') ||
        a.numero.localeCompare(b.numero),
  );
  root.innerHTML = orders.length
    ? `<div class="work-list">${orders
        .map((p) => {
          const automatic = (p.responsaveis_automaticos ?? ctx.owners(p)).includes(style);
          const label = !automatic
            ? 'Atribuído diretamente · ' + ctx.stages[p.etapa]
            : p.etapa === 'producao'
              ? p.imprimindo_em
                ? 'Imprimindo'
                : 'Produção liberada'
              : p.etapa === 'aprovado'
                ? 'Aguardando liberação do atendimento'
                : p.etapa === 'orcamento'
                  ? 'Dados de produção para o orçamento'
                  : production
                    ? 'Foto final pendente'
                    : 'Foto pronta para publicação';
          return `<article class="queue-card">
      <div><p class="code">${escape(p.numero)}</p><h2>${escape(p.titulo)}</h2>
      <p>${ctx.client(p)?.nome ? escape(ctx.client(p).nome) + ' · ' : ''}${escape(label)}</p>
      ${production && p.prazo_entrega ? `<p class="muted">Entrega até ${displayDate(p.prazo_entrega)}</p>` : ''}</div>
      <div class="actions">
        <button type="button" class="secondary" data-open="${p.id}">Abrir pedido</button>
        ${
          production && ctx.can('producao') && p.etapa === 'producao'
            ? (p.imprimindo_em
                ? ''
                : `<button type="button" class="secondary" data-row="${p.id}" data-action="imprimindo">Marcar imprimindo</button>`) +
              `<button type="button" class="primary" data-row="${p.id}" data-action="pronto">Marcar pronto</button>`
            : ''
        }
        ${
          !production &&
          automatic &&
          p.etapa === 'finalizado' &&
          p.tem_foto_final &&
          !p.postado_em &&
          ctx.can('conteudo')
            ? `<button type="button" class="secondary" data-row="${p.id}" data-action="baixar-foto">Baixar foto</button>
        <button type="button" class="primary" data-open="${p.id}">Registrar publicação</button>`
            : ''
        }
      </div>
    </article>`;
        })
        .join('')}</div>`
    : `<p class="notice">${production ? 'Nenhum pedido na fila de produção.' : 'Nenhum pedido pronto para postagem.'}</p>`;
  root
    .querySelectorAll('[data-open]')
    .forEach((btn) => (btn.onclick = () => ctx.open(btn.dataset.open)));
  root.querySelectorAll('[data-row]').forEach((btn) => {
    const id = btn.dataset.row;
    btn.onclick = () => {
      const action = btn.dataset.action;
      if (action === 'imprimindo')
        ctx.run(
          () => ctx.api.rpc('registrar_execucao', { p_id: id, p_acao: 'imprimindo' }),
          'Impressão iniciada.',
        );
      if (action === 'pronto')
        ctx.run(
          () =>
            ctx.api.rpc('mover_pedido', { p_id: id, p_para: 'aguardando_entrega', p_motivo: null }),
          'Peça marcada como pronta.',
        );
      if (action === 'baixar-foto')
        ctx.run(
          async () => {
            const details = await ctx.api.detail(id, ctx.role);
            const photo = details.arquivos.find((f) => f.tipo === 'foto_final');
            if (!photo) throw new Error('Foto final indisponível.');
            await ctx.download(id, photo.id);
          },
          'Download iniciado.',
          async () => {},
        );
    };
  });
}

export function openDashboard(root, ctx) {
  root.innerHTML = `<div class="dashboard-toolbar"><label>Mês de referência
    <input type="month" id="dash-month" min="2000-01" max="2100-12" value="${escape(ctx.month || days.format(new Date()).slice(0, 7))}">
    </label></div><div data-dashboard></div>`;
  const month = root.querySelector('#dash-month');
  const body = root.querySelector('[data-dashboard]');
  let revision = 0;
  async function load() {
    if (!month.value || !month.checkValidity()) return;
    const seq = ++revision;
    ctx.setMonth(month.value);
    body.innerHTML = '<p class="notice">Carregando indicadores…</p>';
    try {
      const x = await ctx.api.rpc('indicadores', { p_mes: month.value + '-01' });
      if (seq !== revision || !body.isConnected) return;
      const ratio = x.enviados
        ? new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 }).format(
            x.aprovados / x.enviados,
          )
        : '—';
      const stats = [
        [brl(x.recebido_centavos), 'Recebido no mês', 'Pagamentos confirmados no período'],
        [brl(x.sinais_centavos), 'Sinais a receber', 'Carteira em aberto'],
        [brl(x.restantes_centavos), 'Restante a receber', 'Carteira em aberto'],
        [
          x.ticket_centavos == null ? '—' : brl(x.ticket_centavos),
          'Ticket médio',
          'Orçamentos aprovados no mês',
        ],
        [ratio, 'Taxa de aprovação', `${x.aprovados} de ${x.enviados} versões enviadas no mês`],
        [x.atrasados.length, 'Entregas atrasadas', 'Carteira atual'],
      ];
      const counts = Object.entries(ctx.stages).map(([key, label]) => [
        label,
        Number(x.etapas[key] || 0),
      ]);
      const max = Math.max(1, ...counts.map(([, count]) => count));
      body.innerHTML = `<div class="dashboard-grid">
        ${stats.map(([value, title, note]) => `<article class="stat"><span>${title}</span><strong>${value}</strong><p class="muted">${note}</p></article>`).join('')}
      </div><div class="dashboard-panels">
      <section class="quote-card"><h2>Pedidos por etapa</h2>
      ${counts.map(([label, count]) => `<div class="dashboard-bar"><span>${escape(label)}</span><progress max="${max}" value="${count}" aria-label="${escape(label)}"></progress><strong>${count}</strong></div>`).join('')}
      </section>
      <section class="quote-card"><h2>Entregas atrasadas</h2>
      ${
        x.atrasados.length
          ? `<ul class="queue-links">${x.atrasados
              .map((id) => {
                const order = ctx.orders.find((p) => p.id === id);
                return order
                  ? `<li><button type="button" class="secondary" data-dashboard-order="${id}"><strong>${escape(order.numero)} · ${escape(order.titulo)}</strong>
        <span>${displayDate(order.prazo_entrega)}</span></button></li>`
                  : '';
              })
              .join('')}</ul>`
          : '<p>Nenhuma entrega atrasada.</p>'
      }</section></div>`;
      body
        .querySelectorAll('[data-dashboard-order]')
        .forEach((el) => (el.onclick = () => ctx.open(el.dataset.dashboardOrder)));
    } catch (error) {
      body.textContent = error.message;
    }
  }
  month.onchange = load;
  load();
}

export function openSettings(root, ctx) {
  const cfg = ctx.settings;
  const teamPanel =
    '<section class="quote-card"><h2>Equipe e acesso</h2><div data-team></div></section>';
  root.innerHTML = `<div class="dashboard-panels">
    <section class="quote-card"><h2>Operação</h2><form class="form" id="save-operation">
      ${num('percentual', 'Sinal (%)', cfg.percentual_sinal, 0.01, 100, 0.01)}
      <label>Valor mínimo para sinal (R$)<input name="minimo" inputmode="decimal" value="${moneyInput(cfg.minimo_sinal_centavos)}" required></label>
      ${num('validade', 'Validade do orçamento (dias)', cfg.validade_dias, 1, 3650)}
      ${num('prazo', 'Prazo padrão de entrega (dias)', cfg.prazo_padrao_dias, 1, 3650)}
      ${num('sinal', 'Sinal pendente urgente após (dias)', cfg.alerta_sinal_dias, 1, 30)}
      ${num('entrega', 'Antecedência do alerta de entrega (dias)', cfg.alerta_entrega_dias, 0, 30)}
      <div><button class="primary">Salvar operação</button></div>
    </form></section>${teamPanel}</div>`;
  if (!ctx.demo) {
    const team = root.querySelector('[data-team]');
    team.insertAdjacentHTML(
      'beforebegin',
      `<div class="actions">
      <button type="button" class="secondary" data-invite-role="atendimento" data-person="Rodrigo">Convidar Rodrigo</button>
      <button type="button" class="secondary" data-invite-role="producao" data-person="Ryan">Convidar Ryan</button>
      <button type="button" class="secondary" data-invite-role="conteudo" data-person="Gustavo">Convidar Gustavo</button>
    </div>`,
    );
    root.querySelectorAll('[data-invite-role]').forEach((button) => {
      button.onclick = () => {
        const role = button.dataset.inviteRole;
        const person = button.dataset.person;
        ctx.run(
          async () => {
            const code = await ctx.api.rpc('novo_convite_equipe', { p_papel: role });
            const link = new URL('./', location.href);
            link.hash = new URLSearchParams({ convite: code }).toString();
            ctx.dialog(
              `Convite para ${escape(person)}`,
              `<div class="form">
            <p>Envie o link só para ${escape(person)}. Vale por 48 horas e pode ser usado uma vez. Gerar outro invalida o anterior.</p>
            <label>Link do convite<input data-team-link readonly value="${escape(link.href)}"></label>
            <div class="actions"><button class="primary" type="button" data-copy-team-link>Copiar link</button></div>
          </div>`,
            );
            const field = ctx.body.querySelector('[data-team-link]');
            ctx.body.querySelector('[data-copy-team-link]').onclick = async () => {
              try {
                await navigator.clipboard.writeText(field.value);
                ctx.status('Link copiado.');
              } catch {
                field.focus();
                field.select();
                ctx.status('Link selecionado para copiar.');
              }
            };
          },
          '',
          async () => {},
        );
      };
    });
  }
  root.querySelector('#save-operation').onsubmit = (event) => {
    event.preventDefault();
    const v = Object.fromEntries(new FormData(event.currentTarget));
    const minimum = cents(v.minimo);
    if (minimum == null || minimum < 1) {
      ctx.status('Informe o valor mínimo do sinal.', true);
      return;
    }
    ctx.run(
      () =>
        ctx.api.rpc('configurar_operacao', {
          p_percentual: Number(v.percentual),
          p_minimo: minimum,
          p_validade: Number(v.validade),
          p_prazo: Number(v.prazo),
          p_sinal: Number(v.sinal),
          p_entrega: Number(v.entrega),
        }),
      'Configuração salva.',
    );
  };
  const team = root.querySelector('[data-team]');
  ctx.api
    .rpc(ctx.demo ? 'listar_equipe' : 'listar_equipe_com_acessos')
    .then((people) => {
      if (!team.isConnected) return;
      team.innerHTML = `<div class="team-list">${people
        .map(
          (person, i) => `<div class="team-line"><div><strong>${escape(person.nome)}</strong>
      <p class="muted">${escape(person.email)} · ${[person.papel, ...(person.papeis_adicionais ?? [])].map((papel) => roleLabels[papel]).join(' · ')}${person.ativo ? '' : ' · Inativo'}</p></div>
      <button class="secondary" data-edit-person="${i}">Editar</button></div>`,
        )
        .join('')}</div>
      <button type="button" class="primary" data-new-person>Adicionar pessoa</button>`;
      team.querySelector('[data-new-person]').onclick = () => editPerson(ctx);
      team
        .querySelectorAll('[data-edit-person]')
        .forEach(
          (el) => (el.onclick = () => editPerson(ctx, people[Number(el.dataset.editPerson)])),
        );
    })
    .catch((error) => {
      team.textContent = error.message;
    });
}

function editPerson(ctx, person = {}) {
  ctx.dialog(
    person.email ? 'Editar acesso' : 'Adicionar pessoa',
    `<form class="form" id="save-person">
    <label>Nome<input name="nome" required maxlength="100" value="${escape(person.nome)}"></label>
    <label>E-mail<input name="email" type="email" required maxlength="254" value="${escape(person.email)}" ${person.email ? 'readonly' : ''}></label>
    ${
      ctx.demo
        ? ''
        : `<label>ID do usuário no Supabase<input name="conta" maxlength="36"
      pattern="[0-9a-fA-F-]{36}" ${person.email ? '' : 'required'}></label>
      <p class="muted">Copie o ID em Authentication → Users. Ao editar um acesso, deixe o ID em branco para manter o vínculo.</p>`
    }
    <label>Função principal<select name="papel">${roleOptions(person.papel || 'atendimento')}</select></label>
    ${
      ctx.demo
        ? ''
        : `<fieldset data-extra-roles><legend>Outras funções</legend>
      ${Object.entries(roleLabels)
        .filter(([papel]) => papel !== 'administracao')
        .map(
          ([papel, label]) =>
            `<label class="alert-filter"><input type="checkbox" name="papeis" value="${papel}"
          ${person.papeis_adicionais?.includes(papel) ? 'checked' : ''}> ${label}</label>`,
        )
        .join('')}
    </fieldset>`
    }
    <label class="alert-filter"><input name="ativo" type="checkbox" ${person.ativo === false ? '' : 'checked'}> Acesso ativo</label>
    <div><button class="primary">Salvar acesso</button></div></form>`,
  );
  const form = ctx.body.querySelector('#save-person');
  if (!ctx.demo) {
    const syncAdditionalRoles = () => {
      const mainRole = form.elements.papel.value;
      form.querySelector('[data-extra-roles]').hidden = mainRole === 'administracao';
      form.querySelectorAll('input[name="papeis"]').forEach((input) => {
        input.disabled = mainRole === 'administracao' || input.value === mainRole;
      });
    };
    form.elements.papel.onchange = syncAdditionalRoles;
    syncAdditionalRoles();
  }
  form.onsubmit = (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const v = Object.fromEntries(data);
    const fields = {
      p_email: v.email,
      p_nome: v.nome,
      p_papel: v.papel,
      p_ativo: Boolean(v.ativo),
    };
    ctx.run(
      () =>
        ctx.api.rpc(
          ctx.demo ? 'configurar_equipe' : 'configurar_acessos_equipe',
          ctx.demo
            ? fields
            : { ...fields, p_conta: v.conta || null, p_papeis_adicionais: data.getAll('papeis') },
        ),
      'Acesso salvo.',
      async () => {
        ctx.close();
        await ctx.refresh();
      },
    );
  };
}
