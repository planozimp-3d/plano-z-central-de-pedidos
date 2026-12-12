begin;

alter table public.configuracoes
  add column filamento_kg_centavos bigint check (filamento_kg_centavos between 0 and 1000000000),
  add column maquina_hora_centavos bigint check (maquina_hora_centavos between 0 and 1000000000),
  add column margem_percentual numeric(5,2) check (margem_percentual >= 0 and margem_percentual < 100);

alter table public.pedidos
  add column custo_previsto_centavos bigint check (custo_previsto_centavos between 0 and 9007199254740991),
  add column custo_real_centavos bigint check (custo_real_centavos between 0 and 9007199254740991),
  add column preco_sugerido_centavos bigint check (preco_sugerido_centavos between 0 and 9007199254740991);

-- As colunas da tabela são acrescentadas ao final da visão sem alterar as já consumidas.
create or replace view public.progresso_pedidos with (security_invoker = true) as
select p.id,p.numero,p.cliente_id,p.titulo,p.descricao,p.tamanho,p.cor,p.referencia_url,p.etapa,p.pasta_nome,
  p.pasta_drive_id,p.valor_fatiador_centavos,p.tempo_fatiador_minutos,p.total_centavos,p.sinal_centavos,p.prazo_dias,
  p.aprovado_em,p.prazo_entrega,p.imprimindo_em,p.pronto_em,p.entregue_em,p.criado_em,p.atualizado_em,p.ajuste_solicitado_em,
  p.postado_em,o.valido_ate as orcamento_valido_ate,o.publicado_em as orcamento_publicado_em,o.status as orcamento_status,
  exists (select 1 from public.pagamentos x where x.pedido_id=p.id and x.tipo='sinal' and x.valor_centavos=p.sinal_centavos) as sinal_confirmado,
  exists (select 1 from public.pagamentos x where x.pedido_id=p.id and x.tipo='final'
    and x.valor_centavos=p.total_centavos-p.sinal_centavos) as quitacao_confirmada,
  exists (select 1 from public.arquivos a where a.pedido_id=p.id and a.tipo='foto_final') as tem_foto_final,
  p.custo_previsto_centavos,p.custo_real_centavos,p.preco_sugerido_centavos
from public.pedidos p
left join lateral (
  select q.valido_ate,q.publicado_em,q.status from public.orcamentos q where q.pedido_id=p.id order by q.versao desc limit 1
) o on true;

create table public.modelos_reuso (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (char_length(btrim(nome)) between 1 and 140),
  link text not null check (char_length(link) <= 1500 and link ~* '^https?://[^[:space:]]+$'),
  notas text not null default '' check (char_length(notas) <= 600),
  ativo boolean not null default true
);

create table public.solicitacoes_pedido (
  id uuid primary key default gen_random_uuid(),
  codigo text not null unique,
  valido_ate timestamptz not null,
  criado_em timestamptz not null default now(),
  recebido_em timestamptz,
  nome text check (char_length(nome) <= 100),
  telefone text check (char_length(telefone) <= 30),
  titulo text check (char_length(titulo) <= 180),
  descricao text check (char_length(descricao) <= 1500),
  tamanho text check (char_length(tamanho) <= 100),
  cor text check (char_length(cor) <= 100),
  referencia text check (referencia = '' or (char_length(referencia) <= 1500 and referencia ~* '^https?://[^[:space:]]+$')),
  pedido_id uuid references public.pedidos(id),
  arquivado boolean not null default false
);

create table public.arquivo_clickup (
  tarefa_id text primary key check (char_length(tarefa_id) between 1 and 120),
  titulo text not null check (char_length(titulo) between 1 and 180),
  status_anterior text not null check (char_length(status_anterior) <= 120),
  descricao text not null check (char_length(descricao) <= 1500),
  link text not null check (link = '' or (char_length(link) <= 1500 and link ~* '^https?://[^[:space:]]+$')),
  importado_em timestamptz not null default now()
);

alter table public.modelos_reuso enable row level security;
alter table public.solicitacoes_pedido enable row level security;
alter table public.arquivo_clickup enable row level security;
revoke all on public.modelos_reuso,public.solicitacoes_pedido,public.arquivo_clickup from public,anon,authenticated;
grant select on public.modelos_reuso,public.solicitacoes_pedido,public.arquivo_clickup to authenticated;
create policy membros_leem_modelos on public.modelos_reuso for select to authenticated
  using ((select plano_z_private.papel()) is not null);
create policy atendimento_le_solicitacoes on public.solicitacoes_pedido for select to authenticated
  using ((select plano_z_private.papel()) in ('atendimento','administracao'));
