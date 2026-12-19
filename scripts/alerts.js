import { addCalendarDays, brl, days, whatsappLink } from './quote.js';

export const alertDefaults = { alerta_sinal_dias: 2, alerta_entrega_dias: 2 };
const dayMs = 86400000;

export function orderAlerts(order, config = alertDefaults, now = new Date()) {
  const alerts = [];
  const add = (key, label, priority = 'normal') => alerts.push({ key, label, priority });
  const today = days.format(now);
  const { alerta_sinal_dias: signalDays, alerta_entrega_dias: deliveryDays } = {
    ...alertDefaults,
    ...config,
  };

  if (order.retomar_em && order.retomar_em <= today && order.etapa !== 'finalizado') {
    add('retorno', 'Retorno pendente', 'urgent');
  }
  if (order.etapa === 'aguardando_aprovacao') {
    const hoursLeft = (Date.parse(order.orcamento_valido_ate) - now.valueOf()) / 3600000;
    if (hoursLeft <= 0) add('expirado', 'Orçamento vencido', 'urgent');
    else if (hoursLeft <= 24) add('validade', 'Orçamento vence em até 24 h', 'urgent');
    else if (!order.retomar_em || order.retomar_em <= today)
      add('resposta', 'Orçamento sem resposta');
  }
  if (order.etapa === 'cancelado' && order.orcamento_status === 'expirado') {
    add('expirado', 'Orçamento vencido', 'urgent');
  }
  if (order.etapa === 'orcamento' && order.ajuste_solicitado_em) add('ajuste', 'Ajuste solicitado');
  if (order.etapa === 'aprovado' && order.sinal_centavos > 0 && !order.sinal_confirmado) {
    const waited = (now.valueOf() - Date.parse(order.aprovado_em)) / dayMs;
    if (waited >= signalDays)
      add('sinal', 'Sinal pendente há ' + Math.floor(waited) + ' dias', 'urgent');
    else add('sinal', 'Sinal pendente');
  }
  if (
    !['finalizado', 'cancelado'].includes(order.etapa) &&
    order.prazo_entrega &&
    !order.entregue_em
  ) {
    if (order.prazo_entrega < today) add('prazo', 'Entrega atrasada', 'urgent');
    else if (order.prazo_entrega === today) add('prazo', 'Entrega vence hoje', 'urgent');
    else if (order.prazo_entrega <= addCalendarDays(today, deliveryDays))
      add('prazo', 'Entrega próxima');
  }
  if (order.etapa === 'aguardando_entrega') {
    if (!order.tem_foto_final) add('foto', 'Foto final pendente');
    if (!order.quitacao_confirmada) add('quitacao', 'Pagamento final pendente');
    if (!order.entregue_em) add('entrega', 'Entrega ou retirada pendente');
  }
  if (order.etapa === 'finalizado') {
    if (!order.tem_foto_final) add('foto', 'Foto final pendente', 'urgent');
    if (!order.postado_em) add('postagem', 'Postagem pendente');
  }
  return alerts;
}

export function orderMessage(order, client, kind) {
  if (!client?.telefone) return '';
  const hello = 'Olá, ' + client.nome + '!';
  if (
    kind === 'sinal' &&
    order.etapa === 'aprovado' &&
    order.sinal_centavos > 0 &&
    !order.sinal_confirmado
  ) {
    return whatsappLink(
      client.telefone,
      hello +
        ' Seu orçamento foi aprovado. Podemos combinar o pagamento do sinal de ' +
        brl(order.sinal_centavos) +
        ' do pedido ' +
        order.numero +
        ' para liberar a produção?',
    );
  }
  if (
    kind === 'pronto' &&
    order.etapa === 'aguardando_entrega' &&
    order.pronto_em &&
    !order.entregue_em
  ) {
    return whatsappLink(
      client.telefone,
      hello +
        ' Seu pedido ' +
        order.numero +
        ' da Plano Z está pronto! Podemos combinar por aqui a entrega ou retirada?',
    );
  }
  return '';
}
