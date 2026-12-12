begin;

alter table public.configuracoes
  add column alerta_sinal_dias integer not null default 2 check (alerta_sinal_dias between 1 and 30),
  add column alerta_entrega_dias integer not null default 2 check (alerta_entrega_dias between 0 and 30);

alter table public.pedidos add column postado_em timestamptz;

create or replace function public.mover_pedido(p_id uuid, p_para public.etapa_pedido, p_motivo text default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare pedido public.pedidos;
begin
  perform plano_z_private.exigir('atendimento', 'producao');
  select * into strict pedido from public.pedidos where id = p_id for update;
  if pedido.etapa = p_para then return; end if;

  if p_para = 'orcamento' and pedido.etapa = 'pendente' then
    perform plano_z_private.exigir('atendimento');
    if pedido.referencia_url = '' and not exists (
      select 1 from public.arquivos where pedido_id = p_id and tipo = 'referencia'
    ) then raise exception 'Anexe uma referência ou informe o link do modelo.'; end if;
  elsif p_para = 'producao' and pedido.etapa = 'aprovado' then
    perform plano_z_private.exigir('atendimento');
    if pedido.aprovado_em is null or pedido.total_centavos is null or pedido.sinal_centavos is null or pedido.prazo_dias is null then
      raise exception 'O pedido precisa de um orçamento aprovado.';
    end if;
    if pedido.sinal_centavos > 0 and not exists (
      select 1 from public.pagamentos where pedido_id = p_id and tipo = 'sinal' and valor_centavos = pedido.sinal_centavos
    ) then raise exception 'Confirme o recebimento do sinal antes de liberar a produção.'; end if;
  elsif p_para = 'aguardando_entrega' and pedido.etapa = 'producao' then
    perform plano_z_private.exigir('producao');
  elsif p_para = 'finalizado' and pedido.etapa = 'aguardando_entrega' then
    perform plano_z_private.exigir('atendimento');
    if pedido.entregue_em is null or not exists (
      select 1 from public.pagamentos where pedido_id = p_id and tipo = 'final' and valor_centavos = pedido.total_centavos - pedido.sinal_centavos
    ) or not exists (
      select 1 from public.arquivos where pedido_id = p_id and tipo = 'foto_final'
    ) then raise exception 'Registre a entrega, a quitação e a foto final antes de finalizar.'; end if;
  elsif p_para = 'cancelado' and pedido.etapa not in ('finalizado', 'cancelado') then
    perform plano_z_private.exigir('atendimento');
    if coalesce(char_length(btrim(p_motivo)), 0) not between 1 and 500 then
      raise exception 'Informe o motivo do cancelamento.';
    end if;
  else
    raise exception 'Esta etapa depende da ação prevista no fluxo do pedido.';
  end if;

  update public.pedidos
  set etapa = p_para, atualizado_em = now(),
      pronto_em = case when p_para = 'aguardando_entrega' then now() else pronto_em end,
      prazo_entrega = case when p_para = 'producao' then
        coalesce(prazo_entrega, (aprovado_em at time zone 'America/Sao_Paulo')::date + prazo_dias)
        else prazo_entrega end
  where id = p_id;
  perform plano_z_private.evento(p_id, pedido.etapa, p_para, 'Etapa alterada', p_motivo);
end;
$$;

create function public.marcar_postagem(p_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare pedido public.pedidos;
begin
  perform plano_z_private.exigir('conteudo');
  select * into strict pedido from public.pedidos where id = p_id for update;
  if pedido.etapa <> 'finalizado' or not exists (
    select 1 from public.arquivos where pedido_id = p_id and tipo = 'foto_final'
  ) then raise exception 'Confirme a postagem em um pedido finalizado que tenha foto final.'; end if;
  if pedido.postado_em is not null then return; end if;
  update public.pedidos set postado_em = now(), atualizado_em = now() where id = p_id;
  perform plano_z_private.evento(p_id, pedido.etapa, pedido.etapa, 'Postagem registrada');
end;
$$;
revoke all on function public.marcar_postagem(uuid) from public, anon, authenticated;
grant execute on function public.marcar_postagem(uuid) to authenticated;

create view public.progresso_pedidos with (security_invoker = true) as
select p.*, o.valido_ate as orcamento_valido_ate, o.publicado_em as orcamento_publicado_em,
  o.status as orcamento_status,
  exists (select 1 from public.pagamentos x where x.pedido_id = p.id and x.tipo = 'sinal'
    and x.valor_centavos = p.sinal_centavos) as sinal_confirmado,
  exists (select 1 from public.pagamentos x where x.pedido_id = p.id and x.tipo = 'final'
    and x.valor_centavos = p.total_centavos - p.sinal_centavos) as quitacao_confirmada,
  exists (select 1 from public.arquivos a where a.pedido_id = p.id and a.tipo = 'foto_final') as tem_foto_final
from public.pedidos p
left join lateral (
  select q.valido_ate, q.publicado_em, q.status from public.orcamentos q
  where q.pedido_id = p.id order by q.versao desc limit 1
) o on true;

revoke all on public.progresso_pedidos from public, anon, authenticated;
grant select on public.progresso_pedidos to authenticated;

create function public.exportar_pedidos(p_ate timestamptz, p_depois uuid default null)
returns table (id uuid, numero text, cliente text, produto text, etapa text, total_centavos bigint,
  sinal_centavos bigint, sinal_confirmado boolean, quitacao_confirmada boolean, prazo_entrega date,
  criado_em timestamptz, aprovado_em timestamptz, pronto_em timestamptz, entregue_em timestamptz,
  postado_em timestamptz, pasta_drive_id text)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.numero, c.nome, p.titulo, p.etapa::text, p.total_centavos,
    p.sinal_centavos, p.sinal_confirmado, p.quitacao_confirmada, p.prazo_entrega,
    p.criado_em, p.aprovado_em, p.pronto_em, p.entregue_em, p.postado_em, p.pasta_drive_id
  from public.progresso_pedidos p join public.clientes c on c.id = p.cliente_id
  where p.criado_em <= p_ate and (p_depois is null or p.id > p_depois)
  order by p.id limit 500
$$;
revoke all on function public.exportar_pedidos(timestamptz,uuid) from public, anon, authenticated, service_role;
grant execute on function public.exportar_pedidos(timestamptz,uuid) to service_role;

create or replace function public.autorizar_drive(p_id uuid, p_acao text, p_tipo text default null)
returns table (pasta_nome text, pasta_drive_id text)
language plpgsql security definer set search_path = ''
as $$
declare etapa_atual public.etapa_pedido;
begin
  if p_acao = 'pasta' then
    perform plano_z_private.exigir('atendimento');
  elsif p_acao = 'anexar' then
    case p_tipo
      when 'referencia' then perform plano_z_private.exigir('atendimento');
      when 'foto_fatiador' then perform plano_z_private.exigir('producao');
      when 'foto_final' then perform plano_z_private.exigir('producao');
      when 'modelo_3d' then perform plano_z_private.exigir('producao');
      when 'comprovante_sinal' then perform plano_z_private.exigir('atendimento');
      when 'comprovante_final' then perform plano_z_private.exigir('atendimento');
      when 'pdf_orcamento' then perform plano_z_private.exigir('atendimento');
      else raise exception 'Tipo de anexo indisponível.';
    end case;
  else
    raise exception 'Ação de arquivo inválida.';
  end if;
  select etapa into strict etapa_atual from public.pedidos where id = p_id;
  if p_acao = 'anexar' and not (
    (p_tipo = 'referencia' and etapa_atual in ('pendente', 'orcamento')) or
    (p_tipo in ('foto_fatiador', 'modelo_3d') and etapa_atual = 'orcamento') or
    (p_tipo = 'foto_final' and (etapa_atual in ('producao', 'aguardando_entrega') or
      (etapa_atual = 'finalizado' and not exists (
        select 1 from public.arquivos where pedido_id = p_id and tipo = 'foto_final'
      )))) or
    (p_tipo = 'comprovante_sinal' and etapa_atual = 'aprovado') or
    (p_tipo = 'comprovante_final' and etapa_atual = 'aguardando_entrega') or
    (p_tipo = 'pdf_orcamento' and exists (
      select 1 from public.orcamentos where pedido_id = p_id and status <> 'rascunho'
    ))
  ) then raise exception 'Esse anexo não está disponível nesta etapa.'; end if;
  if p_acao = 'anexar' and p_tipo = 'referencia' and
    (select count(*) from public.arquivos where pedido_id = p_id and tipo = 'referencia') >= 4
  then raise exception 'Cada pedido aceita até quatro imagens de referência.'; end if;
  return query select p.pasta_nome, p.pasta_drive_id from public.pedidos p where p.id = p_id;
end;
$$;

commit;
