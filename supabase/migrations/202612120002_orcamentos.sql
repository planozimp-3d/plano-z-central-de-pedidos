begin;

alter table public.pedidos add column ajuste_solicitado_em timestamptz;

create table public.orcamentos (
  id uuid primary key default gen_random_uuid(),
  pedido_id uuid not null references public.pedidos(id),
  versao integer not null check (versao > 0),
  status text not null default 'rascunho' check (status in
    ('rascunho','enviado','aprovado','ajuste_solicitado','expirado','cancelado')),
  itens jsonb not null,
  observacoes text not null default '' check (char_length(observacoes) <= 1500),
  prazo_dias integer not null check (prazo_dias between 1 and 3650),
  data_orcamento date not null,
  validade_dias integer not null,
  valido_ate timestamptz not null,
  percentual_sinal numeric(5,2) not null,
  minimo_sinal_centavos bigint not null,
  total_centavos bigint not null check (total_centavos between 1 and 9007199254740991),
  sinal_centavos bigint not null check (sinal_centavos between 0 and total_centavos),
  arquivos uuid[] not null default '{}',
  codigo_publico text unique,
  publicado_em timestamptz,
  aprovado_em timestamptz,
  nota_ajuste text,
  cliente_nome text not null,
  cliente_telefone text not null,
  criado_em timestamptz not null default now(),
  unique (pedido_id, versao)
);
create unique index um_rascunho_por_pedido on public.orcamentos(pedido_id) where status = 'rascunho';
create index orcamentos_a_vencer on public.orcamentos(valido_ate) where status = 'enviado';

alter table public.orcamentos enable row level security;
revoke all on public.orcamentos from public, anon, authenticated;
grant select on public.orcamentos to authenticated;
create policy equipe_le_orcamentos on public.orcamentos for select to authenticated
using ((select plano_z_private.papel()) is not null);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('orcamento-midia', 'orcamento-midia', false, 8388608,
  array['image/png','image/jpeg','image/webp','model/stl','model/3mf']);

