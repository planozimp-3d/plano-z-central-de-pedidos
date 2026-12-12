-- Instalação única em projeto Supabase vazio. Em projeto existente, aplique apenas as migrações faltantes.

-- 202612120001_nucleo.sql
begin;

create schema plano_z_private;
revoke all on schema plano_z_private from public;
grant usage on schema plano_z_private to authenticated;

create table public.equipe (
  email text primary key check (email = lower(btrim(email)) and position('@' in email) > 1),
  nome text not null,
  papel text not null check (papel in ('administracao', 'atendimento', 'producao', 'conteudo')),
  ativo boolean not null default true
);

create table public.configuracoes (
  id boolean primary key default true check (id),
  percentual_sinal numeric(5,2) not null default 25 check (percentual_sinal between 0.01 and 100),
  minimo_sinal_centavos bigint not null default 10000 check (minimo_sinal_centavos > 0),
  validade_dias integer not null default 3 check (validade_dias between 1 and 3650),
  prazo_padrao_dias integer not null default 7 check (prazo_padrao_dias between 1 and 3650)
);
insert into public.configuracoes default values;
insert into public.equipe (email, nome, papel)
values ('plano.z.imp@gmail.com', 'Plano Z', 'administracao');

create table public.clientes (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (char_length(btrim(nome)) between 1 and 100),
  telefone text not null check (char_length(btrim(telefone)) between 1 and 30),
  instagram text not null default '' check (char_length(instagram) <= 100),
  observacoes text not null default '' check (char_length(observacoes) <= 1500),
  criado_em timestamptz not null default now()
);

create type public.etapa_pedido as enum (
  'pendente', 'orcamento', 'aguardando_aprovacao', 'aprovado', 'producao',
  'aguardando_entrega', 'finalizado', 'cancelado'
);
create sequence plano_z_private.numero_pedido;

create table public.pedidos (
  id uuid primary key default gen_random_uuid(),
  numero text not null unique,
  cliente_id uuid not null references public.clientes(id),
  titulo text not null check (char_length(btrim(titulo)) between 1 and 180),
  descricao text not null check (char_length(btrim(descricao)) between 1 and 1500),
  tamanho text not null default '' check (char_length(tamanho) <= 100),
  cor text not null default '' check (char_length(cor) <= 100),
  referencia_url text not null default '' check (referencia_url = '' or (char_length(referencia_url) <= 1500 and referencia_url ~* '^https?://[^[:space:]]+$')),
  etapa public.etapa_pedido not null default 'pendente',
  pasta_nome text not null,
  pasta_drive_id text,
  valor_fatiador_centavos bigint check (valor_fatiador_centavos between 0 and 9007199254740991),
  tempo_fatiador_minutos integer check (tempo_fatiador_minutos between 1 and 5256000),
  total_centavos bigint check (total_centavos between 1 and 9007199254740991),
  sinal_centavos bigint check (sinal_centavos between 0 and 9007199254740991),
  prazo_dias integer check (prazo_dias between 1 and 3650),
  aprovado_em timestamptz,
  prazo_entrega date,
  imprimindo_em timestamptz,
  pronto_em timestamptz,
  entregue_em timestamptz,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  check ((total_centavos is null and sinal_centavos is null) or
    (total_centavos is not null and sinal_centavos is not null and sinal_centavos <= total_centavos))
);

create table public.arquivos (
  id uuid primary key,
  pedido_id uuid not null references public.pedidos(id),
  tipo text not null check (tipo in ('referencia', 'foto_fatiador', 'modelo_3d', 'foto_final', 'comprovante_sinal', 'comprovante_final', 'pdf_orcamento')),
  nome text not null check (char_length(btrim(nome)) between 1 and 180),
  mime text not null,
  tamanho_bytes integer not null check (tamanho_bytes between 1 and 8388608),
  drive_id text not null check (drive_id ~ '^[A-Za-z0-9_-]{10,}$'),
  enviado_por text not null,
  criado_em timestamptz not null default now()
);

create table public.pagamentos (
  pedido_id uuid not null references public.pedidos(id),
  tipo text not null check (tipo in ('sinal', 'final')),
  valor_centavos bigint not null check (valor_centavos >= 0),
  comprovante_id uuid references public.arquivos(id),
  recibo text check (char_length(btrim(recibo)) between 1 and 1000),
  confirmado_por text not null,
  confirmado_em timestamptz not null default now(),
  primary key (pedido_id, tipo),
  check (comprovante_id is not null or recibo is not null or valor_centavos = 0)
);

