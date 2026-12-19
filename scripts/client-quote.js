import {
  brl,
  displayDate,
  escape,
  labels,
  publicCode,
  quoteTable,
  quoteTerms,
  referenceNote,
} from './quote.js';
import { downloadPDF } from './quote-pdf.js';

const statusNotes = {
  enviado: 'Confira os valores e aprove o orçamento ou envie o ajuste que precisa.',
  aprovado: 'Recebemos sua aprovação.',
  ajuste_solicitado: 'Recebemos seu pedido de ajuste. Aguarde uma nova versão do orçamento.',
  expirado: 'Este orçamento venceu. Fale com a Plano Z para solicitar um novo.',
  cancelado: 'Este orçamento foi cancelado. Fale com a Plano Z para seguir com o pedido.',
};

export function clienteAPI(config) {
  if (!config.supabaseUrl || !config.publishableKey)
    throw new Error('A Central ainda precisa ser configurada.');
  const base = config.supabaseUrl.replace(/\/$/, '');
  async function request(path, payload) {
    const response = await fetch(base + path, {
      method: 'POST',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      headers: { apikey: config.publishableKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await response.json();
    if (!response.ok)
      throw new Error(
        data.code === 'P0001'
          ? data.message
          : 'Não foi possível acessar o orçamento. Tente novamente.',
      );
    return data;
  }
  return {
    async read(code) {
      return request('/rest/v1/rpc/obter_orcamento_publico', { p_codigo: code });
    },
    async approve(code) {
      return request('/rest/v1/rpc/aprovar_orcamento', { p_codigo: code });
    },
    async adjust(code, note) {
      return request('/rest/v1/rpc/pedir_ajuste', { p_codigo: code, p_nota: note });
    },
    async files(code) {
      return (await request('/functions/v1/orcamento-midia', { codigo: code })).arquivos ?? [];
    },
  };
}

export async function renderClientQuote(root, { api, code, demo = false, back = null }) {
  let removeViewer;
  async function paint() {
    removeViewer?.();
    removeViewer = null;
    root.innerHTML = '<p class="quote-card muted" role="status">Carregando orçamento…</p>';
    const q = publicCode.test(code) ? await api.read(code) : null;
    if (!root.isConnected) return;
    if (!q) {
      root.innerHTML =
        '<section class="quote-card"><h1>Orçamento indisponível</h1><p>Confirme o link com a Plano Z.</p></section>';
      return;
    }
    const terms = quoteTerms(q);
    const hasSignal = Number(q.sinal_centavos) > 0;
    const title = demo ? 'Prévia do cliente' : 'Seu orçamento';
    const canReply = q.status === 'enviado';
    const trackUrl =
      !demo && q.status === 'aprovado'
        ? new URL('./acompanhar.html?c=' + encodeURIComponent(code), location.href).href
        : '';
    root.innerHTML = `
      ${demo ? '<p class="notice">Demonstração · Dados fictícios</p>' : ''}
      <header class="quote-hero">
        <p class="code">VERSÃO ${escape(q.versao)} · ${displayDate(q.data_orcamento)}</p>
        <h1>${title}</h1><p>Olá, ${escape(q.cliente_nome)}.</p>
        <p class="quote-status">${escape(labels[q.status] || q.status)}</p>
      </header>
      <div class="quote-columns">
        <div class="quote-main">
          <section class="quote-card">
            <h2>Serviços</h2>${quoteTable(q.itens)}
            ${q.observacoes ? `<h3>Observações</h3><p class="preline">${escape(q.observacoes)}</p>` : ''}
          </section>
          <div data-media></div>
        </div>
        <div class="quote-side">
          <section class="quote-card quote-overview">
            <h2>Valor e prazo</h2>
            <dl><div><dt>Total</dt><dd class="quote-total">${brl(q.total_centavos)}</dd></div>
            ${
              hasSignal
                ? `<div><dt>Sinal</dt><dd>${brl(q.sinal_centavos)}</dd></div>
              <div><dt>Restante</dt><dd>${brl(q.total_centavos - q.sinal_centavos)}</dd></div>`
                : ''
            }
            <div><dt>Validade</dt><dd>${displayDate(terms.validityDay)}</dd></div>
            ${q.prazo_entrega ? `<div><dt>Previsão de entrega</dt><dd>${displayDate(q.prazo_entrega)}</dd></div>` : ''}
            </dl>
            <p>${escape(terms.prazoText)}</p>
            <p>${escape(terms.signalText)}</p>
            <p>Combine a forma de pagamento pelo WhatsApp com a Plano Z.</p>
          </section>
          <section class="quote-card quote-reply">
            <h2>${escape(labels[q.status] || 'Resposta')}</h2>
            <p>${escape(statusNotes[q.status] || '')}</p>
            ${
              canReply
                ? `<div class="actions">
              <button type="button" class="primary" data-approve>Aprovar orçamento</button>
              <button type="button" class="secondary" data-adjust>Pedir ajuste</button>
            </div>
            <form class="form" data-adjust-form hidden>
              <label>O que precisa mudar?<textarea name="nota" required maxlength="1500"></textarea></label>
              <button class="primary">Enviar pedido de ajuste</button>
            </form>`
                : ''
            }
            <p data-feedback role="status"></p>
            <div class="actions"><button class="secondary" type="button" data-pdf>Baixar PDF</button>
            ${trackUrl ? `<a class="primary" href="${escape(trackUrl)}">Acompanhar pedido</a>` : ''}
            ${back ? '<button type="button" class="secondary" data-back>Voltar ao pedido</button>' : ''}</div>
          </section>
        </div>
      </div>`;
    const feedback = root.querySelector('[data-feedback]');
    const pdf = root.querySelector('[data-pdf]');
    const media = root.querySelector('[data-media]');
    let mediaError;
    const mediaPromise =
      q.tem_midia && ['enviado', 'aprovado'].includes(q.status)
        ? api.files(code).catch(() => {
            mediaError = true;
            return [];
          })
        : Promise.resolve([]);
    mediaPromise.then((files) => {
      if (!media.isConnected) return;
      if (mediaError) {
        media.innerHTML =
          '<p class="quote-card muted">Imagens e modelo temporariamente indisponíveis.</p>';
        return;
      }
      const images = files.filter((file) => ['referencia', 'foto_fatiador'].includes(file.tipo));
      const model = files.find((file) => file.tipo === 'modelo_3d');
      if (images.length) {
        media.innerHTML = `<section class="quote-card"><h2>Referências e prévias</h2>
          <div class="quote-gallery">${images
            .map(
              (
                file,
              ) => `<figure><img src="${escape(file.url)}" alt="${escape(file.nome)}" loading="lazy">
          <figcaption>${file.tipo === 'referencia' ? 'Imagem de referência' : 'Prévia do fatiador'}</figcaption></figure>`,
            )
            .join('')}</div>
          <p class="muted">${referenceNote}</p></section>`;
      }
      if (model) {
        media.insertAdjacentHTML(
          'beforeend',
          '<section class="quote-card"><h2>Modelo 3D</h2><p>Arraste para girar e use o gesto de pinça ou a roda do mouse para ampliar.</p><button type="button" class="secondary" data-viewer>Carregar modelo 3D</button><p data-model-status role="status"></p><div class="viewer" data-canvas hidden></div></section>',
        );
        const button = media.querySelector('[data-viewer]');
        button.onclick = async () => {
          const target = media.querySelector('[data-canvas]');
          const status = media.querySelector('[data-model-status]');
          button.disabled = true;
          status.textContent = 'Carregando modelo…';
          try {
            const current = (await api.files(code)).find((file) => file.id === model.id);
            if (!current) throw new Error('Modelo indisponível.');
            const { showModel } = await import('./viewer.js');
            target.hidden = false;
            const dispose = await showModel(target, current);
            if (!target.isConnected) {
              dispose();
              return;
            }
            removeViewer = dispose;
            status.textContent = '';
            button.hidden = true;
          } catch {
            target.hidden = true;
            status.textContent = 'Não foi possível abrir o modelo neste dispositivo.';
          } finally {
            button.disabled = false;
          }
        };
      }
    });
    pdf.onclick = async () => {
      pdf.disabled = true;
      feedback.textContent = 'Gerando PDF…';
      try {
        const files = await mediaPromise;
        const refs = files.filter((file) => file.tipo === 'referencia').map((file) => file.url);
        await downloadPDF(q, { images: refs });
        feedback.textContent = 'Download iniciado.';
      } catch (error) {
        feedback.textContent = error.message;
      } finally {
        pdf.disabled = false;
      }
    };
    const backButton = root.querySelector('[data-back]');
    if (backButton)
      backButton.onclick = () => {
        removeViewer?.();
        back();
      };
    if (!canReply) return;
    const approve = root.querySelector('[data-approve]');
    const adjust = root.querySelector('[data-adjust]');
    const form = root.querySelector('[data-adjust-form]');
    async function send(action) {
      const controls = [approve, adjust, form.querySelector('button')];
      controls.forEach((control) => {
        control.disabled = true;
      });
      feedback.textContent = 'Enviando resposta…';
      try {
        await action();
        await paint();
      } catch (error) {
        feedback.textContent = error.message;
      } finally {
        controls.forEach((control) => {
          control.disabled = false;
        });
      }
    }
    approve.onclick = () => send(() => api.approve(code));
    adjust.onclick = () => {
      form.hidden = !form.hidden;
      if (!form.hidden) form.elements.nota.focus();
    };
    form.onsubmit = (event) => {
      event.preventDefault();
      const note = form.elements.nota.value.trim();
      if (!note) {
        feedback.textContent = 'Descreva o ajuste que você precisa.';
        return;
      }
      send(() => api.adjust(code, note));
    };
  }
  try {
    await paint();
  } catch (error) {
    root.innerHTML = `<p class="quote-card" role="status">${escape(error.message)}</p>`;
  }
  return () => removeViewer?.();
}
