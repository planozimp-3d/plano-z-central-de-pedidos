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
