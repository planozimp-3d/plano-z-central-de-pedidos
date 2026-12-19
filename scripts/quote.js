const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const date = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeZone: 'UTC' });
export const days = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });
export const brl = (cents) => currency.format(Number(cents) / 100);
export const labels = {
  rascunho: 'Rascunho',
  enviado: 'Aguardando resposta',
  aprovado: 'Aprovado',
  ajuste_solicitado: 'Ajuste solicitado',
  expirado: 'Expirado',
  cancelado: 'Cancelado',
};
export const escape = (str) =>
  String(str ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
export const displayDate = (value) => (value ? date.format(new Date(value + 'T00:00:00Z')) : '—');
export const moneyInput = (value) =>
  value == null ? '' : (Number(value) / 100).toFixed(2).replace('.', ',');
export const defaults = {
  percentual_sinal: 25,
  minimo_sinal_centavos: 10000,
  validade_dias: 3,
  prazo_padrao_dias: 7,
};
export const publicCode = /^[0-9a-f]{64}$/;
export const referenceNote =
  'Imagens ilustrativas. O resultado final pode apresentar pequenas variações de cor e acabamento.';

export function cents(value) {
  const parts = /^(\d+)(?:[,.](\d{1,2}))?$/.exec(String(value).trim());
  if (!parts) return null;
  const amount = Number(parts[1]) * 100 + Number((parts[2] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(amount) ? amount : null;
}
export function addCalendarDays(value, count) {
  const day = new Date(value + 'T00:00:00Z');
  if (Number.isNaN(day.valueOf())) return '';
  day.setUTCDate(day.getUTCDate() + Number(count));
  return day.toISOString().slice(0, 10);
}
export function signal(total, minimum, rate) {
  if (total < Number(minimum)) return 0;
  const basis = BigInt(Math.round(Number(rate) * 100));
  return Math.max(1, Number((BigInt(total) * basis + 5000n) / 10000n));
}
export function quoteTerms(q) {
  const hasSignal = Number(q.sinal_centavos) > 0;
  const prazo = Number(q.prazo_dias);
  const validityDay = addCalendarDays(q.data_orcamento, q.validade_dias);
  const prazoText = `Prazo de entrega: até ${prazo} ${prazo === 1 ? 'dia corrido' : 'dias corridos'} após a aprovação do orçamento${hasSignal ? ' e o pagamento do sinal' : ''}.`;
  const signalText = hasSignal
    ? `A produção de pedidos a partir de ${brl(q.minimo_sinal_centavos)} só começa após a aprovação do orçamento e o pagamento do sinal de ${new Intl.NumberFormat('pt-BR').format(q.percentual_sinal)}% do valor.`
    : 'A produção só começa após a aprovação do orçamento.';
  const validityText = `Validade: ${q.validade_dias} ${Number(q.validade_dias) === 1 ? 'dia corrido' : 'dias corridos'}, até ${displayDate(validityDay)}. Sem aprovação nesse prazo, o orçamento será cancelado e será necessário solicitar um novo orçamento.`;
  return { prazoText, signalText, validityText, validityDay };
}
export function publicLink(code) {
  return new URL(`./orcamento.html?c=${encodeURIComponent(code)}`, location.href).href;
}
export function whatsappLink(phone, message) {
  let digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 10 || digits.length === 11) digits = '55' + digits;
  if (digits.length < 10 || digits.length > 15 || !/^[1-9]/.test(digits)) return '';
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}
export function normalizedItems(rows, strict) {
  return rows.map((row) => {
    const tipo = String(row.tipo ?? '').trim();
    const descricao = String(row.descricao ?? '').trim();
    const quantidade = Number(row.quantidade);
    const unit = cents(row.valor);
    const valid =
      tipo.length > 0 &&
      tipo.length <= 70 &&
      descricao.length > 0 &&
      descricao.length <= 180 &&
      Number.isInteger(quantidade) &&
      quantidade >= 1 &&
      quantidade <= 99999 &&
      unit !== null;
    if (!valid && strict)
      throw new Error('Confira o tipo, a descrição, a quantidade e o valor de cada serviço.');
    return {
      tipo,
      descricao,
      quantidade: Number.isInteger(quantidade) && quantidade > 0 ? quantidade : 0,
      valor_unitario_centavos: unit ?? 0,
    };
  });
}
export function quoteTotal(items) {
  const total = items.reduce(
    (sum, item) => sum + item.quantidade * item.valor_unitario_centavos,
    0,
  );
  if (!Number.isSafeInteger(total) || total < 0)
    throw new Error('O valor total ultrapassa o limite.');
  return total;
}
export function quoteTable(items) {
  return `<div class="quote-table-wrap"><table class="quote-table"><thead><tr><th>Serviço</th><th>Qtd.</th><th>Unitário</th><th>Subtotal</th></tr></thead><tbody>${items
    .map(
      (item) => `
    <tr><td><strong>${escape(item.tipo || 'Serviço')}</strong><span>${escape(item.descricao || '—')}</span></td>
    <td>${escape(item.quantidade)}</td><td>${brl(item.valor_unitario_centavos)}</td>
    <td>${brl(item.quantidade * item.valor_unitario_centavos)}</td></tr>`,
    )
    .join('')}</tbody></table></div>`;
}
