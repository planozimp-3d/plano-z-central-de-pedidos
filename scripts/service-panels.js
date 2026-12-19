import { days, displayDate, escape, moneyInput } from './quote.js';

export const retomarLabel = 'Retomar hoje';
export const dueForContact = (order, today = days.format(new Date())) =>
  order.etapa !== 'finalizado' && Boolean(order.retomar_em && order.retomar_em <= today);

export function returnForm(order) {
  return `<section class="card-section"><h3>Próximo contato</h3>
    ${order.retomar_em ? `<p>Retorno em <strong>${displayDate(order.retomar_em)}</strong>.</p>` : ''}
    <form class="form" id="return-form">
      <label>Data do próximo contato<input type="date" name="p_data" required min="2000-01-01" max="2100-12-31" value="${escape(order.retomar_em || '')}"></label>
      <label>Observação<textarea name="p_nota" maxlength="500">${escape(order.retomar_nota)}</textarea></label>
      <div class="actions"><button class="secondary">Salvar retorno</button>
        ${order.retomar_em ? '<button class="secondary" type="button" id="finish-return">Concluir retorno</button>' : ''}
      </div>
    </form></section>`;
}

export function whatsappApprovalForm(detail) {
  const order = detail.pedido;
  const quote = detail.orcamentos[0];
  const legacy = !quote && Boolean(detail.origemClickup);
  if (
    !(legacy && order.etapa === 'aguardando_aprovacao') &&
    !(quote?.status === 'enviado' && order.etapa === 'aguardando_aprovacao') &&
    !(quote?.status === 'expirado' && order.etapa === 'cancelado')
  )
    return '';
  const today = days.format(new Date());
  return `<section class="card-section"><details><summary>Registrar aprovação pelo WhatsApp</summary>
    <form class="form" id="whatsapp-approval-form">
      <label>Data da aprovação<input type="date" name="p_data" value="${today}" max="${today}" required></label>
      ${
        legacy
          ? `<label>Total aprovado (R$)<input name="total" inputmode="decimal" value="${moneyInput(order.total_centavos)}" required></label>
        <label>Prazo de entrega (dias)<input type="number" name="p_prazo" value="${escape(order.prazo_dias ?? '')}" min="1" max="3650" required></label>`
          : ''
      }
      <label>Evidência da aprovação<textarea name="p_evidencia" maxlength="1000" required placeholder="Trecho da confirmação ou link para o registro interno"></textarea></label>
      <p class="muted">O registro vai para o histórico. O sinal, quando exigido, é conferido na etapa Aprovado.</p>
      <div class="actions"><button class="primary">Registrar aprovação</button></div>
    </form></details></section>`;
}

export function publicationForm(value) {
  return `<form class="form" id="publication-form">
    <label>Link da publicação no Instagram<input type="url" name="p_link" maxlength="900" required
      placeholder="https://www.instagram.com/p/..." value="${escape(value)}"></label>
    <div class="actions"><button class="primary">${value ? 'Atualizar link' : 'Registrar postagem'}</button></div>
  </form>`;
}