create function plano_z_private.pode_copiar_arquivo(p_nome text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(plano_z_private.papel() in ('administracao','atendimento'), false) and exists (
    select 1 from public.arquivos a join public.pedidos p on p.id = a.pedido_id
    where (a.pedido_id::text || '/' || a.id::text) = p_nome
      and a.tipo in ('referencia','foto_fatiador','modelo_3d') and p.etapa = 'orcamento'
  )
$$;
revoke all on function plano_z_private.pode_copiar_arquivo(text) from public, anon, authenticated;
grant execute on function plano_z_private.pode_copiar_arquivo(text) to authenticated;

create policy equipe_copia_midia on storage.objects for insert to authenticated
with check (bucket_id = 'orcamento-midia' and plano_z_private.pode_copiar_arquivo(name));

create function public.salvar_orcamento(
  p_pedido uuid, p_id uuid, p_itens jsonb, p_observacoes text, p_prazo integer, p_data date, p_arquivos uuid[]
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  pedido public.pedidos;
  cliente public.clientes;
  cfg public.configuracoes;
  item jsonb;
  itens_limpos jsonb := '[]';
  quantidade numeric;
  unitario numeric;
  total numeric := 0;
  sinal bigint;
  vencimento timestamptz;
  versao integer;
  alvo uuid;
  links uuid[] := coalesce(p_arquivos, '{}');
begin
  perform plano_z_private.exigir('atendimento');
  select * into strict pedido from public.pedidos where id = p_pedido for update;
  if pedido.etapa <> 'orcamento' then raise exception 'O pedido precisa estar em Orçamento.'; end if;
  if p_prazo is null or p_prazo not between 1 and 3650 or p_data is null or
    p_data < date '2000-01-01' or p_data > (now() at time zone 'America/Sao_Paulo')::date then
    raise exception 'Confira a data do orçamento e o prazo de 1 a 3650 dias.';
  end if;
  if coalesce(char_length(p_observacoes), 0) > 1500 then raise exception 'As observações aceitam até 1500 caracteres.'; end if;
  if jsonb_typeof(p_itens) is distinct from 'array' then raise exception 'Informe os serviços do orçamento.'; end if;
  if jsonb_array_length(p_itens) not between 1 and 6 then raise exception 'Inclua de 1 a 6 serviços.'; end if;
  for item in select value from jsonb_array_elements(p_itens) loop
    if jsonb_typeof(item) <> 'object' or
      coalesce(char_length(btrim(item->>'tipo')), 0) not between 1 and 70 or
      coalesce(char_length(btrim(item->>'descricao')), 0) not between 1 and 180 or
      coalesce(item->>'quantidade', '') !~ '^[0-9]{1,5}$' or
      coalesce(item->>'valor_unitario_centavos', '') !~ '^[0-9]{1,16}$'
    then raise exception 'Confira tipo, descrição, quantidade e valor unitário de cada serviço.'; end if;
    quantidade := (item->>'quantidade')::numeric;
    unitario := (item->>'valor_unitario_centavos')::numeric;
    if quantidade < 1 or unitario > 9007199254740991 then raise exception 'Quantidade ou valor fora do limite.'; end if;
    total := total + quantidade * unitario;
    itens_limpos := itens_limpos || jsonb_build_array(jsonb_build_object(
      'tipo', btrim(item->>'tipo'), 'descricao', btrim(item->>'descricao'),
      'quantidade', quantidade, 'valor_unitario_centavos', unitario));
  end loop;
  if total not between 1 and 9007199254740991 then raise exception 'O total do orçamento precisa ser maior que zero e estar dentro do limite.'; end if;

  if cardinality(links) <> (select count(*) from public.arquivos
     where id = any(links) and pedido_id = p_pedido and tipo in ('referencia','foto_fatiador','modelo_3d'))
     or (select count(*) from public.arquivos where id = any(links) and tipo = 'modelo_3d') > 1
     or (select count(*) from public.arquivos where id = any(links) and tipo = 'referencia') > 4
  then raise exception 'Selecione apenas referências, fotos do fatiador e um modelo 3D deste pedido.'; end if;

  select * into strict cfg from public.configuracoes where id;
  select * into strict cliente from public.clientes where id = pedido.cliente_id;
  sinal := case when total >= cfg.minimo_sinal_centavos then greatest(1, round(total * cfg.percentual_sinal / 100)::bigint) else 0 end;
  vencimento := (p_data + cfg.validade_dias + 1)::timestamp at time zone 'America/Sao_Paulo';
  if p_id is null then
    if exists (select 1 from public.orcamentos where pedido_id = p_pedido and status = 'rascunho')
    then raise exception 'Já existe um rascunho para este pedido. Atualize o card.'; end if;
    select coalesce(max(o.versao), 0) + 1 into versao from public.orcamentos o where pedido_id = p_pedido;
    insert into public.orcamentos (pedido_id, versao, itens, observacoes, prazo_dias, data_orcamento, validade_dias,
      valido_ate, percentual_sinal, minimo_sinal_centavos, total_centavos, sinal_centavos, arquivos, cliente_nome, cliente_telefone)
    values (p_pedido, versao, itens_limpos, coalesce(p_observacoes,''), p_prazo, p_data, cfg.validade_dias,
      vencimento, cfg.percentual_sinal, cfg.minimo_sinal_centavos, total, sinal, links, cliente.nome, cliente.telefone)
    returning id into alvo;
  else
    update public.orcamentos set itens = itens_limpos, observacoes = coalesce(p_observacoes,''), prazo_dias = p_prazo,
      data_orcamento = p_data, validade_dias = cfg.validade_dias, valido_ate = vencimento,
      percentual_sinal = cfg.percentual_sinal, minimo_sinal_centavos = cfg.minimo_sinal_centavos,
      total_centavos = total, sinal_centavos = sinal, arquivos = links, cliente_nome = cliente.nome, cliente_telefone = cliente.telefone
    where id = p_id and pedido_id = p_pedido and status = 'rascunho' returning id into alvo;
    if not found then raise exception 'O orçamento enviado fica salvo no histórico. Edite o rascunho da próxima versão.'; end if;
  end if;
  perform plano_z_private.evento(p_pedido, 'orcamento', 'orcamento', 'Rascunho de orçamento salvo');
  return alvo;
end;
$$;

create function public.enviar_orcamento(p_id uuid) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  proposta public.orcamentos;
  pedido public.pedidos;
  codigo text;
begin
  perform plano_z_private.exigir('atendimento');
  select * into strict proposta from public.orcamentos where id = p_id;
  select * into strict pedido from public.pedidos where id = proposta.pedido_id for update;
  select * into strict proposta from public.orcamentos where id = p_id for update;
  if proposta.status = 'enviado' then return proposta.codigo_publico; end if;
  if pedido.etapa <> 'orcamento' or proposta.status <> 'rascunho' then
    raise exception 'Somente o rascunho de um pedido em Orçamento pode ser enviado.';
  end if;
  if pedido.tempo_fatiador_minutos is null then raise exception 'Preencha o tempo do fatiador antes de enviar.'; end if;
  if proposta.valido_ate <= clock_timestamp() then raise exception 'Atualize a data do orçamento antes de enviar.'; end if;
  if exists (select 1 from unnest(proposta.arquivos) as sel(arquivo) where not exists (
      select 1 from storage.objects where bucket_id = 'orcamento-midia'
        and name = proposta.pedido_id::text || '/' || sel.arquivo::text
    )) then raise exception 'Aguarde a preparação das imagens e do modelo antes de enviar.'; end if;

  -- Dois UUIDs aleatórios somam 244 bits aleatórios em um identificador de 64 caracteres.
  codigo := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  update public.orcamentos set status = 'enviado', codigo_publico = codigo, publicado_em = now() where id = p_id;
  update public.pedidos set etapa = 'aguardando_aprovacao', total_centavos = proposta.total_centavos,
    sinal_centavos = proposta.sinal_centavos, prazo_dias = proposta.prazo_dias, ajuste_solicitado_em = null, atualizado_em = now()
  where id = pedido.id;
  perform plano_z_private.evento(pedido.id, pedido.etapa, 'aguardando_aprovacao', 'Orçamento enviado', 'Versão ' || proposta.versao);
  return codigo;
end;
$$;

create function public.obter_orcamento_publico(p_codigo text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'cliente_nome', o.cliente_nome, 'itens', o.itens, 'observacoes', o.observacoes, 'prazo_dias', o.prazo_dias,
    'data_orcamento', o.data_orcamento, 'validade_dias', o.validade_dias, 'valido_ate', o.valido_ate,
    'percentual_sinal', o.percentual_sinal, 'minimo_sinal_centavos', o.minimo_sinal_centavos,
    'total_centavos', o.total_centavos, 'sinal_centavos', o.sinal_centavos, 'versao', o.versao,
    'status', case when o.status in ('enviado','aprovado') and p.etapa = 'cancelado' then 'cancelado'
      when o.status = 'enviado' and o.valido_ate <= now() then 'expirado' else o.status end,
    'aprovado_em', o.aprovado_em, 'prazo_entrega', case when o.status = 'aprovado' then p.prazo_entrega else null end,
    'tem_midia', cardinality(o.arquivos) > 0
  )
  from public.orcamentos o join public.pedidos p on p.id = o.pedido_id
  where p_codigo ~ '^[0-9a-f]{64}$' and o.codigo_publico = p_codigo and o.status <> 'rascunho'
$$;

create function plano_z_private.responder(p_codigo text, p_acao text, p_nota text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  proposta public.orcamentos;
  pedido public.pedidos;
  instante timestamptz;
  destino public.etapa_pedido;
  novo_status text;
begin
  if coalesce(p_codigo,'') !~ '^[0-9a-f]{64}$' then return 'indisponivel'; end if;
  select * into proposta from public.orcamentos where codigo_publico = p_codigo;
  if not found then return 'indisponivel'; end if;
  select * into strict pedido from public.pedidos where id = proposta.pedido_id for update;
  select * into strict proposta from public.orcamentos where id = proposta.id for update;
  if proposta.status <> 'enviado' then return proposta.status; end if;
  if pedido.etapa <> 'aguardando_aprovacao' then return 'cancelado'; end if;
  instante := clock_timestamp();
  if proposta.valido_ate <= instante then return 'expirado'; end if;
  if p_acao = 'aprovar' then
    destino := 'aprovado';
    novo_status := 'aprovado';
  else
    if coalesce(char_length(btrim(p_nota)),0) not between 1 and 1500 then
      raise exception 'Descreva o ajuste em até 1500 caracteres.';
    end if;
    destino := 'orcamento';
    novo_status := 'ajuste_solicitado';
  end if;
  update public.orcamentos set status = novo_status,
    nota_ajuste = case when p_acao = 'ajustar' then btrim(p_nota) else null end,
    aprovado_em = case when p_acao = 'aprovar' then instante else null end where id = proposta.id;
  update public.pedidos set etapa = destino,
    ajuste_solicitado_em = case when p_acao = 'ajustar' then instante else null end,
    aprovado_em = case when p_acao = 'aprovar' then instante else null end,
    prazo_entrega = case when p_acao = 'aprovar' and proposta.sinal_centavos = 0 then
      (instante at time zone 'America/Sao_Paulo')::date + proposta.prazo_dias else null end,
    total_centavos = case when p_acao = 'aprovar' then proposta.total_centavos else null end,
    sinal_centavos = case when p_acao = 'aprovar' then proposta.sinal_centavos else null end,
    prazo_dias = case when p_acao = 'aprovar' then proposta.prazo_dias else null end,
    atualizado_em = instante
  where id = pedido.id;
  insert into public.historico (pedido_id, de, para, acao, autor, nota, criado_em)
  values (pedido.id, pedido.etapa, destino,
    case when p_acao = 'aprovar' then 'Orçamento aprovado pelo cliente' else 'Ajuste solicitado pelo cliente' end,
    'Cliente · link do orçamento', 'Versão ' || proposta.versao ||
      case when p_acao = 'ajustar' then ' · ' || btrim(p_nota) else '' end, instante);
  return novo_status;
end;
$$;

create function public.aprovar_orcamento(p_codigo text) returns text
language sql security definer set search_path = ''
as $$ select plano_z_private.responder(p_codigo,'aprovar',null) $$;
create function public.pedir_ajuste(p_codigo text, p_nota text) returns text
language sql security definer set search_path = ''
as $$ select plano_z_private.responder(p_codigo,'ajustar',p_nota) $$;

create function public.arquivos_orcamento_publico(p_codigo text)
returns table (id uuid, tipo text, nome text, caminho text)
language sql stable security definer set search_path = ''
as $$
  select a.id, a.tipo, a.nome, o.pedido_id::text || '/' || a.id::text
  from public.orcamentos o
  join public.pedidos p on p.id = o.pedido_id
  join public.arquivos a on a.id = any(o.arquivos) and a.pedido_id = o.pedido_id
  where p_codigo ~ '^[0-9a-f]{64}$' and o.codigo_publico = p_codigo and p.etapa <> 'cancelado'
    and (o.status = 'aprovado' or (o.status = 'enviado' and o.valido_ate > now()))
    and a.tipo in ('referencia','foto_fatiador','modelo_3d')
  order by a.criado_em, a.id
$$;

create function public.expirar_orcamentos() returns integer
language plpgsql security definer set search_path = ''
as $$
declare alvo record; qtd integer := 0;
begin
  perform plano_z_private.exigir('atendimento','producao','conteudo');
  for alvo in
    select p.id as pedido_id, o.id as proposta_id, o.versao from public.pedidos p
    join public.orcamentos o on o.pedido_id = p.id
    where p.etapa = 'aguardando_aprovacao' and o.status = 'enviado' and o.valido_ate <= clock_timestamp()
    order by p.id for update of p skip locked
  loop
    update public.orcamentos set status = 'expirado' where id = alvo.proposta_id and status = 'enviado';
    if found then
      update public.pedidos set etapa = 'cancelado', atualizado_em = now() where id = alvo.pedido_id;
      insert into public.historico (pedido_id,de,para,acao,autor,nota)
      values (alvo.pedido_id,'aguardando_aprovacao','cancelado','Orçamento expirado','Sistema','Versão ' || alvo.versao);
      qtd := qtd + 1;
    end if;
  end loop;
  return qtd;
end;
$$;

revoke all on function plano_z_private.responder(text,text,text) from public, anon, authenticated;
revoke all on function public.salvar_orcamento(uuid,uuid,jsonb,text,integer,date,uuid[]),
  public.enviar_orcamento(uuid), public.expirar_orcamentos(), public.arquivos_orcamento_publico(text),
  public.obter_orcamento_publico(text), public.aprovar_orcamento(text), public.pedir_ajuste(text,text)
from public, anon, authenticated, service_role;

grant execute on function public.salvar_orcamento(uuid,uuid,jsonb,text,integer,date,uuid[]),
  public.enviar_orcamento(uuid), public.expirar_orcamentos() to authenticated;
grant execute on function public.arquivos_orcamento_publico(text) to service_role;
grant execute on function public.obter_orcamento_publico(text), public.aprovar_orcamento(text), public.pedir_ajuste(text,text)
  to anon, authenticated;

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
    (p_tipo = 'foto_final' and etapa_atual in ('producao', 'aguardando_entrega')) or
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
