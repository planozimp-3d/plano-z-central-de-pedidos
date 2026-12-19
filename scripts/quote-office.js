import {
  addCalendarDays,
  brl,
  days,
  defaults,
  displayDate,
  escape,
  labels,
  moneyInput,
  normalizedItems,
  publicLink,
  quoteTable,
  quoteTerms,
  quoteTotal,
  signal,
  whatsappLink,
} from './quote.js';
import { downloadPDF } from './quote-pdf.js';
import { renderClientQuote } from './client-quote.js';

const fileKinds = {
  referencia: 'Referência',
  foto_fatiador: 'Foto do fatiador',
  modelo_3d: 'Modelo 3D',
};

export function quoteVersions(detail, isEditor, isDemo) {
  const versions = detail.orcamentos;
  const draft = versions.find((v) => v.status === 'rascunho');
  if (!versions.length && detail.pedido.etapa !== 'orcamento') return '';
  return `<section class="card-section"><h3>Orçamentos</h3>
    ${isEditor && detail.pedido.etapa === 'orcamento' ? `<button class="primary" type="button" id="edit-quote">${draft ? 'Editar rascunho' : 'Montar orçamento'}</button>` : ''}
    ${
      versions.length
        ? `<ul class="quote-versions">${versions
            .map((q) => {
              const status =
                q.status === 'enviado' && detail.pedido.etapa === 'cancelado'
                  ? 'cancelado'
                  : q.status;
              const shareable = status === 'enviado' || status === 'aprovado';
              return `<li>
        <p><strong>Versão ${q.versao}</strong> · ${brl(q.total_centavos)} <span class="flag">${labels[status]}</span></p>
        ${q.nota_ajuste ? `<p class="preline">Ajuste pedido: ${escape(q.nota_ajuste)}</p>` : ''}
        <div class="actions">
          <button type="button" class="secondary" data-quote-action="pdf" data-quote-id="${q.id}">Baixar PDF</button>
          ${isEditor && status !== 'rascunho' ? `<button type="button" class="secondary" data-quote-action="archive" data-quote-id="${q.id}">Guardar PDF no Drive</button>` : ''}
          ${isEditor && status === 'rascunho' ? `<button type="button" class="primary" data-quote-action="send" data-quote-id="${q.id}">Publicar link</button>` : ''}
          ${
            shareable && q.codigo_publico
              ? isDemo
                ? `<button type="button" class="primary" data-quote-action="simulate" data-quote-id="${q.id}">Abrir como cliente</button>`
                : `<button type="button" class="primary" data-quote-action="share" data-quote-id="${q.id}">Abrir e compartilhar</button>`
              : ''
          }
        </div>
      </li>`;
            })
            .join('')}</ul>`
        : '<p class="muted">Salve um rascunho para gerar o PDF e publicar o link.</p>'
    }
  </section>`;
}

function row(item = {}) {
  return `<fieldset data-service class="form">
    <legend>Serviço</legend>
    <label>Tipo <input name="tipo" list="service-types" required maxlength="70" value="${escape(item.tipo)}"></label>
    <label>Descrição <input name="descricao" required maxlength="180" value="${escape(item.descricao)}"></label>
    <div class="split">
      <label>Quantidade <input name="quantidade" type="number" required min="1" max="99999" value="${escape(item.quantidade ?? 1)}"></label>
      <label>Valor unitário (R$) <input name="valor" inputmode="decimal" required placeholder="0,00" value="${escape(moneyInput(item.valor_unitario_centavos))}"></label>
    </div>
    <button class="secondary" type="button" data-remove>Remover serviço</button>
  </fieldset>`;
}

