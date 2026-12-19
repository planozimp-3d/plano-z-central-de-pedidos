import { displayDate, escape, publicCode } from './quote.js';

export function publicPortalAPI(config) {
  if (!config.supabaseUrl || !config.publishableKey)
    throw new Error('A Central ainda precisa ser configurada.');
  async function call(name, params) {
    const base = config.supabaseUrl.replace(/\/$/, '');
    const response = await fetch(base + '/rest/v1/rpc/' + name, {
      method: 'POST',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      headers: { apikey: config.publishableKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const data = await response.json();
    if (!response.ok)
      throw new Error(
        data.code === 'P0001'
          ? data.message
          : 'Não foi possível concluir. Confira os dados e tente novamente.',
      );
    return data;
  }
  return {
    state: (code) => call('estado_convite_pedido', { p_codigo: code }),
    submit: (code, values) => call('enviar_solicitacao_pedido', { p_codigo: code, ...values }),
    track: (code) => call('acompanhar_pedido', { p_codigo: code }),
  };
}

const intakeMessages = {
  recebido:
    'Solicitação recebida. A Plano Z vai conferir os detalhes e continuar pelo WhatsApp informado.',
  expirado: 'Este convite venceu. Peça um novo link à Plano Z pelo WhatsApp.',
  indisponivel: 'Solicitação indisponível. Confirme o link com a Plano Z.',
};
const exit = (onReturn) =>
  onReturn
    ? '<div><button class="secondary" type="button" data-return>Voltar às solicitações</button></div>'
    : '';

export async function renderIntake(root, { code, api, demo = false, onReturn }) {
  const returnHandler = () => {
    const button = root.querySelector('[data-return]');
    if (button) button.onclick = onReturn;
  };
  function ending(status) {
    root.innerHTML = `<section class="quote-card"><h1>Solicitação de pedido</h1>
      <p>${escape(intakeMessages[status] || intakeMessages.indisponivel)}</p>${exit(onReturn)}</section>`;
    returnHandler();
  }
  root.innerHTML = '<p class="notice" role="status">Verificando convite…</p>';
  try {
    const status = publicCode.test(code) ? await api.state(code) : null;
    if (status !== 'aberto') {
      ending(status);
      return;
    }
    root.innerHTML = `<header class="quote-hero"><h1>Solicite seu pedido</h1><p>Conte o que você quer imprimir. O atendimento continua pelo WhatsApp.</p></header>
      <section class="quote-card">${demo ? '<p class="notice">Demonstração · Use dados fictícios</p>' : ''}
      <form class="form" data-intake-form>
        <label>Seu nome<input required name="p_nome" maxlength="100" autocomplete="name"></label>
        <label>Seu WhatsApp<input required name="p_telefone" type="tel" maxlength="30" autocomplete="tel"></label>
        <label>O que você quer imprimir?<input required name="p_titulo" maxlength="180"></label>
        <label>Detalhes<textarea required name="p_descricao" maxlength="1500"></textarea></label>
        <div class="split"><label>Tamanho<input name="p_tamanho" maxlength="100"></label><label>Cor<input name="p_cor" maxlength="100"></label></div>
        <label>Link de referência<input name="p_referencia" maxlength="1500" type="url"></label>
        <p data-intake-feedback role="status"></p>
        <div class="actions"><button class="primary">Enviar solicitação</button>${exit(onReturn)}</div>
      </form></section>`;
    returnHandler();
    const form = root.querySelector('form');
    const button = form.querySelector('.primary');
    const feedback = form.querySelector('[data-intake-feedback]');
    form.onsubmit = async (event) => {
      event.preventDefault();
      const values = Object.fromEntries(
        [...new FormData(form)].map(([key, value]) => [key, value.trim()]),
      );
      const digits = values.p_telefone.replace(/\D/g, '');
      if (
        digits.length < 10 ||
        digits.length > 15 ||
        !values.p_nome ||
        !values.p_titulo ||
        !values.p_descricao
      ) {
        feedback.textContent = 'Confira seu nome, WhatsApp e os dados do pedido.';
        return;
      }
      button.disabled = true;
      feedback.textContent = 'Enviando solicitação…';
      try {
        ending(await api.submit(code, values));
      } catch (error) {
        feedback.textContent = error.message;
        button.disabled = false;
      }
    };
  } catch (error) {
    root.textContent = error.message;
  }
}

const trackingState = {
  sinal: [
    'Orçamento aprovado',
    'O atendimento aguarda a confirmação do sinal combinado pelo WhatsApp.',
  ],
  aprovado: ['Orçamento aprovado', 'A Plano Z está organizando a liberação do seu pedido.'],
  producao: ['Em produção', 'Sua peça está na fila de impressão ou em produção.'],
  pronto: ['Peça pronta', 'A Plano Z vai combinar a entrega ou retirada pelo WhatsApp.'],
  entregue: ['Entregue', 'A entrega ou retirada foi registrada pela Plano Z.'],
  cancelado: ['Cancelado', 'Fale com a Plano Z pelo WhatsApp se precisar de ajuda com o pedido.'],
};
export async function renderTracking(root, { api, code }) {
  root.innerHTML = '<p class="notice" role="status">Consultando pedido…</p>';
  try {
    const p = publicCode.test(code) ? await api.track(code) : null;
    if (!p) {
      root.innerHTML =
        '<section class="quote-card"><h1>Pedido indisponível</h1><p>Confirme o link com a Plano Z.</p></section>';
      return;
    }
    const [status, note] = trackingState[p.estado] || trackingState.aprovado;
    root.innerHTML = `<header class="quote-hero"><p class="code">${escape(p.numero)}</p><h1>Acompanhe seu pedido</h1></header>
      <section class="quote-card"><h2>${escape(p.produto)}</h2><p class="quote-status">${status}</p><p>${note}</p>
      ${p.prazo_entrega ? `<p>Previsão de entrega <strong>${displayDate(p.prazo_entrega)}</strong>.</p>` : ''}</section>`;
  } catch (error) {
    root.textContent = error.message;
  }
}