create table public.historico (
  id bigint generated always as identity primary key,
  pedido_id uuid not null references public.pedidos(id),
  de public.etapa_pedido,
  para public.etapa_pedido not null,
  acao text not null,
  autor text not null,
  nota text,
  criado_em timestamptz not null default now()
);
create index pedidos_por_cliente on public.pedidos (cliente_id);
create index arquivos_por_pedido on public.arquivos (pedido_id);
create index historico_por_pedido on public.historico (pedido_id, id desc);

create function plano_z_private.papel() returns text
language sql stable security definer set search_path = ''
as $$
  select papel from public.equipe
  where email = lower(auth.jwt()->>'email') and ativo
    and coalesce(auth.jwt()->'app_metadata'->>'provider', '') = 'google'
$$;

create function plano_z_private.exigir(variadic papeis text[]) returns void
language plpgsql stable security definer set search_path = ''
as $$
declare papel_atual text := plano_z_private.papel();
begin
  if papel_atual is null or not (papel_atual = 'administracao' or papel_atual = any(papeis)) then
    raise exception 'Sua conta não tem permissão para esta ação.' using errcode = '42501';
  end if;
end;
$$;

create function plano_z_private.evento(
  p_id uuid, p_de public.etapa_pedido, p_para public.etapa_pedido, p_acao text, p_nota text default null
) returns void
language sql security definer set search_path = ''
as $$
  insert into public.historico (pedido_id, de, para, acao, autor, nota)
  values (p_id, p_de, p_para, p_acao, lower(auth.jwt()->>'email'), p_nota)
$$;

create function public.meu_papel() returns text
language sql stable security definer set search_path = ''
as $$ select plano_z_private.papel() $$;