function openEditor(detail, context) {
  const { pedido, arquivos } = detail;
  const draft = detail.orcamentos.find((q) => q.status === 'rascunho');
  const previous = detail.orcamentos[0];
  const seed = draft || previous;
  const client = context.client;
  const cfg = { ...defaults, ...detail.cfg };
  const today = days.format(new Date());
  const permitted = arquivos.filter((a) => fileKinds[a.tipo]);
  const checked = new Set(
    seed?.arquivos ?? permitted.filter((a) => a.tipo !== 'modelo_3d').map((a) => a.id),
  );
  if (!seed) {
    const firstModel = permitted.find((a) => a.tipo === 'modelo_3d');
    if (firstModel) checked.add(firstModel.id);
  }
  const version = draft?.versao ?? (previous?.versao ?? 0) + 1;
  const initial = seed?.itens || [
    {
      tipo: 'Impressão',
      descricao: pedido.titulo,
      quantidade: 1,
      valor_unitario_centavos: pedido.preco_sugerido_centavos ?? pedido.valor_fatiador_centavos,
    },
  ];
  context.dialog(
    'Orçamento · versão ' + version,
    `<form class="quote-draft">
    <p><strong>${escape(client?.nome)}</strong> · ${escape(client?.telefone)}</p>
    ${previous?.nota_ajuste ? `<p class="notice preline">Ajuste pedido: ${escape(previous.nota_ajuste)}</p>` : ''}
    <div class="split">
      <label>Data do orçamento <input name="data" type="date" required min="2000-01-01" max="${today}" value="${draft?.data_orcamento || today}"></label>
      <label>Prazo em dias corridos <input name="prazo" type="number" min="1" max="3650" required value="${seed?.prazo_dias || cfg.prazo_padrao_dias}"></label>
    </div>
    <div class="actions">${[7, 10, 14].map((value) => `<button class="secondary" type="button" data-days="${value}">${value} dias</button>`).join('')}</div>
    <div data-items class="quote-draft">${initial.map(row).join('')}</div>
    <datalist id="service-types">${['Impressão', 'Modelagem 3D', 'Acabamento', 'Pintura', 'Personalização'].map((type) => `<option value="${type}"></option>`).join('')}</datalist>
    <div><button type="button" class="secondary" data-add>Adicionar serviço</button></div>
    <label>Observações <textarea name="observacoes" maxlength="1500">${escape(seed?.observacoes || '')}</textarea></label>
    <fieldset><legend>Arquivos que o cliente pode ver</legend>
      ${
        permitted.length
          ? permitted
              .map(
                (file) => `<label class="file-choice">
        <input type="checkbox" name="midia" value="${file.id}" data-kind="${file.tipo}" ${checked.has(file.id) ? 'checked' : ''}>
        <span>${fileKinds[file.tipo]} · ${escape(file.nome)}</span></label>`,
              )
              .join('')
          : '<p class="muted">Você pode anexar referências, fotos e um modelo 3D no card do pedido.</p>'
      }
    </fieldset>
    <div data-preview aria-label="Prévia do orçamento"></div>
    <div class="actions"><button type="submit" class="primary">Salvar orçamento</button>
    <button type="button" class="secondary" data-back>Voltar ao pedido</button></div>
  </form>`,
  );
  const form = context.body.querySelector('form');
  const list = form.querySelector('[data-items]');
  const preview = form.querySelector('[data-preview]');
  function values(strict) {
    const items = normalizedItems(
      [...list.children].map((item) =>
        Object.fromEntries(
          [...item.querySelectorAll('input')].map((input) => [input.name, input.value]),
        ),
      ),
      strict,
    );
    const total = quoteTotal(items);
    if (strict && total <= 0) throw new Error('Informe um valor total maior que zero.');
    return {
      itens: items,
      total_centavos: total,
      sinal_centavos: signal(total, cfg.minimo_sinal_centavos, cfg.percentual_sinal),
      data_orcamento: form.elements.data.value,
      prazo_dias: Number(form.elements.prazo.value),
      observacoes: form.elements.observacoes.value.trim(),
      arquivos: new FormData(form).getAll('midia'),
      validade_dias: cfg.validade_dias,
    };
  }
  function update() {
    const size = list.children.length;
    list.querySelectorAll('[data-remove]').forEach((button) => {
      button.disabled = size === 1;
    });
    form.querySelector('[data-add]').disabled = size >= 6;
    [...list.children].forEach((item, i) => {
      item.querySelector('legend').textContent = 'Serviço ' + (i + 1);
    });
    try {
      const q = values(false);
      preview.innerHTML = `<h3>Prévia</h3>${quoteTable(q.itens)}
        <p><strong>Total ${brl(q.total_centavos)}</strong></p>
        <p>${q.sinal_centavos ? `Sinal ${brl(q.sinal_centavos)} · Restante ${brl(q.total_centavos - q.sinal_centavos)}` : 'Sinal dispensado'}</p>
        <p>Validade até ${displayDate(addCalendarDays(q.data_orcamento, q.validade_dias))} · Entrega em até ${q.prazo_dias || '—'} dias corridos</p>`;
    } catch (error) {
      preview.textContent = error.message;
    }
  }
  form.addEventListener('input', update);
  form.onclick = (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-add') && list.children.length < 6) {
      list.insertAdjacentHTML('beforeend', row());
      list.lastElementChild.querySelector('input').focus();
    }
    if (button.hasAttribute('data-remove') && list.children.length > 1)
      button.closest('[data-service]').remove();
    if (button.hasAttribute('data-days')) form.elements.prazo.value = button.dataset.days;
    if (button.hasAttribute('data-back')) {
      context.open(pedido.id);
      return;
    }
    update();
  };
  form.onchange = (event) => {
    if (event.target.dataset.kind === 'modelo_3d' && event.target.checked) {
      form.querySelectorAll('[data-kind="modelo_3d"]').forEach((input) => {
        if (input !== event.target) input.checked = false;
      });
    }
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    context.run(async () => {
      const q = values(true);
      await context.api.rpc('salvar_orcamento', {
        p_pedido: pedido.id,
        p_id: draft?.id || null,
        p_itens: q.itens,
        p_observacoes: q.observacoes,
        p_prazo: q.prazo_dias,
        p_data: q.data_orcamento,
        p_arquivos: q.arquivos,
      });
    }, 'Orçamento salvo.');
  };
  update();
}