create policy membros_leem_clickup on public.arquivo_clickup for select to authenticated
  using ((select plano_z_private.papel()) is not null);

create function public.configurar_preco(p_filamento bigint,p_maquina bigint,p_margem numeric) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform plano_z_private.exigir(variadic array[]::text[]);
  if p_margem is not null and (p_margem < 0 or p_margem >= 100 or p_margem <> round(p_margem,2))
    then raise exception using message = 'A margem precisa ficar entre 0% e 99,99%.'; end if;
  update public.configuracoes set filamento_kg_centavos=p_filamento,maquina_hora_centavos=p_maquina,margem_percentual=p_margem where id;
end;
$$;

create function public.salvar_custos(p_id uuid,p_previsto bigint,p_real bigint,p_sugerido bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare fase public.etapa_pedido;
begin
  perform plano_z_private.exigir('producao');
  update public.pedidos set custo_previsto_centavos=p_previsto,custo_real_centavos=p_real,preco_sugerido_centavos=p_sugerido,atualizado_em=now()
  where id=p_id and etapa in ('orcamento','aprovado','producao','aguardando_entrega','finalizado') returning etapa into fase;
  if not found then raise exception 'O custo não pode ser registrado nesta etapa.'; end if;
  perform plano_z_private.evento(p_id,fase,fase,'Custos do pedido atualizados');
end;
$$;

create function public.salvar_modelo(p_id uuid,p_nome text,p_link text,p_notas text,p_ativo boolean)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare resultado uuid;
begin
  perform plano_z_private.exigir('producao','atendimento');
  if p_id is null then
    insert into public.modelos_reuso(nome,link,notas,ativo)
    values (btrim(p_nome),btrim(p_link),coalesce(btrim(p_notas),''),p_ativo) returning id into resultado;
  else
    update public.modelos_reuso set nome=btrim(p_nome),link=btrim(p_link),notas=coalesce(btrim(p_notas),''),ativo=p_ativo
      where id=p_id returning id into resultado;
    if not found then raise exception 'Modelo não encontrado.'; end if;
  end if;
  return resultado;
end;
$$;

create function public.novo_convite_pedido() returns text
language plpgsql security definer set search_path = ''
as $$
declare token text := replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','');
begin
  perform plano_z_private.exigir('atendimento');
  insert into public.solicitacoes_pedido(codigo,valido_ate) values (token,now()+interval '7 days');
  return token;
end;
$$;

create function public.estado_convite_pedido(p_codigo text) returns text
language sql stable security definer set search_path = ''
as $$
  select case when arquivado then 'indisponivel' when recebido_em is not null then 'recebido'
    when valido_ate <= now() then 'expirado' else 'aberto' end
  from public.solicitacoes_pedido where p_codigo ~ '^[0-9a-f]{64}$' and codigo=p_codigo
$$;

create function public.enviar_solicitacao_pedido(
  p_codigo text,p_nome text,p_telefone text,p_titulo text,p_descricao text,p_tamanho text,p_cor text,p_referencia text
) returns text
language plpgsql security definer set search_path = ''
as $$
declare solicitacao public.solicitacoes_pedido;
begin
  if coalesce(p_codigo,'') !~ '^[0-9a-f]{64}$' then return 'indisponivel'; end if;
  select * into solicitacao from public.solicitacoes_pedido where codigo=p_codigo for update;
  if not found or solicitacao.arquivado then return 'indisponivel'; end if;
  if solicitacao.recebido_em is not null then return 'recebido'; end if;
  if solicitacao.valido_ate <= clock_timestamp() then return 'expirado'; end if;
  if coalesce(char_length(btrim(p_nome)),0) not between 1 and 100
    or coalesce(char_length(regexp_replace(p_telefone,'[^0-9]','','g')),0) not between 10 and 15
    or coalesce(char_length(p_telefone),0) > 30
    or coalesce(char_length(btrim(p_titulo)),0) not between 1 and 180
    or coalesce(char_length(btrim(p_descricao)),0) not between 1 and 1500
  then raise exception 'Confira seu nome, WhatsApp e os dados do pedido.'; end if;
  update public.solicitacoes_pedido set nome=btrim(p_nome),telefone=btrim(p_telefone),titulo=btrim(p_titulo),
   descricao=btrim(p_descricao),tamanho=coalesce(btrim(p_tamanho),''),cor=coalesce(btrim(p_cor),''),
   referencia=coalesce(btrim(p_referencia),''),recebido_em=now() where id=solicitacao.id;
  return 'recebido';
end;
$$;

create function public.tratar_solicitacao(p_id uuid,p_cliente uuid,p_arquivar boolean) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  solicitacao public.solicitacoes_pedido;
  cliente uuid := p_cliente;
  pedido uuid;
begin
  perform plano_z_private.exigir('atendimento');
  select * into strict solicitacao from public.solicitacoes_pedido where id=p_id for update;
  if solicitacao.pedido_id is not null then return solicitacao.pedido_id; end if;
  if p_arquivar then
    update public.solicitacoes_pedido set arquivado=true where id=p_id;
    return null;
  end if;
  if solicitacao.arquivado or solicitacao.recebido_em is null then raise exception 'A solicitação ainda não foi recebida ou foi arquivada.'; end if;
  if cliente is null then
    cliente := public.salvar_cliente(null,solicitacao.nome,solicitacao.telefone,'','');
  end if;
  pedido := public.criar_pedido(cliente,solicitacao.titulo,solicitacao.descricao,solicitacao.tamanho,solicitacao.cor,solicitacao.referencia);
  update public.solicitacoes_pedido set pedido_id=pedido where id=p_id;
  perform plano_z_private.evento(pedido,'pendente','pendente','Solicitação do cliente convertida em pedido');
  return pedido;
end;
$$;

create function public.acompanhar_pedido(p_codigo text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('numero',p.numero,'produto',p.titulo,'aprovado_em',p.aprovado_em,
    'prazo_entrega',case when p.etapa<>'cancelado' then p.prazo_entrega else null end,
    'estado',case
      when p.etapa='cancelado' then 'cancelado' when p.entregue_em is not null or p.etapa='finalizado' then 'entregue'
      when p.etapa='aguardando_entrega' then 'pronto' when p.etapa='producao' then 'producao'
      when p.etapa='aprovado' and p.sinal_centavos>0 and not p.sinal_confirmado then 'sinal'
      else 'aprovado' end)
  from public.orcamentos o join public.progresso_pedidos p on p.id=o.pedido_id
  where p_codigo ~ '^[0-9a-f]{64}$' and o.codigo_publico=p_codigo and o.status='aprovado'
$$;

create function public.importar_arquivo_clickup(p_linhas jsonb) returns integer
language plpgsql security definer set search_path = ''
as $$
declare qtd integer;
begin
  perform plano_z_private.exigir('atendimento');
  if jsonb_typeof(p_linhas) is distinct from 'array' then raise exception 'Selecione um CSV válido.'; end if;
  if jsonb_array_length(p_linhas) not between 1 and 200 then raise exception 'Importe de 1 a 200 tarefas por lote.'; end if;
  insert into public.arquivo_clickup(tarefa_id,titulo,status_anterior,descricao,link)
  select btrim(x.tarefa_id),btrim(x.titulo),coalesce(btrim(x.status_anterior),''),coalesce(btrim(x.descricao),''),coalesce(btrim(x.link),'')
  from jsonb_to_recordset(p_linhas) as x(tarefa_id text,titulo text,status_anterior text,descricao text,link text)
  on conflict (tarefa_id) do nothing;
  get diagnostics qtd = row_count;
  return qtd;
end;
$$;

revoke all on function public.configurar_preco(bigint,bigint,numeric),public.salvar_custos(uuid,bigint,bigint,bigint),
  public.salvar_modelo(uuid,text,text,text,boolean),public.novo_convite_pedido(),public.estado_convite_pedido(text),
  public.enviar_solicitacao_pedido(text,text,text,text,text,text,text,text),public.tratar_solicitacao(uuid,uuid,boolean),
  public.acompanhar_pedido(text),public.importar_arquivo_clickup(jsonb) from public,anon,authenticated;
grant execute on function public.configurar_preco(bigint,bigint,numeric),public.salvar_custos(uuid,bigint,bigint,bigint),
  public.salvar_modelo(uuid,text,text,text,boolean),public.novo_convite_pedido(),
  public.tratar_solicitacao(uuid,uuid,boolean),public.importar_arquivo_clickup(jsonb) to authenticated;
grant execute on function public.estado_convite_pedido(text),public.enviar_solicitacao_pedido(text,text,text,text,text,text,text,text),
  public.acompanhar_pedido(text) to anon,authenticated;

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
    (p_tipo = 'foto_fatiador' and etapa_atual = 'orcamento') or
    (p_tipo = 'modelo_3d' and etapa_atual in ('orcamento','aprovado','producao','aguardando_entrega')) or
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
