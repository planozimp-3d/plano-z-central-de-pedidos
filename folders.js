export const folders = {
  geral: 'Visão geral',
  minhas: 'Minhas tarefas',
  compartilhadas: 'Compartilhadas',
  atendimento: 'Atendimento',
  producao: 'Produção',
  conteudo: 'Conteúdo',
};

// The demo uses fictitious orders. Live assignments are returned by the database.
export function demoOwners(order) {
  switch (order.etapa) {
    case 'orcamento':
    case 'aprovado':
      return ['atendimento', 'producao'];
    case 'aguardando_entrega':
      return order.tem_foto_final ? ['atendimento'] : ['atendimento', 'producao'];
    case 'producao':
      return ['producao'];
    case 'pendente':
    case 'aguardando_aprovacao':
      return ['atendimento'];
    case 'finalizado':
      if (!order.tem_foto_final) return ['producao'];
      return order.postado_em ? [] : ['conteudo'];
    default:
      return [];
  }
}

export function inFolder(order, filter, role, owners) {
  if (filter === 'geral') return true;
  if (filter === 'minhas') return owners.includes(role === 'administracao' ? 'atendimento' : role);
  if (filter === 'compartilhadas') return owners.length > 1;
  return owners.includes(filter);
}