function openShare(q, context, orderId) {
  const link = publicLink(q.codigo_publico);
  const share = whatsappLink(
    q.cliente_telefone,
    `Olá, ${q.cliente_nome}! Segue seu orçamento da Plano Z para conferir e responder: ${link}`,
  );
  context.dialog(
    'Compartilhar orçamento',
    `<div class="form">
    <label>Link do cliente <input readonly value="${escape(link)}" id="share-link"></label>
    <div class="actions">
      <button class="secondary" type="button" id="copy-quote">Copiar link</button>
      ${
        share
          ? `<a class="primary" href="${escape(share)}" target="_blank" rel="noopener noreferrer">Abrir WhatsApp</a>`
          : '<p class="muted">Confira o telefone do cliente para abrir o WhatsApp.</p>'
      }
      <a class="secondary" href="${escape(link)}" target="_blank" rel="noopener noreferrer">Ver página do cliente</a>
    </div>
    <button type="button" class="secondary" id="return-share">Voltar ao pedido</button>
  </div>`,
  );
  context.body.querySelector('#return-share').onclick = () => context.open(orderId);
  context.body.querySelector('#copy-quote').onclick = async () => {
    const field = context.body.querySelector('#share-link');
    try {
      await navigator.clipboard.writeText(link);
      context.status('Link copiado.');
    } catch {
      field.focus();
      field.select();
      context.status('Link selecionado. Use a opção Copiar do dispositivo.');
    }
  };
}

async function simularCliente(q, context, orderId) {
  context.dialog('Orçamento · visão do cliente', '<div id="demo-customer"></div>');
  const root = context.body.querySelector('#demo-customer');
  const dispose = await renderClientQuote(root, {
    api: context.api.demoCustomer,
    code: q.codigo_publico,
    demo: true,
    back: async () => {
      await context.refresh();
      await context.open(orderId);
    },
  });
  context.setCleanup(dispose);
}

export function bindQuote(detail, context) {
  const edit = context.body.querySelector('#edit-quote');
  if (edit) edit.onclick = () => openEditor(detail, context);
  const orderId = detail.pedido.id;
  context.body.querySelectorAll('[data-quote-action]').forEach((button) => {
    const q = detail.orcamentos.find((item) => item.id === button.dataset.quoteId);
    const files = detail.arquivos.filter((file) => q.arquivos.includes(file.id));
    button.onclick = () => {
      const action = button.dataset.quoteAction;
      if (action === 'pdf' || action === 'archive') {
        context.run(
          async () => {
            const images = await Promise.all(
              files
                .filter((file) => file.tipo === 'referencia')
                .slice(0, 4)
                .map((file) => context.api.fileBlob(orderId, file.id)),
            );
            const document = await downloadPDF(q, { images, asFile: action === 'archive' });
            if (document)
              await (context.sendAttachment ?? context.api.file.bind(context.api))(
                {
                  pedido_id: orderId,
                  acao: 'anexar',
                  tipo: 'pdf_orcamento',
                  nome: document.name,
                  arquivo_id: crypto.randomUUID(),
                },
                document,
              );
          },
          action === 'archive' ? 'PDF guardado no Drive.' : 'Download iniciado.',
          action === 'pdf' ? async () => {} : null,
        );
      }
      if (action === 'send') {
        context.run(
          async () => {
            if (!detail.pedido.tempo_fatiador_minutos)
              throw new Error('Preencha o tempo do fatiador antes de publicar.');
            await context.api.prepareQuoteFiles(orderId, files);
            q.codigo_publico = await context.api.rpc('enviar_orcamento', { p_id: q.id });
          },
          'Link publicado.',
          async () => {
            await context.refresh();
            await context.open(orderId);
          },
        );
      }
      if (action === 'share') openShare(q, context, orderId);
      if (action === 'simulate')
        simularCliente(q, context, orderId).catch((error) => context.status(error.message, true));
    };
  });
}