create function public.salvar_cliente(
  p_id uuid, p_nome text, p_telefone text, p_instagram text, p_observacoes text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare cliente_id uuid;
begin
  perform plano_z_private.exigir('atendimento');
  if p_id is null then
    insert into public.clientes (nome, telefone, instagram, observacoes)
    values (btrim(p_nome), btrim(p_telefone), btrim(p_instagram), btrim(p_observacoes))
    returning id into cliente_id;
  else
    update public.clientes
    set nome = btrim(p_nome), telefone = btrim(p_telefone), instagram = btrim(p_instagram), observacoes = btrim(p_observacoes)
    where id = p_id returning id into cliente_id;
    if not found then raise exception 'Cliente não encontrado.'; end if;
  end if;
  return cliente_id;
end;
$$;

create function public.criar_pedido(
  p_cliente_id uuid, p_titulo text, p_descricao text, p_tamanho text, p_cor text, p_referencia text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  cliente_nome text;
  novo_id uuid;
  numero text;
  sequencia text;
begin
  perform plano_z_private.exigir('atendimento');
  select nome into strict cliente_nome from public.clientes where id = p_cliente_id;
  sequencia := nextval('plano_z_private.numero_pedido')::text;
  numero := to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM') || '_' || lpad(sequencia, greatest(4, length(sequencia)), '0');
  insert into public.pedidos (numero, cliente_id, titulo, descricao, tamanho, cor, referencia_url, pasta_nome)
  values (numero, p_cliente_id, btrim(p_titulo), btrim(p_descricao), btrim(p_tamanho), btrim(p_cor),
    btrim(p_referencia), numero || '_' || regexp_replace(cliente_nome, '[[:cntrl:]/]+', ' ', 'g'))
  returning id into novo_id;
  perform plano_z_private.evento(novo_id, null, 'pendente', 'Pedido criado');
  return novo_id;
end;
$$;

create function public.editar_pedido(
  p_id uuid, p_titulo text, p_descricao text, p_tamanho text, p_cor text, p_referencia text
) returns void
language plpgsql security definer set search_path = ''
as $$
declare etapa_atual public.etapa_pedido;
begin
  perform plano_z_private.exigir('atendimento');
  update public.pedidos
  set titulo = btrim(p_titulo), descricao = btrim(p_descricao), tamanho = btrim(p_tamanho),
      cor = btrim(p_cor), referencia_url = btrim(p_referencia), atualizado_em = now()
  where id = p_id and etapa in ('pendente', 'orcamento')
    and (etapa = 'pendente' or btrim(p_referencia) <> '' or exists (
      select 1 from public.arquivos where pedido_id = p_id and tipo = 'referencia'
    ))
  returning etapa into etapa_atual;
  if not found then raise exception 'O pedido não pode ser editado nesta etapa ou está sem referência.'; end if;
  perform plano_z_private.evento(p_id, etapa_atual, etapa_atual, 'Dados do pedido atualizados');
end;
$$;

create function public.salvar_fatiador(p_id uuid, p_valor bigint, p_minutos integer) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform plano_z_private.exigir('producao');
  if p_valor is null or p_minutos is null then raise exception 'Informe valor e tempo do fatiador.'; end if;
  update public.pedidos
  set valor_fatiador_centavos = p_valor, tempo_fatiador_minutos = p_minutos, atualizado_em = now()
  where id = p_id and etapa = 'orcamento';
  if not found then raise exception 'O pedido precisa estar em Orçamento.'; end if;
  perform plano_z_private.evento(p_id, 'orcamento', 'orcamento', 'Dados do fatiador atualizados');
end;
$$;

create function public.mover_pedido(p_id uuid, p_para public.etapa_pedido, p_motivo text default null) returns void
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
    if pedido.aprovado_em is null or pedido.total_centavos is null or pedido.prazo_dias is null then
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
      select 1 from public.pagamentos where pedido_id = p_id and tipo = 'final'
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

create function public.registrar_execucao(p_id uuid, p_acao text) returns void
language plpgsql security definer set search_path = ''
as $$
declare etapa_atual public.etapa_pedido;
begin
  if p_acao = 'imprimindo' then
    perform plano_z_private.exigir('producao');
    update public.pedidos set imprimindo_em = now(), atualizado_em = now()
    where id = p_id and etapa = 'producao' and imprimindo_em is null returning etapa into etapa_atual;
  elsif p_acao = 'entregue' then
    perform plano_z_private.exigir('atendimento');
    update public.pedidos set entregue_em = now(), atualizado_em = now()
    where id = p_id and etapa = 'aguardando_entrega' and entregue_em is null returning etapa into etapa_atual;
  else
    raise exception 'Ação inválida.';
  end if;
  if etapa_atual is null then raise exception 'A ação já foi registrada ou está indisponível nesta etapa.'; end if;
  perform plano_z_private.evento(p_id, etapa_atual, etapa_atual,
    case when p_acao = 'imprimindo' then 'Impressão iniciada' else 'Entrega ou retirada confirmada' end);
end;
$$;

create function public.confirmar_pagamento(p_id uuid, p_tipo text, p_arquivo uuid, p_recibo text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  pedido public.pedidos;
  valor bigint;
  recibo_limpo text := nullif(btrim(p_recibo), '');
begin
  perform plano_z_private.exigir('atendimento');
  select * into strict pedido from public.pedidos where id = p_id for update;
  if p_tipo = 'sinal' and pedido.etapa = 'aprovado' and pedido.aprovado_em is not null and pedido.sinal_centavos > 0 then
    valor := pedido.sinal_centavos;
  elsif p_tipo = 'final' and pedido.etapa = 'aguardando_entrega' and pedido.total_centavos is not null then
    valor := pedido.total_centavos - pedido.sinal_centavos;
  else
    raise exception 'Este pagamento não está disponível nesta etapa.';
  end if;
  if exists (select 1 from public.pagamentos where pedido_id = p_id and tipo = p_tipo) then
    return;
  end if;
  if p_arquivo is not null and not exists (
    select 1 from public.arquivos where id = p_arquivo and pedido_id = p_id and tipo = 'comprovante_' || p_tipo
  ) then raise exception 'Selecione um comprovante deste pedido e deste pagamento.'; end if;
  if valor > 0 and p_arquivo is null and recibo_limpo is null then
    raise exception 'Anexe um comprovante ou preencha o recibo de pagamento em dinheiro.';
  end if;
  insert into public.pagamentos (pedido_id, tipo, valor_centavos, comprovante_id, recibo, confirmado_por)
  values (p_id, p_tipo, valor, p_arquivo, recibo_limpo, lower(auth.jwt()->>'email'));
  update public.pedidos
  set atualizado_em = now(),
      prazo_entrega = case when p_tipo = 'sinal' then (now() at time zone 'America/Sao_Paulo')::date + prazo_dias
        else prazo_entrega end
  where id = p_id;
  perform plano_z_private.evento(p_id, pedido.etapa, pedido.etapa,
    case when p_tipo = 'sinal' then 'Recebimento do sinal confirmado' else 'Quitação registrada' end);
end;
$$;

create function public.autorizar_drive(p_id uuid, p_acao text, p_tipo text default null)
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
    (p_tipo = 'comprovante_final' and etapa_atual = 'aguardando_entrega')
  ) then raise exception 'Esse anexo não está disponível nesta etapa.'; end if;
  if p_acao = 'anexar' and p_tipo = 'referencia' and
    (select count(*) from public.arquivos where pedido_id = p_id and tipo = 'referencia') >= 4
  then raise exception 'Cada pedido aceita até quatro imagens de referência.'; end if;
  return query select p.pasta_nome, p.pasta_drive_id from public.pedidos p where p.id = p_id;
end;
$$;

-- Apenas a Edge Function grava IDs comprovados pela ponte com o Drive.
create function public.gravar_drive(
  p_id uuid, p_pasta text, p_autor text, p_arquivo uuid default null,
  p_tipo text default null, p_nome text default null, p_mime text default null,
  p_bytes integer default null, p_drive_id text default null
) returns void
language plpgsql security definer set search_path = ''
as $$
declare pedido public.pedidos;
begin
  if p_pasta is null or p_pasta !~ '^[A-Za-z0-9_-]{10,}$' then raise exception 'Pasta inválida.'; end if;
  select * into strict pedido from public.pedidos where id = p_id for update;
  if pedido.pasta_drive_id is not null and pedido.pasta_drive_id <> p_pasta then
    raise exception 'A pasta retornada não corresponde à pasta do pedido.';
  end if;
  if pedido.pasta_drive_id is null then
    update public.pedidos set pasta_drive_id = p_pasta where id = p_id;
    insert into public.historico (pedido_id, de, para, acao, autor)
    values (p_id, pedido.etapa, pedido.etapa, 'Pasta do Drive vinculada', p_autor);
  end if;
  if p_arquivo is not null then
    if p_tipo = 'referencia' and not exists (select 1 from public.arquivos where id = p_arquivo) and
      (select count(*) from public.arquivos where pedido_id = p_id and tipo = 'referencia') >= 4
    then raise exception 'Cada pedido aceita até quatro imagens de referência.'; end if;
    insert into public.arquivos (id, pedido_id, tipo, nome, mime, tamanho_bytes, drive_id, enviado_por)
    values (p_arquivo, p_id, p_tipo, p_nome, p_mime, p_bytes, p_drive_id, p_autor)
    on conflict (id) do nothing;
    if found then
      insert into public.historico (pedido_id, de, para, acao, autor, nota)
      values (p_id, pedido.etapa, pedido.etapa, 'Arquivo anexado', p_autor, p_nome);
    end if;
  end if;
end;
$$;

do $$
declare tabela text;
begin
  foreach tabela in array array['equipe', 'configuracoes', 'clientes', 'pedidos', 'arquivos', 'pagamentos', 'historico']
  loop
    execute format('alter table public.%I enable row level security', tabela);
    execute format('revoke all on public.%I from public, anon, authenticated', tabela);
    if tabela <> 'equipe' then
      execute format('grant select on public.%I to authenticated', tabela);
      execute format('create policy leitura_equipe on public.%I for select to authenticated using ((select plano_z_private.papel()) is not null)', tabela);
    end if;
  end loop;
end;
$$;

revoke all on all functions in schema plano_z_private from public, anon, authenticated;
grant execute on function plano_z_private.papel() to authenticated;

do $$
declare funcao record;
begin
  for funcao in
    select oid::regprocedure as assinatura, proname from pg_proc
    where pronamespace = 'public'::regnamespace and proname = any(array[
      'meu_papel', 'salvar_cliente', 'criar_pedido', 'editar_pedido', 'salvar_fatiador',
      'mover_pedido', 'registrar_execucao', 'confirmar_pagamento', 'autorizar_drive', 'gravar_drive'
    ])
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', funcao.assinatura);
    execute format('grant execute on function %s to %I', funcao.assinatura,
      case when funcao.proname = 'gravar_drive' then 'service_role' else 'authenticated' end);
  end loop;
end;
$$;

commit;

-- 202612120002_orcamentos.sql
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

-- 202612120003_alertas_e_travas.sql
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

-- 202612120004_paineis_e_configuracoes.sql
begin;

create function public.indicadores(p_mes date) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  mes date := date_trunc('month', p_mes::timestamp)::date;
  inicio timestamptz := mes::timestamp at time zone 'America/Sao_Paulo';
  fim timestamptz := (mes + interval '1 month') at time zone 'America/Sao_Paulo';
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  perform plano_z_private.exigir('atendimento');
  if mes is null or mes < date '2000-01-01' or mes > date '2100-12-01' then
    raise exception 'Escolha um mês válido.';
  end if;
  return jsonb_build_object(
    'recebido_centavos', (select coalesce(sum(x.valor_centavos),0) from public.pagamentos x
      where x.confirmado_em >= inicio and x.confirmado_em < fim),
    'sinais_centavos', (select coalesce(sum(p.sinal_centavos),0) from public.progresso_pedidos p
      where p.etapa = 'aprovado' and p.sinal_centavos > 0 and not p.sinal_confirmado),
    'restantes_centavos', (select coalesce(sum(p.total_centavos - p.sinal_centavos),0) from public.progresso_pedidos p
      where p.etapa in ('aprovado','producao','aguardando_entrega') and not p.quitacao_confirmada),
    'ticket_centavos', (select round(avg(q.total_centavos)) from public.orcamentos q
      where q.aprovado_em >= inicio and q.aprovado_em < fim and q.status = 'aprovado'),
    'enviados', (select count(*) from public.orcamentos where publicado_em >= inicio and publicado_em < fim),
    'aprovados', (select count(*) from public.orcamentos where publicado_em >= inicio and publicado_em < fim and status = 'aprovado'),
    'etapas', (select coalesce(jsonb_object_agg(etapa, qtd),'{}') from
      (select etapa, count(*) as qtd from public.pedidos group by etapa) e),
    'atrasados', (select coalesce(jsonb_agg(p.id order by p.prazo_entrega, p.numero),'[]') from public.pedidos p
      where p.prazo_entrega < hoje and p.entregue_em is null and p.etapa in ('aprovado','producao','aguardando_entrega'))
  );
end;
$$;

create function public.configurar_operacao(
  p_percentual numeric, p_minimo bigint, p_validade integer, p_prazo integer, p_sinal integer, p_entrega integer
) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform plano_z_private.exigir(variadic array[]::text[]);
  if p_percentual is null or p_percentual not between 0.01 and 100 or p_percentual <> round(p_percentual,2)
    or p_minimo is null or p_minimo not between 1 and 9007199254740991
    or p_validade is null or p_validade not between 1 and 3650
    or p_prazo is null or p_prazo not between 1 and 3650
    or p_sinal is null or p_sinal not between 1 and 30 or p_entrega is null or p_entrega not between 0 and 30
  then raise exception 'Confira os valores e limites da configuração.'; end if;
  update public.configuracoes set percentual_sinal = p_percentual, minimo_sinal_centavos = p_minimo,
    validade_dias = p_validade, prazo_padrao_dias = p_prazo, alerta_sinal_dias = p_sinal, alerta_entrega_dias = p_entrega where id;
end;
$$;

create function public.listar_equipe() returns table(email text, nome text, papel text, ativo boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform plano_z_private.exigir(variadic array[]::text[]);
  return query select e.email,e.nome,e.papel,e.ativo from public.equipe e order by e.nome,e.email;
end;
$$;

create function public.configurar_equipe(p_email text,p_nome text,p_papel text,p_ativo boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare email_novo text := lower(btrim(p_email));
begin
  perform 1 from public.configuracoes where id for update;
  perform plano_z_private.exigir(variadic array[]::text[]);
  if coalesce(email_novo,'') !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
    or char_length(email_novo) > 254 or coalesce(char_length(btrim(p_nome)),0) not between 1 and 100
    or p_ativo is null or coalesce(p_papel,'') not in ('administracao','atendimento','producao','conteudo')
  then raise exception 'Preencha nome, e-mail e papel válidos.'; end if;
  if (p_papel <> 'administracao' or not p_ativo) and not exists (
    select 1 from public.equipe e where e.papel = 'administracao' and e.ativo and e.email <> email_novo
  ) then raise exception 'Mantenha pelo menos um administrador ativo.'; end if;
  insert into public.equipe as e (email,nome,papel,ativo)
  values (email_novo,btrim(p_nome),p_papel,p_ativo)
  on conflict (email) do update set nome = excluded.nome,papel = excluded.papel,ativo = excluded.ativo;
end;
$$;

revoke all on function public.indicadores(date), public.configurar_operacao(numeric,bigint,integer,integer,integer,integer),
  public.listar_equipe(), public.configurar_equipe(text,text,text,boolean) from public, anon, authenticated;
grant execute on function public.indicadores(date), public.configurar_operacao(numeric,bigint,integer,integer,integer,integer),
  public.listar_equipe(), public.configurar_equipe(text,text,text,boolean) to authenticated;

commit;

-- 202612120005_ferramentas_e_portal.sql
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
